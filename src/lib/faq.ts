export type FaqCategory = 'client' | 'livreur' | 'tarifs' | 'securite';
export type FaqFilter = 'all' | FaqCategory;

export interface FaqItem {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
}

export const FAQ_CATEGORIES: readonly FaqCategory[] = ['client', 'livreur', 'tarifs', 'securite'];

export function sanitizeFaqFilter(raw?: string | null): FaqFilter {
  if (raw === 'client' || raw === 'livreur' || raw === 'tarifs' || raw === 'securite') {
    return raw;
  }
  return 'all';
}

export function sanitizeFaqQuestionQuery(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 180);
}

export function buildFaqPrompt(filter: FaqFilter, customQuestion?: string): string {
  const scopeLabel =
    filter === 'client'
      ? 'exclusivement les clients expéditeurs (création de commande, suivi BKO-XXXX, code OTP)'
      : filter === 'livreur'
      ? 'exclusivement les candidats livreurs et coursiers (inscription, pièces justificatives, validation admin, commission 80%)'
      : filter === 'tarifs'
      ? 'exclusivement les tarifs en FCFA à Bamako et les modes de paiement (Orange Money Mali et espèces/COD)'
      : filter === 'securite'
      ? 'exclusivement la sécurité, le code OTP à 4 chiffres et la connexion automatique sécurisée'
      : 'les nouveaux clients et nouveaux livreurs de la plateforme';

  const baseContext = [
    'Tu es l’assistant officiel d’aide de BKO-Livraison, plateforme de livraison express à Bamako (Mali).',
    'Faits réels de la plateforme :',
    '- Couverture : 6 Communes de Bamako (Communes I à VI) + périphérie (Kati, Sénou).',
    '- Tarifs indicatifs : 1 000 FCFA (intra-commune), 1 500 FCFA (inter-communes même rive), 2 000 FCFA (traversée du fleuve Niger), 3 000 FCFA (périphérie).',
    '- Remise sécurisée : un code OTP secret à 4 chiffres est remis au client/destinataire pour confirmer la livraison finale.',
    '- Suivi public : chaque colis possède un numéro BKO-YYYY-XXXX consultable sans compte dans « Suivi Public ».',
    '- Paiements : Orange Money Mali ou espèces à la livraison (COD).',
    '- Livreurs : inscription avec téléphone malien, véhicule, permis et pièce d’identité (NINA/Biométrique/Passeport/Permis) ; statut initial « En attente » jusqu’à validation par l’administrateur ; rémunération 80% de commission.',
    '- Connexion automatique : option sécurisée 30 jours pour Clients et Livreurs (jamais pour les admins).',
  ].join('\n');

  if (customQuestion) {
    return `${baseContext}\n\nUn nouvel utilisateur pose la question suivante : "${customQuestion}".\nRéponds en français clair avec 3 à 4 questions-réponses pertinentes (en commençant par répondre directement à sa question) adaptées à ${scopeLabel}. Chaque réponse doit faire 1 à 3 phrases précises.`;
  }

  return `${baseContext}\n\nGénère exactement 5 questions fréquentes (FAQ) très utiles en français pour ${scopeLabel}. Chaque réponse doit être claire, concrète et limitée à 1 à 3 phrases.`;
}

export function parseGeminiFaqJson(rawText: string | undefined | null): FaqItem[] {
  if (!rawText || typeof rawText !== 'string') return [];
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return [];
    const validItems: FaqItem[] = [];
    for (let i = 0; i < parsed.length && validItems.length < 6; i++) {
      const row = parsed[i];
      if (!row || typeof row !== 'object') continue;
      const question = typeof row.question === 'string' ? row.question.trim() : '';
      const answer = typeof row.answer === 'string' ? row.answer.trim() : '';
      if (!question || !answer) continue;
      const rawCat = typeof row.category === 'string' ? row.category.trim().toLowerCase() : 'client';
      const category: FaqCategory = FAQ_CATEGORIES.includes(rawCat as FaqCategory)
        ? (rawCat as FaqCategory)
        : 'client';
      const id =
        typeof row.id === 'string' && row.id.trim()
          ? row.id.trim().slice(0, 64)
          : `faq-${i + 1}`;
      validItems.push({ id, category, question, answer });
    }
    return validItems;
  } catch {
    return [];
  }
}
