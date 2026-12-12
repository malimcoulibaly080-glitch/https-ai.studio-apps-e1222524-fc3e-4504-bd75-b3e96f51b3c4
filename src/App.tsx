/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DataProvider } from './context/DataContext';
import { MapsProvider, useMaps } from './context/MapsContext';
import { AppSpace, canAccessSpace, getAllowedSpaceForRole } from './lib/security';
import { Navbar } from './components/layout/Navbar';
import { BrandBackdrop } from './components/layout/BrandBackdrop';
import { MobileBottomBar } from './components/layout/MobileBottomBar';
import { OfflineIndicator } from './components/layout/OfflineIndicator';
import { NotificationPanel } from './components/notifications/NotificationPanel';
import { PublicTrackingModal } from './components/tracking/PublicTrackingModal';
import { AuthModal, AuthFormContent } from './components/auth/AuthModal';
import { DynamicFaqSection } from './components/faq/DynamicFaqSection';
import { PromoShowcaseBanner } from './components/promo/PromoShowcaseBanner';
import { ShieldCheck, Bike, Package, Search, ShieldAlert, Loader2, Lock, Eye, EyeOff } from 'lucide-react';

// 3 Dedicated Commercial Spaces
import { ClientPortal } from './pages/client/ClientPortal';
import { CourierPortal } from './pages/courier/CourierPortal';
import { AdminPortal } from './pages/admin/AdminPortal';

function getSpaceFromPathname(pathname: string): AppSpace | null {
  const clean = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (clean === '/admin' || clean.startsWith('/admin/')) return 'admin';
  if (clean === '/livreur' || clean.startsWith('/livreur/') || clean === '/courier' || clean.startsWith('/courier/')) {
    return 'courier';
  }
  if (clean === '/client' || clean.startsWith('/client/')) return 'client';
  return null;
}

function getPathForSpace(space: AppSpace): string {
  if (space === 'admin') return '/admin';
  if (space === 'courier') return '/livreur';
  return '/client';
}

