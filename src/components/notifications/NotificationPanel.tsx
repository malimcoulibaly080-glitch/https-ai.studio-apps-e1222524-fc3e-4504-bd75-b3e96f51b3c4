import React from 'react';
import { useData } from '../../context/DataContext';
import {
  Bell,
  CheckCheck,
  Package,
  Truck,
  CreditCard,
  AlertCircle,
  X,
} from 'lucide-react';
import { NotificationType } from '../../types';

interface NotificationPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectOrder?: (orderId: string) => void;
}

export const NotificationPanel: React.FC<NotificationPanelProps> = ({
  isOpen,
  onClose,
  onSelectOrder,
}) => {
  const { notifications, markNotificationAsRead, markAllNotificationsAsRead } = useData();

  if (!isOpen) return null;

  const getNotificationIcon = (type: NotificationType) => {
    switch (type) {
      case 'nouvelle_commande':
        return <Package className="w-4 h-4 text-orange-400" />;
      case 'commande_affectee':
        return <Truck className="w-4 h-4 text-blue-400" />;
      case 'livraison_terminee':
        return <CheckCheck className="w-4 h-4 text-emerald-400" />;
      case 'paiement_recu':
        return <CreditCard className="w-4 h-4 text-emerald-400" />;
      case 'commande_refusee':
      case 'commande_annulee':
        return <AlertCircle className="w-4 h-4 text-rose-400" />;
      default:
        return <AlertCircle className="w-4 h-4 text-amber-400" />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-end p-4 sm:p-6 bg-black/60 backdrop-blur-xs animate-in fade-in">
      <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl text-slate-100 overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/70">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-orange-500" />
            <h3 className="font-bold text-sm text-white">Notifications Système</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={markAllNotificationsAsRead}
              className="text-[11px] text-orange-400 hover:underline font-medium"
            >
              Tout marquer lu
            </button>
            <button
              onClick={onClose}
              aria-label="Fermer le panneau"
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* List */}
        <div className="p-2 overflow-y-auto space-y-2 flex-1">
          {notifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Aucune notification pour le moment.
            </div>
          ) : (
            notifications.map((notif) => (
              <div
                key={notif.id}
                onClick={() => {
                  markNotificationAsRead(notif.id);
                  if (notif.order_id && onSelectOrder) {
                    onSelectOrder(notif.order_id);
                    onClose();
                  }
                }}
                className={`p-3 rounded-xl border text-xs cursor-pointer transition flex items-start gap-3 ${
                  notif.read
                    ? 'bg-slate-950/40 border-slate-850 text-slate-300'
                    : 'bg-slate-850 border-orange-500/30 text-white shadow-sm'
                }`}
              >
                <div className="p-2 rounded-lg bg-slate-900 shrink-0 mt-0.5">
                  {getNotificationIcon(notif.type)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-xs truncate">{notif.title}</span>
                    <span className="text-[10px] text-slate-500 whitespace-nowrap">
                      {new Date(notif.created_at).toLocaleTimeString('fr-FR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{notif.message}</p>
                </div>
                {!notif.read && (
                  <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0 mt-1" />
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
