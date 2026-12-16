const ALLOWED_RASTER_IMAGE_DATA_URL = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export const MAX_COURIER_INLINE_PHOTO_CHARS = 2_000_000;
export const MAX_COURIER_UPLOAD_BYTES = 5 * 1024 * 1024;

export function isSafeStorageDocPath(value: string, userId: string): boolean {
  if (!value || !userId || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length > 300 || trimmed.includes('..') || trimmed.includes('\\')) return false;
  const prefix = `${userId}/`;
  if (!trimmed.startsWith(prefix)) return false;
  const rest = trimmed.slice(prefix.length);
  return /^[a-zA-Z0-9._-]+$/.test(rest);
}

/**
 * Valide une photo de profil livreur :
 * rejette strictement SVG / HTML / javascript: et limite la taille en base64.
 */
export function sanitizeCourierProfilePhoto(
  value: unknown,
  userId?: string
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (trimmed.toLowerCase().startsWith('data:image/svg')) {
    return null;
  }

  if (userId && isSafeStorageDocPath(trimmed, userId)) {
    return trimmed;
  }

  if (
    trimmed.length <= MAX_COURIER_INLINE_PHOTO_CHARS &&
    ALLOWED_RASTER_IMAGE_DATA_URL.test(trimmed)
  ) {
    return trimmed;
  }

  return null;
}

export function validateCourierUploadPayload(params: {
  dataUrl: string;
  docType: string;
}): {
  ok: boolean;
  mimeType?: string;
  extension?: string;
  buffer?: Buffer;
  error?: string;
} {
  if (!['profile_photo', 'id_document', 'driver_license'].includes(params.docType)) {
    return { ok: false, error: 'Type de document non autorisé.' };
  }
  const match = String(params.dataUrl || '')
    .trim()
    .match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { ok: false, error: 'Format de fichier invalide.' };
  }

  const mimeType = match[1].toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) {
    return { ok: false, error: 'Type de fichier refusé (JPG, PNG, WebP ou PDF uniquement).' };
  }
  if (params.docType === 'profile_photo' && mimeType === 'application/pdf') {
    return { ok: false, error: 'La photo de profil doit être une image JPG, PNG ou WebP.' };
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_COURIER_UPLOAD_BYTES) {
    return { ok: false, error: 'Taille de fichier invalide (maximum 5 Mo).' };
  }

  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
  };

  return {
    ok: true,
    mimeType,
    extension: extMap[mimeType] || 'bin',
    buffer,
  };
}

const ALLOWED_ORDER_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
export const MAX_ORDER_PHOTO_BYTES = 5 * 1024 * 1024;

export function isSafeOrderPhotoPath(value: string, expectedUserId?: string): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length > 320 || trimmed.includes('..') || trimmed.includes('\\')) return false;
  const parts = trimmed.split('/');
  if (parts.length !== 2) return false;
  const [folder, file] = parts;
  if (expectedUserId && folder !== expectedUserId) return false;
  return /^[a-zA-Z0-9_-]{4,80}$/.test(folder) && /^[a-zA-Z0-9._-]{4,180}\.(jpg|jpeg|png|webp)$/i.test(file);
}

export function validateOrderItemPhotoPayload(dataUrl: string): {
  ok: boolean;
  mimeType?: string;
  extension?: string;
  buffer?: Buffer;
  error?: string;
} {
  const raw = String(dataUrl || '').trim();
  if (raw.toLowerCase().startsWith('data:image/svg')) {
    return { ok: false, error: 'Les fichiers SVG ne sont pas autorisés pour les photos de colis.' };
  }
  const match = raw.match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { ok: false, error: 'Format d’image invalide (data URL base64 attendue).' };
  }
  const mimeType = match[1].toLowerCase();
  if (!ALLOWED_ORDER_PHOTO_MIME_TYPES.has(mimeType)) {
    return { ok: false, error: 'Seules les photos JPG, PNG ou WebP sont acceptées.' };
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_ORDER_PHOTO_BYTES) {
    return { ok: false, error: 'Taille photo invalide (maximum 5 Mo).' };
  }
  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  return {
    ok: true,
    mimeType,
    extension: extMap[mimeType] || 'jpg',
    buffer,
  };
}

