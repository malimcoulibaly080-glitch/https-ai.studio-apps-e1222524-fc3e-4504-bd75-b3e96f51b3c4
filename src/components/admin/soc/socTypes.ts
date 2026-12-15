import type {
  CourierGpsDiagnostic,
  OrderIntegrityAnomaly,
  SocAlert,
  SocAuditTrailEntry,
  SocHttpEvent,
  SocIncident,
  SocLatencyBucket,
  SocMonitoringConfig,
  SocSecurityReport,
  SocSeverity,
  SocUptimeCheck,
} from '../../../lib/socEngine';

export interface SocOverviewPayload {
  success: boolean;
  checkedAtUtc: string;
  lastWatchdogAtUtc: string | null;
  supabaseSocTablesReady: boolean;
  availabilityPercent: number;
  services: Record<string, SocUptimeCheck | null>;
  uptimeHistory: SocUptimeCheck[];
  kpis: {
    totalUsers: number;
    activeCouriers: number;
    couriersInDelivery: number;
    couriersSuspended: number;
    ordersPending: number;
    ordersInProgress: number;
    ordersCompleted: number;
    ordersCancelled: number;
    paymentsSucceeded: number;
    paymentsFailed: number;
    technicalErrors5xx: number;
    securityIncidentsTotal: number;
    unresolvedAlerts: number;
    lastAdminActivity: SocAuditTrailEntry | null;
  };
  telemetry: {
    startedAtUtc: string;
    uptimeSeconds: number;
    totalHttpRequests: number;
    totalHttp4xx: number;
    totalHttp5xx: number;
    totalAuthFailures: number;
    totalUnauthorizedAdmin: number;
    p50LatencyMs: number | null;
    p95LatencyMs: number | null;
    recentHttpEvents: SocHttpEvent[];
    latencyBuckets: SocLatencyBucket[];
    memoryUsageMb: {
      rss: number;
      heapUsed: number;
      heapTotal: number;
    };
    runtimeEnvironment: {
      nodeVersion: string;
      platform: string;
      hostingPlatform: string;
      cloudRunService: string | null;
      cloudRunRevision: string | null;
      cloudRunConfig: string | null;
    };
  };
  gpsDiagnostics: CourierGpsDiagnostic[];
  orderAnomalies: OrderIntegrityAnomaly[];
  paymentEvents: Array<{
    id?: string;
    payment_id?: string;
    order_id?: string;
    provider?: string;
    event_type?: string;
    created_at?: string;
  }>;
  smsMetrics: {
    dispatchLogsCount: number;
    deliveryEventsCount: number;
  };
  unavailableSources: string[];
}

export interface SocAuditVerifyPayload {
  success: boolean;
  verification: {
    intact: boolean;
    checkedCount: number;
    brokenAtSeqId: number | null;
    reason?: string;
    lastHash: string;
    oldestSeqId: number | null;
    newestSeqId: number | null;
  };
  entries: SocAuditTrailEntry[];
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Données indisponibles';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Données indisponibles';
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function formatLocalTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Données indisponibles';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Données indisponibles';
  return d.toLocaleString('fr-FR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatUptimeDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'Données indisponibles';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}j ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

export function severityBadgeClass(sev: SocSeverity): string {
  switch (sev) {
    case 'CRITICAL':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    case 'HIGH':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/40';
    case 'MEDIUM':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'LOW':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
    default:
      return 'bg-zinc-800 text-zinc-300 border-zinc-700';
  }
}

export type {
  SocAlert,
  SocAuditTrailEntry,
  SocIncident,
  SocMonitoringConfig,
  SocSecurityReport,
};
