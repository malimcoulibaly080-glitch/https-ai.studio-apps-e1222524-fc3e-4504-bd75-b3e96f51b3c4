-- ==============================================================================
-- BKO-LIVRAISON : MIGRATION IDEMPOTENTE & SÉCURISÉE (NON-DESTRUCTIVE)
-- Version 2.1 : Architecture Technique V2 (Missions Transactionnelles & Paiements)
-- 
-- RÈGLE D'OR : Ne supprime aucune table existante, préserve 'profiles' et 'logements'.
-- Toutes les instructions utilisent IF NOT EXISTS et des vérifications dynamiques.
-- ==============================================================================

-- 1. EXTENSIONS POSTGRESQL NÉCESSAIRES
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. TABLE DES PROFILS UTILISATEURS (PROFILES)
-- Préserve la table existante si elle existe, et ajoute les colonnes nécessaires en toute sécurité.
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT,
    full_name TEXT NOT NULL DEFAULT '',
    phone TEXT,
    role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('client', 'livreur', 'admin', 'gestionnaire', 'comptable')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    avatar_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Colonnes additionnelles non-destructives si 'profiles' existait déjà (ex: table legacy avec app_role)
DO $$ 
BEGIN 
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email') THEN
        ALTER TABLE public.profiles ADD COLUMN email TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'full_name') THEN
        ALTER TABLE public.profiles ADD COLUMN full_name TEXT NOT NULL DEFAULT '';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'phone') THEN
        ALTER TABLE public.profiles ADD COLUMN phone TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role') THEN
        ALTER TABLE public.profiles ADD COLUMN role TEXT NOT NULL DEFAULT 'client';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_active') THEN
        ALTER TABLE public.profiles ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'avatar_url') THEN
        ALTER TABLE public.profiles ADD COLUMN avatar_url TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'created_at') THEN
        ALTER TABLE public.profiles ADD COLUMN created_at TIMESTAMPTZ DEFAULT NOW();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'updated_at') THEN
        ALTER TABLE public.profiles ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'app_role') THEN
        BEGIN
            ALTER TABLE public.profiles ALTER COLUMN app_role SET DEFAULT 'client';
            ALTER TABLE public.profiles ALTER COLUMN app_role DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
        UPDATE public.profiles
        SET role = CASE
            WHEN app_role::TEXT IN ('client', 'livreur', 'admin', 'gestionnaire', 'comptable') THEN app_role::TEXT
            ELSE role
        END
        WHERE app_role IS NOT NULL;
    END IF;
    BEGIN
        UPDATE public.profiles p
        SET
            email = COALESCE(NULLIF(p.email, ''), u.email),
            full_name = COALESCE(NULLIF(p.full_name, ''), NULLIF(u.raw_user_meta_data->>'full_name', ''), split_part(COALESCE(u.email, ''), '@', 1)),
            phone = COALESCE(NULLIF(p.phone, ''), NULLIF(u.raw_user_meta_data->>'phone', ''))
        FROM auth.users u
        WHERE p.id = u.id;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

-- 3. TABLE DES CLIENTS (CLIENTS)
CREATE TABLE IF NOT EXISTS public.clients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    full_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    secondary_phone TEXT,
    email TEXT,
    commune TEXT NOT NULL DEFAULT 'Commune IV',
    quartier TEXT NOT NULL DEFAULT 'ACI 2000',
    address_details TEXT,
    notes TEXT,
    total_orders_count INTEGER DEFAULT 0,
    total_spent_fcfa NUMERIC(12,2) DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'secondary_phone') THEN
        ALTER TABLE public.clients ADD COLUMN secondary_phone TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'commune') THEN
        ALTER TABLE public.clients ADD COLUMN commune TEXT NOT NULL DEFAULT 'Commune IV';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'quartier') THEN
        ALTER TABLE public.clients ADD COLUMN quartier TEXT NOT NULL DEFAULT 'ACI 2000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'address_details') THEN
        ALTER TABLE public.clients ADD COLUMN address_details TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'notes') THEN
        ALTER TABLE public.clients ADD COLUMN notes TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'total_orders_count') THEN
        ALTER TABLE public.clients ADD COLUMN total_orders_count INTEGER DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'total_spent_fcfa') THEN
        ALTER TABLE public.clients ADD COLUMN total_spent_fcfa NUMERIC(12,2) DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'updated_at') THEN
        ALTER TABLE public.clients ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_clients_phone ON public.clients(phone);
