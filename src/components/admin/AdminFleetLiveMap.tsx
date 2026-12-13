import React, { useMemo, useState } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  Pin,
  useAdvancedMarkerRef,
} from '@vis.gl/react-google-maps';
import { useMaps } from '../../context/MapsContext';
import {
  BAMAKO_CAMERA_BOUNDS,
  BAMAKO_CENTER,
  isValidCoordinatePair,
} from '../../lib/geolocation';
import { getOrderStatusLabel, parseOrderServiceInfo } from '../../lib/tracking';
import type { CourierLiveLocation, CourierProfile, Order } from '../../types';
import {
  Bike,
  Gauge,
  MapPin,
  Navigation,
  Phone,
  Radio,
  RefreshCw,
  Search,
  Smartphone,
} from 'lucide-react';

interface AdminFleetLiveMapProps {
  couriers: CourierProfile[];
  orders: Order[];
  liveLocationsByCourierId: Record<string, CourierLiveLocation>;
  onRefresh: () => Promise<void> | void;
}

interface FleetEntry {
  courier: CourierProfile;
  lat: number | null;
  lng: number | null;
  heading?: number;
  speedKmh?: number;
  isBackground?: boolean;
  recordedAt?: string;
  isOnline: boolean;
  activeOrder?: Order;
}

