import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { app, seedTestAdminForE2e, setTestPricingRuleForE2e } from '../../server';
import {
  canAccessSpace,
  getAllowedSpaceForRole,
  sanitizePublicSignupRole,
  canCourierAcceptMissions,
  LoginRateLimiter,
  validateMaliPhone,
  MAX_CLIENTS_LIMIT,
  MAX_COURIERS_LIMIT,
  checkRegistrationCapacity,
} from './security';
import { estimateBamakoDistanceAndDuration } from './zones';
import { isServiceRoleKey, isValidSupabaseAnonKey } from './supabase';

test('Security RBAC, public signup sanitization, phone validation & rate limiter', () => {
  assert.equal(getAllowedSpaceForRole('client'), 'client');
  assert.equal(getAllowedSpaceForRole('livreur'), 'courier');
  assert.equal(getAllowedSpaceForRole('admin'), 'admin');

  // Client cannot access admin or courier
  assert.equal(canAccessSpace('client', 'client'), true);
  assert.equal(canAccessSpace('client', 'courier'), false);
  assert.equal(canAccessSpace('client', 'admin'), false);

  // Courier cannot access admin or client
  assert.equal(canAccessSpace('livreur', 'courier'), true);
  assert.equal(canAccessSpace('livreur', 'admin'), false);
  assert.equal(canAccessSpace('livreur', 'client'), false);

  // Cannot escalate to admin on public signup
  assert.equal(sanitizePublicSignupRole('admin'), 'client');
  assert.equal(sanitizePublicSignupRole('livreur'), 'livreur');

  // Strict 100,000 registration limit guard for clients and couriers
  assert.equal(MAX_CLIENTS_LIMIT, 100_000);
  assert.equal(MAX_COURIERS_LIMIT, 100_000);
  assert.equal(checkRegistrationCapacity(99_999, MAX_CLIENTS_LIMIT, 'clients').allowed, true);
  const clientBlocked = checkRegistrationCapacity(100_000, MAX_CLIENTS_LIMIT, 'clients');
  assert.equal(clientBlocked.allowed, false);
  assert.match(clientBlocked.error || '', /100.*000 clients/i);
  assert.equal(checkRegistrationCapacity(100_000, MAX_COURIERS_LIMIT, 'livreurs').allowed, false);

  // Unapproved courier cannot accept missions
  assert.equal(canCourierAcceptMissions({ status: 'en_attente' }), false);
  assert.equal(canCourierAcceptMissions({ status: 'rejete' }), false);
  assert.equal(canCourierAcceptMissions({ status: 'suspendu' }), false);
  assert.equal(canCourierAcceptMissions({ status: 'approuve' }), true);

  // Mali phone validation
  assert.equal(validateMaliPhone('+223 76 12 34 56'), true);
  assert.equal(validateMaliPhone('70112233'), true);
  assert.equal(validateMaliPhone('123'), false);

  // Service role key must be rejected in frontend
  assert.equal(isServiceRoleKey('sb_secret_abcdef1234567890abcdef'), true);
  assert.equal(isValidSupabaseAnonKey('sb_secret_abcdef1234567890abcdef'), false);

  // Rate limiter locks out after max failures
  const limiter = new LoginRateLimiter(3, 60_000, 120_000);
  assert.equal(limiter.check('cli@bko.ml').allowed, true);
  limiter.recordFailure('cli@bko.ml', 1000);
  limiter.recordFailure('cli@bko.ml', 2000);
  const locked = limiter.recordFailure('cli@bko.ml', 3000);
  assert.equal(locked.locked, true);
  assert.equal(limiter.check('cli@bko.ml', 4000).allowed, false);
  limiter.recordSuccess('cli@bko.ml');
  assert.equal(limiter.check('cli@bko.ml', 5000).allowed, true);
});

test('Bamako distance and duration estimator calculates realistic estimates', () => {
  const same = estimateBamakoDistanceAndDuration('Commune IV', 'Commune IV');
  assert.equal(same.crossesRiver, false);
  assert.ok(same.distanceKm > 0 && same.durationMin > 0);

  const cross = estimateBamakoDistanceAndDuration('Commune IV', 'Commune V');
  assert.equal(cross.crossesRiver, true);
  assert.ok(cross.distanceKm >= same.distanceKm);
});

