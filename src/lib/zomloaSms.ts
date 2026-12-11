import { normalizePhoneE164 } from './authVerification.ts';

export type SmsProviderKind = 'zomloa' | 'webhook' | 'none';

export interface ZomloaConfig {
  configured: boolean;
  apiUrl: string;
  baseUrl: string;
  sendSmsEndpoint: string;
  sendOtpEndpoint: string;
  verifyOtpEndpoint: string;
  creditEndpoint: string;
  apiKey: string;
  senderId?: string;
}

export interface SmsGatewayStatus {
  configured: boolean;
  provider: SmsProviderKind;
  zomloaConfigured: boolean;
  zomloaWebhookConfigured: boolean;
  webhookConfigured: boolean;
  senderId: string;
}

export interface SmsDispatchResult {
  ok: boolean;
  provider: SmsProviderKind;
  error?: string;
  codeError?: string;
  providerMessageId?: string;
  totalUnits?: number;
  status?: 'SENT';
}

export interface ZomloaOtpSendResult {
  ok: boolean;
  otpId?: string;
  messageId?: string;
  expiresAt?: string;
  maxAttempts?: number;
  error?: string;
  codeError?: string;
}

export interface ZomloaOtpVerifyResult {
  ok: boolean;
  valid: boolean;
  attemptsRemaining?: number;
  error?: string;
  codeError?: string;
}

export interface ZomloaCreditResult {
  ok: boolean;
  credit?: number;
  packname?: string;
  organizationId?: string;
  error?: string;
  codeError?: string;
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower) return true;
  if (lower === '169.254.169.254' || lower === 'metadata.google.internal' || lower.endsWith('.internal')) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^169\.254\./.test(lower)) {
    return true;
  }
  const m172 = lower.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (lower === '::1' || lower === '[::1]' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
    return true;
  }
  return false;
}

/**
 * Valide l'URL d'une passerelle SMS serveur (bloque SSRF & schémas non sécurisés).
 * Autorise http://127.0.0.1 / localhost uniquement hors production pour les tests automatisés.
 */
export function isSafeSmsGatewayUrl(
  rawUrl: string | undefined | null,
  nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost';
    if (parsed.protocol === 'https:') {
      return !isPrivateOrMetadataHost(host) && !isLoopback;
    }
    if (parsed.protocol === 'http:' && isLoopback && nodeEnv !== 'production') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Zomloa impose un Sender ID alphanumérique de 11 caractères maximum (ERR_INVALID_SENDER_ID).
 * Si non conforme ou vide, on retourne undefined afin d'utiliser le Sender ID approuvé par défaut sur Zomloa.
 */
export function sanitizeZomloaSenderId(rawSender: string | undefined | null): string | undefined {
  const raw = String(rawSender || '').trim();
  if (!raw) return undefined;
  const alnum = raw.replace(/[^a-zA-Z0-9]/g, '');
  if (!alnum || alnum.length > 11) {
    return alnum ? alnum.slice(0, 11) : undefined;
  }
  return alnum;
}

/**
 * Formate un numéro au format attendu par Zomloa ("22376000000", sans le préfixe "+").
 */
export function formatZomloaMobile(phone: string): string {
  const e164 = normalizePhoneE164(phone);
  return e164.replace(/[^\d]/g, '');
}

export function inferCountryCodeFromPhone(phone: string): string | undefined {
  const digits = formatZomloaMobile(phone);
  if (digits.startsWith('223')) return 'ML';
  if (digits.startsWith('225')) return 'CI';
  if (digits.startsWith('221')) return 'SN';
  if (digits.startsWith('226')) return 'BF';
  if (digits.startsWith('224')) return 'GN';
  if (digits.startsWith('227')) return 'NE';
  if (digits.startsWith('228')) return 'TG';
  if (digits.startsWith('229')) return 'BJ';
  if (digits.startsWith('237')) return 'CM';
  if (digits.startsWith('212')) return 'MA';
  if (digits.startsWith('33')) return 'FR';
  return undefined;
}

function buildZomloaEndpoints(rawApiUrl: string) {
  const trimmed = rawApiUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    const base = 'https://api.sms.zomloa.app';
    return {
      baseUrl: base,
      sendSmsEndpoint: `${base}/api/v1/gateway/sms/send`,
      sendOtpEndpoint: `${base}/api/v1/gateway/otp/send`,
      verifyOtpEndpoint: `${base}/api/v1/gateway/otp/verify`,
      creditEndpoint: `${base}/api/v1/gateway/sms/credit`,
    };
  }
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const isDirectCustomEndpoint =
      pathname.endsWith('/sms/send') || (pathname.length > 1 && !pathname.endsWith('/api/v1'));
    const baseUrl = `${parsed.origin}${pathname.replace(/\/api\/v1\/gateway\/sms\/send$/, '')}`;
    return {
      baseUrl,
      sendSmsEndpoint: isDirectCustomEndpoint
        ? trimmed
        : `${parsed.origin}/api/v1/gateway/sms/send`,
      sendOtpEndpoint: `${parsed.origin}/api/v1/gateway/otp/send`,
      verifyOtpEndpoint: `${parsed.origin}/api/v1/gateway/otp/verify`,
      creditEndpoint: `${parsed.origin}/api/v1/gateway/sms/credit`,
    };
  } catch {
    return {
      baseUrl: trimmed,
      sendSmsEndpoint: `${trimmed}/api/v1/gateway/sms/send`,
      sendOtpEndpoint: `${trimmed}/api/v1/gateway/otp/send`,
      verifyOtpEndpoint: `${trimmed}/api/v1/gateway/otp/verify`,
      creditEndpoint: `${trimmed}/api/v1/gateway/sms/credit`,
    };
  }
}