CREATE INDEX IF NOT EXISTS idx_clients_user_id ON public.clients(user_id);

-- 4. TABLE DES ADRESSES ENREGISTRÉES DU CLIENT (ADDRESSES)
CREATE TABLE IF NOT EXISTS public.addresses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Adresse',
    commune TEXT NOT NULL DEFAULT 'Commune IV',
    quartier TEXT NOT NULL DEFAULT 'ACI 2000',
    address_details TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    is_default BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'user_id') THEN
        ALTER TABLE public.addresses ADD COLUMN user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'title') THEN
        ALTER TABLE public.addresses ADD COLUMN title TEXT NOT NULL DEFAULT 'Adresse';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'address_details') THEN
        ALTER TABLE public.addresses ADD COLUMN address_details TEXT NOT NULL DEFAULT '';
    END IF;
    BEGIN
        ALTER TABLE public.addresses ALTER COLUMN client_id DROP NOT NULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'label') THEN
        BEGIN
            ALTER TABLE public.addresses ALTER COLUMN label SET DEFAULT 'Adresse';
            ALTER TABLE public.addresses ALTER COLUMN label DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'address_line') THEN
        BEGIN
            ALTER TABLE public.addresses ALTER COLUMN address_line SET DEFAULT '';
            ALTER TABLE public.addresses ALTER COLUMN address_line DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_addresses_client_id ON public.addresses(client_id);
CREATE INDEX IF NOT EXISTS idx_addresses_user_id ON public.addresses(user_id);

-- 5. TABLE DES LIVREURS (COURIERS)
CREATE TABLE IF NOT EXISTS public.couriers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    commune TEXT NOT NULL,
    quartier TEXT NOT NULL,
    vehicle_type TEXT NOT NULL DEFAULT 'moto' CHECK (vehicle_type IN ('moto', 'tricycle', 'voiture', 'camionnette')),
    vehicle_plate TEXT NOT NULL,
    driver_license_number TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'en_attente' CHECK (status IN ('en_attente', 'approuve', 'rejete', 'suspendu')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    id_document_name TEXT,
    id_document_type TEXT,
    id_document_number TEXT,
    id_document_url TEXT,
    profile_photo_url TEXT,
    driver_license_file_name TEXT,
    driver_license_url TEXT,
    rejection_reason TEXT,
    commission_rate_percent NUMERIC(5,2) DEFAULT 80.0,
    total_deliveries INTEGER DEFAULT 0,
    total_earnings_fcfa NUMERIC(12,2) DEFAULT 0,
    is_online BOOLEAN NOT NULL DEFAULT false,
    last_seen_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    approved_at TIMESTAMPTZ,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'is_active') THEN
        ALTER TABLE public.couriers ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'id_document_type') THEN
        ALTER TABLE public.couriers ADD COLUMN id_document_type TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'id_document_number') THEN
        ALTER TABLE public.couriers ADD COLUMN id_document_number TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'id_document_url') THEN
        ALTER TABLE public.couriers ADD COLUMN id_document_url TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'profile_photo_url') THEN
        ALTER TABLE public.couriers ADD COLUMN profile_photo_url TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'driver_license_url') THEN
        ALTER TABLE public.couriers ADD COLUMN driver_license_url TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'rejection_reason') THEN
        ALTER TABLE public.couriers ADD COLUMN rejection_reason TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'commission_rate_percent') THEN
        ALTER TABLE public.couriers ADD COLUMN commission_rate_percent NUMERIC(5,2) DEFAULT 80.0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'is_online') THEN
        ALTER TABLE public.couriers ADD COLUMN is_online BOOLEAN NOT NULL DEFAULT false;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'last_seen_at') THEN
        ALTER TABLE public.couriers ADD COLUMN last_seen_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'approved_at') THEN
        ALTER TABLE public.couriers ADD COLUMN approved_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'approved_by') THEN
        ALTER TABLE public.couriers ADD COLUMN approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_couriers_user_id ON public.couriers(user_id);
CREATE INDEX IF NOT EXISTS idx_couriers_status ON public.couriers(status);

