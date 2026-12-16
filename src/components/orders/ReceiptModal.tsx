import React from 'react';
import { Order, PaymentRecord } from '../../types';
import { formatFCFA } from '../../lib/currency';
import { getOrderStatusLabel, parseOrderServiceInfo } from '../../lib/tracking';
import { X, Printer, CheckCircle2, MapPin, Phone, ShieldCheck } from 'lucide-react';

interface ReceiptModalProps {
  order: Order | null;
  payment?: PaymentRecord;
  isOpen: boolean;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ order, payment, isOpen, onClose }) => {
  if (!isOpen || !order) return null;

  const handlePrint = () => {
    window.print();
  };

  const isPaid = order.payment_status === 'paye' || payment?.status === 'paye';
  const info = parseOrderServiceInfo(order);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs overflow-y-auto print:p-0 print:bg-white">
      <div className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden print:border-none print:shadow-none print:bg-white print:text-black">
        {/* Header - Not printed */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/50 print:hidden">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-orange-500" />
            <span className="text-sm font-semibold text-slate-200">
              {info.isTaxi ? 'Reçu Officiel Course Taxi' : 'Reçu Officiel de Livraison'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold shadow-xs transition"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimer / Télécharger
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Receipt Body */}
        <div className="p-6 sm:p-8 space-y-6 text-slate-100 print:text-black print:p-4">
          {/* Logo & Company info */}
          <div className="flex items-start justify-between border-b border-slate-800 print:border-black/20 pb-5">
            <div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-orange-500 text-white flex items-center justify-center font-black text-sm">
                  BKO
                </div>
                <h1 className="text-xl font-bold tracking-tight text-white print:text-black">
                  BKO-LIVRAISON MALI
                </h1>
              </div>
              <p className="text-xs text-slate-400 print:text-gray-600 mt-1">
                Plateforme logistique & transport express urbain
              </p>
              <p className="text-xs text-slate-400 print:text-gray-600">
                District de Bamako • Hamdallaye ACI 2000 • Tél: +223 76 00 00 00
              </p>
            </div>

            <div className="text-right">
              <span className="inline-block px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-orange-500/10 text-orange-400 border border-orange-500/30 print:border-gray-400 print:text-black">
                {isPaid ? 'PAYÉ / REÇU' : info.isTaxi ? 'FACTURE TAXI' : 'FACTURE LIVRAISON'}
              </span>
              <p className="text-xs text-slate-400 print:text-gray-600 mt-1.5">
                Date : {new Date(order.created_at).toLocaleDateString('fr-FR')}
              </p>
            </div>
          </div>

          {/* Tracking & Status Banner */}
          <div className="bg-slate-950/60 print:bg-gray-100 rounded-xl p-4 border border-slate-800/80 print:border-gray-300 flex items-center justify-between">
            <div>
              <span className="text-[11px] uppercase tracking-wider text-slate-400 print:text-gray-600 font-semibold block">
                N° de Suivi Unique
              </span>
              <span className="text-lg font-mono font-bold text-orange-400 print:text-black">
                {order.tracking_number}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[11px] uppercase tracking-wider text-slate-400 print:text-gray-600 font-semibold block">
                Statut de la course
              </span>
              <span className="text-xs font-semibold text-emerald-400 print:text-emerald-700 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {getOrderStatusLabel(order.status, info.serviceType)}
              </span>
            </div>
          </div>

          {/* Route details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-950/40 print:bg-gray-50 border border-slate-800/60 print:border-gray-200">
              <span className="text-orange-400 print:text-black font-semibold flex items-center gap-1 mb-1.5">
                <MapPin className="w-3.5 h-3.5" />{' '}
                {info.isTaxi ? 'Prise en charge (Passager)' : 'Point de Ramassage (Expéditeur)'}
              </span>
              <p className="font-medium text-slate-200 print:text-black">{order.pickup_contact_name}</p>
              <p className="text-slate-400 print:text-gray-600">{order.pickup_commune} • {order.pickup_quartier}</p>
              <p className="text-slate-400 print:text-gray-600">{order.pickup_address}</p>
              <p className="text-slate-300 print:text-gray-700 mt-1 font-mono flex items-center gap-1">
                <Phone className="w-3 h-3 text-slate-500" /> {order.pickup_contact_phone}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/40 print:bg-gray-50 border border-slate-800/60 print:border-gray-200">
              <span className="text-emerald-400 print:text-black font-semibold flex items-center gap-1 mb-1.5">
                <MapPin className="w-3.5 h-3.5" />{' '}
                {info.isTaxi ? 'Destination (Passager)' : 'Point de Livraison (Destinataire)'}
              </span>
              <p className="font-medium text-slate-200 print:text-black">{order.delivery_contact_name}</p>
              <p className="text-slate-400 print:text-gray-600">{order.delivery_commune} • {order.delivery_quartier}</p>
              <p className="text-slate-400 print:text-gray-600">{order.delivery_address}</p>
              <p className="text-slate-300 print:text-gray-700 mt-1 font-mono flex items-center gap-1">
                <Phone className="w-3 h-3 text-slate-500" /> {order.delivery_contact_phone}
              </p>
            </div>
          </div>

          {/* Parcel & Financials Table */}
          <div className="border border-slate-800 print:border-gray-300 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/80 print:bg-gray-200 text-slate-400 print:text-black border-b border-slate-800 print:border-gray-300">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">
                    {info.isTaxi ? 'Description du Trajet Taxi' : 'Description du Colis'}
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-center">
                    {info.isTaxi ? 'Passagers / Véhicule' : 'Poids'}
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">Montant (FCFA)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 print:divide-gray-200 text-slate-300 print:text-black">
                {!info.isTaxi && Array.isArray(order.items) && order.items.length > 0 ? (
                  order.items.map((it, idx) => (
                    <tr key={it.id || idx}>
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-white print:text-black">
                          {it.quantity}× {it.is_custom_item && it.custom_item_name ? it.custom_item_name : it.item_name}
                        </p>
                        <span className="text-[11px] text-slate-400 print:text-gray-600 block">
                          {it.category_label} · {it.description}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        {it.weight_kg} kg
                        {it.length_cm && it.width_cm && it.height_cm
                          ? ` (${it.length_cm}×${it.width_cm}×${it.height_cm})`
                          : ''}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-400 print:text-gray-600">
                        {idx === 0 ? formatFCFA(order.delivery_fee_fcfa) : 'Inclus'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="py-3 px-3">
                      <p className="font-medium text-white print:text-black">
                        {info.cleanDescription ||
                          (info.isTaxi ? `Transport passager (${info.passengerCount} pers.)` : order.parcel_description)}
                      </p>
                      <span className="text-[11px] text-slate-500 print:text-gray-500">
                        {info.isTaxi ? 'Course Taxi intra-Bamako' : 'Transport urbain intra-Bamako'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      {info.isTaxi
                        ? `${info.passengerCount} pass. (${info.vehicleLabel})`
                        : `${order.declared_total_weight_kg || order.parcel_weight_kg || 1} kg`}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-medium">
                      {formatFCFA(order.delivery_fee_fcfa)}
                    </td>
                  </tr>
                )}

                {order.delivery_mode === 'scheduled' && order.scheduled_date && (
                  <tr>
                    <td colSpan={2} className="py-2 px-3 text-[11px] text-orange-300 print:text-black">
                      Livraison programmée (UTC+0 Mali) : {order.scheduled_date}
                      {order.scheduled_start_at && order.scheduled_end_at
                        ? ` (${new Date(order.scheduled_start_at).toISOString().slice(11, 16)} - ${new Date(
                            order.scheduled_end_at
                          )
                            .toISOString()
                            .slice(11, 16)})`
                        : ''}
                    </td>
                    <td className="py-2 px-3 text-right text-[11px] font-mono">Programmée</td>
                  </tr>
                )}

                {Array.isArray(order.price_breakdown?.lines) &&
                  order.price_breakdown!.lines.map((line) => (
                    <tr key={line.code} className="bg-slate-950/30 print:bg-gray-50">
                      <td colSpan={2} className="py-1.5 px-3 text-[11px] text-slate-400 print:text-gray-600">
                        {line.label}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono text-[11px] text-slate-300 print:text-black">
                        {formatFCFA(line.amount_fcfa)}
                      </td>
                    </tr>
                  ))}

                {!info.isTaxi && order.cod_amount_fcfa && order.cod_amount_fcfa > 0 ? (
                  <tr>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-amber-300 print:text-black">
                        Encaissement Marchand (Cash on Delivery)
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center">-</td>
                    <td className="py-2.5 px-3 text-right font-mono font-medium text-amber-400 print:text-black">
                      {formatFCFA(order.cod_amount_fcfa)}
                    </td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot className="bg-slate-950/80 print:bg-gray-100 font-semibold border-t border-slate-800 print:border-gray-300">
                <tr>
                  <td colSpan={2} className="py-3 px-3 text-slate-300 print:text-black">
                    {info.isTaxi ? 'Frais de Course Totaux' : 'Frais de Livraison Totaux'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-sm text-orange-400 print:text-black font-bold">
                    {formatFCFA(order.delivery_fee_fcfa)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Payment metadata */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between text-xs text-slate-400 print:text-gray-600 gap-2 pt-2 border-t border-slate-800 print:border-gray-300">
            <div>
              <p>Mode de règlement : <strong className="text-slate-200 print:text-black uppercase">{order.payment_method.replace('_', ' ')}</strong></p>
              {order.payment_ref && <p className="font-mono mt-0.5">Réf Transaction : {order.payment_ref}</p>}
            </div>
            <div className="text-right">
              <p>Livreur assigné : <span className="text-slate-200 print:text-black font-medium">{order.courier_name || 'Service Logistique BKO'}</span></p>
            </div>
          </div>

          {/* Stamp / Legal note */}
          <div className="text-center text-[10px] text-slate-500 print:text-gray-500 pt-4 border-t border-dashed border-slate-800 print:border-gray-300">
            Ce document tient lieu de reçu officiel de transport pour la plateforme BKO-Livraison à Bamako (Mali).
            Toute réclamation doit être signalée dans un délai de 24h avec le numéro de suivi {order.tracking_number}.
          </div>
        </div>
      </div>
    </div>
  );
};
