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
