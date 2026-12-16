import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { formatFCFA } from '../../lib/currency';
import {
  BAMAKO_COMMUNES,
  estimateBamakoDeliveryFee,
  estimateBamakoDistanceAndDuration,
  estimateBamakoTaxiFee,
  TAXI_VEHICLE_LABELS,
} from '../../lib/zones';
import {
  ORDER_STATUS_COLORS,
  getOrderStatusLabel,
  parseOrderServiceInfo,
} from '../../lib/tracking';
import { canAccessSpace } from '../../lib/security';
import { getCoordinatesForZone, isValidCoordinatePair } from '../../lib/geolocation';
import { apiFetch } from '../../lib/apiClient';
import { requestCurrentGpsPosition } from '../../lib/nativeGps';
import { useMaps } from '../../context/MapsContext';
import { ReceiptModal } from '../../components/orders/ReceiptModal';
import { BamakoLocationPickerModal, PickedBamakoLocation } from '../../components/maps/BamakoLocationPickerModal';
import { DeliveryLiveMap } from '../../components/maps/DeliveryLiveMap';
import {
  PackagePlus,
  Package,
  MapPin,
  Clock,
  Printer,
  User,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  Navigation,
  Phone,
  Crosshair,
  Map as MapIcon,
  Loader2,
  ArrowRight,
  ArrowUpDown,
  RotateCcw,
  FileText,
  ShoppingBag,
  Box,
  Truck,
  Wallet,
  Car,
  Bike,
  Users,
  Calendar,
  ShieldAlert,
  Ban,
} from 'lucide-react';
import {
  DeliverySlot,
  Order,
  OrderDeliveryMode,
  OrderItemInput,
  OrderServiceType,
  TaxiVehiclePreference,
} from '../../types';
import { CustomParcelBuilder } from '../../components/orders/CustomParcelBuilder';
import { ScheduleSelector } from '../../components/orders/ScheduleSelector';
import { OrderPhotosViewer } from '../../components/orders/OrderPhotosViewer';
import { evaluateItemsSafety, summarizeOrderItems } from '../../lib/dispatchCatalog';
import { calculateRealOrderQuote } from '../../lib/pricingEngine';
import { formatMaliDateISO } from '../../lib/scheduling';
import { generateUuid } from '../../lib/supabase';

const QUICK_PARCEL_SERVICES: {
  id: string;
  label: string;
  sublabel: string;
  weightKg: number;
  defaultDesc: string;
  icon: 'doc' | 'shop' | 'box' | 'truck';
}[] = [
  {
    id: 'pli',
    label: 'Pli & Documents',
    sublabel: '0.5 kg · Express',
    weightKg: 0.5,
    defaultDesc: 'Courrier / Pli scellé confidentiel',
    icon: 'doc',
  },
  {
    id: 'boutique',
    label: 'Colis Boutique',
    sublabel: '2 kg · E-commerce',
    weightKg: 2,
    defaultDesc: 'Article boutique emballé',
    icon: 'shop',
  },
  {
    id: 'standard',
    label: 'Colis Standard',
    sublabel: '5 kg · Urbain',
    weightKg: 5,
    defaultDesc: 'Colis standard multi-usage',
    icon: 'box',
  },
  {
    id: 'lourd',
    label: 'Charge & Marchandise',
    sublabel: '10 kg · Renforcé',
    weightKg: 10,
    defaultDesc: 'Carton marchandise / matériel',
    icon: 'truck',
  },
];

const QUICK_TAXI_SERVICES: {
  id: string;
  label: string;
  sublabel: string;
  vehicle: TaxiVehiclePreference;
  passengers: number;
  defaultDesc: string;
}[] = [
  {
    id: 'moto_taxi',
    label: 'Moto-Taxi Express',
    sublabel: '1 passager · Rapide',
    vehicle: 'moto',
    passengers: 1,
    defaultDesc: 'Course Moto-Taxi Express',
  },
  {
    id: 'taxi_voiture',
    label: 'Taxi Ville Voiture',
    sublabel: '1–4 pass. · Confort',
    vehicle: 'voiture',
    passengers: 1,
    defaultDesc: 'Course Taxi Ville',
  },
  {
    id: 'tricycle_taxi',
    label: 'Tricycle Confort',
    sublabel: '1–3 pass. · Quartiers',
    vehicle: 'tricycle',
    passengers: 2,
    defaultDesc: 'Transport Tricycle',
  },
  {
    id: 'taxi_groupe',
    label: 'Taxi Groupe / Bagages',
    sublabel: '3–4 pass. · Coffre',
    vehicle: 'voiture',
    passengers: 3,
    defaultDesc: 'Course Taxi groupe avec bagages',
  },
];

