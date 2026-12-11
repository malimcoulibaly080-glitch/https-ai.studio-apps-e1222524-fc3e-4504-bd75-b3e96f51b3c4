import { createClient, SupabaseClient } from '@supabase/supabase-js';

export function generateUuid(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isValidSupabaseUrl(urlString: string | null | undefined): boolean {
  if (!urlString || typeof urlString !== 'string') return false;
  const trimmed = urlString.trim();
  if (
    trimmed === '' ||
    trimmed.includes('your-project-ref') ||
    trimmed.includes('votre-projet') ||
    trimmed.includes('example.com')
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && (isLocalhost || parsed.hostname.includes('.'));
  } catch {
    return false;
  }
}

/**
 * Détecte si une clé fournie est une clé secrète `service_role` ou `sb_secret_`
 * qui ne doit JAMAIS être utilisée ou exposée dans le frontend.
 */
export function isServiceRoleKey(keyString: string | null | undefined): boolean {
  if (!keyString || typeof keyString !== 'string') return false;
  const trimmed = keyString.trim();
  if (trimmed.startsWith('sb_secret_')) return true;

  // Vérification du claim JWT 'role' si format JWT (header.payload.sig)
  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const decoded = typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf-8');
      const payload = JSON.parse(decoded);
      if (payload?.role === 'service_role') {
        return true;
      }
    } catch {
      // Ignore malformed base64 in tests/placeholders
    }
  }
  return false;
}

export function isValidSupabaseAnonKey(keyString: string | null | undefined): boolean {
  if (!keyString || typeof keyString !== 'string') return false;
  const trimmed = keyString.trim();
  if (
    trimmed === '' ||
    /\s/.test(trimmed) ||
    trimmed.includes('your-anon') ||
    trimmed.includes('your-sb-publishable') ||
    trimmed.includes('votre-cle') ||
    trimmed.length < 20
  ) {
    return false;
  }
  if (isServiceRoleKey(trimmed)) {
    return false;
  }
  if (trimmed.startsWith('sb_publishable_')) {
    return trimmed.length >= 25;
  }
  if (trimmed.startsWith('eyJ')) {
    const parts = trimmed.split('.');
    return parts.length === 3 && parts.every((p) => p.length > 0);
  }
  return false;
}

export interface SupabaseEnvStatus {
  hasEnvUrl: boolean;
  hasEnvKey: boolean;
  source: 'env' | 'localStorage' | 'none';
  keyType: 'anon_jwt' | 'publishable' | 'none';
}

export function getSupabaseConfig(): { url: string; anonKey: string; envStatus: SupabaseEnvStatus } {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL
      ? String(import.meta.env.VITE_SUPABASE_URL)
      : '';
  const envAnonKey =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY
      ? String(import.meta.env.VITE_SUPABASE_ANON_KEY)
      : '';
  const envPublishableKey =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY
      ? String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)
      : '';

  const validEnvUrl = isValidSupabaseUrl(envUrl) ? envUrl.trim() : '';
  const validEnvKey = isValidSupabaseAnonKey(envPublishableKey)
    ? envPublishableKey.trim()
    : isValidSupabaseAnonKey(envAnonKey)
    ? envAnonKey.trim()
    : '';

  const source: 'env' | 'localStorage' | 'none' =
    validEnvUrl && validEnvKey ? 'env' : 'none';

  const keyType: 'anon_jwt' | 'publishable' | 'none' = !validEnvKey
    ? 'none'
    : validEnvKey.startsWith('sb_publishable_')
    ? 'publishable'
    : 'anon_jwt';

  return {
    url: validEnvUrl,
    anonKey: validEnvKey,
    envStatus: {
      hasEnvUrl: Boolean(validEnvUrl),
      hasEnvKey: Boolean(validEnvKey),
      source,
      keyType,
    },
  };
}

export function saveSupabaseConfig(_url: string, _anonKey: string): { ok: boolean; error?: string } {
  return {
    ok: false,
    error: 'La configuration technique est verrouillée côté serveur.',
  };
}

export function clearSupabaseConfig(): void {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('BKO_SUPABASE_URL');
    localStorage.removeItem('BKO_SUPABASE_ANON_KEY');
    cachedClient = null;
    lastUsedUrl = '';
    lastUsedKey = '';
  }
}

let cachedClient: SupabaseClient | null = null;
let lastUsedUrl = '';
let lastUsedKey = '';

export function getSupabase(): SupabaseClient | null {
  const { url, anonKey } = getSupabaseConfig();
  if (!isValidSupabaseUrl(url) || !isValidSupabaseAnonKey(anonKey)) {
    return null;
  }

  if (cachedClient && lastUsedUrl === url && lastUsedKey === anonKey) {
    return cachedClient;
  }

  try {
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
    lastUsedUrl = url;
    lastUsedKey = anonKey;
    return cachedClient;
  } catch (err) {
    console.warn('Supabase client initialization failed:', err);
    return null;
  }
}

export interface SupabaseHealthResult {
  connected: boolean;
  message: string;
  errorDetail?: string;
  envStatus: SupabaseEnvStatus;
  existingTables: { [tableName: string]: boolean };
  schemaReady?: boolean;
  missingTables?: string[];
}

export function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

export async function checkSupabaseConnection(): Promise<SupabaseHealthResult> {
  const { url, anonKey, envStatus } = getSupabaseConfig();
  if (!isValidSupabaseUrl(url) || !isValidSupabaseAnonKey(anonKey)) {
    return {
      connected: false,
      message: 'Service d’authentification indisponible.',
      envStatus,
      existingTables: {},
      schemaReady: false,
      missingTables: [],
    };
  }

  const client = getSupabase();
  if (!client) {
    return {
      connected: false,
      message: 'Service d’authentification indisponible.',
      envStatus,
      existingTables: {},
      schemaReady: false,
      missingTables: [],
    };
  }

  try {
    const { error: authError } = await client.auth.getSession();
    if (authError) {
      return {
        connected: false,
        message: 'Erreur de vérification de session.',
        envStatus,
        existingTables: {},
        schemaReady: false,
        missingTables: [],
      };
    }

    return {
      connected: true,
      message: 'Service opérationnel.',
      envStatus,
      existingTables: {},
      schemaReady: true,
      missingTables: [],
    };
  } catch {
    return {
      connected: false,
      message: 'Service temporairement injoignable.',
      envStatus,
      existingTables: {},
      schemaReady: false,
      missingTables: [],
    };
  }
}