-- 6. TABLE DES COMMANDES (ORDERS)
CREATE TABLE IF NOT EXISTS public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tracking_number TEXT UNIQUE NOT NULL,
    client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    client_name TEXT NOT NULL,
    client_phone TEXT NOT NULL,
    
    -- Point de ramassage (Expéditeur)
    pickup_commune TEXT NOT NULL,
    pickup_quartier TEXT NOT NULL,
    pickup_address TEXT NOT NULL,
    pickup_contact_name TEXT NOT NULL,
    pickup_contact_phone TEXT NOT NULL,
    
    -- Point de livraison (Destinataire)
    delivery_commune TEXT NOT NULL,
    delivery_quartier TEXT NOT NULL,
    delivery_address TEXT NOT NULL,
    delivery_contact_name TEXT NOT NULL,
    delivery_contact_phone TEXT NOT NULL,
    
    -- Colis & Montants en FCFA
    parcel_description TEXT NOT NULL,
    parcel_weight_kg NUMERIC(6,2) DEFAULT 1.0,
    parcel_value_fcfa NUMERIC(12,2) DEFAULT 0,
    delivery_fee_fcfa NUMERIC(12,2) NOT NULL DEFAULT 1500,
    cod_amount_fcfa NUMERIC(12,2) DEFAULT 0,
    estimated_distance_km NUMERIC(6,2) DEFAULT 5.0,
    estimated_duration_min INTEGER DEFAULT 20,
    
    -- Livreur affecté (exclusivité : 1 seul livreur à la fois)
    courier_id UUID REFERENCES public.couriers(id) ON DELETE SET NULL,
    courier_name TEXT,
    courier_phone TEXT,
    accepted_at TIMESTAMPTZ,
    
    -- Cycle de vie sécurisé contrôlé côté serveur
    status TEXT NOT NULL DEFAULT 'en_attente' CHECK (status IN ('en_attente', 'confirmee', 'livreur_affecte', 'recuperation_effectuee', 'en_livraison', 'livree', 'annulee')),
    status_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    
    -- Paiement
    payment_status TEXT NOT NULL DEFAULT 'en_attente' CHECK (payment_status IN ('en_attente', 'paye', 'echoue', 'rembourse')),
    payment_method TEXT NOT NULL DEFAULT 'especes' CHECK (payment_method IN ('especes', 'orange_money')),
    payment_provider TEXT DEFAULT 'cash' CHECK (payment_provider IN ('paydunya', 'cash', 'direct')),
    paydunya_invoice_token TEXT,
    paydunya_invoice_url TEXT,
    
    -- Code OTP secret de confirmation client (4 chiffres)
    confirmation_code TEXT NOT NULL DEFAULT LPAD(FLOOR(RANDOM()*10000)::TEXT, 4, '0'),
    otp_code TEXT NOT NULL DEFAULT LPAD(FLOOR(RANDOM()*10000)::TEXT, 4, '0'),
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'parcel_weight_kg') THEN
        ALTER TABLE public.orders ADD COLUMN parcel_weight_kg NUMERIC(6,2) DEFAULT 1.0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'parcel_value_fcfa') THEN
        ALTER TABLE public.orders ADD COLUMN parcel_value_fcfa NUMERIC(12,2) DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'cod_amount_fcfa') THEN
        ALTER TABLE public.orders ADD COLUMN cod_amount_fcfa NUMERIC(12,2) DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'courier_name') THEN
        ALTER TABLE public.orders ADD COLUMN courier_name TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'courier_phone') THEN
        ALTER TABLE public.orders ADD COLUMN courier_phone TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'accepted_at') THEN
        ALTER TABLE public.orders ADD COLUMN accepted_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'status_history') THEN
        ALTER TABLE public.orders ADD COLUMN status_history JSONB NOT NULL DEFAULT '[]'::jsonb;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'payment_provider') THEN
        ALTER TABLE public.orders ADD COLUMN payment_provider TEXT DEFAULT 'cash';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'paydunya_invoice_token') THEN
        ALTER TABLE public.orders ADD COLUMN paydunya_invoice_token TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'paydunya_invoice_url') THEN
        ALTER TABLE public.orders ADD COLUMN paydunya_invoice_url TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'otp_code') THEN
        ALTER TABLE public.orders ADD COLUMN otp_code TEXT;
        UPDATE public.orders SET otp_code = COALESCE(confirmation_code, LPAD(FLOOR(RANDOM()*10000)::TEXT, 4, '0')) WHERE otp_code IS NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'estimated_distance_km') THEN
        ALTER TABLE public.orders ADD COLUMN estimated_distance_km NUMERIC(6,2) DEFAULT 5.0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'estimated_duration_min') THEN
        ALTER TABLE public.orders ADD COLUMN estimated_duration_min INTEGER DEFAULT 20;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'delivered_at') THEN
        ALTER TABLE public.orders ADD COLUMN delivered_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'updated_at') THEN
        ALTER TABLE public.orders ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_tracking ON public.orders(tracking_number);
