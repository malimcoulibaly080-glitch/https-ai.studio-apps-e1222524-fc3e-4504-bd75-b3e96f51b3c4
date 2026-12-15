export type SocSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type SocIncidentStatus =
  | 'NEW'
  | 'INVESTIGATING'
  | 'CONTAINED'
  | 'RESOLVED'
  | 'FALSE_POSITIVE';

export type SocAlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export type SocServiceStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNCONFIGURED';

export type SocModuleId =
  | 'overview'
  | 'realtime'
  | 'threats'
  | 'users'
  | 'couriers'
  | 'orders'
  | 'payments'
  | 'gps'
  | 'infrastructure'
  | 'audit'
  | 'alerts'
  | 'reports'
  | 'config';

export interface SocInterventionEntry {
  at_utc: string;
  actor_label: string;
  from_status: SocIncidentStatus;
  to_status: SocIncidentStatus;
  note: string;
}

export interface SocIncident {
  id: string;
  incident_code: string;
  created_at_utc: string;
  updated_at_utc: string;
  category: string;
  severity: SocSeverity;
  source: string;
  affected_user_id?: string | null;
  affected_actor_label?: string | null;
  title: string;
  description: string;
  status: SocIncidentStatus;
  recommended_action: string;
  fingerprint: string;
  occurrence_count: number;
  intervention_history: SocInterventionEntry[];
}

export interface SocAlert {
  id: string;
  alert_code: string;
  created_at_utc: string;
  last_triggered_at_utc: string;
  priority: SocSeverity;
  source: string;
  title: string;
  description: string;
  status: SocAlertStatus;
  recommended_action: string;
  dedupe_key: string;
  incident_id?: string | null;
  history: Array<{
    at_utc: string;
    actor_label: string;
    action: string;
    note?: string;
  }>;
}

export interface SocAuditTrailEntry {
  seq_id: number;
  event_id: string;
  occurred_at_utc: string;
  actor_id?: string | null;
  actor_role: string;
  actor_label: string;
  action_type: string;
  resource_type: string;
  resource_id?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
  correlation_id: string;
  metadata: Record<string, string | number | boolean | null>;
  prev_hash: string;
  entry_hash: string;
}

export interface SocUptimeCheck {
  id: string;
  checked_at_utc: string;
  service_name: 'app' | 'supabase_db' | 'supabase_auth' | 'maps' | 'paydunya' | 'zomloa';
  status: SocServiceStatus;
  latency_ms: number | null;
  details: string;
}

export interface SocMonitoringConfig {
  max_failed_logins_window: number;
  gps_stale_threshold_seconds: number;
  http_5xx_alert_threshold: number;
  audit_retention_days: number;
  telemetry_retention_days: number;
  auto_refresh_seconds: number;
  updated_at_utc: string;
  updated_by?: string;
}

export interface SocHttpEvent {
  id: string;
  at_utc: string;
  method: string;
  path: string;
  status_code: number;
  latency_ms: number;
  actor_role: string;
  correlation_id: string;
  ip_masked: string;
}

export interface SocLatencyBucket {
  minute_utc: string;
  requests: number;
  errors_4xx: number;
  errors_5xx: number;
  avg_latency_ms: number;
}

export interface SocSecurityReport {
  period: 'daily' | 'weekly' | 'monthly';
  generated_at_utc: string;
  window_start_utc: string;
  window_end_utc: string;
  availability_percent: number | null;
  observed_metrics: {
    total_http_requests: number;
    p50_latency_ms: number | null;
    p95_latency_ms: number | null;
    http_4xx_count: number;
    http_5xx_count: number;
    failed_auth_attempts: number;
    unauthorized_admin_attempts: number;
    incidents_total: number;
    incidents_unresolved: number;
    alerts_open: number;
    admin_actions_count: number;
    payment_failed_count: number;
    payment_verified_count: number;
    gps_active_couriers: number;
    gps_stale_couriers: number;
  };
  unavailable_sources: string[];
  incidents_by_severity: Record<SocSeverity, number>;
  top_corrective_actions: string[];
}

