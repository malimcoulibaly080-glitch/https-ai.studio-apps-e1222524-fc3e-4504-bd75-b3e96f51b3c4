import crypto from 'node:crypto';

export interface PayDunyaConfig {
  configured: boolean;
  mode: 'test' | 'live';
  masterKey: string;
  privateKey: string;
  token: string;
  apiBaseUrl: string;
}

export function resolvePayDunyaConfig(env: NodeJS.ProcessEnv = process.env): PayDunyaConfig {
  const mode = String(env.PAYDUNYA_MODE || 'test').trim().toLowerCase() === 'live' ? 'live' : 'test';
  const masterKey = String(env.PAYDUNYA_MASTER_KEY || '').trim();
  const privateKey = String(env.PAYDUNYA_PRIVATE_KEY || '').trim();
  const token = String(env.PAYDUNYA_TOKEN || '').trim();

  const isPlaceholder = (v: string) => !v || v.startsWith('your-paydunya-') || v.length < 8;
  const configured = !isPlaceholder(masterKey) && !isPlaceholder(privateKey) && !isPlaceholder(token);

  return {
    configured,
    mode,
    masterKey,
    privateKey,
    token,
    apiBaseUrl:
      mode === 'live'
        ? 'https://app.paydunya.com/api/v1'
        : 'https://app.paydunya.com/sandbox-api/v1',
  };
}

/**
 * Vérifie la signature SHA-512 envoyée par PayDunya lors d'une notification IPN.
 * PayDunya calcule hash = SHA512(PAYDUNYA_MASTER_KEY).
 */
export function verifyPayDunyaIpnSignature(
  receivedHash: string | undefined | null,
  masterKey: string | undefined | null
): boolean {
  const hashStr = String(receivedHash || '').trim().toLowerCase();
  const keyStr = String(masterKey || '').trim();
  if (!hashStr || !keyStr || !/^[0-9a-f]{128}$/.test(hashStr)) {
    return false;
  }
  const expected = crypto.createHash('sha512').update(keyStr).digest('hex');
  const aBuf = Buffer.from(hashStr, 'hex');
  const bBuf = Buffer.from(expected, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function buildPayDunyaInvoicePayload(params: {
  orderId: string;
  trackingNumber: string;
  amountFcfa: number;
  clientName: string;
  clientPhone: string;
  callbackUrl: string;
  returnUrl: string;
  cancelUrl: string;
}) {
  return {
    invoice: {
      total_amount: Math.max(100, Math.round(params.amountFcfa)),
      description: `Livraison BKO-Livraison ${params.trackingNumber}`,
    },
    store: {
      name: 'BKO-Livraison',
      tagline: 'Logistique Express Bamako & Mali',
      phone: '+223 70 00 00 00',
    },
    custom_data: {
      order_id: params.orderId,
      tracking_number: params.trackingNumber,
      client_name: params.clientName,
      client_phone: params.clientPhone,
    },
    actions: {
      callback_url: params.callbackUrl,
      return_url: params.returnUrl,
      cancel_url: params.cancelUrl,
    },
  };
}
