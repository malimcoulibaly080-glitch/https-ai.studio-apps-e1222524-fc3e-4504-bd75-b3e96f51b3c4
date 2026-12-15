import React from 'react';
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  CreditCard,
  MapPin,
  Package,
  Users,
} from 'lucide-react';
import { formatFCFA } from '../../../lib/currency';
import { getOrderStatusLabel } from '../../../lib/tracking';
import {
  AuditLogEntry,
  ClientProfile,
  CourierProfile,
  Order,
  PaymentRecord,
} from '../../../types';
import {
  SocAuditTrailEntry,
  SocOverviewPayload,
  formatLocalTimestamp,
} from './socTypes';

interface Props {
  module: 'users' | 'couriers' | 'orders' | 'payments' | 'gps';
  overview: SocOverviewPayload | null;
  orders: Order[];
  couriers: CourierProfile[];
  clients: ClientProfile[];
  payments: PaymentRecord[];
  auditLogs: AuditLogEntry[];
  socAuditEntries: SocAuditTrailEntry[];
}

export const SocDomainMonitors: React.FC<Props> = ({
  module,
  overview,
  orders,
  couriers,
  clients,
  payments,
  auditLogs,
  socAuditEntries,
}) => {
  if (module === 'users') {
    const accountActions = auditLogs.filter((l) =>
      /LOGIN|REGISTER|COURIER|CLIENT|ADMIN|PHONE|ROLE|SUSPEND|APPROV|REACTIV/i.test(l.action)
    );
    const socAccountEntries = socAuditEntries.filter((e) =>
      /AUTH|LOGIN|REGISTER|SOC_UNAUTHORIZED|COURIER|CLIENT|ROLE/i.test(e.action_type)
    );

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Comptes clients</span>
            <p className="text-lg font-black font-mono text-white mt-1 tabular-nums">
              {clients.length.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Comptes livreurs</span>
            <p className="text-lg font-black font-mono text-white mt-1 tabular-nums">
              {couriers.length.toLocaleString('fr-FR')}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Échecs authentification</span>
            <p className="text-lg font-black font-mono text-amber-400 mt-1 tabular-nums">
              {overview ? overview.telemetry.totalAuthFailures : 'Données indisponibles'}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Accès privilégiés refusés</span>
            <p className="text-lg font-black font-mono text-rose-400 mt-1 tabular-nums">
              {overview ? overview.telemetry.totalUnauthorizedAdmin : 'Données indisponibles'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-400" />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Chronologie sécurité comptes (SOC)
              </h3>
            </div>
            <div className="divide-y divide-zinc-800/70 max-h-96 overflow-y-auto">
              {socAccountEntries.length === 0 ? (
                <p className="p-4 text-xs text-zinc-400">Aucun événement compte SOC enregistré sur la session courante.</p>
              ) : (
                socAccountEntries.map((ev) => (
                  <div key={ev.event_id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-orange-400">{ev.action_type}</span>
                      <span
                        className={`font-mono text-[11px] font-bold ${
                          ev.outcome === 'DENIED'
                            ? 'text-rose-400'
                            : ev.outcome === 'ERROR'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {ev.outcome}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>{ev.actor_label} ({ev.actor_role})</span>
                      <span className="font-mono tabular-nums">{formatLocalTimestamp(ev.occurred_at_utc)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                Activités comptes Supabase ({accountActions.length})
              </h3>
              <span className="text-[11px] text-zinc-400">Données PII minimisées</span>
            </div>
            <div className="divide-y divide-zinc-800/70 max-h-96 overflow-y-auto">
              {accountActions.length === 0 ? (
                <p className="p-4 text-xs text-zinc-400">Données indisponibles ou aucun événement récent.</p>
              ) : (
                accountActions.slice(0, 60).map((log) => (
                  <div key={log.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-sky-400">{log.action}</span>
                      <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                        {formatLocalTimestamp(log.created_at)}
                      </span>
                    </div>
                    <p className="text-zinc-300 text-[11px]">{log.details}</p>
                    <p className="text-[10px] font-mono text-zinc-500">
                      Rôle : {log.user_role} · Entité : {log.entity_type}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (module === 'couriers') {
    const approved = couriers.filter((c) => c.status === 'approuve');
    const online = approved.filter((c) => c.is_online !== false);
    const suspended = couriers.filter((c) => c.status === 'suspendu');
    const activeOrderStatuses = new Set(['livreur_affecte', 'recuperation_effectuee', 'en_livraison']);
    const activeByCourier = new Map<string, number>();
    for (const o of orders) {
      if (o.courier_id && activeOrderStatuses.has(o.status)) {
        activeByCourier.set(o.courier_id, (activeByCourier.get(o.courier_id) || 0) + 1);
      }
    }
    const anomalies = overview?.orderAnomalies || [];

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Approuvés / Connectés</span>
            <p className="text-lg font-black font-mono text-emerald-400 mt-1 tabular-nums">
              {approved.length} / {online.length}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">En mission active</span>
            <p className="text-lg font-black font-mono text-sky-400 mt-1 tabular-nums">
              {activeByCourier.size}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Suspendus</span>
            <p className="text-lg font-black font-mono text-amber-400 mt-1 tabular-nums">
              {suspended.length}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Anomalies d&apos;affectation</span>
            <p className={`text-lg font-black font-mono mt-1 tabular-nums ${anomalies.length > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
              {anomalies.length}
            </p>
          </div>
        </div>

        <div
          className={`rounded-xl border p-3.5 text-xs flex items-start gap-2.5 ${
            anomalies.length === 0
              ? 'bg-emerald-950/25 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-950/30 border-rose-500/40 text-rose-200'
          }`}
        >
          {anomalies.length === 0 ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="font-bold">
              {anomalies.length === 0
                ? 'Intégrité des affectations vérifiée : aucune commande attribuée à plusieurs livreurs ou à un compte inactif.'
                : `${anomalies.length} anomalie(s) d’affectation détectée(s)`}
            </p>
            {anomalies.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-[11px]">
                {anomalies.map((a) => (
                  <li key={a.order_id} className="font-mono">
                    {a.tracking_number} — {a.issue}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
            <Bike className="w-4 h-4 text-orange-400" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
              État opérationnel de la flotte ({couriers.length})
            </h3>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-[11px] uppercase text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="px-3 py-2.5">Livreur</th>
                  <th className="px-3 py-2.5">Statut compte</th>
                  <th className="px-3 py-2.5">Connexion</th>
                  <th className="px-3 py-2.5">Missions actives</th>
                  <th className="px-3 py-2.5">Total terminées</th>
                  <th className="px-3 py-2.5">Dernière activité GPS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {couriers.slice(0, 80).map((c) => {
                  const activeMissions = activeByCourier.get(c.id) || 0;
                  return (
                    <tr key={c.id} className="hover:bg-zinc-800/40">
                      <td className="px-3 py-2.5 font-semibold text-white">
                        {c.full_name}
                        <span className="block text-[11px] font-mono text-zinc-400">
                          {c.vehicle_type} · {c.vehicle_plate}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-300">{c.status}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        <span className={c.is_online ? 'text-emerald-400 font-bold' : 'text-zinc-500'}>
                          {c.is_online ? 'EN LIGNE' : 'HORS LIGNE'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-sky-400 font-bold tabular-nums">
                        {activeMissions}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-zinc-300 tabular-nums">
                        {c.total_deliveries}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-400">
                        {formatLocalTimestamp(c.last_location_at || c.last_seen_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (module === 'orders') {
    const counts = {
      en_attente: orders.filter((o) => o.status === 'en_attente').length,
      confirmee: orders.filter((o) => o.status === 'confirmee').length,
      en_cours: orders.filter((o) =>
        ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
      ).length,
      livree: orders.filter((o) => o.status === 'livree').length,
      annulee: orders.filter((o) => o.status === 'annulee').length,
    };

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">En attente</span>
            <p className="text-lg font-black font-mono text-amber-400 mt-1 tabular-nums">{counts.en_attente}</p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Confirmées</span>
            <p className="text-lg font-black font-mono text-sky-400 mt-1 tabular-nums">{counts.confirmee}</p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">En cours</span>
            <p className="text-lg font-black font-mono text-orange-400 mt-1 tabular-nums">{counts.en_cours}</p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Terminées</span>
            <p className="text-lg font-black font-mono text-emerald-400 mt-1 tabular-nums">{counts.livree}</p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5 col-span-2 lg:col-span-1">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Annulées</span>
            <p className="text-lg font-black font-mono text-rose-400 mt-1 tabular-nums">{counts.annulee}</p>
          </div>
        </div>

        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
            <Package className="w-4 h-4 text-sky-400" />
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
              Journal de cycle de vie des commandes ({orders.length})
            </h3>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-[11px] uppercase text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="px-3 py-2.5">Suivi</th>
                  <th className="px-3 py-2.5">Trajet</th>
                  <th className="px-3 py-2.5">Statut</th>
                  <th className="px-3 py-2.5">Livreur</th>
                  <th className="px-3 py-2.5">Montant</th>
                  <th className="px-3 py-2.5">Paiement</th>
                  <th className="px-3 py-2.5">Création</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {orders.slice(0, 80).map((ord) => (
                  <tr key={ord.id} className="hover:bg-zinc-800/40">
                    <td className="px-3 py-2.5 font-mono font-bold text-orange-400">{ord.tracking_number}</td>
                    <td className="px-3 py-2.5 text-zinc-300">
                      {ord.pickup_commune} → {ord.delivery_commune}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-white">
                      {getOrderStatusLabel(ord.status, ord.service_type)}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-300">{ord.courier_name || 'Non attribué'}</td>
                    <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                      {formatFCFA(ord.delivery_fee_fcfa)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-400">
                      {ord.payment_method} · {ord.payment_status}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-400">
                      {formatLocalTimestamp(ord.created_at)}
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

  if (module === 'payments') {
    const succeeded = payments.filter((p) => p.status === 'paye');
    const failed = payments.filter((p) => p.status === 'echoue');
    const webhookVerifiedCount = payments.filter((p) => p.webhook_verified).length;
    const paymentEvents = overview?.paymentEvents || [];

    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Transactions payées</span>
            <p className="text-lg font-black font-mono text-emerald-400 mt-1 tabular-nums">
              {succeeded.length}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Transactions échouées</span>
            <p className={`text-lg font-black font-mono mt-1 tabular-nums ${failed.length > 0 ? 'text-rose-400' : 'text-zinc-200'}`}>
              {failed.length}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Confirmées par webhook serveur</span>
            <p className="text-lg font-black font-mono text-sky-400 mt-1 tabular-nums">
              {webhookVerifiedCount}
            </p>
          </div>
          <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
            <span className="text-[11px] text-zinc-400 uppercase font-semibold">Événements IPN tracés</span>
            <p className="text-lg font-black font-mono text-white mt-1 tabular-nums">
              {paymentEvents.length}
            </p>
          </div>
        </div>

        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              Audit des transactions &amp; confirmations serveur
            </h3>
            <span className="text-[11px] text-zinc-400">Aucun numéro de carte ou secret stocké</span>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-950 text-[11px] uppercase text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="px-3 py-2.5">Commande</th>
                  <th className="px-3 py-2.5">Montant</th>
                  <th className="px-3 py-2.5">Méthode / Prestataire</th>
                  <th className="px-3 py-2.5">Statut</th>
                  <th className="px-3 py-2.5">Preuve serveur</th>
                  <th className="px-3 py-2.5">Horodatage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-zinc-400">
                      Aucune transaction enregistrée.
                    </td>
                  </tr>
                ) : (
                  payments.slice(0, 80).map((pay) => (
                    <tr key={pay.id} className="hover:bg-zinc-800/40">
                      <td className="px-3 py-2.5 font-mono font-bold text-orange-400">
                        {pay.order_tracking || pay.order_id}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-white tabular-nums">
                        {formatFCFA(pay.amount_fcfa)}
                      </td>
                      <td className="px-3 py-2.5 text-zinc-300">
                        {pay.method} ({pay.provider})
                      </td>
                      <td
                        className={`px-3 py-2.5 font-mono font-bold ${
                          pay.status === 'paye'
                            ? 'text-emerald-400'
                            : pay.status === 'echoue'
                            ? 'text-rose-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {pay.status}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-300">
                        {pay.webhook_verified
                          ? 'Webhook authentifié'
                          : pay.reconciled_by_admin
                          ? 'Réconcilié admin'
                          : 'En attente'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-400">
                        {formatLocalTimestamp(pay.created_at)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // module === 'gps'
  const gpsRows = overview?.gpsDiagnostics || [];
  const mapsStatus = overview?.services?.maps;
  const liveCount = gpsRows.filter((g) => g.sync_state === 'LIVE').length;
  const staleCount = gpsRows.filter((g) => g.sync_state === 'STALE').length;
  const missingCount = gpsRows.filter((g) => g.sync_state === 'MISSING').length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
          <span className="text-[11px] text-zinc-400 uppercase font-semibold">Signaux GPS actifs (LIVE)</span>
          <p className="text-lg font-black font-mono text-emerald-400 mt-1 tabular-nums">{liveCount}</p>
        </div>
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
          <span className="text-[11px] text-zinc-400 uppercase font-semibold">Retards de transmission</span>
          <p className={`text-lg font-black font-mono mt-1 tabular-nums ${staleCount > 0 ? 'text-amber-400' : 'text-zinc-200'}`}>
            {staleCount}
          </p>
        </div>
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
          <span className="text-[11px] text-zinc-400 uppercase font-semibold">Livreurs actifs sans GPS</span>
          <p className={`text-lg font-black font-mono mt-1 tabular-nums ${missingCount > 0 ? 'text-rose-400' : 'text-zinc-200'}`}>
            {missingCount}
          </p>
        </div>
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-3.5">
          <span className="text-[11px] text-zinc-400 uppercase font-semibold">Service Google Maps</span>
          <p className="text-sm font-mono font-bold text-zinc-200 mt-1.5">
            {mapsStatus?.status === 'UP' ? 'CONFIGURÉ (ACTIF)' : 'Données indisponibles'}
          </p>
        </div>
      </div>

      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-sky-400" />
            Diagnostics télémétrie GPS livreurs approuvés ({gpsRows.length})
          </h3>
          <span className="text-[11px] text-zinc-400">Coordonnées affichées uniquement lorsque transmises</span>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-950 text-[11px] uppercase text-zinc-400 border-b border-zinc-800">
              <tr>
                <th className="px-3 py-2.5">Livreur</th>
                <th className="px-3 py-2.5">Synchronisation</th>
                <th className="px-3 py-2.5">En mission</th>
                <th className="px-3 py-2.5">Dernière position reçue</th>
                <th className="px-3 py-2.5">Âge signal</th>
                <th className="px-3 py-2.5">Date de transmission</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {gpsRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-zinc-400">
                    Aucun livreur approuvé suivi pour le moment.
                  </td>
                </tr>
              ) : (
                gpsRows.map((row) => (
                  <tr key={row.courier_id} className="hover:bg-zinc-800/40">
                    <td className="px-3 py-2.5 font-semibold text-white">{row.full_name}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-bold">
                      <span
                        className={
                          row.sync_state === 'LIVE'
                            ? 'text-emerald-400'
                            : row.sync_state === 'STALE'
                            ? 'text-amber-400'
                            : row.sync_state === 'MISSING'
                            ? 'text-rose-400'
                            : 'text-zinc-500'
                        }
                      >
                        {row.sync_state}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-300">
                      {row.has_active_delivery ? 'OUI' : 'NON'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-200 tabular-nums">
                      {row.lat !== null && row.lng !== null
                        ? `${row.lat.toFixed(5)}, ${row.lng.toFixed(5)}`
                        : 'Données indisponibles'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-300 tabular-nums">
                      {row.age_seconds !== null ? `${row.age_seconds} s` : '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-400">
                      {formatLocalTimestamp(row.last_recorded_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
