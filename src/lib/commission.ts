import type { CourierProfile, Order, PaymentRecord } from '../types/index.ts';

export const DEFAULT_COURIER_COMMISSION_PERCENT = 80;
export const DEFAULT_PLATFORM_COMMISSION_PERCENT = 20;
export const MIN_COURIER_COMMISSION_PERCENT = 50;
export const MAX_COURIER_COMMISSION_PERCENT = 95;

export type WalletEventType =
  | 'wallet_topup'
  | 'courier_payout'
  | 'cash_commission_settlement'
  | 'wallet_policy';

export interface CourierWalletEvent {
  id: string;
  courier_id?: string;
  courier_name?: string;
  event_type: WalletEventType;
  amount_fcfa: number;
  reference?: string;
  method?: 'orange_money' | 'especes' | 'autre';
  note?: string;
  created_by?: string;
  created_at: string;
}

export interface WalletPolicyConfig {
  requirePositiveWalletForCash: boolean;
  minWalletBalanceFcfa: number;
  ownerOrangeMoneyNumber: string;
  updatedAt?: string;
}

export interface OrderCommissionSplit {
  deliveryFeeFcfa: number;
  courierRatePercent: number;
  platformRatePercent: number;
  courierShareFcfa: number;
  platformShareFcfa: number;
}

export interface CourierFinancialLedger {
  courierId: string;
  courierName: string;
  courierPhone: string;
  courierStatus: string;
  commissionRatePercent: number;
  platformRatePercent: number;
  completedDeliveries: number;
  cashDeliveriesCount: number;
  orangeMoneyDeliveriesCount: number;
  totalGrossFcfa: number;
  courierEarnedFcfa: number;
  platformCommissionTotalFcfa: number;
  cashPlatformCommissionDueFcfa: number;
  orangeMoneyPlatformCommissionFcfa: number;
  orangeMoneyCourierEarnedFcfa: number;
  courierPayoutsPaidFcfa: number;
  netOwedToCourierFcfa: number;
  walletTopupsFcfa: number;
  cashCommissionSettledFcfa: number;
  walletBalanceFcfa: number;
}

export interface PlatformRevenueSummary {
  totalGrossDeliveredFcfa: number;
  platformCommissionTotalFcfa: number;
  collectedViaOrangeMoneyFcfa: number;
  collectedViaWalletAndCashFcfa: number;
  totalPlatformCollectedFcfa: number;
  pendingFromCouriersFcfa: number;
  totalOwedToCouriersOrangeMoneyFcfa: number;
  totalTopupsReceivedFcfa: number;
  totalPayoutsSentToCouriersFcfa: number;
}

export function clampCourierCommissionPercent(rate?: number | null): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return DEFAULT_COURIER_COMMISSION_PERCENT;
  }
  const rounded = Math.round(rate);
  if (rounded < MIN_COURIER_COMMISSION_PERCENT) return MIN_COURIER_COMMISSION_PERCENT;
  if (rounded > MAX_COURIER_COMMISSION_PERCENT) return MAX_COURIER_COMMISSION_PERCENT;
  return rounded;
}

export function computeOrderCommissionSplit(
  deliveryFeeFcfa: number,
  courierCommissionPercent: number = DEFAULT_COURIER_COMMISSION_PERCENT
): OrderCommissionSplit {
  const safeFee = Math.max(0, Math.round(Number(deliveryFeeFcfa) || 0));
  const courierRatePercent = clampCourierCommissionPercent(courierCommissionPercent);
  const platformRatePercent = 100 - courierRatePercent;
  const courierShareFcfa = Math.round((safeFee * courierRatePercent) / 100);
  const platformShareFcfa = Math.max(0, safeFee - courierShareFcfa);

  return {
    deliveryFeeFcfa: safeFee,
    courierRatePercent,
    platformRatePercent,
    courierShareFcfa,
    platformShareFcfa,
  };
}

export function sanitizeMaliOrangeMoneyNumber(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/[^\d+\s-]/g, '').trim().slice(0, 32);
}

