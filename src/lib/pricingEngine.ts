import type {
  DeliveryPricingRule,
  OrderDeliveryMode,
  PriceBreakdown,
  PriceBreakdownLine,
} from '../types/index.ts';
import { estimateBamakoDistanceAndDuration } from './zones.ts';

export function isPricingRuleConfigured(rule: Partial<DeliveryPricingRule> | null | undefined): boolean {
  if (!rule || rule.is_active === false) return false;
  if (rule.pricing_configured_by_admin === true) return true;
  // Compatibilité ascendante si une règle réelle active existe déjà avec base_fee_fcfa défini explicitement
  return (
    Boolean(rule.id) &&
    rule.pricing_configured_by_admin !== false &&
    typeof rule.base_fee_fcfa === 'number' &&
    rule.base_fee_fcfa > 0
  );
}

export function calculateRealOrderQuote(params: {
  rule: Partial<DeliveryPricingRule> | null | undefined;
  pickupCommune: string;
  deliveryCommune: string;
  distanceKm?: number;
  totalWeightKg: number;
  totalVolumeCm3?: number;
  deliveryMode: OrderDeliveryMode;
}): PriceBreakdown {
  const {
    rule,
    pickupCommune,
    deliveryCommune,
    totalWeightKg,
    totalVolumeCm3 = 0,
    deliveryMode,
  } = params;

  const distanceEst = estimateBamakoDistanceAndDuration(pickupCommune, deliveryCommune);
  const effectiveDistanceKm =
    typeof params.distanceKm === 'number' && Number.isFinite(params.distanceKm) && params.distanceKm > 0
      ? Math.round(params.distanceKm * 10) / 10
      : distanceEst.distanceKm;
  const isPeripherie = pickupCommune === 'Périphérie' || deliveryCommune === 'Périphérie';

  if (!isPricingRuleConfigured(rule)) {
    return {
      configured: false,
      distance_km: effectiveDistanceKm,
      total_weight_kg: Math.max(0.1, Number(totalWeightKg || 1)),
      total_volume_cm3: Math.max(0, Number(totalVolumeCm3 || 0)),
      delivery_mode: deliveryMode,
      crosses_river: distanceEst.crossesRiver,
      is_peripherie: isPeripherie,
      lines: [],
      total_fcfa: 0,
      missing_reason:
        'Les règles tarifaires ne sont pas encore configurées par l’administrateur. Veuillez demander leur configuration dans Administration > Paramètres.',
    };
  }

  const r = rule!;
  const safeWeight = Math.max(0.1, Math.round(Number(totalWeightKg || 1) * 100) / 100);
  const safeVolume = Math.max(0, Math.round(Number(totalVolumeCm3 || 0)));

  const baseFee = Math.max(0, Math.round(Number(r.base_fee_fcfa || 0)));
  const perKmRate = Math.max(0, Math.round(Number(r.price_per_km_fcfa || 0)));
  const riverFee = distanceEst.crossesRiver ? Math.max(0, Math.round(Number(r.river_crossing_fee_fcfa || 0))) : 0;
  const peripherieFee = isPeripherie ? Math.max(0, Math.round(Number(r.peripherie_extra_fcfa || 0))) : 0;
  const freeKg = Math.max(0, Number(r.free_weight_kg ?? 2));
  const weightRate = Math.max(0, Math.round(Number(r.extra_weight_per_kg_fcfa || 0)));
  const excessKg = safeWeight > freeKg ? Math.ceil(safeWeight - freeKg) : 0;
  const weightFee = excessKg * weightRate;

  const volumeThreshold = Math.max(1000, Number(r.volume_threshold_cm3 ?? 50000));
  const volumeSurchargeRate = Math.max(0, Math.round(Number(r.volume_surcharge_fcfa || 0)));
  const volumeFee = safeVolume > volumeThreshold ? volumeSurchargeRate : 0;

  const modeFee =
    deliveryMode === 'scheduled'
      ? Math.max(0, Math.round(Number(r.scheduled_fee_fcfa || 0)))
      : Math.max(0, Math.round(Number(r.immediate_fee_fcfa || 0)));

  const extraServiceFee = Math.max(0, Math.round(Number(r.extra_service_fee_fcfa || 0)));
  const minOrderFee = Math.max(0, Math.round(Number(r.min_order_fee_fcfa || 0)));

  const distanceFee = Math.round(effectiveDistanceKm * perKmRate);

  const lines: PriceBreakdownLine[] = [];
  if (baseFee > 0) {
    lines.push({ code: 'base', label: 'Prise en charge de base', amount_fcfa: baseFee });
  }
  if (distanceFee > 0) {
    lines.push({
      code: 'distance',
      label: `Distance estimée (${effectiveDistanceKm} km × ${perKmRate} FCFA/km)`,
      amount_fcfa: distanceFee,
    });
  }
  if (riverFee > 0) {
    lines.push({ code: 'river_crossing', label: 'Traversée Fleuve Niger', amount_fcfa: riverFee });
  }
  if (peripherieFee > 0) {
    lines.push({ code: 'peripherie', label: 'Zone péri-urbaine Bamako', amount_fcfa: peripherieFee });
  }
  if (weightFee > 0) {
    lines.push({
      code: 'weight',
      label: `Supplément poids (${excessKg} kg au-delà de ${freeKg} kg)`,
      amount_fcfa: weightFee,
    });
  }
  if (volumeFee > 0) {
    lines.push({
      code: 'volume',
      label: 'Supplément encombrement / dimensions',
      amount_fcfa: volumeFee,
    });
  }
  if (modeFee > 0) {
    lines.push({
      code: 'delivery_mode',
      label: deliveryMode === 'scheduled' ? 'Frais livraison programmée' : 'Frais livraison immédiate',
      amount_fcfa: modeFee,
    });
  }
  if (extraServiceFee > 0) {
    lines.push({
      code: 'extra_service',
      label: 'Frais supplémentaires configurés',
      amount_fcfa: extraServiceFee,
    });
  }

  let totalFcfa = lines.reduce((acc, l) => acc + l.amount_fcfa, 0);
  if (minOrderFee > 0 && totalFcfa < minOrderFee) {
    lines.push({
      code: 'min_adjustment',
      label: `Ajustement minimum de course (${minOrderFee} FCFA)`,
      amount_fcfa: minOrderFee - totalFcfa,
    });
    totalFcfa = minOrderFee;
  }

  return {
    configured: true,
    rule_id: r.id,
    rule_name: r.name,
    distance_km: effectiveDistanceKm,
    total_weight_kg: safeWeight,
    total_volume_cm3: safeVolume,
    delivery_mode: deliveryMode,
    crosses_river: distanceEst.crossesRiver,
    is_peripherie: isPeripherie,
    lines,
    total_fcfa: totalFcfa,
  };
}
