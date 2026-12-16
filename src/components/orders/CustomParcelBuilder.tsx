import React, { useMemo, useRef, useState } from 'react';
import {
  COMPLIANCE_LEGAL_DISCLAIMER,
  SafetyEvaluationResult,
  filterItemCategories,
  summarizeOrderItems,
} from '../../lib/dispatchCatalog';
import { ItemCategory, OrderItemInput } from '../../types';
import { useData } from '../../context/DataContext';
import {
  AlertTriangle,
  Briefcase,
  Camera,
  Check,
  Edit3,
  FileText,
  Gift,
  Laptop,
  Layers,
  Loader2,
  Minus,
  Package,
  Plus,
  Search,
  ShieldAlert,
  Shirt,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';

interface CustomParcelBuilderProps {
  items: OrderItemInput[];
  onChangeItems: (next: OrderItemInput[]) => void;
  safety: SafetyEvaluationResult;
  complianceAcknowledged: boolean;
  onToggleComplianceAcknowledged: (checked: boolean) => void;
  photoPreviewMap: Record<string, string>;
  onAddPhotoPreview: (path: string, url: string) => void;
}

function renderCategoryIcon(iconKey: string, className = 'w-4 h-4') {
  switch (iconKey) {
    case 'file-text':
      return <FileText className={className} />;
    case 'shirt':
      return <Shirt className={className} />;
    case 'utensils':
      return <Utensils className={className} />;
    case 'smartphone':
      return <Smartphone className={className} />;
    case 'laptop':
      return <Laptop className={className} />;
    case 'gift':
      return <Gift className={className} />;
    case 'shopping-bag':
      return <ShoppingBag className={className} />;
    case 'briefcase':
      return <Briefcase className={className} />;
    case 'layers':
      return <Layers className={className} />;
    default:
      return <Package className={className} />;
  }
}

async function fileToResizedDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture fichier impossible'));
    reader.readAsDataURL(file);
  });

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return rawDataUrl;
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || maxDim) * ratio));
      const h = Math.max(1, Math.round((img.height || maxDim) * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      resolve(canvas.toDataURL(outputMime, 0.82));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export const CustomParcelBuilder: React.FC<CustomParcelBuilderProps> = ({
  items,
  onChangeItems,
  safety,
  complianceAcknowledged,
  onToggleComplianceAcknowledged,
  photoPreviewMap,
  onAddPhotoPreview,
}) => {
  const { itemCategories, uploadOrderItemPhoto } = useData();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [categorySearch, setCategorySearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ItemCategory | null>(
    () => itemCategories.find((c) => c.is_active !== false) || null
  );
  const [isCustomChoice, setIsCustomChoice] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [description, setDescription] = useState('');
  const [weightKg, setWeightKg] = useState(1);
  const [lengthCm, setLengthCm] = useState<string>('');
  const [widthCm, setWidthCm] = useState<string>('');
  const [heightCm, setHeightCm] = useState<string>('');
  const [courierNotes, setCourierNotes] = useState('');
  const [draftPhotoPaths, setDraftPhotoPaths] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  const filteredCategories = useMemo(
    () => filterItemCategories(itemCategories, categorySearch),
    [itemCategories, categorySearch]
  );

  const summary = useMemo(() => summarizeOrderItems(items), [items]);

  const resetDraft = () => {
    setIsCustomChoice(false);
    setCustomItemName('');
    setItemTitle('');
    setQuantity(1);
    setDescription('');
    setWeightKg(1);
    setLengthCm('');
    setWidthCm('');
    setHeightCm('');
    setCourierNotes('');
    setDraftPhotoPaths([]);
    setDraftError(null);
    setEditingIndex(null);
  };

  const handleSelectCategory = (cat: ItemCategory) => {
    setIsCustomChoice(false);
    setSelectedCategory(cat);
    setCustomItemName('');
    if (!itemTitle.trim() || itemCategories.some((c) => c.label === itemTitle.trim())) {
      setItemTitle(cat.label);
    }
    setDraftError(null);
  };

  const handleSelectOtherChoice = () => {
    setIsCustomChoice(true);
    setSelectedCategory(null);
    setDraftError(null);
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setDraftError(null);
    const remainingSlots = Math.max(0, 5 - draftPhotoPaths.length);
    if (remainingSlots === 0) {
      setDraftError('Maximum 5 photos par ligne d’article.');
      return;
    }

    setUploadingPhoto(true);
    try {
      const slice = Array.from(files).slice(0, remainingSlots);
      for (const file of slice) {
        if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
          setDraftError('Formats acceptés uniquement : JPG, PNG ou WebP.');
          continue;
        }
        const dataUrl = await fileToResizedDataUrl(file);
        const uploaded = await uploadOrderItemPhoto(dataUrl);
        if (!uploaded.success || !uploaded.path) {
          setDraftError(uploaded.error || 'Échec de l’envoi de la photo.');
          continue;
        }
        onAddPhotoPreview(uploaded.path, uploaded.signedUrl || dataUrl);
        setDraftPhotoPaths((prev) => (prev.includes(uploaded.path!) ? prev : [...prev, uploaded.path!]));
      }
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveDraftItem = () => {
    setDraftError(null);
    const effectiveCategoryLabel = isCustomChoice ? 'Autre chose' : selectedCategory?.label || 'Colis et paquets';
    const effectiveName = isCustomChoice
      ? customItemName.trim()
      : itemTitle.trim() || selectedCategory?.label || '';

    if (isCustomChoice && !customItemName.trim()) {
      setDraftError('Veuillez saisir le nom de votre article dans le champ « Autre chose ».');
      return;
    }
    if (!effectiveName) {
      setDraftError('Veuillez choisir une catégorie ou saisir le nom de l’article.');
      return;
    }
    if (!description.trim()) {
      setDraftError('Veuillez décrire précisément cet article (contenu, fragilité, emballage...).');
      return;
    }
    if (!Number.isFinite(weightKg) || weightKg <= 0) {
      setDraftError('Veuillez indiquer un poids approximatif valide (> 0 kg).');
      return;
    }

    const parseDim = (raw: string) => {
      const n = Number(raw);
      return raw.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : undefined;
    };

    const nextItem: OrderItemInput = {
      id: editingIndex !== null ? items[editingIndex]?.id : undefined,
      category_id: isCustomChoice ? null : selectedCategory?.id ?? null,
      category_label: effectiveCategoryLabel,
      is_custom_item: isCustomChoice,
      custom_item_name: isCustomChoice ? customItemName.trim() : undefined,
      item_name: effectiveName,
      quantity: Math.max(1, Math.round(Number(quantity) || 1)),
      description: description.trim(),
      weight_kg: Math.round(weightKg * 100) / 100,
      length_cm: parseDim(lengthCm),
      width_cm: parseDim(widthCm),
      height_cm: parseDim(heightCm),
      courier_notes: courierNotes.trim() || undefined,
      photo_paths: [...draftPhotoPaths],
    };

    if (editingIndex !== null) {
      const copy = [...items];
      copy[editingIndex] = nextItem;
      onChangeItems(copy);
    } else {
      onChangeItems([...items, nextItem]);
    }
    resetDraft();
  };

  const handleEditExistingItem = (idx: number) => {
    const it = items[idx];
    if (!it) return;
    setEditingIndex(idx);
    setIsCustomChoice(Boolean(it.is_custom_item));
    setCustomItemName(it.custom_item_name || '');
    setSelectedCategory(
      it.is_custom_item
        ? null
        : itemCategories.find((c) => c.id === it.category_id || c.label === it.category_label) || null
    );
    setItemTitle(it.item_name);
    setQuantity(it.quantity);
    setDescription(it.description);
    setWeightKg(it.weight_kg);
    setLengthCm(it.length_cm ? String(it.length_cm) : '');
    setWidthCm(it.width_cm ? String(it.width_cm) : '');
    setHeightCm(it.height_cm ? String(it.height_cm) : '');
    setCourierNotes(it.courier_notes || '');
    setDraftPhotoPaths(it.photo_paths || []);
    setDraftError(null);
  };

  const handleAdjustQuantity = (idx: number, delta: number) => {
    const copy = [...items];
    const target = copy[idx];
    if (!target) return;
    const nextQty = Math.max(1, Math.min(500, target.quantity + delta));
    copy[idx] = { ...target, quantity: nextQty };
    onChangeItems(copy);
  };

  const handleDeleteItem = (idx: number) => {
    onChangeItems(items.filter((_, i) => i !== idx));
    if (editingIndex === idx) resetDraft();
  };

  return (
    <div className="space-y-4">
      {/* Category Search */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <label htmlFor="category-search-input" className="text-xs font-extrabold text-zinc-800">
            1. Choisissez la catégorie ou sélectionnez « Autre chose »
          </label>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="category-search-input"
              type="text"
              value={categorySearch}
              onChange={(e) => setCategorySearch(e.target.value)}
              placeholder="Rechercher une catégorie..."
              className="w-full min-h-[38px] pl-8 pr-3 py-1.5 bg-zinc-50 border border-zinc-300 rounded-xl text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-[#FF4D00] outline-hidden"
            />
          </div>
        </div>

        {/* Category Grid + Autre chose */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {filteredCategories.map((cat) => {
            const selected = !isCustomChoice && selectedCategory?.id === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => handleSelectCategory(cat)}
                className={`min-h-[54px] text-left p-2.5 rounded-xl border transition flex items-start gap-2.5 active:scale-[0.98] ${
                  selected
                    ? 'bg-zinc-950 text-white border-[#FF4D00] ring-2 ring-[#FF4D00]/25'
                    : 'bg-zinc-50 text-zinc-900 border-zinc-200 hover:border-zinc-400'
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    selected ? 'bg-[#FF4D00] text-white' : 'bg-white border border-zinc-200 text-[#FF4D00]'
                  }`}
                >
                  {renderCategoryIcon(cat.icon_key, 'w-3.5 h-3.5')}
                </span>
                <span className="text-[11px] font-bold leading-tight line-clamp-2">{cat.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={handleSelectOtherChoice}
            className={`min-h-[54px] text-left p-2.5 rounded-xl border transition flex items-start gap-2.5 active:scale-[0.98] ${
              isCustomChoice
                ? 'bg-[#FF4D00] text-white border-[#FF4D00] ring-2 ring-[#FF4D00]/30'
                : 'bg-orange-50/70 text-zinc-900 border-orange-200 hover:border-[#FF4D00]'
            }`}
          >
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isCustomChoice ? 'bg-white text-[#FF4D00]' : 'bg-[#FF4D00] text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-extrabold leading-tight">
              Autre chose (saisie libre)
            </span>
          </button>
        </div>
      </div>

      {/* Item Specification Box */}
      <div className="rounded-2xl bg-zinc-50 border border-zinc-200 p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-zinc-900 uppercase tracking-wider">
            {editingIndex !== null
              ? `Modifier l’article #${editingIndex + 1}`
              : isCustomChoice
              ? 'Article personnalisé (Autre chose)'
              : `Détails — ${selectedCategory?.label || 'Article à envoyer'}`}
          </span>
          {editingIndex !== null && (
            <button
              type="button"
              onClick={resetDraft}
              className="text-[11px] font-bold text-zinc-600 hover:text-zinc-950 underline"
            >
              Annuler modification
            </button>
          )}
        </div>

        {draftError && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{draftError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {isCustomChoice ? (
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-zinc-700 block mb-1">
                Nom de votre article (« Autre chose ») *
              </label>
              <input
                type="text"
                value={customItemName}
                onChange={(e) => setCustomItemName(e.target.value)}
                placeholder="Ex: Pièce mécanique alternateur, Instrument kora..."
                className="w-full min-h-[42px] px-3 py-2 bg-white border border-zinc-300 rounded-xl text-sm text-zinc-950 focus:border-[#FF4D00] outline-hidden"
              />
            </div>
          ) : (
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-zinc-700 block mb-1">
                Nom / Intitulé de l’article *
              </label>
              <input
                type="text"
                value={itemTitle}
                onChange={(e) => setItemTitle(e.target.value)}
                placeholder={selectedCategory?.label || 'Ex: Dossier notarié, Smartphone Samsung...'}
                className="w-full min-h-[42px] px-3 py-2 bg-white border border-zinc-300 rounded-xl text-sm text-zinc-950 focus:border-[#FF4D00] outline-hidden"
              />
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-zinc-700 block mb-1">Quantité *</label>
            <input
              type="number"
              min={1}
              max={500}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
              className="w-full min-h-[42px] px-3 py-2 bg-white border border-zinc-300 rounded-xl text-sm font-mono tabular-nums text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-bold text-zinc-700 block mb-1">
            Description précise de l’article *
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Décrivez précisément le contenu, la couleur, l’emballage ou le niveau de fragilité..."
            className="w-full px-3 py-2 bg-white border border-zinc-300 rounded-xl text-sm text-zinc-950 focus:border-[#FF4D00] outline-hidden resize-none"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div>
            <label className="text-[11px] font-bold text-zinc-700 block mb-1">Poids unitaire (kg) *</label>
            <input
              type="number"
              min="0.1"
              step="0.1"
              value={weightKg}
              onChange={(e) => setWeightKg(Number(e.target.value))}
              className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-xl text-xs font-mono tabular-nums text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-zinc-700 block mb-1">Longueur (cm)</label>
            <input
              type="number"
              min="1"
              placeholder="Opt."
              value={lengthCm}
              onChange={(e) => setLengthCm(e.target.value)}
              className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-xl text-xs font-mono tabular-nums text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-zinc-700 block mb-1">Largeur (cm)</label>
            <input
              type="number"
              min="1"
              placeholder="Opt."
              value={widthCm}
              onChange={(e) => setWidthCm(e.target.value)}
              className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-xl text-xs font-mono tabular-nums text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-zinc-700 block mb-1">Hauteur (cm)</label>
            <input
              type="number"
              min="1"
              placeholder="Opt."
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
              className="w-full min-h-[40px] px-2.5 py-1.5 bg-white border border-zinc-300 rounded-xl text-xs font-mono tabular-nums text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <div>
            <label className="text-[11px] font-bold text-zinc-700 block mb-1">
              Instructions livreur pour cet article
            </label>
            <input
              type="text"
              value={courierNotes}
              onChange={(e) => setCourierNotes(e.target.value)}
              placeholder="Ex: Garder à plat, fragile, ne pas plier..."
              className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-zinc-300 rounded-xl text-xs text-zinc-950 focus:border-[#FF4D00] outline-hidden"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-zinc-700 block mb-1">
              Photos réelles de l’article ({draftPhotoPaths.length}/5)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
              <button
                type="button"
                disabled={uploadingPhoto || draftPhotoPaths.length >= 5}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold transition"
              >
                {uploadingPhoto ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF4D00]" />
                ) : (
                  <Camera className="w-3.5 h-3.5 text-[#FF4D00]" />
                )}
                <span>{uploadingPhoto ? 'Envoi...' : 'Ajouter photo'}</span>
              </button>

              {draftPhotoPaths.map((path) => (
                <div
                  key={path}
                  className="relative w-10 h-10 rounded-lg overflow-hidden border border-zinc-300 bg-white"
                >
                  {photoPreviewMap[path] ? (
                    <img src={photoPreviewMap[path]} alt="Aperçu article" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[9px] text-zinc-500 flex items-center justify-center h-full">OK</span>
                  )}
                  <button
                    type="button"
                    aria-label="Retirer la photo"
                    onClick={() => setDraftPhotoPaths((prev) => prev.filter((p) => p !== path))}
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-zinc-950 text-white flex items-center justify-center text-[10px]"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSaveDraftItem}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-extrabold transition active:scale-[0.99]"
        >
          <Plus className="w-4 h-4 text-[#FF4D00]" />
          <span>
            {editingIndex !== null
              ? 'Enregistrer les modifications de cet article'
              : 'Ajouter cet article à l’envoi'}
          </span>
        </button>
      </div>

      {/* Multi-Item Basket */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-800">
            Panier d’expédition ({items.length} ligne{items.length > 1 ? 's' : ''} · {summary.totalQuantity} unité
            {summary.totalQuantity > 1 ? 's' : ''})
          </h4>
          {items.length > 0 && (
            <span className="text-xs font-mono font-bold text-[#FF4D00] tabular-nums">
              Total : {summary.totalWeightKg} kg
              {summary.totalVolumeCm3 > 0 ? ` · ${Math.round(summary.totalVolumeCm3 / 1000)} L` : ''}
            </span>
          )}
        </div>

        {items.length === 0 ? (
          <div className="p-4 rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 text-xs text-zinc-500 text-center">
            Ajoutez un ou plusieurs articles ci-dessus pour composer votre envoi personnalisé.
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((it, idx) => (
              <div
                key={`${it.item_name}-${idx}`}
                className="p-3.5 rounded-2xl border border-zinc-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold text-zinc-950">
                      {it.quantity}× {it.is_custom_item && it.custom_item_name ? it.custom_item_name : it.item_name}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-[10px] font-bold text-zinc-700">
                      {it.category_label}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                      {it.weight_kg} kg/u
                      {it.length_cm && it.width_cm && it.height_cm
                        ? ` · ${it.length_cm}×${it.width_cm}×${it.height_cm} cm`
                        : ''}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600">{it.description}</p>
                  {it.courier_notes && (
                    <p className="text-[11px] text-[#FF4D00] font-semibold">Note : {it.courier_notes}</p>
                  )}
                  {it.photo_paths.length > 0 && (
                    <div className="flex items-center gap-1.5 pt-1">
                      {it.photo_paths.map((p) => (
                        <div key={p} className="w-9 h-9 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100">
                          {photoPreviewMap[p] && (
                            <img src={photoPreviewMap[p]} alt="Photo colis" className="w-full h-full object-cover" />
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    aria-label="Diminuer la quantité"
                    onClick={() => handleAdjustQuantity(idx, -1)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Augmenter la quantité"
                    onClick={() => handleAdjustQuantity(idx, 1)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Modifier l'article"
                    onClick={() => handleEditExistingItem(idx)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-800"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Supprimer l'article"
                    onClick={() => handleDeleteItem(idx)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Module 5: Real-Time Prohibited Items Control & Legal Disclaimer */}
      {!safety.allowed && (
        <div role="alert" className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 space-y-1.5 text-xs">
          <div className="font-extrabold flex items-center gap-2 text-rose-700">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            Envoi bloqué : article interdit ou dangereux détecté
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {safety.blockedMatches.map((m, i) => (
              <li key={i}>
                <strong>{m.itemName}</strong> : {m.ruleTitle} ({m.reason}) — mot-clé « {m.keyword} ».
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-rose-700 font-medium">
            Retirez ou corrigez cet article pour pouvoir commander.
          </p>
        </div>
      )}

      {safety.allowed && safety.flaggedMatches.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 space-y-1 text-xs">
          <div className="font-extrabold flex items-center gap-2 text-amber-800">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Déclaration soumise à inspection administrative
          </div>
          <p className="text-[11px]">
            Votre envoi comporte un article nécessitant un contrôle de conformité avant ou pendant la prise en charge (
            {safety.flaggedMatches.map((m) => m.ruleTitle).join(', ')}).
          </p>
        </div>
      )}

      <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-zinc-950 text-zinc-200 text-xs cursor-pointer border border-zinc-800">
        <span
          className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
            complianceAcknowledged
              ? 'bg-[#FF4D00] border-[#FF4D00] text-white'
              : 'bg-zinc-900 border-zinc-600 text-transparent'
          }`}
        >
          <Check className="w-3.5 h-3.5" />
        </span>
        <input
          type="checkbox"
          checked={complianceAcknowledged}
          onChange={(e) => onToggleComplianceAcknowledged(e.target.checked)}
          className="sr-only"
        />
        <span className="leading-relaxed text-[11px]">{COMPLIANCE_LEGAL_DISCLAIMER}</span>
      </label>
    </div>
  );
};
