import React, { useState } from 'react';

export const BKO_BRAND_LOGO_SRC =
  '/assets/aistudio/80DE9554-AC80-4D01-B3A7-A0ADD9B7F595_53925645.png';

export const BrandBackdrop: React.FC = () => {
  const [imgError, setImgError] = useState(false);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#07142B] select-none"
    >
      {/* Royal Blue (#00449E) & Bamako Orange (#FF4D00) ambient horizon glows */}
      <div
        className="absolute -top-36 -left-24 w-[680px] h-[680px] rounded-full opacity-75 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(0, 68, 158, 0.72) 0%, rgba(0, 68, 158, 0.16) 55%, transparent 78%)',
        }}
      />
      <div
        className="absolute top-1/3 -right-28 w-[620px] h-[620px] rounded-full opacity-55 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(255, 77, 0, 0.48) 0%, rgba(234, 88, 12, 0.12) 55%, transparent 78%)',
        }}
      />

      {/* Subtle repeating architectural dot-grid suggesting Bamako city map */}
      <div
        className="absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage:
            'radial-gradient(rgba(148, 163, 184, 0.55) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Main Global Brand Canvas showcasing the official bklivraison artwork prominently */}
      <div className="absolute inset-0 flex items-center justify-center p-4 sm:p-10">
        <div className="relative w-full max-w-5xl animate-bko-backdrop opacity-55 sm:opacity-65">
          <div className="relative mx-auto rounded-[2.5rem] bg-white/95 px-6 py-8 sm:px-12 sm:py-10 shadow-[0_0_160px_rgba(255,255,255,0.22)] border border-white/60 overflow-hidden">
            {!imgError ? (
              <img
                src={BKO_BRAND_LOGO_SRC}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-auto max-h-[380px] object-contain mx-auto scale-[1.28]"
              />
            ) : (
              <div className="flex items-center justify-center gap-3 py-14 font-black text-4xl sm:text-6xl tracking-tight">
                <span className="text-[#FF4D00]">bk</span>
                <span className="text-[#00449E]">livraison</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Animated Bamako transit corridors across Niger river */}
      <svg
        className="absolute inset-0 w-full h-full opacity-45"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        <path
          d="M-60 660 C 260 560, 560 720, 920 560 C 1140 460, 1320 520, 1520 430"
          stroke="url(#bkoBackdropRouteGrad)"
          strokeWidth="3"
          strokeLinecap="round"
          className="animate-bko-route"
        />
        <path
          d="M-40 220 C 310 290, 640 140, 1020 240 C 1220 290, 1360 200, 1500 160"
          stroke="url(#bkoBackdropBlueGrad)"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="animate-bko-route"
        />
        <defs>
          <linearGradient id="bkoBackdropRouteGrad" x1="0" y1="0" x2="1440" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#00449E" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#FF4D00" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#00449E" stopOpacity="0.15" />
          </linearGradient>
          <linearGradient id="bkoBackdropBlueGrad" x1="0" y1="0" x2="1440" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#00449E" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#FF4D00" stopOpacity="0.3" />
          </linearGradient>
        </defs>
      </svg>

      {/* Balanced edge vignette scrim leaving center brand motif crisp while ensuring peripheral contrast */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 44%, rgba(7, 20, 43, 0.24) 0%, rgba(6, 14, 30, 0.58) 58%, rgba(2, 6, 23, 0.86) 100%)',
        }}
      />
    </div>
  );
};
