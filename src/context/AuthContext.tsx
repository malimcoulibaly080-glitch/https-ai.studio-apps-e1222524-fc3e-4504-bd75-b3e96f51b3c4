import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { UserProfile, UserRole, CourierProfile, ClientProfile } from '../types';
import { getSupabase, isMissingTableError, generateUuid } from '../lib/supabase';
import {
  AppSpace,
  canAccessSpace,
  getAllowedSpaceForRole,
  inspectClientAuthToken,
  isBlockedGoogleSessionForRole,
  isSupabaseTokenExpiringSoon,
  parseJwtClaimsUnsafe,
  sanitizePublicSignupRole,
  validateEmail,
  validateMaliPhone,
  validatePassword,
} from '../lib/security';
import { normalizePhoneE164 } from '../lib/authVerification';
import { apiFetch } from '../lib/apiClient';

export interface ClientSignUpInput {
  fullName: string;
  phone: string;
  email?: string;
  password: string;
  commune: string;
  quartier: string;
  addressDetails: string;
}

export interface CourierSignUpInput {
  fullName: string;
  phone: string;
  email?: string;
  password: string;
  commune: string;
  quartier: string;
  vehicleType: 'moto' | 'tricycle' | 'voiture' | 'camionnette';
  vehiclePlate: string;
  driverLicenseNumber?: string;
  idDocumentType: 'NINA' | 'Carte Biométrique' | 'Passeport' | 'Permis';
  idDocumentNumber: string;
  profilePhotoDataUrl?: string;
  profilePhotoFile?: File | null;
  idDocumentFile?: File | null;
  driverLicenseFile?: File | null;
  idDocumentFileName?: string;
  driverLicenseFileName?: string;
}

interface AuthContextType {
  currentUser: UserProfile | null;
  allUsers: UserProfile[];
  activeSpace: AppSpace;
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  isSupabaseAuth: boolean;
  authError: string | null;
  userCourierProfile: CourierProfile | null;
  userClientProfile: ClientProfile | null;

  getAuthToken: (options?: { forceRefresh?: boolean }) => Promise<string | null>;
  setActiveSpace: (space: AppSpace) => void;
  setUserCourierProfile: React.Dispatch<React.SetStateAction<CourierProfile | null>>;

  sendPhoneOtp: (
    phone: string,
    role?: 'client' | 'livreur' | 'admin' | 'login',
    purpose?: 'login' | 'register' | 'admin_bind'
  ) => Promise<{
    success: boolean;
    challengeId?: string;
    maskedPhone?: string;
    resendCooldownSeconds?: number;
    error?: string;
    code?: string;
  }>;
  verifyPhoneOtp: (
    challengeId: string,
    phone: string,
    code: string,
    options?: { purpose?: 'login' | 'register' | 'admin_bind' }
  ) => Promise<{
    success: boolean;
    phoneE164?: string;
    phoneVerificationToken?: string;
    error?: string;
  }>;
  signInClientOrCourier: (
    identifier: string,
    password: string,
    rememberMe?: boolean
  ) => Promise<{ success: boolean; error?: string; user?: UserProfile }>;
  signInAdminTransition: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; error?: string; user?: UserProfile }>;
  signUpClient: (data: ClientSignUpInput) => Promise<{ success: boolean; user?: UserProfile; error?: string }>;
  signUpCourier: (data: CourierSignUpInput) => Promise<{ success: boolean; user?: UserProfile; courier?: CourierProfile; pendingConfirmation?: boolean; error?: string }>;
  signOut: () => Promise<void>;
  updateCurrentUser: (patch: Partial<Pick<UserProfile, 'full_name' | 'phone'>>) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const BKO_STORAGE_KEYS = [
  'BKO_AUTH_USER',
  'BKO_ACTIVE_SPACE',
  'BKO_SESSION_TOKEN',
  'BKO_USER_COURIER',
  'BKO_USER_CLIENT',
  'BKO_CLIENTS_REAL',
  'BKO_COURIERS_REAL',
  'BKO_SAVED_ADDRESSES_REAL',
  'BKO_ORDERS_REAL',
  'BKO_PAYMENTS_REAL',
  'BKO_EXPENSES_REAL',
  'BKO_NOTIFICATIONS_REAL',
  'BKO_AUDIT_LOGS_REAL',
  'BKO_PRICING_REAL',
];

const BKO_AUTO_LOGIN_STORAGE_KEY = 'BKO_AUTO_LOGIN_TOKEN';
const BKO_REMEMBER_DEVICE_KEY = 'BKO_REMEMBER_DEVICE';

function clearAllBkoStorage(clearAutoLogin = false) {
  if (typeof window === 'undefined') return;
  for (const k of BKO_STORAGE_KEYS) {
    localStorage.removeItem(k);
  }
  if (clearAutoLogin) {
    localStorage.removeItem(BKO_AUTO_LOGIN_STORAGE_KEY);
    localStorage.removeItem(BKO_REMEMBER_DEVICE_KEY);
  }
}

