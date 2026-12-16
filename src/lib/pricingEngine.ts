import type {
  DeliveryPricingRule,
  OrderDeliveryMode,
  PriceBreakdown,
  PriceBreakdownLine,
} from '../types/index.ts';
import { estimateBamakoDistanceAndDuration } from './zones.ts';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

export const BKO_PRICING_META_PREFIX = '__bko_rule_v2__:';

export function decodeDeliveryPricingRow(raw: any): DeliveryPricingRule | null {
  if (!raw || typeof raw !== 'object') return null;

  let meta: Record<string, any> | null = null;
  if (typeof raw.to_commune === 'string' && raw.to_commune.startsWith(BKO_PRICING_META_PREFIX)) {
    try {
      const parsed = JSON.parse(raw.to_commune.slice(BKO_PRICING_META_PREFIX.length));
      if (parsed && typeof parsed === 'object') {
        meta = parsed;
      }
    } catch {
      // ignore malformed metadata
    }
  }

  const numOr = (val: unknown, fallback: number): number => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  const fromName =
    typeof raw.from_commune === 'string' && raw.from_commune.trim() && raw.from_commune.trim() !== 'Toutes communes'
      ? raw.from_commune.trim()
      : '';

  const decodedName =
    (typeof meta?.name === 'string' && meta.name.trim()) ||
    (typeof raw.name === 'string' && raw.name.trim()) ||
    fromName ||
    'Grille Officielle BKO-Livraison';

  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    name: decodedName,
    base_fee_fcfa: numOr(raw.base_fee_fcfa, 1000),
    price_per_km_fcfa: numOr(raw.price_per_km_fcfa, 0),
    river_crossing_fee_fcfa: numOr(raw.river_crossing_fee_fcfa ?? meta?.river_crossing_fee_fcfa, 500),
    extra_weight_per_kg_fcfa: numOr(raw.extra_weight_per_kg_fcfa ?? meta?.extra_weight_per_kg_fcfa, 250),
    free_weight_kg: numOr(raw.free_weight_kg, 2),
    peripherie_extra_fcfa: numOr(raw.peripherie_extra_fcfa ?? meta?.peripherie_extra_fcfa, 1000),
    volume_surcharge_fcfa: numOr(raw.volume_surcharge_fcfa, 0),
    volume_threshold_cm3: numOr(raw.volume_threshold_cm3, 50000),
    immediate_fee_fcfa: numOr(raw.immediate_fee_fcfa, 0),
    scheduled_fee_fcfa: numOr(raw.scheduled_fee_fcfa, 0),
    extra_service_fee_fcfa: numOr(raw.extra_service_fee_fcfa, 0),
    min_order_fee_fcfa: numOr(raw.min_order_fee_fcfa, 0),
    pricing_configured_by_admin: Boolean(raw.pricing_configured_by_admin),
    is_active: raw.is_active !== false,
    updated_at:
      (typeof raw.updated_at === 'string' && raw.updated_at) ||
      (typeof meta?.updated_at === 'string' && meta.updated_at) ||
      (typeof raw.created_at === 'string' && raw.created_at) ||
      undefined,
  };
}

export function buildLegacyZonePricingRow(
  rule: DeliveryPricingRule,
  options?: { includeId?: boolean }
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    from_commune: rule.name || 'Grille Officielle BKO-Livraison',
    to_commune: `${BKO_PRICING_META_PREFIX}${JSON.stringify({
      name: rule.name || 'Grille Officielle BKO-Livraison',
      river_crossing_fee_fcfa: rule.river_crossing_fee_fcfa ?? 500,
      extra_weight_per_kg_fcfa: rule.extra_weight_per_kg_fcfa ?? 250,
      peripherie_extra_fcfa: rule.peripherie_extra_fcfa ?? 1000,
      updated_at: rule.updated_at || new Date().toISOString(),
    })}`,
    base_fee_fcfa: rule.base_fee_fcfa ?? 1000,
    distance_km: 5,
    duration_min: 25,
    price_per_km_fcfa: rule.price_per_km_fcfa ?? 0,
    free_weight_kg: rule.free_weight_kg ?? 2,
    volume_surcharge_fcfa: rule.volume_surcharge_fcfa ?? 0,
    volume_threshold_cm3: rule.volume_threshold_cm3 ?? 50000,
    immediate_fee_fcfa: rule.immediate_fee_fcfa ?? 0,
    scheduled_fee_fcfa: rule.scheduled_fee_fcfa ?? 0,
    extra_service_fee_fcfa: rule.extra_service_fee_fcfa ?? 0,
    min_order_fee_fcfa: rule.min_order_fee_fcfa ?? 0,
    pricing_configured_by_admin: rule.pricing_configured_by_admin !== false,
    is_active: rule.is_active !== false,
  };
  if (options?.includeId !== false && isValidUuid(rule.id)) {
    payload.id = rule.id.trim();
  }
  return payload;
}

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
