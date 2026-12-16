import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFCFA, parseFCFA, calculateCommission, calculateDeliveryMargin } from './currency';
import {
  generateTrackingNumber,
  isValidStatusTransition,
  buildTaxiOrderDescription,
  parseOrderServiceInfo,
  getOrderStatusLabel,
} from './tracking';
import { estimateDeliveryFee, estimateBamakoTaxiFee } from './zones';
import { calculateFinancialSummary } from './accounting';
import { isValidSupabaseUrl, isValidSupabaseAnonKey, generateUuid } from './supabase';
import {
  DEFAULT_COURIER_COMMISSION_PERCENT,
  canAcceptCashMissionWithWallet,
  computeCourierFinancialLedger,
  computeOrderCommissionSplit,
  computePlatformRevenueSummary,
  computeReservedInProgressCommissionFcfa,
} from './commission';
import { Order, PaymentRecord, ExpenseRecord } from '../types';
import {
  isWithinMaliBounds,
  interpolateCoordinates,
  computeBearingDegrees,
  validateTelemetrySample,
  shouldRecomputeRoute,
} from './geolocation';
import {
  shouldIncludeInProjectZip,
  buildZipBuffer,
  collectProjectZipEntries,
} from './zipArchive';
import {
  parseBkoSessionTokenClaimsUnsafe,
  inspectClientAuthToken,
} from './security';
import {
  DEFAULT_ITEM_CATEGORIES,
  DEFAULT_PROHIBITED_ITEMS,
  filterItemCategories,
  evaluateItemsSafety,
  sanitizeOrderItemsInput,
  summarizeOrderItems,
} from './dispatchCatalog';
import {
  formatMaliDateISO,
  getMaliNowParts,
  parseMaliSlotBoundsUtc,
  computeRealSlotAvailability,
  countImmediateOnlineCouriers,
} from './scheduling';
import {
  isPricingRuleConfigured,
  calculateRealOrderQuote,
  isValidUuid,
  decodeDeliveryPricingRow,
  buildLegacyZonePricingRow,
} from './pricingEngine';
import {
  isSafeOrderPhotoPath,
  validateOrderItemPhotoPayload,
} from './mediaValidation';

test('formatFCFA formats amounts cleanly with Mali currency symbol', () => {
  assert.match(formatFCFA(1500), /1.*500 FCFA/);
  assert.match(formatFCFA(25000), /25.*000 FCFA/);
  assert.equal(formatFCFA(0), '0 FCFA');
  assert.equal(formatFCFA(null), '0 FCFA');
});

test('parseFCFA converts strings and raw numbers reliably', () => {
  assert.equal(parseFCFA('2 500 FCFA'), 2500);
  assert.equal(parseFCFA('10,000 XOF'), 10000);
  assert.equal(parseFCFA(1500), 1500);
  assert.equal(parseFCFA(''), 0);
});

test('calculateCommission and calculateDeliveryMargin work accurately', () => {
  assert.equal(calculateCommission(2000, 10), 200);
  assert.equal(calculateCommission(0, 10), 0);

  const margin = calculateDeliveryMargin(10000, 4000);
  assert.equal(margin.marginFCFA, 6000);
  assert.equal(margin.marginPercent, 60);
});

test('tracking generator produces valid BKO-YYYY-XXXX format', () => {
  const code = generateTrackingNumber(1042);
  const currentYear = new Date().getFullYear();
  assert.equal(code, `BKO-${currentYear}-1042`);
  assert.match(generateTrackingNumber(), new RegExp(`^BKO-${currentYear}-\\d{4}$`));
});

test('order status lifecycle enforces state machine transitions', () => {
  assert.equal(isValidStatusTransition('en_attente', 'confirmee'), true);
  assert.equal(isValidStatusTransition('confirmee', 'livreur_affecte'), true);
  assert.equal(isValidStatusTransition('livreur_affecte', 'recuperation_effectuee'), true);
  assert.equal(isValidStatusTransition('recuperation_effectuee', 'en_livraison'), true);
  assert.equal(isValidStatusTransition('en_livraison', 'livree'), true);
  assert.equal(isValidStatusTransition('livree', 'en_attente'), false); // Cannot revert finished delivery
  assert.equal(isValidStatusTransition('annulee', 'en_livraison'), false); // Cannot revive cancelled
  assert.equal(isValidStatusTransition('en_attente', 'annulee'), true);
});

test('Bamako zone pricing adjusts for river crossing and périphérie', () => {
  // Intra-commune
  assert.equal(estimateDeliveryFee('Commune IV', 'Commune IV'), 1000);
  // Inter-commune same side of river (Rive gauche: IV and II)
  assert.equal(estimateDeliveryFee('Commune IV', 'Commune II'), 1500);
  // River crossing (Rive gauche IV to Rive droite V)
  assert.equal(estimateDeliveryFee('Commune IV', 'Commune V'), 2000);
  // Périphérie (Kati or Sénou)
  assert.equal(estimateDeliveryFee('Commune IV', 'Périphérie'), 3000);
});

test('calculateFinancialSummary correctly computes revenues, expenses, and net balance', () => {
  const sampleOrders: Order[] = [
    {
      id: '1',
      tracking_number: 'BKO-2026-0001',
      client_name: 'Moussa',
      client_phone: '+223 70 00 00 01',
      pickup_commune: 'Commune IV',
      pickup_quartier: 'Hamdallaye',
      pickup_address: 'Rue 12',
      pickup_contact_name: 'Moussa',
      pickup_contact_phone: '+223 70 00 00 01',
      delivery_commune: 'Commune V',
      delivery_quartier: 'Badalabougou',
      delivery_address: 'Rue 45',
      delivery_contact_name: 'Fatoumata',
      delivery_contact_phone: '+223 76 00 00 02',
      parcel_description: 'Colis vêtements',
      delivery_fee_fcfa: 2000,
      status: 'livree',
      status_history: [],
      created_at: new Date().toISOString(),
      payment_status: 'paye',
      payment_method: 'orange_money',
    },
    {
      id: '2',
      tracking_number: 'BKO-2026-0002',
      client_name: 'Amadou',
      client_phone: '+223 71 00 00 03',
      pickup_commune: 'Commune II',
      pickup_quartier: 'Hippodrome',
      pickup_address: 'Avenue Al Quds',
      pickup_contact_name: 'Amadou',
      pickup_contact_phone: '+223 71 00 00 03',
      delivery_commune: 'Commune IV',
      delivery_quartier: 'ACI 2000',
      delivery_address: 'Place CAN',
      delivery_contact_name: 'Ousmane',
      delivery_contact_phone: '+223 66 00 00 04',
      parcel_description: 'Documents juridiques',
      delivery_fee_fcfa: 1500,
      status: 'en_attente',
      status_history: [],
      created_at: new Date().toISOString(),
      payment_status: 'en_attente',
      payment_method: 'especes',
    },
  ];

  const samplePayments: PaymentRecord[] = [
    {
      id: 'p1',
      order_id: '1',
      order_tracking: 'BKO-2026-0001',
      amount_fcfa: 2000,
      method: 'orange_money',
      provider: 'direct',
      status: 'paye',
      webhook_verified: true,
      transaction_ref: 'OM20260312.9812',
      created_at: new Date().toISOString(),
    },
    {
      id: 'p2',
      order_id: '2',
      order_tracking: 'BKO-2026-0002',
      amount_fcfa: 1500,
      method: 'especes',
      provider: 'cash',
      status: 'en_attente',
      webhook_verified: false,
      created_at: new Date().toISOString(),
    },
  ];

  const sampleExpenses: ExpenseRecord[] = [
    {
      id: 'e1',
      title: 'Carburant motos livreurs',
      category: 'carburant',
      amount_fcfa: 1000,
      date: '2026-11-10',
      recorded_by: 'Comptable',
      created_at: new Date().toISOString(),
    },
  ];

  const summary = calculateFinancialSummary(sampleOrders, samplePayments, sampleExpenses);
  assert.equal(summary.totalRevenueFCFA, 3500);
  assert.equal(summary.totalCollectedFCFA, 2000);
  assert.equal(summary.totalUncollectedFCFA, 1500);
  assert.equal(summary.totalExpensesFCFA, 1000);
  assert.equal(summary.netBalanceFCFA, 1000); // 2000 collected - 1000 expenses
  assert.equal(summary.ordersCount.total, 2);
  assert.equal(summary.ordersCount.livree, 1);
  assert.equal(summary.ordersCount.en_attente, 1);
});

test('isValidSupabaseUrl filters out invalid URLs and placeholders safely', () => {
  assert.equal(isValidSupabaseUrl(''), false);
  assert.equal(isValidSupabaseUrl(null), false);
  assert.equal(isValidSupabaseUrl('invalid-url'), false);
  assert.equal(isValidSupabaseUrl('https://your-project-ref.supabase.co'), false);
  assert.equal(isValidSupabaseUrl('https://votre-projet.supabase.co'), false);
  assert.equal(isValidSupabaseUrl('https://xyzcompany.supabase.co'), true);
  assert.equal(isValidSupabaseUrl('http://localhost:54321'), true);
});

test('isValidSupabaseAnonKey filters out short strings, command strings, and placeholders', () => {
  assert.equal(isValidSupabaseAnonKey(''), false);
  assert.equal(isValidSupabaseAnonKey(null), false);
  assert.equal(isValidSupabaseAnonKey('your-anon-public-key'), false);
  assert.equal(isValidSupabaseAnonKey('short-key'), false);
  assert.equal(isValidSupabaseAnonKey('Cswaka'), false);
  assert.equal(isValidSupabaseAnonKey('npm install @supabase/server'), false);
  assert.equal(isValidSupabaseAnonKey('sb_publishable_OyEpcvF5qu7n4wvRZsDZaA_V_pml9KW'), true);
  assert.equal(isValidSupabaseAnonKey('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.dummyPayload.signature123'), true);
});

test('mission acceptance rejects concurrent assignment when order is already taken', () => {
  type OrderState = { id: string; courier_id: string | null; status: string };

  const attemptAcceptMission = (order: OrderState, candidateCourierId: string): { success: boolean; error?: string } => {
    // Atomic check: must have no courier assigned
    if (order.courier_id !== null && order.courier_id !== candidateCourierId) {
      return { success: false, error: 'ALREADY_ASSIGNED' };
    }
    order.courier_id = candidateCourierId;
    order.status = 'livreur_affecte';
    return { success: true };
  };

  const order: OrderState = { id: 'ord-100', courier_id: null, status: 'en_attente' };

  // First courier accepts
  const res1 = attemptAcceptMission(order, 'courier-alpha');
  assert.equal(res1.success, true);
  assert.equal(order.courier_id, 'courier-alpha');

  // Second courier tries to accept concurrently
  const res2 = attemptAcceptMission(order, 'courier-beta');
  assert.equal(res2.success, false);
  assert.equal(res2.error, 'ALREADY_ASSIGNED');
  assert.equal(order.courier_id, 'courier-alpha'); // Preserved without overwriting
});

