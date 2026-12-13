import { BAMAKO_COMMUNES } from './zones.ts';

export interface GeoPoint {
  lat: number;
  lng: number;
}
export type Coordinates = GeoPoint;

export const BAMAKO_CENTER: GeoPoint = {
  lat: 12.6392,
  lng: -8.0029,
};

export const BAMAKO_CAMERA_BOUNDS = {
  north: 12.82,
  south: 12.42,
  east: -7.75,
  west: -8.25,
};

export interface CommuneAnchor {
  commune: (typeof BAMAKO_COMMUNES)[number];
  defaultQuartier: string;
  point: GeoPoint;
}

export const BAMAKO_COMMUNE_ANCHORS: CommuneAnchor[] = [
  { commune: 'Commune I', defaultQuartier: 'Korofina', point: { lat: 12.6685, lng: -7.9592 } },
  { commune: 'Commune II', defaultQuartier: 'Hippodrome', point: { lat: 12.6562, lng: -7.9895 } },
  { commune: 'Commune III', defaultQuartier: 'Centre Commercial / Grand Marché', point: { lat: 12.6435, lng: -8.0046 } },
  { commune: 'Commune IV', defaultQuartier: 'ACI 2000', point: { lat: 12.6309, lng: -8.0365 } },
  { commune: 'Commune V', defaultQuartier: 'Badalabougou', point: { lat: 12.6164, lng: -7.9942 } },
  { commune: 'Commune VI', defaultQuartier: 'Faladié', point: { lat: 12.6012, lng: -7.9498 } },
  { commune: 'Périphérie', defaultQuartier: 'Kalabancoro', point: { lat: 12.5674, lng: -8.0185 } },
];

export const BAMAKO_QUARTIER_ANCHORS: Record<string, { commune: string; point: GeoPoint }> = {
  'Korofina': { commune: 'Commune I', point: { lat: 12.6685, lng: -7.9592 } },
  'Djélibougou': { commune: 'Commune I', point: { lat: 12.6653, lng: -7.9718 } },
  'Sotuba': { commune: 'Commune I', point: { lat: 12.6592, lng: -7.9212 } },
  'Hippodrome': { commune: 'Commune II', point: { lat: 12.6562, lng: -7.9895 } },
  'Médina Coura': { commune: 'Commune II', point: { lat: 12.6488, lng: -7.9875 } },
  'Centre Commercial / Grand Marché': { commune: 'Commune III', point: { lat: 12.6435, lng: -8.0046 } },
  'Point G': { commune: 'Commune III', point: { lat: 12.6694, lng: -8.0021 } },
  'Hamdallaye': { commune: 'Commune IV', point: { lat: 12.6368, lng: -8.0274 } },
  'ACI 2000': { commune: 'Commune IV', point: { lat: 12.6309, lng: -8.0365 } },
  'Hamdallaye ACI 2000': { commune: 'Commune IV', point: { lat: 12.6322, lng: -8.0332 } },
  'Lafiabougou': { commune: 'Commune IV', point: { lat: 12.6258, lng: -8.0468 } },
  'Sébénikoro': { commune: 'Commune IV', point: { lat: 12.5968, lng: -8.0631 } },
  'Badalabougou': { commune: 'Commune V', point: { lat: 12.6164, lng: -7.9942 } },
  'Quartier Mali': { commune: 'Commune V', point: { lat: 12.6122, lng: -7.9862 } },
  'Torokorobougou': { commune: 'Commune V', point: { lat: 12.6129, lng: -8.0049 } },
  'Baco Djicoroni ACI': { commune: 'Commune V', point: { lat: 12.5872, lng: -8.0156 } },
  'Faladié': { commune: 'Commune VI', point: { lat: 12.6012, lng: -7.9498 } },
  'Sogoniko': { commune: 'Commune VI', point: { lat: 12.5998, lng: -7.9682 } },
  'Yirimadio': { commune: 'Commune VI', point: { lat: 12.5855, lng: -7.9218 } },
  'Banankabougou': { commune: 'Commune VI', point: { lat: 12.5844, lng: -7.9595 } },
  'Kalabancoro': { commune: 'Périphérie', point: { lat: 12.5674, lng: -8.0185 } },
  'Sénou (Aéroport)': { commune: 'Périphérie', point: { lat: 12.5335, lng: -7.9499 } },
  'Kati': { commune: 'Périphérie', point: { lat: 12.7441, lng: -8.0726 } },
  'Moribabougou': { commune: 'Périphérie', point: { lat: 12.6884, lng: -7.8781 } },
};