export function resolveZomloaConfig(env: NodeJS.ProcessEnv = process.env): ZomloaConfig {
  const rawApiUrl = String(env.ZOMLOA_API_URL || '').trim();
  const apiKey = String(env.ZOMLOA_API_KEY || env.ZOMLOA_TOKEN || '').trim();
  const effectiveApiUrl = rawApiUrl || (apiKey ? 'https://api.sms.zomloa.app' : '');
  const senderId = sanitizeZomloaSenderId(env.ZOMLOA_SENDER_ID);

  const configured = Boolean(
    effectiveApiUrl &&
      apiKey &&
      !apiKey.startsWith('your-') &&
      isSafeSmsGatewayUrl(effectiveApiUrl, env.NODE_ENV)
  );

  const endpoints = buildZomloaEndpoints(effectiveApiUrl || 'https://api.sms.zomloa.app');

  return {
    configured,
    apiUrl: endpoints.sendSmsEndpoint,
    baseUrl: endpoints.baseUrl,
    sendSmsEndpoint: endpoints.sendSmsEndpoint,
    sendOtpEndpoint: endpoints.sendOtpEndpoint,
    verifyOtpEndpoint: endpoints.verifyOtpEndpoint,
    creditEndpoint: endpoints.creditEndpoint,
    apiKey,
    senderId,
  };
}

export function resolveSmsGatewayStatus(env: NodeJS.ProcessEnv = process.env): SmsGatewayStatus {
  const zomloa = resolveZomloaConfig(env);
  const webhookUrl = String(env.SMS_WEBHOOK_URL || '').trim();
  const webhookConfigured = Boolean(webhookUrl && isSafeSmsGatewayUrl(webhookUrl, env.NODE_ENV));
  const zomloaWebhookEnabled = String(env.ZOMLOA_WEBHOOK_ENABLED || '').trim().toLowerCase() !== 'false';
  const zomloaWebhookSecret = String(env.ZOMLOA_WEBHOOK_SECRET || '').trim();
  const zomloaWebhookConfigured = Boolean(
    zomloaWebhookEnabled && zomloaWebhookSecret && !zomloaWebhookSecret.startsWith('your-')
  );

  if (zomloa.configured) {
    return {
      configured: true,
      provider: 'zomloa',
      zomloaConfigured: true,
      zomloaWebhookConfigured,
      webhookConfigured,
      senderId: zomloa.senderId || 'ZOMLOA',
    };
  }
  if (webhookConfigured) {
    return {
      configured: true,
      provider: 'webhook',
      zomloaConfigured: false,
      zomloaWebhookConfigured,
      webhookConfigured: true,
      senderId: sanitizeZomloaSenderId(env.SMS_SENDER_ID) || 'BKOLiv',
    };
  }
  return {
    configured: false,
    provider: 'none',
    zomloaConfigured: false,
    zomloaWebhookConfigured,
    webhookConfigured: false,
    senderId: zomloa.senderId || 'BKOLiv',
  };
}

