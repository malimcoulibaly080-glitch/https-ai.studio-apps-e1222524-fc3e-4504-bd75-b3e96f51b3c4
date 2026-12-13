export function resolveApiBaseUrl(): string {
  const envBase =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL).trim()
      : '';

  if (envBase && /^https?:\/\//i.test(envBase)) {
    return envBase.replace(/\/+$/, '');
  }

  return '';
}

export function isCapacitorNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as any).Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function') {
      return Boolean(cap.isNativePlatform());
    }
    const proto = String(window.location?.protocol || '').toLowerCase();
    return proto === 'capacitor:' || proto === 'ionic:';
  } catch {
    return false;
  }
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = resolveApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const target = apiUrl(input);
  const base = resolveApiBaseUrl();
  const credentials: RequestCredentials =
    init?.credentials ?? (base ? 'omit' : 'include');

  return fetch(target, {
    ...init,
    credentials,
  });
}
