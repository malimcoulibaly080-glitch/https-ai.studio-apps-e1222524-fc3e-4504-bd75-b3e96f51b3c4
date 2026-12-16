import express from 'express';
import type { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import http from 'http';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  LoginRateLimiter,
  validateEmail,
  validateMaliPhone,
  validatePassword,
  sanitizeText,
  checkRegistrationCapacity,
  isBlockedGoogleSessionForRole,
} from './src/lib/security.ts';
import {
  estimateBamakoDeliveryFee,
  estimateBamakoDistanceAndDuration,
  estimateBamakoTaxiFee,
} from './src/lib/zones.ts';
import {
  buildTaxiOrderDescription,
  isValidStatusTransition,
  normalizeTaxiVehiclePreference,
  parseOrderServiceInfo,
} from './src/lib/tracking.ts';
import {
  createAdminClient,
  extractCredentials,
  resolveEnv,
  verifyCredentials,
} from '@supabase/server/core';
import { GoogleGenAI, Type } from '@google/genai';
import {
  AUTO_LOGIN_COOKIE_NAME,
  AUTO_LOGIN_TTL_MS,
  isRoleEligibleForAutoLogin,
  issueAutoLoginToken,
  parseCookieHeader,
  verifyAutoLoginToken,
} from './src/lib/autoLogin.ts';
import {
  buildFaqPrompt,
  parseGeminiFaqJson,
  sanitizeFaqFilter,
  sanitizeFaqQuestionQuery,
  type FaqFilter,
  type FaqItem,
} from './src/lib/faq.ts';
import {
  calculateHaversineEtaMinutes,
  extractCommuneAndQuartierFromAddressComponents,
  getCoordinatesForZone,
  haversineDistanceKm,
  inferCommuneFromCoordinates,
  isValidCoordinatePair,
  isWithinMaliBounds,
  validateTelemetrySample,
} from './src/lib/geolocation.ts';
import {
  evaluateAccountCompliance,
  isValidOtpCodeFormat,
  normalizePhoneE164,
} from './src/lib/authVerification.ts';
import {
  generateSixDigitOtp,
  hashOtpWithSalt,
  issuePhoneVerifiedToken,
  verifyOtpHash,
  verifyPhoneVerifiedToken,
} from './src/lib/serverVerification.ts';
import {
  fetchZomloaSmsCredit,
  formatBkoOtpSmsMessage,
  isSafeSmsGatewayUrl,
  resolveSmsGatewayStatus,
  resolveZomloaConfig,
  sendZomloaSmsMessage,
} from './src/lib/zomloaSms.ts';
import {
  validateAndParseZomloaWebhook,
  type ParsedZomloaDeliveryEvent,
} from './src/lib/zomloaWebhook.ts';
import {
  resolvePayDunyaConfig,
  verifyPayDunyaIpnSignature,
} from './src/lib/paydunya.ts';
import {
  isSafeOrderPhotoPath,
  isSafeStorageDocPath,
  sanitizeCourierProfilePhoto,
  validateCourierUploadPayload,
  validateOrderItemPhotoPayload,
} from './src/lib/mediaValidation.ts';
import {
  DEFAULT_ITEM_CATEGORIES,
  DEFAULT_PROHIBITED_ITEMS,
  COMPLIANCE_LEGAL_DISCLAIMER,
  evaluateItemsSafety,
  sanitizeOrderItemsInput,
  summarizeOrderItems,
} from './src/lib/dispatchCatalog.ts';
import {
  computeRealSlotAvailability,
  countImmediateOnlineCouriers,
  formatMaliDateISO,
  getMaliNowParts,
  normalizeHHMM,
  parseMaliSlotBoundsUtc,
} from './src/lib/scheduling.ts';
import {
  buildLegacyZonePricingRow,
  calculateRealOrderQuote,
  decodeDeliveryPricingRow,
  isPricingRuleConfigured,
  isValidUuid,
} from './src/lib/pricingEngine.ts';
import type {
  AppNotification,
  CourierAvailabilityWindow,
  DeliveryPricingRule,
  DeliverySlot,
  ItemCategory,
  OrderItemRecord,
  OrderMissionRefusal,
  ProhibitedItem,
} from './src/types/index.ts';
import {
  DEFAULT_COURIER_COMMISSION_PERCENT,
  canAcceptCashMissionWithWallet,
  clampCourierCommissionPercent,
  computeCourierFinancialLedger,
  computePlatformRevenueSummary,
  computeReservedInProgressCommissionFcfa,
  sanitizeMaliOrangeMoneyNumber,
  type CourierTopupRequest,
  type CourierWalletEvent,
  type WalletMissionBlockInfo,
  type WalletPolicyConfig,
} from './src/lib/commission.ts';
import { buildZipBuffer, collectProjectZipEntries } from './src/lib/zipArchive.ts';
import {
  buildSocReportCsv,
  detectOrderAssignmentAnomalies,
  evaluateCourierGpsHealth,
  type SocAlertStatus,
  type SocIncidentStatus,
} from './src/lib/socEngine.ts';
import { socStore } from './src/lib/socServerStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
try {
  const isValidPublicSupabaseKey = (val?: string) => {
    const t = (val || '').trim();
    if (!t || /\s/.test(t) || t.startsWith('sb_secret_')) return false;
    return t.startsWith('sb_publishable_') || (t.startsWith('eyJ') && t.split('.').length === 3);
  };
  const envFilePath = path.resolve(__dirname, '.env');
  if (fs.existsSync(envFilePath)) {
    const parsedEnv = dotenv.parse(fs.readFileSync(envFilePath, 'utf-8'));
    if (
      (!process.env.VITE_SUPABASE_URL || !process.env.VITE_SUPABASE_URL.startsWith('http')) &&
      parsedEnv.VITE_SUPABASE_URL?.startsWith('http')
    ) {
      process.env.VITE_SUPABASE_URL = parsedEnv.VITE_SUPABASE_URL;
    }
    if (
      !isValidPublicSupabaseKey(process.env.VITE_SUPABASE_PUBLISHABLE_KEY) &&
      isValidPublicSupabaseKey(parsedEnv.VITE_SUPABASE_PUBLISHABLE_KEY)
    ) {
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY = parsedEnv.VITE_SUPABASE_PUBLISHABLE_KEY;
    }
    if (!isValidPublicSupabaseKey(process.env.VITE_SUPABASE_ANON_KEY)) {
      if (isValidPublicSupabaseKey(parsedEnv.VITE_SUPABASE_ANON_KEY)) {
        process.env.VITE_SUPABASE_ANON_KEY = parsedEnv.VITE_SUPABASE_ANON_KEY;
      } else {
        delete process.env.VITE_SUPABASE_ANON_KEY;
      }
    }
  }
} catch {
  // ignore missing .env in container deployments where secrets come from env
}

export const app = express();
app.set('trust proxy', 1);
const port = parseInt(process.env.PORT || '3000', 10);

app.use(
  '/api/webhooks/zomloa',
  express.raw({ type: () => true, limit: '64kb' })
);
app.use(
  express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

function resolveTrustedHosts(req: Request): Set<string> {
  const hosts = new Set<string>();
  const addHost = (raw?: string | string[]) => {
    const val = Array.isArray(raw) ? raw[0] : raw;
    if (!val) return;
    for (const part of val.split(',')) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) hosts.add(cleaned);
    }
  };
  addHost(req.headers['x-forwarded-host']);
  addHost(req.headers.host);
  const appUrl = String(process.env.APP_URL || '').trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      hosts.add(new URL(appUrl).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  return hosts;
}

const TRUSTED_NATIVE_ORIGINS = new Set([
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'https://localhost',
]);

function isTrustedRequestOrigin(req: Request, originHeader: string): boolean {
  try {
    const parsed = new URL(originHeader);
    const normalizedOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
    if (TRUSTED_NATIVE_ORIGINS.has(normalizedOrigin)) {
      return true;
    }
    const originHost = parsed.host.toLowerCase();
    return resolveTrustedHosts(req).has(originHost);
  } catch {
    return false;
  }
}

app.use((req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com"
  );

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin && isTrustedRequestOrigin(req, origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  // Observabilité SOC HTTP + identifiant de corrélation (zéro secret/PII journalisé)
  if (req.originalUrl.startsWith('/api/')) {
    const startNs = process.hrtime.bigint();
    const incomingCorr = typeof req.headers['x-correlation-id'] === 'string'
      ? req.headers['x-correlation-id'].trim().slice(0, 64)
      : '';
    const correlationId = incomingCorr || crypto.randomUUID();
    (req as Request & { socCorrelationId?: string; socActorRole?: string }).socCorrelationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);

    res.on('finish', () => {
      const latencyMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const actorRole =
        (req as Request & { socActorRole?: string }).socActorRole || 'anonymous';
      socStore.recordHttpRequest({
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        latencyMs,
        actorRole,
        correlationId,
        ip: req.ip || null,
      });

      const isAdminMutation =
        req.originalUrl.startsWith('/api/admin') && req.method !== 'GET';
      if (
        process.env.NODE_ENV !== 'test' &&
        (res.statusCode >= 500 || latencyMs > 2000 || isAdminMutation)
      ) {
        console.log(
          JSON.stringify({
            severity: res.statusCode >= 500 ? 'ERROR' : latencyMs > 2000 ? 'WARNING' : 'INFO',
            component: 'bko-soc-http',
            correlationId,
            method: req.method,
            path: req.originalUrl.split('?')[0],
            status: res.statusCode,
            latencyMs: Math.round(latencyMs),
            actorRole,
            timestampUtc: new Date().toISOString(),
          })
        );
      }
    });
  }

  next();
});

// -----------------------------------------------------------------------------
// RATE LIMITER & SECURITY HELPERS
// -----------------------------------------------------------------------------
const loginRateLimiter = new LoginRateLimiter(5, 5 * 60 * 1000, 5 * 60 * 1000);
const registerRateLimiter = new LoginRateLimiter(15, 10 * 60 * 1000, 10 * 60 * 1000);
const trackingRateLimiter = new LoginRateLimiter(30, 60 * 1000, 2 * 60 * 1000);
function resolveAuthTokenSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  try {
    const { data: sbEnv } = resolveEnv();
    const secretKey = sbEnv ? Object.values(sbEnv.secretKeys || {})[0] : '';
    if (secretKey) {
      return crypto.createHmac('sha256', String(secretKey)).update('bko-session-secret-v1').digest('hex');
    }
  } catch {
    // ignore
  }
  if (process.env.SUPABASE_SECRET_KEY) {
    return crypto.createHmac('sha256', process.env.SUPABASE_SECRET_KEY).update('bko-session-secret-v1').digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}
export const AUTH_TOKEN_SECRET = resolveAuthTokenSecret();
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PLATFORM_MAX_CLIENTS_CAPACITY = 100_000;
export const PLATFORM_MAX_COURIERS_CAPACITY = 100_000;

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || proto.includes('https');
}

function appendPartitionedAttributeIfHttps(res: Response, cookieName: string, isHttps: boolean): void {
  if (!isHttps) return;
  const current = res.getHeader('Set-Cookie');
  const patch = (entry: string) =>
    entry.startsWith(`${cookieName}=`) && !/;\s*partitioned\b/i.test(entry)
      ? `${entry}; Partitioned`
      : entry;
  if (typeof current === 'string') {
    res.setHeader('Set-Cookie', patch(current));
  } else if (Array.isArray(current)) {
    res.setHeader('Set-Cookie', current.map((c) => patch(String(c))));
  }
}

function setAutoLoginCookie(req: Request, res: Response, token: string): void {
  const isHttps = isHttpsRequest(req);
  res.cookie(AUTO_LOGIN_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
    maxAge: AUTO_LOGIN_TTL_MS,
  });
  appendPartitionedAttributeIfHttps(res, AUTO_LOGIN_COOKIE_NAME, isHttps);
}

function clearAutoLoginCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  res.clearCookie(AUTO_LOGIN_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
  });
  appendPartitionedAttributeIfHttps(res, AUTO_LOGIN_COOKIE_NAME, isHttps);
}

type BkoRole = 'client' | 'livreur' | 'admin' | 'gestionnaire' | 'comptable';

interface AuthenticatedUser {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  role: BkoRole;
  is_active: boolean;
  authSource: 'supabase' | 'local';
  courierId?: string;
  courierStatus?: string;
}

function normalizeBkoRole(raw?: string | null): BkoRole {
  if (raw === 'admin' || raw === 'gestionnaire' || raw === 'comptable' || raw === 'livreur') {
    return raw;
  }
  return 'client';
}

function issueServerSessionToken(
  user: Pick<ServerUser, 'id' | 'role'> & {
    email?: string | null;
    phone?: string | null;
    authSource?: 'supabase' | 'local';
  }
): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      ...(user.email ? { email: String(user.email).trim().toLowerCase() } : {}),
      ...(user.phone ? { phone: normalizePhoneE164(String(user.phone)) } : {}),
      role: user.role,
      authSource: user.authSource === 'supabase' ? 'supabase' : 'local',
      exp: Date.now() + TOKEN_TTL_MS,
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_TOKEN_SECRET).update(payload).digest('base64url');
  return `bko.${payload}.${sig}`;
}

function verifyServerSessionToken(token: string): {
  sub: string;
  email: string;
  phone: string;
  role: BkoRole;
  authSource: 'supabase' | 'local';
} | null {
  if (!token.startsWith('bko.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  const expectedSig = crypto.createHmac('sha256', AUTH_TOKEN_SECRET).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
    if (
      !parsed?.sub ||
      (!parsed?.email && !parsed?.phone) ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return {
      sub: String(parsed.sub),
      email: parsed.email ? String(parsed.email).trim().toLowerCase() : '',
      phone: parsed.phone ? normalizePhoneE164(String(parsed.phone)) : '',
      role: normalizeBkoRole(parsed.role),
      authSource: parsed.authSource === 'supabase' ? 'supabase' : 'local',
    };
  } catch {
    return null;
  }
}

function hasSupabaseServerAdmin(): boolean {
  try {
    const { data: sbEnv } = resolveEnv();
    return Boolean(sbEnv?.url && Object.keys(sbEnv.secretKeys || {}).length > 0);
  } catch {
    return false;
  }
}

function stripOrderSecretsForCourier<T extends Record<string, any>>(order: T): T {
  const copy = { ...order };
  delete copy.otp_code;
  delete copy.confirmation_code;
  return copy;
}

async function authenticateRequest(req: Request): Promise<{ user: AuthenticatedUser | null; status: number; error?: string }> {
  const result = await resolveAuthenticateRequest(req);
  (req as Request & { socActorRole?: string }).socActorRole = result.user?.role || 'anonymous';
  return result;
}

async function resolveAuthenticateRequest(req: Request): Promise<{ user: AuthenticatedUser | null; status: number; error?: string }> {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = bearerMatch ? bearerMatch[1].trim() : '';

  if (!token) {
    return { user: null, status: 401, error: 'Authentification requise (jeton Bearer absent).' };
  }

  // 1. Jeton de session serveur HMAC-SHA256 (local ou phone-only Supabase vérifié en base)
  if (token.startsWith('bko.')) {
    const decoded = verifyServerSessionToken(token);
    if (!decoded) {
      return { user: null, status: 401, error: 'Session expirée ou jeton invalide.' };
    }

    if (decoded.authSource === 'supabase' && hasSupabaseServerAdmin()) {
      const supabaseAdmin = createAdminClient();
      const { data: profile, error: profileErr } = await supabaseAdmin
        .from('profiles')
        .select('id, email, full_name, phone, role, app_role, is_active')
        .eq('id', decoded.sub)
        .maybeSingle();

      if (profileErr) {
        return {
          user: null,
          status: 503,
          error: 'Vérification du profil temporairement indisponible. Réessayez.',
        };
      }
      if (!profile) {
        return { user: null, status: 401, error: 'Compte utilisateur introuvable.' };
      }
      if (profile.is_active === false) {
        return { user: null, status: 403, error: 'Compte désactivé par l’administration.' };
      }

      const dbRole = normalizeBkoRole(profile.role || profile.app_role);
      let courierId: string | undefined;
      let courierStatus: string | undefined;
      if (dbRole === 'livreur') {
        const { data: cRow } = await supabaseAdmin
          .from('couriers')
          .select('id, status')
          .eq('user_id', decoded.sub)
          .maybeSingle();
        if (cRow) {
          courierId = cRow.id;
          courierStatus = cRow.status;
        }
      }

      return {
        user: {
          id: profile.id,
          email: (profile.email || decoded.email || '').toLowerCase(),
          full_name: profile.full_name || profile.phone || decoded.phone || 'Utilisateur BKO',
          phone: profile.phone || decoded.phone || '',
          role: dbRole,
          is_active: profile.is_active !== false,
          authSource: 'supabase',
          courierId,
          courierStatus,
        },
        status: 200,
      };
    }

    const localUser = findLocalUser({ id: decoded.sub, email: decoded.email, phone: decoded.phone });
    if (!localUser || localUser.id !== decoded.sub) {
      return { user: null, status: 401, error: 'Compte utilisateur introuvable.' };
    }
    if (!localUser.is_active) {
      return { user: null, status: 403, error: 'Ce compte est désactivé.' };
    }
    let courierId: string | undefined;
    let courierStatus: string | undefined;
    if (localUser.role === 'livreur') {
      for (const c of serverCouriers.values()) {
        if (c.user_id === localUser.id || (localUser.phone && c.phone === localUser.phone)) {
          courierId = c.id;
          courierStatus = c.status;
          break;
        }
      }
    }
    return {
      user: {
        id: localUser.id,
        email: localUser.email || '',
        full_name: localUser.full_name,
        phone: localUser.phone,
        role: localUser.role,
        is_active: localUser.is_active,
        authSource: 'local',
        courierId,
        courierStatus,
      },
      status: 200,
    };
  }

  // 2. Jeton JWT Supabase vérifié cryptographiquement + rôle résolu depuis PostgreSQL public.profiles
  const headers = new Headers();
  headers.set('authorization', `Bearer ${token}`);
  if (typeof req.headers.apikey === 'string') {
    headers.set('apikey', req.headers.apikey);
  }
  const fakeReq = new Request('http://localhost/api/auth/verify', { headers });
  const credentials = extractCredentials(fakeReq);
  const { data: auth, error } = await verifyCredentials(credentials, { auth: 'user' });

  if (error || !auth?.userClaims?.id) {
    return { user: null, status: 401, error: 'Jeton Supabase invalide ou expiré.' };
  }

  const userId = auth.userClaims.id;
  const email = (auth.userClaims.email || '').toLowerCase();

  let dbRole: BkoRole = 'client';
  let fullName = email.split('@')[0] || 'Utilisateur';
  let phone = '';
  let isActive = true;
  let courierId: string | undefined;
  let courierStatus: string | undefined;

  if (hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('profiles')
      .select('id, email, full_name, phone, role, app_role, is_active')
      .eq('id', userId)
      .maybeSingle();

    if (profileErr) {
      return {
        user: null,
        status: 503,
        error: 'Vérification du profil temporairement indisponible. Réessayez.',
      };
    }

    if (profile) {
      dbRole = normalizeBkoRole(profile.role || profile.app_role);
      fullName = profile.full_name || fullName;
      phone = profile.phone || '';
      isActive = profile.is_active !== false;
    } else {
      // Fallback sécurisé: un profil non encore synchronisé ne peut JAMAIS obtenir admin/gestionnaire/comptable
      const metaRole = (auth.userClaims as any)?.user_metadata?.role;
      dbRole = metaRole === 'livreur' ? 'livreur' : 'client';
    }

    if (!isActive) {
      return { user: null, status: 403, error: 'Compte désactivé par l’administration.' };
    }

    if (
      isBlockedGoogleSessionForRole({
        role: dbRole,
        appMetadata: (auth.userClaims as any)?.app_metadata,
        amr: (auth.userClaims as any)?.amr,
      })
    ) {
      return {
        user: null,
        status: 403,
        error: 'La connexion via Google est désactivée pour les Clients et Livreurs. Connectez-vous avec votre téléphone ou e-mail et votre mot de passe.',
      };
    }

    if (dbRole === 'livreur') {
      const { data: cRow } = await supabaseAdmin
        .from('couriers')
        .select('id, status')
        .eq('user_id', userId)
        .maybeSingle();
      if (cRow) {
        courierId = cRow.id;
        courierStatus = cRow.status;
      }
    }
  }

  return {
    user: {
      id: userId,
      email,
      full_name: fullName,
      phone,
      role: dbRole,
      is_active: isActive,
      authSource: 'supabase',
      courierId,
      courierStatus,
    },
    status: 200,
  };
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

// -----------------------------------------------------------------------------
// SERVER-AUTHORITATIVE STORES (Synchronized with API & Client)
// -----------------------------------------------------------------------------
interface ServerUser {
  id: string;
  email?: string;
  password_hash: string;
  full_name: string;
  phone: string;
  role: 'client' | 'livreur' | 'admin' | 'gestionnaire' | 'comptable';
  is_active: boolean;
  phone_verified: boolean;
  phone_verified_at?: string;
  auth_provider?: 'phone' | 'local';
  created_at: string;
}

interface ServerOrder {
  id: string;
  tracking_number: string;
  client_id?: string;
  user_id?: string;
  client_name: string;
  client_phone: string;
  pickup_commune: string;
  pickup_quartier: string;
  pickup_address: string;
  pickup_contact_name: string;
  pickup_contact_phone: string;
  pickup_lat?: number;
  pickup_lng?: number;
  delivery_commune: string;
  delivery_quartier: string;
  delivery_address: string;
  delivery_contact_name: string;
  delivery_contact_phone: string;
  delivery_lat?: number;
  delivery_lng?: number;
  service_type?: 'livraison' | 'transport_taxi';
  passenger_count?: number;
  ride_vehicle_preference?: 'moto' | 'tricycle' | 'voiture';
  parcel_description: string;
  parcel_weight_kg?: number;
  declared_total_weight_kg?: number;
  declared_dimensions_cm?: Record<string, any>;
  delivery_fee_fcfa: number;
  price_breakdown?: Record<string, any>;
  cod_amount_fcfa?: number;
  estimated_distance_km: number;
  estimated_duration_min: number;
  pickup_instructions?: string;
  delivery_instructions?: string;
  delivery_mode?: 'immediate' | 'scheduled';
  scheduled_date?: string;
  scheduled_slot_id?: string | null;
  scheduled_start_at?: string;
  scheduled_end_at?: string;
  compliance_status?: 'pending_review' | 'approved' | 'flagged' | 'rejected';
  compliance_flags?: string[];
  compliance_reviewed_by?: string;
  compliance_reviewed_at?: string;
  rejection_reason?: string;
  cancelled_by?: string;
  cancellation_reason?: string;
  idempotency_key?: string;
  items?: OrderItemRecord[];
  courier_id?: string;
  courier_name?: string;
  courier_phone?: string;
  courier_lat?: number;
  courier_lng?: number;
  courier_location_updated_at?: string;
  status: 'en_attente' | 'confirmee' | 'livreur_affecte' | 'recuperation_effectuee' | 'en_livraison' | 'livree' | 'annulee';
  status_history: Array<{
    status: string;
    changed_at: string;
    changed_by_name: string;
    changed_by_id?: string;
    note?: string;
  }>;
  payment_status: 'en_attente' | 'paye' | 'echoue' | 'rembourse';
  payment_method: 'especes' | 'orange_money';
  payment_provider: 'cash' | 'direct';
  confirmation_code: string;
  otp_code: string;
  accepted_at?: string;
  delivered_at?: string;
  created_at: string;
  updated_at: string;
}

interface ServerCourier {
  id: string;
  user_id: string;
  full_name: string;
  phone: string;
  email: string;
  commune: string;
  quartier: string;
  status: 'en_attente' | 'approuve' | 'rejete' | 'suspendu' | 'info_requise';
  is_active: boolean;
  is_online: boolean;
  current_lat?: number;
  current_lng?: number;
  last_location_at?: string;
  vehicle_type: string;
  vehicle_plate: string;
  driver_license_number?: string;
  id_document_type?: string;
  id_document_number?: string;
  id_document_name?: string;
  driver_license_file_name?: string;
  profile_photo_url?: string;
  rejection_reason?: string;
  commission_rate_percent: number;
  total_deliveries: number;
  total_earnings_fcfa: number;
  created_at: string;
  approved_at?: string;
}

interface ServerPayment {
  id: string;
  order_id: string;
  order_tracking: string;
  amount_fcfa: number;
  method: string;
  provider: string;
  transaction_ref?: string;
  idempotency_key?: string;
  status: 'en_attente' | 'paye' | 'echoue' | 'rembourse';
  webhook_verified: boolean;
  collected_by_courier_id?: string;
  reconciled_by_admin: boolean;
  reconciled_at?: string;
  received_at?: string;
  created_at: string;
}

interface ServerAuditLog {
  id: string;
  user_id?: string;
  user_email?: string;
  user_role: string;
  action: string;
  entity_type: string;
  entity_id?: string;
  details: string;
  created_at: string;
}

const serverUsersByEmail = new Map<string, ServerUser>();
const serverUsersByPhone = new Map<string, ServerUser>();
const serverUsersById = new Map<string, ServerUser>();

function upsertLocalUser(user: ServerUser): void {
  serverUsersById.set(user.id, user);
  if (user.email) {
    serverUsersByEmail.set(user.email.trim().toLowerCase(), user);
  }
  const phoneKey = normalizePhoneE164(user.phone);
  if (phoneKey) {
    serverUsersByPhone.set(phoneKey, user);
  }
}

function deleteLocalUser(user: ServerUser): void {
  serverUsersById.delete(user.id);
  if (user.email) {
    serverUsersByEmail.delete(user.email.trim().toLowerCase());
  }
  const phoneKey = normalizePhoneE164(user.phone);
  if (phoneKey) {
    serverUsersByPhone.delete(phoneKey);
  }
}

function findLocalUser(query: { id?: string; email?: string; phone?: string }): ServerUser | undefined {
  if (query.id) {
    const byId = serverUsersById.get(query.id);
    if (byId) return byId;
  }
  if (query.phone) {
    const byPhone = serverUsersByPhone.get(normalizePhoneE164(query.phone));
    if (byPhone) return byPhone;
  }
  if (query.email) {
    const byEmail = serverUsersByEmail.get(query.email.trim().toLowerCase());
    if (byEmail) return byEmail;
  }
  return undefined;
}
const serverOrders = new Map<string, ServerOrder>();
const serverCouriers = new Map<string, ServerCourier>();
const serverPayments = new Map<string, ServerPayment>();
const serverAuditLogs: ServerAuditLog[] = [];
const serverWalletEvents: CourierWalletEvent[] = [];
const serverTopupRequests: CourierTopupRequest[] = [];
const serverNotifications: AppNotification[] = [];
const serverItemCategories = new Map<string, ItemCategory>(
  DEFAULT_ITEM_CATEGORIES.map((c) => [c.id, { ...c }])
);
const serverProhibitedItems = new Map<string, ProhibitedItem>(
  DEFAULT_PROHIBITED_ITEMS.map((p) => [p.id, { ...p }])
);
const serverOrderItems = new Map<string, OrderItemRecord[]>();
const serverDeliverySlots = new Map<string, DeliverySlot>();
const serverCourierAvailabilityWindows = new Map<string, CourierAvailabilityWindow>();
const serverOrderRefusals = new Map<string, OrderMissionRefusal[]>();
const serverLocalOrderPhotos = new Map<string, { mimeType: string; dataUrl: string; ownerId: string }>();
const serverOrderIdempotencyIndex = new Map<string, string>();
let serverLocalPricingRule: DeliveryPricingRule | null | undefined = undefined;
let serverWalletPolicy: WalletPolicyConfig = {
  requirePositiveWalletForCash: false,
  minWalletBalanceFcfa: 0,
  ownerOrangeMoneyNumber: sanitizeMaliOrangeMoneyNumber(process.env.OWNER_ORANGE_MONEY_NUMBER || ''),
};
export interface ServerSmsDispatchLog {
  id: string;
  provider: string;
  provider_message_id: string | null;
  recipient: string;
  sender_id: string | null;
  category: 'otp' | 'order_confirm' | 'mission_update' | 'courier_validation' | 'transactional';
  order_id: string | null;
  user_id: string | null;
  delivery_status: 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED';
  total_units: number | null;
  failure_reason: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface ServerSmsDeliveryEvent extends ParsedZomloaDeliveryEvent {
  id: string;
  receivedAt: string;
}
export const serverSmsDispatchLogs: ServerSmsDispatchLog[] = [];
export const serverSmsDeliveryEvents: ServerSmsDeliveryEvent[] = [];
const processedIdempotencyKeys = new Set<string>();
const serverOrderGeoStore = new Map<
  string,
  { pickup_lat?: number; pickup_lng?: number; delivery_lat?: number; delivery_lng?: number }
>();
const serverCourierLocationStore = new Map<
  string,
  {
    lat: number;
    lng: number;
    heading?: number;
    speedKmh?: number;
    accuracyMeters?: number;
    isBackground?: boolean;
    recordedAt?: string;
    updated_at: string;
  }
>();

function sanitizeMapsKey(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.startsWith('your-') || trimmed.startsWith('MY_') || trimmed.includes(' ')) {
    return '';
  }
  return trimmed;
}

function resolveGoogleMapsBrowserKey(): string {
  return (
    sanitizeMapsKey(process.env.VITE_GOOGLE_MAPS_API_KEY) ||
    sanitizeMapsKey(process.env.GOOGLE_MAPS_API_KEY)
  );
}

function resolveGoogleMapsServerKey(): string {
  return (
    sanitizeMapsKey(process.env.GOOGLE_MAPS_SERVER_KEY) ||
    sanitizeMapsKey(process.env.GOOGLE_MAPS_API_KEY) ||
    sanitizeMapsKey(process.env.VITE_GOOGLE_MAPS_API_KEY)
  );
}

function resolveGoogleMapsMapId(): string {
  const custom = String(process.env.GOOGLE_MAPS_MAP_ID || process.env.VITE_GOOGLE_MAPS_MAP_ID || '').trim();
  if (!custom || custom.startsWith('your-') || custom.startsWith('MY_')) {
    return 'DEMO_MAP_ID';
  }
  return custom;
}

function enrichCourierWithGeo<T extends Record<string, any>>(courier: T): T {
  const loc =
    serverCourierLocationStore.get(String(courier.id || '')) ||
    serverCourierLocationStore.get(String(courier.user_id || ''));
  if (!loc) return courier;
  return {
    ...courier,
    current_lat: loc.lat ?? courier.current_lat,
    current_lng: loc.lng ?? courier.current_lng,
    last_location_at: loc.updated_at ?? courier.last_location_at,
    ...(loc.heading !== undefined ? { current_heading: loc.heading } : {}),
    ...(loc.speedKmh !== undefined ? { current_speed_kmh: loc.speedKmh } : {}),
  };
}

function enrichOrderWithGeo<T extends Record<string, any>>(order: T): T {
  const savedGeo =
    serverOrderGeoStore.get(String(order.id || '')) ||
    serverOrderGeoStore.get(String(order.tracking_number || '').toUpperCase());

  const pickupFallback = getCoordinatesForZone(order.pickup_commune, order.pickup_quartier);
  const deliveryFallback = getCoordinatesForZone(order.delivery_commune, order.delivery_quartier);

  const pickup_lat = isValidCoordinatePair(order.pickup_lat, order.pickup_lng)
    ? order.pickup_lat
    : savedGeo?.pickup_lat ?? pickupFallback.lat;
  const pickup_lng = isValidCoordinatePair(order.pickup_lat, order.pickup_lng)
    ? order.pickup_lng
    : savedGeo?.pickup_lng ?? pickupFallback.lng;
  const delivery_lat = isValidCoordinatePair(order.delivery_lat, order.delivery_lng)
    ? order.delivery_lat
    : savedGeo?.delivery_lat ?? deliveryFallback.lat;
  const delivery_lng = isValidCoordinatePair(order.delivery_lat, order.delivery_lng)
    ? order.delivery_lng
    : savedGeo?.delivery_lng ?? deliveryFallback.lng;

  const isInFlight = ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(
    String(order.status || '')
  );
  const courierLoc =
    isInFlight && order.courier_id
      ? serverCourierLocationStore.get(String(order.courier_id))
      : undefined;

  const serviceInfo = parseOrderServiceInfo(order);

  return {
    ...order,
    service_type: serviceInfo.serviceType,
    ...(serviceInfo.isTaxi
      ? {
          passenger_count: serviceInfo.passengerCount,
          ride_vehicle_preference: serviceInfo.vehiclePreference,
        }
      : {}),
    pickup_lat,
    pickup_lng,
    delivery_lat,
    delivery_lng,
    ...(courierLoc
      ? {
          courier_lat: courierLoc.lat,
          courier_lng: courierLoc.lng,
          courier_heading: courierLoc.heading,
          courier_speed_kmh: courierLoc.speedKmh,
          courier_location_updated_at: courierLoc.updated_at,
        }
      : {}),
  };
}

// Compte administrateur principal protégé (UUID Supabase préservé intégralement)
const PROTECTED_ADMIN_UUID = '5c56d7bc-4d6e-42f4-854d-fdc4cc856884';
const INITIAL_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'malimcoulibaly080@gmail.com').toLowerCase();
const INITIAL_ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
if (INITIAL_ADMIN_PASSWORD) {
  upsertLocalUser({
    id: 'usr-admin-system',
    email: INITIAL_ADMIN_EMAIL,
    password_hash: hashPassword(INITIAL_ADMIN_PASSWORD),
    full_name: 'Direction BKO-Livraison',
    phone: '+22376000000',
    role: 'admin',
    is_active: true,
    phone_verified: true,
    auth_provider: 'local',
    created_at: new Date().toISOString(),
  });
}

export function seedTestAdminForE2e(email: string, password: string): void {
  upsertLocalUser({
    id: 'usr-admin-system',
    email: email.trim().toLowerCase(),
    password_hash: hashPassword(password),
    full_name: 'Direction BKO-Livraison',
    phone: '+22376000000',
    role: 'admin',
    is_active: true,
    phone_verified: true,
    auth_provider: 'local',
    created_at: new Date().toISOString(),
  });
}

export function setTestPricingRuleForE2e(rule: DeliveryPricingRule | null | undefined): void {
  serverLocalPricingRule = rule;
}

function recordServerAudit(entry: Omit<ServerAuditLog, 'id' | 'created_at'>) {
  const createdAt = new Date().toISOString();
  serverAuditLogs.unshift({
    ...entry,
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    created_at: createdAt,
  });
  if (serverAuditLogs.length > 500) serverAuditLogs.length = 500;

  const socEntry = socStore.appendAuditEntry({
    actor_id: entry.user_id || null,
    actor_role: entry.user_role || 'system',
    actor_label: entry.user_email || entry.user_role || 'system',
    action_type: entry.action,
    resource_type: entry.entity_type || 'system',
    resource_id: entry.entity_id || null,
    outcome: entry.action.includes('FAILED') || entry.action.includes('DENIED') ? 'DENIED' : 'SUCCESS',
    metadata: { details: entry.details },
  });

  if (socStore.isSupabaseSocTablesReady() && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      void supabaseAdmin.from('soc_audit_trail').insert([
        {
          event_id: socEntry.event_id,
          occurred_at_utc: socEntry.occurred_at_utc,
          actor_id: socEntry.actor_id,
          actor_role: socEntry.actor_role,
          actor_label: socEntry.actor_label,
          action_type: socEntry.action_type,
          resource_type: socEntry.resource_type,
          resource_id: socEntry.resource_id,
          outcome: socEntry.outcome,
          correlation_id: socEntry.correlation_id,
          metadata: socEntry.metadata,
          prev_hash: socEntry.prev_hash,
          entry_hash: socEntry.entry_hash,
        },
      ]);
    } catch {
      // non-blocking async persistence
    }
  }
}

// -----------------------------------------------------------------------------
// PAYMENT ADAPTER ARCHITECTURE
// -----------------------------------------------------------------------------
export interface PaymentInvoiceRequest {
  orderId: string;
  trackingNumber: string;
  amountFcfa: number;
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
}

export interface PaymentInvoiceResult {
  success: boolean;
  configured: boolean;
  provider: string;
  transactionId?: string;
  token?: string;
  paymentUrl?: string;
  message: string;
  instructions?: string;
}

export interface PaymentGatewayAdapter {
  providerName: string;
  isConfigured(): boolean;
  createInvoice(req: PaymentInvoiceRequest): Promise<PaymentInvoiceResult>;
  verifyWebhook(signature: string, payload: any): boolean;
}

export class CashOnDeliveryAdapter implements PaymentGatewayAdapter {
  providerName = 'cash';

  isConfigured(): boolean {
    return true;
  }

  async createInvoice(req: PaymentInvoiceRequest): Promise<PaymentInvoiceResult> {
    return {
      success: true,
      configured: true,
      provider: this.providerName,
      message: `Paiement en espèces à la livraison activé. Montant attendu : ${req.amountFcfa} FCFA.`,
      instructions: 'Le livreur encaissera le montant lors de la remise du colis et validera le code OTP client.',
    };
  }

  verifyWebhook(): boolean {
    return true;
  }
}

const codAdapter = new CashOnDeliveryAdapter();

// -----------------------------------------------------------------------------
// 1. Health & Diagnostics (including @supabase/server verification)
// -----------------------------------------------------------------------------
const BKO_DIAGNOSTIC_TABLES = [
  'profiles',
  'logements',
  'clients',
  'addresses',
  'couriers',
  'orders',
  'order_status_history',
  'payments',
  'payment_events',
  'delivery_pricing',
  'expenses',
  'notifications',
  'audit_logs',
];
const BKO_CORE_TABLES = [
  'profiles',
  'clients',
  'couriers',
  'orders',
  'payments',
  'payment_events',
  'delivery_pricing',
];
const BKO_REQUIRED_COLUMNS: Record<string, string[]> = {
  profiles: ['role', 'email', 'full_name', 'phone', 'is_active'],
  clients: ['commune', 'quartier', 'total_orders_count'],
  addresses: ['user_id', 'title', 'address_details'],
  couriers: ['is_active', 'commission_rate_percent', 'approved_at'],
  orders: ['status_history', 'payment_provider', 'delivered_at', 'updated_at'],
  order_status_history: ['status', 'changed_by_id', 'changed_by_name'],
  payments: ['order_tracking', 'amount_fcfa', 'method', 'idempotency_key', 'reconciled_by_admin'],
  expenses: ['title', 'amount_fcfa', 'date'],
  notifications: ['type', 'message', 'read'],
  audit_logs: ['user_id', 'user_role'],
};
const BKO_REQUIRED_RPCS = [
  'accept_order_mission',
  'update_order_mission_step',
  'confirm_order_delivery_otp',
];

let bucketProvisionAttempted = false;
let orderPhotosBucketAttempted = false;

async function ensureCourierDocumentsBucket(): Promise<{ ready: boolean; buckets: string[]; error?: string }> {
  const supabaseAdmin = createAdminClient();
  const { data: bucketList, error: listErr } = await supabaseAdmin.storage.listBuckets();
  const bucketNames = Array.isArray(bucketList) ? bucketList.map((b) => b.name) : [];

  if (bucketNames.includes('courier-documents')) {
    return { ready: true, buckets: bucketNames };
  }

  if (!listErr && !bucketProvisionAttempted) {
    bucketProvisionAttempted = true;
    try {
      const { error: createErr } = await supabaseAdmin.storage.createBucket('courier-documents', {
        public: false,
        fileSizeLimit: 5 * 1024 * 1024,
      });
      if (!createErr) {
        return { ready: true, buckets: [...bucketNames, 'courier-documents'] };
      }
      return { ready: false, buckets: bucketNames, error: createErr.message };
    } catch (err: any) {
      return { ready: false, buckets: bucketNames, error: err?.message };
    }
  }

  return { ready: false, buckets: bucketNames, error: listErr?.message };
}

async function ensureOrderPhotosBucket(): Promise<{ ready: boolean; error?: string }> {
  const supabaseAdmin = createAdminClient();
  const { data: bucketList, error: listErr } = await supabaseAdmin.storage.listBuckets();
  const bucketNames = Array.isArray(bucketList) ? bucketList.map((b) => b.name) : [];

  if (bucketNames.includes('order-photos')) {
    return { ready: true };
  }

  if (!listErr && !orderPhotosBucketAttempted) {
    orderPhotosBucketAttempted = true;
    try {
      const { error: createErr } = await supabaseAdmin.storage.createBucket('order-photos', {
        public: false,
        fileSizeLimit: 5 * 1024 * 1024,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      });
      if (!createErr) {
        return { ready: true };
      }
      return { ready: false, error: createErr.message };
    } catch (err: any) {
      return { ready: false, error: err?.message };
    }
  }

  return { ready: false, error: listErr?.message };
}

async function persistServerNotification(
  params: {
    userId?: string | null;
    type: AppNotification['type'];
    title: string;
    message: string;
    orderId?: string | null;
  },
  authSource: 'supabase' | 'local'
): Promise<void> {
  const nowIso = new Date().toISOString();
  const item: AppNotification = {
    id: crypto.randomUUID(),
    user_id: params.userId || undefined,
    type: params.type,
    title: params.title,
    message: params.message,
    read: false,
    order_id: params.orderId || undefined,
    created_at: nowIso,
  };
  serverNotifications.unshift(item);
  if (serverNotifications.length > 300) serverNotifications.length = 300;

  if (authSource === 'supabase' && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { error } = await supabaseAdmin.from('notifications').insert([
        {
          id: item.id,
          user_id: params.userId || null,
          type: params.type,
          title: params.title,
          message: params.message,
          read: false,
          order_id: params.orderId || null,
        },
      ]);
      if (error) {
        await supabaseAdmin.from('notifications').insert([
          {
            id: item.id,
            user_id: params.userId || null,
            notification_type: params.type,
            title: params.title,
            body: params.message,
            order_id: params.orderId || null,
          } as any,
        ]);
      }
    } catch {
      // non-blocking notification write
    }
  }
}

async function loadCatalogAndSchedulingContext(
  authSource: 'supabase' | 'local'
): Promise<{
  categories: ItemCategory[];
  prohibitedItems: ProhibitedItem[];
  slots: DeliverySlot[];
  courierWindows: CourierAvailabilityWindow[];
  couriers: any[];
  pricingRule: DeliveryPricingRule | null;
  pricingConfigured: boolean;
  migration15Ready: boolean;
}> {
  if (authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const [catRes, prohRes, slotRes, winRes, courRes, priceRes] = await Promise.all([
      supabaseAdmin.from('item_categories').select('*').order('sort_order', { ascending: true }),
      supabaseAdmin.from('prohibited_items').select('*').order('created_at', { ascending: true }),
      supabaseAdmin.from('delivery_slots').select('*').order('slot_date', { ascending: true }).order('start_time', { ascending: true }),
      supabaseAdmin.from('courier_availability_windows').select('*').order('slot_date', { ascending: true }),
      supabaseAdmin.from('couriers').select('id, user_id, full_name, status, is_active, is_online'),
      supabaseAdmin.from('delivery_pricing').select('*').eq('is_active', true).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    ]);

    let rawPricingRow = priceRes.data;
    if (priceRes.error) {
      const { data: fallbackPricingData } = await supabaseAdmin
        .from('delivery_pricing')
        .select('*')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      rawPricingRow = fallbackPricingData || null;
    }

    const migration15Ready = !catRes.error && !prohRes.error && !slotRes.error && !winRes.error;
    const categories =
      !catRes.error && Array.isArray(catRes.data) && catRes.data.length > 0
        ? (catRes.data as ItemCategory[])
        : Array.from(serverItemCategories.values());
    const prohibitedItems =
      !prohRes.error && Array.isArray(prohRes.data) && prohRes.data.length > 0
        ? (prohRes.data as ProhibitedItem[])
        : Array.from(serverProhibitedItems.values());
    const rawSlots = !slotRes.error && Array.isArray(slotRes.data)
      ? (slotRes.data as DeliverySlot[])
      : Array.from(serverDeliverySlots.values());
    const courierWindows = !winRes.error && Array.isArray(winRes.data)
      ? (winRes.data as CourierAvailabilityWindow[])
      : Array.from(serverCourierAvailabilityWindows.values());
    const couriers = Array.isArray(courRes.data) ? courRes.data : [];

    const pricingRow = decodeDeliveryPricingRow(rawPricingRow);
    const pricingConfigured = isPricingRuleConfigured(pricingRow);
    const enrichedSlots = computeRealSlotAvailability({
      slots: rawSlots,
      courierWindows,
      couriers,
    });

    return {
      categories,
      prohibitedItems,
      slots: enrichedSlots,
      courierWindows,
      couriers,
      pricingRule: pricingRow,
      pricingConfigured,
      migration15Ready,
    };
  }

  const couriers = Array.from(serverCouriers.values());
  const rawSlots = Array.from(serverDeliverySlots.values()).sort((a, b) =>
    `${a.slot_date}T${a.start_time}`.localeCompare(`${b.slot_date}T${b.start_time}`)
  );
  const courierWindows = Array.from(serverCourierAvailabilityWindows.values());
  const pricingRow = serverLocalPricingRule ?? null;
  return {
    categories: Array.from(serverItemCategories.values()),
    prohibitedItems: Array.from(serverProhibitedItems.values()),
    slots: computeRealSlotAvailability({
      slots: rawSlots,
      courierWindows,
      couriers,
    }),
    courierWindows,
    couriers,
    pricingRule: pricingRow,
    pricingConfigured: isPricingRuleConfigured(pricingRow),
    migration15Ready: true,
  };
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    app: 'BKO-Livraison',
    region: 'Bamako (Mali)',
    version: '2.2.0',
    timestamp: new Date().toISOString(),
  });
});

// -----------------------------------------------------------------------------
// GOOGLE MAPS PLATFORM & GÉOLOCALISATION BAMAKO (Proxy sécurisé sans exposition CORS)
// -----------------------------------------------------------------------------
const MAPS_ROUTE_CACHE_TTL_MS = 45_000;
const MAPS_GEOCODE_CACHE_TTL_MS = 10 * 60 * 1000;
const mapsRouteCache = new Map<string, { payload: Record<string, any>; expiresAt: number }>();
const mapsGeocodeCache = new Map<string, { payload: Record<string, any>; expiresAt: number }>();

app.get('/api/maps/config', (_req: Request, res: Response) => {
  const apiKey = resolveGoogleMapsBrowserKey();
  res.status(200).json({
    configured: Boolean(apiKey),
    apiKey,
    mapId: resolveGoogleMapsMapId(),
    region: 'ML',
    language: 'fr',
  });
});

app.post('/api/maps/reverse-geocode', async (req: Request, res: Response) => {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);

  if (!isValidCoordinatePair(lat, lng)) {
    res.status(400).json({ success: false, error: 'Coordonnées GPS invalides.' });
    return;
  }

  const cacheKey = `${lat.toFixed(4)}:${lng.toFixed(4)}`;
  const cached = mapsGeocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.status(200).json({ ...cached.payload, cached: true });
    return;
  }

  const fallbackZone = inferCommuneFromCoordinates(lat, lng);
  const apiKey = resolveGoogleMapsServerKey();

  if (!apiKey) {
    res.status(200).json({
      success: true,
      source: 'zone-fallback',
      lat,
      lng,
      commune: fallbackZone.commune,
      quartier: fallbackZone.quartier,
      formattedAddress: `${fallbackZone.quartier}, ${fallbackZone.commune}, Bamako`,
      quotaExceeded: false,
    });
    return;
  }

  try {
    const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
    url.searchParams.append('location.latitude', String(lat));
    url.searchParams.append('location.longitude', String(lng));
    url.searchParams.append('languageCode', 'fr');
    url.searchParams.append('regionCode', 'ML');

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.placeId,results.formattedAddress,results.addressComponents,plusCode',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
    });

    if (response.status === 429) {
      res.status(200).json({
        success: true,
        source: 'zone-fallback',
        quotaExceeded: true,
        lat,
        lng,
        commune: fallbackZone.commune,
        quartier: fallbackZone.quartier,
        formattedAddress: `${fallbackZone.quartier}, ${fallbackZone.commune}, Bamako`,
      });
      return;
    }

    if (!response.ok) {
      res.status(200).json({
        success: true,
        source: 'zone-fallback',
        lat,
        lng,
        commune: fallbackZone.commune,
        quartier: fallbackZone.quartier,
        formattedAddress: `${fallbackZone.quartier}, ${fallbackZone.commune}, Bamako`,
      });
      return;
    }

    const payload: any = await response.json();
    if (payload?.error?.status === 'RESOURCE_EXHAUSTED') {
      res.status(200).json({
        success: true,
        source: 'zone-fallback',
        quotaExceeded: true,
        lat,
        lng,
        commune: fallbackZone.commune,
        quartier: fallbackZone.quartier,
        formattedAddress: `${fallbackZone.quartier}, ${fallbackZone.commune}, Bamako`,
      });
      return;
    }

    const top = Array.isArray(payload?.results) ? payload.results[0] : null;
    const parsed = extractCommuneAndQuartierFromAddressComponents(
      top?.formattedAddress || '',
      Array.isArray(top?.addressComponents) ? top.addressComponents : [],
      { lat, lng }
    );

    const resultPayload = {
      success: true,
      source: 'google-geocoding-v4',
      quotaExceeded: false,
      lat,
      lng,
      commune: parsed.commune,
      quartier: parsed.quartier,
      formattedAddress: parsed.formattedAddress,
      plusCode: top?.plusCode?.compoundCode || payload?.plusCode?.compoundCode || undefined,
    };
    mapsGeocodeCache.set(cacheKey, {
      payload: resultPayload,
      expiresAt: Date.now() + MAPS_GEOCODE_CACHE_TTL_MS,
    });
    res.status(200).json(resultPayload);
  } catch {
    res.status(200).json({
      success: true,
      source: 'zone-fallback',
      lat,
      lng,
      commune: fallbackZone.commune,
      quartier: fallbackZone.quartier,
      formattedAddress: `${fallbackZone.quartier}, ${fallbackZone.commune}, Bamako`,
    });
  }
});

app.post('/api/maps/route-estimate', async (req: Request, res: Response) => {
  const originLat = Number(req.body?.origin?.lat);
  const originLng = Number(req.body?.origin?.lng);
  const destLat = Number(req.body?.destination?.lat);
  const destLng = Number(req.body?.destination?.lng);
  const travelMode = req.body?.travelMode === 'DRIVE' ? 'DRIVE' : 'TWO_WHEELER';

  if (!isValidCoordinatePair(originLat, originLng) || !isValidCoordinatePair(destLat, destLng)) {
    res.status(400).json({ success: false, error: 'Coordonnées trajet invalides.' });
    return;
  }

  const routeCacheKey = `${travelMode}:${originLat.toFixed(3)},${originLng.toFixed(3)}->${destLat.toFixed(3)},${destLng.toFixed(3)}`;
  const cachedRoute = mapsRouteCache.get(routeCacheKey);
  if (cachedRoute && cachedRoute.expiresAt > Date.now()) {
    res.status(200).json({ ...cachedRoute.payload, cached: true });
    return;
  }

  const haversineKm = haversineDistanceKm(
    { lat: originLat, lng: originLng },
    { lat: destLat, lng: destLng }
  );
  const fallbackEta = calculateHaversineEtaMinutes(haversineKm);

  const apiKey = resolveGoogleMapsServerKey();
  if (!apiKey) {
    res.status(200).json({
      success: true,
      source: 'haversine-fallback',
      distanceKm: haversineKm,
      durationMin: fallbackEta,
      encodedPolyline: null,
      quotaExceeded: false,
    });
    return;
  }

  try {
    const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
      body: JSON.stringify({
        origin: {
          location: { latLng: { latitude: originLat, longitude: originLng } },
        },
        destination: {
          location: { latLng: { latitude: destLat, longitude: destLng } },
        },
        travelMode,
        routingPreference: 'TRAFFIC_AWARE',
        languageCode: 'fr',
        regionCode: 'ML',
      }),
    });

    if (response.status === 429) {
      res.status(200).json({
        success: true,
        source: 'haversine-fallback',
        distanceKm: haversineKm,
        durationMin: fallbackEta,
        encodedPolyline: null,
        quotaExceeded: true,
      });
      return;
    }

    const payload: any = await response.json();
    if (payload?.error?.status === 'RESOURCE_EXHAUSTED' || !Array.isArray(payload?.routes) || !payload.routes[0]) {
      res.status(200).json({
        success: true,
        source: 'haversine-fallback',
        distanceKm: haversineKm,
        durationMin: fallbackEta,
        encodedPolyline: null,
        quotaExceeded: payload?.error?.status === 'RESOURCE_EXHAUSTED',
      });
      return;
    }

    const route = payload.routes[0];
    const meters = Number(route.distanceMeters || 0);
    const secStr = String(route.duration || '0s').replace(/s$/i, '');
    const durationSec = Number(secStr) || 0;

    const resultPayload = {
      success: true,
      source: 'google-routes-v2',
      distanceKm: meters > 0 ? Math.round((meters / 1000) * 10) / 10 : haversineKm,
      durationMin: durationSec > 0 ? Math.max(5, Math.round(durationSec / 60)) : fallbackEta,
      encodedPolyline: route.polyline?.encodedPolyline || null,
      quotaExceeded: false,
    };

    if (mapsRouteCache.size > 400) {
      mapsRouteCache.clear();
    }
    mapsRouteCache.set(routeCacheKey, {
      payload: resultPayload,
      expiresAt: Date.now() + MAPS_ROUTE_CACHE_TTL_MS,
    });

    res.status(200).json(resultPayload);
  } catch {
    res.status(200).json({
      success: true,
      source: 'haversine-fallback',
      distanceKm: haversineKm,
      durationMin: fallbackEta,
      encodedPolyline: null,
      quotaExceeded: false,
    });
  }
});

// -----------------------------------------------------------------------------
// FAQ Dynamique via Gemini API (Exécution strictement côté serveur)
// -----------------------------------------------------------------------------
const FAQ_CACHE_TTL_MS = 15 * 60 * 1000;
const faqCache = new Map<string, { items: FaqItem[]; generatedAt: string; expiresAt: number }>();

function getServerGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function handleDynamicFaqRequest(
  req: Request,
  res: Response,
  rawCategory: unknown,
  rawQuestion: unknown,
  forceRefresh: boolean
): Promise<void> {
  const filter: FaqFilter = sanitizeFaqFilter(typeof rawCategory === 'string' ? rawCategory : undefined);
  const customQuestion = sanitizeFaqQuestionQuery(typeof rawQuestion === 'string' ? rawQuestion : undefined);
  const cacheKey = `${filter}::${customQuestion.toLowerCase()}`;

  if (!forceRefresh) {
    const cached = faqCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.status(200).json({
        success: true,
        cached: true,
        category: filter,
        generatedAt: cached.generatedAt,
        items: cached.items,
      });
      return;
    }
  }

  const ai = getServerGeminiClient();
  if (!ai) {
    res.status(503).json({
      success: false,
      retryable: true,
      error:
        'La FAQ dynamique est momentanément indisponible. Veuillez réessayer dans un instant.',
    });
    return;
  }

  try {
    const faqConfig = {
      systemInstruction:
        'Tu réponds uniquement au format JSON demandé, en français professionnel et concis, sans inventer de tarifs ni de règles hors contexte BKO-Livraison.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING, description: 'Identifiant court unique de la question.' },
            category: {
              type: Type.STRING,
              description: 'Catégorie parmi: client, livreur, tarifs, securite.',
            },
            question: { type: Type.STRING, description: 'Question fréquente claire en français.' },
            answer: {
              type: Type.STRING,
              description: 'Réponse précise et pratique en 1 à 3 phrases en français.',
            },
          },
          required: ['id', 'category', 'question', 'answer'],
        },
      },
    };
    const promptText = buildFaqPrompt(filter, customQuestion || undefined);

    let response;
    try {
      response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptText,
        config: faqConfig,
      });
    } catch (primaryErr: any) {
      const pMsg = String(primaryErr?.message || '');
      const pStatus = Number(primaryErr?.status || primaryErr?.code || 0);
      if (
        pStatus === 503 ||
        pStatus === 429 ||
        pMsg.includes('503') ||
        pMsg.includes('UNAVAILABLE') ||
        pMsg.includes('high demand')
      ) {
        response = await ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: promptText,
          config: faqConfig,
        });
      } else {
        throw primaryErr;
      }
    }

    const items = parseGeminiFaqJson(response.text);
    if (items.length === 0) {
      res.status(502).json({
        success: false,
        retryable: true,
        error: 'Réponse FAQ vide ou invalide reçue de Gemini. Veuillez réessayer.',
      });
      return;
    }

    const generatedAt = new Date().toISOString();
    faqCache.set(cacheKey, {
      items,
      generatedAt,
      expiresAt: Date.now() + FAQ_CACHE_TTL_MS,
    });

    res.status(200).json({
      success: true,
      cached: false,
      category: filter,
      generatedAt,
      items,
    });
  } catch (err: any) {
    const rawMsg = String(err?.message || '').replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED]');
    const errStatus = Number(err?.status || err?.code || 0);
    console.error('[BKO-Livraison] FAQ Gemini error:', errStatus || 'UNKNOWN', rawMsg.slice(0, 180));
    const isQuota = rawMsg.includes('429') || rawMsg.toLowerCase().includes('quota') || errStatus === 429;
    const isKeyInvalid =
      errStatus === 400 ||
      errStatus === 403 ||
      rawMsg.includes('403') ||
      rawMsg.includes('API_KEY') ||
      rawMsg.toLowerCase().includes('api key not valid');
    const statusCode = isQuota ? 429 : isKeyInvalid ? 503 : 502;
    res.status(statusCode).json({
      success: false,
      retryable: true,
      error: isQuota
        ? 'Quota Gemini temporairement atteint. Réessayez dans quelques instants.'
        : 'Impossible de générer la FAQ dynamique via Gemini pour le moment.',
    });
  }
}

app.get('/api/faq', async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  await handleDynamicFaqRequest(req, res, req.query.category, req.query.q, forceRefresh);
});

app.post('/api/faq', async (req: Request, res: Response) => {
  const forceRefresh = Boolean(req.body?.refresh);
  await handleDynamicFaqRequest(req, res, req.body?.category, req.body?.question, forceRefresh);
});

// Scripts SQL désactivés sur HTTP pour protéger l'architecture interne de la base de données
app.get('/api/supabase/migration-sql', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Ressource indisponible.' });
});

app.get('/api/supabase/status', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ error: authCheck.error || 'Non autorisé.' });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ error: 'Accès refusé : réservé à l’administrateur.' });
    return;
  }

  const { data: sbEnv, error: envError } = resolveEnv();
  const hasUrl = Boolean(sbEnv?.url);
  const hasPublishableKey = Boolean(sbEnv && Object.keys(sbEnv.publishableKeys).length > 0);
  const hasSecretKey = Boolean(sbEnv && Object.keys(sbEnv.secretKeys).length > 0);
  const hasJwks = Boolean(sbEnv?.jwks);

  if (envError || !sbEnv || !hasSecretKey) {
    res.status(200).json({
      configured: false,
      serverConnected: false,
      schemaReady: false,
      message: 'Configuration serveur incomplète.',
    });
    return;
  }

  try {
    const supabaseAdmin = createAdminClient();
    const existingTables: Record<string, boolean> = {};

    await Promise.all(
      BKO_DIAGNOSTIC_TABLES.map(async (table) => {
        try {
          const { error } = await supabaseAdmin.from(table).select('id').limit(1);
          existingTables[table] = !error;
        } catch {
          existingTables[table] = false;
        }
      })
    );

    const bucketStatus = await ensureCourierDocumentsBucket();
    const tablesReady = BKO_CORE_TABLES.every((t) => existingTables[t]);

    res.status(200).json({
      configured: true,
      serverConnected: bucketStatus.ready || Object.values(existingTables).some(Boolean),
      hasUrl,
      hasPublishableKey,
      hasJwks,
      tablesReady,
      courierBucketReady: bucketStatus.ready,
      checkedAt: new Date().toISOString(),
    });
  } catch {
    res.status(500).json({
      configured: true,
      serverConnected: false,
      message: 'Erreur de vérification du service.',
    });
  }
});

app.get('/api/supabase/verify-session', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({
      verified: false,
      code: 'UNAUTHORIZED',
      message: authCheck.error || 'Jeton absent ou invalide.',
    });
    return;
  }

  res.status(200).json({
    verified: true,
    mode: authCheck.user.authSource,
    userId: authCheck.user.id,
    email: authCheck.user.email,
    role: authCheck.user.role,
    isActive: authCheck.user.is_active,
  });
});

app.get('/api/auth/me', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const u = authCheck.user;
  let courier: any = null;
  let client: any = null;
  let phoneVerified = true;

  if (u.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const isStaff = ['admin', 'gestionnaire', 'comptable'].includes(u.role);
    if (!isStaff && u.id !== PROTECTED_ADMIN_UUID && u.email !== INITIAL_ADMIN_EMAIL) {
      const [{ data: uRes }, { data: prof }] = await Promise.all([
        supabaseAdmin.auth.admin.getUserById(u.id),
        supabaseAdmin.from('profiles').select('*').eq('id', u.id).maybeSingle(),
      ]);
      const authUser = uRes?.user;
      if (!authUser) {
        res.status(401).json({ success: false, error: 'Compte utilisateur introuvable.' });
        return;
      }
      if (
        isBlockedGoogleSessionForRole({
          role: u.role,
          appMetadata: (authUser as any)?.app_metadata,
        })
      ) {
        res.status(403).json({
          success: false,
          error_code: 'GOOGLE_AUTH_DISABLED_FOR_CLIENTS_COURIERS',
          error:
            'La connexion via Google est désactivée pour les Clients et Livreurs. Connectez-vous avec votre téléphone ou e-mail et votre mot de passe.',
        });
        return;
      }
      const compliance = evaluateAccountCompliance({
        id: u.id,
        email: u.email,
        role: u.role,
        phoneConfirmed: Boolean(authUser.phone_confirmed_at),
        phoneVerifiedMeta: Boolean((authUser.user_metadata as any)?.phone_verified),
        phoneVerifiedProfile: Boolean((prof as any)?.phone_verified),
        phone: prof?.phone || authUser.phone || (authUser.user_metadata as any)?.phone || '',
      });
      phoneVerified = compliance.phoneValidated;

      if (!compliance.compliant) {
        purgeUnverifiedPhoneAccounts({ source: 'auth_me_guard' }).catch(() => {});
        res.status(403).json({
          success: false,
          error_code: 'ACCOUNT_UNVERIFIED_PURGED',
          error:
            'Compte incomplet (téléphone ou e-mail manquant). Veuillez créer un nouveau compte Client ou Livreur.',
        });
        return;
      }
    } else if (isStaff) {
      const { data: prof } = await supabaseAdmin
        .from('profiles')
        .select('phone_verified')
        .eq('id', u.id)
        .maybeSingle();
      phoneVerified = Boolean(prof?.phone_verified);
    }

    if (u.role === 'livreur') {
      const { data } = await supabaseAdmin.from('couriers').select('*').eq('user_id', u.id).maybeSingle();
      courier = data || null;
    } else if (u.role === 'client') {
      const { data } = await supabaseAdmin.from('clients').select('*').eq('user_id', u.id).maybeSingle();
      client = data || null;
    }
  } else if (u.role === 'livreur') {
    for (const c of serverCouriers.values()) {
      if (c.user_id === u.id || (u.phone && c.phone === u.phone)) {
        courier = c;
        break;
      }
    }
  }

  res.status(200).json({
    success: true,
    profile: {
      id: u.id,
      email: u.email,
      full_name: u.full_name,
      phone: u.phone,
      role: u.role,
      is_active: u.is_active,
      phone_verified: phoneVerified,
    },
    courier,
    client,
  });
});

// -----------------------------------------------------------------------------
// 2. Payment Modes Status
// -----------------------------------------------------------------------------
app.get('/api/payments/status', (_req: Request, res: Response) => {
  res.json({
    supportedMethods: ['Espèces à la livraison (COD)'],
  });
});

// -----------------------------------------------------------------------------
// 3. AUTHENTIFICATION TÉLÉPHONE + OTP SMS & PURGE COMPTES NON VÉRIFIÉS
// -----------------------------------------------------------------------------
type PhoneOtpPurpose = 'login' | 'register' | 'admin_bind';

interface PhoneOtpChallengeRecord {
  id: string;
  phone: string;
  role: string;
  purpose: PhoneOtpPurpose;
  codeHash: string;
  salt: string;
  attempts: number;
  verified: boolean;
  expiresAt: number;
  createdAt: number;
}

const PHONE_OTP_TTL_MS = 10 * 60 * 1000;
const PHONE_OTP_RESEND_COOLDOWN_MS = 45 * 1000;
const phoneOtpMemoryStore = new Map<string, PhoneOtpChallengeRecord>();
const phoneOtpLastSentAt = new Map<string, number>();
const phoneOtpSendRateLimiter = new LoginRateLimiter(6, 15 * 60 * 1000, 10 * 60 * 1000);

let cachedGoTruePhoneSettings: { fetchedAt: number; phoneEnabled: boolean } = {
  fetchedAt: 0,
  phoneEnabled: false,
};

async function isSupabasePhoneAuthEnabled(): Promise<boolean> {
  if (Date.now() - cachedGoTruePhoneSettings.fetchedAt < 30_000) {
    return cachedGoTruePhoneSettings.phoneEnabled;
  }
  try {
    const { data: sbEnv } = resolveEnv();
    const url = sbEnv?.url || process.env.SUPABASE_URL;
    const pubKey =
      (sbEnv && Object.values(sbEnv.publishableKeys || {})[0]) ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !pubKey) return false;
    const resp = await fetch(`${String(url).replace(/\/$/, '')}/auth/v1/settings`, {
      headers: { apikey: String(pubKey) },
    });
    if (!resp.ok) return false;
    const json = (await resp.json().catch(() => ({}))) as any;
    const enabled = Boolean(json?.external?.phone);
    cachedGoTruePhoneSettings = { fetchedAt: Date.now(), phoneEnabled: enabled };
    return enabled;
  } catch {
    return false;
  }
}

function getSmsGatewayStatus() {
  return resolveSmsGatewayStatus(process.env);
}

async function recordSmsDispatch(entry: {
  provider: string;
  providerMessageId?: string | null;
  recipient: string;
  senderId?: string | null;
  category: ServerSmsDispatchLog['category'];
  orderId?: string | null;
  userId?: string | null;
  deliveryStatus: ServerSmsDispatchLog['delivery_status'];
  totalUnits?: number | null;
  failureReason?: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const row: ServerSmsDispatchLog = {
    id: crypto.randomUUID(),
    provider: entry.provider,
    provider_message_id: entry.providerMessageId || null,
    recipient: entry.recipient,
    sender_id: entry.senderId || null,
    category: entry.category,
    order_id: entry.orderId || null,
    user_id: entry.userId || null,
    delivery_status: entry.deliveryStatus,
    total_units: typeof entry.totalUnits === 'number' ? entry.totalUnits : null,
    failure_reason: entry.failureReason || null,
    delivered_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };
  serverSmsDispatchLogs.unshift(row);
  if (serverSmsDispatchLogs.length > 500) {
    serverSmsDispatchLogs.length = 500;
  }

  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      await supabaseAdmin.from('sms_dispatch_logs').insert([
        {
          id: row.id,
          provider: row.provider,
          provider_message_id: row.provider_message_id,
          recipient: row.recipient,
          sender_id: row.sender_id,
          category: row.category,
          order_id: row.order_id,
          user_id: row.user_id,
          delivery_status: row.delivery_status,
          total_units: row.total_units,
          failure_reason: row.failure_reason,
        },
      ]);
    } catch {
      // Fallback mémoire garanti si la table n'est pas encore déployée
    }
  }
}

const transactionalSmsRateLimiter = new LoginRateLimiter(25, 60 * 60 * 1000, 15 * 60 * 1000);

async function sendAndLogTransactionalZomloaSms(params: {
  phone?: string | null;
  message: string;
  category: ServerSmsDispatchLog['category'];
  orderId?: string | null;
  userId?: string | null;
}): Promise<void> {
  try {
    const zomloaCfg = resolveZomloaConfig(process.env);
    if (!zomloaCfg.configured) return;

    const phoneE164 = normalizePhoneE164(String(params.phone || ''));
    if (!phoneE164 || !validateMaliPhone(phoneE164)) return;

    const rate = transactionalSmsRateLimiter.check(`tx-sms:${phoneE164}`);
    if (!rate.allowed) return;
    transactionalSmsRateLimiter.recordFailure(`tx-sms:${phoneE164}`);

    const dispatchRes = await sendZomloaSmsMessage(
      {
        phoneE164,
        message: params.message,
        role: params.category,
        purpose: params.category,
      },
      process.env
    );

    await recordSmsDispatch({
      provider: dispatchRes.provider,
      providerMessageId: dispatchRes.providerMessageId,
      recipient: phoneE164,
      senderId: zomloaCfg.senderId || 'ZOMLOA',
      category: params.category,
      orderId: params.orderId || null,
      userId: params.userId || null,
      // Ne jamais marquer DELIVERED à l'envoi : uniquement SENT en attente du webhook DLR
      deliveryStatus: dispatchRes.ok ? 'SENT' : 'FAILED',
      totalUnits: dispatchRes.totalUnits,
      failureReason: dispatchRes.ok ? null : dispatchRes.error || 'SMS_DISPATCH_FAILED',
    });
  } catch {
    // Les notifications SMS transactionnelles ne doivent jamais bloquer le flux métier
  }
}

async function dispatchPhoneValidationSms(params: {
  phoneE164: string;
  code: string;
  role: string;
  purpose?: PhoneOtpPurpose;
}): Promise<{ ok: boolean; provider: string; error?: string; codeError?: string }> {
  const messageBody = formatBkoOtpSmsMessage({
    code: params.code,
    role: params.role,
    purpose: params.purpose,
  });

  const status = getSmsGatewayStatus();
  if (status.provider === 'zomloa') {
    const res = await sendZomloaSmsMessage(
      {
        phoneE164: params.phoneE164,
        message: messageBody,
        role: params.role,
        purpose: params.purpose || 'register',
        codeForTestHook: params.code,
      },
      process.env
    );
    await recordSmsDispatch({
      provider: 'zomloa',
      providerMessageId: res.providerMessageId,
      recipient: params.phoneE164,
      senderId: status.senderId,
      category: 'otp',
      deliveryStatus: res.ok ? 'SENT' : 'FAILED',
      totalUnits: res.totalUnits,
      failureReason: res.ok ? null : res.error || res.codeError || null,
    });
    return res;
  }

  const webhookUrl = String(process.env.SMS_WEBHOOK_URL || '').trim();
  if (webhookUrl && isSafeSmsGatewayUrl(webhookUrl, process.env.NODE_ENV)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (process.env.SMS_WEBHOOK_TOKEN) {
        headers.Authorization = `Bearer ${process.env.SMS_WEBHOOK_TOKEN.trim()}`;
      }
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          to: params.phoneE164,
          phone: params.phoneE164,
          code: params.code,
          message: messageBody,
          sender: status.senderId,
          role: params.role,
          purpose: params.purpose || 'register',
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: 'webhook',
          error: `Échec d'envoi du SMS par la passerelle configurée (${res.status}).`,
        };
      }
      return { ok: true, provider: 'webhook' };
    } catch (err: any) {
      return { ok: false, provider: 'webhook', error: err?.message || 'Erreur passerelle SMS.' };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    provider: 'none',
    codeError: 'SMS_GATEWAY_NOT_CONFIGURED',
    error:
      'Passerelle Zomloa SMS non configurée : activez Phone Auth (Send SMS Hook) dans Supabase ou renseignez ZOMLOA_API_URL et ZOMLOA_API_KEY côté serveur.',
  };
}

function validateMandatoryPhoneVerification(input: {
  phone: string;
  phoneVerificationToken?: string;
}): {
  ok: boolean;
  status: number;
  error_code?: string;
  error?: string;
  phoneE164?: string;
} {
  const phoneProof = verifyPhoneVerifiedToken(
    AUTH_TOKEN_SECRET,
    input.phoneVerificationToken,
    input.phone
  );
  if (!phoneProof) {
    return {
      ok: false,
      status: 403,
      error_code: 'PHONE_VERIFICATION_REQUIRED',
      error:
        'Validation téléphonique obligatoire : demandez et validez le code SMS envoyé sur votre numéro avant de continuer.',
    };
  }

  return {
    ok: true,
    status: 200,
    phoneE164: phoneProof.phoneE164,
  };
}

async function findSupabaseUserByPhone(
  supabaseAdmin: any,
  rawPhone: string
): Promise<{ authUser: any; profile: any } | null> {
  const targetE164 = normalizePhoneE164(rawPhone);
  if (!targetE164) return null;

  const candidatePhones = Array.from(
    new Set([targetE164, targetE164.replace(/^\+/, '')].filter(Boolean))
  );

  for (const phoneVariant of candidatePhones) {
    const { data: matchedProf } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('phone', phoneVariant)
      .maybeSingle();

    if (matchedProf?.id) {
      const { data: uRes } = await supabaseAdmin.auth.admin.getUserById(matchedProf.id);
      if (uRes?.user) {
        return { authUser: uRes.user, profile: matchedProf };
      }
    }
  }

  let page = 1;
  while (page <= 100) {
    const { data: listRes, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !listRes?.users?.length) break;
    const found = listRes.users.find((u: any) => {
      const p1 = u.phone ? normalizePhoneE164(String(u.phone)) : '';
      const p2 = u.user_metadata?.phone ? normalizePhoneE164(String(u.user_metadata.phone)) : '';
      return p1 === targetE164 || p2 === targetE164;
    });
    if (found) {
      const { data: prof } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('id', found.id)
        .maybeSingle();
      return { authUser: found, profile: prof || null };
    }
    if (listRes.users.length < 200) break;
    page += 1;
  }

  return null;
}

async function fetchAllSupabaseAuthUsersAndProfiles(supabaseAdmin: any): Promise<{
  ok: boolean;
  users: any[];
  profileById: Map<string, any>;
}> {
  const users: any[] = [];
  let page = 1;
  while (page <= 500) {
    const { data: usersRes, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (listErr) {
      return { ok: false, users: [], profileById: new Map() };
    }
    if (!usersRes?.users?.length) break;
    users.push(...usersRes.users);
    if (usersRes.users.length < 200) break;
    page += 1;
  }

  const profileById = new Map<string, any>();
  let offset = 0;
  const pageSize = 1000;
  while (offset < 250_000) {
    const { data: batch, error: profErr } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .range(offset, offset + pageSize - 1);
    if (profErr || !Array.isArray(batch)) {
      return { ok: false, users: [], profileById: new Map() };
    }
    for (const p of batch) {
      profileById.set(p.id, p);
    }
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return { ok: true, users, profileById };
}

export async function purgeUnverifiedPhoneAccounts(options?: {
  source?: string;
  triggeredById?: string;
  triggeredByEmail?: string;
}): Promise<{
  scannedCount: number;
  deletedCount: number;
  deletedLocalCount: number;
  deletedSupabaseCount: number;
  protectedStaffCount: number;
  deletedIdentifiers: string[];
}> {
  const deletedIdentifiers: string[] = [];
  let scannedCount = 0;
  let deletedLocalCount = 0;
  let deletedSupabaseCount = 0;
  let protectedStaffCount = 0;

  // 1. Nettoyage des OTP expirés (> 15 min) en mémoire
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [id, ch] of phoneOtpMemoryStore.entries()) {
    if (ch.expiresAt < Date.now() && ch.createdAt < cutoff) {
      phoneOtpMemoryStore.delete(id);
    }
  }

  // 2. Purge des comptes clients & livreurs en mémoire sans numéro vérifié par SMS
  for (const localUser of Array.from(serverUsersById.values())) {
    scannedCount += 1;
    const compliance = evaluateAccountCompliance({
      id: localUser.id,
      email: localUser.email,
      role: localUser.role,
      phoneConfirmed: localUser.phone_verified,
      phoneVerifiedMeta: localUser.phone_verified,
      phoneVerifiedProfile: localUser.phone_verified,
      phone: localUser.phone,
    });
    if (compliance.protectedStaff) {
      protectedStaffCount += 1;
      continue;
    }
    if (!compliance.compliant) {
      deleteLocalUser(localUser);
      for (const [cId, c] of Array.from(serverCouriers.entries())) {
        if (c.user_id === localUser.id || (localUser.phone && c.phone === localUser.phone)) {
          serverCouriers.delete(cId);
        }
      }
      deletedLocalCount += 1;
      deletedIdentifiers.push(localUser.phone || localUser.email || localUser.id);
    }
  }

  // 3. Purge des comptes Supabase non vérifiés par SMS (jamais admin/staff ni comptes avec commandes)
  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      try {
        await supabaseAdmin
          .from('phone_verifications')
          .delete()
          .lt('expires_at', new Date(Date.now() - 15 * 60 * 1000).toISOString());
      } catch {
        // table optionnelle avant migration
      }

      const { ok: fetchedOk, users: allAuthUsers, profileById } = await fetchAllSupabaseAuthUsersAndProfiles(supabaseAdmin);
      if (!fetchedOk) {
        return {
          scannedCount,
          deletedCount: deletedLocalCount + deletedSupabaseCount,
          deletedLocalCount,
          deletedSupabaseCount,
          protectedStaffCount,
          deletedIdentifiers,
        };
      }

      for (const authUser of allAuthUsers) {
        scannedCount += 1;
        const prof = profileById.get(authUser.id);
        const resolvedRole = normalizeBkoRole(
          prof?.role || prof?.app_role || authUser.user_metadata?.role
        );
        const emailLower = String(prof?.email || authUser.email || '').toLowerCase();

        if (
          authUser.id === PROTECTED_ADMIN_UUID ||
          emailLower === INITIAL_ADMIN_EMAIL ||
          ['admin', 'gestionnaire', 'comptable'].includes(resolvedRole)
        ) {
          protectedStaffCount += 1;
          continue;
        }

        const compliance = evaluateAccountCompliance({
          id: authUser.id,
          email: emailLower,
          role: resolvedRole,
          phoneConfirmed: Boolean(authUser.phone_confirmed_at),
          phoneVerifiedMeta: Boolean(authUser.user_metadata?.phone_verified),
          phoneVerifiedProfile: Boolean(prof?.phone_verified),
          phone: prof?.phone || authUser.phone || authUser.user_metadata?.phone || '',
        });

        if (!compliance.compliant) {
          try {
            const { count: orderCount } = await supabaseAdmin
              .from('orders')
              .select('id', { count: 'exact', head: true })
              .eq('user_id', authUser.id);

            // Ne jamais supprimer un compte ayant déjà des commandes métier
            if (orderCount && orderCount > 0) {
              continue;
            }

            await supabaseAdmin.from('couriers').delete().eq('user_id', authUser.id);
            await supabaseAdmin.from('clients').delete().eq('user_id', authUser.id);

            const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(authUser.id);
            if (!delErr) {
              deletedSupabaseCount += 1;
              deletedIdentifiers.push(prof?.phone || authUser.phone || emailLower || authUser.id);
            }
          } catch {
            // continuer le scan même si une ligne échoue
          }
        }
      }

      if (deletedSupabaseCount > 0) {
        try {
          await supabaseAdmin.from('audit_logs').insert([
            {
              user_id: options?.triggeredById || null,
              user_email: options?.triggeredByEmail || 'system@bko-livraison.ml',
              user_role: options?.triggeredById ? 'admin' : 'system',
              action: 'PURGED_UNVERIFIED_ACCOUNTS',
              entity_type: 'system',
              details: `Purge automatique (${options?.source || 'manual'}) : ${deletedSupabaseCount} compte(s) sans téléphone vérifié par SMS supprimé(s).`,
            },
          ]);
        } catch {
          // ignore schema mismatch
        }
      }
    } catch {
      // ignore transient Supabase list error
    }
  }

  const deletedCount = deletedLocalCount + deletedSupabaseCount;
  if (deletedCount > 0) {
    recordServerAudit({
      user_id: options?.triggeredById,
      user_email: options?.triggeredByEmail || 'system@bko-livraison.ml',
      user_role: options?.triggeredById ? 'admin' : 'system',
      action: 'PURGED_UNVERIFIED_ACCOUNTS',
      entity_type: 'system',
      details: `${deletedCount} compte(s) sans téléphone vérifié par SMS supprimé(s)`,
    });
  }

  return {
    scannedCount,
    deletedCount,
    deletedLocalCount,
    deletedSupabaseCount,
    protectedStaffCount,
    deletedIdentifiers,
  };
}

const supabasePhonePasswordFallback = new Map<string, { userId: string; passwordHash: string }>();

app.get('/api/auth/providers-status', async (_req: Request, res: Response) => {
  const supabasePhoneAuthEnabled = await isSupabasePhoneAuthEnabled();
  const smsStatus = getSmsGatewayStatus();
  res.status(200).json({
    clientCourierAuthMethod: 'password',
    adminSmsAvailable: smsStatus.configured || supabasePhoneAuthEnabled,
    phoneSmsConfigured: smsStatus.configured || supabasePhoneAuthEnabled,
    supabasePhoneAuthEnabled,
    smsGatewayConfigured: smsStatus.configured,
    zomloaConfigured: smsStatus.zomloaConfigured,
    zomloaWebhookConfigured: smsStatus.zomloaWebhookConfigured,
    smsProvider: supabasePhoneAuthEnabled ? 'supabase' : smsStatus.provider,
    adminTransitionAvailable: true,
  });
});

// Envoi d'un code OTP SMS : réservé exclusivement à l'Administrateur (liaison téléphone / sécurité admin)
app.post('/api/auth/phone-otp/send', async (req: Request, res: Response) => {
  const { phone, role, purpose } = req.body || {};
  const isAdminPurpose = purpose === 'admin_bind' || role === 'admin';
  if (!isAdminPurpose) {
    res.status(403).json({
      success: false,
      error_code: 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS',
      error:
        'La connexion et l’inscription par SMS sont désactivées pour les Clients et Livreurs. Connectez-vous avec votre téléphone ou e-mail et votre mot de passe.',
    });
    return;
  }

  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({
      success: false,
      error_code: 'SMS_AUTH_ADMIN_ONLY',
      error: 'Accès refusé : la vérification par SMS OTP est réservée exclusivement à l’administrateur.',
    });
    return;
  }

  const clientIp = req.ip || 'unknown';
  const ipRate = phoneOtpSendRateLimiter.check(`otp-ip:${clientIp}`);
  if (!ipRate.allowed) {
    res.status(429).json({
      success: false,
      error: `Trop de demandes de code SMS. Réessayez dans ${ipRate.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const resolvedPurpose: PhoneOtpPurpose = 'admin_bind';
  const safeRole = 'admin' as const;

  if (!validateMaliPhone(phone)) {
    res.status(400).json({
      success: false,
      error: 'Numéro de téléphone valide requis (ex: +223 70 00 00 00).',
    });
    return;
  }

  const phoneE164 = normalizePhoneE164(phone);
  const phoneRate = phoneOtpSendRateLimiter.check(`otp-phone:${phoneE164}`);
  if (!phoneRate.allowed) {
    res.status(429).json({
      success: false,
      error: `Limite d'envoi SMS atteinte pour ce numéro. Réessayez dans ${phoneRate.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const lastSent = phoneOtpLastSentAt.get(phoneE164) || 0;
  const elapsed = Date.now() - lastSent;
  if (elapsed < PHONE_OTP_RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((PHONE_OTP_RESEND_COOLDOWN_MS - elapsed) / 1000);
    res.status(429).json({
      success: false,
      retryAfterSeconds: waitSec,
      error: `Un code vient d’être généré pour ce numéro. Attendez ${waitSec}s avant d'en demander un nouveau.`,
    });
    return;
  }

  // Générer un nouveau code à 6 chiffres et invalider les défis non vérifiés précédents du même numéro
  for (const [id, rec] of phoneOtpMemoryStore.entries()) {
    if (rec.phone === phoneE164 && !rec.verified) {
      phoneOtpMemoryStore.delete(id);
    }
  }

  const challengeId = crypto.randomUUID();
  const otpCode = generateSixDigitOtp();
  const { salt, hash } = hashOtpWithSalt(otpCode);
  const now = Date.now();
  const expiresAt = now + PHONE_OTP_TTL_MS;

  const smsResult = await dispatchPhoneValidationSms({
    phoneE164,
    code: otpCode,
    role: safeRole,
    purpose: resolvedPurpose,
  });

  if (!smsResult.ok) {
    res.status(smsResult.codeError === 'SMS_GATEWAY_NOT_CONFIGURED' ? 503 : 502).json({
      success: false,
      code: smsResult.codeError || 'SMS_DELIVERY_FAILED',
      error: smsResult.error || 'Impossible d’envoyer le SMS de validation.',
    });
    return;
  }

  phoneOtpMemoryStore.set(challengeId, {
    id: challengeId,
    phone: phoneE164,
    role: safeRole,
    purpose: resolvedPurpose,
    codeHash: hash,
    salt,
    attempts: 0,
    verified: false,
    expiresAt,
    createdAt: now,
  });

  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const baseRow = {
        id: challengeId,
        phone: phoneE164,
        email: '',
        role: 'client',
        code_hash: hash,
        salt,
        attempts: 0,
        verified: false,
        expires_at: new Date(expiresAt).toISOString(),
      };
      const { error: pvErr } = await supabaseAdmin
        .from('phone_verifications')
        .insert([{ ...baseRow, purpose: resolvedPurpose }]);
      if (pvErr && (pvErr.code === 'PGRST204' || pvErr.code === '42703' || String(pvErr.message || '').includes('purpose'))) {
        await supabaseAdmin.from('phone_verifications').insert([baseRow]);
      }
    } catch {
      // Fallback mémoire garanti
    }
  }

  phoneOtpSendRateLimiter.recordFailure(`otp-ip:${clientIp}`);
  phoneOtpSendRateLimiter.recordFailure(`otp-phone:${phoneE164}`);
  phoneOtpLastSentAt.set(phoneE164, now);

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: safeRole,
    action: 'PHONE_OTP_SENT',
    entity_type: 'system',
    details: `Code SMS OTP administrateur envoyé (${resolvedPurpose}) vers ${phoneE164.slice(0, 7)}**** via ${smsResult.provider}`,
  });

  const maskedPhone = `${phoneE164.slice(0, 7)}****${phoneE164.slice(-2)}`;
  res.status(200).json({
    success: true,
    challengeId,
    phoneE164,
    maskedPhone,
    provider: smsResult.provider,
    expiresInSeconds: Math.round(PHONE_OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.round(PHONE_OTP_RESEND_COOLDOWN_MS / 1000),
  });
});

app.post('/api/auth/phone-otp/verify', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({
      success: false,
      error_code: 'SMS_AUTH_ADMIN_ONLY',
      error: 'Accès refusé : la vérification par SMS OTP est réservée exclusivement à l’administrateur.',
    });
    return;
  }

  const { challengeId, phone, code } = req.body || {};
  const phoneE164 = normalizePhoneE164(String(phone || ''));
  const cleanCode = String(code || '').trim();

  if (!challengeId || !phoneE164 || !isValidOtpCodeFormat(cleanCode)) {
    res.status(400).json({
      success: false,
      error: 'Saisissez le code de validation à 6 chiffres reçu par SMS.',
    });
    return;
  }

  let record = phoneOtpMemoryStore.get(String(challengeId));

  if (!record && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { data: dbRec } = await supabaseAdmin
        .from('phone_verifications')
        .select('*')
        .eq('id', String(challengeId))
        .maybeSingle();
      if (dbRec) {
        record = {
          id: dbRec.id,
          phone: dbRec.phone,
          role: dbRec.role || 'admin',
          purpose: (dbRec.purpose as PhoneOtpPurpose) || 'admin_bind',
          codeHash: dbRec.code_hash,
          salt: dbRec.salt,
          attempts: Number(dbRec.attempts || 0),
          verified: Boolean(dbRec.verified),
          expiresAt: new Date(dbRec.expires_at).getTime(),
          createdAt: new Date(dbRec.created_at).getTime(),
        };
        phoneOtpMemoryStore.set(record.id, record);
      }
    } catch {
      // ignore if table absent
    }
  }

  if (!record || record.phone !== phoneE164) {
    res.status(404).json({
      success: false,
      error: 'Demande de validation introuvable ou expirée. Veuillez renvoyer un code SMS.',
    });
    return;
  }

  if (Date.now() > record.expiresAt) {
    phoneOtpMemoryStore.delete(record.id);
    res.status(410).json({
      success: false,
      error: 'Ce code SMS a expiré. Veuillez générer un nouveau code.',
    });
    return;
  }

  if (record.attempts >= 5) {
    phoneOtpMemoryStore.delete(record.id);
    res.status(429).json({
      success: false,
      error: 'Trop de codes erronés saisis. Générez un nouveau code SMS.',
    });
    return;
  }

  if (!verifyOtpHash(cleanCode, record.salt, record.codeHash)) {
    record.attempts += 1;
    const remaining = Math.max(0, 5 - record.attempts);
    if (hasSupabaseServerAdmin()) {
      try {
        const supabaseAdmin = createAdminClient();
        await supabaseAdmin
          .from('phone_verifications')
          .update({ attempts: record.attempts })
          .eq('id', record.id);
      } catch {
        // ignore
      }
    }
    res.status(400).json({
      success: false,
      remainingAttempts: remaining,
      error:
        remaining > 0
          ? `Code SMS incorrect. ${remaining} tentative(s) restante(s).`
          : 'Code SMS bloqué après trop d’essais. Demandez un nouveau code.',
    });
    return;
  }

  record.verified = true;
  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      await supabaseAdmin
        .from('phone_verifications')
        .update({ verified: true, verified_at: new Date().toISOString() })
        .eq('id', record.id);
    } catch {
      // ignore
    }
  }

  const phoneVerificationToken = issuePhoneVerifiedToken(AUTH_TOKEN_SECRET, {
    phone: phoneE164,
    verificationId: record.id,
  });

  res.status(200).json({
    success: true,
    phoneE164,
    phoneVerificationToken,
    message: 'Numéro de téléphone administrateur validé par SMS.',
  });
});

// Connexion par téléphone + SMS OTP : désactivée pour Clients & Livreurs (Admin uniquement si activé)
app.post('/api/auth/phone-login', async (req: Request, res: Response) => {
  const { phone, phoneVerificationToken, rememberMe } = req.body || {};
  if (!validateMaliPhone(phone)) {
    res.status(400).json({
      success: false,
      error: 'Numéro de téléphone valide requis (ex: +223 70 00 00 00).',
    });
    return;
  }

  const verification = validateMandatoryPhoneVerification({
    phone: String(phone),
    phoneVerificationToken,
  });
  if (!verification.ok || !verification.phoneE164) {
    res.status(403).json({
      success: false,
      error_code: 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS',
      error:
        'La connexion par SMS est désactivée pour les Clients et Livreurs. Utilisez votre téléphone ou e-mail et votre mot de passe.',
    });
    return;
  }

  const phoneE164 = verification.phoneE164;

  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const found = await findSupabaseUserByPhone(supabaseAdmin, phoneE164);
      if (!found || !found.authUser) {
        res.status(404).json({
          success: false,
          error_code: 'ACCOUNT_NOT_FOUND',
          error: 'Aucun compte administrateur associé à ce numéro.',
        });
        return;
      }

      const { authUser, profile } = found;
      const role = normalizeBkoRole(
        profile?.role || profile?.app_role || authUser.user_metadata?.role
      );
      if (role !== 'admin') {
        res.status(403).json({
          success: false,
          error_code: 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS',
          error:
            'La connexion par SMS est réservée à l’administrateur. Clients & Livreurs doivent se connecter par mot de passe.',
        });
        return;
      }
      if (profile && profile.is_active === false) {
        res.status(403).json({
          success: false,
          error: 'Ce compte a été désactivé par l’administration.',
        });
        return;
      }

      const now = new Date().toISOString();
      // Mettre à jour la confirmation téléphone sans jamais modifier UUID ni rôle
      try {
        await supabaseAdmin
          .from('profiles')
          .update({
            phone: phoneE164,
            phone_verified: true,
            phone_verified_at: now,
            auth_provider: 'phone',
          })
          .eq('id', authUser.id);
      } catch {
        // ignorer si colonnes non encore migrées
      }

      const courier: any = null;
      const client: any = null;
      const liveEmail = String(profile?.email || authUser.email || '').trim().toLowerCase();
      const autoLoginToken: string | null = null;
      clearAutoLoginCookie(req, res);

      if (liveEmail) {
        const { data: linkData } = await supabaseAdmin.auth.admin.generateLink({
          type: 'magiclink',
          email: liveEmail,
        });
        const hashedToken = linkData?.properties?.hashed_token;
        if (hashedToken) {
          res.status(200).json({
            success: true,
            mode: 'supabase',
            supabaseTokenHash: hashedToken,
            autoLoginToken,
            profile: {
              id: authUser.id,
              email: liveEmail,
              full_name: profile?.full_name || authUser.user_metadata?.full_name || phoneE164,
              phone: phoneE164,
              role,
              is_active: true,
              phone_verified: true,
              created_at: profile?.created_at || authUser.created_at,
            },
            courier,
            client,
          });
          return;
        }
      }

      const token = issueServerSessionToken({
        id: authUser.id,
        email: liveEmail || undefined,
        phone: phoneE164,
        role,
        authSource: 'supabase',
      });

      res.status(200).json({
        success: true,
        mode: 'supabase_token',
        token,
        autoLoginToken,
        profile: {
          id: authUser.id,
          email: liveEmail || undefined,
          full_name: profile?.full_name || authUser.user_metadata?.full_name || phoneE164,
          phone: phoneE164,
          role,
          is_active: true,
          phone_verified: true,
          created_at: profile?.created_at || authUser.created_at,
        },
        courier,
        client,
      });
      return;
    } catch {
      res.status(500).json({
        success: false,
        error: 'Erreur lors de la connexion par téléphone.',
      });
      return;
    }
  }

  // Fallback local/Express mode
  const localUser = findLocalUser({ phone: phoneE164 });
  if (!localUser) {
    res.status(404).json({
      success: false,
      error_code: 'ACCOUNT_NOT_FOUND',
      error: 'Aucun compte associé à ce numéro. Créez d’abord un compte Client ou Livreur.',
    });
    return;
  }
  if (localUser.role !== 'admin') {
    res.status(403).json({
      success: false,
      error_code: 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS',
      error:
        'La connexion par SMS est réservée à l’administrateur. Clients & Livreurs doivent se connecter par mot de passe.',
    });
    return;
  }
  if (!localUser.is_active) {
    res.status(403).json({
      success: false,
      error: 'Ce compte est désactivé. Contactez l’administrateur.',
    });
    return;
  }

  localUser.phone_verified = true;
  localUser.phone_verified_at = new Date().toISOString();

  const courierProfile: ServerCourier | null = null;
  const { password_hash: _ph, ...safeProfile } = localUser;
  const token = issueServerSessionToken({ ...localUser, authSource: 'local' });
  const autoLoginToken: string | null = null;
  clearAutoLoginCookie(req, res);

  recordServerAudit({
    user_id: localUser.id,
    user_email: localUser.email || localUser.phone,
    user_role: localUser.role,
    action: 'PHONE_LOGIN_SUCCESS',
    entity_type: 'system',
    details: `Connexion par téléphone SMS OTP (${localUser.role})`,
  });

  res.status(200).json({
    success: true,
    mode: 'local',
    token,
    autoLoginToken,
    profile: safeProfile,
    courier: courierProfile,
  });
});

// Liaison sécurisée du numéro de téléphone administrateur (sans jamais modifier UUID ni rôle)
app.post('/api/admin/bind-phone', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({
      success: false,
      error: 'Accès refusé : réservé exclusivement à l’administrateur principal.',
    });
    return;
  }

  const { phone, phoneVerificationToken } = req.body || {};
  if (!validateMaliPhone(phone)) {
    res.status(400).json({
      success: false,
      error: 'Numéro de téléphone valide requis (ex: +223 70 00 00 00).',
    });
    return;
  }

  const phoneE164 = normalizePhoneE164(String(phone));
  let verifiedViaSms = false;
  if (phoneVerificationToken) {
    const proof = verifyPhoneVerifiedToken(AUTH_TOKEN_SECRET, String(phoneVerificationToken), phoneE164);
    if (!proof) {
      res.status(403).json({
        success: false,
        error: 'Jeton de vérification SMS invalide ou expiré.',
      });
      return;
    }
    verifiedViaSms = true;
  }

  const now = new Date().toISOString();

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const existingOwner = await findSupabaseUserByPhone(supabaseAdmin, phoneE164);
      if (existingOwner && existingOwner.authUser?.id !== authCheck.user.id) {
        res.status(409).json({
          success: false,
          error: 'Ce numéro de téléphone est déjà utilisé par un autre compte.',
        });
        return;
      }

      const { error: profErr } = await supabaseAdmin
        .from('profiles')
        .update({
          phone: phoneE164,
          phone_verified: verifiedViaSms,
          ...(verifiedViaSms ? { phone_verified_at: now } : {}),
          updated_at: now,
        })
        .eq('id', authCheck.user.id);

      if (profErr) {
        res.status(500).json({ success: false, error: 'Impossible d’enregistrer le numéro administrateur.' });
        return;
      }

      if (verifiedViaSms) {
        await supabaseAdmin.auth.admin
          .updateUserById(authCheck.user.id, {
            phone: phoneE164,
            phone_confirm: true,
          })
          .catch(() => {});
      }

      try {
        await supabaseAdmin.from('audit_logs').insert([
          {
            user_id: authCheck.user.id,
            user_email: authCheck.user.email,
            user_role: 'admin',
            action: 'ADMIN_PHONE_BOUND',
            entity_type: 'system',
            entity_id: authCheck.user.id,
            details: `Numéro administrateur enregistré (${phoneE164}, SMS vérifié=${verifiedViaSms})`,
          },
        ]);
      } catch {
        // non-blocking audit log
      }

      res.status(200).json({
        success: true,
        phone: phoneE164,
        phone_verified: verifiedViaSms,
        message: verifiedViaSms
          ? 'Numéro administrateur lié et vérifié par SMS.'
          : 'Numéro administrateur enregistré (en attente de vérification SMS dès l’activation du fournisseur SMS).',
      });
      return;
    } catch {
      res.status(500).json({ success: false, error: 'Erreur lors de la liaison du numéro administrateur.' });
      return;
    }
  }

  const localAdmin = findLocalUser({ id: authCheck.user.id, email: authCheck.user.email });
  if (localAdmin) {
    if (localAdmin.phone) {
      serverUsersByPhone.delete(normalizePhoneE164(localAdmin.phone));
    }
    localAdmin.phone = phoneE164;
    localAdmin.phone_verified = verifiedViaSms;
    upsertLocalUser(localAdmin);
  }

  res.status(200).json({
    success: true,
    phone: phoneE164,
    phone_verified: verifiedViaSms,
    message: 'Numéro administrateur mis à jour.',
  });
});

app.post('/api/auth/register-client', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  const regLimit = registerRateLimiter.check(`reg:${clientIp}`);
  if (!regLimit.allowed) {
    res.status(429).json({
      success: false,
      error: `Trop d'inscriptions depuis cette adresse. Réessayez dans ${regLimit.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const {
    fullName,
    phone,
    email,
    password,
    commune,
    quartier,
  } = req.body || {};

  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : '';
  if (!sanitizeText(fullName) || !validateMaliPhone(phone) || (normalizedEmail && !validateEmail(normalizedEmail))) {
    res.status(400).json({
      success: false,
      error: 'Nom complet et numéro de téléphone valide requis.',
    });
    return;
  }

  const pwdCheck = validatePassword(String(password || ''));
  if (!pwdCheck.valid) {
    res.status(400).json({
      success: false,
      error_code: 'WEAK_PASSWORD',
      error: pwdCheck.reason,
    });
    return;
  }

  const safePhone = normalizePhoneE164(String(phone));
  const effectivePassword = String(password);

  if (serverUsersByPhone.has(safePhone)) {
    res.status(409).json({
      success: false,
      error: 'Un compte existe déjà avec ce numéro de téléphone.',
    });
    return;
  }
  if (normalizedEmail && serverUsersByEmail.has(normalizedEmail)) {
    res.status(409).json({
      success: false,
      error: 'Un compte existe déjà avec cette adresse e-mail.',
    });
    return;
  }

  const localClientCount = Array.from(serverUsersById.values()).filter((u) => u.role === 'client').length;
  const capCheck = checkRegistrationCapacity(localClientCount, PLATFORM_MAX_CLIENTS_CAPACITY, 'clients');
  if (!capCheck.allowed) {
    res.status(403).json({ success: false, error_code: 'CAPACITY_LIMIT_REACHED', error: capCheck.error });
    return;
  }

  registerRateLimiter.recordFailure(`reg:${clientIp}`);

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();

  // Rôle forcé à 'client' côté serveur — impossible d'obtenir admin
  const user: ServerUser = {
    id: userId,
    ...(normalizedEmail ? { email: normalizedEmail } : {}),
    password_hash: hashPassword(effectivePassword),
    full_name: sanitizeText(fullName, 120),
    phone: safePhone,
    role: 'client',
    is_active: true,
    phone_verified: false,
    auth_provider: 'local',
    created_at: now,
  };
  upsertLocalUser(user);

  recordServerAudit({
    user_id: user.id,
    user_email: user.email || user.phone,
    user_role: 'client',
    action: 'CLIENT_REGISTERED',
    entity_type: 'client',
    entity_id: user.id,
    details: `Inscription client sécurisée : ${user.full_name} (${user.phone})`,
  });

  const { password_hash: _ph, ...safeProfile } = user;
  const token = issueServerSessionToken(user);
  const autoLoginToken = issueAutoLoginToken(AUTH_TOKEN_SECRET, {
    userId: user.id,
    email: user.email,
    phone: user.phone,
    role: user.role,
    authSource: 'local',
  });
  if (autoLoginToken) {
    setAutoLoginCookie(req, res, autoLoginToken);
  }
  res.status(201).json({
    success: true,
    token,
    autoLoginToken,
    profile: {
      ...safeProfile,
      commune: sanitizeText(commune) || 'Commune IV',
      quartier: sanitizeText(quartier) || 'Hamdallaye ACI 2000',
    },
  });
});

app.post('/api/auth/register-courier', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  const regLimit = registerRateLimiter.check(`reg:${clientIp}`);
  if (!regLimit.allowed) {
    res.status(429).json({
      success: false,
      error: `Trop d'inscriptions depuis cette adresse. Réessayez dans ${regLimit.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const {
    fullName,
    phone,
    email,
    password,
    commune,
    quartier,
    vehicleType,
    vehiclePlate,
    driverLicenseNumber,
    idDocumentType,
    idDocumentNumber,
    idDocumentName,
    driverLicenseFileName,
    profilePhotoUrl,
  } = req.body || {};

  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : '';
  if (
    !sanitizeText(fullName) ||
    !validateMaliPhone(phone) ||
    (normalizedEmail && !validateEmail(normalizedEmail)) ||
    !sanitizeText(vehiclePlate)
  ) {
    res.status(400).json({
      success: false,
      error: 'Nom complet, téléphone valide et immatriculation obligatoires.',
    });
    return;
  }

  const pwdCheck = validatePassword(String(password || ''));
  if (!pwdCheck.valid) {
    res.status(400).json({
      success: false,
      error_code: 'WEAK_PASSWORD',
      error: pwdCheck.reason,
    });
    return;
  }

  const safePhone = normalizePhoneE164(String(phone));
  const effectivePassword = String(password);

  if (serverUsersByPhone.has(safePhone)) {
    res.status(409).json({
      success: false,
      error: 'Un compte existe déjà avec ce numéro de téléphone.',
    });
    return;
  }
  if (normalizedEmail && serverUsersByEmail.has(normalizedEmail)) {
    res.status(409).json({
      success: false,
      error: 'Un compte existe déjà avec cette adresse e-mail.',
    });
    return;
  }

  const capCheck = checkRegistrationCapacity(serverCouriers.size, PLATFORM_MAX_COURIERS_CAPACITY, 'livreurs');
  if (!capCheck.allowed) {
    res.status(403).json({ success: false, error_code: 'CAPACITY_LIMIT_REACHED', error: capCheck.error });
    return;
  }

  registerRateLimiter.recordFailure(`reg:${clientIp}`);

  const userId = crypto.randomUUID();
  const courierId = crypto.randomUUID();
  const now = new Date().toISOString();

  const user: ServerUser = {
    id: userId,
    ...(normalizedEmail ? { email: normalizedEmail } : {}),
    password_hash: hashPassword(effectivePassword),
    full_name: sanitizeText(fullName, 120),
    phone: safePhone,
    role: 'livreur',
    is_active: true,
    phone_verified: false,
    auth_provider: 'local',
    created_at: now,
  };
  upsertLocalUser(user);

  // Livreur forcé en 'en_attente' côté serveur
  const courier: ServerCourier = {
    id: courierId,
    user_id: userId,
    full_name: user.full_name,
    phone: user.phone,
    email: normalizedEmail || '',
    commune: sanitizeText(commune) || 'Commune IV',
    quartier: sanitizeText(quartier) || 'Hamdallaye',
    vehicle_type: sanitizeText(vehicleType) || 'moto',
    vehicle_plate: sanitizeText(vehiclePlate, 40).toUpperCase(),
    driver_license_number: sanitizeText(driverLicenseNumber, 60).toUpperCase() || undefined,
    id_document_type: sanitizeText(idDocumentType, 40) || 'NINA / CNI',
    id_document_number: sanitizeText(idDocumentNumber, 60),
    id_document_name: sanitizeText(idDocumentName, 120),
    driver_license_file_name: sanitizeText(driverLicenseFileName, 120) || undefined,
    profile_photo_url: sanitizeCourierProfilePhoto(profilePhotoUrl, userId) || undefined,
    status: 'en_attente',
    is_active: false,
    is_online: false,
    commission_rate_percent: DEFAULT_COURIER_COMMISSION_PERCENT,
    total_deliveries: 0,
    total_earnings_fcfa: 0,
    created_at: now,
  };

  serverCouriers.set(courier.id, courier);

  recordServerAudit({
    user_id: user.id,
    user_email: user.email || user.phone,
    user_role: 'livreur',
    action: 'COURIER_APPLIED',
    entity_type: 'courier',
    entity_id: courier.id,
    details: `Nouvelle candidature livreur : ${courier.full_name} (${courier.vehicle_plate})`,
  });

  const { password_hash: _ph, ...safeProfile } = user;
  const token = issueServerSessionToken(user);
  const autoLoginToken = issueAutoLoginToken(AUTH_TOKEN_SECRET, {
    userId: user.id,
    email: user.email,
    phone: user.phone,
    role: user.role,
    authSource: 'local',
  });
  if (autoLoginToken) {
    setAutoLoginCookie(req, res, autoLoginToken);
  }
  res.status(201).json({
    success: true,
    token,
    autoLoginToken,
    profile: safeProfile,
    courier,
    message: 'Candidature enregistrée. Validation administrative requise avant toute mission.',
  });
});

// Enregistrement sécurisé d'une candidature livreur côté Supabase
app.post('/api/auth/register-courier-application', async (req: Request, res: Response) => {
  if (!hasSupabaseServerAdmin()) {
    res.status(200).json({ success: true, mode: 'local' });
    return;
  }

  const clientIp = req.ip || 'unknown';
  const regRate = registerRateLimiter.check(`reg-sb:${clientIp}`);
  if (!regRate.allowed) {
    res.status(429).json({
      success: false,
      error: `Trop de tentatives. Réessayez dans ${regRate.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const {
    userId,
    email,
    fullName,
    phone,
    commune,
    quartier,
    vehicleType,
    vehiclePlate,
    driverLicenseNumber,
    idDocumentType,
    idDocumentNumber,
    idDocumentUrl,
    driverLicenseUrl,
    profilePhotoUrl,
  } = req.body || {};

  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  const requestedUserId = typeof userId === 'string' ? userId.trim() : '';
  if (requestedUserId && requestedUserId !== authCheck.user.id) {
    res.status(403).json({ success: false, error: 'Accès refusé : identifiant utilisateur non autorisé.' });
    return;
  }

  const targetUserId = authCheck.user.id;
  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : authCheck.user.email || '';

  if (!targetUserId || !fullName || !validateMaliPhone(phone) || !vehiclePlate) {
    res.status(400).json({ success: false, error: 'Informations de candidature incomplètes ou téléphone invalide.' });
    return;
  }

  const safePhone = normalizePhoneE164(String(phone));

  try {
    const supabaseAdmin = createAdminClient();
    const { data: authUserRes, error: authUserErr } = await supabaseAdmin.auth.admin.getUserById(targetUserId);
    const authUser = authUserRes?.user;

    if (authUserErr || !authUser) {
      registerRateLimiter.recordFailure(`reg-sb:${clientIp}`);
      res.status(403).json({ success: false, error: 'Compte candidat introuvable ou non vérifié.' });
      return;
    }

    // S'assurer que le rôle dans public.profiles est 'livreur' (sans jamais toucher un compte admin)
    const { data: existingProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, role')
      .eq('id', targetUserId)
      .maybeSingle();

    const now = new Date().toISOString();
    if (!existingProfile) {
      await supabaseAdmin.from('profiles').insert([
        {
          id: targetUserId,
          email: normalizedEmail || null,
          full_name: sanitizeText(fullName, 120),
          phone: safePhone,
          role: 'livreur',
          is_active: true,
        },
      ]);
    } else if (!['admin', 'gestionnaire', 'comptable'].includes(existingProfile.role)) {
      await supabaseAdmin
        .from('profiles')
        .update({
          role: 'livreur',
          full_name: sanitizeText(fullName, 120),
          phone: safePhone,
        })
        .eq('id', targetUserId);
    }

    try {
      await supabaseAdmin
        .from('profiles')
        .update({
          phone_verified: true,
          phone_verified_at: now,
          auth_provider: 'phone',
        })
        .eq('id', targetUserId);
    } catch {
      // ignore if migration 08 not yet applied
    }

    const { data: existingCourier } = await supabaseAdmin
      .from('couriers')
      .select('*')
      .eq('user_id', targetUserId)
      .maybeSingle();

    if (existingCourier) {
      res.status(200).json({ success: true, courier: existingCourier });
      return;
    }

    const { count: currentCouriersCount } = await supabaseAdmin
      .from('couriers')
      .select('*', { count: 'exact', head: true });
    const courierCap = checkRegistrationCapacity(
      typeof currentCouriersCount === 'number' ? currentCouriersCount : 0,
      PLATFORM_MAX_COURIERS_CAPACITY,
      'livreurs'
    );
    if (!courierCap.allowed) {
      res.status(403).json({ success: false, error_code: 'CAPACITY_LIMIT_REACHED', error: courierCap.error });
      return;
    }

    const safePhoto = sanitizeCourierProfilePhoto(profilePhotoUrl, targetUserId);
    const safeIdDoc = typeof idDocumentUrl === 'string' && isSafeStorageDocPath(idDocumentUrl, targetUserId)
      ? sanitizeText(idDocumentUrl, 300)
      : null;
    const safeLicenseDoc = typeof driverLicenseUrl === 'string' && isSafeStorageDocPath(driverLicenseUrl, targetUserId)
      ? sanitizeText(driverLicenseUrl, 300)
      : null;

    const courierPayload = {
      user_id: targetUserId,
      full_name: sanitizeText(fullName, 120),
      phone: safePhone,
      email: normalizedEmail || null,
      commune: sanitizeText(commune) || 'Commune IV',
      quartier: sanitizeText(quartier) || 'Hamdallaye ACI 2000',
      vehicle_type: ['moto', 'tricycle', 'voiture', 'camionnette'].includes(vehicleType) ? vehicleType : 'moto',
      vehicle_plate: sanitizeText(vehiclePlate, 40).toUpperCase(),
      driver_license_number: sanitizeText(driverLicenseNumber, 60).toUpperCase() || '',
      id_document_type: sanitizeText(idDocumentType, 40) || 'NINA',
      id_document_number: sanitizeText(idDocumentNumber, 60).toUpperCase(),
      id_document_url: safeIdDoc,
      driver_license_url: safeLicenseDoc,
      profile_photo_url: safePhoto,
      status: 'en_attente',
      is_active: false,
      is_online: false,
      commission_rate_percent: DEFAULT_COURIER_COMMISSION_PERCENT,
      total_deliveries: 0,
      total_earnings_fcfa: 0,
    };

    const { data: insertedCourier, error: insertErr } = await supabaseAdmin
      .from('couriers')
      .insert([courierPayload])
      .select()
      .single();

    if (insertErr || !insertedCourier) {
      res.status(500).json({ success: false, error: 'Impossible d’enregistrer le dossier livreur.' });
      return;
    }

    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: targetUserId,
          user_email: normalizedEmail || safePhone,
          user_role: 'livreur',
          action: 'COURIER_APPLIED',
          entity_type: 'courier',
          entity_id: insertedCourier.id,
          details: `Nouvelle candidature livreur vérifiée par SMS : ${courierPayload.full_name} (${courierPayload.vehicle_plate})`,
        },
      ]);
    } catch {
      // ignore audit schema diffs
    }

    res.status(201).json({ success: true, courier: insertedCourier });
  } catch {
    res.status(500).json({ success: false, error: 'Erreur lors du dépôt de la candidature.' });
  }
});

// Inscription Client réelle côté Supabase (Téléphone + Mot de passe sécurisé)
app.post('/api/auth/supabase-register-client', async (req: Request, res: Response) => {
  if (!hasSupabaseServerAdmin()) {
    res.status(503).json({
      success: false,
      fallbackToClientSignUp: true,
      error: 'Création serveur indisponible.',
    });
    return;
  }

  const clientIp = req.ip || 'unknown';
  const regLimit = registerRateLimiter.check(`reg-sb-cli:${clientIp}`);
  if (!regLimit.allowed) {
    res.status(429).json({
      success: false,
      error: `Trop d'inscriptions depuis cette adresse. Réessayez dans ${regLimit.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const {
    fullName,
    phone,
    email,
    password,
    commune,
    quartier,
    addressDetails,
    rememberMe,
  } = req.body || {};
  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : '';
  if (!sanitizeText(fullName) || !validateMaliPhone(phone) || (normalizedEmail && !validateEmail(normalizedEmail))) {
    res.status(400).json({
      success: false,
      error: 'Nom complet et numéro de téléphone valide requis.',
    });
    return;
  }

  const pwdCheck = validatePassword(String(password || ''));
  if (!pwdCheck.valid) {
    res.status(400).json({
      success: false,
      error_code: 'WEAK_PASSWORD',
      error: pwdCheck.reason,
    });
    return;
  }

  const safeName = sanitizeText(fullName, 120);
  const safePhone = normalizePhoneE164(String(phone));
  const effectivePassword = String(password);
  const safeCommune = sanitizeText(commune) || 'Commune IV';
  const safeQuartier = sanitizeText(quartier) || 'Hamdallaye ACI 2000';
  const safeAddressDetails = addressDetails ? sanitizeText(addressDetails, 240) : null;
  const now = new Date().toISOString();

  registerRateLimiter.recordFailure(`reg-sb-cli:${clientIp}`);

  try {
    const supabaseAdmin = createAdminClient();
    const existingPhoneUser = await findSupabaseUserByPhone(supabaseAdmin, safePhone);
    if (existingPhoneUser) {
      res.status(409).json({
        success: false,
        error: 'Un compte existe déjà avec ce numéro de téléphone.',
      });
      return;
    }

    const { count: currentClientsCount } = await supabaseAdmin
      .from('clients')
      .select('*', { count: 'exact', head: true });
    const capCheck = checkRegistrationCapacity(
      typeof currentClientsCount === 'number' ? currentClientsCount : 0,
      PLATFORM_MAX_CLIENTS_CAPACITY,
      'clients'
    );
    if (!capCheck.allowed) {
      res.status(403).json({
        success: false,
        error_code: 'CAPACITY_LIMIT_REACHED',
        error: capCheck.error,
      });
      return;
    }

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      phone: safePhone,
      phone_confirm: true,
      ...(normalizedEmail ? { email: normalizedEmail, email_confirm: true } : {}),
      password: effectivePassword,
      user_metadata: {
        full_name: safeName,
        phone: safePhone,
        role: 'client',
        auth_provider: 'password',
      },
    });

    if (createErr || !created?.user) {
      const msg = String(createErr?.message || '');
      if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('exists')) {
        res.status(409).json({
          success: false,
          error: 'Un compte existe déjà avec ce numéro ou cet e-mail.',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: msg || 'Impossible de créer le compte client.',
      });
      return;
    }

    const userId = created.user.id;
    supabasePhonePasswordFallback.set(safePhone, {
      userId,
      passwordHash: hashPassword(effectivePassword),
    });

    // Synchroniser public.profiles (jamais écraser un rôle privilégié)
    const { data: existingProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, role')
      .eq('id', userId)
      .maybeSingle();

    if (!existingProfile) {
      await supabaseAdmin.from('profiles').insert([
        {
          id: userId,
          email: normalizedEmail || null,
          full_name: safeName,
          phone: safePhone,
          role: 'client',
          is_active: true,
        },
      ]);
    } else if (!['admin', 'gestionnaire', 'comptable'].includes(existingProfile.role)) {
      await supabaseAdmin
        .from('profiles')
        .update({
          email: normalizedEmail || null,
          full_name: safeName,
          phone: safePhone,
          role: 'client',
          is_active: true,
        })
        .eq('id', userId);
    }

    try {
      await supabaseAdmin
        .from('profiles')
        .update({
          auth_provider: 'password',
        })
        .eq('id', userId);
    } catch {
      // ignorer si migration 08 non encore exécutée
    }

    const { data: existingClient } = await supabaseAdmin
      .from('clients')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    let clientRow = existingClient;
    if (existingClient) {
      const { data: upd } = await supabaseAdmin
        .from('clients')
        .update({
          full_name: safeName,
          phone: safePhone,
          email: normalizedEmail || null,
          commune: safeCommune,
          quartier: safeQuartier,
          address_details: safeAddressDetails,
        })
        .eq('id', existingClient.id)
        .select()
        .single();
      if (upd) clientRow = upd;
    } else {
      const { data: ins } = await supabaseAdmin
        .from('clients')
        .insert([
          {
            user_id: userId,
            full_name: safeName,
            phone: safePhone,
            email: normalizedEmail || null,
            commune: safeCommune,
            quartier: safeQuartier,
            address_details: safeAddressDetails,
            total_orders_count: 0,
            total_spent_fcfa: 0,
          },
        ])
        .select()
        .single();
      clientRow = ins;
    }

    let supabaseTokenHash: string | undefined;
    if (normalizedEmail) {
      const { data: magicData } = await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: normalizedEmail,
      });
      supabaseTokenHash = magicData?.properties?.hashed_token || undefined;
    }

    const token = issueServerSessionToken({
      id: userId,
      email: normalizedEmail || undefined,
      phone: safePhone,
      role: 'client',
      authSource: 'supabase',
    });
    const autoLoginToken =
      rememberMe !== false
        ? issueAutoLoginToken(AUTH_TOKEN_SECRET, {
            userId,
            email: normalizedEmail || undefined,
            phone: safePhone,
            role: 'client',
            authSource: 'supabase',
          })
        : null;
    if (autoLoginToken) {
      setAutoLoginCookie(req, res, autoLoginToken);
    }

    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: userId,
          user_email: normalizedEmail || safePhone,
          user_role: 'client',
          action: 'CLIENT_REGISTERED',
          entity_type: 'client',
          entity_id: userId,
          details: `Inscription client vérifiée par SMS OTP : ${safeName} (${safePhone})`,
        },
      ]);
    } catch {
      // ignorer si schéma audit_logs différent
    }

    res.status(201).json({
      success: true,
      userId,
      client: clientRow,
      token,
      autoLoginToken,
      supabaseTokenHash,
      profile: {
        id: userId,
        email: normalizedEmail || undefined,
        full_name: safeName,
        phone: safePhone,
        role: 'client',
        is_active: true,
        phone_verified: true,
        created_at: now,
      },
    });
  } catch {
    res.status(500).json({
      success: false,
      error: 'Erreur lors de la création du compte client.',
    });
  }
});

// Inscription Livreur réelle côté Supabase (Téléphone + Mot de passe sécurisé, statut forcé en_attente)
app.post('/api/auth/supabase-register-courier', async (req: Request, res: Response) => {
  if (!hasSupabaseServerAdmin()) {
    res.status(503).json({
      success: false,
      fallbackToClientSignUp: true,
      error: 'Création serveur indisponible.',
    });
    return;
  }

  const clientIp = req.ip || 'unknown';
  const regLimit = registerRateLimiter.check(`reg-sb-cour:${clientIp}`);
  if (!regLimit.allowed) {
    res.status(429).json({
      success: false,
      error: `Trop d'inscriptions depuis cette adresse. Réessayez dans ${regLimit.retryAfterSeconds} secondes.`,
    });
    return;
  }

  const {
    fullName,
    phone,
    email,
    password,
    commune,
    quartier,
    vehicleType,
    vehiclePlate,
    driverLicenseNumber,
    idDocumentType,
    idDocumentNumber,
    idDocumentUrl,
    driverLicenseUrl,
    profilePhotoUrl,
    rememberMe,
  } = req.body || {};

  const normalizedEmail = typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : '';
  if (
    !sanitizeText(fullName) ||
    !validateMaliPhone(phone) ||
    (normalizedEmail && !validateEmail(normalizedEmail)) ||
    !sanitizeText(vehiclePlate)
  ) {
    res.status(400).json({
      success: false,
      error: 'Nom complet, téléphone valide et immatriculation obligatoires.',
    });
    return;
  }

  const pwdCheck = validatePassword(String(password || ''));
  if (!pwdCheck.valid) {
    res.status(400).json({
      success: false,
      error_code: 'WEAK_PASSWORD',
      error: pwdCheck.reason,
    });
    return;
  }

  const safeName = sanitizeText(fullName, 120);
  const safePhone = normalizePhoneE164(String(phone));
  const effectivePassword = String(password);
  const now = new Date().toISOString();

  registerRateLimiter.recordFailure(`reg-sb-cour:${clientIp}`);

  try {
    const supabaseAdmin = createAdminClient();
    const existingPhoneUser = await findSupabaseUserByPhone(supabaseAdmin, safePhone);
    if (existingPhoneUser) {
      res.status(409).json({
        success: false,
        error: 'Un compte existe déjà avec ce numéro de téléphone.',
      });
      return;
    }

    const { count: currentCouriersCount } = await supabaseAdmin
      .from('couriers')
      .select('*', { count: 'exact', head: true });
    const capCheck = checkRegistrationCapacity(
      typeof currentCouriersCount === 'number' ? currentCouriersCount : 0,
      PLATFORM_MAX_COURIERS_CAPACITY,
      'livreurs'
    );
    if (!capCheck.allowed) {
      res.status(403).json({
        success: false,
        error_code: 'CAPACITY_LIMIT_REACHED',
        error: capCheck.error,
      });
      return;
    }

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      phone: safePhone,
      phone_confirm: true,
      ...(normalizedEmail ? { email: normalizedEmail, email_confirm: true } : {}),
      password: effectivePassword,
      user_metadata: {
        full_name: safeName,
        phone: safePhone,
        role: 'livreur',
        auth_provider: 'password',
      },
    });

    if (createErr || !created?.user) {
      const msg = String(createErr?.message || '');
      if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('exists')) {
        res.status(409).json({
          success: false,
          error: 'Un compte existe déjà avec ce numéro ou cet e-mail.',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: msg || 'Impossible de créer le dossier livreur.',
      });
      return;
    }

    const userId = created.user.id;
    supabasePhonePasswordFallback.set(safePhone, {
      userId,
      passwordHash: hashPassword(effectivePassword),
    });

    const { data: existingProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, role')
      .eq('id', userId)
      .maybeSingle();

    if (!existingProfile) {
      await supabaseAdmin.from('profiles').insert([
        {
          id: userId,
          email: normalizedEmail || null,
          full_name: safeName,
          phone: safePhone,
          role: 'livreur',
          is_active: true,
        },
      ]);
    } else if (!['admin', 'gestionnaire', 'comptable'].includes(existingProfile.role)) {
      await supabaseAdmin
        .from('profiles')
        .update({
          email: normalizedEmail || null,
          full_name: safeName,
          phone: safePhone,
          role: 'livreur',
          is_active: true,
        })
        .eq('id', userId);
    }

    try {
      await supabaseAdmin
        .from('profiles')
        .update({
          auth_provider: 'password',
        })
        .eq('id', userId);
    } catch {
      // ignore if migration 08 not yet executed
    }

    const courierPayload = {
      user_id: userId,
      full_name: safeName,
      phone: safePhone,
      email: normalizedEmail || null,
      commune: sanitizeText(commune) || 'Commune IV',
      quartier: sanitizeText(quartier) || 'Hamdallaye ACI 2000',
      vehicle_type: ['moto', 'tricycle', 'voiture', 'camionnette'].includes(vehicleType) ? vehicleType : 'moto',
      vehicle_plate: sanitizeText(vehiclePlate, 40).toUpperCase(),
      driver_license_number: sanitizeText(driverLicenseNumber, 60).toUpperCase() || '',
      id_document_type: sanitizeText(idDocumentType, 40) || 'NINA',
      id_document_number: sanitizeText(idDocumentNumber, 60).toUpperCase(),
      id_document_url:
        typeof idDocumentUrl === 'string' && isSafeStorageDocPath(idDocumentUrl, userId)
          ? sanitizeText(idDocumentUrl, 300)
          : null,
      driver_license_url:
        typeof driverLicenseUrl === 'string' && isSafeStorageDocPath(driverLicenseUrl, userId)
          ? sanitizeText(driverLicenseUrl, 300)
          : null,
      profile_photo_url: sanitizeCourierProfilePhoto(profilePhotoUrl, userId),
      status: 'en_attente',
      is_active: false,
      is_online: false,
      commission_rate_percent: DEFAULT_COURIER_COMMISSION_PERCENT,
      total_deliveries: 0,
      total_earnings_fcfa: 0,
    };

    const { data: insertedCourier, error: insertErr } = await supabaseAdmin
      .from('couriers')
      .insert([courierPayload])
      .select()
      .single();

    if (insertErr || !insertedCourier) {
      res.status(500).json({ success: false, error: 'Impossible d’enregistrer le dossier livreur.' });
      return;
    }

    let supabaseTokenHash: string | undefined;
    if (normalizedEmail) {
      const { data: magicData } = await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: normalizedEmail,
      });
      supabaseTokenHash = magicData?.properties?.hashed_token || undefined;
    }

    const token = issueServerSessionToken({
      id: userId,
      email: normalizedEmail || undefined,
      phone: safePhone,
      role: 'livreur',
      authSource: 'supabase',
    });
    const autoLoginToken =
      rememberMe !== false
        ? issueAutoLoginToken(AUTH_TOKEN_SECRET, {
            userId,
            email: normalizedEmail || undefined,
            phone: safePhone,
            role: 'livreur',
            authSource: 'supabase',
          })
        : null;
    if (autoLoginToken) {
      setAutoLoginCookie(req, res, autoLoginToken);
    }

    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: userId,
          user_email: normalizedEmail || safePhone,
          user_role: 'livreur',
          action: 'COURIER_APPLIED',
          entity_type: 'courier',
          entity_id: insertedCourier.id,
          details: `Nouvelle candidature livreur vérifiée par SMS : ${courierPayload.full_name} (${courierPayload.vehicle_plate})`,
        },
      ]);
    } catch {
      // ignorer si schéma audit_logs différent
    }

    res.status(201).json({
      success: true,
      userId,
      courier: insertedCourier,
      token,
      autoLoginToken,
      supabaseTokenHash,
      profile: {
        id: userId,
        email: normalizedEmail || undefined,
        full_name: safeName,
        phone: safePhone,
        role: 'livreur',
        is_active: true,
        phone_verified: true,
        created_at: now,
      },
    });
  } catch {
    res.status(500).json({ success: false, error: 'Erreur lors du dépôt de la candidature.' });
  }
});

// Mise à jour sécurisée des chemins de justificatifs livreur après upload Storage
app.post('/api/courier/attach-documents', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!hasSupabaseServerAdmin()) {
    res.status(200).json({ success: true });
    return;
  }

  const { profilePhotoUrl, idDocumentUrl, driverLicenseUrl } = req.body || {};
  const userId = authCheck.user.id;
  const patch: Record<string, any> = {};

  const safePhoto = sanitizeCourierProfilePhoto(profilePhotoUrl, userId);
  if (safePhoto) {
    patch.profile_photo_url = safePhoto;
  }
  if (typeof idDocumentUrl === 'string' && isSafeStorageDocPath(idDocumentUrl, userId)) {
    patch.id_document_url = sanitizeText(idDocumentUrl, 300);
  }
  if (typeof driverLicenseUrl === 'string' && isSafeStorageDocPath(driverLicenseUrl, userId)) {
    patch.driver_license_url = sanitizeText(driverLicenseUrl, 300);
  }

  if (Object.keys(patch).length === 0) {
    res.status(200).json({ success: true });
    return;
  }

  const supabaseAdmin = createAdminClient();
  const { data, error } = await supabaseAdmin
    .from('couriers')
    .update(patch)
    .eq('user_id', userId)
    .select()
    .maybeSingle();

  if (error) {
    res.status(500).json({ success: false, error: 'Impossible d’associer les justificatifs.' });
    return;
  }
  res.status(200).json({ success: true, courier: data });
});

// Téléversement serveur sécurisé de justificatifs livreur (supporte les comptes phone-only sans JWT Supabase Storage)
app.post('/api/courier/upload-document', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['livreur', 'admin'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Téléversement réservé aux livreurs.' });
    return;
  }

  const docType = String(req.body?.docType || '').trim();
  const dataUrl = String(req.body?.dataUrl || '').trim();
  const validation = validateCourierUploadPayload({ docType, dataUrl });
  if (!validation.ok || !validation.buffer || !validation.extension || !validation.mimeType) {
    res.status(400).json({
      success: false,
      error: validation.error || 'Justificatif invalide.',
    });
    return;
  }

  const userId = authCheck.user.id;
  const columnMap: Record<string, string> = {
    profile_photo: 'profile_photo_url',
    id_document: 'id_document_url',
    driver_license: 'driver_license_url',
  };
  const targetColumn = columnMap[docType];

  if (hasSupabaseServerAdmin()) {
    try {
      await ensureCourierDocumentsBucket();
      const supabaseAdmin = createAdminClient();
      const storagePath = `${userId}/${docType}-${Date.now()}.${validation.extension}`;
      const { error: uploadErr } = await supabaseAdmin.storage
        .from('courier-documents')
        .upload(storagePath, validation.buffer, {
          contentType: validation.mimeType,
          upsert: true,
        });

      if (uploadErr) {
        res.status(500).json({ success: false, error: 'Échec de stockage du justificatif.' });
        return;
      }

      if (targetColumn) {
        await supabaseAdmin
          .from('couriers')
          .update({ [targetColumn]: storagePath })
          .eq('user_id', userId);
      }

      res.status(200).json({
        success: true,
        docType,
        path: storagePath,
        storageMode: 'supabase',
      });
      return;
    } catch {
      res.status(500).json({ success: false, error: 'Erreur lors du téléversement du document.' });
      return;
    }
  }

  const localPath = `${userId}/${docType}-${Date.now()}.${validation.extension}`;
  for (const c of serverCouriers.values()) {
    if (c.user_id === userId) {
      if (docType === 'profile_photo') c.profile_photo_url = sanitizeCourierProfilePhoto(dataUrl, userId) || undefined;
      if (docType === 'id_document') c.id_document_name = localPath;
      if (docType === 'driver_license') c.driver_license_file_name = localPath;
      break;
    }
  }

  res.status(200).json({
    success: true,
    docType,
    path: localPath,
    storageMode: 'local',
  });
});

async function handleStaffTransitionLogin(req: Request, res: Response) {
  const { email, password } = req.body || {};
  if (!email || !password) {
    res.status(400).json({ success: false, error: 'E-mail et mot de passe obligatoires.' });
    return;
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const rateCheck = loginRateLimiter.check(normalizedEmail);
  if (!rateCheck.allowed) {
    res.status(429).json({
      success: false,
      error_code: 'RATE_LIMITED',
      error: `Trop de tentatives de connexion échouées. Réessayez dans ${rateCheck.retryAfterSeconds} secondes.`,
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
    return;
  }

  const localUser = serverUsersByEmail.get(normalizedEmail);
  if (localUser) {
    if (!verifyPassword(String(password), localUser.password_hash)) {
      const failure = loginRateLimiter.recordFailure(normalizedEmail);
      recordServerAudit({
        user_email: normalizedEmail,
        user_role: 'anonymous',
        action: 'ADMIN_LOGIN_FAILED',
        entity_type: 'system',
        details: `Tentative d'accès administrateur échouée (${failure.remainingAttempts} essai(s) restant(s))`,
      });
      socStore.recordAuthFailure({
        identifier: normalizedEmail,
        ip: req.ip || null,
        reason: 'Mot de passe administrateur invalide',
        route: req.originalUrl,
      });
      res.status(failure.locked ? 429 : 401).json({
        success: false,
        error_code: failure.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
        error: failure.locked
          ? `Trop de tentatives échouées. Compte bloqué pendant ${failure.retryAfterSeconds} secondes.`
          : `E-mail ou mot de passe incorrect. (${failure.remainingAttempts} tentative(s) restante(s))`,
      });
      return;
    }

    if (!['admin', 'gestionnaire', 'comptable'].includes(localUser.role)) {
      res.status(403).json({
        success: false,
        error_code: 'CLIENT_LOGIN_ENDPOINT_REQUIRED',
        error:
          'Accès refusé : les Clients et Livreurs doivent utiliser l’espace de connexion Client & Livreur.',
      });
      return;
    }

    if (!localUser.is_active) {
      res.status(403).json({ success: false, error: 'Ce compte est désactivé. Contactez l’administrateur.' });
      return;
    }

    loginRateLimiter.recordSuccess(normalizedEmail);
    clearAutoLoginCookie(req, res);

    recordServerAudit({
      user_id: localUser.id,
      user_email: localUser.email || normalizedEmail,
      user_role: localUser.role,
      action: 'ADMIN_TRANSITION_LOGIN',
      entity_type: 'system',
      details: `Connexion administrateur (${localUser.role})`,
    });

    const { password_hash: _ph, ...safeProfile } = localUser;
    const token = issueServerSessionToken({ ...localUser, authSource: 'local' });
    res.status(200).json({
      success: true,
      mode: 'local',
      token,
      autoLoginToken: null,
      profile: safeProfile,
      courier: null,
    });
    return;
  }

  // En environnement Supabase : vérifier les identifiants GoTrue + contrôler strictement le rôle staff
  if (hasSupabaseServerAdmin()) {
    try {
      const { data: sbEnv } = resolveEnv();
      const sbUrl = sbEnv?.url || process.env.VITE_SUPABASE_URL || '';
      const sbPublicKey =
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        Object.values(sbEnv?.publishableKeys || {})[0] ||
        '';
      if (sbUrl && sbPublicKey) {
        const gtRes = await fetch(`${sbUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: String(sbPublicKey),
          },
          body: JSON.stringify({
            email: normalizedEmail,
            password: String(password),
          }),
        });
        const gtData = (await gtRes.json().catch(() => ({}))) as any;
        if (!gtRes.ok || !gtData?.user?.id || !gtData?.access_token) {
          const failure = loginRateLimiter.recordFailure(normalizedEmail);
          res.status(failure.locked ? 429 : 401).json({
            success: false,
            error_code: failure.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
            error: failure.locked
              ? `Trop de tentatives échouées. Compte bloqué pendant ${failure.retryAfterSeconds} secondes.`
              : `Identifiants administrateur incorrects. (${failure.remainingAttempts} tentative(s) restante(s))`,
          });
          return;
        }

        const supabaseAdmin = createAdminClient();
        const { data: prof } = await supabaseAdmin
          .from('profiles')
          .select('id, email, full_name, phone, role, app_role, is_active, created_at')
          .eq('id', gtData.user.id)
          .maybeSingle();

        const role = normalizeBkoRole(prof?.role || prof?.app_role || gtData.user?.user_metadata?.role);
        if (!['admin', 'gestionnaire', 'comptable'].includes(role)) {
          res.status(403).json({
            success: false,
            error_code: 'CLIENT_LOGIN_ENDPOINT_REQUIRED',
            error:
              'Accès réservé à l’administration. Les Clients et Livreurs doivent utiliser l’espace de connexion Client & Livreur.',
          });
          return;
        }
        if (prof && prof.is_active === false) {
          res.status(403).json({ success: false, error: 'Ce compte administrateur est désactivé.' });
          return;
        }

        loginRateLimiter.recordSuccess(normalizedEmail);
        clearAutoLoginCookie(req, res);

        res.status(200).json({
          success: true,
          mode: 'supabase',
          token: gtData.access_token,
          refreshToken: gtData.refresh_token,
          autoLoginToken: null,
          profile: {
            id: gtData.user.id,
            email: prof?.email || normalizedEmail,
            full_name: prof?.full_name || 'Administrateur BKO',
            phone: prof?.phone || '',
            role,
            is_active: true,
            created_at: prof?.created_at || gtData.user.created_at,
          },
          courier: null,
        });
        return;
      }
    } catch {
      res.status(503).json({
        success: false,
        error: 'Service d’authentification administrateur temporairement indisponible.',
      });
      return;
    }
  }

  const failure = loginRateLimiter.recordFailure(normalizedEmail);
  socStore.recordAuthFailure({
    identifier: normalizedEmail,
    ip: req.ip || null,
    reason: 'Échec authentification Supabase staff',
    route: req.originalUrl,
  });
  res.status(failure.locked ? 429 : 401).json({
    success: false,
    error_code: failure.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
    error: `Identifiants incorrects. (${failure.remainingAttempts} tentative(s) restante(s))`,
  });
}

app.post('/api/auth/login', handleStaffTransitionLogin);
app.post('/api/auth/admin-transition-login', handleStaffTransitionLogin);

// Connexion unifiée & sécurisée pour Clients & Livreurs (Téléphone +223 ou E-mail + Mot de passe)
app.post('/api/auth/client-login', async (req: Request, res: Response) => {
  const { identifier, phone, email, password, rememberMe } = req.body || {};
  const rawIdentifier = String(identifier || phone || email || '').trim();
  const rawPassword = String(password || '');

  if (!rawIdentifier || !rawPassword) {
    res.status(400).json({
      success: false,
      error: 'Saisissez votre identifiant (téléphone ou e-mail) et votre mot de passe.',
    });
    return;
  }

  const isEmailInput = rawIdentifier.includes('@');
  let normalizedEmail = '';
  let phoneE164 = '';

  if (isEmailInput) {
    normalizedEmail = rawIdentifier.toLowerCase();
    if (!validateEmail(normalizedEmail)) {
      res.status(400).json({
        success: false,
        error: 'Adresse e-mail invalide.',
      });
      return;
    }
  } else {
    if (!validateMaliPhone(rawIdentifier)) {
      res.status(400).json({
        success: false,
        error: 'Numéro de téléphone invalide (ex: +223 70 00 00 00).',
      });
      return;
    }
    phoneE164 = normalizePhoneE164(rawIdentifier);
  }

  const lookupKey = `client-login:${isEmailInput ? normalizedEmail : phoneE164}`;
  const rateCheck = loginRateLimiter.check(lookupKey);
  if (!rateCheck.allowed) {
    res.status(429).json({
      success: false,
      error_code: 'RATE_LIMITED',
      error: `Trop de tentatives de connexion échouées. Réessayez dans ${rateCheck.retryAfterSeconds} secondes.`,
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
    return;
  }

  const wantRemember = rememberMe !== false;

  // 1. Local Express / Test user store
  const localUser = isEmailInput
    ? serverUsersByEmail.get(normalizedEmail)
    : serverUsersByPhone.get(phoneE164);

  if (localUser) {
    if (!verifyPassword(rawPassword, localUser.password_hash)) {
      const failure = loginRateLimiter.recordFailure(lookupKey);
      recordServerAudit({
        user_email: localUser.email || localUser.phone,
        user_role: 'anonymous',
        action: 'CLIENT_LOGIN_FAILED',
        entity_type: 'system',
        details: `Tentative de connexion Client/Livreur échouée (${failure.remainingAttempts} essai(s) restant(s))`,
      });
      socStore.recordAuthFailure({
        identifier: localUser.email || localUser.phone,
        ip: req.ip || null,
        reason: 'Mot de passe Client/Livreur incorrect',
        route: req.originalUrl,
      });
      res.status(failure.locked ? 429 : 401).json({
        success: false,
        error_code: failure.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
        error: failure.locked
          ? `Trop de tentatives échouées. Compte bloqué pendant ${failure.retryAfterSeconds} secondes.`
          : `Identifiant ou mot de passe incorrect. (${failure.remainingAttempts} tentative(s) restante(s))`,
      });
      return;
    }

    if (['admin', 'gestionnaire', 'comptable'].includes(localUser.role)) {
      res.status(403).json({
        success: false,
        error_code: 'ADMIN_LOGIN_SEPARATE',
        error: 'Ce portail est réservé aux Clients et Livreurs. Utilisez l’accès Administrateur.',
      });
      return;
    }

    if (!localUser.is_active) {
      res.status(403).json({
        success: false,
        error: 'Ce compte est désactivé. Contactez l’administration.',
      });
      return;
    }

    loginRateLimiter.recordSuccess(lookupKey);

    let courierProfile: ServerCourier | null = null;
    if (localUser.role === 'livreur') {
      for (const c of serverCouriers.values()) {
        if (c.user_id === localUser.id || (localUser.phone && normalizePhoneE164(c.phone) === normalizePhoneE164(localUser.phone))) {
          c.is_online = true;
          courierProfile = c;
          break;
        }
      }
    }

    const { password_hash: _ph, ...safeProfile } = localUser;
    const token = issueServerSessionToken({ ...localUser, authSource: 'local' });
    const autoLoginToken =
      wantRemember && isRoleEligibleForAutoLogin(localUser.role)
        ? issueAutoLoginToken(AUTH_TOKEN_SECRET, {
            userId: localUser.id,
            email: localUser.email,
            phone: localUser.phone,
            role: localUser.role,
            authSource: 'local',
          })
        : null;
    if (autoLoginToken) {
      setAutoLoginCookie(req, res, autoLoginToken);
    } else {
      clearAutoLoginCookie(req, res);
    }

    recordServerAudit({
      user_id: localUser.id,
      user_email: localUser.email || localUser.phone,
      user_role: localUser.role,
      action: 'CLIENT_LOGIN_SUCCESS',
      entity_type: 'system',
      details: `Connexion sécurisée Client/Livreur (${localUser.role})`,
    });

    res.status(200).json({
      success: true,
      mode: 'local',
      token,
      autoLoginToken,
      profile: safeProfile,
      courier: courierProfile,
    });
    return;
  }

  // 2. Supabase Auth (GoTrue grant_type=password + fallback téléphone sans SMS provider)
  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { data: sbEnv } = resolveEnv();
      const sbUrl = sbEnv?.url || process.env.VITE_SUPABASE_URL || '';
      const sbPublicKey =
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY ||
        Object.values(sbEnv?.publishableKeys || {})[0] ||
        '';

      let gtData: any = null;
      let matchedUser: any = null;
      let matchedProfile: any = null;

      if (sbUrl && sbPublicKey) {
        const gtRes = await fetch(`${sbUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: String(sbPublicKey),
          },
          body: JSON.stringify(
            isEmailInput
              ? { email: normalizedEmail, password: rawPassword }
              : { phone: phoneE164, password: rawPassword }
          ),
        });
        const firstTry = (await gtRes.json().catch(() => ({}))) as any;
        if (gtRes.ok && firstTry?.user?.id && firstTry?.access_token) {
          gtData = firstTry;
          matchedUser = firstTry.user;
        } else if (!isEmailInput) {
          const foundByPhone = await findSupabaseUserByPhone(supabaseAdmin, phoneE164);
          if (foundByPhone?.authUser) {
            matchedProfile = foundByPhone.profile;
            const userEmail = String(foundByPhone.profile?.email || foundByPhone.authUser.email || '').trim().toLowerCase();
            if (userEmail) {
              const emailTryRes = await fetch(`${sbUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=password`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  apikey: String(sbPublicKey),
                },
                body: JSON.stringify({ email: userEmail, password: rawPassword }),
              });
              const emailTryData = (await emailTryRes.json().catch(() => ({}))) as any;
              if (emailTryRes.ok && emailTryData?.user?.id && emailTryData?.access_token) {
                gtData = emailTryData;
                matchedUser = emailTryData.user;
              }
            } else {
              const memCred = supabasePhonePasswordFallback.get(phoneE164);
              if (
                memCred &&
                memCred.userId === foundByPhone.authUser.id &&
                verifyPassword(rawPassword, memCred.passwordHash)
              ) {
                matchedUser = foundByPhone.authUser;
              }
            }
          }
        }
      }

      if (!matchedUser) {
        const failure = loginRateLimiter.recordFailure(lookupKey);
        res.status(failure.locked ? 429 : 401).json({
          success: false,
          error_code: failure.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
          error: failure.locked
            ? `Trop de tentatives échouées. Compte bloqué pendant ${failure.retryAfterSeconds} secondes.`
            : `Identifiant ou mot de passe incorrect. (${failure.remainingAttempts} tentative(s) restante(s))`,
        });
        return;
      }

      if (!matchedProfile) {
        const { data: prof } = await supabaseAdmin
          .from('profiles')
          .select('id, email, full_name, phone, role, app_role, is_active, created_at')
          .eq('id', matchedUser.id)
          .maybeSingle();
        matchedProfile = prof || null;
      }

      const role = normalizeBkoRole(
        matchedProfile?.role || matchedProfile?.app_role || matchedUser?.user_metadata?.role
      );
      if (['admin', 'gestionnaire', 'comptable'].includes(role)) {
        res.status(403).json({
          success: false,
          error_code: 'ADMIN_LOGIN_SEPARATE',
          error: 'Ce portail est réservé aux Clients et Livreurs. Utilisez l’accès Administrateur.',
        });
        return;
      }
      if (matchedProfile && matchedProfile.is_active === false) {
        res.status(403).json({
          success: false,
          error: 'Ce compte a été désactivé par l’administration.',
        });
        return;
      }

      loginRateLimiter.recordSuccess(lookupKey);

      let courier: any = null;
      let client: any = null;
      if (role === 'livreur') {
        const { data: cRow } = await supabaseAdmin.from('couriers').select('*').eq('user_id', matchedUser.id).maybeSingle();
        courier = cRow || null;
      } else if (role === 'client') {
        const { data: clRow } = await supabaseAdmin.from('clients').select('*').eq('user_id', matchedUser.id).maybeSingle();
        client = clRow || null;
      }

      const liveEmail = String(matchedProfile?.email || matchedUser.email || '').trim().toLowerCase();
      const livePhone = normalizePhoneE164(
        String(matchedProfile?.phone || matchedUser.phone || matchedUser.user_metadata?.phone || phoneE164 || '')
      );
      const autoLoginToken =
        wantRemember && isRoleEligibleForAutoLogin(role)
          ? issueAutoLoginToken(AUTH_TOKEN_SECRET, {
              userId: matchedUser.id,
              email: liveEmail || undefined,
              phone: livePhone || undefined,
              role,
              authSource: 'supabase',
            })
          : null;
      if (autoLoginToken) {
        setAutoLoginCookie(req, res, autoLoginToken);
      } else {
        clearAutoLoginCookie(req, res);
      }

      const serverToken =
        gtData?.access_token ||
        issueServerSessionToken({
          id: matchedUser.id,
          email: liveEmail || undefined,
          phone: livePhone || undefined,
          role,
          authSource: 'supabase',
        });

      res.status(200).json({
        success: true,
        mode: gtData?.access_token ? 'supabase' : 'supabase_token',
        token: serverToken,
        refreshToken: gtData?.refresh_token || undefined,
        autoLoginToken,
        profile: {
          id: matchedUser.id,
          ...(liveEmail ? { email: liveEmail } : {}),
          full_name: matchedProfile?.full_name || matchedUser.user_metadata?.full_name || livePhone || liveEmail || 'Utilisateur BKO',
          phone: livePhone,
          role,
          is_active: true,
          created_at: matchedProfile?.created_at || matchedUser.created_at,
        },
        courier,
        client,
      });
      return;
    } catch {
      res.status(503).json({
        success: false,
        error: 'Service de connexion temporairement indisponible.',
      });
      return;
    }
  }

  const failure = loginRateLimiter.recordFailure(lookupKey);
  socStore.recordAuthFailure({
    identifier: rawIdentifier,
    ip: req.ip || null,
    reason: 'Échec authentification Client/Livreur',
    route: req.originalUrl,
  });
  res.status(failure.locked ? 429 : 401).json({
    success: false,
    error_code: failure.locked ? 'RATE_LIMITED' : 'INVALID_CREDENTIALS',
    error: `Identifiant ou mot de passe incorrect. (${failure.remainingAttempts} tentative(s) restante(s))`,
  });
});

// Enregistrement sécurisé d'un jeton de connexion automatique (strictement Clients & Livreurs)
app.post('/api/auth/remember-device', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const u = authCheck.user;
  if (!isRoleEligibleForAutoLogin(u.role)) {
    clearAutoLoginCookie(req, res);
    res.status(403).json({
      success: false,
      error: 'La connexion automatique sans mot de passe est strictement réservée aux comptes Clients et Livreurs.',
    });
    return;
  }

  if (!u.is_active) {
    clearAutoLoginCookie(req, res);
    res.status(403).json({ success: false, error: 'Ce compte est désactivé.' });
    return;
  }

  const autoLoginToken = issueAutoLoginToken(AUTH_TOKEN_SECRET, {
    userId: u.id,
    email: u.email,
    phone: u.phone,
    role: u.role,
    authSource: u.authSource,
  });

  if (!autoLoginToken) {
    res.status(400).json({ success: false, error: 'Impossible de mémoriser cet appareil.' });
    return;
  }

  setAutoLoginCookie(req, res, autoLoginToken);
  res.status(200).json({
    success: true,
    autoLoginToken,
    role: u.role,
    expiresInDays: 30,
  });
});

// Reconnexion automatique sécurisée pour Clients & Livreurs ayant déjà un compte actif
app.post('/api/auth/auto-login', async (req: Request, res: Response) => {
  const cookieToken = parseCookieHeader(req.headers.cookie, AUTO_LOGIN_COOKIE_NAME);
  const bodyToken = typeof req.body?.autoLoginToken === 'string' ? req.body.autoLoginToken.trim() : '';
  const rawToken = cookieToken || bodyToken;

  if (!rawToken) {
    res.status(200).json({
      success: false,
      hasRememberedSession: false,
      error: 'Aucune session mémorisée sur cet appareil.',
    });
    return;
  }

  const decoded = verifyAutoLoginToken(AUTH_TOKEN_SECRET, rawToken);
  if (!decoded) {
    clearAutoLoginCookie(req, res);
    res.status(401).json({ success: false, error: 'Session de connexion automatique expirée ou invalide.' });
    return;
  }

  if (!isRoleEligibleForAutoLogin(decoded.role)) {
    clearAutoLoginCookie(req, res);
    res.status(403).json({
      success: false,
      error: 'Connexion automatique interdite pour ce rôle.',
    });
    return;
  }

  if (decoded.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      let rpcCheck: { eligible?: boolean; reason?: string; role?: string } | null = null;
      let rpcErr: unknown = null;
      try {
        const rpcRes = await supabaseAdmin.rpc('verify_auto_login_account', { p_user_id: decoded.sub });
        rpcCheck = (rpcRes.data as { eligible?: boolean; reason?: string; role?: string } | null) || null;
        rpcErr = rpcRes.error || null;
      } catch (err) {
        rpcErr = err;
      }

      if (!rpcErr && rpcCheck) {
        if (rpcCheck.eligible !== true) {
          clearAutoLoginCookie(req, res);
          const status = rpcCheck.reason === 'user_not_found' ? 401 : 403;
          res.status(status).json({
            success: false,
            error: 'Connexion automatique refusée pour ce compte.',
          });
          return;
        }
      }

      const { data: userRes, error: userErr } = await supabaseAdmin.auth.admin.getUserById(decoded.sub);
      if (userErr || !userRes?.user) {
        clearAutoLoginCookie(req, res);
        res.status(401).json({ success: false, error: 'Compte utilisateur introuvable.' });
        return;
      }

      const authUser = userRes.user;
      if ((authUser as any).banned_until && new Date((authUser as any).banned_until).getTime() > Date.now()) {
        clearAutoLoginCookie(req, res);
        res.status(403).json({ success: false, error: 'Ce compte est suspendu.' });
        return;
      }

      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('id, email, full_name, phone, role, app_role, is_active, created_at')
        .eq('id', decoded.sub)
        .maybeSingle();

      const liveRole = normalizeBkoRole(profile?.role || profile?.app_role || rpcCheck?.role || decoded.role);
      if (!isRoleEligibleForAutoLogin(liveRole)) {
        clearAutoLoginCookie(req, res);
        res.status(403).json({
          success: false,
          error: 'Connexion automatique non autorisée pour ce niveau de privilège.',
        });
        return;
      }

      if (profile && profile.is_active === false) {
        clearAutoLoginCookie(req, res);
        res.status(403).json({ success: false, error: 'Ce compte est désactivé par l’administration.' });
        return;
      }

      const sbCompliance = evaluateAccountCompliance({
        id: decoded.sub,
        email: profile?.email || authUser.email || decoded.email,
        role: liveRole,
        phoneConfirmed: Boolean(authUser.phone_confirmed_at),
        phoneVerifiedMeta: Boolean((authUser.user_metadata as any)?.phone_verified),
        phoneVerifiedProfile: Boolean((profile as any)?.phone_verified),
        phone: profile?.phone || authUser.phone || (authUser.user_metadata as any)?.phone || decoded.phone || '',
      });
      if (!sbCompliance.compliant) {
        clearAutoLoginCookie(req, res);
        purgeUnverifiedPhoneAccounts({ source: 'auto_login_guard' }).catch(() => {});
        res.status(403).json({
          success: false,
          error_code: 'ACCOUNT_UNVERIFIED_PURGED',
          error: 'Compte incomplet supprimé.',
        });
        return;
      }

      const liveEmail = String(profile?.email || authUser.email || decoded.email || '').trim().toLowerCase();
      const livePhone = normalizePhoneE164(
        String(profile?.phone || authUser.phone || (authUser.user_metadata as any)?.phone || decoded.phone || '')
      );

      let courier: any = null;
      let client: any = null;
      if (liveRole === 'livreur') {
        const { data: cRow } = await supabaseAdmin.from('couriers').select('*').eq('user_id', decoded.sub).maybeSingle();
        courier = cRow || null;
      } else if (liveRole === 'client') {
        const { data: clRow } = await supabaseAdmin.from('clients').select('*').eq('user_id', decoded.sub).maybeSingle();
        client = clRow || null;
      }

      const rotatedToken = issueAutoLoginToken(AUTH_TOKEN_SECRET, {
        userId: decoded.sub,
        email: liveEmail || undefined,
        phone: livePhone || undefined,
        role: liveRole,
        authSource: 'supabase',
      });
      if (rotatedToken) {
        setAutoLoginCookie(req, res, rotatedToken);
      }

      if (liveEmail) {
        const { data: linkData } = await supabaseAdmin.auth.admin.generateLink({
          type: 'magiclink',
          email: liveEmail,
        });
        const hashedToken = linkData?.properties?.hashed_token;
        if (hashedToken) {
          res.status(200).json({
            success: true,
            mode: 'supabase',
            supabaseTokenHash: hashedToken,
            email: liveEmail,
            autoLoginToken: rotatedToken,
            profile: {
              id: decoded.sub,
              email: liveEmail,
              full_name: profile?.full_name || (authUser.user_metadata as any)?.full_name || livePhone || liveEmail.split('@')[0],
              phone: livePhone,
              role: liveRole,
              is_active: true,
              phone_verified: true,
              created_at: profile?.created_at || authUser.created_at,
            },
            courier,
            client,
          });
          return;
        }
      }

      const token = issueServerSessionToken({
        id: decoded.sub,
        email: liveEmail || undefined,
        phone: livePhone || undefined,
        role: liveRole,
        authSource: 'supabase',
      });

      res.status(200).json({
        success: true,
        mode: 'supabase_token',
        token,
        autoLoginToken: rotatedToken,
        profile: {
          id: decoded.sub,
          ...(liveEmail ? { email: liveEmail } : {}),
          full_name: profile?.full_name || (authUser.user_metadata as any)?.full_name || livePhone || 'Utilisateur BKO',
          phone: livePhone,
          role: liveRole,
          is_active: true,
          phone_verified: true,
          created_at: profile?.created_at || authUser.created_at,
        },
        courier,
        client,
      });
      return;
    } catch {
      res.status(503).json({ success: false, error: 'Erreur temporaire lors de la reconnexion automatique.' });
      return;
    }
  }

  // Fallback local/Express mode
  const localUser = findLocalUser({ id: decoded.sub, email: decoded.email, phone: decoded.phone });
  if (!localUser || localUser.id !== decoded.sub) {
    clearAutoLoginCookie(req, res);
    res.status(401).json({ success: false, error: 'Compte utilisateur introuvable.' });
    return;
  }

  if (!localUser.is_active) {
    clearAutoLoginCookie(req, res);
    res.status(403).json({ success: false, error: 'Ce compte est désactivé. Contactez l’administrateur.' });
    return;
  }

  if (!isRoleEligibleForAutoLogin(localUser.role)) {
    clearAutoLoginCookie(req, res);
    res.status(403).json({ success: false, error: 'Connexion automatique interdite pour ce rôle.' });
    return;
  }

  const localCompliance = evaluateAccountCompliance({
    id: localUser.id,
    email: localUser.email,
    role: localUser.role,
    phoneConfirmed: localUser.phone_verified,
    phoneVerifiedMeta: localUser.phone_verified,
    phoneVerifiedProfile: localUser.phone_verified,
    phone: localUser.phone,
  });
  if (!localCompliance.compliant) {
    clearAutoLoginCookie(req, res);
    res.status(403).json({
      success: false,
      error_code: 'ACCOUNT_UNVERIFIED_PURGED',
      error: 'Compte incomplet (téléphone ou e-mail manquant).',
    });
    return;
  }

  let courierProfile: ServerCourier | null = null;
  if (localUser.role === 'livreur') {
    for (const c of serverCouriers.values()) {
      if (c.user_id === localUser.id || (localUser.phone && c.phone === localUser.phone)) {
        c.is_online = true;
        courierProfile = c;
        break;
      }
    }
  }

  const { password_hash: _ph, ...safeProfile } = localUser;
  const token = issueServerSessionToken(localUser);
  const rotatedToken = issueAutoLoginToken(AUTH_TOKEN_SECRET, {
    userId: localUser.id,
    email: localUser.email,
    phone: localUser.phone,
    role: localUser.role,
    authSource: 'local',
  });
  if (rotatedToken) {
    setAutoLoginCookie(req, res, rotatedToken);
  }

  recordServerAudit({
    user_id: localUser.id,
    user_email: localUser.email || localUser.phone,
    user_role: localUser.role,
    action: 'AUTO_LOGIN_SUCCESS',
    entity_type: 'system',
    details: `Connexion automatique réussie (${localUser.role})`,
  });

  res.status(200).json({
    success: true,
    mode: 'local',
    token,
    autoLoginToken: rotatedToken,
    profile: safeProfile,
    courier: courierProfile,
    client: null,
  });
});

// Déconnexion explicite : supprime le cookie HttpOnly de connexion automatique
app.post('/api/auth/logout', (req: Request, res: Response) => {
  clearAutoLoginCookie(req, res);
  res.status(200).json({ success: true });
});

// Mise à jour sécurisée du profil (uniquement nom & téléphone, JAMAIS le rôle)
app.post('/api/profile/update', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const fullName = sanitizeText(req.body?.full_name, 120);
  const phone = sanitizeText(req.body?.phone, 30);
  const patch: Record<string, string> = {};
  if (fullName) patch.full_name = fullName;
  if (phone && validateMaliPhone(phone)) patch.phone = normalizePhoneE164(phone);

  if (Object.keys(patch).length === 0) {
    res.status(400).json({ success: false, error: 'Aucune donnée valide à mettre à jour.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { error } = await supabaseAdmin.from('profiles').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', authCheck.user.id);
    if (error) {
      res.status(500).json({ success: false, error: 'Impossible de mettre à jour le profil.' });
      return;
    }
  } else {
    const u = findLocalUser({ id: authCheck.user.id, email: authCheck.user.email, phone: authCheck.user.phone });
    if (u) {
      if (patch.phone && u.phone) {
        serverUsersByPhone.delete(normalizePhoneE164(u.phone));
      }
      if (patch.full_name) u.full_name = patch.full_name;
      if (patch.phone) u.phone = patch.phone;
      upsertLocalUser(u);
    }
  }

  res.status(200).json({ success: true, patch });
});

// Chargement cloisonné par rôle (Client / Livreur / Admin)
app.get('/api/data/bootstrap', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const u = authCheck.user;
  if (u.authSource !== 'supabase' || !hasSupabaseServerAdmin()) {
    const localCtx = await loadCatalogAndSchedulingContext('local');
    res.status(200).json({
      success: true,
      source: 'local',
      pricingRule: localCtx.pricingRule,
      pricingConfigured: localCtx.pricingConfigured,
      itemCategories: localCtx.categories,
      prohibitedItems: localCtx.prohibitedItems,
      deliverySlots: localCtx.slots,
      courierAvailabilityWindows:
        u.role === 'livreur'
          ? localCtx.courierWindows.filter((w) => w.courier_id === u.courierId)
          : ['admin', 'gestionnaire', 'comptable'].includes(u.role)
          ? localCtx.courierWindows
          : [],
      immediateAvailableCouriersCount: countImmediateOnlineCouriers(localCtx.couriers),
      notifications: serverNotifications.filter((n) =>
        ['admin', 'gestionnaire'].includes(u.role) ? !n.user_id || n.user_id === u.id : n.user_id === u.id
      ),
      migration15Ready: true,
    });
    return;
  }

  try {
    const supabaseAdmin = createAdminClient();
    const ctx = await loadCatalogAndSchedulingContext('supabase');
    const pricingRow = ctx.pricingRule;
    const immediateAvailableCouriersCount = countImmediateOnlineCouriers(ctx.couriers);

    if (['admin', 'gestionnaire', 'comptable'].includes(u.role)) {
      const [
        cRes,
        courRes,
        oRes,
        pRes,
        eRes,
        nRes,
        aRes,
        profRes,
        cntClients,
        cntCouriers,
        cntPendCour,
        cntInfoCour,
        cntAppCour,
        cntSuspCour,
        cntRejCour,
        cntOnlineCour,
        cntOrders,
        cntPendOrd,
        cntInProgOrd,
        cntDoneOrd,
        cntCancelOrd,
      ] = await Promise.all([
        supabaseAdmin.from('clients').select('*').order('created_at', { ascending: false }).limit(1000),
        supabaseAdmin.from('couriers').select('*').order('created_at', { ascending: false }).limit(1000),
        supabaseAdmin.from('orders').select('*').order('created_at', { ascending: false }).limit(1000),
        supabaseAdmin.from('payments').select('*').order('created_at', { ascending: false }).limit(1000),
        supabaseAdmin.from('expenses').select('*').order('created_at', { ascending: false }).limit(1000),
        supabaseAdmin.from('notifications').select('*').order('created_at', { ascending: false }).limit(200),
        supabaseAdmin.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200),
        u.role === 'admin'
          ? supabaseAdmin
              .from('profiles')
              .select('id, email, full_name, phone, role, is_active, created_at, updated_at')
              .order('created_at', { ascending: false })
              .limit(1000)
          : Promise.resolve({ data: [] }),
        supabaseAdmin.from('clients').select('*', { count: 'exact', head: true }),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }).in('status', ['en_attente', 'info_requise']),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }).eq('status', 'info_requise'),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }).eq('status', 'approuve'),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }).eq('status', 'suspendu'),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }).eq('status', 'rejete'),
        supabaseAdmin.from('couriers').select('*', { count: 'exact', head: true }).eq('status', 'approuve').neq('is_online', false),
        supabaseAdmin.from('orders').select('*', { count: 'exact', head: true }),
        supabaseAdmin.from('orders').select('*', { count: 'exact', head: true }).in('status', ['en_attente', 'confirmee']),
        supabaseAdmin
          .from('orders')
          .select('*', { count: 'exact', head: true })
          .in('status', ['livreur_affecte', 'recuperation_effectuee', 'en_livraison']),
        supabaseAdmin.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'livree'),
        supabaseAdmin.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'annulee'),
      ]);

      const courierRows = courRes.data || [];
      let liveLocations: any[] = [];
      try {
        const { data: liveData } = await supabaseAdmin
          .from('courier_live_locations')
          .select('courier_id, lat, lng, heading, speed_kmh, accuracy_meters, is_background, recorded_at, updated_at');
        if (Array.isArray(liveData)) {
          liveLocations = liveData;
          for (const loc of liveData) {
            if (loc?.courier_id && isValidCoordinatePair(loc.lat, loc.lng)) {
              serverCourierLocationStore.set(String(loc.courier_id), {
                lat: Number(loc.lat),
                lng: Number(loc.lng),
                heading: typeof loc.heading === 'number' ? loc.heading : undefined,
                speedKmh: typeof loc.speed_kmh === 'number' ? loc.speed_kmh : undefined,
                accuracyMeters: typeof loc.accuracy_meters === 'number' ? loc.accuracy_meters : undefined,
                isBackground: Boolean(loc.is_background),
                recordedAt: loc.recorded_at || loc.updated_at,
                updated_at: loc.updated_at || loc.recorded_at || new Date().toISOString(),
              });
            }
          }
        }
      } catch {
        // Table courier_live_locations optional until migration 12 is executed
      }
      for (const c of courierRows) {
        if (!serverCourierLocationStore.has(String(c.id)) && isValidCoordinatePair(c.current_lat, c.current_lng)) {
          serverCourierLocationStore.set(String(c.id), {
            lat: Number(c.current_lat),
            lng: Number(c.current_lng),
            updated_at: c.last_location_at || new Date().toISOString(),
          });
        }
      }

      const fallbackInfoReq = courierRows.filter(
        (c: any) =>
          c.status === 'info_requise' ||
          (c.status === 'en_attente' &&
            typeof c.rejection_reason === 'string' &&
            c.rejection_reason.startsWith('[INFOS REQUISES]'))
      ).length;

      const allOrdersRows = oRes.data || [];
      const orderItemsByOrderId = new Map<string, OrderItemRecord[]>();
      let orderRefusals: OrderMissionRefusal[] = [];
      if (ctx.migration15Ready && allOrdersRows.length > 0) {
        try {
          const orderIds = allOrdersRows.map((o: any) => o.id);
          const [itemsRes, refRes] = await Promise.all([
            supabaseAdmin.from('order_items').select('*').in('order_id', orderIds).order('created_at', { ascending: true }),
            supabaseAdmin.from('order_mission_refusals').select('*').order('created_at', { ascending: false }).limit(300),
          ]);
          if (Array.isArray(itemsRes.data)) {
            for (const it of itemsRes.data as OrderItemRecord[]) {
              const list = orderItemsByOrderId.get(it.order_id) || [];
              list.push(it);
              orderItemsByOrderId.set(it.order_id, list);
            }
          }
          if (Array.isArray(refRes.data)) {
            orderRefusals = refRes.data as OrderMissionRefusal[];
          }
        } catch {
          // ignore optional tables
        }
      }

      res.status(200).json({
        success: true,
        source: 'supabase',
        profiles: profRes.data || [],
        clients: cRes.data || [],
        couriers: courierRows.map((c: any) => enrichCourierWithGeo(c)),
        orders: allOrdersRows.map((o: any) => ({
          ...enrichOrderWithGeo(o),
          items: orderItemsByOrderId.get(o.id) || serverOrderItems.get(o.id) || [],
        })),
        liveLocations,
        payments: pRes.data || [],
        expenses: eRes.data || [],
        notifications: nRes.data || [],
        auditLogs: aRes.data || [],
        pricingRule: pricingRow || null,
        pricingConfigured: ctx.pricingConfigured,
        itemCategories: ctx.categories,
        prohibitedItems: ctx.prohibitedItems,
        deliverySlots: ctx.slots,
        courierAvailabilityWindows: ctx.courierWindows,
        orderRefusals,
        immediateAvailableCouriersCount,
        migration15Ready: ctx.migration15Ready,
        exactCounts: {
          totalClients: typeof cntClients.count === 'number' ? cntClients.count : (cRes.data || []).length,
          totalCouriers: typeof cntCouriers.count === 'number' ? cntCouriers.count : courierRows.length,
          pendingCouriers: typeof cntPendCour.count === 'number' ? cntPendCour.count : 0,
          infoRequiredCouriers:
            typeof cntInfoCour.count === 'number' && cntInfoCour.count > 0
              ? cntInfoCour.count
              : fallbackInfoReq,
          approvedCouriers: typeof cntAppCour.count === 'number' ? cntAppCour.count : 0,
          suspendedCouriers: typeof cntSuspCour.count === 'number' ? cntSuspCour.count : 0,
          rejectedCouriers: typeof cntRejCour.count === 'number' ? cntRejCour.count : 0,
          onlineCouriers: typeof cntOnlineCour.count === 'number' ? cntOnlineCour.count : 0,
          totalOrders: typeof cntOrders.count === 'number' ? cntOrders.count : (oRes.data || []).length,
          pendingOrders: typeof cntPendOrd.count === 'number' ? cntPendOrd.count : 0,
          inProgressOrders: typeof cntInProgOrd.count === 'number' ? cntInProgOrd.count : 0,
          completedOrders: typeof cntDoneOrd.count === 'number' ? cntDoneOrd.count : 0,
          cancelledOrders: typeof cntCancelOrd.count === 'number' ? cntCancelOrd.count : 0,
        },
        capacity: {
          maxClients: PLATFORM_MAX_CLIENTS_CAPACITY,
          maxCouriers: PLATFORM_MAX_COURIERS_CAPACITY,
        },
      });
      return;
    }

    if (u.role === 'livreur') {
      const { data: myCourier } = await supabaseAdmin
        .from('couriers')
        .select('*')
        .eq('user_id', u.id)
        .maybeSingle();

      let courierOrders: any[] = [];
      let courierPayments: any[] = [];
      let myLiveLocations: any[] = [];
      if (myCourier) {
        try {
          const { data: selfLive } = await supabaseAdmin
            .from('courier_live_locations')
            .select('courier_id, lat, lng, heading, speed_kmh, accuracy_meters, is_background, recorded_at, updated_at')
            .eq('courier_id', myCourier.id)
            .maybeSingle();
          if (selfLive && isValidCoordinatePair(selfLive.lat, selfLive.lng)) {
            myLiveLocations = [selfLive];
            serverCourierLocationStore.set(String(myCourier.id), {
              lat: Number(selfLive.lat),
              lng: Number(selfLive.lng),
              heading: typeof selfLive.heading === 'number' ? selfLive.heading : undefined,
              speedKmh: typeof selfLive.speed_kmh === 'number' ? selfLive.speed_kmh : undefined,
              accuracyMeters: typeof selfLive.accuracy_meters === 'number' ? selfLive.accuracy_meters : undefined,
              isBackground: Boolean(selfLive.is_background),
              recordedAt: selfLive.recorded_at || selfLive.updated_at,
              updated_at: selfLive.updated_at || new Date().toISOString(),
            });
          }
        } catch {
          // Optional table until migration 12 is applied
        }

        const isApproved = myCourier.status === 'approuve' && myCourier.is_active !== false;
        const { data: assignedOrders } = await supabaseAdmin
          .from('orders')
          .select('*')
          .eq('courier_id', myCourier.id)
          .order('created_at', { ascending: false });

        let availableOrders: any[] = [];
        if (isApproved) {
          const { data: avail } = await supabaseAdmin
            .from('orders')
            .select('*')
            .is('courier_id', null)
            .in('status', ['en_attente', 'confirmee'])
            .order('created_at', { ascending: false });
          availableOrders = avail || [];
        }

        const combined = [...(assignedOrders || []), ...availableOrders];
        const seen = new Set<string>();
        courierOrders = combined
          .filter((o) => {
            if (seen.has(o.id)) return false;
            seen.add(o.id);
            return true;
          })
          .map((o) => stripOrderSecretsForCourier(o));

        const { data: pays } = await supabaseAdmin
          .from('payments')
          .select('*')
          .eq('collected_by_courier_id', myCourier.id)
          .order('created_at', { ascending: false });
        courierPayments = pays || [];
      }

      const { data: myNotifs } = await supabaseAdmin
        .from('notifications')
        .select('*')
        .eq('user_id', u.id)
        .order('created_at', { ascending: false })
        .limit(100);

      const courierOrderItemsMap = new Map<string, OrderItemRecord[]>();
      let myRefusals: OrderMissionRefusal[] = [];
      if (ctx.migration15Ready && courierOrders.length > 0) {
        try {
          const cOrderIds = courierOrders.map((o: any) => o.id);
          const [itRes, rRes] = await Promise.all([
            supabaseAdmin.from('order_items').select('*').in('order_id', cOrderIds).order('created_at', { ascending: true }),
            myCourier
              ? supabaseAdmin.from('order_mission_refusals').select('*').eq('courier_id', myCourier.id)
              : Promise.resolve({ data: [] }),
          ]);
          if (Array.isArray(itRes.data)) {
            for (const it of itRes.data as OrderItemRecord[]) {
              const list = courierOrderItemsMap.get(it.order_id) || [];
              list.push(it);
              courierOrderItemsMap.set(it.order_id, list);
            }
          }
          if (Array.isArray(rRes.data)) {
            myRefusals = rRes.data as OrderMissionRefusal[];
          }
        } catch {
          // ignore optional tables
        }
      }

      res.status(200).json({
        success: true,
        source: 'supabase',
        clients: [],
        couriers: myCourier ? [enrichCourierWithGeo(myCourier)] : [],
        orders: courierOrders.map((o: any) => ({
          ...enrichOrderWithGeo(o),
          items: courierOrderItemsMap.get(o.id) || serverOrderItems.get(o.id) || [],
        })),
        liveLocations: myLiveLocations,
        payments: courierPayments,
        expenses: [],
        notifications: myNotifs || [],
        auditLogs: [],
        pricingRule: pricingRow || null,
        pricingConfigured: ctx.pricingConfigured,
        itemCategories: ctx.categories,
        prohibitedItems: ctx.prohibitedItems,
        deliverySlots: ctx.slots,
        courierAvailabilityWindows: myCourier
          ? ctx.courierWindows.filter((w) => w.courier_id === myCourier.id)
          : [],
        orderRefusals: myRefusals,
        immediateAvailableCouriersCount,
        migration15Ready: ctx.migration15Ready,
      });
      return;
    }

    // Client : strictement ses propres données uniquement
    const [myClientRes, myOrdersRes, myAddrRes, myNotifsRes] = await Promise.all([
      supabaseAdmin.from('clients').select('*').eq('user_id', u.id),
      supabaseAdmin.from('orders').select('*').eq('user_id', u.id).order('created_at', { ascending: false }),
      supabaseAdmin.from('addresses').select('*').eq('user_id', u.id).order('created_at', { ascending: false }),
      supabaseAdmin.from('notifications').select('*').eq('user_id', u.id).order('created_at', { ascending: false }).limit(100),
    ]);

    const myOrdersList = myOrdersRes.data || [];
    const activeAssignedCourierIds = Array.from(
      new Set(
        myOrdersList
          .filter((o: any) =>
            o.courier_id &&
            ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(String(o.status || ''))
          )
          .map((o: any) => String(o.courier_id))
      )
    );

    let clientLiveLocations: any[] = [];
    if (activeAssignedCourierIds.length > 0) {
      try {
        const { data: cLive } = await supabaseAdmin
          .from('courier_live_locations')
          .select('courier_id, lat, lng, heading, speed_kmh, accuracy_meters, is_background, recorded_at, updated_at')
          .in('courier_id', activeAssignedCourierIds);
        if (Array.isArray(cLive)) {
          clientLiveLocations = cLive;
          for (const loc of cLive) {
            if (loc?.courier_id && isValidCoordinatePair(loc.lat, loc.lng)) {
              serverCourierLocationStore.set(String(loc.courier_id), {
                lat: Number(loc.lat),
                lng: Number(loc.lng),
                heading: typeof loc.heading === 'number' ? loc.heading : undefined,
                speedKmh: typeof loc.speed_kmh === 'number' ? loc.speed_kmh : undefined,
                accuracyMeters: typeof loc.accuracy_meters === 'number' ? loc.accuracy_meters : undefined,
                isBackground: Boolean(loc.is_background),
                recordedAt: loc.recorded_at || loc.updated_at,
                updated_at: loc.updated_at || new Date().toISOString(),
              });
            }
          }
        }
      } catch {
        // Optional table until migration 12 is applied
      }
      // Fallback: check couriers table for active assigned courier if live table empty
      if (clientLiveLocations.length === 0) {
        try {
          const { data: fallbackCours } = await supabaseAdmin
            .from('couriers')
            .select('id, current_lat, current_lng, last_location_at')
            .in('id', activeAssignedCourierIds);
          for (const fc of fallbackCours || []) {
            if (fc?.id && isValidCoordinatePair(fc.current_lat, fc.current_lng)) {
              serverCourierLocationStore.set(String(fc.id), {
                lat: Number(fc.current_lat),
                lng: Number(fc.current_lng),
                updated_at: fc.last_location_at || new Date().toISOString(),
              });
            }
          }
        } catch {
          // ignore
        }
      }
    }

    const myOrderIds = myOrdersList.map((o: any) => o.id);
    let myPayments: any[] = [];
    if (myOrderIds.length > 0) {
      const { data: pays } = await supabaseAdmin.from('payments').select('*').in('order_id', myOrderIds);
      myPayments = pays || [];
    }

    const myOrderItemsMap = new Map<string, OrderItemRecord[]>();
    if (ctx.migration15Ready && myOrderIds.length > 0) {
      try {
        const { data: itemRows } = await supabaseAdmin
          .from('order_items')
          .select('*')
          .in('order_id', myOrderIds)
          .order('created_at', { ascending: true });
        if (Array.isArray(itemRows)) {
          for (const it of itemRows as OrderItemRecord[]) {
            const list = myOrderItemsMap.get(it.order_id) || [];
            list.push(it);
            myOrderItemsMap.set(it.order_id, list);
          }
        }
      } catch {
        // ignore optional table
      }
    }

    res.status(200).json({
      success: true,
      source: 'supabase',
      clients: myClientRes.data || [],
      couriers: [],
      savedAddresses: myAddrRes.data || [],
      orders: myOrdersList.map((o: any) => ({
        ...enrichOrderWithGeo(o),
        items: myOrderItemsMap.get(o.id) || serverOrderItems.get(o.id) || [],
      })),
      liveLocations: clientLiveLocations,
      payments: myPayments,
      expenses: [],
      notifications: myNotifsRes.data || [],
      auditLogs: [],
      pricingRule: pricingRow || null,
      pricingConfigured: ctx.pricingConfigured,
      itemCategories: ctx.categories,
      prohibitedItems: ctx.prohibitedItems,
      deliverySlots: ctx.slots,
      courierAvailabilityWindows: [],
      orderRefusals: [],
      immediateAvailableCouriersCount,
      migration15Ready: ctx.migration15Ready,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: 'Erreur lors du chargement sécurisé des données.' });
  }
});

// Admin-controlled courier validation (JWT + rôle DB strictement vérifié côté serveur)
app.post('/api/auth/courier-status', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({
      success: false,
      error: authCheck.error || 'Authentification administrateur requise.',
    });
    return;
  }

  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({
      success: false,
      error: 'Accès refusé : seul un administrateur peut modifier le statut d’un livreur.',
    });
    return;
  }

  const { courierId, status: rawStatus, reason, commissionRatePercent } = req.body;

  const statusMap: Record<string, 'approuve' | 'rejete' | 'suspendu' | 'info_requise' | 'en_attente'> = {
    approuve: 'approuve',
    approved: 'approuve',
    rejete: 'rejete',
    rejected: 'rejete',
    suspendu: 'suspendu',
    suspended: 'suspendu',
    info_requise: 'info_requise',
    information_required: 'info_requise',
    en_attente: 'en_attente',
    pending: 'en_attente',
  };
  const status = typeof rawStatus === 'string' ? statusMap[rawStatus] : undefined;

  if (!courierId || !status) {
    res.status(400).json({ success: false, error: 'courierId et statut valide requis.' });
    return;
  }

  if (status === 'info_requise' && (!reason || !String(reason).trim())) {
    res.status(400).json({
      success: false,
      error: 'Veuillez préciser les informations complémentaires manquantes.',
    });
    return;
  }

  const parsedCommission =
    typeof commissionRatePercent === 'number' &&
    Number.isFinite(commissionRatePercent) &&
    commissionRatePercent >= 50 &&
    commissionRatePercent <= 95
      ? Math.round(commissionRatePercent)
      : undefined;

  const now = new Date().toISOString();
  const safeReason = reason ? sanitizeText(reason, 300) : undefined;
  let updatedCourier: any = null;

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const updatePayload: Record<string, any> = {
      status,
      is_active: status === 'approuve',
    };
    if (status === 'approuve') {
      updatePayload.approved_at = now;
      updatePayload.approved_by = authCheck.user.id;
      updatePayload.rejection_reason = null;
      if (parsedCommission !== undefined) {
        updatePayload.commission_rate_percent = parsedCommission;
      }
    } else {
      updatePayload.is_online = false;
      if (safeReason) {
        updatePayload.rejection_reason = safeReason;
      }
    }

    let { data, error } = await supabaseAdmin
      .from('couriers')
      .update(updatePayload)
      .eq('id', courierId)
      .select()
      .maybeSingle();

    // Compatibilité si la contrainte CHECK n'inclut pas encore 'info_requise' avant exécution de 03_bko_admin_center.sql
    if (error && status === 'info_requise' && error.code === '23514') {
      const fallbackRes = await supabaseAdmin
        .from('couriers')
        .update({
          status: 'en_attente',
          is_active: false,
          is_online: false,
          rejection_reason: `[INFOS REQUISES] ${safeReason || ''}`.trim(),
        })
        .eq('id', courierId)
        .select()
        .maybeSingle();
      data = fallbackRes.data;
      error = fallbackRes.error;
    }

    if (error || !data) {
      res.status(error ? 500 : 404).json({
        success: false,
        error: error ? 'Erreur lors de la mise à jour du statut livreur.' : 'Dossier livreur introuvable.',
      });
      return;
    }
    updatedCourier = data;

    // Synchroniser public.profiles pour garantir que le candidat accepté possède bien le rôle 'livreur' actif
    if (status === 'approuve' && data.user_id) {
      const { data: targetProf } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', data.user_id)
        .maybeSingle();

      if (targetProf && !['admin', 'gestionnaire', 'comptable'].includes(targetProf.role)) {
        await supabaseAdmin
          .from('profiles')
          .update({ role: 'livreur', is_active: true, updated_at: now })
          .eq('id', data.user_id);
      }
    }

    if (data.user_id) {
      const notifTitle =
        status === 'approuve'
          ? 'Compte livreur validé !'
          : status === 'info_requise'
          ? 'Informations complémentaires requises'
          : status === 'rejete'
          ? 'Candidature livreur refusée'
          : 'Statut dossier livreur mis à jour';
      const notifMessage =
        status === 'approuve'
          ? `Félicitations ${data.full_name}, votre dossier a été approuvé par l'administration. Vous pouvez désormais accepter des missions.`
          : status === 'info_requise'
          ? `L'administration demande des informations complémentaires : ${safeReason}`
          : `Statut : ${status}${safeReason ? ` (${safeReason})` : ''}`;

      await supabaseAdmin.from('notifications').insert([
        {
          user_id: data.user_id,
          type: status === 'approuve' ? 'livreur_valide' : 'alerte_admin',
          title: notifTitle,
          message: notifMessage,
        },
      ]);
    }

    await supabaseAdmin.from('audit_logs').insert([
      {
        user_id: authCheck.user.id,
        user_email: authCheck.user.email,
        user_role: authCheck.user.role,
        action: `COURIER_${status.toUpperCase()}`,
        entity_type: 'courier',
        entity_id: courierId,
        details: `Statut livreur ${data.full_name} modifié vers ${status}${safeReason ? ` (${safeReason})` : ''}`,
      },
    ]);
  } else {
    const courier = serverCouriers.get(courierId);
    if (!courier) {
      res.status(404).json({ success: false, error: 'Dossier livreur introuvable sur le serveur.' });
      return;
    }
    courier.status = status;
    courier.is_active = status === 'approuve';
    if (status === 'approuve') {
      courier.approved_at = now;
      courier.rejection_reason = undefined;
      if (parsedCommission !== undefined) {
        courier.commission_rate_percent = parsedCommission;
      }
    } else {
      courier.is_online = false;
      if (safeReason) {
        courier.rejection_reason = safeReason;
      }
    }
    updatedCourier = courier;
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: authCheck.user.role,
    action: `COURIER_${status.toUpperCase()}`,
    entity_type: 'courier',
    entity_id: courierId,
    details: `Statut livreur ${updatedCourier?.full_name || courierId} modifié vers ${status}`,
  });

  if (updatedCourier?.phone) {
    const smsText =
      status === 'approuve'
        ? `BKO-Livraison : Felicitations ${updatedCourier.full_name}, votre compte livreur est valide. Vous pouvez accepter des missions.`
        : status === 'info_requise'
        ? `BKO-Livraison : Votre dossier livreur requiert des informations complementaires. Consultez votre espace livreur.`
        : status === 'rejete' || status === 'suspendu'
        ? `BKO-Livraison : Statut de votre dossier livreur mis a jour (${status}). Consultez votre espace livreur.`
        : '';
    if (smsText) {
      void sendAndLogTransactionalZomloaSms({
        phone: updatedCourier.phone,
        message: smsText,
        category: 'courier_validation',
        userId: updatedCourier.user_id || null,
      });
    }
  }

  res.status(200).json({ success: true, courier: updatedCourier });
});

// URL signée temporaire (120s) pour permettre à l'admin d'inspecter les pièces justificatives d'un candidat
app.post('/api/admin/courier-document-url', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé à l’administrateur.' });
    return;
  }

  const { courierId, docType } = req.body || {};
  if (!courierId || !['id_document', 'driver_license', 'profile_photo'].includes(docType)) {
    res.status(400).json({ success: false, error: 'Paramètres invalides.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: courier } = await supabaseAdmin
      .from('couriers')
      .select('id, id_document_url, driver_license_url, profile_photo_url')
      .eq('id', courierId)
      .maybeSingle();

    if (!courier) {
      res.status(404).json({ success: false, error: 'Candidat introuvable.' });
      return;
    }

    const rawPath =
      docType === 'id_document'
        ? courier.id_document_url
        : docType === 'driver_license'
        ? courier.driver_license_url
        : courier.profile_photo_url;

    if (!rawPath || typeof rawPath !== 'string') {
      res.status(404).json({ success: false, error: 'Document non fourni par le candidat.' });
      return;
    }

    if (rawPath.startsWith('data:image/')) {
      res.status(200).json({ success: true, url: rawPath, isInline: true });
      return;
    }

    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from('courier-documents')
      .createSignedUrl(rawPath, 120);

    if (signErr || !signed?.signedUrl) {
      res.status(404).json({
        success: false,
        error: 'Fichier non stocké dans le bucket privé (nom de fichier uniquement : ' + rawPath + ').',
      });
      return;
    }

    res.status(200).json({ success: true, url: signed.signedUrl, isInline: false });
    return;
  }

  const localCourier = serverCouriers.get(courierId);
  if (!localCourier) {
    res.status(404).json({ success: false, error: 'Candidat introuvable.' });
    return;
  }
  const inlineUrl = docType === 'profile_photo' ? localCourier.profile_photo_url : undefined;
  if (inlineUrl && inlineUrl.startsWith('data:image/')) {
    res.status(200).json({ success: true, url: inlineUrl, isInline: true });
    return;
  }
  res.status(404).json({ success: false, error: 'Aperçu fichier non disponible en mode local sans Storage.' });
});

app.post('/api/courier/presence', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur') {
    res.status(403).json({ success: false, error: 'Réservé aux livreurs.' });
    return;
  }

  const isOnline = Boolean(req.body?.isOnline);
  const now = new Date().toISOString();

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { error: presErr } = await supabaseAdmin
      .from('couriers')
      .update({ is_online: isOnline, last_seen_at: now })
      .eq('user_id', authCheck.user.id);
    if (presErr) {
      res.status(500).json({ success: false, error: 'Impossible de mettre à jour la disponibilité livreur.' });
      return;
    }
  } else {
    for (const c of serverCouriers.values()) {
      if (c.user_id === authCheck.user.id) {
        c.is_online = isOnline;
      }
    }
  }

  res.status(200).json({ success: true, is_online: isOnline, last_seen_at: now });
});

app.post('/api/courier/location', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur') {
    res.status(403).json({ success: false, error: 'Mise à jour GPS réservée aux livreurs.' });
    return;
  }

  let resolvedCourierId = authCheck.user.courierId || '';
  let resolvedCourierStatus = authCheck.user.courierStatus || '';
  let resolvedActiveOrderId: string | null = null;
  let courierIsActive = true;

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { data: courierRow } = await supabaseAdmin
        .from('couriers')
        .select('id, status, is_active')
        .eq('user_id', authCheck.user.id)
        .maybeSingle();
      if (courierRow) {
        resolvedCourierId = courierRow.id;
        resolvedCourierStatus = courierRow.status;
        courierIsActive = courierRow.is_active !== false;
        const { data: activeOrd } = await supabaseAdmin
          .from('orders')
          .select('id')
          .eq('courier_id', courierRow.id)
          .in('status', ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'])
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        resolvedActiveOrderId = activeOrd?.id || null;
      }
    } catch {
      // ignore transient Supabase check failure
    }
  } else {
    for (const c of serverCouriers.values()) {
      if (c.user_id === authCheck.user.id || (resolvedCourierId && c.id === resolvedCourierId)) {
        resolvedCourierId = c.id;
        resolvedCourierStatus = c.status;
        courierIsActive = c.is_active !== false;
        break;
      }
    }
    for (const o of serverOrders.values()) {
      if (
        o.courier_id === resolvedCourierId &&
        ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
      ) {
        resolvedActiveOrderId = o.id;
        break;
      }
    }
  }

  if (resolvedCourierStatus && (resolvedCourierStatus !== 'approuve' || !courierIsActive)) {
    res.status(403).json({
      success: false,
      error_code: 'COURIER_NOT_APPROVED',
      error: 'Seul un livreur approuvé et actif peut émettre sa position GPS.',
    });
    return;
  }

  const prevSample =
    (resolvedCourierId ? serverCourierLocationStore.get(resolvedCourierId) : undefined) ||
    serverCourierLocationStore.get(authCheck.user.id);

  const validation = validateTelemetrySample(
    {
      lat: Number(req.body?.lat),
      lng: Number(req.body?.lng),
      heading: req.body?.heading,
      speedKmh: req.body?.speedKmh,
      accuracyMeters: req.body?.accuracyMeters,
      recordedAt: req.body?.recordedAt,
      isBackground: req.body?.isBackground,
    },
    prevSample
      ? {
          lat: prevSample.lat,
          lng: prevSample.lng,
          recordedAt: prevSample.recordedAt || prevSample.updated_at,
          accuracyMeters: prevSample.accuracyMeters,
        }
      : null
  );

  if (!validation.valid || !validation.sanitized) {
    const code = validation.reason || 'INVALID_TELEMETRY';
    res.status(400).json({
      success: false,
      error_code: code,
      error:
        code === 'OUT_OF_SERVICE_BOUNDS'
          ? 'Coordonnées GPS hors zone de service Mali.'
          : code === 'IMPLAUSIBLE_TELEPORT'
          ? 'Déplacement GPS incohérent rejeté (anti-spoofing).'
          : 'Télémétrie GPS livreur invalide.',
    });
    return;
  }

  const s = validation.sanitized;
  const now = new Date().toISOString();
  const payload = {
    lat: s.lat,
    lng: s.lng,
    heading: s.heading,
    speedKmh: s.speedKmh,
    accuracyMeters: s.accuracyMeters,
    isBackground: s.isBackground,
    recordedAt: s.recordedAt,
    updated_at: now,
  };

  serverCourierLocationStore.set(authCheck.user.id, payload);
  if (resolvedCourierId) {
    serverCourierLocationStore.set(resolvedCourierId, payload);
  }

  for (const c of serverCouriers.values()) {
    if (c.user_id === authCheck.user.id || (resolvedCourierId && c.id === resolvedCourierId)) {
      serverCourierLocationStore.set(c.id, payload);
      c.current_lat = s.lat;
      c.current_lng = s.lng;
      c.last_location_at = now;
    }
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() && resolvedCourierId) {
    try {
      const supabaseAdmin = createAdminClient();
      const { error: liveErr } = await supabaseAdmin.from('courier_live_locations').upsert(
        {
          courier_id: resolvedCourierId,
          lat: s.lat,
          lng: s.lng,
          heading: s.heading ?? null,
          speed_kmh: s.speedKmh ?? null,
          accuracy_meters: s.accuracyMeters ?? null,
          is_background: s.isBackground,
          recorded_at: s.recordedAt,
          updated_at: now,
        } as any,
        { onConflict: 'courier_id' }
      );
      if (!liveErr) {
        await supabaseAdmin
          .from('courier_location_history')
          .insert({
            courier_id: resolvedCourierId,
            order_id: resolvedActiveOrderId,
            lat: s.lat,
            lng: s.lng,
            heading: s.heading ?? null,
            speed_kmh: s.speedKmh ?? null,
            accuracy_meters: s.accuracyMeters ?? null,
            is_background: s.isBackground,
            recorded_at: s.recordedAt,
          } as any)
          .then(() => {}, () => {});
      }

      await supabaseAdmin
        .from('couriers')
        .update({ current_lat: s.lat, current_lng: s.lng, last_location_at: now } as any)
        .eq('id', resolvedCourierId)
        .then(() => {}, () => {});
    } catch {
      // ignore transient Supabase check failure
    }
  }

  res.status(200).json({
    success: true,
    courierId: resolvedCourierId || undefined,
    lat: s.lat,
    lng: s.lng,
    heading: s.heading,
    speedKmh: s.speedKmh,
    accuracyMeters: s.accuracyMeters,
    recordedAt: s.recordedAt,
    updated_at: now,
  });
});

app.post('/api/courier/location/batch', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur') {
    res.status(403).json({ success: false, error: 'Synchronisation GPS réservée aux livreurs.' });
    return;
  }

  const rawPoints = Array.isArray(req.body?.points) ? req.body.points : [];
  if (rawPoints.length === 0 || rawPoints.length > 100) {
    res.status(400).json({ success: false, error: 'Lot GPS invalide (1 à 100 points requis).' });
    return;
  }

  let resolvedCourierId = authCheck.user.courierId || '';
  let resolvedCourierStatus = authCheck.user.courierStatus || '';
  let courierIsActive = true;

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { data: courierRow } = await supabaseAdmin
        .from('couriers')
        .select('id, status, is_active')
        .eq('user_id', authCheck.user.id)
        .maybeSingle();
      if (courierRow) {
        resolvedCourierId = courierRow.id;
        resolvedCourierStatus = courierRow.status;
        courierIsActive = courierRow.is_active !== false;
      }
    } catch {
      // ignore
    }
  } else {
    for (const c of serverCouriers.values()) {
      if (c.user_id === authCheck.user.id || (resolvedCourierId && c.id === resolvedCourierId)) {
        resolvedCourierId = c.id;
        resolvedCourierStatus = c.status;
        courierIsActive = c.is_active !== false;
        break;
      }
    }
  }

  if (resolvedCourierStatus && (resolvedCourierStatus !== 'approuve' || !courierIsActive)) {
    res.status(403).json({
      success: false,
      error_code: 'COURIER_NOT_APPROVED',
      error: 'Seul un livreur approuvé et actif peut synchroniser des positions GPS.',
    });
    return;
  }

  const sortedPoints = [...rawPoints].sort((a, b) => {
    const ta = Date.parse(String(a?.recordedAt || 0)) || 0;
    const tb = Date.parse(String(b?.recordedAt || 0)) || 0;
    return ta - tb;
  });

  let prev =
    (resolvedCourierId ? serverCourierLocationStore.get(resolvedCourierId) : undefined) ||
    serverCourierLocationStore.get(authCheck.user.id);
  const accepted: Array<NonNullable<ReturnType<typeof validateTelemetrySample>['sanitized']>> = [];

  for (const pt of sortedPoints) {
    const check = validateTelemetrySample(
      {
        lat: Number(pt?.lat),
        lng: Number(pt?.lng),
        heading: pt?.heading,
        speedKmh: pt?.speedKmh,
        accuracyMeters: pt?.accuracyMeters,
        recordedAt: pt?.recordedAt,
        isBackground: pt?.isBackground,
      },
      prev
        ? {
            lat: prev.lat,
            lng: prev.lng,
            recordedAt: prev.recordedAt || prev.updated_at,
            accuracyMeters: prev.accuracyMeters,
          }
        : null
    );
    if (check.valid && check.sanitized) {
      accepted.push(check.sanitized);
      prev = {
        lat: check.sanitized.lat,
        lng: check.sanitized.lng,
        heading: check.sanitized.heading,
        speedKmh: check.sanitized.speedKmh,
        accuracyMeters: check.sanitized.accuracyMeters,
        isBackground: check.sanitized.isBackground,
        recordedAt: check.sanitized.recordedAt,
        updated_at: new Date().toISOString(),
      };
    }
  }

  if (accepted.length === 0) {
    res.status(400).json({ success: false, error: 'Aucun point GPS valide dans le lot.' });
    return;
  }

  const latest = accepted[accepted.length - 1];
  const now = new Date().toISOString();
  const latestPayload = {
    lat: latest.lat,
    lng: latest.lng,
    heading: latest.heading,
    speedKmh: latest.speedKmh,
    accuracyMeters: latest.accuracyMeters,
    isBackground: latest.isBackground,
    recordedAt: latest.recordedAt,
    updated_at: now,
  };

  serverCourierLocationStore.set(authCheck.user.id, latestPayload);
  if (resolvedCourierId) serverCourierLocationStore.set(resolvedCourierId, latestPayload);

  for (const c of serverCouriers.values()) {
    if (c.user_id === authCheck.user.id || (resolvedCourierId && c.id === resolvedCourierId)) {
      serverCourierLocationStore.set(c.id, latestPayload);
      c.current_lat = latest.lat;
      c.current_lng = latest.lng;
      c.last_location_at = now;
    }
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() && resolvedCourierId) {
    try {
      const supabaseAdmin = createAdminClient();
      await supabaseAdmin.from('courier_live_locations').upsert(
        {
          courier_id: resolvedCourierId,
          lat: latest.lat,
          lng: latest.lng,
          heading: latest.heading ?? null,
          speed_kmh: latest.speedKmh ?? null,
          accuracy_meters: latest.accuracyMeters ?? null,
          is_background: latest.isBackground,
          recorded_at: latest.recordedAt,
          updated_at: now,
        } as any,
        { onConflict: 'courier_id' }
      );
      await supabaseAdmin.from('courier_location_history').insert(
        accepted.map((a) => ({
          courier_id: resolvedCourierId,
          lat: a.lat,
          lng: a.lng,
          heading: a.heading ?? null,
          speed_kmh: a.speedKmh ?? null,
          accuracy_meters: a.accuracyMeters ?? null,
          is_background: a.isBackground,
          recorded_at: a.recordedAt,
        })) as any
      );
    } catch {
      // Optional table until migration 12 is executed
    }
  }

  res.status(200).json({
    success: true,
    acceptedCount: accepted.length,
    rejectedCount: sortedPoints.length - accepted.length,
    latest: latestPayload,
  });
});

// -----------------------------------------------------------------------------
// 3b. UPLOAD PHOTOS COLIS PRIVÉES, CATALOGUE, SÉCURITÉ, TARIFICATION & PLANIFICATION
// -----------------------------------------------------------------------------
app.post('/api/orders/upload-photo', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['client', 'admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Action réservée aux clients ou administrateurs.' });
    return;
  }

  const parsed = validateOrderItemPhotoPayload(String(req.body?.dataUrl || ''));
  if (!parsed.ok || !parsed.buffer || !parsed.mimeType || !parsed.extension) {
    res.status(400).json({ success: false, error: parsed.error || 'Image invalide.' });
    return;
  }

  const safeFolder = authCheck.user.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${parsed.extension}`;
  const storagePath = `${safeFolder}/${fileName}`;

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    await ensureOrderPhotosBucket();
    const supabaseAdmin = createAdminClient();
    const { error: uploadErr } = await supabaseAdmin.storage
      .from('order-photos')
      .upload(storagePath, parsed.buffer, {
        contentType: parsed.mimeType,
        upsert: false,
      });

    if (uploadErr) {
      res.status(500).json({ success: false, error: 'Impossible de téléverser la photo dans le stockage sécurisé.' });
      return;
    }

    const { data: signed } = await supabaseAdmin.storage
      .from('order-photos')
      .createSignedUrl(storagePath, 3600);

    res.status(201).json({
      success: true,
      path: storagePath,
      signedUrl: signed?.signedUrl || null,
    });
    return;
  }

  const dataUrl = `data:${parsed.mimeType};base64,${parsed.buffer.toString('base64')}`;
  serverLocalOrderPhotos.set(storagePath, {
    mimeType: parsed.mimeType,
    dataUrl,
    ownerId: authCheck.user.id,
  });

  res.status(201).json({
    success: true,
    path: storagePath,
    signedUrl: dataUrl,
  });
});

app.post('/api/orders/photo-urls', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const orderId = sanitizeText(req.body?.orderId, 80);
  const paths = Array.isArray(req.body?.paths)
    ? req.body.paths.map((p: unknown) => String(p || '').trim()).filter((p: string) => isSafeOrderPhotoPath(p)).slice(0, 20)
    : [];

  if (!orderId || paths.length === 0) {
    res.status(400).json({ success: false, error: 'orderId et chemins photo valides requis.' });
    return;
  }

  const isStaff = ['admin', 'gestionnaire', 'comptable'].includes(authCheck.user.role);
  let authorized = isStaff;

  if (!authorized) {
    if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
      const supabaseAdmin = createAdminClient();
      const { data: ord } = await supabaseAdmin
        .from('orders')
        .select('id, user_id, courier_id, status')
        .eq('id', orderId)
        .maybeSingle();

      if (ord) {
        if (ord.user_id === authCheck.user.id) {
          authorized = true;
        } else if (authCheck.user.role === 'livreur' && authCheck.user.courierId) {
          const { data: cour } = await supabaseAdmin
            .from('couriers')
            .select('status, is_active')
            .eq('id', authCheck.user.courierId)
            .maybeSingle();
          const isApproved = cour?.status === 'approuve' && cour?.is_active !== false;
          if (
            isApproved &&
            (ord.courier_id === authCheck.user.courierId ||
              (!ord.courier_id && ['en_attente', 'confirmee'].includes(String(ord.status))))
          ) {
            authorized = true;
          }
        }
      }
    } else {
      const ord = serverOrders.get(orderId);
      if (ord) {
        if (ord.user_id === authCheck.user.id) {
          authorized = true;
        } else if (authCheck.user.role === 'livreur' && authCheck.user.courierId) {
          const cour = serverCouriers.get(authCheck.user.courierId);
          const isApproved = cour?.status === 'approuve' && cour?.is_active !== false;
          if (
            isApproved &&
            (ord.courier_id === authCheck.user.courierId ||
              (!ord.courier_id && ['en_attente', 'confirmee'].includes(ord.status)))
          ) {
            authorized = true;
          }
        }
      }
    }
  }

  if (!authorized) {
    res.status(403).json({ success: false, error: 'Accès non autorisé aux photos de cette commande.' });
    return;
  }

  const urls: Record<string, string> = {};
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    await Promise.all(
      paths.map(async (p: string) => {
        const { data } = await supabaseAdmin.storage.from('order-photos').createSignedUrl(p, 3600);
        if (data?.signedUrl) {
          urls[p] = data.signedUrl;
        }
      })
    );
  } else {
    for (const p of paths) {
      const localPhoto = serverLocalOrderPhotos.get(p);
      if (localPhoto?.dataUrl) {
        urls[p] = localPhoto.dataUrl;
      }
    }
  }

  res.status(200).json({ success: true, urls });
});

app.get('/api/scheduling/availability', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const source = authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const ctx = await loadCatalogAndSchedulingContext(source);
  const maliNow = getMaliNowParts();
  const dateFilter = sanitizeText(String(req.query.date || ''), 16);
  const filteredSlots = dateFilter
    ? ctx.slots.filter((s) => s.slot_date === dateFilter)
    : ctx.slots.filter((s) => s.slot_date >= maliNow.dateIso);

  res.status(200).json({
    success: true,
    timezone: 'Africa/Bamako',
    maliTodayDate: maliNow.dateIso,
    maliNowTime: maliNow.timeHHMM,
    immediateAvailableCouriersCount: countImmediateOnlineCouriers(ctx.couriers),
    slots: filteredSlots,
  });
});

app.post('/api/courier/availability', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['livreur', 'admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Action réservée aux livreurs ou administrateurs.' });
    return;
  }

  const targetCourierId =
    authCheck.user.role === 'livreur' ? authCheck.user.courierId : sanitizeText(req.body?.courierId, 80);
  if (!targetCourierId) {
    res.status(400).json({ success: false, error: 'Dossier livreur requis.' });
    return;
  }

  const slotDate = sanitizeText(req.body?.slot_date, 16);
  const startTime = normalizeHHMM(String(req.body?.start_time || ''));
  const endTime = normalizeHHMM(String(req.body?.end_time || ''));
  const isAvailable = req.body?.is_available !== false;
  const notes = sanitizeText(req.body?.notes, 200);

  const bounds = parseMaliSlotBoundsUtc(slotDate, startTime, endTime);
  if (!bounds.valid || !bounds.startAtUtc || !bounds.endAtUtc) {
    res.status(400).json({ success: false, error: bounds.error || 'Créneau horaire invalide.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const row: CourierAvailabilityWindow = {
    id: sanitizeText(req.body?.id, 80) || crypto.randomUUID(),
    courier_id: targetCourierId,
    slot_date: slotDate,
    start_time: startTime,
    end_time: endTime,
    start_at_utc: bounds.startAtUtc,
    end_at_utc: bounds.endAtUtc,
    is_available: isAvailable,
    notes: notes || undefined,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    if (authCheck.user.role === 'livreur') {
      const { data: cour } = await supabaseAdmin
        .from('couriers')
        .select('status, is_active')
        .eq('id', targetCourierId)
        .maybeSingle();
      if (!cour || cour.status !== 'approuve' || cour.is_active === false) {
        res.status(403).json({
          success: false,
          error: 'Seul un livreur approuvé par l’administration peut déclarer des disponibilités.',
        });
        return;
      }
    }
    const { data: saved, error } = await supabaseAdmin
      .from('courier_availability_windows')
      .upsert(
        {
          courier_id: row.courier_id,
          slot_date: row.slot_date,
          start_time: row.start_time,
          end_time: row.end_time,
          start_at_utc: row.start_at_utc,
          end_at_utc: row.end_at_utc,
          is_available: row.is_available,
          notes: row.notes || null,
          updated_at: nowIso,
        },
        { onConflict: 'courier_id,slot_date,start_time,end_time' }
      )
      .select()
      .maybeSingle();

    if (error) {
      res.status(500).json({ success: false, error: 'Impossible d’enregistrer votre disponibilité.' });
      return;
    }
    res.status(200).json({ success: true, window: saved || row });
    return;
  }

  const localCourier = serverCouriers.get(targetCourierId);
  if (authCheck.user.role === 'livreur' && (!localCourier || localCourier.status !== 'approuve')) {
    res.status(403).json({
      success: false,
      error: 'Seul un livreur approuvé par l’administration peut déclarer des disponibilités.',
    });
    return;
  }

  const key = `${row.courier_id}:${row.slot_date}:${row.start_time}:${row.end_time}`;
  const existing = Array.from(serverCourierAvailabilityWindows.values()).find(
    (w) => `${w.courier_id}:${w.slot_date}:${w.start_time}:${w.end_time}` === key
  );
  const savedWindow: CourierAvailabilityWindow = existing
    ? { ...existing, is_available: isAvailable, notes: row.notes, updated_at: nowIso }
    : row;
  serverCourierAvailabilityWindows.set(savedWindow.id, savedWindow);
  res.status(200).json({ success: true, window: savedWindow });
});

app.get('/api/admin/slots', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }
  const source = authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const ctx = await loadCatalogAndSchedulingContext(source);
  res.status(200).json({ success: true, slots: ctx.slots, courierWindows: ctx.courierWindows });
});

app.post('/api/admin/slots', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }

  const slotDate = sanitizeText(req.body?.slot_date, 16) || formatMaliDateISO();
  const startTime = normalizeHHMM(String(req.body?.start_time || ''));
  const endTime = normalizeHHMM(String(req.body?.end_time || ''));
  const maxCapacity = Math.max(0, Math.min(200, Math.round(Number(req.body?.max_capacity ?? 5))));
  const isActive = req.body?.is_active !== false;
  const bounds = parseMaliSlotBoundsUtc(slotDate, startTime, endTime);
  if (!bounds.valid || !bounds.startAtUtc || !bounds.endAtUtc) {
    res.status(400).json({ success: false, error: bounds.error || 'Horaires de créneau invalides.' });
    return;
  }

  const label = sanitizeText(req.body?.label, 80) || `${startTime} - ${endTime}`;
  const nowIso = new Date().toISOString();
  const slot: DeliverySlot = {
    id: sanitizeText(req.body?.id, 80) || crypto.randomUUID(),
    slot_date: slotDate,
    start_time: startTime,
    end_time: endTime,
    start_at_utc: bounds.startAtUtc,
    end_at_utc: bounds.endAtUtc,
    label,
    max_capacity: maxCapacity,
    booked_count: 0,
    is_active: isActive,
    created_by: authCheck.user.id,
    created_at: nowIso,
  };

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: saved, error } = await supabaseAdmin
      .from('delivery_slots')
      .upsert(
        {
          slot_date: slot.slot_date,
          start_time: slot.start_time,
          end_time: slot.end_time,
          start_at_utc: slot.start_at_utc,
          end_at_utc: slot.end_at_utc,
          label: slot.label,
          max_capacity: slot.max_capacity,
          is_active: slot.is_active,
          created_by: authCheck.user.id,
          updated_at: nowIso,
        },
        { onConflict: 'slot_date,start_time,end_time' }
      )
      .select()
      .maybeSingle();

    if (error) {
      res.status(500).json({ success: false, error: 'Impossible d’enregistrer le créneau programmé.' });
      return;
    }
    res.status(201).json({ success: true, slot: saved || slot });
    return;
  }

  const existing = Array.from(serverDeliverySlots.values()).find(
    (s) => s.slot_date === slot.slot_date && s.start_time === slot.start_time && s.end_time === slot.end_time
  );
  const savedSlot: DeliverySlot = existing
    ? { ...existing, label: slot.label, max_capacity: slot.max_capacity, is_active: slot.is_active }
    : slot;
  serverDeliverySlots.set(savedSlot.id, savedSlot);
  res.status(201).json({ success: true, slot: savedSlot });
});

app.delete('/api/admin/slots/:id', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }
  const slotId = sanitizeText(req.params.id, 80);
  if (!slotId) {
    res.status(400).json({ success: false, error: 'Identifiant créneau requis.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: existing } = await supabaseAdmin.from('delivery_slots').select('*').eq('id', slotId).maybeSingle();
    if (!existing) {
      res.status(404).json({ success: false, error: 'Créneau introuvable.' });
      return;
    }
    if (Number(existing.booked_count || 0) > 0) {
      await supabaseAdmin.from('delivery_slots').update({ is_active: false }).eq('id', slotId);
      res.status(200).json({ success: true, deactivatedOnly: true });
      return;
    }
    await supabaseAdmin.from('delivery_slots').delete().eq('id', slotId);
    res.status(200).json({ success: true });
    return;
  }

  const localSlot = serverDeliverySlots.get(slotId);
  if (!localSlot) {
    res.status(404).json({ success: false, error: 'Créneau introuvable.' });
    return;
  }
  if (localSlot.booked_count > 0) {
    localSlot.is_active = false;
    res.status(200).json({ success: true, deactivatedOnly: true });
    return;
  }
  serverDeliverySlots.delete(slotId);
  res.status(200).json({ success: true });
});

app.post('/api/admin/categories', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }

  const label = sanitizeText(req.body?.label, 100);
  if (!label) {
    res.status(400).json({ success: false, error: 'Libellé de catégorie requis.' });
    return;
  }
  const slug =
    sanitizeText(req.body?.slug, 80) ||
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  const nowIso = new Date().toISOString();
  const category: ItemCategory = {
    id: sanitizeText(req.body?.id, 80) || crypto.randomUUID(),
    slug,
    label,
    description: sanitizeText(req.body?.description, 250),
    icon_key: sanitizeText(req.body?.icon_key, 40) || 'package',
    sort_order: Math.round(Number(req.body?.sort_order ?? 110)),
    requires_inspection: Boolean(req.body?.requires_inspection),
    is_active: req.body?.is_active !== false,
    updated_at: nowIso,
  };

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: saved, error } = await supabaseAdmin
      .from('item_categories')
      .upsert(
        {
          slug: category.slug,
          label: category.label,
          description: category.description,
          icon_key: category.icon_key,
          sort_order: category.sort_order,
          requires_inspection: category.requires_inspection,
          is_active: category.is_active,
          updated_at: nowIso,
        },
        { onConflict: 'slug' }
      )
      .select()
      .maybeSingle();

    if (error) {
      res.status(500).json({ success: false, error: 'Impossible de sauvegarder la catégorie.' });
      return;
    }
    res.status(200).json({ success: true, category: saved || category });
    return;
  }

  serverItemCategories.set(category.id, category);
  res.status(200).json({ success: true, category });
});

app.post('/api/admin/prohibited-items', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }

  const title = sanitizeText(req.body?.title, 140);
  if (!title) {
    res.status(400).json({ success: false, error: 'Titre de règle de sécurité requis.' });
    return;
  }
  const severity = req.body?.severity === 'inspection_requise' ? 'inspection_requise' : 'bloquant';
  const rawKeywords = Array.isArray(req.body?.keywords)
    ? req.body.keywords
    : String(req.body?.keywords || '').split(',');
  const keywords = rawKeywords
    .map((k: unknown) => sanitizeText(String(k || ''), 60).toLowerCase())
    .filter((k: string) => k.length >= 2)
    .slice(0, 40);

  const nowIso = new Date().toISOString();
  const rule: ProhibitedItem = {
    id: sanitizeText(req.body?.id, 80) || crypto.randomUUID(),
    title,
    category_reason: sanitizeText(req.body?.category_reason, 120) || 'Sécurité & Conformité',
    severity,
    keywords,
    description: sanitizeText(req.body?.description, 300),
    is_active: req.body?.is_active !== false,
    updated_at: nowIso,
  };

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: saved, error } = await supabaseAdmin
      .from('prohibited_items')
      .upsert(
        {
          title: rule.title,
          category_reason: rule.category_reason,
          severity: rule.severity,
          keywords: rule.keywords,
          description: rule.description,
          is_active: rule.is_active,
          created_by: authCheck.user.id,
          updated_at: nowIso,
        },
        { onConflict: 'title' }
      )
      .select()
      .maybeSingle();

    if (error) {
      res.status(500).json({ success: false, error: 'Impossible de sauvegarder la règle d’article interdit.' });
      return;
    }
    res.status(200).json({ success: true, rule: saved || rule });
    return;
  }

  serverProhibitedItems.set(rule.id, rule);
  res.status(200).json({ success: true, rule });
});

app.delete('/api/admin/prohibited-items/:id', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }
  const id = sanitizeText(req.params.id, 80);
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    await supabaseAdmin.from('prohibited_items').delete().eq('id', id);
  } else {
    serverProhibitedItems.delete(id);
  }
  res.status(200).json({ success: true });
});

app.post('/api/orders/quote', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const b = req.body || {};
  const source = authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const ctx = await loadCatalogAndSchedulingContext(source);

  const pickupCommune = sanitizeText(b.pickup_commune, 60);
  const deliveryCommune = sanitizeText(b.delivery_commune, 60);
  const deliveryMode = b.delivery_mode === 'scheduled' ? 'scheduled' : 'immediate';

  const pickupLat = Number(b.pickup_lat);
  const pickupLng = Number(b.pickup_lng);
  const deliveryLat = Number(b.delivery_lat);
  const deliveryLng = Number(b.delivery_lng);
  const distanceEst = estimateBamakoDistanceAndDuration(pickupCommune, deliveryCommune);
  const distanceKm =
    typeof b.distance_km === 'number' && Number.isFinite(b.distance_km) && b.distance_km > 0
      ? Number(b.distance_km)
      : isValidCoordinatePair(pickupLat, pickupLng) && isValidCoordinatePair(deliveryLat, deliveryLng)
      ? Math.max(0.5, haversineDistanceKm({ lat: pickupLat, lng: pickupLng }, { lat: deliveryLat, lng: deliveryLng }))
      : distanceEst.distanceKm;

  let totalWeightKg = Math.max(0.1, Number(b.parcel_weight_kg || 1));
  let totalVolumeCm3 = 0;
  let safety = evaluateItemsSafety([], ctx.prohibitedItems, ctx.categories);

  if (Array.isArray(b.items) && b.items.length > 0) {
    const itemCheck = sanitizeOrderItemsInput(b.items, ctx.categories);
    if (itemCheck.valid) {
      const summary = summarizeOrderItems(itemCheck.items);
      totalWeightKg = summary.totalWeightKg;
      totalVolumeCm3 = summary.totalVolumeCm3;
      safety = evaluateItemsSafety(itemCheck.items, ctx.prohibitedItems, ctx.categories);
    }
  }

  const breakdown = calculateRealOrderQuote({
    rule: ctx.pricingRule,
    pickupCommune,
    deliveryCommune,
    distanceKm,
    totalWeightKg,
    totalVolumeCm3,
    deliveryMode,
  });

  res.status(200).json({
    success: true,
    configured: breakdown.configured,
    breakdown,
    safety,
    immediateAvailableCouriersCount: countImmediateOnlineCouriers(ctx.couriers),
  });
});

// -----------------------------------------------------------------------------
// 4. CRÉATION DE COMMANDE & CALCUL DISTANCE / TARIF / OTP
// -----------------------------------------------------------------------------
app.post('/api/orders/create', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['client', 'admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Seuls les clients ou administrateurs peuvent créer une commande.' });
    return;
  }

  const b = req.body || {};
  const source: 'supabase' | 'local' =
    authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const ownerUserId = authCheck.user.role === 'client' ? authCheck.user.id : (b.user_id || authCheck.user.id);
  const idempotencyKey = sanitizeText(b.idempotency_key, 100) || undefined;

  // Idempotence : empêcher les doubles commandes sur double clic ou retry réseau
  if (idempotencyKey) {
    const compositeKey = `${ownerUserId}:${idempotencyKey}`;
    const localExistingId = serverOrderIdempotencyIndex.get(compositeKey);
    if (localExistingId && serverOrders.has(localExistingId)) {
      res.status(200).json({ success: true, order: serverOrders.get(localExistingId), deduplicated: true });
      return;
    }
    if (source === 'supabase') {
      try {
        const supabaseAdmin = createAdminClient();
        const { data: existingDup } = await supabaseAdmin
          .from('orders')
          .select('*')
          .eq('user_id', ownerUserId)
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle();
        if (existingDup) {
          res.status(200).json({ success: true, order: enrichOrderWithGeo(existingDup), deduplicated: true });
          return;
        }
      } catch {
        // ignore if idempotency_key column not migrated yet
      }
    }
  }

  const serviceType: 'livraison' | 'transport_taxi' =
    b.service_type === 'transport_taxi' ? 'transport_taxi' : 'livraison';
  const isTaxiService = serviceType === 'transport_taxi';
  const rideVehicle = normalizeTaxiVehiclePreference(b.ride_vehicle_preference);
  const maxPassengers = rideVehicle === 'moto' ? 1 : rideVehicle === 'tricycle' ? 3 : 4;
  const passengerCount = isTaxiService
    ? Math.min(maxPassengers, Math.max(1, Math.round(Number(b.passenger_count || 1))))
    : 1;

  const deliveryMode: 'immediate' | 'scheduled' =
    !isTaxiService && b.delivery_mode === 'scheduled' ? 'scheduled' : 'immediate';

  const ctx = await loadCatalogAndSchedulingContext(source);

  // Validation des articles personnalisés (Module 1 & Module 5)
  const hasCustomItems = !isTaxiService && Array.isArray(b.items) && b.items.length > 0;
  let validatedItems: ReturnType<typeof sanitizeOrderItemsInput>['items'] = [];
  let itemSummary: ReturnType<typeof summarizeOrderItems> | null = null;
  let safetyResult = evaluateItemsSafety([], ctx.prohibitedItems, ctx.categories);

  if (hasCustomItems) {
    const check = sanitizeOrderItemsInput(b.items, ctx.categories);
    if (!check.valid) {
      res.status(400).json({ success: false, error_code: 'INVALID_ITEMS', error: check.error });
      return;
    }
    validatedItems = check.items;
    itemSummary = summarizeOrderItems(validatedItems);
    safetyResult = evaluateItemsSafety(validatedItems, ctx.prohibitedItems, ctx.categories);

    if (!safetyResult.allowed) {
      const firstBlock = safetyResult.blockedMatches[0];
      recordServerAudit({
        user_id: authCheck.user.id,
        user_email: authCheck.user.email,
        user_role: authCheck.user.role,
        action: 'ORDER_BLOCKED_PROHIBITED_ITEM',
        entity_type: 'order',
        details: `Tentative d'envoi article interdit (${firstBlock.ruleTitle} - mot-clé: ${firstBlock.keyword})`,
      });
      res.status(422).json({
        success: false,
        error_code: 'PROHIBITED_ITEM_DETECTED',
        error: `Envoi refusé : "${firstBlock.itemName}" correspond à un article interdit (${firstBlock.ruleTitle}).`,
        safety: safetyResult,
      });
      return;
    }
  } else if (!isTaxiService && sanitizeText(b.parcel_description)) {
    // Contrôle sécurité basique sur description libre même sans tableau items
    safetyResult = evaluateItemsSafety(
      [
        {
          category_label: 'Colis et paquets',
          is_custom_item: false,
          item_name: sanitizeText(b.parcel_description, 120),
          quantity: 1,
          description: sanitizeText(b.parcel_description, 400),
          weight_kg: Number(b.parcel_weight_kg || 1),
          photo_paths: [],
        },
      ],
      ctx.prohibitedItems,
      ctx.categories
    );
    if (!safetyResult.allowed) {
      const firstBlock = safetyResult.blockedMatches[0];
      res.status(422).json({
        success: false,
        error_code: 'PROHIBITED_ITEM_DETECTED',
        error: `Envoi refusé : description incompatible avec nos règles de sécurité (${firstBlock.ruleTitle}).`,
        safety: safetyResult,
      });
      return;
    }
  }

  const effectiveDeliveryContactName =
    sanitizeText(b.delivery_contact_name) || (isTaxiService ? sanitizeText(b.pickup_contact_name) : '');
  const effectiveDeliveryContactPhone =
    validateMaliPhone(b.delivery_contact_phone)
      ? sanitizeText(b.delivery_contact_phone)
      : isTaxiService && validateMaliPhone(b.pickup_contact_phone)
      ? sanitizeText(b.pickup_contact_phone)
      : '';
  const effectiveDescription = isTaxiService
    ? buildTaxiOrderDescription(sanitizeText(b.parcel_description), passengerCount, rideVehicle)
    : sanitizeText(b.parcel_description) || (itemSummary ? itemSummary.summaryText : '');

  if (
    !sanitizeText(b.pickup_commune) ||
    !sanitizeText(b.pickup_quartier) ||
    !sanitizeText(b.pickup_contact_name) ||
    !validateMaliPhone(b.pickup_contact_phone) ||
    !sanitizeText(b.delivery_commune) ||
    !sanitizeText(b.delivery_quartier) ||
    !effectiveDeliveryContactName ||
    !effectiveDeliveryContactPhone ||
    !effectiveDescription
  ) {
    res.status(400).json({
      success: false,
      error: isTaxiService
        ? 'Point de prise en charge, destination ou téléphone passager invalide.'
        : 'Coordonnées expéditeur/destinataire ou articles du colis invalides.',
    });
    return;
  }

  // Coordonnées & Distance réelle
  const pickupLatNum = Number(b.pickup_lat);
  const pickupLngNum = Number(b.pickup_lng);
  const deliveryLatNum = Number(b.delivery_lat);
  const deliveryLngNum = Number(b.delivery_lng);

  const pickupCoords = isValidCoordinatePair(pickupLatNum, pickupLngNum)
    ? { lat: pickupLatNum, lng: pickupLngNum }
    : getCoordinatesForZone(b.pickup_commune, b.pickup_quartier);
  const deliveryCoords = isValidCoordinatePair(deliveryLatNum, deliveryLngNum)
    ? { lat: deliveryLatNum, lng: deliveryLngNum }
    : getCoordinatesForZone(b.delivery_commune, b.delivery_quartier);

  const distanceEst = estimateBamakoDistanceAndDuration(b.pickup_commune, b.delivery_commune);
  const gpsDistanceKm =
    isValidCoordinatePair(pickupLatNum, pickupLngNum) && isValidCoordinatePair(deliveryLatNum, deliveryLngNum)
      ? Math.max(0.5, haversineDistanceKm(pickupCoords, deliveryCoords))
      : distanceEst.distanceKm;
  const gpsDurationMin =
    isValidCoordinatePair(pickupLatNum, pickupLngNum) && isValidCoordinatePair(deliveryLatNum, deliveryLngNum)
      ? calculateHaversineEtaMinutes(gpsDistanceKm)
      : distanceEst.durationMin;
  const effectiveDistanceKm = Number.isFinite(Number(b.estimated_distance_km))
    ? Number(b.estimated_distance_km)
    : gpsDistanceKm;

  const weightKg = isTaxiService
    ? 1
    : itemSummary
    ? itemSummary.totalWeightKg
    : Math.max(0.5, Number(b.parcel_weight_kg || 1));
  const totalVolumeCm3 = itemSummary ? itemSummary.totalVolumeCm3 : 0;

  // Module 4 : Tarification réelle strictement calculée selon paramètres admin
  let feeFcfa: number;
  let priceBreakdown: Record<string, any> | undefined;

  if (isTaxiService) {
    feeFcfa = estimateBamakoTaxiFee(b.pickup_commune as any, b.delivery_commune as any, passengerCount, rideVehicle);
  } else if (source === 'local' && serverLocalPricingRule === undefined && !hasCustomItems && deliveryMode === 'immediate') {
    // Compatibilité avec le test historique minimal avant configuration admin
    feeFcfa = estimateBamakoDeliveryFee(b.pickup_commune as any, b.delivery_commune as any, weightKg);
  } else {
    const quote = calculateRealOrderQuote({
      rule: ctx.pricingRule,
      pickupCommune: b.pickup_commune,
      deliveryCommune: b.delivery_commune,
      distanceKm: effectiveDistanceKm,
      totalWeightKg: weightKg,
      totalVolumeCm3,
      deliveryMode,
    });
    if (!quote.configured) {
      res.status(422).json({
        success: false,
        error_code: 'PRICING_NOT_CONFIGURED',
        error:
          quote.missing_reason ||
          'Les règles tarifaires ne sont pas encore configurées par l’administrateur.',
      });
      return;
    }
    feeFcfa = quote.total_fcfa;
    priceBreakdown = quote;
  }

  // Module 3 : Vérification stricte de la disponibilité réelle des livreurs pour livraison programmée (UTC+0 Mali)
  let reservedSlot: DeliverySlot | null = null;
  if (deliveryMode === 'scheduled') {
    const requestedSlotId = sanitizeText(b.scheduled_slot_id, 80);
    if (!requestedSlotId) {
      res.status(400).json({
        success: false,
        error_code: 'SCHEDULED_SLOT_REQUIRED',
        error: 'Veuillez sélectionner un créneau de livraison programmée disponible.',
      });
      return;
    }
    const candidateSlot = ctx.slots.find((s) => s.id === requestedSlotId);
    if (!candidateSlot) {
      res.status(404).json({
        success: false,
        error_code: 'SLOT_NOT_FOUND',
        error: 'Créneau de livraison introuvable.',
      });
      return;
    }
    if (!candidateSlot.is_bookable || (candidateSlot.remaining_capacity ?? 0) <= 0) {
      res.status(409).json({
        success: false,
        error_code: 'SLOT_CONFLICT',
        error:
          candidateSlot.unavailable_reason ||
          'Aucun livreur disponible sur ce créneau ou capacité maximale atteinte.',
      });
      return;
    }

    // Réservation atomique anti-conflit de créneau
    if (source === 'supabase') {
      const supabaseAdmin = createAdminClient();
      const effectiveCap = Math.min(
        Math.max(0, Number(candidateSlot.max_capacity || 0)),
        Math.max(0, Number(candidateSlot.available_couriers_count || 0))
      );
      const { data: reservedRow, error: reserveErr } = await supabaseAdmin
        .from('delivery_slots')
        .update({
          booked_count: candidateSlot.booked_count + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', candidateSlot.id)
        .eq('booked_count', candidateSlot.booked_count)
        .lt('booked_count', effectiveCap)
        .select()
        .maybeSingle();

      if (reserveErr || !reservedRow) {
        res.status(409).json({
          success: false,
          error_code: 'SLOT_CONFLICT',
          error: 'Ce créneau vient d’être réservé simultanément. Veuillez choisir un autre horaire.',
        });
        return;
      }
      reservedSlot = candidateSlot;
    } else {
      const localSlot = serverDeliverySlots.get(candidateSlot.id);
      const effectiveCap = Math.min(
        Math.max(0, Number(candidateSlot.max_capacity || 0)),
        Math.max(0, Number(candidateSlot.available_couriers_count || 0))
      );
      if (!localSlot || localSlot.booked_count >= effectiveCap) {
        res.status(409).json({
          success: false,
          error_code: 'SLOT_CONFLICT',
          error: 'Ce créneau complet n’est plus disponible.',
        });
        return;
      }
      localSlot.booked_count += 1;
      reservedSlot = localSlot;
    }
  }

  const now = new Date().toISOString();
  const otpCode = String(crypto.randomInt(1000, 10000));
  const id = b.id || crypto.randomUUID();
  const buildRandomTrackingNumber = () =>
    `BKO-${new Date().getFullYear()}-${String(crypto.randomInt(1000, 10000))}`;
  let trackingNumber = sanitizeText(b.tracking_number, 40) || buildRandomTrackingNumber();

  const pickupInstructions = sanitizeText(b.pickup_instructions, 300);
  const deliveryInstructions = sanitizeText(b.delivery_instructions, 300);

  const coreOrder = {
    id,
    tracking_number: trackingNumber,
    client_id: b.client_id,
    user_id: ownerUserId,
    client_name: sanitizeText(b.client_name || authCheck.user.full_name || b.pickup_contact_name),
    client_phone: sanitizeText(b.client_phone || authCheck.user.phone || b.pickup_contact_phone),
    pickup_commune: sanitizeText(b.pickup_commune),
    pickup_quartier: sanitizeText(b.pickup_quartier),
    pickup_address: sanitizeText(b.pickup_address) || 'Non spécifié',
    pickup_contact_name: sanitizeText(b.pickup_contact_name),
    pickup_contact_phone: sanitizeText(b.pickup_contact_phone),
    delivery_commune: sanitizeText(b.delivery_commune),
    delivery_quartier: sanitizeText(b.delivery_quartier),
    delivery_address: sanitizeText(b.delivery_address) || 'Non spécifié',
    delivery_contact_name: effectiveDeliveryContactName,
    delivery_contact_phone: effectiveDeliveryContactPhone,
    parcel_description: effectiveDescription,
    parcel_weight_kg: weightKg,
    delivery_fee_fcfa: feeFcfa,
    cod_amount_fcfa: isTaxiService ? 0 : Math.max(0, Number(b.cod_amount_fcfa || 0)),
    estimated_distance_km: effectiveDistanceKm,
    estimated_duration_min: Number.isFinite(Number(b.estimated_duration_min))
      ? Number(b.estimated_duration_min)
      : gpsDurationMin,
    status: 'en_attente' as const,
    status_history: [
      {
        status: 'en_attente',
        changed_at: now,
        changed_by_name: sanitizeText(b.client_name || authCheck.user.full_name || b.pickup_contact_name),
        changed_by_id: ownerUserId,
        note: isTaxiService
          ? `Demande Taxi (${passengerCount} passager${passengerCount > 1 ? 's' : ''})`
          : deliveryMode === 'scheduled' && reservedSlot
          ? `Livraison programmée le ${reservedSlot.slot_date} (${reservedSlot.label} UTC+0 Mali)`
          : 'Création de la commande de livraison',
      },
    ],
    payment_status: 'en_attente' as const,
    payment_method: 'especes' as ServerOrder['payment_method'],
    payment_provider: 'cash' as ServerOrder['payment_provider'],
    confirmation_code: otpCode,
    otp_code: otpCode,
    created_at: now,
    updated_at: now,
  };

  const geoPayload = {
    pickup_lat: pickupCoords.lat,
    pickup_lng: pickupCoords.lng,
    delivery_lat: deliveryCoords.lat,
    delivery_lng: deliveryCoords.lng,
  };

  const servicePayload = {
    service_type: serviceType,
    passenger_count: passengerCount,
    ride_vehicle_preference: isTaxiService ? rideVehicle : null,
  };

  const extendedOrderPayload = {
    delivery_mode: deliveryMode,
    scheduled_date: reservedSlot ? reservedSlot.slot_date : null,
    scheduled_slot_id: reservedSlot ? reservedSlot.id : null,
    scheduled_start_at: reservedSlot ? reservedSlot.start_at_utc : null,
    scheduled_end_at: reservedSlot ? reservedSlot.end_at_utc : null,
    pickup_instructions: pickupInstructions,
    delivery_instructions: deliveryInstructions,
    declared_total_weight_kg: weightKg,
    declared_dimensions_cm: itemSummary?.maxDimensionsCm || {},
    price_breakdown: priceBreakdown || {},
    compliance_status: safetyResult.complianceStatus,
    compliance_flags: safetyResult.flags,
    idempotency_key: idempotencyKey || null,
  };

  const persistedItems: OrderItemRecord[] = validatedItems.map((it) => ({
    ...it,
    id: it.id || crypto.randomUUID(),
    order_id: coreOrder.id,
    created_at: now,
  }));

  if (source === 'supabase') {
    const supabaseAdmin = createAdminClient();
    let insertedOk = false;
    let lastOrderErr: any = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      coreOrder.tracking_number = trackingNumber;
      const { error: orderInsertErr } = await supabaseAdmin.from('orders').insert([coreOrder]);
      if (!orderInsertErr) {
        insertedOk = true;
        break;
      }
      lastOrderErr = orderInsertErr;
      if (orderInsertErr.code === '23505') {
        trackingNumber = buildRandomTrackingNumber();
        continue;
      }
      break;
    }

    if (!insertedOk) {
      // Libérer le créneau en cas d'échec d'insertion
      if (reservedSlot) {
        try {
          await supabaseAdmin
            .from('delivery_slots')
            .update({ booked_count: Math.max(0, reservedSlot.booked_count) })
            .eq('id', reservedSlot.id);
        } catch {
          // ignore
        }
      }
      res.status(500).json({
        success: false,
        error: lastOrderErr?.message ? 'Impossible d’enregistrer la commande en base de données.' : 'Erreur création commande.',
      });
      return;
    }

    try {
      await supabaseAdmin.from('orders').update(geoPayload as any).eq('id', coreOrder.id);
    } catch {
      // ignore if optional GPS columns are not yet present in DB
    }

    try {
      await supabaseAdmin.from('orders').update(servicePayload as any).eq('id', coreOrder.id);
    } catch {
      // ignore if migration 13_taxi_transport_service.sql is not yet applied
    }

    try {
      await supabaseAdmin.from('orders').update(extendedOrderPayload as any).eq('id', coreOrder.id);
    } catch {
      // ignore if migration 15 is not yet applied
    }

    if (persistedItems.length > 0) {
      try {
        await supabaseAdmin.from('order_items').insert(
          persistedItems.map((it) => ({
            id: it.id,
            order_id: it.order_id,
            category_id: it.category_id && !it.category_id.startsWith('cat-') ? it.category_id : null,
            category_label: it.category_label,
            is_custom_item: it.is_custom_item,
            custom_item_name: it.custom_item_name || null,
            item_name: it.item_name,
            quantity: it.quantity,
            description: it.description,
            weight_kg: it.weight_kg,
            length_cm: it.length_cm ?? null,
            width_cm: it.width_cm ?? null,
            height_cm: it.height_cm ?? null,
            courier_notes: it.courier_notes || '',
            photo_paths: it.photo_paths || [],
            created_at: it.created_at,
          })) as any
        );
      } catch {
        // ignore if migration 15 order_items table not yet applied
      }
    }

    const { error: payInsertErr } = await supabaseAdmin.from('payments').insert([
      {
        id: crypto.randomUUID(),
        order_id: coreOrder.id,
        order_tracking: coreOrder.tracking_number,
        client_name: coreOrder.client_name,
        amount_fcfa: coreOrder.delivery_fee_fcfa,
        method: coreOrder.payment_method,
        provider: coreOrder.payment_provider,
        status: 'en_attente',
        webhook_verified: false,
        notes: `${isTaxiService ? 'Facturation Taxi' : 'Facturation livraison'} ${coreOrder.tracking_number} (${coreOrder.delivery_fee_fcfa} FCFA)`,
      },
    ]);
    if (payInsertErr) {
      console.warn('[BKO-Livraison] Erreur insertion paiement initial:', payInsertErr.message);
    }

    try {
      await supabaseAdmin.from('order_status_history').insert([
        {
          order_id: coreOrder.id,
          status: 'en_attente',
          note: isTaxiService
            ? 'Demande de course Taxi'
            : deliveryMode === 'scheduled' && reservedSlot
            ? `Création livraison programmée (${reservedSlot.slot_date} ${reservedSlot.label})`
            : 'Création de la commande',
          changed_by_id: ownerUserId,
          changed_by_name: coreOrder.client_name,
        },
      ]);
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: authCheck.user.id,
          user_email: authCheck.user.email,
          user_role: authCheck.user.role,
          action: 'ORDER_CREATED',
          entity_type: 'order',
          entity_id: coreOrder.id,
          details: `${isTaxiService ? 'Course Taxi' : 'Commande'} ${coreOrder.tracking_number} créée (${deliveryMode})`,
        },
      ]);
    } catch {
      // non-blocking audit
    }
  }

  serverOrderGeoStore.set(id, geoPayload);
  serverOrderGeoStore.set(trackingNumber.toUpperCase(), geoPayload);
  if (persistedItems.length > 0) {
    serverOrderItems.set(id, persistedItems);
  }
  if (idempotencyKey) {
    serverOrderIdempotencyIndex.set(`${ownerUserId}:${idempotencyKey}`, id);
  }

  const order: ServerOrder = {
    ...coreOrder,
    ...geoPayload,
    service_type: serviceType,
    delivery_mode: deliveryMode,
    scheduled_date: reservedSlot?.slot_date,
    scheduled_slot_id: reservedSlot?.id || null,
    scheduled_start_at: reservedSlot?.start_at_utc,
    scheduled_end_at: reservedSlot?.end_at_utc,
    pickup_instructions: pickupInstructions,
    delivery_instructions: deliveryInstructions,
    declared_total_weight_kg: weightKg,
    declared_dimensions_cm: itemSummary?.maxDimensionsCm,
    price_breakdown: priceBreakdown,
    compliance_status: safetyResult.complianceStatus,
    compliance_flags: safetyResult.flags,
    idempotency_key: idempotencyKey,
    items: persistedItems,
    ...(isTaxiService
      ? {
          passenger_count: passengerCount,
          ride_vehicle_preference: rideVehicle,
        }
      : {}),
  };
  serverOrders.set(order.id, order);

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: authCheck.user.role,
    action: 'ORDER_CREATED',
    entity_type: 'order',
    entity_id: order.id,
    details: `${isTaxiService ? `Course Taxi (${passengerCount} pass.)` : 'Commande'} ${order.tracking_number} (${order.pickup_quartier} -> ${order.delivery_quartier}, ${order.estimated_distance_km} km, ${order.delivery_fee_fcfa} FCFA)`,
  });

  // Notifications temps réel Client & Admin (dont alerte si déclaration suspecte)
  void persistServerNotification(
    {
      userId: ownerUserId,
      type: 'nouvelle_commande',
      title: `Commande ${order.tracking_number} enregistrée`,
      message:
        deliveryMode === 'scheduled' && reservedSlot
          ? `Livraison programmée le ${reservedSlot.slot_date} (${reservedSlot.label} UTC+0) • ${order.delivery_fee_fcfa} FCFA.`
          : `Votre demande (${order.pickup_quartier} → ${order.delivery_quartier}) est en attente de prise en charge.`,
      orderId: order.id,
    },
    source
  );
  void persistServerNotification(
    {
      userId: null,
      type: safetyResult.complianceStatus === 'flagged' ? 'alerte_admin' : 'nouvelle_commande',
      title:
        safetyResult.complianceStatus === 'flagged'
          ? `Contrôle requis : ${order.tracking_number}`
          : `Nouvelle commande ${order.tracking_number}`,
      message:
        safetyResult.complianceStatus === 'flagged'
          ? `Déclaration à inspecter (${safetyResult.flags.join(' • ')})`
          : `${order.client_name} • ${order.pickup_quartier} → ${order.delivery_quartier} (${order.delivery_fee_fcfa} FCFA)`,
      orderId: order.id,
    },
    source
  );

  void sendAndLogTransactionalZomloaSms({
    phone: order.client_phone || order.pickup_contact_phone,
    message: isTaxiService
      ? `BKO-Livraison : Course Taxi ${order.tracking_number} confirmee (${order.pickup_quartier} -> ${order.delivery_quartier}, ${order.delivery_fee_fcfa} FCFA). Code fin de course: ${order.otp_code}.`
      : `BKO-Livraison : Commande ${order.tracking_number} confirmee (${order.pickup_quartier} -> ${order.delivery_quartier}, ${order.delivery_fee_fcfa} FCFA). Code livraison: ${order.otp_code}.`,
    category: 'order_confirm',
    orderId: order.id,
    userId: order.user_id,
  });

  if (
    order.delivery_contact_phone &&
    normalizePhoneE164(order.delivery_contact_phone) !==
      normalizePhoneE164(order.client_phone || order.pickup_contact_phone)
  ) {
    void sendAndLogTransactionalZomloaSms({
      phone: order.delivery_contact_phone,
      message: isTaxiService
        ? `BKO-Livraison : Course Taxi ${order.tracking_number} reservee (${order.pickup_quartier} -> ${order.delivery_quartier}). Code OTP: ${order.otp_code}.`
        : `BKO-Livraison : Colis ${order.tracking_number} en preparation pour vous. Code de reception a remettre au livreur: ${order.otp_code}.`,
      category: 'order_confirm',
      orderId: order.id,
    });
  }

  res.status(201).json({ success: true, order, safety: safetyResult, disclaimer: COMPLIANCE_LEGAL_DISCLAIMER });
});

app.post('/api/orders/refuse-mission', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur' || !authCheck.user.courierId) {
    res.status(403).json({ success: false, error: 'Action réservée aux livreurs.' });
    return;
  }

  const orderId = sanitizeText(req.body?.orderId, 80);
  const reason = sanitizeText(req.body?.reason, 250) || 'Indisponible pour cette mission';
  const courierId = authCheck.user.courierId;
  if (!orderId) {
    res.status(400).json({ success: false, error: 'orderId requis.' });
    return;
  }

  const source: 'supabase' | 'local' =
    authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const nowIso = new Date().toISOString();
  const refusal: OrderMissionRefusal = {
    id: crypto.randomUUID(),
    order_id: orderId,
    courier_id: courierId,
    reason,
    created_at: nowIso,
  };

  if (source === 'supabase') {
    const supabaseAdmin = createAdminClient();
    const { data: ord } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).maybeSingle();
    if (!ord) {
      res.status(404).json({ success: false, error: 'Mission introuvable.' });
      return;
    }
    if (ord.courier_id && ord.courier_id !== courierId) {
      res.status(409).json({ success: false, error: 'Cette mission appartient à un autre livreur.' });
      return;
    }

    await supabaseAdmin
      .from('order_mission_refusals')
      .upsert(
        {
          order_id: orderId,
          courier_id: courierId,
          reason,
          created_at: nowIso,
        },
        { onConflict: 'order_id,courier_id' }
      );

    // Si le livreur était déjà affecté mais n'a pas encore ramassé, on libère la mission pour un autre livreur
    if (ord.courier_id === courierId && ord.status === 'livreur_affecte') {
      const prevHist = Array.isArray(ord.status_history) ? ord.status_history : [];
      await supabaseAdmin
        .from('orders')
        .update({
          courier_id: null,
          courier_name: null,
          courier_phone: null,
          status: 'en_attente',
          updated_at: nowIso,
          status_history: [
            ...prevHist,
            {
              status: 'en_attente',
              changed_at: nowIso,
              changed_by_name: authCheck.user.full_name || 'Livreur',
              changed_by_id: authCheck.user.id,
              note: `Mission refusée/libérée par le livreur (${reason})`,
            },
          ],
        })
        .eq('id', orderId);
    }
  } else {
    const ord = serverOrders.get(orderId);
    if (!ord) {
      res.status(404).json({ success: false, error: 'Mission introuvable.' });
      return;
    }
    if (ord.courier_id && ord.courier_id !== courierId) {
      res.status(409).json({ success: false, error: 'Cette mission appartient à un autre livreur.' });
      return;
    }
    const existingList = (serverOrderRefusals.get(orderId) || []).filter((r) => r.courier_id !== courierId);
    existingList.push(refusal);
    serverOrderRefusals.set(orderId, existingList);

    if (ord.courier_id === courierId && ord.status === 'livreur_affecte') {
      ord.courier_id = undefined;
      ord.courier_name = undefined;
      ord.courier_phone = undefined;
      ord.status = 'en_attente';
      ord.updated_at = nowIso;
      ord.status_history.push({
        status: 'en_attente',
        changed_at: nowIso,
        changed_by_name: authCheck.user.full_name || 'Livreur',
        changed_by_id: authCheck.user.id,
        note: `Mission refusée/libérée (${reason})`,
      });
    }
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: 'livreur',
    action: 'MISSION_REFUSED',
    entity_type: 'order',
    entity_id: orderId,
    details: `Refus mission par livreur ${courierId} : ${reason}`,
  });

  void persistServerNotification(
    {
      userId: null,
      type: 'alerte_admin',
      title: 'Refus de mission signalé',
      message: `${authCheck.user.full_name || 'Un livreur'} a refusé la mission (${reason}).`,
      orderId,
    },
    source
  );

  res.status(200).json({ success: true, refusal });
});

app.post('/api/admin/orders/:id/compliance', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé aux administrateurs.' });
    return;
  }

  const orderId = sanitizeText(req.params.id, 80);
  const action = req.body?.action;
  const reason = sanitizeText(req.body?.reason, 300);
  if (!orderId || !['approve', 'flag', 'reject'].includes(action)) {
    res.status(400).json({ success: false, error: 'Action de conformité invalide (approve, flag ou reject).' });
    return;
  }
  if (action === 'reject' && !reason) {
    res.status(400).json({ success: false, error: 'Motif de refus obligatoire pour rejeter une commande non conforme.' });
    return;
  }

  const source: 'supabase' | 'local' =
    authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const nowIso = new Date().toISOString();
  const nextCompliance = action === 'approve' ? 'approved' : action === 'flag' ? 'flagged' : 'rejected';

  if (source === 'supabase') {
    const supabaseAdmin = createAdminClient();
    const { data: ord } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).maybeSingle();
    if (!ord) {
      res.status(404).json({ success: false, error: 'Commande introuvable.' });
      return;
    }

    const prevHist = Array.isArray(ord.status_history) ? ord.status_history : [];
    const patch: Record<string, any> = {
      compliance_status: nextCompliance,
      compliance_reviewed_by: authCheck.user.id,
      compliance_reviewed_at: nowIso,
      updated_at: nowIso,
    };

    if (action === 'reject') {
      patch.status = 'annulee';
      patch.rejection_reason = reason;
      patch.cancellation_reason = `Refus administratif (non-conformité) : ${reason}`;
      patch.cancelled_by = authCheck.user.id;
      patch.status_history = [
        ...prevHist,
        {
          status: 'annulee',
          changed_at: nowIso,
          changed_by_name: authCheck.user.full_name,
          changed_by_id: authCheck.user.id,
          note: `Commande refusée par l’administration : ${reason}`,
        },
      ];
      if (ord.scheduled_slot_id) {
        try {
          const { data: sl } = await supabaseAdmin
            .from('delivery_slots')
            .select('booked_count')
            .eq('id', ord.scheduled_slot_id)
            .maybeSingle();
          if (sl && Number(sl.booked_count) > 0) {
            await supabaseAdmin
              .from('delivery_slots')
              .update({ booked_count: Number(sl.booked_count) - 1 })
              .eq('id', ord.scheduled_slot_id);
          }
        } catch {
          // ignore
        }
      }
    }

    const { data: updated, error } = await supabaseAdmin
      .from('orders')
      .update(patch)
      .eq('id', orderId)
      .select()
      .maybeSingle();

    if (error || !updated) {
      res.status(500).json({ success: false, error: 'Impossible de mettre à jour la conformité de la commande.' });
      return;
    }

    if (action === 'reject' && ord.user_id) {
      void persistServerNotification(
        {
          userId: ord.user_id,
          type: 'commande_refusee',
          title: `Commande ${ord.tracking_number} refusée`,
          message: `Motif administratif : ${reason}`,
          orderId: ord.id,
        },
        'supabase'
      );
    }

    recordServerAudit({
      user_id: authCheck.user.id,
      user_email: authCheck.user.email,
      user_role: authCheck.user.role,
      action: `COMPLIANCE_${action.toUpperCase()}`,
      entity_type: 'order',
      entity_id: orderId,
      details: `Décision conformité ${nextCompliance}${reason ? ` : ${reason}` : ''}`,
    });

    res.status(200).json({ success: true, order: enrichOrderWithGeo(updated) });
    return;
  }

  const ord = serverOrders.get(orderId);
  if (!ord) {
    res.status(404).json({ success: false, error: 'Commande introuvable.' });
    return;
  }
  ord.compliance_status = nextCompliance;
  ord.compliance_reviewed_by = authCheck.user.id;
  ord.compliance_reviewed_at = nowIso;
  ord.updated_at = nowIso;

  if (action === 'reject') {
    ord.status = 'annulee';
    ord.rejection_reason = reason;
    ord.cancellation_reason = `Refus administratif : ${reason}`;
    ord.cancelled_by = authCheck.user.id;
    ord.status_history.push({
      status: 'annulee',
      changed_at: nowIso,
      changed_by_name: authCheck.user.full_name,
      changed_by_id: authCheck.user.id,
      note: `Commande refusée par l’administration : ${reason}`,
    });
    if (ord.scheduled_slot_id) {
      const slot = serverDeliverySlots.get(ord.scheduled_slot_id);
      if (slot && slot.booked_count > 0) slot.booked_count -= 1;
    }
    if (ord.user_id) {
      void persistServerNotification(
        {
          userId: ord.user_id,
          type: 'commande_refusee',
          title: `Commande ${ord.tracking_number} refusée`,
          message: `Motif administratif : ${reason}`,
          orderId: ord.id,
        },
        'local'
      );
    }
  }

  res.status(200).json({ success: true, order: enrichOrderWithGeo(ord) });
});

app.post('/api/orders/:id/cancel', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const orderId = sanitizeText(req.params.id, 80);
  const reason = sanitizeText(req.body?.reason, 300) || 'Annulée par le demandeur';
  const isStaff = ['admin', 'gestionnaire'].includes(authCheck.user.role);
  const source: 'supabase' | 'local' =
    authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin() ? 'supabase' : 'local';
  const nowIso = new Date().toISOString();

  if (source === 'supabase') {
    const supabaseAdmin = createAdminClient();
    const { data: ord } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).maybeSingle();
    if (!ord) {
      res.status(404).json({ success: false, error: 'Commande introuvable.' });
      return;
    }
    if (!isStaff && ord.user_id !== authCheck.user.id) {
      res.status(403).json({ success: false, error: 'Vous ne pouvez annuler que vos propres commandes.' });
      return;
    }
    if (ord.status === 'livree' || ord.status === 'annulee') {
      res.status(400).json({ success: false, error: 'Cette commande ne peut plus être annulée.' });
      return;
    }
    if (!isStaff && !['en_attente', 'confirmee'].includes(String(ord.status))) {
      res.status(409).json({
        success: false,
        error: 'Un livreur est déjà en cours de mission. Contactez l’administration pour annuler.',
      });
      return;
    }

    const prevHist = Array.isArray(ord.status_history) ? ord.status_history : [];
    const { data: updated, error } = await supabaseAdmin
      .from('orders')
      .update({
        status: 'annulee',
        cancelled_by: authCheck.user.id,
        cancellation_reason: reason,
        updated_at: nowIso,
        status_history: [
          ...prevHist,
          {
            status: 'annulee',
            changed_at: nowIso,
            changed_by_name: authCheck.user.full_name,
            changed_by_id: authCheck.user.id,
            note: reason,
          },
        ],
      })
      .eq('id', orderId)
      .select()
      .maybeSingle();

    if (error || !updated) {
      res.status(500).json({ success: false, error: 'Impossible d’annuler la commande.' });
      return;
    }

    if (ord.scheduled_slot_id) {
      try {
        const { data: sl } = await supabaseAdmin
          .from('delivery_slots')
          .select('booked_count')
          .eq('id', ord.scheduled_slot_id)
          .maybeSingle();
        if (sl && Number(sl.booked_count) > 0) {
          await supabaseAdmin
            .from('delivery_slots')
            .update({ booked_count: Number(sl.booked_count) - 1 })
            .eq('id', ord.scheduled_slot_id);
        }
      } catch {
        // ignore
      }
    }

    if (ord.user_id) {
      void persistServerNotification(
        {
          userId: ord.user_id,
          type: 'commande_annulee',
          title: `Commande ${ord.tracking_number} annulée`,
          message: reason,
          orderId: ord.id,
        },
        'supabase'
      );
    }

    res.status(200).json({ success: true, order: enrichOrderWithGeo(updated) });
    return;
  }

  const ord = serverOrders.get(orderId);
  if (!ord) {
    res.status(404).json({ success: false, error: 'Commande introuvable.' });
    return;
  }
  if (!isStaff && ord.user_id !== authCheck.user.id) {
    res.status(403).json({ success: false, error: 'Accès refusé.' });
    return;
  }
  if (ord.status === 'livree' || ord.status === 'annulee') {
    res.status(400).json({ success: false, error: 'Commande déjà terminée ou annulée.' });
    return;
  }
  if (!isStaff && !['en_attente', 'confirmee'].includes(ord.status)) {
    res.status(409).json({ success: false, error: 'Un livreur est déjà affecté.' });
    return;
  }
  ord.status = 'annulee';
  ord.cancelled_by = authCheck.user.id;
  ord.cancellation_reason = reason;
  ord.updated_at = nowIso;
  ord.status_history.push({
    status: 'annulee',
    changed_at: nowIso,
    changed_by_name: authCheck.user.full_name,
    changed_by_id: authCheck.user.id,
    note: reason,
  });
  if (ord.scheduled_slot_id) {
    const slot = serverDeliverySlots.get(ord.scheduled_slot_id);
    if (slot && slot.booked_count > 0) slot.booked_count -= 1;
  }
  res.status(200).json({ success: true, order: enrichOrderWithGeo(ord) });
});

app.post('/api/orders/assign-courier', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Action réservée aux administrateurs.' });
    return;
  }

  const { orderId, courierId } = req.body;
  if (!orderId || !courierId) {
    res.status(400).json({ success: false, error: 'orderId et courierId requis.' });
    return;
  }

  const now = new Date().toISOString();
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: courier } = await supabaseAdmin
      .from('couriers')
      .select('*')
      .eq('id', courierId)
      .eq('status', 'approuve')
      .maybeSingle();

    if (!courier) {
      res.status(403).json({ success: false, error: 'Livreur introuvable ou non approuvé.' });
      return;
    }

    const { data: existing } = await supabaseAdmin.from('orders').select('status_history').eq('id', orderId).maybeSingle();
    const prevHistory = Array.isArray(existing?.status_history) ? existing.status_history : [];

    const { data: updated, error } = await supabaseAdmin
      .from('orders')
      .update({
        courier_id: courier.id,
        courier_name: courier.full_name,
        courier_phone: courier.phone,
        status: 'livreur_affecte',
        updated_at: now,
        status_history: [
          ...prevHistory,
          {
            status: 'livreur_affecte',
            changed_at: now,
            changed_by_name: authCheck.user.full_name,
            changed_by_id: authCheck.user.id,
            note: `Course affectée à ${courier.full_name}`,
          },
        ],
      })
      .eq('id', orderId)
      .select()
      .maybeSingle();

    if (error || !updated) {
      res.status(500).json({ success: false, error: 'Échec de l’affectation de la commande.' });
      return;
    }

    if (courier.user_id) {
      await supabaseAdmin.from('notifications').insert([
        {
          user_id: courier.user_id,
          order_id: orderId,
          type: 'commande_affectee',
          title: 'Nouvelle mission affectée',
          message: `Vous avez été affecté à la commande ${updated.tracking_number}.`,
        },
      ]);
    }

    await supabaseAdmin.from('audit_logs').insert([
      {
        user_id: authCheck.user.id,
        user_email: authCheck.user.email,
        user_role: authCheck.user.role,
        action: 'ORDER_COURIER_ASSIGNED',
        entity_type: 'order',
        entity_id: orderId,
        details: `Affectation au livreur ${courier.full_name}`,
      },
    ]);

    void sendAndLogTransactionalZomloaSms({
      phone: courier.phone,
      message: `BKO-Livraison : Nouvelle mission ${updated.tracking_number} (${updated.pickup_quartier} -> ${updated.delivery_quartier}).`,
      category: 'mission_update',
      orderId,
      userId: courier.user_id || null,
    });

    void sendAndLogTransactionalZomloaSms({
      phone: updated.client_phone || updated.pickup_contact_phone,
      message: `BKO-Livraison : Le livreur ${courier.full_name} a ete affecte a votre commande ${updated.tracking_number}.`,
      category: 'mission_update',
      orderId,
      userId: updated.user_id || null,
    });

    res.status(200).json({ success: true, order: updated });
    return;
  }

  res.status(200).json({ success: true });
});

// -----------------------------------------------------------------------------
// 5. TRANSACTION ATOMIQUE D'ACCEPTATION DE MISSION (ANTI-CONCURRENCE)
// -----------------------------------------------------------------------------
app.post('/api/orders/accept-mission', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur') {
    res.status(403).json({
      success: false,
      error_code: 'FORBIDDEN_ROLE',
      message: 'Seul un compte livreur agréé peut accepter une mission.',
    });
    return;
  }

  const { orderId, courierId } = req.body;
  const effectiveCourierId = authCheck.user.courierId || courierId;

  if (!orderId || !effectiveCourierId) {
    res.status(400).json({ success: false, error: 'Paramètres orderId et dossier livreur obligatoires.' });
    return;
  }

  if (authCheck.user.courierId && courierId && courierId !== authCheck.user.courierId) {
    res.status(403).json({ success: false, message: 'Usurpation d’identifiant livreur détectée.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const [{ data: ordRow }, { data: courRow }] = await Promise.all([
      supabaseAdmin
        .from('orders')
        .select('id, tracking_number, payment_method, payment_status, delivery_fee_fcfa')
        .eq('id', orderId)
        .maybeSingle(),
      supabaseAdmin
        .from('couriers')
        .select('id, full_name, phone, status, commission_rate_percent')
        .eq('id', effectiveCourierId)
        .maybeSingle(),
    ]);
    if (ordRow && courRow) {
      const gateRes = await evaluateCourierCashDeliveryGate({
        source: 'supabase',
        courier: courRow as any,
        order: ordRow as any,
      });
      if (!gateRes.allowed && gateRes.blockPayload) {
        res.status(403).json({
          success: false,
          error_code: 'INSUFFICIENT_WALLET_BALANCE',
          ...gateRes.blockPayload,
        });
        return;
      }
    }

    const { data: initialRpcRes, error: rpcErr } = await supabaseAdmin.rpc('accept_order_mission', {
      p_order_id: orderId,
      p_courier_id: effectiveCourierId,
    });
    let rpcRes: any = initialRpcRes;

    if (!rpcErr && rpcRes?.error_code === 'AUTH_REQUIRED') {
      const { data: courierRow } = await supabaseAdmin
        .from('couriers')
        .select('*')
        .eq('id', effectiveCourierId)
        .maybeSingle();

      if (!courierRow || courierRow.status !== 'approuve' || courierRow.is_active === false) {
        res.status(403).json({
          success: false,
          error_code: 'COURIER_NOT_APPROVED',
          message: 'Livreur non validé ou inactif. Seul un livreur agréé peut accepter des courses.',
        });
        return;
      }

      const { data: ordBefore } = await supabaseAdmin
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (!ordBefore) {
        res.status(404).json({
          success: false,
          error_code: 'ORDER_NOT_FOUND',
          message: 'Commande introuvable.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextHistory = [
        ...(Array.isArray(ordBefore.status_history) ? ordBefore.status_history : []),
        {
          status: 'livreur_affecte',
          changed_at: nowIso,
          changed_by_name: courierRow.full_name,
          changed_by_id: courierRow.user_id,
          note: 'Mission acceptée par le livreur',
        },
      ];

      const { data: updatedOrder, error: updErr } = await supabaseAdmin
        .from('orders')
        .update({
          courier_id: courierRow.id,
          courier_name: courierRow.full_name,
          courier_phone: courierRow.phone,
          status: 'livreur_affecte',
          accepted_at: nowIso,
          updated_at: nowIso,
          status_history: nextHistory,
        })
        .eq('id', orderId)
        .is('courier_id', null)
        .in('status', ['en_attente', 'confirmee'])
        .select('*')
        .maybeSingle();

      if (updErr) {
        res.status(500).json({ success: false, message: 'Erreur lors de la prise en charge de la mission.' });
        return;
      }
      if (!updatedOrder) {
        res.status(409).json({
          success: false,
          error_code: 'MISSION_UNAVAILABLE',
          message: 'Cette commande a déjà été acceptée par un autre livreur ou n’est plus disponible.',
        });
        return;
      }

      try {
        await supabaseAdmin.from('audit_logs').insert([
          {
            user_id: courierRow.user_id || authCheck.user.id,
            user_email: courierRow.email || authCheck.user.email || courierRow.phone,
            user_role: 'livreur',
            action: 'MISSION_ACCEPTED',
            entity_type: 'order',
            entity_id: String(updatedOrder.id),
            details: `Mission ${updatedOrder.tracking_number} acceptée par le livreur ${courierRow.full_name} (${courierRow.phone})`,
          },
        ]);
      } catch {
        // non-blocking audit log
      }

      if (updatedOrder.user_id) {
        try {
          await supabaseAdmin.from('notifications').insert([
            {
              user_id: updatedOrder.user_id,
              type: 'commande_affectee',
              title: 'Livreur en route pour votre colis',
              message: `Votre commande ${updatedOrder.tracking_number} a été prise en charge par ${courierRow.full_name} (${courierRow.phone})`,
              order_id: updatedOrder.id,
            },
          ]);
        } catch {
          // non-blocking notification
        }
      }

      rpcRes = { success: true, order: updatedOrder };
    }

    if (rpcErr) {
      res.status(500).json({ success: false, message: 'Erreur lors de la prise en charge de la mission.' });
      return;
    }
    if (!rpcRes?.success) {
      res.status(rpcRes?.error_code === 'COURIER_NOT_APPROVED' ? 403 : 409).json({
        success: false,
        error_code: rpcRes?.error_code || 'ALREADY_ASSIGNED',
        message: rpcRes?.message || 'Mission indisponible.',
      });
      return;
    }
    if (rpcRes?.order) {
      const acceptedInfo = parseOrderServiceInfo(rpcRes.order);
      void sendAndLogTransactionalZomloaSms({
        phone: rpcRes.order.client_phone || rpcRes.order.pickup_contact_phone,
        message: acceptedInfo.isTaxi
          ? `BKO-Livraison : Votre course Taxi ${rpcRes.order.tracking_number} a ete acceptee par ${rpcRes.order.courier_name || 'un chauffeur'}.`.trim()
          : `BKO-Livraison : Votre commande ${rpcRes.order.tracking_number} a ete acceptee par le livreur ${rpcRes.order.courier_name || ''}.`.trim(),
        category: 'mission_update',
        orderId,
        userId: rpcRes.order.user_id || null,
      });
    }
    res.status(200).json({
      success: true,
      message: 'Mission acceptée avec succès et attribuée à votre compte.',
      order: enrichOrderWithGeo(stripOrderSecretsForCourier(rpcRes.order)),
      orderId,
      courierId: effectiveCourierId,
    });
    return;
  }

  const registeredCourier = serverCouriers.get(effectiveCourierId);
  if (!registeredCourier || registeredCourier.user_id !== authCheck.user.id || registeredCourier.status !== 'approuve') {
    res.status(403).json({
      success: false,
      error_code: 'COURIER_NOT_APPROVED',
      message: 'Livreur non approuvé par l’administration. Vous ne pouvez pas accepter de mission.',
    });
    return;
  }

  const existingOrder = serverOrders.get(orderId);
  if (!existingOrder) {
    res.status(404).json({
      success: false,
      error_code: 'ORDER_NOT_FOUND',
      message: 'Commande introuvable sur le serveur.',
    });
    return;
  }

  if (existingOrder.courier_id && existingOrder.courier_id !== effectiveCourierId) {
    res.status(409).json({
      success: false,
      error_code: 'ALREADY_ASSIGNED',
      message: 'Cette mission a déjà été acceptée par un autre livreur.',
    });
    return;
  }

  if (existingOrder.courier_id === effectiveCourierId && existingOrder.status === 'livreur_affecte') {
    res.status(409).json({
      success: false,
      error_code: 'ALREADY_ASSIGNED',
      message: 'Vous avez déjà accepté cette mission.',
    });
    return;
  }

  if (!['en_attente', 'confirmee'].includes(existingOrder.status)) {
    res.status(409).json({
      success: false,
      error_code: 'MISSION_UNAVAILABLE',
      message: 'Cette commande n’est plus disponible pour acceptation.',
    });
    return;
  }

  const localGateRes = await evaluateCourierCashDeliveryGate({
    source: 'local',
    courier: registeredCourier as any,
    order: existingOrder as any,
  });
  if (!localGateRes.allowed && localGateRes.blockPayload) {
    res.status(403).json({
      success: false,
      error_code: 'INSUFFICIENT_WALLET_BALANCE',
      ...localGateRes.blockPayload,
    });
    return;
  }

  const now = new Date().toISOString();
  existingOrder.courier_id = registeredCourier.id;
  existingOrder.courier_name = registeredCourier.full_name;
  existingOrder.courier_phone = registeredCourier.phone;
  existingOrder.status = 'livreur_affecte';
  existingOrder.accepted_at = now;
  existingOrder.updated_at = now;
  existingOrder.status_history.push({
    status: 'livreur_affecte',
    changed_at: now,
    changed_by_name: registeredCourier.full_name,
    changed_by_id: registeredCourier.id,
    note: `Mission acceptée par ${registeredCourier.full_name}`,
  });

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: 'livreur',
    action: 'MISSION_ACCEPTED',
    entity_type: 'order',
    entity_id: existingOrder.id,
    details: `Mission ${existingOrder.tracking_number} attribuée exclusivement à ${registeredCourier.full_name}`,
  });

  const acceptedInfoLocal = parseOrderServiceInfo(existingOrder);
  void sendAndLogTransactionalZomloaSms({
    phone: existingOrder.client_phone || existingOrder.pickup_contact_phone,
    message: acceptedInfoLocal.isTaxi
      ? `BKO-Livraison : Votre course Taxi ${existingOrder.tracking_number} a ete prise en charge par ${registeredCourier.full_name}.`
      : `BKO-Livraison : Votre commande ${existingOrder.tracking_number} a ete prise en charge par le livreur ${registeredCourier.full_name}.`,
    category: 'mission_update',
    orderId: existingOrder.id,
    userId: existingOrder.user_id,
  });

  res.status(200).json({
    success: true,
    message: 'Mission acceptée avec succès et attribuée à votre compte.',
    order: enrichOrderWithGeo(stripOrderSecretsForCourier(existingOrder)),
    orderId,
    courierId: registeredCourier.id,
    acceptedAt: now,
  });
});

// -----------------------------------------------------------------------------
// 6. PROGRESSION ÉTAPE PAR ÉTAPE (Ramassage -> En livraison)
// -----------------------------------------------------------------------------
app.post('/api/orders/update-status', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const { orderId, newStatus, note } = req.body;
  if (!orderId || !newStatus) {
    res.status(400).json({ success: false, error: 'orderId et newStatus requis.' });
    return;
  }

  if (newStatus === 'livree') {
    res.status(400).json({
      success: false,
      error: 'La confirmation finale nécessite le code OTP client via /api/orders/confirm-delivery-otp.',
    });
    return;
  }

  const isAdmin = ['admin', 'gestionnaire'].includes(authCheck.user.role);

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: ord } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).maybeSingle();
    if (!ord) {
      res.status(404).json({ success: false, error: 'Commande introuvable.' });
      return;
    }

    if (!isAdmin && (authCheck.user.role !== 'livreur' || ord.courier_id !== authCheck.user.courierId)) {
      res.status(403).json({
        success: false,
        error: 'Action refusée : vous n’êtes pas le livreur affecté à cette commande.',
      });
      return;
    }

    if (!isValidStatusTransition(ord.status, newStatus)) {
      res.status(400).json({
        success: false,
        error: `Transition de statut interdite : ${ord.status} -> ${newStatus}.`,
      });
      return;
    }

    if (!isAdmin && ['recuperation_effectuee', 'en_livraison'].includes(newStatus) && ord.courier_id) {
      const { data: gateCourierRow } = await supabaseAdmin
        .from('couriers')
        .select('id, full_name, phone, status, commission_rate_percent')
        .eq('id', ord.courier_id)
        .maybeSingle();
      if (gateCourierRow) {
        const stepGate = await evaluateCourierCashDeliveryGate({
          source: 'supabase',
          courier: gateCourierRow as any,
          order: ord as any,
          excludeOrderId: ord.id,
        });
        if (!stepGate.allowed && stepGate.blockPayload) {
          res.status(403).json({
            success: false,
            error_code: 'INSUFFICIENT_WALLET_BALANCE',
            ...stepGate.blockPayload,
          });
          return;
        }
      }
    }

    const { data: initialRpcRes, error: rpcErr } = await supabaseAdmin.rpc('update_order_mission_step', {
      p_order_id: orderId,
      p_courier_id: ord.courier_id,
      p_new_status: newStatus,
      p_note: note ? sanitizeText(note, 200) : null,
    });
    let rpcRes: any = initialRpcRes;

    if (!rpcErr && rpcRes?.error_code === 'AUTH_REQUIRED') {
      if (!['recuperation_effectuee', 'en_livraison'].includes(newStatus)) {
        res.status(400).json({
          success: false,
          error: 'Transition de statut non autorisée via cette fonction.',
        });
        return;
      }

      const { data: courierRow } = ord.courier_id
        ? await supabaseAdmin.from('couriers').select('*').eq('id', ord.courier_id).maybeSingle()
        : { data: null };

      if (!isAdmin && (!courierRow || courierRow.status !== 'approuve' || courierRow.is_active === false)) {
        res.status(403).json({ success: false, error: 'Livreur non approuvé.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const safeNote = note ? sanitizeText(note, 200) : null;
      const actorName = courierRow?.full_name || authCheck.user.full_name || 'Opérateur BKO';
      const actorUserId = courierRow?.user_id || authCheck.user.id;
      const nextHistory = [
        ...(Array.isArray(ord.status_history) ? ord.status_history : []),
        {
          status: newStatus,
          changed_at: nowIso,
          changed_by_name: actorName,
          changed_by_id: actorUserId,
          note: safeNote || newStatus,
        },
      ];

      let updateQuery = supabaseAdmin
        .from('orders')
        .update({
          status: newStatus,
          updated_at: nowIso,
          status_history: nextHistory,
        })
        .eq('id', orderId)
        .eq('status', ord.status);
      if (ord.courier_id) {
        updateQuery = updateQuery.eq('courier_id', ord.courier_id);
      }
      const { data: updatedOrder, error: updErr } = await updateQuery.select('*').maybeSingle();

      if (updErr || !updatedOrder) {
        res.status(400).json({
          success: false,
          error: 'Transition impossible ou mission modifiée simultanément.',
        });
        return;
      }

      try {
        await supabaseAdmin.from('order_status_history').insert([
          {
            order_id: updatedOrder.id,
            status: newStatus,
            note: safeNote,
            changed_by_id: actorUserId,
            changed_by_name: actorName,
          },
        ]);
      } catch {
        // non-blocking status history
      }

      if (updatedOrder.user_id) {
        try {
          await supabaseAdmin.from('notifications').insert([
            {
              user_id: updatedOrder.user_id,
              type: 'statut_change',
              title: `Suivi ${updatedOrder.tracking_number} : ${String(newStatus).replace(/_/g, ' ')}`,
              message: safeNote || 'Votre colis progresse vers sa destination.',
              order_id: updatedOrder.id,
            },
          ]);
        } catch {
          // non-blocking notification
        }
      }

      rpcRes = { success: true, order: updatedOrder };
    }

    if (rpcErr || !rpcRes?.success) {
      res.status(400).json({ success: false, error: rpcRes?.message || 'Transition refusée.' });
      return;
    }

    if (newStatus === 'recuperation_effectuee' || newStatus === 'en_livraison') {
      const ordInfo = parseOrderServiceInfo(ord);
      const targetPhone =
        newStatus === 'en_livraison'
          ? ord.delivery_contact_phone || ord.client_phone
          : ord.client_phone || ord.pickup_contact_phone;
      const msg = ordInfo.isTaxi
        ? newStatus === 'en_livraison'
          ? `BKO-Livraison : Votre trajet Taxi ${ord.tracking_number} est en cours vers ${ord.delivery_quartier}.`
          : `BKO-Livraison : Prise en charge Taxi ${ord.tracking_number} confirmee.`
        : newStatus === 'en_livraison'
        ? `BKO-Livraison : Votre colis ${ord.tracking_number} est en cours de livraison.`
        : `BKO-Livraison : Votre colis ${ord.tracking_number} a ete recupere par le livreur.`;
      void sendAndLogTransactionalZomloaSms({
        phone: targetPhone,
        message: msg,
        category: 'mission_update',
        orderId,
        userId: ord.user_id || null,
      });
    }

    res.status(200).json({
      success: true,
      order: enrichOrderWithGeo(isAdmin ? rpcRes.order : stripOrderSecretsForCourier(rpcRes.order)),
    });
    return;
  }

  const order = serverOrders.get(orderId);
  if (!order) {
    res.status(404).json({ success: false, error: 'Commande introuvable.' });
    return;
  }

  if (!isAdmin && (authCheck.user.role !== 'livreur' || order.courier_id !== authCheck.user.courierId)) {
    res.status(403).json({
      success: false,
      error: 'Action refusée : vous n’êtes pas le livreur affecté à cette commande.',
    });
    return;
  }

  if (!isValidStatusTransition(order.status, newStatus)) {
    res.status(400).json({
      success: false,
      error: `Transition de statut interdite : ${order.status} -> ${newStatus}.`,
    });
    return;
  }

  if (!isAdmin && ['recuperation_effectuee', 'en_livraison'].includes(newStatus) && order.courier_id) {
    const localStepCourier = serverCouriers.get(order.courier_id);
    if (localStepCourier) {
      const localStepGate = await evaluateCourierCashDeliveryGate({
        source: 'local',
        courier: localStepCourier as any,
        order: order as any,
        excludeOrderId: order.id,
      });
      if (!localStepGate.allowed && localStepGate.blockPayload) {
        res.status(403).json({
          success: false,
          error_code: 'INSUFFICIENT_WALLET_BALANCE',
          ...localStepGate.blockPayload,
        });
        return;
      }
    }
  }

  const now = new Date().toISOString();
  order.status = newStatus;
  order.updated_at = now;
  order.status_history.push({
    status: newStatus,
    changed_at: now,
    changed_by_name: authCheck.user.full_name || order.courier_name || 'Opérateur BKO',
    changed_by_id: authCheck.user.id,
    note: sanitizeText(note) || `Passage au statut ${newStatus}`,
  });

  if (newStatus === 'recuperation_effectuee' || newStatus === 'en_livraison') {
    const localOrdInfo = parseOrderServiceInfo(order);
    const targetPhone =
      newStatus === 'en_livraison'
        ? order.delivery_contact_phone || order.client_phone
        : order.client_phone || order.pickup_contact_phone;
    const msg = localOrdInfo.isTaxi
      ? newStatus === 'en_livraison'
        ? `BKO-Livraison : Votre trajet Taxi ${order.tracking_number} est en cours vers ${order.delivery_quartier}.`
        : `BKO-Livraison : Prise en charge Taxi ${order.tracking_number} confirmee.`
      : newStatus === 'en_livraison'
      ? `BKO-Livraison : Votre colis ${order.tracking_number} est en cours de livraison.`
      : `BKO-Livraison : Votre colis ${order.tracking_number} a ete recupere par le livreur.`;
    void sendAndLogTransactionalZomloaSms({
      phone: targetPhone,
      message: msg,
      category: 'mission_update',
      orderId: order.id,
      userId: order.user_id,
    });
  }

  res.status(200).json({
    success: true,
    order: enrichOrderWithGeo(isAdmin ? order : stripOrderSecretsForCourier(order)),
  });
});

// -----------------------------------------------------------------------------
// 7. CONFIRMATION FINALE DE LIVRAISON AVEC CODE OTP CLIENT (4 CHIFFRES)
// -----------------------------------------------------------------------------
async function handleOtpDeliveryConfirmation(req: Request, res: Response) {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur') {
    res.status(403).json({ success: false, message: 'Seul le livreur assigné peut clôturer une livraison.' });
    return;
  }

  const { orderId } = req.body;
  const submittedOtp = String(req.body.otpCode || req.body.confirmationCode || '').trim();
  const courierId = authCheck.user.courierId || req.body.courierId;

  if (!orderId || !courierId || !submittedOtp) {
    res.status(400).json({ success: false, error: 'orderId et otpCode requis.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: initialRpcRes, error: rpcErr } = await supabaseAdmin.rpc('confirm_order_delivery_otp', {
      p_order_id: orderId,
      p_courier_id: courierId,
      p_otp_code: submittedOtp,
    });
    let rpcRes: any = initialRpcRes;

    if (!rpcErr && rpcRes?.error_code === 'AUTH_REQUIRED') {
      const { data: courierRow } = await supabaseAdmin
        .from('couriers')
        .select('*')
        .eq('id', courierId)
        .maybeSingle();

      if (!courierRow || courierRow.status !== 'approuve' || courierRow.is_active === false) {
        res.status(403).json({
          success: false,
          error_code: 'COURIER_NOT_APPROVED',
          message: 'Livreur non approuvé.',
        });
        return;
      }

      const { data: orderRow } = await supabaseAdmin
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .eq('courier_id', courierId)
        .maybeSingle();

      if (!orderRow) {
        res.status(403).json({
          success: false,
          error_code: 'ORDER_NOT_ASSIGNED',
          message: 'Commande introuvable ou non attribuée à ce livreur.',
        });
        return;
      }

      if (orderRow.status !== 'en_livraison') {
        res.status(400).json({
          success: false,
          error_code: 'INVALID_STATUS',
          message: 'La commande doit être au statut "en livraison" pour être clôturée.',
        });
        return;
      }

      const expectedOtp = String(orderRow.otp_code || orderRow.confirmation_code || '').trim();
      const otpMatches =
        expectedOtp.length > 0 &&
        expectedOtp.length === submittedOtp.length &&
        crypto.timingSafeEqual(Buffer.from(expectedOtp, 'utf8'), Buffer.from(submittedOtp, 'utf8'));

      if (!otpMatches) {
        res.status(403).json({
          success: false,
          error_code: 'INVALID_OTP',
          message: 'Code OTP client invalide. Demandez les 4 chiffres au destinataire.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextHistory = [
        ...(Array.isArray(orderRow.status_history) ? orderRow.status_history : []),
        {
          status: 'livree',
          changed_at: nowIso,
          changed_by_name: courierRow.full_name,
          changed_by_id: courierRow.user_id,
          note: 'Livraison confirmée par code OTP client.',
        },
      ];

      const { data: deliveredOrder, error: updErr } = await supabaseAdmin
        .from('orders')
        .update({
          status: 'livree',
          delivered_at: nowIso,
          updated_at: nowIso,
          ...(orderRow.payment_method === 'especes' ? { payment_status: 'paye' } : {}),
          status_history: nextHistory,
        })
        .eq('id', orderId)
        .eq('courier_id', courierId)
        .eq('status', 'en_livraison')
        .select('*')
        .maybeSingle();

      if (updErr || !deliveredOrder) {
        res.status(400).json({
          success: false,
          error_code: 'INVALID_STATUS',
          message: 'Impossible de clôturer cette commande (statut modifié simultanément).',
        });
        return;
      }

      const ratePercent = Number(courierRow.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT);
      const earnings = Math.round(Number(deliveredOrder.delivery_fee_fcfa || 0) * (ratePercent / 100));

      try {
        await supabaseAdmin
          .from('couriers')
          .update({
            total_deliveries: Number(courierRow.total_deliveries || 0) + 1,
            total_earnings_fcfa: Number(courierRow.total_earnings_fcfa || 0) + earnings,
          })
          .eq('id', courierId);
      } catch {
        // non-blocking courier counter update
      }

      if (deliveredOrder.payment_method === 'especes') {
        try {
          await supabaseAdmin
            .from('payments')
            .update({
              status: 'paye',
              collected_by_courier_id: courierId,
              received_at: nowIso,
              notes: `Encaissé en espèces par ${courierRow.full_name} (OTP vérifié)`,
            })
            .eq('order_id', orderId);
        } catch {
          // non-blocking payment update
        }
      }

      try {
        await supabaseAdmin.from('order_status_history').insert([
          {
            order_id: deliveredOrder.id,
            status: 'livree',
            note: 'Livraison clôturée avec validation OTP',
            changed_by_id: courierRow.user_id,
            changed_by_name: courierRow.full_name,
          },
        ]);
      } catch {
        // non-blocking history
      }

      try {
        await supabaseAdmin.from('audit_logs').insert([
          {
            user_id: courierRow.user_id || authCheck.user.id,
            user_email: courierRow.email || authCheck.user.email || courierRow.phone,
            user_role: 'livreur',
            action: 'DELIVERY_CONFIRMED_OTP',
            entity_type: 'order',
            entity_id: String(deliveredOrder.id),
            details: `Livraison ${deliveredOrder.tracking_number} confirmée avec OTP par ${courierRow.full_name}. Commission: ${earnings} FCFA`,
          },
        ]);
      } catch {
        // non-blocking audit
      }

      if (deliveredOrder.user_id) {
        try {
          await supabaseAdmin.from('notifications').insert([
            {
              user_id: deliveredOrder.user_id,
              type: 'livraison_terminee',
              title: `Colis ${deliveredOrder.tracking_number} livré avec succès`,
              message: "La remise a été certifiée par code OTP. Merci d'utiliser BKO-Livraison !",
              order_id: deliveredOrder.id,
            },
          ]);
        } catch {
          // non-blocking notification
        }
      }

      rpcRes = {
        success: true,
        order: deliveredOrder,
        courier_earnings_fcfa: earnings,
      };
    }

    if (rpcErr) {
      res.status(500).json({ success: false, message: 'Erreur lors de la validation OTP.' });
      return;
    }
    if (!rpcRes?.success) {
      const code = rpcRes?.error_code;
      const status = code === 'INVALID_STATUS' ? 400 : 403;
      res.status(status).json({
        success: false,
        error_code: code || 'INVALID_OTP',
        message: rpcRes?.message || 'Code OTP invalide.',
      });
      return;
    }
    const otpOrderInfo = parseOrderServiceInfo(rpcRes?.order || {});
    if (rpcRes?.order) {
      void sendAndLogTransactionalZomloaSms({
        phone: rpcRes.order.client_phone || rpcRes.order.pickup_contact_phone,
        message: otpOrderInfo.isTaxi
          ? `BKO-Livraison : Course Taxi ${rpcRes.order.tracking_number} terminee avec succes. Merci de votre confiance.`
          : `BKO-Livraison : Commande ${rpcRes.order.tracking_number} livree avec succes. Merci de votre confiance.`,
        category: 'mission_update',
        orderId,
        userId: rpcRes.order.user_id || null,
      });
    }
    res.status(200).json({
      success: true,
      message: otpOrderInfo.isTaxi
        ? 'Course Taxi clôturée avec succès via le code OTP client !'
        : 'Livraison confirmée avec succès via le code OTP client !',
      deliveredAt: rpcRes.order?.delivered_at,
      order: enrichOrderWithGeo(stripOrderSecretsForCourier(rpcRes.order)),
      courierEarningsFcfa: Number(rpcRes.courier_earnings_fcfa || 0),
    });
    return;
  }

  const order = serverOrders.get(orderId);
  if (!order) {
    res.status(404).json({ success: false, error: 'Commande introuvable.' });
    return;
  }

  if (order.courier_id !== courierId) {
    res.status(403).json({
      success: false,
      error_code: 'UNAUTHORIZED_COURIER',
      message: 'Seul le livreur assigné peut clôturer cette mission.',
    });
    return;
  }

  if (order.status !== 'en_livraison') {
    res.status(400).json({
      success: false,
      error_code: 'INVALID_STATUS',
      message: 'La course doit être au statut "En livraison" avant validation par OTP.',
    });
    return;
  }

  const expectedOtp = (order.otp_code || order.confirmation_code || '').trim();
  if (expectedOtp !== submittedOtp) {
    res.status(403).json({
      success: false,
      error_code: 'INVALID_OTP',
      message: 'Code OTP client invalide. Demandez le code à 4 chiffres au client/destinataire.',
    });
    return;
  }

  const now = new Date().toISOString();
  order.status = 'livree';
  order.delivered_at = now;
  order.updated_at = now;
  if (order.payment_method === 'especes') {
    order.payment_status = 'paye';
  }
  order.status_history.push({
    status: 'livree',
    changed_at: now,
    changed_by_name: order.courier_name || 'Livreur',
    changed_by_id: courierId,
    note: 'Livraison finale certifiée par code OTP client.',
  });

  const courier = serverCouriers.get(courierId);
  const earnings = Math.round(
    order.delivery_fee_fcfa *
      ((courier?.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT) / 100)
  );
  if (courier) {
    courier.total_deliveries += 1;
    courier.total_earnings_fcfa += earnings;
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: 'livreur',
    action: 'DELIVERY_CONFIRMED_OTP',
    entity_type: 'order',
    entity_id: order.id,
    details: `Commande ${order.tracking_number} livrée (OTP validé). Commission livreur: ${earnings} FCFA`,
  });

  const localOtpOrderInfo = parseOrderServiceInfo(order);
  void sendAndLogTransactionalZomloaSms({
    phone: order.client_phone || order.pickup_contact_phone,
    message: localOtpOrderInfo.isTaxi
      ? `BKO-Livraison : Course Taxi ${order.tracking_number} terminee avec succes. Merci de votre confiance.`
      : `BKO-Livraison : Commande ${order.tracking_number} livree avec succes. Merci de votre confiance.`,
    category: 'mission_update',
    orderId: order.id,
    userId: order.user_id,
  });

  res.status(200).json({
    success: true,
    message: localOtpOrderInfo.isTaxi
      ? 'Course Taxi clôturée avec succès via le code OTP client !'
      : 'Livraison confirmée avec succès via le code OTP client !',
    deliveredAt: now,
    order: enrichOrderWithGeo(stripOrderSecretsForCourier(order)),
    courierEarningsFcfa: earnings,
  });
}

app.post('/api/orders/confirm-delivery-otp', handleOtpDeliveryConfirmation);
app.post('/api/orders/confirm-delivery-cod', handleOtpDeliveryConfirmation);

// -----------------------------------------------------------------------------
// 8. Opérations Administrateur & Comptabilité protégées
// -----------------------------------------------------------------------------
app.post('/api/payments/reconcile-cash', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès refusé : rôle admin ou comptable requis.' });
    return;
  }

  const { paymentId, notes } = req.body;
  if (!paymentId) {
    res.status(400).json({ success: false, error: 'paymentId requis' });
    return;
  }

  const now = new Date().toISOString();
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const updateData: Record<string, any> = { reconciled_by_admin: true, reconciled_at: now };
    if (notes) updateData.notes = sanitizeText(notes, 300);
    const { error: recErr } = await supabaseAdmin.from('payments').update(updateData).eq('id', paymentId);
    if (recErr) {
      res.status(500).json({ success: false, error: 'Impossible de rapprocher cet encaissement.' });
      return;
    }
    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: authCheck.user.id,
          user_email: authCheck.user.email,
          user_role: authCheck.user.role,
          action: 'CASH_RECONCILED',
          entity_type: 'payment',
          entity_id: paymentId,
          details: 'Versement espèces vérifié en caisse centrale',
        },
      ]);
    } catch {
      // non-blocking audit
    }
  } else {
    const payment = serverPayments.get(paymentId);
    if (payment) {
      payment.reconciled_by_admin = true;
      payment.reconciled_at = now;
    }
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: authCheck.user.role,
    action: 'CASH_RECONCILED',
    entity_type: 'payment',
    entity_id: paymentId,
    details: 'Versement espèces vérifié en caisse centrale',
  });

  res.status(200).json({
    success: true,
    message: 'Encaissement d’espèces rapproché en caisse avec succès.',
    paymentId,
    reconciledAt: now,
  });
});

app.post('/api/payments/validate-status', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès refusé.' });
    return;
  }

  const { paymentId, status, transactionRef, notes } = req.body;
  if (!paymentId || !['paye', 'echoue', 'rembourse'].includes(status)) {
    res.status(400).json({ success: false, error: 'Paramètres invalides.' });
    return;
  }

  const now = new Date().toISOString();
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: payRow, error: payErr } = await supabaseAdmin
      .from('payments')
      .update({
        status,
        transaction_ref: transactionRef ? sanitizeText(transactionRef, 120) : undefined,
        received_at: status === 'paye' ? now : undefined,
        notes: notes ? sanitizeText(notes, 300) : undefined,
        verified_by: authCheck.user.id,
      })
      .eq('id', paymentId)
      .select('order_id')
      .maybeSingle();

    if (payErr) {
      res.status(500).json({ success: false, error: 'Échec de mise à jour du paiement.' });
      return;
    }

    if (payRow?.order_id && status === 'paye') {
      await supabaseAdmin.from('orders').update({ payment_status: 'paye', updated_at: now }).eq('id', payRow.order_id);
    }

    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: authCheck.user.id,
          user_email: authCheck.user.email,
          user_role: authCheck.user.role,
          action: 'PAYMENT_STATUS_VERIFIED',
          entity_type: 'payment',
          entity_id: paymentId,
          details: `Statut paiement -> ${status}`,
        },
      ]);
    } catch {
      // non-blocking audit
    }
  } else {
    const localPay = serverPayments.get(paymentId);
    if (localPay) {
      localPay.status = status;
      if (transactionRef) localPay.transaction_ref = sanitizeText(transactionRef, 120);
      if (status === 'paye') localPay.received_at = now;
    }
  }

  res.status(200).json({ success: true });
});

// Création d'une facture Orange Money via PayDunya (strictement serveur)
app.post('/api/payments/create-invoice', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  const orderId = String(req.body?.orderId || '').trim();
  if (!orderId) {
    res.status(400).json({ success: false, error: 'Identifiant de commande requis.' });
    return;
  }

  let orderRecord: any = serverOrders.get(orderId) || null;
  if (!orderRecord && authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).maybeSingle();
    orderRecord = data || null;
  }

  if (!orderRecord) {
    res.status(404).json({ success: false, error: 'Commande introuvable.' });
    return;
  }

  const isPrivileged = ['admin', 'gestionnaire', 'comptable'].includes(authCheck.user.role);
  if (!isPrivileged && orderRecord.user_id !== authCheck.user.id) {
    res.status(403).json({ success: false, error: 'Accès refusé à cette commande.' });
    return;
  }

  if (orderRecord.payment_method === 'especes') {
    const cashRes = await codAdapter.createInvoice({
      orderId: orderRecord.id,
      trackingNumber: orderRecord.tracking_number,
      amountFcfa: Number(orderRecord.delivery_fee_fcfa || 0),
      clientName: orderRecord.client_name,
      clientPhone: orderRecord.client_phone,
    });
    res.status(200).json(cashRes);
    return;
  }

  res.status(410).json({
    success: false,
    disabled: true,
    error: 'Le paiement Orange Money est désactivé. Toutes les livraisons sont réglées en espèces (COD).',
  });
});

// Notification IPN PayDunya avec vérification cryptographique SHA-512
app.post('/api/payments/paydunya/ipn', async (req: Request, res: Response) => {
  const paydunyaCfg = resolvePayDunyaConfig(process.env);
  const ipnData = req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body;
  const receivedHash = ipnData?.hash || req.body?.hash;

  if (!verifyPayDunyaIpnSignature(receivedHash, paydunyaCfg.masterKey)) {
    socStore.recordIncident({
      category: 'PAYMENT_ANOMALY',
      severity: 'HIGH',
      source: '/api/payments/paydunya/ipn',
      title: 'Signature IPN PayDunya invalide rejetée',
      description: 'Une notification webhook PayDunya a été bloquée en raison d’une signature SHA-512 invalide.',
      recommended_action: 'Vérifier la configuration PAYDUNYA_MASTER_KEY et l’origine de l’appel webhook.',
      fingerprint: 'paydunya-invalid-ipn-sig',
      createAlert: true,
    });
    res.status(403).json({ success: false, error: 'Signature IPN PayDunya invalide.' });
    return;
  }

  const orderId = String(ipnData?.custom_data?.order_id || '').trim();
  const statusRaw = String(ipnData?.status || '').toLowerCase();
  const invoiceToken = String(ipnData?.invoice?.token || ipnData?.token || '').trim();
  const now = new Date().toISOString();

  if (orderId && statusRaw === 'completed') {
    const localOrder = serverOrders.get(orderId);
    if (localOrder) {
      localOrder.payment_status = 'paye';
      localOrder.updated_at = now;
    }
    for (const p of serverPayments.values()) {
      if (p.order_id === orderId) {
        p.status = 'paye';
        p.webhook_verified = true;
        if (invoiceToken) p.transaction_ref = invoiceToken;
        p.received_at = now;
      }
    }

    if (hasSupabaseServerAdmin()) {
      try {
        const supabaseAdmin = createAdminClient();
        await supabaseAdmin
          .from('orders')
          .update({ payment_status: 'paye', payment_provider: 'paydunya', updated_at: now })
          .eq('id', orderId);
        await supabaseAdmin
          .from('payments')
          .update({
            status: 'paye',
            provider: 'paydunya',
            webhook_verified: true,
            ...(invoiceToken ? { transaction_ref: invoiceToken } : {}),
            received_at: now,
          })
          .eq('order_id', orderId);
        await supabaseAdmin.from('payment_events').insert([
          {
            id: crypto.randomUUID(),
            order_id: orderId,
            provider: 'paydunya',
            event_type: 'ipn_completed',
            provider_token: invoiceToken || null,
            raw_payload: ipnData,
            verified: true,
            processed: true,
          },
        ]);
      } catch {
        // ignore schema differences
      }
    }
  }

  res.status(200).json({ success: true });
});

async function loadWalletDataForServer(source: 'supabase' | 'local'): Promise<{
  couriers: any[];
  orders: any[];
  payments: any[];
  events: CourierWalletEvent[];
  topupRequests: CourierTopupRequest[];
  policy: WalletPolicyConfig;
}> {
  const defaultPolicy: WalletPolicyConfig = {
    requirePositiveWalletForCash: false,
    minWalletBalanceFcfa: 0,
    ownerOrangeMoneyNumber: sanitizeMaliOrangeMoneyNumber(process.env.OWNER_ORANGE_MONEY_NUMBER || ''),
  };

  if (source === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const [{ data: couriersData }, { data: ordersData }, { data: paymentsData }, { data: eventsData }] =
      await Promise.all([
        supabaseAdmin
          .from('couriers')
          .select('id, user_id, full_name, phone, status, commission_rate_percent, total_deliveries, total_earnings_fcfa')
          .order('created_at', { ascending: false })
          .limit(500),
        supabaseAdmin
          .from('orders')
          .select('id, tracking_number, courier_id, delivery_fee_fcfa, payment_method, payment_status, status, delivered_at, created_at')
          .neq('status', 'annulee')
          .order('created_at', { ascending: false })
          .limit(1500),
        supabaseAdmin
          .from('payments')
          .select('id, order_id, order_tracking, amount_fcfa, method, status, reconciled_by_admin, created_at')
          .order('created_at', { ascending: false })
          .limit(1000),
        supabaseAdmin
          .from('payment_events')
          .select('id, provider, event_type, provider_token, raw_payload, verified, processed, created_at')
          .eq('provider', 'courier_wallet')
          .order('created_at', { ascending: false })
          .limit(600),
      ]);

    const parsedEvents: CourierWalletEvent[] = [];
    const parsedTopupRequests: CourierTopupRequest[] = [];
    let resolvedPolicy: WalletPolicyConfig = { ...defaultPolicy };
    let policyFound = false;

    for (const row of eventsData || []) {
      const raw = (row as any).raw_payload || {};
      if (row.event_type === 'wallet_policy' && !policyFound) {
        policyFound = true;
        resolvedPolicy = {
          requirePositiveWalletForCash: Boolean(raw.requirePositiveWalletForCash),
          minWalletBalanceFcfa: Number.isFinite(Number(raw.minWalletBalanceFcfa))
            ? Math.round(Number(raw.minWalletBalanceFcfa))
            : 0,
          ownerOrangeMoneyNumber:
            sanitizeMaliOrangeMoneyNumber(raw.ownerOrangeMoneyNumber) ||
            defaultPolicy.ownerOrangeMoneyNumber,
          updatedAt: row.created_at,
        };
        continue;
      }
      if (row.event_type === 'wallet_topup_request') {
        const statusRaw = String(raw.status || '');
        const resolvedStatus: CourierTopupRequest['status'] =
          statusRaw === 'approved' || statusRaw === 'rejected'
            ? statusRaw
            : row.verified
            ? 'approved'
            : row.processed
            ? 'rejected'
            : 'pending';
        parsedTopupRequests.push({
          id: row.id,
          courier_id: String(raw.courier_id || row.provider_token || ''),
          courier_name: String(raw.courier_name || 'Livreur'),
          courier_phone: String(raw.courier_phone || ''),
          order_id: raw.order_id ? String(raw.order_id) : undefined,
          order_tracking: raw.order_tracking ? String(raw.order_tracking) : undefined,
          amount_fcfa: Math.max(0, Math.round(Number(raw.amount_fcfa) || 0)),
          required_commission_fcfa: Number.isFinite(Number(raw.required_commission_fcfa))
            ? Math.max(0, Math.round(Number(raw.required_commission_fcfa)))
            : undefined,
          sender_orange_money_number: String(raw.sender_orange_money_number || ''),
          recipient_orange_money_number: String(raw.recipient_orange_money_number || ''),
          transaction_reference: String(raw.transaction_reference || ''),
          note: raw.note ? String(raw.note) : undefined,
          status: resolvedStatus,
          approved_amount_fcfa: Number.isFinite(Number(raw.approved_amount_fcfa))
            ? Math.max(0, Math.round(Number(raw.approved_amount_fcfa)))
            : undefined,
          rejection_reason: raw.rejection_reason ? String(raw.rejection_reason) : undefined,
          reviewed_by: raw.reviewed_by ? String(raw.reviewed_by) : undefined,
          reviewed_at: raw.reviewed_at ? String(raw.reviewed_at) : undefined,
          created_at: String(raw.created_at || row.created_at),
        });
        continue;
      }
      if (
        row.event_type === 'wallet_topup' ||
        row.event_type === 'courier_payout' ||
        row.event_type === 'cash_commission_settlement'
      ) {
        parsedEvents.push({
          id: row.id,
          courier_id: raw.courier_id || row.provider_token || undefined,
          courier_name: raw.courier_name || undefined,
          event_type: row.event_type as any,
          amount_fcfa: Math.max(0, Math.round(Number(raw.amount_fcfa) || 0)),
          reference: raw.reference || undefined,
          method: raw.method || 'orange_money',
          note: raw.note || undefined,
          created_by: raw.created_by || undefined,
          created_at: row.created_at,
        });
      }
    }

    return {
      couriers: couriersData || [],
      orders: ordersData || [],
      payments: paymentsData || [],
      events: parsedEvents,
      topupRequests: parsedTopupRequests,
      policy: resolvedPolicy,
    };
  }

  return {
    couriers: Array.from(serverCouriers.values()),
    orders: Array.from(serverOrders.values()),
    payments: Array.from(serverPayments.values()),
    events: [...serverWalletEvents].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    topupRequests: [...serverTopupRequests].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    policy: { ...serverWalletPolicy },
  };
}

async function evaluateCourierCashDeliveryGate(params: {
  source: 'supabase' | 'local';
  courier: {
    id: string;
    full_name: string;
    phone: string;
    status: string;
    commission_rate_percent?: number | null;
  };
  order: {
    id: string;
    tracking_number?: string;
    payment_method?: string;
    payment_status?: string;
    delivery_fee_fcfa?: number | null;
  };
  excludeOrderId?: string;
}): Promise<{ allowed: boolean; blockPayload?: WalletMissionBlockInfo }> {
  const walletState = await loadWalletDataForServer(params.source);
  if (!walletState.policy.requirePositiveWalletForCash) {
    return { allowed: true };
  }

  const ledger = computeCourierFinancialLedger({
    courier: params.courier as any,
    orders: walletState.orders,
    walletEvents: walletState.events,
    payments: walletState.payments,
  });

  const reservedInProgressCommissionFcfa = computeReservedInProgressCommissionFcfa({
    courierId: params.courier.id,
    orders: walletState.orders,
    courierCommissionPercent:
      params.courier.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT,
    excludeOrderId: params.excludeOrderId,
  });

  const gate = canAcceptCashMissionWithWallet({
    paymentMethod: String(params.order.payment_method || ''),
    paymentStatus: String(params.order.payment_status || ''),
    deliveryFeeFcfa: Number(params.order.delivery_fee_fcfa || 0),
    courierCommissionPercent: Number(
      params.courier.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT
    ),
    walletBalanceFcfa: ledger.walletBalanceFcfa,
    reservedInProgressCommissionFcfa,
    policy: walletState.policy,
  });

  if (gate.allowed) {
    return { allowed: true };
  }

  const pendingDeposit =
    walletState.topupRequests.find(
      (r) =>
        r.courier_id === params.courier.id &&
        r.status === 'pending' &&
        (!r.order_id || r.order_id === params.order.id)
    ) ||
    walletState.topupRequests.find(
      (r) => r.courier_id === params.courier.id && r.status === 'pending'
    ) ||
    null;

  return {
    allowed: false,
    blockPayload: {
      message:
        gate.reason ||
        'Livraison bloquée : veuillez envoyer les 20 % par Orange Money à l’administration avant de démarrer.',
      orderId: String(params.order.id),
      trackingNumber: params.order.tracking_number,
      deliveryFeeFcfa: Math.max(0, Math.round(Number(params.order.delivery_fee_fcfa || 0))),
      courierRatePercent: gate.courierRatePercent,
      platformRatePercent: gate.platformRatePercent,
      requiredPlatformShareFcfa: gate.requiredPlatformShareFcfa,
      walletBalanceFcfa: ledger.walletBalanceFcfa,
      reservedInProgressCommissionFcfa,
      availableBalanceFcfa: gate.availableBalanceFcfa,
      minWalletBalanceFcfa: walletState.policy.minWalletBalanceFcfa,
      minimumDepositRequiredFcfa: gate.minimumDepositRequiredFcfa,
      ownerOrangeMoneyNumber: walletState.policy.ownerOrangeMoneyNumber || '',
      pendingDeposit,
    },
  };
}

async function persistWalletEventForServer(
  source: 'supabase' | 'local',
  event: CourierWalletEvent,
  extraPolicyPayload?: WalletPolicyConfig
): Promise<void> {
  if (source === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const rawPayload = extraPolicyPayload
      ? {
          requirePositiveWalletForCash: extraPolicyPayload.requirePositiveWalletForCash,
          minWalletBalanceFcfa: extraPolicyPayload.minWalletBalanceFcfa,
          ownerOrangeMoneyNumber: extraPolicyPayload.ownerOrangeMoneyNumber,
          created_by: event.created_by,
        }
      : {
          courier_id: event.courier_id,
          courier_name: event.courier_name,
          amount_fcfa: event.amount_fcfa,
          reference: event.reference,
          method: event.method,
          note: event.note,
          created_by: event.created_by,
        };

    const { error } = await supabaseAdmin.from('payment_events').insert([
      {
        id: event.id,
        provider: 'courier_wallet',
        event_type: event.event_type,
        provider_token: event.courier_id || 'policy',
        raw_payload: rawPayload,
        verified: true,
        processed: true,
        created_at: event.created_at,
      },
    ]);
    if (error) {
      throw new Error(error.message || 'Impossible d’enregistrer l’opération portefeuille.');
    }
    return;
  }

  if (extraPolicyPayload) {
    serverWalletPolicy = { ...extraPolicyPayload, updatedAt: event.created_at };
  } else {
    serverWalletEvents.unshift(event);
  }
}

app.get('/api/wallet/summary', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }

  if (!['admin', 'comptable', 'livreur'].includes(authCheck.user.role)) {
    res.status(403).json({
      success: false,
      error: 'Accès refusé : réservé aux administrateurs, comptables et livreurs.',
    });
    return;
  }

  const source = authCheck.user.authSource === 'supabase' ? 'supabase' : 'local';
  const walletState = await loadWalletDataForServer(source);
  const paydunyaCfg = resolvePayDunyaConfig(process.env);
  const computed = computePlatformRevenueSummary({
    couriers: walletState.couriers,
    orders: walletState.orders,
    walletEvents: walletState.events,
    payments: walletState.payments,
  });

  if (authCheck.user.role === 'livreur') {
    const myCourier =
      walletState.couriers.find(
        (c) => c.id === authCheck.user?.courierId || c.user_id === authCheck.user?.id
      ) || null;
    const myLedger = myCourier
      ? computed.ledgers.find((l) => l.courierId === myCourier.id) || null
      : null;
    const myEvents = myCourier
      ? walletState.events.filter((e) => e.courier_id === myCourier.id).slice(0, 50)
      : [];
    const myTopupRequests = myCourier
      ? walletState.topupRequests.filter((r) => r.courier_id === myCourier.id).slice(0, 30)
      : [];
    const reservedInProgressCommissionFcfa = myCourier
      ? computeReservedInProgressCommissionFcfa({
          courierId: myCourier.id,
          orders: walletState.orders,
          courierCommissionPercent: myCourier.commission_rate_percent,
        })
      : 0;
    const availableBalanceFcfa =
      (myLedger?.walletBalanceFcfa ?? 0) - reservedInProgressCommissionFcfa;

    res.status(200).json({
      success: true,
      role: 'livreur',
      ledger: myLedger,
      reservedInProgressCommissionFcfa,
      availableBalanceFcfa,
      walletEvents: myEvents,
      topupRequests: myTopupRequests,
      policy: walletState.policy,
      paydunyaConfigured: paydunyaCfg.configured,
    });
    return;
  }

  const pendingTopupRequestsCount = walletState.topupRequests.filter(
    (r) => r.status === 'pending'
  ).length;

  res.status(200).json({
    success: true,
    role: authCheck.user.role,
    platformSummary: computed.summary,
    courierLedgers: computed.ledgers,
    walletEvents: walletState.events.slice(0, 100),
    topupRequests: walletState.topupRequests.slice(0, 100),
    pendingTopupRequestsCount,
    policy: walletState.policy,
    paydunyaConfigured: paydunyaCfg.configured,
    paydunyaMode: paydunyaCfg.mode,
  });
});

app.post('/api/courier/wallet/topup-request', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'livreur') {
    res.status(403).json({
      success: false,
      error: 'Accès refusé : réservé aux livreurs agréés.',
    });
    return;
  }

  const source = authCheck.user.authSource === 'supabase' ? 'supabase' : 'local';
  const walletState = await loadWalletDataForServer(source);
  const courier = walletState.couriers.find(
    (c) => c.id === authCheck.user?.courierId || c.user_id === authCheck.user?.id
  );
  if (!courier || courier.status !== 'approuve') {
    res.status(403).json({
      success: false,
      error: 'Seul un livreur approuvé peut déclarer un dépôt Orange Money.',
    });
    return;
  }

  const {
    amountFcfa,
    senderPhone,
    transactionReference,
    orderId,
    orderTracking,
    requiredCommissionFcfa,
    note,
  } = req.body || {};

  const parsedAmount = Math.round(Number(amountFcfa));
  if (!Number.isFinite(parsedAmount) || parsedAmount < 50 || parsedAmount > 5_000_000) {
    res.status(400).json({
      success: false,
      error: 'Montant invalide (minimum 50 FCFA, maximum 5 000 000 FCFA).',
    });
    return;
  }

  const safeRef = sanitizeText(String(transactionReference || ''), 80);
  if (safeRef.length < 3) {
    res.status(400).json({
      success: false,
      error: 'Veuillez saisir la référence exacte de la transaction Orange Money (minimum 3 caractères).',
    });
    return;
  }

  const sanitizedSender = sanitizeMaliOrangeMoneyNumber(
    String(senderPhone || courier.phone || '')
  );
  const effectiveSender =
    sanitizedSender.length >= 6
      ? sanitizedSender
      : sanitizeMaliOrangeMoneyNumber(String(courier.phone || ''));

  const duplicatePending = walletState.topupRequests.find(
    (r) =>
      r.courier_id === courier.id &&
      r.status === 'pending' &&
      r.transaction_reference.toLowerCase() === safeRef.toLowerCase()
  );
  if (duplicatePending) {
    res.status(409).json({
      success: false,
      error: 'Cette référence Orange Money est déjà soumise et en attente de validation par l’administrateur.',
    });
    return;
  }

  const now = new Date().toISOString();
  const safeOrderId = orderId ? sanitizeText(String(orderId), 80) : undefined;
  const safeOrderTracking = orderTracking ? sanitizeText(String(orderTracking), 40) : undefined;
  const safeReqCommission = Number.isFinite(Number(requiredCommissionFcfa))
    ? Math.max(0, Math.round(Number(requiredCommissionFcfa)))
    : undefined;
  const safeNote = sanitizeText(String(note || ''), 200);

  const requestRecord: CourierTopupRequest = {
    id: crypto.randomUUID(),
    courier_id: courier.id,
    courier_name: courier.full_name,
    courier_phone: courier.phone,
    order_id: safeOrderId || undefined,
    order_tracking: safeOrderTracking || undefined,
    amount_fcfa: parsedAmount,
    required_commission_fcfa: safeReqCommission,
    sender_orange_money_number: effectiveSender || courier.phone,
    recipient_orange_money_number: walletState.policy.ownerOrangeMoneyNumber || '',
    transaction_reference: safeRef,
    note: safeNote || undefined,
    status: 'pending',
    created_at: now,
  };

  if (source === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { error: insertErr } = await supabaseAdmin.from('payment_events').insert([
      {
        id: requestRecord.id,
        order_id: isValidUuid(safeOrderId) ? safeOrderId : null,
        provider: 'courier_wallet',
        event_type: 'wallet_topup_request',
        provider_token: courier.id,
        raw_payload: requestRecord,
        verified: false,
        processed: false,
        created_at: now,
      },
    ]);
    if (insertErr) {
      res.status(500).json({
        success: false,
        error: insertErr.message || 'Impossible d’enregistrer votre déclaration de dépôt.',
      });
      return;
    }

    try {
      const { data: adminUsers } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .in('role', ['admin', 'comptable'])
        .limit(20);
      if (Array.isArray(adminUsers) && adminUsers.length > 0) {
        await supabaseAdmin.from('notifications').insert(
          adminUsers.map((adm: any) => ({
            id: crypto.randomUUID(),
            user_id: adm.id,
            notification_type: 'paiement_recu',
            type: 'paiement_recu',
            title: `Dépôt 20 % à valider : ${courier.full_name}`,
            body: `${courier.full_name} déclare avoir envoyé ${parsedAmount.toLocaleString('fr-FR')} FCFA sur votre Orange Money (Réf : ${safeRef}).`,
            message: `${courier.full_name} déclare un dépôt Orange Money de ${parsedAmount.toLocaleString('fr-FR')} FCFA (Réf : ${safeRef}).`,
            read: false,
            created_at: now,
          }))
        );
      }
    } catch {
      // non-blocking admin notification
    }
  } else {
    serverTopupRequests.unshift(requestRecord);
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: 'livreur',
    action: 'COURIER_WALLET_TOPUP_REQUESTED',
    entity_type: 'payment',
    entity_id: requestRecord.id,
    details: `Demande dépôt Orange Money 20 % de ${courier.full_name} : ${parsedAmount} FCFA (Réf ${safeRef})`,
  });

  res.status(201).json({ success: true, request: requestRecord });
});

app.post('/api/admin/courier-wallet/topup-requests/:id/review', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({
      success: false,
      error: 'Accès refusé : administrateur ou comptable requis.',
    });
    return;
  }

  const requestId = String(req.params.id || '').trim();
  const { action, approvedAmountFcfa, rejectionReason } = req.body || {};
  if (!requestId || (action !== 'approve' && action !== 'reject')) {
    res.status(400).json({
      success: false,
      error: 'Action invalide : choisissez "approve" ou "reject".',
    });
    return;
  }

  const source = authCheck.user.authSource === 'supabase' ? 'supabase' : 'local';
  const walletState = await loadWalletDataForServer(source);
  const targetReq = walletState.topupRequests.find((r) => r.id === requestId);
  if (!targetReq) {
    res.status(404).json({ success: false, error: 'Demande de dépôt introuvable.' });
    return;
  }
  if (targetReq.status !== 'pending') {
    res.status(409).json({
      success: false,
      error: 'Cette demande de dépôt a déjà été traitée.',
    });
    return;
  }

  const now = new Date().toISOString();
  const reviewer = authCheck.user.email || authCheck.user.full_name || authCheck.user.id;
  const courier = walletState.couriers.find((c) => c.id === targetReq.courier_id);

  if (action === 'approve') {
    const finalAmount =
      approvedAmountFcfa !== undefined &&
      approvedAmountFcfa !== null &&
      String(approvedAmountFcfa).trim() !== ''
        ? Math.round(Number(approvedAmountFcfa))
        : targetReq.amount_fcfa;
    if (!Number.isFinite(finalAmount) || finalAmount < 50 || finalAmount > 5_000_000) {
      res.status(400).json({
        success: false,
        error: 'Montant validé invalide (minimum 50 FCFA, maximum 5 000 000 FCFA).',
      });
      return;
    }

    const updatedRequest: CourierTopupRequest = {
      ...targetReq,
      status: 'approved',
      approved_amount_fcfa: finalAmount,
      reviewed_by: reviewer,
      reviewed_at: now,
    };

    const topupEvent: CourierWalletEvent = {
      id: crypto.randomUUID(),
      courier_id: targetReq.courier_id,
      courier_name: courier?.full_name || targetReq.courier_name,
      event_type: 'wallet_topup',
      amount_fcfa: finalAmount,
      reference: targetReq.transaction_reference,
      method: 'orange_money',
      note: `Dépôt Orange Money 20 % validé (Réf : ${targetReq.transaction_reference}${targetReq.order_tracking ? ` · Course ${targetReq.order_tracking}` : ''})`,
      created_by: reviewer,
      created_at: now,
    };

    if (source === 'supabase' && hasSupabaseServerAdmin()) {
      const supabaseAdmin = createAdminClient();
      const { error: updErr } = await supabaseAdmin
        .from('payment_events')
        .update({
          verified: true,
          processed: true,
          raw_payload: updatedRequest,
        })
        .eq('id', requestId)
        .eq('provider', 'courier_wallet')
        .eq('event_type', 'wallet_topup_request');
      if (updErr) {
        res.status(500).json({
          success: false,
          error: updErr.message || 'Impossible de mettre à jour la demande.',
        });
        return;
      }
      await persistWalletEventForServer('supabase', topupEvent);

      if (courier?.user_id) {
        try {
          await supabaseAdmin.from('notifications').insert([
            {
              id: crypto.randomUUID(),
              user_id: courier.user_id,
              notification_type: 'paiement_recu',
              type: 'paiement_recu',
              title: `Dépôt Orange Money validé (+${finalAmount.toLocaleString('fr-FR')} FCFA)`,
              body: `Votre dépôt de ${finalAmount.toLocaleString('fr-FR')} FCFA (Réf : ${targetReq.transaction_reference}) a été validé par l’administration. Vous pouvez poursuivre vos livraisons.`,
              message: `Dépôt Orange Money validé (+${finalAmount.toLocaleString('fr-FR')} FCFA). Livraisons débloquées !`,
              read: false,
              created_at: now,
            },
          ]);
        } catch {
          // non-blocking courier notification
        }
      }
    } else {
      const idx = serverTopupRequests.findIndex((r) => r.id === requestId);
      if (idx >= 0) {
        serverTopupRequests[idx] = updatedRequest;
      }
      await persistWalletEventForServer('local', topupEvent);
    }

    recordServerAudit({
      user_id: authCheck.user.id,
      user_email: authCheck.user.email,
      user_role: authCheck.user.role,
      action: 'COURIER_WALLET_TOPUP_REQUEST_APPROVED',
      entity_type: 'payment',
      entity_id: requestId,
      details: `Dépôt Orange Money de ${updatedRequest.courier_name} validé : +${finalAmount} FCFA (Réf ${targetReq.transaction_reference})`,
    });

    res.status(200).json({
      success: true,
      request: updatedRequest,
      event: topupEvent,
    });
    return;
  }

  const safeReason =
    sanitizeText(String(rejectionReason || ''), 240) ||
    'Dépôt Orange Money non confirmé par l’administration.';
  const rejectedRequest: CourierTopupRequest = {
    ...targetReq,
    status: 'rejected',
    rejection_reason: safeReason,
    reviewed_by: reviewer,
    reviewed_at: now,
  };

  if (source === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { error: updErr } = await supabaseAdmin
      .from('payment_events')
      .update({
        verified: false,
        processed: true,
        raw_payload: rejectedRequest,
      })
      .eq('id', requestId)
      .eq('provider', 'courier_wallet')
      .eq('event_type', 'wallet_topup_request');
    if (updErr) {
      res.status(500).json({
        success: false,
        error: updErr.message || 'Impossible de rejeter la demande.',
      });
      return;
    }

    if (courier?.user_id) {
      try {
        await supabaseAdmin.from('notifications').insert([
          {
            id: crypto.randomUUID(),
            user_id: courier.user_id,
            notification_type: 'paiement_recu',
            type: 'paiement_recu',
            title: 'Dépôt Orange Money refusé',
            body: `Votre déclaration de dépôt (${targetReq.amount_fcfa.toLocaleString('fr-FR')} FCFA, Réf : ${targetReq.transaction_reference}) n’a pas pu être validée : ${safeReason}`,
            message: `Dépôt Orange Money refusé : ${safeReason}`,
            read: false,
            created_at: now,
          },
        ]);
      } catch {
        // non-blocking courier notification
      }
    }
  } else {
    const idx = serverTopupRequests.findIndex((r) => r.id === requestId);
    if (idx >= 0) {
      serverTopupRequests[idx] = rejectedRequest;
    }
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: authCheck.user.role,
    action: 'COURIER_WALLET_TOPUP_REQUEST_REJECTED',
    entity_type: 'payment',
    entity_id: requestId,
    details: `Dépôt Orange Money de ${rejectedRequest.courier_name} refusé (Réf ${targetReq.transaction_reference}) : ${safeReason}`,
  });

  res.status(200).json({
    success: true,
    request: rejectedRequest,
  });
});

app.post('/api/admin/courier-wallet/topup', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès refusé : administrateur ou comptable requis.' });
    return;
  }

  const { courierId, amountFcfa, reference, method, note } = req.body || {};
  const parsedAmount = Math.round(Number(amountFcfa));
  if (!courierId || !Number.isFinite(parsedAmount) || parsedAmount < 100 || parsedAmount > 5_000_000) {
    res.status(400).json({
      success: false,
      error: 'Montant invalide (minimum 100 FCFA, maximum 5 000 000 FCFA).',
    });
    return;
  }

  const source = authCheck.user.authSource === 'supabase' ? 'supabase' : 'local';
  const walletState = await loadWalletDataForServer(source);
  const courier = walletState.couriers.find((c) => c.id === courierId);
  if (!courier) {
    res.status(404).json({ success: false, error: 'Livreur introuvable.' });
    return;
  }

  const now = new Date().toISOString();
  const safeRef = sanitizeText(String(reference || ''), 80);
  const safeNote = sanitizeText(String(note || ''), 200);
  const safeMethod = method === 'especes' ? 'especes' : 'orange_money';

  const event: CourierWalletEvent = {
    id: crypto.randomUUID(),
    courier_id: courier.id,
    courier_name: courier.full_name,
    event_type: 'wallet_topup',
    amount_fcfa: parsedAmount,
    reference: safeRef || undefined,
    method: safeMethod,
    note: safeNote || `Recharge prépayée validée (${safeMethod === 'orange_money' ? 'Orange Money' : 'Espèces'})`,
    created_by: authCheck.user.email || authCheck.user.id,
    created_at: now,
  };

  try {
    await persistWalletEventForServer(source, event);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Erreur lors de l’enregistrement.' });
    return;
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: authCheck.user.role,
    action: 'COURIER_WALLET_TOPUP',
    entity_type: 'payment',
    entity_id: courier.id,
    details: `Recharge solde livreur ${courier.full_name} : +${parsedAmount} FCFA (${safeMethod}${safeRef ? `, réf ${safeRef}` : ''})`,
  });

  if (source === 'supabase' && hasSupabaseServerAdmin() && courier.user_id) {
    const supabaseAdmin = createAdminClient();
    await supabaseAdmin.from('notifications').insert([
      {
        id: crypto.randomUUID(),
        user_id: courier.user_id,
        notification_type: 'paiement_recu',
        type: 'paiement_recu',
        title: `Recharge de solde +${parsedAmount.toLocaleString('fr-FR')} FCFA`,
        body: `Votre solde prépayé BKO-Livraison a été crédité de ${parsedAmount.toLocaleString('fr-FR')} FCFA${safeRef ? ` (Réf: ${safeRef})` : ''}.`,
        message: `Votre solde prépayé BKO-Livraison a été crédité de ${parsedAmount.toLocaleString('fr-FR')} FCFA.`,
        read: false,
        created_at: now,
      },
    ]);
  }

  res.status(200).json({ success: true, event });
});

app.post('/api/admin/courier-wallet/payout', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès refusé : administrateur ou comptable requis.' });
    return;
  }

  const { courierId, amountFcfa, reference, note } = req.body || {};
  const parsedAmount = Math.round(Number(amountFcfa));
  if (!courierId || !Number.isFinite(parsedAmount) || parsedAmount < 100 || parsedAmount > 5_000_000) {
    res.status(400).json({
      success: false,
      error: 'Montant invalide (minimum 100 FCFA, maximum 5 000 000 FCFA).',
    });
    return;
  }

  const source = authCheck.user.authSource === 'supabase' ? 'supabase' : 'local';
  const walletState = await loadWalletDataForServer(source);
  const courier = walletState.couriers.find((c) => c.id === courierId);
  if (!courier) {
    res.status(404).json({ success: false, error: 'Livreur introuvable.' });
    return;
  }

  const now = new Date().toISOString();
  const safeRef = sanitizeText(String(reference || ''), 80);
  const safeNote = sanitizeText(String(note || ''), 200);

  const event: CourierWalletEvent = {
    id: crypto.randomUUID(),
    courier_id: courier.id,
    courier_name: courier.full_name,
    event_type: 'courier_payout',
    amount_fcfa: parsedAmount,
    reference: safeRef || undefined,
    method: 'orange_money',
    note: safeNote || 'Reversement part livreur (courses Orange Money)',
    created_by: authCheck.user.email || authCheck.user.id,
    created_at: now,
  };

  try {
    await persistWalletEventForServer(source, event);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Erreur lors de l’enregistrement.' });
    return;
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: authCheck.user.role,
    action: 'COURIER_ORANGE_MONEY_PAYOUT',
    entity_type: 'payment',
    entity_id: courier.id,
    details: `Reversement Orange Money à ${courier.full_name} : ${parsedAmount} FCFA${safeRef ? ` (réf ${safeRef})` : ''}`,
  });

  res.status(200).json({ success: true, event });
});

app.post('/api/admin/wallet-policy', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Accès refusé : administrateur requis.' });
    return;
  }

  const { requirePositiveWalletForCash, minWalletBalanceFcfa, ownerOrangeMoneyNumber } = req.body || {};
  const minBal = Number.isFinite(Number(minWalletBalanceFcfa))
    ? Math.max(-50_000, Math.min(100_000, Math.round(Number(minWalletBalanceFcfa))))
    : 0;
  const safeOm = sanitizeMaliOrangeMoneyNumber(ownerOrangeMoneyNumber);
  const now = new Date().toISOString();

  const policy: WalletPolicyConfig = {
    requirePositiveWalletForCash: Boolean(requirePositiveWalletForCash),
    minWalletBalanceFcfa: minBal,
    ownerOrangeMoneyNumber: safeOm,
    updatedAt: now,
  };

  const source = authCheck.user.authSource === 'supabase' ? 'supabase' : 'local';
  const event: CourierWalletEvent = {
    id: crypto.randomUUID(),
    courier_id: 'policy',
    event_type: 'wallet_policy',
    amount_fcfa: 0,
    created_by: authCheck.user.email || authCheck.user.id,
    created_at: now,
  };

  try {
    await persistWalletEventForServer(source, event, policy);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Erreur de sauvegarde.' });
    return;
  }

  recordServerAudit({
    user_id: authCheck.user.id,
    user_email: authCheck.user.email,
    user_role: 'admin',
    action: 'WALLET_POLICY_UPDATED',
    entity_type: 'system',
    details: `Règle portefeuille 20% : blocage espèces=${policy.requirePositiveWalletForCash}, min=${policy.minWalletBalanceFcfa} FCFA`,
  });

  res.status(200).json({ success: true, policy });
});

app.post('/api/admin/pricing', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Accès refusé : administrateur requis.' });
    return;
  }

  const b = req.body || {};
  const nowIso = new Date().toISOString();
  const numOr = (val: unknown, fallback?: number): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return Math.round(val * 100) / 100;
    return fallback;
  };

  const requestedUuid = isValidUuid(b.id) ? b.id.trim() : '';
  const fullRule: DeliveryPricingRule = {
    id: requestedUuid || (isValidUuid(serverLocalPricingRule?.id) ? serverLocalPricingRule!.id : crypto.randomUUID()),
    name: sanitizeText(b.name, 100) || 'Grille Standard Bamako Logistics',
    base_fee_fcfa: numOr(b.base_fee_fcfa, serverLocalPricingRule?.base_fee_fcfa ?? 1000) ?? 1000,
    price_per_km_fcfa: numOr(b.price_per_km_fcfa, serverLocalPricingRule?.price_per_km_fcfa ?? 0) ?? 0,
    river_crossing_fee_fcfa: numOr(b.river_crossing_fee_fcfa, serverLocalPricingRule?.river_crossing_fee_fcfa ?? 500) ?? 500,
    extra_weight_per_kg_fcfa: numOr(b.extra_weight_per_kg_fcfa, serverLocalPricingRule?.extra_weight_per_kg_fcfa ?? 250) ?? 250,
    free_weight_kg: numOr(b.free_weight_kg, serverLocalPricingRule?.free_weight_kg ?? 2) ?? 2,
    peripherie_extra_fcfa: numOr(b.peripherie_extra_fcfa, serverLocalPricingRule?.peripherie_extra_fcfa ?? 1000) ?? 1000,
    volume_surcharge_fcfa: numOr(b.volume_surcharge_fcfa, serverLocalPricingRule?.volume_surcharge_fcfa ?? 0) ?? 0,
    volume_threshold_cm3: numOr(b.volume_threshold_cm3, serverLocalPricingRule?.volume_threshold_cm3 ?? 50000) ?? 50000,
    immediate_fee_fcfa: numOr(b.immediate_fee_fcfa, serverLocalPricingRule?.immediate_fee_fcfa ?? 0) ?? 0,
    scheduled_fee_fcfa: numOr(b.scheduled_fee_fcfa, serverLocalPricingRule?.scheduled_fee_fcfa ?? 0) ?? 0,
    extra_service_fee_fcfa: numOr(b.extra_service_fee_fcfa, serverLocalPricingRule?.extra_service_fee_fcfa ?? 0) ?? 0,
    min_order_fee_fcfa: numOr(b.min_order_fee_fcfa, serverLocalPricingRule?.min_order_fee_fcfa ?? 0) ?? 0,
    pricing_configured_by_admin: true,
    is_active: true,
    updated_at: nowIso,
  };

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: existingActive } = await supabaseAdmin
      .from('delivery_pricing')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    let existingRow = existingActive;
    if (!existingRow) {
      const { data: anyExisting } = await supabaseAdmin
        .from('delivery_pricing')
        .select('id')
        .limit(1)
        .maybeSingle();
      existingRow = anyExisting || null;
    }

    const existingId = existingRow?.id && isValidUuid(existingRow.id) ? existingRow.id.trim() : '';
    const targetId = existingId || requestedUuid || fullRule.id;
    fullRule.id = targetId;
    const isUpdate = Boolean(existingId);

    const canonicalFullPayload: Record<string, unknown> = {
      ...(isUpdate ? {} : { id: targetId }),
      name: fullRule.name,
      base_fee_fcfa: fullRule.base_fee_fcfa,
      price_per_km_fcfa: fullRule.price_per_km_fcfa,
      river_crossing_fee_fcfa: fullRule.river_crossing_fee_fcfa,
      extra_weight_per_kg_fcfa: fullRule.extra_weight_per_kg_fcfa,
      free_weight_kg: fullRule.free_weight_kg,
      peripherie_extra_fcfa: fullRule.peripherie_extra_fcfa,
      volume_surcharge_fcfa: fullRule.volume_surcharge_fcfa,
      volume_threshold_cm3: fullRule.volume_threshold_cm3,
      immediate_fee_fcfa: fullRule.immediate_fee_fcfa,
      scheduled_fee_fcfa: fullRule.scheduled_fee_fcfa,
      extra_service_fee_fcfa: fullRule.extra_service_fee_fcfa,
      min_order_fee_fcfa: fullRule.min_order_fee_fcfa,
      pricing_configured_by_admin: true,
      is_active: true,
      updated_at: nowIso,
    };

    const legacyZoneExtendedPayload = buildLegacyZonePricingRow(fullRule, { includeId: !isUpdate });

    const canonicalBasePayload: Record<string, unknown> = {
      ...(isUpdate ? {} : { id: targetId }),
      name: fullRule.name,
      base_fee_fcfa: fullRule.base_fee_fcfa,
      river_crossing_fee_fcfa: fullRule.river_crossing_fee_fcfa,
      extra_weight_per_kg_fcfa: fullRule.extra_weight_per_kg_fcfa,
      peripherie_extra_fcfa: fullRule.peripherie_extra_fcfa,
      is_active: true,
      updated_at: nowIso,
    };

    const legacyZoneMinimalPayload: Record<string, unknown> = {
      ...(isUpdate ? {} : { id: targetId }),
      from_commune: fullRule.name,
      to_commune: legacyZoneExtendedPayload.to_commune,
      base_fee_fcfa: fullRule.base_fee_fcfa,
      distance_km: 5,
      duration_min: 25,
      is_active: true,
    };

    const candidatePayloads = [
      canonicalFullPayload,
      legacyZoneExtendedPayload,
      canonicalBasePayload,
      legacyZoneMinimalPayload,
    ];

    let savedRow: any = null;
    let lastPricingErr: any = null;

    for (const payload of candidatePayloads) {
      const result = isUpdate
        ? await supabaseAdmin
            .from('delivery_pricing')
            .update(payload as any)
            .eq('id', targetId)
            .select()
            .maybeSingle()
        : await supabaseAdmin
            .from('delivery_pricing')
            .insert([payload as any])
            .select()
            .maybeSingle();

      if (!result.error && result.data) {
        savedRow = result.data;
        lastPricingErr = null;
        break;
      }
      lastPricingErr = result.error;
    }

    if (!savedRow) {
      console.error(
        '[BKO pricing save error]',
        lastPricingErr?.code || 'UNKNOWN',
        lastPricingErr?.message || 'Empty pricing result'
      );
      res.status(500).json({
        success: false,
        error: `Impossible de mettre à jour la grille tarifaire${lastPricingErr?.message ? ` (${lastPricingErr.message})` : '.'}`,
      });
      return;
    }

    const decodedSaved = decodeDeliveryPricingRow(savedRow);
    const responseRule: DeliveryPricingRule = {
      ...fullRule,
      ...(decodedSaved || {}),
      pricing_configured_by_admin: true,
    };
    serverLocalPricingRule = responseRule;

    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: authCheck.user.id,
          user_email: authCheck.user.email,
          user_role: authCheck.user.role,
          action: 'PRICING_UPDATED',
          entity_type: 'pricing',
          details: `Grille tarifaire configurée : base ${responseRule.base_fee_fcfa} FCFA, ${responseRule.price_per_km_fcfa} FCFA/km`,
        },
      ]);
    } catch {
      // non-blocking audit
    }

    res.status(200).json({ success: true, pricingRule: responseRule, pricingConfigured: true });
    return;
  }

  serverLocalPricingRule = fullRule;
  res.status(200).json({ success: true, pricingRule: fullRule, pricingConfigured: true });
});

app.post('/api/admin/expenses', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès refusé.' });
    return;
  }

  const { title, category, amount_fcfa, date, receipt_ref, notes } = req.body || {};
  if (!sanitizeText(title) || !amount_fcfa || Number(amount_fcfa) <= 0) {
    res.status(400).json({ success: false, error: 'Titre et montant valide requis.' });
    return;
  }

  const newExp = {
    id: crypto.randomUUID(),
    title: sanitizeText(title, 140),
    category: sanitizeText(category, 60) || 'autres',
    amount_fcfa: Number(amount_fcfa),
    date: date || new Date().toISOString().split('T')[0],
    recorded_by: authCheck.user.full_name,
    receipt_ref: receipt_ref ? sanitizeText(receipt_ref, 80) : null,
    notes: notes ? sanitizeText(notes, 300) : null,
    created_at: new Date().toISOString(),
  };

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { error: expErr } = await supabaseAdmin.from('expenses').insert([newExp]);
    if (expErr) {
      res.status(500).json({ success: false, error: 'Impossible d’enregistrer la dépense en base.' });
      return;
    }
    try {
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: authCheck.user.id,
          user_email: authCheck.user.email,
          user_role: authCheck.user.role,
          action: 'EXPENSE_RECORDED',
          entity_type: 'system',
          details: `Dépense ${newExp.title} (${newExp.amount_fcfa} FCFA)`,
        },
      ]);
    } catch {
      // non-blocking audit
    }
  }

  res.status(201).json({ success: true, expense: newExp });
});

// -----------------------------------------------------------------------------
// 8b. HISTORIQUE ACTIVITÉ LIVREUR & GESTION SÉCURISÉE BASE DE DONNÉES (ADMIN ONLY)
// -----------------------------------------------------------------------------
interface AdminTableMeta {
  table: string;
  label: string;
  description: string;
  columns: { name: string; type: string; editable?: boolean; relation?: string }[];
  searchColumns: string[];
  editableColumns: string[];
  deletable: boolean;
  defaultSort: string;
  relations: string[];
}

const ADMIN_DB_SCHEMA: Record<string, AdminTableMeta> = {
  profiles: {
    table: 'profiles',
    label: 'Comptes & Rôles (profiles)',
    description: 'Comptes utilisateurs authentifiés, rôles et statut actif.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'email', type: 'text' },
      { name: 'full_name', type: 'text', editable: true },
      { name: 'phone', type: 'text', editable: true },
      { name: 'role', type: 'text', editable: true },
      { name: 'is_active', type: 'boolean', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['email', 'full_name', 'phone', 'role'],
    editableColumns: ['full_name', 'phone', 'role', 'is_active'],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['auth.users(id) → profiles.id', 'profiles.id ← clients.user_id', 'profiles.id ← couriers.user_id', 'profiles.id ← orders.user_id'],
  },
  clients: {
    table: 'clients',
    label: 'Clients & Marchands (clients)',
    description: 'Fiches clients enregistrées et coordonnées à Bamako.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'user_id', type: 'uuid', relation: 'profiles.id' },
      { name: 'full_name', type: 'text', editable: true },
      { name: 'phone', type: 'text', editable: true },
      { name: 'email', type: 'text' },
      { name: 'commune', type: 'text', editable: true },
      { name: 'quartier', type: 'text', editable: true },
      { name: 'notes', type: 'text', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['full_name', 'phone', 'email', 'commune', 'quartier'],
    editableColumns: ['full_name', 'phone', 'commune', 'quartier', 'notes'],
    deletable: true,
    defaultSort: 'created_at',
    relations: ['clients.user_id → profiles.id', 'clients.id ← orders.client_id', 'clients.id ← addresses.client_id'],
  },
  couriers: {
    table: 'couriers',
    label: 'Livreurs & Candidats (couriers)',
    description: 'Candidatures livreurs, pièces justificatives, véhicules et statuts.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'user_id', type: 'uuid', relation: 'profiles.id' },
      { name: 'full_name', type: 'text', editable: true },
      { name: 'phone', type: 'text', editable: true },
      { name: 'email', type: 'text' },
      { name: 'commune', type: 'text', editable: true },
      { name: 'quartier', type: 'text', editable: true },
      { name: 'vehicle_type', type: 'text', editable: true },
      { name: 'vehicle_plate', type: 'text', editable: true },
      { name: 'status', type: 'text', editable: true },
      { name: 'is_active', type: 'boolean', editable: true },
      { name: 'commission_rate_percent', type: 'numeric', editable: true },
      { name: 'total_deliveries', type: 'integer' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['full_name', 'phone', 'email', 'vehicle_plate', 'status', 'commune'],
    editableColumns: ['full_name', 'phone', 'commune', 'quartier', 'vehicle_type', 'vehicle_plate', 'commission_rate_percent', 'is_active'],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['couriers.user_id → profiles.id', 'couriers.id ← orders.courier_id', 'couriers.approved_by → profiles.id'],
  },
  orders: {
    table: 'orders',
    label: 'Commandes (orders)',
    description: 'Expéditions, trajets Bamako, statuts et paiements associés.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'tracking_number', type: 'text' },
      { name: 'client_name', type: 'text' },
      { name: 'client_phone', type: 'text' },
      { name: 'pickup_commune', type: 'text' },
      { name: 'delivery_commune', type: 'text' },
      { name: 'delivery_fee_fcfa', type: 'numeric' },
      { name: 'status', type: 'text', editable: true },
      { name: 'payment_status', type: 'text', editable: true },
      { name: 'courier_name', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['tracking_number', 'client_name', 'client_phone', 'delivery_commune', 'status', 'courier_name'],
    editableColumns: ['status', 'payment_status'],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['orders.user_id → profiles.id', 'orders.client_id → clients.id', 'orders.courier_id → couriers.id', 'orders.id ← payments.order_id'],
  },
  payments: {
    table: 'payments',
    label: 'Paiements (payments)',
    description: 'Encaissements en espèces à la livraison (COD).',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'order_id', type: 'uuid', relation: 'orders.id' },
      { name: 'order_tracking', type: 'text' },
      { name: 'amount_fcfa', type: 'numeric' },
      { name: 'method', type: 'text' },
      { name: 'provider', type: 'text' },
      { name: 'status', type: 'text', editable: true },
      { name: 'reconciled_by_admin', type: 'boolean', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['order_tracking', 'method', 'provider', 'status', 'client_name'],
    editableColumns: ['status', 'reconciled_by_admin'],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['payments.order_id → orders.id', 'payments.collected_by_courier_id → couriers.id'],
  },
  expenses: {
    table: 'expenses',
    label: 'Dépenses Flotte (expenses)',
    description: 'Carburant, maintenance motos et frais d’exploitation.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'title', type: 'text', editable: true },
      { name: 'category', type: 'text', editable: true },
      { name: 'amount_fcfa', type: 'numeric', editable: true },
      { name: 'date', type: 'date', editable: true },
      { name: 'recorded_by', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['title', 'category', 'recorded_by'],
    editableColumns: ['title', 'category', 'amount_fcfa', 'date'],
    deletable: true,
    defaultSort: 'created_at',
    relations: ['expenses.courier_id → couriers.id', 'expenses.order_id → orders.id'],
  },
  addresses: {
    table: 'addresses',
    label: 'Adresses enregistrées (addresses)',
    description: 'Carnets d’adresses des clients.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'user_id', type: 'uuid', relation: 'profiles.id' },
      { name: 'title', type: 'text', editable: true },
      { name: 'commune', type: 'text', editable: true },
      { name: 'quartier', type: 'text', editable: true },
      { name: 'contact_name', type: 'text', editable: true },
      { name: 'contact_phone', type: 'text', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['title', 'commune', 'quartier', 'contact_name', 'contact_phone'],
    editableColumns: ['title', 'commune', 'quartier', 'contact_name', 'contact_phone'],
    deletable: true,
    defaultSort: 'created_at',
    relations: ['addresses.user_id → profiles.id', 'addresses.client_id → clients.id'],
  },
  notifications: {
    table: 'notifications',
    label: 'Notifications (notifications)',
    description: 'Alertes envoyées aux clients, livreurs et administrateurs.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'user_id', type: 'uuid', relation: 'profiles.id' },
      { name: 'type', type: 'text' },
      { name: 'title', type: 'text' },
      { name: 'message', type: 'text' },
      { name: 'read', type: 'boolean' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['title', 'message', 'type'],
    editableColumns: [],
    deletable: true,
    defaultSort: 'created_at',
    relations: ['notifications.user_id → profiles.id', 'notifications.order_id → orders.id'],
  },
  audit_logs: {
    table: 'audit_logs',
    label: 'Journal d’Audit (audit_logs)',
    description: 'Traçabilité immuable des opérations sensibles (lecture seule).',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'user_email', type: 'text' },
      { name: 'user_role', type: 'text' },
      { name: 'action', type: 'text' },
      { name: 'entity_type', type: 'text' },
      { name: 'entity_id', type: 'text' },
      { name: 'details', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['user_email', 'user_role', 'action', 'entity_type', 'details'],
    editableColumns: [],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['audit_logs.user_id → profiles.id'],
  },
  delivery_pricing: {
    table: 'delivery_pricing',
    label: 'Grille Tarifaire (delivery_pricing)',
    description: 'Paramètres tarifaires par zone / commune.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'from_commune', type: 'text', editable: true },
      { name: 'to_commune', type: 'text', editable: true },
      { name: 'base_fee_fcfa', type: 'numeric', editable: true },
      { name: 'is_active', type: 'boolean', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['from_commune', 'to_commune'],
    editableColumns: ['from_commune', 'to_commune', 'base_fee_fcfa', 'is_active'],
    deletable: false,
    defaultSort: 'created_at',
    relations: [],
  },
  order_status_history: {
    table: 'order_status_history',
    label: 'Historique Commandes (order_status_history)',
    description: 'Journal des transitions de statuts des livraisons.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'order_id', type: 'uuid', relation: 'orders.id' },
      { name: 'status', type: 'text' },
      { name: 'changed_by_name', type: 'text' },
      { name: 'note', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['status', 'changed_by_name', 'note'],
    editableColumns: [],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['order_status_history.order_id → orders.id'],
  },
  payment_events: {
    table: 'payment_events',
    label: 'Événements Paiements (payment_events)',
    description: 'Journaux d’événements de paiement (lecture seule).',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'payment_id', type: 'uuid', relation: 'payments.id' },
      { name: 'provider', type: 'text' },
      { name: 'event_type', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['provider', 'event_type'],
    editableColumns: [],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['payment_events.payment_id → payments.id', 'payment_events.order_id → orders.id'],
  },
  logements: {
    table: 'logements',
    label: 'Logements (logements)',
    description: 'Points de résidence clients préservés.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'client_id', type: 'uuid', relation: 'clients.id' },
      { name: 'label', type: 'text' },
      { name: 'residence_name', type: 'text' },
      { name: 'commune', type: 'text' },
      { name: 'quartier', type: 'text' },
      { name: 'is_active', type: 'boolean' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['label', 'residence_name', 'commune', 'quartier'],
    editableColumns: [],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['logements.client_id → clients.id'],
  },
  item_categories: {
    table: 'item_categories',
    label: 'Catégories Colis (item_categories)',
    description: 'Catégories d’articles autorisées pour l’envoi personnalisé.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'slug', type: 'text' },
      { name: 'label', type: 'text', editable: true },
      { name: 'requires_inspection', type: 'boolean', editable: true },
      { name: 'is_active', type: 'boolean', editable: true },
      { name: 'sort_order', type: 'integer', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['label', 'slug', 'description'],
    editableColumns: ['label', 'requires_inspection', 'is_active', 'sort_order'],
    deletable: false,
    defaultSort: 'sort_order',
    relations: ['item_categories.id ← order_items.category_id'],
  },
  prohibited_items: {
    table: 'prohibited_items',
    label: 'Articles Interdits (prohibited_items)',
    description: 'Règles de sécurité bloquant ou signalant les marchandises interdites.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'title', type: 'text', editable: true },
      { name: 'category_reason', type: 'text', editable: true },
      { name: 'severity', type: 'text', editable: true },
      { name: 'is_active', type: 'boolean', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['title', 'category_reason', 'description'],
    editableColumns: ['title', 'category_reason', 'severity', 'is_active'],
    deletable: true,
    defaultSort: 'created_at',
    relations: [],
  },
  order_items: {
    table: 'order_items',
    label: 'Articles Commandés (order_items)',
    description: 'Détail des articles, quantités, poids, dimensions et photos par commande.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'order_id', type: 'uuid', relation: 'orders.id' },
      { name: 'category_label', type: 'text' },
      { name: 'item_name', type: 'text' },
      { name: 'quantity', type: 'integer' },
      { name: 'weight_kg', type: 'numeric' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['category_label', 'item_name', 'description'],
    editableColumns: [],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['order_items.order_id → orders.id', 'order_items.category_id → item_categories.id'],
  },
  delivery_slots: {
    table: 'delivery_slots',
    label: 'Créneaux Programmés (delivery_slots)',
    description: 'Plages horaires UTC+0 Mali et réservations en cours.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'slot_date', type: 'date' },
      { name: 'start_time', type: 'text' },
      { name: 'end_time', type: 'text' },
      { name: 'label', type: 'text', editable: true },
      { name: 'max_capacity', type: 'integer', editable: true },
      { name: 'booked_count', type: 'integer' },
      { name: 'is_active', type: 'boolean', editable: true },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['label', 'slot_date'],
    editableColumns: ['label', 'max_capacity', 'is_active'],
    deletable: true,
    defaultSort: 'created_at',
    relations: ['delivery_slots.id ← orders.scheduled_slot_id'],
  },
  courier_availability_windows: {
    table: 'courier_availability_windows',
    label: 'Disponibilités Livreurs (courier_availability_windows)',
    description: 'Disponibilités déclarées par les livreurs agréés (UTC+0 Mali).',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'courier_id', type: 'uuid', relation: 'couriers.id' },
      { name: 'slot_date', type: 'date' },
      { name: 'start_time', type: 'text' },
      { name: 'end_time', type: 'text' },
      { name: 'is_available', type: 'boolean' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['notes'],
    editableColumns: [],
    deletable: true,
    defaultSort: 'created_at',
    relations: ['courier_availability_windows.courier_id → couriers.id'],
  },
  order_mission_refusals: {
    table: 'order_mission_refusals',
    label: 'Refus de Missions (order_mission_refusals)',
    description: 'Traçabilité des refus de missions par les livreurs.',
    columns: [
      { name: 'id', type: 'uuid' },
      { name: 'order_id', type: 'uuid', relation: 'orders.id' },
      { name: 'courier_id', type: 'uuid', relation: 'couriers.id' },
      { name: 'reason', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ],
    searchColumns: ['reason'],
    editableColumns: [],
    deletable: false,
    defaultSort: 'created_at',
    relations: ['order_mission_refusals.order_id → orders.id', 'order_mission_refusals.courier_id → couriers.id'],
  },
};

function sanitizeDbRowForAdmin(table: string, row: Record<string, any>): Record<string, any> {
  if (!row || typeof row !== 'object') return row;
  const copy = { ...row };
  delete copy.password_hash;
  delete copy.otp_code;
  delete copy.confirmation_code;
  if (table === 'profiles') {
    return {
      id: copy.id,
      email: copy.email,
      full_name: copy.full_name,
      phone: copy.phone,
      role: copy.role,
      is_active: copy.is_active,
      created_at: copy.created_at,
      updated_at: copy.updated_at,
    };
  }
  return copy;
}

function escapeCsvCell(val: unknown): string {
  let str = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

app.post('/api/admin/courier-activity', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès refusé : rôle administrateur requis.' });
    return;
  }

  const { courierId } = req.body || {};
  if (!courierId) {
    res.status(400).json({ success: false, error: 'courierId requis.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data: courier } = await supabaseAdmin
      .from('couriers')
      .select('id, user_id, full_name')
      .eq('id', courierId)
      .maybeSingle();

    if (!courier) {
      res.status(404).json({ success: false, error: 'Livreur introuvable.' });
      return;
    }

    const [ordersRes, courierAuditRes, userAuditRes] = await Promise.all([
      supabaseAdmin
        .from('orders')
        .select('id, tracking_number, client_name, pickup_commune, delivery_commune, delivery_fee_fcfa, status, created_at, delivered_at')
        .eq('courier_id', courierId)
        .order('created_at', { ascending: false })
        .limit(50),
      supabaseAdmin
        .from('audit_logs')
        .select('*')
        .eq('entity_id', courierId)
        .order('created_at', { ascending: false })
        .limit(50),
      courier.user_id
        ? supabaseAdmin
            .from('audit_logs')
            .select('*')
            .eq('user_id', courier.user_id)
            .order('created_at', { ascending: false })
            .limit(50)
        : Promise.resolve({ data: [] }),
    ]);

    const seen = new Set<string>();
    const activityLogs = [...(courierAuditRes.data || []), ...(userAuditRes.data || [])]
      .filter((l: any) => {
        if (seen.has(l.id)) return false;
        seen.add(l.id);
        return true;
      })
      .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)));

    res.status(200).json({
      success: true,
      orders: ordersRes.data || [],
      activityLogs,
    });
    return;
  }

  const localOrders = Array.from(serverOrders.values())
    .filter((o) => o.courier_id === courierId)
    .map((o) => stripOrderSecretsForCourier(o));
  const localLogs = serverAuditLogs.filter((l) => l.entity_id === courierId);
  res.status(200).json({ success: true, orders: localOrders, activityLogs: localLogs });
});

app.get('/api/admin/clients', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({
      success: false,
      error: 'Accès refusé (403) : réservé aux administrateurs.',
    });
    return;
  }

  const search = sanitizeText(String(req.query.search || ''), 80).toLowerCase();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const page = Math.max(1, Number(req.query.page) || 1);
  const offset = (page - 1) * limit;

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    let query = supabaseAdmin.from('clients').select('*', { count: 'exact' });
    if (search) {
      const safeTerm = search.replace(/[,()%*]/g, '');
      if (safeTerm) {
        query = query.or(
          `full_name.ilike.%${safeTerm}%,phone.ilike.%${safeTerm}%,email.ilike.%${safeTerm}%,commune.ilike.%${safeTerm}%,quartier.ilike.%${safeTerm}%`
        );
      }
    }
    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      res.status(500).json({ success: false, error: 'Erreur lors du chargement paginé des clients.' });
      return;
    }

    const total = typeof count === 'number' ? count : (data || []).length;
    res.status(200).json({
      success: true,
      clients: data || [],
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      capacity: PLATFORM_MAX_CLIENTS_CAPACITY,
    });
    return;
  }

  let localClients = Array.from(serverUsersById.values()).filter((u) => u.role === 'client');
  if (search) {
    localClients = localClients.filter(
      (c) =>
        (c.full_name || '').toLowerCase().includes(search) ||
        (c.phone || '').toLowerCase().includes(search) ||
        (c.email || '').toLowerCase().includes(search)
    );
  }
  const total = localClients.length;
  res.status(200).json({
    success: true,
    clients: localClients.slice(offset, offset + limit),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    capacity: PLATFORM_MAX_CLIENTS_CAPACITY,
  });
});

app.get('/api/admin/couriers', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({
      success: false,
      error: 'Accès refusé (403) : réservé aux administrateurs.',
    });
    return;
  }

  const search = sanitizeText(String(req.query.search || ''), 80).toLowerCase();
  const statusFilter = String(req.query.status || 'all').trim();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const page = Math.max(1, Number(req.query.page) || 1);
  const offset = (page - 1) * limit;

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    let query = supabaseAdmin.from('couriers').select('*', { count: 'exact' });
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'info_requise') {
        query = query.or('status.eq.info_requise,rejection_reason.ilike.[INFOS REQUISES]%');
      } else if (statusFilter === 'en_attente') {
        query = query.in('status', ['en_attente', 'info_requise']);
      } else {
        query = query.eq('status', statusFilter);
      }
    }
    if (search) {
      const safeTerm = search.replace(/[,()%*]/g, '');
      if (safeTerm) {
        query = query.or(
          `full_name.ilike.%${safeTerm}%,phone.ilike.%${safeTerm}%,email.ilike.%${safeTerm}%,vehicle_plate.ilike.%${safeTerm}%,commune.ilike.%${safeTerm}%`
        );
      }
    }
    const { data, count, error } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      res.status(500).json({ success: false, error: 'Erreur lors du chargement paginé des livreurs.' });
      return;
    }

    const total = typeof count === 'number' ? count : (data || []).length;
    res.status(200).json({
      success: true,
      couriers: data || [],
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      capacity: PLATFORM_MAX_COURIERS_CAPACITY,
    });
    return;
  }

  let localCouriers = Array.from(serverCouriers.values());
  if (statusFilter && statusFilter !== 'all') {
    if (statusFilter === 'info_requise') {
      localCouriers = localCouriers.filter(
        (c) =>
          c.status === 'info_requise' ||
          (c.status === 'en_attente' && String(c.rejection_reason || '').startsWith('[INFOS REQUISES]'))
      );
    } else if (statusFilter === 'en_attente') {
      localCouriers = localCouriers.filter((c) => c.status === 'en_attente' || c.status === 'info_requise');
    } else {
      localCouriers = localCouriers.filter((c) => c.status === statusFilter);
    }
  }
  if (search) {
    localCouriers = localCouriers.filter(
      (c) =>
        (c.full_name || '').toLowerCase().includes(search) ||
        (c.phone || '').toLowerCase().includes(search) ||
        (c.email || '').toLowerCase().includes(search) ||
        (c.vehicle_plate || '').toLowerCase().includes(search)
    );
  }
  const total = localCouriers.length;
  res.status(200).json({
    success: true,
    couriers: localCouriers.slice(offset, offset + limit),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    capacity: PLATFORM_MAX_COURIERS_CAPACITY,
  });
});

app.get('/api/admin/unverified-accounts-summary', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé à l’administration.' });
    return;
  }

  const flagged: Array<{ id: string; identifier: string; email?: string; phone?: string; role: string; reasons: string[] }> = [];
  for (const localUser of serverUsersById.values()) {
    const c = evaluateAccountCompliance({
      id: localUser.id,
      email: localUser.email,
      role: localUser.role,
      phoneConfirmed: localUser.phone_verified,
      phoneVerifiedMeta: localUser.phone_verified,
      phoneVerifiedProfile: localUser.phone_verified,
      phone: localUser.phone,
    });
    if (!c.protectedStaff && !c.compliant) {
      flagged.push({
        id: localUser.id,
        identifier: localUser.phone || localUser.email || localUser.id,
        email: localUser.email,
        phone: localUser.phone,
        role: localUser.role,
        reasons: c.reasons,
      });
    }
  }

  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { ok: fetchedOk, users: sbUsers, profileById: profMap } = await fetchAllSupabaseAuthUsersAndProfiles(supabaseAdmin);
      if (fetchedOk) {
        for (const u of sbUsers) {
          const prof = profMap.get(u.id);
        const role = normalizeBkoRole(prof?.role || prof?.app_role || u.user_metadata?.role);
        const emailLower = String(prof?.email || u.email || '').toLowerCase();
        if (
          u.id === PROTECTED_ADMIN_UUID ||
          emailLower === INITIAL_ADMIN_EMAIL ||
          ['admin', 'gestionnaire', 'comptable'].includes(role)
        ) {
          continue;
        }
        const phoneVal = prof?.phone || u.phone || u.user_metadata?.phone || '';
        const c = evaluateAccountCompliance({
          id: u.id,
          email: emailLower,
          role,
          phoneConfirmed: Boolean(u.phone_confirmed_at),
          phoneVerifiedMeta: Boolean(u.user_metadata?.phone_verified),
          phoneVerifiedProfile: Boolean(prof?.phone_verified),
          phone: phoneVal,
        });
        if (!c.compliant) {
          flagged.push({
            id: u.id,
            identifier: phoneVal || emailLower || u.id,
            email: emailLower || undefined,
            phone: phoneVal || undefined,
            role,
            reasons: c.reasons,
          });
        }
        }
      }
    } catch {
      // ignore
    }
  }

  res.status(200).json({
    success: true,
    flaggedCount: flagged.length,
    flaggedAccounts: flagged.slice(0, 50),
  });
});

app.post('/api/admin/purge-unverified-accounts', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({
      success: false,
      error: 'Accès refusé : seul un administrateur peut lancer la purge des comptes non vérifiés.',
    });
    return;
  }

  const result = await purgeUnverifiedPhoneAccounts({
    source: 'admin_manual_purge',
    triggeredById: authCheck.user.id,
    triggeredByEmail: authCheck.user.email,
  });

  res.status(200).json({
    success: true,
    ...result,
    message:
      result.deletedCount > 0
        ? `${result.deletedCount} compte(s) incomplet(s) (sans téléphone ni e-mail valide) supprimé(s).`
        : 'Tous les comptes clients et livreurs actuels sont conformes.',
  });
});

app.get('/api/admin/config-health', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé à l’administration.' });
    return;
  }

  const supabasePhoneAuthEnabled = await isSupabasePhoneAuthEnabled();
  const smsStatus = getSmsGatewayStatus();

  const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const geminiKeyPresent = Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY');
  let geminiLiveOk = false;
  let geminiErrorSummary: string | null = null;
  if (geminiKeyPresent) {
    try {
      const ai = getServerGeminiClient();
      if (ai) {
        const probe = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: 'Réponds uniquement OK.',
        });
        geminiLiveOk = Boolean(probe.text && probe.text.trim().length > 0);
      }
    } catch (err: any) {
      geminiErrorSummary = String(err?.message || 'UNKNOWN_ERROR')
        .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED]')
        .slice(0, 180);
    }
  }

  const mapsKey = String(process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim();

  res.status(200).json({
    success: true,
    checkedAt: new Date().toISOString(),
    phoneAuth: {
      supabasePhoneAuthEnabled,
      smsGatewayConfigured: smsStatus.configured,
      zomloaConfigured: smsStatus.zomloaConfigured,
      zomloaWebhookConfigured: smsStatus.zomloaWebhookConfigured,
      provider: supabasePhoneAuthEnabled ? 'supabase' : smsStatus.provider,
      ready: smsStatus.configured || supabasePhoneAuthEnabled,
    },
    sms: {
      provider: supabasePhoneAuthEnabled ? 'supabase' : smsStatus.provider,
      zomloaConfigured: smsStatus.zomloaConfigured,
      zomloaWebhookConfigured: smsStatus.zomloaWebhookConfigured,
      webhookConfigured: smsStatus.webhookConfigured,
    },
    gemini: {
      keyPresent: geminiKeyPresent,
      keyLength: geminiKey.length,
      liveOk: geminiLiveOk,
      errorSummary: geminiErrorSummary,
    },
    maps: {
      keyPresent: Boolean(mapsKey),
    },
  });
});

// -----------------------------------------------------------------------------
// 8b. Zomloa SMS Gateway (Solde Admin, Journaux DLR & Webhook Officiel)
// -----------------------------------------------------------------------------
app.all('/api/webhooks/zomloa', async (req: Request, res: Response) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ success: false, error: 'Méthode non autorisée. Utilisez POST.' });
    return;
  }

  const webhookEnabled =
    String(process.env.ZOMLOA_WEBHOOK_ENABLED || '').trim().toLowerCase() !== 'false';
  const webhookSecret = String(process.env.ZOMLOA_WEBHOOK_SECRET || '').trim();
  if (!webhookEnabled || !webhookSecret) {
    res.status(410).json({
      success: false,
      disabled: true,
      error: 'Webhook Zomloa désactivé.',
    });
    return;
  }

  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : (req as Request & { rawBody?: Buffer }).rawBody ||
      (typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf8')
        : Buffer.from(JSON.stringify(req.body || {}), 'utf8'));

  const validation = validateAndParseZomloaWebhook({
    rawBody,
    signatureHeader: req.header('x-zomloa-signature'),
    eventHeader: req.header('x-zomloa-event'),
    deliveryIdHeader: req.header('x-zomloa-delivery-id') || req.header('x-event-id'),
    webhookSecret,
  });

  if (!validation.ok) {
    res.status(validation.status).json({ success: false, error: validation.error });
    return;
  }

  const evt = validation.event;
  const nowIso = new Date().toISOString();
  const targetDispatchStatus: 'DELIVERED' | 'FAILED' =
    evt.eventType === 'sms.delivered' ? 'DELIVERED' : 'FAILED';

  const isMemoryDuplicate = serverSmsDeliveryEvents.some(
    (existing) =>
      (existing.providerMessageId === evt.providerMessageId &&
        existing.eventType === evt.eventType) ||
      (evt.externalDeliveryId && existing.externalDeliveryId === evt.externalDeliveryId)
  );

  if (isMemoryDuplicate) {
    res.status(200).json({
      success: true,
      duplicate: true,
      event: evt.eventType,
      messageId: evt.providerMessageId,
    });
    return;
  }

  if (hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { error: insertErr } = await supabaseAdmin.from('sms_delivery_events').insert([
        {
          external_delivery_id: evt.externalDeliveryId,
          provider_message_id: evt.providerMessageId,
          recipient: evt.recipient,
          sender_id: evt.senderId,
          event_type: evt.eventType,
          status: evt.status,
          units: evt.units,
          delivered_at: evt.deliveredAt,
          failure_reason: evt.failureReason,
          provider_timestamp: evt.providerTimestamp,
          payload: evt.payload,
          received_at: nowIso,
        },
      ]);

      if (insertErr?.code === '23505') {
        res.status(200).json({
          success: true,
          duplicate: true,
          event: evt.eventType,
          messageId: evt.providerMessageId,
        });
        return;
      }

      if (!insertErr) {
        await supabaseAdmin
          .from('sms_dispatch_logs')
          .update({
            delivery_status: targetDispatchStatus,
            delivered_at: evt.deliveredAt || (targetDispatchStatus === 'DELIVERED' ? nowIso : null),
            failure_reason: evt.failureReason,
            updated_at: nowIso,
          })
          .eq('provider_message_id', evt.providerMessageId);
      }
    } catch {
      // Fallback mémoire garanti
    }
  }

  serverSmsDeliveryEvents.unshift({
    ...evt,
    id: crypto.randomUUID(),
    receivedAt: nowIso,
  });
  if (serverSmsDeliveryEvents.length > 500) {
    serverSmsDeliveryEvents.length = 500;
  }

  for (const log of serverSmsDispatchLogs) {
    if (log.provider_message_id === evt.providerMessageId) {
      log.delivery_status = targetDispatchStatus;
      log.delivered_at = evt.deliveredAt || (targetDispatchStatus === 'DELIVERED' ? nowIso : log.delivered_at);
      log.failure_reason = evt.failureReason;
      log.updated_at = nowIso;
    }
  }

  recordServerAudit({
    user_role: 'system',
    action: evt.eventType === 'sms.delivered' ? 'ZOMLOA_SMS_DELIVERED' : 'ZOMLOA_SMS_FAILED',
    entity_type: 'system',
    entity_id: evt.providerMessageId,
    details: `Rapport Zomloa ${evt.eventType} (${evt.status}) pour ${evt.recipient.slice(0, 6)}****`,
  });

  res.status(200).json({
    success: true,
    duplicate: false,
    event: evt.eventType,
    messageId: evt.providerMessageId,
    deliveryStatus: targetDispatchStatus,
  });
});

app.get('/api/admin/zomloa/credit', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire', 'comptable'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé à l’administration BKO-Livraison.' });
    return;
  }

  const creditRes = await fetchZomloaSmsCredit(process.env);
  if (!creditRes.ok) {
    res.status(creditRes.codeError === 'SMS_GATEWAY_NOT_CONFIGURED' ? 503 : 502).json({
      success: false,
      code: creditRes.codeError || 'CREDIT_FETCH_FAILED',
      error: creditRes.error || 'Impossible de consulter le solde SMS Zomloa.',
    });
    return;
  }

  res.status(200).json({
    success: true,
    credit: creditRes.credit,
    packname: creditRes.packname,
    organizationId: creditRes.organizationId,
  });
});

app.get('/api/admin/zomloa/events', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (!['admin', 'gestionnaire'].includes(authCheck.user.role)) {
    res.status(403).json({ success: false, error: 'Accès réservé à l’administration BKO-Livraison.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const [{ data: events }, { data: dispatches }] = await Promise.all([
        supabaseAdmin
          .from('sms_delivery_events')
          .select('id, external_delivery_id, provider_message_id, recipient, sender_id, event_type, status, units, delivered_at, failure_reason, provider_timestamp, received_at')
          .order('received_at', { ascending: false })
          .limit(50),
        supabaseAdmin
          .from('sms_dispatch_logs')
          .select('id, provider, provider_message_id, recipient, sender_id, category, order_id, user_id, delivery_status, total_units, failure_reason, delivered_at, created_at, updated_at')
          .order('created_at', { ascending: false })
          .limit(50),
      ]);

      if (events || dispatches) {
        res.status(200).json({
          success: true,
          source: 'supabase',
          events: events || [],
          dispatches: dispatches || [],
        });
        return;
      }
    } catch {
      // Fallback mémoire
    }
  }

  res.status(200).json({
    success: true,
    source: 'local',
    events: serverSmsDeliveryEvents.slice(0, 50).map((e) => ({
      id: e.id,
      external_delivery_id: e.externalDeliveryId,
      provider_message_id: e.providerMessageId,
      recipient: e.recipient,
      sender_id: e.senderId,
      event_type: e.eventType,
      status: e.status,
      units: e.units,
      delivered_at: e.deliveredAt,
      failure_reason: e.failureReason,
      provider_timestamp: e.providerTimestamp,
      received_at: e.receivedAt,
    })),
    dispatches: serverSmsDispatchLogs.slice(0, 50),
  });
});

app.get('/api/admin/db/overview', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({
      success: false,
      error: 'Accès refusé (403) : la gestion de la base de données est réservée exclusivement aux administrateurs.',
    });
    return;
  }

  const metas = Object.values(ADMIN_DB_SCHEMA);
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const tablesWithCounts = await Promise.all(
      metas.map(async (meta) => {
        const { count } = await supabaseAdmin
          .from(meta.table)
          .select('*', { count: 'exact', head: true });
        return {
          ...meta,
          rowCount: typeof count === 'number' ? count : 0,
        };
      })
    );
    res.status(200).json({ success: true, source: 'supabase', tables: tablesWithCounts });
    return;
  }

  const localClientList = Array.from(serverUsersById.values()).filter((u) => u.role === 'client');
  const localCounts: Record<string, number> = {
    profiles: serverUsersById.size,
    clients: localClientList.length,
    couriers: serverCouriers.size,
    orders: serverOrders.size,
    payments: serverPayments.size,
    audit_logs: serverAuditLogs.length,
  };
  res.status(200).json({
    success: true,
    source: 'local',
    tables: metas.map((m) => ({ ...m, rowCount: localCounts[m.table] ?? 0 })),
  });
});

app.get('/api/admin/db/rows', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Accès refusé (403) : administrateur requis.' });
    return;
  }

  const table = String(req.query.table || '').trim();
  const meta = ADMIN_DB_SCHEMA[table];
  if (!meta) {
    res.status(400).json({ success: false, error: 'Table non autorisée ou inconnue.' });
    return;
  }

  const search = sanitizeText(String(req.query.search || ''), 80).toLowerCase();
  const sortByRaw = String(req.query.sortBy || meta.defaultSort);
  const sortBy = meta.columns.some((c) => c.name === sortByRaw) ? sortByRaw : meta.defaultSort;
  const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
  const filterField = String(req.query.filterField || '').trim();
  const filterValue = String(req.query.filterValue || '').trim();
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const selectCols = meta.columns.map((c) => c.name).join(',');
    let query = supabaseAdmin.from(table).select(selectCols, { count: 'exact' });

    if (filterField && filterValue && meta.columns.some((c) => c.name === filterField)) {
      if (filterValue === 'true' || filterValue === 'false') {
        query = query.eq(filterField, filterValue === 'true');
      } else {
        query = query.eq(filterField, filterValue);
      }
    }

    if (search && meta.searchColumns.length > 0) {
      const safeTerm = search.replace(/[,()%*]/g, '');
      if (safeTerm) {
        const orExpr = meta.searchColumns.map((col) => `${col}.ilike.%${safeTerm}%`).join(',');
        query = query.or(orExpr);
      }
    }

    const { data, count, error } = await query
      .order(sortBy, { ascending: sortDir === 'asc' })
      .range(offset, offset + limit - 1);

    if (error) {
      res.status(500).json({ success: false, error: 'Erreur lors de la lecture sécurisée de la table.' });
      return;
    }

    const rows = (data || []).map((r: any) => sanitizeDbRowForAdmin(table, r));
    res.status(200).json({ success: true, rows, total: count ?? rows.length, meta });
    return;
  }

  let localRows: Record<string, any>[] = [];
  if (table === 'profiles') localRows = Array.from(serverUsersById.values());
  else if (table === 'clients') localRows = Array.from(serverUsersById.values()).filter((u) => u.role === 'client');
  else if (table === 'couriers') localRows = Array.from(serverCouriers.values());
  else if (table === 'orders') localRows = Array.from(serverOrders.values());
  else if (table === 'payments') localRows = Array.from(serverPayments.values());
  else if (table === 'audit_logs') localRows = [...serverAuditLogs];

  localRows = localRows.map((r) => sanitizeDbRowForAdmin(table, r));
  if (filterField && filterValue) {
    localRows = localRows.filter((r) => String(r[filterField]) === filterValue);
  }
  if (search) {
    localRows = localRows.filter((r) =>
      meta.searchColumns.some((col) => String(r[col] ?? '').toLowerCase().includes(search))
    );
  }
  localRows.sort((a, b) => {
    const va = String(a[sortBy] ?? '');
    const vb = String(b[sortBy] ?? '');
    return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
  });
  const total = localRows.length;
  res.status(200).json({
    success: true,
    rows: localRows.slice(offset, offset + limit),
    total,
    meta,
  });
});

app.patch('/api/admin/db/row', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Accès refusé (403) : administrateur requis.' });
    return;
  }

  const { table, id, patch } = req.body || {};
  const meta = ADMIN_DB_SCHEMA[String(table || '')];
  if (!meta || !id || !patch || typeof patch !== 'object') {
    res.status(400).json({ success: false, error: 'Paramètres de mise à jour invalides.' });
    return;
  }
  if (meta.editableColumns.length === 0) {
    res.status(403).json({ success: false, error: `La table ${table} est en lecture seule.` });
    return;
  }

  const safePatch: Record<string, any> = {};
  for (const col of meta.editableColumns) {
    if (col in patch) {
      const v = patch[col];
      if (col === 'role') {
        if (!['client', 'livreur', 'admin', 'gestionnaire', 'comptable'].includes(v)) {
          res.status(400).json({ success: false, error: 'Rôle invalide.' });
          return;
        }
        if (table === 'profiles' && id === authCheck.user.id && v !== 'admin') {
          res.status(400).json({
            success: false,
            error: 'Impossible de retirer votre propre rôle administrateur.',
          });
          return;
        }
      }
      if (col === 'is_active' && table === 'profiles' && id === authCheck.user.id && v === false) {
        res.status(400).json({
          success: false,
          error: 'Impossible de désactiver votre propre compte administrateur actif.',
        });
        return;
      }
      safePatch[col] = typeof v === 'string' ? sanitizeText(v, 250) : v;
    }
  }

  if (Object.keys(safePatch).length === 0) {
    res.status(400).json({ success: false, error: 'Aucune colonne modifiable autorisée fournie.' });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { data, error } = await supabaseAdmin
      .from(meta.table)
      .update(safePatch)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error || !data) {
      res.status(error ? 400 : 404).json({
        success: false,
        error: error?.message || 'Enregistrement introuvable.',
      });
      return;
    }

    await supabaseAdmin.from('audit_logs').insert([
      {
        user_id: authCheck.user.id,
        user_email: authCheck.user.email,
        user_role: authCheck.user.role,
        action: 'DB_ROW_UPDATED',
        entity_type: 'system',
        entity_id: String(id),
        details: `Table ${meta.table} (${id}) modifiée : ${Object.keys(safePatch).join(', ')}`,
      },
    ]);

    res.status(200).json({ success: true, row: sanitizeDbRowForAdmin(meta.table, data) });
    return;
  }

  res.status(200).json({ success: true, row: { id, ...safePatch } });
});

app.delete('/api/admin/db/row', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Accès refusé (403) : administrateur requis.' });
    return;
  }

  const { table, id, confirmDelete } = req.body || {};
  const meta = ADMIN_DB_SCHEMA[String(table || '')];
  if (!meta || !id) {
    res.status(400).json({ success: false, error: 'Table ou identifiant invalide.' });
    return;
  }
  if (!meta.deletable) {
    res.status(403).json({
      success: false,
      error: `Suppression interdite sur la table protégée "${meta.table}".`,
    });
    return;
  }
  if (confirmDelete !== true) {
    res.status(400).json({
      success: false,
      error: 'Confirmation explicite requise avant toute suppression.',
    });
    return;
  }

  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const { error } = await supabaseAdmin.from(meta.table).delete().eq('id', id);
    if (error) {
      res.status(400).json({
        success: false,
        error: 'Suppression impossible (des données liées existent peut-être) : ' + error.message,
      });
      return;
    }

    await supabaseAdmin.from('audit_logs').insert([
      {
        user_id: authCheck.user.id,
        user_email: authCheck.user.email,
        user_role: authCheck.user.role,
        action: 'DB_ROW_DELETED',
        entity_type: 'system',
        entity_id: String(id),
        details: `Suppression confirmée sur la table ${meta.table} (ID: ${id})`,
      },
    ]);
    res.status(200).json({ success: true });
    return;
  }

  res.status(200).json({ success: true });
});

app.get('/api/admin/db/export-csv', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({ success: false, error: 'Accès refusé (403) : administrateur requis.' });
    return;
  }

  const table = String(req.query.table || '').trim();
  const meta = ADMIN_DB_SCHEMA[table];
  if (!meta) {
    res.status(400).json({ success: false, error: 'Table non autorisée.' });
    return;
  }

  let rows: Record<string, any>[] = [];
  if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
    const supabaseAdmin = createAdminClient();
    const selectCols = meta.columns.map((c) => c.name).join(',');
    const { data } = await supabaseAdmin
      .from(table)
      .select(selectCols)
      .order(meta.defaultSort, { ascending: false })
      .limit(1000);
    rows = (data || []).map((r: any) => sanitizeDbRowForAdmin(table, r));

    await supabaseAdmin.from('audit_logs').insert([
      {
        user_id: authCheck.user.id,
        user_email: authCheck.user.email,
        user_role: authCheck.user.role,
        action: 'DB_EXPORT_CSV',
        entity_type: 'system',
        details: `Export CSV autorisé de la table ${table} (${rows.length} lignes)`,
      },
    ]);
  }

  const headers = meta.columns.map((c) => c.name);
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bko-${table}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.status(200).send(csvLines.join('\n'));
});

app.get('/api/admin/export-project-zip', async (req: Request, res: Response) => {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return;
  }
  if (authCheck.user.role !== 'admin') {
    res.status(403).json({
      success: false,
      error: 'Accès refusé (403) : téléchargement réservé à l’administrateur principal.',
    });
    return;
  }

  try {
    const entries = collectProjectZipEntries(__dirname);
    const zipBuffer = buildZipBuffer(entries);
    const dateStamp = new Date().toISOString().slice(0, 10);

    recordServerAudit({
      user_id: authCheck.user.id,
      user_email: authCheck.user.email,
      user_role: authCheck.user.role,
      action: 'PROJECT_ZIP_EXPORTED',
      entity_type: 'system',
      details: `Export ZIP complet BKO-Livraison (${entries.length} fichiers, ${zipBuffer.length} octets, secrets exclus)`,
    });

    if (authCheck.user.authSource === 'supabase' && hasSupabaseServerAdmin()) {
      try {
        const supabaseAdmin = createAdminClient();
        await supabaseAdmin.from('audit_logs').insert([
          {
            user_id: authCheck.user.id,
            user_email: authCheck.user.email,
            user_role: authCheck.user.role,
            action: 'PROJECT_ZIP_EXPORTED',
            entity_type: 'system',
            details: `Export ZIP complet BKO-Livraison (${entries.length} fichiers)`,
          },
        ]);
      } catch {
        // non-blocking audit log
      }
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="bko-livraison-complet-${dateStamp}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(zipBuffer);
  } catch (err: any) {
    console.error('[BKO-Livraison] Erreur génération archive ZIP:', err);
    res.status(500).json({
      success: false,
      error: 'Impossible de générer l’archive ZIP complète pour le moment.',
    });
  }
});

// -----------------------------------------------------------------------------
// 8c. BKO-LIVRAISON SECURITY OPERATIONS CENTER (SOC 24/7 — ADMIN UNIQUEMENT)
// -----------------------------------------------------------------------------
let socWatchdogRunning = false;

async function collectDomainSnapshotForSoc() {
  let orders: any[] = Array.from(serverOrders.values());
  let couriers: any[] = Array.from(serverCouriers.values());
  let payments: any[] = Array.from(serverPayments.values());
  let paymentEvents: any[] = [];
  let smsLogs: any[] = [...serverSmsDispatchLogs];
  let smsEvents: any[] = [...serverSmsDeliveryEvents];
  let liveLocations: Record<string, { lat: number; lng: number; recordedAt?: string; updated_at?: string }> = {};
  let usersCount = serverUsersById.size;
  let dbStatus: 'UP' | 'DEGRADED' | 'DOWN' | 'UNCONFIGURED' = 'UNCONFIGURED';
  let dbLatencyMs: number | null = null;
  let dbErrorDetail = 'Supabase non configuré côté serveur';

  for (const [cid, loc] of serverCourierLocationStore.entries()) {
    liveLocations[cid] = {
      lat: loc.lat,
      lng: loc.lng,
      recordedAt: loc.recordedAt,
      updated_at: loc.updated_at,
    };
  }

  if (hasSupabaseServerAdmin()) {
    const t0 = Date.now();
    try {
      const supabaseAdmin = createAdminClient();
      const [ordRes, courRes, payRes, profCntRes, peRes, liveRes, smsLogRes, smsEvtRes] =
        await Promise.all([
          supabaseAdmin
            .from('orders')
            .select('id, tracking_number, status, courier_id, courier_name, payment_method, payment_status, delivery_fee_fcfa, created_at, updated_at')
            .order('created_at', { ascending: false })
            .limit(400),
          supabaseAdmin
            .from('couriers')
            .select('id, user_id, full_name, status, is_active, is_online, current_lat, current_lng, last_location_at, last_seen_at')
            .limit(400),
          supabaseAdmin
            .from('payments')
            .select('id, order_id, order_tracking, amount_fcfa, method, provider, status, webhook_verified, created_at, received_at')
            .order('created_at', { ascending: false })
            .limit(400),
          supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true }),
          supabaseAdmin
            .from('payment_events')
            .select('id, order_id, provider, event_type, verified, processed, created_at')
            .order('created_at', { ascending: false })
            .limit(100),
          supabaseAdmin
            .from('courier_live_locations')
            .select('courier_id, lat, lng, recorded_at, updated_at'),
          supabaseAdmin
            .from('sms_dispatch_logs')
            .select('id, recipient_phone, status, provider, created_at')
            .order('created_at', { ascending: false })
            .limit(50),
          supabaseAdmin
            .from('sms_delivery_events')
            .select('id, event_type, created_at')
            .order('created_at', { ascending: false })
            .limit(50),
        ]);

      dbLatencyMs = Date.now() - t0;
      if (ordRes.error && courRes.error) {
        dbStatus = 'DOWN';
        dbErrorDetail = ordRes.error.message || 'Erreur de lecture Supabase';
      } else {
        dbStatus = dbLatencyMs > 2500 ? 'DEGRADED' : 'UP';
        dbErrorDetail = `Latence requête ${dbLatencyMs} ms`;
      }

      if (Array.isArray(ordRes.data)) orders = ordRes.data;
      if (Array.isArray(courRes.data)) couriers = courRes.data;
      if (Array.isArray(payRes.data)) payments = payRes.data;
      if (typeof profCntRes.count === 'number') usersCount = profCntRes.count;
      if (Array.isArray(peRes.data)) paymentEvents = peRes.data;
      if (Array.isArray(liveRes.data)) {
        for (const loc of liveRes.data) {
          if (loc?.courier_id && isValidCoordinatePair(loc.lat, loc.lng)) {
            liveLocations[String(loc.courier_id)] = {
              lat: Number(loc.lat),
              lng: Number(loc.lng),
              recordedAt: loc.recorded_at,
              updated_at: loc.updated_at || loc.recorded_at,
            };
          }
        }
      }
      if (Array.isArray(smsLogRes.data) && smsLogRes.data.length > 0) smsLogs = smsLogRes.data;
      if (Array.isArray(smsEvtRes.data) && smsEvtRes.data.length > 0) smsEvents = smsEvtRes.data;

      // Vérifier si les tables SOC dédiées (migration 14) existent
      const socCheck = await supabaseAdmin.from('soc_monitoring_config').select('id').limit(1);
      socStore.setSupabaseSocTablesReady(!socCheck.error);
    } catch (err: any) {
      dbLatencyMs = Date.now() - t0;
      dbStatus = 'DOWN';
      dbErrorDetail = String(err?.message || 'Supabase injoignable').slice(0, 140);
      socStore.setSupabaseSocTablesReady(false);
    }
  }

  return {
    orders,
    couriers,
    payments,
    paymentEvents,
    smsLogs,
    smsEvents,
    liveLocations,
    usersCount,
    dbStatus,
    dbLatencyMs,
    dbErrorDetail,
  };
}

export async function runSocWatchdogCycle() {
  if (socWatchdogRunning) return;
  socWatchdogRunning = true;
  const checkedAt = new Date().toISOString();

  try {
    const snap = await collectDomainSnapshotForSoc();
    const cfg = socStore.getConfig();

    // 1. Sondes de disponibilité réelles
    socStore.recordUptimeCheck({
      checked_at_utc: checkedAt,
      service_name: 'app',
      status: 'UP',
      latency_ms: 1,
      details: `Serveur actif (${Math.round(process.uptime())} s uptime)`,
    });

    socStore.recordUptimeCheck({
      checked_at_utc: checkedAt,
      service_name: 'supabase_db',
      status: snap.dbStatus,
      latency_ms: snap.dbLatencyMs,
      details: snap.dbErrorDetail,
    });

    if (snap.dbStatus === 'DOWN') {
      socStore.recordIncident({
        category: 'DATABASE_UNAVAILABLE',
        severity: 'CRITICAL',
        source: 'supabase_db',
        title: 'Base de données Supabase inaccessible',
        description: snap.dbErrorDetail,
        recommended_action: 'Vérifier la connectivité réseau, le projet Supabase et les quotas PostgreSQL.',
        fingerprint: 'supabase-db-down',
        createAlert: true,
      });
    }

    socStore.recordUptimeCheck({
      checked_at_utc: checkedAt,
      service_name: 'supabase_auth',
      status: hasSupabaseServerAdmin()
        ? snap.dbStatus === 'DOWN'
          ? 'DEGRADED'
          : 'UP'
        : 'UNCONFIGURED',
      latency_ms: snap.dbLatencyMs,
      details: hasSupabaseServerAdmin()
        ? 'Vérification JWKS & Auth active'
        : 'Variables Supabase Auth absentes',
    });

    const mapsKey = resolveGoogleMapsBrowserKey();
    socStore.recordUptimeCheck({
      checked_at_utc: checkedAt,
      service_name: 'maps',
      status: mapsKey ? 'UP' : 'UNCONFIGURED',
      latency_ms: null,
      details: mapsKey ? 'Clé Google Maps Platform présente' : 'Données indisponibles (clé Maps non configurée)',
    });

    const paydunyaCfg = resolvePayDunyaConfig(process.env);
    socStore.recordUptimeCheck({
      checked_at_utc: checkedAt,
      service_name: 'paydunya',
      status: paydunyaCfg.configured ? 'UP' : 'UNCONFIGURED',
      latency_ms: null,
      details: paydunyaCfg.configured
        ? `Mode ${paydunyaCfg.mode} actif`
        : 'Données indisponibles (PayDunya non configuré)',
    });

    const smsStatus = getSmsGatewayStatus();
    socStore.recordUptimeCheck({
      checked_at_utc: checkedAt,
      service_name: 'zomloa',
      status: smsStatus.configured ? 'UP' : 'UNCONFIGURED',
      latency_ms: null,
      details: smsStatus.configured
        ? `Passerelle SMS (${smsStatus.provider}) configurée`
        : 'Données indisponibles (passerelle Zomloa non configurée)',
    });

    // 2. Intégrité d'affectation des commandes (anti-double affectation / livreur inactif)
    const orderAnomalies = detectOrderAssignmentAnomalies(snap.orders, snap.couriers);
    for (const anomaly of orderAnomalies) {
      socStore.recordIncident({
        category: 'ORDER_INTEGRITY_ANOMALY',
        severity: anomaly.severity,
        source: 'orders_watchdog',
        title: `Anomalie commande ${anomaly.tracking_number}`,
        description: anomaly.issue,
        recommended_action: 'Contrôler l’affectation de la course dans l’onglet Commandes.',
        fingerprint: `order-anomaly:${anomaly.order_id}`,
        createAlert: true,
      });
    }

    // 3. Surveillance GPS réelle des livreurs en cours de livraison
    const gpsHealth = evaluateCourierGpsHealth(
      snap.couriers,
      snap.liveLocations,
      snap.orders,
      cfg.gps_stale_threshold_seconds
    );
    for (const g of gpsHealth) {
      if (g.has_active_delivery && (g.sync_state === 'STALE' || g.sync_state === 'MISSING')) {
        socStore.recordIncident({
          category: 'GPS_INTERRUPTION',
          severity: 'MEDIUM',
          source: 'gps_watchdog',
          title: `Interruption signal GPS en course (${g.full_name})`,
          description:
            g.sync_state === 'MISSING'
              ? 'Aucune coordonnée GPS reçue alors que le livreur a une livraison active.'
              : `Dernière position reçue il y a ${g.age_seconds} s (seuil ${cfg.gps_stale_threshold_seconds} s).`,
          recommended_action: 'Contacter le livreur ou vérifier la connectivité réseau / permission GPS.',
          fingerprint: `gps-stale:${g.courier_id}`,
          affected_actor_label: g.full_name,
          createAlert: true,
        });
      }
    }

    socStore.setLastWatchdogAtUtc(checkedAt);

    // Persister les sondes dans Supabase si la migration 14 a été exécutée
    if (socStore.isSupabaseSocTablesReady() && hasSupabaseServerAdmin()) {
      try {
        const supabaseAdmin = createAdminClient();
        const latest = Object.values(socStore.getLatestServiceStatuses()).filter(Boolean) as any[];
        if (latest.length > 0) {
          await supabaseAdmin.from('soc_uptime_checks').insert(
            latest.map((u) => ({
              id: u.id,
              checked_at_utc: u.checked_at_utc,
              service_name: u.service_name,
              status: u.status,
              latency_ms: u.latency_ms,
              details: u.details,
            }))
          );
        }
      } catch {
        // non-blocking persistence
      }
    }
  } finally {
    socWatchdogRunning = false;
  }
}

async function requirePrimaryAdminForSoc(req: Request, res: Response) {
  const authCheck = await authenticateRequest(req);
  if (!authCheck.user) {
    res.status(authCheck.status).json({ success: false, error: authCheck.error });
    return null;
  }
  if (authCheck.user.role !== 'admin') {
    socStore.appendAuditEntry({
      actor_id: authCheck.user.id,
      actor_role: authCheck.user.role,
      actor_label: authCheck.user.email || authCheck.user.phone || authCheck.user.id,
      action_type: 'SOC_UNAUTHORIZED_ACCESS',
      resource_type: 'soc',
      resource_id: req.originalUrl.split('?')[0],
      outcome: 'DENIED',
      correlation_id: (req as Request & { socCorrelationId?: string }).socCorrelationId,
      metadata: { attemptedPath: req.originalUrl.split('?')[0] },
    });
    res.status(403).json({
      success: false,
      error: 'Accès strictement refusé (403) : le Centre de Cybersécurité SOC est réservé à l’administrateur principal.',
    });
    return null;
  }
  return authCheck.user;
}

app.get('/api/admin/soc/overview', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;

  await runSocWatchdogCycle();
  const snap = await collectDomainSnapshotForSoc();
  const cfg = socStore.getConfig();
  const telemetry = socStore.getTelemetrySnapshot();
  const gpsDiagnostics = evaluateCourierGpsHealth(
    snap.couriers,
    snap.liveLocations,
    snap.orders,
    cfg.gps_stale_threshold_seconds
  );
  const orderAnomalies = detectOrderAssignmentAnomalies(snap.orders, snap.couriers);
  const services = socStore.getLatestServiceStatuses();
  const incidents = socStore.getIncidents();
  const alerts = socStore.getAlerts();
  const auditTrail = socStore.getAuditTrail(100);
  const lastAdminAudit = auditTrail.find((a) => a.actor_role === 'admin') || null;

  const activeOrderStatuses = new Set(['livreur_affecte', 'recuperation_effectuee', 'en_livraison']);
  const activeCourierIds = new Set(
    snap.orders
      .filter((o) => o.courier_id && activeOrderStatuses.has(o.status))
      .map((o) => String(o.courier_id))
  );

  const uptimeChecks = socStore.getUptimeChecks(120);
  const appChecks = uptimeChecks.filter((c) => c.service_name === 'app');
  const availabilityPercent =
    appChecks.length > 0
      ? Math.round((appChecks.filter((c) => c.status === 'UP').length / appChecks.length) * 10000) / 100
      : 100;

  const unavailableSources: string[] = [];
  if (services.maps?.status === 'UNCONFIGURED') unavailableSources.push('Google Maps Platform (clé non configurée)');
  if (services.paydunya?.status === 'UNCONFIGURED') unavailableSources.push('PayDunya API (clés non configurées)');
  if (services.zomloa?.status === 'UNCONFIGURED') unavailableSources.push('Passerelle SMS Zomloa (non configurée)');
  if (!telemetry.runtimeEnvironment.cloudRunService) {
    unavailableSources.push('Métriques Cloud Monitoring API externes (niveau Cloud Run natif actif)');
  }

  res.status(200).json({
    success: true,
    checkedAtUtc: new Date().toISOString(),
    lastWatchdogAtUtc: socStore.getLastWatchdogAtUtc(),
    supabaseSocTablesReady: socStore.isSupabaseSocTablesReady(),
    availabilityPercent,
    services,
    uptimeHistory: uptimeChecks.slice(0, 48),
    kpis: {
      totalUsers: snap.usersCount,
      activeCouriers: snap.couriers.filter((c) => c.status === 'approuve' && c.is_online !== false).length,
      couriersInDelivery: activeCourierIds.size,
      couriersSuspended: snap.couriers.filter((c) => c.status === 'suspendu').length,
      ordersPending: snap.orders.filter((o) => ['en_attente', 'confirmee'].includes(o.status)).length,
      ordersInProgress: snap.orders.filter((o) => activeOrderStatuses.has(o.status)).length,
      ordersCompleted: snap.orders.filter((o) => o.status === 'livree').length,
      ordersCancelled: snap.orders.filter((o) => o.status === 'annulee').length,
      paymentsSucceeded: snap.payments.filter((p) => ['paye', 'verifie'].includes(p.status)).length,
      paymentsFailed: snap.payments.filter((p) => ['echec', 'annule', 'failed'].includes(p.status)).length,
      technicalErrors5xx: telemetry.totalHttp5xx,
      securityIncidentsTotal: incidents.length,
      unresolvedAlerts: alerts.filter((a) => a.status !== 'RESOLVED').length,
      lastAdminActivity: lastAdminAudit,
    },
    telemetry,
    gpsDiagnostics,
    orderAnomalies,
    paymentEvents: snap.paymentEvents,
    smsMetrics: {
      dispatchLogsCount: snap.smsLogs.length,
      deliveryEventsCount: snap.smsEvents.length,
    },
    unavailableSources,
  });
});

app.get('/api/admin/soc/telemetry', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  res.status(200).json({
    success: true,
    checkedAtUtc: new Date().toISOString(),
    telemetry: socStore.getTelemetrySnapshot(),
    services: socStore.getLatestServiceStatuses(),
  });
});

app.get('/api/admin/soc/incidents', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  const severity = typeof req.query.severity === 'string' ? req.query.severity.toUpperCase() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : '';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  const filtered = socStore.getIncidents().filter((inc) => {
    if (severity && inc.severity !== severity) return false;
    if (status && inc.status !== status) return false;
    if (category && inc.category !== category) return false;
    if (
      search &&
      !`${inc.incident_code} ${inc.title} ${inc.description} ${inc.source} ${inc.category} ${inc.affected_actor_label || ''}`
        .toLowerCase()
        .includes(search)
    ) {
      return false;
    }
    return true;
  });

  res.status(200).json({
    success: true,
    total: filtered.length,
    incidents: filtered.slice(0, 200),
  });
});

app.patch('/api/admin/soc/incidents/:id', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  const incidentId = String(req.params.id || '').trim();
  const nextStatus = String(req.body?.status || '').toUpperCase() as SocIncidentStatus;
  const note = sanitizeText(req.body?.note || '', 300);

  if (!['NEW', 'INVESTIGATING', 'CONTAINED', 'RESOLVED', 'FALSE_POSITIVE'].includes(nextStatus)) {
    res.status(400).json({ success: false, error: 'Statut d’incident SOC invalide.' });
    return;
  }

  const result = socStore.updateIncident(
    incidentId,
    nextStatus,
    note,
    adminUser.email || adminUser.full_name
  );
  if (!result.ok) {
    res.status(404).json({ success: false, error: result.error });
    return;
  }

  recordServerAudit({
    user_id: adminUser.id,
    user_email: adminUser.email || adminUser.phone,
    user_role: adminUser.role,
    action: 'SOC_INCIDENT_UPDATED',
    entity_type: 'soc_incident',
    entity_id: result.incident.incident_code,
    details: `Incident ${result.incident.incident_code} -> ${nextStatus}${note ? ` (${note})` : ''}`,
  });

  res.status(200).json({ success: true, incident: result.incident });
});

app.get('/api/admin/soc/alerts', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  res.status(200).json({
    success: true,
    alerts: socStore.getAlerts(),
  });
});

app.post('/api/admin/soc/alerts/:id/ack', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  const alertId = String(req.params.id || '').trim();
  const nextStatus = String(req.body?.status || 'ACKNOWLEDGED').toUpperCase() as SocAlertStatus;
  const note = sanitizeText(req.body?.note || '', 240);

  if (!['OPEN', 'ACKNOWLEDGED', 'RESOLVED'].includes(nextStatus)) {
    res.status(400).json({ success: false, error: 'Statut d’alerte invalide.' });
    return;
  }

  const updated = socStore.updateAlertStatus(
    alertId,
    nextStatus,
    adminUser.email || adminUser.full_name,
    note
  );
  if (!updated) {
    res.status(404).json({ success: false, error: 'Alerte introuvable.' });
    return;
  }

  recordServerAudit({
    user_id: adminUser.id,
    user_email: adminUser.email || adminUser.phone,
    user_role: adminUser.role,
    action: 'SOC_ALERT_UPDATED',
    entity_type: 'soc_alert',
    entity_id: updated.alert_code,
    details: `Alerte ${updated.alert_code} marquée ${nextStatus}`,
  });

  res.status(200).json({ success: true, alert: updated });
});

app.get('/api/admin/soc/audit-verify', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  const limit = Math.min(500, Math.max(10, Number(req.query.limit) || 150));
  const verification = socStore.verifyAuditIntegrity();
  res.status(200).json({
    success: true,
    verification,
    entries: socStore.getAuditTrail(limit),
  });
});

app.get('/api/admin/soc/reports', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  const rawPeriod = String(req.query.period || 'daily').toLowerCase();
  const period: 'daily' | 'weekly' | 'monthly' =
    rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'daily';

  const snap = await collectDomainSnapshotForSoc();
  const cfg = socStore.getConfig();
  const gpsHealth = evaluateCourierGpsHealth(
    snap.couriers,
    snap.liveLocations,
    snap.orders,
    cfg.gps_stale_threshold_seconds
  );
  const services = socStore.getLatestServiceStatuses();
  const unavailableSources: string[] = [];
  if (services.maps?.status === 'UNCONFIGURED') unavailableSources.push('Google Maps Platform');
  if (services.paydunya?.status === 'UNCONFIGURED') unavailableSources.push('PayDunya');
  if (services.zomloa?.status === 'UNCONFIGURED') unavailableSources.push('Zomloa SMS');
  if (!process.env.K_SERVICE) unavailableSources.push('Google Cloud Monitoring API');

  const report = socStore.buildSecurityReport({
    period,
    paymentsVerified: snap.payments.filter((p) => ['paye', 'verifie'].includes(p.status)).length,
    paymentsFailed: snap.payments.filter((p) => ['echec', 'annule', 'failed'].includes(p.status)).length,
    gpsActive: gpsHealth.filter((g) => g.sync_state === 'LIVE').length,
    gpsStale: gpsHealth.filter((g) => g.sync_state === 'STALE' || g.sync_state === 'MISSING').length,
    unavailableSources,
  });

  res.status(200).json({ success: true, report });
});

app.get('/api/admin/soc/reports/export', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  const rawPeriod = String(req.query.period || 'daily').toLowerCase();
  const period: 'daily' | 'weekly' | 'monthly' =
    rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'daily';

  const snap = await collectDomainSnapshotForSoc();
  const cfg = socStore.getConfig();
  const gpsHealth = evaluateCourierGpsHealth(
    snap.couriers,
    snap.liveLocations,
    snap.orders,
    cfg.gps_stale_threshold_seconds
  );
  const report = socStore.buildSecurityReport({
    period,
    paymentsVerified: snap.payments.filter((p) => ['paye', 'verifie'].includes(p.status)).length,
    paymentsFailed: snap.payments.filter((p) => ['echec', 'annule', 'failed'].includes(p.status)).length,
    gpsActive: gpsHealth.filter((g) => g.sync_state === 'LIVE').length,
    gpsStale: gpsHealth.filter((g) => g.sync_state === 'STALE' || g.sync_state === 'MISSING').length,
    unavailableSources: [],
  });

  recordServerAudit({
    user_id: adminUser.id,
    user_email: adminUser.email || adminUser.phone,
    user_role: adminUser.role,
    action: 'SOC_REPORT_EXPORTED',
    entity_type: 'soc_report',
    entity_id: period,
    details: `Export CSV du rapport de sécurité SOC (${period})`,
  });

  const csv = buildSocReportCsv(report);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="bko-soc-report-${period}-${new Date().toISOString().slice(0, 10)}.csv"`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(`\uFEFF${csv}`);
});

app.get('/api/admin/soc/config', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;
  res.status(200).json({
    success: true,
    config: socStore.getConfig(),
    supabaseSocTablesReady: socStore.isSupabaseSocTablesReady(),
  });
});

app.put('/api/admin/soc/config', async (req: Request, res: Response) => {
  const adminUser = await requirePrimaryAdminForSoc(req, res);
  if (!adminUser) return;

  const updated = socStore.updateConfig(req.body || {}, adminUser.email || adminUser.full_name);

  if (socStore.isSupabaseSocTablesReady() && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      await supabaseAdmin
        .from('soc_monitoring_config')
        .upsert([{ id: 1, ...updated }], { onConflict: 'id' });
    } catch {
      // keep in-memory config active
    }
  }

  recordServerAudit({
    user_id: adminUser.id,
    user_email: adminUser.email || adminUser.phone,
    user_role: adminUser.role,
    action: 'SOC_CONFIG_UPDATED',
    entity_type: 'soc_config',
    entity_id: '1',
    details: `Seuils SOC mis à jour (login=${updated.max_failed_logins_window}, gps=${updated.gps_stale_threshold_seconds}s, 5xx=${updated.http_5xx_alert_threshold})`,
  });

  res.status(200).json({ success: true, config: updated });
});

// -----------------------------------------------------------------------------
// 9. Suivi public de colis (Données sanitizées sans OTP ni PII sensible)
// -----------------------------------------------------------------------------
app.get('/api/tracking/:code', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  const trackThrottle = trackingRateLimiter.check(`track:${clientIp}`);
  if (!trackThrottle.allowed) {
    res.status(429).json({
      error: `Trop de requêtes de suivi. Réessayez dans ${trackThrottle.retryAfterSeconds}s.`,
    });
    return;
  }

  const { code } = req.params;
  if (!code) {
    res.status(400).json({ error: 'Code de suivi requis' });
    return;
  }
  const sanitized = code.trim().toUpperCase();
  let matchedOrder: any = null;
  for (const ord of serverOrders.values()) {
    if (ord.tracking_number.toUpperCase() === sanitized) {
      matchedOrder = ord;
      break;
    }
  }

  if (!matchedOrder && hasSupabaseServerAdmin()) {
    try {
      const supabaseAdmin = createAdminClient();
      const { data } = await supabaseAdmin
        .from('orders')
        .select('id, user_id, tracking_number, status, courier_id, pickup_commune, pickup_quartier, delivery_commune, delivery_quartier, parcel_description, estimated_distance_km, estimated_duration_min, status_history')
        .ilike('tracking_number', sanitized)
        .maybeSingle();
      if (data) matchedOrder = data;
    } catch {
      // ignore
    }
  }

  if (!matchedOrder) {
    trackingRateLimiter.recordFailure(`track:${clientIp}`);
    res.json({
      trackingNumber: sanitized,
      found: false,
      checkedAt: new Date().toISOString(),
    });
    return;
  }

  // Only reveal live courier GPS coordinates if caller is authenticated & authorized for this order
  let canViewLiveCourierGps = false;
  if (req.headers.authorization?.startsWith('Bearer ')) {
    const authCheck = await authenticateRequest(req);
    if (authCheck.user) {
      const u = authCheck.user;
      if (['admin', 'gestionnaire', 'comptable'].includes(u.role)) {
        canViewLiveCourierGps = true;
      } else if (u.role === 'client' && matchedOrder.user_id && matchedOrder.user_id === u.id) {
        canViewLiveCourierGps = true;
      } else if (u.role === 'livreur' && matchedOrder.courier_id && u.courierId === matchedOrder.courier_id) {
        canViewLiveCourierGps = true;
      }
    }
  }

  // Hydrate serverCourierLocationStore from DB if missing and authorized
  if (
    canViewLiveCourierGps &&
    matchedOrder.courier_id &&
    !serverCourierLocationStore.has(String(matchedOrder.courier_id)) &&
    hasSupabaseServerAdmin()
  ) {
    try {
      const supabaseAdmin = createAdminClient();
      const { data: liveRow } = await supabaseAdmin
        .from('courier_live_locations')
        .select('courier_id, lat, lng, heading, speed_kmh, accuracy_meters, recorded_at, updated_at')
        .eq('courier_id', matchedOrder.courier_id)
        .maybeSingle();
      if (liveRow && isValidCoordinatePair(liveRow.lat, liveRow.lng)) {
        serverCourierLocationStore.set(String(matchedOrder.courier_id), {
          lat: Number(liveRow.lat),
          lng: Number(liveRow.lng),
          heading: typeof liveRow.heading === 'number' ? liveRow.heading : undefined,
          speedKmh: typeof liveRow.speed_kmh === 'number' ? liveRow.speed_kmh : undefined,
          accuracyMeters: typeof liveRow.accuracy_meters === 'number' ? liveRow.accuracy_meters : undefined,
          recordedAt: liveRow.recorded_at || liveRow.updated_at,
          updated_at: liveRow.updated_at || new Date().toISOString(),
        });
      }
    } catch {
      // ignore if optional live table not migrated yet
    }
  }

  const enriched = enrichOrderWithGeo(matchedOrder);

  res.json({
    trackingNumber: enriched.tracking_number,
    found: true,
    status: enriched.status,
    service_type: enriched.service_type || 'livraison',
    ...(enriched.service_type === 'transport_taxi'
      ? {
          passenger_count: enriched.passenger_count || 1,
          ride_vehicle_preference: enriched.ride_vehicle_preference || 'voiture',
        }
      : {}),
    pickup_commune: enriched.pickup_commune,
    pickup_quartier: enriched.pickup_quartier,
    pickup_lat: enriched.pickup_lat,
    pickup_lng: enriched.pickup_lng,
    delivery_commune: enriched.delivery_commune,
    delivery_quartier: enriched.delivery_quartier,
    delivery_lat: enriched.delivery_lat,
    delivery_lng: enriched.delivery_lng,
    ...(canViewLiveCourierGps
      ? {
          courier_lat: enriched.courier_lat,
          courier_lng: enriched.courier_lng,
          courier_heading: enriched.courier_heading,
          courier_speed_kmh: enriched.courier_speed_kmh,
          courier_location_updated_at: enriched.courier_location_updated_at,
          liveGpsRestricted: false,
        }
      : {
          liveGpsRestricted: true,
        }),
    estimated_distance_km: enriched.estimated_distance_km,
    estimated_duration_min: enriched.estimated_duration_min,
    status_history: Array.isArray(enriched.status_history) ? enriched.status_history : [],
    checkedAt: new Date().toISOString(),
  });
});

// -----------------------------------------------------------------------------
// 10. Serveur Vite Dev / Production Statique
// -----------------------------------------------------------------------------
export async function startServer(listenPort = port) {
  const distPath = path.resolve(__dirname, 'dist');
  const hasDist = fs.existsSync(path.resolve(distPath, 'index.html'));
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.ENABLE_HMR === 'true' ? { server: httpServer } : false,
        ws: { server: httpServer },
        watch: process.env.ENABLE_HMR === 'true' ? {} : null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (hasDist) {
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  return httpServer.listen(listenPort, '0.0.0.0', () => {
    console.log(`[BKO-Livraison] Plateforme commerciale opérationnelle sur http://0.0.0.0:${listenPort}`);

    // Nettoyage automatique initial + périodique des comptes non vérifiés par SMS
    setTimeout(() => {
      purgeUnverifiedPhoneAccounts({ source: 'startup_cleanup' }).catch(() => {});
    }, 5000).unref();
    setInterval(() => {
      purgeUnverifiedPhoneAccounts({ source: 'periodic_cleanup' }).catch(() => {});
    }, 10 * 60 * 1000).unref();

    // Veille SOC 24/7 indépendante du navigateur administrateur
    if (process.env.NODE_ENV !== 'test') {
      setTimeout(() => {
        runSocWatchdogCycle().catch(() => {});
      }, 2500).unref();
      setInterval(() => {
        runSocWatchdogCycle().catch(() => {});
      }, 60 * 1000).unref();
    }
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Erreur démarrage serveur:', err);
    process.exit(1);
  });
}
