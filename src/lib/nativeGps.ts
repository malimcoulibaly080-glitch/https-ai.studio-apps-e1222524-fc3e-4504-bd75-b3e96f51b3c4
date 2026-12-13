import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { Network } from '@capacitor/network';
import { Preferences } from '@capacitor/preferences';
import { registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin, Location as BgLocation } from '@capacitor-community/background-geolocation';
import { computeBearingDegrees, isWithinMaliBounds, validateTelemetrySample } from './geolocation';

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

const OFFLINE_GPS_QUEUE_KEY = 'BKO_OFFLINE_GPS_QUEUE_V1';
const MAX_QUEUE_SAMPLES = 250;

export interface TelemetryPoint {
  lat: number;
  lng: number;
  heading?: number;
  speedKmh?: number;
  accuracyMeters?: number;
  recordedAt: string;
  isBackground: boolean;
}

export interface GpsTrackingCallbacks {
  onFix: (point: TelemetryPoint) => Promise<boolean> | boolean;
  onStatusChange?: (status: {
    mode: 'native-background' | 'web-foreground' | 'stopped' | 'error';
    message: string;
    queuedCount: number;
  }) => void;
  onBatchFlush?: (points: TelemetryPoint[]) => Promise<boolean>;
}

async function readQueue(): Promise<TelemetryPoint[]> {
  try {
    if (Capacitor.isNativePlatform()) {
      const { value } = await Preferences.get({ key: OFFLINE_GPS_QUEUE_KEY });
      if (!value) return [];
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    }
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(OFFLINE_GPS_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // ignore corrupted queue
  }
  return [];
}

async function writeQueue(items: TelemetryPoint[]): Promise<void> {
  const trimmed = items.slice(-MAX_QUEUE_SAMPLES);
  try {
    const serialized = JSON.stringify(trimmed);
    if (Capacitor.isNativePlatform()) {
      await Preferences.set({ key: OFFLINE_GPS_QUEUE_KEY, value: serialized });
    } else if (typeof window !== 'undefined') {
      localStorage.setItem(OFFLINE_GPS_QUEUE_KEY, serialized);
    }
  } catch {
    // ignore storage quota errors
  }
}

export async function getOfflineGpsQueueCount(): Promise<number> {
  const q = await readQueue();
  return q.length;
}

export async function enqueueOfflineGpsPoint(point: TelemetryPoint): Promise<number> {
  const q = await readQueue();
  q.push(point);
  await writeQueue(q);
  return Math.min(q.length, MAX_QUEUE_SAMPLES);
}

export async function flushOfflineGpsQueue(
  sender: (points: TelemetryPoint[]) => Promise<boolean>
): Promise<{ flushed: number; remaining: number }> {
  const q = await readQueue();
  if (q.length === 0) return { flushed: 0, remaining: 0 };

  const ok = await sender(q).catch(() => false);
  if (ok) {
    await writeQueue([]);
    return { flushed: q.length, remaining: 0 };
  }
  return { flushed: 0, remaining: q.length };
}

export async function requestCurrentGpsPosition(): Promise<{
  ok: boolean;
  point?: TelemetryPoint;
  errorMessage?: string;
}> {
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await Geolocation.checkPermissions();
      if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
        const req = await Geolocation.requestPermissions();
        if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
          return {
            ok: false,
            errorMessage:
              'Autorisation GPS refusée. Activez la localisation ("Toujours autoriser") dans les réglages du téléphone.',
          };
        }
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 10000,
      });
      const speedKmh =
        typeof pos.coords.speed === 'number' && pos.coords.speed >= 0
          ? Math.round(pos.coords.speed * 3.6 * 10) / 10
          : undefined;
      const validation = validateTelemetrySample({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        heading: typeof pos.coords.heading === 'number' && pos.coords.heading >= 0 ? pos.coords.heading : undefined,
        speedKmh,
        accuracyMeters: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : undefined,
        recordedAt: pos.timestamp || Date.now(),
        isBackground: false,
      });
      if (!validation.valid || !validation.sanitized) {
        return {
          ok: false,
          errorMessage: 'Position GPS hors zone de service Mali ou invalide.',
        };
      }
      return { ok: true, point: validation.sanitized };
    } catch {
      return {
        ok: false,
        errorMessage: 'Impossible d’obtenir un signal GPS natif pour le moment.',
      };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      errorMessage: 'La géolocalisation GPS n’est pas supportée par ce navigateur.',
    };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const speedKmh =
          typeof pos.coords.speed === 'number' && pos.coords.speed >= 0
            ? Math.round(pos.coords.speed * 3.6 * 10) / 10
            : undefined;
        const validation = validateTelemetrySample({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          heading: typeof pos.coords.heading === 'number' && pos.coords.heading >= 0 ? pos.coords.heading : undefined,
          speedKmh,
          accuracyMeters: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : undefined,
          recordedAt: pos.timestamp || Date.now(),
          isBackground: false,
        });
        if (!validation.valid || !validation.sanitized) {
          resolve({
            ok: false,
            errorMessage: 'Coordonnées GPS invalides ou hors zone Mali.',
          });
          return;
        }
        resolve({ ok: true, point: validation.sanitized });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            ok: false,
            errorMessage: 'Autorisation GPS refusée. Activez la localisation pour partager votre trajet.',
          });
        } else {
          resolve({
            ok: false,
            errorMessage: 'Signal GPS indisponible pour le moment.',
          });
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
    );
  });
}

