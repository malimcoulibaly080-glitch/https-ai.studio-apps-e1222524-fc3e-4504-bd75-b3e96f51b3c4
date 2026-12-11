import React, { useEffect, useState } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { useMaps } from '../../context/MapsContext';
import {
  BAMAKO_CENTER,
  BAMAKO_CAMERA_BOUNDS,
  GeoPoint,
  Coordinates,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsNavigationUrl,
  calculateHaversineEtaMinutes,
  getCoordinatesForZone,
  haversineDistanceKm,
  isValidCoordinatePair,
} from '../../lib/geolocation';
import { MapPin, Navigation, ExternalLink, Bike } from 'lucide-react';

interface DeliveryLiveMapProps {
  pickupCommune: string;
  pickupQuartier?: string;
  pickupLat?: number;
  pickupLng?: number;
  deliveryCommune: string;
  deliveryQuartier?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  courierLat?: number;
  courierLng?: number;
  courierName?: string;
  heightClass?: string;
  showNavigationButtons?: boolean;
}

const MarkerWithInfo: React.FC<{
  position: Coordinates;
  background: string;
  borderColor: string;
  glyphColor: string;
  glyphText: string;
  title: string;
  subtitle?: string;
}> = ({ position, background, borderColor, glyphColor, glyphText, title, subtitle }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [open, setOpen] = useState(false);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={title}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Pin
          background={background}
          borderColor={borderColor}
          glyphColor={glyphColor}
          glyphText={glyphText}
        />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} pixelOffset={[0, -4]} onCloseClick={() => setOpen(false)}>
          <div className="text-slate-900 px-1 py-0.5 text-xs">
            <p className="font-bold">{title}</p>
            {subtitle && <p className="text-[11px] text-slate-600">{subtitle}</p>}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

const RouteOverlay: React.FC<{
  origin: GeoPoint;
  destination: GeoPoint;
  courier?: GeoPoint | null;
  onRouteComputed?: (distanceKm: number, durationMin: number) => void;
}> = ({ origin, destination, courier, onRouteComputed }) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const mapsLib = useMapsLibrary('maps');
  const routesLib = useMapsLibrary('routes');
  const { reportQuotaExceeded } = useMaps();

  useEffect(() => {
    if (!map || !coreLib) return;

    const bounds = new coreLib.LatLngBounds();
    bounds.extend(origin);
    bounds.extend(destination);
    if (courier) bounds.extend(courier);
    map.fitBounds(bounds, 48);

    if (!routesLib) return;

    let polylines: google.maps.Polyline[] = [];
    let active = true;

    const routeOrigin = courier || origin;

    const computeWithMode = async () => {
      let response = await routesLib.Route.computeRoutes({
        origin: routeOrigin,
        destination,
        travelMode: 'TWO_WHEELER',
        fields: ['distanceMeters', 'durationMillis', 'path', 'viewport'],
        ...(courier ? { intermediates: [{ location: origin }] } : {}),
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
        language: 'fr',
        region: 'ML',
      }).catch(() => null);

      if (!response?.routes?.length) {
        response = await routesLib.Route.computeRoutes({
          origin: routeOrigin,
          destination,
          travelMode: 'DRIVING',
          fields: ['distanceMeters', 'durationMillis', 'path', 'viewport'],
          ...(courier ? { intermediates: [{ location: origin }] } : {}),
          internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
          language: 'fr',
          region: 'ML',
        });
      }

      if (!active) return;

      const route = response?.routes?.[0];
      if (route) {
        polylines = route.createPolylines({
          polylineOptions: {
            strokeColor: '#f97316',
            strokeOpacity: 0.92,
            strokeWeight: 4,
          },
        });
        polylines.forEach((p) => p.setMap(map));

        if (onRouteComputed) {
          const meters = Number(route.distanceMeters || 0);
          const durationMs = Number(route.durationMillis || 0);
          if (meters > 0) {
            onRouteComputed(
              Math.round((meters / 1000) * 10) / 10,
              durationMs > 0
                ? Math.max(5, Math.round(durationMs / 60000))
                : calculateHaversineEtaMinutes(meters / 1000)
            );
          }
        }
      }
    };

    computeWithMode().catch((err: unknown) => {
      const msg = String((err as any)?.message || err || '');
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
        reportQuotaExceeded();
      }
      if (!active || !mapsLib) return;
      const fallbackPoly = new mapsLib.Polyline({
        path: courier ? [courier, origin, destination] : [origin, destination],
        geodesic: true,
        strokeColor: '#38bdf8',
        strokeOpacity: 0.8,
        strokeWeight: 3,
        map,
      });
      polylines = [fallbackPoly];
    });

    return () => {
      active = false;
      polylines.forEach((p) => p.setMap(null));
    };
  }, [map, coreLib, mapsLib, routesLib, origin.lat, origin.lng, destination.lat, destination.lng, courier?.lat, courier?.lng, onRouteComputed, reportQuotaExceeded]);

  return null;
};