export function isValidCoordinatePair(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function isWithinGreaterBamako(lat: number, lng: number): boolean {
  if (!isValidCoordinatePair(lat, lng)) return false;
  return (
    lat >= 12.35 &&
    lat <= 12.90 &&
    lng >= -8.35 &&
    lng <= -7.65
  );
}

export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(R * c * 10) / 10;
}

export function calculateHaversineEtaMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return 10;
  // Realistic Bamako two-wheeler / van urban traffic factor (~22 km/h avg + 5 min pickup)
  return Math.max(8, Math.round((distanceKm / 21) * 60 + 5));
}

export function getCoordinatesForZone(commune?: string, quartier?: string): GeoPoint {
  if (quartier) {
    const normalized = quartier.trim().toLowerCase();
    for (const [key, entry] of Object.entries(BAMAKO_QUARTIER_ANCHORS)) {
      if (normalized === key.toLowerCase() || normalized.includes(key.toLowerCase())) {
        return entry.point;
      }
    }
  }
  if (commune) {
    const match = BAMAKO_COMMUNE_ANCHORS.find(
      (item) => item.commune.toLowerCase() === commune.trim().toLowerCase()
    );
    if (match) return match.point;
  }
  return BAMAKO_CENTER;
}

export function inferCommuneFromCoordinates(
  lat: number,
  lng: number
): { commune: string; quartier: string; distanceToCenterKm: number } {
  if (!isWithinGreaterBamako(lat, lng)) {
    return {
      commune: 'Périphérie',
      quartier: 'Zone Bamako / Environs',
      distanceToCenterKm: haversineDistanceKm({ lat, lng }, BAMAKO_CENTER),
    };
  }

  let bestAnchor = BAMAKO_COMMUNE_ANCHORS[3]; // Commune IV default
  let bestDist = Infinity;

  for (const anchor of BAMAKO_COMMUNE_ANCHORS) {
    const d = haversineDistanceKm({ lat, lng }, anchor.point);
    if (d < bestDist) {
      bestDist = d;
      bestAnchor = anchor;
    }
  }

  let bestQuartier = bestAnchor.defaultQuartier;
  let bestQDist = Infinity;
  for (const [qName, qInfo] of Object.entries(BAMAKO_QUARTIER_ANCHORS)) {
    const d = haversineDistanceKm({ lat, lng }, qInfo.point);
    if (d < bestQDist) {
      bestQDist = d;
      bestQuartier = qName;
      if (d <= 2.2) {
        return {
          commune: qInfo.commune,
          quartier: qName,
          distanceToCenterKm: haversineDistanceKm({ lat, lng }, BAMAKO_CENTER),
        };
      }
    }
  }

  return {
    commune: bestAnchor.commune,
    quartier: bestQuartier,
    distanceToCenterKm: haversineDistanceKm({ lat, lng }, BAMAKO_CENTER),
  };
}

export interface ParsedGeocodingAddress {
  commune: string;
  quartier: string;
  formattedAddress: string;
}

export function extractCommuneAndQuartierFromAddressComponents(
  formattedAddress: string,
  components: Array<{ longText?: string; long_name?: string; types?: string[] }> = [],
  fallbackPoint?: GeoPoint
): ParsedGeocodingAddress {
  const joinedText = [
    formattedAddress,
    ...components.map((c) => c.longText || c.long_name || ''),
  ]
    .join(' ')
    .toLowerCase();

  let matchedCommune = '';
  const romanMap: Array<[RegExp, string]> = [
    [/\bcommune\s*(?:1|i)\b/i, 'Commune I'],
    [/\bcommune\s*(?:2|ii)\b/i, 'Commune II'],
    [/\bcommune\s*(?:3|iii)\b/i, 'Commune III'],
    [/\bcommune\s*(?:4|iv)\b/i, 'Commune IV'],
    [/\bcommune\s*(?:5|v)\b/i, 'Commune V'],
    [/\bcommune\s*(?:6|vi)\b/i, 'Commune VI'],
    [/\b(kati|kalabancoro|sénou|senou|moribabougou|dialakorodji)\b/i, 'Périphérie'],
  ];

  for (const [pattern, commune] of romanMap) {
    if (pattern.test(joinedText)) {
      matchedCommune = commune;
      break;
    }
  }

  let matchedQuartier = '';
  for (const [qName, qInfo] of Object.entries(BAMAKO_QUARTIER_ANCHORS)) {
    const lowerQ = qName.toLowerCase().split('/')[0].trim();
    if (lowerQ && joinedText.includes(lowerQ)) {
      matchedQuartier = qName;
      if (!matchedCommune) matchedCommune = qInfo.commune;
      break;
    }
  }

  if (!matchedQuartier) {
    const sublocality = components.find(
      (c) =>
        Array.isArray(c.types) &&
        (c.types.includes('sublocality') ||
          c.types.includes('sublocality_level_1') ||
          c.types.includes('neighborhood'))
    );
    if (sublocality) {
      matchedQuartier = sublocality.longText || sublocality.long_name || '';
    }
  }

  if ((!matchedCommune || !matchedQuartier) && fallbackPoint) {
    const inferred = inferCommuneFromCoordinates(fallbackPoint.lat, fallbackPoint.lng);
    if (!matchedCommune) matchedCommune = inferred.commune;
    if (!matchedQuartier) matchedQuartier = inferred.quartier;
  }

  return {
    commune: matchedCommune || 'Commune IV',
    quartier: matchedQuartier || 'ACI 2000',
    formattedAddress: formattedAddress || `${matchedQuartier || 'Bamako'}, Mali`,
  };
}

