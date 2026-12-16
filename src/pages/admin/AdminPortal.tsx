import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'motion/react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { formatFCFA } from '../../lib/currency';
import { getOrderStatusLabel, parseOrderServiceInfo } from '../../lib/tracking';
import { generateCSVExport } from '../../lib/accounting';
import { canAccessSpace } from '../../lib/security';
import { isValidOtpCodeFormat, normalizePhoneE164 } from '../../lib/authVerification';
import { AdminDashboardStats } from '../../components/admin/AdminDashboardStats';
import { DatabaseManagerTab } from '../../components/admin/DatabaseManagerTab';
import { AdminWalletFinanceSection } from '../../components/admin/AdminWalletFinanceSection';
import { AdminFleetLiveMap } from '../../components/admin/AdminFleetLiveMap';
import { SocSecurityCenter } from '../../components/admin/soc/SocSecurityCenter';
import { CatalogAndScheduleManager } from '../../components/admin/CatalogAndScheduleManager';
import { OrderPhotosViewer } from '../../components/orders/OrderPhotosViewer';
import { DEFAULT_COURIER_COMMISSION_PERCENT } from '../../lib/commission';
import { apiFetch } from '../../lib/apiClient';
import {
  LayoutDashboard,
  Bike,
  Package,
  Users,
  CreditCard,
  DollarSign,
  Settings,
  FileSpreadsheet,
  CheckCircle2,
  XCircle,
  PauseCircle,
  AlertCircle,
  Clock,
  Plus,
  FileCheck,
  Radio,
  Eye,
  X,
  RefreshCw,
  Database,
  MessageSquarePlus,
  History,
  UserCheck,
  Search,
  ShieldAlert,
  ShieldCheck,
  PlayCircle,
  ChevronLeft,
  ChevronRight,
  Smartphone,
  Download,
  CalendarClock,
  Flag,
  Ban,
  Save,
} from 'lucide-react';
import {
  AuditLogEntry,
  ClientProfile,
  CourierProfile,
  DeliveryPricingRule,
  ExpenseCategory,
  Order,
  OrderServiceType,
} from '../../types';

type AdminTab =
  | 'dashboard'
  | 'soc'
  | 'fleet_map'
  | 'applications'
  | 'couriers'
  | 'orders'
  | 'catalog_schedule'
  | 'clients'
  | 'payments'
  | 'expenses'
  | 'database'
  | 'audit'
  | 'pricing';