export const SOC_MODULES: Array<{ id: SocModuleId; number: string; label: string }> = [
  { id: 'overview', number: '01', label: 'Vue générale SOC' },
  { id: 'realtime', number: '02', label: 'Monitoring temps réel' },
  { id: 'threats', number: '03', label: 'Centre des menaces' },
  { id: 'users', number: '04', label: 'Activité utilisateurs' },
  { id: 'couriers', number: '05', label: 'Surveillance livreurs' },
  { id: 'orders', number: '06', label: 'Surveillance commandes' },
  { id: 'payments', number: '07', label: 'Surveillance paiements' },
  { id: 'gps', number: '08', label: 'Surveillance GPS' },
  { id: 'infrastructure', number: '09', label: 'Infrastructure & serveurs' },
  { id: 'audit', number: '10', label: 'Journaux d’audit' },
  { id: 'alerts', number: '11', label: 'Alertes & notifications' },
  { id: 'reports', number: '12', label: 'Rapports de sécurité' },
  { id: 'config', number: '13', label: 'Configuration' },
];

export const DEFAULT_SOC_CONFIG: SocMonitoringConfig = {
  max_failed_logins_window: 5,
  gps_stale_threshold_seconds: 180,
  http_5xx_alert_threshold: 5,
  audit_retention_days: 90,
  telemetry_retention_days: 30,
  auto_refresh_seconds: 30,
  updated_at_utc: new Date().toISOString(),
  updated_by: 'system',
};

const SENSITIVE_KEY_PATTERN =
  /(password|passcode|otp|token|secret|authorization|cookie|card|cvv|pin|signature|private_key|master_key|service_role|api_key)/i;

export function redactSensitiveString(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/sb_secret_[A-Za-z0-9_-]+/gi, '[REDACTED_SECRET]')
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/(otp|code|pin)\s*[:=]\s*["']?\d{4,8}["']?/gi, '$1=[REDACTED]');
}

export function sanitizeSocMetadata(
  input: Record<string, unknown> | undefined | null
): Record<string, string | number | boolean | null> {
  if (!input || typeof input !== 'object') return {};
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(input)) {
    const safeKey = String(key).slice(0, 64);
    if (SENSITIVE_KEY_PATTERN.test(safeKey)) {
      clean[safeKey] = '[REDACTED]';
      continue;
    }
    if (value === null || value === undefined) {
      clean[safeKey] = null;
    } else if (typeof value === 'boolean' || typeof value === 'number') {
      clean[safeKey] = Number.isFinite(value) || typeof value === 'boolean' ? value : null;
    } else if (typeof value === 'string') {
      clean[safeKey] = redactSensitiveString(value).slice(0, 320);
    } else {
      try {
        clean[safeKey] = redactSensitiveString(JSON.stringify(value)).slice(0, 320);
      } catch {
        clean[safeKey] = '[UNSERIALIZABLE]';
      }
    }
  }
  return clean;
}

