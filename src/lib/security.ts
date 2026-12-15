import type { CourierProfile, UserRole } from '../types/index.ts';

export type AppSpace = 'client' | 'courier' | 'admin';

/**
 * Retourne l'espace autorisé pour un rôle utilisateur donné.
 * Un client n'accède JAMAIS à l'espace livreur ou admin.
 * Un livreur n'accède JAMAIS à l'espace admin ou client.
 */
export function getAllowedSpaceForRole(role?: UserRole | null): AppSpace {
  if (!role) return 'client';
  if (role === 'admin' || role === 'gestionnaire' || role === 'comptable') return 'admin';
  if (role === 'livreur') return 'courier';
  return 'client';
}

export function canAccessSpace(role: UserRole | undefined | null, targetSpace: AppSpace): boolean {
  if (!role) return false;
  if (role === 'admin' || role === 'gestionnaire' || role === 'comptable') {
    return targetSpace === 'admin';
  }
  if (role === 'livreur') {
    return targetSpace === 'courier';
  }
  return targetSpace === 'client';
}

/**
 * Empêche formellement l'élévation de privilège lors d'une inscription publique.
 */
export function sanitizePublicSignupRole(requestedRole?: string | null): 'client' | 'livreur' {
  if (requestedRole === 'livreur') return 'livreur';
  return 'client';
}

/**
 * Vérifie si un livreur est autorisé à consulter les missions disponibles et en accepter.
 */
export function canCourierAcceptMissions(
  courier?: Pick<CourierProfile, 'status' | 'is_active'> | null
): boolean {
  if (!courier) return false;
  return courier.status === 'approuve' && courier.is_active !== false;
}

export function validateEmail(email: string): boolean {
  if (!email || typeof email !== 'string') return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function validateMaliPhone(phone: string): boolean {
  if (!phone || typeof phone !== 'string') return false;
  const digits = phone.replace(/[\s\-().+]/g, '');
  // Mali numbers: 8 digits (e.g. 76000000) or 223 + 8 digits (11 digits)
  if (/^(223)?[56789]\d{7}$/.test(digits)) return true;
  // Also accept valid international 8-14 digit numbers for diaspora/test accounts
  return /^\d{8,14}$/.test(digits);
}

export function validatePassword(password: string): { valid: boolean; reason?: string } {
  if (!password || typeof password !== 'string') {
    return { valid: false, reason: 'Le mot de passe est obligatoire.' };
  }
  if (password.length < 8) {
    return { valid: false, reason: 'Le mot de passe doit contenir au moins 8 caractères.' };
  }
  if (!/[A-Za-zÀ-ÿ]/.test(password) || !/\d/.test(password)) {
    return { valid: false, reason: 'Le mot de passe doit contenir au moins une lettre et un chiffre.' };
  }
  return { valid: true };
}

export function sanitizeText(input: string | undefined | null, maxLength = 300): string {
  if (!input || typeof input !== 'string') return '';
  return input.replace(/[<>]/g, '').trim().slice(0, maxLength);
}

export const MAX_CLIENTS_LIMIT = 100_000;
export const MAX_COURIERS_LIMIT = 100_000;

export function checkRegistrationCapacity(
  currentCount: number,
  maxLimit: number,
  entityLabel: 'clients' | 'livreurs'
): { allowed: boolean; error?: string } {
  const safeCount = Number.isFinite(currentCount) ? Math.max(0, currentCount) : 0;
  if (safeCount >= maxLimit) {
    return {
      allowed: false,
      error: `Limite maximale de ${maxLimit.toLocaleString('fr-FR')} ${entityLabel} atteinte. Les nouvelles inscriptions sont temporairement fermées.`,
    };
  }
  return { allowed: true };
}

/**
 * Protection contre les attaques par force brute (Limitation des tentatives de connexion).
 */
export class LoginRateLimiter {
  private attempts = new Map<string, { count: number; firstAttemptAt: number; lockedUntil?: number }>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;

  constructor(maxAttempts = 5, windowMs = 5 * 60 * 1000, lockoutMs = 5 * 60 * 1000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.lockoutMs = lockoutMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number; remainingAttempts: number } {
    const normalized = key.trim().toLowerCase();
    const record = this.attempts.get(normalized);
    if (!record) {
      return { allowed: true, retryAfterSeconds: 0, remainingAttempts: this.maxAttempts };
    }

    if (record.lockedUntil && now < record.lockedUntil) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((record.lockedUntil - now) / 1000),
        remainingAttempts: 0,
      };
    }

    if (now - record.firstAttemptAt > this.windowMs) {
      this.attempts.delete(normalized);
      return { allowed: true, retryAfterSeconds: 0, remainingAttempts: this.maxAttempts };
    }

    const remaining = Math.max(0, this.maxAttempts - record.count);
    return { allowed: remaining > 0, retryAfterSeconds: 0, remainingAttempts: remaining };
  }

  recordFailure(key: string, now = Date.now()): { locked: boolean; retryAfterSeconds: number; remainingAttempts: number } {
    const normalized = key.trim().toLowerCase();
    const current = this.attempts.get(normalized);

    if (!current || now - current.firstAttemptAt > this.windowMs) {
      this.attempts.set(normalized, { count: 1, firstAttemptAt: now });
      return {
        locked: false,
        retryAfterSeconds: 0,
        remainingAttempts: Math.max(0, this.maxAttempts - 1),
      };
    }

    const nextCount = current.count + 1;
    if (nextCount >= this.maxAttempts) {
      const lockedUntil = now + this.lockoutMs;
      this.attempts.set(normalized, {
        count: nextCount,
        firstAttemptAt: current.firstAttemptAt,
        lockedUntil,
      });
      return {
        locked: true,
        retryAfterSeconds: Math.ceil(this.lockoutMs / 1000),
        remainingAttempts: 0,
      };
    }

    this.attempts.set(normalized, { ...current, count: nextCount });
    return {
      locked: false,
      retryAfterSeconds: 0,
      remainingAttempts: this.maxAttempts - nextCount,
    };
  }

  recordSuccess(key: string): void {
    this.attempts.delete(key.trim().toLowerCase());
  }
}

