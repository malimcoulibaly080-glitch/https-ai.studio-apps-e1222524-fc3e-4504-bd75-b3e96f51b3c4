import React, { useEffect, useRef, useState } from 'react';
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
  computeBearingDegrees,
  getCoordinatesForZone,
  haversineDistanceKm,
  interpolateCoordinates,
  isValidCoordinatePair,
  shouldRecomputeRoute,
} from '../../lib/geolocation';
import { MapPin, Navigation, ExternalLink, Bike, Gauge } from 'lucide-react';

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
  courierHeading?: number;
  courierSpeedKmh?: number;
  courierUpdatedAt?: string;
  courierName?: string;
  heightClass?: string;
  showNavigationButtons?: boolean;
  serviceType?: 'livraison' | 'transport_taxi';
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

const AnimatedCourierMarker: React.FC<{
  targetPosition: Coordinates;
  heading?: number;
  speedKmh?: number;
  updatedAt?: string;
  courierName?: string;
}> = ({ targetPosition, heading, speedKmh, updatedAt, courierName }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [open, setOpen] = useState(false);
  const [displayPos, setDisplayPos] = useState<Coordinates>(targetPosition);
  const [displayHeading, setDisplayHeading] = useState<number>(heading ?? 0);

  const currentPosRef = useRef<Coordinates>(targetPosition);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    const startPos = currentPosRef.current;
    const distKm = haversineDistanceKm(startPos, targetPosition);

    if (heading !== undefined && Number.isFinite(heading)) {
      setDisplayHeading(heading);
    } else {
      const derivedBearing = computeBearingDegrees(startPos, targetPosition);
      if (derivedBearing > 0) setDisplayHeading(derivedBearing);
    }

    // If jump > 5km or first render, snap immediately
    if (distKm > 5 || (Math.abs(startPos.lat - targetPosition.lat) < 1e-6 && Math.abs(startPos.lng - targetPosition.lng) < 1e-6)) {
      currentPosRef.current = targetPosition;
      setDisplayPos(targetPosition);
      return;
    }

    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
    }

    const durationMs = 900;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const rawT = Math.min(1, elapsed / durationMs);
      // Cubic ease-out for Heetch-like smooth gliding
      const easedT = 1 - Math.pow(1 - rawT, 3);
      const nextPos = interpolateCoordinates(startPos, targetPosition, easedT);
      currentPosRef.current = nextPos;
      setDisplayPos(nextPos);
      if (rawT < 1) {
        animFrameRef.current = requestAnimationFrame(step);
      } else {
        animFrameRef.current = null;
      }
    };

    animFrameRef.current = requestAnimationFrame(step);
    return () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
      }
    };
  }, [targetPosition.lat, targetPosition.lng, heading]);

  const formattedTime = updatedAt
    ? new Date(updatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : null;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={displayPos}
        title={courierName ? `Livreur : ${courierName}` : 'Position Livreur GPS'}
        zIndex={100}
        onClick={() => setOpen((prev) => !prev)}
      >
        <div
          className="relative flex items-center justify-center w-10 h-10 rounded-full bg-zinc-950 border-2 border-[#FF4D00] shadow-lg"
          style={{
            transform: `rotate(${Math.round(displayHeading)}deg)`,
            transition: 'transform 260ms ease-out',
          }}
        >
          <svg
            viewBox="0 0 24 24"
            className="w-5 h-5 text-[#FF4D00]"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M12 2L19 20L12 16L5 20L12 2Z" />
          </svg>
        </div>
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} pixelOffset={[0, -6]} onCloseClick={() => setOpen(false)}>
          <div className="text-slate-900 px-1.5 py-0.5 text-xs space-y-0.5">
            <p className="font-bold">{courierName ? `Coursier : ${courierName}` : 'Coursier BKO'}</p>
            <p className="text-[11px] font-mono text-slate-600">
              {displayPos.lat.toFixed(5)}, {displayPos.lng.toFixed(5)}
            </p>
            {(typeof speedKmh === 'number' || formattedTime) && (
              <p className="text-[11px] text-slate-600">
                {typeof speedKmh === 'number' ? `${Math.round(speedKmh)} km/h` : ''}
                {typeof speedKmh === 'number' && formattedTime ? ' · ' : ''}
                {formattedTime ? `MAJ ${formattedTime}` : ''}
              </p>
            )}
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

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const inFlightRef = useRef(false);
  const lastFetchedStaticKeyRef = useRef<string>('');
  const lastCourierComputedCoordsRef = useRef<GeoPoint | null>(null);
  const lastCourierComputedAtRef = useRef<number>(0);
  const hasFittedBoundsRef = useRef<string>('');
  const onRouteComputedRef = useRef(onRouteComputed);
  onRouteComputedRef.current = onRouteComputed;

  const originLat = origin.lat;
  const originLng = origin.lng;
  const destLat = destination.lat;
  const destLng = destination.lng;
  const courierLat = courier?.lat ?? null;
  const courierLng = courier?.lng ?? null;

  useEffect(() => {
    if (!map || !coreLib) return;
    const boundsKey = `${originLat.toFixed(4)},${originLng.toFixed(4)}->${destLat.toFixed(4)},${destLng.toFixed(4)}`;
    if (hasFittedBoundsRef.current !== boundsKey) {
      const bounds = new coreLib.LatLngBounds();
      bounds.extend({ lat: originLat, lng: originLng });
      bounds.extend({ lat: destLat, lng: destLng });
      if (courierLat !== null && courierLng !== null) {
        bounds.extend({ lat: courierLat, lng: courierLng });
      }
      map.fitBounds(bounds, 48);
      hasFittedBoundsRef.current = boundsKey;
    }
  }, [map, coreLib, originLat, originLng, destLat, destLng, courierLat, courierLng]);

  useEffect(() => {
    if (!map || !routesLib) return;

    const staticKey = `${originLat.toFixed(4)},${originLng.toFixed(4)}->${destLat.toFixed(4)},${destLng.toFixed(4)}`;
    const hasCourier = courierLat !== null && courierLng !== null;

    if (hasCourier) {
      const shouldRecalc =
        lastFetchedStaticKeyRef.current !== staticKey ||
        shouldRecomputeRoute({
          lastCoords: lastCourierComputedCoordsRef.current,
          currentCoords: { lat: courierLat, lng: courierLng },
          lastComputedAtMs: lastCourierComputedAtRef.current,
          minDistanceMeters: 150,
          minIntervalMs: 45_000,
        });
      if (!shouldRecalc) return;
    } else if (lastFetchedStaticKeyRef.current === staticKey && polylinesRef.current.length > 0) {
      return;
    }

    if (inFlightRef.current) return;
    inFlightRef.current = true;

    let active = true;
    const originPoint = { lat: originLat, lng: originLng };
    const destPoint = { lat: destLat, lng: destLng };
    const courierPoint = hasCourier ? { lat: courierLat, lng: courierLng } : null;
    const routeOrigin = courierPoint || originPoint;

    const clearExistingPolylines = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    const computeWithMode = async () => {
      try {
        let response = await routesLib.Route.computeRoutes({
          origin: routeOrigin,
          destination: destPoint,
          travelMode: 'TWO_WHEELER',
          fields: ['distanceMeters', 'durationMillis', 'path', 'viewport'],
          ...(courierPoint ? { intermediates: [{ location: originPoint }] } : {}),
          internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
          language: 'fr',
          region: 'ML',
        }).catch(() => null);

        if (!response?.routes?.length) {
          response = await routesLib.Route.computeRoutes({
            origin: routeOrigin,
            destination: destPoint,
            travelMode: 'DRIVING',
            fields: ['distanceMeters', 'durationMillis', 'path', 'viewport'],
            ...(courierPoint ? { intermediates: [{ location: originPoint }] } : {}),
            internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
            language: 'fr',
            region: 'ML',
          });
        }

        if (!active) return;

        lastFetchedStaticKeyRef.current = staticKey;
        if (courierPoint) {
          lastCourierComputedCoordsRef.current = courierPoint;
          lastCourierComputedAtRef.current = Date.now();
        }

        const route = response?.routes?.[0];
        if (route) {
          clearExistingPolylines();
          const created = route.createPolylines({
            polylineOptions: {
              strokeColor: '#f97316',
              strokeOpacity: 0.92,
              strokeWeight: 4,
            },
          });
          created.forEach((p) => p.setMap(map));
          polylinesRef.current = created;

          if (onRouteComputedRef.current) {
            const meters = Number(route.distanceMeters || 0);
            const durationMs = Number(route.durationMillis || 0);
            if (meters > 0) {
              onRouteComputedRef.current(
                Math.round((meters / 1000) * 10) / 10,
                durationMs > 0
                  ? Math.max(5, Math.round(durationMs / 60000))
                  : calculateHaversineEtaMinutes(meters / 1000)
              );
            }
          }
        }
      } catch (err: unknown) {
        const msg = String((err as any)?.message || err || '');
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
          reportQuotaExceeded();
        }
        if (!active || !mapsLib) return;
        clearExistingPolylines();
        const fallbackPoly = new mapsLib.Polyline({
          path: courierPoint ? [courierPoint, originPoint, destPoint] : [originPoint, destPoint],
          geodesic: true,
          strokeColor: '#38bdf8',
          strokeOpacity: 0.85,
          strokeWeight: 3,
          map,
        });
        polylinesRef.current = [fallbackPoly];
      } finally {
        inFlightRef.current = false;
      }
    };

    void computeWithMode();

    return () => {
      active = false;
    };
  }, [map, mapsLib, routesLib, originLat, originLng, destLat, destLng, courierLat, courierLng, reportQuotaExceeded]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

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
  courierHeading,
  courierSpeedKmh,
  courierUpdatedAt,
  courierName,
  heightClass = 'h-64',
  showNavigationButtons = false,
  serviceType = 'livraison',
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
        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
          {hasLiveCourier && (
            <span className="inline-flex items-center gap-1 text-emerald-400 text-[10px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              GPS Coursier Live
            </span>
          )}
          {hasLiveCourier && typeof courierSpeedKmh === 'number' && courierSpeedKmh > 0 && (
            <span className="inline-flex items-center gap-1 text-zinc-300 text-[10px]">
              <Gauge className="w-3 h-3 text-sky-400" /> {Math.round(courierSpeedKmh)} km/h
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
              <AnimatedCourierMarker
                targetPosition={courierPos}
                heading={courierHeading}
                speedKmh={courierSpeedKmh}
                updatedAt={courierUpdatedAt}
                courierName={courierName}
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
                <span className="px-2 py-0.5 rounded bg-sky-600 text-white text-[10px] font-bold flex items-center gap-1 shadow-xs">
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
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-orange-50 hover:bg-orange-100 border border-orange-200 text-[#FF4D00] text-xs font-extrabold rounded-xl transition"
          >
            <Navigation className="w-3.5 h-3.5" />{' '}
            {serviceType === 'transport_taxi' ? 'GPS vers Passager' : 'GPS vers Ramassage'}{' '}
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href={deliveryNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-extrabold rounded-xl transition"
          >
            <Navigation className="w-3.5 h-3.5" />{' '}
            {serviceType === 'transport_taxi' ? 'GPS vers Destination' : 'GPS vers Livraison'}{' '}
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </div>
  );
};
