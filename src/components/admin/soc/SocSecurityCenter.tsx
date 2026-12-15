import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../../../lib/apiClient';
import {
  SOC_MODULES,
  SocAlertStatus,
  SocIncidentStatus,
  SocModuleId,
  SocMonitoringConfig,
  SocSecurityReport,
} from '../../../lib/socEngine';
import {
  AuditLogEntry,
  ClientProfile,
  CourierProfile,
  Order,
  PaymentRecord,
} from '../../../types';
import { SocAuditReportsConfig } from './SocAuditReportsConfig';
import { SocDomainMonitors } from './SocDomainMonitors';
import { SocOverviewAndTelemetry } from './SocOverviewAndTelemetry';
import { SocThreatsAndAlerts } from './SocThreatsAndAlerts';
import {
  SocAlert,
  SocAuditVerifyPayload,
  SocIncident,
  SocOverviewPayload,
} from './socTypes';

interface Props {
  getAuthToken: () => Promise<string | null>;
  orders: Order[];
  couriers: CourierProfile[];
  clients: ClientProfile[];
  payments: PaymentRecord[];
  auditLogs: AuditLogEntry[];
}

export const SocSecurityCenter: React.FC<Props> = ({
  getAuthToken,
  orders,
  couriers,
  clients,
  payments,
  auditLogs,
}) => {
  const [activeModule, setActiveModule] = useState<SocModuleId>('overview');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [overview, setOverview] = useState<SocOverviewPayload | null>(null);
  const [incidents, setIncidents] = useState<SocIncident[]>([]);
  const [alerts, setAlerts] = useState<SocAlert[]>([]);
  const [auditVerify, setAuditVerify] = useState<SocAuditVerifyPayload | null>(null);
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [report, setReport] = useState<SocSecurityReport | null>(null);
  const [config, setConfig] = useState<SocMonitoringConfig | null>(null);
  const [lastUpdatedIso, setLastUpdatedIso] = useState<string | null>(null);

  const [nowDate, setNowDate] = useState<Date>(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNowDate(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const fetchAllSocData = useCallback(
    async (periodOverride?: 'daily' | 'weekly' | 'monthly', isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const token = await getAuthToken();
        if (!token) {
          setErrorMsg('Session administrateur requise pour consulter le Centre de Cybersécurité.');
          setLoading(false);
          setRefreshing(false);
          return;
        }
        const headers = { Authorization: `Bearer ${token}` };
        const p = periodOverride || reportPeriod;

        const [ovRes, incRes, alRes, audRes, repRes, cfgRes] = await Promise.all([
          apiFetch('/api/admin/soc/overview', { headers }),
          apiFetch('/api/admin/soc/incidents', { headers }),
          apiFetch('/api/admin/soc/alerts', { headers }),
          apiFetch('/api/admin/soc/audit-verify?limit=150', { headers }),
          apiFetch(`/api/admin/soc/reports?period=${p}`, { headers }),
          apiFetch('/api/admin/soc/config', { headers }),
        ]);

        if (ovRes.status === 401 || ovRes.status === 403) {
          setErrorMsg('Accès refusé par le serveur (403) : réservé à l’administrateur principal.');
          setLoading(false);
          setRefreshing(false);
          return;
        }

        const [ovJson, incJson, alJson, audJson, repJson, cfgJson] = await Promise.all([
          ovRes.json().catch(() => null),
          incRes.json().catch(() => null),
          alRes.json().catch(() => null),
          audRes.json().catch(() => null),
          repRes.json().catch(() => null),
          cfgRes.json().catch(() => null),
        ]);

        if (ovJson?.success) setOverview(ovJson);
        if (incJson?.success) setIncidents(incJson.incidents || []);
        if (alJson?.success) setAlerts(alJson.alerts || []);
        if (audJson?.success) setAuditVerify(audJson);
        if (repJson?.success) setReport(repJson.report || null);
        if (cfgJson?.success) setConfig(cfgJson.config || null);

        setLastUpdatedIso(new Date().toISOString());
        setErrorMsg(null);
      } catch {
        setErrorMsg('Erreur réseau lors de l’interrogation des capteurs SOC.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [getAuthToken, reportPeriod]
  );

  useEffect(() => {
    fetchAllSocData();
  }, [fetchAllSocData]);

  useEffect(() => {
    const intervalSec = Math.max(10, config?.auto_refresh_seconds ?? 30);
    const timer = setInterval(() => {
      fetchAllSocData();
    }, intervalSec * 1000);
    return () => clearInterval(timer);
  }, [config?.auto_refresh_seconds, fetchAllSocData]);

  const handleUpdateIncident = async (
    incidentId: string,
    status: SocIncidentStatus,
    note: string
  ) => {
    const token = await getAuthToken();
    if (!token) return { ok: false, error: 'Session expirée.' };
    const res = await apiFetch(`/api/admin/soc/incidents/${encodeURIComponent(incidentId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status, note }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      return { ok: false, error: json?.error || 'Mise à jour refusée.' };
    }
    await fetchAllSocData(undefined, false);
    return { ok: true };
  };

  const handleUpdateAlert = async (
    alertId: string,
    status: SocAlertStatus,
    note?: string
  ) => {
    const token = await getAuthToken();
    if (!token) return { ok: false, error: 'Session expirée.' };
    const res = await apiFetch(`/api/admin/soc/alerts/${encodeURIComponent(alertId)}/ack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status, note }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      return { ok: false, error: json?.error || 'Action refusée.' };
    }
    await fetchAllSocData(undefined, false);
    return { ok: true };
  };

  const handleVerifyAudit = async () => {
    const token = await getAuthToken();
    if (!token) return;
    const res = await apiFetch('/api/admin/soc/audit-verify?limit=250', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json().catch(() => null);
    if (json?.success) setAuditVerify(json);
  };

  const handleChangeReportPeriod = async (period: 'daily' | 'weekly' | 'monthly') => {
    setReportPeriod(period);
    const token = await getAuthToken();
    if (!token) return;
    const res = await apiFetch(`/api/admin/soc/reports?period=${period}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json().catch(() => null);
    if (json?.success) setReport(json.report || null);
  };

  const handleDownloadReportCsv = async (period: 'daily' | 'weekly' | 'monthly') => {
    const token = await getAuthToken();
    if (!token) return;
    const res = await apiFetch(`/api/admin/soc/reports/export?period=${period}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `bko-soc-report-${period}-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSaveConfig = async (
    next: Partial<Omit<SocMonitoringConfig, 'updated_at_utc'>>
  ) => {
    const token = await getAuthToken();
    if (!token) return { ok: false, error: 'Session expirée.' };
    const res = await apiFetch('/api/admin/soc/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(next),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      return { ok: false, error: json?.error || 'Enregistrement refusé.' };
    }
    setConfig(json.config);
    return { ok: true };
  };

  const openIncidentsCount = incidents.filter(
    (i) => !['RESOLVED', 'FALSE_POSITIVE'].includes(i.status)
  ).length;
  const openAlertsCount = alerts.filter((a) => a.status !== 'RESOLVED').length;

  const utcClock = nowDate.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const localClock = nowDate.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <section
      aria-label="BKO-Livraison Security Operations Center"
      className="bg-zinc-950 text-zinc-100 border border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4"
    >
      {/* Top SOC Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-sky-400" />
            <h2 className="text-base sm:text-lg font-black tracking-tight text-white">
              CENTRE DE CYBERSÉCURITÉ
            </h2>
            <span className="text-[11px] font-mono text-zinc-400">
              BKO-LIVRAISON SECURITY OPERATIONS CENTER
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-400">
            <span>UTC : {utcClock}</span>
            <span>Locale : {localClock}</span>
            <span>
              Actualisation :{' '}
              {lastUpdatedIso
                ? new Date(lastUpdatedIso).toLocaleTimeString('fr-FR')
                : 'En cours...'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fetchAllSocData(undefined, true)}
            disabled={refreshing}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-white flex items-center gap-2 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Actualisation...' : 'Actualiser SOC'}
          </button>
        </div>
      </div>

      {/* 13 SOC Modules Navigation */}
      <nav
        aria-label="Modules du Centre de Cybersécurité"
        className="flex items-center lg:flex-wrap gap-1.5 overflow-x-auto lg:overflow-visible pb-1"
      >
        {SOC_MODULES.map((mod) => {
          const isActive = activeModule === mod.id;
          const badge =
            mod.id === 'threats' && openIncidentsCount > 0
              ? openIncidentsCount
              : mod.id === 'alerts' && openAlertsCount > 0
              ? openAlertsCount
              : null;

          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => setActiveModule(mod.id)}
              className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 whitespace-nowrap border transition ${
                isActive
                  ? 'bg-sky-600 text-white border-sky-500'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:text-white hover:border-zinc-700'
              }`}
            >
              <span className="font-mono text-[10px] opacity-75">{mod.number}</span>
              <span>{mod.label}</span>
              {badge !== null && (
                <span className="ml-1 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-mono tabular-nums">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {errorMsg && (
        <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl p-3.5 text-xs text-rose-200 font-semibold">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 bg-zinc-900 border border-zinc-800 rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          {(activeModule === 'overview' ||
            activeModule === 'realtime' ||
            activeModule === 'infrastructure') && (
            <SocOverviewAndTelemetry
              mode={activeModule}
              overview={overview}
              onNavigateModule={(m) => setActiveModule(m)}
            />
          )}

          {(activeModule === 'threats' || activeModule === 'alerts') && (
            <SocThreatsAndAlerts
              mode={activeModule}
              incidents={incidents}
              alerts={alerts}
              onUpdateIncident={handleUpdateIncident}
              onUpdateAlert={handleUpdateAlert}
            />
          )}

          {(activeModule === 'users' ||
            activeModule === 'couriers' ||
            activeModule === 'orders' ||
            activeModule === 'payments' ||
            activeModule === 'gps') && (
            <SocDomainMonitors
              module={activeModule}
              overview={overview}
              orders={orders}
              couriers={couriers}
              clients={clients}
              payments={payments}
              auditLogs={auditLogs}
              socAuditEntries={auditVerify?.entries || []}
            />
          )}

          {(activeModule === 'audit' ||
            activeModule === 'reports' ||
            activeModule === 'config') && (
            <SocAuditReportsConfig
              module={activeModule}
              auditVerify={auditVerify}
              supabaseSocTablesReady={Boolean(overview?.supabaseSocTablesReady)}
              report={report}
              reportPeriod={reportPeriod}
              config={config}
              onVerifyAudit={handleVerifyAudit}
              onChangeReportPeriod={handleChangeReportPeriod}
              onDownloadReportCsv={handleDownloadReportCsv}
              onSaveConfig={handleSaveConfig}
            />
          )}
        </>
      )}
    </section>
  );
};