export function isSupabaseTokenExpiringSoon(
  expiresAtSeconds: number | undefined | null,
  nowMs = Date.now(),
  leewaySeconds = 90
): boolean {
  if (typeof expiresAtSeconds !== 'number' || !Number.isFinite(expiresAtSeconds)) {
    return false;
  }
  return expiresAtSeconds * 1000 <= nowMs + leewaySeconds * 1000;
}

export function parseJwtClaimsUnsafe(token: string | undefined | null): Record<string, any> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

export function parseBkoSessionTokenClaimsUnsafe(
  token: string | undefined | null
): { sub: string; role?: string; exp: number } | null {
  if (!token || typeof token !== 'string' || !token.startsWith('bko.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
    const json =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || !parsed.sub || typeof parsed.exp !== 'number') {
      return null;
    }
    return {
      sub: String(parsed.sub),
      role: typeof parsed.role === 'string' ? parsed.role : undefined,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function inspectClientAuthToken(
  token: string | undefined | null,
  expectedUserId?: string | null,
  nowMs = Date.now(),
  leewayMs = 5000
): { usable: boolean; expired: boolean; userMismatch: boolean; tokenSub: string | null } {
  if (!token || typeof token !== 'string' || !token.trim()) {
    return { usable: false, expired: false, userMismatch: false, tokenSub: null };
  }
  const trimmed = token.trim();

  if (trimmed.startsWith('bko.')) {
    const bkoClaims = parseBkoSessionTokenClaimsUnsafe(trimmed);
    if (!bkoClaims) {
      return { usable: false, expired: true, userMismatch: false, tokenSub: null };
    }
    const expired = bkoClaims.exp <= nowMs + leewayMs;
    const userMismatch = Boolean(expectedUserId && bkoClaims.sub !== expectedUserId);
    return {
      usable: !expired && !userMismatch,
      expired,
      userMismatch,
      tokenSub: bkoClaims.sub,
    };
  }

  const jwtClaims = parseJwtClaimsUnsafe(trimmed);
  if (!jwtClaims) {
    return { usable: false, expired: false, userMismatch: false, tokenSub: null };
  }
  const tokenSub = typeof jwtClaims.sub === 'string' ? jwtClaims.sub : null;
  const expMs = typeof jwtClaims.exp === 'number' ? jwtClaims.exp * 1000 : null;
  const expired = expMs !== null ? expMs <= nowMs + leewayMs : false;
  const userMismatch = Boolean(expectedUserId && tokenSub && tokenSub !== expectedUserId);
  return {
    usable: !expired && !userMismatch,
    expired,
    userMismatch,
    tokenSub,
  };
}

export interface GoogleSessionCheckInput {
  role?: UserRole | string | null;
  appMetadata?: { provider?: string | null; providers?: string[] | null } | null;
  amr?: Array<{ method?: string | null; provider?: string | null }> | null;
}

/**
 * Google OAuth est un réglage global dans Supabase Auth (pas par rôle).
 * Côté application & API, les rôles Clients et Livreurs ne peuvent JAMAIS ouvrir
 * ou utiliser une session authentifiée via Google OAuth (seule la connexion
 * téléphone/e-mail + mot de passe est autorisée). Les rôles staff (admin) restent préservés.
 */
export function isBlockedGoogleSessionForRole(input: GoogleSessionCheckInput): boolean {
  const role = String(input.role || 'client').toLowerCase();
  if (role === 'admin' || role === 'gestionnaire' || role === 'comptable') {
    return false;
  }

  const amrList = Array.isArray(input.amr) ? input.amr : [];
  if (amrList.length > 0) {
    const hasPasswordOrMagiclink = amrList.some(
      (entry) => entry?.method === 'password' || entry?.method === 'magiclink'
    );
    if (hasPasswordOrMagiclink) return false;

    const hasGoogleOAuth = amrList.some(
      (entry) =>
        entry?.method === 'oauth' &&
        (!entry?.provider || String(entry.provider).toLowerCase() === 'google')
    );
    if (hasGoogleOAuth) return true;
  }

  const primaryProvider = String(input.appMetadata?.provider || '').toLowerCase();
  const providers = Array.isArray(input.appMetadata?.providers)
    ? input.appMetadata!.providers.map((p) => String(p).toLowerCase())
    : [];

  if (primaryProvider === 'google' && (providers.length === 0 || (providers.length === 1 && providers[0] === 'google'))) {
    return true;
  }

  return false;
}

