import crypto from 'crypto';
import { normalizePhoneE164 } from './authVerification.ts';

export const AUTO_LOGIN_COOKIE_NAME = 'bko_autologin';
export const AUTO_LOGIN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 jours

export type AutoLoginEligibleRole = 'client' | 'livreur';
export type AutoLoginAuthSource = 'supabase' | 'local';

export interface AutoLoginPayload {
  sub: string;
  email?: string;
  phone?: string;
  role: AutoLoginEligibleRole;
  authSource: AutoLoginAuthSource;
  purpose: 'bko_auto_login';
  iat: number;
  exp: number;
}

/**
 * Seuls les comptes Clients et Livreurs sont autorisés pour la connexion automatique.
 * Les comptes administratifs (admin, gestionnaire, comptable) nécessitent toujours une authentification explicite.
 */
export function isRoleEligibleForAutoLogin(role?: string | null): role is AutoLoginEligibleRole {
  return role === 'client' || role === 'livreur';
}

export function issueAutoLoginToken(
  secret: string,
  input: {
    userId: string;
    email?: string;
    phone?: string;
    role: string;
    authSource: AutoLoginAuthSource;
  },
  ttlMs = AUTO_LOGIN_TTL_MS,
  now = Date.now()
): string | null {
  const cleanEmail = input.email ? String(input.email).trim().toLowerCase() : '';
  const cleanPhone = input.phone ? normalizePhoneE164(String(input.phone)) : '';
  if (!secret || !input.userId || (!cleanEmail && !cleanPhone) || !isRoleEligibleForAutoLogin(input.role)) {
    return null;
  }

  const payloadObj: AutoLoginPayload = {
    sub: String(input.userId),
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(cleanPhone ? { phone: cleanPhone } : {}),
    role: input.role,
    authSource: input.authSource === 'supabase' ? 'supabase' : 'local',
    purpose: 'bko_auto_login',
    iat: now,
    exp: now + Math.max(60_000, ttlMs),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf-8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `bkoal.${payloadB64}.${sigB64}`;
}

export function verifyAutoLoginToken(
  secret: string,
  token: string | null | undefined,
  now = Date.now()
): AutoLoginPayload | null {
  if (!secret || !token || typeof token !== 'string' || !token.startsWith('bkoal.')) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as Partial<AutoLoginPayload>;
    const hasIdentity = Boolean(parsed.email || parsed.phone);
    if (
      parsed.purpose !== 'bko_auto_login' ||
      !parsed.sub ||
      !hasIdentity ||
      !isRoleEligibleForAutoLogin(parsed.role) ||
      typeof parsed.exp !== 'number' ||
      now > parsed.exp
    ) {
      return null;
    }

    return {
      sub: String(parsed.sub),
      ...(parsed.email ? { email: String(parsed.email).trim().toLowerCase() } : {}),
      ...(parsed.phone ? { phone: normalizePhoneE164(String(parsed.phone)) } : {}),
      role: parsed.role,
      authSource: parsed.authSource === 'supabase' ? 'supabase' : 'local',
      purpose: 'bko_auto_login',
      iat: typeof parsed.iat === 'number' ? parsed.iat : 0,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined | null, name: string): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string' || !name) return null;
  const pairs = cookieHeader.split(';');
  for (const rawPair of pairs) {
    const idx = rawPair.indexOf('=');
    if (idx <= 0) continue;
    const k = rawPair.slice(0, idx).trim();
    if (k !== name) continue;
    const rawVal = rawPair.slice(idx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}
