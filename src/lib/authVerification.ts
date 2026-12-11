import { validateEmail, validateMaliPhone } from './security.ts';

export interface DialCodeOption {
  code: string;
  country: string;
  shortLabel: string;
  placeholder: string;
}

export const INTERNATIONAL_DIAL_CODES: DialCodeOption[] = [
  { code: '+223', country: 'Mali', shortLabel: 'ML +223', placeholder: '70 00 00 00' },
  { code: '+225', country: 'Côte d’Ivoire', shortLabel: 'CI +225', placeholder: '07 00 00 00 00' },
  { code: '+221', country: 'Sénégal', shortLabel: 'SN +221', placeholder: '77 000 00 00' },
  { code: '+226', country: 'Burkina Faso', shortLabel: 'BF +226', placeholder: '70 00 00 00' },
  { code: '+224', country: 'Guinée', shortLabel: 'GN +224', placeholder: '620 00 00 00' },
  { code: '+227', country: 'Niger', shortLabel: 'NE +227', placeholder: '90 00 00 00' },
  { code: '+228', country: 'Togo', shortLabel: 'TG +228', placeholder: '90 00 00 00' },
  { code: '+229', country: 'Bénin', shortLabel: 'BJ +229', placeholder: '97 00 00 00' },
  { code: '+212', country: 'Maroc', shortLabel: 'MA +212', placeholder: '600 00 00 00' },
  { code: '+33', country: 'France', shortLabel: 'FR +33', placeholder: '6 12 34 56 78' },
  { code: '+1', country: 'USA / Canada', shortLabel: 'US/CA +1', placeholder: '514 000 0000' },
];

/**
 * Normalise un numéro de téléphone malien (ou international validé) vers le format E.164 (ex: +22376000000).
 */
export function normalizePhoneE164(phone: string): string {
  if (!phone || typeof phone !== 'string') return '';
  const cleaned = phone.trim();
  const digits = cleaned.replace(/[\s\-().+]/g, '');
  if (!digits) return '';

  // Numéro malien 8 chiffres sans indicatif -> préfixer +223
  if (/^[56789]\d{7}$/.test(digits)) {
    return `+223${digits}`;
  }
  // Numéro malien avec indicatif 223
  if (/^223[56789]\d{7}$/.test(digits)) {
    return `+${digits}`;
  }
  // Format international 00223...
  if (/^00223[56789]\d{7}$/.test(digits)) {
    return `+${digits.slice(2)}`;
  }
  if (cleaned.startsWith('+')) {
    return `+${digits}`;
  }
  if (digits.startsWith('00') && digits.length > 10) {
    return `+${digits.slice(2)}`;
  }
  return `+${digits}`;
}

/**
 * Combine proprement un indicatif international (+223, +225, +33...) et une saisie locale vers E.164.
 */
export function composeInternationalPhoneE164(dialCode: string, localInput: string): string {
  const raw = String(localInput || '').trim();
  if (!raw) return '';
  if (raw.startsWith('+') || raw.startsWith('00')) {
    return normalizePhoneE164(raw);
  }
  const cleanDial = String(dialCode || '+223').startsWith('+')
    ? String(dialCode || '+223').replace(/[^\d+]/g, '')
    : `+${String(dialCode || '223').replace(/\D/g, '')}`;
  const dialDigits = cleanDial.slice(1);
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  if (dialDigits && digits.startsWith(dialDigits) && digits.length >= dialDigits.length + 7) {
    return `+${digits}`;
  }
  // Retirer un 0 initial pour les formats nationaux (ex: France 06..., Maroc 06...)
  if (dialDigits === '33' || dialDigits === '212') {
    digits = digits.replace(/^0+/, '');
  }
  return `+${dialDigits}${digits}`;
}

export function isValidPhoneForDialCode(dialCode: string, localInput: string): boolean {
  const e164 = composeInternationalPhoneE164(dialCode, localInput);
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) return false;
  if (e164.startsWith('+223')) {
    return /^\+223[56789]\d{7}$/.test(e164);
  }
  return true;
}

export function isValidOtpCodeFormat(code: string): boolean {
  return /^\d{6}$/.test(String(code || '').trim());
}

export interface AccountComplianceInput {
  id: string;
  email?: string | null;
  role?: string | null;
  phoneConfirmed?: boolean;
  phoneVerifiedMeta?: boolean;
  phoneVerifiedProfile?: boolean;
  phone?: string | null;
}

export interface AccountComplianceResult {
  protectedStaff: boolean;
  phoneValidated: boolean;
  compliant: boolean;
  reasons: string[];
}

/**
 * Règle de conformité pour les comptes BKO-Livraison :
 * - Les comptes admin / gestionnaire / comptable ne sont JAMAIS purgés automatiquement.
 * - Tout client ou livreur connecté par mot de passe doit disposer d'un téléphone (+223/E.164)
 *   ou d'une adresse e-mail valide (aucune validation SMS OTP imposée aux clients/livreurs).
 */
export function evaluateAccountCompliance(input: AccountComplianceInput): AccountComplianceResult {
  const role = String(input.role || 'client').toLowerCase();
  const protectedStaff = role === 'admin' || role === 'gestionnaire' || role === 'comptable';

  if (protectedStaff) {
    return {
      protectedStaff: true,
      phoneValidated: true,
      compliant: true,
      reasons: [],
    };
  }

  const phoneValid = Boolean(input.phone && validateMaliPhone(input.phone));
  const emailValid = Boolean(input.email && validateEmail(input.email));
  const phoneValidated = phoneValid;

  const reasons: string[] = [];
  if (!phoneValid && !emailValid) {
    reasons.push('identifiant_manquant');
  }

  return {
    protectedStaff: false,
    phoneValidated,
    compliant: reasons.length === 0,
    reasons,
  };
}
