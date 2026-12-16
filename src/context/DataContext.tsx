import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  ClientProfile,
  CourierProfile,
  SavedAddress,
  Order,
  OrderStatus,
  OrderServiceType,
  TaxiVehiclePreference,
  PaymentRecord,
  ExpenseRecord,
  AppNotification,
  AccountingSummary,
  PaymentMethod,
  DeliveryPricingRule,
  AuditLogEntry,
  UserProfile,
  CourierLiveLocation,
  ItemCategory,
  ProhibitedItem,
  DeliverySlot,
  CourierAvailabilityWindow,
  OrderMissionRefusal,
  OrderItemInput,
  OrderDeliveryMode,
  PriceBreakdown,
} from '../types';
import { calculateFinancialSummary } from '../lib/accounting';
import {
  generateTrackingNumber,
  isValidStatusTransition,
  parseOrderServiceInfo,
} from '../lib/tracking';
import { estimateBamakoDistanceAndDuration } from '../lib/zones';
import { getSupabase, isServiceRoleKey, generateUuid } from '../lib/supabase';
import { apiFetch } from '../lib/apiClient';
import { DEFAULT_ITEM_CATEGORIES, DEFAULT_PROHIBITED_ITEMS } from '../lib/dispatchCatalog';
import { isPricingRuleConfigured } from '../lib/pricingEngine';
import { getMaliNowParts } from '../lib/scheduling';
import type { TelemetryPoint } from '../lib/nativeGps';
import type { AdminDashboardKPIs } from '../lib/adminStats';
import type { WalletMissionBlockInfo } from '../lib/commission';
import { useAuth } from './AuthContext';

export const DEFAULT_PRICING: DeliveryPricingRule = {
  id: '',
  name: 'Grille Standard Bamako Logistics',
  base_fee_fcfa: 1000,
  price_per_km_fcfa: 100,
  river_crossing_fee_fcfa: 500,
  extra_weight_per_kg_fcfa: 300,
  free_weight_kg: 2,
  peripherie_extra_fcfa: 1000,
  volume_surcharge_fcfa: 500,
  volume_threshold_cm3: 50000,
  immediate_fee_fcfa: 0,
  scheduled_fee_fcfa: 200,
  extra_service_fee_fcfa: 500,
  min_order_fee_fcfa: 1000,
  pricing_configured_by_admin: false,
  is_active: true,
};

