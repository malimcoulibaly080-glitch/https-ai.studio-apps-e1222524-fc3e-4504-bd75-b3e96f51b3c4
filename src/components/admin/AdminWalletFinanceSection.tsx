import React, { useCallback, useEffect, useState } from 'react';
import { formatFCFA } from '../../lib/currency';
import type {
  CourierFinancialLedger,
  CourierTopupRequest,
  CourierWalletEvent,
  PlatformRevenueSummary,
  WalletPolicyConfig,
} from '../../lib/commission';
import {
  CheckCircle2,
  AlertCircle,
  Wallet,
  ArrowUpRight,
  Send,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Clock,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/apiClient';

interface AdminWalletFinanceSectionProps {
  getAuthToken: () => Promise<string | null>;
  isPrimaryAdmin: boolean;
  onPendingTopupsChange?: (pendingCount: number) => void;
}

export const AdminWalletFinanceSection: React.FC<AdminWalletFinanceSectionProps> = ({
  getAuthToken,
  isPrimaryAdmin,
  onPendingTopupsChange,
}) => {
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<PlatformRevenueSummary | null>(null);
  const [ledgers, setLedgers] = useState<CourierFinancialLedger[]>([]);
  const [events, setEvents] = useState<CourierWalletEvent[]>([]);
  const [topupRequests, setTopupRequests] = useState<CourierTopupRequest[]>([]);
  const [reviewAmounts, setReviewAmounts] = useState<Record<string, string>>({});
  const [rejectReasonById, setRejectReasonById] = useState<Record<string, string>>({});
  const [rejectOpenId, setRejectOpenId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [policy, setPolicy] = useState<WalletPolicyConfig>({
    requirePositiveWalletForCash: false,
    minWalletBalanceFcfa: 0,
    ownerOrangeMoneyNumber: '',
  });
  const [paydunyaConfigured, setPaydunyaConfigured] = useState(false);
  const [paydunyaMode, setPaydunyaMode] = useState<string>('test');

  // Policy form state
  const [omNumberInput, setOmNumberInput] = useState('');
  const [requirePositiveCash, setRequirePositiveCash] = useState(false);
  const [minWalletInput, setMinWalletInput] = useState('0');
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Inline Top-Up / Payout Modal-Free Drawer State
  const [activeAction, setActiveAction] = useState<{
    mode: 'topup' | 'payout';
    courier: CourierFinancialLedger;
  } | null>(null);
  const [actionAmount, setActionAmount] = useState('5000');
  const [actionMethod, setActionMethod] = useState<'orange_money' | 'especes'>('orange_money');
  const [actionRef, setActionRef] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [submittingAction, setSubmittingAction] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const loadSummary = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/api/wallet/summary', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setSummary(data.platformSummary || null);
        setLedgers(Array.isArray(data.courierLedgers) ? data.courierLedgers : []);
        setEvents(Array.isArray(data.walletEvents) ? data.walletEvents : []);
        const nextReqs: CourierTopupRequest[] = Array.isArray(data.topupRequests)
          ? data.topupRequests
          : [];
        setTopupRequests(nextReqs);
        onPendingTopupsChange?.(nextReqs.filter((r) => r.status === 'pending').length);
        if (data.policy) {
          setPolicy(data.policy);
          setOmNumberInput(data.policy.ownerOrangeMoneyNumber || '');
          setRequirePositiveCash(Boolean(data.policy.requirePositiveWalletForCash));
          setMinWalletInput(String(data.policy.minWalletBalanceFcfa ?? 0));
        }
        setPaydunyaConfigured(Boolean(data.paydunyaConfigured));
        setPaydunyaMode(String(data.paydunyaMode || 'test'));
      }
    } finally {
      setLoading(false);
    }
  }, [getAuthToken, onPendingTopupsChange]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleReviewTopupRequest = async (
    reqItem: CourierTopupRequest,
    action: 'approve' | 'reject'
  ) => {
    const token = await getAuthToken();
    if (!token) return;
    setReviewingId(reqItem.id);
    setFeedback(null);
    try {
      const rawAmt = reviewAmounts[reqItem.id];
      const parsedApproved =
        rawAmt !== undefined && rawAmt.trim() !== '' ? Math.round(Number(rawAmt)) : reqItem.amount_fcfa;
      const res = await apiFetch(
        `/api/admin/courier-wallet/topup-requests/${encodeURIComponent(reqItem.id)}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(
            action === 'approve'
              ? { action: 'approve', approvedAmountFcfa: parsedApproved }
              : {
                  action: 'reject',
                  rejectionReason: rejectReasonById[reqItem.id]?.trim() || undefined,
                }
          ),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({
          type: 'error',
          text: data?.error || 'Impossible de traiter cette demande de dépôt.',
        });
        return;
      }

      setRejectOpenId(null);
      setFeedback({
        type: 'success',
        text:
          action === 'approve'
            ? `Dépôt de ${formatFCFA(parsedApproved)} validé et crédité pour ${reqItem.courier_name}. Ses livraisons sont débloquées.`
            : `Demande de dépôt (${reqItem.transaction_reference}) refusée.`,
      });
      await loadSummary();
    } finally {
      setReviewingId(null);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPrimaryAdmin) return;
    const token = await getAuthToken();
    if (!token) return;

    setSavingPolicy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/admin/wallet-policy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requirePositiveWalletForCash: requirePositiveCash,
          minWalletBalanceFcfa: Number(minWalletInput) || 0,
          ownerOrangeMoneyNumber: omNumberInput,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({
          type: 'error',
          text: data?.error || 'Impossible d’enregistrer la configuration.',
        });
        return;
      }
      setPolicy(data.policy);
      setFeedback({
        type: 'success',
        text: 'Règle de commission 20 % et numéro Orange Money enregistrés.',
      });
      await loadSummary();
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSubmitWalletAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAction) return;
    const token = await getAuthToken();
    if (!token) return;

    const amountNum = Math.round(Number(actionAmount));
    if (!Number.isFinite(amountNum) || amountNum < 100) {
      setFeedback({ type: 'error', text: 'Veuillez saisir un montant valide (min. 100 FCFA).' });
      return;
    }

    setSubmittingAction(true);
    setFeedback(null);
    try {
      const endpoint =
        activeAction.mode === 'topup'
          ? '/api/admin/courier-wallet/topup'
          : '/api/admin/courier-wallet/payout';

      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          courierId: activeAction.courier.courierId,
          amountFcfa: amountNum,
          method: actionMethod,
          reference: actionRef,
          note: actionNote,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setFeedback({
          type: 'error',
          text: data?.error || 'Opération refusée.',
        });
        return;
      }

      setFeedback({
        type: 'success',
        text:
          activeAction.mode === 'topup'
            ? `Recharge de ${formatFCFA(amountNum)} créditée sur le solde de ${activeAction.courier.courierName}.`
            : `Reversement de ${formatFCFA(amountNum)} enregistré pour ${activeAction.courier.courierName}.`,
      });
      setActiveAction(null);
      setActionRef('');
      setActionNote('');
      await loadSummary();
    } finally {
      setSubmittingAction(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 shadow-md">
          <span className="text-xs text-zinc-400 font-medium block">
            Vos Gains Plateforme (20 %)
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-[#FF4D00] mt-1 block">
            {formatFCFA(summary?.platformCommissionTotalFcfa ?? 0)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block font-mono tabular-nums">
            Sur {formatFCFA(summary?.totalGrossDeliveredFcfa ?? 0)} livrés
          </span>
        </div>

        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 shadow-md">
          <span className="text-xs text-zinc-400 font-medium block">
            Déjà Encaissé (OM + Prépayé)
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-emerald-400 mt-1 block">
            {formatFCFA(summary?.totalPlatformCollectedFcfa ?? 0)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block font-mono tabular-nums">
            Recharges : {formatFCFA(summary?.totalTopupsReceivedFcfa ?? 0)}
          </span>
        </div>

        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-2xl p-4 shadow-md">
          <span className="text-xs text-zinc-600 font-medium block">
            À Récupérer des Livreurs (Espèces)
          </span>
          <span
            className={`text-2xl font-black font-mono tabular-nums mt-1 block ${
              (summary?.pendingFromCouriersFcfa ?? 0) > 0 ? 'text-rose-600' : 'text-zinc-950'
            }`}
          >
            {formatFCFA(summary?.pendingFromCouriersFcfa ?? 0)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">
            Soldes négatifs sur courses espèces
          </span>
        </div>

        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-2xl p-4 shadow-md">
          <span className="text-xs text-zinc-600 font-medium block">
            Part 80 % OM à Reverser
          </span>
          <span className="text-2xl font-black font-mono tabular-nums text-zinc-950 mt-1 block">
            {formatFCFA(summary?.totalOwedToCouriersOrangeMoneyFcfa ?? 0)}
          </span>
          <span className="text-[11px] text-zinc-500 mt-1 block">
            {paydunyaConfigured
              ? `PayDunya actif (${paydunyaMode.toUpperCase()})`
              : 'Mode Orange Money direct'}
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/90 border-rose-500/40 text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2 font-semibold">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fermer la notification"
            className="px-2 py-1 text-zinc-300 hover:text-white font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* Pending Orange Money 20% Deposit Validation Queue */}
      {(() => {
        const pendingReqs = topupRequests.filter((r) => r.status === 'pending');
        const historyReqs = topupRequests.filter((r) => r.status !== 'pending');
        return (
          <div className="bg-white text-zinc-950 border-2 border-[#FF4D00]/40 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#FF4D00]" />
                  <span>
                    Demandes de Dépôt Orange Money (20 %) à Valider ({pendingReqs.length})
                  </span>
                </h3>
                <p className="text-xs text-zinc-600 mt-0.5">
                  Vérifiez la réception du transfert sur votre téléphone Orange Money avant de créditer et débloquer le livreur.
                </p>
              </div>
              {pendingReqs.length > 0 && (
                <span className="px-3 py-1 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold self-start sm:self-center">
                  {pendingReqs.length} en attente de validation
                </span>
              )}
            </div>

            {pendingReqs.length === 0 ? (
              <p className="text-xs text-zinc-500 py-1">
                Aucune déclaration de dépôt Orange Money en attente de validation pour le moment.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingReqs.map((reqItem) => {
                  const amountVal =
                    reviewAmounts[reqItem.id] !== undefined
                      ? reviewAmounts[reqItem.id]
                      : String(reqItem.amount_fcfa);
                  const isBusy = reviewingId === reqItem.id;
                  const isRejectOpen = rejectOpenId === reqItem.id;
                  return (
                    <div
                      key={reqItem.id}
                      className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200 space-y-3 text-xs"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-sm text-zinc-950">
                              {reqItem.courier_name}
                            </span>
                            <span className="font-mono text-zinc-600">
                              {reqItem.courier_phone}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[11px]">
                              <Clock className="w-3 h-3" /> En attente
                            </span>
                            {reqItem.order_tracking && (
                              <span className="px-2 py-0.5 rounded bg-zinc-950 text-white font-mono text-[11px] font-bold">
                                Course {reqItem.order_tracking}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-700">
                            <span>
                              Réf. SMS OM :{' '}
                              <strong className="font-mono text-zinc-950">
                                {reqItem.transaction_reference}
                              </strong>
                            </span>
                            <span>
                              Expéditeur OM :{' '}
                              <strong className="font-mono text-zinc-950">
                                {reqItem.sender_orange_money_number || reqItem.courier_phone}
                              </strong>
                            </span>
                            {reqItem.recipient_orange_money_number && (
                              <span>
                                Vers :{' '}
                                <strong className="font-mono text-[#FF4D00]">
                                  {reqItem.recipient_orange_money_number}
                                </strong>
                              </span>
                            )}
                          </div>
                          {reqItem.note && (
                            <p className="text-[11px] text-zinc-600 italic">« {reqItem.note} »</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-end gap-2 shrink-0">
                          <div>
                            <label
                              htmlFor={`review-amt-${reqItem.id}`}
                              className="text-[10px] font-bold text-zinc-600 block mb-0.5"
                            >
                              Montant vérifié (FCFA)
                            </label>
                            <input
                              id={`review-amt-${reqItem.id}`}
                              type="number"
                              min={50}
                              max={5000000}
                              step={50}
                              value={amountVal}
                              onChange={(e) =>
                                setReviewAmounts((prev) => ({
                                  ...prev,
                                  [reqItem.id]: e.target.value,
                                }))
                              }
                              disabled={isBusy}
                              className="w-32 min-h-[38px] px-2.5 py-1 bg-white border border-zinc-300 rounded-xl font-mono font-black text-zinc-950 tabular-nums"
                            />
                          </div>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReviewTopupRequest(reqItem, 'approve')}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl font-extrabold transition shadow-sm"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {isBusy ? 'Validation...' : 'Valider le dépôt (Créditer)'}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setRejectOpenId((prev) => (prev === reqItem.id ? null : reqItem.id))
                            }
                            className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-xl font-bold transition"
                          >
                            <XCircle className="w-4 h-4" /> Refuser
                          </button>
                        </div>
                      </div>

                      {isRejectOpen && (
                        <div className="pt-2 border-t border-zinc-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            placeholder="Motif du refus (ex: Transfert introuvable sur Orange Money)"
                            value={rejectReasonById[reqItem.id] || ''}
                            onChange={(e) =>
                              setRejectReasonById((prev) => ({
                                ...prev,
                                [reqItem.id]: e.target.value,
                              }))
                            }
                            className="flex-1 min-h-[38px] px-3 py-1.5 bg-white border border-rose-300 rounded-xl text-xs text-zinc-950"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReviewTopupRequest(reqItem, 'reject')}
                            className="min-h-[38px] px-4 py-1.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl font-extrabold text-xs"
                          >
                            Confirmer le refus
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {historyReqs.length > 0 && (
              <div className="pt-2 border-t border-zinc-200 space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 block">
                  Derniers dépôts traités ({historyReqs.length})
                </span>
                <div className="divide-y divide-zinc-100">
                  {historyReqs.slice(0, 5).map((h) => (
                    <div
                      key={h.id}
                      className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="text-zinc-700 truncate">
                        <strong className="text-zinc-950">{h.courier_name}</strong> · Réf{' '}
                        <span className="font-mono">{h.transaction_reference}</span>
                      </span>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          h.status === 'approved' ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {h.status === 'approved'
                          ? `Validé (+${formatFCFA(h.approved_amount_fcfa ?? h.amount_fcfa)})`
                          : 'Refusé'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Real Collection Settings (Orange Money Number + Prepaid Cash Lock) */}
      <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-4">
          <div>
            <h3 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#FF4D00]" />
              Configuration d’Encaissement Réel (20 % Plateforme / 80 % Livreur)
            </h3>
            <p className="text-xs text-zinc-600 mt-0.5">
              Définissez votre numéro Orange Money récepteur et activez le blocage automatique des livreurs sans crédit sur les courses en espèces.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSummary()}
            disabled={loading}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 rounded-xl text-xs font-bold transition self-start sm:self-center whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>

        <form onSubmit={handleSavePolicy} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs items-end">
          <div>
            <label htmlFor="bko-owner-om-number" className="font-bold text-zinc-800 block mb-1">
              Votre Numéro Orange Money (Mali)
            </label>
            <input
              id="bko-owner-om-number"
              type="tel"
              placeholder="+223 76 00 00 00"
              value={omNumberInput}
              onChange={(e) => setOmNumberInput(e.target.value)}
              disabled={!isPrimaryAdmin}
              className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 font-mono outline-hidden focus:bg-white focus:border-[#FF4D00]"
            />
          </div>

          <div>
            <label htmlFor="bko-min-wallet-fcfa" className="font-bold text-zinc-800 block mb-1">
              Solde minimum espèces (FCFA)
            </label>
            <input
              id="bko-min-wallet-fcfa"
              type="number"
              step={100}
              min={-50000}
              max={100000}
              value={minWalletInput}
              onChange={(e) => setMinWalletInput(e.target.value)}
              disabled={!isPrimaryAdmin}
              className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 font-mono tabular-nums outline-hidden focus:bg-white focus:border-[#FF4D00]"
            />
          </div>

          <div className="flex flex-col sm:flex-row md:flex-col lg:flex-row items-start sm:items-center justify-between gap-3">
            <label
              htmlFor="bko-require-positive-wallet"
              className="flex items-center gap-2 cursor-pointer font-semibold text-zinc-800 select-none"
            >
              <input
                id="bko-require-positive-wallet"
                type="checkbox"
                checked={requirePositiveCash}
                onChange={(e) => setRequirePositiveCash(e.target.checked)}
                disabled={!isPrimaryAdmin}
                className="h-4 w-4 rounded accent-[#FF4D00]"
              />
              <span>Exiger solde prépayé pour espèces</span>
            </label>

            {isPrimaryAdmin && (
              <button
                type="submit"
                disabled={savingPolicy}
                className="min-h-[42px] px-4 py-2 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white font-extrabold rounded-xl transition whitespace-nowrap"
              >
                {savingPolicy ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            )}
          </div>
        </form>

        {policy.ownerOrangeMoneyNumber && (
          <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center gap-x-6 gap-y-1 text-[11px] text-zinc-600">
            <span>
              Numéro Orange Money de recharge livreurs :{' '}
              <strong className="font-mono text-zinc-950">{policy.ownerOrangeMoneyNumber}</strong>
            </span>
          </div>
        )}
      </div>

      {/* Inline Wallet Action Form (Top-Up or Payout) */}
      {activeAction && (
        <form
          onSubmit={handleSubmitWalletAction}
          className="bg-zinc-950 border border-[#FF4D00]/50 text-white rounded-3xl p-5 space-y-4 shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
            <h4 className="text-sm font-extrabold flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#FF4D00]" />
              {activeAction.mode === 'topup'
                ? `Créditer le solde prépayé — ${activeAction.courier.courierName}`
                : `Enregistrer un reversement 80 % OM — ${activeAction.courier.courierName}`}
            </h4>
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="text-xs text-zinc-400 hover:text-white font-bold px-2 py-1"
            >
              Annuler
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="bko-wallet-amount" className="text-zinc-300 font-semibold block mb-1">
                Montant (FCFA) *
              </label>
              <input
                id="bko-wallet-amount"
                type="number"
                required
                min={100}
                step={100}
                value={actionAmount}
                onChange={(e) => setActionAmount(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white font-mono tabular-nums outline-hidden focus:border-[#FF4D00]"
              />
            </div>

            {activeAction.mode === 'topup' && (
              <div>
                <label htmlFor="bko-wallet-method" className="text-zinc-300 font-semibold block mb-1">
                  Mode reçu
                </label>
                <select
                  id="bko-wallet-method"
                  value={actionMethod}
                  onChange={(e) => setActionMethod(e.target.value as 'orange_money' | 'especes')}
                  className="w-full min-h-[40px] px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white outline-hidden"
                >
                  <option value="orange_money">Orange Money</option>
                  <option value="especes">Espèces en agence</option>
                </select>
              </div>
            )}

            <div>
              <label htmlFor="bko-wallet-ref" className="text-zinc-300 font-semibold block mb-1">
                Référence transaction (OM / Reçu)
              </label>
              <input
                id="bko-wallet-ref"
                type="text"
                placeholder="Ex: OM-2026-88412"
                value={actionRef}
                onChange={(e) => setActionRef(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white font-mono outline-hidden focus:border-[#FF4D00]"
              />
            </div>

            <div>
              <label htmlFor="bko-wallet-note" className="text-zinc-300 font-semibold block mb-1">
                Note (optionnel)
              </label>
              <input
                id="bko-wallet-note"
                type="text"
                placeholder="Ex: Recharge hebdomadaire"
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white outline-hidden focus:border-[#FF4D00]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submittingAction}
              className="min-h-[42px] px-5 py-2 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs transition"
            >
              {submittingAction
                ? 'Validation...'
                : activeAction.mode === 'topup'
                ? 'Valider la recharge'
                : 'Confirmer le reversement'}
            </button>
          </div>
        </form>
      )}

      {/* Per-Courier 80% / 20% Ledger Table */}
      <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-zinc-950">
              Portefeuilles Livreurs &amp; Part Plateforme ({ledgers.length})
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Chaque course en espèces déduit automatiquement vos 20 % du solde prépayé du livreur.
            </p>
          </div>
        </div>

        {ledgers.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            Aucun livreur enregistré pour le moment.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-bold">
                  <th className="py-3 px-4">Livreur</th>
                  <th className="py-3 px-4 text-right">Part (L/P)</th>
                  <th className="py-3 px-4 text-right">Courses</th>
                  <th className="py-3 px-4 text-right">Vos 20 % Générés</th>
                  <th className="py-3 px-4 text-right">Solde Prépayé</th>
                  <th className="py-3 px-4 text-right">Dû au Livreur (OM)</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {ledgers.map((l) => (
                  <tr key={l.courierId} className="hover:bg-zinc-50/80 transition">
                    <td className="py-3 px-4">
                      <span className="font-bold text-zinc-950 block">{l.courierName}</span>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {l.courierPhone} · {l.courierStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-700">
                      {l.commissionRatePercent}% / {l.platformRatePercent}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-zinc-700">
                      {l.completedDeliveries} ({l.cashDeliveriesCount} esp · {l.orangeMoneyDeliveriesCount} OM)
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-[#FF4D00]">
                      {formatFCFA(l.platformCommissionTotalFcfa)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-black ${
                        l.walletBalanceFcfa < 0
                          ? 'text-rose-600'
                          : l.walletBalanceFcfa > 0
                          ? 'text-emerald-700'
                          : 'text-zinc-600'
                      }`}
                    >
                      {formatFCFA(l.walletBalanceFcfa)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-zinc-800">
                      {formatFCFA(l.netOwedToCourierFcfa)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveAction({ mode: 'topup', courier: l });
                            setActionAmount(l.walletBalanceFcfa < 0 ? String(Math.abs(l.walletBalanceFcfa)) : '5000');
                          }}
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 bg-zinc-950 hover:bg-[#FF4D00] text-white rounded-lg text-[11px] font-bold transition whitespace-nowrap"
                        >
                          <ArrowUpRight className="w-3 h-3" /> Créditer
                        </button>
                        {l.netOwedToCourierFcfa > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveAction({ mode: 'payout', courier: l });
                              setActionAmount(String(l.netOwedToCourierFcfa));
                            }}
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold transition whitespace-nowrap"
                          >
                            <Send className="w-3 h-3" /> Reverser
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Wallet Movements */}
      {events.length > 0 && (
        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-3 shadow-md">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-600">
            Journal des Recharges &amp; Reversements ({events.length})
          </h4>
          <div className="divide-y divide-zinc-100">
            {events.slice(0, 15).map((ev) => (
              <div
                key={ev.id}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-bold text-zinc-950">
                    {ev.event_type === 'wallet_topup'
                      ? 'Recharge solde livreur'
                      : 'Reversement Orange Money'}
                    {ev.courier_name ? ` — ${ev.courier_name}` : ''}
                  </span>
                  <p className="text-[11px] text-zinc-500 truncate">
                    {ev.note}
                    {ev.reference ? ` · Réf: ${ev.reference}` : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span
                    className={`font-mono tabular-nums font-black ${
                      ev.event_type === 'wallet_topup' ? 'text-emerald-700' : 'text-zinc-950'
                    }`}
                  >
                    {ev.event_type === 'wallet_topup' ? '+' : '-'}
                    {formatFCFA(ev.amount_fcfa)}
                  </span>
                  <span className="block text-[10px] font-mono tabular-nums text-zinc-400">
                    {new Date(ev.created_at).toLocaleDateString('fr-FR')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