export function formatBkoOtpSmsMessage(input: {
  code: string;
  role: string;
  purpose?: 'login' | 'register' | 'admin_bind';
}): string {
  const roleLabel =
    input.purpose === 'login'
      ? 'Connexion'
      : input.purpose === 'admin_bind'
      ? 'Admin'
      : input.role === 'livreur'
      ? 'Livreur'
      : 'Client';
  return `BKO-Livraison (${roleLabel}) : Votre code de validation est ${input.code}. Valable 10 minutes. Ne le partagez avec personne.`;
}

/**
 * Construit le payload exact conforme à POST /api/v1/gateway/sms/send de Zomloa.
 */
export function buildZomloaSmsPayload(input: {
  phoneE164: string;
  message: string;
  senderId?: string;
  countryCode?: string;
}) {
  const mobileDigits = formatZomloaMobile(input.phoneE164);
  const safeSender = sanitizeZomloaSenderId(input.senderId);
  const inferredCountry = input.countryCode || inferCountryCodeFromPhone(input.phoneE164);

  return {
    ...(safeSender ? { senderid: safeSender } : {}),
    ...(inferredCountry ? { countryCode: inferredCountry } : {}),
    sms: input.message,
    mobiles: mobileDigits,
  };
}

export async function sendZomloaSmsMessage(
  params: {
    phoneE164: string;
    message: string;
    role?: string;
    purpose?: string;
    codeForTestHook?: string;
  },
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<SmsDispatchResult> {
  const zomloa = resolveZomloaConfig(env);
  if (!zomloa.configured) {
    return {
      ok: false,
      provider: 'none',
      codeError: 'SMS_GATEWAY_NOT_CONFIGURED',
      error:
        'Passerelle Zomloa SMS non configurée : renseignez ZOMLOA_API_KEY (et ZOMLOA_API_URL) côté serveur.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const payload = buildZomloaSmsPayload({
        phoneE164: params.phoneE164,
        message: params.message,
        senderId: zomloa.senderId,
      });

      const response = await fetchImpl(zomloa.sendSmsEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Api-Key': zomloa.apiKey,
        },
        body: JSON.stringify(
          params.codeForTestHook && env.NODE_ENV !== 'production'
            ? { ...payload, code: params.codeForTestHook }
            : payload
        ),
        signal: controller.signal,
      });

      const resBody: any = await response.json().catch(() => ({}));
      const isErrorBody =
        !response.ok ||
        resBody?.success === false ||
        Boolean(resBody?.error) ||
        (typeof resBody?.code === 'string' && resBody.code.startsWith('ERR_'));

      if (isErrorBody) {
        return {
          ok: false,
          provider: 'zomloa',
          codeError: typeof resBody?.code === 'string' ? resBody.code : 'SMS_DELIVERY_FAILED',
          error:
            typeof resBody?.message === 'string'
              ? `Échec Zomloa SMS : ${resBody.message}`
              : `Échec d’envoi SMS via Zomloa (${response.status}).`,
        };
      }

      // Note sécurité : Zomloa répond status: "SENT" ("accepted for delivery"), jamais livré avant webhook DLR.
      return {
        ok: true,
        provider: 'zomloa',
        status: 'SENT',
        providerMessageId:
          typeof resBody?.messageId === 'string'
            ? resBody.messageId
            : typeof resBody?.id === 'string'
            ? resBody.id
            : undefined,
        totalUnits: typeof resBody?.totalUnits === 'number' ? resBody.totalUnits : undefined,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    return {
      ok: false,
      provider: 'zomloa',
      codeError: 'SMS_DELIVERY_FAILED',
      error: err?.name === 'AbortError' ? 'Délai dépassé lors de l’envoi Zomloa SMS.' : 'Erreur de connexion Zomloa SMS.',
    };
  }
}