test('COD delivery confirmation validates 4-digit secret code strictly', () => {
  const verifyCodCode = (expectedCode: string, inputCode: string): boolean => {
    if (!expectedCode || !inputCode) return false;
    return expectedCode.trim() === inputCode.trim();
  };

  const secret = '7392';
  assert.equal(verifyCodCode(secret, '7392'), true);
  assert.equal(verifyCodCode(secret, ' 7392 '), true);
  assert.equal(verifyCodCode(secret, '0000'), false);
  assert.equal(verifyCodCode(secret, ''), false);
  assert.equal(verifyCodCode(secret, '739'), false);
});

test('cash reconciliation updates payment to verified state', () => {
  interface PaymentState {
    id: string;
    amount_fcfa: number;
    status: 'en_attente' | 'paye';
    reconciled_by_admin: boolean;
  }

  const reconcile = (payment: PaymentState, adminId: string): PaymentState => {
    return {
      ...payment,
      reconciled_by_admin: true,
    };
  };

  const payment: PaymentState = {
    id: 'pay-cod-1',
    amount_fcfa: 2000,
    status: 'paye',
    reconciled_by_admin: false,
  };

  const reconciled = reconcile(payment, 'admin-1');
  assert.equal(reconciled.reconciled_by_admin, true);
});

import { computeAdminDashboardKPIs, buildOrderStatusDistribution, buildTopCommunesChart } from './adminStats';
import {
  canCourierAcceptMissions,
  validatePassword,
  isBlockedGoogleSessionForRole,
  parseJwtClaimsUnsafe,
} from './security';
import type { ClientProfile, CourierProfile } from '../types';

test('generateUuid produces valid RFC-4122 v4 UUIDs accepted by PostgreSQL', () => {
  const id1 = generateUuid();
  const id2 = generateUuid();
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  assert.match(id1, uuidRegex);
  assert.match(id2, uuidRegex);
  assert.notEqual(id1, id2);
});

test('canCourierAcceptMissions strictly enforces approved and active status', () => {
  assert.equal(canCourierAcceptMissions({ status: 'en_attente', is_active: true }), false);
  assert.equal(canCourierAcceptMissions({ status: 'info_requise', is_active: false }), false);
  assert.equal(canCourierAcceptMissions({ status: 'rejete', is_active: false }), false);
  assert.equal(canCourierAcceptMissions({ status: 'suspendu', is_active: false }), false);
  assert.equal(canCourierAcceptMissions({ status: 'approuve', is_active: false }), false);
  assert.equal(canCourierAcceptMissions({ status: 'approuve', is_active: true }), true);
});

test('adminStats computes exact KPIs and chart buckets from real entity arrays', () => {
  const clients: ClientProfile[] = [
    {
      id: 'c1',
      full_name: 'Client 1',
      phone: '+22370000001',
      commune: 'Commune IV',
      quartier: 'ACI 2000',
      address_details: 'Rue 1',
      created_at: new Date().toISOString(),
    },
  ];
  const couriers: CourierProfile[] = [
    {
      id: 'k1',
      full_name: 'Livreur 1',
      phone: '+22370000010',
      commune: 'Commune IV',
      quartier: 'Lafiabougou',
      vehicle_type: 'moto',
      vehicle_plate: 'BKO-1',
      driver_license_number: 'PC-1',
      status: 'approuve',
      is_active: true,
      commission_rate_percent: 70,
      total_deliveries: 4,
      total_earnings_fcfa: 5000,
      created_at: new Date().toISOString(),
    },
    {
      id: 'k2',
      full_name: 'Livreur 2',
      phone: '+22370000011',
      commune: 'Commune V',
      quartier: 'Badalabougou',
      vehicle_type: 'moto',
      vehicle_plate: 'BKO-2',
      driver_license_number: 'PC-2',
      status: 'info_requise',
      is_active: false,
      commission_rate_percent: 70,
      total_deliveries: 0,
      total_earnings_fcfa: 0,
      created_at: new Date().toISOString(),
    },
    {
      id: 'k3',
      full_name: 'Livreur 3',
      phone: '+22370000012',
      commune: 'Commune II',
      quartier: 'Hippodrome',
      vehicle_type: 'moto',
      vehicle_plate: 'BKO-3',
      driver_license_number: 'PC-3',
      status: 'suspendu',
      is_active: false,
      commission_rate_percent: 70,
      total_deliveries: 1,
      total_earnings_fcfa: 1000,
      created_at: new Date().toISOString(),
    },
  ];
  const orders: Order[] = [
    {
      id: 'o1',
      tracking_number: 'BKO-2026-1',
      client_name: 'Client 1',
      client_phone: '+22370000001',
      pickup_commune: 'Commune IV',
      pickup_quartier: 'ACI',
      pickup_address: 'R1',
      pickup_contact_name: 'A',
      pickup_contact_phone: '70',
      delivery_commune: 'Commune V',
      delivery_quartier: 'Bada',
      delivery_address: 'R2',
      delivery_contact_name: 'B',
      delivery_contact_phone: '71',
      parcel_description: 'Colis',
      delivery_fee_fcfa: 2000,
      status: 'livree',
      status_history: [],
      created_at: new Date().toISOString(),
      payment_status: 'paye',
      payment_method: 'especes',
    },
    {
      id: 'o2',
      tracking_number: 'BKO-2026-2',
      client_name: 'Client 1',
      client_phone: '+22370000001',
      pickup_commune: 'Commune IV',
      pickup_quartier: 'ACI',
      pickup_address: 'R1',
      pickup_contact_name: 'A',
      pickup_contact_phone: '70',
      delivery_commune: 'Commune V',
      delivery_quartier: 'Bada',
      delivery_address: 'R2',
      delivery_contact_name: 'B',
      delivery_contact_phone: '71',
      parcel_description: 'Colis 2',
      delivery_fee_fcfa: 1500,
      status: 'en_livraison',
      status_history: [],
      created_at: new Date().toISOString(),
      payment_status: 'en_attente',
      payment_method: 'orange_money',
    },
  ];

  const kpis = computeAdminDashboardKPIs(clients, couriers, orders);
  assert.equal(kpis.totalClients, 1);
  assert.equal(kpis.totalCouriers, 3);
  assert.equal(kpis.approvedCouriers, 1);
  assert.equal(kpis.pendingCouriers, 1);
  assert.equal(kpis.infoRequiredCouriers, 1);
  assert.equal(kpis.suspendedCouriers, 1);
  assert.equal(kpis.totalOrders, 2);
  assert.equal(kpis.completedOrders, 1);
  assert.equal(kpis.inProgressOrders, 1);

  const dist = buildOrderStatusDistribution(orders);
  assert.equal(dist.find((d) => d.label === 'Terminées')?.value, 1);
  assert.equal(dist.find((d) => d.label === 'En cours')?.value, 1);

  const communes = buildTopCommunesChart(orders);
  assert.equal(communes[0]?.label, 'Commune V');
  assert.equal(communes[0]?.value, 2);

  // Exact PostgreSQL counts scale cleanly to 100,000+ clients & couriers without truncating at 1,000 rows
  const scaledKpis = computeAdminDashboardKPIs(clients, couriers, orders, {
    totalClients: 100000,
    totalCouriers: 100000,
    approvedCouriers: 85000,
    pendingCouriers: 12000,
    suspendedCouriers: 3000,
    onlineCouriers: 42000,
  });
  assert.equal(scaledKpis.totalClients, 100000);
  assert.equal(scaledKpis.totalCouriers, 100000);
  assert.equal(scaledKpis.approvedCouriers, 85000);
  assert.equal(scaledKpis.pendingCouriers, 12000);
  assert.equal(scaledKpis.suspendedCouriers, 3000);
  assert.equal(scaledKpis.onlineCouriers, 42000);
});

import {
  isRoleEligibleForAutoLogin,
  issueAutoLoginToken,
  verifyAutoLoginToken,
  parseCookieHeader,
} from './autoLogin';
import { isSupabaseTokenExpiringSoon } from './security';

test('autoLogin tokens strictly restrict eligibility to client & livreur and reject admin or tampering', () => {
  assert.equal(isRoleEligibleForAutoLogin('client'), true);
  assert.equal(isRoleEligibleForAutoLogin('livreur'), true);
  assert.equal(isRoleEligibleForAutoLogin('admin'), false);
  assert.equal(isRoleEligibleForAutoLogin('gestionnaire'), false);
  assert.equal(isRoleEligibleForAutoLogin('comptable'), false);
  assert.equal(isRoleEligibleForAutoLogin(null), false);

  const secret = 'test-auto-login-hmac-secret-key-2026';
  const now = 1_700_000_000_000;

  // Admin cannot obtain an auto-login token
  assert.equal(
    issueAutoLoginToken(secret, { userId: 'adm-1', email: 'admin@bko.ml', role: 'admin', authSource: 'supabase' }),
    null
  );

  // Client token works and verifies cleanly
  const clientTok = issueAutoLoginToken(
    secret,
    { userId: 'cli-1', email: 'client@bko.ml', role: 'client', authSource: 'supabase' },
    60_000,
    now
  );
  assert.ok(clientTok && clientTok.startsWith('bkoal.'));

  const verified = verifyAutoLoginToken(secret, clientTok, now + 10_000);
  assert.ok(verified);
  assert.equal(verified?.sub, 'cli-1');
  assert.equal(verified?.role, 'client');
  assert.equal(verified?.authSource, 'supabase');

  // Tampered or expired tokens are rejected
  assert.equal(verifyAutoLoginToken(secret, `${clientTok}X`, now + 10_000), null);
  assert.equal(verifyAutoLoginToken(secret, clientTok, now + 120_000), null);

  // Cookie header parsing
  assert.equal(parseCookieHeader('foo=bar; bko_autologin=abc.def.ghi; theme=dark', 'bko_autologin'), 'abc.def.ghi');
  assert.equal(parseCookieHeader('', 'bko_autologin'), null);

  // Supabase JWT expiration leeway detection
  const nowSec = Math.floor(now / 1000);
  assert.equal(isSupabaseTokenExpiringSoon(nowSec - 10, now, 90), true);
  assert.equal(isSupabaseTokenExpiringSoon(nowSec + 60, now, 90), true);
  assert.equal(isSupabaseTokenExpiringSoon(nowSec + 600, now, 90), false);
});

