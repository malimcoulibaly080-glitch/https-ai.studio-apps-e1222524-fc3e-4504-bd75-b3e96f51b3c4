import type {
  ItemCategory,
  OrderComplianceStatus,
  OrderItemDimensionsCm,
  OrderItemInput,
  ProhibitedItem,
} from '../types/index.ts';

export const DEFAULT_ITEM_CATEGORIES: ItemCategory[] = [
  {
    id: 'cat-documents-dossiers',
    slug: 'documents-dossiers',
    label: 'Documents et dossiers',
    description: 'Contrats, courriers administratifs, passeports, pièces scellées',
    icon_key: 'file-text',
    sort_order: 10,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-vetements-chaussures',
    slug: 'vetements-chaussures',
    label: 'Vêtements et chaussures',
    description: 'Prêt-à-porter, tissus bazin, chaussures, accessoires mode',
    icon_key: 'shirt',
    sort_order: 20,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-nourriture-boissons',
    slug: 'nourriture-boissons',
    label: 'Nourriture et boissons autorisées',
    description: 'Plats préparés, denrées sèches, boissons non alcoolisées emballées',
    icon_key: 'utensils',
    sort_order: 30,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-telephones-accessoires',
    slug: 'telephones-accessoires',
    label: 'Téléphones et accessoires',
    description: 'Smartphones, chargeurs, écouteurs, coques, montres connectées',
    icon_key: 'smartphone',
    sort_order: 40,
    requires_inspection: true,
    is_active: true,
  },
  {
    id: 'cat-ordinateurs-electronique',
    slug: 'ordinateurs-electronique',
    label: 'Ordinateurs et appareils électroniques',
    description: 'PC portables, tablettes, imprimantes, petit électroménager',
    icon_key: 'laptop',
    sort_order: 50,
    requires_inspection: true,
    is_active: true,
  },
  {
    id: 'cat-cadeaux',
    slug: 'cadeaux',
    label: 'Cadeaux',
    description: 'Coffrets cadeaux, fleurs, paniers gourmands, présents emballés',
    icon_key: 'gift',
    sort_order: 60,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-achats-marchandises',
    slug: 'achats-marchandises',
    label: 'Achats et marchandises',
    description: 'Commandes boutiques, stock e-commerce, articles de marché',
    icon_key: 'shopping-bag',
    sort_order: 70,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-colis-paquets',
    slug: 'colis-paquets',
    label: 'Colis et paquets',
    description: 'Cartons fermés, paquets standards et expéditions multi-articles',
    icon_key: 'package',
    sort_order: 80,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-objets-personnels',
    slug: 'objets-personnels',
    label: 'Objets personnels',
    description: 'Clés, lunettes, effets personnels ou oublis urgents',
    icon_key: 'briefcase',
    sort_order: 90,
    requires_inspection: false,
    is_active: true,
  },
  {
    id: 'cat-autres-articles',
    slug: 'autres-articles',
    label: 'Autres articles',
    description: 'Articles divers autorisés ne figurant pas ci-dessus',
    icon_key: 'layers',
    sort_order: 100,
    requires_inspection: true,
    is_active: true,
  },
];

