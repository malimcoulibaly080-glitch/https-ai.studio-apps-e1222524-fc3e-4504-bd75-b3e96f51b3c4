import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  MapPin,
  Clock,
  ShieldCheck,
  Wallet,
  Bike,
  Search,
  ArrowRight,
  Route,
} from 'lucide-react';
import {
  estimateBamakoDistanceAndDuration,
  estimateDeliveryFee,
} from '../../lib/zones';
import { BKO_BRAND_LOGO_SRC } from '../layout/BrandBackdrop';

interface PromoShowcaseBannerProps {
  onOpenTracking: () => void;
  onSelectAuthMode: (mode: 'login' | 'signup_client' | 'signup_courier') => void;
}

interface PromoCampaignSlide {
  id: string;
  tag: string;
  title: string;
  description: string;
  highlight: string;
  ctaLabel: string;
  ctaAction: 'tracking' | 'signup_client' | 'signup_courier';
  accentClass: string;
}

const PROMO_SLIDES: PromoCampaignSlide[] = [
  {
    id: 'bamako-express',
    tag: 'Réseau Urbain · Bamako',
    title: 'Livraison Express dans les 6 Communes & Périphérie',
    description:
      'Calcul instantané selon les rives du fleuve Niger (Hamdallaye, ACI 2000, Hippodrome, Badalabougou, Faladié, Kati et Sénou).',
    highlight: 'Dès 1 000 FCFA intra-commune',
    ctaLabel: 'Commander un coursier',
    ctaAction: 'signup_client',
    accentClass: 'text-orange-400',
  },
  {
    id: 'otp-security',
    tag: 'Sécurité Remise · OTP',
    title: 'Validation Certifiée par Code OTP à 4 Chiffres',
    description:
      'Chaque expédition génère un code secret remis uniquement au destinataire pour garantir la livraison en main propre.',
    highlight: 'Suivi public BKO-XXXX en direct',
    ctaLabel: 'Suivre un colis BKO-XXXX',
    ctaAction: 'tracking',
    accentClass: 'text-sky-400',
  },
  {
    id: 'mobile-payments',
    tag: 'Paiement Simple',
    title: 'Paiement en Espèces à la Remise',
    description:
      'Réglez vos courses directement en espèces à la collecte ou à la remise auprès du coursier, avec confirmation OTP.',
    highlight: 'Facturation claire en FCFA',
    ctaLabel: 'Créer un compte client',
    ctaAction: 'signup_client',
    accentClass: 'text-amber-400',
  },
  {
    id: 'courier-fleet',
    tag: 'Flotte BKO-Livraison',
    title: 'Devenez Livreur Agréé — 80 % de Commission',
    description:
      'Roulez en moto, tricycle, voiture ou camionnette à Bamako et percevez 80 % du tarif sur chaque livraison validée.',
    highlight: 'Motos · Tricycles · Utilitaires',
    ctaLabel: 'Postuler comme livreur',
    ctaAction: 'signup_courier',
    accentClass: 'text-emerald-400',
  },
];

interface RoutePreset {
  id: string;
  label: string;
  pickupLabel: string;
  deliveryLabel: string;
  pickupCommune: string;
  deliveryCommune: string;
}

const BAMAKO_ROUTE_PRESETS: RoutePreset[] = [
  {
    id: 'intra-c4',
    label: 'Intra-commune · ACI 2000',
    pickupLabel: 'Hamdallaye',
    deliveryLabel: 'ACI 2000',
    pickupCommune: 'Commune IV',
    deliveryCommune: 'Commune IV',
  },
  {
    id: 'same-bank',
    label: 'Même rive · Hippodrome → ACI',
    pickupLabel: 'Hippodrome (C.II)',
    deliveryLabel: 'ACI 2000 (C.IV)',
    pickupCommune: 'Commune II',
    deliveryCommune: 'Commune IV',
  },
  {
    id: 'cross-river',
    label: 'Traversée Fleuve · ACI → Badalabougou',
    pickupLabel: 'ACI 2000 (Rive Gauche)',
    deliveryLabel: 'Badalabougou (Rive Droite)',
    pickupCommune: 'Commune IV',
    deliveryCommune: 'Commune V',
  },
  {
    id: 'peripherie-kati',
    label: 'Périphérie · Centre → Kati / Sénou',
    pickupLabel: 'Centre Commercial (C.III)',
    deliveryLabel: 'Kati / Sénou',
    pickupCommune: 'Commune III',
    deliveryCommune: 'Périphérie',
  },
];

