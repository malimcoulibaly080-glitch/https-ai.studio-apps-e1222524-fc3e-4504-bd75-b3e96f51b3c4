import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  BAMAKO_CENTER,
  BAMAKO_CAMERA_BOUNDS,
  BAMAKO_QUARTIER_ANCHORS,
  Coordinates,
  formatCoordinatesLabel,
  inferCommuneFromCoordinates,
  isValidCoordinatePair,
} from '../../lib/geolocation';
import { useMaps } from '../../context/MapsContext';
import {
  MapPin,
  Crosshair,
  Search,
  X,
  CheckCircle2,
  Loader2,
  Compass,
  AlertCircle,
} from 'lucide-react';

export interface PickedBamakoLocation {
  lat: number;
  lng: number;
  commune: string;
  quartier: string;
  formattedAddress: string;
}

interface BamakoLocationPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  initialLat?: number;
  initialLng?: number;
  onConfirm: (location: PickedBamakoLocation) => void;
}

function useBamakoAutocompleteSuggestions(inputString: string) {
  const placesLib = useMapsLibrary('places');
  const { reportQuotaExceeded } = useMaps();
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!placesLib) return;
    const trimmed = inputString.trim();
    if (!trimmed || trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
    if (!AutocompleteSessionToken || !AutocompleteSuggestion) return;
    if (!sessionTokenRef.current) {
      sessionTokenRef.current = new AutocompleteSessionToken();
    }

    let cancelled = false;
    setIsLoading(true);

    const timer = window.setTimeout(() => {
      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current!,
        includedRegionCodes: ['ml'],
        locationBias: {
          center: BAMAKO_CENTER,
          radius: 25000,
        },
        language: 'fr',
      })
        .then((res) => {
          if (!cancelled) {
            setSuggestions(res.suggestions || []);
            setIsLoading(false);
          }
        })
        .catch((err: unknown) => {
          const msg = String((err as any)?.message || err || '');
          if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
            reportQuotaExceeded();
          }
          if (!cancelled) {
            setSuggestions([]);
            setIsLoading(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, inputString, reportQuotaExceeded]);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    setSuggestions([]);
  }, []);

  return { suggestions, isLoading, resetSession, placesLib };
}