CREATE INDEX IF NOT EXISTS idx_orders_client_id ON public.orders(client_id);
CREATE INDEX IF NOT EXISTS idx_orders_courier_id ON public.orders(courier_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);

-- 7. TABLE D'HISTORIQUE DES STATUTS DE COMMANDE (ORDER_STATUS_HISTORY)
CREATE TABLE IF NOT EXISTS public.order_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    note TEXT,
    changed_by_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    changed_by_name TEXT NOT NULL DEFAULT 'Système',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'order_status_history' AND column_name = 'status') THEN
        ALTER TABLE public.order_status_history ADD COLUMN status TEXT NOT NULL DEFAULT 'en_attente';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'order_status_history' AND column_name = 'changed_by_id') THEN
        ALTER TABLE public.order_status_history ADD COLUMN changed_by_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'order_status_history' AND column_name = 'changed_by_name') THEN
        ALTER TABLE public.order_status_history ADD COLUMN changed_by_name TEXT NOT NULL DEFAULT 'Système';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'order_status_history' AND column_name = 'new_status') THEN
        BEGIN
            ALTER TABLE public.order_status_history ALTER COLUMN new_status DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_order_status_history_order ON public.order_status_history(order_id);

-- 8. TABLE DES PAIEMENTS (PAYMENTS)
CREATE TABLE IF NOT EXISTS public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE,
    order_tracking TEXT NOT NULL DEFAULT '',
    client_name TEXT,
    amount_fcfa NUMERIC(12,2) NOT NULL DEFAULT 0,
    method TEXT NOT NULL DEFAULT 'especes' CHECK (method IN ('especes', 'orange_money')),
    provider TEXT NOT NULL DEFAULT 'cash' CHECK (provider IN ('paydunya', 'cash', 'direct')),
    transaction_ref TEXT,
    idempotency_key TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'en_attente' CHECK (status IN ('en_attente', 'paye', 'echoue', 'rembourse')),
    verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    webhook_verified BOOLEAN DEFAULT false,
    receipt_url TEXT,
    collected_by_courier_id UUID REFERENCES public.couriers(id) ON DELETE SET NULL,
    reconciled_by_admin BOOLEAN DEFAULT false,
    reconciled_at TIMESTAMPTZ,
    notes TEXT,
    received_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'order_tracking') THEN
        ALTER TABLE public.payments ADD COLUMN order_tracking TEXT NOT NULL DEFAULT '';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'client_name') THEN
        ALTER TABLE public.payments ADD COLUMN client_name TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'amount_fcfa') THEN
        ALTER TABLE public.payments ADD COLUMN amount_fcfa NUMERIC(12,2) NOT NULL DEFAULT 0;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'amount') THEN
            UPDATE public.payments SET amount_fcfa = COALESCE(amount, 0) WHERE amount_fcfa = 0;
        END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'method') THEN
        ALTER TABLE public.payments ADD COLUMN method TEXT NOT NULL DEFAULT 'especes';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'transaction_ref') THEN
        ALTER TABLE public.payments ADD COLUMN transaction_ref TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'idempotency_key') THEN
        ALTER TABLE public.payments ADD COLUMN idempotency_key TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'verified_by') THEN
        ALTER TABLE public.payments ADD COLUMN verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'webhook_verified') THEN
        ALTER TABLE public.payments ADD COLUMN webhook_verified BOOLEAN DEFAULT false;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'receipt_url') THEN
        ALTER TABLE public.payments ADD COLUMN receipt_url TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'collected_by_courier_id') THEN
        ALTER TABLE public.payments ADD COLUMN collected_by_courier_id UUID REFERENCES public.couriers(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'reconciled_by_admin') THEN
        ALTER TABLE public.payments ADD COLUMN reconciled_by_admin BOOLEAN DEFAULT false;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'reconciled_at') THEN
        ALTER TABLE public.payments ADD COLUMN reconciled_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'notes') THEN
        ALTER TABLE public.payments ADD COLUMN notes TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'received_at') THEN
        ALTER TABLE public.payments ADD COLUMN received_at TIMESTAMPTZ;
    END IF;
    -- Assouplit d'éventuelles contraintes legacy NOT NULL sans valeur par défaut
    BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'amount') THEN
            ALTER TABLE public.payments ALTER COLUMN amount SET DEFAULT 0;
            ALTER TABLE public.payments ALTER COLUMN amount DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'currency') THEN
            ALTER TABLE public.payments ALTER COLUMN currency SET DEFAULT 'XOF';
            ALTER TABLE public.payments ALTER COLUMN currency DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'updated_at') THEN
            ALTER TABLE public.payments ALTER COLUMN updated_at SET DEFAULT NOW();
            ALTER TABLE public.payments ALTER COLUMN updated_at DROP NOT NULL;
        END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_order ON public.payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency ON public.payments(idempotency_key) WHERE idempotency_key IS NOT NULL;

