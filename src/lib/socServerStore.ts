import crypto from 'node:crypto';
import {
  DEFAULT_SOC_CONFIG,
  type SocAlert,
  type SocAlertStatus,
  type SocAuditTrailEntry,
  type SocHttpEvent,
  type SocIncident,
  type SocIncidentStatus,
  type SocLatencyBucket,
  type SocMonitoringConfig,
  type SocSecurityReport,
  type SocSeverity,
  type SocUptimeCheck,
  buildCanonicalAuditPayload,
  calculatePercentile,
  classifyAuthFailureBurst,
  isValidSocIncidentTransition,
  maskIpAddress,
  redactSensitiveString,
  sanitizeSocMetadata,
  verifyHashChainEntries,
} from './socEngine.ts';

const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';
const MAX_HTTP_EVENTS = 250;
const MAX_LATENCY_SAMPLES = 500;
const MAX_AUDIT_ENTRIES = 2000;
const MAX_INCIDENTS = 400;
const MAX_ALERTS = 300;
const MAX_UPTIME_CHECKS = 480;

export function sha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export class SocServerStore {
  public readonly startedAtUtc = new Date().toISOString();
  public readonly startedAtMs = Date.now();
  private config: SocMonitoringConfig = { ...DEFAULT_SOC_CONFIG };
  private seqCounter = 0;
  private incidentCounter = 0;
  private alertCounter = 0;
  private lastHash = GENESIS_HASH;

  private auditTrail: SocAuditTrailEntry[] = [];
  private incidents: SocIncident[] = [];
  private alerts: SocAlert[] = [];
  private uptimeChecks: SocUptimeCheck[] = [];
  private recentHttpEvents: SocHttpEvent[] = [];
  private latencySamplesMs: number[] = [];
  private minuteBuckets = new Map<
    string,
    { requests: number; errors_4xx: number; errors_5xx: number; latencySum: number }
  >();
  private authFailureBuckets = new Map<string, { timestamps: number[] }>();
  private serverErrorTimestamps: number[] = [];
  private totalHttpRequests = 0;
  private totalHttp4xx = 0;
  private totalHttp5xx = 0;
  private totalAuthFailures = 0;
  private totalUnauthorizedAdmin = 0;
  private lastWatchdogAtUtc: string | null = null;
  private supabaseSocTablesReady = false;

  public getConfig(): SocMonitoringConfig {
    return { ...this.config };
  }

  public updateConfig(
    patch: Partial<Omit<SocMonitoringConfig, 'updated_at_utc'>>,
    actorLabel: string
  ): SocMonitoringConfig {
    this.config = {
      ...this.config,
      ...(typeof patch.max_failed_logins_window === 'number'
        ? { max_failed_logins_window: Math.min(50, Math.max(2, Math.round(patch.max_failed_logins_window))) }
        : {}),
      ...(typeof patch.gps_stale_threshold_seconds === 'number'
        ? { gps_stale_threshold_seconds: Math.min(3600, Math.max(30, Math.round(patch.gps_stale_threshold_seconds))) }
        : {}),
      ...(typeof patch.http_5xx_alert_threshold === 'number'
        ? { http_5xx_alert_threshold: Math.min(100, Math.max(1, Math.round(patch.http_5xx_alert_threshold))) }
        : {}),
      ...(typeof patch.audit_retention_days === 'number'
        ? { audit_retention_days: Math.min(3650, Math.max(7, Math.round(patch.audit_retention_days))) }
        : {}),
      ...(typeof patch.telemetry_retention_days === 'number'
        ? { telemetry_retention_days: Math.min(365, Math.max(1, Math.round(patch.telemetry_retention_days))) }
        : {}),
      ...(typeof patch.auto_refresh_seconds === 'number'
        ? { auto_refresh_seconds: Math.min(300, Math.max(10, Math.round(patch.auto_refresh_seconds))) }
        : {}),
      updated_at_utc: new Date().toISOString(),
      updated_by: actorLabel,
    };
    return this.getConfig();
  }

  public setSupabaseSocTablesReady(ready: boolean): void {
    this.supabaseSocTablesReady = ready;
  }

  public isSupabaseSocTablesReady(): boolean {
    return this.supabaseSocTablesReady;
  }

  public setLastWatchdogAtUtc(iso: string): void {
    this.lastWatchdogAtUtc = iso;
  }

  public getLastWatchdogAtUtc(): string | null {
    return this.lastWatchdogAtUtc;
  }

  public appendAuditEntry(params: {
    actor_id?: string | null;
    actor_role: string;
    actor_label: string;
    action_type: string;
    resource_type: string;
    resource_id?: string | null;
    outcome: 'SUCCESS' | 'DENIED' | 'ERROR';
    correlation_id?: string;
    metadata?: Record<string, unknown>;
  }): SocAuditTrailEntry {
    this.seqCounter += 1;
    const base: Omit<SocAuditTrailEntry, 'entry_hash'> = {
      seq_id: this.seqCounter,
      event_id: crypto.randomUUID(),
      occurred_at_utc: new Date().toISOString(),
      actor_id: params.actor_id || null,
      actor_role: String(params.actor_role || 'anonymous').slice(0, 32),
      actor_label: redactSensitiveString(String(params.actor_label || 'system')).slice(0, 120),
      action_type: String(params.action_type || 'UNKNOWN').slice(0, 80),
      resource_type: String(params.resource_type || 'system').slice(0, 64),
      resource_id: params.resource_id ? String(params.resource_id).slice(0, 80) : null,
      outcome: params.outcome,
      correlation_id: params.correlation_id || crypto.randomUUID(),
      metadata: sanitizeSocMetadata(params.metadata),
      prev_hash: this.lastHash,
    };
    const entryHash = sha256Hex(buildCanonicalAuditPayload(base));
    const entry: SocAuditTrailEntry = {
      ...base,
      entry_hash: entryHash,
    };
    this.lastHash = entryHash;
    this.auditTrail.push(entry);
    if (this.auditTrail.length > MAX_AUDIT_ENTRIES) {
      this.auditTrail.shift();
    }
    return entry;
  }

  public getAuditTrail(limit = 200): SocAuditTrailEntry[] {
    return [...this.auditTrail].reverse().slice(0, Math.min(500, Math.max(1, limit)));
  }

  public verifyAuditIntegrity() {
    const res = verifyHashChainEntries(this.auditTrail, sha256Hex);
    return {
      ...res,
      lastHash: this.lastHash,
      oldestSeqId: this.auditTrail[0]?.seq_id ?? null,
      newestSeqId: this.auditTrail[this.auditTrail.length - 1]?.seq_id ?? null,
    };
  }

  public recordIncident(params: {
    category: string;
    severity: SocSeverity;
    source: string;
    title: string;
    description: string;
    recommended_action: string;
    fingerprint: string;
    affected_user_id?: string | null;
    affected_actor_label?: string | null;
    createAlert?: boolean;
  }): { incident: SocIncident; alert?: SocAlert; deduplicated: boolean } {
    const nowIso = new Date().toISOString();
    const cooldownMs = 10 * 60 * 1000;
    const existing = this.incidents.find(
      (inc) =>
        inc.fingerprint === params.fingerprint &&
        !['RESOLVED', 'FALSE_POSITIVE'].includes(inc.status) &&
        Date.now() - Date.parse(inc.updated_at_utc) < cooldownMs
    );

    if (existing) {
      existing.occurrence_count += 1;
      existing.updated_at_utc = nowIso;
      if (
        ['CRITICAL', 'HIGH'].includes(params.severity) &&
        existing.severity !== 'CRITICAL' &&
        params.severity === 'CRITICAL'
      ) {
        existing.severity = 'CRITICAL';
      }
      let alert: SocAlert | undefined;
      if (params.createAlert || ['HIGH', 'CRITICAL'].includes(existing.severity)) {
        alert = this.upsertAlert({
          priority: existing.severity,
          source: existing.source,
          title: existing.title,
          description: `${existing.description} (Occurrences : ${existing.occurrence_count})`,
          recommended_action: existing.recommended_action,
          dedupe_key: `inc:${existing.fingerprint}`,
          incident_id: existing.id,
        });
      }
      return { incident: existing, alert, deduplicated: true };
    }

    this.incidentCounter += 1;
    const code = `INC-${String(this.incidentCounter).padStart(4, '0')}`;
    const inc: SocIncident = {
      id: crypto.randomUUID(),
      incident_code: code,
      created_at_utc: nowIso,
      updated_at_utc: nowIso,
      category: String(params.category).slice(0, 64),
      severity: params.severity,
      source: String(params.source).slice(0, 80),
      affected_user_id: params.affected_user_id || null,
      affected_actor_label: params.affected_actor_label
        ? redactSensitiveString(params.affected_actor_label).slice(0, 120)
        : null,
      title: redactSensitiveString(params.title).slice(0, 160),
      description: redactSensitiveString(params.description).slice(0, 500),
      status: 'NEW',
      recommended_action: redactSensitiveString(params.recommended_action).slice(0, 300),
      fingerprint: String(params.fingerprint).slice(0, 120),
      occurrence_count: 1,
      intervention_history: [],
    };
    this.incidents.unshift(inc);
    if (this.incidents.length > MAX_INCIDENTS) {
      this.incidents.length = MAX_INCIDENTS;
    }

    let alert: SocAlert | undefined;
    if (params.createAlert || ['HIGH', 'CRITICAL'].includes(params.severity)) {
      alert = this.upsertAlert({
        priority: params.severity,
        source: inc.source,
        title: inc.title,
        description: inc.description,
        recommended_action: inc.recommended_action,
        dedupe_key: `inc:${inc.fingerprint}`,
        incident_id: inc.id,
      });
    }

    return { incident: inc, alert, deduplicated: false };
  }

  public updateIncident(
    incidentId: string,
    nextStatus: SocIncidentStatus,
    note: string,
    actorLabel: string
  ): { ok: true; incident: SocIncident } | { ok: false; error: string } {
    const inc = this.incidents.find((i) => i.id === incidentId || i.incident_code === incidentId);
    if (!inc) return { ok: false, error: 'Incident introuvable.' };
    if (!isValidSocIncidentTransition(inc.status, nextStatus)) {
      return { ok: false, error: `Transition de statut invalide (${inc.status} -> ${nextStatus}).` };
    }
    const prevStatus = inc.status;
    const nowIso = new Date().toISOString();
    inc.status = nextStatus;
    inc.updated_at_utc = nowIso;
    inc.intervention_history.unshift({
      at_utc: nowIso,
      actor_label: actorLabel,
      from_status: prevStatus,
      to_status: nextStatus,
      note: redactSensitiveString(note || `Statut mis à jour vers ${nextStatus}`).slice(0, 320),
    });

    if (nextStatus === 'RESOLVED' || nextStatus === 'FALSE_POSITIVE') {
      for (const al of this.alerts) {
        if (al.incident_id === inc.id && al.status !== 'RESOLVED') {
          al.status = 'RESOLVED';
          al.history.unshift({
            at_utc: nowIso,
            actor_label: actorLabel,
            action: 'RESOLVED_WITH_INCIDENT',
            note: inc.incident_code,
          });
        }
      }
    }

    return { ok: true, incident: inc };
  }

  public getIncidents(): SocIncident[] {
    return [...this.incidents];
  }

  public upsertAlert(params: {
    priority: SocSeverity;
    source: string;
    title: string;
    description: string;
    recommended_action: string;
    dedupe_key: string;
    incident_id?: string | null;
  }): SocAlert {
    const nowIso = new Date().toISOString();
    const existing = this.alerts.find(
      (a) => a.dedupe_key === params.dedupe_key && a.status !== 'RESOLVED'
    );
    if (existing) {
      existing.last_triggered_at_utc = nowIso;
      existing.description = redactSensitiveString(params.description).slice(0, 400);
      return existing;
    }

    this.alertCounter += 1;
    const alert: SocAlert = {
      id: crypto.randomUUID(),
      alert_code: `ALR-${String(this.alertCounter).padStart(4, '0')}`,
      created_at_utc: nowIso,
      last_triggered_at_utc: nowIso,
      priority: params.priority,
      source: String(params.source).slice(0, 80),
      title: redactSensitiveString(params.title).slice(0, 160),
      description: redactSensitiveString(params.description).slice(0, 400),
      status: 'OPEN',
      recommended_action: redactSensitiveString(params.recommended_action).slice(0, 300),
      dedupe_key: String(params.dedupe_key).slice(0, 120),
      incident_id: params.incident_id || null,
      history: [
        {
          at_utc: nowIso,
          actor_label: 'soc-watchdog',
          action: 'CREATED',
        },
      ],
    };
    this.alerts.unshift(alert);
    if (this.alerts.length > MAX_ALERTS) {
      this.alerts.length = MAX_ALERTS;
    }
    return alert;
  }

  public updateAlertStatus(
    alertId: string,
    status: SocAlertStatus,
    actorLabel: string,
    note?: string
  ): SocAlert | null {
    const al = this.alerts.find((a) => a.id === alertId || a.alert_code === alertId);
    if (!al) return null;
    al.status = status;
    al.history.unshift({
      at_utc: new Date().toISOString(),
      actor_label: actorLabel,
      action: status,
      note: note ? redactSensitiveString(note).slice(0, 240) : undefined,
    });
    return al;
  }

  public getAlerts(): SocAlert[] {
    return [...this.alerts];
  }

  public recordUptimeCheck(check: Omit<SocUptimeCheck, 'id'>): SocUptimeCheck {
    const row: SocUptimeCheck = {
      ...check,
      id: crypto.randomUUID(),
    };
    this.uptimeChecks.unshift(row);
    if (this.uptimeChecks.length > MAX_UPTIME_CHECKS) {
      this.uptimeChecks.length = MAX_UPTIME_CHECKS;
    }
    return row;
  }

  public getUptimeChecks(limit = 60): SocUptimeCheck[] {
    return this.uptimeChecks.slice(0, limit);
  }

  public getLatestServiceStatuses(): Record<string, SocUptimeCheck | null> {
    const services: Array<SocUptimeCheck['service_name']> = [
      'app',
      'supabase_db',
      'supabase_auth',
      'maps',
      'paydunya',
      'zomloa',
    ];
    const out: Record<string, SocUptimeCheck | null> = {};
    for (const s of services) {
      out[s] = this.uptimeChecks.find((c) => c.service_name === s) || null;
    }
    return out;
  }

  public recordHttpRequest(params: {
    method: string;
    path: string;
    statusCode: number;
    latencyMs: number;
    actorRole: string;
    correlationId: string;
    ip?: string | null;
  }): void {
    const now = new Date();
    const nowIso = now.toISOString();
    const normalizedPath = params.path
      .split('?')[0]
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
      .replace(/\/BKO-\d{4}-[A-Z0-9]+/gi, '/:tracking');

    this.totalHttpRequests += 1;
    if (params.statusCode >= 400 && params.statusCode < 500) this.totalHttp4xx += 1;
    if (params.statusCode >= 500) this.totalHttp5xx += 1;

    this.latencySamplesMs.push(params.latencyMs);
    if (this.latencySamplesMs.length > MAX_LATENCY_SAMPLES) {
      this.latencySamplesMs.shift();
    }

    const minuteKey = nowIso.slice(0, 16);
    const bucket = this.minuteBuckets.get(minuteKey) || {
      requests: 0,
      errors_4xx: 0,
      errors_5xx: 0,
      latencySum: 0,
    };
    bucket.requests += 1;
    if (params.statusCode >= 400 && params.statusCode < 500) bucket.errors_4xx += 1;
    if (params.statusCode >= 500) bucket.errors_5xx += 1;
    bucket.latencySum += params.latencyMs;
    this.minuteBuckets.set(minuteKey, bucket);
    if (this.minuteBuckets.size > 60) {
      const oldestKey = this.minuteBuckets.keys().next().value;
      if (oldestKey) this.minuteBuckets.delete(oldestKey);
    }

    this.recentHttpEvents.unshift({
      id: crypto.randomUUID(),
      at_utc: nowIso,
      method: params.method,
      path: normalizedPath.slice(0, 120),
      status_code: params.statusCode,
      latency_ms: Math.round(params.latencyMs),
      actor_role: params.actorRole,
      correlation_id: params.correlationId,
      ip_masked: maskIpAddress(params.ip),
    });
    if (this.recentHttpEvents.length > MAX_HTTP_EVENTS) {
      this.recentHttpEvents.length = MAX_HTTP_EVENTS;
    }

    // Detect unauthorized admin/SOC access attempts
    if (
      (normalizedPath.startsWith('/api/admin') || normalizedPath.startsWith('/api/auth/courier-status')) &&
      (params.statusCode === 401 || params.statusCode === 403)
    ) {
      this.totalUnauthorizedAdmin += 1;
      const isPrivilegeViolation = params.statusCode === 403;
      this.recordIncident({
        category: isPrivilegeViolation ? 'PRIVILEGE_ESCALATION_ATTEMPT' : 'UNAUTHORIZED_ADMIN_ACCESS',
        severity: isPrivilegeViolation ? 'HIGH' : 'MEDIUM',
        source: normalizedPath,
        title: isPrivilegeViolation
          ? `Tentative d’accès privilégié refusée (${params.actorRole})`
          : 'Accès non authentifié bloqué sur une route d’administration',
        description: `Requête ${params.method} ${normalizedPath} bloquée avec HTTP ${params.statusCode} (IP ${maskIpAddress(params.ip)}).`,
        recommended_action: 'Vérifier l’origine de la tentative et les journaux d’accès du compte concerné.',
        fingerprint: `unauth-admin:${normalizedPath}:${params.actorRole}:${maskIpAddress(params.ip)}`,
        affected_actor_label: `${params.actorRole} · ${maskIpAddress(params.ip)}`,
        createAlert: isPrivilegeViolation,
      });
    }

    // Detect HTTP 5xx bursts
    if (params.statusCode >= 500) {
      const nowMs = Date.now();
      this.serverErrorTimestamps = this.serverErrorTimestamps.filter((t) => nowMs - t < 5 * 60 * 1000);
      this.serverErrorTimestamps.push(nowMs);
      if (this.serverErrorTimestamps.length >= this.config.http_5xx_alert_threshold) {
        this.recordIncident({
          category: 'SERVER_ERROR_BURST',
          severity: 'CRITICAL',
          source: normalizedPath,
          title: `Pic d’erreurs serveur HTTP 5xx détecté (${this.serverErrorTimestamps.length}/5 min)`,
          description: `Plusieurs requêtes ont retourné un code 5xx sur ${normalizedPath}.`,
          recommended_action: 'Inspecter les logs serveur Cloud Run / Express et vérifier l’état de Supabase.',
          fingerprint: `5xx-burst:${normalizedPath}`,
          createAlert: true,
        });
      }
    }
  }

  public recordAuthFailure(params: {
    identifier: string;
    ip?: string | null;
    reason: string;
    route: string;
  }): void {
    this.totalAuthFailures += 1;
    const nowMs = Date.now();
    const key = `${maskIpAddress(params.ip)}:${params.identifier.slice(0, 32).toLowerCase()}`;
    const entry = this.authFailureBuckets.get(key) || { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((t) => nowMs - t < 15 * 60 * 1000);
    entry.timestamps.push(nowMs);
    this.authFailureBuckets.set(key, entry);

    const sev = classifyAuthFailureBurst(entry.timestamps.length, this.config.max_failed_logins_window);
    if (sev) {
      this.recordIncident({
        category: 'AUTH_FAILURE_BURST',
        severity: sev,
        source: params.route,
        title: `Échecs répétés de connexion (${entry.timestamps.length} en 15 min)`,
        description: `Tentatives répétées détectées sur ${params.route} depuis ${maskIpAddress(params.ip)} (${params.reason}).`,
        recommended_action: 'Surveiller les tentatives depuis cette origine; le rate-limiter serveur bloque déjà les rafales.',
        fingerprint: `auth-burst:${key}`,
        affected_actor_label: maskIpAddress(params.ip),
        createAlert: sev === 'HIGH' || sev === 'CRITICAL',
      });
    }
  }

  public getTelemetrySnapshot() {
    const buckets: SocLatencyBucket[] = Array.from(this.minuteBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-24)
      .map(([minute_utc, b]) => ({
        minute_utc,
        requests: b.requests,
        errors_4xx: b.errors_4xx,
        errors_5xx: b.errors_5xx,
        avg_latency_ms: b.requests > 0 ? Math.round(b.latencySum / b.requests) : 0,
      }));

    return {
      startedAtUtc: this.startedAtUtc,
      uptimeSeconds: Math.round((Date.now() - this.startedAtMs) / 1000),
      totalHttpRequests: this.totalHttpRequests,
      totalHttp4xx: this.totalHttp4xx,
      totalHttp5xx: this.totalHttp5xx,
      totalAuthFailures: this.totalAuthFailures,
      totalUnauthorizedAdmin: this.totalUnauthorizedAdmin,
      p50LatencyMs: calculatePercentile(this.latencySamplesMs, 50),
      p95LatencyMs: calculatePercentile(this.latencySamplesMs, 95),
      recentHttpEvents: this.recentHttpEvents.slice(0, 80),
      latencyBuckets: buckets,
      memoryUsageMb: {
        rss: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        heapUsed: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
        heapTotal: Math.round(process.memoryUsage().heapTotal / (1024 * 1024)),
      },
      runtimeEnvironment: {
        nodeVersion: process.version,
        platform: process.platform,
        hostingPlatform: process.env.K_SERVICE ? 'Google Cloud Run' : process.env.RENDER ? 'Render' : 'Node.js Runtime',
        cloudRunService: process.env.K_SERVICE || null,
        cloudRunRevision: process.env.K_REVISION || null,
        cloudRunConfig: process.env.K_CONFIGURATION || null,
      },
    };
  }

  public buildSecurityReport(params: {
    period: 'daily' | 'weekly' | 'monthly';
    paymentsVerified: number;
    paymentsFailed: number;
    gpsActive: number;
    gpsStale: number;
    unavailableSources: string[];
  }): SocSecurityReport {
    const now = new Date();
    const hours = params.period === 'daily' ? 24 : params.period === 'weekly' ? 24 * 7 : 24 * 30;
    const start = new Date(now.getTime() - hours * 3600 * 1000);
    const startMs = start.getTime();

    const periodIncidents = this.incidents.filter((i) => Date.parse(i.created_at_utc) >= startMs);
    const periodChecks = this.uptimeChecks.filter(
      (c) => c.service_name === 'app' && Date.parse(c.checked_at_utc) >= startMs
    );
    const upChecks = periodChecks.filter((c) => c.status === 'UP').length;
    const availabilityPercent =
      periodChecks.length > 0 ? Math.round((upChecks / periodChecks.length) * 10000) / 100 : null;

    const severities: Record<SocSeverity, number> = {
      INFO: 0,
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      CRITICAL: 0,
    };
    const correctiveSet = new Set<string>();
    for (const i of periodIncidents) {
      severities[i.severity] += 1;
      if (i.recommended_action && !['RESOLVED', 'FALSE_POSITIVE'].includes(i.status)) {
        correctiveSet.add(i.recommended_action);
      }
    }

    const adminActionsCount = this.auditTrail.filter(
      (a) => a.actor_role === 'admin' && Date.parse(a.occurred_at_utc) >= startMs
    ).length;

    return {
      period: params.period,
      generated_at_utc: now.toISOString(),
      window_start_utc: start.toISOString(),
      window_end_utc: now.toISOString(),
      availability_percent: availabilityPercent,
      observed_metrics: {
        total_http_requests: this.totalHttpRequests,
        p50_latency_ms: calculatePercentile(this.latencySamplesMs, 50),
        p95_latency_ms: calculatePercentile(this.latencySamplesMs, 95),
        http_4xx_count: this.totalHttp4xx,
        http_5xx_count: this.totalHttp5xx,
        failed_auth_attempts: this.totalAuthFailures,
        unauthorized_admin_attempts: this.totalUnauthorizedAdmin,
        incidents_total: periodIncidents.length,
        incidents_unresolved: periodIncidents.filter(
          (i) => !['RESOLVED', 'FALSE_POSITIVE'].includes(i.status)
        ).length,
        alerts_open: this.alerts.filter((a) => a.status !== 'RESOLVED').length,
        admin_actions_count: adminActionsCount,
        payment_failed_count: params.paymentsFailed,
        payment_verified_count: params.paymentsVerified,
        gps_active_couriers: params.gpsActive,
        gps_stale_couriers: params.gpsStale,
      },
      unavailable_sources: params.unavailableSources,
      incidents_by_severity: severities,
      top_corrective_actions: Array.from(correctiveSet).slice(0, 6),
    };
  }
}

export const socStore = new SocServerStore();
