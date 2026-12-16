import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { formatFCFA } from '../../lib/currency';
import {
  DEFAULT_COURIER_COMMISSION_PERCENT,
  computeOrderCommissionSplit,
  type CourierFinancialLedger,
  type CourierTopupRequest,
  type CourierWalletEvent,
  type WalletMissionBlockInfo,
  type WalletPolicyConfig,
} from '../../lib/commission';
import { estimateBamakoDistanceAndDuration } from '../../lib/zones';
import { getOrderStatusLabel, parseOrderServiceInfo } from '../../lib/tracking';
import { canCourierAcceptMissions, canAccessSpace } from '../../lib/security';
import {
  getCoordinatesForZone,
  haversineDistanceKm,
  isValidCoordinatePair,
} from '../../lib/geolocation';
import { apiFetch, isCapacitorNativeRuntime } from '../../lib/apiClient';
import {
  openNativeLocationSettings,
  requestCurrentGpsPosition,
  startCourierGpsTracking,
} from '../../lib/nativeGps';
import { DeliveryLiveMap } from '../../components/maps/DeliveryLiveMap';
import { OrderPhotosViewer } from '../../components/orders/OrderPhotosViewer';
import { formatMaliDateISO, getMaliNowParts } from '../../lib/scheduling';
import {
  Bike,
  Clock,
  CheckCircle2,
  AlertCircle,
  MapPin,
  Phone,
  DollarSign,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  FileText,
  KeyRound,
  X,
  Navigation,
  Power,
  RefreshCw,
  Crosshair,
  Map as MapIcon,
  ArrowRight,
  Wallet,
  Car,
  Package,
  Users,
  CalendarClock,
  Ban,
  Flag,
  Scale,
  Ruler,
  Copy,
  Check,
  Smartphone,
  Lock,
} from 'lucide-react';
import { CourierAvailabilityWindow, Order, OrderServiceType } from '../../types';