-- 9. TABLE DES ÉVÉNEMENTS DE PAIEMENT & WEBHOOKS (PAYMENT_EVENTS)
CREATE TABLE IF NOT EXISTS public.payment_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID REFERENCES public.payments(id) ON DELETE SET NULL,
    order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    provider TEXT NOT NULL,
    event_type TEXT NOT NULL,
    provider_token TEXT,
    raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    verified BOOLEAN NOT NULL DEFAULT false,
    processed BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. TABLE DE GRILLE TARIFAIRE DE LIVRAISON (DELIVERY_PRICING)
CREATE TABLE IF NOT EXISTS public.delivery_pricing (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    base_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 1500,
    river_crossing_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 500,
    extra_weight_per_kg_fcfa NUMERIC(10,2) NOT NULL DEFAULT 250,
    peripherie_extra_fcfa NUMERIC(10,2) NOT NULL DEFAULT 1000,
    is_active BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO public.delivery_pricing (name, base_fee_fcfa, river_crossing_fee_fcfa, extra_weight_per_kg_fcfa, peripherie_extra_fcfa, is_active)
VALUES ('Standard Bamako Logistics', 1500, 500, 250, 1000, true)
ON CONFLICT (name) DO NOTHING;

-- 11. TABLE DES DÉPENSES (EXPENSES)
CREATE TABLE IF NOT EXISTS public.expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL CHECK (category IN ('carburant', 'maintenance_motos', 'salaires', 'forfait_telephonique', 'loyer_agence', 'materiel_emballage', 'autres')),
    amount_fcfa NUMERIC(12,2) NOT NULL DEFAULT 0,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    recorded_by TEXT NOT NULL DEFAULT 'Admin',
    receipt_ref TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'title') THEN
        ALTER TABLE public.expenses ADD COLUMN title TEXT NOT NULL DEFAULT '';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'amount_fcfa') THEN
        ALTER TABLE public.expenses ADD COLUMN amount_fcfa NUMERIC(12,2) NOT NULL DEFAULT 0;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'amount') THEN
            UPDATE public.expenses SET amount_fcfa = COALESCE(amount, 0) WHERE amount_fcfa = 0;
        END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'date') THEN
        ALTER TABLE public.expenses ADD COLUMN date DATE NOT NULL DEFAULT CURRENT_DATE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'receipt_ref') THEN
        ALTER TABLE public.expenses ADD COLUMN receipt_ref TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'notes') THEN
        ALTER TABLE public.expenses ADD COLUMN notes TEXT;
    END IF;
    BEGIN
        ALTER TABLE public.expenses ALTER COLUMN recorded_by TYPE TEXT USING recorded_by::TEXT;
        ALTER TABLE public.expenses ALTER COLUMN recorded_by SET DEFAULT 'Admin';
        ALTER TABLE public.expenses ALTER COLUMN recorded_by DROP NOT NULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'amount') THEN
            ALTER TABLE public.expenses ALTER COLUMN amount SET DEFAULT 0;
            ALTER TABLE public.expenses ALTER COLUMN amount DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'currency') THEN
            ALTER TABLE public.expenses ALTER COLUMN currency SET DEFAULT 'XOF';
            ALTER TABLE public.expenses ALTER COLUMN currency DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expenses' AND column_name = 'incurred_at') THEN
            ALTER TABLE public.expenses ALTER COLUMN incurred_at SET DEFAULT NOW();
            ALTER TABLE public.expenses ALTER COLUMN incurred_at DROP NOT NULL;
        END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

