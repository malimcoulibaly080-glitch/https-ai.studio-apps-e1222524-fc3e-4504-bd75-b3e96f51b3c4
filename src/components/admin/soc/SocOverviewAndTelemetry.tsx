import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Server,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import {
  SocOverviewPayload,
  formatLocalTimestamp,
  formatUptimeDuration,
  formatUtcTimestamp,
} from './socTypes';

interface Props {
  mode: 'overview' | 'realtime' | 'infrastructure';
  overview: SocOverviewPayload | null;
  onNavigateModule: (moduleId: 'threats' | 'alerts' | 'gps' | 'audit' | 'realtime') => void;
}

const SERVICE_LABELS: Record<string, string> = {
  app: 'Application BKO-Livraison (Express / API)',
  supabase_db: 'Base PostgreSQL Supabase',
  supabase_auth: 'Authentification Supabase',
  maps: 'Cartographie Google Maps Platform',
  paydunya: 'Passerelle paiement PayDunya',
  zomloa: 'Passerelle SMS Zomloa',
};

function serviceStatusMeta(status?: string): {
  label: string;
  textClass: string;
  dotClass: string;
} {
  switch (status) {
    case 'UP':
      return {
        label: 'OPÉRATIONNEL',
        textClass: 'text-emerald-400',
        dotClass: 'bg-emerald-400',
      };
    case 'DEGRADED':
      return {
        label: 'DÉGRADÉ',
        textClass: 'text-amber-400',
        dotClass: 'bg-amber-400',
      };
    case 'DOWN':
      return {
        label: 'INDISPONIBLE',
        textClass: 'text-rose-400',
        dotClass: 'bg-rose-400',
      };
    default:
      return {
        label: 'Données indisponibles',
        textClass: 'text-zinc-400',
        dotClass: 'bg-zinc-500',
      };
  }
}