export async function sendZomloaOtp(
  params: {
    phoneE164: string;
    codeLength?: number;
    ttlSeconds?: number;
    template?: string;
  },
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<ZomloaOtpSendResult> {
  const zomloa = resolveZomloaConfig(env);
  if (!zomloa.configured) {
    return {
      ok: false,
      codeError: 'SMS_GATEWAY_NOT_CONFIGURED',
      error: 'Passerelle Zomloa SMS non configurée.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const mobile = formatZomloaMobile(params.phoneE164);
    const response = await fetchImpl(zomloa.sendOtpEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Api-Key': zomloa.apiKey,
      },
      body: JSON.stringify({
        mobile,
        ...(zomloa.senderId ? { senderid: zomloa.senderId } : {}),
        codeLength: params.codeLength ?? 6,
        ttlSeconds: params.ttlSeconds ?? 300,
        template: params.template || 'BKO-Livraison : Votre code de validation est {code}.',
      }),
      signal: controller.signal,
    });

    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || (typeof body?.code === 'string' && body.code.startsWith('ERR_'))) {
      return {
        ok: false,
        codeError: typeof body?.code === 'string' ? body.code : 'OTP_SEND_FAILED',
        error: typeof body?.message === 'string' ? body.message : `Échec OTP Zomloa (${response.status}).`,
      };
    }

    return {
      ok: true,
      otpId: typeof body?.otpId === 'string' ? body.otpId : undefined,
      messageId: typeof body?.messageId === 'string' ? body.messageId : undefined,
      expiresAt: typeof body?.expiresAt === 'string' ? body.expiresAt : undefined,
      maxAttempts: typeof body?.maxAttempts === 'number' ? body.maxAttempts : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      codeError: 'OTP_SEND_FAILED',
      error: err?.name === 'AbortError' ? 'Délai dépassé Zomloa OTP.' : 'Erreur réseau Zomloa OTP.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyZomloaOtp(
  params: { otpId: string; code: string },
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<ZomloaOtpVerifyResult> {
  const zomloa = resolveZomloaConfig(env);
  if (!zomloa.configured) {
    return {
      ok: false,
      valid: false,
      codeError: 'SMS_GATEWAY_NOT_CONFIGURED',
      error: 'Passerelle Zomloa SMS non configurée.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchImpl(zomloa.verifyOtpEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Api-Key': zomloa.apiKey,
      },
      body: JSON.stringify({
        otpId: params.otpId.trim(),
        code: params.code.trim(),
      }),
      signal: controller.signal,
    });

    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || (typeof body?.code === 'string' && body.code.startsWith('ERR_'))) {
      return {
        ok: false,
        valid: false,
        codeError: typeof body?.code === 'string' ? body.code : 'OTP_VERIFY_FAILED',
        error: typeof body?.message === 'string' ? body.message : 'Code OTP invalide.',
      };
    }

    return {
      ok: true,
      valid: body?.valid === true,
      attemptsRemaining:
        typeof body?.attemptsRemaining === 'number' ? body.attemptsRemaining : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      valid: false,
      codeError: 'OTP_VERIFY_FAILED',
      error: err?.name === 'AbortError' ? 'Délai dépassé Zomloa OTP.' : 'Erreur réseau Zomloa OTP.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchZomloaSmsCredit(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<ZomloaCreditResult> {
  const zomloa = resolveZomloaConfig(env);
  if (!zomloa.configured) {
    return {
      ok: false,
      codeError: 'SMS_GATEWAY_NOT_CONFIGURED',
      error: 'Passerelle Zomloa SMS non configurée.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchImpl(zomloa.creditEndpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Api-Key': zomloa.apiKey,
      },
      signal: controller.signal,
    });

    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || (typeof body?.code === 'string' && body.code.startsWith('ERR_'))) {
      return {
        ok: false,
        codeError: typeof body?.code === 'string' ? body.code : 'CREDIT_FETCH_FAILED',
        error: typeof body?.message === 'string' ? body.message : `Erreur solde Zomloa (${response.status}).`,
      };
    }

    return {
      ok: true,
      credit: typeof body?.credit === 'number' ? body.credit : undefined,
      packname: typeof body?.packname === 'string' ? body.packname : undefined,
      organizationId: typeof body?.organizationId === 'string' ? body.organizationId : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      codeError: 'CREDIT_FETCH_FAILED',
      error: err?.name === 'AbortError' ? 'Délai dépassé Zomloa.' : 'Erreur réseau Zomloa.',
    };
  } finally {
    clearTimeout(timer);
  }
}