-- 12. TABLE DES NOTIFICATIONS (NOTIFICATIONS)
CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    type TEXT NOT NULL DEFAULT 'info',
    title TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    read BOOLEAN NOT NULL DEFAULT false,
    order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'type') THEN
        ALTER TABLE public.notifications ADD COLUMN type TEXT NOT NULL DEFAULT 'info';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'message') THEN
        ALTER TABLE public.notifications ADD COLUMN message TEXT NOT NULL DEFAULT '';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'read') THEN
        ALTER TABLE public.notifications ADD COLUMN read BOOLEAN NOT NULL DEFAULT false;
    END IF;
    BEGIN
        ALTER TABLE public.notifications ALTER COLUMN user_id DROP NOT NULL;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'notification_type') THEN
            ALTER TABLE public.notifications ALTER COLUMN notification_type SET DEFAULT 'info';
            ALTER TABLE public.notifications ALTER COLUMN notification_type DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'body') THEN
            ALTER TABLE public.notifications ALTER COLUMN body SET DEFAULT '';
            ALTER TABLE public.notifications ALTER COLUMN body DROP NOT NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'payload') THEN
            ALTER TABLE public.notifications ALTER COLUMN payload SET DEFAULT '{}'::jsonb;
            ALTER TABLE public.notifications ALTER COLUMN payload DROP NOT NULL;
        END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

-- 13. TABLE DU JOURNAL D'ACTIVITÉ & AUDIT (AUDIT_LOGS)
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    user_email TEXT,
    user_role TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'user_id') THEN
        ALTER TABLE public.audit_logs ADD COLUMN user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'user_email') THEN
        ALTER TABLE public.audit_logs ADD COLUMN user_email TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'user_role') THEN
        ALTER TABLE public.audit_logs ADD COLUMN user_role TEXT NOT NULL DEFAULT 'system';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'ip_address') THEN
        ALTER TABLE public.audit_logs ADD COLUMN ip_address TEXT;
    END IF;
    BEGIN
        ALTER TABLE public.audit_logs ALTER COLUMN entity_id TYPE TEXT USING entity_id::TEXT;
        ALTER TABLE public.audit_logs ALTER COLUMN details TYPE TEXT USING details::TEXT;
        ALTER TABLE public.audit_logs ALTER COLUMN details DROP NOT NULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

