import crypto from 'node:crypto';

export type CanonicalZomloaEvent = 'sms.delivered' | 'sms.failed';

export interface ParsedZomloaDeliveryEvent {
  externalDeliveryId: string | null;
  providerMessageId: string;
  recipient: string;
  senderId: string | null;
  eventType: CanonicalZomloaEvent;
  status: string;
  units: number | null;
  deliveredAt: string | null;
  failureReason: string | null;
  providerTimestamp: string | null;
  payload: Record<string, unknown>;
}

/**
 * Vérifie X-Zomloa-Signature par HMAC-SHA256 hexadécimal sur le corps brut (rawBody)
 * avec comparaison en temps constant (anti timing-attack).
 */
export function verifyZomloaWebhookSignature(
  rawBody: Buffer | Uint8Array | string,
  signatureHeader: string | undefined | null,
  webhookSecret: string | undefined | null
): boolean {
  const cleanSig = String(signatureHeader || '').trim().toLowerCase();
  const cleanSecret = String(webhookSecret || '').trim();
  if (!cleanSecret || !/^[0-9a-f]{64}$/.test(cleanSig)) {
    return false;
  }

  const bodyBuf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : Buffer.from(rawBody);
  const expectedHex = crypto.createHmac('sha256', cleanSecret).update(bodyBuf).digest('hex');

  const sigBuf = Buffer.from(cleanSig, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

/**
 * Normalise l'événement Zomloa en acceptant :
 * - Documentation publique : "delivered" / "failed" dans JSON body.event
 * - Tableau de bord Zomloa : "sms.delivered" / "sms.failed" dans X-Zomloa-Event ou JSON
 * Refuse tout événement inconnu ou incohérence entre l'en-tête et le corps.
 */
export function resolveZomloaWebhookEvent(
  headerEvent: string | undefined | null,
  bodyEvent: unknown
): CanonicalZomloaEvent | null {
  const normalizeToken = (value: unknown): CanonicalZomloaEvent | null => {
    const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (raw === 'delivered' || raw === 'sms.delivered') return 'sms.delivered';
    if (raw === 'failed' || raw === 'sms.failed') return 'sms.failed';
    return null;
  };

  const hasHeader = typeof headerEvent === 'string' && headerEvent.trim().length > 0;
  const fromHeader = hasHeader ? normalizeToken(headerEvent) : null;
  if (hasHeader && !fromHeader) {
    return null;
  }

  const hasBody = typeof bodyEvent === 'string' && bodyEvent.trim().length > 0;
  const fromBody = hasBody ? normalizeToken(bodyEvent) : null;
  if (hasBody && !fromBody) {
    return null;
  }

  if (fromHeader && fromBody && fromHeader !== fromBody) {
    return null;
  }

  return fromHeader || fromBody;
}

export function validateAndParseZomloaWebhook(params: {
  rawBody: Buffer | Uint8Array | string;
  signatureHeader?: string | null;
  eventHeader?: string | null;
  deliveryIdHeader?: string | null;
  webhookSecret?: string | null;
}):
  | { ok: true; event: ParsedZomloaDeliveryEvent }
  | { ok: false; status: 400 | 401 | 403 | 500; error: string } {
  const secret = String(params.webhookSecret || '').trim();
  if (!secret) {
    return { ok: false, status: 500, error: 'Configuration ZOMLOA_WEBHOOK_SECRET manquante.' };
  }

  if (!verifyZomloaWebhookSignature(params.rawBody, params.signatureHeader, secret)) {
    return { ok: false, status: 401, error: 'Signature X-Zomloa-Signature invalide.' };
  }

  let parsed: any;
  try {
    const text =
      typeof params.rawBody === 'string'
        ? params.rawBody
        : Buffer.from(params.rawBody).toString('utf8');
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: 'Corps JSON webhook invalide.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: 'Structure JSON webhook invalide.' };
  }

  const canonicalEvent = resolveZomloaWebhookEvent(params.eventHeader, parsed.event);
  if (!canonicalEvent) {
    return { ok: false, status: 403, error: 'Événement Zomloa non autorisé ou incohérent.' };
  }

  const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  const providerMessageId = typeof data.messageId === 'string' ? data.messageId.trim() : '';
  const recipient = typeof data.recipientMobile === 'string' ? data.recipientMobile.trim() : '';

  if (!providerMessageId || !recipient) {
    return {
      ok: false,
      status: 400,
      error: 'Champs obligatoires manquants (messageId ou recipientMobile).',
    };
  }

  const senderId =
    typeof data.senderId === 'string' && data.senderId.trim()
      ? data.senderId.trim().slice(0, 32)
      : null;
  const status =
    typeof data.status === 'string' && data.status.trim()
      ? data.status.trim().slice(0, 40)
      : canonicalEvent === 'sms.delivered'
      ? 'DELIVERED'
      : 'FAILED';
  const units =
    typeof data.units === 'number' && Number.isFinite(data.units) && data.units >= 0
      ? data.units
      : null;
  const deliveredAt =
    typeof data.deliveredAt === 'string' && data.deliveredAt.trim() ? data.deliveredAt.trim() : null;
  const failureReason =
    typeof data.failureReason === 'string' && data.failureReason.trim()
      ? data.failureReason.trim().slice(0, 500)
      : null;
  const providerTimestamp =
    typeof parsed.timestamp === 'string' && parsed.timestamp.trim() ? parsed.timestamp.trim() : null;

  // On ne fabrique jamais un identifiant externe : utilisé uniquement s'il est fourni par Zomloa
  const externalDeliveryIdRaw =
    (typeof params.deliveryIdHeader === 'string' && params.deliveryIdHeader.trim()) ||
    (typeof parsed.eventId === 'string' && parsed.eventId.trim()) ||
    (typeof parsed.deliveryId === 'string' && parsed.deliveryId.trim()) ||
    '';

  return {
    ok: true,
    event: {
      externalDeliveryId: externalDeliveryIdRaw || null,
      providerMessageId,
      recipient,
      senderId,
      eventType: canonicalEvent,
      status,
      units,
      deliveredAt,
      failureReason,
      providerTimestamp,
      payload: parsed as Record<string, unknown>,
    },
  };
}
