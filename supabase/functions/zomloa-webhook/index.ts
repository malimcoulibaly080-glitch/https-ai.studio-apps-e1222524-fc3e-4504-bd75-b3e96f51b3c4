// ==============================================================================
// Supabase Edge Function : zomloa-webhook
// Endpoint cible : https://<PROJECT_REF>.supabase.co/functions/v1/zomloa-webhook
// Déploiement : supabase functions deploy zomloa-webhook --no-verify-jwt
// Secrets requis : ZOMLOA_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// ==============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const encoder = new TextEncoder();

function toHexLower(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyZomloaSignature(
  rawBytes: Uint8Array,
  signatureHeader: string,
  secret: string
): Promise<boolean> {
  const cleanSig = signatureHeader.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanSig)) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const digest = await crypto.subtle.sign('HMAC', key, rawBytes);
  return timingSafeEqualStr(cleanSig, toHexLower(digest));
}

function resolveCanonicalEvent(
  headerEvent: string | null,
  bodyEvent: unknown
): 'sms.delivered' | 'sms.failed' | null {
  const mapToken = (val: unknown): 'sms.delivered' | 'sms.failed' | null => {
    const norm = typeof val === 'string' ? val.trim().toLowerCase() : '';
    if (norm === 'delivered' || norm === 'sms.delivered') return 'sms.delivered';
    if (norm === 'failed' || norm === 'sms.failed') return 'sms.failed';
    return null;
  };

  const hasHeader = typeof headerEvent === 'string' && headerEvent.trim().length > 0;
  const fromHeader = hasHeader ? mapToken(headerEvent) : null;
  if (hasHeader && !fromHeader) return null;

  const hasBody = typeof bodyEvent === 'string' && bodyEvent.trim().length > 0;
  const fromBody = hasBody ? mapToken(bodyEvent) : null;
  if (hasBody && !fromBody) return null;

  if (fromHeader && fromBody && fromHeader !== fromBody) return null;
  return fromHeader || fromBody;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const webhookEnabled = (Deno.env.get('ZOMLOA_WEBHOOK_ENABLED') || '').trim().toLowerCase() !== 'false';
  const webhookSecret = (Deno.env.get('ZOMLOA_WEBHOOK_SECRET') || '').trim();
  if (!webhookEnabled || !webhookSecret) {
    return new Response(JSON.stringify({ error: 'Zomloa webhook disabled' }), {
      status: 410,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Webhook configuration missing' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rawBuf = await req.arrayBuffer();
  if (rawBuf.byteLength === 0 || rawBuf.byteLength > 65536) {
    return new Response(JSON.stringify({ error: 'Invalid payload size' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const rawBytes = new Uint8Array(rawBuf);

  const signature = req.headers.get('x-zomloa-signature') || '';
  const signatureOk = await verifyZomloaSignature(rawBytes, signature, webhookSecret);
  if (!signatureOk) {
    return new Response(JSON.stringify({ error: 'Invalid signature' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let parsed: any;
  try {
    parsed = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    return new Response(JSON.stringify({ error: 'Malformed JSON' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const canonicalEvent = resolveCanonicalEvent(
    req.headers.get('x-zomloa-event'),
    parsed?.event
  );
  if (!canonicalEvent) {
    return new Response(JSON.stringify({ error: 'Unsupported or mismatched event' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const data = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const messageId = typeof data?.messageId === 'string' ? data.messageId.trim() : '';
  const recipientMobile =
    typeof data?.recipientMobile === 'string' ? data.recipientMobile.trim() : '';
  const senderId =
    typeof data?.senderId === 'string' && data.senderId.trim()
      ? data.senderId.trim().slice(0, 32)
      : null;
  const status =
    typeof data?.status === 'string' && data.status.trim()
      ? data.status.trim().slice(0, 40)
      : canonicalEvent === 'sms.delivered'
      ? 'DELIVERED'
      : 'FAILED';
  const units =
    typeof data?.units === 'number' && Number.isFinite(data.units) && data.units >= 0
      ? data.units
      : null;
  const deliveredAt =
    typeof data?.deliveredAt === 'string' && data.deliveredAt.trim()
      ? data.deliveredAt.trim()
      : null;
  const failureReason =
    typeof data?.failureReason === 'string' && data.failureReason.trim()
      ? data.failureReason.trim().slice(0, 500)
      : null;
  const externalDeliveryId =
    (req.headers.get('x-zomloa-delivery-id') || '').trim() ||
    (typeof parsed?.eventId === 'string' ? parsed.eventId.trim() : '') ||
    (typeof parsed?.deliveryId === 'string' ? parsed.deliveryId.trim() : '') ||
    null;

  if (!messageId || !recipientMobile) {
    return new Response(JSON.stringify({ error: 'Missing messageId or recipientMobile' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });

  const { error: insertErr } = await supabaseAdmin.from('sms_delivery_events').insert([
    {
      external_delivery_id: externalDeliveryId,
      provider_message_id: messageId,
      recipient: recipientMobile,
      sender_id: senderId,
      event_type: canonicalEvent,
      status,
      units,
      delivered_at: deliveredAt,
      failure_reason: failureReason,
      provider_timestamp: typeof parsed?.timestamp === 'string' ? parsed.timestamp.trim() : null,
      payload: parsed,
    },
  ]);

  if (insertErr) {
    if (insertErr.code === '23505') {
      return new Response(JSON.stringify({ success: true, duplicate: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'Database persistence failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  await supabaseAdmin
    .from('sms_dispatch_logs')
    .update({
      delivery_status: canonicalEvent === 'sms.delivered' ? 'DELIVERED' : 'FAILED',
      failure_reason: failureReason,
      updated_at: new Date().toISOString(),
    })
    .eq('provider_message_id', messageId);

  return new Response(JSON.stringify({ success: true, duplicate: false }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
