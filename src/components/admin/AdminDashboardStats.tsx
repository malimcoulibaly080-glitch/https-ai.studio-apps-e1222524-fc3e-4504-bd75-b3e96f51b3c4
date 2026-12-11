import React from 'react';
import {
  Users,
  Bike,
  Clock,
  CheckCircle2,
  PauseCircle,
  Package,
  Truck,
  XCircle,
  BarChart3,
  TrendingUp,
  MapPin,
  Radio,
} from 'lucide-react';
import {
  computeAdminDashboardKPIs,
  buildOrderStatusDistribution,
  buildTopCommunesChart,
  buildRecentDaysOrderTrend,
  type AdminDashboardKPIs,
} from '../../lib/adminStats';
import { formatFCFA } from '../../lib/currency';
import { AccountingSummary, ClientProfile, CourierProfile, Order } from '../../types';

interface AdminDashboardStatsProps {
  clients: ClientProfile[];
  couriers: CourierProfile[];
  orders: Order[];
  financialSummary: AccountingSummary;
  exactCounts?: Partial<AdminDashboardKPIs> | null;
  platformCapacity?: { maxClients: number; maxCouriers: number };
  onNavigateTab?: (tab: string, filter?: string) => void;
}

export const AdminDashboardStats: React.FC<AdminDashboardStatsProps> = ({
  clients,
  couriers,
  orders,
  financialSummary,
  exactCounts,
  platformCapacity = { maxClients: 100000, maxCouriers: 100000 },
  onNavigateTab,
}) => {
  const kpis = computeAdminDashboardKPIs(clients, couriers, orders, exactCounts);
  const distribution = buildOrderStatusDistribution(orders);
  const topCommunes = buildTopCommunesChart(orders, 6);
  const recentTrend = buildRecentDaysOrderTrend(orders, 7);

  const onlineCouriersCount =
    typeof kpis.onlineCouriers === 'number'
      ? kpis.onlineCouriers
      : couriers.filter((c) => c.status === 'approuve' && c.is_online !== false).length;

  const fmtCount = (n: number) => n.toLocaleString('fr-FR');

  const totalDistCount = distribution.reduce((s, d) => s + d.value, 0);
  const maxTrendCount = Math.max(1, ...recentTrend.map((d) => d.count));
  const maxCommuneCount = Math.max(1, ...topCommunes.map((c) => c.value));

  // Build SVG donut segments
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  return (
    <div className="space-y-6">
      {/* 10 Mandatory Operational & Fleet KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => onNavigateTab?.('clients')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-[#FF4D00] rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Total Clients</span>
            <Users className="w-3.5 h-3.5 text-[#FF4D00]" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-zinc-950 mt-1.5 block">
            {fmtCount(kpis.totalClients)}
          </span>
          <span className="text-[11px] text-zinc-500 font-mono tabular-nums mt-1 block">
            Cap. {fmtCount(platformCapacity.maxClients)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('couriers', 'all')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-[#FF4D00] rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Total Livreurs</span>
            <Bike className="w-3.5 h-3.5 text-[#FF4D00]" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-zinc-950 mt-1.5 block">
            {fmtCount(kpis.totalCouriers)}
          </span>
          <span className="text-[11px] text-zinc-500 font-mono tabular-nums mt-1 block">
            En ligne : {fmtCount(onlineCouriersCount)} · {fmtCount(platformCapacity.maxCouriers)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('applications')}
          className="text-left bg-zinc-950 text-white border border-[#FF4D00]/60 hover:border-[#FF4D00] rounded-2xl p-4 shadow-lg transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-[#FF4D00] font-bold flex items-center justify-between">
            <span>Livreurs en Attente</span>
            <Clock className="w-3.5 h-3.5 text-[#FF4D00]" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-white mt-1.5 block">
            {fmtCount(kpis.pendingCouriers)}
          </span>
          <span className="text-[11px] text-zinc-400 font-mono tabular-nums mt-1 block">
            À valider ({fmtCount(kpis.infoRequiredCouriers)} info req.)
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('couriers', 'approuve')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-emerald-600 rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Livreurs Validés</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-emerald-700 mt-1.5 block">
            {fmtCount(kpis.approvedCouriers)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">Accès missions actif</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('couriers', 'suspendu')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-rose-500 rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Livreurs Suspendus</span>
            <PauseCircle className="w-3.5 h-3.5 text-rose-600" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-rose-700 mt-1.5 block">
            {fmtCount(kpis.suspendedCouriers)}
          </span>
          <span className="text-[11px] text-zinc-500 font-mono tabular-nums mt-1 block">
            Refusés : {fmtCount(kpis.rejectedCouriers)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('orders', 'all')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-[#FF4D00] rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Total Commandes</span>
            <Package className="w-3.5 h-3.5 text-[#FF4D00]" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-zinc-950 mt-1.5 block">
            {fmtCount(kpis.totalOrders)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">Cumul plateforme</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('orders', 'en_attente')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-[#FF4D00] rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Cmd. en Attente</span>
            <Clock className="w-3.5 h-3.5 text-[#FF4D00]" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-[#FF4D00] mt-1.5 block">
            {fmtCount(kpis.pendingOrders)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">Prêtes à dispatcher</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('orders', 'en_livraison')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-zinc-950 rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Cmd. en Cours</span>
            <Truck className="w-3.5 h-3.5 text-zinc-950" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-zinc-950 mt-1.5 block">
            {fmtCount(kpis.inProgressOrders)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">Affectées / En transit</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('orders', 'livree')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-emerald-600 rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Cmd. Terminées</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-emerald-700 mt-1.5 block">
            {fmtCount(kpis.completedOrders)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">Livrées avec OTP</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('orders', 'annulee')}
          className="text-left bg-white text-zinc-950 border border-zinc-200 hover:border-rose-500 rounded-2xl p-4 shadow-sm transition active:scale-[0.99]"
        >
          <span className="text-[11px] text-zinc-500 font-bold flex items-center justify-between">
            <span>Cmd. Annulées</span>
            <XCircle className="w-3.5 h-3.5 text-rose-600" />
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-rose-700 mt-1.5 block">
            {fmtCount(kpis.cancelledOrders)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">Historique clos</span>
        </button>
      </div>

      {/* Real-time Financial & Presence Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-zinc-950 text-white border border-zinc-800 rounded-2xl p-4 shadow-lg">
          <span className="text-[11px] text-zinc-400 font-bold block">Chiffre d’Affaires Brut</span>
          <span className="text-xl font-mono font-black tabular-nums text-[#FF4D00] mt-1.5 block">
            {formatFCFA(financialSummary.totalRevenueFCFA)}
          </span>
          <span className="text-[11px] text-zinc-400 mt-1 block">Somme des commandes réelles</span>
        </div>

        <div className="bg-zinc-950 text-white border border-zinc-800 rounded-2xl p-4 shadow-lg">
          <span className="text-[11px] text-zinc-400 font-bold block">Recettes Encaissées</span>
          <span className="text-xl font-mono font-black tabular-nums text-emerald-400 mt-1.5 block">
            {formatFCFA(financialSummary.totalCollectedFCFA)}
          </span>
          <span className="text-[11px] text-zinc-400 mt-1 block">Orange Money &amp; Espèces validées</span>
        </div>

        <div className="bg-zinc-950 text-white border border-zinc-800 rounded-2xl p-4 shadow-lg">
          <span className="text-[11px] text-zinc-400 font-bold block">Solde Net de Trésorerie</span>
          <span
            className={`text-xl font-mono font-black tabular-nums mt-1.5 block ${
              financialSummary.netBalanceFCFA >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatFCFA(financialSummary.netBalanceFCFA)}
          </span>
          <span className="text-[11px] text-zinc-400 font-mono tabular-nums mt-1 block">
            Dépenses : {formatFCFA(financialSummary.totalExpensesFCFA)}
          </span>
        </div>

        <div className="bg-zinc-950 text-white border border-zinc-800 rounded-2xl p-4 shadow-lg">
          <span className="text-[11px] text-zinc-400 font-bold flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-emerald-400" /> Flotte Connectée
          </span>
          <span className="text-xl font-mono font-black tabular-nums text-white mt-1.5 block">
            {fmtCount(onlineCouriersCount)} / {fmtCount(kpis.approvedCouriers)}
          </span>
          <span className="text-[11px] text-zinc-400 mt-1 block">Livreurs actifs en ligne</span>
        </div>
      </div>

      {/* Real-Data Statistical Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Chart 1: Répartition des commandes */}
        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-4 shadow-xl">
          <h3 className="text-xs font-extrabold text-zinc-950 uppercase tracking-wider flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#FF4D00]" />
            Répartition des Commandes
          </h3>

          <div className="flex items-center gap-5">
            <svg viewBox="0 0 120 120" className="w-28 h-28 shrink-0 -rotate-90" aria-label="Graphique répartition des commandes">
              <circle cx="60" cy="60" r={radius} fill="none" stroke="#e4e4e7" strokeWidth="14" />
              {totalDistCount > 0 &&
                distribution.map((seg) => {
                  const pct = seg.value / totalDistCount;
                  const dash = pct * circumference;
                  const offset = cumulativeOffset;
                  cumulativeOffset += dash;
                  if (seg.value === 0) return null;
                  return (
                    <circle
                      key={seg.label}
                      cx="60"
                      cy="60"
                      r={radius}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="14"
                      strokeDasharray={`${dash} ${circumference - dash}`}
                      strokeDashoffset={-offset}
                    />
                  );
                })}
            </svg>

            <div className="flex-1 space-y-2 text-xs">
              {distribution.map((seg) => {
                const pct = totalDistCount > 0 ? Math.round((seg.value / totalDistCount) * 100) : 0;
                return (
                  <div key={seg.label} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-zinc-700 font-medium">
                      <svg width="10" height="10" aria-hidden="true">
                        <rect width="10" height="10" rx="3" fill={seg.color} />
                      </svg>
                      {seg.label}
                    </span>
                    <span className="font-mono font-extrabold text-zinc-950 tabular-nums">
                      {seg.value} <span className="text-[10px] text-zinc-500">({pct}%)</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Chart 2: Activité des 7 derniers jours */}
        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-4 shadow-xl">
          <h3 className="text-xs font-extrabold text-zinc-950 uppercase tracking-wider flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#FF4D00]" />
            Activité sur 7 Jours (Commandes)
          </h3>

          <svg viewBox="0 0 280 120" className="w-full h-32" aria-label="Courbe activité 7 jours">
            {recentTrend.map((d, idx) => {
              const barW = 24;
              const gap = 14;
              const x = 10 + idx * (barW + gap);
              const maxH = 74;
              const h = d.count === 0 ? 4 : Math.max(8, Math.round((d.count / maxTrendCount) * maxH));
              const y = 92 - h;
              return (
                <g key={d.day}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={h}
                    rx="5"
                    fill={d.count > 0 ? '#FF4D00' : '#e4e4e7'}
                  />
                  <text
                    x={x + barW / 2}
                    y={y - 4}
                    textAnchor="middle"
                    fontSize="9"
                    fill="#09090b"
                    fontWeight="bold"
                  >
                    {d.count}
                  </text>
                  <text
                    x={x + barW / 2}
                    y={109}
                    textAnchor="middle"
                    fontSize="8.5"
                    fill="#71717a"
                  >
                    {d.day}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Chart 3: Top Communes Bamako */}
        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-3 shadow-xl">
          <h3 className="text-xs font-extrabold text-zinc-950 uppercase tracking-wider flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#FF4D00]" />
            Communes les Plus Desservies
          </h3>

          {topCommunes.length === 0 ? (
            <p className="text-xs text-zinc-500 py-6 text-center">
              Aucune donnée géographique de commande enregistrée.
            </p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {topCommunes.map((item) => {
                const ratio = Math.round((item.value / maxCommuneCount) * 100);
                return (
                  <div key={item.label} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-700 font-semibold truncate">{item.label}</span>
                      <span className="font-mono text-zinc-950 font-extrabold tabular-nums">
                        {item.value} cmd
                      </span>
                    </div>
                    <svg viewBox="0 0 200 8" className="w-full h-2" preserveAspectRatio="none">
                      <rect x="0" y="0" width="200" height="8" rx="4" fill="#e4e4e7" />
                      <rect x="0" y="0" width={Math.max(8, ratio * 2)} height="8" rx="4" fill={item.color} />
                    </svg>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
