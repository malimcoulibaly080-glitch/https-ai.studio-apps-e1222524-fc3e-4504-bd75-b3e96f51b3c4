// ==============================================================================
// Supabase Auth Hook — Send SMS via Zomloa SMS (API v1 officielle)
// Déploiement : supabase functions deploy send-sms-zomloa --no-verify-jwt
// Variables d'environnement Supabase Edge Function (Secrets) :
//   - SEND_SMS_HOOK_SECRET : Secret généré par Supabase Auth -> Hooks (Send SMS)
//   - ZOMLOA_API_URL       : https://api.sms.zomloa.app
//   - ZOMLOA_API_KEY       : Clé API Zomloa (zs_live_...)
//   - ZOMLOA_SENDER_ID     : Sender ID alphanumérique <= 11 car. (optionnel)
// ==============================================================================

const encoder = new TextEncoder();

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function sanitizeSenderId(raw: string | undefined): string | undefined {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 11);
  return cleaned.length >= 3 ? cleaned : undefined;
}

async function verifyStandardWebhookSignature(params: {
  rawBody: string;
  secret: string;
  webhookId: string | null;
  webhookTimestamp: string | null;
  webhookSignature: string | null;
}): Promise<boolean> {
  const { rawBody, secret, webhookId, webhookTimestamp, webhookSignature } = params;
  if (!secret || !webhookId || !webhookTimestamp || !webhookSignature) return false;

  const tsNum = Number(webhookTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) {
    return false;
  }

  const cleanedSecret = secret.replace(/^v1,/, '').replace(/^whsec_/, '').trim();
  const keyBytes = base64ToBytes(cleanedSecret);

  const signedContent = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBytes = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(signedContent));
  const expectedSigB64 = bytesToBase64(sigBytes);

  const candidates = webhookSignature.split(/\s+/).filter(Boolean);
  for (const entry of candidates) {
    const [version, sig] = entry.split(',');
    if (version === 'v1' && sig && timingSafeEqualStr(sig, expectedSigB64)) {
      return true;
    }
  }
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const hookSecret = Deno.env.get('SEND_SMS_HOOK_SECRET') || '';
  const zomloaBase = (Deno.env.get('ZOMLOA_API_URL') || 'https://api.sms.zomloa.app').trim().replace(/\/+$/, '');
  const zomloaEndpoint = zomloaBase.endsWith('/sms/send')
    ? zomloaBase
    : `${zomloaBase}/api/v1/gateway/sms/send`;
  const zomloaKey = (Deno.env.get('ZOMLOA_API_KEY') || Deno.env.get('ZOMLOA_TOKEN') || '').trim();
  const senderId = sanitizeSenderId(Deno.env.get('ZOMLOA_SENDER_ID'));

  if (!hookSecret || !zomloaKey) {
    return new Response(
      JSON.stringify({
        error: {
          http_code: 500,
          message: 'Configuration Zomloa SMS ou SEND_SMS_HOOK_SECRET manquante.',
        },
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const rawBody = await req.text();
  const isValidSig = await verifyStandardWebhookSignature({
    rawBody,
    secret: hookSecret,
    webhookId: req.headers.get('webhook-id'),
    webhookTimestamp: req.headers.get('webhook-timestamp'),
    webhookSignature: req.headers.get('webhook-signature'),
  });

  if (!isValidSig) {
    return new Response(
      JSON.stringify({
        error: { http_code: 401, message: 'Signature webhook Supabase invalide.' },
      }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response(
      JSON.stringify({ error: { http_code: 400, message: 'Payload JSON invalide.' } }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const phone = String(payload?.user?.phone || '').trim();
  const otp = String(payload?.sms?.otp || '').trim();
  if (!phone || !otp) {
    return new Response(
      JSON.stringify({ error: { http_code: 400, message: 'Téléphone ou code OTP manquant.' } }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const mobileDigits = phone.replace(/[^\d]/g, '');
  const sms = `BKO-Livraison : Votre code de validation est ${otp}. Valable 10 minutes. Ne le partagez avec personne.`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const zomloaRes = await fetch(zomloaEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Api-Key': zomloaKey,
      },
      body: JSON.stringify({
        ...(senderId ? { senderid: senderId } : {}),
        ...(mobileDigits.startsWith('223') ? { countryCode: 'ML' } : {}),
        sms,
        mobiles: mobileDigits,
      }),
      signal: controller.signal,
    });

    const zomloaBody = await zomloaRes.json().catch(() => ({}));
    if (
      !zomloaRes.ok ||
      zomloaBody?.success === false ||
      zomloaBody?.error ||
      (typeof zomloaBody?.code === 'string' && zomloaBody.code.startsWith('ERR_'))
    ) {
      return new Response(
        JSON.stringify({
          error: {
            http_code: 502,
            message: `Échec passerelle Zomloa (${zomloaRes.status})`,
          },
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: {
          http_code: 504,
          message: err instanceof Error ? err.message : 'Erreur réseau Zomloa SMS',
        },
      }),
      { status: 504, headers: { 'Content-Type': 'application/json' } }
    );
  } finally {
    clearTimeout(timer);
  }
});
