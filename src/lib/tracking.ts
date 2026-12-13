import type { OrderServiceType, OrderStatus, TaxiVehiclePreference } from '../types/index.ts';

/**
 * Generates an official BKO-Livraison unique tracking code.
 * Format: BKO-2026-XXXX (e.g. BKO-2026-8492)
 */
export function generateTrackingNumber(counterSeed?: number): string {
  const currentYear = new Date().getFullYear();
  const randomSuffix = counterSeed 
    ? String(counterSeed % 10000).padStart(4, '0')
    : Math.floor(1000 + Math.random() * 9000).toString();
  return `BKO-${currentYear}-${randomSuffix}`;
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  en_attente: 'En attente',
  confirmee: 'Confirmée',
  livreur_affecte: 'Livreur affecté',
  recuperation_effectuee: 'Colis ramassé',
  en_livraison: 'En livraison',
  livree: 'Livrée avec succès',
  annulee: 'Annulée',
};

export const ORDER_TAXI_STATUS_LABELS: Record<OrderStatus, string> = {
  en_attente: 'En attente de chauffeur',
  confirmee: 'Course confirmée',
  livreur_affecte: 'Chauffeur en route',
  recuperation_effectuee: 'Passager à bord',
  en_livraison: 'Trajet Taxi en cours',
  livree: 'Course Taxi terminée',
  annulee: 'Annulée',
};

export function getOrderStatusLabel(
  status: OrderStatus | string,
  serviceType: OrderServiceType = 'livraison'
): string {
  if (serviceType === 'transport_taxi') {
    return ORDER_TAXI_STATUS_LABELS[status as OrderStatus] || ORDER_STATUS_LABELS[status as OrderStatus] || String(status);
  }
  return ORDER_STATUS_LABELS[status as OrderStatus] || String(status);
}

const TAXI_DESC_PREFIX_REGEX = /^\[TAXI\s*·\s*(\d+)\s*pass\.\s*·\s*(Moto-Taxi|Tricycle|Taxi Voiture|Voiture|Moto)\]\s*/i;

export function normalizeTaxiVehiclePreference(raw?: string | null): TaxiVehiclePreference {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'moto' || v === 'moto-taxi' || v === 'moto_taxi') return 'moto';
  if (v === 'tricycle') return 'tricycle';
  return 'voiture';
}

export function getTaxiVehicleDisplayLabel(pref: TaxiVehiclePreference): string {
  if (pref === 'moto') return 'Moto-Taxi';
  if (pref === 'tricycle') return 'Tricycle';
  return 'Taxi Voiture';
}

export function buildTaxiOrderDescription(
  rawNote: string | undefined,
  passengerCount: number = 1,
  vehiclePreference: TaxiVehiclePreference = 'voiture'
): string {
  const cleanRaw = String(rawNote || '').replace(TAXI_DESC_PREFIX_REGEX, '').trim();
  const safeVehicle = normalizeTaxiVehiclePreference(vehiclePreference);
  const maxPass = safeVehicle === 'moto' ? 1 : safeVehicle === 'tricycle' ? 3 : 4;
  const safeCount = Math.min(maxPass, Math.max(1, Math.round(Number(passengerCount) || 1)));
  const prefix = `[TAXI · ${safeCount} pass. · ${getTaxiVehicleDisplayLabel(safeVehicle)}]`;
  if (!cleanRaw) {
    return `${prefix} Course transport passagers`;
  }
  return `${prefix} ${cleanRaw}`;
}