export function buildGoogleMapsNavigationUrl(destination: GeoPoint, _label?: string): string {
  const lat = Number(destination.lat).toFixed(6);
  const lng = Number(destination.lng).toFixed(6);
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}&travelmode=driving`;
}

export function buildGoogleMapsDirectionsUrl(origin: GeoPoint, destination: GeoPoint): string {
  const o = `${Number(origin.lat).toFixed(6)},${Number(origin.lng).toFixed(6)}`;
  const d = `${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}&travelmode=driving`;
}

export function formatCoordinatesLabel(point?: Partial<GeoPoint> | null): string | null {
  if (!point || !isValidCoordinatePair(point.lat, point.lng)) return null;
  return `${Number(point.lat).toFixed(4)}, ${Number(point.lng).toFixed(4)}`;
}

export const MALI_GEO_BOUNDS = {
  minLat: 10.0,
  maxLat: 26.0,
  minLng: -13.0,
  maxLng: 5.0,
};

export function isWithinMaliBounds(lat: unknown, lng: unknown): boolean {
  if (!isValidCoordinatePair(lat, lng)) return false;
  const numLat = Number(lat);
  const numLng = Number(lng);
  return (
    numLat >= MALI_GEO_BOUNDS.minLat &&
    numLat <= MALI_GEO_BOUNDS.maxLat &&
    numLng >= MALI_GEO_BOUNDS.minLng &&
    numLng <= MALI_GEO_BOUNDS.maxLng
  );
}

export function interpolateCoordinates(from: GeoPoint, to: GeoPoint, t: number): GeoPoint {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 1));
  return {
    lat: from.lat + (to.lat - from.lat) * clamped,
    lng: from.lng + (to.lng - from.lng) * clamped,
  };
}

export function computeBearingDegrees(from: GeoPoint, to: GeoPoint): number {
  if (
    !isValidCoordinatePair(from.lat, from.lng) ||
    !isValidCoordinatePair(to.lat, to.lng)
  ) {
    return 0;
  }
  const dLat = to.lat - from.lat;
  const dLng = to.lng - from.lng;
  if (Math.abs(dLat) < 1e-7 && Math.abs(dLng) < 1e-7) {
    return 0;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const phi1 = toRad(from.lat);
  const phi2 = toRad(to.lat);
  const deltaLambda = toRad(dLng);
  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
  const theta = Math.atan2(y, x);
  return Math.round(((toDeg(theta) + 360) % 360) * 10) / 10;
}

export interface GpsTelemetrySampleInput {
  lat: number;
  lng: number;
  heading?: number | null;
  speedKmh?: number | null;
  accuracyMeters?: number | null;
  recordedAt?: string | number | null;
  isBackground?: boolean;
}

export interface TelemetryValidationResult {
  valid: boolean;
  reason?: string;
  sanitized?: {
    lat: number;
    lng: number;
    heading?: number;
    speedKmh?: number;
    accuracyMeters?: number;
    recordedAt: string;
    isBackground: boolean;
  };
}

export function validateTelemetrySample(
  sample: GpsTelemetrySampleInput,
  previous?: { lat: number; lng: number; recordedAt: string; accuracyMeters?: number } | null,
  nowMs: number = Date.now()
): TelemetryValidationResult {
  const lat = Number(sample.lat);
  const lng = Number(sample.lng);

  if (!isValidCoordinatePair(lat, lng)) {
    return { valid: false, reason: 'INVALID_COORDINATES' };
  }

  if (!isWithinMaliBounds(lat, lng)) {
    return { valid: false, reason: 'OUT_OF_SERVICE_BOUNDS' };
  }

  const rawAccuracy =
    sample.accuracyMeters === undefined || sample.accuracyMeters === null
      ? undefined
      : Number(sample.accuracyMeters);
  if (rawAccuracy !== undefined) {
    if (!Number.isFinite(rawAccuracy) || rawAccuracy < 0 || rawAccuracy > 2000) {
      return { valid: false, reason: 'INVALID_ACCURACY' };
    }
  }

  const rawSpeed =
    sample.speedKmh === undefined || sample.speedKmh === null
      ? undefined
      : Number(sample.speedKmh);
  if (rawSpeed !== undefined) {
    if (!Number.isFinite(rawSpeed) || rawSpeed < 0 || rawSpeed > 180) {
      return { valid: false, reason: 'UNREALISTIC_SPEED' };
    }
  }

  let normalizedHeading: number | undefined;
  if (sample.heading !== undefined && sample.heading !== null) {
    const h = Number(sample.heading);
    if (!Number.isFinite(h) || h < 0 || h > 360) {
      return { valid: false, reason: 'INVALID_HEADING' };
    }
    normalizedHeading = Math.round((h % 360) * 10) / 10;
  }

  let recordedMs = nowMs;
  if (sample.recordedAt !== undefined && sample.recordedAt !== null && sample.recordedAt !== '') {
    const parsed =
      typeof sample.recordedAt === 'number'
        ? sample.recordedAt
        : Date.parse(String(sample.recordedAt));
    if (!Number.isFinite(parsed)) {
      return { valid: false, reason: 'INVALID_TIMESTAMP' };
    }
    // Reject samples stamped more than 60 seconds in the future
    if (parsed - nowMs > 60_000) {
      return { valid: false, reason: 'FUTURE_TIMESTAMP' };
    }
    // Reject stale replay older than 24 hours
    if (nowMs - parsed > 24 * 60 * 60 * 1000) {
      return { valid: false, reason: 'STALE_TIMESTAMP' };
    }
    recordedMs = parsed;
  }

  // Anti-spoofing velocity check between consecutive high-accuracy fixes
  if (previous && isValidCoordinatePair(previous.lat, previous.lng)) {
    const prevMs = Date.parse(previous.recordedAt);
    if (Number.isFinite(prevMs) && recordedMs > prevMs) {
      const dtSec = (recordedMs - prevMs) / 1000;
      const bothAccurate =
        (rawAccuracy === undefined || rawAccuracy <= 150) &&
        (previous.accuracyMeters === undefined || previous.accuracyMeters <= 150);
      if (bothAccurate && dtSec >= 2 && dtSec <= 3600) {
        const distKm = haversineDistanceKm({ lat: previous.lat, lng: previous.lng }, { lat, lng });
        const impliedSpeedKmh = distKm / (dtSec / 3600);
        if (impliedSpeedKmh > 220 && distKm > 0.5) {
          return { valid: false, reason: 'IMPLAUSIBLE_TELEPORT' };
        }
      }
    }
  }

  return {
    valid: true,
    sanitized: {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      ...(normalizedHeading !== undefined ? { heading: normalizedHeading } : {}),
      ...(rawSpeed !== undefined ? { speedKmh: Math.round(rawSpeed * 10) / 10 } : {}),
      ...(rawAccuracy !== undefined ? { accuracyMeters: Math.round(rawAccuracy) } : {}),
      recordedAt: new Date(recordedMs).toISOString(),
      isBackground: Boolean(sample.isBackground),
    },
  };
}

export function shouldRecomputeRoute(params: {
  lastCoords: GeoPoint | null;
  currentCoords: GeoPoint;
  lastComputedAtMs: number;
  nowMs?: number;
  minDistanceMeters?: number;
  minIntervalMs?: number;
}): boolean {
  const {
    lastCoords,
    currentCoords,
    lastComputedAtMs,
    nowMs = Date.now(),
    minDistanceMeters = 150,
    minIntervalMs = 45_000,
  } = params;

  if (!lastCoords || lastComputedAtMs <= 0) {
    return true;
  }

  const elapsedMs = nowMs - lastComputedAtMs;
  if (elapsedMs < minIntervalMs) {
    return false;
  }

  const movedMeters = haversineDistanceKm(lastCoords, currentCoords) * 1000;
  return movedMeters >= minDistanceMeters;
}