test('E2E HTTP Lifecycle & Security Hardening Tests (Auth, RBAC, RLS isolation, Zero SQL leak)', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const post = async (endpoint: string, body: unknown, token?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { status: res.status, data };
  };

  const get = async (endpoint: string, token?: string) => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, { headers });
    const data = await res.json();
    return { status: res.status, data };
  };

  const sentSmsLog: Array<{ to: string; phone: string; code: string; message: string; sender: string; role: string }> = [];
  const smsWebhookServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}');
        sentSmsLog.push(parsed);
      } catch {
        // ignore malformed json
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((resolve) => smsWebhookServer.listen(0, '127.0.0.1', () => resolve()));
  const smsAddr = smsWebhookServer.address();
  assert.ok(smsAddr && typeof smsAddr === 'object');
  const prevSmsWebhookUrl = process.env.SMS_WEBHOOK_URL;
  process.env.SMS_WEBHOOK_URL = `http://127.0.0.1:${smsAddr.port}/sms-hook`;

  try {
    // 0. Unauthenticated access to private endpoints MUST return 401 & Google OAuth URL endpoint must be removed
    const removedGoogleUrlRes = await fetch(`${baseUrl}/api/auth/google/url`);
    assert.notEqual(removedGoogleUrlRes.status, 200);

    const authProvidersRes = await get('/api/auth/providers-status');
    assert.equal(authProvidersRes.status, 200);
    assert.equal(authProvidersRes.data.clientCourierAuthMethod, 'password');
    assert.equal(authProvidersRes.data.adminTransitionAvailable, true);

    // Client/Courier SMS OTP & phone-login endpoints MUST be strictly blocked (403)
    const blockedClientSmsSend = await post('/api/auth/phone-otp/send', {
      phone: '+223 76 44 55 66',
      role: 'client',
      purpose: 'register',
    });
    assert.equal(blockedClientSmsSend.status, 403);
    assert.equal(blockedClientSmsSend.data.error_code, 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS');

    const blockedCourierSmsSend = await post('/api/auth/phone-otp/send', {
      phone: '+223 71 22 33 44',
      role: 'livreur',
      purpose: 'login',
    });
    assert.equal(blockedCourierSmsSend.status, 403);
    assert.equal(blockedCourierSmsSend.data.error_code, 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS');

    const blockedPhoneLogin = await post('/api/auth/phone-login', {
      phone: '+223 76 44 55 66',
    });
    assert.equal(blockedPhoneLogin.status, 403);
    assert.equal(blockedPhoneLogin.data.error_code, 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS');

    const unauthOrder = await post('/api/orders/create', { pickup_commune: 'Commune IV' });
    assert.equal(unauthOrder.status, 401);

    const unauthApprove = await post('/api/auth/courier-status', {
      courierId: 'fake',
      status: 'approuve',
      adminRole: 'admin',
    });
    assert.equal(unauthApprove.status, 401);

    const unauthStatus = await get('/api/supabase/status');
    assert.equal(unauthStatus.status, 401);

    // 1. Inscription Client unifiée sécurisée (Téléphone +223 + Mot de passe robuste, sans SMS OTP ni Google)
    const clientPhone = '+223 76 44 55 66';

    const blockedWeakPassword = await post('/api/auth/register-client', {
      fullName: 'Aminata Diallo',
      phone: clientPhone,
      password: '123',
      commune: 'Commune IV',
      quartier: 'Hamdallaye ACI 2000',
    });
    assert.equal(blockedWeakPassword.status, 400);
    assert.equal(blockedWeakPassword.data.error_code, 'WEAK_PASSWORD');

    const cliReg = await post('/api/auth/register-client', {
      fullName: 'Aminata Diallo',
      phone: clientPhone,
      password: 'ClientPass2026!',
      commune: 'Commune IV',
      quartier: 'Hamdallaye ACI 2000',
      role: 'admin', // tentative d'escalade -> forcée à 'client'
    });
    assert.equal(cliReg.status, 201);
    assert.equal(cliReg.data.success, true);
    assert.equal(cliReg.data.profile.role, 'client');
    assert.ok(cliReg.data.token);

    // 2. Connexion Client/Livreur unifiée (/api/auth/client-login) par téléphone (+223 ou local) OU e-mail + mot de passe
    const blockedEmailAdminEndpoint = await post('/api/auth/admin-transition-login', {
      email: 'client@example.ml',
      password: 'any',
    });
    assert.equal(blockedEmailAdminEndpoint.status, 401);

    // Connexion client par numéro local 8 chiffres + mot de passe
    const clientLocalPhoneLogin = await post('/api/auth/client-login', {
      identifier: '76 44 55 66',
      password: 'ClientPass2026!',
      rememberMe: true,
    });
    assert.equal(clientLocalPhoneLogin.status, 200);
    assert.equal(clientLocalPhoneLogin.data.success, true);
    assert.equal(clientLocalPhoneLogin.data.profile.role, 'client');
    assert.equal(clientLocalPhoneLogin.data.profile.phone, '+22376445566');
    assert.ok(clientLocalPhoneLogin.data.token);
    assert.ok(clientLocalPhoneLogin.data.autoLoginToken);

    // Inscription d'un second client avec téléphone + e-mail optionnel + mot de passe
    const clientWithOptionalEmailPhone = '+223 76 44 55 99';
    const clientEmail = `client.bko.${Date.now()}@example.ml`;
    const cli2Reg = await post('/api/auth/register-client', {
      fullName: 'Mariam Traoré',
      phone: clientWithOptionalEmailPhone,
      email: clientEmail,
      password: 'ClientPass2026!',
      commune: 'Commune III',
      quartier: 'Bamako Coura',
    });
    assert.equal(cli2Reg.status, 201);

    // Le client ne peut PAS utiliser le portail admin (/api/auth/login ou /api/auth/admin-transition-login)
    const blockedClientOnAdminEndpoint = await post('/api/auth/login', {
      email: clientEmail,
      password: 'ClientPass2026!',
    });
    assert.equal(blockedClientOnAdminEndpoint.status, 403);
    assert.equal(blockedClientOnAdminEndpoint.data.error_code, 'CLIENT_LOGIN_ENDPOINT_REQUIRED');

    // Le second client se connecte avec E-mail + Mot de passe sur /api/auth/client-login
    const cli2EmailLogin = await post('/api/auth/client-login', {
      identifier: clientEmail,
      password: 'ClientPass2026!',
    });
    assert.equal(cli2EmailLogin.status, 200);
    assert.equal(cli2EmailLogin.data.profile.email, clientEmail);

    // Protection force brute sur /api/auth/client-login (5 échecs -> 429)
    for (let i = 0; i < 5; i++) {
      const badClientPass = await post('/api/auth/client-login', {
        identifier: clientEmail,
        password: 'WrongPassword99',
      });
      if (i < 4) assert.equal(badClientPass.status, 401);
      else assert.equal(badClientPass.status, 429);
    }

    const clientToken = clientLocalPhoneLogin.data.token as string;
    const cliLogin = { data: clientLocalPhoneLogin.data };
    assert.ok(clientToken.startsWith('bko.'));

    // Verify tampered token fails 401 (TEST I)
    const tamperedToken = `${clientToken.slice(0, -4)}XXXX`;
    const tamperedMe = await get('/api/auth/me', tamperedToken);
    assert.equal(tamperedMe.status, 401);

    // 3. Inscription livreur sécurisée (Téléphone + Mot de passe robuste, sans SMS OTP)
    const c1Phone = '+223 71 22 33 44';
    const blockedCourierWeakPwd = await post('/api/auth/register-courier', {
      fullName: 'Bakary Koné',
      phone: c1Phone,
      password: 'weak',
      commune: 'Commune IV',
      quartier: 'Lafiabougou',
      vehicleType: 'moto',
      vehiclePlate: 'ML-4012-AB',
    });
    assert.equal(blockedCourierWeakPwd.status, 400);
    assert.equal(blockedCourierWeakPwd.data.error_code, 'WEAK_PASSWORD');

    const c1Reg = await post('/api/auth/register-courier', {
      fullName: 'Bakary Koné',
      phone: c1Phone,
      password: 'CourierPass2026!',
      commune: 'Commune IV',
      quartier: 'Lafiabougou',
      vehicleType: 'moto',
      vehiclePlate: 'ML-4012-AB',
      idDocumentType: 'NINA',
      idDocumentNumber: 'NINA-1990-001',
    });
    assert.equal(c1Reg.status, 201);
    assert.equal(c1Reg.data.courier.status, 'en_attente');
    assert.equal(c1Reg.data.courier.driver_license_number ?? undefined, undefined);
    const courier1Id = c1Reg.data.courier.id;
    const c1Token = c1Reg.data.token as string;

    const c2Phone = '+223 79 88 77 66';
    const c2Reg = await post('/api/auth/register-courier', {
      fullName: 'Moussa Coulibaly',
      phone: c2Phone,
      password: 'CourierPass2026!',
      commune: 'Commune V',
      quartier: 'Badalabougou',
      vehicleType: 'moto',
      vehiclePlate: 'ML-9900-CD',
      idDocumentType: 'NINA',
      idDocumentNumber: 'NINA-1992-002',
    });
    assert.equal(c2Reg.status, 201);
    const courier2Id = c2Reg.data.courier.id;
    const c2Token = c2Reg.data.token as string;

    // 6. Création commande par client authentifié
    const ordCreate = await post(
      '/api/orders/create',
      {
        user_id: cliReg.data.profile.id,
        client_name: cliReg.data.profile.full_name,
        client_phone: cliReg.data.profile.phone,
        pickup_commune: 'Commune IV',
        pickup_quartier: 'Hamdallaye ACI 2000',
        pickup_address: 'Place CAN',
        pickup_contact_name: 'Aminata Diallo',
        pickup_contact_phone: '+223 76 44 55 66',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Rue 14, Porte 8',
        delivery_contact_name: 'Oumar Keita',
        delivery_contact_phone: '+223 66 55 44 33',
        parcel_description: 'Colis électronique scellé',
        parcel_weight_kg: 1.5,
        payment_method: 'especes',
      },
      clientToken
    );
    assert.equal(ordCreate.status, 201);
    const order = ordCreate.data.order;
    assert.equal(order.payment_method, 'especes');
    assert.ok(order.tracking_number.startsWith('BKO-'));
    assert.match(order.otp_code, /^\d{4}$/);
    assert.ok(order.estimated_distance_km > 0);
    assert.equal(order.delivery_fee_fcfa, 2000);

    // Unapproved courier MUST be rejected when trying to accept a mission
    const unapprovedTry = await post(
      '/api/orders/accept-mission',
      { orderId: order.id, courierId: courier1Id },
      c1Token
    );
    assert.equal(unapprovedTry.status, 403);
    assert.equal(unapprovedTry.data.error_code, 'COURIER_NOT_APPROVED');

    // Non-admin client cannot approve courier (even if sending spoofed adminRole: 'admin')
    const clientApproveTry = await post(
      '/api/auth/courier-status',
      { courierId: courier1Id, status: 'approuve', adminRole: 'admin' },
      clientToken
    );
    assert.equal(clientApproveTry.status, 403);

    // Non-admin courier cannot approve courier or read admin supabase status (TEST B / TEST H)
    const courierApproveTry = await post(
      '/api/auth/courier-status',
      { courierId: courier1Id, status: 'approuve', adminRole: 'admin' },
      c1Token
    );
    assert.equal(courierApproveTry.status, 403);

    const clientSbStatus = await get('/api/supabase/status', clientToken);
    assert.equal(clientSbStatus.status, 403);

    // 4. Validation livreurs par administrateur authentifié (via accès transition admin)
    const e2eAdminPass = crypto.randomBytes(12).toString('hex');
    seedTestAdminForE2e('admin@bko-livraison.ml', e2eAdminPass);

    // Mauvais mot de passe admin -> rate-limit test
    for (let i = 0; i < 5; i++) {
      const badAdmin = await post('/api/auth/admin-transition-login', {
        email: 'admin@bko-livraison.ml',
        password: 'wrong-password',
      });
      if (i < 4) assert.equal(badAdmin.status, 401);
      else assert.equal(badAdmin.status, 429);
    }

    const adminLogin = await post('/api/auth/admin-transition-login', {
      email: 'admin-e2e-2@bko-livraison.ml',
      password: (() => {
        seedTestAdminForE2e('admin-e2e-2@bko-livraison.ml', e2eAdminPass);
        return e2eAdminPass;
      })(),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.profile.role, 'admin');
    const adminToken = adminLogin.data.token as string;

    // Liaison téléphone administrateur (réservé admin, client bloqué 403)
    const clientBindTry = await post(
      '/api/admin/bind-phone',
      { phone: '+223 70 99 88 77' },
      clientToken
    );
    assert.equal(clientBindTry.status, 403);

    const adminBindOk = await post(
      '/api/admin/bind-phone',
      { phone: '+223 70 99 88 77' },
      adminToken
    );
    assert.equal(adminBindOk.status, 200);
    assert.equal(adminBindOk.data.phone, '+22370998877');

    const clientDocTry = await post(
      '/api/admin/courier-document-url',
      { courierId: courier1Id, docType: 'id_document' },
      clientToken
    );
    assert.equal(clientDocTry.status, 403);

    const approve1 = await post(
      '/api/auth/courier-status',
      { courierId: courier1Id, status: 'approuve', commissionRatePercent: 75 },
      adminToken
    );
    assert.equal(approve1.status, 200);
    assert.equal(approve1.data.courier.status, 'approuve');
    assert.equal(approve1.data.courier.commission_rate_percent, 75);

    const approve2 = await post(
      '/api/auth/courier-status',
      { courierId: courier2Id, status: 'approuve' },
      adminToken
    );
    assert.equal(approve2.status, 200);

    // Admin ne peut PAS se connecter via /api/auth/client-login
    const adminOnClientEndpointTry = await post('/api/auth/client-login', {
      identifier: 'admin-e2e-2@bko-livraison.ml',
      password: e2eAdminPass,
    });
    assert.equal(adminOnClientEndpointTry.status, 403);
    assert.equal(adminOnClientEndpointTry.data.error_code, 'ADMIN_LOGIN_SEPARATE');

    // 5. Connexion livreur unifiée (/api/auth/client-login) par téléphone + mot de passe
    const c1LoginRes = await post('/api/auth/client-login', {
      identifier: '+223 71 22 33 44',
      password: 'CourierPass2026!',
      rememberMe: true,
    });
    assert.equal(c1LoginRes.status, 200);
    assert.equal(c1LoginRes.data.profile.role, 'livreur');
    assert.equal(c1LoginRes.data.profile.phone, '+22371223344');
    assert.equal(c1LoginRes.data.courier.id, courier1Id);
    const c1Login = { data: c1LoginRes.data };

    // 7, 8 & 9. Concurrent mission acceptance: 1 succeeds (200), 1 rejected (409 ALREADY_ASSIGNED)
    // AND accepted mission payload for courier MUST NOT leak otp_code
    const [race1, race2] = await Promise.all([
      post('/api/orders/accept-mission', { orderId: order.id, courierId: courier1Id }, c1Token),
      post('/api/orders/accept-mission', { orderId: order.id, courierId: courier2Id }, c2Token),
    ]);

    const statuses = [race1.status, race2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const winnerRes = race1.status === 200 ? race1 : race2;
    assert.equal(winnerRes.data.order.otp_code, undefined);
    assert.equal(winnerRes.data.order.confirmation_code, undefined);

    const winnerId = race1.status === 200 ? courier1Id : courier2Id;
    const winnerToken = race1.status === 200 ? c1Token : c2Token;
    const loserId = winnerId === courier1Id ? courier2Id : courier1Id;
    const loserToken = winnerToken === c1Token ? c2Token : c1Token;

    // 10. Confirmation récupération (authorized courier succeeds, loser rejected 403)
    const badPickup = await post(
      '/api/orders/update-status',
      { orderId: order.id, courierId: loserId, newStatus: 'recuperation_effectuee' },
      loserToken
    );
    assert.equal(badPickup.status, 403);

    const pickup = await post(
      '/api/orders/update-status',
      { orderId: order.id, courierId: winnerId, newStatus: 'recuperation_effectuee', note: 'Colis récupéré' },
      winnerToken
    );
    assert.equal(pickup.status, 200);
    assert.equal(pickup.data.order.status, 'recuperation_effectuee');
    assert.equal(pickup.data.order.otp_code, undefined);

    // 11. Passage en livraison
    const transit = await post(
      '/api/orders/update-status',
      { orderId: order.id, courierId: winnerId, newStatus: 'en_livraison', note: 'En route' },
      winnerToken
    );
    assert.equal(transit.status, 200);
    assert.equal(transit.data.order.status, 'en_livraison');

    // Cannot mark livree via update-status without OTP
    const bypassOtp = await post(
      '/api/orders/update-status',
      { orderId: order.id, courierId: winnerId, newStatus: 'livree' },
      winnerToken
    );
    assert.equal(bypassOtp.status, 400);

    // 12. Confirmation finale avec OTP (wrong OTP rejected 403, valid OTP succeeds 200)
    const wrongOtp = await post(
      '/api/orders/confirm-delivery-otp',
      { orderId: order.id, courierId: winnerId, otpCode: '0000' },
      winnerToken
    );
    assert.equal(wrongOtp.status, 403);
    assert.equal(wrongOtp.data.error_code, 'INVALID_OTP');

    const validOtp = await post(
      '/api/orders/confirm-delivery-otp',
      { orderId: order.id, courierId: winnerId, otpCode: order.otp_code },
      winnerToken
    );
    assert.equal(validOtp.status, 200);
    assert.equal(validOtp.data.order.status, 'livree');
    const expectedEarnings = winnerId === courier1Id ? 1500 : 1600; // 75% (courier1) or 80% (courier2 default) of 2000 FCFA
    assert.equal(validOtp.data.courierEarningsFcfa, expectedEarnings);

    // 13. Vérification historique & suivi public sanitizé
    const trackRes = await fetch(`${baseUrl}/api/tracking/${encodeURIComponent(order.tracking_number)}`);
    const trackData = await trackRes.json();
    assert.equal(trackRes.status, 200);
    assert.equal(trackData.found, true);
    assert.equal(trackData.status, 'livree');
    assert.equal(trackData.otp_code, undefined);
    assert.equal(trackData.status_history.length, 5);

    // 14. Vérification santé (aucune exposition de clé secrète ni détail technique)
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthData = await healthRes.json();
    assert.equal(healthRes.status, 200);
    assert.equal(healthData.status, 'ok');
    assert.equal(JSON.stringify(healthData).includes('sb_secret_'), false);

    // Admin diagnostic status works ONLY with admin token & exposes zero secrets
    const sbStatusRes = await get('/api/supabase/status', adminToken);
    assert.equal(sbStatusRes.status, 200);
    assert.equal(typeof sbStatusRes.data.configured, 'boolean');
    assert.equal(JSON.stringify(sbStatusRes.data).includes('sb_secret_'), false);

    // 15. Migration SQL endpoint MUST be disabled (404) — TEST H
    const sqlRes = await fetch(`${baseUrl}/api/supabase/migration-sql`);
    assert.equal(sqlRes.status, 404);

    // 16. Gestion sécurisée de la Base de Données — Strictement réservée à l'admin (401/403 pour client & livreur)
    const unauthDb = await get('/api/admin/db/overview');
    assert.equal(unauthDb.status, 401);

    const clientDb = await get('/api/admin/db/overview', clientToken);
    assert.equal(clientDb.status, 403);

    const courierDb = await get('/api/admin/db/overview', c1Token);
    assert.equal(courierDb.status, 403);

    const clientDbRows = await get('/api/admin/db/rows?table=orders', clientToken);
    assert.equal(clientDbRows.status, 403);

    const adminDbOverview = await get('/api/admin/db/overview', adminToken);
    assert.equal(adminDbOverview.status, 200);
    assert.equal(adminDbOverview.data.success, true);
    assert.ok(Array.isArray(adminDbOverview.data.tables));
    assert.ok(adminDbOverview.data.tables.some((t: any) => t.table === 'profiles'));
    assert.ok(adminDbOverview.data.tables.some((t: any) => t.table === 'couriers'));

    const adminDbRows = await get('/api/admin/db/rows?table=couriers&limit=10', adminToken);
    assert.equal(adminDbRows.status, 200);
    assert.equal(adminDbRows.data.success, true);
    assert.ok(adminDbRows.data.rows.length >= 2);
    // Zero password hashes or service role secrets ever returned
    assert.equal(JSON.stringify(adminDbRows.data).includes('password_hash'), false);
    assert.equal(JSON.stringify(adminDbRows.data).includes('sb_secret_'), false);

    // 17. Demande d'informations complémentaires (info_requise) bloque l'accès aux missions
    const infoReq = await post(
      '/api/auth/courier-status',
      {
        courierId: courier2Id,
        status: 'info_requise',
        reason: 'Merci de fournir une photo nette de votre carte grise.',
      },
      adminToken
    );
    assert.equal(infoReq.status, 200);
    assert.equal(infoReq.data.courier.status, 'info_requise');

    const blockedInfoCourier = await post(
      '/api/orders/accept-mission',
      { orderId: order.id, courierId: courier2Id },
      c2Token
    );
    assert.equal(blockedInfoCourier.status, 403);
    assert.equal(blockedInfoCourier.data.error_code, 'COURIER_NOT_APPROVED');

    // 18. Historique d'activité livreur & protection contre auto-rétrogradation / suppression sans confirmation
    const clientActivityTry = await post(
      '/api/admin/courier-activity',
      { courierId: courier1Id },
      clientToken
    );
    assert.equal(clientActivityTry.status, 403);

    const adminActivity = await post(
      '/api/admin/courier-activity',
      { courierId: courier1Id },
      adminToken
    );
    assert.equal(adminActivity.status, 200);
    assert.equal(adminActivity.data.success, true);

    const delProtected = await fetch(`${baseUrl}/api/admin/db/row`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ table: 'couriers', id: courier1Id, confirmDelete: true }),
    });
    assert.equal(delProtected.status, 403);

    const delWithoutConfirm = await fetch(`${baseUrl}/api/admin/db/row`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ table: 'expenses', id: 'exp-1', confirmDelete: false }),
    });
    assert.equal(delWithoutConfirm.status, 400);

    // 19. Pagination serveur 100k pour Clients & Livreurs (RBAC strict + métadonnées capacité 100 000)
    const clientTryPaged = await get('/api/admin/clients?page=1&limit=25', clientToken);
    assert.equal(clientTryPaged.status, 403);
    const courierTryPaged = await get('/api/admin/couriers?page=1&limit=25', c1Token);
    assert.equal(courierTryPaged.status, 403);

    const adminPagedClients = await get('/api/admin/clients?page=1&limit=25', adminToken);
    assert.equal(adminPagedClients.status, 200);
    assert.equal(adminPagedClients.data.success, true);
    assert.equal(adminPagedClients.data.capacity, 100000);
    assert.ok(Array.isArray(adminPagedClients.data.clients));

    const adminPagedCouriers = await get('/api/admin/couriers?page=1&limit=25&status=all', adminToken);
    assert.equal(adminPagedCouriers.status, 200);
    assert.equal(adminPagedCouriers.data.success, true);
    assert.equal(adminPagedCouriers.data.capacity, 100000);
    assert.ok(adminPagedCouriers.data.total >= 2);

    // 20. Connexion automatique sécurisée Clients & Livreurs (jamais Admin)
    // Client autoLoginToken & cookie works without password
    assert.ok(cliLogin.data.autoLoginToken && String(cliLogin.data.autoLoginToken).startsWith('bkoal.'));
    const clientAutoLogin = await post('/api/auth/auto-login', {
      autoLoginToken: cliLogin.data.autoLoginToken,
    });
    assert.equal(clientAutoLogin.status, 200);
    assert.equal(clientAutoLogin.data.success, true);
    assert.equal(clientAutoLogin.data.profile.role, 'client');
    assert.equal(clientAutoLogin.data.profile.phone, '+22376445566');
    assert.ok(clientAutoLogin.data.token && String(clientAutoLogin.data.token).startsWith('bko.'));

    // Courier auto-login via Cookie header also restores courier profile
    const courierAutoToken = c1Login.data.autoLoginToken as string;
    assert.ok(courierAutoToken && courierAutoToken.startsWith('bkoal.'));
    const courierAutoRes = await fetch(`${baseUrl}/api/auth/auto-login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `bko_autologin=${encodeURIComponent(courierAutoToken)}`,
      },
      body: JSON.stringify({}),
    });
    const courierAutoData = await courierAutoRes.json();
    assert.equal(courierAutoRes.status, 200);
    assert.equal(courierAutoData.success, true);
    assert.equal(courierAutoData.profile.role, 'livreur');
    assert.equal(courierAutoData.courier.id, courier1Id);

    // Admin CANNOT obtain an auto-login token (strictly client & livreur only)
    assert.equal(adminLogin.data.autoLoginToken, null);
    const adminRememberTry = await post('/api/auth/remember-device', {}, adminToken);
    assert.equal(adminRememberTry.status, 403);

    // Tampered auto-login token is rejected 401
    const badAutoTry = await post('/api/auth/auto-login', {
      autoLoginToken: `${courierAutoToken.slice(0, -4)}XXXX`,
    });
    assert.equal(badAutoTry.status, 401);

    // Explicit logout clears bko_autologin cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    const setCookieHeader = logoutRes.headers.get('set-cookie') || '';
    assert.match(setCookieHeader, /bko_autologin=;/);

    // 21. Dynamic FAQ endpoint (/api/faq) responds cleanly (200 with Gemini items OR 503 structured error without leaking secrets)
    const faqRes = await get('/api/faq?category=client');
    assert.ok([200, 429, 502, 503].includes(faqRes.status));
    if (faqRes.status === 200) {
      assert.equal(faqRes.data.success, true);
      assert.ok(Array.isArray(faqRes.data.items) && faqRes.data.items.length > 0);
    } else {
      assert.equal(faqRes.data.success, false);
      assert.ok(typeof faqRes.data.error === 'string' && faqRes.data.error.length > 0);
      assert.equal(JSON.stringify(faqRes.data).includes('GEMINI_API_KEY'), false);
    }

    // 22. Google Maps Platform & Géolocalisation Bamako (Config, Reverse Geocode, Route Estimate, Courier GPS RBAC)
    const mapsConfigRes = await get('/api/maps/config');
    assert.equal(mapsConfigRes.status, 200);
    assert.equal(mapsConfigRes.data.mapId, 'DEMO_MAP_ID');
    assert.equal(mapsConfigRes.data.region, 'ML');
    assert.equal(mapsConfigRes.data.language, 'fr');

    const revGeoRes = await post('/api/maps/reverse-geocode', { lat: 12.6345, lng: -8.0265 });
    assert.equal(revGeoRes.status, 200);
    assert.equal(revGeoRes.data.success, true);
    assert.equal(revGeoRes.data.commune, 'Commune IV');

    const routeEstRes = await post('/api/maps/route-estimate', {
      origin: { lat: 12.6345, lng: -8.0265 },
      destination: { lat: 12.6132, lng: -7.9912 },
      travelMode: 'TWO_WHEELER',
    });
    assert.equal(routeEstRes.status, 200);
    assert.equal(routeEstRes.data.success, true);
    assert.ok(typeof routeEstRes.data.distanceKm === 'number' && routeEstRes.data.distanceKm > 0);
    assert.ok(typeof routeEstRes.data.durationMin === 'number' && routeEstRes.data.durationMin >= 5);

    // Unauthenticated or Client role MUST be blocked from posting courier GPS location
    const unauthLocRes = await post('/api/courier/location', { lat: 12.64, lng: -8.01 });
    assert.equal(unauthLocRes.status, 401);

    const clientLocRes = await post('/api/courier/location', { lat: 12.64, lng: -8.01 }, clientToken);
    assert.equal(clientLocRes.status, 403);

    const courierLocRes = await post('/api/courier/location', { lat: 12.6355, lng: -8.0211 }, c1Token);
    assert.equal(courierLocRes.status, 200);
    assert.equal(courierLocRes.data.success, true);
    assert.equal(courierLocRes.data.lat, 12.6355);
    assert.equal(courierLocRes.data.lng, -8.0211);

    // 23. Contrôle & Purge des comptes non vérifiés / non-Google (strictement réservé admin)
    const clientSummaryTry = await get('/api/admin/unverified-accounts-summary', clientToken);
    assert.equal(clientSummaryTry.status, 403);

    const clientPurgeTry = await post('/api/admin/purge-unverified-accounts', {}, clientToken);
    assert.equal(clientPurgeTry.status, 403);

    const adminSummaryRes = await get('/api/admin/unverified-accounts-summary', adminToken);
    assert.equal(adminSummaryRes.status, 200);
    assert.equal(adminSummaryRes.data.success, true);
    assert.equal(typeof adminSummaryRes.data.flaggedCount, 'number');

    const adminPurgeRes = await post('/api/admin/purge-unverified-accounts', {}, adminToken);
    assert.equal(adminPurgeRes.status, 200);
    assert.equal(adminPurgeRes.data.success, true);
    assert.ok(adminPurgeRes.data.protectedStaffCount >= 1);

    // Contrôle diagnostic des secrets côté admin (strictement RBAC 403 pour client, zéro fuite de secret)
    const clientHealthTry = await get('/api/admin/config-health', clientToken);
    assert.equal(clientHealthTry.status, 403);

    const adminConfigHealth = await get('/api/admin/config-health', adminToken);
    assert.equal(adminConfigHealth.status, 200);
    assert.equal(adminConfigHealth.data.success, true);
    assert.ok(adminConfigHealth.data.phoneAuth);
    assert.equal((adminConfigHealth.data as any).googleOAuth, undefined);
    assert.ok(adminConfigHealth.data.sms);

    // L'administrateur protégé reste connecté et fonctionnel après la purge
    const adminMeAfterPurge = await get('/api/auth/me', adminToken);
    assert.equal(adminMeAfterPurge.status, 200);
    assert.equal(adminMeAfterPurge.data.profile.role, 'admin');

    // 24. Matrice RBAC Admin complète : Admin = 200, Client & Livreur = 403, Anonyme = 401
    const protectedAdminGetEndpoints = [
      '/api/admin/clients?page=1&limit=10',
      '/api/admin/couriers?page=1&limit=10&status=all',
      '/api/admin/unverified-accounts-summary',
      '/api/admin/config-health',
      '/api/admin/db/overview',
      '/api/admin/db/rows?table=profiles&limit=5',
      '/api/admin/db/export-csv?table=orders',
    ];

    for (const endpoint of protectedAdminGetEndpoints) {
      const anonRes = await fetch(`${baseUrl}${endpoint}`);
      assert.equal(anonRes.status, 401, `Anonymous ${endpoint} must be 401`);

      const cliRes = await fetch(`${baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${clientToken}` },
      });
      assert.equal(cliRes.status, 403, `Client ${endpoint} must be 403`);

      const courRes = await fetch(`${baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${c1Token}` },
      });
      assert.equal(courRes.status, 403, `Courier ${endpoint} must be 403`);

      const admRes = await fetch(`${baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(admRes.status, 200, `Admin ${endpoint} must be 200`);
      const text = await admRes.text();
      assert.equal(text.includes('sb_secret_'), false);
    }

    // Mutations financières & tarification : Client & Livreur = 403, Admin = 200/201
    const clientExpTry = await post(
      '/api/admin/expenses',
      { title: 'Test fraude', category: 'autres', amount_fcfa: 1000 },
      clientToken
    );
    assert.equal(clientExpTry.status, 403);

    const courierPricingTry = await post(
      '/api/admin/pricing',
      { base_fee_fcfa: 100 },
      c1Token
    );
    assert.equal(courierPricingTry.status, 403);

    const adminExpOk = await post(
      '/api/admin/expenses',
      { title: 'Carburant flotte audit', category: 'carburant', amount_fcfa: 5000 },
      adminToken
    );
    assert.equal(adminExpOk.status, 201);
    assert.equal(adminExpOk.data.success, true);

    const adminPricingOk = await post(
      '/api/admin/pricing',
      { base_fee_fcfa: 1000, river_crossing_fee_fcfa: 1000 },
      adminToken
    );
    assert.equal(adminPricingOk.status, 200);
    assert.equal(adminPricingOk.data.success, true);

    // Bootstrap cloisonné par rôle
    const admBoot = await get('/api/data/bootstrap', adminToken);
    assert.equal(admBoot.status, 200);
    assert.equal(admBoot.data.success, true);

    // 25. Headers de sécurité HTTP, CORS sûr (zéro wildcard *) & CSP frame-ancestors AI Studio
    const secHealthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(secHealthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(secHealthRes.headers.get('content-security-policy') || '', /frame-ancestors/);
    assert.equal(secHealthRes.headers.get('access-control-allow-origin'), null);

    // 26. Intégration Zomloa SMS Gateway (remplace SMS_WEBHOOK_URL lorsque ZOMLOA_API_URL + KEY sont définis)
    const prevZomloaUrl = process.env.ZOMLOA_API_URL;
    const prevZomloaKey = process.env.ZOMLOA_API_KEY;
    const zomloaRequests: Array<{ headers: http.IncomingHttpHeaders; body: any }> = [];
    const zomloaMockServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        try {
          zomloaRequests.push({ headers: req.headers, body: JSON.parse(raw || '{}') });
        } catch {
          // ignore
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, id: 'zomloa-e2e-1' }));
      });
    });
    await new Promise<void>((resolve) => zomloaMockServer.listen(0, '127.0.0.1', () => resolve()));
    const zomAddr = zomloaMockServer.address();
    assert.ok(zomAddr && typeof zomAddr === 'object');
    try {
      process.env.ZOMLOA_API_URL = `http://127.0.0.1:${zomAddr.port}/v1/sms`;
      process.env.ZOMLOA_API_KEY = 'zomloa-e2e-secret-key';
      delete process.env.SMS_WEBHOOK_URL;

      const providersStatusRes = await get('/api/auth/providers-status');
      assert.equal(providersStatusRes.status, 200);
      assert.equal(providersStatusRes.data.phoneSmsConfigured, true);
      assert.equal(providersStatusRes.data.smsGatewayConfigured, true);
      assert.equal(providersStatusRes.data.zomloaConfigured, true);

      // RBAC SMS OTP : Anonyme -> 401, Client -> 403 SMS_AUTH_ADMIN_ONLY, Admin -> 200 via Zomloa
      const anonZomSend = await post('/api/auth/phone-otp/send', {
        phone: '+223 77 12 34 56',
        role: 'admin',
        purpose: 'admin_bind',
      });
      assert.equal(anonZomSend.status, 401);

      const clientZomSend = await post(
        '/api/auth/phone-otp/send',
        {
          phone: '+223 77 12 34 56',
          role: 'admin',
          purpose: 'admin_bind',
        },
        clientToken
      );
      assert.equal(clientZomSend.status, 403);
      assert.equal(clientZomSend.data.error_code, 'SMS_AUTH_ADMIN_ONLY');

      const zomSendRes = await post(
        '/api/auth/phone-otp/send',
        {
          phone: '+223 77 12 34 56',
          role: 'admin',
          purpose: 'admin_bind',
        },
        adminToken
      );
      assert.equal(zomSendRes.status, 200);
      assert.equal(zomSendRes.data.provider, 'zomloa');
      assert.equal(zomloaRequests.length, 1);
      assert.equal(zomloaRequests[0]?.headers['x-api-key'], 'zomloa-e2e-secret-key');
      assert.equal(zomloaRequests[0]?.body?.mobiles, '22377123456');
      assert.match(String(zomloaRequests[0]?.body?.sms || ''), /6\d{5}|\d{6}/);
      assert.match(String(zomloaRequests[0]?.body?.code || ''), /^\d{6}$/);

      const zomVerifyRes = await post(
        '/api/auth/phone-otp/verify',
        {
          challengeId: zomSendRes.data.challengeId,
          phone: '+223 77 12 34 56',
          code: zomloaRequests[0]?.body?.code,
        },
        adminToken
      );
      assert.equal(zomVerifyRes.status, 200);
      assert.ok(zomVerifyRes.data.phoneVerificationToken);
    } finally {
      if (prevZomloaUrl === undefined) delete process.env.ZOMLOA_API_URL;
      else process.env.ZOMLOA_API_URL = prevZomloaUrl;
      if (prevZomloaKey === undefined) delete process.env.ZOMLOA_API_KEY;
      else process.env.ZOMLOA_API_KEY = prevZomloaKey;
      process.env.SMS_WEBHOOK_URL = `http://127.0.0.1:${smsAddr.port}/sms-hook`;
      await new Promise<void>((resolve) => zomloaMockServer.close(() => resolve()));
    }

    // 27. Protection IDOR sur /api/auth/register-courier-application & assainissement SVG XSS
    const unauthAppTry = await post('/api/auth/register-courier-application', {
      userId: courier1Id,
      fullName: 'Hacker',
      phone: '+22371223344',
    });
    assert.equal(unauthAppTry.status, 401);

    const idorAppTry = await post(
      '/api/auth/register-courier-application',
      {
        userId: 'other-user-victim-uuid',
        fullName: 'Attaquant',
        phone: '+22371223344',
      },
      c1Token
    );
    assert.equal(idorAppTry.status, 403);

    const svgPayload = `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`;
    const c3Phone = '+223 75 11 22 33';
    const c3RegSvgBlocked = await post('/api/auth/register-courier', {
      fullName: 'Livreur XSS Test',
      phone: c3Phone,
      password: 'CourierPass2026!',
      commune: 'Commune I',
      quartier: 'Korofina',
      vehicleType: 'moto',
      vehiclePlate: 'ML-XSS-01',
      idDocumentType: 'NINA',
      idDocumentNumber: 'NINA-XSS-01',
      profilePhotoUrl: svgPayload,
    });
    assert.equal(c3RegSvgBlocked.status, 201);
    assert.equal(c3RegSvgBlocked.data.courier.profile_photo_url ?? null, null);

    // Upload document endpoint : bloque anonyme (401), client (403) et SVG (400)
    const uploadUnauth = await post('/api/courier/upload-document', {
      docType: 'profile_photo',
      dataUrl: svgPayload,
    });
    assert.equal(uploadUnauth.status, 401);

    const uploadClientTry = await post(
      '/api/courier/upload-document',
      { docType: 'profile_photo', dataUrl: svgPayload },
      clientToken
    );
    assert.equal(uploadClientTry.status, 403);

    const uploadSvgTry = await post(
      '/api/courier/upload-document',
      { docType: 'profile_photo', dataUrl: svgPayload },
      c1Token
    );
    assert.equal(uploadSvgTry.status, 400);

    // 28. Paiements : création facture Orange Money + vérification signature SHA-512 IPN PayDunya
    const prevPayDunyaMaster = process.env.PAYDUNYA_MASTER_KEY;
    try {
      process.env.PAYDUNYA_MASTER_KEY = 'e2e-paydunya-master-secret-2026';

      // Facture COD espèces (le client propriétaire obtient le reçu COD)
      const invoiceClientOk = await post(
        '/api/payments/create-invoice',
        { orderId: order.id },
        clientToken
      );
      assert.equal(invoiceClientOk.status, 200);
      assert.equal(invoiceClientOk.data.provider, 'cash');

      // Autre utilisateur non propriétaire refusé (403)
      const invoiceStealTry = await post(
        '/api/payments/create-invoice',
        { orderId: order.id },
        c1Token
      );
      assert.equal(invoiceStealTry.status, 403);

      // IPN PayDunya avec fausse signature -> 403
      const forgedIpn = await post('/api/payments/paydunya/ipn', {
        data: {
          hash: 'a'.repeat(128),
          status: 'completed',
          custom_data: { order_id: order.id },
        },
      });
      assert.equal(forgedIpn.status, 403);

      // IPN PayDunya avec signature SHA-512 valide -> 200
      const validIpnHash = crypto
        .createHash('sha512')
        .update('e2e-paydunya-master-secret-2026')
        .digest('hex');
      const validIpn = await post('/api/payments/paydunya/ipn', {
        data: {
          hash: validIpnHash,
          status: 'completed',
          custom_data: { order_id: order.id },
          receipt_identifier: 'PDY-E2E-9988',
        },
      });
      assert.equal(validIpn.status, 200);
      assert.equal(validIpn.data.success, true);

      const ordersAfterIpn = await get('/api/admin/db/rows?table=orders&limit=50', adminToken);
      assert.equal(ordersAfterIpn.status, 200);
      const updatedOrder = (ordersAfterIpn.data.rows || []).find((o: any) => o.id === order.id);
      assert.equal(updatedOrder?.payment_status, 'paye');
    } finally {
      if (prevPayDunyaMaster === undefined) delete process.env.PAYDUNYA_MASTER_KEY;
      else process.env.PAYDUNYA_MASTER_KEY = prevPayDunyaMaster;
    }

    // 29. Zomloa SMS Gateway v1 : Webhook DLR HMAC-SHA256, Idempotence, Notifications transactionnelles & RBAC Admin
    const prevZomUrl2 = process.env.ZOMLOA_API_URL;
    const prevZomKey2 = process.env.ZOMLOA_API_KEY;
    const prevZomSender2 = process.env.ZOMLOA_SENDER_ID;
    const prevZomSecret2 = process.env.ZOMLOA_WEBHOOK_SECRET;

    let zomV1Count = 0;
    const zomV1Server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        if (req.method === 'GET' && req.url === '/api/v1/gateway/sms/credit') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              responsecode: '200',
              responsemessage: 'Success',
              organizationId: 'org-bko-1',
              credit: 420,
              packname: 'Pro Mali',
            })
          );
          return;
        }
        if (req.method === 'POST' && req.url === '/api/v1/gateway/sms/send') {
          zomV1Count += 1;
          const msgId = `zom-tx-${zomV1Count}`;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              responsecode: '200',
              responsedescription: 'SMS accepted for delivery',
              messageId: msgId,
              status: 'SENT',
              totalUnits: 1,
            })
          );
          return;
        }
        res.writeHead(404);
        res.end('{}');
      });
    });
    await new Promise<void>((resolve) => zomV1Server.listen(0, '127.0.0.1', () => resolve()));
    const zomV1Addr = zomV1Server.address();
    assert.ok(zomV1Addr && typeof zomV1Addr === 'object');

    try {
      const whSecret = 'whsec_e2e_zomloa_secret_2026';
      process.env.ZOMLOA_API_URL = `http://127.0.0.1:${zomV1Addr.port}`;
      process.env.ZOMLOA_API_KEY = 'zs_live_e2e_api_key_secret';
      process.env.ZOMLOA_SENDER_ID = 'BKOLivraiso';
      process.env.ZOMLOA_WEBHOOK_SECRET = whSecret;

      // RBAC /api/admin/zomloa/credit
      const creditAnon = await get('/api/admin/zomloa/credit');
      assert.equal(creditAnon.status, 401);
      const creditClient = await get('/api/admin/zomloa/credit', clientToken);
      assert.equal(creditClient.status, 403);
      const creditAdmin = await get('/api/admin/zomloa/credit', adminToken);
      assert.equal(creditAdmin.status, 200);
      assert.equal(creditAdmin.data.credit, 420);
      assert.equal(creditAdmin.data.packname, 'Pro Mali');

      // Création commande déclenche SMS Zomloa avec statut initial SENT (jamais DELIVERED)
      const orderWithSmsRes = await post(
        '/api/orders/create',
        {
          client_name: 'Client SMS Test',
          client_phone: clientPhone,
          pickup_commune: 'Commune III',
          pickup_quartier: 'ACI 2000',
          pickup_address: 'Rue 120',
          pickup_contact_name: 'Client SMS Test',
          pickup_contact_phone: clientPhone,
          delivery_commune: 'Commune IV',
          delivery_quartier: 'Lafiabougou',
          delivery_address: 'Rue 45',
          delivery_contact_name: 'Destinataire SMS',
          delivery_contact_phone: '+223 76 99 88 77',
          parcel_description: 'Documents urgents',
          parcel_weight_kg: 1,
          payment_method: 'especes',
        },
        clientToken
      );
      assert.equal(orderWithSmsRes.status, 201);
      await new Promise((r) => setTimeout(r, 80));

      const eventsBeforeDlr = await get('/api/admin/zomloa/events', adminToken);
      assert.equal(eventsBeforeDlr.status, 200);
      const sentDispatch = (eventsBeforeDlr.data.dispatches || []).find(
        (d: any) => d.order_id === orderWithSmsRes.data.order.id
      );
      assert.ok(sentDispatch);
      assert.equal(sentDispatch.delivery_status, 'SENT');
      assert.ok(sentDispatch.provider_message_id);

      // GET /api/webhooks/zomloa -> 405
      const getWebhook = await fetch(`${baseUrl}/api/webhooks/zomloa`);
      assert.equal(getWebhook.status, 405);

      const deliveredPayload = JSON.stringify({
        event: 'delivered',
        timestamp: '2026-12-01T11:00:00.000Z',
        data: {
          messageId: sentDispatch.provider_message_id,
          recipientMobile: '22376998877',
          senderId: 'BKOLivraiso',
          units: 1,
          status: 'DELIVERED',
          deliveredAt: '2026-12-01T11:00:05.000Z',
          failureReason: null,
        },
      });

      // Signature signée avec ZOMLOA_API_KEY au lieu de ZOMLOA_WEBHOOK_SECRET -> 401
      const wrongSecretSig = crypto
        .createHmac('sha256', process.env.ZOMLOA_API_KEY)
        .update(deliveredPayload)
        .digest('hex');
      const forgedWebhook = await fetch(`${baseUrl}/api/webhooks/zomloa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zomloa-Signature': wrongSecretSig,
        },
        body: deliveredPayload,
      });
      assert.equal(forgedWebhook.status, 401);

      // Événement non autorisé mais signé -> 403
      const unsupportedPayload = JSON.stringify({
        event: 'sms.queued',
        data: { messageId: 'msg-unsupported', recipientMobile: '22376000000' },
      });
      const unsupportedSig = crypto.createHmac('sha256', whSecret).update(unsupportedPayload).digest('hex');
      const unsupportedWebhook = await fetch(`${baseUrl}/api/webhooks/zomloa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zomloa-Signature': unsupportedSig,
          'X-Zomloa-Event': 'sms.queued',
        },
        body: unsupportedPayload,
      });
      assert.equal(unsupportedWebhook.status, 403);

      // Webhook valide delivered -> passe le dispatch à DELIVERED + idempotence sur doublon
      const validSig = crypto.createHmac('sha256', whSecret).update(deliveredPayload).digest('hex');
      const okWebhook = await fetch(`${baseUrl}/api/webhooks/zomloa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zomloa-Signature': validSig,
          'X-Zomloa-Event': 'sms.delivered',
        },
        body: deliveredPayload,
      });
      assert.equal(okWebhook.status, 200);
      const okWebhookData = await okWebhook.json();
      assert.equal(okWebhookData.duplicate, false);
      assert.equal(okWebhookData.deliveryStatus, 'DELIVERED');

      // Rejeu en double (idempotence) -> duplicate: true
      const replayWebhook = await fetch(`${baseUrl}/api/webhooks/zomloa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zomloa-Signature': validSig,
        },
        body: deliveredPayload,
      });
      assert.equal(replayWebhook.status, 200);
      const replayData = await replayWebhook.json();
      assert.equal(replayData.duplicate, true);

      // Webhook sms.failed
      const failedPayload = JSON.stringify({
        event: 'sms.failed',
        timestamp: '2026-12-01T11:02:00.000Z',
        data: {
          messageId: 'zom-tx-failed-e2e',
          recipientMobile: '22376000099',
          status: 'FAILED',
          failureReason: 'Operator rejected',
        },
      });
      const failedSig = crypto.createHmac('sha256', whSecret).update(failedPayload).digest('hex');
      const failedRes = await fetch(`${baseUrl}/api/webhooks/zomloa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Zomloa-Signature': failedSig,
          'X-Zomloa-Event': 'sms.failed',
        },
        body: failedPayload,
      });
      assert.equal(failedRes.status, 200);
      const failedJson = await failedRes.json();
      assert.equal(failedJson.deliveryStatus, 'FAILED');

      const eventsAfterDlr = await get('/api/admin/zomloa/events', adminToken);
      assert.equal(eventsAfterDlr.status, 200);
      const updatedDispatch = (eventsAfterDlr.data.dispatches || []).find(
        (d: any) => d.provider_message_id === sentDispatch.provider_message_id
      );
      assert.equal(updatedDispatch?.delivery_status, 'DELIVERED');
      assert.equal(
        (eventsAfterDlr.data.events || []).filter(
          (e: any) => e.provider_message_id === sentDispatch.provider_message_id
        ).length,
        1
      );

      // Désactivation explicite du webhook -> HTTP 410 (au lieu d'un 500)
      delete process.env.ZOMLOA_WEBHOOK_SECRET;
      const disabledWebhookRes = await fetch(`${baseUrl}/api/webhooks/zomloa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: deliveredPayload,
      });
      assert.equal(disabledWebhookRes.status, 410);
      const disabledWebhookJson = await disabledWebhookRes.json();
      assert.equal(disabledWebhookJson.disabled, true);
    } finally {
      if (prevZomUrl2 === undefined) delete process.env.ZOMLOA_API_URL;
      else process.env.ZOMLOA_API_URL = prevZomUrl2;
      if (prevZomKey2 === undefined) delete process.env.ZOMLOA_API_KEY;
      else process.env.ZOMLOA_API_KEY = prevZomKey2;
      if (prevZomSender2 === undefined) delete process.env.ZOMLOA_SENDER_ID;
      else process.env.ZOMLOA_SENDER_ID = prevZomSender2;
      if (prevZomSecret2 === undefined) delete process.env.ZOMLOA_WEBHOOK_SECRET;
      else process.env.ZOMLOA_WEBHOOK_SECRET = prevZomSecret2;
      await new Promise<void>((resolve) => zomV1Server.close(() => resolve()));
    }

    // 25. Portefeuille Prépayé Livreur & Commission Plateforme (20 % / 80 %) + Blocage Espèces
    const walletUnauth = await get('/api/wallet/summary');
    assert.equal(walletUnauth.status, 401);

    const walletClientForbidden = await get('/api/wallet/summary', clientToken);
    assert.equal(walletClientForbidden.status, 403);

    const policyNonAdminForbidden = await post(
      '/api/admin/wallet-policy',
      { requirePositiveWalletForCash: true, minWalletBalanceFcfa: 0, ownerOrangeMoneyNumber: '+223 76 11 22 33' },
      c2Token
    );
    assert.equal(policyNonAdminForbidden.status, 403);

    const policySave = await post(
      '/api/admin/wallet-policy',
      { requirePositiveWalletForCash: true, minWalletBalanceFcfa: 0, ownerOrangeMoneyNumber: '+223 76 11 22 33' },
      adminToken
    );
    assert.equal(policySave.status, 200);
    assert.equal(policySave.data.policy.requirePositiveWalletForCash, true);
    assert.equal(policySave.data.policy.ownerOrangeMoneyNumber, '+223 76 11 22 33');

    // Ré-approuver courier2 (mis en info_requise à l'étape 17) avec le taux par défaut 80 %
    const reapprove2 = await post(
      '/api/auth/courier-status',
      { courierId: courier2Id, status: 'approuve', commissionRatePercent: 80 },
      adminToken
    );
    assert.equal(reapprove2.status, 200);
    assert.equal(reapprove2.data.courier.status, 'approuve');
    assert.equal(reapprove2.data.courier.commission_rate_percent, 80);

    // Créer une commande en espèces (2 000 FCFA -> 20% = 400 FCFA commission plateforme pour courier2 à 80%)
    const cashOrderRes = await post(
      '/api/orders/create',
      {
        pickup_commune: 'Commune IV',
        pickup_quartier: 'ACI 2000',
        pickup_address: 'Rue 300',
        pickup_contact_name: 'Client Cash',
        pickup_contact_phone: '+22376999900',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Rue 200',
        delivery_contact_name: 'Dest Cash',
        delivery_contact_phone: '+22376888800',
        parcel_description: 'Test commission 20%',
        delivery_fee_fcfa: 2000,
        payment_method: 'especes',
      },
      clientToken
    );
    assert.equal(cashOrderRes.status, 201);
    const cashOrder = cashOrderRes.data.order;

    // Courier2 a un solde <= 0 -> bloqué pour les courses espèces (403 INSUFFICIENT_WALLET_BALANCE)
    const blockedCashAccept = await post(
      '/api/orders/accept-mission',
      { orderId: cashOrder.id, courierId: courier2Id },
      c2Token
    );
    assert.equal(blockedCashAccept.status, 403);
    assert.equal(blockedCashAccept.data.error_code, 'INSUFFICIENT_WALLET_BALANCE');

    // L'administrateur crédite +5 000 FCFA au solde de courier2 -> il peut accepter et livrer
    const topupRes = await post(
      '/api/admin/courier-wallet/topup',
      { courierId: courier2Id, amountFcfa: 5000, reference: 'OM-RECHARGE-E2E-01', method: 'orange_money' },
      adminToken
    );
    assert.equal(topupRes.status, 200);

    const allowedCashAccept = await post(
      '/api/orders/accept-mission',
      { orderId: cashOrder.id, courierId: courier2Id },
      c2Token
    );
    assert.equal(allowedCashAccept.status, 200);

    const cashPickupRes = await post(
      '/api/orders/update-status',
      { orderId: cashOrder.id, courierId: courier2Id, newStatus: 'recuperation_effectuee' },
      c2Token
    );
    assert.equal(cashPickupRes.status, 200);
    const cashTransitRes = await post(
      '/api/orders/update-status',
      { orderId: cashOrder.id, courierId: courier2Id, newStatus: 'en_livraison' },
      c2Token
    );
    assert.equal(cashTransitRes.status, 200);
    const cashOtpRes = await post(
      '/api/orders/confirm-delivery-otp',
      { orderId: cashOrder.id, courierId: courier2Id, otpCode: cashOrder.otp_code },
      c2Token
    );
    assert.equal(cashOtpRes.status, 200);
    assert.equal(cashOtpRes.data.courierEarningsFcfa, 1600);

    const c2WalletSummary = await get('/api/wallet/summary', c2Token);
    assert.equal(c2WalletSummary.status, 200);
    assert.equal(c2WalletSummary.data.role, 'livreur');
    assert.equal(c2WalletSummary.data.policy.ownerOrangeMoneyNumber, '+223 76 11 22 33');
    // 5000 topup - 20% of 2000 (400) = 4600 (or 4600 minus 400 if c2 also delivered earlier order)
    assert.ok(c2WalletSummary.data.ledger.walletBalanceFcfa <= 4600);
    assert.ok(c2WalletSummary.data.ledger.walletTopupsFcfa === 5000);

    const adminWalletSummary = await get('/api/wallet/summary', adminToken);
    assert.equal(adminWalletSummary.status, 200);
    assert.ok(adminWalletSummary.data.platformSummary.platformCommissionTotalFcfa >= 400);
    assert.ok(adminWalletSummary.data.platformSummary.totalTopupsReceivedFcfa >= 5000);

    // 26. Phase 1-3 : Confidentialité Tracking GPS, Anti-Spoofing, Batch Offline, Cache Routes & CORS Capacitor
    // Créer une commande active en cours de mission pour vérifier le partage GPS temps réel
    const activeOrderRes = await post(
      '/api/orders/create',
      {
        pickup_commune: 'Commune IV',
        pickup_quartier: 'ACI 2000',
        pickup_address: 'Rue GPS 1',
        pickup_contact_name: 'Client Live GPS',
        pickup_contact_phone: '+22376999900',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Rue GPS 2',
        delivery_contact_name: 'Dest Live GPS',
        delivery_contact_phone: '+22376888800',
        parcel_description: 'Colis Suivi Live',
        delivery_fee_fcfa: 1500,
        payment_method: 'especes',
      },
      clientToken
    );
    assert.equal(activeOrderRes.status, 201);
    const activeOrder = activeOrderRes.data.order;

    const acceptActiveRes = await post(
      '/api/orders/accept-mission',
      { orderId: activeOrder.id, courierId: courier2Id },
      c2Token
    );
    assert.equal(acceptActiveRes.status, 200);

    const baseT = Date.now() - 20_000;
    const c2LivePost = await post(
      '/api/courier/location',
      {
        lat: 12.625,
        lng: -8.005,
        heading: 90,
        speedKmh: 28,
        accuracyMeters: 12,
        recordedAt: new Date(baseT).toISOString(),
        isBackground: true,
      },
      c2Token
    );
    assert.equal(c2LivePost.status, 200);
    assert.equal(c2LivePost.data.success, true);

    // Anonyme : les coordonnées exactes du livreur doivent être masquées (liveGpsRestricted: true)
    const anonTrack = await get(`/api/tracking/${activeOrder.tracking_number}`);
    assert.equal(anonTrack.status, 200);
    assert.equal(anonTrack.data.found, true);
    assert.equal(anonTrack.data.liveGpsRestricted, true);
    assert.equal(anonTrack.data.courier_lat, undefined);
    assert.equal(anonTrack.data.courier_lng, undefined);

    // Client propriétaire & Admin : accès complet aux coordonnées GPS temps réel tant que la course est active
    const ownerTrack = await get(`/api/tracking/${activeOrder.tracking_number}`, clientToken);
    assert.equal(ownerTrack.status, 200);
    assert.equal(ownerTrack.data.liveGpsRestricted, false);
    assert.equal(ownerTrack.data.courier_lat, 12.625);
    assert.equal(ownerTrack.data.courier_lng, -8.005);

    const adminTrack = await get(`/api/tracking/${activeOrder.tracking_number}`, adminToken);
    assert.equal(adminTrack.status, 200);
    assert.equal(adminTrack.data.liveGpsRestricted, false);
    assert.equal(adminTrack.data.courier_lat, 12.625);

    // Une commande déjà livrée ne divulgue plus la position GPS temps réel du livreur
    const deliveredTrack = await get(`/api/tracking/${cashOrder.tracking_number}`, clientToken);
    assert.equal(deliveredTrack.status, 200);
    assert.equal(deliveredTrack.data.courier_lat, undefined);

    // Anti-spoofing : hors Mali + téléportation impossible rejetés
    const outOfMaliPost = await post(
      '/api/courier/location',
      { lat: 48.8566, lng: 2.3522, accuracyMeters: 10 },
      c2Token
    );
    assert.equal(outOfMaliPost.status, 400);
    assert.equal(outOfMaliPost.data.error_code, 'OUT_OF_SERVICE_BOUNDS');

    const teleportPost = await post(
      '/api/courier/location',
      {
        lat: 16.271,
        lng: -0.044,
        accuracyMeters: 15,
        recordedAt: new Date(baseT + 5000).toISOString(),
      },
      c2Token
    );
    assert.equal(teleportPost.status, 400);
    assert.equal(teleportPost.data.error_code, 'IMPLAUSIBLE_TELEPORT');

    // Synchronisation par lot (offline queue) : interdite aux clients, valide pour livreur approuvé
    const clientBatchTry = await post(
      '/api/courier/location/batch',
      { points: [{ lat: 12.626, lng: -8.004, recordedAt: new Date(baseT + 6000).toISOString() }] },
      clientToken
    );
    assert.equal(clientBatchTry.status, 403);

    const c2BatchOk = await post(
      '/api/courier/location/batch',
      {
        points: [
          {
            lat: 12.6255,
            lng: -8.0045,
            heading: 45,
            speedKmh: 24,
            accuracyMeters: 10,
            recordedAt: new Date(baseT + 7000).toISOString(),
            isBackground: true,
          },
          {
            lat: 12.626,
            lng: -8.004,
            heading: 50,
            speedKmh: 26,
            accuracyMeters: 9,
            recordedAt: new Date(baseT + 14000).toISOString(),
            isBackground: true,
          },
        ],
      },
      c2Token
    );
    assert.equal(c2BatchOk.status, 200);
    assert.equal(c2BatchOk.data.success, true);
    assert.equal(c2BatchOk.data.acceptedCount, 2);

    // Cache serveur TTL ou fallback Haversine déterministe sur /api/maps/route-estimate
    const routePayload = {
      origin: { lat: 12.6411, lng: -8.0122 },
      destination: { lat: 12.6155, lng: -7.9888 },
      travelMode: 'TWO_WHEELER',
    };
    const r1 = await post('/api/maps/route-estimate', routePayload);
    assert.equal(r1.status, 200);
    assert.equal(r1.data.success, true);
    const r2 = await post('/api/maps/route-estimate', routePayload);
    assert.equal(r2.status, 200);
    if (r1.data.source === 'google-routes-v2') {
      assert.equal(r2.data.cached, true);
    } else {
      assert.equal(r2.data.source, 'haversine-fallback');
      assert.equal(r2.data.distanceKm, r1.data.distanceKm);
    }

    // Politique CORS : Capacitor natif autorisé, domaine inconnu bloqué
    const capCorsRes = await fetch(`${baseUrl}/api/maps/config`, {
      headers: { Origin: 'capacitor://localhost' },
    });
    assert.equal(capCorsRes.headers.get('access-control-allow-origin'), 'capacitor://localhost');

    const httpsCapCorsRes = await fetch(`${baseUrl}/api/maps/config`, {
      headers: { Origin: 'https://localhost' },
    });
    assert.equal(httpsCapCorsRes.headers.get('access-control-allow-origin'), 'https://localhost');

    const evilCorsRes = await fetch(`${baseUrl}/api/maps/config`, {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(evilCorsRes.headers.get('access-control-allow-origin'), null);

    // 27. Cycle complet Taxi / Transport de passagers (création sans contact destination, tarif serveur, suivi, acceptation, OTP)
    const taxiCreateRes = await post(
      '/api/orders/create',
      {
        service_type: 'transport_taxi',
        passenger_count: 3,
        ride_vehicle_preference: 'voiture',
        pickup_commune: 'Commune IV',
        pickup_quartier: 'Hamdallaye ACI 2000',
        pickup_address: 'Devant Hôtel Radisson',
        pickup_contact_name: 'Aminata Diallo',
        pickup_contact_phone: '+223 76 44 55 66',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Pont des Martyrs sud',
        parcel_description: 'Avec 1 valise cabine',
        payment_method: 'especes',
      },
      clientToken
    );
    assert.equal(taxiCreateRes.status, 201);
    const taxiOrder = taxiCreateRes.data.order;
    assert.equal(taxiOrder.service_type, 'transport_taxi');
    assert.equal(taxiOrder.passenger_count, 3);
    assert.equal(taxiOrder.ride_vehicle_preference, 'voiture');
    // Commune IV -> Commune V (2000) + Voiture (500) + 3e passager (250) = 2750 FCFA
    assert.equal(taxiOrder.delivery_fee_fcfa, 2750);
    // Destination contact falls back cleanly to passenger contact
    assert.equal(taxiOrder.delivery_contact_name, 'Aminata Diallo');
    assert.equal(taxiOrder.delivery_contact_phone, '+223 76 44 55 66');

    const taxiTrackRes = await get(`/api/tracking/${encodeURIComponent(taxiOrder.tracking_number)}`, clientToken);
    assert.equal(taxiTrackRes.status, 200);
    assert.equal(taxiTrackRes.data.found, true);
    assert.equal(taxiTrackRes.data.service_type, 'transport_taxi');
    assert.equal(taxiTrackRes.data.passenger_count, 3);
    assert.equal(taxiTrackRes.data.ride_vehicle_preference, 'voiture');

    const taxiAcceptRes = await post(
      '/api/orders/accept-mission',
      { orderId: taxiOrder.id, courierId: courier2Id },
      c2Token
    );
    assert.equal(taxiAcceptRes.status, 200);
    assert.equal(taxiAcceptRes.data.order.service_type, 'transport_taxi');
    assert.equal(taxiAcceptRes.data.order.otp_code, undefined);

    const taxiPickupRes = await post(
      '/api/orders/update-status',
      { orderId: taxiOrder.id, courierId: courier2Id, newStatus: 'recuperation_effectuee' },
      c2Token
    );
    assert.equal(taxiPickupRes.status, 200);
    assert.equal(taxiPickupRes.data.order.status, 'recuperation_effectuee');

    const taxiTransitRes = await post(
      '/api/orders/update-status',
      { orderId: taxiOrder.id, courierId: courier2Id, newStatus: 'en_livraison' },
      c2Token
    );
    assert.equal(taxiTransitRes.status, 200);

    const taxiOtpRes = await post(
      '/api/orders/confirm-delivery-otp',
      { orderId: taxiOrder.id, courierId: courier2Id, otpCode: taxiOrder.otp_code },
      c2Token
    );
    assert.equal(taxiOtpRes.status, 200);
    assert.equal(taxiOtpRes.data.order.status, 'livree');
    // 80% of 2750 FCFA = 2200 FCFA
    assert.equal(taxiOtpRes.data.courierEarningsFcfa, 2200);

    // 28. Export ZIP complet réservé à l'administrateur (401 anonyme, 403 client/livreur, 200 PKZIP valide sans .env)
    const anonZipRes = await fetch(`${baseUrl}/api/admin/export-project-zip`);
    assert.equal(anonZipRes.status, 401);

    const cliZipRes = await fetch(`${baseUrl}/api/admin/export-project-zip`, {
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    assert.equal(cliZipRes.status, 403);

    const courZipRes = await fetch(`${baseUrl}/api/admin/export-project-zip`, {
      headers: { Authorization: `Bearer ${c1Token}` },
    });
    assert.equal(courZipRes.status, 403);

    const adminZipRes = await fetch(`${baseUrl}/api/admin/export-project-zip`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminZipRes.status, 200);
    assert.match(adminZipRes.headers.get('content-type') || '', /application\/zip/);
    const zipBytes = Buffer.from(await adminZipRes.arrayBuffer());
    assert.equal(zipBytes.readUInt32LE(0), 0x04034b50);
    assert.ok(zipBytes.includes(Buffer.from('bko-livraison/package.json', 'utf8')));
    assert.ok(zipBytes.includes(Buffer.from('bko-livraison/database/13_taxi_transport_service.sql', 'utf8')));
    assert.equal(zipBytes.includes(Buffer.from('bko-livraison/.env\0', 'utf8')), false);
    assert.equal(zipBytes.includes(Buffer.from('sb_secret_', 'utf8')), false);

    // 29. BKO-LIVRAISON SOC & CYBERSECURITY CENTER : RBAC strict (401/403), détection, workflow incidents/alertes, SHA-256, rapports CSV
    const unauthSocRes = await get('/api/admin/soc/overview');
    assert.equal(unauthSocRes.status, 401);

    const cliSocRes = await get('/api/admin/soc/overview', clientToken);
    assert.equal(cliSocRes.status, 403);

    const courSocRes = await get('/api/admin/soc/incidents', c1Token);
    assert.equal(courSocRes.status, 403);

    const adminSocOverview = await get('/api/admin/soc/overview', adminToken);
    assert.equal(adminSocOverview.status, 200);
    assert.equal(adminSocOverview.data.success, true);
    assert.equal(typeof adminSocOverview.data.availabilityPercent, 'number');
    assert.ok(adminSocOverview.data.services.app);
    assert.ok(adminSocOverview.data.telemetry.runtimeEnvironment.nodeVersion);

    // Vérifier qu'une tentative non autorisée a bien été détectée dans les incidents & le journal d'audit SHA-256
    const incListRes = await get('/api/admin/soc/incidents', adminToken);
    assert.equal(incListRes.status, 200);
    assert.ok(incListRes.data.incidents.length >= 1);
    const firstInc = incListRes.data.incidents[0];

    const patchIncHttp = await fetch(`${baseUrl}/api/admin/soc/incidents/${encodeURIComponent(firstInc.id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'INVESTIGATING', note: 'Analyse L3 SOC effectuée' }),
    });
    assert.equal(patchIncHttp.status, 200);
    const patchIncJson = await patchIncHttp.json();
    assert.equal(patchIncJson.incident.status, 'INVESTIGATING');
    assert.ok(patchIncJson.incident.intervention_history.length >= 1);

    const alertsRes = await get('/api/admin/soc/alerts', adminToken);
    assert.equal(alertsRes.status, 200);
    if (alertsRes.data.alerts.length > 0) {
      const al = alertsRes.data.alerts[0];
      const ackRes = await post(
        `/api/admin/soc/alerts/${encodeURIComponent(al.id)}/ack`,
        { status: 'ACKNOWLEDGED', note: 'Pris en charge SOC' },
        adminToken
      );
      assert.equal(ackRes.status, 200);
      assert.equal(ackRes.data.alert.status, 'ACKNOWLEDGED');
    }

    const auditVerifyRes = await get('/api/admin/soc/audit-verify?limit=100', adminToken);
    assert.equal(auditVerifyRes.status, 200);
    assert.equal(auditVerifyRes.data.verification.intact, true);
    assert.ok(auditVerifyRes.data.verification.checkedCount >= 1);
    assert.ok(
      auditVerifyRes.data.entries.some((e: any) => e.action_type === 'SOC_UNAUTHORIZED_ACCESS' && e.outcome === 'DENIED')
    );

    // Rapports & CSV
    const repRes = await get('/api/admin/soc/reports?period=daily', adminToken);
    assert.equal(repRes.status, 200);
    assert.equal(repRes.data.report.period, 'daily');
    assert.ok(typeof repRes.data.report.observed_metrics.total_http_requests === 'number');

    const csvExportRes = await fetch(`${baseUrl}/api/admin/soc/reports/export?period=weekly`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csvExportRes.status, 200);
    assert.match(csvExportRes.headers.get('content-type') || '', /text\/csv/);
    const csvText = await csvExportRes.text();
    assert.match(csvText, /BKO-Livraison SOC \(WEEKLY\)/);

    // Config SOC GET + PUT
    const putCfgHttp = await fetch(`${baseUrl}/api/admin/soc/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ gps_stale_threshold_seconds: 240, max_failed_logins_window: 6 }),
    });
    assert.equal(putCfgHttp.status, 200);
    const putCfgJson = await putCfgHttp.json();
    assert.equal(putCfgJson.config.gps_stale_threshold_seconds, 240);
    assert.equal(putCfgJson.config.max_failed_logins_window, 6);

    // 30. MODULES 1 À 10 : Envoi personnalisé, Photos, Tarification réelle, Sécurité articles, Planification UTC+0 Mali, Conflit créneau, Refus livreur & Annulation
    const client2Token = cli2EmailLogin.data.token as string;
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    // RBAC strict : client et livreur bloqués sur les endpoints admin catalogue / créneaux / conformité
    const cliCatForbidden = await post('/api/admin/categories', { label: 'Pirate' }, clientToken);
    assert.equal(cliCatForbidden.status, 403);
    const courSlotForbidden = await post(
      '/api/admin/slots',
      { slot_date: '2030-05-15', start_time: '09:00', end_time: '11:00', max_capacity: 2 },
      c1Token
    );
    assert.equal(courSlotForbidden.status, 403);

    // Tarifs non configurés -> devis indique configured:false et création personnalisée bloquée (422 PRICING_NOT_CONFIGURED)
    setTestPricingRuleForE2e(null);
    const unconfiguredQuoteRes = await post(
      '/api/orders/quote',
      {
        pickup_commune: 'Commune IV',
        delivery_commune: 'Commune V',
        delivery_mode: 'immediate',
        items: [
          {
            category_id: 'cat-documents-dossiers',
            category_label: 'Documents et dossiers',
            is_custom_item: false,
            item_name: 'Contrats signés',
            quantity: 1,
            description: 'Dossier A4 scellé',
            weight_kg: 1,
            photo_paths: [],
          },
        ],
      },
      clientToken
    );
    assert.equal(unconfiguredQuoteRes.status, 200);
    assert.equal(unconfiguredQuoteRes.data.configured, false);

    const blockedUnconfiguredCreate = await post(
      '/api/orders/create',
      {
        pickup_commune: 'Commune IV',
        pickup_quartier: 'Hamdallaye ACI 2000',
        pickup_address: 'Place CAN',
        pickup_contact_name: 'Aminata Diallo',
        pickup_contact_phone: '+223 76 44 55 66',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Rue 14',
        delivery_contact_name: 'Oumar Keita',
        delivery_contact_phone: '+223 66 55 44 33',
        delivery_mode: 'immediate',
        items: [
          {
            category_id: 'cat-documents-dossiers',
            category_label: 'Documents et dossiers',
            is_custom_item: false,
            item_name: 'Contrats signés',
            quantity: 1,
            description: 'Dossier A4 scellé',
            weight_kg: 1,
            photo_paths: [],
          },
        ],
      },
      clientToken
    );
    assert.equal(blockedUnconfiguredCreate.status, 422);
    assert.equal(blockedUnconfiguredCreate.data.error_code, 'PRICING_NOT_CONFIGURED');

    // Admin configure les tarifs réels
    const adminPricingRes = await post(
      '/api/admin/pricing',
      {
        id: 'price-default-bko',
        name: 'Tarif Réel Bamako 2026',
        base_fee_fcfa: 1500,
        price_per_km_fcfa: 100,
        river_crossing_fee_fcfa: 500,
        peripherie_extra_fcfa: 1000,
        free_weight_kg: 2,
        extra_weight_per_kg_fcfa: 300,
        volume_threshold_cm3: 50000,
        volume_surcharge_fcfa: 400,
        immediate_fee_fcfa: 0,
        scheduled_fee_fcfa: 250,
        extra_service_fee_fcfa: 150,
        min_order_fee_fcfa: 2000,
      },
      adminToken
    );
    assert.equal(adminPricingRes.status, 200);
    assert.equal(adminPricingRes.data.pricingConfigured, true);
    assert.match(
      String(adminPricingRes.data.pricingRule?.id || ''),
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    // Upload photo colis PNG valide + rejet SVG
    const svgRejectRes = await post(
      '/api/orders/upload-photo',
      { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
      clientToken
    );
    assert.equal(svgRejectRes.status, 400);

    const pngUploadRes = await post(
      '/api/orders/upload-photo',
      { dataUrl: tinyPngDataUrl },
      clientToken
    );
    assert.equal(pngUploadRes.status, 201);
    assert.ok(pngUploadRes.data.path);
    const uploadedPhotoPath = pngUploadRes.data.path as string;

    // Devis réel avec distance_km=6, 4kg (>2kg => 2*300=600), volume 60000 (>50000 => +400), Commune IV->V (+500), scheduled (+250), extra (+150) => 4000 FCFA
    const configuredQuoteRes = await post(
      '/api/orders/quote',
      {
        pickup_commune: 'Commune IV',
        delivery_commune: 'Commune V',
        distance_km: 6,
        delivery_mode: 'scheduled',
        items: [
          {
            category_id: 'cat-telephones-accessoires',
            category_label: 'Téléphones et accessoires',
            is_custom_item: false,
            item_name: 'Smartphone scellé',
            quantity: 1,
            description: 'Téléphone neuf dans sa boîte',
            weight_kg: 1.5,
            length_cm: 20,
            width_cm: 10,
            height_cm: 5,
            photo_paths: [uploadedPhotoPath],
          },
          {
            is_custom_item: true,
            custom_item_name: 'Imprimante thermique',
            quantity: 1,
            description: 'Équipement bureautique protégé',
            weight_kg: 2.5,
            length_cm: 50,
            width_cm: 40,
            height_cm: 30, // 60 000 + 1 000 = 61 000 cm3
            photo_paths: [],
          },
        ],
      },
      clientToken
    );
    assert.equal(configuredQuoteRes.status, 200);
    assert.equal(configuredQuoteRes.data.configured, true);
    assert.equal(configuredQuoteRes.data.breakdown.total_fcfa, 4000);

    // Article interdit bloquant ("essence") -> 422 PROHIBITED_ITEM_DETECTED
    const prohibitedOrderRes = await post(
      '/api/orders/create',
      {
        pickup_commune: 'Commune IV',
        pickup_quartier: 'Hamdallaye ACI 2000',
        pickup_address: 'Place CAN',
        pickup_contact_name: 'Aminata Diallo',
        pickup_contact_phone: '+223 76 44 55 66',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Rue 14',
        delivery_contact_name: 'Oumar Keita',
        delivery_contact_phone: '+223 66 55 44 33',
        delivery_mode: 'immediate',
        items: [
          {
            category_id: 'cat-autres-articles',
            category_label: 'Autres articles',
            is_custom_item: false,
            item_name: 'Bidon carburant',
            quantity: 1,
            description: 'Bidon d essence 10L',
            weight_kg: 10,
            photo_paths: [],
          },
        ],
      },
      clientToken
    );
    assert.equal(prohibitedOrderRes.status, 422);
    assert.equal(prohibitedOrderRes.data.error_code, 'PROHIBITED_ITEM_DETECTED');

    // Création commande personnalisée multi-articles + "Autre chose" + photo + idempotency_key
    const customIdemKey = `idem-${Date.now()}`;
    const customPayload = {
      idempotency_key: customIdemKey,
      pickup_commune: 'Commune IV',
      pickup_quartier: 'Hamdallaye ACI 2000',
      pickup_address: 'Avenue du Mali, Immeuble Koulouba',
      pickup_lat: 12.6392,
      pickup_lng: -8.0029,
      pickup_contact_name: 'Aminata Diallo',
      pickup_contact_phone: '+223 76 44 55 66',
      pickup_instructions: 'Appeler à la barrière avant d’entrer',
      delivery_commune: 'Commune V',
      delivery_quartier: 'Badalabougou',
      delivery_address: 'Villa 22 près du Fleuve',
      delivery_lat: 12.6075,
      delivery_lng: -7.9912,
      delivery_contact_name: 'Oumar Keita',
      delivery_contact_phone: '+223 66 55 44 33',
      delivery_instructions: 'Remettre uniquement au destinataire contre OTP',
      estimated_distance_km: 6,
      delivery_mode: 'immediate',
      items: [
        {
          category_id: 'cat-documents-dossiers',
          category_label: 'Documents et dossiers',
          is_custom_item: false,
          item_name: 'Dossier bancaire',
          quantity: 1,
          description: 'Enveloppe kraft scellée',
          weight_kg: 1,
          photo_paths: [uploadedPhotoPath],
          courier_notes: 'Garder au sec',
        },
        {
          is_custom_item: true,
          custom_item_name: 'Coffret cadeau artisanal',
          quantity: 1,
          description: 'Boîte artisanale fragile',
          weight_kg: 1,
          length_cm: 30,
          width_cm: 20,
          height_cm: 10,
          photo_paths: [],
        },
      ],
    };

    const customOrderRes = await post('/api/orders/create', customPayload, clientToken);
    assert.equal(customOrderRes.status, 201);
    const customOrder = customOrderRes.data.order;
    assert.equal(customOrder.items.length, 2);
    assert.equal(customOrder.pickup_instructions, 'Appeler à la barrière avant d’entrer');
    assert.equal(customOrder.delivery_instructions, 'Remettre uniquement au destinataire contre OTP');

    // Déduplication idempotente sur même client + idempotency_key
    const dupOrderRes = await post('/api/orders/create', customPayload, clientToken);
    assert.equal(dupOrderRes.status, 200);
    assert.equal(dupOrderRes.data.deduplicated, true);
    assert.equal(dupOrderRes.data.order.id, customOrder.id);

    // Résolution sécurisée des URLs photo (propriétaire OK, autre client 403)
    const ownerPhotoUrls = await post(
      '/api/orders/photo-urls',
      { orderId: customOrder.id, paths: [uploadedPhotoPath] },
      clientToken
    );
    assert.equal(ownerPhotoUrls.status, 200);
    assert.ok(ownerPhotoUrls.data.urls[uploadedPhotoPath]);

    const otherClientPhotoDenied = await post(
      '/api/orders/photo-urls',
      { orderId: customOrder.id, paths: [uploadedPhotoPath] },
      client2Token
    );
    assert.equal(otherClientPhotoDenied.status, 403);

    // Commande à déclaration suspecte ("alcool") -> créée avec compliance_status === 'flagged', puis rejetée par l'admin
    const flaggedOrderRes = await post(
      '/api/orders/create',
      {
        pickup_commune: 'Commune IV',
        pickup_quartier: 'Hamdallaye ACI 2000',
        pickup_address: 'Place CAN',
        pickup_contact_name: 'Aminata Diallo',
        pickup_contact_phone: '+223 76 44 55 66',
        delivery_commune: 'Commune IV',
        delivery_quartier: 'Lafiabougou',
        delivery_address: 'Rue 12',
        delivery_contact_name: 'Oumar Keita',
        delivery_contact_phone: '+223 66 55 44 33',
        delivery_mode: 'immediate',
        items: [
          {
            category_id: 'cat-cadeaux',
            category_label: 'Cadeaux',
            is_custom_item: false,
            item_name: 'Panier de fête',
            quantity: 1,
            description: 'Panier avec bouteille d alcool offerte',
            weight_kg: 2,
            photo_paths: [],
          },
        ],
      },
      clientToken
    );
    assert.equal(flaggedOrderRes.status, 201);
    assert.equal(flaggedOrderRes.data.order.compliance_status, 'flagged');

    const adminRejectFlagged = await post(
      `/api/admin/orders/${encodeURIComponent(flaggedOrderRes.data.order.id)}/compliance`,
      { action: 'reject', reason: 'Contenu non conforme aux règles de transport' },
      adminToken
    );
    assert.equal(adminRejectFlagged.status, 200);
    assert.equal(adminRejectFlagged.data.order.compliance_status, 'rejected');
    assert.equal(adminRejectFlagged.data.order.status, 'annulee');

    // Planification UTC+0 Mali : création créneau admin -> 0 livreur disponible = refus réservation (409) -> dispo livreur -> 1 réservation OK, 2e en conflit (409 SLOT_CONFLICT)
    const futureDate = '2030-06-20';
    const slotCreateRes = await post(
      '/api/admin/slots',
      {
        slot_date: futureDate,
        start_time: '14:00',
        end_time: '16:00',
        label: 'Après-midi Bamako',
        max_capacity: 1,
        is_active: true,
      },
      adminToken
    );
    assert.equal(slotCreateRes.status, 201);
    const createdSlotId = slotCreateRes.data.slot.id as string;

    const availBeforeRes = await get(`/api/scheduling/availability?date=${futureDate}`, clientToken);
    assert.equal(availBeforeRes.status, 200);
    assert.equal(availBeforeRes.data.timezone, 'Africa/Bamako');
    const slotBefore = availBeforeRes.data.slots.find((s: any) => s.id === createdSlotId);
    assert.equal(slotBefore.available_couriers_count, 0);
    assert.equal(slotBefore.is_bookable, false);

    const noCourierScheduledRes = await post(
      '/api/orders/create',
      {
        ...customPayload,
        idempotency_key: undefined,
        delivery_mode: 'scheduled',
        scheduled_slot_id: createdSlotId,
      },
      clientToken
    );
    assert.equal(noCourierScheduledRes.status, 409);
    assert.equal(noCourierScheduledRes.data.error_code, 'SLOT_CONFLICT');

    // Livreur approuvé (courier1) déclare sa disponibilité sur le créneau
    const courierAvailRes = await post(
      '/api/courier/availability',
      {
        slot_date: futureDate,
        start_time: '13:30',
        end_time: '17:00',
        is_available: true,
        notes: 'Disponible Commune IV et V',
      },
      c1Token
    );
    assert.equal(courierAvailRes.status, 200);

    const availAfterRes = await get(`/api/scheduling/availability?date=${futureDate}`, clientToken);
    assert.equal(availAfterRes.status, 200);
    const slotAfter = availAfterRes.data.slots.find((s: any) => s.id === createdSlotId);
    assert.equal(slotAfter.available_couriers_count, 1);
    assert.equal(slotAfter.remaining_capacity, 1);
    assert.equal(slotAfter.is_bookable, true);

    // Deux réservations concurrentes sur capacité = 1 -> exactement une réussit (201) et l'autre reçoit 409 SLOT_CONFLICT
    const [sched1, sched2] = await Promise.all([
      post(
        '/api/orders/create',
        {
          ...customPayload,
          idempotency_key: `sched-a-${Date.now()}`,
          delivery_mode: 'scheduled',
          scheduled_slot_id: createdSlotId,
        },
        clientToken
      ),
      post(
        '/api/orders/create',
        {
          ...customPayload,
          idempotency_key: `sched-b-${Date.now()}`,
          delivery_mode: 'scheduled',
          scheduled_slot_id: createdSlotId,
        },
        client2Token
      ),
    ]);
    const schedStatuses = [sched1.status, sched2.status].sort((a, b) => a - b);
    assert.deepEqual(schedStatuses, [201, 409]);
    const wonSchedOrder = sched1.status === 201 ? sched1.data.order : sched2.data.order;

    // Refus mission par livreur + annulation par client propriétaire uniquement
    const courierRefuseRes = await post(
      '/api/orders/refuse-mission',
      { orderId: customOrder.id, reason: 'Moto en maintenance temporaire' },
      c1Token
    );
    assert.equal(courierRefuseRes.status, 200);

    const otherClientCancelDenied = await post(
      `/api/orders/${encodeURIComponent(customOrder.id)}/cancel`,
      { reason: 'Tentative tiers' },
      client2Token
    );
    assert.equal(otherClientCancelDenied.status, 403);

    const ownerCancelSchedRes = await post(
      `/api/orders/${encodeURIComponent(wonSchedOrder.id)}/cancel`,
      { reason: 'Reporté par le client' },
      wonSchedOrder.user_id === cliReg.data.profile.id ? clientToken : client2Token
    );
    assert.equal(ownerCancelSchedRes.status, 200);
    assert.equal(ownerCancelSchedRes.data.order.status, 'annulee');

    // Vérifier que l'annulation a libéré la place du créneau
    const availFreedRes = await get(`/api/scheduling/availability?date=${futureDate}`, clientToken);
    const slotFreed = availFreedRes.data.slots.find((s: any) => s.id === createdSlotId);
    assert.equal(slotFreed.remaining_capacity, 1);

    setTestPricingRuleForE2e(undefined);

    // 32. Blocage livraison 20 % Orange Money + déclaration dépôt livreur + validation/refus administrateur
    const omPolicy1 = await post(
      '/api/admin/wallet-policy',
      { requirePositiveWalletForCash: true, minWalletBalanceFcfa: 0, ownerOrangeMoneyNumber: '+223 82 40 32 33' },
      adminToken
    );
    assert.equal(omPolicy1.status, 200);

    // Commande cash -> calcul du tarif réel serveur (et de sa commission 20 %)
    const gateOrderRes = await post(
      '/api/orders/create',
      {
        pickup_commune: 'Commune IV',
        pickup_quartier: 'ACI 2000',
        pickup_address: 'Rue OM 1',
        pickup_contact_name: 'Client OM Gate',
        pickup_contact_phone: '+22376999900',
        delivery_commune: 'Commune V',
        delivery_quartier: 'Badalabougou',
        delivery_address: 'Rue OM 2',
        delivery_contact_name: 'Dest OM Gate',
        delivery_contact_phone: '+22376888800',
        parcel_description: 'Colis test blocage 20% OM',
        payment_method: 'especes',
      },
      clientToken
    );
    assert.equal(gateOrderRes.status, 201);
    const gateOrder = gateOrderRes.data.order;
    // Lire le taux plateforme réel de courier1 (75 % livreur / 25 % plateforme)
    const c1WalletInit = await get('/api/wallet/summary', c1Token);
    assert.equal(c1WalletInit.status, 200);
    const c1PlatformPercent = Number(c1WalletInit.data.ledger?.platformRatePercent ?? 20);
    const expectedShareFcfa = Math.round(
      (Number(gateOrder.delivery_fee_fcfa) * c1PlatformPercent) / 100
    );
    const c1InitAvail = Number(c1WalletInit.data.availableBalanceFcfa || 0);
    const neededToCoverOnce = expectedShareFcfa - c1InitAvail;
    if (neededToCoverOnce > 0) {
      const prepTopup = await post(
        '/api/admin/courier-wallet/topup',
        { courierId: courier1Id, amountFcfa: neededToCoverOnce, reference: 'PREP-EXACT', method: 'orange_money' },
        adminToken
      );
      assert.equal(prepTopup.status, 200);
    }

    const gateAcceptOk = await post(
      '/api/orders/accept-mission',
      { orderId: gateOrder.id, courierId: courier1Id },
      c1Token
    );
    assert.equal(gateAcceptOk.status, 200);

    const gatePickupOk = await post(
      '/api/orders/update-status',
      { orderId: gateOrder.id, newStatus: 'recuperation_effectuee' },
      c1Token
    );
    assert.equal(gatePickupOk.status, 200);

    // L'administrateur exige un seuil minimum de 500 FCFA -> bloque le passage "En livraison"
    const omPolicy2 = await post(
      '/api/admin/wallet-policy',
      { requirePositiveWalletForCash: true, minWalletBalanceFcfa: 500, ownerOrangeMoneyNumber: '+223 82 40 32 33' },
      adminToken
    );
    assert.equal(omPolicy2.status, 200);

    const blockedTransitRes = await post(
      '/api/orders/update-status',
      { orderId: gateOrder.id, newStatus: 'en_livraison' },
      c1Token
    );
    assert.equal(blockedTransitRes.status, 403);
    assert.equal(blockedTransitRes.data.error_code, 'INSUFFICIENT_WALLET_BALANCE');
    assert.equal(blockedTransitRes.data.ownerOrangeMoneyNumber, '+223 82 40 32 33');
    assert.equal(blockedTransitRes.data.requiredPlatformShareFcfa, expectedShareFcfa);
    assert.equal(blockedTransitRes.data.minimumDepositRequiredFcfa, Math.max(expectedShareFcfa, 500));

    // Le livreur déclare son dépôt Orange Money de expectedShareFcfa
    const reqCreateRes = await post(
      '/api/courier/wallet/topup-request',
      {
        amountFcfa: expectedShareFcfa,
        senderPhone: '+223 70 00 00 01',
        transactionReference: 'PP261216.E2E.001',
        orderId: gateOrder.id,
        orderTracking: gateOrder.tracking_number,
        requiredCommissionFcfa: expectedShareFcfa,
        note: 'Envoi 20% OM',
      },
      c1Token
    );
    assert.equal(reqCreateRes.status, 201);
    const reqId = reqCreateRes.data.request.id as string;
    assert.equal(reqCreateRes.data.request.status, 'pending');

    // Doublon avec la même référence en attente -> 409
    const dupReqRes = await post(
      '/api/courier/wallet/topup-request',
      { amountFcfa: 400, transactionReference: 'PP261216.E2E.001' },
      c1Token
    );
    assert.equal(dupReqRes.status, 409);

    // Tant que l'admin n'a pas validé, la livraison reste bloquée et pendingDeposit est renvoyé
    const stillBlockedRes = await post(
      '/api/orders/update-status',
      { orderId: gateOrder.id, newStatus: 'en_livraison' },
      c1Token
    );
    assert.equal(stillBlockedRes.status, 403);
    assert.equal(stillBlockedRes.data.pendingDeposit?.transaction_reference, 'PP261216.E2E.001');

    // Client et livreur ne peuvent pas valider eux-mêmes le dépôt -> 403
    const courierSelfApprove = await post(
      `/api/admin/courier-wallet/topup-requests/${encodeURIComponent(reqId)}/review`,
      { action: 'approve' },
      c1Token
    );
    assert.equal(courierSelfApprove.status, 403);

    const adminListWithPending = await get('/api/wallet/summary', adminToken);
    assert.equal(adminListWithPending.status, 200);
    assert.ok(adminListWithPending.data.pendingTopupRequestsCount >= 1);

    // L'administrateur valide le dépôt (500 FCFA) -> le livreur est crédité et débloqué
    const approveReqRes = await post(
      `/api/admin/courier-wallet/topup-requests/${encodeURIComponent(reqId)}/review`,
      { action: 'approve', approvedAmountFcfa: 500 },
      adminToken
    );
    assert.equal(approveReqRes.status, 200);
    assert.equal(approveReqRes.data.request.status, 'approved');
    assert.equal(approveReqRes.data.event.amount_fcfa, 500);

    // Re-validation d'une demande déjà traitée -> 409
    const doubleApproveRes = await post(
      `/api/admin/courier-wallet/topup-requests/${encodeURIComponent(reqId)}/review`,
      { action: 'approve' },
      adminToken
    );
    assert.equal(doubleApproveRes.status, 409);

    // Maintenant le livreur peut passer "En livraison" avec succès (200)
    const unblockedTransitRes = await post(
      '/api/orders/update-status',
      { orderId: gateOrder.id, newStatus: 'en_livraison' },
      c1Token
    );
    assert.equal(unblockedTransitRes.status, 200);
    assert.equal(unblockedTransitRes.data.order.status, 'en_livraison');

    // Vérifier le rejet d'un faux dépôt : ne crédite pas le portefeuille
    const fakeReqRes = await post(
      '/api/courier/wallet/topup-request',
      { amountFcfa: 1000, transactionReference: 'FAKE-OM-999' },
      c1Token
    );
    assert.equal(fakeReqRes.status, 201);
    const walletBeforeReject = await get('/api/wallet/summary', c1Token);
    const topupsBeforeReject = walletBeforeReject.data.ledger.walletTopupsFcfa;

    const rejectReqRes = await post(
      `/api/admin/courier-wallet/topup-requests/${encodeURIComponent(fakeReqRes.data.request.id)}/review`,
      { action: 'reject', rejectionReason: 'Transaction introuvable sur Orange Money' },
      adminToken
    );
    assert.equal(rejectReqRes.status, 200);
    assert.equal(rejectReqRes.data.request.status, 'rejected');

    const walletAfterReject = await get('/api/wallet/summary', c1Token);
    assert.equal(walletAfterReject.data.ledger.walletTopupsFcfa, topupsBeforeReject);

    setTestPricingRuleForE2e(undefined);
  } finally {
    setTestPricingRuleForE2e(undefined);
    if (prevSmsWebhookUrl === undefined) {
      delete process.env.SMS_WEBHOOK_URL;
    } else {
      process.env.SMS_WEBHOOK_URL = prevSmsWebhookUrl;
    }
    await new Promise<void>((resolve) => smsWebhookServer.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