export function parseOrderServiceInfo(order: {
  service_type?: OrderServiceType | string | null;
  passenger_count?: number | null;
  ride_vehicle_preference?: TaxiVehiclePreference | string | null;
  parcel_description?: string | null;
}): {
  serviceType: OrderServiceType;
  isTaxi: boolean;
  passengerCount: number;
  vehiclePreference: TaxiVehiclePreference;
  vehicleLabel: string;
  cleanDescription: string;
} {
  const desc = String(order?.parcel_description || '').trim();
  const match = desc.match(TAXI_DESC_PREFIX_REGEX);
  const isTaxi = order?.service_type === 'transport_taxi' || Boolean(match);

  if (!isTaxi) {
    return {
      serviceType: 'livraison',
      isTaxi: false,
      passengerCount: 1,
      vehiclePreference: 'moto',
      vehicleLabel: 'Livraison Colis',
      cleanDescription: desc,
    };
  }

  const parsedVehicle = order?.ride_vehicle_preference
    ? normalizeTaxiVehiclePreference(String(order.ride_vehicle_preference))
    : match?.[2]
    ? normalizeTaxiVehiclePreference(match[2])
    : 'voiture';
  const maxPass = parsedVehicle === 'moto' ? 1 : parsedVehicle === 'tricycle' ? 3 : 4;
  const rawCount =
    typeof order?.passenger_count === 'number' && order.passenger_count > 0
      ? order.passenger_count
      : match?.[1]
      ? Number(match[1])
      : 1;
  const passengerCount = Math.min(maxPass, Math.max(1, Math.round(rawCount || 1)));
  const stripped = desc.replace(TAXI_DESC_PREFIX_REGEX, '').trim();

  return {
    serviceType: 'transport_taxi',
    isTaxi: true,
    passengerCount,
    vehiclePreference: parsedVehicle,
    vehicleLabel: getTaxiVehicleDisplayLabel(parsedVehicle),
    cleanDescription: stripped || `Transport ${passengerCount} passager${passengerCount > 1 ? 's' : ''} (${getTaxiVehicleDisplayLabel(parsedVehicle)})`,
  };
}

export const ORDER_STATUS_STEPS: OrderStatus[] = [
  'en_attente',
  'confirmee',
  'livreur_affecte',
  'recuperation_effectuee',
  'en_livraison',
  'livree',
];

export const ORDER_STATUS_COLORS: Record<OrderStatus, { bg: string; text: string; border: string; dot: string }> = {
  en_attente: {
    bg: 'bg-amber-500/10',
    text: 'text-amber-400',
    border: 'border-amber-500/30',
    dot: 'bg-amber-400',
  },
  confirmee: {
    bg: 'bg-sky-500/10',
    text: 'text-sky-400',
    border: 'border-sky-500/30',
    dot: 'bg-sky-400',
  },
  livreur_affecte: {
    bg: 'bg-indigo-500/10',
    text: 'text-indigo-400',
    border: 'border-indigo-500/30',
    dot: 'bg-indigo-400',
  },
  recuperation_effectuee: {
    bg: 'bg-purple-500/10',
    text: 'text-purple-400',
    border: 'border-purple-500/30',
    dot: 'bg-purple-400',
  },
  en_livraison: {
    bg: 'bg-orange-500/10',
    text: 'text-orange-400',
    border: 'border-orange-500/30',
    dot: 'bg-orange-400 animate-pulse',
  },
  livree: {
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-400',
    border: 'border-emerald-500/30',
    dot: 'bg-emerald-400',
  },
  annulee: {
    bg: 'bg-rose-500/10',
    text: 'text-rose-400',
    border: 'border-rose-500/30',
    dot: 'bg-rose-400',
  },
};

/**
 * Validates whether a transition from one status to another is permitted.
 */
export function isValidStatusTransition(current: OrderStatus, next: OrderStatus): boolean {
  if (current === next) return true;
  if (current === 'livree') return false; // Finished orders cannot transition
  if (current === 'annulee') return false; // Cancelled orders cannot transition

  switch (current) {
    case 'en_attente':
      return next === 'confirmee' || next === 'livreur_affecte' || next === 'annulee';
    case 'confirmee':
      return next === 'livreur_affecte' || next === 'recuperation_effectuee' || next === 'annulee';
    case 'livreur_affecte':
      return next === 'recuperation_effectuee' || next === 'annulee';
    case 'recuperation_effectuee':
      return next === 'en_livraison' || next === 'annulee';
    case 'en_livraison':
      return next === 'livree' || next === 'annulee';
    default:
      return false;
  }
}

/**
 * Returns permissible next statuses for action buttons.
 */
export function getPermissibleNextStatuses(current: OrderStatus): OrderStatus[] {
  switch (current) {
    case 'en_attente':
      return ['confirmee', 'livreur_affecte', 'annulee'];
    case 'confirmee':
      return ['livreur_affecte', 'recuperation_effectuee', 'annulee'];
    case 'livreur_affecte':
      return ['recuperation_effectuee', 'annulee'];
    case 'recuperation_effectuee':
      return ['en_livraison', 'annulee'];
    case 'en_livraison':
      return ['livree', 'annulee'];
    default:
      return [];
  }
}