export const DEFAULT_PROHIBITED_ITEMS: ProhibitedItem[] = [
  {
    id: 'proh-armes',
    title: 'Armes à feu, munitions et explosifs',
    category_reason: 'Objets illégaux & dangereux',
    severity: 'bloquant',
    keywords: [
      'arme',
      'armes',
      'pistolet',
      'fusil',
      'munition',
      'balle',
      'cartouche',
      'explosif',
      'petard',
      'grenade',
      'couteau de combat',
    ],
    description: 'Strictement interdit sur le réseau BKO-Livraison selon la réglementation malienne.',
    is_active: true,
  },
  {
    id: 'proh-drogues',
    title: 'Stupéfiants, drogues et substances illicites',
    category_reason: 'Substances prohibées',
    severity: 'bloquant',
    keywords: ['drogue', 'stupefiant', 'cannabis', 'cocaine', 'tramadol', 'heroin', 'shit'],
    description: 'Transport strictement interdit et passible de signalement immédiat aux autorités.',
    is_active: true,
  },
  {
    id: 'proh-inflammables',
    title: 'Carburants, gaz et matières inflammables',
    category_reason: 'Matières dangereuses',
    severity: 'bloquant',
    keywords: [
      'essence',
      'carburant',
      'gasoil',
      'petrole',
      'bouteille de gaz',
      'butane',
      'propane',
      'inflammable',
      'acide',
      'solvant',
    ],
    description: 'Risque d’incendie ou d’explosion pendant le transport à moto ou véhicule.',
    is_active: true,
  },
  {
    id: 'proh-toxiques',
    title: 'Produits chimiques toxiques ou corrosifs',
    category_reason: 'Matières dangereuses',
    severity: 'bloquant',
    keywords: ['toxique', 'poison', 'mercure', 'cyanure', 'corrosif', 'radioactif'],
    description: 'Interdit pour la sécurité des livreurs et des tiers.',
    is_active: true,
  },
  {
    id: 'proh-especes',
    title: 'Espèces monétaires, devises et lingots non déclarés',
    category_reason: 'Conformité financière',
    severity: 'bloquant',
    keywords: ['billets de banque', 'cash non declare', 'argent liquide', 'lingot', 'or brut', 'fausse monnaie'],
    description: 'Les transferts d’argent liquide ou métaux précieux non autorisés sont interdits.',
    is_active: true,
  },
  {
    id: 'proh-animaux',
    title: 'Animaux vivants et espèces protégées',
    category_reason: 'Bien-être animal & loi',
    severity: 'bloquant',
    keywords: ['animal vivant', 'chiot', 'chaton', 'oiseau vivant', 'serpent', 'ivoire'],
    description: 'Le transport d’animaux vivants n’est pas couvert par nos coursiers standard.',
    is_active: true,
  },
  {
    id: 'proh-inspection-alcool',
    title: 'Alcool, produits contrefaits ou marchandises suspectes',
    category_reason: 'Contrôle administratif requis',
    severity: 'inspection_requise',
    keywords: ['alcool', 'vin', 'whisky', 'biere', 'contrefacon', 'sans facture', 'scelle suspect'],
    description: 'Soumis à vérification obligatoire par l’administration BKO-Livraison avant prise en charge.',
    is_active: true,
  },
  {
    id: 'proh-inspection-batteries',
    title: 'Batteries lithium industrielles ou appareils endommagés',
    category_reason: 'Contrôle sécurité batterie',
    severity: 'inspection_requise',
    keywords: ['batterie gonflee', 'lithium haute capacite', 'onduleur industriel'],
    description: 'Vérification de l’emballage et de la sécurité thermique requise.',
    is_active: true,
  },
];