const MainAppContent: React.FC = () => {
  const { currentUser, isAuthenticated, isAuthLoading, activeSpace, setActiveSpace, signInAdminTransition } = useAuth();
  const { quotaExceeded } = useMaps();

  // Modals state
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isTrackingModalOpen, setIsTrackingModalOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authDefaultMode, setAuthDefaultMode] = useState<'login' | 'signup_client' | 'signup_courier'>('login');
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [adminLoginLoading, setAdminLoginLoading] = useState(false);
  const [adminLoginError, setAdminLoginError] = useState<string | null>(null);
  const authSectionRef = useRef<HTMLDivElement | null>(null);
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  // Listen to browser navigation (back/forward/direct URL changes) and explicit auth signout
  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname);
    };
    const handleAuthNavigate = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string; reason?: string }>).detail;
      const nextPath = detail?.path || window.location.pathname || '/';
      setCurrentPath(nextPath);
      if (detail?.reason === 'signout') {
        setAccessDeniedMessage(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('bko-auth-navigate', handleAuthNavigate);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('bko-auth-navigate', handleAuthNavigate);
    };
  }, []);

  // Strict server-verified route guard for /admin, /livreur, /client
  useEffect(() => {
    if (isAuthLoading) return;

    const requestedSpace = getSpaceFromPathname(currentPath);

    if (!isAuthenticated || !currentUser) {
      if (requestedSpace && requestedSpace !== 'admin') {
        setAccessDeniedMessage(
          'Accès refusé : veuillez vous connecter pour accéder à cet espace.'
        );
        if (window.location.pathname !== '/') {
          window.history.replaceState(null, '', '/');
          setCurrentPath('/');
        }
      }
      return;
    }

    const allowedSpace = getAllowedSpaceForRole(currentUser.role);
    const allowedPath = getPathForSpace(allowedSpace);

    if (requestedSpace && !canAccessSpace(currentUser.role, requestedSpace)) {
      setAccessDeniedMessage(
        requestedSpace === 'admin'
          ? 'Accès refusé (403) : vous n’êtes pas autorisé à accéder à l’espace administrateur.'
          : 'Accès refusé (403) : vous avez été redirigé vers votre espace autorisé.'
      );
      setActiveSpace(allowedSpace);
      if (window.location.pathname !== allowedPath) {
        window.history.replaceState(null, '', allowedPath);
        setCurrentPath(allowedPath);
      }
      return;
    }

    setAccessDeniedMessage(null);

    if (activeSpace !== allowedSpace) {
      setActiveSpace(allowedSpace);
    }

    if (window.location.pathname !== allowedPath) {
      window.history.replaceState(null, '', allowedPath);
      setCurrentPath(allowedPath);
    }
  }, [isAuthLoading, isAuthenticated, currentUser, activeSpace, currentPath, setActiveSpace]);

  const handleSelectAuthModeFromPromo = (mode: 'login' | 'signup_client' | 'signup_courier') => {
    setAuthDefaultMode(mode);
    authSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

    const isDirectAdminRoute = getSpaceFromPathname(currentPath) === 'admin';

  const handlePrivateAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminLoginLoading(true);
    setAdminLoginError(null);
    try {
      const res = await signInAdminTransition(adminEmail, adminPassword);
      if (!res.success) {
        setAdminLoginError(res.error || 'Identifiants administrateur invalides.');
      }
    } catch (err: any) {
      setAdminLoginError(err?.message || 'Erreur lors de la connexion administrateur.');
    } finally {
      setAdminLoginLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-transparent text-slate-100 flex flex-col font-sans pb-16 lg:pb-0">
      {/* Main Studio Brand Backdrop (official bklivraison visual + Bamako route motion) */}
      <BrandBackdrop />

      {/* Case A Google Maps Quota Defense Top Banner */}
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Top Navbar with RBAC-filtered Space Indicator & Controls */}
      <div className="relative z-40">
        <Navbar
          onOpenNotifications={() => setIsNotificationsOpen(true)}
          onOpenTracking={() => setIsTrackingModalOpen(true)}
          onOpenAuth={() => setIsAuthModalOpen(true)}
        />
      </div>

      {/* Explicit Access Denied Security Alert */}
      {accessDeniedMessage && (
        <div
          role="alert"
          className="relative z-20 bg-rose-500/15 backdrop-blur-md border-b border-rose-500/30 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3 max-w-7xl mx-auto w-full rounded-b-xl"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="font-semibold">{accessDeniedMessage}</span>
          </div>
          <button
            onClick={() => setAccessDeniedMessage(null)}
            className="text-rose-300 hover:text-white font-bold px-2"
            aria-label="Fermer l'alerte"
          >
            ×
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="relative z-10 flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
        {isAuthLoading ? (
          <div className="flex flex-col items-center justify-center py-24 text-center space-y-3">
            <Loader2 className="w-8 h-8 text-orange-500 animate-spin" />
            <p className="text-xs text-slate-300 font-medium">
              Vérification et connexion automatique sécurisée BKO-Livraison...
            </p>
          </div>
        ) : !isAuthenticated || !currentUser ? (
          isDirectAdminRoute ? (
            <div className="max-w-md mx-auto py-12">
              <div className="bg-slate-900/95 backdrop-blur-md border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between">
                  <span className="text-sm font-bold text-white flex items-center gap-2">
                    <Lock className="w-4 h-4 text-orange-500" />
                    Administration Privée
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      window.history.replaceState(null, '', '/');
                      setCurrentPath('/');
                    }}
                    className="text-xs text-slate-400 hover:text-white transition"
                  >
                    Accueil
                  </button>
                </div>
                <form onSubmit={handlePrivateAdminSubmit} className="p-6 space-y-4 text-xs">
                  {adminLoginError && (
                    <div
                      role="alert"
                      className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300"
                    >
                      {adminLoginError}
                    </div>
                  )}
                  <div>
                    <label htmlFor="bko-private-admin-email" className="text-slate-400 font-medium block mb-1">
                      E-mail Administrateur *
                    </label>
                    <input
                      id="bko-private-admin-email"
                      type="email"
                      autoComplete="email"
                      required
                      placeholder="admin@bko-livraison.ml"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="bko-private-admin-password" className="text-slate-400 font-medium block mb-1">
                      Mot de passe *
                    </label>
                    <div className="relative">
                      <input
                        id="bko-private-admin-password"
                        type={showAdminPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        placeholder="••••••••"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        className="w-full px-3 py-2.5 pr-10 bg-slate-950 border border-slate-800 rounded-xl text-white text-xs outline-hidden focus:border-orange-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPassword((prev) => !prev)}
                        aria-label="Afficher ou masquer le mot de passe"
                        className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
                      >
                        {showAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={adminLoginLoading}
                    className="w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white font-bold text-xs transition"
                  >
                    {adminLoginLoading ? 'Vérification...' : 'Se connecter'}
                  </button>
                </form>
              </div>
            </div>
          ) : (
          <div className="space-y-6 py-2 sm:py-4">
            {/* Animated Official Promotional Hero & Live Bamako Route Dynamics */}
            <PromoShowcaseBanner
              onOpenTracking={() => setIsTrackingModalOpen(true)}
              onSelectAuthMode={handleSelectAuthModeFromPromo}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Brand & Operational Overview */}
              <div className="lg:col-span-6 space-y-5">
                <div className="p-5 sm:p-6 rounded-2xl bg-slate-950/82 backdrop-blur-md border border-slate-800/80 shadow-xl space-y-4">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-orange-500/15 border border-orange-500/30 text-orange-300 text-xs font-semibold">
                    <ShieldCheck className="w-4 h-4" /> Plateforme Logistique Commerciale — Bamako, Mali
                  </div>

                  <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white leading-tight">
                    Expéditions Urbaines Express dans les{' '}
                    <span className="text-orange-500">6 Communes de Bamako</span>
                  </h1>

                  <p className="text-sm text-slate-200 leading-relaxed">
                    Commandez un coursier en quelques secondes, suivez votre colis en temps réel avec code OTP de remise certifié, ou rejoignez notre flotte de livreurs agréés.
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      onClick={() => setIsTrackingModalOpen(true)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold rounded-xl transition"
                    >
                      <Search className="w-4 h-4 text-orange-400" /> Suivre un Colis (BKO-XXXX)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-4 bg-slate-900/92 backdrop-blur-md border border-slate-800 rounded-2xl space-y-1.5">
                    <Package className="w-5 h-5 text-orange-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">Espace Client</h3>
                    <p className="text-xs text-slate-300">
                      Devis immédiat en FCFA selon la rive du fleuve Niger, suivi en direct et code OTP sécurisé.
                    </p>
                  </div>
                  <div className="p-4 bg-slate-900/92 backdrop-blur-md border border-slate-800 rounded-2xl space-y-1.5">
                    <Bike className="w-5 h-5 text-emerald-400" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">Espace Livreur</h3>
                    <p className="text-xs text-slate-300">
                      Dépôt de dossier complet, validation administrative et accès aux courses disponibles (80% commission).
                    </p>
                  </div>
                </div>

                {/* Dynamic Gemini FAQ Section below Operational Overview */}
                <DynamicFaqSection />
              </div>

              {/* Embedded Auth Card (Login / Client Signup / Courier Application) */}
              <div
                ref={authSectionRef}
                className="lg:col-span-6 bg-slate-900/95 backdrop-blur-md border border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
              >
                <div className="px-6 py-4 border-b border-slate-800 bg-slate-950/75 flex items-center justify-between">
                  <span className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-orange-500" />
                    Accès Personnel & Inscriptions
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 uppercase">Connexion Sécurisée</span>
                </div>
                <AuthFormContent
                  key={authDefaultMode}
                  defaultMode={authDefaultMode}
                  onSuccess={() => setAccessDeniedMessage(null)}
                />
              </div>
            </div>
          </div>
          )
        ) : (
          <>
            {activeSpace === 'client' && canAccessSpace(currentUser.role, 'client') && <ClientPortal />}
            {activeSpace === 'courier' && canAccessSpace(currentUser.role, 'courier') && <CourierPortal />}
            {activeSpace === 'admin' && canAccessSpace(currentUser.role, 'admin') && <AdminPortal />}
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation for iPhone */}
      <div className="relative z-40">
        <MobileBottomBar
          onOpenTracking={() => setIsTrackingModalOpen(true)}
          onOpenAuth={() => setIsAuthModalOpen(true)}
        />
      </div>

      {/* Modals & Overlays */}
      <PublicTrackingModal
        isOpen={isTrackingModalOpen}
        onClose={() => setIsTrackingModalOpen(false)}
      />

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => {
          setIsAuthModalOpen(false);
          setAccessDeniedMessage(null);
        }}
      />

      <NotificationPanel
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
      />

      {/* Offline Alert Indicator */}
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <MapsProvider>
        <AuthProvider>
          <DataProvider>
            <MainAppContent />
          </DataProvider>
        </AuthProvider>
      </MapsProvider>
    </MotionConfig>
  );
}
