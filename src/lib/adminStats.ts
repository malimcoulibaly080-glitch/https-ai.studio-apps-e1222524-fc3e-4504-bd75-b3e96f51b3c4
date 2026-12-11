import type { ClientProfile, CourierProfile, Order } from '../types/index.ts';

export interface AdminDashboardKPIs {
  totalClients: number;
  totalCouriers: number;
  pendingCouriers: number;
  approvedCouriers: number;
  suspendedCouriers: number;
  rejectedCouriers: number;
  infoRequiredCouriers: number;
  onlineCouriers?: number;
  totalOrders: number;
  pendingOrders: number;
  inProgressOrders: number;
  completedOrders: number;
  cancelledOrders: number;
}

export interface ChartBucket {
  label: string;
  value: number;
  color: string;
}

export function computeAdminDashboardKPIs(
  clients: ClientProfile[],
  couriers: CourierProfile[],
  orders: Order[],
  exactCounts?: Partial<AdminDashboardKPIs> | null
): AdminDashboardKPIs {
  const pendingCouriers =
    typeof exactCounts?.pendingCouriers === 'number'
      ? exactCounts.pendingCouriers
      : couriers.filter((c) => c.status === 'en_attente' || c.status === 'info_requise').length;
  const approvedCouriers =
    typeof exactCounts?.approvedCouriers === 'number'
      ? exactCounts.approvedCouriers
      : couriers.filter((c) => c.status === 'approuve').length;
  const suspendedCouriers =
    typeof exactCounts?.suspendedCouriers === 'number'
      ? exactCounts.suspendedCouriers
      : couriers.filter((c) => c.status === 'suspendu').length;
  const rejectedCouriers =
    typeof exactCounts?.rejectedCouriers === 'number'
      ? exactCounts.rejectedCouriers
      : couriers.filter((c) => c.status === 'rejete').length;
  const infoRequiredCouriers =
    typeof exactCounts?.infoRequiredCouriers === 'number'
      ? exactCounts.infoRequiredCouriers
      : couriers.filter(
          (c) =>
            c.status === 'info_requise' ||
            (c.status === 'en_attente' &&
              typeof c.rejection_reason === 'string' &&
              c.rejection_reason.startsWith('[INFOS REQUISES]'))
        ).length;

  const pendingOrders =
    typeof exactCounts?.pendingOrders === 'number'
      ? exactCounts.pendingOrders
      : orders.filter((o) => o.status === 'en_attente' || o.status === 'confirmee').length;
  const inProgressOrders =
    typeof exactCounts?.inProgressOrders === 'number'
      ? exactCounts.inProgressOrders
      : orders.filter((o) =>
          ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
        ).length;
  const completedOrders =
    typeof exactCounts?.completedOrders === 'number'
      ? exactCounts.completedOrders
      : orders.filter((o) => o.status === 'livree').length;
  const cancelledOrders =
    typeof exactCounts?.cancelledOrders === 'number'
      ? exactCounts.cancelledOrders
      : orders.filter((o) => o.status === 'annulee').length;

  return {
    totalClients:
      typeof exactCounts?.totalClients === 'number' ? exactCounts.totalClients : clients.length,
    totalCouriers:
      typeof exactCounts?.totalCouriers === 'number' ? exactCounts.totalCouriers : couriers.length,
    pendingCouriers,
    approvedCouriers,
    suspendedCouriers,
    rejectedCouriers,
    infoRequiredCouriers,
    onlineCouriers:
      typeof exactCounts?.onlineCouriers === 'number'
        ? exactCounts.onlineCouriers
        : couriers.filter((c) => c.status === 'approuve' && c.is_online !== false).length,
    totalOrders:
      typeof exactCounts?.totalOrders === 'number' ? exactCounts.totalOrders : orders.length,
    pendingOrders,
    inProgressOrders,
    completedOrders,
    cancelledOrders,
  };
}

export function buildOrderStatusDistribution(orders: Order[]): ChartBucket[] {
  return [
    {
      label: 'En attente',
      value: orders.filter((o) => o.status === 'en_attente' || o.status === 'confirmee').length,
      color: '#f59e0b',
    },
    {
      label: 'En cours',
      value: orders.filter((o) =>
        ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
      ).length,
      color: '#38bdf8',
    },
    {
      label: 'Terminées',
      value: orders.filter((o) => o.status === 'livree').length,
      color: '#10b981',
    },
    {
      label: 'Annulées',
      value: orders.filter((o) => o.status === 'annulee').length,
      color: '#f43f5e',
    },
  ];
}

export function buildTopCommunesChart(orders: Order[], limit = 6): ChartBucket[] {
  const counts = new Map<string, number>();
  for (const o of orders) {
    const commune = o.delivery_commune || o.pickup_commune || 'Bamako';
    counts.set(commune, (counts.get(commune) || 0) + 1);
  }
  const palette = ['#f97316', '#38bdf8', '#10b981', '#a855f7', '#eab308', '#ec4899'];
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, value], idx) => ({
      label,
      value,
      color: palette[idx % palette.length],
    }));
}

export function buildRecentDaysOrderTrend(orders: Order[], days = 7): { day: string; count: number; revenue: number }[] {
  const result: { day: string; count: number; revenue: number }[] = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const isoDay = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    const dayOrders = orders.filter((o) => String(o.created_at || '').slice(0, 10) === isoDay);
    result.push({
      day: label,
      count: dayOrders.length,
      revenue: dayOrders.reduce((s, o) => s + Number(o.delivery_fee_fcfa || 0), 0),
    });
  }
  return result;
}