export function normalizeSearchText(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function filterItemCategories(
  categories: ItemCategory[],
  query: string
): ItemCategory[] {
  const active = (categories || []).filter((c) => c.is_active !== false);
  const sorted = [...active].sort((a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100));
  const needle = normalizeSearchText(query);
  if (!needle) return sorted;
  return sorted.filter((c) => {
    const hay = normalizeSearchText(`${c.label} ${c.description}`);
    return hay.includes(needle);
  });
}

export interface SafetyEvaluationResult {
  allowed: boolean;
  complianceStatus: OrderComplianceStatus;
  blockedMatches: Array<{ itemIndex: number; itemName: string; ruleTitle: string; keyword: string; reason: string }>;
  flaggedMatches: Array<{ itemIndex: number; itemName: string; ruleTitle: string; keyword: string; reason: string }>;
  flags: string[];
  disclaimerText: string;
}

export const COMPLIANCE_LEGAL_DISCLAIMER =
  'Avertissement de conformité : la déclaration du client ne garantit pas à elle seule la conformité du colis. BKO-Livraison se réserve le droit d’inspecter, de suspendre ou de refuser tout envoi non conforme, illégal ou dangereux.';

export function evaluateItemsSafety(
  items: OrderItemInput[],
  prohibitedRules: ProhibitedItem[],
  categories: ItemCategory[] = DEFAULT_ITEM_CATEGORIES
): SafetyEvaluationResult {
  const activeRules = (prohibitedRules || []).filter((r) => r.is_active !== false);
  const blockedMatches: SafetyEvaluationResult['blockedMatches'] = [];
  const flaggedMatches: SafetyEvaluationResult['flaggedMatches'] = [];
  const flags = new Set<string>();

  items.forEach((item, idx) => {
    const rawText = [
      item.category_label,
      item.custom_item_name,
      item.item_name,
      item.description,
      item.courier_notes,
    ]
      .filter(Boolean)
      .join(' ');
    const normalizedItemText = normalizeSearchText(rawText);

    const cat = categories.find(
      (c) => (item.category_id && c.id === item.category_id) || normalizeSearchText(c.label) === normalizeSearchText(item.category_label)
    );
    if (cat?.requires_inspection || item.is_custom_item) {
      flags.add(
        item.is_custom_item
          ? `Article libre (« ${item.custom_item_name || item.item_name} ») soumis à vigilance`
          : `Catégorie à vigilance (${cat?.label})`
      );
    }

    for (const rule of activeRules) {
      const keywords = Array.isArray(rule.keywords) ? rule.keywords : [];
      for (const kw of keywords) {
        const normKw = normalizeSearchText(kw);
        if (!normKw || normKw.length < 3) continue;
        // Boundary-aware substring check to avoid false positives inside unrelated words
        const escaped = normKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
        if (regex.test(normalizedItemText)) {
          const entry = {
            itemIndex: idx,
            itemName: item.item_name || item.custom_item_name || item.category_label,
            ruleTitle: rule.title,
            keyword: kw,
            reason: rule.category_reason,
          };
          if (rule.severity === 'bloquant') {
            blockedMatches.push(entry);
            flags.add(`BLOQUÉ (${rule.title} : "${kw}")`);
          } else {
            flaggedMatches.push(entry);
            flags.add(`INSPECTION REQUISE (${rule.title} : "${kw}")`);
          }
          break;
        }
      }
    }
  });

  const allowed = blockedMatches.length === 0;
  let complianceStatus: OrderComplianceStatus = 'approved';
  if (!allowed) {
    complianceStatus = 'rejected';
  } else if (flaggedMatches.length > 0) {
    complianceStatus = 'flagged';
  } else if (flags.size > 0) {
    complianceStatus = 'pending_review';
  }

  return {
    allowed,
    complianceStatus,
    blockedMatches,
    flaggedMatches,
    flags: Array.from(flags),
    disclaimerText: COMPLIANCE_LEGAL_DISCLAIMER,
  };
}

export function sanitizeOrderItemsInput(
  rawItems: unknown,
  categories: ItemCategory[] = DEFAULT_ITEM_CATEGORIES
): { valid: boolean; items: OrderItemInput[]; error?: string } {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { valid: false, items: [], error: 'Veuillez ajouter au moins un article à envoyer.' };
  }
  if (rawItems.length > 30) {
    return { valid: false, items: [], error: 'Maximum 30 lignes d’articles par commande.' };
  }

  const sanitized: OrderItemInput[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const row = rawItems[i] as Record<string, any>;
    if (!row || typeof row !== 'object') {
      return { valid: false, items: [], error: `Article #${i + 1} invalide.` };
    }

    const isCustom = Boolean(row.is_custom_item);
    const customName = String(row.custom_item_name || '').trim().slice(0, 120);
    const matchedCategory = categories.find(
      (c) =>
        (row.category_id && c.id === row.category_id) ||
        normalizeSearchText(c.label) === normalizeSearchText(String(row.category_label || ''))
    );

    const categoryLabel = isCustom
      ? 'Autre chose'
      : matchedCategory?.label || String(row.category_label || '').trim().slice(0, 120);
    const itemName = isCustom
      ? customName || String(row.item_name || '').trim().slice(0, 120)
      : String(row.item_name || categoryLabel).trim().slice(0, 120);

    if (isCustom && !customName && !itemName) {
      return {
        valid: false,
        items: [],
        error: `Article #${i + 1} : veuillez préciser le nom de l’article (« Autre chose »).`,
      };
    }
    if (!categoryLabel || !itemName) {
      return {
        valid: false,
        items: [],
        error: `Article #${i + 1} : catégorie ou libellé manquant.`,
      };
    }

    const quantity = Math.round(Number(row.quantity ?? 1));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 500) {
      return { valid: false, items: [], error: `Article "${itemName}" : quantité invalide (1 à 500).` };
    }

    const description = String(row.description || '').trim().slice(0, 500);
    if (!description) {
      return {
        valid: false,
        items: [],
        error: `Article "${itemName}" : veuillez saisir une description précise.`,
      };
    }

    const weightKg = Number(row.weight_kg);
    if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 1000) {
      return {
        valid: false,
        items: [],
        error: `Article "${itemName}" : poids approximatif invalide (> 0 kg).`,
      };
    }

    const parseOptDim = (v: unknown): number | undefined => {
      if (v === undefined || v === null || v === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0 || n > 500) return undefined;
      return Math.round(n * 10) / 10;
    };

    const photoPaths = Array.isArray(row.photo_paths)
      ? row.photo_paths
          .map((p) => String(p || '').trim())
          .filter((p) => p.length > 0 && p.length <= 320 && !p.includes('..') && !p.includes('\\'))
          .slice(0, 5)
      : [];

    sanitized.push({
      id: typeof row.id === 'string' && row.id ? row.id : undefined,
      category_id: matchedCategory?.id ?? (typeof row.category_id === 'string' ? row.category_id : null),
      category_label: categoryLabel,
      is_custom_item: isCustom,
      custom_item_name: isCustom ? customName || itemName : undefined,
      item_name: itemName,
      quantity,
      description,
      weight_kg: Math.round(weightKg * 100) / 100,
      length_cm: parseOptDim(row.length_cm),
      width_cm: parseOptDim(row.width_cm),
      height_cm: parseOptDim(row.height_cm),
      courier_notes: String(row.courier_notes || '').trim().slice(0, 300),
      photo_paths: photoPaths,
    });
  }

  return { valid: true, items: sanitized };
}