export const CourierPortal: React.FC = () => {
  const { currentUser, userCourierProfile, getAuthToken } = useAuth();
  const {
    orders,
    couriers,
    liveLocationsByCourierId,
    orderRefusals,
    courierAvailabilityWindows,
    updateOrderStatus,
    acceptMission,
    refuseMission,
    saveCourierAvailability,
    confirmDeliveryOtp,
    setCourierOnline,
    updateCourierLocation,
    sendCourierLocationBatch,
    refreshFromSupabase,
  } = useData();

  const [activeTab, setActiveTab] = useState<'available' | 'active' | 'availability' | 'earnings'>('available');
  const [missionServiceFilter, setMissionServiceFilter] = useState<'all' | OrderServiceType>('all');
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [refusalTargetOrder, setRefusalTargetOrder] = useState<Order | null>(null);
  const [refusalReason, setRefusalReason] = useState('');
  const [refusalSubmitting, setRefusalSubmitting] = useState(false);

  const [availDate, setAvailDate] = useState(() => formatMaliDateISO());
  const [availStart, setAvailStart] = useState('08:00');
  const [availEnd, setAvailEnd] = useState('18:00');
  const [availIsAvailable, setAvailIsAvailable] = useState(true);
  const [availNotes, setAvailNotes] = useState('');
  const [availSaving, setAvailSaving] = useState(false);
  const [isGpsSharingEnabled, setIsGpsSharingEnabled] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [gpsMode, setGpsMode] = useState<'native-background' | 'web-foreground' | 'stopped' | 'error'>('stopped');
  const [gpsQueuedCount, setGpsQueuedCount] = useState(0);
  const [expandedAvailableMapOrderId, setExpandedAvailableMapOrderId] = useState<string | null>(null);
  const [walletLedger, setWalletLedger] = useState<CourierFinancialLedger | null>(null);
  const [walletEvents, setWalletEvents] = useState<CourierWalletEvent[]>([]);
  const [walletPolicy, setWalletPolicy] = useState<WalletPolicyConfig | null>(null);
  const [topupRequests, setTopupRequests] = useState<CourierTopupRequest[]>([]);
  const [reservedCommissionFcfa, setReservedCommissionFcfa] = useState<number>(0);
  const [availableBalanceFcfa, setAvailableBalanceFcfa] = useState<number>(0);

  // Orange Money 20% blocking & deposit request modal
  const [walletBlockModal, setWalletBlockModal] = useState<WalletMissionBlockInfo | null>(null);
  const [depositAmountInput, setDepositAmountInput] = useState('500');
  const [depositSenderPhone, setDepositSenderPhone] = useState('');
  const [depositRefInput, setDepositRefInput] = useState('');
  const [depositNoteInput, setDepositNoteInput] = useState('');
  const [depositSubmitting, setDepositSubmitting] = useState(false);
  const [depositFeedback, setDepositFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedOmNumber, setCopiedOmNumber] = useState(false);

  // Modal for universal 4-digit Client OTP verification
  const [otpModalOrder, setOtpModalOrder] = useState<Order | null>(null);
  const [otpInputCode, setOtpInputCode] = useState('');
  const [otpSubmitting, setOtpSubmitting] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  const fetchWalletSummary = React.useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    try {
      const res = await apiFetch('/api/wallet/summary', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setWalletLedger(data.ledger || null);
        setWalletEvents(Array.isArray(data.walletEvents) ? data.walletEvents : []);
        setWalletPolicy(data.policy || null);
        setTopupRequests(Array.isArray(data.topupRequests) ? data.topupRequests : []);
        setReservedCommissionFcfa(Number(data.reservedInProgressCommissionFcfa || 0));
        setAvailableBalanceFcfa(
          Number.isFinite(Number(data.availableBalanceFcfa))
            ? Number(data.availableBalanceFcfa)
            : Number(data.ledger?.walletBalanceFcfa || 0)
        );
      }
    } catch {
      // ignore transient network errors
    }
  }, [getAuthToken]);

  React.useEffect(() => {
    if (!currentUser || !canAccessSpace(currentUser.role, 'courier')) return;
    void fetchWalletSummary();
    const handleFocusRefresh = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void fetchWalletSummary();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleFocusRefresh);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleFocusRefresh);
      }
    };
  }, [currentUser, fetchWalletSummary]);

  if (!currentUser || !canAccessSpace(currentUser.role, 'courier')) {
    return (
      <div className="bg-zinc-950 border border-rose-500/40 rounded-3xl p-6 text-center text-rose-200 text-xs">
        Accès refusé : espace strictement réservé aux livreurs.
      </div>
    );
  }

  const activeCourier =
    couriers.find(
      (c) => c.user_id === currentUser.id || (userCourierProfile?.id && c.id === userCourierProfile.id)
    ) || userCourierProfile;

  const isApproved = canCourierAcceptMissions(activeCourier);
  const commissionRate = (activeCourier?.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT) / 100;

  // Live GPS position sharing (Capacitor Background Geolocation on native + Web Geolocation fallback)
  React.useEffect(() => {
    if (!isApproved || !isGpsSharingEnabled) return;
    let cancelled = false;
    let stopTracking: (() => Promise<void>) | undefined;

    void startCourierGpsTracking({
      onFix: (point) =>
        updateCourierLocation(point.lat, point.lng, {
          heading: point.heading,
          speedKmh: point.speedKmh,
          accuracyMeters: point.accuracyMeters,
          recordedAt: point.recordedAt,
          isBackground: point.isBackground,
        }),
      onBatchFlush: (points) => sendCourierLocationBatch(points),
      onStatusChange: (status) => {
        if (cancelled) return;
        setGpsMode(status.mode);
        setGpsQueuedCount(status.queuedCount);
        setGpsNotice(status.message);
      },
    }).then((stopFn) => {
      if (cancelled) {
        void stopFn();
      } else {
        stopTracking = stopFn;
      }
    });

    return () => {
      cancelled = true;
      if (stopTracking) {
        void stopTracking();
      }
    };
  }, [isApproved, isGpsSharingEnabled, updateCourierLocation, sendCourierLocationBatch]);

  const handleManualGpsRefresh = async () => {
    const gpsRes = await requestCurrentGpsPosition();
    if (!gpsRes.ok || !gpsRes.point) {
      setGpsMode('error');
      setGpsNotice(
        gpsRes.errorMessage ||
          'Autorisation GPS refusée. Distance estimée depuis votre commune.'
      );
      return;
    }

    const pt = gpsRes.point;
    await updateCourierLocation(pt.lat, pt.lng, {
      heading: pt.heading,
      speedKmh: pt.speedKmh,
      accuracyMeters: pt.accuracyMeters,
      recordedAt: pt.recordedAt,
      isBackground: pt.isBackground,
    });
    setIsGpsSharingEnabled(true);
    setGpsNotice(`Position actualisée (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`);
  };

  const liveCourierLoc = activeCourier ? liveLocationsByCourierId[activeCourier.id] : undefined;
  const courierCurrentCoords = isValidCoordinatePair(liveCourierLoc?.lat, liveCourierLoc?.lng)
    ? { lat: Number(liveCourierLoc!.lat), lng: Number(liveCourierLoc!.lng) }
    : isValidCoordinatePair(activeCourier?.current_lat, activeCourier?.current_lng)
    ? { lat: Number(activeCourier!.current_lat), lng: Number(activeCourier!.current_lng) }
    : activeCourier?.commune
    ? getCoordinatesForZone(activeCourier.commune)
    : null;

  const refusedOrderIds = new Set(
    orderRefusals
      .filter((r) => !activeCourier || r.courier_id === activeCourier.id)
      .map((r) => r.order_id)
  );

  // Available missions: only visible if courier is approved, not rejected by compliance, and not refused by this courier
  const availableOrders = isApproved
    ? orders
        .filter(
          (o) =>
            (o.status === 'en_attente' || o.status === 'confirmee') &&
            !o.courier_id &&
            o.compliance_status !== 'rejected' &&
            !refusedOrderIds.has(o.id)
        )
        .sort((a, b) => {
          if (!courierCurrentCoords) return 0;
          const aPickup = isValidCoordinatePair(a.pickup_lat, a.pickup_lng)
            ? { lat: Number(a.pickup_lat), lng: Number(a.pickup_lng) }
            : getCoordinatesForZone(a.pickup_commune, a.pickup_quartier);
          const bPickup = isValidCoordinatePair(b.pickup_lat, b.pickup_lng)
            ? { lat: Number(b.pickup_lat), lng: Number(b.pickup_lng) }
            : getCoordinatesForZone(b.pickup_commune, b.pickup_quartier);
          return haversineDistanceKm(courierCurrentCoords, aPickup) - haversineDistanceKm(courierCurrentCoords, bPickup);
        })
    : [];

  const myAvailabilityWindows = activeCourier
    ? courierAvailabilityWindows
        .filter((w) => w.courier_id === activeCourier.id)
        .sort((a, b) => `${a.slot_date}T${a.start_time}`.localeCompare(`${b.slot_date}T${b.start_time}`))
    : [];

  const maliNow = getMaliNowParts();

  // Active missions assigned to this courier
  const myActiveOrders = activeCourier
    ? orders.filter(
        (o) => o.courier_id === activeCourier.id && o.status !== 'livree' && o.status !== 'annulee'
      )
    : [];

  // Completed missions history
  const completedMissions = activeCourier
    ? orders.filter((o) => o.courier_id === activeCourier.id && o.status === 'livree')
    : [];

  const availableColisCount = availableOrders.filter(
    (o) => !parseOrderServiceInfo(o).isTaxi
  ).length;
  const availableTaxiCount = availableOrders.length - availableColisCount;
  const filteredAvailableOrders =
    missionServiceFilter === 'all'
      ? availableOrders
      : availableOrders.filter(
          (o) => parseOrderServiceInfo(o).serviceType === missionServiceFilter
        );

  const activeColisCount = myActiveOrders.filter(
    (o) => !parseOrderServiceInfo(o).isTaxi
  ).length;
  const activeTaxiCount = myActiveOrders.length - activeColisCount;
  const filteredActiveOrders =
    missionServiceFilter === 'all'
      ? myActiveOrders
      : myActiveOrders.filter(
          (o) => parseOrderServiceInfo(o).serviceType === missionServiceFilter
        );

  const otpOrderInfo = otpModalOrder ? parseOrderServiceInfo(otpModalOrder) : null;

  const totalEarnedFCFA = completedMissions.reduce(
    (sum, o) => sum + Math.round(o.delivery_fee_fcfa * commissionRate),
    0
  );

  const openWalletBlockModal = (block: WalletMissionBlockInfo) => {
    const suggestedAmount = Math.max(
      50,
      block.minimumDepositRequiredFcfa || block.requiredPlatformShareFcfa || 500
    );
    setWalletBlockModal(block);
    setDepositAmountInput(String(suggestedAmount));
    setDepositSenderPhone(activeCourier?.phone || '');
    setDepositRefInput('');
    setDepositNoteInput('');
    setDepositFeedback(null);
    setCopiedOmNumber(false);
  };

  const openProactiveDepositModal = () => {
    const currentBal = walletLedger?.walletBalanceFcfa ?? 0;
    const minBal = walletPolicy?.minWalletBalanceFcfa ?? 0;
    const needed = Math.max(500, minBal - availableBalanceFcfa + 500);
    openWalletBlockModal({
      message:
        'Envoyez votre dépôt prépayé (20 % commission plateforme) sur le numéro Orange Money de l’administration puis déclarez la référence ci-dessous.',
      orderId: '',
      deliveryFeeFcfa: 0,
      courierRatePercent: Math.round(commissionRate * 100),
      platformRatePercent: 100 - Math.round(commissionRate * 100),
      requiredPlatformShareFcfa: 0,
      walletBalanceFcfa: currentBal,
      reservedInProgressCommissionFcfa: reservedCommissionFcfa,
      availableBalanceFcfa,
      minWalletBalanceFcfa: minBal,
      minimumDepositRequiredFcfa: Math.max(500, needed),
      ownerOrangeMoneyNumber: walletPolicy?.ownerOrangeMoneyNumber || '',
      pendingDeposit: topupRequests.find((r) => r.status === 'pending') || null,
    });
  };

  const handleCopyOmNumber = async (num: string) => {
    if (!num) return;
    try {
      await navigator.clipboard.writeText(num);
      setCopiedOmNumber(true);
      setTimeout(() => setCopiedOmNumber(false), 2000);
    } catch {
      // clipboard fallback unavailable
    }
  };

  const handleSubmitTopupRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walletBlockModal) return;
    const token = await getAuthToken();
    if (!token) {
      setDepositFeedback({ type: 'error', text: 'Session expirée. Veuillez vous reconnecter.' });
      return;
    }
    const parsedAmount = Math.round(Number(depositAmountInput));
    if (!Number.isFinite(parsedAmount) || parsedAmount < 50) {
      setDepositFeedback({ type: 'error', text: 'Montant minimum requis : 50 FCFA.' });
      return;
    }
    if (depositRefInput.trim().length < 3) {
      setDepositFeedback({
        type: 'error',
        text: 'Saisissez la référence exacte du SMS Orange Money (min. 3 caractères).',
      });
      return;
    }

    setDepositSubmitting(true);
    setDepositFeedback(null);
    try {
      const res = await apiFetch('/api/courier/wallet/topup-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          amountFcfa: parsedAmount,
          senderPhone: depositSenderPhone.trim(),
          transactionReference: depositRefInput.trim(),
          orderId: walletBlockModal.orderId || undefined,
          orderTracking: walletBlockModal.trackingNumber || undefined,
          requiredCommissionFcfa: walletBlockModal.requiredPlatformShareFcfa || undefined,
          note: depositNoteInput.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setDepositFeedback({
          type: 'error',
          text: data?.error || 'Impossible d’envoyer la demande de validation.',
        });
        return;
      }

      setWalletBlockModal((prev) => (prev ? { ...prev, pendingDeposit: data.request } : null));
      setDepositRefInput('');
      setDepositNoteInput('');
      setDepositFeedback({
        type: 'success',
        text: 'Dépôt déclaré ! L’administrateur a été notifié pour valider et débloquer votre livraison.',
      });
      await fetchWalletSummary();
    } finally {
      setDepositSubmitting(false);
    }
  };

  const handleAccept = async (orderId: string) => {
    if (!activeCourier || !isApproved) return;
    setActionMessage(null);
    const result = await acceptMission(orderId, activeCourier.id);
    if (result.success) {
      setActionMessage({ type: 'success', text: result.message });
      setActiveTab('active');
      void fetchWalletSummary();
    } else if (result.errorCode === 'INSUFFICIENT_WALLET_BALANCE' && result.walletBlock) {
      openWalletBlockModal(result.walletBlock);
      setActionMessage({ type: 'error', text: result.message });
      void fetchWalletSummary();
    } else {
      setActionMessage({ type: 'error', text: result.message });
      void fetchWalletSummary();
    }
  };

  const handleAdvanceStatus = async (
    orderId: string,
    newStatus: 'recuperation_effectuee' | 'en_livraison',
    note: string
  ) => {
    setActionMessage(null);
    const result = await updateOrderStatus(orderId, newStatus, note);
    if (result.success) {
      setActionMessage({
        type: 'success',
        text:
          newStatus === 'en_livraison'
            ? 'Livraison démarrée avec succès !'
            : 'Récupération confirmée avec succès !',
      });
      void fetchWalletSummary();
      return;
    }
    if (result.errorCode === 'INSUFFICIENT_WALLET_BALANCE' && result.walletBlock) {
      openWalletBlockModal(result.walletBlock);
      setActionMessage({
        type: 'error',
        text: result.walletBlock.message || result.message || 'Livraison bloquée : dépôt 20 % requis.',
      });
      void fetchWalletSummary();
      return;
    }
    setActionMessage({
      type: 'error',
      text: result.message || 'Impossible de mettre à jour la course.',
    });
  };

  const handleOpenRefusalModal = (order: Order) => {
    setRefusalTargetOrder(order);
    setRefusalReason('');
  };

  const handleSubmitRefusal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refusalTargetOrder) return;
    setRefusalSubmitting(true);
    setActionMessage(null);
    const res = await refuseMission(refusalTargetOrder.id, refusalReason.trim() || undefined);
    setRefusalSubmitting(false);
    setActionMessage({
      type: res.success ? 'success' : 'error',
      text: res.message,
    });
    if (res.success) {
      setRefusalTargetOrder(null);
      setRefusalReason('');
    }
  };

  const handleSaveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCourier) return;
    setAvailSaving(true);
    setActionMessage(null);
    const res = await saveCourierAvailability({
      slot_date: availDate,
      start_time: availStart,
      end_time: availEnd,
      is_available: availIsAvailable,
      notes: availNotes.trim() || undefined,
      courierId: activeCourier.id,
    });
    setAvailSaving(false);
    if (res.success) {
      setAvailNotes('');
      setActionMessage({
        type: 'success',
        text: `Disponibilité enregistrée pour le ${availDate} (${availStart}–${availEnd} UTC+0 Mali).`,
      });
    } else {
      setActionMessage({
        type: 'error',
        text: res.error || 'Impossible d’enregistrer cette disponibilité.',
      });
    }
  };

  const handleToggleWindowAvailability = async (w: CourierAvailabilityWindow) => {
    if (!activeCourier) return;
    const res = await saveCourierAvailability({
      slot_date: w.slot_date,
      start_time: w.start_time,
      end_time: w.end_time,
      is_available: !w.is_available,
      notes: w.notes,
      courierId: activeCourier.id,
    });
    setActionMessage({
      type: res.success ? 'success' : 'error',
      text: res.success
        ? `Créneau ${w.slot_date} (${w.start_time}–${w.end_time}) marqué ${!w.is_available ? 'disponible' : 'indisponible'}.`
        : res.error || 'Erreur lors de la mise à jour du créneau.',
    });
  };

  const handleOpenOtpModal = (order: Order) => {
    setOtpModalOrder(order);
    setOtpInputCode('');
    setOtpError(null);
  };

  const handleConfirmOtpDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpModalOrder || !activeCourier) return;
    if (otpInputCode.trim().length !== 4) {
      setOtpError('Le code OTP client doit comporter exactement 4 chiffres.');
      return;
    }

    setOtpSubmitting(true);
    setOtpError(null);

    const result = await confirmDeliveryOtp(
      otpModalOrder.id,
      activeCourier.id,
      otpInputCode.trim()
    );

    setOtpSubmitting(false);

    if (result.success) {
      setActionMessage({ type: 'success', text: result.message });
      setOtpModalOrder(null);
      setOtpInputCode('');
      void fetchWalletSummary();
    } else {
      setOtpError(result.message);
    }
  };

  const isInfoRequired =
    activeCourier?.status === 'info_requise' ||
    (activeCourier?.status === 'en_attente' &&
      typeof activeCourier?.rejection_reason === 'string' &&
      activeCourier.rejection_reason.startsWith('[INFOS REQUISES]'));

  const infoRequestMessage = activeCourier?.rejection_reason
    ? activeCourier.rejection_reason.replace(/^\[INFOS REQUISES\]\s*/i, '').trim()
    : '';

  // Gate 1: En attente de validation ou Informations complémentaires requises
  if (!activeCourier || activeCourier.status === 'en_attente' || activeCourier.status === 'info_requise') {
    return (
      <div className="max-w-2xl mx-auto py-2 pb-8">
        <div className="rounded-3xl bg-zinc-950 border border-zinc-800 overflow-hidden shadow-2xl">
          <div className="p-6 sm:p-8 border-b border-zinc-800/90 text-center space-y-4">
            <div
              className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto border ${
                isInfoRequired
                  ? 'bg-[#FF4D00]/15 border-[#FF4D00]/40 text-[#FF4D00]'
                  : 'bg-zinc-900 border-zinc-700 text-[#FF4D00]'
              }`}
            >
              {isInfoRequired ? <AlertCircle className="w-8 h-8" /> : <Clock className="w-8 h-8" />}
            </div>

            <div className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
              {isInfoRequired
                ? 'Statut · Informations complémentaires requises'
                : 'Statut · En attente de validation'}
            </div>

            <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight text-balance">
              {isInfoRequired
                ? 'Complément d’informations requis par l’administration'
                : "Votre compte livreur est en cours d'examen"}
            </h2>

            {isInfoRequired && infoRequestMessage ? (
              <div className="bg-zinc-900 border border-[#FF4D00]/40 rounded-2xl p-4 text-left text-xs text-zinc-200 space-y-1">
                <div className="font-bold uppercase tracking-wider text-[11px] text-[#FF4D00]">
                  Message de l’administrateur
                </div>
                <p className="leading-relaxed text-white font-medium">{infoRequestMessage}</p>
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-md mx-auto">
                Bienvenue chez <strong className="text-white">BKO-Livraison</strong>. Votre pièce d&apos;identité et vos informations de véhicule sont vérifiées par l&apos;administrateur avant l&apos;activation de vos accès missions.
              </p>
            )}
          </div>

          <div className="bg-white text-zinc-950 p-6 sm:p-7 space-y-4">
            <div className="rounded-2xl bg-zinc-50 p-4 border border-zinc-200 text-left text-xs space-y-2.5">
              <h3 className="font-extrabold text-zinc-950 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#FF4D00]" /> Dossier soumis pour vérification
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-zinc-600">
                <p>
                  Nom : <strong className="text-zinc-950">{activeCourier?.full_name || currentUser?.full_name}</strong>
                </p>
                <p>
                  Téléphone : <strong className="text-zinc-950 font-mono">{activeCourier?.phone || currentUser?.phone}</strong>
                </p>
                <p>
                  Véhicule : <strong className="text-zinc-950 uppercase">{activeCourier?.vehicle_type || 'Moto'}</strong>
                </p>
                <p>
                  Immatriculation : <strong className="text-zinc-950 font-mono">{activeCourier?.vehicle_plate || 'N/A'}</strong>
                </p>
                {activeCourier?.driver_license_number &&
                  !['N/A', 'NON_REQUIS'].includes(activeCourier.driver_license_number) && (
                    <p>
                      Permis N° :{' '}
                      <strong className="text-zinc-950 font-mono">{activeCourier.driver_license_number}</strong>
                    </p>
                  )}
                <p>
                  Pièce ID :{' '}
                  <strong className="text-zinc-950 font-mono">
                    {activeCourier?.id_document_type || 'NINA'} · {activeCourier?.id_document_number || 'Fourni'}
                  </strong>
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-zinc-950 rounded-2xl text-zinc-200 text-xs flex items-center gap-2.5 text-left">
              <ShieldAlert className="w-5 h-5 shrink-0 text-[#FF4D00]" />
              <span>
                <strong className="text-white">Contrôle de sécurité actif :</strong> Un livreur non approuvé ne peut ni voir ni accepter de courses.
              </span>
            </div>

            <button
              type="button"
              onClick={() => refreshFromSupabase()}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#FF4D00] hover:bg-orange-500 text-white rounded-xl text-xs font-extrabold transition shadow-lg shadow-orange-950/20 active:scale-[0.98]"
            >
              <RefreshCw className="w-4 h-4" /> Vérifier si ma candidature a été acceptée
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Gate 2: Rejeté ou Suspendu
  if (activeCourier.status === 'rejete' || activeCourier.status === 'suspendu') {
    return (
      <div className="max-w-xl mx-auto py-2 pb-8">
        <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-8 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 mx-auto">
            <AlertCircle className="w-8 h-8" />
          </div>
          <div className="text-[11px] font-bold uppercase tracking-widest text-rose-400">
            Statut · {activeCourier.status === 'rejete' ? 'Rejeté' : 'Suspendu'}
          </div>
          <h2 className="text-xl font-extrabold text-white tracking-tight">
            Accès aux livraisons {activeCourier.status === 'rejete' ? 'Refusé' : 'Suspendu'}
          </h2>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            {activeCourier.rejection_reason ||
              'Veuillez contacter la direction BKO-Livraison à Hamdallaye ACI 2000.'}
          </p>
        </div>
      </div>
    );
  }

  const isOnline = activeCourier.is_online !== false;
  const firstName = (activeCourier.full_name || 'Coursier').trim().split(' ')[0];

  // Approved Courier Operational Dashboard
  return (
    <div className="space-y-6 pb-8">
      {/* Zone Cockpit Terrain (Noir Obsidienne + Orange BKO + Statut Disponibilité) */}
      <section className="relative overflow-hidden rounded-3xl bg-zinc-950 border border-zinc-800/90 p-5 sm:p-7 shadow-2xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 h-64 w-64 rounded-full bg-[#FF4D00]/15 blur-3xl"
        />

        <div className="relative z-10 flex flex-col gap-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
            {/* Courier identity & real metadata */}
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              {activeCourier.profile_photo_url && activeCourier.profile_photo_url.startsWith('data:image/') ? (
                <img
                  src={activeCourier.profile_photo_url}
                  alt={activeCourier.full_name}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-2xl object-cover border-2 border-[#FF4D00] shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-2xl bg-[#FF4D00]/15 border border-[#FF4D00]/40 flex items-center justify-center text-[#FF4D00] shrink-0">
                  <Bike className="w-7 h-7" />
                </div>
              )}

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1 font-bold text-[#FF4D00]">
                    <ShieldCheck className="w-3.5 h-3.5" /> Livreur approuvé
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="uppercase font-semibold text-zinc-300">
                    {activeCourier.vehicle_type} ({activeCourier.vehicle_plate})
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{activeCourier.commune}</span>
                </div>

                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                  Terrain, {firstName}
                </h1>

                {(gpsNotice || gpsQueuedCount > 0) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {gpsNotice && (
                      <p className="text-[11px] font-mono text-zinc-400 truncate">{gpsNotice}</p>
                    )}
                    {gpsMode === 'native-background' && isGpsSharingEnabled && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-bold">
                        Arrière-plan actif
                      </span>
                    )}
                    {gpsQueuedCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-mono font-bold">
                        {gpsQueuedCount} pt(s) en file hors-ligne
                      </span>
                    )}
                    {gpsMode === 'error' && isCapacitorNativeRuntime() && (
                      <button
                        type="button"
                        onClick={() => void openNativeLocationSettings()}
                        className="text-[11px] font-bold text-[#FF4D00] underline"
                      >
                        Ouvrir réglages GPS
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Availability & GPS field controls */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCourierOnline(activeCourier.id, !isOnline)}
                aria-pressed={isOnline}
                className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold border transition active:scale-[0.98] whitespace-nowrap ${
                  isOnline
                    ? 'bg-emerald-500 text-zinc-950 border-emerald-400 shadow-lg shadow-emerald-950/30 hover:bg-emerald-400'
                    : 'bg-zinc-900 text-zinc-200 border-zinc-700 hover:border-zinc-500'
                }`}
              >
                <Power className="w-4 h-4" />
                <span>{isOnline ? 'En ligne · Disponible' : 'Hors ligne'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isGpsSharingEnabled) {
                    setIsGpsSharingEnabled(false);
                    setGpsNotice('Partage GPS direct mis en pause.');
                  } else {
                    handleManualGpsRefresh();
                  }
                }}
                aria-pressed={isGpsSharingEnabled}
                className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition active:scale-[0.98] whitespace-nowrap ${
                  isGpsSharingEnabled
                    ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                    : 'bg-zinc-900 text-zinc-200 border-zinc-700 hover:border-[#FF4D00]/60'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{isGpsSharingEnabled ? 'GPS Live actif' : 'Activer GPS Live'}</span>
              </button>

              <button
                type="button"
                onClick={handleManualGpsRefresh}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-zinc-200 hover:text-white hover:border-zinc-500 text-xs font-semibold transition active:scale-[0.98] whitespace-nowrap"
                title="Actualiser ma position GPS"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#FF4D00]" />
                <span>Ma position</span>
              </button>
            </div>
          </div>

          {/* Bottom bar: 3-tab operational selector + real stats */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-4 border-t border-zinc-800/80">
            <div className="flex items-center gap-1.5 bg-zinc-900/95 p-1.5 rounded-2xl border border-zinc-800 overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setActiveTab('available')}
                className={`min-h-[44px] shrink-0 whitespace-nowrap flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                  activeTab === 'available'
                    ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/50'
                    : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                }`}
              >
                <Navigation className="w-4 h-4" />
                <span>Missions ({availableOrders.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('active')}
                className={`min-h-[44px] shrink-0 whitespace-nowrap flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                  activeTab === 'active'
                    ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/50'
                    : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                }`}
              >
                <Bike className="w-4 h-4" />
                <span>Mes Courses ({myActiveOrders.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('availability')}
                className={`min-h-[44px] shrink-0 whitespace-nowrap flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                  activeTab === 'availability'
                    ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/50'
                    : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                }`}
              >
                <CalendarClock className="w-4 h-4" />
                <span>Mes Dispos ({myAvailabilityWindows.filter((w) => w.is_available).length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('earnings')}
                className={`min-h-[44px] shrink-0 whitespace-nowrap flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                  activeTab === 'earnings'
                    ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/50'
                    : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                }`}
              >
                <Wallet className="w-4 h-4" />
                <span className="font-mono tabular-nums">Gains ({formatFCFA(totalEarnedFCFA)})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
              <span>
                Part livreur : <strong className="text-white font-mono tabular-nums">{Math.round(commissionRate * 100)}%</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Solde prépayé :{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    (walletLedger?.walletBalanceFcfa ?? 0) < 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {formatFCFA(walletLedger?.walletBalanceFcfa ?? 0)}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Courses terminées : <strong className="text-white font-mono tabular-nums">{completedMissions.length}</strong>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Action banner feedback */}
      {actionMessage && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs shadow-lg ${
            actionMessage.type === 'success'
              ? 'bg-zinc-950 border-emerald-500/50 text-emerald-200'
              : 'bg-zinc-950 border-rose-500/50 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {actionMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            )}
            <span className="font-medium">{actionMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            aria-label="Fermer le message"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-900 font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* Offline prompt banner when courier is offline */}
      {!isOnline && (
        <div className="rounded-2xl bg-white text-zinc-950 border border-zinc-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md">
          <div className="flex items-center gap-3 text-xs">
            <div className="w-10 h-10 rounded-xl bg-zinc-950 text-[#FF4D00] flex items-center justify-center shrink-0">
              <Power className="w-5 h-5" />
            </div>
            <div>
              <p className="font-extrabold text-zinc-950">Votre statut est actuellement « Hors ligne »</p>
              <p className="text-zinc-600 mt-0.5">
                Activez votre disponibilité pour signaler votre présence sur le réseau de Bamako.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCourierOnline(activeCourier.id, true)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold transition shrink-0"
          >
            Passer En ligne
          </button>
        </div>
      )}

      <AnimatePresence mode="wait">
        {/* TAB 1: MISSIONS DISPONIBLES */}
        {activeTab === 'available' && (
          <motion.div
            key="courier-available"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                  Missions disponibles à Bamako ({filteredAvailableOrders.length})
                </h2>
                <span className="text-xs text-zinc-400">
                  Colis &amp; courses Taxi · Attribution atomique exclusive · Triées par proximité
                </span>
              </div>

              <div className="inline-flex items-center gap-1 bg-zinc-900/95 p-1 rounded-2xl border border-zinc-800 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setMissionServiceFilter('all')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                    missionServiceFilter === 'all'
                      ? 'bg-[#FF4D00] text-white'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  Toutes ({availableOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMissionServiceFilter('livraison')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                    missionServiceFilter === 'livraison'
                      ? 'bg-[#FF4D00] text-white'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  Colis ({availableColisCount})
                </button>
                <button
                  type="button"
                  onClick={() => setMissionServiceFilter('transport_taxi')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                    missionServiceFilter === 'transport_taxi'
                      ? 'bg-[#FF4D00] text-white'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Car className="w-3.5 h-3.5" />
                  Taxi / Passagers ({availableTaxiCount})
                </button>
              </div>
            </div>

            {filteredAvailableOrders.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 sm:p-10 text-center space-y-3 shadow-xl">
                <div className="w-14 h-14 rounded-2xl bg-zinc-100 border border-zinc-200 flex items-center justify-center mx-auto">
                  {missionServiceFilter === 'transport_taxi' ? (
                    <Car className="w-7 h-7 text-[#FF4D00]" />
                  ) : (
                    <PackageCheck className="w-7 h-7 text-[#FF4D00]" />
                  )}
                </div>
                <h3 className="text-base font-extrabold text-zinc-950">
                  {missionServiceFilter === 'transport_taxi'
                    ? 'Aucune course Taxi disponible pour l’instant'
                    : missionServiceFilter === 'livraison'
                    ? 'Aucun colis disponible pour l’instant'
                    : 'Aucune mission disponible pour l’instant'}
                </h3>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                  Dès qu’un client confirme une expédition ou réserve un Taxi, elle apparaît ici en temps réel avec votre gain net et la distance estimée.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredAvailableOrders.map((ord) => {
                  const ordInfo = parseOrderServiceInfo(ord);
                  const courierCommission = Math.round(ord.delivery_fee_fcfa * commissionRate);
                  const est = estimateBamakoDistanceAndDuration(ord.pickup_commune, ord.delivery_commune);
                  const distanceKm = ord.estimated_distance_km || est.distanceKm;
                  const durationMin = ord.estimated_duration_min || est.durationMin;
                  const pickupAnchor = isValidCoordinatePair(ord.pickup_lat, ord.pickup_lng)
                    ? { lat: Number(ord.pickup_lat), lng: Number(ord.pickup_lng) }
                    : getCoordinatesForZone(ord.pickup_commune, ord.pickup_quartier);
                  const approachKm = courierCurrentCoords
                    ? haversineDistanceKm(courierCurrentCoords, pickupAnchor)
                    : null;
                  const isMapOpen = expandedAvailableMapOrderId === ord.id;

                  return (
                    <article
                      key={ord.id}
                      className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-xl transition hover:border-[#FF4D00]/60"
                    >
                      <div className="space-y-4">
                        {/* Header: tracking + type badge + gain net */}
                        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-black text-sm text-[#FF4D00]">
                                {ord.tracking_number}
                              </span>
                              {ordInfo.isTaxi ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FF4D00]/10 border border-[#FF4D00]/30 text-[#FF4D00] text-[11px] font-extrabold">
                                  <Users className="w-3 h-3" />
                                  Taxi · {ordInfo.passengerCount} pass. · {ordInfo.vehicleLabel}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px] font-bold">
                                  <Package className="w-3 h-3" />
                                  Colis
                                </span>
                              )}
                              {ord.delivery_mode === 'scheduled' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 text-[11px] font-extrabold">
                                  <CalendarClock className="w-3 h-3" />
                                  Programmée · {ord.scheduled_date || ''}{' '}
                                  {ord.scheduled_start_at && ord.scheduled_end_at
                                    ? `${ord.scheduled_start_at.slice(11, 16)}–${ord.scheduled_end_at.slice(11, 16)}`
                                    : ''}{' '}
                                  (UTC+0)
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
                                  Immédiate
                                </span>
                              )}
                              {ord.compliance_status === 'flagged' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-extrabold">
                                  <Flag className="w-3 h-3" /> Vigilance contenu
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-zinc-950 font-extrabold mt-1 leading-snug">
                              {ordInfo.cleanDescription ||
                                (ordInfo.isTaxi
                                  ? `Transport passager (${ordInfo.passengerCount} pers.)`
                                  : ord.parcel_description)}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-[11px] font-medium text-zinc-500 block font-mono tabular-nums">
                              Course {formatFCFA(ord.delivery_fee_fcfa)}
                            </span>
                            <span className="font-mono text-xl font-black text-emerald-700 tabular-nums block">
                              +{formatFCFA(courierCommission)}
                            </span>
                          </div>
                        </div>

                        {/* Custom parcel items & photos */}
                        {ord.items && ord.items.length > 0 && (
                          <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-3.5 space-y-2.5 text-xs">
                            <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-600">
                              Articles déclarés ({ord.items.length})
                            </div>
                            <div className="space-y-1.5">
                              {ord.items.map((item, idx) => (
                                <div key={item.id || idx} className="bg-white border border-zinc-200 rounded-xl p-2.5 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-zinc-950">
                                      {item.quantity}× {item.is_custom_item && item.custom_item_name ? item.custom_item_name : item.item_name}
                                    </span>
                                    {item.category_label && (
                                      <span className="text-[10px] font-semibold text-zinc-500">{item.category_label}</span>
                                    )}
                                  </div>
                                  {item.description && <p className="text-[11px] text-zinc-600">{item.description}</p>}
                                  <div className="flex flex-wrap items-center gap-3 text-[10px] text-zinc-500 font-mono">
                                    {item.weight_kg ? (
                                      <span className="inline-flex items-center gap-1">
                                        <Scale className="w-3 h-3 text-[#FF4D00]" /> {item.weight_kg} kg
                                      </span>
                                    ) : null}
                                    {(item.length_cm || item.width_cm || item.height_cm) ? (
                                      <span className="inline-flex items-center gap-1">
                                        <Ruler className="w-3 h-3 text-[#FF4D00]" />
                                        {item.length_cm || 0}×{item.width_cm || 0}×{item.height_cm || 0} cm
                                      </span>
                                    ) : null}
                                    {item.courier_notes && (
                                      <span className="font-sans text-amber-800 font-semibold">
                                        Note : {item.courier_notes}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                            <OrderPhotosViewer orderId={ord.id} items={ord.items} />
                          </div>
                        )}

                        {/* Metrics & map toggle bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-zinc-950 text-white rounded-2xl text-xs">
                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1.5 font-bold text-white">
                              <Navigation className="w-3.5 h-3.5 text-[#FF4D00]" />
                              {distanceKm} km · ~{durationMin} min
                            </span>
                            {approachKm !== null && (
                              <span className="text-emerald-400 font-semibold">
                                · Approche {approachKm} km
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAvailableMapOrderId((prev) => (prev === ord.id ? null : ord.id))
                            }
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[#FF4D00] text-[11px] font-bold transition"
                          >
                            <MapIcon className="w-3.5 h-3.5" />
                            <span>{isMapOpen ? 'Masquer carte' : 'Voir carte'}</span>
                          </button>
                        </div>

                        {isMapOpen && (
                          <DeliveryLiveMap
                            pickupCommune={ord.pickup_commune}
                            pickupQuartier={ord.pickup_quartier}
                            pickupLat={ord.pickup_lat}
                            pickupLng={ord.pickup_lng}
                            deliveryCommune={ord.delivery_commune}
                            deliveryQuartier={ord.delivery_quartier}
                            deliveryLat={ord.delivery_lat}
                            deliveryLng={ord.delivery_lng}
                            courierLat={courierCurrentCoords?.lat}
                            courierLng={courierCurrentCoords?.lng}
                            courierHeading={liveCourierLoc?.heading ?? activeCourier.current_heading}
                            courierSpeedKmh={liveCourierLoc?.speed_kmh ?? activeCourier.current_speed_kmh}
                            courierUpdatedAt={liveCourierLoc?.recorded_at ?? activeCourier.last_location_at}
                            courierName={activeCourier.full_name}
                            heightClass="h-44"
                          />
                        )}

                        {/* Route steps */}
                        <div className="space-y-2.5 text-xs">
                          <div className="p-3 bg-zinc-50 rounded-2xl border border-zinc-200">
                            <span className="text-[#FF4D00] font-extrabold flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                              <MapPin className="w-3.5 h-3.5" />{' '}
                              {ordInfo.isTaxi ? 'Prise en charge Passager' : 'Ramassage'} · {ord.pickup_commune} ({ord.pickup_quartier})
                            </span>
                            <p className="text-zinc-800 font-medium mt-1">{ord.pickup_address}</p>
                            {ord.pickup_instructions && (
                              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 mt-1.5 font-semibold">
                                Instructions récupération : {ord.pickup_instructions}
                              </p>
                            )}
                          </div>
                          <div className="p-3 bg-zinc-50 rounded-2xl border border-zinc-200">
                            <span className="text-emerald-700 font-extrabold flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                              <MapPin className="w-3.5 h-3.5" />{' '}
                              {ordInfo.isTaxi ? 'Destination Passager' : 'Livraison'} · {ord.delivery_commune} ({ord.delivery_quartier})
                            </span>
                            <p className="text-zinc-800 font-medium mt-1">{ord.delivery_address}</p>
                            {ord.delivery_instructions && (
                              <p className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-xl px-2.5 py-1.5 mt-1.5 font-semibold">
                                Instructions livraison : {ord.delivery_instructions}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Payment & COD info */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600 pt-1">
                          <span>
                            Règlement :{' '}
                            <strong className="text-zinc-950 uppercase">
                              {ord.payment_method.replace('_', ' ')}
                            </strong>
                          </span>
                          {!ordInfo.isTaxi && ord.cod_amount_fcfa && ord.cod_amount_fcfa > 0 ? (
                            <span className="text-amber-700 font-bold font-mono tabular-nums">
                              Encaissement vendeur : {formatFCFA(ord.cod_amount_fcfa)}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleOpenRefusalModal(ord)}
                          className="min-h-[52px] px-4 py-3 bg-zinc-100 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 border border-zinc-300 text-zinc-700 font-bold rounded-2xl text-xs transition flex items-center justify-center gap-1.5 shrink-0"
                        >
                          <Ban className="w-4 h-4" /> Refuser
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAccept(ord.id)}
                          className="flex-1 min-h-[52px] py-3 px-4 bg-[#FF4D00] hover:bg-orange-500 text-white font-extrabold rounded-2xl text-sm transition shadow-lg shadow-orange-950/25 flex items-center justify-center gap-2 active:scale-[0.98]"
                        >
                          {ordInfo.isTaxi ? <Car className="w-4 h-4" /> : <Bike className="w-4 h-4" />}
                          <span className="font-mono tabular-nums">
                            {ordInfo.isTaxi
                              ? `Accepter la course Taxi (+${formatFCFA(courierCommission)})`
                              : `Accepter (+${formatFCFA(courierCommission)})`}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 2: MES COURSES EN COURS */}
        {activeTab === 'active' && (
          <motion.div
            key="courier-active"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
              <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                Mes Courses en Cours ({filteredActiveOrders.length})
              </h2>

              <div className="inline-flex items-center gap-1 bg-zinc-900/95 p-1 rounded-2xl border border-zinc-800 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setMissionServiceFilter('all')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                    missionServiceFilter === 'all'
                      ? 'bg-[#FF4D00] text-white'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  Toutes ({myActiveOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMissionServiceFilter('livraison')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                    missionServiceFilter === 'livraison'
                      ? 'bg-[#FF4D00] text-white'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Package className="w-3.5 h-3.5" />
                  Colis ({activeColisCount})
                </button>
                <button
                  type="button"
                  onClick={() => setMissionServiceFilter('transport_taxi')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                    missionServiceFilter === 'transport_taxi'
                      ? 'bg-[#FF4D00] text-white'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Car className="w-3.5 h-3.5" />
                  Taxi / Passagers ({activeTaxiCount})
                </button>
              </div>
            </div>

            {filteredActiveOrders.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 sm:p-10 text-center space-y-3 shadow-xl">
                <div className="w-14 h-14 rounded-2xl bg-zinc-100 border border-zinc-200 flex items-center justify-center mx-auto">
                  {missionServiceFilter === 'transport_taxi' ? (
                    <Car className="w-7 h-7 text-[#FF4D00]" />
                  ) : (
                    <PackageCheck className="w-7 h-7 text-[#FF4D00]" />
                  )}
                </div>
                <h3 className="text-base font-extrabold text-zinc-950">
                  {myActiveOrders.length === 0
                    ? 'Aucune course active actuellement'
                    : missionServiceFilter === 'transport_taxi'
                    ? 'Aucune course Taxi active'
                    : 'Aucune livraison colis active'}
                </h3>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                  Consultez l’onglet « Missions » pour prendre en charge une livraison ou un trajet Taxi à Bamako.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('available')}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#FF4D00] hover:bg-orange-500 text-white rounded-xl text-xs font-extrabold transition mt-2 shadow-md"
                >
                  <Navigation className="w-4 h-4" /> Voir les missions disponibles
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredActiveOrders.map((ord) => {
                  const ordInfo = parseOrderServiceInfo(ord);
                  const commission = Math.round(ord.delivery_fee_fcfa * commissionRate);
                  const est = estimateBamakoDistanceAndDuration(ord.pickup_commune, ord.delivery_commune);

                  return (
                    <article
                      key={ord.id}
                      className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl"
                    >
                      <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-black text-sm text-[#FF4D00]">
                              {ord.tracking_number}
                            </span>
                            {ordInfo.isTaxi ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#FF4D00]/10 border border-[#FF4D00]/30 text-[#FF4D00] text-[11px] font-extrabold">
                                <Users className="w-3 h-3" />
                                Taxi · {ordInfo.passengerCount} pass. · {ordInfo.vehicleLabel}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px] font-bold">
                                <Package className="w-3 h-3" />
                                Colis
                              </span>
                            )}
                            {ord.delivery_mode === 'scheduled' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 text-[11px] font-extrabold">
                                <CalendarClock className="w-3 h-3" />
                                Programmée · {ord.scheduled_date || ''}{' '}
                                {ord.scheduled_start_at && ord.scheduled_end_at
                                  ? `${ord.scheduled_start_at.slice(11, 16)}–${ord.scheduled_end_at.slice(11, 16)}`
                                  : ''}{' '}
                                (UTC+0)
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-zinc-950 font-extrabold mt-1">
                            {ordInfo.cleanDescription ||
                              (ordInfo.isTaxi
                                ? `Transport passager (${ordInfo.passengerCount} pers.)`
                                : ord.parcel_description)}
                          </p>
                          <span className="text-xs font-mono text-zinc-500 tabular-nums mt-0.5 block">
                            Distance estimée : {ord.estimated_distance_km || est.distanceKm} km
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-[11px] text-zinc-500 block font-medium">Ma Commission</span>
                          <span className="font-mono text-lg font-black text-emerald-700 tabular-nums">
                            +{formatFCFA(commission)}
                          </span>
                        </div>
                      </div>

                      {ord.items && ord.items.length > 0 && (
                        <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-3.5 space-y-2 text-xs">
                          <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-600">
                            Articles à transporter ({ord.items.length})
                          </div>
                          <div className="space-y-1.5">
                            {ord.items.map((item, idx) => (
                              <div key={item.id || idx} className="bg-white border border-zinc-200 rounded-xl p-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-zinc-950">
                                    {item.quantity}× {item.is_custom_item && item.custom_item_name ? item.custom_item_name : item.item_name}
                                  </span>
                                  {item.weight_kg ? (
                                    <span className="font-mono text-[11px] text-zinc-600">{item.weight_kg} kg</span>
                                  ) : null}
                                </div>
                                {item.courier_notes && (
                                  <p className="text-[11px] text-amber-800 font-semibold mt-0.5">
                                    Note : {item.courier_notes}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                          <OrderPhotosViewer orderId={ord.id} items={ord.items} />
                        </div>
                      )}

                      {/* Embedded Live Navigation Map & Turn-by-Turn Google Maps Links */}
                      <DeliveryLiveMap
                        pickupCommune={ord.pickup_commune}
                        pickupQuartier={ord.pickup_quartier}
                        pickupLat={ord.pickup_lat}
                        pickupLng={ord.pickup_lng}
                        deliveryCommune={ord.delivery_commune}
                        deliveryQuartier={ord.delivery_quartier}
                        deliveryLat={ord.delivery_lat}
                        deliveryLng={ord.delivery_lng}
                        courierLat={courierCurrentCoords?.lat}
                        courierLng={courierCurrentCoords?.lng}
                        courierHeading={liveCourierLoc?.heading ?? activeCourier.current_heading}
                        courierSpeedKmh={liveCourierLoc?.speed_kmh ?? activeCourier.current_speed_kmh}
                        courierUpdatedAt={liveCourierLoc?.recorded_at ?? activeCourier.last_location_at}
                        courierName={activeCourier.full_name}
                        heightClass="h-48"
                        showNavigationButtons
                        serviceType={ordInfo.serviceType}
                      />

                      <div className="space-y-2.5 text-xs">
                        <div className="p-3.5 bg-zinc-50 rounded-2xl border border-zinc-200">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#FF4D00] font-extrabold flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                1. {ordInfo.isTaxi ? 'Prise en charge Passager' : 'Ramassage'} : {ord.pickup_commune} ({ord.pickup_quartier})
                              </span>
                            </span>
                            <a
                              href={`tel:${ord.pickup_contact_phone}`}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white rounded-xl text-[11px] font-bold font-mono transition shrink-0"
                            >
                              <Phone className="w-3.5 h-3.5 text-[#FF4D00]" /> {ordInfo.isTaxi ? 'Appeler Passager' : 'Appeler'}
                            </a>
                          </div>
                          <p className="text-zinc-950 font-bold mt-1.5">{ord.pickup_contact_name}</p>
                          <p className="text-zinc-600 mt-0.5">{ord.pickup_address}</p>
                          {ord.pickup_instructions && (
                            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 mt-1.5 font-semibold">
                              Instructions récupération : {ord.pickup_instructions}
                            </p>
                          )}
                        </div>

                        <div className="p-3.5 bg-zinc-50 rounded-2xl border border-zinc-200">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-emerald-700 font-extrabold flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                2. {ordInfo.isTaxi ? 'Destination Passager' : 'Livraison'} : {ord.delivery_commune} ({ord.delivery_quartier})
                              </span>
                            </span>
                            <a
                              href={`tel:${ord.delivery_contact_phone}`}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-[11px] font-bold font-mono transition shrink-0"
                            >
                              <Phone className="w-3.5 h-3.5" /> Appeler
                            </a>
                          </div>
                          <p className="text-zinc-950 font-bold mt-1.5">
                            {ordInfo.isTaxi &&
                            ord.delivery_contact_name === ord.pickup_contact_name &&
                            ord.delivery_contact_phone === ord.pickup_contact_phone
                              ? `${ord.delivery_contact_name} (Dépose passager)`
                              : ord.delivery_contact_name}
                          </p>
                          <p className="text-zinc-600 mt-0.5">{ord.delivery_address}</p>
                          {ord.delivery_instructions && (
                            <p className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-xl px-2.5 py-1.5 mt-1.5 font-semibold">
                              Instructions livraison : {ord.delivery_instructions}
                            </p>
                          )}
                        </div>
                      </div>

                      {ord.payment_method === 'especes' && (
                        <div className="p-3.5 bg-zinc-950 text-white rounded-2xl flex items-center justify-between gap-2 text-xs">
                          <span className="flex items-center gap-2 font-semibold text-zinc-200">
                            <KeyRound className="w-4 h-4 text-[#FF4D00] shrink-0" />
                            {ordInfo.isTaxi
                              ? 'Espèces à encaisser à la dépose :'
                              : 'Espèces à encaisser à la remise :'}
                          </span>
                          <strong className="font-mono text-base font-black text-[#FF4D00] tabular-nums">
                            {formatFCFA(ord.delivery_fee_fcfa)}
                          </strong>
                        </div>
                      )}

                      {/* Controlled Lifecycle Transitions */}
                      <div className="pt-3 border-t border-zinc-100 space-y-2.5">
                        <div className="text-xs text-zinc-600 flex items-center justify-between">
                          <span>Statut actuel :</span>
                          <strong className="text-zinc-950 font-extrabold uppercase">
                            {getOrderStatusLabel(ord.status, ordInfo.serviceType)}
                          </strong>
                        </div>

                        {ord.status === 'livreur_affecte' && (
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={() =>
                                void handleAdvanceStatus(
                                  ord.id,
                                  'recuperation_effectuee',
                                  ordInfo.isTaxi
                                    ? `Passager pris en charge par ${activeCourier.full_name}`
                                    : `Colis récupéré par ${activeCourier.full_name}`
                                )
                              }
                              className="w-full min-h-[52px] py-3 px-4 bg-zinc-950 hover:bg-zinc-800 text-white font-extrabold rounded-2xl text-xs sm:text-sm transition flex items-center justify-center gap-2 active:scale-[0.98]"
                            >
                              {ordInfo.isTaxi ? (
                                <Users className="w-4 h-4 text-[#FF4D00]" />
                              ) : (
                                <PackageCheck className="w-4 h-4 text-[#FF4D00]" />
                              )}
                              {ordInfo.isTaxi
                                ? 'Étape 1 : Passager pris en charge (à bord)'
                                : 'Étape 1 : Confirmer la Récupération du Colis'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenRefusalModal(ord)}
                              className="w-full min-h-[42px] py-2 px-4 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5"
                            >
                              <Ban className="w-3.5 h-3.5" /> Libérer / Refuser cette mission
                            </button>
                          </div>
                        )}

                        {ord.status === 'recuperation_effectuee' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleAdvanceStatus(
                                ord.id,
                                'en_livraison',
                                ordInfo.isTaxi
                                  ? `Trajet Taxi en cours vers ${ord.delivery_quartier}`
                                  : `En livraison vers ${ord.delivery_quartier}`
                              )
                            }
                            className="w-full min-h-[52px] py-3 px-4 bg-[#FF4D00] hover:bg-orange-500 text-white font-extrabold rounded-2xl text-xs sm:text-sm transition flex items-center justify-center gap-2 shadow-lg shadow-orange-950/20 active:scale-[0.98]"
                          >
                            {ordInfo.isTaxi ? <Car className="w-4 h-4" /> : <Bike className="w-4 h-4" />}
                            {ordInfo.isTaxi
                              ? 'Étape 2 : Démarrer le trajet Taxi'
                              : 'Étape 2 : Passer « En Livraison »'}
                          </button>
                        )}

                        {ord.status === 'en_livraison' && (
                          <button
                            type="button"
                            onClick={() => handleOpenOtpModal(ord)}
                            className="w-full min-h-[52px] py-3 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold rounded-2xl text-xs sm:text-sm transition flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/20 active:scale-[0.98]"
                          >
                            <KeyRound className="w-4 h-4" />
                            {ordInfo.isTaxi
                              ? 'Étape 3 : Terminer la course Taxi (Code OTP)'
                              : 'Étape 3 : Clôturer avec Code OTP Client (4 chiffres)'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 2B: MES DISPONIBILITÉS PROGRAMMÉES (UTC+0 MALI) */}
        {activeTab === 'availability' && (
          <motion.div
            key="courier-availability"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 lg:grid-cols-2 gap-5"
          >
            <form
              onSubmit={handleSaveAvailability}
              className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
                    <CalendarClock className="w-5 h-5 text-[#FF4D00]" />
                    Déclarer mes disponibilités
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Les créneaux programmés clients utilisent uniquement vos plages actives.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-xl bg-zinc-950 text-white font-mono text-[11px] font-bold">
                  Mali UTC+0 · {maliNow.timeHHMM}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label htmlFor="courier-avail-date" className="font-bold text-zinc-700 block mb-1">
                    Date (Mali UTC+0)
                  </label>
                  <input
                    id="courier-avail-date"
                    type="date"
                    min={maliNow.dateIso}
                    required
                    value={availDate}
                    onChange={(e) => setAvailDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono text-zinc-950"
                  />
                </div>
                <div>
                  <label htmlFor="courier-avail-start" className="font-bold text-zinc-700 block mb-1">
                    Début (UTC+0)
                  </label>
                  <input
                    id="courier-avail-start"
                    type="time"
                    required
                    value={availStart}
                    onChange={(e) => setAvailStart(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono text-zinc-950"
                  />
                </div>
                <div>
                  <label htmlFor="courier-avail-end" className="font-bold text-zinc-700 block mb-1">
                    Fin (UTC+0)
                  </label>
                  <input
                    id="courier-avail-end"
                    type="time"
                    required
                    value={availEnd}
                    onChange={(e) => setAvailEnd(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono text-zinc-950"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 bg-zinc-50 border border-zinc-200 rounded-2xl text-xs">
                <input
                  id="courier-avail-active"
                  type="checkbox"
                  checked={availIsAvailable}
                  onChange={(e) => setAvailIsAvailable(e.target.checked)}
                  className="w-4 h-4 accent-[#FF4D00]"
                />
                <label htmlFor="courier-avail-active" className="font-bold text-zinc-800">
                  Je confirme être réellement disponible sur cette plage horaire
                </label>
              </div>

              <div>
                <label htmlFor="courier-avail-notes" className="text-xs font-bold text-zinc-700 block mb-1">
                  Note (zone préférée, capacité moto/voiture, facultatif)
                </label>
                <input
                  id="courier-avail-notes"
                  type="text"
                  placeholder="Ex: Disponible rive gauche ACI 2000 / Badalabougou"
                  value={availNotes}
                  onChange={(e) => setAvailNotes(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-xs text-zinc-950"
                />
              </div>

              <button
                type="submit"
                disabled={availSaving}
                className="w-full min-h-[48px] px-5 py-2.5 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white rounded-2xl text-xs font-extrabold transition shadow-md"
              >
                {availSaving ? 'Enregistrement...' : 'Enregistrer ma disponibilité'}
              </button>
            </form>

            <div className="bg-zinc-950 text-white border border-zinc-800 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold">
                  Mes plages déclarées ({myAvailabilityWindows.length})
                </h3>
                <span className="text-[11px] font-mono text-zinc-400">Fuseau Africa/Bamako (UTC+0)</span>
              </div>

              {myAvailabilityWindows.length === 0 ? (
                <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 text-center text-xs text-zinc-400 space-y-2">
                  <CalendarClock className="w-8 h-8 text-[#FF4D00] mx-auto" />
                  <p>
                    Aucune plage horaire déclarée. Ajoutez vos disponibilités pour apparaître sur les créneaux programmés.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myAvailabilityWindows.map((w) => (
                    <div
                      key={w.id}
                      className="p-3.5 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-white">
                          {w.slot_date} · {w.start_time} – {w.end_time} UTC+0
                        </div>
                        {w.notes && <p className="text-[11px] text-zinc-400 truncate mt-0.5">{w.notes}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleWindowAvailability(w)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-extrabold border shrink-0 transition ${
                          w.is_available
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:text-white'
                        }`}
                      >
                        {w.is_available ? 'Disponible' : 'Indisponible'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* TAB 3: EARNINGS & HISTORIQUE */}
        {activeTab === 'earnings' && (
          <motion.div
            key="courier-earnings"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-zinc-950 border border-zinc-800 p-5 rounded-3xl shadow-xl">
                <span className="text-xs text-zinc-400 block font-medium">Total Livraisons Effectuées</span>
                <span className="text-3xl font-black font-mono tabular-nums text-white mt-1.5 block">
                  {completedMissions.length}
                </span>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 p-5 rounded-3xl shadow-xl">
                <span className="text-xs text-zinc-400 block font-medium">
                  Revenus Cumulés ({Math.round(commissionRate * 100)}%)
                </span>
                <span className="text-3xl font-mono font-black tabular-nums text-[#FF4D00] mt-1.5 block">
                  {formatFCFA(totalEarnedFCFA)}
                </span>
              </div>
              <div className="bg-white text-zinc-950 border border-zinc-200 p-5 rounded-3xl shadow-xl">
                <span className="text-xs text-zinc-600 block font-medium">
                  Solde Prépayé BKO (Espèces)
                </span>
                <span
                  className={`text-2xl font-mono font-black tabular-nums mt-1.5 block ${
                    (walletLedger?.walletBalanceFcfa ?? 0) < 0 ? 'text-rose-600' : 'text-emerald-700'
                  }`}
                >
                  {formatFCFA(walletLedger?.walletBalanceFcfa ?? 0)}
                </span>
                <span className="text-[11px] text-zinc-500 mt-1 block">
                  Commission BKO ({100 - Math.round(commissionRate * 100)}%) déduite sur courses espèces
                </span>
              </div>
              <div className="bg-white text-zinc-950 border border-zinc-200 p-5 rounded-3xl shadow-xl">
                <span className="text-xs text-zinc-500 block font-medium">Véhicule Contrôlé</span>
                <span className="text-base font-extrabold text-zinc-950 mt-2 block uppercase">
                  {activeCourier.vehicle_type} · <span className="font-mono">{activeCourier.vehicle_plate}</span>
                </span>
              </div>
            </div>

            {(walletPolicy?.requirePositiveWalletForCash ||
              walletPolicy?.ownerOrangeMoneyNumber ||
              (walletLedger?.walletBalanceFcfa ?? 0) < 0) && (
              <div className="bg-zinc-950 border border-zinc-800 text-white rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs shadow-lg">
                <div className="space-y-1">
                  <span className="font-extrabold text-sm block text-[#FF4D00]">
                    Recharger votre Solde Prépayé BKO (20 % Orange Money)
                  </span>
                  <p className="text-zinc-300 leading-relaxed">
                    {walletPolicy?.ownerOrangeMoneyNumber
                      ? `Envoyez votre dépôt par Orange Money au ${walletPolicy.ownerOrangeMoneyNumber} puis déclarez la référence ici pour validation par l’administrateur.`
                      : 'Déclarez votre dépôt de commission plateforme (20 % sur les courses en espèces) pour débloquer vos livraisons.'}
                  </p>
                  {reservedCommissionFcfa > 0 && (
                    <p className="text-[11px] text-amber-300 font-mono tabular-nums">
                      Réservé courses en cours : {formatFCFA(reservedCommissionFcfa)} · Disponible :{' '}
                      {formatFCFA(availableBalanceFcfa)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {walletLedger && walletLedger.netOwedToCourierFcfa > 0 && (
                    <div className="text-right font-mono tabular-nums">
                      <span className="text-[11px] text-zinc-400 block">À recevoir (OM)</span>
                      <span className="text-sm font-black text-emerald-400">
                        {formatFCFA(walletLedger.netOwedToCourierFcfa)}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={openProactiveDepositModal}
                    className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-[#FF4D00] hover:bg-orange-500 text-white rounded-xl text-xs font-extrabold transition shadow-md whitespace-nowrap"
                  >
                    <Smartphone className="w-4 h-4" />
                    Déposer mes 20 % (Orange Money)
                  </button>
                </div>
              </div>
            )}

            {topupRequests.length > 0 && (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-700">
                    Mes Déclarations de Dépôt Orange Money ({topupRequests.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => void fetchWalletSummary()}
                    className="text-xs font-bold text-[#FF4D00] hover:underline inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Actualiser
                  </button>
                </div>
                <div className="divide-y divide-zinc-100">
                  {topupRequests.slice(0, 10).map((reqItem) => (
                    <div
                      key={reqItem.id}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-black text-zinc-950">
                            Réf : {reqItem.transaction_reference}
                          </span>
                          {reqItem.order_tracking && (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-mono text-[10px] font-bold">
                              Course {reqItem.order_tracking}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                              reqItem.status === 'approved'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : reqItem.status === 'rejected'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {reqItem.status === 'approved'
                              ? 'Validé'
                              : reqItem.status === 'rejected'
                              ? 'Refusé'
                              : 'En attente admin'}
                          </span>
                        </div>
                        {reqItem.rejection_reason && reqItem.status === 'rejected' && (
                          <p className="text-[11px] text-rose-600 font-semibold">
                            Motif : {reqItem.rejection_reason}
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-mono tabular-nums font-black text-zinc-950 block">
                          {formatFCFA(reqItem.approved_amount_fcfa ?? reqItem.amount_fcfa)}
                        </span>
                        <span className="text-[10px] font-mono text-zinc-400">
                          {new Date(reqItem.created_at).toLocaleDateString('fr-FR')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between px-1">
              <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-[#FF4D00]" />
                Historique des livraisons terminées ({completedMissions.length})
              </h3>
            </div>

            {completedMissions.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center shadow-xl">
                <p className="text-xs font-medium text-zinc-500">
                  Aucune livraison terminée enregistrée pour le moment.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {completedMissions.map((ord) => {
                  const ordInfo = parseOrderServiceInfo(ord);
                  const split = computeOrderCommissionSplit(
                    ord.delivery_fee_fcfa,
                    activeCourier.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT
                  );
                  return (
                    <div
                      key={ord.id}
                      className="bg-white text-zinc-950 border border-zinc-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs shadow-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-black text-[#FF4D00]">{ord.tracking_number}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                              ordInfo.isTaxi
                                ? 'bg-[#FF4D00]/10 text-[#FF4D00] border-[#FF4D00]/30'
                                : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                            }`}
                          >
                            {ordInfo.isTaxi ? `Taxi · ${ordInfo.passengerCount} pass.` : 'Colis'}
                          </span>
                        </div>
                        <p className="text-zinc-800 font-semibold mt-0.5 truncate">
                          {ord.pickup_quartier} → {ord.delivery_quartier} ·{' '}
                          <span className="text-zinc-500 uppercase font-normal">
                            Espèces
                          </span>
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-mono font-black text-sm text-emerald-700 tabular-nums">
                          +{formatFCFA(split.courierShareFcfa)}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-500 block mt-0.5">
                          Part BKO ({split.platformRatePercent}%) : {formatFCFA(split.platformShareFcfa)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {walletEvents.length > 0 && (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-2.5 shadow-sm">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-600">
                  Mouvements de votre Solde ({walletEvents.length})
                </h4>
                <div className="divide-y divide-zinc-100">
                  {walletEvents.slice(0, 10).map((ev) => (
                    <div key={ev.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-bold text-zinc-900">
                          {ev.event_type === 'wallet_topup' ? 'Recharge validée' : 'Reversement reçu'}
                        </span>
                        <p className="text-[11px] text-zinc-500 truncate">
                          {ev.note}
                          {ev.reference ? ` · Réf: ${ev.reference}` : ''}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-black text-emerald-700 shrink-0">
                        +{formatFCFA(ev.amount_fcfa)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* UNIVERSAL 4-DIGIT CLIENT OTP MODAL */}
      {otpModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="otp-modal-title"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
        >
          <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-zinc-950 text-white px-6 py-4 flex items-center justify-between">
              <div id="otp-modal-title" className="flex items-center gap-2 font-extrabold text-sm">
                <KeyRound className="w-5 h-5 text-[#FF4D00]" />
                <span>Confirmation Finale par Code OTP</span>
              </div>
              <button
                type="button"
                onClick={() => setOtpModalOrder(null)}
                aria-label="Fermer la fenêtre OTP"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs sm:text-sm text-zinc-700 leading-relaxed">
                {otpOrderInfo?.isTaxi ? 'Pour clôturer la course Taxi ' : 'Pour valider la remise définitive de la commande '}
                <strong className="font-mono text-zinc-950">{otpModalOrder.tracking_number}</strong>
                {otpModalOrder.payment_method === 'especes'
                  ? ` et confirmer l’encaissement de ${formatFCFA(otpModalOrder.delivery_fee_fcfa)}`
                  : ''}
                {otpOrderInfo?.isTaxi
                  ? ', demandez au passager son '
                  : ', demandez au client/destinataire son '}
                <strong>code OTP à 4 chiffres</strong>.
              </p>

              <form onSubmit={handleConfirmOtpDelivery} className="space-y-4">
                <div>
                  <label htmlFor="courier-otp-input" className="text-xs font-bold text-zinc-800 block mb-1.5">
                    {otpOrderInfo?.isTaxi ? 'Code OTP Passager (4 chiffres)' : 'Code OTP Client (4 chiffres)'}
                  </label>
                  <input
                    id="courier-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={4}
                    required
                    autoFocus
                    value={otpInputCode}
                    onChange={(e) => setOtpInputCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="4821"
                    className="w-full min-h-[56px] px-4 py-3 bg-zinc-50 border border-zinc-300 rounded-2xl text-center font-mono text-3xl font-black tracking-[0.35em] text-[#FF4D00] placeholder:text-zinc-300 outline-hidden focus:bg-white focus:border-[#FF4D00] tabular-nums"
                  />
                </div>

                {otpError && (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{otpError}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setOtpModalOrder(null)}
                    className="min-h-[44px] px-4 py-2 text-xs font-bold text-zinc-600 hover:text-zinc-950 rounded-xl hover:bg-zinc-100 transition"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={otpSubmitting || otpInputCode.length !== 4}
                    className="min-h-[48px] px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl transition flex items-center gap-1.5 shadow-md"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {otpSubmitting
                      ? 'Validation...'
                      : otpOrderInfo?.isTaxi
                      ? 'Confirmer la fin de course'
                      : 'Confirmer la Livraison'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
      {/* MODAL REFUS DE MISSION */}
      {refusalTargetOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="refusal-modal-title"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
        >
          <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-zinc-950 text-white px-6 py-4 flex items-center justify-between">
              <div id="refusal-modal-title" className="flex items-center gap-2 font-extrabold text-sm">
                <Ban className="w-5 h-5 text-rose-400" />
                <span>Refuser la mission {refusalTargetOrder.tracking_number}</span>
              </div>
              <button
                type="button"
                onClick={() => setRefusalTargetOrder(null)}
                aria-label="Fermer la fenêtre de refus"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitRefusal} className="p-6 space-y-4 text-xs">
              <p className="text-zinc-600 leading-relaxed">
                Cette mission sera retirée de votre liste et réattribuable à un autre livreur disponible.
              </p>
              <div>
                <label htmlFor="courier-refusal-reason" className="font-bold text-zinc-800 block mb-1.5">
                  Motif du refus (facultatif)
                </label>
                <input
                  id="courier-refusal-reason"
                  type="text"
                  placeholder="Ex: Zone trop éloignée, colis trop volumineux, créneau indisponible..."
                  value={refusalReason}
                  onChange={(e) => setRefusalReason(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefusalTargetOrder(null)}
                  className="min-h-[42px] px-4 py-2 font-bold text-zinc-600 hover:text-zinc-950 rounded-xl hover:bg-zinc-100"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={refusalSubmitting}
                  className="min-h-[44px] px-5 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-extrabold rounded-xl"
                >
                  {refusalSubmitting ? 'Enregistrement...' : 'Confirmer le refus'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MODAL BLOCAGE LIVRAISON : COMMISSION 20 % ORANGE MONEY */}
      {walletBlockModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wallet-block-modal-title"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/85 backdrop-blur-xs overflow-y-auto"
        >
          <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl my-auto">
            <div className="bg-zinc-950 text-white px-6 py-4 flex items-center justify-between gap-3">
              <div id="wallet-block-modal-title" className="flex items-center gap-2.5 font-extrabold text-sm">
                <div className="w-8 h-8 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <span>
                  {walletBlockModal.orderId
                    ? `Livraison bloquée${walletBlockModal.trackingNumber ? ` · ${walletBlockModal.trackingNumber}` : ''}`
                    : 'Recharger mon solde (20 % Orange Money)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setWalletBlockModal(null)}
                aria-label="Fermer la fenêtre de blocage Orange Money"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 text-xs max-h-[85vh] overflow-y-auto">
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
                <div className="font-extrabold flex items-center gap-1.5 text-rose-700">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Versement préalable de la part plateforme ({walletBlockModal.platformRatePercent} %) requis</span>
                </div>
                <p className="leading-relaxed text-rose-800">{walletBlockModal.message}</p>
              </div>

              {/* Financial breakdown */}
              <div className="grid grid-cols-2 gap-2.5 bg-zinc-50 border border-zinc-200 rounded-2xl p-3.5">
                {walletBlockModal.deliveryFeeFcfa > 0 && (
                  <>
                    <div>
                      <span className="text-[11px] text-zinc-500 block">Montant de la course</span>
                      <strong className="font-mono text-zinc-950 text-sm tabular-nums">
                        {formatFCFA(walletBlockModal.deliveryFeeFcfa)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[11px] text-zinc-500 block">
                        Part plateforme ({walletBlockModal.platformRatePercent} %)
                      </span>
                      <strong className="font-mono text-[#FF4D00] text-sm tabular-nums">
                        {formatFCFA(walletBlockModal.requiredPlatformShareFcfa)}
                      </strong>
                    </div>
                  </>
                )}
                <div>
                  <span className="text-[11px] text-zinc-500 block">Solde prépayé actuel</span>
                  <strong
                    className={`font-mono text-sm tabular-nums ${
                      walletBlockModal.walletBalanceFcfa < 0 ? 'text-rose-600' : 'text-zinc-950'
                    }`}
                  >
                    {formatFCFA(walletBlockModal.walletBalanceFcfa)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">
                    Disponible (après courses en cours)
                  </span>
                  <strong
                    className={`font-mono text-sm tabular-nums ${
                      walletBlockModal.availableBalanceFcfa < 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {formatFCFA(walletBlockModal.availableBalanceFcfa)}
                  </strong>
                </div>
                {walletBlockModal.reservedInProgressCommissionFcfa > 0 && (
                  <div>
                    <span className="text-[11px] text-zinc-500 block">Réservé courses en cours</span>
                    <strong className="font-mono text-amber-700 text-sm tabular-nums">
                      {formatFCFA(walletBlockModal.reservedInProgressCommissionFcfa)}
                    </strong>
                  </div>
                )}
                {walletBlockModal.minWalletBalanceFcfa > 0 && (
                  <div>
                    <span className="text-[11px] text-zinc-500 block">Seuil minimum requis</span>
                    <strong className="font-mono text-zinc-950 text-sm tabular-nums">
                      {formatFCFA(walletBlockModal.minWalletBalanceFcfa)}
                    </strong>
                  </div>
                )}
              </div>

              {/* Admin Orange Money Number Box */}
              <div className="p-4 rounded-2xl bg-zinc-950 text-white space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wider font-bold text-[#FF4D00]">
                    Numéro Orange Money de l’Administration
                  </span>
                  <span className="text-[11px] font-mono text-zinc-400">
                    Dépôt min. : {formatFCFA(walletBlockModal.minimumDepositRequiredFcfa)}
                  </span>
                </div>
                {walletBlockModal.ownerOrangeMoneyNumber ? (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="font-mono text-xl font-black tracking-wide text-white select-all">
                      {walletBlockModal.ownerOrangeMoneyNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyOmNumber(walletBlockModal.ownerOrangeMoneyNumber)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold transition shrink-0"
                    >
                      {copiedOmNumber ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedOmNumber ? 'Copié' : 'Copier'}</span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-amber-300">
                    Numéro Orange Money admin non configuré. Contactez l’administrateur avant de démarrer.
                  </p>
                )}
              </div>

              {/* Pending declaration status if already submitted */}
              {walletBlockModal.pendingDeposit && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold flex items-center gap-1.5 text-amber-900">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      Dépôt en attente de validation admin
                    </span>
                    <button
                      type="button"
                      onClick={() => void fetchWalletSummary()}
                      className="text-[11px] font-extrabold text-[#FF4D00] hover:underline inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" /> Vérifier
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-900">
                    Montant déclaré :{' '}
                    <strong className="font-mono">
                      {formatFCFA(walletBlockModal.pendingDeposit.amount_fcfa)}
                    </strong>{' '}
                    · Réf SMS :{' '}
                    <strong className="font-mono">
                      {walletBlockModal.pendingDeposit.transaction_reference}
                    </strong>
                  </p>
                </div>
              )}

              {/* Deposit declaration form */}
              <form onSubmit={handleSubmitTopupRequest} className="space-y-3 border-t border-zinc-200 pt-4">
                <h4 className="font-extrabold text-zinc-950 text-xs uppercase tracking-wider">
                  Déclarer mon transfert Orange Money
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="om-deposit-amount" className="font-bold text-zinc-800 block mb-1">
                      Montant envoyé (FCFA) *
                    </label>
                    <input
                      id="om-deposit-amount"
                      type="number"
                      min={50}
                      max={5000000}
                      step={50}
                      required
                      value={depositAmountInput}
                      onChange={(e) => setDepositAmountInput(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono font-bold text-zinc-950 outline-hidden focus:bg-white focus:border-[#FF4D00]"
                    />
                  </div>
                  <div>
                    <label htmlFor="om-deposit-sender" className="font-bold text-zinc-800 block mb-1">
                      Votre numéro Orange Money
                    </label>
                    <input
                      id="om-deposit-sender"
                      type="tel"
                      placeholder="+223 70 00 00 00"
                      value={depositSenderPhone}
                      onChange={(e) => setDepositSenderPhone(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono text-zinc-950 outline-hidden focus:bg-white focus:border-[#FF4D00]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="om-deposit-ref" className="font-bold text-zinc-800 block mb-1">
                    Référence / ID transaction SMS Orange Money *
                  </label>
                  <input
                    id="om-deposit-ref"
                    type="text"
                    required
                    placeholder="Ex: PP261216.1430.C12345"
                    value={depositRefInput}
                    onChange={(e) => setDepositRefInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono text-zinc-950 outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                </div>

                <div>
                  <label htmlFor="om-deposit-note" className="font-bold text-zinc-800 block mb-1">
                    Note pour l’administrateur (facultatif)
                  </label>
                  <input
                    id="om-deposit-note"
                    type="text"
                    placeholder="Ex: Dépôt pour les 20 % de la course"
                    value={depositNoteInput}
                    onChange={(e) => setDepositNoteInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                </div>

                {depositFeedback && (
                  <div
                    role={depositFeedback.type === 'error' ? 'alert' : 'status'}
                    className={`p-3 rounded-2xl border text-xs font-semibold flex items-center gap-2 ${
                      depositFeedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {depositFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    )}
                    <span>{depositFeedback.text}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setWalletBlockModal(null)}
                    className="min-h-[42px] px-4 py-2 font-bold text-zinc-600 hover:text-zinc-950 rounded-xl hover:bg-zinc-100"
                  >
                    Fermer
                  </button>
                  <button
                    type="submit"
                    disabled={depositSubmitting}
                    className="min-h-[44px] px-5 py-2 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white font-extrabold rounded-xl shadow-md transition flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    {depositSubmitting ? 'Envoi en cours...' : 'Envoyer pour validation admin'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
