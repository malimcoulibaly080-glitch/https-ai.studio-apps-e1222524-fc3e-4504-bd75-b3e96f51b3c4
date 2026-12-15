import React, { useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  SocAlert,
  SocIncident,
  formatLocalTimestamp,
  formatUtcTimestamp,
  severityBadgeClass,
} from './socTypes';
import type { SocAlertStatus, SocIncidentStatus } from '../../../lib/socEngine';

interface Props {
  mode: 'threats' | 'alerts';
  incidents: SocIncident[];
  alerts: SocAlert[];
  onUpdateIncident: (
    incidentId: string,
    status: SocIncidentStatus,
    note: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateAlert: (
    alertId: string,
    status: SocAlertStatus,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
}

const INCIDENT_STATUS_LABELS: Record<SocIncidentStatus, string> = {
  NEW: 'Nouveau',
  INVESTIGATING: 'En investigation',
  CONTAINED: 'Contenu',
  RESOLVED: 'Résolu',
  FALSE_POSITIVE: 'Faux positif',
};

const ALERT_STATUS_LABELS: Record<SocAlertStatus, string> = {
  OPEN: 'Ouverte',
  ACKNOWLEDGED: 'Acquittée',
  RESOLVED: 'Résolue',
};

export const SocThreatsAndAlerts: React.FC<Props> = ({
  mode,
  incidents,
  alerts,
  onUpdateIncident,
  onUpdateAlert,
}) => {
  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [nextIncidentStatus, setNextIncidentStatus] = useState<SocIncidentStatus>('INVESTIGATING');
  const [incidentNote, setIncidentNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [alertFilter, setAlertFilter] = useState<'ALL' | SocAlertStatus>('ALL');
  const [alertNotes, setAlertNotes] = useState<Record<string, string>>({});

  const filteredIncidents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return incidents.filter((inc) => {
      if (severityFilter !== 'ALL' && inc.severity !== severityFilter) return false;
      if (statusFilter !== 'ALL' && inc.status !== statusFilter) return false;
      if (
        q &&
        !`${inc.incident_code} ${inc.title} ${inc.description} ${inc.category} ${inc.source} ${inc.affected_actor_label || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [incidents, search, severityFilter, statusFilter]);

  const selectedIncident = useMemo(() => {
    if (selectedIncidentId) {
      const found = filteredIncidents.find((i) => i.id === selectedIncidentId);
      if (found) return found;
    }
    return filteredIncidents[0] || null;
  }, [filteredIncidents, selectedIncidentId]);

  const handleIncidentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncident || submitting) return;
    setSubmitting(true);
    setFeedback(null);
    const res = await onUpdateIncident(selectedIncident.id, nextIncidentStatus, incidentNote);
    if (res.ok) {
      setIncidentNote('');
      setFeedback({ type: 'success', text: `Incident ${selectedIncident.incident_code} mis à jour.` });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Échec de mise à jour de l’incident.' });
    }
    setSubmitting(false);
  };

  if (mode === 'threats') {
    return (
      <div className="space-y-4">
        {/* Filter bar */}
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un code INC-, une route, une source ou un acteur..."
              className="w-full min-h-[42px] pl-9 pr-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white placeholder:text-zinc-500"
            />
          </div>
          <select
            aria-label="Filtrer par gravité"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white font-semibold"
          >
            <option value="ALL">Toutes gravités</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
            <option value="INFO">INFO</option>
          </select>
          <select
            aria-label="Filtrer par statut"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white font-semibold"
          >
            <option value="ALL">Tous statuts</option>
            <option value="NEW">Nouveau</option>
            <option value="INVESTIGATING">En investigation</option>
            <option value="CONTAINED">Contenu</option>
            <option value="RESOLVED">Résolu</option>
            <option value="FALSE_POSITIVE">Faux positif</option>
          </select>
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold ${
              feedback.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Incidents List */}
          <div className="lg:col-span-7 bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-orange-400" />
                Incidents détectés ({filteredIncidents.length})
              </h3>
              <span className="text-[11px] text-zinc-400">Tri chronologique inverse</span>
            </div>

            {filteredIncidents.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-xs font-bold text-white">Aucun incident correspondant</p>
                <p className="text-[11px] text-zinc-400">
                  La détection continue reste active sur l&apos;authentification, les routes admin, le GPS et PayDunya.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-800/80 max-h-[520px] overflow-y-auto">
                {filteredIncidents.map((inc) => {
                  const isSelected = selectedIncident?.id === inc.id;
                  return (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => {
                        setSelectedIncidentId(inc.id);
                        setNextIncidentStatus(
                          inc.status === 'NEW' ? 'INVESTIGATING' : inc.status
                        );
                      }}
                      className={`w-full text-left p-3.5 transition flex flex-col gap-1.5 ${
                        isSelected ? 'bg-zinc-800/80' : 'hover:bg-zinc-800/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-black text-xs text-orange-400">
                            {inc.incident_code}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${severityBadgeClass(
                              inc.severity
                            )}`}
                          >
                            {inc.severity}
                          </span>
                          <span className="text-[11px] font-mono text-zinc-400">
                            {INCIDENT_STATUS_LABELS[inc.status]}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                          {inc.occurrence_count}x · {formatLocalTimestamp(inc.updated_at_utc)}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-white">{inc.title}</p>
                      <p className="text-[11px] text-zinc-400 line-clamp-2">{inc.description}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Detail & Workflow Panel */}
          <div className="lg:col-span-5 bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-4">
            {!selectedIncident ? (
              <p className="text-xs text-zinc-400">
                Sélectionnez un incident dans la liste pour consulter son contexte et enregistrer une intervention.
              </p>
            ) : (
              <>
                <div className="space-y-1 border-b border-zinc-800 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-black text-sm text-orange-400">
                      {selectedIncident.incident_code}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${severityBadgeClass(
                        selectedIncident.severity
                      )}`}
                    >
                      {selectedIncident.severity}
                    </span>
                  </div>
                  <h4 className="text-sm font-extrabold text-white">{selectedIncident.title}</h4>
                  <p className="text-[11px] font-mono text-zinc-400">
                    Créé : {formatUtcTimestamp(selectedIncident.created_at_utc)}
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-2 text-[11px]">
                  <dt className="text-zinc-400">Catégorie</dt>
                  <dd className="font-mono text-zinc-200 text-right">{selectedIncident.category}</dd>
                  <dt className="text-zinc-400">Source</dt>
                  <dd className="font-mono text-zinc-200 text-right truncate">{selectedIncident.source}</dd>
                  <dt className="text-zinc-400">Acteur concerné</dt>
                  <dd className="font-mono text-zinc-200 text-right truncate">
                    {selectedIncident.affected_actor_label || 'Non identifié'}
                  </dd>
                  <dt className="text-zinc-400">Statut actuel</dt>
                  <dd className="font-semibold text-white text-right">
                    {INCIDENT_STATUS_LABELS[selectedIncident.status]}
                  </dd>
                </dl>

                <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 space-y-1.5 text-xs">
                  <p className="text-[11px] font-bold uppercase text-zinc-400">Description &amp; Action recommandée</p>
                  <p className="text-zinc-200">{selectedIncident.description}</p>
                  <p className="text-sky-300 text-[11px] font-medium pt-1">
                    Recommandation : {selectedIncident.recommended_action}
                  </p>
                </div>

                <form onSubmit={handleIncidentSubmit} className="space-y-2.5 border-t border-zinc-800 pt-3">
                  <label className="text-[11px] font-bold uppercase text-zinc-300 block">
                    Traitement de l&apos;incident
                  </label>
                  <select
                    value={nextIncidentStatus}
                    onChange={(e) => setNextIncidentStatus(e.target.value as SocIncidentStatus)}
                    className="w-full min-h-[42px] px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white font-semibold"
                  >
                    <option value="NEW">Nouveau</option>
                    <option value="INVESTIGATING">En investigation</option>
                    <option value="CONTAINED">Contenu</option>
                    <option value="RESOLVED">Résolu</option>
                    <option value="FALSE_POSITIVE">Faux positif</option>
                  </select>
                  <textarea
                    rows={2}
                    value={incidentNote}
                    onChange={(e) => setIncidentNote(e.target.value)}
                    placeholder="Note d'analyse / mesure prise..."
                    className="w-full px-3 py-2 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white placeholder:text-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold text-xs transition"
                  >
                    {submitting ? 'Enregistrement...' : 'Mettre à jour le statut'}
                  </button>
                </form>

                {selectedIncident.intervention_history.length > 0 && (
                  <div className="space-y-1.5 border-t border-zinc-800 pt-3">
                    <p className="text-[11px] font-bold uppercase text-zinc-400">Historique d&apos;intervention</p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {selectedIncident.intervention_history.map((h, idx) => (
                        <div key={`${h.at_utc}-${idx}`} className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-[11px]">
                          <div className="flex items-center justify-between text-zinc-400 font-mono">
                            <span>{h.actor_label}</span>
                            <span>{formatLocalTimestamp(h.at_utc)}</span>
                          </div>
                          <p className="text-zinc-200 mt-0.5">
                            {h.from_status} → <span className="font-bold text-sky-300">{h.to_status}</span> : {h.note}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // mode === 'alerts'
  const filteredAlerts = alerts.filter((a) => alertFilter === 'ALL' || a.status === alertFilter);

  return (
    <div className="space-y-4">
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BellRing className="w-4 h-4 text-orange-400" />
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
            Alertes automatiques 24/7 ({filteredAlerts.length})
          </h3>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['ALL', 'OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setAlertFilter(st)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                alertFilter === st
                  ? 'bg-sky-600 text-white'
                  : 'bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-white'
              }`}
            >
              {st === 'ALL' ? 'Toutes' : ALERT_STATUS_LABELS[st]}
            </button>
          ))}
        </div>
      </div>

      {filteredAlerts.length === 0 ? (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-8 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
          <p className="text-xs font-bold text-white">Aucune alerte dans cette vue</p>
          <p className="text-[11px] text-zinc-400">
            Les alertes sont dédupliquées automatiquement en cas de défaillance de service, retard GPS ou pic d&apos;erreurs.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredAlerts.map((al) => (
            <div
              key={al.id}
              className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-black text-xs text-orange-400">{al.alert_code}</span>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${severityBadgeClass(
                        al.priority
                      )}`}
                    >
                      {al.priority}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-400">
                      Statut : {ALERT_STATUS_LABELS[al.status]}
                    </span>
                  </div>
                  <h4 className="text-sm font-extrabold text-white">{al.title}</h4>
                  <p className="text-xs text-zinc-300">{al.description}</p>
                  <p className="text-[11px] text-sky-300">Action recommandée : {al.recommended_action}</p>
                </div>
                <div className="text-[11px] font-mono text-zinc-400 text-right">
                  <div>Source : {al.source}</div>
                  <div>Dernier déclenchement : {formatLocalTimestamp(al.last_triggered_at_utc)}</div>
                </div>
              </div>

              {al.status !== 'RESOLVED' && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-zinc-800">
                  <input
                    type="text"
                    value={alertNotes[al.id] || ''}
                    onChange={(e) => setAlertNotes((p) => ({ ...p, [al.id]: e.target.value }))}
                    placeholder="Commentaire optionnel d'acquittement..."
                    className="flex-1 min-h-[40px] px-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white placeholder:text-zinc-500"
                  />
                  {al.status === 'OPEN' && (
                    <button
                      type="button"
                      onClick={() => onUpdateAlert(al.id, 'ACKNOWLEDGED', alertNotes[al.id])}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shrink-0"
                    >
                      Acquitter
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onUpdateAlert(al.id, 'RESOLVED', alertNotes[al.id])}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0"
                  >
                    Marquer résolue
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