export function summarizeOrderItems(items: OrderItemInput[]): {
  totalQuantity: number;
  totalWeightKg: number;
  maxDimensionsCm: OrderItemDimensionsCm;
  totalVolumeCm3: number;
  summaryText: string;
} {
  let totalQuantity = 0;
  let totalWeightKg = 0;
  let maxL = 0;
  let maxW = 0;
  let maxH = 0;
  let totalVolumeCm3 = 0;

  for (const item of items) {
    const qty = Math.max(1, Math.round(Number(item.quantity || 1)));
    const w = Math.max(0.1, Number(item.weight_kg || 0.5));
    totalQuantity += qty;
    totalWeightKg += w * qty;

    if (item.length_cm && item.width_cm && item.height_cm) {
      maxL = Math.max(maxL, item.length_cm);
      maxW = Math.max(maxW, item.width_cm);
      maxH = Math.max(maxH, item.height_cm);
      totalVolumeCm3 += item.length_cm * item.width_cm * item.height_cm * qty;
    }
  }

  const summaryParts = items
    .slice(0, 4)
    .map((it) => `${it.quantity}× ${it.is_custom_item && it.custom_item_name ? it.custom_item_name : it.item_name}`);
  const summaryText =
    items.length > 4
      ? `${summaryParts.join(', ')} (+${items.length - 4} autre${items.length - 4 > 1 ? 's' : ''})`
      : summaryParts.join(', ');

  return {
    totalQuantity,
    totalWeightKg: Math.round(totalWeightKg * 100) / 100,
    maxDimensionsCm:
      maxL > 0 || maxW > 0 || maxH > 0
        ? {
            length_cm: maxL || undefined,
            width_cm: maxW || undefined,
            height_cm: maxH || undefined,
          }
        : {},
    totalVolumeCm3: Math.round(totalVolumeCm3),
    summaryText,
  };
}