export function maskIpAddress(ip: string | undefined | null): string {
  const clean = String(ip || '').trim();
  if (!clean) return 'inconnu';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}::xxxx`;
  }
  return 'masqué';
}

export function isValidSocIncidentTransition(
  current: SocIncidentStatus,
  next: SocIncidentStatus
): boolean {
  const allowed: Record<SocIncidentStatus, SocIncidentStatus[]> = {
    NEW: ['INVESTIGATING', 'CONTAINED', 'RESOLVED', 'FALSE_POSITIVE'],
    INVESTIGATING: ['CONTAINED', 'RESOLVED', 'FALSE_POSITIVE', 'NEW'],
    CONTAINED: ['RESOLVED', 'INVESTIGATING', 'FALSE_POSITIVE'],
    RESOLVED: ['INVESTIGATING'],
    FALSE_POSITIVE: ['INVESTIGATING'],
  };
  return current === next || allowed[current].includes(next);
}

export function classifyAuthFailureBurst(
  failuresInWindow: number,
  threshold = 5
): SocSeverity | null {
  const effectiveThreshold = Math.max(2, threshold);
  if (failuresInWindow < effectiveThreshold) return null;
  if (failuresInWindow >= effectiveThreshold * 4) return 'CRITICAL';
  if (failuresInWindow >= effectiveThreshold * 2) return 'HIGH';
  return 'MEDIUM';
}

export function calculatePercentile(values: number[], percentile: number): number | null {
  const finite = values.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const clamped = Math.min(100, Math.max(0, percentile));
  const idx = Math.ceil((clamped / 100) * finite.length) - 1;
  return Math.round(finite[Math.max(0, Math.min(finite.length - 1, idx))]);
}

export interface OrderIntegrityAnomaly {
  order_id: string;
  tracking_number: string;
  issue: string;
  severity: SocSeverity;
}

export function detectOrderAssignmentAnomalies(
  orders: Array<{
    id: string;
    tracking_number?: string;
    status: string;
    courier_id?: string | null;
    courier_name?: string | null;
  }>,
  couriers: Array<{
    id: string;
    status: string;
    is_active?: boolean;
    full_name?: string;
  }>
): OrderIntegrityAnomaly[] {
  const courierMap = new Map(couriers.map((c) => [c.id, c]));
  const anomalies: OrderIntegrityAnomaly[] = [];
  const activeCourierStatuses = new Set([
    'livreur_affecte',
    'recuperation_effectuee',
    'en_livraison',
  ]);

  for (const order of orders) {
    const tracking = order.tracking_number || order.id;
    if (activeCourierStatuses.has(order.status) && !order.courier_id) {
      anomalies.push({
        order_id: order.id,
        tracking_number: tracking,
        issue: `Commande au statut "${order.status}" sans identifiant livreur assigné.`,
        severity: 'HIGH',
      });
      continue;
    }

    if (order.courier_id && activeCourierStatuses.has(order.status)) {
      const assigned = courierMap.get(order.courier_id);
      if (assigned && (assigned.status !== 'approuve' || assigned.is_active === false)) {
        anomalies.push({
          order_id: order.id,
          tracking_number: tracking,
          issue: `Commande active attribuée à un livreur non actif (${assigned.status}).`,
          severity: 'HIGH',
        });
      }
    }
  }

  return anomalies;
}

export interface CourierGpsDiagnostic {
  courier_id: string;
  full_name: string;
  is_online: boolean;
  has_active_delivery: boolean;
  last_recorded_at: string | null;
  age_seconds: number | null;
  sync_state: 'LIVE' | 'STALE' | 'MISSING' | 'OFFLINE';
  lat: number | null;
  lng: number | null;
}

export function evaluateCourierGpsHealth(
  couriers: Array<{
    id: string;
    full_name: string;
    status: string;
    is_online?: boolean;
    current_lat?: number;
    current_lng?: number;
    last_location_at?: string;
  }>,
  liveLocationsByCourierId: Record<
    string,
    {
      lat: number;
      lng: number;
      recordedAt?: string;
      updated_at?: string;
    }
  >,
  orders: Array<{ courier_id?: string | null; status: string }>,
  staleThresholdSeconds = 180,
  nowMs = Date.now()
): CourierGpsDiagnostic[] {
  const activeStatuses = new Set([
    'livreur_affecte',
    'recuperation_effectuee',
    'en_livraison',
  ]);
  const couriersOnDelivery = new Set(
    orders
      .filter((o) => o.courier_id && activeStatuses.has(o.status))
      .map((o) => String(o.courier_id))
  );

  return couriers
    .filter((c) => c.status === 'approuve')
    .map((c) => {
      const live = liveLocationsByCourierId[c.id];
      const hasCoords =
        (live && Number.isFinite(live.lat) && Number.isFinite(live.lng)) ||
        (Number.isFinite(c.current_lat) && Number.isFinite(c.current_lng));
      const tsRaw = live?.updated_at || live?.recordedAt || c.last_location_at || null;
      const tsMs = tsRaw ? Date.parse(tsRaw) : NaN;
      const ageSeconds = Number.isFinite(tsMs) ? Math.max(0, Math.round((nowMs - tsMs) / 1000)) : null;
      const isOnline = Boolean(c.is_online);
      const hasActiveDelivery = couriersOnDelivery.has(c.id);

      let syncState: CourierGpsDiagnostic['sync_state'] = 'OFFLINE';
      if (isOnline || hasActiveDelivery) {
        if (!hasCoords || ageSeconds === null) {
          syncState = 'MISSING';
        } else if (ageSeconds > staleThresholdSeconds) {
          syncState = 'STALE';
        } else {
          syncState = 'LIVE';
        }
      } else if (hasCoords && ageSeconds !== null && ageSeconds <= staleThresholdSeconds) {
        syncState = 'LIVE';
      }

      return {
        courier_id: c.id,
        full_name: c.full_name,
        is_online: isOnline,
        has_active_delivery: hasActiveDelivery,
        last_recorded_at: tsRaw,
        age_seconds: ageSeconds,
        sync_state: syncState,
        lat: live?.lat ?? (Number.isFinite(c.current_lat) ? Number(c.current_lat) : null),
        lng: live?.lng ?? (Number.isFinite(c.current_lng) ? Number(c.current_lng) : null),
      };
    });
}

export function buildCanonicalAuditPayload(
  entry: Omit<SocAuditTrailEntry, 'entry_hash'>
): string {
  return JSON.stringify({
    seq_id: entry.seq_id,
    event_id: entry.event_id,
    occurred_at_utc: entry.occurred_at_utc,
    actor_id: entry.actor_id || null,
    actor_role: entry.actor_role,
    actor_label: entry.actor_label,
    action_type: entry.action_type,
    resource_type: entry.resource_type,
    resource_id: entry.resource_id || null,
    outcome: entry.outcome,
    correlation_id: entry.correlation_id,
    metadata: entry.metadata,
    prev_hash: entry.prev_hash,
  });
}

export function verifyHashChainEntries(
  entries: SocAuditTrailEntry[],
  computeSha256Hex: (payload: string) => string
): {
  intact: boolean;
  checkedCount: number;
  brokenAtSeqId: number | null;
  reason?: string;
} {
  if (entries.length === 0) {
    return { intact: true, checkedCount: 0, brokenAtSeqId: null };
  }

  const ordered = [...entries].sort((a, b) => a.seq_id - b.seq_id);
  for (let i = 0; i < ordered.length; i += 1) {
    const curr = ordered[i];
    if (i > 0) {
      const prev = ordered[i - 1];
      if (curr.prev_hash !== prev.entry_hash) {
        return {
          intact: false,
          checkedCount: i + 1,
          brokenAtSeqId: curr.seq_id,
          reason: `Rupture de chaînage prev_hash détectée à l'entrée #${curr.seq_id}.`,
        };
      }
    }
    const { entry_hash: _ignored, ...withoutHash } = curr;
    const expected = computeSha256Hex(buildCanonicalAuditPayload(withoutHash));
    if (expected !== curr.entry_hash) {
      return {
        intact: false,
        checkedCount: i + 1,
        brokenAtSeqId: curr.seq_id,
        reason: `Empreinte SHA-256 invalide détectée à l'entrée #${curr.seq_id}.`,
      };
    }
  }

  return { intact: true, checkedCount: ordered.length, brokenAtSeqId: null };
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? 'Données indisponibles' : String(val);
  if (/[",\n;]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildSocReportCsv(report: SocSecurityReport): string {
  const rows: Array<[string, string | number | null]> = [
    ['Rapport', `BKO-Livraison SOC (${report.period.toUpperCase()})`],
    ['Généré le (UTC)', report.generated_at_utc],
    ['Fenêtre début (UTC)', report.window_start_utc],
    ['Fenêtre fin (UTC)', report.window_end_utc],
    ['Disponibilité observée (%)', report.availability_percent],
    ['Requêtes HTTP observées', report.observed_metrics.total_http_requests],
    ['Latence médiane P50 (ms)', report.observed_metrics.p50_latency_ms],
    ['Latence P95 (ms)', report.observed_metrics.p95_latency_ms],
    ['Erreurs HTTP 4xx', report.observed_metrics.http_4xx_count],
    ['Erreurs HTTP 5xx', report.observed_metrics.http_5xx_count],
    ['Échecs authentification', report.observed_metrics.failed_auth_attempts],
    ['Tentatives accès admin non autorisées', report.observed_metrics.unauthorized_admin_attempts],
    ['Incidents totaux', report.observed_metrics.incidents_total],
    ['Incidents non résolus', report.observed_metrics.incidents_unresolved],
    ['Alertes ouvertes', report.observed_metrics.alerts_open],
    ['Actions administratives journalisées', report.observed_metrics.admin_actions_count],
    ['Paiements vérifiés', report.observed_metrics.payment_verified_count],
    ['Paiements en échec', report.observed_metrics.payment_failed_count],
    ['Livreurs GPS actifs', report.observed_metrics.gps_active_couriers],
    ['Livreurs GPS en retard/coupure', report.observed_metrics.gps_stale_couriers],
    ['Sources indisponibles', report.unavailable_sources.join(' | ') || 'Aucune'],
  ];

  return ['Indicateur,Valeur', ...rows.map(([k, v]) => `${escapeCsvCell(k)},${escapeCsvCell(v)}`)].join('\n');
}