export const PromoShowcaseBanner: React.FC<PromoShowcaseBannerProps> = ({
  onOpenTracking,
  onSelectAuthMode,
}) => {
  const [slideIndex, setSlideIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [selectedRouteId, setSelectedRouteId] = useState<string>(BAMAKO_ROUTE_PRESETS[2].id);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (isPaused) return;
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % PROMO_SLIDES.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [isPaused]);

  const activeSlide = PROMO_SLIDES[slideIndex];
  const activeRoute =
    BAMAKO_ROUTE_PRESETS.find((r) => r.id === selectedRouteId) ?? BAMAKO_ROUTE_PRESETS[0];

  const routeMetrics = estimateBamakoDistanceAndDuration(
    activeRoute.pickupCommune,
    activeRoute.deliveryCommune
  );
  const routeFee = estimateDeliveryFee(
    activeRoute.pickupCommune,
    activeRoute.deliveryCommune,
    1
  );

  const handleSlideCta = (action: PromoCampaignSlide['ctaAction']) => {
    if (action === 'tracking') {
      onOpenTracking();
      return;
    }
    onSelectAuthMode(action);
  };

  return (
    <section
      aria-label="Campagne officielle et simulateur de courses BKO-Livraison"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="rounded-3xl bg-slate-900/90 backdrop-blur-md border border-slate-700/80 shadow-2xl overflow-hidden"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left Visual Stage: Crisp pure-white canvas showcasing official bklivraison artwork with realistic kinetic effects */}
        <div className="lg:col-span-5 relative bg-white flex flex-col justify-between p-4 sm:p-6 border-b lg:border-b-0 lg:border-r border-slate-200/90 overflow-hidden">
          {/* Dynamic diagonal speed-light sweep across white studio backdrop */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-orange-200/40 to-transparent animate-bko-sweep"
          />

          <div className="relative z-10 flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-[#00449E]">
            <span>Logistique Officielle · Bamako</span>
            <span className="font-mono text-[#FF4D00]">6 Communes + Périphérie</span>
          </div>

          {/* Center Animated Artwork */}
          <div className="relative z-10 my-2 sm:my-3 flex items-center justify-center overflow-hidden py-2">
            <div className="relative w-full max-w-[420px] animate-bko-van">
              {!logoFailed ? (
                <img
                  src={BKO_BRAND_LOGO_SRC}
                  alt="Logo officiel bklivraison avec utilitaire bleu en mouvement et marqueur de colis orange"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-full h-36 sm:h-44 object-contain scale-[1.42] select-none"
                />
              ) : (
                <div className="py-10 text-center font-black text-3xl sm:text-4xl tracking-tight">
                  <span className="text-[#FF4D00]">bk</span>
                  <span className="text-[#00449E]">livraison</span>
                </div>
              )}

              {/* Subtle floating route destination pin reflection accent */}
              <div
                aria-hidden="true"
                className="hidden sm:flex absolute top-1 right-2 w-6 h-6 rounded-full bg-[#FF4D00]/12 items-center justify-center animate-bko-pin"
              >
                <MapPin className="w-3.5 h-3.5 text-[#FF4D00]" />
              </div>
            </div>
          </div>

          {/* Road surface kinetic guide line + factual operational strip */}
          <div className="relative z-10 space-y-3">
            <svg
              aria-hidden="true"
              className="w-full h-3"
              viewBox="0 0 360 12"
              fill="none"
              preserveAspectRatio="none"
            >
              <line
                x1="0"
                y1="6"
                x2="360"
                y2="6"
                stroke="#00449E"
                strokeOpacity="0.22"
                strokeWidth="2"
              />
              <line
                x1="0"
                y1="6"
                x2="360"
                y2="6"
                stroke="#FF4D00"
                strokeWidth="2.5"
                strokeLinecap="round"
                className="animate-bko-route"
              />
            </svg>

            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-2 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">Tarifs FCFA</div>
                <div className="text-xs sm:text-sm font-extrabold text-[#00449E] tabular-nums">
                  1 000 – 3 000
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-2 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">Remise OTP</div>
                <div className="text-xs sm:text-sm font-extrabold text-[#FF4D00] tabular-nums">
                  Code 4 chiffres
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-2 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">Partenaire</div>
                <div className="text-xs sm:text-sm font-extrabold text-slate-800 tabular-nums">
                  80 % Course
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Stage: Promotional Spot Carousel + Live Bamako Route Simulator */}
        <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
          {/* Top Promotional Carousel */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-orange-400 font-semibold">
                {activeSlide.tag}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSlideIndex((prev) => (prev - 1 + PROMO_SLIDES.length) % PROMO_SLIDES.length)
                  }
                  aria-label="Annonce précédente"
                  className="p-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIndex((prev) => (prev + 1) % PROMO_SLIDES.length)}
                  aria-label="Annonce suivante"
                  className="p-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="min-h-[132px] sm:min-h-[118px] flex flex-col justify-between">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeSlide.id}
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -18 }}
                  transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-2"
                >
                  <h2 className="text-lg sm:text-2xl font-extrabold text-white tracking-tight leading-snug">
                    {activeSlide.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
                    {activeSlide.description}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                {activeSlide.id === 'otp-security' ? (
                  <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                ) : activeSlide.id === 'mobile-payments' ? (
                  <Wallet className="w-4 h-4 text-amber-400 shrink-0" />
                ) : activeSlide.id === 'courier-fleet' ? (
                  <Bike className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Route className="w-4 h-4 text-orange-400 shrink-0" />
                )}
                <span className={activeSlide.accentClass}>{activeSlide.highlight}</span>
              </div>

              <button
                type="button"
                onClick={() => handleSlideCta(activeSlide.ctaAction)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition shadow-md shadow-orange-950/40"
              >
                {activeSlide.ctaAction === 'tracking' ? (
                  <Search className="w-3.5 h-3.5" />
                ) : null}
                <span>{activeSlide.ctaLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Slide Progress Selectors */}
            <div className="grid grid-cols-4 gap-2 pt-1" role="tablist" aria-label="Diapositives promotionnelles">
              {PROMO_SLIDES.map((slide, idx) => {
                const isActive = idx === slideIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={slide.title}
                    onClick={() => setSlideIndex(idx)}
                    className={`h-1.5 rounded-full transition-all ${
                      isActive ? 'bg-orange-500' : 'bg-slate-700 hover:bg-slate-600'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {/* Bottom Interactive Dynamics: Real Bamako Zone Route & Tariff Simulator */}
          <div className="rounded-2xl bg-slate-950/85 border border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
                <MapPin className="w-4 h-4 text-orange-400 shrink-0" />
                <span>Simulateur Dynamique Bamako</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Calcul réel par commune &amp; rive
              </span>
            </div>

            {/* Interactive Route Presets */}
            <div className="flex flex-wrap gap-1.5">
              {BAMAKO_ROUTE_PRESETS.map((preset) => {
                const active = preset.id === activeRoute.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSelectedRouteId(preset.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                      active
                        ? 'bg-orange-600 text-white border-orange-500 shadow-xs'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Animated Courier Vector Path + Real Tariff Readout */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center pt-1">
              <div className="sm:col-span-7 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-300 font-medium">
                  <span className="truncate">{activeRoute.pickupLabel}</span>
                  <span className="text-orange-400 font-mono px-1">→</span>
                  <span className="truncate text-right">{activeRoute.deliveryLabel}</span>
                </div>

                <svg
                  aria-hidden="true"
                  className="w-full h-7"
                  viewBox="0 0 320 28"
                  fill="none"
                >
                  {/* Niger River crossing marker when route crosses banks */}
                  {routeMetrics.crossesRiver && (
                    <path
                      d="M160 2 C 154 10, 166 18, 160 26"
                      stroke="#38BDF8"
                      strokeOpacity="0.45"
                      strokeWidth="5"
                      strokeLinecap="round"
                    />
                  )}
                  <path
                    d="M14 14 Q 160 4 306 14"
                    stroke="#334155"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M14 14 Q 160 4 306 14"
                    stroke="#FF4D00"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    className="animate-bko-route"
                  />
                  <circle cx="14" cy="14" r="4.5" fill="#00449E" stroke="#FFFFFF" strokeWidth="1.5" />
                  <circle cx="306" cy="14" r="4.5" fill="#FF4D00" stroke="#FFFFFF" strokeWidth="1.5" />
                </svg>

                <p className="text-[11px] text-slate-400 truncate">
                  {routeMetrics.routeLabel}
                </p>
              </div>

              <div className="sm:col-span-5 grid grid-cols-3 gap-1.5 text-center bg-slate-900/90 border border-slate-800 rounded-xl p-2">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Distance</div>
                  <div className="text-xs font-bold text-white tabular-nums">
                    {routeMetrics.distanceKm} km
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase flex items-center justify-center gap-0.5">
                    <Clock className="w-2.5 h-2.5" /> Délai
                  </div>
                  <div className="text-xs font-bold text-slate-200 tabular-nums">
                    ~{routeMetrics.durationMin} min
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Tarif</div>
                  <div className="text-xs font-extrabold text-orange-400 tabular-nums">
                    {routeFee.toLocaleString('fr-FR')} F
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
