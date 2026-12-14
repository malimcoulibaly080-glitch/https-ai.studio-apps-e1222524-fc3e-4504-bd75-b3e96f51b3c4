export type UserRole = 'client' | 'livreur' | 'admin' | 'gestionnaire' | 'comptable';

export type CourierStatus = 'en_attente' | 'approuve' | 'rejete' | 'suspendu' | 'info_requise';

export type VehicleType = 'moto' | 'tricycle' | 'voiture' | 'camionnette';

export type OrderServiceType = 'livraison' | 'transport_taxi';

export type TaxiVehiclePreference = 'moto' | 'tricycle' | 'voiture';

export interface UserProfile {
  id: string;
  email?: string;
  full_name: string;
  phone: string;
  role: UserRole;
  is_active: boolean;
  avatar_url?: string;
  phone_verified?: boolean;
  auth_provider?: string;
  created_at: string;
  updated_at?: string;
}

export interface ClientProfile {
  id: string;
  user_id?: string;
  full_name: string;
  phone: string;
  secondary_phone?: string;
  email?: string;
  commune: string;
  quartier: string;
  address_details: string;
  notes?: string;
  total_orders_count?: number;
  total_spent_fcfa?: number;
  created_at: string;
  updated_at?: string;
}

export type Client = ClientProfile;

export interface SavedAddress {
  id: string;
  client_id: string;
  title: string; // Ex: "Boutique ACI 2000", "Domicile Badalabougou"
  commune: string;
  quartier: string;
  address_details: string;
  contact_name: string;
  contact_phone: string;
  lat?: number;
  lng?: number;
  is_default: boolean;
  created_at: string;
}

export interface CourierProfile {
  id: string;
  user_id?: string;
  full_name: string;
  phone: string;
  email?: string;
  commune: string;
  quartier: string;
  vehicle_type: VehicleType;
  vehicle_plate: string; // Immatriculation
  driver_license_number?: string;
  status: CourierStatus; // 'en_attente' | 'approuve' | 'rejete' | 'suspendu' | 'info_requise'
  is_active?: boolean;
  id_document_name?: string;
  id_document_type?: string;
  id_document_number?: string;
  id_document_url?: string;
  profile_photo_url?: string;
  driver_license_file_name?: string;
  driver_license_url?: string;
  rejection_reason?: string;
  commission_rate_percent: number; // e.g. 70% pour le livreur
  total_deliveries: number;
  total_earnings_fcfa: number;
  is_online?: boolean;
  current_lat?: number;
  current_lng?: number;
  current_heading?: number;
  current_speed_kmh?: number;
  last_location_at?: string;
  last_seen_at?: string;
  created_at: string;
  approved_at?: string;
  approved_by?: string;
}

export interface CourierLiveLocation {
  courier_id: string;
  lat: number;
  lng: number;
  heading?: number;
  speed_kmh?: number;
  accuracy_meters?: number;
  is_background?: boolean;
  recorded_at: string;
  updated_at: string;
}

export type OrderStatus = 
  | 'en_attente' 
  | 'confirmee' 
  | 'livreur_affecte' 
  | 'recuperation_effectuee' 
  | 'en_livraison' 
  | 'livree' 
  | 'annulee';

export interface StatusHistoryItem {
  status: OrderStatus;
  changed_at: string;
  changed_by_name: string;
  changed_by_id?: string;
  note?: string;
}

export type PaymentMethod = 'especes' | 'orange_money';

export type PaymentStatus = 'en_attente' | 'paye' | 'echoue' | 'rembourse';

export interface Order {
  id: string;
  tracking_number: string; // e.g. BKO-2026-1042
  client_id?: string;
  user_id?: string; // Compte Supabase du client
  client_name: string;
  client_phone: string;
  
  // Point de ramassage (Expéditeur)
  pickup_commune: string;
  pickup_quartier: string;
  pickup_address: string;
  pickup_contact_name: string;
  pickup_contact_phone: string;
  pickup_lat?: number;
  pickup_lng?: number;

  // Point de livraison (Destinataire)
  delivery_commune: string;
  delivery_quartier: string;
  delivery_address: string;
  delivery_contact_name: string;
  delivery_contact_phone: string;
  delivery_lat?: number;
  delivery_lng?: number;