function emitAuthSyncEvent(type: 'client_created' | 'courier_created', payload: unknown) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('bko-auth-sync', { detail: { type, payload } }));
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel('bko-realtime-bus');
      ch.postMessage({ type, payload });
      ch.close();
    } catch {
      // ignore BroadcastChannel failures on older webviews
    }
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // ZERO blind trust in localStorage for currentUser or role — always verified server/Supabase side
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeSpace, setActiveSpaceState] = useState<AppSpace>('client');
  const [userCourierProfile, setUserCourierProfile] = useState<CourierProfile | null>(null);
  const [userClientProfile, setUserClientProfile] = useState<ClientProfile | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [isSupabaseAuth, setIsSupabaseAuth] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const lastVerifiedTokenRef = useRef<string | null>(null);
  const isRestoringSessionRef = useRef<boolean>(true);
  const currentUserRef = useRef<UserProfile | null>(null);
  currentUserRef.current = currentUser;
  const tokenRecoveryPromiseRef = useRef<Promise<string | null> | null>(null);

  // Enforce space strictly from currentUser DB-verified role
  useEffect(() => {
    if (currentUser) {
      const allowed = getAllowedSpaceForRole(currentUser.role);
      setActiveSpaceState(allowed);
    } else {
      setActiveSpaceState('client');
    }
  }, [currentUser]);

  // Strict RBAC guard on space change
  const setActiveSpace = (targetSpace: AppSpace) => {
    if (!currentUser) return;
    if (!canAccessSpace(currentUser.role, targetSpace)) {
      console.warn(`[RBAC] Accès interdit à l'espace ${targetSpace} pour le rôle ${currentUser.role}`);
      return;
    }
    setActiveSpaceState(targetSpace);
  };

  const resetAuthState = useCallback((options?: { clearAutoLogin?: boolean }) => {
    lastVerifiedTokenRef.current = null;
    currentUserRef.current = null;
    setCurrentUser(null);
    setUserCourierProfile(null);
    setUserClientProfile(null);
    setIsSupabaseAuth(false);
    setActiveSpaceState('client');
    clearAllBkoStorage(Boolean(options?.clearAutoLogin));
  }, []);

  const registerAutoLoginForSession = useCallback(async (accessToken: string, role?: string | null) => {
    if (typeof window === 'undefined') return;
    if (role !== 'client' && role !== 'livreur') return;
    if (localStorage.getItem(BKO_REMEMBER_DEVICE_KEY) === '0') return;
    try {
      const res = await apiFetch('/api/auth/remember-device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data?.autoLoginToken) {
          localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, data.autoLoginToken);
        }
      }
    } catch {
      // ignore non-critical network hiccup
    }
  }, []);

  // Authoritative session verification against /api/auth/me (with proactive refresh retry on 401)
  const hydrateUserFromSupabase = useCallback(
    async (
      userId: string,
      accessToken?: string,
      fallbackEmail?: string,
      metadata?: Record<string, any>
    ): Promise<UserProfile | null> => {
      const supabase = getSupabase();
      if (!supabase) return null;

      let effectiveToken = accessToken;

      // 1. Vérification serveur prioritaire (JWT + PostgreSQL public.profiles via service_role)
      if (effectiveToken) {
        try {
          let meRes = await apiFetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${effectiveToken}` },
          });

          // Si le JWT a expiré entre deux visites, tenter d'abord refreshSession() avant de déconnecter
          if (meRes.status === 401) {
            const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({ data: { session: null } }));
            if (refreshed?.session?.access_token) {
              effectiveToken = refreshed.session.access_token;
              lastVerifiedTokenRef.current = effectiveToken;
              meRes = await apiFetch('/api/auth/me', {
                headers: { Authorization: `Bearer ${effectiveToken}` },
              });
            }
          }

          if (meRes.status === 403) {
            const errBody = await meRes.json().catch(() => ({}));
            await supabase.auth.signOut().catch(() => {});
            resetAuthState({ clearAutoLogin: true });
            if (errBody?.error) {
              setAuthError(String(errBody.error));
            }
            return null;
          }
          if (meRes.status === 401) {
            await supabase.auth.signOut().catch(() => {});
            resetAuthState({ clearAutoLogin: false });
            return null;
          }
          if (meRes.ok) {
            const meData = await meRes.json();
            if (meData?.success && meData.profile) {
              const p = meData.profile as UserProfile;
              const jwtClaims = parseJwtClaimsUnsafe(effectiveToken);
              if (
                isBlockedGoogleSessionForRole({
                  role: p.role,
                  amr: jwtClaims?.amr,
                  appMetadata: jwtClaims?.app_metadata || metadata?.app_metadata,
                })
              ) {
                await supabase.auth.signOut().catch(() => {});
                resetAuthState({ clearAutoLogin: true });
                setAuthError(
                  'La connexion via Google est désactivée pour les Clients et Livreurs. Connectez-vous avec votre téléphone ou e-mail et votre mot de passe.'
                );
                return null;
              }
              if (p.is_active === false) {
                await supabase.auth.signOut().catch(() => {});
                resetAuthState({ clearAutoLogin: true });
                setAuthError('Ce compte a été désactivé par l’administration.');
                return null;
              }
              setCurrentUser(p);
              setActiveSpaceState(getAllowedSpaceForRole(p.role));
              setUserCourierProfile((meData.courier as CourierProfile) || null);
              setUserClientProfile((meData.client as ClientProfile) || null);

              if (p.role === 'livreur' && meData.courier) {
                apiFetch('/api/courier/presence', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${effectiveToken}`,
                  },
                  body: JSON.stringify({ isOnline: true }),
                }).catch(() => {});
              }
              return p;
            }
          }
        } catch {
          // fallback to direct RLS-filtered Supabase query below
        }
      }

      // 2. Fallback direct PostgreSQL RLS query (jamais depuis localStorage)
      const { data: profileData, error: profileErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (profileErr && profileErr.code !== 'PGRST116' && !isMissingTableError(profileErr)) {
        setAuthError('Impossible de vérifier votre profil utilisateur.');
      }

      const rawProfile = profileData as Record<string, any> | null;
      const resolvedRole: UserRole = (
        rawProfile?.role ||
        rawProfile?.app_role ||
        sanitizePublicSignupRole(metadata?.role)
      ) as UserRole;

      const resolvedUser: UserProfile = rawProfile
        ? ({
            id: rawProfile.id,
            email: rawProfile.email || fallbackEmail || '',
            full_name: rawProfile.full_name || metadata?.full_name || fallbackEmail?.split('@')[0] || 'Utilisateur',
            phone: rawProfile.phone || metadata?.phone || '',
            role: resolvedRole,
            is_active: rawProfile.is_active !== false,
            avatar_url: rawProfile.avatar_url,
            created_at: rawProfile.created_at || new Date().toISOString(),
            updated_at: rawProfile.updated_at,
          } as UserProfile)
        : {
            id: userId,
            email: fallbackEmail || '',
            full_name: metadata?.full_name || fallbackEmail?.split('@')[0] || 'Utilisateur',
            phone: metadata?.phone || '',
            role: sanitizePublicSignupRole(metadata?.role),
            is_active: true,
            created_at: new Date().toISOString(),
          };

      const jwtClaimsFallback = parseJwtClaimsUnsafe(effectiveToken);
      if (
        isBlockedGoogleSessionForRole({
          role: resolvedUser.role,
          amr: jwtClaimsFallback?.amr,
          appMetadata: jwtClaimsFallback?.app_metadata || metadata?.app_metadata,
        })
      ) {
        await supabase.auth.signOut().catch(() => {});
        resetAuthState({ clearAutoLogin: true });
        setAuthError(
          'La connexion via Google est désactivée pour les Clients et Livreurs. Connectez-vous avec votre téléphone ou e-mail et votre mot de passe.'
        );
        return null;
      }

      if (resolvedUser.is_active === false) {
        await supabase.auth.signOut().catch(() => {});
        resetAuthState({ clearAutoLogin: true });
        setAuthError('Ce compte est désactivé.');
        return null;
      }

      currentUserRef.current = resolvedUser;
      setCurrentUser(resolvedUser);
      setActiveSpaceState(getAllowedSpaceForRole(resolvedUser.role));

      if (resolvedUser.role === 'livreur') {
        const { data: courierData } = await supabase
          .from('couriers')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle();
        if (courierData) {
          setUserCourierProfile(courierData as CourierProfile);
          if (accessToken) {
            apiFetch('/api/courier/presence', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({ isOnline: true }),
            }).catch(() => {});
          }
        }
      } else if (resolvedUser.role === 'client') {
        const { data: clientData } = await supabase
          .from('clients')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle();
        if (clientData) {
          setUserClientProfile(clientData as ClientProfile);
        }
      }

      return resolvedUser;
    },
    [resetAuthState]
  );

  const performAutoLoginRecovery = useCallback(
    async (expectedUserId?: string | null): Promise<string | null> => {
      if (typeof window === 'undefined') return null;
      const supabase = getSupabase();
      const storedAutoToken = localStorage.getItem(BKO_AUTO_LOGIN_STORAGE_KEY);
      if (localStorage.getItem(BKO_REMEMBER_DEVICE_KEY) === '0' && !storedAutoToken) {
        return null;
      }

      try {
        const res = await apiFetch('/api/auth/auto-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(storedAutoToken ? { autoLoginToken: storedAutoToken } : {}),
        });

        if (res.status === 401 || res.status === 403) {
          localStorage.removeItem(BKO_AUTO_LOGIN_STORAGE_KEY);
          return null;
        }
        if (!res.ok) return null;

        const data = await res.json().catch(() => ({}));
        if (!data?.success) return null;

        const restoredUserId = data?.profile?.id ? String(data.profile.id) : null;
        if (expectedUserId && restoredUserId && restoredUserId !== expectedUserId) {
          return null;
        }

        if (data.autoLoginToken) {
          localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, data.autoLoginToken);
        }

        if (data.mode === 'supabase' && data.supabaseTokenHash && supabase) {
          const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
            token_hash: data.supabaseTokenHash,
            type: 'magiclink',
          });
          if (!otpErr && otpData?.session?.access_token && otpData.user) {
            if (expectedUserId && otpData.user.id !== expectedUserId) {
              return null;
            }
            localStorage.removeItem('BKO_SESSION_TOKEN');
            lastVerifiedTokenRef.current = otpData.session.access_token;
            setIsSupabaseAuth(true);
            const hydrated = await hydrateUserFromSupabase(
              otpData.user.id,
              otpData.session.access_token,
              otpData.user.email,
              otpData.user.user_metadata
            );
            return hydrated ? otpData.session.access_token : null;
          }
        }

        if ((data.mode === 'local' || data.mode === 'supabase_token') && data.token && data.profile) {
          lastVerifiedTokenRef.current = String(data.token);
          try {
            localStorage.setItem('BKO_SESSION_TOKEN', data.token);
          } catch {
            // Safari private / restricted storage fallback relies on lastVerifiedTokenRef
          }
          if (data.mode === 'supabase_token') {
            setIsSupabaseAuth(true);
          }
          const profile = data.profile as UserProfile;
          currentUserRef.current = profile;
          setCurrentUser(profile);
          setActiveSpaceState(getAllowedSpaceForRole(profile.role));
          setUserCourierProfile((data.courier as CourierProfile) || null);
          setUserClientProfile((data.client as ClientProfile) || null);
          return String(data.token);
        }
      } catch {
        // ignore transient network failure during background auto-login
      }
      return null;
    },
    [hydrateUserFromSupabase]
  );

  const getAuthToken = useCallback(async (options?: { forceRefresh?: boolean }): Promise<string | null> => {
    const forceRefresh = Boolean(options?.forceRefresh);
    const activeUser = currentUserRef.current;
    const expectedUserId = activeUser?.id || null;
    const supabase = getSupabase();

    if (forceRefresh) {
      lastVerifiedTokenRef.current = null;
    }

    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        const session = data?.session;
        if (session?.access_token) {
          const sbCheck = inspectClientAuthToken(session.access_token, expectedUserId);
          if (sbCheck.userMismatch) {
            // Another tab signed into a different account; never send the wrong user's token
            resetAuthState({ clearAutoLogin: false });
            setAuthError('Votre session a changé dans un autre onglet. Veuillez vous reconnecter.');
            return null;
          }
          if (!forceRefresh && sbCheck.usable && !isSupabaseTokenExpiringSoon(session.expires_at, Date.now(), 60)) {
            lastVerifiedTokenRef.current = session.access_token;
            return session.access_token;
          }
          // Try refreshing expiring/expired or server-rejected Supabase session transparently
          const { data: refreshed } = await supabase.auth
            .refreshSession()
            .catch(() => ({ data: { session: null } }));
          if (refreshed?.session?.access_token) {
            const refCheck = inspectClientAuthToken(refreshed.session.access_token, expectedUserId);
            if (refCheck.usable && (!forceRefresh || refreshed.session.access_token !== session.access_token)) {
              lastVerifiedTokenRef.current = refreshed.session.access_token;
              return refreshed.session.access_token;
            }
          } else if (!forceRefresh && sbCheck.usable) {
            // Refresh failed temporarily (e.g. offline blip), token itself isn't expired yet
            lastVerifiedTokenRef.current = session.access_token;
            return session.access_token;
          }
        }
      } catch {
        // ignore
      }
    }

    if (typeof window !== 'undefined') {
      try {
        if (forceRefresh) {
          localStorage.removeItem('BKO_SESSION_TOKEN');
        } else {
          const localToken = localStorage.getItem('BKO_SESSION_TOKEN');
          if (localToken) {
            const localCheck = inspectClientAuthToken(localToken, expectedUserId);
            if (localCheck.usable) {
              lastVerifiedTokenRef.current = localToken;
              return localToken;
            }
            if (localCheck.expired) {
              localStorage.removeItem('BKO_SESSION_TOKEN');
            }
          }
        }
      } catch {
        // ignore storage read error
      }
    }

    // In-memory verified token fallback for active session (e.g. strict Safari Private / iframe storage partitioning)
    if (!forceRefresh && activeUser && lastVerifiedTokenRef.current) {
      const memCheck = inspectClientAuthToken(lastVerifiedTokenRef.current, activeUser.id);
      if (memCheck.usable) {
        return lastVerifiedTokenRef.current;
      }
    }

    // If an active Client/Livreur session lost its token (e.g. expired on mobile wake), try single-flight auto-login
    if (activeUser) {
      let rememberDisabled = false;
      try {
        rememberDisabled =
          typeof window !== 'undefined' && localStorage.getItem(BKO_REMEMBER_DEVICE_KEY) === '0';
      } catch {
        rememberDisabled = false;
      }
      const canRecover =
        (activeUser.role === 'client' || activeUser.role === 'livreur') && !rememberDisabled;

      if (canRecover) {
        if (!tokenRecoveryPromiseRef.current) {
          tokenRecoveryPromiseRef.current = performAutoLoginRecovery(activeUser.id).finally(() => {
            tokenRecoveryPromiseRef.current = null;
          });
        }
        const recovered = await tokenRecoveryPromiseRef.current;
        if (recovered) {
          return recovered;
        }
      }

      // Session is definitively gone (e.g. logged out in another tab); exit stale dashboard cleanly
      resetAuthState({ clearAutoLogin: false });
      setAuthError('Votre session a expiré ou a été déconnectée. Veuillez vous reconnecter.');
    }

    return null;
  }, [performAutoLoginRecovery, resetAuthState]);

  // Restore verified session on startup (Supabase persistent session OR signed server token OR auto-login cookie/token)
  useEffect(() => {
    let active = true;
    const supabase = getSupabase();

    const attemptAutoLogin = async (): Promise<boolean> => {
      const recoveredToken = await performAutoLoginRecovery();
      return Boolean(recoveredToken);
    };

    const restoreSession = async () => {
      try {
        if (supabase) {
          const { data: { session }, error } = await supabase.auth.getSession();
          let activeSession = session;

          if (
            !error &&
            activeSession &&
            (!activeSession.access_token || isSupabaseTokenExpiringSoon(activeSession.expires_at))
          ) {
            const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({ data: { session: null } }));
            if (refreshed?.session) {
              activeSession = refreshed.session;
            }
          }

          if (!error && activeSession?.user && activeSession.access_token) {
            lastVerifiedTokenRef.current = activeSession.access_token;
            if (active) setIsSupabaseAuth(true);
            const hydrated = await hydrateUserFromSupabase(
              activeSession.user.id,
              activeSession.access_token,
              activeSession.user.email,
              activeSession.user.user_metadata
            );
            if (hydrated) {
              registerAutoLoginForSession(activeSession.access_token, hydrated.role);
              return;
            }
          }
        }

        // Local HMAC token session verification via /api/auth/me (tamper-proof)
        const serverToken = typeof window !== 'undefined' ? localStorage.getItem('BKO_SESSION_TOKEN') : null;
        if (serverToken) {
          const meRes = await apiFetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${serverToken}` },
          });
          if (meRes.ok) {
            const meData = await meRes.json();
            if (active && meData?.success && meData.profile) {
              const p = meData.profile as UserProfile;
              lastVerifiedTokenRef.current = serverToken;
              currentUserRef.current = p;
              setCurrentUser(p);
              setActiveSpaceState(getAllowedSpaceForRole(p.role));
              setUserCourierProfile((meData.courier as CourierProfile) || null);
              setUserClientProfile((meData.client as ClientProfile) || null);
              registerAutoLoginForSession(serverToken, p.role);
              return;
            }
          }
          if (meRes.status === 403) {
            resetAuthState({ clearAutoLogin: true });
            return;
          }
          // Jeton session expiré -> nettoyer uniquement BKO_SESSION_TOKEN, puis tenter auto-login
          clearAllBkoStorage(false);
        }

        // Reconnexion automatique sécurisée pour clients & livreurs déjà inscrits
        await attemptAutoLogin();
      } catch {
        // ignore network errors during initial check
      } finally {
        isRestoringSessionRef.current = false;
        if (active) setIsAuthLoading(false);
      }
    };

    isRestoringSessionRef.current = true;
    restoreSession();

    const handleVisibilityResume = () => {
      if (document.visibilityState !== 'visible' || !supabase) return;
      supabase.auth
        .getSession()
        .then(async ({ data }) => {
          if (data?.session && isSupabaseTokenExpiringSoon(data.session.expires_at)) {
            await supabase.auth.refreshSession().catch(() => {});
          }
        })
        .catch(() => {});
    };

    const handleStorageSync = (e: StorageEvent) => {
      if (!active || isRestoringSessionRef.current) return;
      const activeUser = currentUserRef.current;
      if (!activeUser) return;
      const isBkoTokenKey = e.key === 'BKO_SESSION_TOKEN' || e.key === null;
      const isSbAuthKey = Boolean(e.key && e.key.startsWith('sb-') && e.key.endsWith('-auth-token'));
      if (!isBkoTokenKey && !isSbAuthKey) return;

      void (async () => {
        if (supabase) {
          const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
          if (data?.session?.access_token) {
            const check = inspectClientAuthToken(data.session.access_token, activeUser.id);
            if (check.usable) return;
            resetAuthState({ clearAutoLogin: false });
            setAuthError('Votre session a changé dans un autre onglet. Veuillez vous reconnecter.');
            return;
          }
        }
        const bkoTok = typeof window !== 'undefined' ? localStorage.getItem('BKO_SESSION_TOKEN') : null;
        if (bkoTok && inspectClientAuthToken(bkoTok, activeUser.id).usable) {
          return;
        }
        resetAuthState({ clearAutoLogin: false });
        setAuthError('Votre session a été déconnectée dans un autre onglet. Veuillez vous reconnecter.');
      })();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorageSync);
    }

    if (!supabase) {
      return () => {
        active = false;
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityResume);
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('storage', handleStorageSync);
        }
      };
    }

    const { data: authListener } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT') {
        if (typeof window !== 'undefined') {
          if (window.location.pathname !== '/') {
            window.history.replaceState(null, '', '/');
          }
          window.dispatchEvent(
            new CustomEvent('bko-auth-navigate', { detail: { path: '/', reason: 'signout' } })
          );
        }
        resetAuthState({ clearAutoLogin: false });
        setIsAuthLoading(false);
        return;
      }
      if (event === 'INITIAL_SESSION' && isRestoringSessionRef.current) {
        return;
      }
      if (session?.user && session.access_token) {
        if (
          lastVerifiedTokenRef.current === session.access_token &&
          (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')
        ) {
          setIsAuthLoading(false);
          return;
        }
        lastVerifiedTokenRef.current = session.access_token;
        setIsSupabaseAuth(true);
        const hydrated = await hydrateUserFromSupabase(
          session.user.id,
          session.access_token,
          session.user.email,
          session.user.user_metadata
        );
        if (hydrated) {
          registerAutoLoginForSession(session.access_token, hydrated.role);
        }
        if (active) setIsAuthLoading(false);
      }
    });

    return () => {
      active = false;
      authListener?.subscription.unsubscribe();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityResume);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorageSync);
      }
    };
  }, [hydrateUserFromSupabase, performAutoLoginRecovery, registerAutoLoginForSession, resetAuthState]);

  const sendPhoneOtp: AuthContextType['sendPhoneOtp'] = async (
    phone,
    role = 'admin',
    purpose = 'admin_bind'
  ) => {
    setAuthError(null);
    if (purpose !== 'admin_bind' && role !== 'admin') {
      return {
        success: false,
        code: 'SMS_AUTH_DISABLED_FOR_CLIENTS_COURIERS',
        error: 'La connexion par SMS est réservée uniquement à l’administrateur.',
      };
    }

    const e164 = normalizePhoneE164(phone);
    if (!e164 || !validateMaliPhone(e164)) {
      return { success: false, error: 'Numéro de téléphone invalide (ex: +223 70 00 00 00).' };
    }

    const token = await getAuthToken();
    try {
      const res = await apiFetch('/api/auth/phone-otp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ phone: e164, role: 'admin', purpose: 'admin_bind' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return {
          success: false,
          code: data?.code || data?.error_code,
          error: data?.error || 'Impossible d’envoyer le code SMS administrateur.',
        };
      }
      return {
        success: true,
        challengeId: data.challengeId,
        maskedPhone: data.maskedPhone,
        resendCooldownSeconds: data.resendCooldownSeconds || 45,
      };
    } catch {
      return { success: false, error: 'Erreur réseau lors de l’envoi du SMS.' };
    }
  };

  const verifyPhoneOtp: AuthContextType['verifyPhoneOtp'] = async (
    challengeId,
    phone,
    code,
    options
  ) => {
    setAuthError(null);
    if (options?.purpose && options.purpose !== 'admin_bind') {
      return {
        success: false,
        error: 'La vérification SMS est réservée exclusivement à l’administrateur.',
      };
    }
    const e164 = normalizePhoneE164(phone);
    const cleanCode = code.trim();
    const token = await getAuthToken();

    try {
      const res = await apiFetch('/api/auth/phone-otp/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ challengeId, phone: e164 || phone.trim(), code: cleanCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.phoneVerificationToken) {
        return { success: false, error: data?.error || 'Code SMS invalide ou expiré.' };
      }
      return {
        success: true,
        phoneE164: data.phoneE164,
        phoneVerificationToken: data.phoneVerificationToken,
      };
    } catch {
      return { success: false, error: 'Erreur réseau lors de la vérification du code SMS.' };
    }
  };

  const signInClientOrCourier: AuthContextType['signInClientOrCourier'] = async (
    identifier,
    password,
    rememberMe = true
  ) => {
    setAuthError(null);
    const rawId = identifier.trim();
    if (!rawId) {
      return { success: false, error: 'Saisissez votre numéro de téléphone ou votre adresse e-mail.' };
    }
    const isEmail = rawId.includes('@');
    if (isEmail && !validateEmail(rawId.toLowerCase())) {
      return { success: false, error: 'Adresse e-mail invalide.' };
    }
    if (!isEmail && !validateMaliPhone(rawId)) {
      return { success: false, error: 'Numéro de téléphone invalide (ex: +223 70 00 00 00).' };
    }
    if (!password || password.length < 1) {
      return { success: false, error: 'Veuillez saisir votre mot de passe.' };
    }

    if (typeof window !== 'undefined') {
      localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, rememberMe ? '1' : '0');
      if (!rememberMe) {
        localStorage.removeItem(BKO_AUTO_LOGIN_STORAGE_KEY);
      }
    }

    const normalizedIdentifier = isEmail ? rawId.toLowerCase() : normalizePhoneE164(rawId);
    const supabase = getSupabase();

    // 1. Flux officiel Supabase Auth signInWithPassword (E-mail ou Téléphone E.164 + Mot de passe)
    if (supabase) {
      try {
        const { data: authData, error } = await supabase.auth.signInWithPassword(
          isEmail
            ? { email: normalizedIdentifier, password }
            : { phone: normalizedIdentifier, password }
        );

        if (!error && authData?.user && authData?.session?.access_token) {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('BKO_SESSION_TOKEN');
          }
          lastVerifiedTokenRef.current = authData.session.access_token;
          setIsSupabaseAuth(true);
          const hydrated = await hydrateUserFromSupabase(
            authData.user.id,
            authData.session.access_token,
            authData.user.email,
            {
              ...(authData.user.user_metadata || {}),
              app_metadata: authData.user.app_metadata,
            }
          );
          if (!hydrated) {
            return { success: false, error: 'Compte introuvable ou désactivé.' };
          }
          if (['admin', 'gestionnaire', 'comptable'].includes(hydrated.role)) {
            await supabase.auth.signOut().catch(() => {});
            resetAuthState({ clearAutoLogin: true });
            const msg = 'Ce portail est réservé aux Clients et Livreurs. Utilisez l’accès Administrateur.';
            setAuthError(msg);
            return { success: false, error: msg };
          }
          if (rememberMe && (hydrated.role === 'client' || hydrated.role === 'livreur')) {
            await registerAutoLoginForSession(authData.session.access_token, hydrated.role);
          }
          return { success: true, user: hydrated };
        }
      } catch {
        // Fallback serveur ci-dessous (ex: fournisseur Phone désactivé sur Supabase ou résolution téléphone -> e-mail)
      }
    }

    // 2. Fallback serveur /api/auth/client-login (résolution Téléphone -> GoTrue signInWithPassword, anti-force brute & mode local)
    try {
      const response = await apiFetch('/api/auth/client-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: normalizedIdentifier,
          password,
          rememberMe,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success) {
        const errText = data?.error || 'Identifiant ou mot de passe incorrect.';
        setAuthError(errText);
        return { success: false, error: errText };
      }

      if (data.mode === 'supabase' && data.token && data.refreshToken && supabase) {
        try {
          const { data: sessData } = await supabase.auth.setSession({
            access_token: data.token,
            refresh_token: data.refreshToken,
          });
          if (sessData?.session?.access_token && sessData.user) {
            if (typeof window !== 'undefined') {
              localStorage.removeItem('BKO_SESSION_TOKEN');
              if (data.autoLoginToken && rememberMe && ['client', 'livreur'].includes(data.profile?.role)) {
                localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
                localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, data.autoLoginToken);
              }
            }
            lastVerifiedTokenRef.current = sessData.session.access_token;
            setIsSupabaseAuth(true);
            const hydrated = await hydrateUserFromSupabase(
              sessData.user.id,
              sessData.session.access_token,
              sessData.user.email,
              sessData.user.user_metadata
            );
            if (hydrated) {
              if (rememberMe && !data.autoLoginToken && (hydrated.role === 'client' || hydrated.role === 'livreur')) {
                await registerAutoLoginForSession(sessData.session.access_token, hydrated.role);
              }
              return { success: true, user: hydrated };
            }
          }
        } catch {
          // Fallback to returned profile & token
        }
      }

      if (data.token && data.profile) {
        lastVerifiedTokenRef.current = String(data.token);
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('BKO_SESSION_TOKEN', data.token);
            if (data.autoLoginToken && rememberMe && (data.profile.role === 'client' || data.profile.role === 'livreur')) {
              localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
              localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, data.autoLoginToken);
            } else {
              localStorage.removeItem(BKO_AUTO_LOGIN_STORAGE_KEY);
            }
          } catch {
            // fallback relies on lastVerifiedTokenRef
          }
        }
        if (data.mode === 'supabase' || data.mode === 'supabase_token') {
          setIsSupabaseAuth(true);
        }
        const profile = data.profile as UserProfile;
        currentUserRef.current = profile;
        setCurrentUser(profile);
        setActiveSpaceState(getAllowedSpaceForRole(profile.role));
        setUserCourierProfile((data.courier as CourierProfile) || null);
        setUserClientProfile((data.client as ClientProfile) || null);
        return { success: true, user: profile };
      }

      return { success: false, error: 'Session de connexion incomplète.' };
    } catch (err: any) {
      const message = err?.message || 'Erreur réseau lors de la connexion.';
      setAuthError(message);
      return { success: false, error: message };
    }
  };

  const signInAdminTransition: AuthContextType['signInAdminTransition'] = async (email, password) => {
    setAuthError(null);
    const normalizedEmail = email.trim().toLowerCase();

    if (!validateEmail(normalizedEmail)) {
      return { success: false, error: 'Adresse e-mail administrateur invalide.' };
    }
    if (!password || password.length < 1) {
      return { success: false, error: 'Veuillez saisir votre mot de passe.' };
    }

    if (typeof window !== 'undefined') {
      localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '0');
      localStorage.removeItem(BKO_AUTO_LOGIN_STORAGE_KEY);
    }

    const supabase = getSupabase();
    if (supabase) {
      const { data: authData, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (!error && authData.user && authData.session?.access_token) {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('BKO_SESSION_TOKEN');
        }
        lastVerifiedTokenRef.current = authData.session.access_token;
        setIsSupabaseAuth(true);
        const hydrated = await hydrateUserFromSupabase(
          authData.user.id,
          authData.session.access_token,
          authData.user.email,
          authData.user.user_metadata
        );
        if (!hydrated) {
          return { success: false, error: 'Compte administrateur désactivé ou introuvable.' };
        }
        if (!['admin', 'gestionnaire', 'comptable'].includes(hydrated.role)) {
          await supabase.auth.signOut().catch(() => {});
          resetAuthState({ clearAutoLogin: true });
          const errMsg =
            'Accès réservé à l’administration. Les Clients & Livreurs doivent utiliser l’espace de connexion Client & Livreur.';
          setAuthError(errMsg);
          return { success: false, error: errMsg };
        }
        apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        return { success: true, user: hydrated };
      }
      if (error && error.message !== 'Invalid login credentials') {
        setAuthError(error.message);
        return { success: false, error: error.message };
      }
    }

    try {
      const response = await apiFetch('/api/auth/admin-transition-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });

      const resData = await response.json().catch(() => ({}));
      if (!response.ok || !resData.success) {
        const errText = resData.error || 'Identifiants administrateur invalides.';
        setAuthError(errText);
        return { success: false, error: errText };
      }

      if (resData.token) {
        lastVerifiedTokenRef.current = String(resData.token);
        localStorage.setItem('BKO_SESSION_TOKEN', resData.token);
      }
      localStorage.removeItem(BKO_AUTO_LOGIN_STORAGE_KEY);

      const profile = resData.profile as UserProfile;
      currentUserRef.current = profile;
      setCurrentUser(profile);
      setActiveSpaceState(getAllowedSpaceForRole(profile.role));
      setUserCourierProfile(null);
      setUserClientProfile(null);

      return { success: true, user: profile };
    } catch (err: any) {
      const message = err?.message || 'Erreur réseau lors de la connexion administrateur.';
      setAuthError(message);
      return { success: false, error: message };
    }
  };

  const signUpClient = async (data: ClientSignUpInput) => {
    setAuthError(null);
    const normalizedEmail = (data.email || '').trim().toLowerCase();

    if (!data.fullName.trim()) {
      return { success: false, error: 'Le nom complet est obligatoire.' };
    }
    if (!validateMaliPhone(data.phone)) {
      return { success: false, error: 'Numéro de téléphone malien valide requis (ex: +223 70 00 00 00).' };
    }
    if (normalizedEmail && !validateEmail(normalizedEmail)) {
      return { success: false, error: 'Adresse e-mail invalide.' };
    }
    const pwdCheck = validatePassword(data.password || '');
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.reason };
    }

    const safePhone = normalizePhoneE164(data.phone);
    const supabase = getSupabase();
    let resolvedUserId = generateUuid();
    let supabaseAccessToken: string | undefined;
    let serverSessionToken: string | undefined;
    const now = new Date().toISOString();

    if (supabase) {
      const srvRes = await apiFetch('/api/auth/supabase-register-client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: data.fullName.trim(),
          phone: safePhone,
          ...(normalizedEmail ? { email: normalizedEmail } : {}),
          password: data.password,
          commune: data.commune,
          quartier: data.quartier,
          addressDetails: data.addressDetails,
        }),
      });
      const srvJson = await srvRes.json().catch(() => ({}));

      if (!srvRes.ok) {
        const errText = srvJson?.error || 'Impossible de créer le compte client.';
        setAuthError(errText);
        return { success: false, error: errText };
      }

      if (srvJson.userId) {
        resolvedUserId = srvJson.userId;
      }

      if (srvJson.supabaseTokenHash) {
        const { data: otpData, error: otpErr } = await supabase.auth.verifyOtp({
          token_hash: srvJson.supabaseTokenHash,
          type: 'magiclink',
        });
        if (!otpErr && otpData.session?.access_token) {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('BKO_SESSION_TOKEN');
          }
          supabaseAccessToken = otpData.session.access_token;
          lastVerifiedTokenRef.current = supabaseAccessToken;
          setIsSupabaseAuth(true);
          if (otpData.user?.id) resolvedUserId = otpData.user.id;
        }
      }

      if (!supabaseAccessToken && srvJson.token) {
        serverSessionToken = srvJson.token;
        lastVerifiedTokenRef.current = String(srvJson.token);
        if (typeof window !== 'undefined') {
          localStorage.setItem('BKO_SESSION_TOKEN', srvJson.token);
          if (srvJson.autoLoginToken) {
            localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
            localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, srvJson.autoLoginToken);
          }
        }
        setIsSupabaseAuth(true);
      }
    }

    let serverProfile: UserProfile | null = null;
    if (!supabase) {
      try {
        const res = await apiFetch('/api/auth/register-client', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: data.fullName.trim(),
            phone: safePhone,
            ...(normalizedEmail ? { email: normalizedEmail } : {}),
            password: data.password,
            commune: data.commune,
            quartier: data.quartier,
          }),
        });
        const resJson = await res.json();
        if (!res.ok) {
          return { success: false, error: resJson.error || 'Échec de l’inscription client.' };
        }
        if (resJson.token) {
          lastVerifiedTokenRef.current = String(resJson.token);
          localStorage.setItem('BKO_SESSION_TOKEN', resJson.token);
        }
        if (resJson.autoLoginToken) {
          localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
          localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, resJson.autoLoginToken);
        }
        serverProfile = resJson.profile as UserProfile;
      } catch (err: any) {
        return { success: false, error: err?.message || 'Serveur inaccessible pour l’inscription.' };
      }
    }

    const newUser: UserProfile = {
      id: supabase ? resolvedUserId : serverProfile?.id || resolvedUserId,
      ...(normalizedEmail ? { email: normalizedEmail } : {}),
      full_name: data.fullName.trim(),
      phone: safePhone,
      role: 'client',
      is_active: true,
      phone_verified: false,
      auth_provider: 'local',
      created_at: now,
    };

    const newClientProfile: ClientProfile = {
      id: generateUuid(),
      user_id: newUser.id,
      full_name: newUser.full_name,
      phone: newUser.phone,
      email: newUser.email,
      commune: data.commune,
      quartier: data.quartier,
      address_details: data.addressDetails,
      total_orders_count: 0,
      total_spent_fcfa: 0,
      created_at: now,
    };

    if (supabase && supabaseAccessToken) {
      await hydrateUserFromSupabase(newUser.id, supabaseAccessToken, newUser.email, {
        full_name: newUser.full_name,
        phone: newUser.phone,
        role: 'client',
      });
      if (typeof window !== 'undefined') {
        localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
      }
      await registerAutoLoginForSession(supabaseAccessToken, 'client');
    } else if (supabase && serverSessionToken) {
      currentUserRef.current = newUser;
      setCurrentUser(newUser);
      setUserClientProfile(newClientProfile);
      setUserCourierProfile(null);
      setActiveSpaceState('client');
    } else {
      currentUserRef.current = newUser;
      setCurrentUser(newUser);
      setUserClientProfile(newClientProfile);
      setUserCourierProfile(null);
      setActiveSpaceState('client');
    }

    emitAuthSyncEvent('client_created', newClientProfile);
    return { success: true, user: newUser };
  };

  const signUpCourier = async (data: CourierSignUpInput) => {
    setAuthError(null);
    const normalizedEmail = (data.email || '').trim().toLowerCase();

    if (!data.fullName.trim() || !data.vehiclePlate.trim()) {
      return { success: false, error: 'Nom et immatriculation sont obligatoires.' };
    }
    if (!validateMaliPhone(data.phone)) {
      return { success: false, error: 'Numéro de téléphone malien valide requis.' };
    }
    if (normalizedEmail && !validateEmail(normalizedEmail)) {
      return { success: false, error: 'Adresse e-mail invalide.' };
    }
    const pwdCheck = validatePassword(data.password || '');
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.reason };
    }

    const safePhone = normalizePhoneE164(data.phone);
    const supabase = getSupabase();
    let resolvedUserId = generateUuid();
    let supabaseAccessToken: string | undefined;
    let serverSessionToken: string | undefined;
    let uploadedPhotoUrl = data.profilePhotoDataUrl;
    let uploadedIdUrl = data.idDocumentFileName;
    let uploadedLicenseUrl = data.driverLicenseFileName;
    const now = new Date().toISOString();

    if (supabase) {
      let persistedCourier: CourierProfile | null = null;

      const uploadToPrivateBucket = async (file: File | null | undefined, label: string, uid: string) => {
        if (!file) return undefined;
        const safeExt = file.name.split('.').pop() || 'bin';
        const path = `${uid}/${label}-${Date.now()}.${safeExt}`;
        const { error: upErr } = await supabase.storage
          .from('courier-documents')
          .upload(path, file, { upsert: true });
        if (upErr) {
          return file.name;
        }
        return path;
      };

      const srvRes = await apiFetch('/api/auth/supabase-register-courier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: data.fullName.trim(),
          phone: safePhone,
          ...(normalizedEmail ? { email: normalizedEmail } : {}),
          password: data.password,
          commune: data.commune,
          quartier: data.quartier,
          vehicleType: data.vehicleType,
          vehiclePlate: data.vehiclePlate.trim().toUpperCase(),
          ...(data.driverLicenseNumber?.trim()
            ? { driverLicenseNumber: data.driverLicenseNumber.trim().toUpperCase() }
            : {}),
          idDocumentType: data.idDocumentType,
          idDocumentNumber: data.idDocumentNumber.trim().toUpperCase(),
          idDocumentUrl: uploadedIdUrl,
          ...(uploadedLicenseUrl ? { driverLicenseUrl: uploadedLicenseUrl } : {}),
          profilePhotoUrl: uploadedPhotoUrl,
        }),
      });
      const srvJson = await srvRes.json().catch(() => ({}));

      if (!srvRes.ok) {
        const errText = srvJson?.error || 'Impossible de créer le dossier livreur.';
        setAuthError(errText);
        return { success: false, error: errText };
      }

      if (srvJson.userId) resolvedUserId = srvJson.userId;
      if (srvJson.courier) persistedCourier = srvJson.courier as CourierProfile;

      if (srvJson.supabaseTokenHash) {
        const { data: otpData } = await supabase.auth.verifyOtp({
          token_hash: srvJson.supabaseTokenHash,
          type: 'magiclink',
        });
        if (otpData?.session?.access_token) {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('BKO_SESSION_TOKEN');
          }
          supabaseAccessToken = otpData.session.access_token;
          lastVerifiedTokenRef.current = supabaseAccessToken;
          setIsSupabaseAuth(true);
          if (otpData.user?.id) resolvedUserId = otpData.user.id;
        }
      }

      if (!supabaseAccessToken && srvJson.token) {
        serverSessionToken = srvJson.token;
        lastVerifiedTokenRef.current = String(srvJson.token);
        if (typeof window !== 'undefined') {
          localStorage.setItem('BKO_SESSION_TOKEN', srvJson.token);
          if (srvJson.autoLoginToken) {
            localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
            localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, srvJson.autoLoginToken);
          }
        }
        setIsSupabaseAuth(true);
      }

      const activeCourierAuthToken = supabaseAccessToken || serverSessionToken;
      const readFileAsDataUrl = (file: File) =>
        new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(file);
        });

      const uploadViaServerEndpoint = async (
        file: File | null | undefined,
        docType: 'profile_photo' | 'id_document' | 'driver_license',
        token: string
      ): Promise<string | undefined> => {
        if (!file) return undefined;
        const dataUrl = await readFileAsDataUrl(file);
        if (!dataUrl) return undefined;
        const upRes = await apiFetch('/api/courier/upload-document', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ docType, dataUrl }),
        }).catch(() => null);
        if (!upRes || !upRes.ok) return undefined;
        const upJson = await upRes.json().catch(() => ({}));
        return typeof upJson?.path === 'string' ? upJson.path : undefined;
      };

      if (activeCourierAuthToken) {
        if (supabaseAccessToken) {
          const [pPath, idPath, licPath] = await Promise.all([
            uploadToPrivateBucket(data.profilePhotoFile, 'photo', resolvedUserId),
            uploadToPrivateBucket(data.idDocumentFile, 'piece-identite', resolvedUserId),
            uploadToPrivateBucket(data.driverLicenseFile, 'permis', resolvedUserId),
          ]);

          if (pPath || idPath || licPath) {
            if (pPath) uploadedPhotoUrl = pPath;
            if (idPath) uploadedIdUrl = idPath;
            if (licPath) uploadedLicenseUrl = licPath;

            const attachRes = await apiFetch('/api/courier/attach-documents', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${activeCourierAuthToken}`,
              },
              body: JSON.stringify({
                profilePhotoUrl: pPath,
                idDocumentUrl: idPath,
                driverLicenseUrl: licPath,
              }),
            });
            const attachJson = await attachRes.json().catch(() => ({}));
            if (attachRes.ok && attachJson?.courier) {
              persistedCourier = attachJson.courier as CourierProfile;
            }
          }
        } else if (serverSessionToken) {
          const [pPath, idPath, licPath] = await Promise.all([
            uploadViaServerEndpoint(data.profilePhotoFile, 'profile_photo', serverSessionToken),
            uploadViaServerEndpoint(data.idDocumentFile, 'id_document', serverSessionToken),
            uploadViaServerEndpoint(data.driverLicenseFile, 'driver_license', serverSessionToken),
          ]);
          if (pPath) uploadedPhotoUrl = pPath;
          if (idPath) uploadedIdUrl = idPath;
          if (licPath) uploadedLicenseUrl = licPath;
          if (persistedCourier) {
            persistedCourier = {
              ...persistedCourier,
              ...(pPath ? { profile_photo_url: pPath } : {}),
              ...(idPath ? { id_document_url: idPath } : {}),
              ...(licPath ? { driver_license_url: licPath } : {}),
            };
          }
        }
      } else if (!persistedCourier) {
        return {
          success: false,
          pendingConfirmation: true,
          error: 'Candidature transmise ! Veuillez vous connecter pour suivre votre validation.',
        };
      }

      if (persistedCourier) {
        if (supabaseAccessToken) {
          const hydrated = await hydrateUserFromSupabase(resolvedUserId, supabaseAccessToken, normalizedEmail || undefined, {
            full_name: data.fullName.trim(),
            phone: safePhone,
            role: 'livreur',
          });
          if (typeof window !== 'undefined') {
            localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
          }
          await registerAutoLoginForSession(supabaseAccessToken, 'livreur');
          emitAuthSyncEvent('courier_created', persistedCourier);
          return { success: true, user: hydrated || undefined, courier: persistedCourier };
        }
        const localUser: UserProfile = {
          id: resolvedUserId,
          ...(normalizedEmail ? { email: normalizedEmail } : {}),
          full_name: data.fullName.trim(),
          phone: safePhone,
          role: 'livreur',
          is_active: true,
          phone_verified: false,
          auth_provider: 'local',
          created_at: now,
        };
        currentUserRef.current = localUser;
        setCurrentUser(localUser);
        setUserCourierProfile(persistedCourier);
        setUserClientProfile(null);
        setActiveSpaceState('courier');
        emitAuthSyncEvent('courier_created', persistedCourier);
        return { success: true, user: localUser, courier: persistedCourier };
      }
    }

    let serverProfile: UserProfile | null = null;
    let serverCourier: CourierProfile | null = null;

    if (!supabase) {
      try {
        const res = await apiFetch('/api/auth/register-courier', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: data.fullName.trim(),
            phone: safePhone,
            ...(normalizedEmail ? { email: normalizedEmail } : {}),
            password: data.password,
            commune: data.commune,
            quartier: data.quartier,
            vehicleType: data.vehicleType,
            vehiclePlate: data.vehiclePlate.trim().toUpperCase(),
            ...(data.driverLicenseNumber?.trim()
              ? { driverLicenseNumber: data.driverLicenseNumber.trim().toUpperCase() }
              : {}),
            idDocumentType: data.idDocumentType,
            idDocumentNumber: data.idDocumentNumber.trim().toUpperCase(),
            idDocumentName: uploadedIdUrl,
            ...(uploadedLicenseUrl ? { driverLicenseFileName: uploadedLicenseUrl } : {}),
            profilePhotoUrl: uploadedPhotoUrl,
          }),
        });
        const resJson = await res.json();
        if (!res.ok) {
          return { success: false, error: resJson.error || 'Échec de l’inscription livreur.' };
        }
        if (resJson.token) {
          lastVerifiedTokenRef.current = String(resJson.token);
          localStorage.setItem('BKO_SESSION_TOKEN', resJson.token);
        }
        if (resJson.autoLoginToken) {
          localStorage.setItem(BKO_REMEMBER_DEVICE_KEY, '1');
          localStorage.setItem(BKO_AUTO_LOGIN_STORAGE_KEY, resJson.autoLoginToken);
        }
        serverProfile = resJson.profile || null;
        serverCourier = resJson.courier || null;
      } catch (err: any) {
        return { success: false, error: err?.message || 'Serveur inaccessible pour la candidature.' };
      }
    }

    const newUser: UserProfile = {
      id: supabase ? resolvedUserId : serverProfile?.id || resolvedUserId,
      ...(normalizedEmail ? { email: normalizedEmail } : {}),
      full_name: data.fullName.trim(),
      phone: safePhone,
      role: 'livreur',
      is_active: true,
      phone_verified: false,
      auth_provider: 'local',
      created_at: now,
    };

    const newCourierProfile: CourierProfile = {
      id: supabase ? generateUuid() : serverCourier?.id || generateUuid(),
      user_id: newUser.id,
      full_name: newUser.full_name,
      phone: newUser.phone,
      email: normalizedEmail || undefined,
      commune: data.commune,
      quartier: data.quartier,
      vehicle_type: data.vehicleType,
      vehicle_plate: data.vehiclePlate.trim().toUpperCase(),
      ...(data.driverLicenseNumber?.trim()
        ? { driver_license_number: data.driverLicenseNumber.trim().toUpperCase() }
        : {}),
      id_document_type: data.idDocumentType,
      id_document_number: data.idDocumentNumber.trim().toUpperCase(),
      id_document_url: uploadedIdUrl,
      ...(uploadedLicenseUrl ? { driver_license_url: uploadedLicenseUrl } : {}),
      profile_photo_url: uploadedPhotoUrl,
      status: 'en_attente',
      is_active: false, // Obligatoire jusqu'à validation par l'admin
      is_online: false,
      last_seen_at: now,
      commission_rate_percent: 80,
      total_deliveries: 0,
      total_earnings_fcfa: 0,
      created_at: now,
    };

    currentUserRef.current = newUser;
    setCurrentUser(newUser);
    setUserCourierProfile(newCourierProfile);
    setUserClientProfile(null);
    setActiveSpaceState('courier');

    emitAuthSyncEvent('courier_created', newCourierProfile);
    return { success: true, user: newUser, courier: newCourierProfile };
  };

  const signOut = async () => {
    const token = await getAuthToken();
    const wasCourier = currentUser?.role === 'livreur';

    if (typeof window !== 'undefined') {
      if (window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
      window.dispatchEvent(
        new CustomEvent('bko-auth-navigate', { detail: { path: '/', reason: 'signout' } })
      );
    }

    resetAuthState({ clearAutoLogin: true });
    setAuthError(null);

    if (token && wasCourier) {
      await apiFetch('/api/courier/presence', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isOnline: false }),
      }).catch(() => {});
    }

    await apiFetch('/api/auth/logout', {
      method: 'POST',
    }).catch(() => {});

    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch {
        // ignore
      }
    }
  };

  const updateCurrentUser = async (patch: Partial<Pick<UserProfile, 'full_name' | 'phone'>>) => {
    if (!currentUser) return;
    // Jamais de modification de rôle ou is_active depuis le navigateur
    const safePatch: Partial<UserProfile> = {};
    if (typeof patch.full_name === 'string') safePatch.full_name = patch.full_name;
    if (typeof patch.phone === 'string') safePatch.phone = patch.phone;

    const updated = { ...currentUser, ...safePatch };
    setCurrentUser(updated);

    const token = await getAuthToken();
    if (token) {
      const res = await apiFetch('/api/profile/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(safePatch),
      }).catch(() => null);
      if (res && !res.ok) {
        setAuthError('Échec de mise à jour du profil.');
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        allUsers: currentUser ? [currentUser] : [],
        activeSpace,
        isAuthenticated: Boolean(currentUser),
        isAuthLoading,
        isSupabaseAuth,
        authError,
        userCourierProfile,
        userClientProfile,
        getAuthToken,
        setActiveSpace,
        setUserCourierProfile,
        sendPhoneOtp,
        verifyPhoneOtp,
        signInClientOrCourier,
        signInAdminTransition,
        signUpClient,
        signUpCourier,
        signOut,
        updateCurrentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