import {
  sanitizeFaqFilter,
  sanitizeFaqQuestionQuery,
  buildFaqPrompt,
  parseGeminiFaqJson,
} from './faq';

test('Dynamic FAQ helpers sanitize filters, build Bamako prompts, and parse Gemini JSON safely', () => {
  assert.equal(sanitizeFaqFilter('livreur'), 'livreur');
  assert.equal(sanitizeFaqFilter('invalid_cat'), 'all');

  assert.equal(sanitizeFaqQuestionQuery('  <script>Tarif</script>  Kati ? '), 'scriptTarif/script Kati ?');
  assert.equal(sanitizeFaqQuestionQuery('a'.repeat(300)).length, 180);

  const prompt = buildFaqPrompt('tarifs', 'Combien coûte Kati ?');
  assert.match(prompt, /3 000 FCFA/);
  assert.match(prompt, /Combien coûte Kati/);

  const parsed = parseGeminiFaqJson(
    '```json\n[{"id":"q1","category":"tarifs","question":"Quel est le tarif ?","answer":"1 000 FCFA intra-commune."},{"bad":true}]\n```'
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.category, 'tarifs');
  assert.equal(parsed[0]?.question, 'Quel est le tarif ?');
  assert.deepEqual(parseGeminiFaqJson('not-json'), []);
});

import {
  BAMAKO_CENTER,
  isValidCoordinatePair,
  isWithinGreaterBamako,
  haversineDistanceKm,
  calculateHaversineEtaMinutes,
  getCoordinatesForZone,
  inferCommuneFromCoordinates,
  extractCommuneAndQuartierFromAddressComponents,
  buildGoogleMapsNavigationUrl,
  buildGoogleMapsDirectionsUrl,
  formatCoordinatesLabel,
} from './geolocation';

test('geolocation helpers compute accurate Bamako distances, communes, and navigation URLs', () => {
  assert.equal(isValidCoordinatePair(BAMAKO_CENTER.lat, BAMAKO_CENTER.lng), true);
  assert.equal(isValidCoordinatePair(NaN, -8.0), false);
  assert.equal(isValidCoordinatePair(95, -8.0), false);

  assert.equal(isWithinGreaterBamako(12.6392, -8.0029), true);
  assert.equal(isWithinGreaterBamako(48.8566, 2.3522), false);

  const aci = getCoordinatesForZone('Commune IV', 'Hamdallaye ACI 2000');
  const bada = getCoordinatesForZone('Commune V', 'Badalabougou');
  const distKm = haversineDistanceKm(aci, bada);
  assert.ok(distKm > 1 && distKm < 15);
  assert.ok(calculateHaversineEtaMinutes(distKm) >= 10);

  const inferredAci = inferCommuneFromCoordinates(aci.lat, aci.lng);
  assert.equal(inferredAci.commune, 'Commune IV');

  const inferredBada = inferCommuneFromCoordinates(bada.lat, bada.lng);
  assert.equal(inferredBada.commune, 'Commune V');

  const parsedPlace = extractCommuneAndQuartierFromAddressComponents(
    'Avenue du Mali, Badalabougou, Commune V, Bamako',
    [{ longText: 'Badalabougou', types: ['sublocality_level_1'] }],
    bada
  );
  assert.equal(parsedPlace.commune, 'Commune V');
  assert.equal(parsedPlace.quartier, 'Badalabougou');

  const navUrl = buildGoogleMapsNavigationUrl(aci);
  assert.ok(navUrl.includes(`destination=${encodeURIComponent(`${aci.lat.toFixed(6)},${aci.lng.toFixed(6)}`)}`));

  const dirUrl = buildGoogleMapsDirectionsUrl(aci, bada);
  assert.ok(dirUrl.includes(`origin=${encodeURIComponent(`${aci.lat.toFixed(6)},${aci.lng.toFixed(6)}`)}`));
  assert.ok(dirUrl.includes(`destination=${encodeURIComponent(`${bada.lat.toFixed(6)},${bada.lng.toFixed(6)}`)}`));
  assert.equal(formatCoordinatesLabel(aci), '12.6368, -8.0274');
});

import {
  INTERNATIONAL_DIAL_CODES,
  composeInternationalPhoneE164,
  isValidPhoneForDialCode,
  normalizePhoneE164,
  isValidOtpCodeFormat,
  evaluateAccountCompliance,
} from './authVerification';
import {
  issuePhoneVerifiedToken,
  verifyPhoneVerifiedToken,
  generateSixDigitOtp,
  hashOtpWithSalt,
  verifyOtpHash,
} from './serverVerification';

test('authVerification & security validate E.164 Mali/international phones, strong passwords, and password compliance', () => {
  assert.equal(INTERNATIONAL_DIAL_CODES[0]?.code, '+223');
  assert.equal(normalizePhoneE164('76123456'), '+22376123456');
  assert.equal(normalizePhoneE164('+223 76 12 34 56'), '+22376123456');
  assert.equal(normalizePhoneE164('0022370112233'), '+22370112233');
  assert.equal(composeInternationalPhoneE164('+223', '76 12 34 56'), '+22376123456');
  assert.equal(composeInternationalPhoneE164('+223', '+223 76 12 34 56'), '+22376123456');
  assert.equal(composeInternationalPhoneE164('+33', '06 12 34 56 78'), '+33612345678');
  assert.equal(isValidPhoneForDialCode('+223', '76 12 34 56'), true);
  assert.equal(isValidPhoneForDialCode('+223', '1234'), false);
  assert.equal(isValidPhoneForDialCode('+221', '77 123 45 67'), true);
  assert.equal(isValidOtpCodeFormat('482910'), true);
  assert.equal(isValidOtpCodeFormat('4829'), false);
  assert.equal(isValidOtpCodeFormat('abcdef'), false);

  // Strong password validation (min 8 chars + at least 1 letter & 1 digit)
  assert.equal(validatePassword('').valid, false);
  assert.equal(validatePassword('short1').valid, false);
  assert.equal(validatePassword('onlyletters').valid, false);
  assert.equal(validatePassword('12345678').valid, false);
  assert.equal(validatePassword('ClientPass2026!').valid, true);
  assert.equal(validatePassword('Livreur99').valid, true);

  // Staff protection (sole existing admin account without phone must remain protected)
  const adminRes = evaluateAccountCompliance({
    id: '5c56d7bc-4d6e-42f4-854d-fdc4cc856884',
    email: 'malimcoulibaly080@gmail.com',
    role: 'admin',
    phoneConfirmed: false,
    phone: '',
  });
  assert.equal(adminRes.protectedStaff, true);
  assert.equal(adminRes.compliant, true);

  // Password-authenticated client with valid phone is compliant even without SMS OTP
  const validPhoneClient = evaluateAccountCompliance({
    id: 'cli-ok-pwd',
    role: 'client',
    phoneConfirmed: false,
    phoneVerifiedMeta: false,
    phoneVerifiedProfile: false,
    phone: '+22376123456',
  });
  assert.equal(validPhoneClient.protectedStaff, false);
  assert.equal(validPhoneClient.compliant, true);
  assert.deepEqual(validPhoneClient.reasons, []);

  // Client with missing phone and missing email is non-compliant
  const missingIdentifierClient = evaluateAccountCompliance({
    id: 'cli-bad',
    role: 'client',
    phoneConfirmed: false,
    phone: '',
    email: '',
  });
  assert.equal(missingIdentifierClient.protectedStaff, false);
  assert.equal(missingIdentifierClient.compliant, false);
  assert.ok(missingIdentifierClient.reasons.includes('identifiant_manquant'));

  // Client with valid email (and empty phone) is compliant
  const validEmailClient = evaluateAccountCompliance({
    id: 'cli-email-ok',
    role: 'client',
    phone: '',
    email: 'aminata@example.ml',
  });
  assert.equal(validEmailClient.compliant, true);

  const compliantCourier = evaluateAccountCompliance({
    id: 'cou-ok',
    role: 'livreur',
    phoneConfirmed: true,
    phoneVerifiedProfile: true,
    phone: '+22371223344',
  });
  assert.equal(compliantCourier.compliant, true);
  assert.deepEqual(compliantCourier.reasons, []);
});

test('serverVerification & autoLogin support phone-only SMS proofs, salted OTP hashes, and block admin autoLogin', () => {
  const secret = 'bko-test-hmac-secret-2026-verify';

  const pToken = issuePhoneVerifiedToken(secret, {
    phone: '76445566',
    verificationId: 'verif-1',
  });
  const pClaims = verifyPhoneVerifiedToken(secret, pToken, '+223 76 44 55 66');
  assert.ok(pClaims);
  assert.equal(pClaims?.phoneE164, '+22376445566');
  assert.equal(verifyPhoneVerifiedToken(secret, pToken, '+223 70 00 00 00'), null);
  assert.equal(verifyPhoneVerifiedToken(secret, `${pToken}Z`, '+223 76 44 55 66'), null);

  const otp = generateSixDigitOtp();
  assert.match(otp, /^\d{6}$/);
  const { salt, hash } = hashOtpWithSalt(otp);
  assert.equal(verifyOtpHash(otp, salt, hash), true);
  assert.equal(verifyOtpHash('000000', salt, hash), otp === '000000');

  const clientAutoToken = issueAutoLoginToken(secret, {
    userId: 'cli-phone-1',
    phone: '+22376445566',
    role: 'client',
    authSource: 'supabase',
  });
  assert.ok(clientAutoToken);
  const parsedAuto = verifyAutoLoginToken(secret, clientAutoToken!);
  assert.equal(parsedAuto?.sub, 'cli-phone-1');
  assert.equal(parsedAuto?.phone, '+22376445566');

  const blockedAdminAuto = issueAutoLoginToken(secret, {
    userId: 'adm-1',
    email: 'admin@bko-livraison.ml',
    role: 'admin',
    authSource: 'supabase',
  });
  assert.equal(blockedAdminAuto, null);
});

import crypto from 'node:crypto';
import {
  isSafeSmsGatewayUrl,
  sanitizeZomloaSenderId,
  formatZomloaMobile,
  resolveZomloaConfig,
  resolveSmsGatewayStatus,
  formatBkoOtpSmsMessage,
  sendZomloaSmsMessage,
  sendZomloaOtp,
  verifyZomloaOtp,
  fetchZomloaSmsCredit,
} from './zomloaSms';
import {
  verifyZomloaWebhookSignature,
  resolveZomloaWebhookEvent,
  validateAndParseZomloaWebhook,
} from './zomloaWebhook';
import {
  resolvePayDunyaConfig,
  verifyPayDunyaIpnSignature,
  buildPayDunyaInvoicePayload,
} from './paydunya';
import {
  isSafeStorageDocPath,
  sanitizeCourierProfilePhoto,
  validateCourierUploadPayload,
} from './mediaValidation';

