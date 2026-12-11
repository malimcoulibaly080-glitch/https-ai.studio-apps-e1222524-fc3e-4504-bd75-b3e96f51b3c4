import crypto from 'node:crypto';
import { normalizePhoneE164 } from './authVerification.ts';

const PHONE_VERIFIED_TTL_MS = 20 * 60 * 1000;

export interface PhoneVerifiedClaims {
  purpose: 'bko_phone_verified';
  phoneE164: string;
  email?: string;
  verificationId: string;
  iat: number;
  exp: number;
}

function signPayload(secret: string, payload: object): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifySignedPayload<T extends { exp?: number; purpose?: string }>(
  secret: string,
  token: string,
  expectedPurpose: string
): T | null {
  if (!secret || !token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [b64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf-8')) as T;
    if (
      !parsed ||
      parsed.purpose !== expectedPurpose ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function issuePhoneVerifiedToken(
  secret: string,
  input: { phone: string; email?: string; verificationId: string },
  ttlMs = PHONE_VERIFIED_TTL_MS
): string {
  const now = Date.now();
  const payload: PhoneVerifiedClaims = {
    purpose: 'bko_phone_verified',
    phoneE164: normalizePhoneE164(input.phone),
    ...(input.email && input.email.trim() ? { email: input.email.trim().toLowerCase() } : {}),
    verificationId: input.verificationId,
    iat: now,
    exp: now + ttlMs,
  };
  return signPayload(secret, payload);
}

export function verifyPhoneVerifiedToken(
  secret: string,
  token: string | undefined | null,
  expectedPhone?: string
): PhoneVerifiedClaims | null {
  if (!token) return null;
  const parsed = verifySignedPayload<PhoneVerifiedClaims>(secret, token, 'bko_phone_verified');
  if (!parsed || !parsed.phoneE164 || !parsed.verificationId) {
    return null;
  }
  if (expectedPhone && parsed.phoneE164 !== normalizePhoneE164(expectedPhone)) {
    return null;
  }
  return parsed;
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpWithSalt(code: string, salt?: string): { salt: string; hash: string } {
  const resolvedSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHmac('sha256', resolvedSalt)
    .update(String(code).trim())
    .digest('hex');
  return { salt: resolvedSalt, hash };
}

export function verifyOtpHash(code: string, salt: string, expectedHash: string): boolean {
  if (!/^\d{6}$/.test(String(code || '').trim()) || !salt || !expectedHash) {
    return false;
  }
  const actual = hashOtpWithSalt(code, salt).hash;
  const aBuf = Buffer.from(actual, 'hex');
  const bBuf = Buffer.from(expectedHash, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}