function getCourierStatusBadge(c: CourierProfile): { label: string; classes: string } {
  const isInfoReq =
    c.status === 'info_requise' ||
    (c.status === 'en_attente' &&
      typeof c.rejection_reason === 'string' &&
      c.rejection_reason.startsWith('[INFOS REQUISES]'));

  if (c.status === 'approuve') {
    return {
      label: 'Approuvé (Actif)',
      classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (isInfoReq) {
    return {
      label: 'Infos complémentaires requises',
      classes: 'bg-sky-50 text-sky-700 border-sky-200',
    };
  }
  if (c.status === 'en_attente') {
    return {
      label: 'En attente de validation',
      classes: 'bg-orange-50 text-[#FF4D00] border-orange-200',
    };
  }
  if (c.status === 'suspendu') {
    return {
      label: 'Suspendu',
      classes: 'bg-zinc-950 text-orange-400 border-zinc-800',
    };
  }
  return {
    label: 'Refusé',
    classes: 'bg-rose-50 text-rose-700 border-rose-200',
  };
}

export const AdminPortal: React.FC = () => {
  const { currentUser, getAuthToken, updateCurrentUser, sendPhoneOtp, verifyPhoneOtp } = useAuth();
  const {
    clients,
    couriers,
    orders,
    payments,
    expenses,
    auditLogs,
    liveLocationsByCourierId,
    pricingRule,
    pricingConfigured,
    orderRefusals,
    financialSummary,
    exactCounts,
    platformCapacity,
    isSupabaseLive,
    fetchPaginatedClients,
    fetchPaginatedCouriers,
    approveCourier,
    rejectCourier,
    suspendCourier,
    requestCourierInfo,
    reactivateCourier,
    getCourierActivity,
    getCourierDocumentUrl,
    refreshFromSupabase,
    assignCourier,
    reviewOrderCompliance,
    cancelOrder,
    updatePricingRule,
    reconcileCashPayment,
    addExpense,
  } = useData();

  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [complianceModal, setComplianceModal] = useState<{
    order: Order;
    action: 'reject' | 'cancel';
  } | null>(null);
  const [complianceReason, setComplianceReason] = useState('');
  const [complianceBusy, setComplianceBusy] = useState(false);
  const [orderActionFeedback, setOrderActionFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [pricingDraft, setPricingDraft] = useState<DeliveryPricingRule>(pricingRule);
  const [pricingSaving, setPricingSaving] = useState(false);
  const [pricingSaveFeedback, setPricingSaveFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setPricingDraft(pricingRule);
  }, [pricingRule]);

  const [orderFilter, setOrderFilter] = useState<string>('all');
  const [orderServiceFilter, setOrderServiceFilter] = useState<'all' | OrderServiceType>('all');
  const [zipDownloading, setZipDownloading] = useState(false);
  const [courierStatusFilter, setCourierStatusFilter] = useState<string>('all');
  const [courierSearchQuery, setCourierSearchQuery] = useState('');
  const [applicationFilter, setApplicationFilter] = useState<'pending_all' | 'en_attente' | 'info_requise' | 'rejete'>('pending_all');
  const [searchQuery, setSearchQuery] = useState('');
  const [clientSearchQuery, setClientSearchQuery] = useState('');

  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [infoRequestsText, setInfoRequestsText] = useState<Record<string, string>>({});
  const [commissionRates, setCommissionRates] = useState<Record<string, number>>({});
  const [processingCourierId, setProcessingCourierId] = useState<string | null>(null);
  const [courierActionFeedback, setCourierActionFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [unverifiedSummary, setUnverifiedSummary] = useState<{
    loading: boolean;
    flaggedCount: number;
    purging: boolean;
    feedback?: { type: 'success' | 'error'; text: string };
  }>({ loading: false, flaggedCount: 0, purging: false });

  const [phoneAuthHealth, setPhoneAuthHealth] = useState<{
    loading: boolean;
    ready: boolean;
    supabasePhoneAuthEnabled: boolean;
    smsGatewayConfigured: boolean;
    provider: string;
  } | null>(null);
  const [adminPhoneInput, setAdminPhoneInput] = useState(currentUser?.phone || '');
  const [adminPhoneChallengeId, setAdminPhoneChallengeId] = useState<string | null>(null);
  const [adminPhoneOtpCode, setAdminPhoneOtpCode] = useState('');
  const [adminPhoneVerificationToken, setAdminPhoneVerificationToken] = useState<string | null>(null);
  const [adminPhoneOtpBusy, setAdminPhoneOtpBusy] = useState(false);
  const [adminPhoneBinding, setAdminPhoneBinding] = useState(false);
  const [adminPhoneFeedback, setAdminPhoneFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [docPreview, setDocPreview] = useState<{
    title: string;
    courierName: string;
    url: string;
  } | null>(null);

  // Courier activity & completed orders modal
  const [activityModal, setActivityModal] = useState<{
    courier: CourierProfile;
    loading: boolean;
    orders: any[];
    logs: AuditLogEntry[];
    error?: string;
  } | null>(null);

  // New expense form state
  const [isAddingExpense, setIsAddingExpense] = useState(false);
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('carburant');
  const [expAmount, setExpAmount] = useState(5000);
  const [expReceipt, setExpReceipt] = useState('');

  // Server-side 100k pagination state for Clients & Couriers tabs
  const PAGE_SIZE = 25;
  const [clientsPage, setClientsPage] = useState(1);
  const [pagedClients, setPagedClients] = useState<ClientProfile[]>([]);
  const [pagedClientsTotal, setPagedClientsTotal] = useState<number>(0);
  const [pagedClientsTotalPages, setPagedClientsTotalPages] = useState<number>(1);
  const [loadingPagedClients, setLoadingPagedClients] = useState(false);

  const [couriersPage, setCouriersPage] = useState(1);
  const [pagedCouriers, setPagedCouriers] = useState<CourierProfile[]>([]);
  const [pagedCouriersTotal, setPagedCouriersTotal] = useState<number>(0);
  const [pagedCouriersTotalPages, setPagedCouriersTotalPages] = useState<number>(1);
  const [loadingPagedCouriers, setLoadingPagedCouriers] = useState(false);

  const canManageOperations = Boolean(
    currentUser && ['admin', 'gestionnaire'].includes(currentUser.role)
  );
  const canManageFinance = Boolean(
    currentUser && ['admin', 'comptable'].includes(currentUser.role)
  );
  const [pendingTopupRequestsCount, setPendingTopupRequestsCount] = useState(0);

  const loadPagedClients = useCallback(async () => {
    if (!canManageOperations || !isSupabaseLive) return;
    setLoadingPagedClients(true);
    const res = await fetchPaginatedClients({
      search: clientSearchQuery.trim(),
      page: clientsPage,
      limit: PAGE_SIZE,
    });
    if (res.success) {
      setPagedClients(res.clients);
      setPagedClientsTotal(res.total);
      setPagedClientsTotalPages(res.totalPages);
    }
    setLoadingPagedClients(false);
  }, [canManageOperations, isSupabaseLive, fetchPaginatedClients, clientSearchQuery, clientsPage]);

  const loadPagedCouriers = useCallback(async () => {
    if (!canManageOperations || !isSupabaseLive) return;
    setLoadingPagedCouriers(true);
    const res = await fetchPaginatedCouriers({
      search: courierSearchQuery.trim(),
      status: courierStatusFilter,
      page: couriersPage,
      limit: PAGE_SIZE,
    });
    if (res.success) {
      setPagedCouriers(res.couriers);
      setPagedCouriersTotal(res.total);
      setPagedCouriersTotalPages(res.totalPages);
    }
    setLoadingPagedCouriers(false);
  }, [canManageOperations, isSupabaseLive, fetchPaginatedCouriers, courierSearchQuery, courierStatusFilter, couriersPage]);

  useEffect(() => {
    if (activeTab === 'clients' && isSupabaseLive && canManageOperations) {
      const t = setTimeout(() => {
        loadPagedClients();
      }, 150);
      return () => clearTimeout(t);
    }
  }, [activeTab, isSupabaseLive, canManageOperations, loadPagedClients]);

  useEffect(() => {
    if (activeTab === 'couriers' && isSupabaseLive && canManageOperations) {
      const t = setTimeout(() => {
        loadPagedCouriers();
      }, 150);
      return () => clearTimeout(t);
    }
  }, [activeTab, isSupabaseLive, canManageOperations, loadPagedCouriers]);

  const loadUnverifiedSummary = useCallback(async () => {
    if (!canManageOperations) return;
    setUnverifiedSummary((prev) => ({ ...prev, loading: true }));
    try {
      const token = await getAuthToken();
      if (!token) {
        setUnverifiedSummary((prev) => ({ ...prev, loading: false }));
        return;
      }
      const res = await apiFetch('/api/admin/unverified-accounts-summary', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success) {
        setUnverifiedSummary((prev) => ({
          ...prev,
          loading: false,
          flaggedCount: Number(json.flaggedCount || 0),
        }));
      } else {
        setUnverifiedSummary((prev) => ({ ...prev, loading: false }));
      }
    } catch {
      setUnverifiedSummary((prev) => ({ ...prev, loading: false }));
    }
  }, [canManageOperations, getAuthToken]);

  const loadPhoneAuthHealth = useCallback(async () => {
    if (!canManageOperations) return;
    try {
      const token = await getAuthToken();
      if (!token) return;
      const res = await apiFetch('/api/admin/config-health', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success && json.phoneAuth) {
        setPhoneAuthHealth({
          loading: false,
          ready: Boolean(json.phoneAuth.ready),
          supabasePhoneAuthEnabled: Boolean(json.phoneAuth.supabasePhoneAuthEnabled),
          smsGatewayConfigured: Boolean(json.phoneAuth.smsGatewayConfigured),
          provider: String(json.phoneAuth.provider || 'none'),
        });
      }
    } catch {
      // ignore non-critical health check error
    }
  }, [canManageOperations, getAuthToken]);

  const loadPendingTopupsCount = useCallback(async () => {
    if (!canManageFinance) return;
    try {
      const token = await getAuthToken();
      if (!token) return;
      const res = await apiFetch('/api/wallet/summary', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success) {
        setPendingTopupRequestsCount(Number(json.pendingTopupRequestsCount || 0));
      }
    } catch {
      // ignore transient poll error
    }
  }, [canManageFinance, getAuthToken]);

  useEffect(() => {
    if (canManageOperations && (activeTab === 'dashboard' || activeTab === 'pricing')) {
      loadUnverifiedSummary();
      loadPhoneAuthHealth();
    }
    if (canManageFinance && (activeTab === 'dashboard' || activeTab === 'payments')) {
      void loadPendingTopupsCount();
    }
  }, [activeTab, canManageOperations, canManageFinance, loadUnverifiedSummary, loadPhoneAuthHealth, loadPendingTopupsCount]);

  const handleSendAdminPhoneOtp = async () => {
    setAdminPhoneFeedback(null);
    const e164 = normalizePhoneE164(adminPhoneInput);
    if (!e164 || e164.length < 10) {
      setAdminPhoneFeedback({ type: 'error', text: 'Saisissez un numéro valide (ex: +223 70 00 00 00).' });
      return;
    }
    setAdminPhoneOtpBusy(true);
    try {
      const res = await sendPhoneOtp(e164, 'admin', 'admin_bind');
      if (!res.success || !res.challengeId) {
        setAdminPhoneFeedback({
          type: 'error',
          text: res.error || 'Passerelle SMS non prête. Vous pouvez tout de même enregistrer le numéro.',
        });
        return;
      }
      setAdminPhoneChallengeId(res.challengeId);
      setAdminPhoneOtpCode('');
      setAdminPhoneVerificationToken(null);
      setAdminPhoneFeedback({
        type: 'success',
        text: `Code SMS envoyé vers ${res.maskedPhone || e164}. Saisissez-le pour valider.`,
      });
    } finally {
      setAdminPhoneOtpBusy(false);
    }
  };

  const handleBindAdminPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPhoneBinding(true);
    setAdminPhoneFeedback(null);
    try {
      const token = await getAuthToken();
      if (!token) {
        setAdminPhoneFeedback({ type: 'error', text: 'Session administrateur expirée.' });
        return;
      }
      let verifiedToken = adminPhoneVerificationToken;
      if (!verifiedToken && adminPhoneChallengeId && isValidOtpCodeFormat(adminPhoneOtpCode)) {
        const otpCheck = await verifyPhoneOtp(adminPhoneChallengeId, adminPhoneInput.trim(), adminPhoneOtpCode, {
          purpose: 'admin_bind',
        });
        if (!otpCheck.success || !otpCheck.phoneVerificationToken) {
          setAdminPhoneFeedback({
            type: 'error',
            text: otpCheck.error || 'Code SMS invalide ou expiré.',
          });
          return;
        }
        verifiedToken = otpCheck.phoneVerificationToken;
        setAdminPhoneVerificationToken(verifiedToken);
      }

      const res = await apiFetch('/api/admin/bind-phone', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          phone: adminPhoneInput.trim(),
          ...(verifiedToken ? { phoneVerificationToken: verifiedToken } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setAdminPhoneFeedback({
          type: 'error',
          text: json?.error || 'Impossible de lier ce numéro de téléphone.',
        });
        return;
      }
      if (json.phone) {
        setAdminPhoneInput(json.phone);
        await updateCurrentUser({ phone: json.phone });
      }
      setAdminPhoneChallengeId(null);
      setAdminPhoneOtpCode('');
      setAdminPhoneVerificationToken(null);
      setAdminPhoneFeedback({
        type: 'success',
        text: json.message || 'Numéro administrateur lié avec succès.',
      });
    } catch {
      setAdminPhoneFeedback({ type: 'error', text: 'Erreur réseau lors de la liaison du numéro.' });
    } finally {
      setAdminPhoneBinding(false);
    }
  };

  const handlePurgeUnverifiedAccounts = async () => {
    setUnverifiedSummary((prev) => ({ ...prev, purging: true, feedback: undefined }));
    try {
      const token = await getAuthToken();
      if (!token) {
        setUnverifiedSummary((prev) => ({
          ...prev,
          purging: false,
          feedback: { type: 'error', text: 'Session administrateur expirée.' },
        }));
        return;
      }
      const res = await apiFetch('/api/admin/purge-unverified-accounts', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setUnverifiedSummary((prev) => ({
          ...prev,
          purging: false,
          feedback: { type: 'error', text: json?.error || 'Échec de la purge.' },
        }));
        return;
      }
      setUnverifiedSummary({
        loading: false,
        flaggedCount: 0,
        purging: false,
        feedback: {
          type: 'success',
          text:
            json.message ||
            `${Number(json.deletedCount || 0)} compte(s) non vérifié(s) supprimé(s).`,
        },
      });
      refreshFromSupabase().catch(() => {});
    } catch {
      setUnverifiedSummary((prev) => ({
        ...prev,
        purging: false,
        feedback: { type: 'error', text: 'Erreur réseau lors de la purge des comptes.' },
      }));
    }
  };

  if (!currentUser || !canAccessSpace(currentUser.role, 'admin')) {
    return (
      <div className="bg-zinc-950 border border-rose-500/40 rounded-3xl p-6 text-center text-rose-200 text-xs">
        Accès refusé (403) : cet espace administrateur est strictement privé.
      </div>
    );
  }

  const isPrimaryAdmin = currentUser.role === 'admin';

  const flaggedOrdersCount = orders.filter(
    (o) => o.compliance_status === 'flagged' || o.compliance_status === 'rejected'
  ).length;

  // Filtered lists
  const filteredOrders = orders.filter((o) => {
    let matchesFilter = true;
    if (orderFilter === 'flagged') {
      matchesFilter = o.compliance_status === 'flagged' || o.compliance_status === 'rejected';
    } else if (orderFilter === 'scheduled') {
      matchesFilter = o.delivery_mode === 'scheduled';
    } else if (orderFilter !== 'all') {
      matchesFilter = o.status === orderFilter;
    }

    const matchesService =
      orderServiceFilter === 'all' ||
      parseOrderServiceInfo(o).serviceType === orderServiceFilter;
    const matchesSearch =
      !searchQuery ||
      o.tracking_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.client_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.pickup_quartier.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.delivery_quartier.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesFilter && matchesService && matchesSearch;
  });

  const pendingCouriers = couriers.filter(
    (c) => c.status === 'en_attente' || c.status === 'info_requise'
  );
  const approvedCouriers = couriers.filter((c) => c.status === 'approuve');
  const onlineCouriers = couriers.filter((c) => c.status === 'approuve' && c.is_online !== false);
  const suspendedCouriers = couriers.filter((c) => c.status === 'suspendu');
  const rejectedCouriers = couriers.filter((c) => c.status === 'rejete');

  const filteredApplications = couriers.filter((c) => {
    const isInfoReq =
      c.status === 'info_requise' ||
      (c.status === 'en_attente' &&
        typeof c.rejection_reason === 'string' &&
        c.rejection_reason.startsWith('[INFOS REQUISES]'));

    if (applicationFilter === 'pending_all') {
      return c.status === 'en_attente' || c.status === 'info_requise';
    }
    if (applicationFilter === 'info_requise') {
      return isInfoReq;
    }
    if (applicationFilter === 'en_attente') {
      return c.status === 'en_attente' && !isInfoReq;
    }
    return c.status === 'rejete';
  });

  const filteredAllCouriers = couriers.filter((c) => {
    const isInfoReq =
      c.status === 'info_requise' ||
      (c.status === 'en_attente' &&
        typeof c.rejection_reason === 'string' &&
        c.rejection_reason.startsWith('[INFOS REQUISES]'));

    let matchesStatus = true;
    if (courierStatusFilter === 'info_requise') {
      matchesStatus = isInfoReq;
    } else if (courierStatusFilter === 'en_attente') {
      matchesStatus = c.status === 'en_attente' || c.status === 'info_requise';
    } else if (courierStatusFilter !== 'all') {
      matchesStatus = c.status === courierStatusFilter;
    }

    const q = courierSearchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      c.full_name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      c.vehicle_plate.toLowerCase().includes(q);

    return matchesStatus && matchesSearch;
  });

  const filteredClients = clients.filter((cli) => {
    if (!clientSearchQuery) return true;
    const q = clientSearchQuery.toLowerCase();
    return (
      cli.full_name.toLowerCase().includes(q) ||
      cli.phone.toLowerCase().includes(q) ||
      (cli.email || '').toLowerCase().includes(q) ||
      cli.commune.toLowerCase().includes(q)
    );
  });

  const inProgressOrders = orders.filter((o) =>
    ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
  );

  const handleExportCSV = () => {
    const csvContent = generateCSVExport(orders, payments, expenses);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `bko-livraison-export-${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadProjectZip = async () => {
    if (!isPrimaryAdmin || zipDownloading) return;
    setZipDownloading(true);
    setCourierActionFeedback(null);
    try {
      const token = await getAuthToken();
      if (!token) {
        setCourierActionFeedback({
          type: 'error',
          text: 'Session administrateur expirée. Veuillez vous reconnecter.',
        });
        return;
      }
      const res = await apiFetch('/api/admin/export-project-zip', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setCourierActionFeedback({
          type: 'error',
          text: err.error || 'Téléchargement ZIP refusé.',
        });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `bko-livraison-complet-${new Date().toISOString().split('T')[0]}.zip`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      setCourierActionFeedback({
        type: 'error',
        text: 'Erreur réseau lors de la création du fichier ZIP.',
      });
    } finally {
      setZipDownloading(false);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expTitle || expAmount <= 0) return;

    await addExpense({
      title: expTitle,
      category: expCategory,
      amount_fcfa: Number(expAmount),
      date: new Date().toISOString().split('T')[0],
      recorded_by: currentUser?.full_name || 'Admin',
      receipt_ref: expReceipt || undefined,
    });

    setExpTitle('');
    setExpReceipt('');
    setIsAddingExpense(false);
  };

  const handleApproveCourier = async (courierId: string, fullName: string, defaultRate?: number) => {
    setProcessingCourierId(courierId);
    setCourierActionFeedback(null);
    const chosenRate = commissionRates[courierId] ?? defaultRate ?? DEFAULT_COURIER_COMMISSION_PERCENT;
    const res = await approveCourier(courierId, chosenRate);
    setProcessingCourierId(null);
    if (res.success) {
      setCourierActionFeedback({
        type: 'success',
        text: `Candidature de ${fullName} acceptée. Accès aux missions activé et notification envoyée (commission ${chosenRate} %).`,
      });
    } else {
      setCourierActionFeedback({
        type: 'error',
        text: res.error || 'Impossible de valider ce livreur.',
      });
    }
  };

  const handleRejectCourier = async (courierId: string, fullName: string) => {
    setProcessingCourierId(courierId);
    setCourierActionFeedback(null);
    const reason =
      rejectionReasons[courierId]?.trim() || 'Dossier incomplet ou véhicule non conforme';
    const res = await rejectCourier(courierId, reason);
    setProcessingCourierId(null);
    if (res.success) {
      setCourierActionFeedback({
        type: 'success',
        text: `Demande de ${fullName} refusée (${reason}). Notification envoyée au candidat.`,
      });
    } else {
      setCourierActionFeedback({
        type: 'error',
        text: res.error || 'Impossible de refuser cette candidature.',
      });
    }
  };

  const handleRequestCourierInfo = async (courierId: string, fullName: string) => {
    const missingInfo = infoRequestsText[courierId]?.trim();
    if (!missingInfo) {
      setCourierActionFeedback({
        type: 'error',
        text: `Veuillez préciser les informations complémentaires attendues pour ${fullName}.`,
      });
      return;
    }
    setProcessingCourierId(courierId);
    setCourierActionFeedback(null);
    const res = await requestCourierInfo(courierId, missingInfo);
    setProcessingCourierId(null);
    if (res.success) {
      setCourierActionFeedback({
        type: 'success',
        text: `Demande d'informations complémentaires envoyée à ${fullName}.`,
      });
    } else {
      setCourierActionFeedback({
        type: 'error',
        text: res.error || 'Impossible d’envoyer la demande d’informations.',
      });
    }
  };

  const handleSuspendCourier = async (courierId: string, fullName: string) => {
    setProcessingCourierId(courierId);
    setCourierActionFeedback(null);
    const reason = rejectionReasons[courierId]?.trim() || 'Compte temporairement suspendu par la direction';
    const res = await suspendCourier(courierId, reason);
    setProcessingCourierId(null);
    if (res.success) {
      setCourierActionFeedback({
        type: 'success',
        text: `Compte livreur de ${fullName} suspendu et journalisé dans audit_logs.`,
      });
    } else {
      setCourierActionFeedback({
        type: 'error',
        text: res.error || 'Impossible de suspendre ce livreur.',
      });
    }
  };

  const handleReactivateCourier = async (courier: CourierProfile) => {
    setProcessingCourierId(courier.id);
    setCourierActionFeedback(null);
    const res = await reactivateCourier(courier.id, courier.commission_rate_percent || DEFAULT_COURIER_COMMISSION_PERCENT);
    setProcessingCourierId(null);
    if (res.success) {
      setCourierActionFeedback({
        type: 'success',
        text: `Compte livreur de ${courier.full_name} réactivé et journalisé dans audit_logs.`,
      });
    } else {
      setCourierActionFeedback({
        type: 'error',
        text: res.error || 'Impossible de réactiver ce livreur.',
      });
    }
  };

  const handleOpenCourierActivity = async (courier: CourierProfile) => {
    setActivityModal({
      courier,
      loading: true,
      orders: [],
      logs: [],
    });
    const res = await getCourierActivity(courier.id);
    setActivityModal({
      courier,
      loading: false,
      orders: res.orders || [],
      logs: res.activityLogs || [],
      error: res.success ? undefined : res.error,
    });
  };

  const handlePreviewCourierDoc = async (
    courierId: string,
    courierName: string,
    docType: 'id_document' | 'driver_license' | 'profile_photo',
    title: string
  ) => {
    setCourierActionFeedback(null);
    const res = await getCourierDocumentUrl(courierId, docType);
    if (res.success && res.url) {
      setDocPreview({ title, courierName, url: res.url });
    } else {
      setCourierActionFeedback({
        type: 'error',
        text: res.error || 'Aperçu du document indisponible.',
      });
    }
  };

  const handleOrderComplianceAction = async (
    orderId: string,
    action: 'approve' | 'flag' | 'reject',
    reason?: string
  ) => {
    setComplianceBusy(true);
    setOrderActionFeedback(null);
    const res = await reviewOrderCompliance(orderId, action, reason);
    setComplianceBusy(false);
    if (res.success) {
      setOrderActionFeedback({
        type: 'success',
        text:
          action === 'approve'
            ? 'Commande approuvée par le contrôle de conformité.'
            : action === 'flag'
            ? 'Commande marquée en vigilance pour inspection.'
            : 'Commande refusée pour non-conformité. Client notifié.',
      });
      setComplianceModal(null);
      setComplianceReason('');
    } else {
      setOrderActionFeedback({
        type: 'error',
        text: res.error || 'Action de conformité impossible.',
      });
    }
  };

  const handleConfirmAdminOrderModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!complianceModal) return;
    if (complianceModal.action === 'reject') {
      await handleOrderComplianceAction(
        complianceModal.order.id,
        'reject',
        complianceReason.trim() || 'Marchandise non conforme aux conditions de transport'
      );
      return;
    }
    setComplianceBusy(true);
    setOrderActionFeedback(null);
    const res = await cancelOrder(
      complianceModal.order.id,
      complianceReason.trim() || 'Annulation administrative'
    );
    setComplianceBusy(false);
    if (res.success) {
      setOrderActionFeedback({ type: 'success', text: 'Commande annulée et créneau libéré.' });
      setComplianceModal(null);
      setComplianceReason('');
    } else {
      setOrderActionFeedback({ type: 'error', text: res.error || 'Annulation impossible.' });
    }
  };

  const handleSavePricingRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setPricingSaving(true);
    setPricingSaveFeedback(null);
    const res = await updatePricingRule({
      ...pricingDraft,
      pricing_configured_by_admin: true,
    });
    setPricingSaving(false);
    setPricingSaveFeedback(
      res.success
        ? { type: 'success', text: 'Grille tarifaire réelle enregistrée et activée pour les devis.' }
        : { type: 'error', text: res.error || 'Impossible d’enregistrer la grille tarifaire.' }
    );
  };

  const handleDashboardNavigate = (tab: string, filter?: string) => {
    if (['applications', 'couriers', 'clients', 'fleet_map', 'catalog_schedule'].includes(tab) && !canManageOperations) return;
    if (['payments', 'expenses'].includes(tab) && !canManageFinance) return;
    if (['database', 'pricing'].includes(tab) && !isPrimaryAdmin) return;
    setActiveTab(tab as AdminTab);
    if (tab === 'couriers' && filter) setCourierStatusFilter(filter);
    if (tab === 'orders' && filter) setOrderFilter(filter);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Executive Obsidian Noir Admin Header */}
      <section className="relative overflow-hidden rounded-3xl bg-zinc-950 border border-zinc-800/90 p-5 sm:p-7 shadow-2xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 h-64 w-64 rounded-full bg-[#FF4D00]/15 blur-3xl"
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-[#FF4D00] flex items-center justify-center text-white shadow-lg shadow-orange-950/50 shrink-0">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className="font-bold uppercase tracking-widest text-[#FF4D00]">
                  Centre de Pilotage Privé
                </span>
                <span aria-hidden="true">·</span>
                <span className="uppercase font-semibold text-zinc-300">
                  Rôle {currentUser.role}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                Administration et gestion de la plateforme
              </h1>
              <p className="text-xs text-zinc-400">
                Validations livreurs, suivi temps réel, base de données sécurisée, comptabilité et audit.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => refreshFromSupabase()}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-zinc-100 text-xs font-bold rounded-xl border border-zinc-700 transition active:scale-[0.98]"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#FF4D00]" /> Actualiser
            </button>
            {isPrimaryAdmin && (
              <button
                type="button"
                onClick={() => void handleDownloadProjectZip()}
                disabled={zipDownloading}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white text-xs font-bold rounded-xl border border-zinc-700 transition active:scale-[0.98]"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                {zipDownloading ? 'Création ZIP...' : 'Télécharger ZIP'}
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCSV}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold rounded-xl shadow-lg shadow-orange-950/30 transition active:scale-[0.98]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Exporter CSV
            </button>
          </div>
        </div>
      </section>

      {/* Admin Navigation Tabs */}
      <nav
        aria-label="Sections d'administration"
        className="flex items-center lg:flex-wrap gap-1.5 bg-zinc-950 p-1.5 rounded-2xl border border-zinc-800 overflow-x-auto lg:overflow-visible max-w-full"
      >
        <button
          type="button"
          onClick={() => setActiveTab('dashboard')}
          className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
            activeTab === 'dashboard'
              ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
              : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" /> Tableau de bord général
        </button>

        {canManageOperations && (
          <button
            type="button"
            onClick={() => setActiveTab('fleet_map')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'fleet_map'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Radio className="w-4 h-4 text-emerald-400" />
            <span>Carte Flotte Live ({onlineCouriers.length})</span>
          </button>
        )}

        {canManageOperations && (
          <button
            type="button"
            onClick={() => setActiveTab('applications')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'applications'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            <span>
              Demandes des livreurs{pendingCouriers.length > 0 ? ` (${pendingCouriers.length})` : ''}
            </span>
          </button>
        )}

        {canManageOperations && (
          <button
            type="button"
            onClick={() => setActiveTab('couriers')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'couriers'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Bike className="w-4 h-4" /> Tous les livreurs ({(exactCounts?.totalCouriers ?? couriers.length).toLocaleString('fr-FR')})
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('orders')}
          className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
            activeTab === 'orders'
              ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
              : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
          }`}
        >
          <Package className="w-4 h-4" /> Commandes ({(exactCounts?.totalOrders ?? orders.length).toLocaleString('fr-FR')})
          {flaggedOrdersCount > 0 && (
            <span className="ml-1 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-mono">
              {flaggedOrdersCount}
            </span>
          )}
        </button>

        {canManageOperations && (
          <button
            type="button"
            onClick={() => setActiveTab('catalog_schedule')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'catalog_schedule'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <CalendarClock className="w-4 h-4" /> Catalogue &amp; Créneaux
          </button>
        )}

        {canManageOperations && (
          <button
            type="button"
            onClick={() => setActiveTab('clients')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'clients'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Users className="w-4 h-4" /> Clients ({(exactCounts?.totalClients ?? clients.length).toLocaleString('fr-FR')})
          </button>
        )}

        {isPrimaryAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('database')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'database'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Database className="w-4 h-4" /> Base de données
          </button>
        )}

        {canManageFinance && (
          <button
            type="button"
            onClick={() => setActiveTab('payments')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'payments'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <CreditCard className="w-4 h-4" /> Paiements &amp; 20 %
            {pendingTopupRequestsCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-500 text-zinc-950 text-[10px] font-mono font-black">
                {pendingTopupRequestsCount}
              </span>
            )}
          </button>
        )}

        {canManageFinance && (
          <button
            type="button"
            onClick={() => setActiveTab('expenses')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'expenses'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <DollarSign className="w-4 h-4" /> Dépenses ({expenses.length})
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
            activeTab === 'audit'
              ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
              : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
          }`}
        >
          <Clock className="w-4 h-4" /> Journal d&apos;audit ({auditLogs.length})
        </button>

        {isPrimaryAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('soc')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'soc'
                ? 'bg-sky-600 text-white shadow-md shadow-sky-950/40'
                : 'text-sky-300 hover:text-white hover:bg-zinc-900 border border-sky-500/30'
            }`}
          >
            <ShieldAlert className="w-4 h-4 text-sky-400" />
            <span>Centre de Cybersécurité</span>
          </button>
        )}

        {isPrimaryAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('pricing')}
            className={`min-h-[42px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
              activeTab === 'pricing'
                ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Settings className="w-4 h-4" /> Paramètres
          </button>
        )}
      </nav>

      <div>
        {/* TAB 1: GENERAL DASHBOARD (KPIs + CHARTS + LIVE OPERATIONS) */}
        {activeTab === 'dashboard' && (
          <motion.div
            key="admin-dashboard"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-6"
          >
            <AdminDashboardStats
              clients={clients}
              couriers={couriers}
              orders={orders}
              financialSummary={financialSummary}
              exactCounts={exactCounts}
              platformCapacity={platformCapacity}
              onNavigateTab={handleDashboardNavigate}
            />

            {/* Pending Orange Money 20% deposits alert banner */}
            {canManageFinance && pendingTopupRequestsCount > 0 && (
              <div className="p-4 sm:p-5 rounded-3xl bg-white text-zinc-950 border-2 border-emerald-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-zinc-950">
                      {pendingTopupRequestsCount} dépôt(s) Orange Money 20 % en attente de validation
                    </h4>
                    <p className="text-xs text-zinc-600 mt-0.5">
                      Un ou plusieurs livreurs ont envoyé la commission de 20 % sur votre numéro Orange Money et attendent le déblocage.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('payments')}
                  className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-extrabold transition shrink-0 shadow-md"
                >
                  Valider les dépôts ({pendingTopupRequestsCount})
                </button>
              </div>
            )}

            {/* Pending couriers alert banner */}
            {canManageOperations && pendingCouriers.length > 0 && (
              <div className="p-4 sm:p-5 rounded-3xl bg-white text-zinc-950 border border-[#FF4D00]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-zinc-950 text-[#FF4D00] flex items-center justify-center shrink-0">
                    <AlertCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-zinc-950">
                      {pendingCouriers.length} demande(s) d&apos;inscription livreur à traiter
                    </h4>
                    <p className="text-xs text-zinc-600 mt-0.5">
                      Consultez la pièce d&apos;identité, le véhicule et validez ou demandez un complément.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('applications')}
                  className="min-h-[44px] px-4 py-2 bg-[#FF4D00] hover:bg-orange-500 text-white rounded-xl text-xs font-extrabold transition shrink-0 shadow-md"
                >
                  Ouvrir « Demandes des livreurs » ({pendingCouriers.length})
                </button>
              </div>
            )}

            {/* Sécurité comptes Clients & Livreurs */}
            {canManageOperations && (
              <div className="p-4 sm:p-5 rounded-3xl bg-zinc-950 border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <h4 className="font-extrabold text-white">
                        Sécurité comptes Clients &amp; Livreurs
                      </h4>
                      <span aria-hidden="true" className="text-zinc-600">·</span>
                      <span
                        className={`font-bold font-mono ${
                          unverifiedSummary.flaggedCount > 0 ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {unverifiedSummary.loading
                          ? 'Analyse...'
                          : unverifiedSummary.flaggedCount > 0
                          ? `${unverifiedSummary.flaggedCount} compte(s) incomplet(s)`
                          : '100% conformes (Admin protégé)'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400">
                      Contrôle d&apos;intégrité : vérifie que chaque compte Client &amp; Livreur dispose d&apos;un identifiant valide (+223 ou e-mail) et d&apos;un accès protégé par mot de passe. Les comptes administrateurs ne sont jamais supprimés.
                    </p>
                    {unverifiedSummary.feedback && (
                      <p
                        className={`text-xs font-semibold ${
                          unverifiedSummary.feedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {unverifiedSummary.feedback.text}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={unverifiedSummary.purging}
                  onClick={handlePurgeUnverifiedAccounts}
                  className="min-h-[44px] px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition shrink-0"
                >
                  {unverifiedSummary.purging
                    ? 'Nettoyage en cours...'
                    : 'Nettoyer les comptes incomplets'}
                </button>
              </div>
            )}

            {/* Liaison Téléphone Administrateur & Statut SMS OTP */}
            {isPrimaryAdmin && (
              <div className="p-4 sm:p-5 rounded-3xl bg-zinc-950 border border-zinc-800 space-y-3 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <Smartphone className="w-4 h-4 text-[#FF4D00]" />
                    <h4 className="font-extrabold text-white">
                      Statut SMS OTP &amp; Liaison Téléphone Administrateur
                    </h4>
                  </div>
                  <span
                    className={`text-[11px] font-bold font-mono ${
                      phoneAuthHealth?.ready ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {phoneAuthHealth
                      ? phoneAuthHealth.ready
                        ? `Passerelle SMS prête (${phoneAuthHealth.provider})`
                        : 'Fournisseur SMS (Supabase / Externe) à configurer'
                      : 'Vérification passerelle SMS...'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-zinc-400 bg-zinc-900/70 p-3 rounded-2xl border border-zinc-800">
                  <div>
                    <span className="block text-zinc-500">UUID Admin protégé</span>
                    <span className="font-mono text-zinc-200 break-all">{currentUser.id}</span>
                  </div>
                  <div>
                    <span className="block text-zinc-500">Compte Admin</span>
                    <span className="font-mono text-zinc-200">{currentUser.email || '—'}</span>
                  </div>
                  <div>
                    <span className="block text-zinc-500">Téléphone lié</span>
                    <span className="font-mono text-emerald-300">
                      {currentUser.phone || 'Non configuré'}
                    </span>
                  </div>
                </div>

                <form onSubmit={handleBindAdminPhone} className="space-y-2">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <label htmlFor="bko-admin-bind-phone" className="sr-only">
                      Numéro de téléphone administrateur
                    </label>
                    <input
                      id="bko-admin-bind-phone"
                      type="tel"
                      placeholder="+223 70 00 00 00"
                      value={adminPhoneInput}
                      onChange={(e) => {
                        setAdminPhoneInput(e.target.value);
                        setAdminPhoneChallengeId(null);
                        setAdminPhoneVerificationToken(null);
                        setAdminPhoneOtpCode('');
                      }}
                      className="flex-1 px-3 py-2.5 bg-zinc-900 border border-zinc-800 rounded-xl text-white text-xs font-mono outline-hidden focus:border-[#FF4D00]"
                    />
                    {phoneAuthHealth?.ready && (
                      <button
                        type="button"
                        onClick={handleSendAdminPhoneOtp}
                        disabled={adminPhoneOtpBusy}
                        className="min-h-[40px] px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shrink-0"
                      >
                        {adminPhoneOtpBusy ? 'Envoi...' : 'Recevoir code SMS'}
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={adminPhoneBinding}
                      className="min-h-[40px] px-4 py-2 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition shrink-0"
                    >
                      {adminPhoneBinding
                        ? 'Enregistrement...'
                        : adminPhoneChallengeId
                        ? 'Valider OTP & Lier'
                        : 'Lier mon numéro'}
                    </button>
                  </div>
                  {adminPhoneChallengeId && (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Code SMS à 6 chiffres"
                        value={adminPhoneOtpCode}
                        onChange={(e) => setAdminPhoneOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-48 px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white text-xs font-mono tracking-widest outline-hidden focus:border-[#FF4D00]"
                      />
                      <span className="text-[11px] text-zinc-400">
                        Saisissez le code SMS puis cliquez sur &laquo;&nbsp;Valider OTP &amp; Lier&nbsp;&raquo;.
                      </span>
                    </div>
                  )}
                </form>

                {adminPhoneFeedback && (
                  <p
                    className={`text-xs font-semibold ${
                      adminPhoneFeedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {adminPhoneFeedback.text}
                  </p>
                )}
              </div>
            )}

            {/* Connected Couriers & Active Missions Live Strip */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 space-y-3 shadow-xl">
                <h3 className="text-xs font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                  <Radio className="w-4 h-4 text-emerald-400" />
                  Livreurs Connectés en Ligne ({onlineCouriers.length})
                </h3>
                {onlineCouriers.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-2">Aucun livreur connecté actuellement.</p>
                ) : (
                  <div className="space-y-2">
                    {onlineCouriers.map((c) => (
                      <div
                        key={c.id}
                        className="p-3 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-bold text-white">{c.full_name}</span>
                          <span className="text-zinc-400 text-[11px] block">
                            {c.vehicle_type.toUpperCase()} ({c.vehicle_plate}) · {c.commune}
                          </span>
                        </div>
                        <span className="text-[11px] font-bold text-emerald-400">En ligne</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 space-y-3 shadow-xl">
                <h3 className="text-xs font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                  <Bike className="w-4 h-4 text-[#FF4D00]" />
                  Missions Actives sur le Terrain ({inProgressOrders.length})
                </h3>
                {inProgressOrders.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-2">Aucune mission en transit actuellement.</p>
                ) : (
                  <div className="space-y-2">
                    {inProgressOrders.map((o) => {
                      const oInfo = parseOrderServiceInfo(o);
                      return (
                        <div
                          key={o.id}
                          className="p-3 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-[#FF4D00]">{o.tracking_number}</span>
                              {oInfo.isTaxi && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FF4D00]/20 text-[#FF4D00] text-[10px] font-bold">
                                  Taxi · {oInfo.passengerCount} pass.
                                </span>
                              )}
                            </div>
                            <span className="text-zinc-300 text-[11px] block">
                              {o.pickup_quartier} → {o.delivery_quartier} · {o.courier_name}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-white">
                            {getOrderStatusLabel(o.status, oInfo.serviceType)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Recent Orders table */}
            <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-zinc-950 uppercase tracking-wider">
                  Flux d&apos;Expéditions Récentes
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('orders')}
                  className="text-xs text-[#FF4D00] hover:text-orange-600 font-extrabold"
                >
                  Voir toutes les commandes ({orders.length}) →
                </button>
              </div>

              {orders.length === 0 ? (
                <p className="text-xs text-zinc-500 py-6 text-center">
                  Aucune commande enregistrée pour le moment.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-zinc-500 border-b border-zinc-200">
                      <tr>
                        <th className="py-2.5 px-3 font-bold">N° Suivi</th>
                        <th className="py-2.5 px-3 font-bold">Expéditeur</th>
                        <th className="py-2.5 px-3 font-bold">Destination</th>
                        <th className="py-2.5 px-3 font-bold">Tarif FCFA</th>
                        <th className="py-2.5 px-3 font-bold">Livreur</th>
                        <th className="py-2.5 px-3 font-bold">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 text-zinc-800">
                      {orders.slice(0, 6).map((o) => {
                        const oInfo = parseOrderServiceInfo(o);
                        return (
                          <tr key={o.id} className="hover:bg-zinc-50">
                            <td className="py-3 px-3 font-mono font-bold text-[#FF4D00]">
                              <div className="flex items-center gap-1.5">
                                <span>{o.tracking_number}</span>
                                {oInfo.isTaxi && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FF4D00]/10 text-[#FF4D00] text-[10px] font-sans font-bold">
                                    Taxi
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-semibold">{o.client_name}</td>
                            <td className="py-3 px-3">
                              {o.delivery_commune} ({o.delivery_quartier})
                            </td>
                            <td className="py-3 px-3 font-mono font-bold tabular-nums">
                              {formatFCFA(o.delivery_fee_fcfa)}
                            </td>
                            <td className="py-3 px-3">{o.courier_name || 'Non affecté'}</td>
                            <td className="py-3 px-3">
                              <span className="font-bold text-zinc-900">
                                {getOrderStatusLabel(o.status, oInfo.serviceType)}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {/* TAB 1B: LIVE FLEET GPS MAP */}
        {activeTab === 'fleet_map' && canManageOperations && (
          <motion.div
            key="admin-fleet-map"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <AdminFleetLiveMap
              couriers={couriers}
              orders={orders}
              liveLocationsByCourierId={liveLocationsByCourierId}
              onRefresh={refreshFromSupabase}
            />
          </motion.div>
        )}

        {/* TAB 2: DEMANDES DES LIVREURS (FULL REVIEW + 3 ACTIONS) */}
        {activeTab === 'applications' && canManageOperations && (
          <motion.div
            key="admin-applications"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xl">
              <div>
                <h2 className="text-base font-extrabold text-white">
                  Demandes des livreurs ({pendingCouriers.length} dossier(s) à traiter)
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Vérifiez identité, photo, véhicule et pièces justificatives avant d&apos;accepter, refuser ou demander un complément.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setApplicationFilter('pending_all')}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                    applicationFilter === 'pending_all'
                      ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
                  }`}
                >
                  À traiter ({pendingCouriers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setApplicationFilter('en_attente')}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                    applicationFilter === 'en_attente'
                      ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
                  }`}
                >
                  Nouvelles candidatures
                </button>
                <button
                  type="button"
                  onClick={() => setApplicationFilter('info_requise')}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                    applicationFilter === 'info_requise'
                      ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
                  }`}
                >
                  Infos demandées
                </button>
                <button
                  type="button"
                  onClick={() => setApplicationFilter('rejete')}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                    applicationFilter === 'rejete'
                      ? 'bg-rose-600 text-white border-rose-500'
                      : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
                  }`}
                >
                  Refusées ({rejectedCouriers.length})
                </button>
              </div>
            </div>

            {courierActionFeedback && (
              <div
                role="status"
                className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
                  courierActionFeedback.type === 'success'
                    ? 'bg-zinc-950 border-emerald-500/50 text-emerald-300'
                    : 'bg-zinc-950 border-rose-500/50 text-rose-300'
                }`}
              >
                <span className="font-medium">{courierActionFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setCourierActionFeedback(null)}
                  className="text-zinc-400 hover:text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {filteredApplications.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center space-y-2 shadow-xl">
                <UserCheck className="w-10 h-10 text-[#FF4D00] mx-auto" />
                <p className="text-xs font-semibold text-zinc-600">
                  Aucune demande de livreur dans cette catégorie pour le moment.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredApplications.map((c) => {
                  const isProcessing = processingCourierId === c.id;
                  const currentCommission = commissionRates[c.id] ?? c.commission_rate_percent ?? DEFAULT_COURIER_COMMISSION_PERCENT;
                  const badge = getCourierStatusBadge(c);

                  return (
                    <article
                      key={c.id}
                      className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl"
                    >
                      {/* Candidate Identity Header */}
                      <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                        <div className="flex items-center gap-3 min-w-0">
                          {c.profile_photo_url && c.profile_photo_url.startsWith('data:image/') ? (
                            <img
                              src={c.profile_photo_url}
                              alt={c.full_name}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-2xl object-cover border border-zinc-200 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-2xl bg-zinc-950 text-[#FF4D00] flex items-center justify-center font-black text-base shrink-0">
                              {c.full_name.charAt(0)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <h3 className="text-sm font-extrabold text-zinc-950 truncate">{c.full_name}</h3>
                            <p className="text-xs text-zinc-700 font-mono">{c.phone}</p>
                            <p className="text-[11px] text-zinc-500 truncate">{c.email || 'Email non renseigné'}</p>
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border shrink-0 ${badge.classes}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      {/* All 10 Verification Details */}
                      <div className="p-4 bg-zinc-50 rounded-2xl border border-zinc-200 text-xs grid grid-cols-1 sm:grid-cols-2 gap-2 text-zinc-700">
                        <p>
                          <span className="text-zinc-500">Adresse :</span>{' '}
                          <strong className="text-zinc-950">{c.commune} ({c.quartier})</strong>
                        </p>
                        <p>
                          <span className="text-zinc-500">Date d’inscription :</span>{' '}
                          <strong className="text-zinc-950 font-mono tabular-nums">
                            {new Date(c.created_at).toLocaleDateString('fr-FR')}
                          </strong>
                        </p>
                        <p>
                          <span className="text-zinc-500">Type de véhicule :</span>{' '}
                          <strong className="text-zinc-950 uppercase">{c.vehicle_type}</strong>
                        </p>
                        <p>
                          <span className="text-zinc-500">Immatriculation :</span>{' '}
                          <strong className="font-mono text-[#FF4D00]">{c.vehicle_plate}</strong>
                        </p>
                        {c.driver_license_number &&
                          !['N/A', 'NON_REQUIS'].includes(c.driver_license_number) && (
                            <p>
                              <span className="text-zinc-500">Permis de conduire :</span>{' '}
                              <strong className="font-mono text-zinc-950">{c.driver_license_number}</strong>
                            </p>
                          )}
                        <p>
                          <span className="text-zinc-500">Pièce d’identité :</span>{' '}
                          <strong className="font-mono text-zinc-950">
                            {c.id_document_type || 'NINA'} · {c.id_document_number || 'Non renseigné'}
                          </strong>
                        </p>

                        {c.rejection_reason && (
                          <p className="sm:col-span-2 text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 mt-1">
                            <strong>Note / Motif :</strong> {c.rejection_reason}
                          </p>
                        )}

                        {/* Supporting Documents */}
                        <div className="sm:col-span-2 flex flex-wrap gap-2 pt-2 border-t border-zinc-200">
                          {c.profile_photo_url ? (
                            <button
                              type="button"
                              onClick={() =>
                                handlePreviewCourierDoc(c.id, c.full_name, 'profile_photo', 'Photo de profil')
                              }
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-bold transition"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#FF4D00]" /> Photo de profil
                            </button>
                          ) : (
                            <span className="text-[11px] text-zinc-400">Photo manquante</span>
                          )}
                          {c.id_document_url ? (
                            <button
                              type="button"
                              onClick={() =>
                                handlePreviewCourierDoc(c.id, c.full_name, 'id_document', 'Pièce d’identité')
                              }
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition"
                            >
                              <FileCheck className="w-3.5 h-3.5" /> Pièce d’identité
                            </button>
                          ) : (
                            <span className="text-[11px] text-zinc-400">Pièce ID non jointe</span>
                          )}
                          {c.driver_license_url && (
                            <button
                              type="button"
                              onClick={() =>
                                handlePreviewCourierDoc(c.id, c.full_name, 'driver_license', 'Permis / Document véhicule')
                              }
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition"
                            >
                              <FileCheck className="w-3.5 h-3.5" /> Permis / Justificatif
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Commission + Reason / Complementary Info Inputs */}
                      <div className="space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-zinc-700 font-bold">Commission livreur attribuée (%) :</label>
                          <input
                            type="number"
                            min={50}
                            max={95}
                            value={currentCommission}
                            onChange={(e) =>
                              setCommissionRates((prev) => ({
                                ...prev,
                                [c.id]: Math.min(95, Math.max(50, Number(e.target.value) || 70)),
                              }))
                            }
                            className="w-20 min-h-[38px] px-2 py-1 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 font-mono font-bold text-center tabular-nums"
                          />
                        </div>

                        <input
                          type="text"
                          placeholder="Motif du refus (ex: Carte grise expirée)"
                          value={rejectionReasons[c.id] || ''}
                          onChange={(e) =>
                            setRejectionReasons((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 outline-hidden focus:bg-white focus:border-rose-500"
                        />

                        <input
                          type="text"
                          placeholder="Informations manquantes à demander (ex: Merci de joindre la photo de votre pièce d’identité)"
                          value={infoRequestsText[c.id] || ''}
                          onChange={(e) =>
                            setInfoRequestsText((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 outline-hidden focus:bg-white focus:border-[#FF4D00]"
                        />
                      </div>

                      {/* 3 Mandatory Actions */}
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-zinc-100">
                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() => handleRequestCourierInfo(c.id, c.full_name)}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border border-zinc-300 disabled:opacity-50 rounded-xl text-[11px] font-bold transition"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5 text-[#FF4D00]" />
                          DEMANDER DES INFORMATIONS COMPLÉMENTAIRES
                        </button>

                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() => handleRejectCourier(c.id, c.full_name)}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 disabled:opacity-50 rounded-xl text-[11px] font-bold transition"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          REFUSER LA DEMANDE
                        </button>

                        <button
                          type="button"
                          disabled={isProcessing}
                          onClick={() => handleApproveCourier(c.id, c.full_name, c.commission_rate_percent)}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 rounded-xl text-[11px] font-extrabold transition shadow-sm"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {isProcessing ? 'Validation...' : 'ACCEPTER LE LIVREUR'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 3: TOUS LES LIVREURS (SEARCH, FILTERS, SUSPEND/REACTIVATE, ACTIVITY HISTORY) */}
        {activeTab === 'couriers' && canManageOperations && (() => {
          const displayedCouriers = isSupabaseLive
            ? pagedCouriers
            : filteredAllCouriers.slice((couriersPage - 1) * PAGE_SIZE, couriersPage * PAGE_SIZE);
          const totalCouriersExact = exactCounts?.totalCouriers ?? couriers.length;
          const activeFilteredTotal = isSupabaseLive ? pagedCouriersTotal : filteredAllCouriers.length;
          const effectiveCouriersTotalPages = isSupabaseLive
            ? pagedCouriersTotalPages
            : Math.max(1, Math.ceil(filteredAllCouriers.length / PAGE_SIZE));

          return (
            <motion.div
              key="admin-couriers"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4"
            >
              <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 space-y-4 shadow-xl">
                <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-white">
                      Tous les livreurs ({totalCouriersExact.toLocaleString('fr-FR')} / {platformCapacity.maxCouriers.toLocaleString('fr-FR')} cap.)
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Données 100 % réelles Supabase · Pagination serveur active jusqu’à {platformCapacity.maxCouriers.toLocaleString('fr-FR')} livreurs.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                    <div className="relative flex-1 sm:w-64">
                      <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-3" />
                      <input
                        type="text"
                        placeholder="Nom, téléphone ou plaque..."
                        value={courierSearchQuery}
                        onChange={(e) => {
                          setCourierSearchQuery(e.target.value);
                          setCouriersPage(1);
                        }}
                        className="w-full min-h-[40px] pl-8 pr-3 py-2 bg-zinc-900 border border-zinc-700 text-white rounded-xl text-xs outline-hidden focus:border-[#FF4D00]"
                      />
                    </div>

                    <select
                      value={courierStatusFilter}
                      onChange={(e) => {
                        setCourierStatusFilter(e.target.value);
                        setCouriersPage(1);
                      }}
                      aria-label="Filtrer les livreurs par statut"
                      className="min-h-[40px] bg-zinc-900 border border-zinc-700 text-white rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="all">Tous ({totalCouriersExact.toLocaleString('fr-FR')})</option>
                      <option value="approuve">Actifs / Approuvés ({(exactCounts?.approvedCouriers ?? approvedCouriers.length).toLocaleString('fr-FR')})</option>
                      <option value="en_attente">En attente ({(exactCounts?.pendingCouriers ?? pendingCouriers.length).toLocaleString('fr-FR')})</option>
                      <option value="info_requise">Infos requises ({(exactCounts?.infoRequiredCouriers ?? 0).toLocaleString('fr-FR')})</option>
                      <option value="suspendu">Suspendus ({(exactCounts?.suspendedCouriers ?? suspendedCouriers.length).toLocaleString('fr-FR')})</option>
                      <option value="rejete">Refusés ({(exactCounts?.rejectedCouriers ?? rejectedCouriers.length).toLocaleString('fr-FR')})</option>
                    </select>
                  </div>
                </div>

                {/* Quick filter bar */}
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { id: 'all', label: `Tous (${totalCouriersExact.toLocaleString('fr-FR')})` },
                    { id: 'approuve', label: `Actifs (${(exactCounts?.approvedCouriers ?? approvedCouriers.length).toLocaleString('fr-FR')})` },
                    { id: 'en_attente', label: `En attente (${(exactCounts?.pendingCouriers ?? pendingCouriers.length).toLocaleString('fr-FR')})` },
                    { id: 'suspendu', label: `Suspendus (${(exactCounts?.suspendedCouriers ?? suspendedCouriers.length).toLocaleString('fr-FR')})` },
                    { id: 'rejete', label: `Refusés (${(exactCounts?.rejectedCouriers ?? rejectedCouriers.length).toLocaleString('fr-FR')})` },
                  ].map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => {
                        setCourierStatusFilter(pill.id);
                        setCouriersPage(1);
                      }}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                        courierStatusFilter === pill.id
                          ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                          : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
              </div>

              {courierActionFeedback && (
                <div
                  role="status"
                  className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
                    courierActionFeedback.type === 'success'
                      ? 'bg-zinc-950 border-emerald-500/50 text-emerald-300'
                      : 'bg-zinc-950 border-rose-500/50 text-rose-300'
                  }`}
                >
                  <span>{courierActionFeedback.text}</span>
                  <button
                    type="button"
                    onClick={() => setCourierActionFeedback(null)}
                    className="text-zinc-400 hover:text-white shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {loadingPagedCouriers ? (
                <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center text-xs text-zinc-500 shadow-xl">
                  Chargement des livreurs réels depuis Supabase...
                </div>
              ) : displayedCouriers.length === 0 ? (
                <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center space-y-2 shadow-xl">
                  <Bike className="w-10 h-10 text-[#FF4D00] mx-auto" />
                  <p className="text-xs text-zinc-600 font-semibold">
                    Aucun livreur correspondant à votre recherche ou filtre.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {displayedCouriers.map((c) => {
                      const isProcessing = processingCourierId === c.id;
                      const badge = getCourierStatusBadge(c);
                      const completedCount = orders.filter(
                        (o) => o.courier_id === c.id && o.status === 'livree'
                      ).length;

                      return (
                        <article
                          key={c.id}
                          className="bg-white text-zinc-950 rounded-3xl p-5 space-y-3.5 border border-zinc-200 shadow-xl"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-2xl bg-zinc-950 text-[#FF4D00] flex items-center justify-center font-black shrink-0">
                                {c.full_name.charAt(0)}
                              </div>
                              <div className="min-w-0">
                                <h3 className="text-sm font-extrabold text-zinc-950 truncate">{c.full_name}</h3>
                                <p className="text-xs text-zinc-700 font-mono">{c.phone}</p>
                                <p className="text-[11px] text-zinc-500 truncate">{c.email}</p>
                              </div>
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border shrink-0 ${badge.classes}`}
                            >
                              {badge.label}
                            </span>
                          </div>

                          <div className="p-3.5 bg-zinc-50 rounded-2xl border border-zinc-200 text-xs space-y-1 text-zinc-700">
                            <p>
                              Véhicule : <strong className="text-zinc-950 uppercase">{c.vehicle_type}</strong> · Plaque :{' '}
                              <strong className="font-mono text-[#FF4D00]">{c.vehicle_plate}</strong>
                            </p>
                            <p>
                              Zone : <strong className="text-zinc-950">{c.commune} ({c.quartier})</strong>
                              {c.driver_license_number &&
                                !['N/A', 'NON_REQUIS'].includes(c.driver_license_number) && (
                                  <>
                                    {' '}
                                    · Permis :{' '}
                                    <strong className="font-mono text-zinc-950">{c.driver_license_number}</strong>
                                  </>
                                )}
                            </p>
                            <p>
                              Courses clôturées :{' '}
                              <strong className="text-emerald-700 font-mono tabular-nums">
                                {Math.max(c.total_deliveries || 0, completedCount)}
                              </strong>{' '}
                              · Commission :{' '}
                              <strong className="text-[#FF4D00] font-mono tabular-nums">
                                {c.commission_rate_percent}%
                              </strong>
                            </p>
                            {c.approved_at && (
                              <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                                Validé le : {new Date(c.approved_at).toLocaleDateString('fr-FR')}
                              </p>
                            )}
                            {c.rejection_reason && (
                              <p className="text-[11px] text-amber-800 font-medium">Note : {c.rejection_reason}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100">
                            <button
                              type="button"
                              onClick={() => handleOpenCourierActivity(c)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 rounded-xl text-xs font-bold transition"
                            >
                              <History className="w-3.5 h-3.5 text-[#FF4D00]" /> Commandes &amp; Activité
                            </button>

                            <div className="flex items-center gap-2">
                              {c.status === 'approuve' ? (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() => handleSuspendCourier(c.id, c.full_name)}
                                  className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 text-rose-700 rounded-xl text-xs font-bold transition"
                                >
                                  <PauseCircle className="w-3.5 h-3.5" /> Suspendre
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={async () => {
                                    await handleReactivateCourier(c);
                                    await loadPagedCouriers();
                                  }}
                                  className="min-h-[40px] inline-flex items-center gap-1 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold transition shadow-xs"
                                >
                                  <PlayCircle className="w-3.5 h-3.5" />
                                  {c.status === 'suspendu' ? 'Réactiver le compte' : 'Valider / Activer'}
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {/* Pagination bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-xs text-zinc-400">
                    <span className="font-mono tabular-nums">
                      Page <strong className="text-white">{couriersPage}</strong> / {effectiveCouriersTotalPages} ·{' '}
                      <strong className="text-white">{activeFilteredTotal.toLocaleString('fr-FR')}</strong> livreur(s)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={couriersPage <= 1}
                        onClick={() => setCouriersPage((p) => Math.max(1, p - 1))}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-[#FF4D00] disabled:opacity-40 text-zinc-200 font-bold"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Précédent
                      </button>
                      <button
                        type="button"
                        disabled={couriersPage >= effectiveCouriersTotalPages}
                        onClick={() => setCouriersPage((p) => Math.min(effectiveCouriersTotalPages, p + 1))}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-[#FF4D00] disabled:opacity-40 text-zinc-200 font-bold"
                      >
                        Suivant <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          );
        })()}

        {/* TAB 4: ORDERS */}
        {activeTab === 'orders' && (
          <motion.div
            key="admin-orders"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xl">
              <div>
                <h2 className="text-base font-extrabold text-white">
                  Toutes les Commandes &amp; Courses Taxi ({filteredOrders.length})
                </h2>
                {flaggedOrdersCount > 0 && (
                  <p className="text-xs text-amber-400 font-semibold mt-0.5">
                    {flaggedOrdersCount} commande(s) signalée(s) ou refusée(s) nécessitent votre attention.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  placeholder="Rechercher par N° ou nom..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="min-h-[40px] flex-1 sm:w-52 bg-zinc-900 border border-zinc-700 text-white rounded-xl px-3 py-2 text-xs outline-hidden focus:border-[#FF4D00]"
                />
                <select
                  value={orderServiceFilter}
                  onChange={(e) => setOrderServiceFilter(e.target.value as 'all' | OrderServiceType)}
                  className="min-h-[40px] bg-zinc-900 border border-zinc-700 text-white rounded-xl px-3 py-2 text-xs"
                >
                  <option value="all">Tous services</option>
                  <option value="livraison">Colis uniquement</option>
                  <option value="transport_taxi">Taxi / Passagers</option>
                </select>
                <select
                  value={orderFilter}
                  onChange={(e) => setOrderFilter(e.target.value)}
                  className="min-h-[40px] bg-zinc-900 border border-zinc-700 text-white rounded-xl px-3 py-2 text-xs"
                >
                  <option value="all">Tous les statuts</option>
                  <option value="flagged">Alertes conformité ({flaggedOrdersCount})</option>
                  <option value="scheduled">Livraisons programmées</option>
                  <option value="en_attente">En attente</option>
                  <option value="confirmee">Confirmée</option>
                  <option value="livreur_affecte">Livreur affecté</option>
                  <option value="recuperation_effectuee">Récupéré / Pris en charge</option>
                  <option value="en_livraison">En route / En livraison</option>
                  <option value="livree">Terminée / Livrée</option>
                  <option value="annulee">Annulée</option>
                </select>
              </div>
            </div>

            {orderActionFeedback && (
              <div
                role="status"
                className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
                  orderActionFeedback.type === 'success'
                    ? 'bg-zinc-950 border-emerald-500/50 text-emerald-300'
                    : 'bg-zinc-950 border-rose-500/50 text-rose-300'
                }`}
              >
                <span>{orderActionFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setOrderActionFeedback(null)}
                  className="text-zinc-400 hover:text-white font-bold"
                >
                  ×
                </button>
              </div>
            )}

            {filteredOrders.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center space-y-2 shadow-xl">
                <Package className="w-10 h-10 text-[#FF4D00] mx-auto" />
                <p className="text-xs font-semibold text-zinc-600">Aucune commande trouvée.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((ord) => {
                  const ordInfo = parseOrderServiceInfo(ord);
                  const refusalsForOrder = orderRefusals.filter((r) => r.order_id === ord.id);
                  return (
                  <article
                    key={ord.id}
                    className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-4 sm:p-5 space-y-3 shadow-md"
                  >
                    <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-black text-sm text-[#FF4D00]">
                            {ord.tracking_number}
                          </span>
                          {ordInfo.isTaxi ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-[#FF4D00]/10 text-[#FF4D00] border border-[#FF4D00]/30">
                              Taxi · {ordInfo.passengerCount} pass. · {ordInfo.vehicleLabel}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-zinc-100 text-zinc-700 border border-zinc-200">
                              Colis
                            </span>
                          )}
                          {ord.delivery_mode === 'scheduled' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-sky-50 text-sky-700 border border-sky-200">
                              <CalendarClock className="w-3 h-3" />
                              {ord.scheduled_date || ''}{' '}
                              {ord.scheduled_start_at && ord.scheduled_end_at
                                ? `${ord.scheduled_start_at.slice(11, 16)}–${ord.scheduled_end_at.slice(11, 16)}`
                                : ''}{' '}
                              (UTC+0)
                            </span>
                          )}
                          {ord.compliance_status && ord.compliance_status !== 'approved' && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                                ord.compliance_status === 'rejected'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : ord.compliance_status === 'flagged'
                                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                                  : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                              }`}
                            >
                              <Flag className="w-3 h-3" />
                              {ord.compliance_status === 'rejected'
                                ? 'Refusée (Conformité)'
                                : ord.compliance_status === 'flagged'
                                ? 'À inspecter'
                                : 'En revue'}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              ord.status === 'livree'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : ord.status === 'annulee'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-zinc-950 text-white border-zinc-950'
                            }`}
                          >
                            {getOrderStatusLabel(ord.status, ordInfo.serviceType)}
                          </span>
                          {refusalsForOrder.length > 0 && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              {refusalsForOrder.length} refus livreur(s)
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-zinc-800">
                          <strong className="text-zinc-950">{ord.client_name}</strong> :{' '}
                          {ordInfo.cleanDescription ||
                            (ordInfo.isTaxi
                              ? `Transport passager (${ordInfo.passengerCount} pers.)`
                              : ord.parcel_description)}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
                          <span>
                            {ord.pickup_commune} ({ord.pickup_quartier})
                          </span>
                          <span>→</span>
                          <span>
                            {ord.delivery_commune} ({ord.delivery_quartier})
                          </span>
                          <span>·</span>
                          <span className="font-mono text-zinc-950 font-black tabular-nums">
                            {formatFCFA(ord.delivery_fee_fcfa)}
                          </span>
                          {ord.courier_name && (
                            <>
                              <span>·</span>
                              <span className="text-emerald-700 font-bold">
                                Livreur : {ord.courier_name}
                              </span>
                            </>
                          )}
                        </div>

                        {(ord.rejection_reason || ord.cancellation_reason) && (
                          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5 font-semibold">
                            Motif : {ord.rejection_reason || ord.cancellation_reason}
                          </p>
                        )}
                      </div>

                      {canManageOperations && (
                        <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2 self-stretch lg:self-center shrink-0">
                          <div className="w-full sm:w-auto sm:text-right">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block mb-1">
                              Affecter livreur
                            </span>
                            <select
                              value={ord.courier_id || ''}
                              disabled={ord.status === 'livree' || ord.status === 'annulee'}
                              onChange={(e) => assignCourier(ord.id, e.target.value)}
                              className="w-full sm:w-56 min-h-[40px] bg-zinc-50 border border-zinc-300 disabled:opacity-50 text-zinc-950 rounded-xl px-2.5 py-1.5 text-xs font-semibold outline-hidden focus:border-[#FF4D00]"
                            >
                              <option value="" disabled>
                                Sélectionner un livreur validé
                              </option>
                              {approvedCouriers.map((ac) => (
                                <option key={ac.id} value={ac.id}>
                                  {ac.full_name} ({ac.vehicle_type})
                                </option>
                              ))}
                            </select>
                          </div>

                          {ord.status !== 'livree' && ord.status !== 'annulee' && (
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {ord.compliance_status !== 'approved' && (
                                <button
                                  type="button"
                                  disabled={complianceBusy}
                                  onClick={() => void handleOrderComplianceAction(ord.id, 'approve')}
                                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-bold"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Approuver
                                </button>
                              )}
                              {ord.compliance_status !== 'flagged' && (
                                <button
                                  type="button"
                                  disabled={complianceBusy}
                                  onClick={() => void handleOrderComplianceAction(ord.id, 'flag')}
                                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-bold"
                                >
                                  <Flag className="w-3.5 h-3.5" /> Signaler
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={complianceBusy}
                                onClick={() => {
                                  setComplianceModal({ order: ord, action: 'reject' });
                                  setComplianceReason('');
                                }}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-bold"
                              >
                                <Ban className="w-3.5 h-3.5" /> Refuser colis
                              </button>
                              <button
                                type="button"
                                disabled={complianceBusy}
                                onClick={() => {
                                  setComplianceModal({ order: ord, action: 'cancel' });
                                  setComplianceReason('');
                                }}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 text-[11px] font-bold"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Annuler
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Items, instructions & signed photos inspection */}
                    {((ord.items && ord.items.length > 0) || ord.pickup_instructions || ord.delivery_instructions) && (
                      <div className="pt-3 border-t border-zinc-100 space-y-2 text-xs">
                        {ord.items && ord.items.length > 0 && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {ord.items.map((item, idx) => (
                              <div key={item.id || idx} className="p-2.5 bg-zinc-50 border border-zinc-200 rounded-xl">
                                <div className="flex items-center justify-between gap-2 font-bold text-zinc-950">
                                  <span>
                                    {item.quantity}× {item.is_custom_item && item.custom_item_name ? item.custom_item_name : item.item_name}
                                  </span>
                                  {item.weight_kg ? (
                                    <span className="font-mono text-[11px] text-zinc-600">{item.weight_kg} kg</span>
                                  ) : null}
                                </div>
                                {item.description && <p className="text-[11px] text-zinc-600 mt-0.5">{item.description}</p>}
                              </div>
                            ))}
                          </div>
                        )}
                        {(ord.pickup_instructions || ord.delivery_instructions) && (
                          <div className="flex flex-wrap gap-2 text-[11px]">
                            {ord.pickup_instructions && (
                              <span className="px-2.5 py-1 bg-amber-50 border border-amber-200 rounded-lg text-amber-800">
                                <strong>Ramassage :</strong> {ord.pickup_instructions}
                              </span>
                            )}
                            {ord.delivery_instructions && (
                              <span className="px-2.5 py-1 bg-sky-50 border border-sky-200 rounded-lg text-sky-800">
                                <strong>Livraison :</strong> {ord.delivery_instructions}
                              </span>
                            )}
                          </div>
                        )}
                        {ord.items && ord.items.length > 0 && (
                          <OrderPhotosViewer orderId={ord.id} items={ord.items} />
                        )}
                      </div>
                    )}
                  </article>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 4B: CATALOGUE, SÉCURITÉ DES MARCHANDISES & CRÉNEAUX UTC+0 */}
        {activeTab === 'catalog_schedule' && canManageOperations && (
          <motion.div
            key="admin-catalog-schedule"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <CatalogAndScheduleManager />
          </motion.div>
        )}

        {/* TAB 5: CLIENTS DIRECTORY (SERVER PAGINATED UP TO 100,000 REAL CLIENTS) */}
        {activeTab === 'clients' && canManageOperations && (() => {
          const displayedClients = isSupabaseLive
            ? pagedClients
            : filteredClients.slice((clientsPage - 1) * PAGE_SIZE, clientsPage * PAGE_SIZE);
          const totalClientsExact = exactCounts?.totalClients ?? clients.length;
          const activeClientsFilteredTotal = isSupabaseLive ? pagedClientsTotal : filteredClients.length;
          const effectiveClientsTotalPages = isSupabaseLive
            ? pagedClientsTotalPages
            : Math.max(1, Math.ceil(filteredClients.length / PAGE_SIZE));

          return (
            <motion.div
              key="admin-clients"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4"
            >
              <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xl">
                <div>
                  <h2 className="text-base font-extrabold text-white">
                    Gestion des Clients ({totalClientsExact.toLocaleString('fr-FR')} / {platformCapacity.maxClients.toLocaleString('fr-FR')} cap.)
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Données 100 % réelles Supabase · Recherche et pagination serveur actives.
                  </p>
                </div>
                <input
                  type="text"
                  placeholder="Rechercher nom, tél, e-mail..."
                  value={clientSearchQuery}
                  onChange={(e) => {
                    setClientSearchQuery(e.target.value);
                    setClientsPage(1);
                  }}
                  className="w-full sm:w-64 min-h-[40px] bg-zinc-900 border border-zinc-700 text-white rounded-xl px-3 py-2 text-xs outline-hidden focus:border-[#FF4D00]"
                />
              </div>

              {loadingPagedClients ? (
                <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center text-xs text-zinc-500 shadow-xl">
                  Chargement des clients réels depuis Supabase...
                </div>
              ) : displayedClients.length === 0 ? (
                <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center space-y-2 shadow-xl">
                  <Users className="w-10 h-10 text-[#FF4D00] mx-auto" />
                  <p className="text-xs font-semibold text-zinc-600">Aucun client enregistré correspondant.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {displayedClients.map((cli) => {
                      const cliOrders = orders.filter(
                        (o) => o.user_id === cli.user_id || o.client_phone === cli.phone || o.client_name === cli.full_name
                      );
                      const cliSpent = Math.max(
                        Number(cli.total_spent_fcfa || 0),
                        cliOrders.reduce((sum, o) => sum + Number(o.delivery_fee_fcfa || 0), 0)
                      );
                      const cliOrdersCount = Math.max(Number(cli.total_orders_count || 0), cliOrders.length);

                      return (
                        <div
                          key={cli.id}
                          className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-4 sm:p-5 flex items-center justify-between gap-3 text-xs shadow-md"
                        >
                          <div className="space-y-1 min-w-0">
                            <h3 className="text-sm font-extrabold text-zinc-950 truncate">
                              {cli.full_name || 'Client BKO'}
                            </h3>
                            <p className="text-zinc-600 font-mono truncate">
                              {cli.phone || '—'} · {cli.email || '—'}
                            </p>
                            <p className="text-zinc-500">
                              {cli.commune || 'Bamako'} ({cli.quartier || 'Centre'})
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono font-black text-[#FF4D00] tabular-nums block">
                              {cliOrdersCount} commande(s)
                            </span>
                            <span className="font-mono font-bold text-emerald-700 text-xs tabular-nums block mt-0.5">
                              {formatFCFA(cliSpent)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-950 border border-zinc-800 rounded-2xl px-4 py-3 text-xs text-zinc-400">
                    <span className="font-mono tabular-nums">
                      Page <strong className="text-white">{clientsPage}</strong> / {effectiveClientsTotalPages} ·{' '}
                      <strong className="text-white">{activeClientsFilteredTotal.toLocaleString('fr-FR')}</strong> client(s)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={clientsPage <= 1}
                        onClick={() => setClientsPage((p) => Math.max(1, p - 1))}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-[#FF4D00] disabled:opacity-40 text-zinc-200 font-bold"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Précédent
                      </button>
                      <button
                        type="button"
                        disabled={clientsPage >= effectiveClientsTotalPages}
                        onClick={() => setClientsPage((p) => Math.min(effectiveClientsTotalPages, p + 1))}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-zinc-900 border border-zinc-700 hover:border-[#FF4D00] disabled:opacity-40 text-zinc-200 font-bold"
                      >
                        Suivant <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          );
        })()}

        {/* TAB 6: DATABASE MANAGEMENT (PRIMARY ADMIN ONLY) */}
        {activeTab === 'database' && isPrimaryAdmin && (
          <motion.div
            key="admin-database"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <DatabaseManagerTab />
          </motion.div>
        )}

        {/* TAB 7: PAYMENTS & CASH RECONCILIATION */}
        {activeTab === 'payments' && canManageFinance && (
          <motion.div
            key="admin-payments"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="bg-zinc-950 border border-zinc-800 p-5 rounded-3xl flex items-start justify-between gap-4 shadow-xl">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-2xl bg-[#FF4D00]/15 border border-[#FF4D00]/40 flex items-center justify-center text-[#FF4D00] shrink-0">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    Commissions (20 % Plateforme), Portefeuilles &amp; Encaissements
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Suivez vos 20 % générés sur chaque livraison, créditez les recharges prépayées des livreurs et contrôlez vos règlements Orange Money &amp; Espèces.
                  </p>
                </div>
              </div>
            </div>

            <AdminWalletFinanceSection
              getAuthToken={getAuthToken}
              isPrimaryAdmin={isPrimaryAdmin}
              onPendingTopupsChange={setPendingTopupRequestsCount}
            />

            <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
              <h3 className="text-sm font-extrabold text-zinc-950 flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-[#FF4D00]" />
                Rapprochement de Caisse (Espèces Encaissées par les Livreurs)
              </h3>

              {(() => {
                const cashPayments = payments.filter((p) => p.method === 'especes' && p.status === 'paye');
                if (cashPayments.length === 0) {
                  return (
                    <p className="text-xs text-zinc-500 py-3">
                      Aucun encaissement en espèces en attente de rapprochement.
                    </p>
                  );
                }

                return (
                  <div className="space-y-2.5">
                    {cashPayments.map((p) => (
                      <div
                        key={p.id}
                        className="bg-zinc-50 border border-zinc-200 rounded-2xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-black text-zinc-950">{p.order_tracking}</span>
                            <span className="font-mono text-emerald-700 font-black tabular-nums">
                              {formatFCFA(p.amount_fcfa)}
                            </span>
                          </div>
                          <p className="text-zinc-600 text-[11px]">
                            {p.notes || 'Encaissé en espèces à la livraison'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 self-end sm:self-center">
                          {p.reconciled_by_admin ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Caisse Centralisée Validée
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => reconcileCashPayment(p.id)}
                              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#FF4D00] hover:bg-orange-500 text-white rounded-xl text-xs font-extrabold transition shadow-xs"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Valider versement en caisse
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="px-1">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-400">
                Journal des Transactions ({payments.length})
              </h3>
            </div>

            {payments.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-6 text-center shadow-md">
                <p className="text-xs text-zinc-500">Aucune transaction enregistrée.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white text-zinc-950 border border-zinc-200 rounded-2xl p-4 flex items-center justify-between text-xs shadow-sm"
                  >
                    <div>
                      <span className="font-mono font-black text-zinc-950">{p.order_tracking}</span>
                      <p className="text-zinc-600 mt-0.5">
                        Mode : <strong className="uppercase text-zinc-950">{p.method.replace('_', ' ')}</strong> · Fournisseur : {p.provider}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="font-mono font-black text-sm text-emerald-700 tabular-nums block">
                        {formatFCFA(p.amount_fcfa)}
                      </span>
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase mt-1 ${
                          p.status === 'paye'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-orange-50 text-[#FF4D00] border border-orange-200'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 8: EXPENSES */}
        {activeTab === 'expenses' && canManageFinance && (
          <motion.div
            key="admin-expenses"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3 shadow-xl">
              <h2 className="text-base font-extrabold text-white">
                Dépenses Opérationnelles de Flotte ({expenses.length})
              </h2>
              <button
                type="button"
                onClick={() => setIsAddingExpense(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold transition shadow-md"
              >
                <Plus className="w-4 h-4" /> Enregistrer une dépense
              </button>
            </div>

            {isAddingExpense && (
              <form
                onSubmit={handleCreateExpense}
                className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 space-y-4 shadow-xl"
              >
                <h3 className="text-sm font-extrabold text-zinc-950">Nouvelle dépense de caisse</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Intitulé (ex: Carburant motos, Vidange)"
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    className="min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-xs outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                    className="min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-xs outline-hidden focus:border-[#FF4D00]"
                  >
                    <option value="carburant">Carburant</option>
                    <option value="maintenance_motos">Maintenance Flotte Motos</option>
                    <option value="salaires">Salaires &amp; Primes</option>
                    <option value="forfait_telephonique">Forfait 4G / Appels</option>
                    <option value="materiel_emballage">Emballage &amp; Scellés</option>
                    <option value="autres">Autres frais</option>
                  </select>
                  <input
                    type="number"
                    min="500"
                    step="500"
                    required
                    placeholder="Montant FCFA"
                    value={expAmount}
                    onChange={(e) => setExpAmount(Number(e.target.value))}
                    className="min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-xs outline-hidden font-mono tabular-nums focus:bg-white focus:border-[#FF4D00]"
                  />
                  <input
                    type="text"
                    placeholder="Réf ticket / facture (facultatif)"
                    value={expReceipt}
                    onChange={(e) => setExpReceipt(e.target.value)}
                    className="min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-xs outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAddingExpense(false)}
                    className="min-h-[40px] px-4 py-1.5 text-xs font-bold text-zinc-600 hover:text-zinc-950"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    className="min-h-[40px] px-5 py-1.5 bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold rounded-xl"
                  >
                    Enregistrer
                  </button>
                </div>
              </form>
            )}

            {expenses.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-6 text-center shadow-md">
                <p className="text-xs text-zinc-500">Aucune dépense enregistrée.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {expenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="bg-white text-zinc-950 border border-zinc-200 rounded-2xl p-4 flex items-center justify-between text-xs shadow-sm"
                  >
                    <div>
                      <span className="font-bold text-zinc-950">{exp.title}</span>
                      <p className="text-zinc-600 text-[11px] mt-0.5">
                        Catégorie : {exp.category} · <span className="font-mono tabular-nums">{exp.date}</span> · Par : {exp.recorded_by}
                      </p>
                    </div>
                    <span className="font-mono font-black text-sm text-rose-600 tabular-nums">
                      -{formatFCFA(exp.amount_fcfa)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 9: AUDIT LOG */}
        {activeTab === 'audit' && (
          <motion.div
            key="admin-audit"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 shadow-xl">
              <h2 className="text-base font-extrabold text-white">
                Journal des Activités Administratives &amp; Audit ({auditLogs.length})
              </h2>
            </div>

            {auditLogs.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-6 text-center shadow-md">
                <p className="text-xs text-zinc-500">Aucun événement d&apos;audit récent.</p>
              </div>
            ) : (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl overflow-hidden overflow-x-auto shadow-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-950 text-zinc-300 border-b border-zinc-800">
                    <tr>
                      <th className="py-3 px-4 font-bold">Date &amp; Heure</th>
                      <th className="py-3 px-4 font-bold">Opérateur</th>
                      <th className="py-3 px-4 font-bold">Action</th>
                      <th className="py-3 px-4 font-bold">Détails</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 text-zinc-800">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-zinc-50">
                        <td className="py-3 px-4 font-mono text-[11px] text-zinc-500 tabular-nums whitespace-nowrap">
                          {new Date(log.created_at).toLocaleString('fr-FR')}
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-bold text-zinc-950">{log.user_email || 'Système'}</span>
                          <span className="text-[10px] text-zinc-500 block uppercase">{log.user_role}</span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[#FF4D00] font-bold">
                          {log.action}
                        </td>
                        <td className="py-3 px-4 text-zinc-700 text-xs">{log.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        )}

        {/* TAB SOC: BKO-LIVRAISON SECURITY OPERATIONS CENTER */}
        {activeTab === 'soc' && isPrimaryAdmin && (
          <SocSecurityCenter
            getAuthToken={getAuthToken}
            orders={orders}
            couriers={couriers}
            clients={clients}
            payments={payments}
            auditLogs={auditLogs}
          />
        )}

        {/* TAB 10: PLATFORM SETTINGS & PRICING */}
        {activeTab === 'pricing' && isPrimaryAdmin && (
          <motion.div
            key="admin-pricing"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 lg:grid-cols-2 gap-6"
          >
            <form
              onSubmit={handleSavePricingRule}
              className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-6 space-y-5 shadow-xl"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
                    <Settings className="w-5 h-5 text-[#FF4D00]" />
                    Grille Tarifaire Réelle (Envois &amp; Programmation)
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Les devis clients sont calculés exclusivement à partir de cette grille enregistrée.
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border ${
                    pricingConfigured
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-amber-50 border-amber-300 text-amber-800'
                  }`}
                >
                  {pricingConfigured ? 'Tarification configurée' : 'Configuration requise'}
                </span>
              </div>

              {pricingSaveFeedback && (
                <div
                  role="status"
                  className={`p-3 rounded-2xl border text-xs font-semibold ${
                    pricingSaveFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {pricingSaveFeedback.text}
                </div>
              )}

              <div className="p-4 bg-zinc-50 rounded-2xl border border-zinc-200 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="sm:col-span-2">
                  <label className="font-bold text-zinc-700 block mb-1">Nom de la grille tarifaire</label>
                  <input
                    type="text"
                    value={pricingDraft.name}
                    onChange={(e) => setPricingDraft((p) => ({ ...p, name: e.target.value }))}
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl text-zinc-950 font-semibold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Tarif de base intra-rive (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={pricingDraft.base_fee_fcfa}
                    onChange={(e) => setPricingDraft((p) => ({ ...p, base_fee_fcfa: Number(e.target.value) || 0 }))}
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Tarif par km (FCFA / km)</label>
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={pricingDraft.price_per_km_fcfa}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, price_per_km_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Supplément traversée fleuve Niger (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={pricingDraft.river_crossing_fee_fcfa}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, river_crossing_fee_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Supplément Périphérie / Kati (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={pricingDraft.peripherie_extra_fcfa}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, peripherie_extra_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Poids inclus sans supplément (kg)</label>
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={pricingDraft.free_weight_kg}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, free_weight_kg: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Supplément poids au-delà (FCFA / kg)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={pricingDraft.extra_weight_per_kg_fcfa}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, extra_weight_per_kg_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Seuil volume encombrant (cm³)</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    value={pricingDraft.volume_threshold_cm3 ?? 50000}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, volume_threshold_cm3: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Supplément volume encombrant (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={pricingDraft.volume_surcharge_fcfa ?? 0}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, volume_surcharge_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Frais livraison immédiate (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={pricingDraft.immediate_fee_fcfa ?? 0}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, immediate_fee_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Frais livraison programmée (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={pricingDraft.scheduled_fee_fcfa ?? 0}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, scheduled_fee_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Frais de service supplémentaires (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={pricingDraft.extra_service_fee_fcfa ?? 0}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, extra_service_fee_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="font-bold text-zinc-700 block mb-1">Minimum de commande (FCFA)</label>
                  <input
                    type="number"
                    min={0}
                    step={250}
                    value={pricingDraft.min_order_fee_fcfa ?? 0}
                    onChange={(e) =>
                      setPricingDraft((p) => ({ ...p, min_order_fee_fcfa: Number(e.target.value) || 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 bg-white border border-zinc-300 rounded-xl font-mono font-bold"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={pricingSaving}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white rounded-2xl text-xs font-extrabold transition shadow-md"
              >
                <Save className="w-4 h-4" />
                {pricingSaving ? 'Enregistrement en cours...' : 'Enregistrer la grille tarifaire'}
              </button>
            </form>

            <div className="bg-zinc-950 text-white border border-zinc-800 rounded-3xl p-6 space-y-4 shadow-xl">
              <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                Paramètres de Sécurité &amp; Gouvernance
              </h2>
              <div className="space-y-2.5 text-xs text-zinc-300">
                <div className="p-3.5 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between gap-2">
                  <span>Statut par défaut à l&apos;inscription livreur</span>
                  <span className="font-mono font-bold text-[#FF4D00]">
                    en_attente (pending)
                  </span>
                </div>
                <div className="p-3.5 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between gap-2">
                  <span>Inscription publique au rôle Administrateur</span>
                  <span className="text-emerald-400 font-bold">
                    Bloquée côté serveur
                  </span>
                </div>
                <div className="p-3.5 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between gap-2">
                  <span>Persistance des sessions Clients &amp; Livreurs</span>
                  <span className="text-emerald-400 font-bold">
                    Active (JWT + Refresh Auto)
                  </span>
                </div>
                <div className="p-3.5 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between gap-2">
                  <span>Journalisation d’audit obligatoire</span>
                  <span className="text-emerald-400 font-bold">
                    Active sur chaque action
                  </span>
                </div>
                <div className="p-3.5 bg-zinc-900 rounded-2xl border border-zinc-800 flex items-center justify-between gap-2">
                  <span>Capacité cible (Clients &amp; Livreurs réels)</span>
                  <span className="font-mono font-bold tabular-nums text-white">
                    {platformCapacity.maxClients.toLocaleString('fr-FR')} / {platformCapacity.maxCouriers.toLocaleString('fr-FR')}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </div>

      {/* Modal: Courier Orders & Activity History */}
      {activityModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="bg-zinc-950 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <History className="w-4 h-4 text-[#FF4D00]" />
                  Activité &amp; Commandes — {activityModal.courier.full_name}
                </h3>
                <p className="text-[11px] text-zinc-400 font-mono">
                  {activityModal.courier.phone} · {activityModal.courier.vehicle_type.toUpperCase()} ({activityModal.courier.vehicle_plate})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivityModal(null)}
                aria-label="Fermer l'historique"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {activityModal.loading ? (
                <p className="text-zinc-500 text-center py-6">Chargement de l&apos;historique...</p>
              ) : activityModal.error ? (
                <p className="text-rose-700 bg-rose-50 border border-rose-200 rounded-2xl p-3 font-semibold">
                  {activityModal.error}
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    <h4 className="font-extrabold uppercase tracking-wider text-zinc-500 text-[11px]">
                      Commandes attribuées / effectuées ({activityModal.orders.length})
                    </h4>
                    {activityModal.orders.length === 0 ? (
                      <p className="text-zinc-500">Aucune commande enregistrée pour ce livreur.</p>
                    ) : (
                      <div className="space-y-2">
                        {activityModal.orders.map((ord: any) => (
                          <div
                            key={ord.id}
                            className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-2xl flex items-center justify-between"
                          >
                            <div>
                              <span className="font-mono font-black text-[#FF4D00]">{ord.tracking_number}</span>
                              <p className="text-zinc-700 text-[11px]">
                                {ord.pickup_commune} → {ord.delivery_commune} · {ord.client_name}
                              </p>
                            </div>
                            <div className="text-right">
                              <span className="font-mono font-black text-emerald-700 tabular-nums block">
                                {formatFCFA(ord.delivery_fee_fcfa)}
                              </span>
                              <span className="text-[10px] font-bold text-zinc-500 uppercase">{ord.status}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-extrabold uppercase tracking-wider text-zinc-500 text-[11px]">
                      Historique d&apos;audit lié ({activityModal.logs.length})
                    </h4>
                    {activityModal.logs.length === 0 ? (
                      <p className="text-zinc-500">Aucun événement d&apos;audit enregistré.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {activityModal.logs.map((log) => (
                          <div
                            key={log.id}
                            className="p-3 bg-zinc-50 border border-zinc-200 rounded-2xl flex items-start justify-between gap-3"
                          >
                            <div>
                              <span className="font-mono font-bold text-[#FF4D00]">{log.action}</span>
                              <p className="text-zinc-700 text-[11px] mt-0.5">{log.details}</p>
                            </div>
                            <span className="font-mono text-[10px] text-zinc-500 tabular-nums shrink-0">
                              {new Date(log.created_at).toLocaleString('fr-FR')}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal d'aperçu sécurisé des pièces du candidat */}
      {docPreview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-zinc-950 border border-zinc-800 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-white">{docPreview.title}</h3>
                <p className="text-xs text-zinc-400">Candidat : {docPreview.courierName}</p>
              </div>
              <button
                type="button"
                onClick={() => setDocPreview(null)}
                aria-label="Fermer l'aperçu"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-zinc-900 flex items-center justify-center max-h-[75vh] overflow-auto">
              {docPreview.url.toLowerCase().includes('.pdf') ? (
                <iframe
                  src={docPreview.url}
                  title={docPreview.title}
                  className="w-full h-[65vh] rounded-xl border border-zinc-800"
                />
              ) : (
                <img
                  src={docPreview.url}
                  alt={docPreview.title}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-[65vh] rounded-xl object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Refus non-conformité ou Annulation commande */}
      {complianceModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-zinc-950 text-white px-5 py-4 flex items-center justify-between">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <Ban className="w-4 h-4 text-rose-400" />
                {complianceModal.action === 'reject'
                  ? `Refuser la commande ${complianceModal.order.tracking_number}`
                  : `Annuler la commande ${complianceModal.order.tracking_number}`}
              </h3>
              <button
                type="button"
                onClick={() => setComplianceModal(null)}
                aria-label="Fermer la modale"
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmAdminOrderModal} className="p-5 space-y-4 text-xs">
              <p className="text-zinc-600 leading-relaxed">
                {complianceModal.action === 'reject'
                  ? 'Le colis sera bloqué pour non-conformité, le créneau réservé sera libéré et le client recevra une notification.'
                  : 'La commande passera en statut Annulée, le créneau réservé sera libéré et les parties concernées seront notifiées.'}
              </p>
              <div>
                <label htmlFor="admin-compliance-reason" className="font-bold text-zinc-800 block mb-1.5">
                  Motif détaillé
                </label>
                <input
                  id="admin-compliance-reason"
                  type="text"
                  required
                  placeholder={
                    complianceModal.action === 'reject'
                      ? 'Ex: Contenu dangereux / article interdit détecté'
                      : 'Ex: Demande client ou indisponibilité opérationnelle'
                  }
                  value={complianceReason}
                  onChange={(e) => setComplianceReason(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setComplianceModal(null)}
                  className="min-h-[40px] px-4 py-2 font-bold text-zinc-600 hover:text-zinc-950 rounded-xl hover:bg-zinc-100"
                >
                  Fermer
                </button>
                <button
                  type="submit"
                  disabled={complianceBusy}
                  className="min-h-[42px] px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-extrabold rounded-xl"
                >
                  {complianceBusy
                    ? 'Traitement...'
                    : complianceModal.action === 'reject'
                    ? 'Refuser pour non-conformité'
                    : 'Confirmer l’annulation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