interface DataContextType {
  clients: ClientProfile[];
  profiles: UserProfile[];
  couriers: CourierProfile[];
  savedAddresses: SavedAddress[];
  orders: Order[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  notifications: AppNotification[];
  auditLogs: AuditLogEntry[];
  liveLocationsByCourierId: Record<string, CourierLiveLocation>;
  pricingRule: DeliveryPricingRule;
  pricingConfigured: boolean;
  itemCategories: ItemCategory[];
  prohibitedItems: ProhibitedItem[];
  deliverySlots: DeliverySlot[];
  courierAvailabilityWindows: CourierAvailabilityWindow[];
  orderRefusals: OrderMissionRefusal[];
  immediateAvailableCouriersCount: number;
  migration15Ready: boolean;
  financialSummary: AccountingSummary;
  exactCounts: Partial<AdminDashboardKPIs> | null;
  platformCapacity: { maxClients: number; maxCouriers: number };
  unreadNotificationsCount: number;
  supabaseError: string | null;
  realtimeStatus: 'connected' | 'local' | 'error';

  fetchPaginatedClients: (params?: {
    search?: string;
    page?: number;
    limit?: number;
  }) => Promise<{
    success: boolean;
    clients: ClientProfile[];
    total: number;
    page: number;
    totalPages: number;
    error?: string;
  }>;
  fetchPaginatedCouriers: (params?: {
    search?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) => Promise<{
    success: boolean;
    couriers: CourierProfile[];
    total: number;
    page: number;
    totalPages: number;
    error?: string;
  }>;

  // Client actions
  addClient: (client: Omit<ClientProfile, 'id' | 'created_at'>) => Promise<ClientProfile>;
  updateClient: (id: string, patch: Partial<ClientProfile>) => Promise<void>;
  deleteClient: (id: string) => Promise<void>;
  addSavedAddress: (address: Omit<SavedAddress, 'id' | 'created_at'>) => Promise<SavedAddress>;
  deleteSavedAddress: (id: string) => Promise<void>;

  // Courier actions
  approveCourier: (courierId: string, commissionRatePercent?: number) => Promise<{ success: boolean; error?: string }>;
  rejectCourier: (courierId: string, reason?: string) => Promise<{ success: boolean; error?: string }>;
  suspendCourier: (courierId: string, reason?: string) => Promise<{ success: boolean; error?: string }>;
  requestCourierInfo: (courierId: string, reason: string) => Promise<{ success: boolean; error?: string }>;
  reactivateCourier: (courierId: string, commissionRatePercent?: number) => Promise<{ success: boolean; error?: string }>;
  getCourierActivity: (courierId: string) => Promise<{
    success: boolean;
    orders?: any[];
    activityLogs?: AuditLogEntry[];
    error?: string;
  }>;
  getCourierDocumentUrl: (
    courierId: string,
    docType: 'id_document' | 'driver_license' | 'profile_photo'
  ) => Promise<{ success: boolean; url?: string; error?: string }>;
  setCourierOnline: (courierId: string, isOnline: boolean) => Promise<void>;
  updateCourierLocation: (
    lat: number,
    lng: number,
    telemetry?: {
      heading?: number;
      speedKmh?: number;
      accuracyMeters?: number;
      recordedAt?: string;
      isBackground?: boolean;
    }
  ) => Promise<boolean>;
  sendCourierLocationBatch: (points: TelemetryPoint[]) => Promise<boolean>;

  // Order & Custom Dispatch actions
  createOrder: (orderData: {
    client_id?: string;
    user_id?: string;
    client_name: string;
    client_phone: string;
    pickup_commune: string;
    pickup_quartier: string;
    pickup_address: string;
    pickup_contact_name: string;
    pickup_contact_phone: string;
    pickup_instructions?: string;
    pickup_lat?: number;
    pickup_lng?: number;
    delivery_commune: string;
    delivery_quartier: string;
    delivery_address: string;
    delivery_contact_name: string;
    delivery_contact_phone: string;
    delivery_instructions?: string;
    delivery_lat?: number;
    delivery_lng?: number;
    estimated_distance_km?: number;
    estimated_duration_min?: number;
    service_type?: OrderServiceType;
    passenger_count?: number;
    ride_vehicle_preference?: TaxiVehiclePreference;
    parcel_description: string;
    parcel_weight_kg?: number;
    parcel_value_fcfa?: number;
    delivery_fee_fcfa: number;
    cod_amount_fcfa?: number;
    payment_method: PaymentMethod;
    payment_provider?: 'cash' | 'direct';
    courier_id?: string;
    items?: OrderItemInput[];
    delivery_mode?: OrderDeliveryMode;
    scheduled_date?: string;
    scheduled_slot_id?: string | null;
    idempotency_key?: string;
  }) => Promise<Order>;

  uploadOrderItemPhoto: (dataUrl: string) => Promise<{
    success: boolean;
    path?: string;
    signedUrl?: string;
    error?: string;
  }>;
  getOrderPhotoUrls: (orderId: string, paths: string[]) => Promise<Record<string, string>>;
  fetchOrderQuote: (payload: {
    pickup_commune: string;
    delivery_commune: string;
    pickup_lat?: number;
    pickup_lng?: number;
    delivery_lat?: number;
    delivery_lng?: number;
    distance_km?: number;
    parcel_weight_kg?: number;
    delivery_mode?: OrderDeliveryMode;
    items?: OrderItemInput[];
  }) => Promise<{
    success: boolean;
    configured: boolean;
    breakdown?: PriceBreakdown;
    immediateAvailableCouriersCount?: number;
    error?: string;
  }>;
  fetchSchedulingAvailability: (date?: string) => Promise<{
    success: boolean;
    timezone: string;
    maliTodayDate: string;
    maliNowTime: string;
    immediateAvailableCouriersCount: number;
    slots: DeliverySlot[];
    error?: string;
  }>;
  saveCourierAvailability: (payload: {
    slot_date: string;
    start_time: string;
    end_time: string;
    is_available: boolean;
    notes?: string;
    courierId?: string;
  }) => Promise<{ success: boolean; window?: CourierAvailabilityWindow; error?: string }>;
  saveAdminSlot: (payload: {
    id?: string;
    slot_date: string;
    start_time: string;
    end_time: string;
    label?: string;
    max_capacity: number;
    is_active?: boolean;
  }) => Promise<{ success: boolean; slot?: DeliverySlot; error?: string }>;
  deleteAdminSlot: (id: string) => Promise<{ success: boolean; error?: string }>;
  saveItemCategory: (payload: Partial<ItemCategory> & { label: string }) => Promise<{
    success: boolean;
    category?: ItemCategory;
    error?: string;
  }>;
  saveProhibitedItem: (payload: Partial<ProhibitedItem> & { title: string }) => Promise<{
    success: boolean;
    rule?: ProhibitedItem;
    error?: string;
  }>;
  deleteProhibitedItem: (id: string) => Promise<{ success: boolean; error?: string }>;
  refuseMission: (orderId: string, reason?: string) => Promise<{ success: boolean; message: string }>;
  reviewOrderCompliance: (
    orderId: string,
    action: 'approve' | 'flag' | 'reject',
    reason?: string
  ) => Promise<{ success: boolean; error?: string }>;
  cancelOrder: (orderId: string, reason?: string) => Promise<{ success: boolean; error?: string }>;

  updateOrderStatus: (
    orderId: string,
    newStatus: OrderStatus,
    note?: string
  ) => Promise<{
    success: boolean;
    message?: string;
    errorCode?: string;
    walletBlock?: WalletMissionBlockInfo;
  }>;
  assignCourier: (orderId: string, courierId: string) => Promise<void>;
  acceptMission: (
    orderId: string,
    courierId: string
  ) => Promise<{
    success: boolean;
    message: string;
    errorCode?: string;
    walletBlock?: WalletMissionBlockInfo;
  }>;
  confirmDeliveryOtp: (orderId: string, courierId: string, otpCode: string) => Promise<{ success: boolean; message: string }>;
  confirmDeliveryCod: (orderId: string, courierId: string, confirmationCode: string) => Promise<{ success: boolean; message: string }>;
  reconcileCashPayment: (paymentId: string, notes?: string) => Promise<void>;

  // Payment actions
  recordPayment: (payment: Omit<PaymentRecord, 'id' | 'created_at'>) => Promise<void>;
  validatePaymentStatus: (paymentId: string, status: 'paye' | 'echoue' | 'rembourse', transactionRef?: string, notes?: string) => Promise<void>;

  // Pricing & expenses
  updatePricingRule: (patch: Partial<DeliveryPricingRule>) => Promise<{ success: boolean; error?: string }>;
  addExpense: (expense: Omit<ExpenseRecord, 'id' | 'created_at'>) => Promise<void>;

  // Notifications & Audit
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
  addAuditLog: (entry: Omit<AuditLogEntry, 'id' | 'created_at'>) => void;

  // Sync
  isSupabaseLive: boolean;
  refreshFromSupabase: () => Promise<void>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

function broadcastRealtimeEvent(type: string, payload?: unknown) {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel('bko-realtime-bus');
      ch.postMessage({ type, payload, ts: Date.now() });
      ch.close();
    } catch {
      // ignore if unsupported
    }
  }
}

function mapPaymentRow(p: any): PaymentRecord {
  return {
    ...p,
    amount_fcfa: Number(p.amount_fcfa ?? p.amount ?? 0),
    method: p.method || 'especes',
    provider: p.provider || 'cash',
    order_tracking: p.order_tracking || '',
  };
}

function mapExpenseRow(e: any): ExpenseRecord {
  return {
    ...e,
    title: e.title || e.description || e.category || 'Dépense',
    amount_fcfa: Number(e.amount_fcfa ?? e.amount ?? 0),
    date: e.date || (e.incurred_at ? String(e.incurred_at).slice(0, 10) : String(e.created_at || '').slice(0, 10)),
    recorded_by: String(e.recorded_by || 'Admin'),
  };
}

function mapNotificationRow(n: any): AppNotification {
  return {
    ...n,
    type: n.type || n.notification_type || 'statut_change',
    message: n.message ?? n.body ?? '',
    read: typeof n.read === 'boolean' ? n.read : Boolean(n.read_at),
  };
}

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, isAuthenticated, userCourierProfile, setUserCourierProfile, getAuthToken } = useAuth();

  const [clients, setClients] = useState<ClientProfile[]>([]);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [couriers, setCouriers] = useState<CourierProfile[]>([]);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [liveLocationsByCourierId, setLiveLocationsByCourierId] = useState<
    Record<string, CourierLiveLocation>
  >({});
  const [pricingRule, setPricingRule] = useState<DeliveryPricingRule>(DEFAULT_PRICING);
  const [pricingConfigured, setPricingConfigured] = useState<boolean>(false);
  const [itemCategories, setItemCategories] = useState<ItemCategory[]>(DEFAULT_ITEM_CATEGORIES);
  const [prohibitedItems, setProhibitedItems] = useState<ProhibitedItem[]>(DEFAULT_PROHIBITED_ITEMS);
  const [deliverySlots, setDeliverySlots] = useState<DeliverySlot[]>([]);
  const [courierAvailabilityWindows, setCourierAvailabilityWindows] = useState<CourierAvailabilityWindow[]>([]);
  const [orderRefusals, setOrderRefusals] = useState<OrderMissionRefusal[]>([]);
  const [immediateAvailableCouriersCount, setImmediateAvailableCouriersCount] = useState<number>(0);
  const [migration15Ready, setMigration15Ready] = useState<boolean>(true);
  const [exactCounts, setExactCounts] = useState<Partial<AdminDashboardKPIs> | null>(null);
  const [platformCapacity, setPlatformCapacity] = useState<{ maxClients: number; maxCouriers: number }>({
    maxClients: 100000,
    maxCouriers: 100000,
  });

  const [isSupabaseLive, setIsSupabaseLive] = useState(false);
  const [supabaseError, setSupabaseError] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<'connected' | 'local' | 'error'>('local');

  // Purge all sensitive state immediately when unauthenticated
  useEffect(() => {
    if (!isAuthenticated || !currentUser) {
      setClients([]);
      setProfiles([]);
      setCouriers([]);
      setSavedAddresses([]);
      setOrders([]);
      setPayments([]);
      setExpenses([]);
      setNotifications([]);
      setAuditLogs([]);
      setLiveLocationsByCourierId({});
      setDeliverySlots([]);
      setCourierAvailabilityWindows([]);
      setOrderRefusals([]);
      setImmediateAvailableCouriersCount(0);
      setPricingConfigured(false);
      setExactCounts(null);
      setIsSupabaseLive(false);
      setSupabaseError(null);
      setRealtimeStatus('local');
    }
  }, [isAuthenticated, currentUser]);

  // Keep userCourierProfile synchronized with couriers list
  useEffect(() => {
    if (userCourierProfile && couriers.length > 0) {
      const updated = couriers.find(
        (c) => c.id === userCourierProfile.id || c.user_id === userCourierProfile.user_id
      );
      if (
        updated &&
        (updated.status !== userCourierProfile.status ||
          updated.is_online !== userCourierProfile.is_online ||
          updated.total_deliveries !== userCourierProfile.total_deliveries)
      ) {
        setUserCourierProfile(updated);
      }
    }
  }, [couriers, userCourierProfile, setUserCourierProfile]);

  // Authenticated, role-cloisonné data bootstrap from server (/api/data/bootstrap)
  const refreshFromSupabase = useCallback(async () => {
    const envAnon = typeof import.meta !== 'undefined' ? String(import.meta.env?.VITE_SUPABASE_ANON_KEY || '') : '';
    const envPub = typeof import.meta !== 'undefined' ? String(import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || '') : '';

    if (isServiceRoleKey(envAnon) || isServiceRoleKey(envPub)) {
      setIsSupabaseLive(false);
      setSupabaseError('Configuration invalide.');
      setRealtimeStatus('error');
      return;
    }

    if (!currentUser) {
      return;
    }

    const token = await getAuthToken();
    if (!token) {
      return;
    }

    try {
      const res = await apiFetch('/api/data/bootstrap', {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401 || res.status === 403) {
        setClients([]);
        setCouriers([]);
        setOrders([]);
        setPayments([]);
        setExpenses([]);
        setNotifications([]);
        setAuditLogs([]);
        setLiveLocationsByCourierId({});
        setIsSupabaseLive(false);
        return;
      }

      if (!res.ok) {
        setSupabaseError('Service temporairement indisponible.');
        setRealtimeStatus('error');
        return;
      }

      const data = await res.json();
      if (data?.source === 'supabase') {
        const nextCouriers = Array.isArray(data.couriers) ? (data.couriers as CourierProfile[]) : [];
        const nextOrders = Array.isArray(data.orders)
          ? (data.orders as any[]).map((o) => {
              const serviceInfo = parseOrderServiceInfo(o);
              return {
                ...o,
                service_type: serviceInfo.serviceType,
                ...(serviceInfo.isTaxi
                  ? {
                      passenger_count: serviceInfo.passengerCount,
                      ride_vehicle_preference: serviceInfo.vehiclePreference,
                    }
                  : {}),
                status_history: Array.isArray(o.status_history) ? o.status_history : [],
              };
            })
          : [];
        setClients(Array.isArray(data.clients) ? (data.clients as ClientProfile[]) : []);
        setProfiles(Array.isArray(data.profiles) ? (data.profiles as UserProfile[]) : []);
        setCouriers(nextCouriers);
        if (Array.isArray(data.savedAddresses)) {
          setSavedAddresses(data.savedAddresses as SavedAddress[]);
        }
        setOrders(nextOrders);
        setPayments(Array.isArray(data.payments) ? (data.payments as any[]).map(mapPaymentRow) : []);
        setExpenses(Array.isArray(data.expenses) ? (data.expenses as any[]).map(mapExpenseRow) : []);
        setNotifications(Array.isArray(data.notifications) ? (data.notifications as any[]).map(mapNotificationRow) : []);
        setAuditLogs(Array.isArray(data.auditLogs) ? (data.auditLogs as AuditLogEntry[]) : []);

        const locMap: Record<string, CourierLiveLocation> = {};
        if (Array.isArray(data.liveLocations)) {
          for (const loc of data.liveLocations) {
            if (loc?.courier_id && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
              locMap[String(loc.courier_id)] = {
                courier_id: String(loc.courier_id),
                lat: Number(loc.lat),
                lng: Number(loc.lng),
                heading: typeof loc.heading === 'number' ? loc.heading : undefined,
                speed_kmh: typeof loc.speed_kmh === 'number' ? loc.speed_kmh : undefined,
                accuracy_meters: typeof loc.accuracy_meters === 'number' ? loc.accuracy_meters : undefined,
                is_background: Boolean(loc.is_background),
                recorded_at: loc.recorded_at || loc.updated_at || new Date().toISOString(),
                updated_at: loc.updated_at || new Date().toISOString(),
              };
            }
          }
        }
        for (const c of nextCouriers) {
          if (!locMap[c.id] && typeof c.current_lat === 'number' && typeof c.current_lng === 'number') {
            locMap[c.id] = {
              courier_id: c.id,
              lat: c.current_lat,
              lng: c.current_lng,
              heading: c.current_heading,
              speed_kmh: c.current_speed_kmh,
              recorded_at: c.last_location_at || new Date().toISOString(),
              updated_at: c.last_location_at || new Date().toISOString(),
            };
          }
        }
        for (const o of nextOrders) {
          if (o.courier_id && !locMap[o.courier_id] && typeof o.courier_lat === 'number' && typeof o.courier_lng === 'number') {
            locMap[o.courier_id] = {
              courier_id: o.courier_id,
              lat: o.courier_lat,
              lng: o.courier_lng,
              heading: o.courier_heading,
              speed_kmh: o.courier_speed_kmh,
              recorded_at: o.courier_location_updated_at || new Date().toISOString(),
              updated_at: o.courier_location_updated_at || new Date().toISOString(),
            };
          }
        }
        setLiveLocationsByCourierId(locMap);

        if (data.pricingRule) {
          setPricingRule((prev) => ({ ...prev, ...data.pricingRule }));
          setPricingConfigured(
            typeof data.pricingConfigured === 'boolean'
              ? data.pricingConfigured
              : isPricingRuleConfigured(data.pricingRule)
          );
        } else {
          setPricingConfigured(false);
        }
        if (Array.isArray(data.itemCategories) && data.itemCategories.length > 0) {
          setItemCategories(data.itemCategories as ItemCategory[]);
        }
        if (Array.isArray(data.prohibitedItems)) {
          setProhibitedItems(data.prohibitedItems as ProhibitedItem[]);
        }
        if (Array.isArray(data.deliverySlots)) {
          setDeliverySlots(data.deliverySlots as DeliverySlot[]);
        }
        if (Array.isArray(data.courierAvailabilityWindows)) {
          setCourierAvailabilityWindows(data.courierAvailabilityWindows as CourierAvailabilityWindow[]);
        }
        if (Array.isArray(data.orderRefusals)) {
          setOrderRefusals(data.orderRefusals as OrderMissionRefusal[]);
        }
        if (typeof data.immediateAvailableCouriersCount === 'number') {
          setImmediateAvailableCouriersCount(data.immediateAvailableCouriersCount);
        }
        if (typeof data.migration15Ready === 'boolean') {
          setMigration15Ready(data.migration15Ready);
        }
        if (data.exactCounts && typeof data.exactCounts === 'object') {
          setExactCounts(data.exactCounts as Partial<AdminDashboardKPIs>);
        }
        if (data.capacity && typeof data.capacity === 'object') {
          setPlatformCapacity({
            maxClients: Number(data.capacity.maxClients) || 100000,
            maxCouriers: Number(data.capacity.maxCouriers) || 100000,
          });
        }
        setIsSupabaseLive(true);
        setSupabaseError(null);
      } else {
        if (data?.pricingRule) {
          setPricingRule((prev) => ({ ...prev, ...data.pricingRule }));
        }
        setPricingConfigured(Boolean(data?.pricingConfigured));
        if (Array.isArray(data?.itemCategories) && data.itemCategories.length > 0) {
          setItemCategories(data.itemCategories as ItemCategory[]);
        }
        if (Array.isArray(data?.prohibitedItems)) {
          setProhibitedItems(data.prohibitedItems as ProhibitedItem[]);
        }
        if (Array.isArray(data?.deliverySlots)) {
          setDeliverySlots(data.deliverySlots as DeliverySlot[]);
        }
        if (Array.isArray(data?.courierAvailabilityWindows)) {
          setCourierAvailabilityWindows(data.courierAvailabilityWindows as CourierAvailabilityWindow[]);
        }
        if (Array.isArray(data?.notifications)) {
          setNotifications((data.notifications as any[]).map(mapNotificationRow));
        }
        if (typeof data?.immediateAvailableCouriersCount === 'number') {
          setImmediateAvailableCouriersCount(data.immediateAvailableCouriersCount);
        }
        setMigration15Ready(true);
        setIsSupabaseLive(false);
        setSupabaseError(null);
        setRealtimeStatus('local');
      }
    } catch {
      setIsSupabaseLive(false);
      setRealtimeStatus('error');
    }
  }, [currentUser, getAuthToken]);

  // Initial load + Realtime subscriptions + Cross-tab BroadcastChannel sync
  useEffect(() => {
    if (!currentUser) return;

    refreshFromSupabase();

    const handleAuthSync = (e: Event) => {
      const custom = e as CustomEvent<{ type: string; payload: any }>;
      if (!['admin', 'gestionnaire'].includes(currentUser.role)) return;
      if (custom.detail?.type === 'client_created' && custom.detail.payload) {
        const cli = custom.detail.payload as ClientProfile;
        setClients((prev) => (prev.some((c) => c.id === cli.id || c.email === cli.email) ? prev : [cli, ...prev]));
      } else if (custom.detail?.type === 'courier_created' && custom.detail.payload) {
        const cour = custom.detail.payload as CourierProfile;
        setCouriers((prev) => (prev.some((c) => c.id === cour.id) ? prev : [cour, ...prev]));
      }
    };

    window.addEventListener('bko-auth-sync', handleAuthSync);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('bko-realtime-bus');
        bc.onmessage = () => {
          refreshFromSupabase();
        };
      } catch {
        bc = null;
      }
    }

    const applyLiveGpsUpdate = (loc: {
      courier_id: string;
      lat: number;
      lng: number;
      heading?: number;
      speed_kmh?: number;
      accuracy_meters?: number;
      is_background?: boolean;
      recorded_at?: string;
      updated_at?: string;
    }) => {
      const cId = String(loc.courier_id || '');
      if (!cId || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return;
      const nowIso = loc.updated_at || new Date().toISOString();
      const normalized: CourierLiveLocation = {
        courier_id: cId,
        lat: Number(loc.lat),
        lng: Number(loc.lng),
        heading: typeof loc.heading === 'number' ? loc.heading : undefined,
        speed_kmh: typeof loc.speed_kmh === 'number' ? loc.speed_kmh : undefined,
        accuracy_meters: typeof loc.accuracy_meters === 'number' ? loc.accuracy_meters : undefined,
        is_background: Boolean(loc.is_background),
        recorded_at: loc.recorded_at || nowIso,
        updated_at: nowIso,
      };
      setLiveLocationsByCourierId((prev) => ({ ...prev, [cId]: normalized }));
      setCouriers((prev) =>
        prev.map((c) =>
          c.id === cId
            ? {
                ...c,
                current_lat: normalized.lat,
                current_lng: normalized.lng,
                current_heading: normalized.heading ?? c.current_heading,
                current_speed_kmh: normalized.speed_kmh ?? c.current_speed_kmh,
                last_location_at: normalized.updated_at,
              }
            : c
        )
      );
      setOrders((prev) =>
        prev.map((o) =>
          o.courier_id === cId &&
          ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
            ? {
                ...o,
                courier_lat: normalized.lat,
                courier_lng: normalized.lng,
                courier_heading: normalized.heading ?? o.courier_heading,
                courier_speed_kmh: normalized.speed_kmh ?? o.courier_speed_kmh,
                courier_location_updated_at: normalized.updated_at,
              }
            : o
        )
      );
    };

    const supabase = getSupabase();
    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    let liveGpsChannel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;

    if (supabase && isSupabaseLive) {
      channel = supabase
        .channel('bko-realtime-sync')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'couriers' }, (payload: any) => {
          const next = payload?.new;
          const prevRow = payload?.old;
          // Only patch coordinates in memory if status & is_online didn't change
          if (
            payload?.eventType === 'UPDATE' &&
            next &&
            prevRow &&
            next.status === prevRow.status &&
            next.is_online === prevRow.is_online &&
            typeof next.current_lat === 'number' &&
            typeof next.current_lng === 'number'
          ) {
            applyLiveGpsUpdate({
              courier_id: String(next.id),
              lat: Number(next.current_lat),
              lng: Number(next.current_lng),
              updated_at: next.last_location_at || new Date().toISOString(),
            });
            return;
          }
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'order_status_history' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_slots' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_pricing' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'item_categories' }, () => {
          refreshFromSupabase();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'prohibited_items' }, () => {
          refreshFromSupabase();
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') setRealtimeStatus('connected');
          else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setRealtimeStatus('error');
        });

      // Lightweight high-frequency GPS stream (does NOT trigger /api/data/bootstrap)
      liveGpsChannel = supabase
        .channel('bko-live-gps')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'courier_live_locations' },
          (payload: any) => {
            const row = payload?.new;
            if (row && row.courier_id && typeof row.lat === 'number' && typeof row.lng === 'number') {
              applyLiveGpsUpdate({
                courier_id: String(row.courier_id),
                lat: Number(row.lat),
                lng: Number(row.lng),
                heading: typeof row.heading === 'number' ? row.heading : undefined,
                speed_kmh: typeof row.speed_kmh === 'number' ? row.speed_kmh : undefined,
                accuracy_meters: typeof row.accuracy_meters === 'number' ? row.accuracy_meters : undefined,
                is_background: Boolean(row.is_background),
                recorded_at: row.recorded_at || row.updated_at,
                updated_at: row.updated_at || new Date().toISOString(),
              });
            }
          }
        )
        .subscribe();
    }

    return () => {
      window.removeEventListener('bko-auth-sync', handleAuthSync);
      bc?.close();
      if (channel && supabase) {
        supabase.removeChannel(channel);
      }
      if (liveGpsChannel && supabase) {
        supabase.removeChannel(liveGpsChannel);
      }
    };
  }, [currentUser, isSupabaseLive, refreshFromSupabase]);

  const financialSummary = calculateFinancialSummary(orders, payments, expenses);
  const unreadNotificationsCount = notifications.filter(
    (n) => !n.read && (!n.user_id || !currentUser || n.user_id === currentUser.id || currentUser.role === 'admin')
  ).length;

  const addAuditLog = (entry: Omit<AuditLogEntry, 'id' | 'created_at'>) => {
    if (!currentUser) return;
    const newLog: AuditLogEntry = {
      ...entry,
      id: generateUuid(),
      created_at: new Date().toISOString(),
    };
    if (['admin', 'gestionnaire', 'comptable'].includes(currentUser.role)) {
      setAuditLogs((prev) => [newLog, ...prev]);
    }
  };

  const addNotification = (notif: Omit<AppNotification, 'id' | 'created_at' | 'read'>) => {
    if (!currentUser) return;
    const newNotif: AppNotification = {
      ...notif,
      id: generateUuid(),
      read: false,
      created_at: new Date().toISOString(),
    };
    setNotifications((prev) => [newNotif, ...prev]);
  };

  // Client directory actions (admin/staff only)
  const addClient = async (clientData: Omit<ClientProfile, 'id' | 'created_at'>): Promise<ClientProfile> => {
    if (!currentUser || !['admin', 'gestionnaire'].includes(currentUser.role)) {
      throw new Error('Action réservée aux administrateurs.');
    }
    const newClient: ClientProfile = {
      ...clientData,
      id: generateUuid(),
      total_orders_count: 0,
      total_spent_fcfa: 0,
      created_at: new Date().toISOString(),
    };

    setClients((prev) => [newClient, ...prev]);
    broadcastRealtimeEvent('client_added', newClient);

    const supabase = getSupabase();
    if (supabase) {
      await supabase.from('clients').insert([newClient]);
    }
    return newClient;
  };

  const updateClient = async (id: string, patch: Partial<ClientProfile>) => {
    if (!currentUser || !['admin', 'gestionnaire'].includes(currentUser.role)) return;
    setClients((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...patch, updated_at: new Date().toISOString() } : c))
    );
    const supabase = getSupabase();
    if (supabase) {
      await supabase.from('clients').update(patch).eq('id', id);
    }
  };

  const deleteClient = async (id: string) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const token = await getAuthToken();
    if (!token) return;

    const res = await apiFetch('/api/admin/db/row', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ table: 'clients', id, confirmDelete: true }),
    });

    if (res.ok) {
      setClients((prev) => prev.filter((c) => c.id !== id));
    }
  };

  const addSavedAddress = async (addressData: Omit<SavedAddress, 'id' | 'created_at'>): Promise<SavedAddress> => {
    const newAddr: SavedAddress = {
      ...addressData,
      id: generateUuid(),
      created_at: new Date().toISOString(),
    };
    setSavedAddresses((prev) => [newAddr, ...prev]);
    const supabase = getSupabase();
    if (supabase && currentUser) {
      const { error } = await supabase.from('addresses').insert([{ ...newAddr, user_id: currentUser.id }]);
      if (error && (error.code === 'PGRST204' || String(error.message || '').includes('column'))) {
        const { lat: _lat, lng: _lng, ...coreAddr } = newAddr;
        await supabase.from('addresses').insert([{ ...coreAddr, user_id: currentUser.id }]);
      }
    }
    return newAddr;
  };

  const deleteSavedAddress = async (id: string) => {
    setSavedAddresses((prev) => prev.filter((a) => a.id !== id));
    const supabase = getSupabase();
    if (supabase && currentUser) {
      await supabase.from('addresses').delete().eq('id', id).eq('user_id', currentUser.id);
    }
  };

  // Courier admin approval actions (strict server verification via Bearer token)
  const updateCourierModeration = async (
    courierId: string,
    status: 'approuve' | 'rejete' | 'suspendu' | 'info_requise',
    reason?: string,
    commissionRatePercent?: number
  ): Promise<{ success: boolean; error?: string }> => {
    if (!currentUser || !['admin', 'gestionnaire'].includes(currentUser.role)) {
      return { success: false, error: 'Action réservée à l’administrateur.' };
    }
    const token = await getAuthToken();
    if (!token) {
      return { success: false, error: 'Session expirée. Veuillez vous reconnecter.' };
    }

    try {
      const res = await apiFetch('/api/auth/courier-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ courierId, status, reason, commissionRatePercent }),
      });

      const resData = await res.json();
      if (!res.ok || !resData.success) {
        return { success: false, error: resData.error || 'Action refusée par le serveur.' };
      }

      const updatedCourier = resData.courier as CourierProfile;
      setCouriers((prev) => prev.map((c) => (c.id === courierId ? { ...c, ...updatedCourier } : c)));
      broadcastRealtimeEvent(`courier_${status}`, { courierId });
      await refreshFromSupabase();
      return { success: true };
    } catch {
      return { success: false, error: 'Erreur réseau lors de la modération du livreur.' };
    }
  };

  const approveCourier = (courierId: string, commissionRatePercent?: number) =>
    updateCourierModeration(courierId, 'approuve', undefined, commissionRatePercent);
  const rejectCourier = (courierId: string, reason = 'Dossier incomplet ou non conforme') =>
    updateCourierModeration(courierId, 'rejete', reason);
  const suspendCourier = (courierId: string, reason = 'Compte temporairement suspendu par la direction') =>
    updateCourierModeration(courierId, 'suspendu', reason);
  const requestCourierInfo = (courierId: string, reason: string) =>
    updateCourierModeration(courierId, 'info_requise', reason);
  const reactivateCourier = (courierId: string, commissionRatePercent?: number) =>
    updateCourierModeration(courierId, 'approuve', undefined, commissionRatePercent);

  const getCourierActivity = async (
    courierId: string
  ): Promise<{ success: boolean; orders?: any[]; activityLogs?: AuditLogEntry[]; error?: string }> => {
    if (!currentUser || !['admin', 'gestionnaire'].includes(currentUser.role)) {
      return { success: false, error: 'Action réservée à l’administrateur.' };
    }
    const token = await getAuthToken();
    if (!token) {
      return { success: false, error: 'Session expirée.' };
    }
    try {
      const res = await apiFetch('/api/admin/courier-activity', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ courierId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Historique indisponible.' };
      }
      return {
        success: true,
        orders: Array.isArray(data.orders) ? data.orders : [],
        activityLogs: Array.isArray(data.activityLogs) ? data.activityLogs : [],
      };
    } catch {
      return { success: false, error: 'Erreur réseau lors du chargement de l’historique.' };
    }
  };

  const getCourierDocumentUrl = async (
    courierId: string,
    docType: 'id_document' | 'driver_license' | 'profile_photo'
  ): Promise<{ success: boolean; url?: string; error?: string }> => {
    if (!currentUser || !['admin', 'gestionnaire'].includes(currentUser.role)) {
      return { success: false, error: 'Action réservée à l’administrateur.' };
    }
    const token = await getAuthToken();
    if (!token) {
      return { success: false, error: 'Session expirée.' };
    }
    try {
      const res = await apiFetch('/api/admin/courier-document-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ courierId, docType }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Document indisponible.' };
      }
      return { success: true, url: data.url };
    } catch {
      return { success: false, error: 'Erreur lors du chargement du document.' };
    }
  };

  const setCourierOnline = async (courierId: string, isOnline: boolean) => {
    const token = await getAuthToken();
    if (!token) return;

    const now = new Date().toISOString();
    setCouriers((prev) =>
      prev.map((c) => (c.id === courierId ? { ...c, is_online: isOnline, last_seen_at: now } : c))
    );

    await apiFetch('/api/courier/presence', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ isOnline }),
    }).catch(() => {});
    broadcastRealtimeEvent('courier_presence', { courierId, isOnline });
  };

  const updateCourierLocation = useCallback(
    async (
      lat: number,
      lng: number,
      telemetry?: {
        heading?: number;
        speedKmh?: number;
        accuracyMeters?: number;
        recordedAt?: string;
        isBackground?: boolean;
      }
    ): Promise<boolean> => {
      const token = await getAuthToken();
      if (!token || !currentUser || currentUser.role !== 'livreur') return false;
      const now = new Date().toISOString();
      const targetCourierId =
        userCourierProfile?.id || couriers.find((c) => c.user_id === currentUser.id)?.id;

      if (targetCourierId) {
        setLiveLocationsByCourierId((prev) => ({
          ...prev,
          [targetCourierId]: {
            courier_id: targetCourierId,
            lat,
            lng,
            heading: telemetry?.heading,
            speed_kmh: telemetry?.speedKmh,
            accuracy_meters: telemetry?.accuracyMeters,
            is_background: Boolean(telemetry?.isBackground),
            recorded_at: telemetry?.recordedAt || now,
            updated_at: now,
          },
        }));
      }

      setCouriers((prev) =>
        prev.map((c) =>
          c.user_id === currentUser.id || (userCourierProfile?.id && c.id === userCourierProfile.id)
            ? {
                ...c,
                current_lat: lat,
                current_lng: lng,
                current_heading: telemetry?.heading ?? c.current_heading,
                current_speed_kmh: telemetry?.speedKmh ?? c.current_speed_kmh,
                last_location_at: now,
              }
            : c
        )
      );
      if (userCourierProfile) {
        setUserCourierProfile({
          ...userCourierProfile,
          current_lat: lat,
          current_lng: lng,
          current_heading: telemetry?.heading ?? userCourierProfile.current_heading,
          current_speed_kmh: telemetry?.speedKmh ?? userCourierProfile.current_speed_kmh,
          last_location_at: now,
        });
      }

      try {
        const res = await apiFetch('/api/courier/location', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            lat,
            lng,
            ...(telemetry?.heading !== undefined ? { heading: telemetry.heading } : {}),
            ...(telemetry?.speedKmh !== undefined ? { speedKmh: telemetry.speedKmh } : {}),
            ...(telemetry?.accuracyMeters !== undefined ? { accuracyMeters: telemetry.accuracyMeters } : {}),
            ...(telemetry?.recordedAt ? { recordedAt: telemetry.recordedAt } : {}),
            ...(telemetry?.isBackground !== undefined ? { isBackground: telemetry.isBackground } : {}),
          }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    [currentUser, userCourierProfile, couriers, getAuthToken, setUserCourierProfile]
  );

  const sendCourierLocationBatch = useCallback(
    async (points: TelemetryPoint[]): Promise<boolean> => {
      if (!points.length) return true;
      const token = await getAuthToken();
      if (!token || !currentUser || currentUser.role !== 'livreur') return false;
      try {
        const res = await apiFetch('/api/courier/location/batch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ points: points.slice(0, 100) }),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
    [currentUser, getAuthToken]
  );

  // Order creation (authoritative server calculation + persistence + custom items + slot lock)
  const createOrder = async (orderData: {
    client_id?: string;
    user_id?: string;
    client_name: string;
    client_phone: string;
    pickup_commune: string;
    pickup_quartier: string;
    pickup_address: string;
    pickup_contact_name: string;
    pickup_contact_phone: string;
    pickup_instructions?: string;
    pickup_lat?: number;
    pickup_lng?: number;
    delivery_commune: string;
    delivery_quartier: string;
    delivery_address: string;
    delivery_contact_name: string;
    delivery_contact_phone: string;
    delivery_instructions?: string;
    delivery_lat?: number;
    delivery_lng?: number;
    estimated_distance_km?: number;
    estimated_duration_min?: number;
    service_type?: OrderServiceType;
    passenger_count?: number;
    ride_vehicle_preference?: TaxiVehiclePreference;
    parcel_description: string;
    parcel_weight_kg?: number;
    parcel_value_fcfa?: number;
    delivery_fee_fcfa: number;
    cod_amount_fcfa?: number;
    payment_method: PaymentMethod;
    payment_provider?: 'cash' | 'direct';
    courier_id?: string;
    items?: OrderItemInput[];
    delivery_mode?: OrderDeliveryMode;
    scheduled_date?: string;
    scheduled_slot_id?: string | null;
    idempotency_key?: string;
  }): Promise<Order> => {
    const token = await getAuthToken();
    if (!token || !currentUser) {
      throw new Error('Authentification requise pour créer une commande.');
    }

    const trackingNumber = generateTrackingNumber(orders.length + 1001);
    const now = new Date().toISOString();
    const dist = estimateBamakoDistanceAndDuration(orderData.pickup_commune, orderData.delivery_commune);

    const apiRes = await apiFetch('/api/orders/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...orderData,
        tracking_number: trackingNumber,
        user_id: currentUser.id,
      }),
    });

    const apiData = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok || !apiData.success || !apiData.order) {
      throw new Error(apiData.error || 'Échec de création de la commande.');
    }

    const serviceInfo = parseOrderServiceInfo(apiData.order);
    const newOrder: Order = {
      ...apiData.order,
      service_type: serviceInfo.serviceType,
      ...(serviceInfo.isTaxi
        ? {
            passenger_count: serviceInfo.passengerCount,
            ride_vehicle_preference: serviceInfo.vehiclePreference,
          }
        : {}),
      status_history: Array.isArray(apiData.order.status_history) ? apiData.order.status_history : [],
    };

    setOrders((prev) =>
      prev.some((o) => o.id === newOrder.id)
        ? prev.map((o) => (o.id === newOrder.id ? newOrder : o))
        : [newOrder, ...prev]
    );

    if (!apiData.deduplicated) {
      const newPayment: PaymentRecord = {
        id: generateUuid(),
        order_id: newOrder.id,
        order_tracking: newOrder.tracking_number,
        client_name: newOrder.client_name,
        amount_fcfa: newOrder.delivery_fee_fcfa,
        method: newOrder.payment_method,
        provider: newOrder.payment_provider || (newOrder.payment_method === 'especes' ? 'cash' : 'direct'),
        status: 'en_attente',
        webhook_verified: false,
        created_at: now,
        notes: `${serviceInfo.isTaxi ? 'Facturation Taxi' : 'Facturation livraison'} ${newOrder.tracking_number} (${newOrder.delivery_fee_fcfa} FCFA)`,
      };
      setPayments((prev) => [newPayment, ...prev]);

      addNotification({
        type: 'nouvelle_commande',
        title: `${serviceInfo.isTaxi ? 'Nouvelle course Taxi' : 'Nouvelle commande'} ${newOrder.tracking_number}`,
        message: `${newOrder.pickup_quartier} → ${newOrder.delivery_quartier} (${newOrder.delivery_fee_fcfa} FCFA, ~${dist.distanceKm} km)`,
        order_id: newOrder.id,
        user_id: newOrder.user_id,
      });
    }

    broadcastRealtimeEvent('order_created', { orderId: newOrder.id });
    if (newOrder.delivery_mode === 'scheduled') {
      void refreshFromSupabase();
    }
    return newOrder;
  };

  const uploadOrderItemPhoto = async (dataUrl: string) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Authentification requise.' };
    try {
      const res = await apiFetch('/api/orders/upload-photo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ dataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Échec du téléversement photo.' };
      }
      return { success: true, path: data.path as string, signedUrl: data.signedUrl as string | undefined };
    } catch {
      return { success: false, error: 'Erreur réseau lors de l’envoi de la photo.' };
    }
  };

  const getOrderPhotoUrls = useCallback(
    async (orderId: string, paths: string[]): Promise<Record<string, string>> => {
      if (!orderId || paths.length === 0) return {};
      const token = await getAuthToken();
      if (!token) return {};
      try {
        const res = await apiFetch('/api/orders/photo-urls', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ orderId, paths }),
        });
        const data = await res.json().catch(() => ({}));
        return res.ok && data?.urls && typeof data.urls === 'object' ? (data.urls as Record<string, string>) : {};
      } catch {
        return {};
      }
    },
    [getAuthToken]
  );

  const fetchOrderQuote = useCallback(
    async (payload: {
      pickup_commune: string;
      delivery_commune: string;
      pickup_lat?: number;
      pickup_lng?: number;
      delivery_lat?: number;
      delivery_lng?: number;
      distance_km?: number;
      parcel_weight_kg?: number;
      delivery_mode?: OrderDeliveryMode;
      items?: OrderItemInput[];
    }) => {
      const token = await getAuthToken();
      if (!token) return { success: false, configured: pricingConfigured, error: 'Session expirée.' };
      try {
        const res = await apiFetch('/api/orders/quote', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          return { success: false, configured: false, error: data.error || 'Devis indisponible.' };
        }
        if (typeof data.immediateAvailableCouriersCount === 'number') {
          setImmediateAvailableCouriersCount(data.immediateAvailableCouriersCount);
        }
        setPricingConfigured(Boolean(data.configured));
        return {
          success: true,
          configured: Boolean(data.configured),
          breakdown: data.breakdown as PriceBreakdown,
          immediateAvailableCouriersCount: data.immediateAvailableCouriersCount as number | undefined,
        };
      } catch {
        return { success: false, configured: pricingConfigured, error: 'Erreur réseau lors du calcul tarifaire.' };
      }
    },
    [getAuthToken, pricingConfigured]
  );

  const fetchSchedulingAvailability = useCallback(
    async (date?: string) => {
      const mali = getMaliNowParts();
      const token = await getAuthToken();
      if (!token) {
        return {
          success: false,
          timezone: 'Africa/Bamako',
          maliTodayDate: mali.dateIso,
          maliNowTime: mali.timeHHMM,
          immediateAvailableCouriersCount,
          slots: [],
          error: 'Session expirée.',
        };
      }
      try {
        const q = date ? `?date=${encodeURIComponent(date)}` : '';
        const res = await apiFetch(`/api/scheduling/availability${q}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          return {
            success: false,
            timezone: 'Africa/Bamako',
            maliTodayDate: mali.dateIso,
            maliNowTime: mali.timeHHMM,
            immediateAvailableCouriersCount,
            slots: [],
            error: data.error || 'Disponibilités indisponibles.',
          };
        }
        const slots = Array.isArray(data.slots) ? (data.slots as DeliverySlot[]) : [];
        if (!date) setDeliverySlots(slots);
        if (typeof data.immediateAvailableCouriersCount === 'number') {
          setImmediateAvailableCouriersCount(data.immediateAvailableCouriersCount);
        }
        return {
          success: true,
          timezone: data.timezone || 'Africa/Bamako',
          maliTodayDate: data.maliTodayDate || mali.dateIso,
          maliNowTime: data.maliNowTime || mali.timeHHMM,
          immediateAvailableCouriersCount: Number(data.immediateAvailableCouriersCount ?? 0),
          slots,
        };
      } catch {
        return {
          success: false,
          timezone: 'Africa/Bamako',
          maliTodayDate: mali.dateIso,
          maliNowTime: mali.timeHHMM,
          immediateAvailableCouriersCount,
          slots: [],
          error: 'Erreur réseau lors du chargement des créneaux.',
        };
      }
    },
    [getAuthToken, immediateAvailableCouriersCount]
  );

  const saveCourierAvailability = async (payload: {
    slot_date: string;
    start_time: string;
    end_time: string;
    is_available: boolean;
    notes?: string;
    courierId?: string;
  }) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch('/api/courier/availability', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Enregistrement impossible.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('courier_availability_updated', payload);
      return { success: true, window: data.window as CourierAvailabilityWindow };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const saveAdminSlot = async (payload: {
    id?: string;
    slot_date: string;
    start_time: string;
    end_time: string;
    label?: string;
    max_capacity: number;
    is_active?: boolean;
  }) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch('/api/admin/slots', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Impossible de créer le créneau.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('slots_updated', {});
      return { success: true, slot: data.slot as DeliverySlot };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const deleteAdminSlot = async (id: string) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch(`/api/admin/slots/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Suppression impossible.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('slots_updated', {});
      return { success: true };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const saveItemCategory = async (payload: Partial<ItemCategory> & { label: string }) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch('/api/admin/categories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Impossible de sauvegarder la catégorie.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('catalog_updated', {});
      return { success: true, category: data.category as ItemCategory };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const saveProhibitedItem = async (payload: Partial<ProhibitedItem> & { title: string }) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch('/api/admin/prohibited-items', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Impossible de sauvegarder la règle.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('prohibited_updated', {});
      return { success: true, rule: data.rule as ProhibitedItem };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const deleteProhibitedItem = async (id: string) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch(`/api/admin/prohibited-items/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Suppression impossible.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('prohibited_updated', {});
      return { success: true };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const refuseMission = async (orderId: string, reason?: string): Promise<{ success: boolean; message: string }> => {
    const token = await getAuthToken();
    if (!token) return { success: false, message: 'Session expirée.' };
    try {
      const res = await apiFetch('/api/orders/refuse-mission', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orderId, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Impossible de refuser la mission.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('mission_refused', { orderId });
      return { success: true, message: 'Mission refusée et signalée à la coordination.' };
    } catch {
      return { success: false, message: 'Erreur réseau lors du refus de mission.' };
    }
  };

  const reviewOrderCompliance = async (
    orderId: string,
    action: 'approve' | 'flag' | 'reject',
    reason?: string
  ) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/compliance`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Action conformité impossible.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('order_compliance_updated', { orderId, action });
      return { success: true };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const cancelOrder = async (orderId: string, reason?: string) => {
    const token = await getAuthToken();
    if (!token) return { success: false, error: 'Session expirée.' };
    try {
      const res = await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Annulation impossible.' };
      }
      await refreshFromSupabase();
      broadcastRealtimeEvent('order_cancelled', { orderId });
      return { success: true };
    } catch {
      return { success: false, error: 'Erreur réseau.' };
    }
  };

  const updateOrderStatus = async (
    orderId: string,
    newStatus: OrderStatus,
    note?: string
  ): Promise<{
    success: boolean;
    message?: string;
    errorCode?: string;
    walletBlock?: WalletMissionBlockInfo;
  }> => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) {
      return { success: false, message: 'Commande introuvable.' };
    }
    if (!isValidStatusTransition(targetOrder.status, newStatus)) {
      return { success: false, message: 'Transition de statut non autorisée.' };
    }

    const token = await getAuthToken();
    if (!token) {
      return {
        success: false,
        message: 'Votre session a expiré ou a été déconnectée. Veuillez vous reconnecter.',
      };
    }

    try {
      const apiRes = await apiFetch('/api/orders/update-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orderId, newStatus, note }),
      });

      const resData = await apiRes.json().catch(() => ({}));
      if (!apiRes.ok || !resData.success) {
        if (apiRes.status === 403 && resData?.error_code === 'INSUFFICIENT_WALLET_BALANCE') {
          return {
            success: false,
            message: resData.message || 'Solde prépayé insuffisant pour poursuivre cette livraison.',
            errorCode: 'INSUFFICIENT_WALLET_BALANCE',
            walletBlock: resData as WalletMissionBlockInfo,
          };
        }
        return {
          success: false,
          message: resData?.message || resData?.error || 'Impossible de mettre à jour le statut.',
          errorCode: resData?.error_code,
        };
      }

      const updatedOrder = resData.order as Order;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                ...updatedOrder,
                status_history: Array.isArray(updatedOrder?.status_history)
                  ? updatedOrder.status_history
                  : o.status_history,
              }
            : o
        )
      );
      broadcastRealtimeEvent('order_status_updated', { orderId, newStatus });
      return { success: true };
    } catch {
      return { success: false, message: 'Erreur réseau lors de la mise à jour du statut.' };
    }
  };

  const assignCourier = async (orderId: string, courierId: string) => {
    if (!currentUser || !['admin', 'gestionnaire'].includes(currentUser.role)) return;
    const token = await getAuthToken();
    if (!token) return;

    const res = await apiFetch('/api/orders/assign-courier', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orderId, courierId }),
    });

    if (res.ok) {
      await refreshFromSupabase();
      broadcastRealtimeEvent('courier_assigned', { orderId, courierId });
    }
  };

  // Atomic server-verified mission acceptance
  const acceptMission = async (
    orderId: string,
    courierId: string
  ): Promise<{
    success: boolean;
    message: string;
    errorCode?: string;
    walletBlock?: WalletMissionBlockInfo;
  }> => {
    const token = await getAuthToken();
    if (!token) {
      return {
        success: false,
        message: 'Votre session a expiré ou a été déconnectée. Veuillez vous reconnecter.',
      };
    }

    const courier = couriers.find((c) => c.id === courierId) || userCourierProfile;
    if (!courier || courier.status !== 'approuve') {
      return {
        success: false,
        message: 'Seul un livreur approuvé par la direction peut accepter des courses.',
      };
    }

    try {
      const sendAccept = (authToken: string) =>
        apiFetch('/api/orders/accept-mission', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ orderId, courierId: courier.id }),
        });

      let response = await sendAccept(token);
      if (response.status === 401) {
        const refreshedToken = await getAuthToken({ forceRefresh: true });
        if (refreshedToken && refreshedToken !== token) {
          response = await sendAccept(refreshedToken);
        }
      }

      const resData = await response.json().catch(() => ({}));
      if (!response.ok || !resData.success) {
        if (response.status === 403 && resData?.error_code === 'INSUFFICIENT_WALLET_BALANCE') {
          return {
            success: false,
            message: resData.message || 'Solde prépayé insuffisant : dépôt 20 % Orange Money requis.',
            errorCode: 'INSUFFICIENT_WALLET_BALANCE',
            walletBlock: resData as WalletMissionBlockInfo,
          };
        }
        await refreshFromSupabase();
        const fallbackMsg =
          response.status === 401
            ? 'Session expirée ou déconnectée. Veuillez vous reconnecter.'
            : 'Impossible d’accepter cette mission (déjà attribuée).';
        return {
          success: false,
          message: resData.message || resData.error || fallbackMsg,
          errorCode: resData?.error_code,
        };
      }

      if (resData.order) {
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  ...resData.order,
                  status_history: Array.isArray(resData.order.status_history)
                    ? resData.order.status_history
                    : o.status_history,
                }
              : o
          )
        );
      } else {
        await refreshFromSupabase();
      }

      broadcastRealtimeEvent('mission_accepted', { orderId, courierId: courier.id });
      return { success: true, message: 'Mission acceptée avec succès et verrouillée à votre compte !' };
    } catch {
      return { success: false, message: 'Erreur réseau lors de la prise en charge.' };
    }
  };

  // Final delivery confirmation validated solely on server/DB against secret client OTP
  const confirmDeliveryOtp = async (
    orderId: string,
    courierId: string,
    otpCode: string
  ): Promise<{ success: boolean; message: string }> => {
    const token = await getAuthToken();
    if (!token) {
      return {
        success: false,
        message: 'Votre session a expiré ou a été déconnectée. Veuillez vous reconnecter.',
      };
    }

    const cleanedInput = otpCode.trim();
    if (!/^\d{4}$/.test(cleanedInput)) {
      return {
        success: false,
        message: 'Le code OTP client doit contenir exactement 4 chiffres.',
      };
    }

    try {
      const sendOtp = (authToken: string) =>
        apiFetch('/api/orders/confirm-delivery-otp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            orderId,
            courierId,
            otpCode: cleanedInput,
          }),
        });

      let response = await sendOtp(token);
      if (response.status === 401) {
        const refreshedToken = await getAuthToken({ forceRefresh: true });
        if (refreshedToken && refreshedToken !== token) {
          response = await sendOtp(refreshedToken);
        }
      }

      const resData = await response.json().catch(() => ({}));
      if (!response.ok || !resData.success) {
        return {
          success: false,
          message:
            resData.message ||
            resData.error ||
            (response.status === 401
              ? 'Session expirée ou déconnectée. Veuillez vous reconnecter.'
              : 'Code OTP invalide.'),
        };
      }

      const earnings = Number(resData.courierEarningsFcfa || 0);
      await refreshFromSupabase();
      broadcastRealtimeEvent('order_delivered', { orderId, courierId });

      return {
        success: true,
        message: `Livraison confirmée avec succès ! +${earnings} FCFA crédités.`,
      };
    } catch {
      return { success: false, message: 'Erreur réseau lors de la validation OTP.' };
    }
  };

  const confirmDeliveryCod = confirmDeliveryOtp;

  const reconcileCashPayment = async (paymentId: string, notes?: string) => {
    if (!currentUser || !['admin', 'comptable'].includes(currentUser.role)) return;
    const token = await getAuthToken();
    if (!token) return;

    const res = await apiFetch('/api/payments/reconcile-cash', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ paymentId, notes }),
    });

    if (res.ok) {
      const now = new Date().toISOString();
      setPayments((prev) =>
        prev.map((p) =>
          p.id === paymentId ? { ...p, reconciled_by_admin: true, reconciled_at: now, notes: notes || p.notes } : p
        )
      );
    }
  };

  const recordPayment = async (paymentData: Omit<PaymentRecord, 'id' | 'created_at'>) => {
    if (!currentUser || !['admin', 'comptable'].includes(currentUser.role)) return;
    const newPayment: PaymentRecord = {
      ...paymentData,
      id: generateUuid(),
      created_at: new Date().toISOString(),
    };
    setPayments((prev) => [newPayment, ...prev]);
  };

  const validatePaymentStatus = async (
    paymentId: string,
    status: 'paye' | 'echoue' | 'rembourse',
    transactionRef?: string,
    notes?: string
  ) => {
    if (!currentUser || !['admin', 'comptable'].includes(currentUser.role)) return;
    const token = await getAuthToken();
    if (!token) return;

    const res = await apiFetch('/api/payments/validate-status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ paymentId, status, transactionRef, notes }),
    });

    if (res.ok) {
      await refreshFromSupabase();
    }
  };

  const updatePricingRule = async (
    patch: Partial<DeliveryPricingRule>
  ): Promise<{ success: boolean; error?: string }> => {
    if (!currentUser || currentUser.role !== 'admin') {
      return { success: false, error: 'Action réservée à l’administrateur.' };
    }
    const mergedRule: DeliveryPricingRule = {
      ...pricingRule,
      ...patch,
      pricing_configured_by_admin: true,
    };
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      String(mergedRule.id || '').trim()
    );
    const payloadToSend = isUuid
      ? mergedRule
      : (({ id: _ignored, ...rest }) => rest)(mergedRule);

    const token = await getAuthToken();
    if (!token) {
      return { success: false, error: 'Session expirée.' };
    }
    try {
      const res = await apiFetch('/api/admin/pricing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payloadToSend),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Échec de mise à jour des tarifs.' };
      }
      setPricingRule((prev) => ({ ...prev, ...mergedRule, ...(data.pricingRule || {}) }));
      setPricingConfigured(true);
      broadcastRealtimeEvent('pricing_updated', {});
      return { success: true };
    } catch {
      return { success: false, error: 'Erreur réseau lors de l’enregistrement des tarifs.' };
    }
  };

  const addExpense = async (expenseData: Omit<ExpenseRecord, 'id' | 'created_at'>) => {
    if (!currentUser || !['admin', 'comptable'].includes(currentUser.role)) return;
    const token = await getAuthToken();
    if (!token) return;

    const res = await apiFetch('/api/admin/expenses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(expenseData),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.expense) {
        setExpenses((prev) => [mapExpenseRow(data.expense), ...prev]);
      }
    }
  };

  const markNotificationAsRead = (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const markAllNotificationsAsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const fetchPaginatedClients = useCallback(
    async (params?: { search?: string; page?: number; limit?: number }) => {
      const token = await getAuthToken();
      if (!token) {
        return { success: false, clients: [], total: 0, page: 1, totalPages: 1, error: 'Non authentifié' };
      }
      const q = new URLSearchParams();
      if (params?.search) q.set('search', params.search);
      q.set('page', String(params?.page || 1));
      q.set('limit', String(params?.limit || 25));

      const res = await apiFetch(`/api/admin/clients?${q.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return {
          success: false,
          clients: [],
          total: 0,
          page: 1,
          totalPages: 1,
          error: data?.error || 'Erreur chargement clients',
        };
      }
      return {
        success: true,
        clients: Array.isArray(data.clients) ? (data.clients as ClientProfile[]) : [],
        total: Number(data.total || 0),
        page: Number(data.page || 1),
        totalPages: Number(data.totalPages || 1),
      };
    },
    [getAuthToken]
  );

  const fetchPaginatedCouriers = useCallback(
    async (params?: { search?: string; status?: string; page?: number; limit?: number }) => {
      const token = await getAuthToken();
      if (!token) {
        return { success: false, couriers: [], total: 0, page: 1, totalPages: 1, error: 'Non authentifié' };
      }
      const q = new URLSearchParams();
      if (params?.search) q.set('search', params.search);
      if (params?.status) q.set('status', params.status);
      q.set('page', String(params?.page || 1));
      q.set('limit', String(params?.limit || 25));

      const res = await apiFetch(`/api/admin/couriers?${q.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return {
          success: false,
          couriers: [],
          total: 0,
          page: 1,
          totalPages: 1,
          error: data?.error || 'Erreur chargement livreurs',
        };
      }
      return {
        success: true,
        couriers: Array.isArray(data.couriers) ? (data.couriers as CourierProfile[]) : [],
        total: Number(data.total || 0),
        page: Number(data.page || 1),
        totalPages: Number(data.totalPages || 1),
      };
    },
    [getAuthToken]
  );

  return (
    <DataContext.Provider
      value={{
        clients,
        profiles,
        couriers,
        savedAddresses,
        orders,
        payments,
        expenses,
        notifications,
        auditLogs,
        liveLocationsByCourierId,
        pricingRule,
        pricingConfigured,
        itemCategories,
        prohibitedItems,
        deliverySlots,
        courierAvailabilityWindows,
        orderRefusals,
        immediateAvailableCouriersCount,
        migration15Ready,
        financialSummary,
        exactCounts,
        platformCapacity,
        unreadNotificationsCount,
        supabaseError,
        realtimeStatus,
        fetchPaginatedClients,
        fetchPaginatedCouriers,
        addClient,
        updateClient,
        deleteClient,
        addSavedAddress,
        deleteSavedAddress,
        approveCourier,
        rejectCourier,
        suspendCourier,
        requestCourierInfo,
        reactivateCourier,
        getCourierActivity,
        getCourierDocumentUrl,
        setCourierOnline,
        updateCourierLocation,
        sendCourierLocationBatch,
        createOrder,
        uploadOrderItemPhoto,
        getOrderPhotoUrls,
        fetchOrderQuote,
        fetchSchedulingAvailability,
        saveCourierAvailability,
        saveAdminSlot,
        deleteAdminSlot,
        saveItemCategory,
        saveProhibitedItem,
        deleteProhibitedItem,
        refuseMission,
        reviewOrderCompliance,
        cancelOrder,
        updateOrderStatus,
        assignCourier,
        acceptMission,
        confirmDeliveryOtp,
        confirmDeliveryCod,
        reconcileCashPayment,
        recordPayment,
        validatePaymentStatus,
        updatePricingRule,
        addExpense,
        markNotificationAsRead,
        markAllNotificationsAsRead,
        addAuditLog,
        isSupabaseLive,
        refreshFromSupabase,
      }}
    >
      {children}
    </DataContext.Provider>
  );
};

export const useData = () => {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error('useData must be used within a DataProvider');
  }
  return context;
};