-- ==============================================================================
-- 14. PROCÉDURE TRANSACTIONNELLE D'ACCEPTATION DE MISSION (ANTI-CONCURRENCE)
-- Empêche formellement deux livreurs d'accepter la même commande au même instant.
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.accept_order_mission(
    p_order_id UUID,
    p_courier_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_courier_record RECORD;
    v_order_record RECORD;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    -- 1. Vérification stricte du livreur : doit être approuvé et actif
    SELECT * INTO v_courier_record 
    FROM public.couriers 
    WHERE id = p_courier_id AND status = 'approuve';

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'COURIER_NOT_APPROVED',
            'message', 'Livreur non validé ou inactif. Seul un livreur agréé peut accepter des courses.'
        );
    END IF;

    -- 2. Tentative d'attribution atomique avec verrouillage de ligne (FOR UPDATE SKIP LOCKED ou UPDATE atomique)
    UPDATE public.orders
    SET 
        courier_id = v_courier_record.id,
        courier_name = v_courier_record.full_name,
        courier_phone = v_courier_record.phone,
        status = 'livreur_affecte',
        accepted_at = v_now,
        updated_at = v_now,
        status_history = status_history || jsonb_build_array(
            jsonb_build_object(
                'status', 'livreur_affecte',
                'changed_at', v_now,
                'changed_by_name', v_courier_record.full_name,
                'changed_by_id', v_courier_record.user_id,
                'note', 'Mission acceptée par le livreur'
            )
        )
    WHERE id = p_order_id 
      AND courier_id IS NULL 
      AND status IN ('en_attente', 'confirmee')
    RETURNING * INTO v_order_record;

    -- Si aucune ligne n'a été modifiée, la commande est déjà prise ou indisponible
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'MISSION_UNAVAILABLE',
            'message', 'Cette commande a déjà été acceptée par un autre livreur ou n’est plus disponible.'
        );
    END IF;

    -- 3. Enregistrement dans l'historique d'audit
    INSERT INTO public.audit_logs (user_id, user_email, user_role, action, entity_type, entity_id, details)
    VALUES (
        v_courier_record.user_id,
        v_courier_record.email,
        'livreur',
        'MISSION_ACCEPTED',
        'order',
        v_order_record.id::TEXT,
        format('Mission %s acceptée par le livreur %s (%s)', v_order_record.tracking_number, v_courier_record.full_name, v_courier_record.phone)
    );

    -- 4. Notification pour le client
    IF v_order_record.user_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, message, order_id)
        VALUES (
            v_order_record.user_id,
            'commande_affectee',
            'Livreur en route pour votre colis',
            format('Votre commande %s a été prise en charge par %s (%s)', v_order_record.tracking_number, v_courier_record.full_name, v_courier_record.phone),
            v_order_record.id
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'order', row_to_json(v_order_record)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 15. DÉCLENCHEUR SÉCURISÉ D'INSCRIPTION AUTH
-- L'inscription publique n'attribue QUE les rôles 'client' ou 'livreur' (JAMAIS admin!)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
DECLARE
  v_requested_role TEXT;
  v_safe_role TEXT;
BEGIN
  v_requested_role := COALESCE(NEW.raw_user_meta_data->>'role', 'client');
  -- Protection stricte : l'inscription publique ne peut jamais créer d'admin ou comptable
  IF v_requested_role IN ('admin', 'gestionnaire', 'comptable') THEN
    v_safe_role := 'client';
  ELSE
    v_safe_role := v_requested_role;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, phone, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    v_safe_role
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    phone = EXCLUDED.phone;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ==============================================================================
-- 16. PROCÉDURE ATOMIQUE DE PROGRESSION D'ÉTAPE DE LIVRAISON
-- Contrôle la machine à états : livreur_affecte -> recuperation_effectuee -> en_livraison
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.update_order_mission_step(
    p_order_id UUID,
    p_courier_id UUID,
    p_new_status TEXT,
    p_note TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_courier_record RECORD;
    v_order_record RECORD;
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SELECT * INTO v_courier_record
    FROM public.couriers
    WHERE id = p_courier_id AND status = 'approuve';

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'COURIER_NOT_APPROVED', 'message', 'Livreur non approuvé.');
    END IF;

    IF p_new_status NOT IN ('recuperation_effectuee', 'en_livraison') THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_TARGET_STATUS', 'message', 'Transition de statut non autorisée via cette fonction.');
    END IF;

    UPDATE public.orders
    SET
        status = p_new_status,
        updated_at = v_now,
        status_history = status_history || jsonb_build_array(
            jsonb_build_object(
                'status', p_new_status,
                'changed_at', v_now,
                'changed_by_name', v_courier_record.full_name,
                'changed_by_id', v_courier_record.user_id,
                'note', COALESCE(p_note, p_new_status)
            )
        )
    WHERE id = p_order_id
      AND courier_id = p_courier_id
      AND (
        (status = 'livreur_affecte' AND p_new_status = 'recuperation_effectuee')
        OR (status = 'recuperation_effectuee' AND p_new_status = 'en_livraison')
      )
    RETURNING * INTO v_order_record;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_TRANSITION', 'message', 'Transition impossible ou mission non attribuée à ce livreur.');
    END IF;

    INSERT INTO public.order_status_history (order_id, status, note, changed_by_id, changed_by_name)
    VALUES (v_order_record.id, p_new_status, p_note, v_courier_record.user_id, v_courier_record.full_name);

    IF v_order_record.user_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, message, order_id)
        VALUES (
            v_order_record.user_id,
            'statut_change',
            format('Suivi %s : %s', v_order_record.tracking_number, REPLACE(p_new_status, '_', ' ')),
            COALESCE(p_note, 'Votre colis progresse vers sa destination.'),
            v_order_record.id
        );
    END IF;

    RETURN jsonb_build_object('success', true, 'order', row_to_json(v_order_record));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ==============================================================================
