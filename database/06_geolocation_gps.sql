-- ==============================================================================
-- BKO-LIVRAISON : EXTENSION GÉOLOCALISATION GPS & SUIVI EN DIRECT (IDEMPOTENTE)
-- Exécution facultative mais recommandée dans Supabase SQL Editor pour persister
-- les coordonnées GPS des adresses, commandes et positions livreurs.
-- ==============================================================================

DO $$
BEGIN
    -- Coordonnées sur les adresses enregistrées
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'lat') THEN
        ALTER TABLE public.addresses ADD COLUMN lat DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'addresses' AND column_name = 'lng') THEN
        ALTER TABLE public.addresses ADD COLUMN lng DOUBLE PRECISION;
    END IF;

    -- Coordonnées GPS sur les commandes (ramassage + livraison)
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'pickup_lat') THEN
        ALTER TABLE public.orders ADD COLUMN pickup_lat DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'pickup_lng') THEN
        ALTER TABLE public.orders ADD COLUMN pickup_lng DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'delivery_lat') THEN
        ALTER TABLE public.orders ADD COLUMN delivery_lat DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'delivery_lng') THEN
        ALTER TABLE public.orders ADD COLUMN delivery_lng DOUBLE PRECISION;
    END IF;

    -- Position GPS temps réel des livreurs
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'current_lat') THEN
        ALTER TABLE public.couriers ADD COLUMN current_lat DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'current_lng') THEN
        ALTER TABLE public.couriers ADD COLUMN current_lng DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'couriers' AND column_name = 'last_location_at') THEN
        ALTER TABLE public.couriers ADD COLUMN last_location_at TIMESTAMPTZ;
    END IF;
END $$;
