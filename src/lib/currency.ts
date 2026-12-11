/**
 * Helpers for Malian FCFA currency formatting, calculation, and accounting validation.
 * Currency standard: XOF / FCFA.
 */

export function formatFCFA(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) {
    return '0 FCFA';
  }
  const rounded = Math.round(amount);
  return `${new Intl.NumberFormat('fr-FR').format(rounded)} FCFA`;
}

export function parseFCFA(input: string | number): number {
  if (typeof input === 'number') {
    return isNaN(input) ? 0 : Math.round(input);
  }
  if (!input) return 0;
  // Remove spaces, FCFA, XOF, and commas/dots
  const cleaned = input.toString().replace(/[^0-9]/g, '');
  const parsed = parseInt(cleaned, 10);
  return isNaN(parsed) ? 0 : parsed;
}

export function calculateCommission(amount: number, commissionPercent: number = 10): number {
  if (amount <= 0 || commissionPercent <= 0) return 0;
  return Math.round((amount * commissionPercent) / 100);
}

export function calculateDeliveryMargin(revenueFCFA: number, expenseFCFA: number): {
  marginFCFA: number;
  marginPercent: number;
} {
  const marginFCFA = revenueFCFA - expenseFCFA;
  const marginPercent = revenueFCFA > 0 ? Math.round((marginFCFA / revenueFCFA) * 100) : 0;
  return { marginFCFA, marginPercent };
}