const PlacesSearchBox: React.FC<{
  onSelectCoordinates: (coords: Coordinates, label?: string) => void;
}> = ({ onSelectCoordinates }) => {
  const { reportQuotaExceeded } = useMaps();
  const [query, setQuery] = useState('');
  const { suggestions, isLoading, resetSession, placesLib } = useBamakoAutocompleteSuggestions(query);

  const handleSelectSuggestion = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      if (place.location) {
        onSelectCoordinates(
          { lat: place.location.lat(), lng: place.location.lng() },
          place.formattedAddress || String(place.displayName || '')
        );
      }
      setQuery('');
      resetSession();
    } catch (err: unknown) {
      const msg = String((err as any)?.message || err || '');
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
        reportQuotaExceeded();
      }
    }
  };

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher un lieu, rond-point, quartier à Bamako..."
          className="w-full pl-9 pr-8 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:border-orange-500 outline-hidden"
        />
        {isLoading && <Loader2 className="w-3.5 h-3.5 text-orange-400 animate-spin absolute right-3" />}
      </div>

      {suggestions.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full bg-slate-950 border border-slate-700 rounded-xl shadow-2xl max-h-48 overflow-y-auto divide-y divide-slate-800">
          {suggestions.map((s, idx) => (
            <li key={idx}>
              <button
                type="button"
                onClick={() => handleSelectSuggestion(s)}
                className="w-full text-left px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition"
              >
                <MapPin className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                <span className="truncate">{s.placePrediction?.text.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const BamakoLocationPickerModal: React.FC<BamakoLocationPickerModalProps> = ({
  isOpen,
  onClose,
  title,
  initialLat,
  initialLng,
  onConfirm,
}) => {
  const { isMapsConfigured, mapId, reportQuotaExceeded } = useMaps();

  const startCoords: Coordinates = isValidCoordinatePair(initialLat, initialLng)
    ? { lat: Number(initialLat), lng: Number(initialLng) }
    : BAMAKO_CENTER;

  const [selectedCoords, setSelectedCoords] = useState<Coordinates>(startCoords);
  const [resolvedInfo, setResolvedInfo] = useState<{
    commune: string;
    quartier: string;
    formattedAddress: string;
  }>(() => {
    const inferred = inferCommuneFromCoordinates(startCoords.lat, startCoords.lng);
    return {
      commune: inferred.commune,
      quartier: inferred.quartier,
      formattedAddress: `${inferred.quartier}, ${inferred.commune}, Bamako`,
    };
  });

  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [manualQuery, setManualQuery] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const next: Coordinates = isValidCoordinatePair(initialLat, initialLng)
      ? { lat: Number(initialLat), lng: Number(initialLng) }
      : BAMAKO_CENTER;
    setSelectedCoords(next);
    const inferred = inferCommuneFromCoordinates(next.lat, next.lng);
    setResolvedInfo({
      commune: inferred.commune,
      quartier: inferred.quartier,
      formattedAddress: `${inferred.quartier}, ${inferred.commune}, Bamako`,
    });
    setGeoMessage(null);
  }, [isOpen, initialLat, initialLng]);

  const reverseGeocodeCoordinates = useCallback(
    async (coords: Coordinates, overrideAddress?: string) => {
      setSelectedCoords(coords);
      setIsReverseGeocoding(true);
      const localFallback = inferCommuneFromCoordinates(coords.lat, coords.lng);

      try {
        const res = await fetch('/api/maps/reverse-geocode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat: coords.lat, lng: coords.lng }),
        });

        if (res.status === 429) {
          reportQuotaExceeded();
        }

        const data = await res.json();
        if (data?.quotaExceeded) {
          reportQuotaExceeded();
        }

        if (data && data.success) {
          setResolvedInfo({
            commune: data.commune || localFallback.commune,
            quartier: data.quartier || localFallback.quartier,
            formattedAddress:
              overrideAddress ||
              data.formattedAddress ||
              `${data.quartier || localFallback.quartier}, ${data.commune || localFallback.commune}, Bamako`,
          });
          setIsReverseGeocoding(false);
          return;
        }
      } catch {
        // Fallback below
      }

      setResolvedInfo({
        commune: localFallback.commune,
        quartier: localFallback.quartier,
        formattedAddress:
          overrideAddress || `${localFallback.quartier}, ${localFallback.commune}, Bamako`,
      });
      setIsReverseGeocoding(false);
    },
    [reportQuotaExceeded]
  );

  const handleUseCurrentGps = () => {
    setGeoMessage(null);
    if (!navigator.geolocation) {
      setGeoMessage('La géolocalisation GPS n’est pas supportée sur ce navigateur.');
      return;
    }

    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        await reverseGeocodeCoordinates(coords);
        setGeoMessage(`Position GPS détectée (précision ~${Math.round(pos.coords.accuracy || 20)} m).`);
        setIsLocatingGps(false);
      },
      (err) => {
        setIsLocatingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGeoMessage('Autorisation GPS refusée. Vous pouvez cliquer directement sur la carte ou choisir un quartier.');
        } else {
          setGeoMessage('Signal GPS indisponible pour le moment. Sélectionnez le point sur la carte ci-dessous.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  if (!isOpen) return null;

  const quickQuartiers = Object.entries(BAMAKO_QUARTIER_ANCHORS).filter(([qName, anchor]) =>
    manualQuery.trim()
      ? qName.toLowerCase().includes(manualQuery.toLowerCase()) ||
        anchor.commune.toLowerCase().includes(manualQuery.toLowerCase())
      : true
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-950/70">
          <div className="flex items-center gap-2">
            <Compass className="w-5 h-5 text-orange-500" />
            <div>
              <h3 className="text-sm font-bold text-white">{title}</h3>
              <p className="text-[11px] text-slate-400">
                Déplacez le repère, recherchez un quartier ou utilisez votre position GPS
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Search + GPS Button Row */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="flex-1">
              {isMapsConfigured ? (
                <PlacesSearchBox
                  onSelectCoordinates={(coords, addr) => reverseGeocodeCoordinates(coords, addr)}
                />
              ) : (
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3" />
                  <input
                    type="text"
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                    placeholder="Filtrer un quartier de Bamako (ACI 2000, Badalabougou...)"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:border-orange-500 outline-hidden"
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleUseCurrentGps}
              disabled={isLocatingGps}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition shrink-0"
            >
              {isLocatingGps ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Crosshair className="w-4 h-4" />
              )}
              Ma position GPS
            </button>
          </div>

          {geoMessage && (
            <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-sky-400 shrink-0" />
              <span>{geoMessage}</span>
            </div>
          )}

          {/* Quick Bamako Neighborhood Chips */}
          <div className="flex flex-wrap gap-1.5">
            {quickQuartiers.slice(0, 8).map(([qName, anchor]) => (
              <button
                key={qName}
                type="button"
                onClick={() => reverseGeocodeCoordinates({ lat: anchor.point.lat, lng: anchor.point.lng })}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                  resolvedInfo.quartier === qName
                    ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                {qName}
              </button>
            ))}
          </div>

          {/* Interactive Google Map OR Structured Bamako GPS Radar Fallback */}
          {isMapsConfigured ? (
            <div className="w-full h-64 sm:h-72 rounded-xl overflow-hidden border border-slate-800 relative">
              <GoogleMap
                mapId={mapId}
                center={selectedCoords}
                defaultZoom={13}
                gestureHandling="greedy"
                restriction={{ latLngBounds: BAMAKO_CAMERA_BOUNDS, strictBounds: false }}
                disableDefaultUI={false}
                streetViewControl={false}
                mapTypeControl={false}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                onClick={(e) => {
                  const latLng = e.detail?.latLng;
                  if (latLng) {
                    reverseGeocodeCoordinates({
                      lat: Number(latLng.lat.toFixed(6)),
                      lng: Number(latLng.lng.toFixed(6)),
                    });
                  }
                }}
                style={{ width: '100%', height: '100%' }}
              >
                <AdvancedMarker
                  position={selectedCoords}
                  draggable
                  onDragEnd={(e) => {
                    if (e.latLng) {
                      reverseGeocodeCoordinates({
                        lat: Number(e.latLng.lat().toFixed(6)),
                        lng: Number(e.latLng.lng().toFixed(6)),
                      });
                    }
                  }}
                >
                  <Pin background="#f97316" borderColor="#9a3412" glyphColor="#ffffff" />
                </AdvancedMarker>
              </GoogleMap>
            </div>
          ) : (
            <div className="w-full h-56 rounded-xl border border-slate-800 bg-slate-950/90 p-4 flex flex-col justify-between relative overflow-hidden">
              <div className="flex items-center justify-between text-xs">
                <span className="text-orange-400 font-semibold flex items-center gap-1.5">
                  <MapPin className="w-4 h-4" /> Point GPS Sélectionné — Bamako
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {formatCoordinatesLabel(selectedCoords)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 my-auto py-2">
                {quickQuartiers.slice(0, 6).map(([qName, anchor]) => (
                  <button
                    key={qName}
                    type="button"
                    onClick={() => reverseGeocodeCoordinates({ lat: anchor.point.lat, lng: anchor.point.lng })}
                    className={`p-2 rounded-xl border text-left transition ${
                      resolvedInfo.quartier === qName
                        ? 'bg-orange-500/15 border-orange-500/50 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-[11px] font-bold truncate">{qName}</p>
                    <p className="text-[10px] text-slate-400">{anchor.commune}</p>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Cliquez sur un quartier ci-dessus ou utilisez « Ma position GPS » pour calibrer les coordonnées exactes.
              </p>
            </div>
          )}

          {/* Resolved Coordinates Summary */}
          <div className="p-3.5 bg-slate-950 rounded-xl border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="font-bold text-white">
                  {resolvedInfo.commune} • {resolvedInfo.quartier}
                </span>
                {isReverseGeocoding && <Loader2 className="w-3.5 h-3.5 text-orange-400 animate-spin" />}
              </div>
              <p className="text-[11px] text-slate-400">{resolvedInfo.formattedAddress}</p>
            </div>
            <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-sky-300 self-start sm:self-center">
              {formatCoordinatesLabel(selectedCoords)}
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs text-slate-400 hover:text-white font-medium"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm({
                lat: selectedCoords.lat,
                lng: selectedCoords.lng,
                commune: resolvedInfo.commune,
                quartier: resolvedInfo.quartier,
                formattedAddress: resolvedInfo.formattedAddress,
              });
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2 bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold rounded-xl shadow-md transition"
          >
            <CheckCircle2 className="w-4 h-4" /> Confirmer ce point GPS
          </button>
        </div>
      </div>
    </div>
  );
};