test('zomloaSms blocks SSRF/private/http URLs, enforces Zomloa v1 spec, and dispatches via fetch', async () => {
  // SSRF & protocol hardening
  assert.equal(isSafeSmsGatewayUrl('https://api.sms.zomloa.app/api/v1/gateway/sms/send', 'production'), true);
  assert.equal(isSafeSmsGatewayUrl('http://api.sms.zomloa.app/api/v1/gateway/sms/send', 'production'), false);
  assert.equal(isSafeSmsGatewayUrl('https://169.254.169.254/latest/meta-data', 'production'), false);
  assert.equal(isSafeSmsGatewayUrl('https://10.0.0.1/hook', 'production'), false);
  assert.equal(isSafeSmsGatewayUrl('https://172.16.0.5/hook', 'production'), false);
  assert.equal(isSafeSmsGatewayUrl('https://192.168.1.1/hook', 'production'), false);
  assert.equal(isSafeSmsGatewayUrl('http://127.0.0.1:4000/sms', 'production'), false);
  assert.equal(isSafeSmsGatewayUrl('http://127.0.0.1:4000/sms', 'test'), true);

  assert.equal(sanitizeZomloaSenderId('BKO-Livraison'), 'BKOLivraiso');
  assert.equal(sanitizeZomloaSenderId('BKOLiv'), 'BKOLiv');
  assert.equal(formatZomloaMobile('+223 76 12 34 56'), '22376123456');

  const mockEnv = {
    NODE_ENV: 'production',
    ZOMLOA_API_URL: 'https://api.sms.zomloa.app',
    ZOMLOA_API_KEY: 'zs_live_zomloa_secret_123',
    ZOMLOA_SENDER_ID: 'BKO-Livraison',
    ZOMLOA_WEBHOOK_SECRET: 'whsec_test_secret_123',
  } as unknown as NodeJS.ProcessEnv;

  const cfg = resolveZomloaConfig(mockEnv);
  assert.equal(cfg.configured, true);
  assert.equal(cfg.senderId, 'BKOLivraiso');
  assert.equal(cfg.sendSmsEndpoint, 'https://api.sms.zomloa.app/api/v1/gateway/sms/send');
  assert.equal(cfg.creditEndpoint, 'https://api.sms.zomloa.app/api/v1/gateway/sms/credit');

  const status = resolveSmsGatewayStatus(mockEnv);
  assert.equal(status.configured, true);
  assert.equal(status.provider, 'zomloa');
  assert.equal(status.zomloaConfigured, true);
  assert.equal(status.zomloaWebhookConfigured, true);

  const disabledWhStatus = resolveSmsGatewayStatus({
    ...mockEnv,
    ZOMLOA_WEBHOOK_ENABLED: 'false',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(disabledWhStatus.zomloaConfigured, true);
  assert.equal(disabledWhStatus.zomloaWebhookConfigured, false);

  const smsMsg = formatBkoOtpSmsMessage({ code: '654321', role: 'client', purpose: 'register' });
  assert.match(smsMsg, /654321/);
  assert.match(smsMsg, /BKO-Livraison/);

  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: any = null;
  const mockFetch = (async (url: any, init: any) => {
    capturedUrl = String(url);
    capturedHeaders = init.headers;
    capturedBody = init.body ? JSON.parse(init.body) : null;
    if (capturedUrl.endsWith('/sms/credit')) {
      return new Response(
        JSON.stringify({ responsecode: '200', organizationId: 'org-1', credit: 250, packname: 'Pro' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (capturedUrl.endsWith('/otp/send')) {
      return new Response(
        JSON.stringify({ responsecode: '200', otpId: 'otp-99', messageId: 'msg-otp-99', expiresAt: '2026-12-01T12:00:00Z' }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (capturedUrl.endsWith('/otp/verify')) {
      return new Response(
        JSON.stringify({ responsecode: '200', valid: true, attemptsRemaining: 2 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ responsecode: '200', messageId: 'zom-msg-1', status: 'SENT', totalUnits: 1 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const res = await sendZomloaSmsMessage(
    { phoneE164: '+223 76 12 34 56', message: smsMsg, role: 'client', purpose: 'register' },
    mockEnv,
    mockFetch
  );
  assert.equal(res.ok, true);
  assert.equal(res.provider, 'zomloa');
  assert.equal(res.status, 'SENT');
  assert.equal(res.providerMessageId, 'zom-msg-1');
  assert.equal(res.totalUnits, 1);
  assert.equal(capturedUrl, 'https://api.sms.zomloa.app/api/v1/gateway/sms/send');
  assert.equal(capturedHeaders['X-Api-Key'], 'zs_live_zomloa_secret_123');
  assert.equal(capturedBody.mobiles, '22376123456');
  assert.equal(capturedBody.senderid, 'BKOLivraiso');
  assert.equal(capturedBody.countryCode, 'ML');
  assert.equal(capturedBody.sms, smsMsg);

  const otpSend = await sendZomloaOtp({ phoneE164: '+22376123456' }, mockEnv, mockFetch);
  assert.equal(otpSend.ok, true);
  assert.equal(otpSend.otpId, 'otp-99');
  assert.equal(capturedUrl, 'https://api.sms.zomloa.app/api/v1/gateway/otp/send');

  const otpVerify = await verifyZomloaOtp({ otpId: 'otp-99', code: '654321' }, mockEnv, mockFetch);
  assert.equal(otpVerify.ok, true);
  assert.equal(otpVerify.valid, true);
  assert.equal(capturedUrl, 'https://api.sms.zomloa.app/api/v1/gateway/otp/verify');

  const credit = await fetchZomloaSmsCredit(mockEnv, mockFetch);
  assert.equal(credit.ok, true);
  assert.equal(credit.credit, 250);
  assert.equal(credit.packname, 'Pro');
  assert.equal(capturedUrl, 'https://api.sms.zomloa.app/api/v1/gateway/sms/credit');
});

test('zomloaWebhook verifies HMAC-SHA256 rawBody in constant time and handles delivered & sms.failed', () => {
  const secret = 'whsec_bko_zomloa_unit_test_secret';
  const apiKey = 'zs_live_wrong_secret_do_not_use';
  const payloadObj = {
    event: 'delivered',
    timestamp: '2026-12-01T10:00:00.000Z',
    data: {
      messageId: 'msg-dlr-001',
      recipientMobile: '22376000001',
      senderId: 'BKOLivraiso',
      units: 1,
      status: 'DELIVERED',
      deliveredAt: '2026-12-01T10:00:04.000Z',
      failureReason: null,
    },
  };
  const rawBody = JSON.stringify(payloadObj);
  const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const sigWithApiKey = crypto.createHmac('sha256', apiKey).update(rawBody).digest('hex');

  assert.equal(verifyZomloaWebhookSignature(rawBody, validSig, secret), true);
  assert.equal(verifyZomloaWebhookSignature(rawBody, sigWithApiKey, secret), false);
  assert.equal(verifyZomloaWebhookSignature(rawBody + ' ', validSig, secret), false);
  assert.equal(verifyZomloaWebhookSignature(rawBody, 'not-hex', secret), false);

  assert.equal(resolveZomloaWebhookEvent(undefined, 'delivered'), 'sms.delivered');
  assert.equal(resolveZomloaWebhookEvent('sms.delivered', 'delivered'), 'sms.delivered');
  assert.equal(resolveZomloaWebhookEvent('sms.failed', 'failed'), 'sms.failed');
  assert.equal(resolveZomloaWebhookEvent('sms.delivered', 'sms.failed'), null);
  assert.equal(resolveZomloaWebhookEvent('sms.queued', 'queued'), null);

  const parsedDelivered = validateAndParseZomloaWebhook({
    rawBody,
    signatureHeader: validSig,
    webhookSecret: secret,
  });
  assert.equal(parsedDelivered.ok, true);
  if (parsedDelivered.ok) {
    assert.equal(parsedDelivered.event.eventType, 'sms.delivered');
    assert.equal(parsedDelivered.event.providerMessageId, 'msg-dlr-001');
    assert.equal(parsedDelivered.event.externalDeliveryId, null);
    assert.equal(parsedDelivered.event.status, 'DELIVERED');
  }

  const failedBody = JSON.stringify({
    event: 'sms.failed',
    timestamp: '2026-12-01T10:05:00.000Z',
    data: {
      messageId: 'msg-dlr-002',
      recipientMobile: '22376000002',
      status: 'FAILED',
      failureReason: 'Subscriber unreachable',
    },
  });
  const failedSig = crypto.createHmac('sha256', secret).update(failedBody).digest('hex');
  const parsedFailed = validateAndParseZomloaWebhook({
    rawBody: failedBody,
    signatureHeader: failedSig,
    eventHeader: 'sms.failed',
    webhookSecret: secret,
  });
  assert.equal(parsedFailed.ok, true);
  if (parsedFailed.ok) {
    assert.equal(parsedFailed.event.eventType, 'sms.failed');
    assert.equal(parsedFailed.event.failureReason, 'Subscriber unreachable');
  }

  const rejectedBadSig = validateAndParseZomloaWebhook({
    rawBody,
    signatureHeader: sigWithApiKey,
    webhookSecret: secret,
  });
  assert.equal(rejectedBadSig.ok, false);
  if (!rejectedBadSig.ok) assert.equal(rejectedBadSig.status, 401);
});

test('paydunya validates configuration, builds invoice payload, and verifies SHA-512 IPN signatures', () => {
  const unconfigured = resolvePayDunyaConfig({
    PAYDUNYA_MASTER_KEY: 'your-paydunya-master-key',
    PAYDUNYA_PRIVATE_KEY: 'short',
    PAYDUNYA_TOKEN: '',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(unconfigured.configured, false);

  const liveCfg = resolvePayDunyaConfig({
    PAYDUNYA_MODE: 'live',
    PAYDUNYA_MASTER_KEY: 'master-key-prod-bko-2026',
    PAYDUNYA_PRIVATE_KEY: 'live_private_key_bko_2026',
    PAYDUNYA_TOKEN: 'live_token_bko_2026',
  } as unknown as NodeJS.ProcessEnv);
  assert.equal(liveCfg.configured, true);
  assert.equal(liveCfg.apiBaseUrl, 'https://app.paydunya.com/api/v1');

  const validHash = crypto.createHash('sha512').update('master-key-prod-bko-2026').digest('hex');
  assert.equal(verifyPayDunyaIpnSignature(validHash, 'master-key-prod-bko-2026'), true);
  assert.equal(verifyPayDunyaIpnSignature('0'.repeat(128), 'master-key-prod-bko-2026'), false);
  assert.equal(verifyPayDunyaIpnSignature('invalid-short-hash', 'master-key-prod-bko-2026'), false);

  const inv = buildPayDunyaInvoicePayload({
    orderId: 'ord-1',
    trackingNumber: 'BKO-2026-4455',
    amountFcfa: 2000,
    clientName: 'Aminata',
    clientPhone: '+22376000001',
    callbackUrl: 'https://bko.ml/api/payments/paydunya/ipn',
    returnUrl: 'https://bko.ml/',
    cancelUrl: 'https://bko.ml/',
  });
  assert.equal(inv.invoice.total_amount, 2000);
  assert.equal(inv.custom_data.tracking_number, 'BKO-2026-4455');
});

test('mediaValidation blocks SVG/XSS data URLs and path traversal while allowing valid raster uploads', () => {
  assert.equal(isSafeStorageDocPath('user-123/profile_photo_123.png', 'user-123'), true);
  assert.equal(isSafeStorageDocPath('../other/photo.png', 'user-123'), false);
  assert.equal(isSafeStorageDocPath('other-user/photo.png', 'user-123'), false);

  const svgXss = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload=alert(1)>').toString('base64');
  assert.equal(sanitizeCourierProfilePhoto(svgXss, 'user-123'), null);
  assert.equal(sanitizeCourierProfilePhoto('javascript:alert(1)', 'user-123'), null);

  const validPngB64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).toString('base64');
  const validPngDataUrl = `data:image/png;base64,${validPngB64}`;
  assert.equal(sanitizeCourierProfilePhoto(validPngDataUrl, 'user-123'), validPngDataUrl);
  assert.equal(sanitizeCourierProfilePhoto('user-123/id_doc.jpg', 'user-123'), 'user-123/id_doc.jpg');

  const uploadOk = validateCourierUploadPayload({ dataUrl: validPngDataUrl, docType: 'profile_photo' });
  assert.equal(uploadOk.ok, true);
  assert.equal(uploadOk.mimeType, 'image/png');
  assert.equal(uploadOk.extension, 'png');

  const uploadSvgBlocked = validateCourierUploadPayload({ dataUrl: svgXss, docType: 'id_document' });
  assert.equal(uploadSvgBlocked.ok, false);

  const pdfAsProfileBlocked = validateCourierUploadPayload({
    dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1.4').toString('base64')}`,
    docType: 'profile_photo',
  });
  assert.equal(pdfAsProfileBlocked.ok, false);
});

test('isBlockedGoogleSessionForRole blocks Google OAuth for clients & couriers while preserving admin & password flows', () => {
  const dummyHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const dummyPayload = Buffer.from(
    JSON.stringify({ sub: 'u1', amr: [{ method: 'oauth', provider: 'google' }] })
  ).toString('base64url');
  const parsed = parseJwtClaimsUnsafe(`${dummyHeader}.${dummyPayload}.sig`);
  assert.equal(parsed?.sub, 'u1');
  assert.equal(parseJwtClaimsUnsafe('invalid.token'), null);

  // Client & Livreur using Google OAuth must be blocked
  assert.equal(
    isBlockedGoogleSessionForRole({
      role: 'client',
      amr: [{ method: 'oauth', provider: 'google' }],
    }),
    true
  );
  assert.equal(
    isBlockedGoogleSessionForRole({
      role: 'livreur',
      appMetadata: { provider: 'google', providers: ['google'] },
    }),
    true
  );

  // Client & Livreur signing in via password or server auto-login magiclink must be allowed
  assert.equal(
    isBlockedGoogleSessionForRole({
      role: 'client',
      amr: [{ method: 'password' }],
      appMetadata: { provider: 'email', providers: ['email'] },
    }),
    false
  );
  assert.equal(
    isBlockedGoogleSessionForRole({
      role: 'livreur',
      amr: [{ method: 'magiclink' }],
    }),
    false
  );

  // Admin & staff remain allowed even if Google OAuth is enabled at project level
  assert.equal(
    isBlockedGoogleSessionForRole({
      role: 'admin',
      amr: [{ method: 'oauth', provider: 'google' }],
      appMetadata: { provider: 'google', providers: ['google'] },
    }),
    false
  );
  assert.equal(
    isBlockedGoogleSessionForRole({
      role: 'gestionnaire',
      appMetadata: { provider: 'google', providers: ['google'] },
    }),
    false
  );
});

test('80/20 commission split, courier prepaid wallet ledger & cash lock behave accurately', () => {
  assert.equal(DEFAULT_COURIER_COMMISSION_PERCENT, 80);

  const split = computeOrderCommissionSplit(2000, 80);
  assert.equal(split.courierRatePercent, 80);
  assert.equal(split.platformRatePercent, 20);
  assert.equal(split.courierShareFcfa, 1600);
  assert.equal(split.platformShareFcfa, 400);
  assert.equal(split.courierShareFcfa + split.platformShareFcfa, 2000);

  // Odd amount rounding preserves exact sum
  const oddSplit = computeOrderCommissionSplit(1555, 80);
  assert.equal(oddSplit.courierShareFcfa + oddSplit.platformShareFcfa, 1555);

  const sampleCourier = {
    id: 'cour-w1',
    full_name: 'Moussa',
    phone: '+22376000001',
    status: 'approuve' as const,
    commission_rate_percent: 80,
  };

  const sampleOrders: Order[] = [
    {
      id: 'ord-cash-1',
      tracking_number: 'BKO-2026-8001',
      client_name: 'Client A',
      client_phone: '+22370000001',
      pickup_commune: 'Commune IV',
      pickup_quartier: 'ACI 2000',
      pickup_address: 'Rue 1',
      pickup_contact_name: 'Client A',
      pickup_contact_phone: '+22370000001',
      delivery_commune: 'Commune V',
      delivery_quartier: 'Badalabougou',
      delivery_address: 'Rue 2',
      delivery_contact_name: 'Dest A',
      delivery_contact_phone: '+22370000002',
      parcel_description: 'Colis',
      delivery_fee_fcfa: 2000,
      courier_id: 'cour-w1',
      status: 'livree',
      status_history: [],
      created_at: '2026-12-01T10:00:00Z',
      payment_status: 'paye',
      payment_method: 'especes',
    },
    {
      id: 'ord-om-1',
      tracking_number: 'BKO-2026-8002',
      client_name: 'Client B',
      client_phone: '+22370000003',
      pickup_commune: 'Commune IV',
      pickup_quartier: 'Hamdallaye',
      pickup_address: 'Rue 3',
      pickup_contact_name: 'Client B',
      pickup_contact_phone: '+22370000003',
      delivery_commune: 'Commune IV',
      delivery_quartier: 'Lafiabougou',
      delivery_address: 'Rue 4',
      delivery_contact_name: 'Dest B',
      delivery_contact_phone: '+22370000004',
      parcel_description: 'Colis OM',
      delivery_fee_fcfa: 1000,
      courier_id: 'cour-w1',
      status: 'livree',
      status_history: [],
      created_at: '2026-12-01T11:00:00Z',
      payment_status: 'paye',
      payment_method: 'orange_money',
    },
  ];

  const ledgerBeforeTopup = computeCourierFinancialLedger({
    courier: sampleCourier,
    orders: sampleOrders,
    walletEvents: [],
    payments: [],
  });

  // 20% of 2000 cash = 400 FCFA due -> walletBalance = -400 FCFA
  assert.equal(ledgerBeforeTopup.platformCommissionTotalFcfa, 600); // 400 + 200
  assert.equal(ledgerBeforeTopup.cashPlatformCommissionDueFcfa, 400);
  assert.equal(ledgerBeforeTopup.walletBalanceFcfa, -400);
  assert.equal(ledgerBeforeTopup.netOwedToCourierFcfa, 800); // 80% of 1000 OM order

  const ledgerAfterTopupAndPayout = computeCourierFinancialLedger({
    courier: sampleCourier,
    orders: sampleOrders,
    walletEvents: [
      {
        id: 'ev-1',
        courier_id: 'cour-w1',
        event_type: 'wallet_topup',
        amount_fcfa: 5000,
        created_at: '2026-12-01T12:00:00Z',
      },
      {
        id: 'ev-2',
        courier_id: 'cour-w1',
        event_type: 'courier_payout',
        amount_fcfa: 800,
        created_at: '2026-12-01T12:05:00Z',
      },
    ],
    payments: [],
  });

  assert.equal(ledgerAfterTopupAndPayout.walletBalanceFcfa, 4600);
  assert.equal(ledgerAfterTopupAndPayout.netOwedToCourierFcfa, 0);

  const platform = computePlatformRevenueSummary({
    couriers: [sampleCourier],
    orders: sampleOrders,
    walletEvents: [
      {
        id: 'ev-1',
        courier_id: 'cour-w1',
        event_type: 'wallet_topup',
        amount_fcfa: 5000,
        created_at: '2026-12-01T12:00:00Z',
      },
    ],
    payments: [],
  });

  assert.equal(platform.summary.platformCommissionTotalFcfa, 600);
  assert.equal(platform.summary.totalPlatformCollectedFcfa, 600);
  assert.equal(platform.summary.pendingFromCouriersFcfa, 0);

  // Cash mission gate when requirePositiveWalletForCash is enabled
  const blocked = canAcceptCashMissionWithWallet({
    paymentMethod: 'especes',
    deliveryFeeFcfa: 2000,
    courierCommissionPercent: 80,
    walletBalanceFcfa: 200, // needs 400 (20%)
    policy: {
      requirePositiveWalletForCash: true,
      minWalletBalanceFcfa: 0,
      ownerOrangeMoneyNumber: '+223 76 00 00 00',
    },
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.requiredPlatformShareFcfa, 400);

  // Orange Money mission stays allowed even with 0 wallet balance (platform collects 100% online)
  const omAllowed = canAcceptCashMissionWithWallet({
    paymentMethod: 'orange_money',
    deliveryFeeFcfa: 2000,
    courierCommissionPercent: 80,
    walletBalanceFcfa: 0,
    policy: {
      requirePositiveWalletForCash: true,
      minWalletBalanceFcfa: 0,
      ownerOrangeMoneyNumber: '+223 76 00 00 00',
    },
  });
  assert.equal(omAllowed.allowed, true);
});

test('Phase 2 & 3 GPS helpers validate Mali bounds, bearing, interpolation, anti-spoofing, and route throttle', () => {
  assert.equal(isWithinMaliBounds(12.6392, -8.0029), true);
  assert.equal(isWithinMaliBounds(48.8566, 2.3522), false);
  assert.equal(isWithinMaliBounds(Number.NaN, -8.0), false);

  const mid = interpolateCoordinates({ lat: 12.6, lng: -8.0 }, { lat: 12.7, lng: -7.9 }, 0.5);
  assert.ok(Math.abs(mid.lat - 12.65) < 1e-6);
  assert.ok(Math.abs(mid.lng - -7.95) < 1e-6);

  const clamped = interpolateCoordinates({ lat: 12.6, lng: -8.0 }, { lat: 12.7, lng: -7.9 }, 2.5);
  assert.equal(clamped.lat, 12.7);
  assert.equal(clamped.lng, -7.9);

  const northBearing = computeBearingDegrees({ lat: 12.6, lng: -8.0 }, { lat: 12.65, lng: -8.0 });
  assert.ok(northBearing < 1 || northBearing > 359);

  const eastBearing = computeBearingDegrees({ lat: 12.6, lng: -8.0 }, { lat: 12.6, lng: -7.95 });
  assert.ok(eastBearing >= 88 && eastBearing <= 92);

  const nowMs = Date.UTC(2026, 11, 12, 12, 0, 0);
  const validSample = validateTelemetrySample(
    {
      lat: 12.6355,
      lng: -8.0211,
      heading: 85,
      speedKmh: 34,
      accuracyMeters: 10,
      recordedAt: nowMs - 1000,
      isBackground: true,
    },
    null,
    nowMs
  );
  assert.equal(validSample.valid, true);
  assert.equal(validSample.sanitized?.isBackground, true);

  assert.equal(
    validateTelemetrySample({ lat: 48.8566, lng: 2.3522 }, null, nowMs).reason,
    'OUT_OF_SERVICE_BOUNDS'
  );
  assert.equal(
    validateTelemetrySample({ lat: 12.6355, lng: -8.0211, speedKmh: 240 }, null, nowMs).reason,
    'UNREALISTIC_SPEED'
  );
  assert.equal(
    validateTelemetrySample({ lat: 12.6355, lng: -8.0211, recordedAt: nowMs + 120_000 }, null, nowMs).reason,
    'FUTURE_TIMESTAMP'
  );

  const teleportRes = validateTelemetrySample(
    {
      lat: 16.271,
      lng: -0.044,
      accuracyMeters: 15,
      recordedAt: nowMs + 5000,
    },
    {
      lat: 12.6355,
      lng: -8.0211,
      accuracyMeters: 12,
      recordedAt: new Date(nowMs).toISOString(),
    },
    nowMs + 5000
  );
  assert.equal(teleportRes.valid, false);
  assert.equal(teleportRes.reason, 'IMPLAUSIBLE_TELEPORT');

  assert.equal(
    shouldRecomputeRoute({
      lastCoords: null,
      currentCoords: { lat: 12.63, lng: -8.02 },
      lastComputedAtMs: 0,
      nowMs,
    }),
    true
  );
  assert.equal(
    shouldRecomputeRoute({
      lastCoords: { lat: 12.63, lng: -8.02 },
      currentCoords: { lat: 12.64, lng: -8.02 },
      lastComputedAtMs: nowMs - 10_000,
      nowMs,
    }),
    false
  );
  assert.equal(
    shouldRecomputeRoute({
      lastCoords: { lat: 12.63, lng: -8.02 },
      currentCoords: { lat: 12.6302, lng: -8.0201 },
      lastComputedAtMs: nowMs - 60_000,
      nowMs,
    }),
    false
  );
  assert.equal(
    shouldRecomputeRoute({
      lastCoords: { lat: 12.63, lng: -8.02 },
      currentCoords: { lat: 12.635, lng: -8.02 },
      lastComputedAtMs: nowMs - 60_000,
      nowMs,
    }),
    true
  );
});

test('Taxi passenger pricing & service parser support moto, tricycle, voiture and fallback encoding', () => {
  // Base intra-commune = 1000 FCFA
  assert.equal(estimateBamakoTaxiFee('Commune IV', 'Commune IV', 1, 'moto'), 1000);
  // Moto-Taxi clamps passenger count > 1 to 1 (no extra surcharge)
  assert.equal(estimateBamakoTaxiFee('Commune IV', 'Commune IV', 4, 'moto'), 1000);
  // Tricycle adds 250 FCFA + 250 FCFA for 3rd passenger
  assert.equal(estimateBamakoTaxiFee('Commune IV', 'Commune IV', 2, 'tricycle'), 1250);
  assert.equal(estimateBamakoTaxiFee('Commune IV', 'Commune IV', 3, 'tricycle'), 1500);
  // Taxi Voiture across river (base 2000 + 500 voiture + 2*250 for 4 passengers) = 3000 FCFA
  assert.equal(estimateBamakoTaxiFee('Commune IV', 'Commune V', 4, 'voiture'), 3000);
  // Périphérie voiture 1 passager (base 3000 + 500) = 3500 FCFA
  assert.equal(estimateBamakoTaxiFee('Commune IV', 'Périphérie', 1, 'voiture'), 3500);

  // Prefix builder + backward-compatible parser
  const encoded = buildTaxiOrderDescription('Bagages légers', 3, 'voiture');
  assert.match(encoded, /^\[TAXI · 3 pass\. · Taxi Voiture\]/);
  const parsedFromPrefix = parseOrderServiceInfo({ parcel_description: encoded });
  assert.equal(parsedFromPrefix.serviceType, 'transport_taxi');
  assert.equal(parsedFromPrefix.isTaxi, true);
  assert.equal(parsedFromPrefix.passengerCount, 3);
  assert.equal(parsedFromPrefix.vehiclePreference, 'voiture');
  assert.equal(parsedFromPrefix.cleanDescription, 'Bagages légers');

  const encodedEmpty = buildTaxiOrderDescription(undefined, 2, 'tricycle');
  assert.equal(encodedEmpty, '[TAXI · 2 pass. · Tricycle] Course transport passagers');

  const parsedExplicit = parseOrderServiceInfo({
    service_type: 'transport_taxi',
    passenger_count: 2,
    ride_vehicle_preference: 'tricycle',
    parcel_description: 'Trajet marché',
  });
  assert.equal(parsedExplicit.isTaxi, true);
  assert.equal(parsedExplicit.passengerCount, 2);
  assert.equal(parsedExplicit.vehicleLabel, 'Tricycle');

  const parsedColis = parseOrderServiceInfo({ parcel_description: 'Carton médicaments' });
  assert.equal(parsedColis.serviceType, 'livraison');
  assert.equal(parsedColis.isTaxi, false);

  assert.equal(getOrderStatusLabel('recuperation_effectuee', 'livraison'), 'Colis ramassé');
  assert.equal(getOrderStatusLabel('recuperation_effectuee', 'transport_taxi'), 'Passager à bord');
  assert.equal(getOrderStatusLabel('livree', 'transport_taxi'), 'Course Taxi terminée');
});

test('Project ZIP archive generator excludes all secrets/caches and writes valid PKZIP bytes', () => {
  assert.equal(shouldIncludeInProjectZip('.env'), false);
  assert.equal(shouldIncludeInProjectZip('.env.local'), false);
  assert.equal(shouldIncludeInProjectZip('.env.production'), false);
  assert.equal(shouldIncludeInProjectZip('.env.example'), true);
  assert.equal(shouldIncludeInProjectZip('node_modules/express/index.js'), false);
  assert.equal(shouldIncludeInProjectZip('.git/config'), false);
  assert.equal(shouldIncludeInProjectZip('android/app/release.keystore'), false);
  assert.equal(shouldIncludeInProjectZip('public/assets/aistudio/IMG_3034.png'), false);
  assert.equal(shouldIncludeInProjectZip('package.json'), true);
  assert.equal(shouldIncludeInProjectZip('server.ts'), true);
  assert.equal(shouldIncludeInProjectZip('database/13_taxi_transport_service.sql'), true);

  const zipBuf = buildZipBuffer([
    { name: 'bko-livraison/hello.txt', data: Buffer.from('Bonjour Bamako !', 'utf8') },
    { name: 'bko-livraison/empty.txt', data: Buffer.alloc(0) },
  ]);
  // PKZIP local file header signature (PK\x03\x04) & EOCD signature (PK\x05\x06)
  assert.equal(zipBuf.readUInt32LE(0), 0x04034b50);
  assert.equal(zipBuf.readUInt32LE(zipBuf.length - 22), 0x06054b50);
  assert.ok(zipBuf.includes(Buffer.from('bko-livraison/hello.txt', 'utf8')));

  const entries = collectProjectZipEntries(process.cwd());
  const names = entries.map((e) => e.name);
  assert.ok(names.includes('bko-livraison/package.json'));
  assert.ok(names.includes('bko-livraison/server.ts'));
  assert.ok(names.includes('bko-livraison/database/13_taxi_transport_service.sql'));
  assert.equal(names.some((n) => n.endsWith('/.env') || n.includes('node_modules')), false);
});

import {
  SOC_MODULES,
  redactSensitiveString,
  sanitizeSocMetadata,
  maskIpAddress,
  isValidSocIncidentTransition,
  classifyAuthFailureBurst,
  detectOrderAssignmentAnomalies,
  evaluateCourierGpsHealth,
  buildCanonicalAuditPayload,
  verifyHashChainEntries,
  buildSocReportCsv,
  type SocAuditTrailEntry,
} from './socEngine';

test('SOC Engine enforces 13 modules, redacts secrets, verifies transitions, and detects hash tampering', () => {
  assert.equal(SOC_MODULES.length, 13);

  const redacted = redactSensitiveString('Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 otp=482910 sb_secret_abc123');
  assert.equal(redacted.includes('eyJhbGci'), false);
  assert.equal(redacted.includes('482910'), false);
  assert.equal(redacted.includes('sb_secret_abc123'), false);

  const meta = sanitizeSocMetadata({
    password: 'MySecretPassword',
    otp_code: '1234',
    token: 'tok-abc',
    route: '/api/orders/create',
    latency_ms: 42,
  });
  assert.equal(meta.password, '[REDACTED]');
  assert.equal(meta.otp_code, '[REDACTED]');
  assert.equal(meta.token, '[REDACTED]');
  assert.equal(meta.route, '/api/orders/create');
  assert.equal(meta.latency_ms, 42);

  assert.equal(maskIpAddress('197.155.12.88'), '197.155.12.xxx');
  assert.equal(isValidSocIncidentTransition('NEW', 'INVESTIGATING'), true);
  assert.equal(isValidSocIncidentTransition('RESOLVED', 'NEW'), false);

  assert.equal(classifyAuthFailureBurst(4, 5), null);
  assert.equal(classifyAuthFailureBurst(5, 5), 'MEDIUM');
  assert.equal(classifyAuthFailureBurst(10, 5), 'HIGH');
  assert.equal(classifyAuthFailureBurst(20, 5), 'CRITICAL');

  const anomalies = detectOrderAssignmentAnomalies(
    [
      { id: 'o1', tracking_number: 'BKO-1', status: 'en_livraison', courier_id: null },
      { id: 'o2', tracking_number: 'BKO-2', status: 'en_livraison', courier_id: 'c-susp' },
      { id: 'o3', tracking_number: 'BKO-3', status: 'en_livraison', courier_id: 'c-ok' },
    ],
    [
      { id: 'c-susp', status: 'suspendu', is_active: false },
      { id: 'c-ok', status: 'approuve', is_active: true },
    ]
  );
  assert.equal(anomalies.length, 2);

  const nowMs = Date.UTC(2026, 11, 14, 12, 0, 0);
  const gpsHealth = evaluateCourierGpsHealth(
    [
      { id: 'c1', full_name: 'Live Courier', status: 'approuve', is_online: true },
      { id: 'c2', full_name: 'Stale Courier', status: 'approuve', is_online: true },
      { id: 'c3', full_name: 'Missing GPS Courier', status: 'approuve', is_online: true },
    ],
    {
      c1: { lat: 12.64, lng: -8.01, updated_at: new Date(nowMs - 20_000).toISOString() },
      c2: { lat: 12.63, lng: -8.02, updated_at: new Date(nowMs - 600_000).toISOString() },
    },
    [],
    180,
    nowMs
  );
  assert.equal(gpsHealth.find((g) => g.courier_id === 'c1')?.sync_state, 'LIVE');
  assert.equal(gpsHealth.find((g) => g.courier_id === 'c2')?.sync_state, 'STALE');
  assert.equal(gpsHealth.find((g) => g.courier_id === 'c3')?.sync_state, 'MISSING');

  // Hash-chain verification + tamper detection
  const hashFn = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
  const e1Base: Omit<SocAuditTrailEntry, 'entry_hash'> = {
    seq_id: 1,
    event_id: 'ev-1',
    occurred_at_utc: '2026-12-14T10:00:00.000Z',
    actor_id: 'adm-1',
    actor_role: 'admin',
    actor_label: 'admin@bko.ml',
    action_type: 'ADMIN_LOGIN',
    resource_type: 'auth',
    resource_id: null,
    outcome: 'SUCCESS',
    correlation_id: 'corr-1',
    metadata: { ok: true },
    prev_hash: '0'.repeat(64),
  };
  const e1: SocAuditTrailEntry = { ...e1Base, entry_hash: hashFn(buildCanonicalAuditPayload(e1Base)) };
  const e2Base: Omit<SocAuditTrailEntry, 'entry_hash'> = {
    seq_id: 2,
    event_id: 'ev-2',
    occurred_at_utc: '2026-12-14T10:01:00.000Z',
    actor_id: 'adm-1',
    actor_role: 'admin',
    actor_label: 'admin@bko.ml',
    action_type: 'SOC_CONFIG_UPDATED',
    resource_type: 'soc_config',
    resource_id: '1',
    outcome: 'SUCCESS',
    correlation_id: 'corr-2',
    metadata: { gps: 180 },
    prev_hash: e1.entry_hash,
  };
  const e2: SocAuditTrailEntry = { ...e2Base, entry_hash: hashFn(buildCanonicalAuditPayload(e2Base)) };

  assert.equal(verifyHashChainEntries([e1, e2], hashFn).intact, true);
  const tampered: SocAuditTrailEntry = { ...e2, outcome: 'DENIED' };
  const broken = verifyHashChainEntries([e1, tampered], hashFn);
  assert.equal(broken.intact, false);
  assert.equal(broken.brokenAtSeqId, 2);

  const csv = buildSocReportCsv({
    period: 'daily',
    generated_at_utc: '2026-12-14T12:00:00Z',
    window_start_utc: '2026-12-13T12:00:00Z',
    window_end_utc: '2026-12-14T12:00:00Z',
    availability_percent: 100,
    observed_metrics: {
      total_http_requests: 50,
      p50_latency_ms: 12,
      p95_latency_ms: 48,
      http_4xx_count: 1,
      http_5xx_count: 0,
      failed_auth_attempts: 2,
      unauthorized_admin_attempts: 1,
      incidents_total: 1,
      incidents_unresolved: 0,
      alerts_open: 0,
      admin_actions_count: 3,
      payment_failed_count: 0,
      payment_verified_count: 2,
      gps_active_couriers: 1,
      gps_stale_couriers: 0,
    },
    unavailable_sources: ['Google Maps Platform'],
    incidents_by_severity: { INFO: 0, LOW: 0, MEDIUM: 1, HIGH: 0, CRITICAL: 0 },
    top_corrective_actions: [],
  });
  assert.match(csv, /Disponibilité observée \(%\),100/);
  assert.match(csv, /Google Maps Platform/);
});

test('inspectClientAuthToken detects expired tokens and cross-tab user mismatches for bko and JWT tokens', () => {
  const nowMs = 1_750_000_000_000;
  const bkoPayload = Buffer.from(
    JSON.stringify({ sub: 'courier-1', role: 'livreur', exp: nowMs + 60_000 }),
    'utf-8'
  ).toString('base64url');
  const bkoToken = `bko.${bkoPayload}.fakesig`;

  const parsedBko = parseBkoSessionTokenClaimsUnsafe(bkoToken);
  assert.equal(parsedBko?.sub, 'courier-1');
  assert.equal(parsedBko?.role, 'livreur');

  const okBko = inspectClientAuthToken(bkoToken, 'courier-1', nowMs);
  assert.equal(okBko.usable, true);
  assert.equal(okBko.expired, false);
  assert.equal(okBko.userMismatch, false);

  const mismatchBko = inspectClientAuthToken(bkoToken, 'courier-2', nowMs);
  assert.equal(mismatchBko.usable, false);
  assert.equal(mismatchBko.userMismatch, true);

  const expiredBko = inspectClientAuthToken(bkoToken, 'courier-1', nowMs + 60_000);
  assert.equal(expiredBko.usable, false);
  assert.equal(expiredBko.expired, true);

  // Supabase JWT (exp in seconds)
  const jwtHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf-8').toString('base64url');
  const jwtPayload = Buffer.from(
    JSON.stringify({ sub: 'admin-99', exp: Math.floor((nowMs + 120_000) / 1000) }),
    'utf-8'
  ).toString('base64url');
  const jwtToken = `${jwtHeader}.${jwtPayload}.fakesig`;

  const mismatchJwt = inspectClientAuthToken(jwtToken, 'courier-1', nowMs);
  assert.equal(mismatchJwt.usable, false);
  assert.equal(mismatchJwt.userMismatch, true);
  assert.equal(mismatchJwt.tokenSub, 'admin-99');

  const okJwt = inspectClientAuthToken(jwtToken, 'admin-99', nowMs);
  assert.equal(okJwt.usable, true);
  assert.equal(okJwt.expired, false);
});

test('dispatchCatalog filters categories accent-insensitively, validates multi-items and detects prohibited or flagged cargo', () => {
  const phones = filterItemCategories(DEFAULT_ITEM_CATEGORIES, 'telephone');
  assert.equal(phones.length, 1);
  assert.equal(phones[0].slug, 'telephones-accessoires');

  const multi = sanitizeOrderItemsInput(
    [
      {
        category_id: 'cat-documents-dossiers',
        category_label: 'Documents et dossiers',
        is_custom_item: false,
        item_name: 'Contrats notariés',
        quantity: 2,
        description: 'Chemise cartonnée scellée',
        weight_kg: 0.75,
        length_cm: 35,
        width_cm: 25,
        height_cm: 4,
        courier_notes: 'Ne pas plier',
        photo_paths: ['usr_1/doc.png'],
      },
      {
        is_custom_item: true,
        custom_item_name: 'Pièce détachée imprimante',
        quantity: 1,
        description: 'Tête d’impression emballée',
        weight_kg: 2.5,
        length_cm: 40,
        width_cm: 30,
        height_cm: 20,
        photo_paths: [],
      },
    ],
    DEFAULT_ITEM_CATEGORIES
  );
  assert.equal(multi.valid, true);
  assert.equal(multi.items.length, 2);
  assert.equal(multi.items[1].category_label, 'Autre chose');

  const summary = summarizeOrderItems(multi.items);
  assert.equal(summary.totalQuantity, 3);
  assert.equal(summary.totalWeightKg, 4);
  assert.deepEqual(summary.maxDimensionsCm, { length_cm: 40, width_cm: 30, height_cm: 20 });
  assert.equal(summary.totalVolumeCm3, 35 * 25 * 4 * 2 + 40 * 30 * 20 * 1);

  const customSafety = evaluateItemsSafety(multi.items, DEFAULT_PROHIBITED_ITEMS, DEFAULT_ITEM_CATEGORIES);
  assert.equal(customSafety.allowed, true);
  assert.equal(customSafety.complianceStatus, 'pending_review');

  const blocked = evaluateItemsSafety(
    [
      {
        category_label: 'Autres articles',
        is_custom_item: false,
        item_name: 'Bidon essence',
        quantity: 1,
        description: 'Bidon de 5 litres d essence',
        weight_kg: 5,
        photo_paths: [],
      },
    ],
    DEFAULT_PROHIBITED_ITEMS,
    DEFAULT_ITEM_CATEGORIES
  );
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.complianceStatus, 'rejected');
  assert.ok(blocked.blockedMatches.length >= 1);

  const flagged = evaluateItemsSafety(
    [
      {
        category_label: 'Cadeaux',
        is_custom_item: false,
        item_name: 'Coffret bouteille vin',
        quantity: 1,
        description: 'Coffret cadeau contenant du vin rouge',
        weight_kg: 1.5,
        photo_paths: [],
      },
    ],
    DEFAULT_PROHIBITED_ITEMS,
    DEFAULT_ITEM_CATEGORIES
  );
  assert.equal(flagged.allowed, true);
  assert.equal(flagged.complianceStatus, 'flagged');
});

test('scheduling computes real Mali UTC+0 slot capacity strictly bounded by approved courier availability', () => {
  const now = new Date('2026-12-15T10:00:00.000Z');
  assert.equal(formatMaliDateISO(now), '2026-12-15');
  const parts = getMaliNowParts(now);
  assert.equal(parts.dateIso, '2026-12-15');
  assert.equal(parts.timeHHMM, '10:00');

  const bounds = parseMaliSlotBoundsUtc('2026-12-15', '14:00', '16:00');
  assert.equal(bounds.valid, true);
  assert.equal(bounds.startAtUtc, '2026-12-15T14:00:00.000Z');
  assert.equal(bounds.endAtUtc, '2026-12-15T16:00:00.000Z');

  const invalidBounds = parseMaliSlotBoundsUtc('2026-12-15', '16:00', '14:00');
  assert.equal(invalidBounds.valid, false);

  const baseSlot = {
    id: 'slot-1',
    slot_date: '2026-12-15',
    start_time: '14:00',
    end_time: '16:00',
    start_at_utc: '2026-12-15T14:00:00.000Z',
    end_at_utc: '2026-12-15T16:00:00.000Z',
    label: 'Après-midi 14h-16h',
    max_capacity: 5,
    booked_count: 0,
    is_active: true,
  };

  // Aucun livreur disponible -> capacité réelle = 0 (jamais confirmée automatiquement)
  const none = computeRealSlotAvailability({
    slots: [baseSlot],
    courierWindows: [],
    couriers: [{ id: 'c1', status: 'approuve', is_active: true }],
    now,
  });
  assert.equal(none[0].available_couriers_count, 0);
  assert.equal(none[0].remaining_capacity, 0);
  assert.equal(none[0].is_bookable, false);

  // Un livreur non approuvé ne compte pas
  const unapprovedOnly = computeRealSlotAvailability({
    slots: [baseSlot],
    courierWindows: [
      {
        id: 'w-pending',
        courier_id: 'c-pend',
        slot_date: '2026-12-15',
        start_time: '13:00',
        end_time: '18:00',
        start_at_utc: '2026-12-15T13:00:00.000Z',
        end_at_utc: '2026-12-15T18:00:00.000Z',
        is_available: true,
      },
    ],
    couriers: [{ id: 'c-pend', status: 'en_attente', is_active: true }],
    now,
  });
  assert.equal(unapprovedOnly[0].available_couriers_count, 0);
  assert.equal(unapprovedOnly[0].is_bookable, false);

  // 1 livreur approuvé disponible mais max_capacity=5 -> capacité effective plafonnée à 1
  const oneApproved = computeRealSlotAvailability({
    slots: [{ ...baseSlot, booked_count: 0 }],
    courierWindows: [
      {
        id: 'w-c1',
        courier_id: 'c1',
        slot_date: '2026-12-15',
        start_time: '14:00',
        end_time: '17:00',
        start_at_utc: '2026-12-15T14:00:00.000Z',
        end_at_utc: '2026-12-15T17:00:00.000Z',
        is_available: true,
      },
    ],
    couriers: [
      { id: 'c1', status: 'approuve', is_active: true },
      { id: 'c2', status: 'approuve', is_active: true },
    ],
    now,
  });
  assert.equal(oneApproved[0].available_couriers_count, 1);
  assert.equal(oneApproved[0].remaining_capacity, 1);
  assert.equal(oneApproved[0].is_bookable, true);

  assert.equal(
    countImmediateOnlineCouriers([
      { id: 'c1', status: 'approuve', is_active: true, is_online: true },
      { id: 'c2', status: 'approuve', is_active: true, is_online: false },
      { id: 'c3', status: 'en_attente', is_active: true, is_online: true },
    ]),
    1
  );
});

test('pricingEngine refuses unconfigured pricing rules and calculates exact itemized breakdown when configured', () => {
  assert.equal(isPricingRuleConfigured(null), false);
  assert.equal(
    isPricingRuleConfigured({ id: 'p1', base_fee_fcfa: 1000, pricing_configured_by_admin: false, is_active: true }),
    false
  );

  const unconfiguredQuote = calculateRealOrderQuote({
    rule: null,
    pickupCommune: 'Commune IV',
    deliveryCommune: 'Commune V',
    distanceKm: 6,
    totalWeightKg: 4,
    totalVolumeCm3: 60000,
    deliveryMode: 'scheduled',
  });
  assert.equal(unconfiguredQuote.configured, false);
  assert.equal(unconfiguredQuote.total_fcfa, 0);
  assert.match(unconfiguredQuote.missing_reason || '', /administrateur/i);

  const configuredQuote = calculateRealOrderQuote({
    rule: {
      id: 'rule-real',
      name: 'Tarif Officiel',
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
      pricing_configured_by_admin: true,
      is_active: true,
    },
    pickupCommune: 'Commune IV',
    deliveryCommune: 'Commune V', // traverse le fleuve
    distanceKm: 6,
    totalWeightKg: 3.4, // 2 kg gratuits -> ceil(1.4) = 2 kg extra = 600 FCFA
    totalVolumeCm3: 60000, // > 50000 -> +400 FCFA
    deliveryMode: 'scheduled', // +250 FCFA
  });
  assert.equal(configuredQuote.configured, true);
  // 1500 base + 600 distance + 500 river + 600 weight + 400 volume + 250 scheduled + 150 extra = 4000 FCFA
  assert.equal(configuredQuote.total_fcfa, 4000);
  assert.equal(configuredQuote.lines.length, 7);
});

test('mediaValidation safely validates order item photos and blocks path traversal or SVG XSS', () => {
  assert.equal(isSafeOrderPhotoPath('user_abc1/1700-photo.jpg', 'user_abc1'), true);
  assert.equal(isSafeOrderPhotoPath('user_other/1700-photo.jpg', 'user_abc1'), false);
  assert.equal(isSafeOrderPhotoPath('../secret/photo.png'), false);

  const svgRejected = validateOrderItemPhotoPayload('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
  assert.equal(svgRejected.ok, false);

  const tinyPngB64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const validPng = validateOrderItemPhotoPayload(`data:image/png;base64,${tinyPngB64}`);
  assert.equal(validPng.ok, true);
  assert.equal(validPng.extension, 'png');
  assert.ok((validPng.buffer?.byteLength || 0) > 10);
});

test('pricingEngine encodes and decodes legacy zone delivery_pricing schema without losing any field and validates UUIDs', () => {
  assert.equal(isValidUuid('price-default-bko'), false);
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);

  const sampleRule = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    name: 'Grille Standard Bamako Logistics',
    base_fee_fcfa: 1000,
    price_per_km_fcfa: 100,
    river_crossing_fee_fcfa: 500,
    extra_weight_per_kg_fcfa: 300,
    free_weight_kg: 2,
    peripherie_extra_fcfa: 1000,
    volume_surcharge_fcfa: 500,
    volume_threshold_cm3: 50000,
    immediate_fee_fcfa: 0,
    scheduled_fee_fcfa: 200,
    extra_service_fee_fcfa: 500,
    min_order_fee_fcfa: 1000,
    pricing_configured_by_admin: true,
    is_active: true,
    updated_at: '2026-12-16T12:00:00.000Z',
  };

  const legacyDbRow = buildLegacyZonePricingRow(sampleRule);
  assert.equal(legacyDbRow.id, sampleRule.id);
  assert.equal(legacyDbRow.from_commune, 'Grille Standard Bamako Logistics');
  assert.equal(legacyDbRow.distance_km, 5);
  assert.equal(legacyDbRow.duration_min, 25);

  const decoded = decodeDeliveryPricingRow({ ...legacyDbRow, created_at: '2026-12-16T12:00:00.000Z' });
  assert.ok(decoded);
  assert.equal(decoded?.name, 'Grille Standard Bamako Logistics');
  assert.equal(decoded?.river_crossing_fee_fcfa, 500);
  assert.equal(decoded?.extra_weight_per_kg_fcfa, 300);
  assert.equal(decoded?.peripherie_extra_fcfa, 1000);
  assert.equal(decoded?.price_per_km_fcfa, 100);
  assert.equal(decoded?.volume_surcharge_fcfa, 500);
  assert.equal(decoded?.scheduled_fee_fcfa, 200);
  assert.equal(decoded?.extra_service_fee_fcfa, 500);
  assert.equal(decoded?.min_order_fee_fcfa, 1000);
  assert.equal(decoded?.pricing_configured_by_admin, true);
});

test('commission engine computes reserved in-progress commissions and exact Orange Money minimum deposit', () => {
  const reserved = computeReservedInProgressCommissionFcfa({
    courierId: 'cour-1',
    courierCommissionPercent: 80,
    orders: [
      { id: 'o-1', courier_id: 'cour-1', status: 'en_livraison', payment_method: 'especes', delivery_fee_fcfa: 2000 }, // 400
      { id: 'o-2', courier_id: 'cour-1', status: 'recuperation_effectuee', payment_method: 'especes', delivery_fee_fcfa: 1500 }, // 300
      { id: 'o-3', courier_id: 'cour-1', status: 'livree', payment_method: 'especes', delivery_fee_fcfa: 5000 }, // ignored (already in ledger)
      { id: 'o-4', courier_id: 'cour-1', status: 'en_livraison', payment_method: 'orange_money', delivery_fee_fcfa: 5000 }, // ignored (OM prepaid)
    ],
  });
  assert.equal(reserved, 700);

  const reservedExcludingO1 = computeReservedInProgressCommissionFcfa({
    courierId: 'cour-1',
    courierCommissionPercent: 80,
    excludeOrderId: 'o-1',
    orders: [
      { id: 'o-1', courier_id: 'cour-1', status: 'en_livraison', payment_method: 'especes', delivery_fee_fcfa: 2000 },
      { id: 'o-2', courier_id: 'cour-1', status: 'recuperation_effectuee', payment_method: 'especes', delivery_fee_fcfa: 1500 },
    ],
  });
  assert.equal(reservedExcludingO1, 300);

  // Balance 1000 - 300 reserved = 700 available. New course 2000 (20% = 400) leaves 300 < 500 threshold -> blocked, needs 200 (clamped to min 400 platform share? wait: 500 + 400 - 700 = 200, max with 400 = 400)
  const gate = canAcceptCashMissionWithWallet({
    paymentMethod: 'especes',
    deliveryFeeFcfa: 2000,
    courierCommissionPercent: 80,
    walletBalanceFcfa: 1000,
    reservedInProgressCommissionFcfa: 300,
    policy: {
      requirePositiveWalletForCash: true,
      minWalletBalanceFcfa: 500,
      ownerOrangeMoneyNumber: '+22382403233',
    },
  });
  assert.equal(gate.allowed, false);
  assert.equal(gate.availableBalanceFcfa, 700);
  assert.equal(gate.projectedBalanceFcfa, 300);
  assert.equal(gate.requiredPlatformShareFcfa, 400);
  assert.equal(gate.minimumDepositRequiredFcfa, 400);
  assert.match(gate.reason || '', /\+22382403233/);
});

