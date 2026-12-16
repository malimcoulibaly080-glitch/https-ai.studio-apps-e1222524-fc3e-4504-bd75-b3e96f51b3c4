import type { CourierAvailabilityWindow, CourierProfile, DeliverySlot } from '../types/index.ts';

export const MALI_TIMEZONE = 'Africa/Bamako'; // UTC+0 permanent (aucun changement d'heure)

export function formatMaliDateISO(date: Date = new Date()): string {
  const iso = new Intl.DateTimeFormat('en-CA', {
    timeZone: MALI_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return iso;
}

export function formatMaliDateTimeLabel(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  return (
    new Intl.DateTimeFormat('fr-FR', {
      timeZone: MALI_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d) + ' (UTC+0 Mali)'
  );
}

export function getMaliNowParts(now: Date = new Date()): {
  dateIso: string;
  timeHHMM: string;
  utcMs: number;
} {
  const dateIso = formatMaliDateISO(now);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MALI_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return {
    dateIso,
    timeHHMM: parts,
    utcMs: now.getTime(),
  };
}

export function normalizeHHMM(timeStr: string): string {
  const m = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return '';
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function parseMaliSlotBoundsUtc(
  slotDate: string,
  startTime: string,
  endTime: string
): { valid: boolean; startAtUtc?: string; endAtUtc?: string; error?: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
    return { valid: false, error: 'Format de date invalide (AAAA-MM-JJ attendu).' };
  }
  const s = normalizeHHMM(startTime);
  const e = normalizeHHMM(endTime);
  if (!s || !e) {
    return { valid: false, error: 'Heures de créneau invalides (HH:MM attendu).' };
  }
  const startIso = `${slotDate}T${s}:00.000Z`;
  const endIso = `${slotDate}T${e}:00.000Z`;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { valid: false, error: 'L’heure de fin doit être strictement postérieure à l’heure de début.' };
  }
  return {
    valid: true,
    startAtUtc: startIso,
    endAtUtc: endIso,
  };
}

export function isCourierEligibleForSlot(
  window: CourierAvailabilityWindow,
  slot: Pick<DeliverySlot, 'slot_date' | 'start_time' | 'end_time' | 'start_at_utc' | 'end_at_utc'>
): boolean {
  if (!window.is_available) return false;
  if (window.slot_date !== slot.slot_date) return false;
  const wStart = Date.parse(window.start_at_utc || `${window.slot_date}T${normalizeHHMM(window.start_time)}:00.000Z`);
  const wEnd = Date.parse(window.end_at_utc || `${window.slot_date}T${normalizeHHMM(window.end_time)}:00.000Z`);
  const sStart = Date.parse(slot.start_at_utc || `${slot.slot_date}T${normalizeHHMM(slot.start_time)}:00.000Z`);
  const sEnd = Date.parse(slot.end_at_utc || `${slot.slot_date}T${normalizeHHMM(slot.end_time)}:00.000Z`);
  if (![wStart, wEnd, sStart, sEnd].every(Number.isFinite)) return false;
  // Le livreur doit couvrir le créneau demandé (au moins chevauchement complet du créneau)
  return wStart <= sStart && wEnd >= sEnd;
}

export function computeRealSlotAvailability(params: {
  slots: DeliverySlot[];
  courierWindows: CourierAvailabilityWindow[];
  couriers: Pick<CourierProfile, 'id' | 'status' | 'is_active'>[];
  now?: Date;
  minLeadMinutes?: number;
}): DeliverySlot[] {
  const now = params.now ?? new Date();
  const minLeadMs = (params.minLeadMinutes ?? 15) * 60_000;
  const approvedCourierIds = new Set(
    (params.couriers || [])
      .filter((c) => c.status === 'approuve' && c.is_active !== false)
      .map((c) => c.id)
  );

  return (params.slots || []).map((slot) => {
    const startMs = Date.parse(slot.start_at_utc);
    const endMs = Date.parse(slot.end_at_utc);
    const isPastOrTooSoon = !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= now.getTime() || startMs < now.getTime() + minLeadMs;

    const matchingCourierIds = new Set<string>();
    for (const w of params.courierWindows || []) {
      if (!approvedCourierIds.has(w.courier_id)) continue;
      if (isCourierEligibleForSlot(w, slot)) {
        matchingCourierIds.add(w.courier_id);
      }
    }

    const availableCouriersCount = matchingCourierIds.size;
    // Jamais dépasser la réalité : min(capacité configurée par admin, livreurs réellement disponibles)
    const effectiveMaxCapacity = Math.min(Math.max(0, Number(slot.max_capacity || 0)), availableCouriersCount);
    const booked = Math.max(0, Number(slot.booked_count || 0));
    const remainingCapacity = Math.max(0, effectiveMaxCapacity - booked);

    let unavailableReason: string | undefined;
    if (!slot.is_active) {
      unavailableReason = 'Créneau désactivé par l’administration';
    } else if (isPastOrTooSoon) {
      unavailableReason = 'Créneau expiré ou délai trop court (heure locale Mali UTC+0)';
    } else if (availableCouriersCount === 0) {
      unavailableReason = 'Aucun livreur disponible sur ce créneau';
    } else if (remainingCapacity <= 0) {
      unavailableReason = 'Créneau complet (capacité maximale atteinte)';
    }

    return {
      ...slot,
      start_time: normalizeHHMM(slot.start_time) || slot.start_time,
      end_time: normalizeHHMM(slot.end_time) || slot.end_time,
      available_couriers_count: availableCouriersCount,
      remaining_capacity: remainingCapacity,
      is_bookable: slot.is_active && !isPastOrTooSoon && remainingCapacity > 0,
      unavailable_reason: unavailableReason,
    };
  });
}

export function countImmediateOnlineCouriers(
  couriers: Pick<CourierProfile, 'id' | 'status' | 'is_active' | 'is_online'>[]
): number {
  return (couriers || []).filter(
    (c) => c.status === 'approuve' && c.is_active !== false && c.is_online !== false
  ).length;
}
