import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileText,
  Lock,
  Printer,
  RefreshCw,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import {
  SocAuditVerifyPayload,
  SocMonitoringConfig,
  SocSecurityReport,
  formatUtcTimestamp,
} from './socTypes';

interface Props {
  module: 'audit' | 'reports' | 'config';
  auditVerify: SocAuditVerifyPayload | null;
  supabaseSocTablesReady: boolean;
  report: SocSecurityReport | null;
  reportPeriod: 'daily' | 'weekly' | 'monthly';
  config: SocMonitoringConfig | null;
  onVerifyAudit: () => Promise<void>;
  onChangeReportPeriod: (period: 'daily' | 'weekly' | 'monthly') => Promise<void>;
  onDownloadReportCsv: (period: 'daily' | 'weekly' | 'monthly') => Promise<void>;
  onSaveConfig: (
    next: Partial<Omit<SocMonitoringConfig, 'updated_at_utc'>>
  ) => Promise<{ ok: boolean; error?: string }>;
}

export const SocAuditReportsConfig: React.FC<Props> = ({
  module,
  auditVerify,
  supabaseSocTablesReady,
  report,
  reportPeriod,
  config,
  onVerifyAudit,
  onChangeReportPeriod,
  onDownloadReportCsv,
  onSaveConfig,
}) => {
  const [auditSearch, setAuditSearch] = useState('');
  const [verifying, setVerifying] = useState(false);

  const [formState, setFormState] = useState({
    max_failed_logins_window: config?.max_failed_logins_window ?? 5,
    gps_stale_threshold_seconds: config?.gps_stale_threshold_seconds ?? 180,
    http_5xx_alert_threshold: config?.http_5xx_alert_threshold ?? 5,
    audit_retention_days: config?.audit_retention_days ?? 90,
    telemetry_retention_days: config?.telemetry_retention_days ?? 30,
    auto_refresh_seconds: config?.auto_refresh_seconds ?? 30,
  });
  const [savingConfig, setSavingConfig] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (config) {
      setFormState({
        max_failed_logins_window: config.max_failed_logins_window,
        gps_stale_threshold_seconds: config.gps_stale_threshold_seconds,
        http_5xx_alert_threshold: config.http_5xx_alert_threshold,
        audit_retention_days: config.audit_retention_days,
        telemetry_retention_days: config.telemetry_retention_days,
        auto_refresh_seconds: config.auto_refresh_seconds,
      });
    }
  }, [config]);

  if (module === 'audit') {
    const verification = auditVerify?.verification;
    const q = auditSearch.trim().toLowerCase();
    const filteredEntries = (auditVerify?.entries || []).filter((e) => {
      if (!q) return true;
      return `${e.seq_id} ${e.action_type} ${e.actor_label} ${e.actor_role} ${e.resource_type} ${e.correlation_id}`
        .toLowerCase()
        .includes(q);
    });

    const handleDownloadJsonBackup = () => {
      const payload = {
        exported_at_utc: new Date().toISOString(),
        verification,
        entries: auditVerify?.entries || [],
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.setAttribute('download', `bko-soc-audit-backup-${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };

    return (
      <div className="space-y-4">
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Journal d&apos;audit chaîné SHA-256 (anti-altération)
              </h3>
              {verification && (
                <span
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold ${
                    verification.intact
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  }`}
                >
                  {verification.intact ? 'CHAÎNE INTÈGRE' : 'ALTÉRATION DÉTECTÉE'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 font-mono">
              Entrées vérifiées : {verification?.checkedCount ?? 0} · Stockage :{' '}
              {supabaseSocTablesReady
                ? 'Supabase soc_audit_trail (immuable) + Mémoire'
                : 'Mémoire serveur (en attente migration #14)'}
            </p>
            {verification?.lastHash && (
              <p className="text-[11px] text-zinc-500 font-mono truncate max-w-xl">
                Dernière empreinte : {verification.lastHash}
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={verifying}
              onClick={async () => {
                setVerifying(true);
                await onVerifyAudit();
                setVerifying(false);
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
              Vérifier l&apos;intégrité
            </button>
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Sauvegarde JSON
            </button>
          </div>
        </div>

        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="p-3 border-b border-zinc-800">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filtrer par action, acteur, ressource ou ID de corrélation..."
              className="w-full min-h-[40px] px-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white placeholder:text-zinc-500"
            />
          </div>
          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-[11px] uppercase text-zinc-400 border-b border-zinc-800 sticky top-0">
                <tr>
                  <th className="px-3 py-2.5">Seq</th>
                  <th className="px-3 py-2.5">Horodatage UTC</th>
                  <th className="px-3 py-2.5">Acteur</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Ressource</th>
                  <th className="px-3 py-2.5">Résultat</th>
                  <th className="px-3 py-2.5">Hash (préfixe)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 font-mono text-[11px]">
                {filteredEntries.map((entry) => (
                  <tr key={entry.event_id} className="hover:bg-zinc-800/40">
                    <td className="px-3 py-2 text-zinc-400 tabular-nums">#{entry.seq_id}</td>
                    <td className="px-3 py-2 text-zinc-300 whitespace-nowrap">
                      {formatUtcTimestamp(entry.occurred_at_utc)}
                    </td>
                    <td className="px-3 py-2 text-white">
                      {entry.actor_label} ({entry.actor_role})
                    </td>
                    <td className="px-3 py-2 text-orange-400 font-bold">{entry.action_type}</td>
                    <td className="px-3 py-2 text-zinc-300">
                      {entry.resource_type}
                      {entry.resource_id ? `:${entry.resource_id}` : ''}
                    </td>
                    <td
                      className={`px-3 py-2 font-bold ${
                        entry.outcome === 'DENIED'
                          ? 'text-rose-400'
                          : entry.outcome === 'ERROR'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {entry.outcome}
                    </td>
                    <td className="px-3 py-2 text-zinc-500" title={entry.entry_hash}>
                      {entry.entry_hash.slice(0, 14)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (module === 'reports') {
    const metrics = report?.observed_metrics;
    return (
      <div className="space-y-4">
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-sky-400" />
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Rapports de sécurité &amp; conformité
              </h3>
              {report && (
                <p className="text-[11px] font-mono text-zinc-400">
                  Fenêtre : {formatUtcTimestamp(report.window_start_utc)} → {formatUtcTimestamp(report.window_end_utc)}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['daily', 'weekly', 'monthly'] as const).map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => onChangeReportPeriod(period)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  reportPeriod === period
                    ? 'bg-sky-600 text-white'
                    : 'bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-white'
                }`}
              >
                {period === 'daily' ? 'Quotidien (24h)' : period === 'weekly' ? 'Hebdo (7j)' : 'Mensuel (30j)'}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onDownloadReportCsv(reportPeriod)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-bold flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer / PDF
            </button>
          </div>
        </div>

        {!report || !metrics ? (
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-6 text-xs text-zinc-400">
            Données indisponibles pour le rapport demandé.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 border-b border-zinc-800 pb-2">
                Indicateurs observés sur la période ({reportPeriod.toUpperCase()})
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
                  <span className="text-[11px] text-zinc-400 block">Disponibilité observée</span>
                  <span className="text-base font-mono font-black text-emerald-400 tabular-nums">
                    {report.availability_percent !== null ? `${report.availability_percent} %` : 'Données indisponibles'}
                  </span>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
                  <span className="text-[11px] text-zinc-400 block">Requêtes HTTP</span>
                  <span className="text-base font-mono font-black text-white tabular-nums">
                    {metrics.total_http_requests.toLocaleString('fr-FR')}
                  </span>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
                  <span className="text-[11px] text-zinc-400 block">Latence P50 / P95</span>
                  <span className="text-base font-mono font-black text-sky-400 tabular-nums">
                    {metrics.p50_latency_ms ?? '—'} / {metrics.p95_latency_ms ?? '—'} ms
                  </span>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
                  <span className="text-[11px] text-zinc-400 block">Incidents (Total / Ouverts)</span>
                  <span className="text-base font-mono font-black text-orange-400 tabular-nums">
                    {metrics.incidents_total} / {metrics.incidents_unresolved}
                  </span>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
                  <span className="text-[11px] text-zinc-400 block">Échecs auth / 403 admin</span>
                  <span className="text-base font-mono font-black text-amber-400 tabular-nums">
                    {metrics.failed_auth_attempts} / {metrics.unauthorized_admin_attempts}
                  </span>
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3">
                  <span className="text-[11px] text-zinc-400 block">Paiements (Vérifiés / Échec)</span>
                  <span className="text-base font-mono font-black text-white tabular-nums">
                    {metrics.payment_verified_count} / {metrics.payment_failed_count}
                  </span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 space-y-4">
              <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                  Sources non disponibles
                </h4>
                {report.unavailable_sources.length === 0 ? (
                  <p className="text-[11px] text-emerald-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Toutes les sources de ce rapport sont actives.
                  </p>
                ) : (
                  <ul className="space-y-1 text-[11px] text-zinc-400">
                    {report.unavailable_sources.map((s) => (
                      <li key={s}>• {s} (Données indisponibles)</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                  Actions correctives recommandées
                </h4>
                {report.top_corrective_actions.length === 0 ? (
                  <p className="text-[11px] text-zinc-400">Aucune action corrective en attente.</p>
                ) : (
                  <ul className="space-y-1.5 text-[11px] text-amber-200">
                    {report.top_corrective_actions.map((act) => (
                      <li key={act} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{act}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // module === 'config'
  const handleSubmitConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setConfigFeedback(null);
    const res = await onSaveConfig(formState);
    if (res.ok) {
      setConfigFeedback({
        type: 'success',
        text: 'Seuils de surveillance SOC enregistrés et appliqués en temps réel.',
      });
    } else {
      setConfigFeedback({
        type: 'error',
        text: res.error || 'Impossible d’enregistrer la configuration SOC.',
      });
    }
    setSavingConfig(false);
  };

  return (
    <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-5 max-w-3xl space-y-4">
      <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
        <div className="flex items-center gap-2">
          <Settings className="w-4 h-4 text-sky-400" />
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
            Configuration de surveillance &amp; rétention SOC
          </h3>
        </div>
        {config && (
          <span className="text-[11px] font-mono text-zinc-400">
            MAJ : {formatUtcTimestamp(config.updated_at_utc)}
          </span>
        )}
      </div>

      {configFeedback && (
        <div
          className={`p-3 rounded-lg border text-xs font-semibold ${
            configFeedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          {configFeedback.text}
        </div>
      )}

      <form onSubmit={handleSubmitConfig} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div>
          <label className="block font-bold text-zinc-300 mb-1.5">
            Seuil d&apos;alerte échecs connexion (15 min)
          </label>
          <input
            type="number"
            min={2}
            max={50}
            value={formState.max_failed_logins_window}
            onChange={(e) =>
              setFormState((p) => ({ ...p, max_failed_logins_window: Number(e.target.value) }))
            }
            className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg font-mono font-bold text-white"
          />
        </div>

        <div>
          <label className="block font-bold text-zinc-300 mb-1.5">
            Retard maximal GPS toléré (secondes)
          </label>
          <input
            type="number"
            min={30}
            max={3600}
            value={formState.gps_stale_threshold_seconds}
            onChange={(e) =>
              setFormState((p) => ({ ...p, gps_stale_threshold_seconds: Number(e.target.value) }))
            }
            className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg font-mono font-bold text-white"
          />
        </div>

        <div>
          <label className="block font-bold text-zinc-300 mb-1.5">
            Seuil pic erreurs serveur 5xx (5 min)
          </label>
          <input
            type="number"
            min={1}
            max={100}
            value={formState.http_5xx_alert_threshold}
            onChange={(e) =>
              setFormState((p) => ({ ...p, http_5xx_alert_threshold: Number(e.target.value) }))
            }
            className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg font-mono font-bold text-white"
          />
        </div>

        <div>
          <label className="block font-bold text-zinc-300 mb-1.5">
            Rétention journaux d&apos;audit (jours)
          </label>
          <input
            type="number"
            min={7}
            max={3650}
            value={formState.audit_retention_days}
            onChange={(e) =>
              setFormState((p) => ({ ...p, audit_retention_days: Number(e.target.value) }))
            }
            className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg font-mono font-bold text-white"
          />
        </div>

        <div>
          <label className="block font-bold text-zinc-300 mb-1.5">
            Rétention télémétrie &amp; sondes (jours)
          </label>
          <input
            type="number"
            min={1}
            max={365}
            value={formState.telemetry_retention_days}
            onChange={(e) =>
              setFormState((p) => ({ ...p, telemetry_retention_days: Number(e.target.value) }))
            }
            className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg font-mono font-bold text-white"
          />
        </div>

        <div>
          <label className="block font-bold text-zinc-300 mb-1.5">
            Actualisation automatique SOC (secondes)
          </label>
          <input
            type="number"
            min={10}
            max={300}
            value={formState.auto_refresh_seconds}
            onChange={(e) =>
              setFormState((p) => ({ ...p, auto_refresh_seconds: Number(e.target.value) }))
            }
            className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg font-mono font-bold text-white"
          />
        </div>

        <div className="sm:col-span-2 pt-2">
          <button
            type="submit"
            disabled={savingConfig}
            className="min-h-[44px] px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold text-xs transition"
          >
            {savingConfig ? 'Enregistrement...' : 'Enregistrer la configuration SOC'}
          </button>
        </div>
      </form>
    </div>
  );
};
