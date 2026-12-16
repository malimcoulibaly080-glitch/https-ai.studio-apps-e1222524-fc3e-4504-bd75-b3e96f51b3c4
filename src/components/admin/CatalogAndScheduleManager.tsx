import React, { useState } from 'react';
import { useData } from '../../context/DataContext';
import { formatMaliDateISO, getMaliNowParts } from '../../lib/scheduling';
import {
  CalendarClock,
  CheckCircle2,
  FolderPlus,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
  AlertTriangle,
  Users,
} from 'lucide-react';
import type { ItemCategory, ProhibitedSeverity } from '../../types';

export const CatalogAndScheduleManager: React.FC = () => {
  const {
    itemCategories,
    prohibitedItems,
    deliverySlots,
    courierAvailabilityWindows,
    couriers,
    saveItemCategory,
    saveProhibitedItem,
    deleteProhibitedItem,
    saveAdminSlot,
    deleteAdminSlot,
  } = useData();

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Category form state
  const [catLabel, setCatLabel] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catRequiresInspection, setCatRequiresInspection] = useState(false);
  const [catSaving, setCatSaving] = useState(false);

  // Prohibited item form state
  const [prohTitle, setProhTitle] = useState('');
  const [prohReason, setProhReason] = useState('Objet interdit au transport');
  const [prohSeverity, setProhSeverity] = useState<ProhibitedSeverity>('bloquant');
  const [prohKeywords, setProhKeywords] = useState('');
  const [prohDesc, setProhDesc] = useState('');
  const [prohSaving, setProhSaving] = useState(false);

  // Delivery slot form state (UTC+0 Mali)
  const maliNow = getMaliNowParts();
  const [slotDate, setSlotDate] = useState(() => formatMaliDateISO());
  const [slotStart, setSlotStart] = useState('09:00');
  const [slotEnd, setSlotEnd] = useState('12:00');
  const [slotLabel, setSlotLabel] = useState('Matinée (09h–12h)');
  const [slotCapacity, setSlotCapacity] = useState(3);
  const [slotSaving, setSlotSaving] = useState(false);

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catLabel.trim()) return;
    setCatSaving(true);
    setFeedback(null);
    const res = await saveItemCategory({
      label: catLabel.trim(),
      description: catDesc.trim() || undefined,
      requires_inspection: catRequiresInspection,
      is_active: true,
      sort_order: itemCategories.length + 1,
    });
    setCatSaving(false);
    if (res.success) {
      setCatLabel('');
      setCatDesc('');
      setCatRequiresInspection(false);
      setFeedback({ type: 'success', text: 'Catégorie enregistrée dans le catalogue.' });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Impossible d’enregistrer cette catégorie.' });
    }
  };

  const handleToggleCategory = async (cat: ItemCategory, field: 'is_active' | 'requires_inspection') => {
    setFeedback(null);
    const res = await saveItemCategory({
      id: cat.id,
      slug: cat.slug,
      label: cat.label,
      description: cat.description,
      is_active: field === 'is_active' ? !cat.is_active : cat.is_active,
      requires_inspection: field === 'requires_inspection' ? !cat.requires_inspection : cat.requires_inspection,
      sort_order: cat.sort_order,
    });
    if (!res.success) {
      setFeedback({ type: 'error', text: res.error || 'Erreur lors de la mise à jour.' });
    }
  };

  const handleAddProhibitedRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prohTitle.trim()) return;
    setProhSaving(true);
    setFeedback(null);
    const keywords = prohKeywords
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await saveProhibitedItem({
      title: prohTitle.trim(),
      category_reason: prohReason.trim() || 'Article réglementé',
      severity: prohSeverity,
      keywords,
      description: prohDesc.trim() || undefined,
      is_active: true,
    });
    setProhSaving(false);
    if (res.success) {
      setProhTitle('');
      setProhKeywords('');
      setProhDesc('');
      setFeedback({ type: 'success', text: 'Règle de contrôle marchandise ajoutée.' });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Impossible d’ajouter la règle.' });
    }
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSlotSaving(true);
    setFeedback(null);
    const res = await saveAdminSlot({
      slot_date: slotDate,
      start_time: slotStart,
      end_time: slotEnd,
      label: slotLabel.trim() || `${slotStart} – ${slotEnd}`,
      max_capacity: Math.max(1, Number(slotCapacity) || 1),
      is_active: true,
    });
    setSlotSaving(false);
    if (res.success) {
      setFeedback({
        type: 'success',
        text: `Créneau ${slotDate} (${slotStart}–${slotEnd} UTC+0) enregistré.`,
      });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Impossible d’enregistrer ce créneau.' });
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-zinc-950 border-emerald-500/50 text-emerald-300'
              : 'bg-zinc-950 border-rose-500/50 text-rose-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-zinc-400 hover:text-white font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* SECTION 1: CRÉNEAUX PROGRAMMÉS & DISPONIBILITÉS LIVREURS (MALI UTC+0) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreateSlot}
          className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-[#FF4D00]" />
                Créneaux Programmés (UTC+0 Mali)
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                La capacité réelle réservable ne dépasse jamais le nombre de livreurs disponibles.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-zinc-950 text-white font-mono text-[11px] font-bold">
              Bamako {maliNow.timeHHMM} UTC+0
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label htmlFor="admin-slot-date" className="font-bold text-zinc-700 block mb-1">
                Date (UTC+0)
              </label>
              <input
                id="admin-slot-date"
                type="date"
                required
                min={maliNow.dateIso}
                value={slotDate}
                onChange={(e) => setSlotDate(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono"
              />
            </div>
            <div>
              <label htmlFor="admin-slot-start" className="font-bold text-zinc-700 block mb-1">
                Début
              </label>
              <input
                id="admin-slot-start"
                type="time"
                required
                value={slotStart}
                onChange={(e) => setSlotStart(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono"
              />
            </div>
            <div>
              <label htmlFor="admin-slot-end" className="font-bold text-zinc-700 block mb-1">
                Fin
              </label>
              <input
                id="admin-slot-end"
                type="time"
                required
                value={slotEnd}
                onChange={(e) => setSlotEnd(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label htmlFor="admin-slot-label" className="font-bold text-zinc-700 block mb-1">
                Libellé affiché au client
              </label>
              <input
                id="admin-slot-label"
                type="text"
                value={slotLabel}
                onChange={(e) => setSlotLabel(e.target.value)}
                placeholder="Ex: Matinée (09h–12h)"
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl"
              />
            </div>
            <div>
              <label htmlFor="admin-slot-cap" className="font-bold text-zinc-700 block mb-1">
                Plafond max de commandes
              </label>
              <input
                id="admin-slot-cap"
                type="number"
                min={1}
                max={100}
                value={slotCapacity}
                onChange={(e) => setSlotCapacity(Math.max(1, Number(e.target.value) || 1))}
                className="w-full min-h-[40px] px-3 py-2 bg-zinc-50 border border-zinc-300 rounded-xl font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={slotSaving}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#FF4D00] hover:bg-orange-500 disabled:opacity-50 text-white rounded-2xl text-xs font-extrabold transition"
          >
            <Plus className="w-4 h-4" />
            {slotSaving ? 'Création...' : 'Publier le créneau programmé'}
          </button>

          <div className="space-y-2 pt-3 border-t border-zinc-200">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
              Créneaux configurés ({deliverySlots.length})
            </h3>
            {deliverySlots.length === 0 ? (
              <p className="text-xs text-zinc-500 py-2">
                Aucun créneau programmé configuré pour le moment.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {deliverySlots.map((slot) => (
                  <div
                    key={slot.id}
                    className="p-3 bg-zinc-50 border border-zinc-200 rounded-2xl flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-zinc-950">
                        {slot.slot_date} · {slot.start_time}–{slot.end_time}
                        {slot.label ? ` · ${slot.label}` : ''}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-600 mt-0.5">
                        <span>
                          Livreurs dispo : <strong className="text-zinc-950">{slot.available_couriers_count ?? 0}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Réservés : <strong className="text-zinc-950">{slot.booked_count}</strong> / {slot.max_capacity}
                        </span>
                        <span>·</span>
                        <span
                          className={
                            slot.is_bookable ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'
                          }
                        >
                          {slot.is_bookable
                            ? `${slot.remaining_capacity ?? 0} place(s) ouverte(s)`
                            : slot.unavailable_reason || 'Indisponible'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteAdminSlot(slot.id)}
                      aria-label={`Supprimer créneau ${slot.slot_date} ${slot.start_time}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50 border border-rose-200 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </form>

        {/* Couriers availability overview */}
        <div className="bg-zinc-950 text-white border border-zinc-800 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold flex items-center gap-2">
              <Users className="w-5 h-5 text-[#FF4D00]" />
              Disponibilités déclarées par les livreurs ({courierAvailabilityWindows.length})
            </h2>
          </div>
          <p className="text-xs text-zinc-400">
            Seuls les livreurs approuvés ayant activé une plage horaire couvrant le créneau augmentent la capacité réelle réservable.
          </p>

          {courierAvailabilityWindows.length === 0 ? (
            <div className="p-6 rounded-2xl bg-zinc-900 border border-zinc-800 text-center text-xs text-zinc-400">
              Aucun livreur n&apos;a encore déclaré de disponibilité programmée.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {courierAvailabilityWindows.map((w) => {
                const courier = couriers.find((c) => c.id === w.courier_id);
                return (
                  <div
                    key={w.id}
                    className="p-3.5 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">
                        {courier?.full_name || w.courier_id}{' '}
                        <span className="text-[11px] font-mono text-zinc-400">
                          ({courier?.vehicle_type || 'moto'})
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-[#FF4D00] mt-0.5">
                        {w.slot_date} · {w.start_time} – {w.end_time} UTC+0
                      </div>
                      {w.notes && <p className="text-[11px] text-zinc-400 truncate mt-0.5">{w.notes}</p>}
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase shrink-0 ${
                        w.is_available
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                      }`}
                    >
                      {w.is_available ? 'Disponible' : 'Indisponible'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: CATÉGORIES D'ARTICLES & SÉCURITÉ DES MARCHANDISES */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Catégories */}
        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
          <div>
            <h2 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
              <Tag className="w-5 h-5 text-[#FF4D00]" />
              Catégories d&apos;articles ({itemCategories.length})
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Activez, ajoutez ou marquez les catégories nécessitant une inspection.
            </p>
          </div>

          <form onSubmit={handleAddCategory} className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-2xl space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                placeholder="Nom catégorie (ex: Cosmétiques)"
                value={catLabel}
                onChange={(e) => setCatLabel(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl"
              />
              <input
                type="text"
                placeholder="Description courte"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 font-semibold text-zinc-700">
                <input
                  type="checkbox"
                  checked={catRequiresInspection}
                  onChange={(e) => setCatRequiresInspection(e.target.checked)}
                  className="accent-[#FF4D00]"
                />
                Inspection requise par défaut
              </label>
              <button
                type="submit"
                disabled={catSaving}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 bg-zinc-950 hover:bg-zinc-800 text-white rounded-xl font-bold"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#FF4D00]" />
                {catSaving ? 'Ajout...' : 'Ajouter catégorie'}
              </button>
            </div>
          </form>

          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {itemCategories.map((cat) => (
              <div
                key={cat.id || cat.slug}
                className="p-3 bg-zinc-50 border border-zinc-200 rounded-2xl flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-zinc-950 truncate">{cat.label}</div>
                  {cat.description && <p className="text-[11px] text-zinc-500 truncate">{cat.description}</p>}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleCategory(cat, 'requires_inspection')}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                      cat.requires_inspection
                        ? 'bg-amber-50 border-amber-300 text-amber-800'
                        : 'bg-white border-zinc-200 text-zinc-500'
                    }`}
                  >
                    {cat.requires_inspection ? 'Inspection' : 'Standard'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleCategory(cat, 'is_active')}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                      cat.is_active
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {cat.is_active ? 'Active' : 'Inactive'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Articles interdits */}
        <div className="bg-white text-zinc-950 border border-zinc-200 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
          <div>
            <h2 className="text-base font-extrabold text-zinc-950 flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-rose-600" />
              Articles interdits &amp; Contrôle ({prohibitedItems.length})
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Les mots-clés « Bloquant » empêchent la commande ; « Vigilance » déclenchent un examen admin.
            </p>
          </div>

          <form onSubmit={handleAddProhibitedRule} className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-2xl space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                placeholder="Titre règle (ex: Produits inflammables)"
                value={prohTitle}
                onChange={(e) => setProhTitle(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl"
              />
              <select
                value={prohSeverity}
                onChange={(e) => setProhSeverity(e.target.value as ProhibitedSeverity)}
                aria-label="Sévérité règle article interdit"
                className="min-h-[38px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl font-bold"
              >
                <option value="bloquant">Bloquant (Refus automatique)</option>
                <option value="inspection_requise">Vigilance (Contrôle admin)</option>
              </select>
            </div>
            <input
              type="text"
              placeholder="Mots-clés séparés par des virgules (ex: essence, gaz, pétrole)"
              value={prohKeywords}
              onChange={(e) => setProhKeywords(e.target.value)}
              className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Motif légal / sécurité"
                value={prohReason}
                onChange={(e) => setProhReason(e.target.value)}
                className="flex-1 min-h-[38px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl"
              />
              <button
                type="submit"
                disabled={prohSaving}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {prohSaving ? 'Ajout...' : 'Ajouter règle'}
              </button>
            </div>
          </form>

          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {prohibitedItems.map((rule) => (
              <div
                key={rule.id}
                className="p-3 bg-zinc-50 border border-zinc-200 rounded-2xl flex items-start justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-zinc-950">{rule.title}</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${
                        rule.severity === 'bloquant'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {rule.severity === 'bloquant' ? (
                        <ShieldAlert className="w-3 h-3" />
                      ) : (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      {rule.severity === 'bloquant' ? 'Bloquant' : 'Vigilance'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-600">{rule.category_reason}</p>
                  {rule.keywords && rule.keywords.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {rule.keywords.map((kw) => (
                        <span
                          key={kw}
                          className="px-1.5 py-0.5 bg-white border border-zinc-200 rounded text-[10px] font-mono text-zinc-600"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void deleteProhibitedItem(rule.id)}
                  aria-label={`Supprimer la règle ${rule.title}`}
                  className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50 border border-rose-200 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="p-4 bg-zinc-950 border border-zinc-800 rounded-2xl text-xs text-zinc-300 flex items-center gap-2.5">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
        <span>
          Toute déclaration suspecte est automatiquement signalée pour revue humaine dans l&apos;onglet <strong className="text-white">Commandes</strong> — la déclaration client ne vaut jamais conformité définitive.
        </span>
      </div>
    </div>
  );
};