export const DeliveryLiveMap: React.FC<DeliveryLiveMapProps> = ({
  pickupCommune,
  pickupQuartier,
  pickupLat,
  pickupLng,
  deliveryCommune,
  deliveryQuartier,
  deliveryLat,
  deliveryLng,
  courierLat,
  courierLng,
  courierName,
  heightClass = 'h-64',
  showNavigationButtons = false,
}) => {
  const { isMapsConfigured, mapId } = useMaps();

  const pickupPos: Coordinates = isValidCoordinatePair(pickupLat, pickupLng)
    ? { lat: Number(pickupLat), lng: Number(pickupLng) }
    : getCoordinatesForZone(pickupCommune, pickupQuartier);

  const deliveryPos: Coordinates = isValidCoordinatePair(deliveryLat, deliveryLng)
    ? { lat: Number(deliveryLat), lng: Number(deliveryLng) }
    : getCoordinatesForZone(deliveryCommune, deliveryQuartier);

  const hasLiveCourier = isValidCoordinatePair(courierLat, courierLng);
  const courierPos: Coordinates | null = hasLiveCourier
    ? { lat: Number(courierLat), lng: Number(courierLng) }
    : null;

  const haversineKm = haversineDistanceKm(pickupPos, deliveryPos);
  const [liveRouteStats, setLiveRouteStats] = useState<{ distanceKm: number; durationMin: number }>({
    distanceKm: haversineKm,
    durationMin: calculateHaversineEtaMinutes(haversineKm),
  });

  useEffect(() => {
    const km = haversineDistanceKm(pickupPos, deliveryPos);
    setLiveRouteStats({
      distanceKm: km,
      durationMin: calculateHaversineEtaMinutes(km),
    });
  }, [pickupPos.lat, pickupPos.lng, deliveryPos.lat, deliveryPos.lng]);

  const pickupNavUrl = courierPos
    ? buildGoogleMapsDirectionsUrl(courierPos, pickupPos)
    : buildGoogleMapsNavigationUrl(pickupPos);
  const deliveryNavUrl = courierPos
    ? buildGoogleMapsDirectionsUrl(courierPos, deliveryPos)
    : buildGoogleMapsNavigationUrl(deliveryPos);

  return (
    <div className="space-y-2.5">
      {/* Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-[11px]">
        <div className="flex items-center gap-3 text-slate-300">
          <span className="flex items-center gap-1 font-semibold text-orange-300">
            <MapPin className="w-3.5 h-3.5" /> {pickupQuartier || pickupCommune}
          </span>
          <span className="text-slate-500">→</span>
          <span className="flex items-center gap-1 font-semibold text-emerald-300">
            <MapPin className="w-3.5 h-3.5" /> {deliveryQuartier || deliveryCommune}
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono">
          {hasLiveCourier && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[10px] font-semibold">
              <Bike className="w-3 h-3" /> GPS Coursier Actif
            </span>
          )}
          <span className="text-sky-400 font-bold">
            {liveRouteStats.distanceKm} km (~{liveRouteStats.durationMin} min)
          </span>
        </div>
      </div>

      {/* Interactive Google Map OR Responsive Route Schematic */}
      {isMapsConfigured ? (
        <div className={`w-full ${heightClass} rounded-xl overflow-hidden border border-slate-800`}>
          <GoogleMap
            mapId={mapId}
            defaultCenter={BAMAKO_CENTER}
            defaultZoom={12}
            gestureHandling="greedy"
            restriction={{ latLngBounds: BAMAKO_CAMERA_BOUNDS, strictBounds: false }}
            streetViewControl={false}
            mapTypeControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            style={{ width: '100%', height: '100%' }}
          >
            <MarkerWithInfo
              position={pickupPos}
              background="#f97316"
              borderColor="#9a3412"
              glyphColor="#ffffff"
              glyphText="A"
              title="Point de Ramassage"
              subtitle={`${pickupQuartier || ''} • ${pickupCommune}`}
            />
            <MarkerWithInfo
              position={deliveryPos}
              background="#10b981"
              borderColor="#065f46"
              glyphColor="#ffffff"
              glyphText="B"
              title="Destination Livraison"
              subtitle={`${deliveryQuartier || ''} • ${deliveryCommune}`}
            />
            {courierPos && (
              <MarkerWithInfo
                position={courierPos}
                background="#0ea5e9"
                borderColor="#075985"
                glyphColor="#ffffff"
                glyphText="L"
                title={courierName ? `Livreur : ${courierName}` : 'Position Livreur GPS'}
                subtitle={`${courierPos.lat.toFixed(4)}, ${courierPos.lng.toFixed(4)}`}
              />
            )}
            <RouteOverlay
              origin={pickupPos}
              destination={deliveryPos}
              courier={courierPos}
              onRouteComputed={(distanceKm, durationMin) =>
                setLiveRouteStats({ distanceKm, durationMin })
              }
            />
          </GoogleMap>
        </div>
      ) : (
        <div className="w-full rounded-xl border border-slate-800 bg-slate-950/90 p-4 space-y-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <Navigation className="w-3.5 h-3.5 text-orange-400" /> Tracé GPS Bamako
            </span>
            <span className="font-mono text-sky-400">
              {pickupPos.lat.toFixed(3)}, {pickupPos.lng.toFixed(3)} → {deliveryPos.lat.toFixed(3)}, {deliveryPos.lng.toFixed(3)}
            </span>
          </div>
          <div className="relative h-14 flex items-center justify-between px-4 bg-slate-900 rounded-xl border border-slate-800/80">
            <div className="flex items-center gap-2 z-10 bg-slate-900 pr-2">
              <span className="w-6 h-6 rounded-full bg-orange-500 text-white text-[11px] font-bold flex items-center justify-center">
                A
              </span>
              <span className="text-xs font-semibold text-orange-300 truncate max-w-[110px]">
                {pickupQuartier || pickupCommune}
              </span>
            </div>
            <div className="flex-1 mx-2 border-t-2 border-dashed border-sky-500/60 relative flex items-center justify-center">
              {hasLiveCourier && (
                <span className="px-2 py-0.5 rounded-full bg-sky-600 text-white text-[10px] font-bold flex items-center gap-1 shadow-xs">
                  <Bike className="w-3 h-3" /> En route
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 z-10 bg-slate-900 pl-2">
              <span className="text-xs font-semibold text-emerald-300 truncate max-w-[110px]">
                {deliveryQuartier || deliveryCommune}
              </span>
              <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center">
                B
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Turn-by-turn External Navigation Links */}
      {showNavigationButtons && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <a
            href={pickupNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-xs font-bold rounded-xl transition"
          >
            <Navigation className="w-3.5 h-3.5" /> GPS vers Ramassage <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href={deliveryNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-bold rounded-xl transition"
          >
            <Navigation className="w-3.5 h-3.5" /> GPS vers Livraison <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </div>
  );
};