const FleetCourierMarker: React.FC<{
  entry: FleetEntry;
  selected: boolean;
  onSelect: () => void;
}> = ({ entry, selected, onSelect }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  if (entry.lat === null || entry.lng === null) return null;

  const heading = entry.heading ?? 0;
  const activeColor = entry.activeOrder
    ? '#FF4D00'
    : entry.isOnline
    ? '#10b981'
    : '#71717a';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: entry.lat, lng: entry.lng }}
        title={entry.courier.full_name}
        zIndex={selected ? 200 : entry.activeOrder ? 120 : 80}
        onClick={onSelect}
      >
        <div
          className={`relative flex items-center justify-center w-9 h-9 rounded-full bg-zinc-950 border-2 shadow-lg transition-transform ${
            selected ? 'scale-125 ring-4 ring-[#FF4D00]/30' : ''
          }`}
          style={{
            borderColor: activeColor,
            transform: `rotate(${Math.round(heading)}deg)`,
          }}
        >
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4"
            style={{ color: activeColor }}
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M12 2L19 20L12 16L5 20L12 2Z" />
          </svg>
        </div>
      </AdvancedMarker>

      {selected && marker && (
        <InfoWindow anchor={marker} pixelOffset={[0, -6]} onCloseClick={onSelect}>
          <div className="text-slate-900 px-1.5 py-0.5 text-xs space-y-1 max-w-[230px]">
            <p className="font-extrabold text-slate-950">{entry.courier.full_name}</p>
            <p className="text-[11px] font-mono text-slate-600">
              {entry.courier.vehicle_type.toUpperCase()} · {entry.courier.vehicle_plate}
            </p>
            <p className="text-[11px] text-slate-700">
              {entry.activeOrder
                ? `${parseOrderServiceInfo(entry.activeOrder).isTaxi ? 'Taxi' : 'Course'} ${entry.activeOrder.tracking_number} (${getOrderStatusLabel(entry.activeOrder.status, parseOrderServiceInfo(entry.activeOrder).serviceType)})`
                : entry.isOnline
                ? 'Disponible en ligne'
                : 'Hors ligne'}
            </p>
            {typeof entry.speedKmh === 'number' && (
              <p className="text-[11px] font-mono text-slate-600">
                Vitesse : {Math.round(entry.speedKmh)} km/h
              </p>
            )}
            {entry.recordedAt && (
              <p className="text-[10px] font-mono text-slate-500">
                MAJ : {new Date(entry.recordedAt).toLocaleTimeString('fr-FR')}
              </p>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const AdminFleetLiveMap: React.FC<AdminFleetLiveMapProps> = ({
  couriers,
  orders,
  liveLocationsByCourierId,
  onRefresh,
}) => {
  const { isMapsConfigured, mapId } = useMaps();
  const [filterMode, setFilterMode] = useState<'all' | 'online' | 'delivering'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCourierId, setSelectedCourierId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const activeOrdersByCourierId = useMemo(() => {
    const map: Record<string, Order> = {};
    for (const o of orders) {
      if (
        o.courier_id &&
        ['livreur_affecte', 'recuperation_effectuee', 'en_livraison'].includes(o.status)
      ) {
        map[o.courier_id] = o;
      }
    }
    return map;
  }, [orders]);

  const fleetEntries = useMemo<FleetEntry[]>(() => {
    return couriers
      .filter((c) => c.status === 'approuve')
      .map((c) => {
        const live = liveLocationsByCourierId[c.id];
        const lat = isValidCoordinatePair(live?.lat, live?.lng)
          ? Number(live.lat)
          : isValidCoordinatePair(c.current_lat, c.current_lng)
          ? Number(c.current_lat)
          : null;
        const lng = isValidCoordinatePair(live?.lat, live?.lng)
          ? Number(live.lng)
          : isValidCoordinatePair(c.current_lat, c.current_lng)
          ? Number(c.current_lng)
          : null;

        return {
          courier: c,
          lat,
          lng,
          heading: live?.heading ?? c.current_heading,
          speedKmh: live?.speed_kmh ?? c.current_speed_kmh,
          isBackground: live?.is_background,
          recordedAt: live?.recorded_at ?? c.last_location_at,
          isOnline: c.is_online !== false,
          activeOrder: activeOrdersByCourierId[c.id],
        };
      });
  }, [couriers, liveLocationsByCourierId, activeOrdersByCourierId]);

  const filteredFleet = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fleetEntries.filter((e) => {
      if (filterMode === 'online' && !e.isOnline) return false;
      if (filterMode === 'delivering' && !e.activeOrder) return false;
      if (!q) return true;
      return (
        e.courier.full_name.toLowerCase().includes(q) ||
        e.courier.phone.toLowerCase().includes(q) ||
        e.courier.vehicle_plate.toLowerCase().includes(q) ||
        e.courier.commune.toLowerCase().includes(q) ||
        (e.activeOrder?.tracking_number || '').toLowerCase().includes(q)
      );
    });
  }, [fleetEntries, filterMode, searchQuery]);

  const locatedEntries = filteredFleet.filter((e) => e.lat !== null && e.lng !== null);
  const selectedEntry =
    filteredFleet.find((e) => e.courier.id === selectedCourierId) || null;

  const mapCenter =
    selectedEntry && selectedEntry.lat !== null && selectedEntry.lng !== null
      ? { lat: selectedEntry.lat, lng: selectedEntry.lng }
      : locatedEntries[0] && locatedEntries[0].lat !== null && locatedEntries[0].lng !== null
      ? { lat: locatedEntries[0].lat, lng: locatedEntries[0].lng }
      : BAMAKO_CENTER;

  const onlineCount = fleetEntries.filter((e) => e.isOnline).length;
  const deliveringCount = fleetEntries.filter((e) => Boolean(e.activeOrder)).length;
  const gpsLiveCount = fleetEntries.filter((e) => e.lat !== null && e.lng !== null).length;

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.resolve(onRefresh());
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xl">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-emerald-400">
            <Radio className="w-3.5 h-3.5 animate-pulse" />
            Supervision GPS Flotte en Temps Réel
          </div>
          <h2 className="text-base sm:text-lg font-extrabold text-white">
            Carte Live des Livreurs &amp; Missions à Bamako
          </h2>
          <p className="text-xs text-zinc-400">
            Positions synchronisées via Supabase Realtime avec direction, vitesse et course active.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              filterMode === 'all'
                ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
            }`}
          >
            Tous ({fleetEntries.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('online')}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              filterMode === 'online'
                ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
            }`}
          >
            En ligne ({onlineCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('delivering')}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
              filterMode === 'delivering'
                ? 'bg-[#FF4D00] text-white border-[#FF4D00]'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:text-white'
            }`}
          >
            En livraison ({deliveringCount})
          </button>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-200 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF4D00] ${isRefreshing ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
          <span className="text-[11px] text-zinc-400 block">Livreurs approuvés</span>
          <span className="text-2xl font-black font-mono tabular-nums text-white mt-0.5 block">
            {fleetEntries.length}
          </span>
        </div>
        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
          <span className="text-[11px] text-zinc-400 block">Connectés en ligne</span>
          <span className="text-2xl font-black font-mono tabular-nums text-emerald-400 mt-0.5 block">
            {onlineCount}
          </span>
        </div>
        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
          <span className="text-[11px] text-zinc-400 block">Missions actives</span>
          <span className="text-2xl font-black font-mono tabular-nums text-[#FF4D00] mt-0.5 block">
            {deliveringCount}
          </span>
        </div>
        <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4">
          <span className="text-[11px] text-zinc-400 block">Positions GPS reçues</span>
          <span className="text-2xl font-black font-mono tabular-nums text-sky-400 mt-0.5 block">
            {gpsLiveCount}
          </span>
        </div>
      </div>

      {/* Split Live Map + Fleet Roster */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 bg-zinc-950 border border-zinc-800 rounded-3xl overflow-hidden shadow-2xl">
          {isMapsConfigured ? (
            <div className="w-full h-[460px] relative">
              <GoogleMap
                mapId={mapId}
                center={mapCenter}
                defaultZoom={12}
                gestureHandling="greedy"
                restriction={{ latLngBounds: BAMAKO_CAMERA_BOUNDS, strictBounds: false }}
                streetViewControl={false}
                mapTypeControl={false}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                style={{ width: '100%', height: '100%' }}
              >
                {locatedEntries.map((entry) => (
                  <FleetCourierMarker
                    key={entry.courier.id}
                    entry={entry}
                    selected={selectedCourierId === entry.courier.id}
                    onSelect={() =>
                      setSelectedCourierId((prev) =>
                        prev === entry.courier.id ? null : entry.courier.id
                      )
                    }
                  />
                ))}

                {selectedEntry?.activeOrder &&
                  isValidCoordinatePair(
                    selectedEntry.activeOrder.delivery_lat,
                    selectedEntry.activeOrder.delivery_lng
                  ) && (
                    <AdvancedMarker
                      position={{
                        lat: Number(selectedEntry.activeOrder.delivery_lat),
                        lng: Number(selectedEntry.activeOrder.delivery_lng),
                      }}
                      title={`Destination ${selectedEntry.activeOrder.tracking_number}`}
                    >
                      <Pin
                        background="#10b981"
                        borderColor="#065f46"
                        glyphColor="#ffffff"
                        glyphText="B"
                      />
                    </AdvancedMarker>
                  )}
              </GoogleMap>
            </div>
          ) : (
            <div className="p-6 text-center space-y-2 h-[300px] flex flex-col items-center justify-center">
              <MapPin className="w-8 h-8 text-[#FF4D00]" />
              <p className="text-sm font-bold text-white">
                Carte Google Maps en attente de clé navigateur
              </p>
              <p className="text-xs text-zinc-400 max-w-md">
                Les coordonnées GPS temps réel reçues des livreurs restent consultables dans le panneau de droite.
              </p>
            </div>
          )}
        </div>

        {/* Fleet Telemetry Roster */}
        <div className="xl:col-span-5 bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-4 sm:p-5 space-y-3 shadow-xl">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer par nom, plaque, commune, BKO-..."
              className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl text-xs text-zinc-950 outline-hidden focus:bg-white focus:border-[#FF4D00]"
            />
          </div>

          <div className="space-y-2.5 max-h-[400px] overflow-y-auto pr-1">
            {filteredFleet.length === 0 ? (
              <p className="text-xs text-zinc-500 text-center py-8">
                Aucun livreur ne correspond au filtre actuel.
              </p>
            ) : (
              filteredFleet.map((entry) => {
                const isSelected = selectedCourierId === entry.courier.id;
                const hasCoords = entry.lat !== null && entry.lng !== null;
                return (
                  <button
                    key={entry.courier.id}
                    type="button"
                    onClick={() =>
                      setSelectedCourierId((prev) =>
                        prev === entry.courier.id ? null : entry.courier.id
                      )
                    }
                    className={`w-full text-left p-3.5 rounded-2xl border transition space-y-1.5 ${
                      isSelected
                        ? 'bg-zinc-950 text-white border-[#FF4D00]'
                        : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-950 border-zinc-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Bike
                            className={`w-3.5 h-3.5 shrink-0 ${
                              entry.activeOrder
                                ? 'text-[#FF4D00]'
                                : entry.isOnline
                                ? 'text-emerald-500'
                                : 'text-zinc-400'
                            }`}
                          />
                          <span className="font-extrabold text-xs truncate">
                            {entry.courier.full_name}
                          </span>
                        </div>
                        <p
                          className={`text-[11px] font-mono mt-0.5 ${
                            isSelected ? 'text-zinc-400' : 'text-zinc-500'
                          }`}
                        >
                          {entry.courier.vehicle_type.toUpperCase()} · {entry.courier.vehicle_plate} · {entry.courier.commune}
                        </p>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                          entry.activeOrder
                            ? 'bg-[#FF4D00] text-white'
                            : entry.isOnline
                            ? 'bg-emerald-500/15 text-emerald-600'
                            : 'bg-zinc-200 text-zinc-600'
                        }`}
                      >
                        {entry.activeOrder
                          ? entry.activeOrder.tracking_number
                          : entry.isOnline
                          ? 'En ligne'
                          : 'Hors ligne'}
                      </span>
                    </div>

                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono ${
                        isSelected ? 'text-zinc-300' : 'text-zinc-600'
                      }`}
                    >
                      {hasCoords ? (
                        <span className="inline-flex items-center gap-1">
                          <Navigation className="w-3 h-3 text-[#FF4D00]" />
                          {entry.lat!.toFixed(4)}, {entry.lng!.toFixed(4)}
                        </span>
                      ) : (
                        <span>Signal GPS non reçu</span>
                      )}

                      <div className="flex items-center gap-2">
                        {typeof entry.speedKmh === 'number' && (
                          <span className="inline-flex items-center gap-0.5">
                            <Gauge className="w-3 h-3 text-sky-500" />
                            {Math.round(entry.speedKmh)} km/h
                          </span>
                        )}
                        {entry.isBackground && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-500 font-bold">
                            <Smartphone className="w-3 h-3" /> BG
                          </span>
                        )}
                        {entry.recordedAt && (
                          <span>
                            {new Date(entry.recordedAt).toLocaleTimeString('fr-FR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                    </div>

                    {entry.courier.phone && (
                      <div className="pt-1 flex items-center justify-between text-[11px]">
                        <span className="inline-flex items-center gap-1 opacity-80">
                          <Phone className="w-3 h-3" /> {entry.courier.phone}
                        </span>
                        {entry.activeOrder && (
                          <span className="font-semibold text-[#FF4D00]">
                            {entry.activeOrder.pickup_quartier} → {entry.activeOrder.delivery_quartier}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