export function computeCourierFinancialLedger(params: {
  courier: Pick<
    CourierProfile,
    'id' | 'full_name' | 'phone' | 'status' | 'commission_rate_percent'
  >;
  orders: Order[];
  walletEvents: CourierWalletEvent[];
  payments?: PaymentRecord[];
}): CourierFinancialLedger {
  const { courier, orders, walletEvents, payments = [] } = params;
  const courierRatePercent = clampCourierCommissionPercent(courier.commission_rate_percent);
  const platformRatePercent = 100 - courierRatePercent;

  const reconciledCashOrderIds = new Set(
    payments
      .filter((p) => p.method === 'especes' && p.status === 'paye' && Boolean(p.reconciled_by_admin))
      .map((p) => p.order_id)
  );

  const deliveredOrders = orders.filter(
    (o) => o.courier_id === courier.id && o.status === 'livree'
  );

  let totalGrossFcfa = 0;
  let courierEarnedFcfa = 0;
  let platformCommissionTotalFcfa = 0;
  let cashDeliveriesCount = 0;
  let orangeMoneyDeliveriesCount = 0;
  let cashPlatformCommissionDueFcfa = 0;
  let orangeMoneyPlatformCommissionFcfa = 0;
  let orangeMoneyCourierEarnedFcfa = 0;

  for (const ord of deliveredOrders) {
    const split = computeOrderCommissionSplit(ord.delivery_fee_fcfa, courierRatePercent);
    totalGrossFcfa += split.deliveryFeeFcfa;
    courierEarnedFcfa += split.courierShareFcfa;
    platformCommissionTotalFcfa += split.platformShareFcfa;

    if (ord.payment_method === 'orange_money') {
      orangeMoneyDeliveriesCount += 1;
      orangeMoneyPlatformCommissionFcfa += split.platformShareFcfa;
      orangeMoneyCourierEarnedFcfa += split.courierShareFcfa;
    } else {
      cashDeliveriesCount += 1;
      if (!reconciledCashOrderIds.has(ord.id)) {
        cashPlatformCommissionDueFcfa += split.platformShareFcfa;
      }
    }
  }

  let walletTopupsFcfa = 0;
  let courierPayoutsPaidFcfa = 0;
  let cashCommissionSettledFcfa = 0;

  for (const ev of walletEvents) {
    if (ev.courier_id !== courier.id) continue;
    const amt = Math.max(0, Math.round(Number(ev.amount_fcfa) || 0));
    if (ev.event_type === 'wallet_topup') {
      walletTopupsFcfa += amt;
    } else if (ev.event_type === 'courier_payout') {
      courierPayoutsPaidFcfa += amt;
    } else if (ev.event_type === 'cash_commission_settlement') {
      cashCommissionSettledFcfa += amt;
    }
  }

  const walletBalanceFcfa =
    walletTopupsFcfa + cashCommissionSettledFcfa - cashPlatformCommissionDueFcfa;
  const netOwedToCourierFcfa = Math.max(0, orangeMoneyCourierEarnedFcfa - courierPayoutsPaidFcfa);

  return {
    courierId: courier.id,
    courierName: courier.full_name,
    courierPhone: courier.phone,
    courierStatus: courier.status,
    commissionRatePercent: courierRatePercent,
    platformRatePercent,
    completedDeliveries: deliveredOrders.length,
    cashDeliveriesCount,
    orangeMoneyDeliveriesCount,
    totalGrossFcfa,
    courierEarnedFcfa,
    platformCommissionTotalFcfa,
    cashPlatformCommissionDueFcfa,
    orangeMoneyPlatformCommissionFcfa,
    orangeMoneyCourierEarnedFcfa,
    courierPayoutsPaidFcfa,
    netOwedToCourierFcfa,
    walletTopupsFcfa,
    cashCommissionSettledFcfa,
    walletBalanceFcfa,
  };
}

