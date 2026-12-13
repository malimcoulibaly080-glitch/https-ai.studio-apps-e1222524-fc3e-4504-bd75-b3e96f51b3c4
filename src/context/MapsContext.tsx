import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { APIProvider, APILoadingStatus, useApiLoadingStatus } from '@vis.gl/react-google-maps';
import { apiFetch } from '../lib/apiClient';

interface MapsConfig {
  configured: boolean;
  apiKey: string;
  mapId: string;
  region: string;
  language: string;
}

interface MapsContextValue {
  isMapsConfigured: boolean;
  isConfigLoaded: boolean;
  apiLoadStatus: APILoadingStatus;
  mapId: string;
  quotaExceeded: boolean;
  reportQuotaExceeded: () => void;
  mapsConfig: MapsConfig;
}

const MAPS_LIBRARIES: string[] = ['marker'];

const DEFAULT_CONFIG: MapsConfig = {
  configured: Boolean(import.meta.env?.VITE_GOOGLE_MAPS_API_KEY),
  apiKey: String(import.meta.env?.VITE_GOOGLE_MAPS_API_KEY || '').trim(),
  mapId: String(import.meta.env?.VITE_GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID').trim() || 'DEMO_MAP_ID',
  region: 'ML',
  language: 'fr',
};

const MapsContext = createContext<MapsContextValue>({
  isMapsConfigured: false,
  isConfigLoaded: false,
  apiLoadStatus: APILoadingStatus.NOT_LOADED,
  mapId: 'DEMO_MAP_ID',
  quotaExceeded: false,
  reportQuotaExceeded: () => {},
  mapsConfig: DEFAULT_CONFIG,
});

const MapsStatusBridge: React.FC<{
  onStatusChange: (status: APILoadingStatus) => void;
}> = ({ onStatusChange }) => {
  const status = useApiLoadingStatus();
  useEffect(() => {
    onStatusChange(status);
  }, [status, onStatusChange]);
  return null;
};

export const MapsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mapsConfig, setMapsConfig] = useState<MapsConfig>(DEFAULT_CONFIG);
  const [isConfigLoaded, setIsConfigLoaded] = useState(false);
  const [apiLoadStatus, setApiLoadStatus] = useState<APILoadingStatus>(APILoadingStatus.NOT_LOADED);
  const [loadFailed, setLoadFailed] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean((window as any).__bkoGmpQuotaExceeded) : false
  );

  const reportQuotaExceeded = useCallback(() => {
    setQuotaExceeded(true);
    if (typeof window !== 'undefined') {
      (window as any).__bkoGmpQuotaExceeded = true;
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, []);

  useEffect(() => {
    const onQuotaEvent = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaEvent);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaEvent);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch('/api/maps/config')
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data) return;
        const resolvedKey =
          (typeof data.apiKey === 'string' && data.apiKey.trim()) ||
          String(import.meta.env?.VITE_GOOGLE_MAPS_API_KEY || '').trim();
        setMapsConfig({
          configured: Boolean(resolvedKey),
          apiKey: resolvedKey,
          mapId: data.mapId || 'DEMO_MAP_ID',
          region: data.region || 'ML',
          language: data.language || 'fr',
        });
      })
      .catch(() => {
        // Keep Vite env fallback if /api/maps/config unreachable
      })
      .finally(() => {
        if (active) setIsConfigLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleApiError = useCallback((error: unknown) => {
    setLoadFailed(true);
    setApiLoadStatus(APILoadingStatus.FAILED);
    const msg = String((error as any)?.message || error || '');
    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      reportQuotaExceeded();
    }
  }, [reportQuotaExceeded]);

  const handleStatusChange = useCallback((status: APILoadingStatus) => {
    setApiLoadStatus(status);
    if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
      setLoadFailed(true);
    }
  }, []);

  const isMapsConfigured = Boolean(
    mapsConfig.apiKey &&
      !quotaExceeded &&
      !loadFailed &&
      apiLoadStatus === APILoadingStatus.LOADED
  );

  const value = useMemo<MapsContextValue>(
    () => ({
      isMapsConfigured,
      isConfigLoaded,
      apiLoadStatus,
      mapId: mapsConfig.mapId || 'DEMO_MAP_ID',
      quotaExceeded,
      reportQuotaExceeded,
      mapsConfig,
    }),
    [isMapsConfigured, isConfigLoaded, apiLoadStatus, mapsConfig, quotaExceeded, reportQuotaExceeded]
  );

  return (
    <MapsContext.Provider value={value}>
      {mapsConfig.apiKey && !quotaExceeded && !loadFailed ? (
        <APIProvider
          apiKey={mapsConfig.apiKey}
          libraries={MAPS_LIBRARIES}
          language={mapsConfig.language || 'fr'}
          region={mapsConfig.region || 'ML'}
          onError={handleApiError}
        >
          <MapsStatusBridge onStatusChange={handleStatusChange} />
          {children}
        </APIProvider>
      ) : (
        children
      )}
    </MapsContext.Provider>
  );
};

export const useMaps = () => useContext(MapsContext);