  // Spécifications du colis ou course Taxi / Passagers
  service_type?: OrderServiceType;
  passenger_count?: number;
  ride_vehicle_preference?: TaxiVehiclePreference;
  parcel_description: string;
  parcel_weight_kg?: number;
  parcel_value_fcfa?: number; // Valeur marchande déclarée
  delivery_fee_fcfa: number; // Prix de livraison en FCFA
  cod_amount_fcfa?: number; // Cash On Delivery / Montant à encaisser pour le vendeur

  // Livreur affecté
  courier_id?: string;
  courier_name?: string;
  courier_phone?: string;
  courier_lat?: number;
  courier_lng?: number;
  courier_heading?: number;
  courier_speed_kmh?: number;
  courier_location_updated_at?: string;

  // Statuts et dates
  status: OrderStatus;
  status_history: StatusHistoryItem[];
  created_at: string;
  updated_at?: string;
  delivered_at?: string;

  // Paiement
  payment_status: PaymentStatus;
  payment_method: PaymentMethod;
  payment_ref?: string;
  payment_provider?: 'cash' | 'direct';

  // Code de confirmation de réception (sécurité livraison / OTP client)
  confirmation_code?: string;
  otp_code?: string; // Code OTP à 4 chiffres généré pour confirmation de livraison
  estimated_distance_km?: number;
  estimated_duration_min?: number;
}

export interface PaymentRecord {
  id: string;
  order_id: string;
  order_tracking: string;
  client_name?: string;
  amount_fcfa: number;
  method: PaymentMethod;
  provider: 'cash' | 'direct';
  transaction_ref?: string; // Référence Orange Money / Paiement direct
  status: PaymentStatus;
  verified_by?: string;
  webhook_verified: boolean;
  reconciled_by_admin?: boolean;
  reconciled_at?: string;
  received_at?: string;
  receipt_url?: string;
  notes?: string;
  created_at: string;
}

export interface PaymentEvent {
  id: string;
  payment_id?: string;
  order_id?: string;
  provider: string;
  event_type: string;
  payload: Record<string, any>;
  created_at: string;
}

export interface DeliveryPricingRule {
  id: string;
  name: string;
  base_fee_fcfa: number;
  river_crossing_fee_fcfa: number; // Traversée Pont des Martyrs, Pont du Roi Fahd ou 3ème Pont
  extra_weight_per_kg_fcfa: number;
  peripherie_extra_fcfa: number;
  is_active: boolean;
}

export type ExpenseCategory = 
  | 'carburant' 
  | 'maintenance_motos' 
  | 'salaires' 
  | 'forfait_telephonique' 
  | 'loyer_agence' 
  | 'materiel_emballage' 
  | 'autres';

export interface ExpenseRecord {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount_fcfa: number;
  date: string;
  recorded_by: string;
  receipt_ref?: string;
  notes?: string;
  created_at: string;
}

export type NotificationType = 
  | 'nouvelle_commande' 
  | 'commande_affectee' 
  | 'statut_change' 
  | 'livraison_terminee' 
  | 'paiement_recu' 
  | 'livreur_inscription' 
  | 'livreur_valide' 
  | 'alerte_admin';

export interface AppNotification {
  id: string;
  user_id?: string; // Destinataire spécifique ou null si admin
  type: NotificationType;
  title: string;
  message: string;
  read: boolean;
  order_id?: string;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  user_id?: string;
  user_email?: string;
  user_role: string;
  action: string;
  entity_type: 'order' | 'courier' | 'client' | 'payment' | 'pricing' | 'system';
  entity_id?: string;
  details: string;
  created_at: string;
}

export interface AccountingSummary {
  totalRevenueFCFA: number; // Chiffre d'affaires facturé
  totalCollectedFCFA: number; // Recettes réelles encaissées
  totalUncollectedFCFA: number; // Impayés en attente
  totalExpensesFCFA: number; // Dépenses réelles
  netBalanceFCFA: number; // Solde net de caisse
  ordersCount: {
    total: number;
    en_attente: number;
    confirmee: number;
    livreur_affecte: number;
    recuperation_effectuee: number;
    en_livraison: number;
    livree: number;
    annulee: number;
  };
}