export const ClientPortal: React.FC = () => {
  const { currentUser, userClientProfile, updateCurrentUser, getAuthToken } = useAuth();
  const { reportQuotaExceeded } = useMaps();
  const {
    orders,
    savedAddresses,
    liveLocationsByCourierId,
    pricingRule,
    pricingConfigured,
    itemCategories,
    prohibitedItems,
    addSavedAddress,
    deleteSavedAddress,
    createOrder,
    cancelOrder,
  } = useData();

  const [activeTab, setActiveTab] = useState<'create' | 'orders' | 'addresses' | 'profile'>('create');
  const [selectedOrderForReceipt, setSelectedOrderForReceipt] = useState<Order | null>(null);
  const [expandedMapOrderId, setExpandedMapOrderId] = useState<string | null>(null);
  const [ordersServiceFilter, setOrdersServiceFilter] = useState<'all' | OrderServiceType>('all');

  // Service mode: Colis ('livraison') or Taxi / Transport Passager ('transport_taxi')
  const [serviceType, setServiceType] = useState<OrderServiceType>('livraison');
  const [taxiVehicle, setTaxiVehicle] = useState<TaxiVehiclePreference>('voiture');
  const [passengerCount, setPassengerCount] = useState<number>(1);

  // Order creation form state
  const [pickupCommune, setPickupCommune] = useState('Commune IV');
  const [pickupQuartier, setPickupQuartier] = useState('Hamdallaye ACI 2000');
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupName, setPickupName] = useState(currentUser?.full_name || '');
  const [pickupPhone, setPickupPhone] = useState(currentUser?.phone || '');
  const [pickupInstructions, setPickupInstructions] = useState('');
  const [pickupLat, setPickupLat] = useState<number | undefined>(undefined);
  const [pickupLng, setPickupLng] = useState<number | undefined>(undefined);

  const [deliveryCommune, setDeliveryCommune] = useState('Commune V');
  const [deliveryQuartier, setDeliveryQuartier] = useState('Badalabougou');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryName, setDeliveryName] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [deliveryLat, setDeliveryLat] = useState<number | undefined>(undefined);
  const [deliveryLng, setDeliveryLng] = useState<number | undefined>(undefined);

  const [locationPickerTarget, setLocationPickerTarget] = useState<'pickup' | 'delivery' | 'saved_address' | null>(null);
  const [isLocatingPickupGps, setIsLocatingPickupGps] = useState(false);
  const [gpsStatusBanner, setGpsStatusBanner] = useState<string | null>(null);
  const [showOrderFormMapPreview, setShowOrderFormMapPreview] = useState(false);
  const [liveRouteCalc, setLiveRouteCalc] = useState<{ distanceKm: number; durationMin: number } | null>(null);

  // Module 1, 3, 5: Custom items, photos, schedule, compliance acknowledgement & idempotency
  const [customItems, setCustomItems] = useState<OrderItemInput[]>([]);
  const [photoPreviewMap, setPhotoPreviewMap] = useState<Record<string, string>>({});
  const [complianceAcknowledged, setComplianceAcknowledged] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<OrderDeliveryMode>('immediate');
  const [scheduledDate, setScheduledDate] = useState<string>(() => formatMaliDateISO());
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [availableSlotsForDate, setAvailableSlotsForDate] = useState<DeliverySlot[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateUuid());
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

  const [parcelDesc, setParcelDesc] = useState('');
  const [parcelWeight, setParcelWeight] = useState(1);
  const [codAmount, setCodAmount] = useState(0);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [orderCreatedBanner, setOrderCreatedBanner] = useState<Order | null>(null);

  // Address creation state
  const [isAddingAddress, setIsAddingAddress] = useState(false);
  const [newAddrTitle, setNewAddrTitle] = useState('');
  const [newAddrCommune, setNewAddrCommune] = useState('Commune IV');
  const [newAddrQuartier, setNewAddrQuartier] = useState('');
  const [newAddrDetails, setNewAddrDetails] = useState('');
  const [newAddrPhone, setNewAddrPhone] = useState(currentUser?.phone || '');
  const [newAddrLat, setNewAddrLat] = useState<number | undefined>(undefined);
  const [newAddrLng, setNewAddrLng] = useState<number | undefined>(undefined);

  if (!currentUser || !canAccessSpace(currentUser.role, 'client')) {
    return (
      <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-6 text-center text-rose-200 text-xs">
        Accès refusé : espace réservé aux comptes clients.
      </div>
    );
  }

  // Strict isolation: only show orders belonging strictly to this authenticated client user_id
  const clientOrders = orders.filter((o) => {
    return (
      o.user_id === currentUser.id ||
      (Boolean(userClientProfile?.id) && o.client_id === userClientProfile?.id)
    );
  });

  // Live route distance estimation via Google Routes API proxy or Haversine fallback
  React.useEffect(() => {
    const origin = isValidCoordinatePair(pickupLat, pickupLng)
      ? { lat: Number(pickupLat), lng: Number(pickupLng) }
      : getCoordinatesForZone(pickupCommune, pickupQuartier);
    const destination = isValidCoordinatePair(deliveryLat, deliveryLng)
      ? { lat: Number(deliveryLat), lng: Number(deliveryLng) }
      : getCoordinatesForZone(deliveryCommune, deliveryQuartier);

    let active = true;
    const timer = window.setTimeout(() => {
      apiFetch('/api/maps/route-estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin,
          destination,
          travelMode: serviceType === 'transport_taxi' && taxiVehicle === 'voiture' ? 'DRIVE' : 'TWO_WHEELER',
        }),
      })
        .then((r) => {
          if (r.status === 429) reportQuotaExceeded();
          return r.json();
        })
        .then((d) => {
          if (!active || !d?.success) return;
          if (d.quotaExceeded) reportQuotaExceeded();
          if (typeof d.distanceKm === 'number' && typeof d.durationMin === 'number') {
            setLiveRouteCalc({ distanceKm: d.distanceKm, durationMin: d.durationMin });
          }
        })
        .catch(() => {});
    }, 350);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    pickupCommune,
    pickupQuartier,
    pickupLat,
    pickupLng,
    deliveryCommune,
    deliveryQuartier,
    deliveryLat,
    deliveryLng,
    serviceType,
    taxiVehicle,
    reportQuotaExceeded,
  ]);

  // Live estimation: real admin-configured quote (never invent fake parcel tariff!)
  const isTaxiMode = serviceType === 'transport_taxi';
  const baseRouteEstimate = estimateBamakoDistanceAndDuration(pickupCommune, deliveryCommune);
  const routeEstimate = liveRouteCalc
    ? { ...baseRouteEstimate, distanceKm: liveRouteCalc.distanceKm, durationMin: liveRouteCalc.durationMin }
    : baseRouteEstimate;

  const customItemsSummary = summarizeOrderItems(customItems);
  const itemsSafety = evaluateItemsSafety(customItems, prohibitedItems, itemCategories);
  const effectiveParcelWeightKg = customItems.length > 0 ? customItemsSummary.totalWeightKg : Number(parcelWeight || 1);

  const realQuote = calculateRealOrderQuote({
    rule: pricingConfigured ? pricingRule : null,
    pickupCommune,
    deliveryCommune,
    distanceKm: routeEstimate.distanceKm,
    totalWeightKg: effectiveParcelWeightKg,
    totalVolumeCm3: customItemsSummary.totalVolumeCm3,
    deliveryMode: isTaxiMode ? 'immediate' : deliveryMode,
  });

  const estimatedPrice = isTaxiMode
    ? estimateBamakoTaxiFee(pickupCommune, deliveryCommune, passengerCount, taxiVehicle)
    : realQuote.configured
    ? realQuote.total_fcfa
    : 0;

  const selectedSlot = availableSlotsForDate.find((s) => s.id === selectedSlotId) || null;

  const handleUseMyGpsForPickup = async () => {
    setGpsStatusBanner(null);
    setIsLocatingPickupGps(true);
    try {
      const gpsRes = await requestCurrentGpsPosition();
      if (!gpsRes.ok || !gpsRes.point) {
        setGpsStatusBanner(
          gpsRes.errorMessage ||
            'Accès GPS refusé ou indisponible. Vous pouvez cliquer sur « Choisir sur la carte » pour placer votre point.'
        );
        return;
      }

      const lat = Number(gpsRes.point.lat.toFixed(6));
      const lng = Number(gpsRes.point.lng.toFixed(6));
      setPickupLat(lat);
      setPickupLng(lng);

      try {
        const res = await apiFetch('/api/maps/reverse-geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat, lng }),
        });
        if (res.status === 429) reportQuotaExceeded();
        const data = await res.json();
        if (data?.quotaExceeded) reportQuotaExceeded();
        if (data?.success) {
          if (data.commune) setPickupCommune(data.commune);
          if (data.quartier) setPickupQuartier(data.quartier);
          if (data.formattedAddress && !pickupAddress) {
            setPickupAddress(data.formattedAddress);
          }
          setGpsStatusBanner(
            `Position GPS détectée : ${data.quartier || ''}, ${data.commune || ''} (${lat.toFixed(4)}, ${lng.toFixed(4)})`
          );
          return;
        }
      } catch {
        // Fallback below
      }
      setGpsStatusBanner(`Position GPS détectée (${lat.toFixed(4)}, ${lng.toFixed(4)}).`);
    } finally {
      setIsLocatingPickupGps(false);
    }
  };

  const handleLocationPicked = (loc: PickedBamakoLocation) => {
    if (locationPickerTarget === 'pickup') {
      setPickupCommune(loc.commune);
      setPickupQuartier(loc.quartier);
      setPickupAddress(loc.formattedAddress);
      setPickupLat(loc.lat);
      setPickupLng(loc.lng);
      setGpsStatusBanner(`Point de ramassage calibré par carte GPS (${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}).`);
    } else if (locationPickerTarget === 'delivery') {
      setDeliveryCommune(loc.commune);
      setDeliveryQuartier(loc.quartier);
      setDeliveryAddress(loc.formattedAddress);
      setDeliveryLat(loc.lat);
      setDeliveryLng(loc.lng);
    } else if (locationPickerTarget === 'saved_address') {
      setNewAddrCommune(loc.commune);
      setNewAddrQuartier(loc.quartier);
      setNewAddrDetails(loc.formattedAddress);
      setNewAddrLat(loc.lat);
      setNewAddrLng(loc.lng);
    }
  };

  const handleApplySavedAddressToPickup = (addrId: string) => {
    const addr = savedAddresses.find((a) => a.id === addrId);
    if (!addr) return;
    setPickupCommune(addr.commune);
    setPickupQuartier(addr.quartier);
    setPickupAddress(addr.address_details);
    setPickupName(addr.contact_name);
    setPickupPhone(addr.contact_phone);
    setPickupLat(addr.lat);
    setPickupLng(addr.lng);
  };

  const handleApplySavedAddressToDelivery = (addrId: string) => {
    const addr = savedAddresses.find((a) => a.id === addrId);
    if (!addr) return;
    setDeliveryCommune(addr.commune);
    setDeliveryQuartier(addr.quartier);
    setDeliveryAddress(addr.address_details);
    setDeliveryName(addr.contact_name);
    setDeliveryPhone(addr.contact_phone);
    setDeliveryLat(addr.lat);
    setDeliveryLng(addr.lng);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setFormError(null);

    if (isTaxiMode) {
      if (!pickupName || !pickupPhone || !pickupQuartier || !deliveryQuartier) {
        setFormError('Veuillez renseigner votre nom, téléphone, point de départ et destination.');
        return;
      }
    } else {
      if (!pickupName || !pickupPhone || !deliveryName || !deliveryPhone || !pickupQuartier || !deliveryQuartier) {
        setFormError('Veuillez renseigner les coordonnées complètes de l’expéditeur et du destinataire (*).');
        return;
      }
      if (!pricingConfigured || !realQuote.configured) {
        setFormError(
          'Les tarifs officiels de livraison ne sont pas encore configurés par l’administrateur. Impossible de valider une commande sans grille tarifaire réelle.'
        );
        return;
      }
      if (customItems.length === 0) {
        setFormError('Veuillez ajouter au moins un article dans votre panier d’expédition (Module 1).');
        return;
      }
      if (!itemsSafety.allowed) {
        setFormError(
          'Votre panier contient un article interdit ou dangereux. Veuillez le retirer avant de confirmer.'
        );
        return;
      }
      if (!complianceAcknowledged) {
        setFormError(
          'Veuillez prendre connaissance et accepter l’avertissement de conformité des marchandises.'
        );
        return;
      }
      if (deliveryMode === 'scheduled') {
        if (!selectedSlotId || !selectedSlot || !selectedSlot.is_bookable) {
          setFormError(
            'Veuillez sélectionner un créneau de livraison programmée réellement disponible (heure du Mali UTC+0).'
          );
          return;
        }
      }
    }

    setIsSubmitting(true);
    setOrderCreatedBanner(null);

    const maxTaxiPassengers = taxiVehicle === 'moto' ? 1 : taxiVehicle === 'tricycle' ? 3 : 4;
    const effectivePassengers = isTaxiMode ? Math.min(maxTaxiPassengers, Math.max(1, passengerCount)) : 1;
    const effectiveDeliveryName = deliveryName.trim() || (isTaxiMode ? pickupName.trim() : '');
    const effectiveDeliveryPhone = deliveryPhone.trim() || (isTaxiMode ? pickupPhone.trim() : '');
    const effectiveDescription = isTaxiMode
      ? parcelDesc.trim() ||
        `Course ${TAXI_VEHICLE_LABELS[taxiVehicle]} · ${effectivePassengers} passager${
          effectivePassengers > 1 ? 's' : ''
        }`
      : customItemsSummary.summaryText || parcelDesc.trim();

    try {
      const created = await createOrder({
        user_id: currentUser?.id,
        client_name: currentUser?.full_name || pickupName,
        client_phone: currentUser?.phone || pickupPhone,
        pickup_commune: pickupCommune,
        pickup_quartier: pickupQuartier,
        pickup_address: pickupAddress || 'Non spécifié',
        pickup_contact_name: pickupName,
        pickup_contact_phone: pickupPhone,
        pickup_instructions: pickupInstructions.trim() || undefined,
        pickup_lat: pickupLat,
        pickup_lng: pickupLng,
        delivery_commune: deliveryCommune,
        delivery_quartier: deliveryQuartier,
        delivery_address: deliveryAddress || 'Non spécifié',
        delivery_contact_name: effectiveDeliveryName,
        delivery_contact_phone: effectiveDeliveryPhone,
        delivery_instructions: deliveryInstructions.trim() || undefined,
        delivery_lat: deliveryLat,
        delivery_lng: deliveryLng,
        estimated_distance_km: routeEstimate.distanceKm,
        estimated_duration_min: routeEstimate.durationMin,
        service_type: serviceType,
        ...(isTaxiMode
          ? {
              passenger_count: effectivePassengers,
              ride_vehicle_preference: taxiVehicle,
            }
          : {
              items: customItems,
              delivery_mode: deliveryMode,
              scheduled_date: deliveryMode === 'scheduled' ? scheduledDate : undefined,
              scheduled_slot_id: deliveryMode === 'scheduled' ? selectedSlotId : null,
            }),
        parcel_description: effectiveDescription,
        parcel_weight_kg: isTaxiMode ? 1 : effectiveParcelWeightKg,
        delivery_fee_fcfa: estimatedPrice,
        cod_amount_fcfa: isTaxiMode ? 0 : Number(codAmount),
        payment_method: 'especes',
        payment_provider: 'cash',
        idempotency_key: idempotencyKey,
      });

      setOrderCreatedBanner(created);

      setParcelDesc('');
      setCustomItems([]);
      setComplianceAcknowledged(false);
      setSelectedSlotId(null);
      setPickupInstructions('');
      setDeliveryInstructions('');
      setDeliveryName('');
      setDeliveryPhone('');
      setDeliveryAddress('');
      setDeliveryLat(undefined);
      setDeliveryLng(undefined);
      setIdempotencyKey(generateUuid());
      setActiveTab('orders');
    } catch (err: any) {
      setFormError(`Erreur lors de la création de la course : ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAddrTitle || !newAddrQuartier) return;

    await addSavedAddress({
      client_id: currentUser?.id || 'cli-guest',
      title: newAddrTitle,
      commune: newAddrCommune,
      quartier: newAddrQuartier,
      address_details: newAddrDetails,
      contact_name: currentUser?.full_name || 'Moi',
      contact_phone: newAddrPhone,
      lat: newAddrLat,
      lng: newAddrLng,
      is_default: savedAddresses.length === 0,
    });

    setNewAddrTitle('');
    setNewAddrQuartier('');
    setNewAddrDetails('');
    setNewAddrLat(undefined);
    setNewAddrLng(undefined);
    setIsAddingAddress(false);
  };

  const activeInProgressOrder = clientOrders.find(
    (o) => o.status !== 'livree' && o.status !== 'annulee'
  );
  const recentOrdersPreview = clientOrders.slice(0, 3);
  const firstName = currentUser?.full_name?.trim().split(/\s+/)[0] || 'Client';

  const handleSelectQuickService = (service: (typeof QUICK_PARCEL_SERVICES)[number]) => {
    setServiceType('livraison');
    setParcelWeight(service.weightKg);
    const matchingCat =
      itemCategories.find((c) => c.slug === 'documents-dossiers' && service.id === 'pli') ||
      itemCategories.find((c) => c.slug === 'achats-marchandises' && service.id === 'boutique') ||
      itemCategories.find((c) => c.slug === 'colis-paquets');
    if (customItems.length === 0) {
      setCustomItems([
        {
          category_id: matchingCat?.id || null,
          category_label: matchingCat?.label || 'Colis et paquets',
          is_custom_item: false,
          item_name: service.label,
          quantity: 1,
          description: service.defaultDesc,
          weight_kg: service.weightKg,
          photo_paths: [],
        },
      ]);
    }
  };

  const handleSelectQuickTaxiService = (taxiOpt: (typeof QUICK_TAXI_SERVICES)[number]) => {
    setServiceType('transport_taxi');
    setTaxiVehicle(taxiOpt.vehicle);
    setPassengerCount(taxiOpt.passengers);
    if (
      !parcelDesc.trim() ||
      QUICK_PARCEL_SERVICES.some((s) => s.defaultDesc === parcelDesc.trim()) ||
      QUICK_TAXI_SERVICES.some((s) => s.defaultDesc === parcelDesc.trim())
    ) {
      setParcelDesc(taxiOpt.defaultDesc);
    }
  };

  const handleSelectTaxiVehicle = (vehicle: TaxiVehiclePreference) => {
    setTaxiVehicle(vehicle);
    const maxPass = vehicle === 'moto' ? 1 : vehicle === 'tricycle' ? 3 : 4;
    setPassengerCount((prev) => Math.min(maxPass, Math.max(1, prev)));
  };

  const handleSwapPickupAndDelivery = () => {
    setPickupCommune(deliveryCommune);
    setPickupQuartier(deliveryQuartier);
    setPickupAddress(deliveryAddress);
    setPickupName(deliveryName || currentUser?.full_name || '');
    setPickupPhone(deliveryPhone || currentUser?.phone || '');
    setPickupLat(deliveryLat);
    setPickupLng(deliveryLng);

    setDeliveryCommune(pickupCommune);
    setDeliveryQuartier(pickupQuartier);
    setDeliveryAddress(pickupAddress);
    setDeliveryName(pickupName);
    setDeliveryPhone(pickupPhone);
    setDeliveryLat(pickupLat);
    setDeliveryLng(pickupLng);
  };

  const handlePrefillFromOrder = (ord: Order) => {
    const info = parseOrderServiceInfo(ord);
    setServiceType(info.serviceType);
    if (info.isTaxi) {
      setTaxiVehicle(info.vehiclePreference);
      setPassengerCount(info.passengerCount);
    }

    setPickupCommune(ord.pickup_commune);
    setPickupQuartier(ord.pickup_quartier);
    setPickupAddress(ord.pickup_address === 'Non spécifié' ? '' : ord.pickup_address);
    setPickupName(ord.pickup_contact_name);
    setPickupPhone(ord.pickup_contact_phone);
    setPickupLat(ord.pickup_lat);
    setPickupLng(ord.pickup_lng);

    setDeliveryCommune(ord.delivery_commune);
    setDeliveryQuartier(ord.delivery_quartier);
    setDeliveryAddress(ord.delivery_address === 'Non spécifié' ? '' : ord.delivery_address);
    setDeliveryName(ord.delivery_contact_name);
    setDeliveryPhone(ord.delivery_contact_phone);
    setDeliveryLat(ord.delivery_lat);
    setDeliveryLng(ord.delivery_lng);

    setParcelDesc(info.cleanDescription);
    if (ord.parcel_weight_kg) setParcelWeight(ord.parcel_weight_kg);
    setGpsStatusBanner(`Trajet prérempli depuis ${ord.tracking_number}.`);
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Top Client Header — Noir, Blanc & Orange */}
      <section className="rounded-3xl bg-zinc-950/95 border border-zinc-800/90 p-4 sm:p-6 shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[#FF4D00] text-white flex items-center justify-center font-black text-lg shadow-lg shadow-orange-950/50 shrink-0">
              {firstName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                  Bonjour, {firstName}
                </h1>
                <span className="text-xs font-semibold text-[#FF4D00] uppercase tracking-wider">
                  Espace Client
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5 truncate">
                {currentUser?.phone || 'Téléphone non renseigné'} · {currentUser?.email || 'Bamako, Mali'}
              </p>
            </div>
          </div>

          {/* Client Sub-navigation (>= 44px touch targets) */}
          <nav
            aria-label="Navigation espace client"
            className="grid grid-cols-2 sm:flex items-center gap-1.5 bg-zinc-900 p-1.5 rounded-2xl border border-zinc-800 w-full lg:w-auto"
          >
            <button
              type="button"
              onClick={() => setActiveTab('create')}
              className={`min-h-[44px] flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-[0.98] whitespace-nowrap ${
                activeTab === 'create'
                  ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                  : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
              }`}
            >
              <PackagePlus className="w-4 h-4 shrink-0" />
              <span>Commander</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`min-h-[44px] flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-[0.98] whitespace-nowrap ${
                activeTab === 'orders'
                  ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                  : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
              }`}
            >
              <Package className="w-4 h-4 shrink-0" />
              <span>Courses ({clientOrders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('addresses')}
              className={`min-h-[44px] flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-[0.98] whitespace-nowrap ${
                activeTab === 'addresses'
                  ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                  : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
              }`}
            >
              <MapPin className="w-4 h-4 shrink-0" />
              <span>Adresses ({savedAddresses.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`min-h-[44px] flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-[0.98] whitespace-nowrap ${
                activeTab === 'profile'
                  ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                  : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
              }`}
            >
              <User className="w-4 h-4 shrink-0" />
              <span>Profil</span>
            </button>
          </nav>
        </div>
      </section>

      {/* Confirmation Banner */}
      {orderCreatedBanner && (() => {
        const createdInfo = parseOrderServiceInfo(orderCreatedBanner);
        return (
          <div className="p-4 rounded-2xl bg-zinc-950 border border-emerald-500/40 flex items-center justify-between gap-3 text-xs text-emerald-200 shadow-lg">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <p className="font-bold text-white text-sm">
                  {createdInfo.isTaxi
                    ? `Course Taxi ${orderCreatedBanner.tracking_number} confirmée`
                    : `Commande ${orderCreatedBanner.tracking_number} confirmée`}
                </p>
                <p className="text-zinc-300 mt-0.5">
                  {createdInfo.isTaxi
                    ? 'Votre code OTP de fin de course est : '
                    : 'Votre code OTP de remise colis est : '}
                  <strong className="font-mono text-[#FF4D00] bg-white px-2 py-0.5 rounded-md text-sm tracking-wider">
                    {orderCreatedBanner.otp_code || orderCreatedBanner.confirmation_code}
                  </strong>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOrderCreatedBanner(null)}
              aria-label="Fermer la confirmation"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-zinc-400 hover:text-white font-bold rounded-xl hover:bg-zinc-900 transition"
            >
              ×
            </button>
          </div>
        );
      })()}

      {/* TAB 1: ÉCRAN PRINCIPAL CLIENT — ACCUEIL, SERVICES RAPIDES, SUIVI ACTIF & COMMANDE */}
      <AnimatePresence mode="wait">
        {activeTab === 'create' && (
          <motion.div
            key="client-home-create"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-6"
          >
            {/* 1. Suivi Interactif en Direct (si commande en cours) + Accès Rapide aux Services */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              {/* Quick Services Strip */}
              <div
                className={`${
                  activeInProgressOrder ? 'lg:col-span-7' : 'lg:col-span-12'
                } rounded-3xl bg-zinc-950 border border-zinc-800/90 p-4 sm:p-5 flex flex-col justify-between gap-4`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
                      {isTaxiMode ? 'Taxi & Transport Passagers · Bamako' : 'Expédition Express · Bamako'}
                    </span>
                    <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight mt-0.5">
                      {isTaxiMode
                        ? 'Commandez une course passager en un clic'
                        : 'Choisissez un format ou personnalisez votre course'}
                    </h2>
                  </div>

                  {/* Segmented Service Mode Toggle: Colis vs Taxi */}
                  <div
                    role="group"
                    aria-label="Type de service"
                    className="grid grid-cols-2 sm:inline-flex items-center gap-1 bg-zinc-900 p-1 rounded-2xl border border-zinc-800 shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => setServiceType('livraison')}
                      className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                        !isTaxiMode
                          ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                          : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                      }`}
                    >
                      <Package className="w-4 h-4 shrink-0" />
                      <span>Livraison Colis</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setServiceType('transport_taxi')}
                      className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                        isTaxiMode
                          ? 'bg-[#FF4D00] text-white shadow-md shadow-orange-950/40'
                          : 'text-zinc-300 hover:text-white hover:bg-zinc-800/70'
                      }`}
                    >
                      <Car className="w-4 h-4 shrink-0" />
                      <span>Taxi / Passager</span>
                    </button>
                  </div>
                </div>

                {!isTaxiMode ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {QUICK_PARCEL_SERVICES.map((service) => {
                      const isSelected = Number(parcelWeight) === service.weightKg;
                      return (
                        <button
                          key={service.id}
                          type="button"
                          onClick={() => handleSelectQuickService(service)}
                          className={`min-h-[68px] text-left p-3 rounded-2xl border transition-all active:scale-[0.98] flex flex-col justify-between gap-1.5 ${
                            isSelected
                              ? 'bg-white text-zinc-950 border-[#FF4D00] ring-2 ring-[#FF4D00]/30 shadow-lg'
                              : 'bg-zinc-900/90 text-white border-zinc-800 hover:border-zinc-600'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`w-7 h-7 rounded-xl flex items-center justify-center ${
                                isSelected
                                  ? 'bg-[#FF4D00] text-white'
                                  : 'bg-zinc-800 text-[#FF4D00]'
                              }`}
                            >
                              {service.icon === 'doc' ? (
                                <FileText className="w-4 h-4" />
                              ) : service.icon === 'shop' ? (
                                <ShoppingBag className="w-4 h-4" />
                              ) : service.icon === 'truck' ? (
                                <Truck className="w-4 h-4" />
                              ) : (
                                <Box className="w-4 h-4" />
                              )}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold tabular-nums ${
                                isSelected ? 'text-[#FF4D00]' : 'text-zinc-400'
                              }`}
                            >
                              {service.weightKg} kg
                            </span>
                          </div>
                          <div>
                            <div className="text-xs font-extrabold leading-tight">{service.label}</div>
                            <div
                              className={`text-[10px] mt-0.5 ${
                                isSelected ? 'text-zinc-600' : 'text-zinc-400'
                              }`}
                            >
                              {service.sublabel}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {QUICK_TAXI_SERVICES.map((taxiOpt) => {
                      const isSelected =
                        taxiVehicle === taxiOpt.vehicle && passengerCount === taxiOpt.passengers;
                      return (
                        <button
                          key={taxiOpt.id}
                          type="button"
                          onClick={() => handleSelectQuickTaxiService(taxiOpt)}
                          className={`min-h-[68px] text-left p-3 rounded-2xl border transition-all active:scale-[0.98] flex flex-col justify-between gap-1.5 ${
                            isSelected
                              ? 'bg-white text-zinc-950 border-[#FF4D00] ring-2 ring-[#FF4D00]/30 shadow-lg'
                              : 'bg-zinc-900/90 text-white border-zinc-800 hover:border-zinc-600'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`w-7 h-7 rounded-xl flex items-center justify-center ${
                                isSelected
                                  ? 'bg-[#FF4D00] text-white'
                                  : 'bg-zinc-800 text-[#FF4D00]'
                              }`}
                            >
                              {taxiOpt.vehicle === 'moto' ? (
                                <Bike className="w-4 h-4" />
                              ) : (
                                <Car className="w-4 h-4" />
                              )}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-bold tabular-nums ${
                                isSelected ? 'text-[#FF4D00]' : 'text-zinc-400'
                              }`}
                            >
                              {taxiOpt.passengers} pass.
                            </span>
                          </div>
                          <div>
                            <div className="text-xs font-extrabold leading-tight">{taxiOpt.label}</div>
                            <div
                              className={`text-[10px] mt-0.5 ${
                                isSelected ? 'text-zinc-600' : 'text-zinc-400'
                              }`}
                            >
                              {taxiOpt.sublabel}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Active Order Live Spotlight (only rendered when client has a real active order) */}
              {activeInProgressOrder && (() => {
                const activeInfo = parseOrderServiceInfo(activeInProgressOrder);
                return (
                  <div className="lg:col-span-5 rounded-3xl bg-white text-zinc-950 border border-zinc-200 p-4 sm:p-5 flex flex-col justify-between gap-3 shadow-xl">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#FF4D00]">
                          {activeInfo.isTaxi ? 'Course Taxi en cours' : 'Livraison en cours'}
                        </span>
                        <div className="font-mono font-extrabold text-base text-zinc-950 mt-0.5">
                          {activeInProgressOrder.tracking_number}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-zinc-950 text-white">
                        {getOrderStatusLabel(activeInProgressOrder.status, activeInfo.serviceType)}
                      </span>
                    </div>

                  <div className="rounded-2xl bg-zinc-100 border border-zinc-200 p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="text-zinc-500 text-[10px] font-semibold uppercase">Itinéraire</div>
                      <div className="font-bold text-zinc-900 truncate">
                        {activeInProgressOrder.pickup_quartier} → {activeInProgressOrder.delivery_quartier}
                      </div>
                    </div>
                    {(activeInProgressOrder.otp_code || activeInProgressOrder.confirmation_code) && (
                      <div className="text-right shrink-0">
                        <div className="text-zinc-500 text-[10px] font-semibold uppercase">Code OTP</div>
                        <div className="font-mono font-black text-base text-[#FF4D00] tabular-nums">
                          {activeInProgressOrder.otp_code || activeInProgressOrder.confirmation_code}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedMapOrderId(activeInProgressOrder.id);
                        setActiveTab('orders');
                      }}
                      className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold transition"
                    >
                      <MapIcon className="w-4 h-4 text-[#FF4D00]" />
                      <span>Suivi carte en direct</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedOrderForReceipt(activeInProgressOrder)}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-xs font-bold border border-zinc-300 transition"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Reçu</span>
                    </button>
                  </div>
                </div>
                );
              })()}
            </div>

            {/* 2. Grand Espace Visuel de Commande : Formulaire Blanc Haute Lisibilité + Cockpit Noir Trajet/Tarif */}
            <form onSubmit={handleCreateOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 7 Columns: Pure White High-Legibility Dispatch Form */}
              <div className="lg:col-span-7 bg-white text-zinc-950 rounded-3xl border border-zinc-200 shadow-2xl p-5 sm:p-7 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 pb-4">
                  <div>
                    <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-zinc-950 flex items-center gap-2">
                      {isTaxiMode ? (
                        <Car className="w-5 h-5 text-[#FF4D00]" />
                      ) : (
                        <PackagePlus className="w-5 h-5 text-[#FF4D00]" />
                      )}
                      {isTaxiMode ? 'Réserver un Taxi / Transport à Bamako' : 'Nouvelle Expédition à Bamako'}
                    </h2>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {isTaxiMode
                        ? 'Indiquez votre point de prise en charge, votre destination et le nombre de passagers.'
                        : 'Précisez le point de retrait, la destination et le colis pour commander immédiatement.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSwapPickupAndDelivery}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-bold border border-zinc-200 transition active:scale-[0.98]"
                    title="Inverser ramassage et destination"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5 text-[#FF4D00]" />
                    <span>Inverser le trajet</span>
                  </button>
                </div>

                {/* Compact Mobile Live Fare Strip (visible < lg while filling form) */}
                <div className="lg:hidden rounded-2xl bg-zinc-950 text-white px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#FF4D00] block">
                      {isTaxiMode ? 'Tarif Taxi estimé' : 'Tarif réel calculé'}
                    </span>
                    <span className="text-lg font-black font-mono tabular-nums text-white">
                      {!isTaxiMode && !pricingConfigured ? 'Non configuré' : formatFCFA(estimatedPrice)}
                    </span>
                  </div>
                  <div className="text-right text-xs">
                    <span className="text-zinc-400 block text-[10px] font-semibold uppercase">
                      {pickupCommune} → {deliveryCommune}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-zinc-100">
                      {routeEstimate.distanceKm} km · ~{routeEstimate.durationMin} min
                    </span>
                  </div>
                </div>

                {!isTaxiMode && !pricingConfigured && (
                  <div
                    role="alert"
                    className="p-4 bg-amber-50 border border-amber-300 rounded-2xl text-amber-900 text-xs space-y-1"
                  >
                    <div className="font-extrabold flex items-center gap-2 text-amber-800">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      Tarification officielle non encore configurée
                    </div>
                    <p>
                      Aucun tarif fictif n’est affiché : demandez à l’administrateur de configurer les règles tarifaires réelles dans <strong>Administration &gt; Paramètres</strong>.
                    </p>
                  </div>
                )}

                {formError && (
                  <div
                    role="alert"
                    className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-700 text-xs font-semibold flex items-center gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Section 1: Point de Ramassage */}
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-[#FF4D00] text-white text-xs font-black flex items-center justify-center">
                        1
                      </span>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-900">
                        {isTaxiMode ? 'Point de Prise en Charge (Passager)' : 'Point de Ramassage (Expéditeur)'}
                      </h3>
                      {isValidCoordinatePair(pickupLat, pickupLng) && (
                        <span className="text-[11px] font-mono font-semibold text-emerald-700">
                          · GPS {pickupLat!.toFixed(4)}, {pickupLng!.toFixed(4)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleUseMyGpsForPickup}
                        disabled={isLocatingPickupGps}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-60 text-white text-xs font-bold transition active:scale-[0.98]"
                      >
                        {isLocatingPickupGps ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF4D00]" />
                        ) : (
                          <Crosshair className="w-3.5 h-3.5 text-[#FF4D00]" />
                        )}
                        <span>Ma position GPS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setLocationPickerTarget('pickup')}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-orange-50 hover:bg-orange-100 border border-orange-200 text-[#FF4D00] text-xs font-bold transition active:scale-[0.98]"
                      >
                        <MapIcon className="w-3.5 h-3.5" />
                        <span>Carte</span>
                      </button>
                      {savedAddresses.length > 0 && (
                        <select
                          aria-label="Choisir une adresse enregistrée pour le ramassage"
                          onChange={(e) => handleApplySavedAddressToPickup(e.target.value)}
                          className="min-h-[44px] text-xs bg-zinc-100 border border-zinc-200 rounded-xl px-3 py-2 text-zinc-800 font-semibold focus:border-[#FF4D00] outline-hidden"
                          defaultValue=""
                        >
                          <option value="" disabled>
                            Adresses favorites
                          </option>
                          {savedAddresses.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.title} ({a.quartier})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>

                  {gpsStatusBanner && (
                    <div className="p-3 rounded-2xl bg-zinc-950 text-zinc-100 text-xs flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <Crosshair className="w-4 h-4 text-[#FF4D00] shrink-0" />
                        {gpsStatusBanner}
                      </span>
                      <button
                        type="button"
                        onClick={() => setGpsStatusBanner(null)}
                        aria-label="Fermer l'info GPS"
                        className="min-h-[36px] min-w-[36px] text-zinc-400 hover:text-white font-bold"
                      >
                        ×
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        {isTaxiMode ? 'Nom du Passager principal *' : 'Nom / Enseigne Expéditeur *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={pickupName}
                        onChange={(e) => setPickupName(e.target.value)}
                        placeholder={isTaxiMode ? 'Ex: Moussa Diarra' : 'Ex: Boutique Kadi / M. Traoré'}
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] focus:ring-2 focus:ring-[#FF4D00]/15 outline-hidden transition"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        {isTaxiMode ? 'Téléphone Passager *' : 'Téléphone Expéditeur *'}
                      </label>
                      <input
                        type="tel"
                        required
                        value={pickupPhone}
                        onChange={(e) => setPickupPhone(e.target.value)}
                        placeholder="+223 70 00 00 00"
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] focus:ring-2 focus:ring-[#FF4D00]/15 outline-hidden font-mono transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Commune de ramassage
                      </label>
                      <select
                        value={pickupCommune}
                        onChange={(e) => setPickupCommune(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm font-medium focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      >
                        {BAMAKO_COMMUNES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">Quartier *</label>
                      <input
                        type="text"
                        required
                        value={pickupQuartier}
                        onChange={(e) => setPickupQuartier(e.target.value)}
                        placeholder="Ex: ACI 2000, Faladié..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Repère / Précision
                      </label>
                      <input
                        type="text"
                        value={pickupAddress}
                        onChange={(e) => setPickupAddress(e.target.value)}
                        placeholder="Face Pharmacie, Rue 34..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      />
                    </div>
                  </div>

                  {!isTaxiMode && (
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Instructions de récupération pour le livreur
                      </label>
                      <input
                        type="text"
                        value={pickupInstructions}
                        onChange={(e) => setPickupInstructions(e.target.value)}
                        placeholder="Ex: Appeler à l’arrivée au portail, demander M. Koné à l’accueil..."
                        className="w-full min-h-[42px] px-3.5 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-xs focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      />
                    </div>
                  )}
                </div>

                {/* Section 2: Point de Livraison */}
                <div className="space-y-3.5 pt-5 border-t border-zinc-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-zinc-950 text-white text-xs font-black flex items-center justify-center">
                        2
                      </span>
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-900">
                        {isTaxiMode ? 'Destination (Arrivée Passager)' : 'Point de Livraison (Destinataire)'}
                      </h3>
                      {isValidCoordinatePair(deliveryLat, deliveryLng) && (
                        <span className="text-[11px] font-mono font-semibold text-emerald-700">
                          · GPS {deliveryLat!.toFixed(4)}, {deliveryLng!.toFixed(4)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setLocationPickerTarget('delivery')}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold transition active:scale-[0.98]"
                      >
                        <MapIcon className="w-3.5 h-3.5 text-[#FF4D00]" />
                        <span>Choisir sur la carte</span>
                      </button>
                      {savedAddresses.length > 0 && (
                        <select
                          aria-label="Choisir une adresse enregistrée pour la livraison"
                          onChange={(e) => handleApplySavedAddressToDelivery(e.target.value)}
                          className="min-h-[44px] text-xs bg-zinc-100 border border-zinc-200 rounded-xl px-3 py-2 text-zinc-800 font-semibold focus:border-[#FF4D00] outline-hidden"
                          defaultValue=""
                        >
                          <option value="" disabled>
                            Adresses favorites
                          </option>
                          {savedAddresses.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.title} ({a.quartier})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        {isTaxiMode
                          ? 'Contact à l’arrivée (optionnel si même passager)'
                          : 'Nom du Destinataire *'}
                      </label>
                      <input
                        type="text"
                        required={!isTaxiMode}
                        value={deliveryName}
                        onChange={(e) => setDeliveryName(e.target.value)}
                        placeholder={isTaxiMode ? 'Même passager si laissé vide' : 'Ex: Fatoumata Coulibaly'}
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] focus:ring-2 focus:ring-[#FF4D00]/15 outline-hidden transition"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        {isTaxiMode
                          ? 'Téléphone à l’arrivée (optionnel)'
                          : 'Téléphone du Destinataire *'}
                      </label>
                      <input
                        type="tel"
                        required={!isTaxiMode}
                        value={deliveryPhone}
                        onChange={(e) => setDeliveryPhone(e.target.value)}
                        placeholder={isTaxiMode ? 'Même numéro si vide' : '+223 70 12 34 56'}
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] focus:ring-2 focus:ring-[#FF4D00]/15 outline-hidden font-mono transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Commune de livraison
                      </label>
                      <select
                        value={deliveryCommune}
                        onChange={(e) => setDeliveryCommune(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm font-medium focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      >
                        {BAMAKO_COMMUNES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Quartier de livraison *
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryQuartier}
                        onChange={(e) => setDeliveryQuartier(e.target.value)}
                        placeholder="Ex: Badalabougou, Yirimadio..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Indication précise
                      </label>
                      <input
                        type="text"
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="Porte 12, Côté mosquée..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      />
                    </div>
                  </div>

                  {!isTaxiMode && (
                    <div>
                      <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                        Instructions de livraison au destinataire
                      </label>
                      <input
                        type="text"
                        value={deliveryInstructions}
                        onChange={(e) => setDeliveryInstructions(e.target.value)}
                        placeholder="Ex: Remettre en main propre uniquement contre code OTP..."
                        className="w-full min-h-[42px] px-3.5 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-xs focus:bg-white focus:border-[#FF4D00] outline-hidden transition"
                      />
                    </div>
                  )}
                </div>

                {/* Section 3: Détails Colis OU Véhicule & Passagers Taxi */}
                <div className="space-y-3.5 pt-5 border-t border-zinc-200">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-zinc-200 text-zinc-950 text-xs font-black flex items-center justify-center">
                      3
                    </span>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-900">
                      {isTaxiMode ? 'Véhicule, Passagers & Paiement' : 'Détails du Colis & Paiement'}
                    </h3>
                  </div>

                  {isTaxiMode ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {(['moto', 'tricycle', 'voiture'] as TaxiVehiclePreference[]).map((veh) => {
                          const selected = taxiVehicle === veh;
                          const capText = veh === 'moto' ? '1 place max' : veh === 'tricycle' ? '1–3 places' : '1–4 places';
                          return (
                            <button
                              key={veh}
                              type="button"
                              onClick={() => handleSelectTaxiVehicle(veh)}
                              className={`min-h-[54px] px-3.5 py-2.5 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                                selected
                                  ? 'bg-zinc-950 text-white border-[#FF4D00] ring-2 ring-[#FF4D00]/20'
                                  : 'bg-zinc-50 text-zinc-900 border-zinc-300 hover:border-zinc-400'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-extrabold truncate">{TAXI_VEHICLE_LABELS[veh]}</div>
                                <div className={`text-[10px] ${selected ? 'text-zinc-300' : 'text-zinc-500'}`}>
                                  {capText}
                                </div>
                              </div>
                              {veh === 'moto' ? (
                                <Bike className={`w-4 h-4 shrink-0 ${selected ? 'text-[#FF4D00]' : 'text-zinc-500'}`} />
                              ) : (
                                <Car className={`w-4 h-4 shrink-0 ${selected ? 'text-[#FF4D00]' : 'text-zinc-500'}`} />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        <div>
                          <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                            Nombre de passagers
                          </label>
                          <div className="grid grid-cols-4 gap-1.5">
                            {[1, 2, 3, 4].map((cnt) => {
                              const maxAllowed = taxiVehicle === 'moto' ? 1 : taxiVehicle === 'tricycle' ? 3 : 4;
                              const disabled = cnt > maxAllowed;
                              const active = passengerCount === cnt;
                              return (
                                <button
                                  key={cnt}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => setPassengerCount(cnt)}
                                  className={`min-h-[44px] rounded-xl border font-mono text-sm font-black transition tabular-nums ${
                                    active
                                      ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                                      : disabled
                                      ? 'bg-zinc-100 text-zinc-300 border-zinc-200 cursor-not-allowed'
                                      : 'bg-zinc-50 text-zinc-900 border-zinc-300 hover:border-[#FF4D00]'
                                  }`}
                                >
                                  {cnt}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                            Note pour le chauffeur (optionnel)
                          </label>
                          <input
                            type="text"
                            value={parcelDesc}
                            onChange={(e) => setParcelDesc(e.target.value)}
                            placeholder="Ex: Devant la pharmacie, 1 petite valise..."
                            className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 placeholder:text-zinc-400 text-sm focus:bg-white focus:border-[#FF4D00] focus:ring-2 focus:ring-[#FF4D00]/15 outline-hidden transition"
                          />
                        </div>
                      </div>

                      <div>
                        <span className="text-xs font-bold text-zinc-700 block mb-1.5">
                          Mode de règlement du trajet
                        </span>
                        <div className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-100 border border-zinc-300 rounded-xl text-zinc-950 text-sm font-semibold flex items-center gap-2">
                          <Wallet className="w-4 h-4 text-[#FF4D00] shrink-0" />
                          <span>Espèces directement au chauffeur à la fin du trajet</span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-5">
                      <CustomParcelBuilder
                        items={customItems}
                        onChangeItems={setCustomItems}
                        safety={itemsSafety}
                        complianceAcknowledged={complianceAcknowledged}
                        onToggleComplianceAcknowledged={setComplianceAcknowledged}
                        photoPreviewMap={photoPreviewMap}
                        onAddPhotoPreview={(path, url) =>
                          setPhotoPreviewMap((prev) => ({ ...prev, [path]: url }))
                        }
                      />

                      {/* Section 4: Livraison Immédiate ou Programmée (Mali UTC+0) */}
                      <div className="space-y-3 pt-4 border-t border-zinc-200">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-lg bg-[#FF4D00] text-white text-xs font-black flex items-center justify-center">
                            4
                          </span>
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-900">
                            Mode de Livraison (Immédiate ou Programmée · UTC+0 Mali)
                          </h3>
                        </div>

                        <ScheduleSelector
                          deliveryMode={deliveryMode}
                          onChangeDeliveryMode={setDeliveryMode}
                          selectedDate={scheduledDate}
                          onChangeDate={setScheduledDate}
                          selectedSlotId={selectedSlotId}
                          onChangeSlotId={setSelectedSlotId}
                          onSlotsLoaded={setAvailableSlotsForDate}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-zinc-200">
                        <div>
                          <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                            Montant à encaisser (COD vendeur)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="500"
                            value={codAmount}
                            onChange={(e) => setCodAmount(Number(e.target.value))}
                            placeholder="0 si aucun encaissement"
                            className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm focus:bg-white focus:border-[#FF4D00] outline-hidden font-mono tabular-nums transition"
                          />
                        </div>

                        <div>
                          <span className="text-xs font-bold text-zinc-700 block mb-1.5">
                            Mode de paiement de la course
                          </span>
                          <div className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-100 border border-zinc-300 rounded-xl text-zinc-950 text-sm font-semibold flex items-center gap-2">
                            <Wallet className="w-4 h-4 text-[#FF4D00] shrink-0" />
                            <span>Espèces à la livraison (Livreur)</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right 5 Columns: Obsidian Black Sticky Route Summary, Real Price Breakdown, Live Map & Primary Submit CTA */}
              <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-4">
                <div className="rounded-3xl bg-zinc-950 text-white border border-zinc-800 p-5 sm:p-6 shadow-2xl space-y-5">
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
                        {isTaxiMode ? 'Course Taxi Estimée' : 'Tarification Réelle'}
                      </span>
                      <div className="text-2xl sm:text-3xl font-black tracking-tight font-mono tabular-nums text-white mt-0.5">
                        {!isTaxiMode && !pricingConfigured ? 'À configurer' : formatFCFA(estimatedPrice)}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-zinc-400 flex items-center justify-end gap-1">
                        <Navigation className="w-3.5 h-3.5 text-[#FF4D00]" /> Trajet estimé
                      </span>
                      <span className="text-sm font-mono font-bold tabular-nums text-zinc-100 mt-0.5 block">
                        {routeEstimate.distanceKm} km · ~{routeEstimate.durationMin} min
                      </span>
                    </div>
                  </div>

                  {/* Route Visual Connector */}
                  <div className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="flex flex-col items-center pt-1">
                        <span className="w-3 h-3 rounded-full bg-[#FF4D00] ring-4 ring-[#FF4D00]/20" />
                        <span className="w-px h-8 bg-zinc-700 my-1" />
                        <span className="w-3 h-3 rounded-full bg-white ring-4 ring-white/15" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-3 text-xs">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                            Départ · {pickupCommune}
                          </div>
                          <div className="font-bold text-white truncate">
                            {pickupQuartier || 'Quartier de départ'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                            Arrivée · {deliveryCommune}
                          </div>
                          <div className="font-bold text-white truncate">
                            {deliveryQuartier || 'Quartier de destination'}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-zinc-800 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>{routeEstimate.routeLabel}</span>
                      <span className="font-mono text-zinc-200 font-semibold tabular-nums">
                        {isTaxiMode
                          ? `${passengerCount} pass. · ${TAXI_VEHICLE_LABELS[taxiVehicle]}`
                          : `${customItemsSummary.totalQuantity || 0} art. · ${effectiveParcelWeightKg} kg`}
                      </span>
                    </div>
                  </div>

                  {/* Real Itemized Price Breakdown (Module 4) + Schedule Summary */}
                  {!isTaxiMode && (
                    <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                          Détail du tarif configuré
                        </span>
                        <span className="font-mono text-[11px] text-[#FF4D00] font-bold">
                          {deliveryMode === 'scheduled'
                            ? selectedSlot
                              ? `${scheduledDate} · ${selectedSlot.label}`
                              : `Programmé (${scheduledDate})`
                            : 'Immédiate'}
                        </span>
                      </div>

                      {realQuote.configured ? (
                        <div className="space-y-1.5 pt-1 border-t border-zinc-800">
                          {realQuote.lines.map((l) => (
                            <div key={l.code} className="flex items-center justify-between text-[11px] text-zinc-300">
                              <span className="truncate pr-2">{l.label}</span>
                              <span className="font-mono font-bold tabular-nums text-white shrink-0">
                                {formatFCFA(l.amount_fcfa)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-amber-300 leading-relaxed pt-1 border-t border-zinc-800">
                          {realQuote.missing_reason}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Live Map Preview Toggle */}
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => setShowOrderFormMapPreview((prev) => !prev)}
                      className="w-full min-h-[44px] inline-flex items-center justify-between px-4 py-2.5 rounded-2xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-bold text-zinc-200 transition"
                    >
                      <span className="flex items-center gap-2">
                        <MapIcon className="w-4 h-4 text-[#FF4D00]" />
                        {showOrderFormMapPreview
                          ? 'Masquer la carte du trajet'
                          : 'Visualiser le trajet sur la carte'}
                      </span>
                      <span className="text-[11px] text-[#FF4D00]">
                        {showOrderFormMapPreview ? 'Réduire' : 'Ouvrir'}
                      </span>
                    </button>

                    {showOrderFormMapPreview && (
                      <DeliveryLiveMap
                        pickupCommune={pickupCommune}
                        pickupQuartier={pickupQuartier}
                        pickupLat={pickupLat}
                        pickupLng={pickupLng}
                        deliveryCommune={deliveryCommune}
                        deliveryQuartier={deliveryQuartier}
                        deliveryLat={deliveryLat}
                        deliveryLng={deliveryLng}
                        heightClass="h-52"
                      />
                    )}
                  </div>

                  {/* Payment & Security Micro-Summary */}
                  <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
                    <span className="flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5 text-[#FF4D00]" />
                      {isTaxiMode ? 'Paiement en espèces au chauffeur' : 'Paiement en espèces au livreur'}
                    </span>
                    <span className="flex items-center gap-1 text-zinc-300 font-semibold">
                      <KeyRound className="w-3.5 h-3.5 text-[#FF4D00]" /> OTP 4 chiffres
                    </span>
                  </div>

                  {/* Primary Submit CTA (>= 48px height, tactile press feedback) */}
                  <button
                    type="submit"
                    disabled={
                      isSubmitting ||
                      (!isTaxiMode && (!pricingConfigured || customItems.length === 0 || !itemsSafety.allowed))
                    }
                    className="w-full min-h-[52px] px-6 py-3.5 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white text-sm font-extrabold rounded-2xl shadow-lg shadow-orange-950/50 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{isTaxiMode ? 'Réservation du Taxi...' : 'Création de la commande...'}</span>
                      </>
                    ) : (
                      <>
                        <span>{isTaxiMode ? 'Réserver le Taxi' : 'Confirmer & Commander'}</span>
                        {(isTaxiMode || pricingConfigured) && (
                          <span className="font-mono tabular-nums">· {formatFCFA(estimatedPrice)}</span>
                        )}
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>

                {/* 3. Commandes Récentes (Quick Reorder / Track) */}
                <div className="rounded-3xl bg-zinc-950 border border-zinc-800/90 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-200">
                      Commandes Récentes
                    </h3>
                    {clientOrders.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('orders')}
                        className="text-xs font-bold text-[#FF4D00] hover:text-orange-400 transition"
                      >
                        Tout voir ({clientOrders.length})
                      </button>
                    )}
                  </div>

                  {recentOrdersPreview.length === 0 ? (
                    <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800 p-4 text-xs text-zinc-400">
                      Vos prochaines expéditions apparaîtront ici pour un suivi immédiat ou une réutilisation en un clic.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {recentOrdersPreview.map((ord) => {
                        const ordInfo = parseOrderServiceInfo(ord);
                        return (
                          <div
                            key={ord.id}
                            className="rounded-2xl bg-zinc-900/90 border border-zinc-800 p-3 flex items-center justify-between gap-2.5 hover:border-zinc-700 transition"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-[#FF4D00]">
                                  {ord.tracking_number}
                                </span>
                                <span className="text-[10px] text-zinc-400 truncate">
                                  · {ordInfo.isTaxi ? 'Taxi' : 'Colis'} · {getOrderStatusLabel(ord.status, ordInfo.serviceType)}
                                </span>
                              </div>
                              <div className="text-xs text-zinc-200 font-medium truncate mt-0.5">
                                {ord.pickup_quartier} → {ord.delivery_quartier}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handlePrefillFromOrder(ord)}
                              className="min-h-[38px] shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-[11px] font-bold transition"
                              title="Réutiliser ce trajet"
                            >
                              <RotateCcw className="w-3 h-3 text-[#FF4D00]" />
                              <span>Rejouer</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </form>
          </motion.div>
        )}

        {/* TAB 2: MES COMMANDES (STRICT ISOLATION + COLIS & TAXI + OTP) */}
        {activeTab === 'orders' && (() => {
          const taxiOrdersCount = clientOrders.filter((o) => parseOrderServiceInfo(o).isTaxi).length;
          const parcelOrdersCount = clientOrders.length - taxiOrdersCount;
          const filteredClientOrders = clientOrders.filter((o) => {
            if (ordersServiceFilter === 'all') return true;
            return parseOrderServiceInfo(o).serviceType === ordersServiceFilter;
          });

          return (
          <motion.div
            key="client-orders"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="rounded-3xl bg-zinc-950 border border-zinc-800/90 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
                  Suivi &amp; Historique
                </span>
                <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight mt-0.5">
                  Mes Courses Colis &amp; Taxi ({clientOrders.length})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 bg-zinc-900 p-1 rounded-2xl border border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setOrdersServiceFilter('all')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      ordersServiceFilter === 'all' ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Toutes ({clientOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdersServiceFilter('livraison')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      ordersServiceFilter === 'livraison' ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Colis ({parcelOrdersCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdersServiceFilter('transport_taxi')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                      ordersServiceFilter === 'transport_taxi' ? 'bg-[#FF4D00] text-white' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    Taxi ({taxiOrdersCount})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('create')}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold shadow-md shadow-orange-950/40 transition active:scale-[0.98]"
                >
                  <Plus className="w-4 h-4" /> Nouvelle Course
                </button>
              </div>
            </div>

            {filteredClientOrders.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 sm:p-10 text-center space-y-3 shadow-xl">
                <div className="w-14 h-14 rounded-2xl bg-zinc-100 border border-zinc-200 flex items-center justify-center mx-auto">
                  {ordersServiceFilter === 'transport_taxi' ? (
                    <Car className="w-7 h-7 text-[#FF4D00]" />
                  ) : (
                    <Package className="w-7 h-7 text-[#FF4D00]" />
                  )}
                </div>
                <h3 className="text-base font-extrabold text-zinc-950">
                  {ordersServiceFilter === 'transport_taxi'
                    ? 'Aucune course Taxi enregistrée pour le moment'
                    : 'Vous n’avez aucune commande pour le moment'}
                </h3>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
                  Créez votre première demande de livraison ou réservation Taxi pour obtenir un numéro de suivi et votre code OTP.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (ordersServiceFilter === 'transport_taxi') {
                      setServiceType('transport_taxi');
                    }
                    setActiveTab('create');
                  }}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#FF4D00] hover:bg-orange-500 text-white rounded-xl text-xs font-extrabold shadow-md transition mt-2"
                >
                  <Plus className="w-4 h-4" /> Créer une course
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredClientOrders.map((ord) => {
                  const displayOtp = ord.otp_code || ord.confirmation_code;
                  const isMapExpanded = expandedMapOrderId === ord.id;
                  const ordInfo = parseOrderServiceInfo(ord);
                  return (
                    <article
                      key={ord.id}
                      className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-4 sm:p-6 space-y-4 shadow-xl transition hover:border-zinc-300"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-100 pb-4">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-mono font-black text-base text-[#FF4D00]">
                              {ord.tracking_number}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                                ordInfo.isTaxi
                                  ? 'bg-orange-50 text-[#FF4D00] border-orange-200'
                                  : 'bg-zinc-100 text-zinc-800 border-zinc-200'
                              }`}
                            >
                              {ordInfo.isTaxi ? (
                                <>
                                  <Users className="w-3.5 h-3.5" />
                                  Taxi · {ordInfo.passengerCount} pass. · {ordInfo.vehicleLabel}
                                </>
                              ) : (
                                <>
                                  <Package className="w-3.5 h-3.5" />
                                  Colis
                                </>
                              )}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                                ord.status === 'livree'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : ord.status === 'annulee'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-zinc-950 text-white border-zinc-950'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  ORDER_STATUS_COLORS[ord.status]?.dot || 'bg-[#FF4D00]'
                                }`}
                              />
                              {getOrderStatusLabel(ord.status, ordInfo.serviceType)}
                            </span>
                            {ord.estimated_distance_km && (
                              <span className="text-[11px] font-mono font-semibold text-zinc-500 tabular-nums">
                                · ~{ord.estimated_distance_km} km ({ord.estimated_duration_min || 25} min)
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-zinc-900 font-bold">{ordInfo.cleanDescription}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMapOrderId((prev) => (prev === ord.id ? null : ord.id))
                            }
                            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl border transition active:scale-[0.98] ${
                              isMapExpanded
                                ? 'bg-[#FF4D00] border-[#FF4D00] text-white'
                                : 'bg-zinc-950 hover:bg-zinc-800 text-white border-zinc-950'
                            }`}
                          >
                            <MapIcon className="w-3.5 h-3.5" />
                            <span>{isMapExpanded ? 'Masquer carte' : 'Carte Live'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedOrderForReceipt(ord)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-xs font-bold rounded-xl border border-zinc-200 transition active:scale-[0.98]"
                          >
                            <Printer className="w-3.5 h-3.5" /> Reçu
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handlePrefillFromOrder(ord);
                              setActiveTab('create');
                            }}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-xs font-bold rounded-xl border border-zinc-200 transition active:scale-[0.98]"
                            title="Recommander avec ce trajet"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-[#FF4D00]" />
                            <span>Rejouer</span>
                          </button>
                        </div>
                      </div>

                      {/* Universal 4-digit OTP Code banner for every parcel delivery or taxi ride */}
                      {displayOtp && (
                        <div className="p-3.5 bg-zinc-950 text-white rounded-2xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <span className="font-bold text-[#FF4D00] flex items-center gap-1.5 uppercase tracking-wider text-[11px]">
                              <KeyRound className="w-4 h-4" />
                              {ordInfo.isTaxi ? 'Code OTP de Fin de Course Taxi' : 'Code OTP Client de Remise'}
                            </span>
                            <p className="text-[11px] text-zinc-300 mt-1">
                              {ord.status === 'livree'
                                ? ordInfo.isTaxi
                                  ? 'Course Taxi confirmée avec succès grâce à ce code OTP.'
                                  : 'Livraison confirmée avec succès grâce à ce code OTP.'
                                : ordInfo.isTaxi
                                ? 'Communiquez ce code à 4 chiffres au chauffeur uniquement lorsque vous êtes arrivé à destination.'
                                : 'Communiquez ce code à 4 chiffres au livreur uniquement lors de la remise effective du colis.'}
                            </p>
                          </div>
                          <span className="font-mono font-black text-lg px-4 py-1.5 bg-white text-[#FF4D00] rounded-xl tracking-widest tabular-nums self-start sm:self-center">
                            {displayOtp}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                        <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                            Itinéraire
                          </span>
                          <span className="font-bold text-zinc-950 mt-0.5 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-[#FF4D00] shrink-0" />
                            {ord.pickup_quartier} → {ord.delivery_quartier}
                          </span>
                        </div>

                        <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                            Tarif &amp; Règlement
                          </span>
                          <span className="font-mono font-extrabold text-zinc-950 mt-0.5 block tabular-nums">
                            {formatFCFA(ord.delivery_fee_fcfa)} ·{' '}
                            <span className="font-sans uppercase text-[11px] text-zinc-600">
                              Espèces
                            </span>
                          </span>
                        </div>

                        <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                            {ordInfo.isTaxi ? 'Chauffeur assigné' : 'Coursier assigné'}
                          </span>
                          {ord.courier_name ? (
                            <div className="font-bold text-emerald-700 mt-0.5 flex items-center justify-between gap-2">
                              <span className="truncate">{ord.courier_name}</span>
                              {ord.courier_phone && (
                                <a
                                  href={`tel:${ord.courier_phone}`}
                                  className="inline-flex items-center gap-1 text-zinc-950 hover:text-[#FF4D00] font-mono text-[11px] shrink-0"
                                >
                                  <Phone className="w-3 h-3" /> Appeler
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="text-zinc-500 font-medium mt-0.5 block">
                              Attribution en cours...
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Scheduled Delivery, Compliance Status & Rejection Reason */}
                      {(!ordInfo.isTaxi && (ord.delivery_mode === 'scheduled' || ord.compliance_status === 'flagged' || ord.compliance_status === 'rejected' || ord.rejection_reason)) && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {ord.delivery_mode === 'scheduled' && ord.scheduled_date && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50 text-[#FF4D00] border border-orange-200 font-bold">
                              <Calendar className="w-3.5 h-3.5" />
                              Programmé : {ord.scheduled_date}
                              {ord.scheduled_start_at && ord.scheduled_end_at
                                ? ` · ${new Date(ord.scheduled_start_at).toISOString().slice(11, 16)}-${new Date(
                                    ord.scheduled_end_at
                                  )
                                    .toISOString()
                                    .slice(11, 16)} UTC+0`
                                : ''}
                            </span>
                          )}
                          {ord.compliance_status === 'flagged' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                              <ShieldAlert className="w-3.5 h-3.5" /> En cours de contrôle conformité
                            </span>
                          )}
                          {ord.compliance_status === 'rejected' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                              <Ban className="w-3.5 h-3.5" /> Refusée : {ord.rejection_reason || 'Non conforme'}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Custom Items + Instructions + Signed Photos */}
                      {!ordInfo.isTaxi && Array.isArray(ord.items) && ord.items.length > 0 && (
                        <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                            <span>Articles déclarés ({ord.items.length})</span>
                            {ord.declared_total_weight_kg && (
                              <span className="font-mono text-zinc-700">{ord.declared_total_weight_kg} kg total</span>
                            )}
                          </div>
                          <div className="space-y-1.5">
                            {ord.items.map((it, idx) => (
                              <div key={it.id || idx} className="flex flex-wrap items-baseline justify-between gap-2 text-zinc-800">
                                <span>
                                  <strong>
                                    {it.quantity}×{' '}
                                    {it.is_custom_item && it.custom_item_name ? it.custom_item_name : it.item_name}
                                  </strong>{' '}
                                  <span className="text-zinc-500">({it.category_label})</span> — {it.description}
                                </span>
                                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                                  {it.weight_kg} kg
                                  {it.length_cm && it.width_cm && it.height_cm
                                    ? ` · ${it.length_cm}×${it.width_cm}×${it.height_cm} cm`
                                    : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                          <OrderPhotosViewer orderId={ord.id} items={ord.items} localPreviewMap={photoPreviewMap} />
                        </div>
                      )}

                      {(ord.pickup_instructions || ord.delivery_instructions) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-zinc-600">
                          {ord.pickup_instructions && (
                            <div className="px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200">
                              <strong className="text-zinc-800">Note ramassage :</strong> {ord.pickup_instructions}
                            </div>
                          )}
                          {ord.delivery_instructions && (
                            <div className="px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200">
                              <strong className="text-zinc-800">Note livraison :</strong> {ord.delivery_instructions}
                            </div>
                          )}
                        </div>
                      )}

                      {['en_attente', 'confirmee'].includes(ord.status) && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={cancellingOrderId === ord.id}
                            onClick={async () => {
                              setCancellingOrderId(ord.id);
                              try {
                                await cancelOrder(ord.id, 'Annulée par le client');
                              } finally {
                                setCancellingOrderId(null);
                              }
                            }}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition disabled:opacity-50"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            {cancellingOrderId === ord.id ? 'Annulation...' : 'Annuler la commande'}
                          </button>
                        </div>
                      )}

                      {/* Expandable Live GPS Route & Courier Tracking Map */}
                      {isMapExpanded && (() => {
                        const liveLoc = ord.courier_id ? liveLocationsByCourierId[ord.courier_id] : undefined;
                        return (
                          <div className="pt-1">
                            <DeliveryLiveMap
                              pickupCommune={ord.pickup_commune}
                              pickupQuartier={ord.pickup_quartier}
                              pickupLat={ord.pickup_lat}
                              pickupLng={ord.pickup_lng}
                              deliveryCommune={ord.delivery_commune}
                              deliveryQuartier={ord.delivery_quartier}
                              deliveryLat={ord.delivery_lat}
                              deliveryLng={ord.delivery_lng}
                              courierLat={liveLoc?.lat ?? ord.courier_lat}
                              courierLng={liveLoc?.lng ?? ord.courier_lng}
                              courierHeading={liveLoc?.heading ?? ord.courier_heading}
                              courierSpeedKmh={liveLoc?.speed_kmh ?? ord.courier_speed_kmh}
                              courierUpdatedAt={liveLoc?.recorded_at ?? ord.courier_location_updated_at}
                              courierName={ord.courier_name}
                              heightClass="h-56"
                            />
                          </div>
                        );
                      })()}

                      {/* Step history summary */}
                      {ord.status_history && ord.status_history.length > 0 && (
                        <div className="pt-3 border-t border-zinc-100 flex flex-wrap gap-2">
                          {ord.status_history.map((h, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-[11px] font-medium text-zinc-700"
                            >
                              <Clock className="w-3 h-3 text-[#FF4D00]" />
                              {getOrderStatusLabel(h.status, ordInfo.serviceType)} ·{' '}
                              <span className="font-mono tabular-nums text-zinc-500">
                                {new Date(h.changed_at).toLocaleTimeString('fr-FR', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </motion.div>
          );
        })()}

        {/* TAB 3: MES ADRESSES ENREGISTRÉES */}
        {activeTab === 'addresses' && (
          <motion.div
            key="client-addresses"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-4"
          >
            <div className="rounded-3xl bg-zinc-950 border border-zinc-800/90 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
                  Carnet Bamako
                </span>
                <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight mt-0.5">
                  Mes Adresses Fréquentes ({savedAddresses.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsAddingAddress(true)}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold shadow-md shadow-orange-950/40 transition active:scale-[0.98]"
              >
                <Plus className="w-4 h-4" /> Ajouter une adresse
              </button>
            </div>

            {isAddingAddress && (
              <form
                onSubmit={handleSaveAddress}
                className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-extrabold text-zinc-950">Nouvelle adresse favorite</h3>
                    {isValidCoordinatePair(newAddrLat, newAddrLng) && (
                      <span className="text-[11px] font-mono font-bold text-emerald-700">
                        · GPS {newAddrLat!.toFixed(4)}, {newAddrLng!.toFixed(4)}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setLocationPickerTarget('saved_address')}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold transition"
                  >
                    <MapIcon className="w-3.5 h-3.5 text-[#FF4D00]" /> Calibrer par carte GPS
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    type="text"
                    required
                    placeholder="Titre (ex: Boutique Marché, Domicile)"
                    value={newAddrTitle}
                    onChange={(e) => setNewAddrTitle(e.target.value)}
                    className="min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                  <select
                    value={newAddrCommune}
                    onChange={(e) => setNewAddrCommune(e.target.value)}
                    className="min-h-[44px] px-3 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm font-medium outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  >
                    {BAMAKO_COMMUNES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Quartier (ex: Hamdallaye ACI 2000)"
                    value={newAddrQuartier}
                    onChange={(e) => setNewAddrQuartier(e.target.value)}
                    className="min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                  <input
                    type="text"
                    placeholder="Détails / Repère (ex: Face Pharmacie)"
                    value={newAddrDetails}
                    onChange={(e) => setNewAddrDetails(e.target.value)}
                    className="min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsAddingAddress(false)}
                    className="min-h-[44px] px-4 py-2 text-xs font-bold text-zinc-600 hover:text-zinc-950 rounded-xl hover:bg-zinc-100 transition"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 py-2 bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold rounded-xl transition"
                  >
                    Enregistrer
                  </button>
                </div>
              </form>
            )}

            {savedAddresses.length === 0 ? (
              <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-8 text-center space-y-2.5 shadow-xl">
                <MapPin className="w-10 h-10 text-[#FF4D00] mx-auto" />
                <p className="text-sm font-bold text-zinc-900">
                  Aucune adresse enregistrée pour le moment
                </p>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  Enregistrez vos boutiques, bureaux ou domiciles pour commander en deux secondes.
                </p>
                <button
                  type="button"
                  onClick={() => setIsAddingAddress(true)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold transition mt-2"
                >
                  <Plus className="w-3.5 h-3.5 text-[#FF4D00]" /> Enregistrer votre première adresse
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {savedAddresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 flex flex-col justify-between gap-4 shadow-xl"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-sm font-extrabold text-zinc-950 truncate">{addr.title}</h4>
                        <p className="text-xs font-semibold text-[#FF4D00] mt-0.5">
                          {addr.commune} · {addr.quartier}
                        </p>
                        {addr.address_details && (
                          <p className="text-xs text-zinc-600 mt-1">{addr.address_details}</p>
                        )}
                        <p className="text-xs text-zinc-500 font-mono mt-1">{addr.contact_phone}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteSavedAddress(addr.id)}
                        aria-label={`Supprimer ${addr.title}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-rose-600 hover:bg-rose-50 transition shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-zinc-100">
                      <button
                        type="button"
                        onClick={() => {
                          handleApplySavedAddressToPickup(addr.id);
                          setActiveTab('create');
                        }}
                        className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-[11px] font-bold transition"
                      >
                        Utiliser au départ
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleApplySavedAddressToDelivery(addr.id);
                          setActiveTab('create');
                        }}
                        className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-[11px] font-bold border border-zinc-200 transition"
                      >
                        Utiliser à l&apos;arrivée
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}

        {/* TAB 4: MON PROFIL */}
        {activeTab === 'profile' && (
          <motion.div
            key="client-profile"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
          >
            <div className="lg:col-span-7 bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-6 sm:p-7 space-y-5 shadow-xl">
              <div className="border-b border-zinc-200 pb-4">
                <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
                  Identité &amp; Contact
                </span>
                <h2 className="text-lg font-extrabold text-zinc-950 mt-0.5">
                  Informations de Mon Compte Client
                </h2>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-zinc-700 block mb-1.5">Nom et Prénom</label>
                  <input
                    type="text"
                    value={currentUser?.full_name || ''}
                    onChange={(e) => updateCurrentUser({ full_name: e.target.value })}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm outline-hidden focus:bg-white focus:border-[#FF4D00]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-zinc-700 block mb-1.5">
                    Numéro de Téléphone
                  </label>
                  <input
                    type="tel"
                    value={currentUser?.phone || ''}
                    onChange={(e) => updateCurrentUser({ phone: e.target.value })}
                    placeholder="+223 70 00 00 00"
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-50 border border-zinc-300 rounded-xl text-zinc-950 text-sm outline-hidden focus:bg-white focus:border-[#FF4D00] font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-zinc-700 block mb-1.5">Adresse Email</label>
                  <input
                    type="email"
                    disabled
                    value={currentUser?.email || ''}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-zinc-100 border border-zinc-200 rounded-xl text-zinc-500 text-sm font-mono cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-3xl bg-zinc-950 text-white border border-zinc-800 p-6 space-y-4 shadow-xl">
              <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF4D00]">
                Activité Réelle
              </span>
              <h3 className="text-base font-extrabold text-white">Récapitulatif de votre compte</h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4">
                  <span className="text-[11px] text-zinc-400 block">Expéditions</span>
                  <span className="text-2xl font-black font-mono tabular-nums text-white mt-1 block">
                    {clientOrders.length}
                  </span>
                </div>
                <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-4">
                  <span className="text-[11px] text-zinc-400 block">Adresses favorites</span>
                  <span className="text-2xl font-black font-mono tabular-nums text-[#FF4D00] mt-1 block">
                    {savedAddresses.length}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Receipt Modal */}
      <ReceiptModal
        order={selectedOrderForReceipt}
        isOpen={!!selectedOrderForReceipt}
        onClose={() => setSelectedOrderForReceipt(null)}
      />

      {/* Interactive Bamako Map Location Picker */}
      <BamakoLocationPickerModal
        isOpen={locationPickerTarget !== null}
        onClose={() => setLocationPickerTarget(null)}
        title={
          locationPickerTarget === 'pickup'
            ? 'Sélectionner le Point de Ramassage sur la Carte'
            : locationPickerTarget === 'delivery'
            ? 'Sélectionner le Point de Livraison sur la Carte'
            : 'Calibrer votre Adresse Fréquente sur la Carte'
        }
        initialLat={
          locationPickerTarget === 'pickup'
            ? pickupLat
            : locationPickerTarget === 'delivery'
            ? deliveryLat
            : newAddrLat
        }
        initialLng={
          locationPickerTarget === 'pickup'
            ? pickupLng
            : locationPickerTarget === 'delivery'
            ? deliveryLng
            : newAddrLng
        }
        onConfirm={handleLocationPicked}
      />
    </div>
  );
};