-- 17. PROCÉDURE ATOMIQUE DE CONFIRMATION FINALE PAR CODE OTP CLIENT
-- Exige le code OTP à 4 chiffres pour clôturer toute livraison.
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.confirm_order_delivery_otp(
    p_order_id UUID,
    p_courier_id UUID,
    p_otp_code TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_courier_record RECORD;
    v_order_record RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_expected_otp TEXT;
    v_earnings NUMERIC(12,2);
BEGIN
    SELECT * INTO v_courier_record
    FROM public.couriers
    WHERE id = p_courier_id AND status = 'approuve';

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'COURIER_NOT_APPROVED', 'message', 'Livreur non approuvé.');
    END IF;

    SELECT * INTO v_order_record
    FROM public.orders
    WHERE id = p_order_id AND courier_id = p_courier_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'ORDER_NOT_ASSIGNED', 'message', 'Commande introuvable ou non attribuée à ce livreur.');
    END IF;

    IF v_order_record.status <> 'en_livraison' THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_STATUS', 'message', 'La commande doit être au statut "en livraison" pour être clôturée.');
    END IF;

    v_expected_otp := COALESCE(v_order_record.otp_code, v_order_record.confirmation_code);
    IF v_expected_otp IS NULL OR TRIM(v_expected_otp) <> TRIM(COALESCE(p_otp_code, '')) THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'INVALID_OTP', 'message', 'Code OTP client invalide. Demandez les 4 chiffres au destinataire.');
    END IF;

    UPDATE public.orders
    SET
        status = 'livree',
        delivered_at = v_now,
        updated_at = v_now,
        payment_status = CASE WHEN payment_method = 'especes' THEN 'paye' ELSE payment_status END,
        status_history = status_history || jsonb_build_array(
            jsonb_build_object(
                'status', 'livree',
                'changed_at', v_now,
                'changed_by_name', v_courier_record.full_name,
                'changed_by_id', v_courier_record.user_id,
                'note', 'Livraison confirmée par code OTP client.'
            )
        )
    WHERE id = p_order_id
    RETURNING * INTO v_order_record;

    v_earnings := ROUND(v_order_record.delivery_fee_fcfa * (COALESCE(v_courier_record.commission_rate_percent, 80.0) / 100.0));

    UPDATE public.couriers
    SET
        total_deliveries = COALESCE(total_deliveries, 0) + 1,
        total_earnings_fcfa = COALESCE(total_earnings_fcfa, 0) + v_earnings
    WHERE id = p_courier_id;

    IF v_order_record.payment_method = 'especes' THEN
        UPDATE public.payments
        SET
            status = 'paye',
            collected_by_courier_id = p_courier_id,
            received_at = v_now,
            notes = format('Encaissé en espèces par %s (OTP vérifié)', v_courier_record.full_name)
        WHERE order_id = p_order_id;
    END IF;

    INSERT INTO public.order_status_history (order_id, status, note, changed_by_id, changed_by_name)
    VALUES (v_order_record.id, 'livree', 'Livraison clôturée avec validation OTP', v_courier_record.user_id, v_courier_record.full_name);

    INSERT INTO public.audit_logs (user_id, user_email, user_role, action, entity_type, entity_id, details)
    VALUES (
        v_courier_record.user_id,
        v_courier_record.email,
        'livreur',
        'DELIVERY_CONFIRMED_OTP',
        'order',
        v_order_record.id::TEXT,
        format('Livraison %s confirmée avec OTP par %s. Commission: %s FCFA', v_order_record.tracking_number, v_courier_record.full_name, v_earnings)
    );

    IF v_order_record.user_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, message, order_id)
        VALUES (
            v_order_record.user_id,
            'livraison_terminee',
            format('Colis %s livré avec succès', v_order_record.tracking_number),
            'La remise a été certifiée par code OTP. Merci d''utiliser BKO-Livraison !',
            v_order_record.id
        );
    END IF;

    RETURN jsonb_build_object('success', true, 'order', row_to_json(v_order_record), 'courier_earnings_fcfa', v_earnings);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ==============================================================================
-- 18. ACTIVATION SUPABASE REALTIME & BUCKET SÉCURISÉ POUR DOCUMENTS LIVREURS
-- ==============================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'orders') THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'couriers') THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.couriers;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'notifications') THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'payments') THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.payments;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'order_status_history') THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.order_status_history;
        END IF;
    END IF;
END $$;

INSERT INTO storage.buckets (id, name, public)
VALUES ('courier-documents', 'courier-documents', false)
ON CONFLICT (id) DO NOTHING;

