import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { canAccessSpace } from '../../lib/security';
import {
  User,
  Bike,
  Shield,
  Search,
  LogIn,
} from 'lucide-react';

interface MobileBottomBarProps {
  onOpenTracking: () => void;
  onOpenAuth?: () => void;
}

export const MobileBottomBar: React.FC<MobileBottomBarProps> = ({ onOpenTracking, onOpenAuth }) => {
  const { currentUser, isAuthenticated, activeSpace, setActiveSpace } = useAuth();

  const roleSpaces = [
    {
      id: 'client' as const,
      label: 'Mon Espace',
      icon: <User className="w-5 h-5" />,
    },
    {
      id: 'courier' as const,
      label: 'Missions',
      icon: <Bike className="w-5 h-5" />,
    },
    {
      id: 'admin' as const,
      label: 'Admin',
      icon: <Shield className="w-5 h-5" />,
    },
  ].filter((s) => isAuthenticated && canAccessSpace(currentUser?.role, s.id));

  return (
    <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-zinc-950/95 backdrop-blur-md border-t border-zinc-800/90 text-zinc-300 safe-bottom">
      <div className="flex items-center justify-around h-16 px-2">
        {isAuthenticated ? (
          roleSpaces.map((s) => {
            const isActive = activeSpace === s.id;
            return (
              <button
                key={s.id}
                onClick={() => setActiveSpace(s.id)}
                className={`flex-1 min-h-[44px] flex flex-col items-center justify-center py-1 transition-all active:scale-95 ${
                  isActive ? 'text-[#FF4D00] font-extrabold' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className={`p-1 rounded-xl transition ${isActive ? 'bg-[#FF4D00]/15' : ''}`}>
                  {s.icon}
                </div>
                <span className="text-[11px] mt-0.5 tracking-tight">{s.label}</span>
              </button>
            );
          })
        ) : (
          <button
            onClick={onOpenAuth}
            className="flex-1 min-h-[44px] flex flex-col items-center justify-center py-1 text-[#FF4D00] font-extrabold transition-all active:scale-95"
          >
            <div className="p-1 rounded-xl bg-[#FF4D00]/15">
              <LogIn className="w-5 h-5" />
            </div>
            <span className="text-[11px] mt-0.5 tracking-tight">Connexion</span>
          </button>
        )}

        {/* Public tracking quick tab */}
        <button
          onClick={onOpenTracking}
          className="flex-1 min-h-[44px] flex flex-col items-center justify-center py-1 text-zinc-400 hover:text-white transition-all active:scale-95"
        >
          <div className="p-1 rounded-xl">
            <Search className="w-5 h-5 text-[#FF4D00]" />
          </div>
          <span className="text-[11px] mt-0.5 tracking-tight">Suivi Colis</span>
        </button>
      </div>
    </nav>
  );
};