export async function startCourierGpsTracking(
  callbacks: GpsTrackingCallbacks
): Promise<() => Promise<void>> {
  let stopped = false;
  let lastAccepted: TelemetryPoint | null = null;
  let lastSentAtMs = 0;
  let webWatchId: number | null = null;
  let bgWatcherId: string | null = null;
  let networkHandle: { remove: () => Promise<void> } | null = null;

  const tryFlushQueue = async () => {
    if (!callbacks.onBatchFlush) return;
    await flushOfflineGpsQueue(callbacks.onBatchFlush);
  };

  const handleSample = async (raw: {
    lat: number;
    lng: number;
    heading?: number | null;
    speedMps?: number | null;
    accuracy?: number | null;
    timestampMs?: number | null;
    isBackground: boolean;
  }) => {
    if (stopped) return;
    const nowMs = Date.now();
    if (nowMs - lastSentAtMs < 5000) return;

    const speedKmh =
      typeof raw.speedMps === 'number' && Number.isFinite(raw.speedMps) && raw.speedMps >= 0
        ? Math.min(180, Math.round(raw.speedMps * 3.6 * 10) / 10)
        : undefined;

    let computedHeading =
      typeof raw.heading === 'number' && Number.isFinite(raw.heading) && raw.heading >= 0 && raw.heading <= 360
        ? raw.heading
        : undefined;
    if (computedHeading === undefined && lastAccepted) {
      const derived = computeBearingDegrees(
        { lat: lastAccepted.lat, lng: lastAccepted.lng },
        { lat: raw.lat, lng: raw.lng }
      );
      if (derived > 0) computedHeading = derived;
    }

    const validation = validateTelemetrySample(
      {
        lat: raw.lat,
        lng: raw.lng,
        heading: computedHeading,
        speedKmh,
        accuracyMeters: typeof raw.accuracy === 'number' ? raw.accuracy : undefined,
        recordedAt: raw.timestampMs || nowMs,
        isBackground: raw.isBackground,
      },
      lastAccepted
    );

    if (!validation.valid || !validation.sanitized) {
      return;
    }

    lastSentAtMs = nowMs;
    lastAccepted = validation.sanitized;

    const sent = await Promise.resolve(callbacks.onFix(validation.sanitized)).catch(() => false);
    if (!sent) {
      const queuedCount = await enqueueOfflineGpsPoint(validation.sanitized);
      callbacks.onStatusChange?.({
        mode: Capacitor.isNativePlatform() ? 'native-background' : 'web-foreground',
        message: `Hors-ligne : ${queuedCount} point(s) GPS mis en attente.`,
        queuedCount,
      });
    } else {
      await tryFlushQueue();
      const queuedCount = await getOfflineGpsQueueCount();
      callbacks.onStatusChange?.({
        mode: Capacitor.isNativePlatform() ? 'native-background' : 'web-foreground',
        message: `GPS actif (${validation.sanitized.lat.toFixed(4)}, ${validation.sanitized.lng.toFixed(4)})`,
        queuedCount,
      });
    }
  };

  if (Capacitor.isNativePlatform()) {
    try {
      networkHandle = await Network.addListener('networkStatusChange', (status) => {
        if (status.connected) {
          void tryFlushQueue();
        }
      });
    } catch {
      // ignore if Network listener unavailable
    }

    try {
      bgWatcherId = await BackgroundGeolocation.addWatcher(
        {
          backgroundTitle: 'BKO-Livraison — Suivi en cours',
          backgroundMessage: 'Votre position GPS est partagée avec la centrale et votre client actif.',
          requestPermissions: true,
          stale: false,
          distanceFilter: 15,
        },
        (location?: BgLocation, error?: { code?: string; message?: string }) => {
          if (error) {
            if (error.code === 'NOT_AUTHORIZED') {
              callbacks.onStatusChange?.({
                mode: 'error',
                message: 'Autorisation "Toujours autoriser" requise pour le GPS en arrière-plan.',
                queuedCount: 0,
              });
            }
            return;
          }
          if (!location || !isWithinMaliBounds(location.latitude, location.longitude)) return;
          void handleSample({
            lat: location.latitude,
            lng: location.longitude,
            heading: location.bearing ?? undefined,
            speedMps: location.speed ?? undefined,
            accuracy: location.accuracy ?? undefined,
            timestampMs: location.time ?? Date.now(),
            isBackground: true,
          });
        }
      );

      callbacks.onStatusChange?.({
        mode: 'native-background',
        message: 'GPS natif en arrière-plan activé (écran verrouillé supporté).',
        queuedCount: await getOfflineGpsQueueCount(),
      });
    } catch {
      callbacks.onStatusChange?.({
        mode: 'error',
        message: 'Impossible d’activer le suivi GPS en arrière-plan.',
        queuedCount: await getOfflineGpsQueueCount(),
      });
    }
  } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
    const onOnline = () => {
      void tryFlushQueue();
    };
    window.addEventListener('online', onOnline);
    networkHandle = {
      remove: async () => {
        window.removeEventListener('online', onOnline);
      },
    };

    webWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        void handleSample({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          heading: pos.coords.heading,
          speedMps: pos.coords.speed,
          accuracy: pos.coords.accuracy,
          timestampMs: pos.timestamp,
          isBackground: false,
        });
      },
      () => {
        callbacks.onStatusChange?.({
          mode: 'error',
          message: 'Signal GPS indisponible ou permission refusée dans le navigateur.',
          queuedCount: 0,
        });
      },
      { enableHighAccuracy: true, maximumAge: 8000, timeout: 12000 }
    );
  } else {
    callbacks.onStatusChange?.({
      mode: 'error',
      message: 'Géolocalisation non supportée sur cet appareil.',
      queuedCount: 0,
    });
  }

  return async () => {
    stopped = true;
    if (bgWatcherId) {
      await BackgroundGeolocation.removeWatcher({ id: bgWatcherId }).catch(() => {});
      bgWatcherId = null;
    }
    if (webWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(webWatchId);
      webWatchId = null;
    }
    if (networkHandle) {
      await networkHandle.remove().catch(() => {});
      networkHandle = null;
    }
    callbacks.onStatusChange?.({
      mode: 'stopped',
      message: 'Partage GPS arrêté.',
      queuedCount: await getOfflineGpsQueueCount(),
    });
  };
}

export async function openNativeLocationSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await BackgroundGeolocation.openSettings().catch(() => {});
}
