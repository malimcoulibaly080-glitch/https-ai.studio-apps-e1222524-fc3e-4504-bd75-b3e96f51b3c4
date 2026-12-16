import React, { useEffect, useState } from 'react';
import { useData } from '../../context/DataContext';
import { formatMaliDateISO, getMaliNowParts } from '../../lib/scheduling';
import { DeliverySlot, OrderDeliveryMode } from '../../types';
import { Calendar, Clock, Loader2, RefreshCw, Users, Zap, AlertCircle } from 'lucide-react';

interface ScheduleSelectorProps {
  deliveryMode: OrderDeliveryMode;
  onChangeDeliveryMode: (mode: OrderDeliveryMode) => void;
  selectedDate: string;
  onChangeDate: (date: string) => void;
  selectedSlotId: string | null;
  onChangeSlotId: (slotId: string | null) => void;
  onSlotsLoaded?: (slots: DeliverySlot[]) => void;
}

export const ScheduleSelector: React.FC<ScheduleSelectorProps> = ({
  deliveryMode,
  onChangeDeliveryMode,
  selectedDate,
  onChangeDate,
  selectedSlotId,
  onChangeSlotId,
  onSlotsLoaded,
}) => {
  const { fetchSchedulingAvailability, immediateAvailableCouriersCount } = useData();
  const [slots, setSlots] = useState<DeliverySlot[]>([]);
  const [maliToday, setMaliToday] = useState<string>(() => getMaliNowParts().dateIso);
  const [maliTime, setMaliTime] = useState<string>(() => getMaliNowParts().timeHHMM);
  const [liveImmediateCount, setLiveImmediateCount] = useState<number>(immediateAvailableCouriersCount);
  const [loading, setLoading] = useState(false);

  const loadAvailability = async (targetDate: string) => {
    setLoading(true);
    try {
      const res = await fetchSchedulingAvailability(targetDate);
      if (res.success) {
        setMaliToday(res.maliTodayDate);
        setMaliTime(res.maliNowTime);
        setLiveImmediateCount(res.immediateAvailableCouriersCount);
        setSlots(res.slots);
        onSlotsLoaded?.(res.slots);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAvailability(selectedDate);
  }, [selectedDate]);

  useEffect(() => {
    setLiveImmediateCount(immediateAvailableCouriersCount);
  }, [immediateAvailableCouriersCount]);

  const tomorrowIso = formatMaliDateISO(new Date(Date.now() + 86_400_000));
  const afterTomorrowIso = formatMaliDateISO(new Date(Date.now() + 2 * 86_400_000));

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            onChangeDeliveryMode('immediate');
            onChangeSlotId(null);
          }}
          className={`min-h-[72px] text-left p-3.5 rounded-2xl border transition flex flex-col justify-between gap-1.5 active:scale-[0.99] ${
            deliveryMode === 'immediate'
              ? 'bg-zinc-950 text-white border-[#FF4D00] ring-2 ring-[#FF4D00]/25'
              : 'bg-zinc-50 text-zinc-900 border-zinc-200 hover:border-zinc-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
              <Zap className="w-4 h-4 text-[#FF4D00]" />
              A. Livraison Immédiate
            </span>
            <span
              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md ${
                liveImmediateCount > 0
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-amber-500/15 text-amber-500'
              }`}
            >
              {liveImmediateCount} en ligne
            </span>
          </div>
          <p className={`text-[11px] ${deliveryMode === 'immediate' ? 'text-zinc-300' : 'text-zinc-600'}`}>
            Demande un livreur disponible immédiatement.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onChangeDeliveryMode('scheduled')}
          className={`min-h-[72px] text-left p-3.5 rounded-2xl border transition flex flex-col justify-between gap-1.5 active:scale-[0.99] ${
            deliveryMode === 'scheduled'
              ? 'bg-zinc-950 text-white border-[#FF4D00] ring-2 ring-[#FF4D00]/25'
              : 'bg-zinc-50 text-zinc-900 border-zinc-200 hover:border-zinc-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
              <Calendar className="w-4 h-4 text-[#FF4D00]" />
              B. Livraison Programmée
            </span>
            <span className="text-[10px] font-mono font-bold text-[#FF4D00]">UTC+0 Mali</span>
          </div>
          <p className={`text-[11px] ${deliveryMode === 'scheduled' ? 'text-zinc-300' : 'text-zinc-600'}`}>
            Choisissez la date et un créneau vérifié selon la disponibilité réelle des livreurs.
          </p>
        </button>
      </div>

      {deliveryMode === 'immediate' && liveImmediateCount === 0 && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Aucun livreur n’est actuellement signalé en ligne à cet instant. Votre commande restera en attente de prise en charge, ou vous pouvez programmer un créneau ultérieur.
          </span>
        </div>
      )}

      {deliveryMode === 'scheduled' && (
        <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-zinc-700 font-semibold">
              <Clock className="w-4 h-4 text-[#FF4D00]" />
              <span>
                Heure locale du Mali (UTC+0) :{' '}
                <strong className="font-mono text-zinc-950">
                  {maliToday} · {maliTime}
                </strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void loadAvailability(selectedDate)}
              disabled={loading}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-zinc-300 text-zinc-800 text-[11px] font-bold hover:border-[#FF4D00]"
            >
              {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3 text-[#FF4D00]" />}
              Actualiser créneaux
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              min={maliToday}
              value={selectedDate}
              onChange={(e) => {
                onChangeDate(e.target.value);
                onChangeSlotId(null);
              }}
              className="min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl text-xs font-mono font-bold text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
            {[
              { label: "Aujourd'hui", date: maliToday },
              { label: 'Demain', date: tomorrowIso },
              { label: 'Dans 2 jours', date: afterTomorrowIso },
            ].map((preset) => (
              <button
                key={preset.date}
                type="button"
                onClick={() => {
                  onChangeDate(preset.date);
                  onChangeSlotId(null);
                }}
                className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold border transition ${
                  selectedDate === preset.date
                    ? 'bg-zinc-950 text-white border-zinc-950'
                    : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="py-5 text-center text-xs text-zinc-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#FF4D00]" />
              Vérification des disponibilités réelles des livreurs...
            </div>
          ) : slots.length === 0 ? (
            <div className="p-4 rounded-xl bg-white border border-zinc-200 text-xs text-zinc-600 text-center space-y-1">
              <p className="font-bold text-zinc-900">Aucun créneau configuré pour le {selectedDate}</p>
              <p className="text-[11px]">
                L’administration n’a pas encore ouvert de créneau de livraison pour cette date ou choisissez une autre journée.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {slots.map((slot) => {
                const isSelected = selectedSlotId === slot.id;
                const bookable = Boolean(slot.is_bookable);
                return (
                  <button
                    key={slot.id}
                    type="button"
                    disabled={!bookable}
                    onClick={() => bookable && onChangeSlotId(slot.id)}
                    className={`p-3 rounded-xl border text-left transition flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'bg-zinc-950 text-white border-[#FF4D00] ring-2 ring-[#FF4D00]/25'
                        : bookable
                        ? 'bg-white text-zinc-950 border-zinc-200 hover:border-[#FF4D00]'
                        : 'bg-zinc-100 text-zinc-400 border-zinc-200 cursor-not-allowed opacity-75'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-extrabold text-xs">
                        {slot.label || `${slot.start_time} - ${slot.end_time}`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-bold font-mono tabular-nums ${
                          bookable
                            ? isSelected
                              ? 'text-emerald-400'
                              : 'text-emerald-700'
                            : 'text-rose-600'
                        }`}
                      >
                        <Users className="w-3 h-3" />
                        {bookable
                          ? `${slot.remaining_capacity} place(s) · ${slot.available_couriers_count} livreur(s)`
                          : 'Indisponible'}
                      </span>
                    </div>
                    {!bookable && slot.unavailable_reason && (
                      <p className="text-[10px] text-rose-600 font-semibold">{slot.unavailable_reason}</p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
