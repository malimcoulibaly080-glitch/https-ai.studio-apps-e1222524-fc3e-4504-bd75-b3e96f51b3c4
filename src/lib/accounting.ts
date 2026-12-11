import { Order, PaymentRecord, ExpenseRecord, AccountingSummary } from '../types';

export function calculateFinancialSummary(
  orders: Order[],
  payments: PaymentRecord[],
  expenses: ExpenseRecord[]
): AccountingSummary {
  // Total Revenue: sum of all completed or active delivery fees (excluding cancelled)
  const totalRevenueFCFA = orders.reduce((sum, o) => {
    if (o.status !== 'annulee') {
      return sum + (o.delivery_fee_fcfa || 0);
    }
    return sum;
  }, 0);

  // Total Collected: payments with status 'paye'
  const totalCollectedFCFA = payments.reduce((sum, p) => {
    if (p.status === 'paye') {
      return sum + (p.amount_fcfa || 0);
    }
    return sum;
  }, 0);

  // Total Uncollected: payments with status 'en_attente'
  const totalUncollectedFCFA = payments.reduce((sum, p) => {
    if (p.status === 'en_attente') {
      return sum + (p.amount_fcfa || 0);
    }
    return sum;
  }, 0);

  // Total Expenses: sum of all recorded expenses
  const totalExpensesFCFA = expenses.reduce((sum, e) => sum + (e.amount_fcfa || 0), 0);

  // Net Balance: Collected Revenue minus Expenses
  const netBalanceFCFA = totalCollectedFCFA - totalExpensesFCFA;

  const ordersCount = {
    total: orders.length,
    en_attente: orders.filter((o) => o.status === 'en_attente').length,
    confirmee: orders.filter((o) => o.status === 'confirmee').length,
    livreur_affecte: orders.filter((o) => o.status === 'livreur_affecte').length,
    recuperation_effectuee: orders.filter((o) => o.status === 'recuperation_effectuee').length,
    en_livraison: orders.filter((o) => o.status === 'en_livraison').length,
    livree: orders.filter((o) => o.status === 'livree').length,
    annulee: orders.filter((o) => o.status === 'annulee').length,
  };

  return {
    totalRevenueFCFA,
    totalCollectedFCFA,
    totalUncollectedFCFA,
    totalExpensesFCFA,
    netBalanceFCFA,
    ordersCount,
  };
}

export function generateCSVExport(orders: Order[], payments: PaymentRecord[], expenses: ExpenseRecord[]): string {
  const lines: string[] = [];
  lines.push('--- BKO-LIVRAISON : EXPORT COMPTABLE OFFICIEL ---');
  lines.push(`Date d'exportation: ${new Date().toLocaleString('fr-FR')}`);
  lines.push('');

  // 1. Commandes
  lines.push('NUMERO_SUIVI;CLIENT;EXPEDITEUR;COMMUNE_DESTINATION;PRIX_FCFA;STATUT;MODE_PAIEMENT;DATE');
  orders.forEach((o) => {
    lines.push(
      `"${o.tracking_number}";"${o.client_name}";"${o.pickup_contact_name}";"${o.delivery_commune}";${o.delivery_fee_fcfa};"${o.status}";"${o.payment_method}";"${o.created_at}"`
    );
  });

  lines.push('');
  // 2. Encaissements / Paiements
  lines.push('REFERENCE;COMMANDE;MODE_PAIEMENT;FOURNISSEUR;MONTANT_FCFA;STATUT;WEBHOOK_VERIFIE;DATE');
  payments.forEach((p) => {
    lines.push(
      `"${p.transaction_ref || p.id}";"${p.order_tracking}";"${p.method}";"${p.provider}";${p.amount_fcfa};"${p.status}";${p.webhook_verified ? 'OUI' : 'NON'};"${p.created_at}"`
    );
  });

  lines.push('');
  // 3. Dépenses
  lines.push('CATEGORIE;TITRE;MONTANT_FCFA;DATE;ENREGISTRE_PAR;REFERENCE_RECU');
  expenses.forEach((e) => {
    lines.push(
      `"${e.category}";"${e.title}";${e.amount_fcfa};"${e.date}";"${e.recorded_by}";"${e.receipt_ref || ''}"`
    );
  });

  return lines.join('\n');
}
