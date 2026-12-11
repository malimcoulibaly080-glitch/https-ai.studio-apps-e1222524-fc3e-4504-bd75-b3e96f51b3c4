import React, { useState } from 'react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Download, Share2, PlusSquare, X } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // If already installed in standalone mode, hide
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop flow
  if (isInstallable) {
    return (
      <button
        onClick={install}
        aria-label="Installer l'application BKO-Livraison"
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold shadow-md transition-all active:scale-95"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Installer l’App</span>
      </button>
    );
  }

  // iOS Safari flow (or user on iPhone)
  return (
    <>
      <button
        onClick={() => setShowIOSGuide(true)}
        aria-label="Installer sur iPhone"
        className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-all active:scale-95"
      >
        <Download className="w-3.5 h-3.5 text-orange-400" />
        <span className="hidden sm:inline">Installer sur iPhone</span>
      </button>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="relative w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl text-slate-100">
            <button
              onClick={() => setShowIOSGuide(false)}
              aria-label="Fermer le guide d'installation"
              className="absolute top-4 right-4 p-1 rounded-full text-slate-400 hover:text-white bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-orange-700 flex items-center justify-center text-white font-bold shadow-lg">
                BKO
              </div>
              <div>
                <h3 className="font-bold text-white text-base">Installer BKO-Livraison</h3>
                <p className="text-xs text-slate-400">Application PWA sur iPhone (iOS)</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 mb-4 leading-relaxed">
              Pour utiliser BKO-Livraison comme une véritable application native avec icône sur votre écran d’accueil :
            </p>

            <div className="space-y-3 text-xs bg-slate-950 p-3.5 rounded-xl border border-slate-800">
              <div className="flex items-start gap-2.5">
                <div className="p-1.5 rounded-lg bg-slate-800 text-orange-400 mt-0.5">
                  <Share2 className="w-4 h-4" />
                </div>
                <div>
                  <span className="font-semibold text-white">Étape 1 :</span> Appuyez sur le bouton{' '}
                  <strong className="text-orange-400">Partager</strong> dans la barre inférieure de Safari.
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <div className="p-1.5 rounded-lg bg-slate-800 text-orange-400 mt-0.5">
                  <PlusSquare className="w-4 h-4" />
                </div>
                <div>
                  <span className="font-semibold text-white">Étape 2 :</span> Faites défiler la liste vers le bas et touchez{' '}
                  <strong className="text-orange-400">Sur l’écran d’accueil</strong>.
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <div className="p-1.5 rounded-lg bg-slate-800 text-emerald-400 mt-0.5">
                  <Download className="w-4 h-4" />
                </div>
                <div>
                  <span className="font-semibold text-white">Étape 3 :</span> Touchez{' '}
                  <strong className="text-emerald-400">Ajouter</strong> en haut à droite.
                </div>
              </div>
            </div>

            <button
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full py-2.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold shadow-lg transition"
            >
              Compris !
            </button>
          </div>
        </div>
      )}
    </>
  );
};
