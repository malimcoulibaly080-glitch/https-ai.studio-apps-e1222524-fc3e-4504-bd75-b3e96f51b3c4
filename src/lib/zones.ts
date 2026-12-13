export interface BamakoZoneItem {
  commune: 'Commune I' | 'Commune II' | 'Commune III' | 'Commune IV' | 'Commune V' | 'Commune VI' | 'Périphérie';
  quartier: string;
  baseDeliveryFee: number; // in FCFA
  estimatedTimeMin: number; // minutes
}

export const BAMAKO_COMMUNES = [
  'Commune I',
  'Commune II',
  'Commune III',
  'Commune IV',
  'Commune V',
  'Commune VI',
  'Périphérie',
] as const;

export const BAMAKO_ZONES: BamakoZoneItem[] = [
  // Commune I
  { commune: 'Commune I', quartier: 'Korofina', baseDeliveryFee: 1500, estimatedTimeMin: 35 },
  { commune: 'Commune I', quartier: 'Djélibougou', baseDeliveryFee: 1500, estimatedTimeMin: 35 },
  { commune: 'Commune I', quartier: 'Doumanzana', baseDeliveryFee: 1500, estimatedTimeMin: 40 },
  { commune: 'Commune I', quartier: 'Fadjiguila', baseDeliveryFee: 1500, estimatedTimeMin: 40 },
  { commune: 'Commune I', quartier: 'Sotuba', baseDeliveryFee: 1500, estimatedTimeMin: 35 },
  { commune: 'Commune I', quartier: 'Boulkassoumbougou', baseDeliveryFee: 1500, estimatedTimeMin: 40 },

  // Commune II
  { commune: 'Commune II', quartier: 'Hippodrome', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune II', quartier: 'Médina Coura', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune II', quartier: 'Missira', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune II', quartier: 'Bozola', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune II', quartier: 'Zone Industrielle', baseDeliveryFee: 1500, estimatedTimeMin: 30 },

  // Commune III
  { commune: 'Commune III', quartier: 'Centre Commercial / Grand Marché', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune III', quartier: 'Badialan I & II', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune III', quartier: 'Darsalam', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune III', quartier: 'Ouolofobougou', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune III', quartier: 'Point G', baseDeliveryFee: 2000, estimatedTimeMin: 45 },
  { commune: 'Commune III', quartier: 'Samé', baseDeliveryFee: 2000, estimatedTimeMin: 40 },

  // Commune IV
  { commune: 'Commune IV', quartier: 'Hamdallaye', baseDeliveryFee: 1000, estimatedTimeMin: 20 },
  { commune: 'Commune IV', quartier: 'ACI 2000', baseDeliveryFee: 1000, estimatedTimeMin: 20 },
  { commune: 'Commune IV', quartier: 'Lafiabougou', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune IV', quartier: 'Djicoroni Para', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune IV', quartier: 'Sébénikoro', baseDeliveryFee: 1500, estimatedTimeMin: 35 },
  { commune: 'Commune IV', quartier: 'Taliko', baseDeliveryFee: 1500, estimatedTimeMin: 35 },

  // Commune V
  { commune: 'Commune V', quartier: 'Badalabougou', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune V', quartier: 'Quartier Mali', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune V', quartier: 'Torokorobougou', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune V', quartier: 'Baco Djicoroni ACI', baseDeliveryFee: 1500, estimatedTimeMin: 30 },
  { commune: 'Commune V', quartier: 'Daoudabougou', baseDeliveryFee: 1500, estimatedTimeMin: 30 },
  { commune: 'Commune V', quartier: 'Sabalibougou', baseDeliveryFee: 1500, estimatedTimeMin: 30 },

  // Commune VI
  { commune: 'Commune VI', quartier: 'Faladié', baseDeliveryFee: 1500, estimatedTimeMin: 30 },
  { commune: 'Commune VI', quartier: 'Yirimadio', baseDeliveryFee: 1500, estimatedTimeMin: 35 },
  { commune: 'Commune VI', quartier: 'Sogoniko', baseDeliveryFee: 1200, estimatedTimeMin: 25 },
  { commune: 'Commune VI', quartier: 'Banankabougou', baseDeliveryFee: 1500, estimatedTimeMin: 30 },
  { commune: 'Commune VI', quartier: 'Missabougou', baseDeliveryFee: 1500, estimatedTimeMin: 35 },
  { commune: 'Commune VI', quartier: 'Niamakoro', baseDeliveryFee: 1500, estimatedTimeMin: 30 },

  // Périphérie
  { commune: 'Périphérie', quartier: 'Kalabancoro', baseDeliveryFee: 2000, estimatedTimeMin: 45 },
  { commune: 'Périphérie', quartier: 'Sénou (Aéroport)', baseDeliveryFee: 3000, estimatedTimeMin: 50 },
  { commune: 'Périphérie', quartier: 'Kati', baseDeliveryFee: 3500, estimatedTimeMin: 60 },
  { commune: 'Périphérie', quartier: 'Moribabougou', baseDeliveryFee: 2500, estimatedTimeMin: 45 },
];

export function getPopularQuartiersByCommune(commune: string): string[] {
  return BAMAKO_ZONES.filter((z) => z.commune === commune).map((z) => z.quartier);
}

/**
 * Calculates suggested delivery price based on pickup and delivery communes.
 * River Niger crossing (Rive Gauche vs Rive Droite) adds a standard surcharge.
 */
export function estimateDeliveryFee(pickupCommune: string, deliveryCommune: string, weightKg: number = 1): number {
  if (!pickupCommune || !deliveryCommune) return 1500;
  
  let base = 1000;
  if (pickupCommune !== deliveryCommune) {
    const riveGauche = ['Commune I', 'Commune II', 'Commune III', 'Commune IV'];
    const riveDroite = ['Commune V', 'Commune VI'];
    const isPeripherie = pickupCommune === 'Périphérie' || deliveryCommune === 'Périphérie';

    if (isPeripherie) {
      base = 3000;
    } else {
      const crossingRiver = 
        (riveGauche.includes(pickupCommune) && riveDroite.includes(deliveryCommune)) ||
        (riveDroite.includes(pickupCommune) && riveGauche.includes(deliveryCommune));

      base = crossingRiver ? 2000 : 1500;
    }
  }

  // Weight surcharge (above 2kg)
  if (weightKg > 2) {
    const extraKg = Math.ceil(weightKg - 2);
    base += extraKg * 250;
  }

  return base;
}

export const estimateBamakoDeliveryFee = estimateDeliveryFee;

export type TaxiRideVehicle = 'moto' | 'tricycle' | 'voiture';

export const TAXI_VEHICLE_LABELS: Record<TaxiRideVehicle, string> = {
  moto: 'Moto-Taxi',
  tricycle: 'Tricycle',
  voiture: 'Taxi Voiture',
};

/**
 * Calculates Taxi / Passenger Transport fare in Bamako based on route zones,
 * chosen vehicle class, and passenger count.
 */
export function estimateBamakoTaxiFee(
  pickupCommune: string,
  deliveryCommune: string,
  passengerCount: number = 1,
  vehiclePreference: TaxiRideVehicle = 'voiture'
): number {
  const baseRouteFee = estimateDeliveryFee(pickupCommune, deliveryCommune, 1);
  const safeVehicle: TaxiRideVehicle =
    vehiclePreference === 'moto' || vehiclePreference === 'tricycle' || vehiclePreference === 'voiture'
      ? vehiclePreference
      : 'voiture';
  const maxPassengers = safeVehicle === 'moto' ? 1 : safeVehicle === 'tricycle' ? 3 : 4;
  const safePassengers = Math.min(maxPassengers, Math.max(1, Math.round(Number(passengerCount) || 1)));

  const vehicleSupplement = safeVehicle === 'moto' ? 0 : safeVehicle === 'tricycle' ? 250 : 500;
  const extraPassengerFee = safePassengers > 2 ? (safePassengers - 2) * 250 : 0;

  return baseRouteFee + vehicleSupplement + extraPassengerFee;
}

export interface BamakoDistanceEstimate {
  distanceKm: number;
  durationMin: number;
  crossesRiver: boolean;
  routeLabel: string;
}

export function estimateBamakoDistanceAndDuration(pickupCommune: string, deliveryCommune: string): BamakoDistanceEstimate {
  if (!pickupCommune || !deliveryCommune) {
    return { distanceKm: 5.0, durationMin: 20, crossesRiver: false, routeLabel: 'Trajet urbain standard' };
  }
  const riveGauche = ['Commune I', 'Commune II', 'Commune III', 'Commune IV'];
  const riveDroite = ['Commune V', 'Commune VI'];
  const isPeripherie = pickupCommune === 'Périphérie' || deliveryCommune === 'Périphérie';

  if (pickupCommune === deliveryCommune) {
    return { distanceKm: 3.5, durationMin: 15, crossesRiver: false, routeLabel: 'Même commune (Intra-zone express)' };
  }
  if (isPeripherie) {
    return { distanceKm: 18.5, durationMin: 45, crossesRiver: true, routeLabel: 'Zone péri-urbaine (Kati / Sénou)' };
  }
  const crossesRiver = 
    (riveGauche.includes(pickupCommune) && riveDroite.includes(deliveryCommune)) ||
    (riveDroite.includes(pickupCommune) && riveGauche.includes(deliveryCommune));

  if (crossesRiver) {
    return { distanceKm: 9.8, durationMin: 30, crossesRiver: true, routeLabel: 'Traversée Fleuve Niger (Pont Fahd / Martyrs / 3ème Pont)' };
  }
  return { distanceKm: 6.2, durationMin: 22, crossesRiver: false, routeLabel: 'Inter-communes même rive' };
}

