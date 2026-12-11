import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { canAccessSpace } from '../../lib/security';
import { PWAInstallButton } from './PWAInstallButton';
import {
  Bell,
  User,
  Shield,
  Bike,
  Search,
  ChevronDown,
  Menu,
  LogOut,
  UserPlus,
} from 'lucide-react';

interface NavbarProps {
  onOpenNotifications: () => void;
  onOpenTracking: () => void;
  onOpenAuth: () => void;
  onToggleMobileMenu?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onOpenNotifications,
  onOpenTracking,
  onOpenAuth,
  onToggleMobileMenu,
}) => {
  const { currentUser, isAuthenticated, activeSpace, setActiveSpace, signOut } = useAuth();
  const { unreadNotificationsCount } = useData();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const canClient = isAuthenticated && canAccessSpace(currentUser?.role, 'client');
  const canCourier = isAuthenticated && canAccessSpace(currentUser?.role, 'courier');
  const canAdmin = isAuthenticated && canAccessSpace(currentUser?.role, 'admin');

  const roleBadgeLabel =
    currentUser?.role === 'admin' || currentUser?.role === 'gestionnaire' || currentUser?.role === 'comptable'
      ? 'Administrateur'
      : currentUser?.role === 'livreur'
      ? 'Livreur'
      : 'Client';

  return (
    <header className="sticky top-0 z-40 bg-zinc-950/95 backdrop-blur-md border-b border-zinc-800/90 text-zinc-100 safe-top">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
        {/* Left: Mobile menu toggle + Logo */}
        <div className="flex items-center gap-3 min-w-0">
          {onToggleMobileMenu && (
            <button
              onClick={onToggleMobileMenu}
              aria-label="Ouvrir le menu"
              className="md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-900 transition"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}

          <div className="flex items-center gap-2.5 min-w-0">
            {!logoError ? (
              <div className="w-32 sm:w-40 h-9 sm:h-10 rounded-xl bg-white px-2 flex items-center justify-center shadow-sm border border-zinc-200/80 shrink-0 overflow-hidden">
                <img
                  src="/assets/aistudio/80DE9554-AC80-4D01-B3A7-A0ADD9B7F595_53925645.png"
                  alt="bklivraison"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoError(true)}
                  className="w-full h-full object-contain scale-[1.6]"
                />
              </div>
            ) : (
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#FF4D00] flex items-center justify-center font-black text-white text-xs sm:text-sm shadow-md shadow-orange-950/30 shrink-0">
                BKO
              </div>
            )}
            <div className="min-w-0 hidden md:block">
              <div className="text-[11px] text-zinc-300 font-bold tracking-wider uppercase truncate">
                Bamako Logistics OS
              </div>
            </div>
          </div>
        </div>

        {/* Center: RBAC-FILTERED SPACE BADGE (Strict role isolation) */}
        {isAuthenticated && currentUser && (
          <div className="hidden lg:flex items-center gap-1 bg-zinc-900 p-1 rounded-xl border border-zinc-800 text-xs font-semibold">
            {canClient && (
              <button
                onClick={() => setActiveSpace('client')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF4D00] hover:bg-orange-500 text-white shadow-xs transition whitespace-nowrap"
              >
                <User className="w-3.5 h-3.5" /> Espace Client
              </button>
            )}
            {canCourier && (
              <button
                onClick={() => setActiveSpace('courier')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF4D00] hover:bg-orange-500 text-white shadow-xs transition whitespace-nowrap"
              >
                <Bike className="w-3.5 h-3.5" /> Espace Livreur
              </button>
            )}
            {canAdmin && (
              <button
                onClick={() => setActiveSpace('admin')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF4D00] hover:bg-orange-500 text-white shadow-xs transition whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5" /> Administration et gestion de la plateforme
              </button>
            )}
          </div>
        )}

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Public Tracking quick button */}
          <button
            onClick={onOpenTracking}
            aria-label="Suivi Public"
            className="min-h-[40px] flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-700 hover:border-[#FF4D00]/60 transition whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5 text-[#FF4D00]" />
            <span className="hidden sm:inline">Suivi Public</span>
          </button>

          {/* PWA Install Button */}
          <PWAInstallButton />

          {/* Notifications Button (Authenticated users) */}
          {isAuthenticated && (
            <button
              onClick={onOpenNotifications}
              aria-label="Voir les notifications"
              className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-zinc-300 hover:text-white hover:bg-zinc-900 transition"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FF4D00] text-white text-[10px] font-bold font-mono tabular-nums flex items-center justify-center">
                  {unreadNotificationsCount}
                </span>
              )}
            </button>
          )}

          {/* User Account / Auth dropdown */}
          {isAuthenticated && currentUser ? (
            <div className="relative">
              <button
                onClick={() => setShowUserMenu(!showUserMenu)}
                className="min-h-[40px] flex items-center gap-1.5 pl-2 pr-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs transition"
              >
                <div className="w-6 h-6 rounded-lg bg-[#FF4D00]/20 text-[#FF4D00] flex items-center justify-center font-bold text-xs">
                  {currentUser.full_name?.charAt(0) || 'U'}
                </div>
                <div className="text-left hidden sm:block">
                  <div className="text-xs font-semibold text-white leading-tight truncate max-w-[110px]">
                    {currentUser.full_name?.split(' ')[0]}
                  </div>
                  <div className="text-[10px] font-bold text-[#FF4D00] uppercase">
                    {roleBadgeLabel}
                  </div>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
              </button>

              {showUserMenu && (
                <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl py-2 z-50 text-xs">
                  <div className="px-3.5 py-2.5 border-b border-zinc-800">
                    <div className="font-bold text-white truncate">{currentUser.full_name}</div>
                    <div className="text-[11px] text-zinc-400 truncate">{currentUser.email}</div>
                    <div className="mt-1 text-[10px] font-bold uppercase text-[#FF4D00]">
                      {roleBadgeLabel} · {activeSpace}
                    </div>
                  </div>

                  <div className="p-1.5 space-y-1">
                    {canAdmin && (
                      <button
                        onClick={() => {
                          setActiveSpace('admin');
                          setShowUserMenu(false);
                        }}
                        className="w-full min-h-[40px] flex items-center gap-2 px-2.5 py-2 rounded-xl text-orange-200 bg-[#FF4D00]/15 hover:bg-[#FF4D00]/25 border border-[#FF4D00]/30 transition font-semibold text-left"
                      >
                        <Shield className="w-3.5 h-3.5 shrink-0 text-[#FF4D00]" />
                        <span className="leading-tight">Administration et gestion de la plateforme</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        void signOut();
                        setShowUserMenu(false);
                      }}
                      className="w-full min-h-[40px] flex items-center gap-2 px-2.5 py-2 rounded-xl text-rose-400 hover:bg-rose-500/10 transition font-semibold"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Déconnexion</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#FF4D00] hover:bg-orange-500 text-white text-xs font-extrabold rounded-xl transition shadow-md shadow-orange-950/30 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Connexion</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