export function computePlatformRevenueSummary(params: {
  couriers: Array<
    Pick<CourierProfile, 'id' | 'full_name' | 'phone' | 'status' | 'commission_rate_percent'>
  >;
  orders: Order[];
  walletEvents: CourierWalletEvent[];
  payments?: PaymentRecord[];
}): {
  summary: PlatformRevenueSummary;
  ledgers: CourierFinancialLedger[];
} {
  const { couriers, orders, walletEvents, payments = [] } = params;
  const ledgers = couriers.map((courier) =>
    computeCourierFinancialLedger({ courier, orders, walletEvents, payments })
  );

  let totalGrossDeliveredFcfa = 0;
  let platformCommissionTotalFcfa = 0;
  let collectedViaOrangeMoneyFcfa = 0;
  let collectedViaWalletAndCashFcfa = 0;
  let pendingFromCouriersFcfa = 0;
  let totalOwedToCouriersOrangeMoneyFcfa = 0;
  let totalTopupsReceivedFcfa = 0;
  let totalPayoutsSentToCouriersFcfa = 0;

  for (const l of ledgers) {
    totalGrossDeliveredFcfa += l.totalGrossFcfa;
    platformCommissionTotalFcfa += l.platformCommissionTotalFcfa;
    collectedViaOrangeMoneyFcfa += l.orangeMoneyPlatformCommissionFcfa;
    totalOwedToCouriersOrangeMoneyFcfa += l.netOwedToCourierFcfa;
    totalTopupsReceivedFcfa += l.walletTopupsFcfa;
    totalPayoutsSentToCouriersFcfa += l.courierPayoutsPaidFcfa;

    const coveredCashCommission = Math.min(
      l.cashPlatformCommissionDueFcfa,
      l.walletTopupsFcfa + l.cashCommissionSettledFcfa
    );
    collectedViaWalletAndCashFcfa += Math.max(0, coveredCashCommission);
    if (l.walletBalanceFcfa < 0) {
      pendingFromCouriersFcfa += Math.abs(l.walletBalanceFcfa);
    }
  }

  // Include cash orders reconciled directly in Admin cash register
  const deliveredOrdersById = new Map(orders.map((o) => [o.id, o]));
  const courierRateById = new Map(
    couriers.map((c) => [c.id, clampCourierCommissionPercent(c.commission_rate_percent)])
  );
  for (const p of payments) {
    if (p.method === 'especes' && p.status === 'paye' && p.reconciled_by_admin) {
      const ord = deliveredOrdersById.get(p.order_id);
      if (ord && ord.status === 'livree') {
        const rate = ord.courier_id
          ? courierRateById.get(ord.courier_id) ?? DEFAULT_COURIER_COMMISSION_PERCENT
          : DEFAULT_COURIER_COMMISSION_PERCENT;
        const split = computeOrderCommissionSplit(ord.delivery_fee_fcfa, rate);
        collectedViaWalletAndCashFcfa += split.platformShareFcfa;
      }
    }
  }

  const totalPlatformCollectedFcfa =
    collectedViaOrangeMoneyFcfa + collectedViaWalletAndCashFcfa;

  return {
    summary: {
      totalGrossDeliveredFcfa,
      platformCommissionTotalFcfa,
      collectedViaOrangeMoneyFcfa,
      collectedViaWalletAndCashFcfa,
      totalPlatformCollectedFcfa,
      pendingFromCouriersFcfa,
      totalOwedToCouriersOrangeMoneyFcfa,
      totalTopupsReceivedFcfa,
      totalPayoutsSentToCouriersFcfa,
    },
    ledgers,
  };
}

export function canAcceptCashMissionWithWallet(params: {
  paymentMethod: string;
  deliveryFeeFcfa: number;
  courierCommissionPercent: number;
  walletBalanceFcfa: number;
  policy: WalletPolicyConfig;
}): {
  allowed: boolean;
  requiredPlatformShareFcfa: number;
  projectedBalanceFcfa: number;
  reason?: string;
} {
  const split = computeOrderCommissionSplit(
    params.deliveryFeeFcfa,
    params.courierCommissionPercent
  );
  const projectedBalanceFcfa = params.walletBalanceFcfa - split.platformShareFcfa;

  if (!params.policy.requirePositiveWalletForCash || params.paymentMethod !== 'especes') {
    return {
      allowed: true,
      requiredPlatformShareFcfa: split.platformShareFcfa,
      projectedBalanceFcfa,
    };
  }

  if (projectedBalanceFcfa < params.policy.minWalletBalanceFcfa) {
    return {
      allowed: false,
      requiredPlatformShareFcfa: split.platformShareFcfa,
      projectedBalanceFcfa,
      reason: `Solde prépayé insuffisant (${params.walletBalanceFcfa.toLocaleString('fr-FR')} FCFA) pour couvrir la commission plateforme de ${split.platformShareFcfa.toLocaleString('fr-FR')} FCFA (${split.platformRatePercent} %). Rechargez votre compte auprès de l’administrateur.`,
    };
  }

  return {
    allowed: true,
    requiredPlatformShareFcfa: split.platformShareFcfa,
    projectedBalanceFcfa,
  };
}
