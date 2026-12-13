-- ==============================================================================
-- BKO-LIVRAISON : SERVICE TAXI / TRANSPORT DE PASSAGERS (MOTO, TRICYCLE, VOITURE)
-- Version 1.0 (Idempotente — À exécuter APRÈS sauvegarde manuelle Supabase)
-- ==============================================================================
-- OBJECTIF :
--   Permettre aux clients de commander une course Taxi / Transport de passagers
--   (Moto-Taxi 1 pers., Tricycle 1-3 pers., Taxi Voiture 1-4 pers.) et aux
--   livreurs/chauffeurs agréés de les prendre en charge dans leur liste de tâches.
-- ==============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS service_type TEXT NOT NULL DEFAULT 'livraison'
    CHECK (service_type IN ('livraison', 'transport_taxi')),
  ADD COLUMN IF NOT EXISTS passenger_count INTEGER NOT NULL DEFAULT 1
    CHECK (passenger_count >= 1 AND passenger_count <= 6),
  ADD COLUMN IF NOT EXISTS ride_vehicle_preference TEXT
    CHECK (ride_vehicle_preference IS NULL OR ride_vehicle_preference IN ('moto', 'tricycle', 'voiture'));

CREATE INDEX IF NOT EXISTS idx_orders_service_type_status
  ON public.orders (service_type, status, created_at DESC);