export const SocOverviewAndTelemetry: React.FC<Props> = ({
  mode,
  overview,
  onNavigateModule,
}) => {
  if (!overview) {
    return (
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-2xl p-6 text-xs text-zinc-400">
        Données indisponibles — Impossible de charger la télémétrie SOC pour le moment.
      </div>
    );
  }

  const { kpis, telemetry, services, uptimeHistory, unavailableSources } = overview;

  if (mode === 'overview') {
    const statCards = [
      {
        label: 'Disponibilité réelle',
        value: `${overview.availabilityPercent.toFixed(2)} %`,
        sub: `${uptimeHistory.filter((u) => u.service_name === 'app').length} sondes observées`,
        tone: overview.availabilityPercent >= 99 ? 'text-emerald-400' : 'text-amber-400',
      },
      {
        label: 'Requêtes API observées',
        value: telemetry.totalHttpRequests.toLocaleString('fr-FR'),
        sub: `Latence P50 ${telemetry.p50LatencyMs !== null ? `${telemetry.p50LatencyMs} ms` : 'Données indisponibles'}`,
        tone: 'text-sky-400',
      },
      {
        label: 'Utilisateurs totaux',
        value: kpis.totalUsers.toLocaleString('fr-FR'),
        sub: 'Clients + Livreurs + Staff',
        tone: 'text-white',
      },
      {
        label: 'Livreurs actifs / en mission',
        value: `${kpis.activeCouriers} / ${kpis.couriersInDelivery}`,
        sub: `${kpis.couriersSuspended} suspendu(s)`,
        tone: 'text-emerald-400',
      },
      {
        label: 'Commandes (Attente / En cours / Livrées)',
        value: `${kpis.ordersPending} · ${kpis.ordersInProgress} · ${kpis.ordersCompleted}`,
        sub: `${kpis.ordersCancelled} annulée(s)`,
        tone: 'text-white',
      },
      {
        label: 'Paiements (Réussis / Échoués)',
        value: `${kpis.paymentsSucceeded} / ${kpis.paymentsFailed}`,
        sub: `${overview.paymentEvents.length} événements IPN enregistrés`,
        tone: kpis.paymentsFailed > 0 ? 'text-amber-400' : 'text-emerald-400',
      },
      {
        label: 'Erreurs techniques 5xx',
        value: String(kpis.technicalErrors5xx),
        sub: `${telemetry.totalHttp4xx} réponses 4xx observées`,
        tone: kpis.technicalErrors5xx > 0 ? 'text-rose-400' : 'text-emerald-400',
      },
      {
        label: 'Incidents / Alertes actives',
        value: `${kpis.securityIncidentsTotal} / ${kpis.unresolvedAlerts}`,
        sub: `${telemetry.totalAuthFailures} échec(s) auth · ${telemetry.totalUnauthorizedAdmin} accès refusé(s)`,
        tone: kpis.unresolvedAlerts > 0 ? 'text-orange-400' : 'text-emerald-400',
        onClick: () => onNavigateModule(kpis.unresolvedAlerts > 0 ? 'alerts' : 'threats'),
      },
    ];

    const appTimeline = uptimeHistory
      .filter((u) => u.service_name === 'app')
      .slice(0, 32)
      .reverse();

    return (
      <div className="space-y-4">
        {/* KPI Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {statCards.map((card) => (
            <div
              key={card.label}
              onClick={card.onClick}
              className={`bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 flex flex-col justify-between gap-2 ${
                card.onClick ? 'cursor-pointer hover:border-zinc-700 transition' : ''
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {card.label}
              </span>
              <span className={`text-xl font-black font-mono tabular-nums ${card.tone}`}>
                {card.value}
              </span>
              <span className="text-[11px] text-zinc-400 truncate">{card.sub}</span>
            </div>
          ))}
        </div>

        {/* Last Admin Activity & Service Matrix */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
                <Activity className="w-4 h-4 text-sky-400" />
                État de connexion aux services
              </h3>
              <span className="text-[11px] font-mono text-zinc-400">
                Sonde : {formatUtcTimestamp(overview.lastWatchdogAtUtc)}
              </span>
            </div>

            <div className="divide-y divide-zinc-800/80">
              {Object.keys(SERVICE_LABELS).map((serviceKey) => {
                const check = services[serviceKey];
                const meta = serviceStatusMeta(check?.status);
                return (
                  <div
                    key={serviceKey}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`} />
                        <span className="text-xs font-bold text-white">
                          {SERVICE_LABELS[serviceKey]}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 pl-4 truncate">
                        {check?.details || 'Données indisponibles'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 pl-4 sm:pl-0 shrink-0">
                      <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                        {check?.latency_ms !== null && check?.latency_ms !== undefined
                          ? `${check.latency_ms} ms`
                          : '—'}
                      </span>
                      <span className={`text-[11px] font-mono font-bold ${meta.textClass}`}>
                        {meta.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            {/* Last Admin Activity */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                  Dernière activité administrateur
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigateModule('audit')}
                  className="text-[11px] font-bold text-sky-400 hover:text-sky-300"
                >
                  Journal complet →
                </button>
              </div>
              {kpis.lastAdminActivity ? (
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-orange-400">
                      {kpis.lastAdminActivity.action_type}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                      {formatLocalTimestamp(kpis.lastAdminActivity.occurred_at_utc)}
                    </span>
                  </div>
                  <p className="text-zinc-300 text-[11px]">
                    Acteur : <span className="font-semibold text-white">{kpis.lastAdminActivity.actor_label}</span>
                  </p>
                  <p className="text-zinc-400 text-[11px] font-mono truncate">
                    Corrélation : {kpis.lastAdminActivity.correlation_id}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-zinc-400">
                  Aucune action administrateur enregistrée depuis le démarrage du serveur.
                </p>
              )}
            </div>

            {/* Uptime Bar */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                  Historique de disponibilité
                </h3>
                <span className="text-[11px] font-mono font-bold text-emerald-400 tabular-nums">
                  {overview.availabilityPercent.toFixed(2)} %
                </span>
              </div>
              {appTimeline.length === 0 ? (
                <p className="text-[11px] text-zinc-400">Données indisponibles</p>
              ) : (
                <div className="flex items-center gap-1 h-7">
                  {appTimeline.map((chk) => (
                    <div
                      key={chk.id}
                      title={`${formatUtcTimestamp(chk.checked_at_utc)} — ${chk.status}`}
                      className={`flex-1 h-full rounded-xs ${
                        chk.status === 'UP'
                          ? 'bg-emerald-500/80'
                          : chk.status === 'DEGRADED'
                          ? 'bg-amber-500/80'
                          : 'bg-rose-500/80'
                      }`}
                    />
                  ))}
                </div>
              )}
              <p className="text-[11px] text-zinc-400">
                Uptime processus actuel :{' '}
                <span className="font-mono text-zinc-200">
                  {formatUptimeDuration(telemetry.uptimeSeconds)}
                </span>
              </p>
            </div>

            {/* Unavailable Sources Notice */}
            <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-1.5">
                <WifiOff className="w-3.5 h-3.5 text-zinc-400" />
                Sources non configurées / indisponibles
              </h3>
              {unavailableSources.length === 0 ? (
                <p className="text-[11px] text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Toutes les sources configurées répondent normalement.
                </p>
              ) : (
                <ul className="space-y-1 text-[11px] text-zinc-400">
                  {unavailableSources.map((src) => (
                    <li key={src} className="flex items-start gap-1.5">
                      <span className="text-amber-400">•</span>
                      <span>{src} — Données indisponibles</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'realtime') {
    const buckets = telemetry.latencyBuckets;
    const maxReq = Math.max(1, ...buckets.map((b) => b.requests));
    const maxLatency = Math.max(50, ...buckets.map((b) => b.avg_latency_ms));

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Total requêtes</span>
            <p className="text-lg font-black font-mono tabular-nums text-white mt-1">
              {telemetry.totalHttpRequests.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Latence P50</span>
            <p className="text-lg font-mono font-black tabular-nums text-sky-400 mt-1">
              {telemetry.p50LatencyMs !== null ? `${telemetry.p50LatencyMs} ms` : 'Données indisponibles'}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Latence P95</span>
            <p className="text-lg font-mono font-black tabular-nums text-amber-400 mt-1">
              {telemetry.p95LatencyMs !== null ? `${telemetry.p95LatencyMs} ms` : 'Données indisponibles'}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Erreurs 4xx / 5xx</span>
            <p className="text-lg font-mono font-black tabular-nums text-rose-400 mt-1">
              {telemetry.totalHttp4xx} / {telemetry.totalHttp5xx}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5 col-span-2 lg:col-span-1">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Échecs auth / 403</span>
            <p className="text-lg font-mono font-black tabular-nums text-orange-400 mt-1">
              {telemetry.totalAuthFailures} / {telemetry.totalUnauthorizedAdmin}
            </p>
          </div>
        </div>

        {/* SVG Bar/Latency Chart */}
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
              Trafic API &amp; latence par minute (UTC)
            </h3>
            <div className="flex items-center gap-4 text-[11px] text-zinc-400">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-500" /> Requêtes
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" /> Erreurs 5xx
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> Latence moy. (ms)
              </span>
            </div>
          </div>

          {buckets.length === 0 ? (
            <div className="h-36 flex items-center justify-center text-xs text-zinc-400 border border-dashed border-zinc-800 rounded-lg">
              En attente de trafic API observé sur la fenêtre courante.
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <svg viewBox="0 0 720 170" className="w-full min-w-[480px] h-40">
                <line x1="30" y1="135" x2="705" y2="135" stroke="#27272a" strokeWidth="1" />
                <line x1="30" y1="20" x2="705" y2="20" stroke="#27272a" strokeDasharray="3 3" strokeWidth="1" />
                {buckets.map((b, idx) => {
                  const slotW = 660 / Math.max(1, buckets.length);
                  const barW = Math.min(24, Math.max(8, slotW * 0.6));
                  const x = 35 + idx * slotW;
                  const h = Math.max(4, Math.round((b.requests / maxReq) * 105));
                  const errH = Math.round((b.errors_5xx / maxReq) * 105);
                  return (
                    <g key={b.minute_utc}>
                      <rect
                        x={x}
                        y={135 - h}
                        width={barW}
                        height={h}
                        rx="2"
                        fill="#0284c7"
                        opacity="0.85"
                      >
                        <title>{`${b.minute_utc} UTC: ${b.requests} req, ${b.avg_latency_ms} ms`}</title>
                      </rect>
                      {errH > 0 && (
                        <rect
                          x={x}
                          y={135 - errH}
                          width={barW}
                          height={errH}
                          rx="2"
                          fill="#f43f5e"
                        />
                      )}
                      {idx % Math.max(1, Math.ceil(buckets.length / 6)) === 0 && (
                        <text
                          x={x}
                          y="153"
                          fill="#71717a"
                          fontSize="10"
                          fontFamily="monospace"
                        >
                          {b.minute_utc.slice(11)}
                        </text>
                      )}
                    </g>
                  );
                })}
                {buckets.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth="2"
                    points={buckets
                      .map((b, idx) => {
                        const slotW = 660 / Math.max(1, buckets.length);
                        const barW = Math.min(24, Math.max(8, slotW * 0.6));
                        const x = 35 + idx * slotW + barW / 2;
                        const y = 135 - Math.round((b.avg_latency_ms / maxLatency) * 100);
                        return `${x},${y}`;
                      })
                      .join(' ')}
                  />
                )}
              </svg>
            </div>
          )}
        </div>

        {/* Live HTTP Request Stream */}
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
              Flux HTTP temps réel ({telemetry.recentHttpEvents.length})
            </h3>
            <span className="text-[11px] font-mono text-zinc-400">IP masquées automatiquement</span>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-[11px] uppercase text-zinc-400 border-b border-zinc-800 sticky top-0">
                <tr>
                  <th className="px-3 py-2.5">Horodatage UTC</th>
                  <th className="px-3 py-2.5">Méthode</th>
                  <th className="px-3 py-2.5">Route</th>
                  <th className="px-3 py-2.5">Code</th>
                  <th className="px-3 py-2.5">Latence</th>
                  <th className="px-3 py-2.5">Rôle</th>
                  <th className="px-3 py-2.5">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 font-mono text-[11px]">
                {telemetry.recentHttpEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-zinc-800/40">
                    <td className="px-3 py-2 text-zinc-400 whitespace-nowrap tabular-nums">
                      {ev.at_utc.slice(11, 19)}
                    </td>
                    <td className="px-3 py-2 font-bold text-sky-400">{ev.method}</td>
                    <td className="px-3 py-2 text-zinc-200 max-w-[260px] truncate">{ev.path}</td>
                    <td
                      className={`px-3 py-2 font-bold tabular-nums ${
                        ev.status_code >= 500
                          ? 'text-rose-400'
                          : ev.status_code >= 400
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {ev.status_code}
                    </td>
                    <td className="px-3 py-2 text-zinc-300 tabular-nums">{ev.latency_ms} ms</td>
                    <td className="px-3 py-2 text-zinc-300">{ev.actor_role}</td>
                    <td className="px-3 py-2 text-zinc-400">{ev.ip_masked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // mode === 'infrastructure'
  const env = telemetry.runtimeEnvironment;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-2 border-b border-zinc-800 pb-2.5">
            <Server className="w-4 h-4 text-sky-400" />
            Environnement d&apos;exécution détecté
          </h3>
          <dl className="grid grid-cols-2 gap-y-2.5 text-xs">
            <dt className="text-zinc-400">Plateforme hébergement</dt>
            <dd className="font-mono font-bold text-white text-right">{env.hostingPlatform}</dd>

            <dt className="text-zinc-400">Service Cloud Run (K_SERVICE)</dt>
            <dd className="font-mono text-zinc-200 text-right truncate">
              {env.cloudRunService || 'Données indisponibles'}
            </dd>

            <dt className="text-zinc-400">Révision (K_REVISION)</dt>
            <dd className="font-mono text-zinc-200 text-right truncate">
              {env.cloudRunRevision || 'Données indisponibles'}
            </dd>

            <dt className="text-zinc-400">Version Node.js / OS</dt>
            <dd className="font-mono text-zinc-200 text-right">
              {env.nodeVersion} · {env.platform}
            </dd>

            <dt className="text-zinc-400">Démarrage instance (UTC)</dt>
            <dd className="font-mono text-zinc-200 text-right">
              {formatUtcTimestamp(telemetry.startedAtUtc)}
            </dd>

            <dt className="text-zinc-400">Disponibilité continue</dt>
            <dd className="font-mono font-bold text-emerald-400 text-right">
              {formatUptimeDuration(telemetry.uptimeSeconds)}
            </dd>
          </dl>
        </div>

        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-2 border-b border-zinc-800 pb-2.5">
            <Cpu className="w-4 h-4 text-orange-400" />
            Mémoire serveur &amp; Stockage SOC
          </h3>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
              <span className="text-[11px] text-zinc-400 block">RSS Process</span>
              <span className="text-base font-black font-mono text-white tabular-nums">
                {telemetry.memoryUsageMb.rss} Mo
              </span>
            </div>
            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
              <span className="text-[11px] text-zinc-400 block">Heap Utilisé</span>
              <span className="text-base font-black font-mono text-sky-400 tabular-nums">
                {telemetry.memoryUsageMb.heapUsed} Mo
              </span>
            </div>
            <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
              <span className="text-[11px] text-zinc-400 block">Heap Alloué</span>
              <span className="text-base font-black font-mono text-zinc-300 tabular-nums">
                {telemetry.memoryUsageMb.heapTotal} Mo
              </span>
            </div>
          </div>

          <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-zinc-300 font-semibold flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-emerald-400" />
                Persistance Supabase SOC (Migration #14)
              </span>
              <span
                className={`font-mono font-bold text-[11px] ${
                  overview.supabaseSocTablesReady ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {overview.supabaseSocTablesReady ? 'ACTIVE' : 'EN ATTENTE DE MIGRATION SQL'}
              </span>
            </div>
            {!overview.supabaseSocTablesReady && (
              <p className="text-[11px] text-zinc-400">
                Exécutez <span className="font-mono text-zinc-200">database/14_soc_cybersecurity_center.sql</span>{' '}
                dans Supabase SQL Editor pour persister durablement les incidents, alertes et journaux SHA-256.
              </p>
            )}
          </div>

          <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 flex items-start gap-2 text-[11px] text-zinc-400">
            <ShieldAlert className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              Journalisation structurée Google Cloud Logging active via stdout JSON (<span className="font-mono text-zinc-200">bko-soc-http</span>). Les quotas externes Cloud Monitoring API restent marqués{' '}
              <span className="text-zinc-200 font-semibold">Données indisponibles</span> sans API Billing/Monitoring dédiée.
            </span>
          </div>
        </div>
      </div>

      {kpis.technicalErrors5xx > 0 && (
        <div className="bg-rose-950/30 border border-rose-500/40 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              {kpis.technicalErrors5xx} erreur(s) HTTP 5xx détectée(s) sur cette instance. Consultez le flux temps réel pour le détail des routes.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateModule('realtime')}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 font-bold text-rose-100 shrink-0"
          >
            Voir flux HTTP
          </button>
        </div>
      )}
    </div>
  );
};
