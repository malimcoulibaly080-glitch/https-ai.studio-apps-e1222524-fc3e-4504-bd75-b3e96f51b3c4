import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { apiFetch } from '../../lib/apiClient';
import { getOrderStatusLabel, parseOrderServiceInfo, ORDER_STATUS_COLORS, ORDER_STATUS_STEPS } from '../../lib/tracking';
import { DeliveryLiveMap } from '../maps/DeliveryLiveMap';
import { Search, X, PackageCheck, MapPin, CheckCircle2, Clock, ShieldCheck, AlertCircle, Lock } from 'lucide-react';

interface PublicTrackingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTrackingCode?: string;
}

export const PublicTrackingModal: React.FC<PublicTrackingModalProps> = ({
  isOpen,
  onClose,
  initialTrackingCode = '',
}) => {
  const { getAuthToken } = useAuth();
  const { orders, liveLocationsByCourierId } = useData();
  const [trackingInput, setTrackingInput] = useState(initialTrackingCode);
  const [searchedOrder, setSearchedOrder] = useState<typeof orders[0] | null>(null);
  const [liveGpsRestricted, setLiveGpsRestricted] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const [isSearching, setIsSearching] = useState(false);

  if (!isOpen) return null;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingInput.trim()) return;

    const query = trackingInput.trim().toUpperCase();
    const localMatch = orders.find((o) => o.tracking_number.toUpperCase() === query);
    if (localMatch) {
      setSearchedOrder(localMatch);
      setLiveGpsRestricted(false);
      setHasSearched(true);
      return;
    }

    setIsSearching(true);
    try {
      const token = await getAuthToken();
      const res = await apiFetch(`/api/tracking/${encodeURIComponent(query)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      const data = await res.json();
      if (data && data.found) {
        setLiveGpsRestricted(Boolean(data.liveGpsRestricted));
        setSearchedOrder({
          id: 'public-' + query,
          tracking_number: data.trackingNumber,
          client_name: '',
          client_phone: '',
          pickup_commune: data.pickup_commune,
          pickup_quartier: data.pickup_quartier,
          pickup_address: '',
          pickup_contact_name: '',
          pickup_contact_phone: '',
          pickup_lat: data.pickup_lat,
          pickup_lng: data.pickup_lng,
          delivery_commune: data.delivery_commune,
          delivery_quartier: data.delivery_quartier,
          delivery_address: '',
          delivery_contact_name: '',
          delivery_contact_phone: '',
          delivery_lat: data.delivery_lat,
          delivery_lng: data.delivery_lng,
          courier_id: data.courier_id,
          courier_name: data.courier_name,
          courier_lat: data.courier_lat,
          courier_lng: data.courier_lng,
          courier_heading: data.courier_heading,
          courier_speed_kmh: data.courier_speed_kmh,
          courier_location_updated_at: data.courier_location_updated_at,
          estimated_distance_km: data.estimated_distance_km,
          estimated_duration_min: data.estimated_duration_min,
          parcel_description: data.parcel_description || '',
          service_type: data.service_type,
          passenger_count: data.passenger_count,
          ride_vehicle_preference: data.ride_vehicle_preference,
          delivery_fee_fcfa: 0,
          status: data.status,
          status_history: data.status_history || [],
          created_at: data.status_history?.[0]?.changed_at || data.checkedAt,
          payment_status: 'en_attente',
          payment_method: 'especes',
        });
      } else {
        setLiveGpsRestricted(false);
        setSearchedOrder(null);
      }
    } catch {
      setLiveGpsRestricted(false);
      setSearchedOrder(null);
    } finally {
      setIsSearching(false);
      setHasSearched(true);
    }
  };

  const liveCourierLoc =
    searchedOrder?.courier_id ? liveLocationsByCourierId[searchedOrder.courier_id] : undefined;
  const effectiveCourierLat = liveCourierLoc?.lat ?? searchedOrder?.courier_lat;
  const effectiveCourierLng = liveCourierLoc?.lng ?? searchedOrder?.courier_lng;
  const effectiveHeading = liveCourierLoc?.heading ?? searchedOrder?.courier_heading;
  const effectiveSpeedKmh = liveCourierLoc?.speed_kmh ?? searchedOrder?.courier_speed_kmh;
  const effectiveUpdatedAt = liveCourierLoc?.recorded_at ?? searchedOrder?.courier_location_updated_at;
  const orderInfo = searchedOrder ? parseOrderServiceInfo(searchedOrder) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-slate-100">
        {/* Top Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-orange-500" />
            <span className="text-sm font-semibold text-slate-200">
              {orderInfo?.isTaxi ? 'Suivi Course Taxi en Direct' : 'Suivi Public de Colis en Direct'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le suivi public"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Search Form */}
          <form onSubmit={handleSearch} className="space-y-2">
            <label className="text-xs font-medium text-slate-400">
              Entrez votre numéro de suivi (ex : BKO-2026-XXXX)
            </label>
            <div className="relative flex items-center">
              <Search className="w-5 h-5 absolute left-3 text-slate-400" />
              <input
                type="text"
                value={trackingInput}
                onChange={(e) => setTrackingInput(e.target.value)}
                placeholder="BKO-2026-..."
                className="w-full pl-10 pr-28 py-3 bg-slate-950 border border-slate-700 rounded-xl text-white placeholder-slate-500 focus:outline-hidden focus:border-orange-500 font-mono uppercase text-sm tracking-wide"
                autoFocus
              />
              <button
                type="submit"
                disabled={isSearching}
                className="absolute right-1.5 px-4 py-2 bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-xs transition"
              >
                {isSearching ? 'Recherche...' : 'Rechercher'}
              </button>
            </div>
          </form>

          {/* Result view */}
          {hasSearched && searchedOrder && (
            <div className="bg-slate-950/80 rounded-xl p-5 border border-slate-800 space-y-5 animate-in fade-in duration-200">
              {/* Header result */}
              <div className="flex items-start justify-between border-b border-slate-800 pb-4">
                <div>
                  <span className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                    {orderInfo?.isTaxi ? 'Course Taxi' : 'Numéro de Commande'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-mono font-bold text-orange-400">
                      {searchedOrder.tracking_number}
                    </h3>
                    {orderInfo?.isTaxi && (
                      <span className="px-2 py-0.5 rounded-md bg-orange-500/15 border border-orange-500/30 text-orange-300 text-[11px] font-semibold">
                        Taxi · {orderInfo.passengerCount} pass. · {orderInfo.vehicleLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Créée le {new Date(searchedOrder.created_at).toLocaleDateString('fr-FR')}
                  </p>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                      ORDER_STATUS_COLORS[searchedOrder.status]?.bg || 'bg-slate-800'
                    } ${ORDER_STATUS_COLORS[searchedOrder.status]?.text || 'text-slate-200'} ${
                      ORDER_STATUS_COLORS[searchedOrder.status]?.border || 'border-slate-700'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        ORDER_STATUS_COLORS[searchedOrder.status]?.dot || 'bg-slate-400'
                      }`}
                    />
                    {getOrderStatusLabel(searchedOrder.status, orderInfo?.serviceType)}
                  </span>
                </div>
              </div>

              {/* Progress Stepper */}
              <div className="py-2">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-3">
                  {orderInfo?.isTaxi ? 'Progression de la course Taxi' : "Progression de l'acheminement"}
                </span>
                <div className="grid grid-cols-6 gap-1 relative">
                  {ORDER_STATUS_STEPS.map((step, idx) => {
                    const currentIdx = ORDER_STATUS_STEPS.indexOf(searchedOrder.status);
                    const isPassed = currentIdx >= idx;
                    const isCurrent = currentIdx === idx;

                    return (
                      <div key={step} className="flex flex-col items-center text-center">
                        <div
                          className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                            isCurrent
                              ? 'bg-orange-500 text-white ring-4 ring-orange-500/20'
                              : isPassed
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-800 text-slate-500'
                          }`}
                        >
                          {isPassed ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                        </div>
                        <span className="text-[9px] mt-1.5 text-slate-400 font-medium leading-tight line-clamp-2">
                          {getOrderStatusLabel(step, orderInfo?.serviceType)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Route Summary */}
              <div className="grid grid-cols-2 gap-3 text-xs pt-2">
                <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                  <span className="text-slate-400 flex items-center gap-1 font-medium mb-1">
                    <MapPin className="w-3.5 h-3.5 text-orange-400" />{' '}
                    {orderInfo?.isTaxi ? 'Prise en charge' : 'Ramassage'}
                  </span>
                  <p className="font-semibold text-slate-200">{searchedOrder.pickup_commune}</p>
                  <p className="text-slate-400">{searchedOrder.pickup_quartier}</p>
                </div>
                <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                  <span className="text-slate-400 flex items-center gap-1 font-medium mb-1">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400" /> Destination
                  </span>
                  <p className="font-semibold text-slate-200">{searchedOrder.delivery_commune}</p>
                  <p className="text-slate-400">{searchedOrder.delivery_quartier}</p>
                </div>
              </div>

              {/* Interactive Live Delivery Map */}
              <DeliveryLiveMap
                pickupCommune={searchedOrder.pickup_commune}
                pickupQuartier={searchedOrder.pickup_quartier}
                pickupLat={searchedOrder.pickup_lat}
                pickupLng={searchedOrder.pickup_lng}
                deliveryCommune={searchedOrder.delivery_commune}
                deliveryQuartier={searchedOrder.delivery_quartier}
                deliveryLat={searchedOrder.delivery_lat}
                deliveryLng={searchedOrder.delivery_lng}
                courierLat={effectiveCourierLat}
                courierLng={effectiveCourierLng}
                courierHeading={effectiveHeading}
                courierSpeedKmh={effectiveSpeedKmh}
                courierUpdatedAt={effectiveUpdatedAt}
                courierName={searchedOrder.courier_name}
                heightClass="h-52"
              />

              {liveGpsRestricted &&
                ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(searchedOrder.status) && (
                  <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 text-[11px] text-slate-300 flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                    <span>
                      La position GPS exacte du livreur est protégée. Connectez-vous en tant que client expéditeur pour voir son déplacement en direct.
                    </span>
                  </div>
                )}

              {/* Status History Timeline */}
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Historique des étapes horodatées
                </span>
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {searchedOrder.status_history.map((hist, idx) => (
                    <div key={idx} className="flex items-start gap-2.5 text-xs text-slate-300">
                      <Clock className="w-3.5 h-3.5 text-orange-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-medium text-slate-200">
                          {getOrderStatusLabel(hist.status, orderInfo?.serviceType)}
                        </span>
                        <span className="text-slate-500 text-[10px] ml-2">
                          {new Date(hist.changed_at).toLocaleString('fr-FR')}
                        </span>
                        {hist.note && <p className="text-slate-400 text-[11px] mt-0.5">{hist.note}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Confidentiality notice */}
              <div className="text-[10px] text-slate-500 flex items-center gap-1.5 pt-2">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                Données privées protégées : Seules les étapes publiques de livraison sont affichées.
              </div>
            </div>
          )}

          {hasSearched && !searchedOrder && (
            <div className="text-center py-8 bg-slate-950/50 rounded-xl border border-slate-800/80 p-6 space-y-2">
              <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
              <h4 className="text-sm font-semibold text-slate-200">Aucun colis trouvé avec ce numéro</h4>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Vérifiez le numéro saisi (format attendu : BKO-{new Date().getFullYear()}-XXXX) ou contactez le service client BKO-Livraison.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
