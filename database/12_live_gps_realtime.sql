-- ==============================================================================
-- BKO-LIVRAISON : SUIVI GPS TEMPS RÉEL ISOLÉ, ANTI-SPOOFING & SUPABASE REALTIME
-- Version 1.0 (Idempotente — À exécuter APRÈS sauvegarde manuelle Supabase)
-- ==============================================================================
-- OBJECTIF SÉCURITÉ :
--   1. Isoler la télémétrie GPS live hors de la table `public.couriers` (zéro PII).
--   2. Garantir qu'un client ne voie QUE la position du livreur assigné à sa
--      commande active en cours de traitement.
--   3. Garantir qu'un livreur approuvé ne puisse transmettre QUE sa propre position
--      dans les limites géographiques du Mali.
--   4. Permettre aux administrateurs / gestionnaires de superviser toute la flotte.
-- ==============================================================================

-- 1. TABLE DES POSITIONS EN DIRECT (1 ligne par livreur actif, zéro PII)
CREATE TABLE IF NOT EXISTS public.courier_live_locations (
  courier_id UUID PRIMARY KEY REFERENCES public.couriers(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL CHECK (lat >= 10.0 AND lat <= 26.0),
  lng DOUBLE PRECISION NOT NULL CHECK (lng >= -13.0 AND lng <= 5.0),
  heading DOUBLE PRECISION CHECK (heading IS NULL OR (heading >= 0 AND heading <= 360)),
  speed_kmh DOUBLE PRECISION CHECK (speed_kmh IS NULL OR (speed_kmh >= 0 AND speed_kmh <= 180)),
  accuracy_meters DOUBLE PRECISION CHECK (accuracy_meters IS NULL OR (accuracy_meters >= 0 AND accuracy_meters <= 2000)),
  is_background BOOLEAN NOT NULL DEFAULT false,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_courier_live_locations_updated_at
  ON public.courier_live_locations (updated_at DESC);

-- 2. TABLE D'HISTORIQUE TRAJET (Audit & reprise hors-ligne, purgeable à 30 jours)
CREATE TABLE IF NOT EXISTS public.courier_location_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  courier_id UUID NOT NULL REFERENCES public.couriers(id) ON DELETE CASCADE,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat >= 10.0 AND lat <= 26.0),
  lng DOUBLE PRECISION NOT NULL CHECK (lng >= -13.0 AND lng <= 5.0),
  heading DOUBLE PRECISION CHECK (heading IS NULL OR (heading >= 0 AND heading <= 360)),
  speed_kmh DOUBLE PRECISION CHECK (speed_kmh IS NULL OR (speed_kmh >= 0 AND speed_kmh <= 180)),
  accuracy_meters DOUBLE PRECISION CHECK (accuracy_meters IS NULL OR (accuracy_meters >= 0 AND accuracy_meters <= 2000)),
  is_background BOOLEAN NOT NULL DEFAULT false,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_courier_location_history_courier_recorded
  ON public.courier_location_history (courier_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_courier_location_history_order_recorded
  ON public.courier_location_history (order_id, recorded_at DESC)
  WHERE order_id IS NOT NULL;

-- 3. RÉVOCATION STRICTE DE TOUT ACCÈS ANONYME / PUBLIC
REVOKE ALL ON public.courier_live_locations FROM anon, public;
REVOKE ALL ON public.courier_location_history FROM anon, public;
REVOKE ALL ON SEQUENCE public.courier_location_history_id_seq FROM anon, public;

ALTER TABLE public.courier_live_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courier_location_history ENABLE ROW LEVEL SECURITY;

-- 4. POLITIQUES RLS SUR public.courier_live_locations
DROP POLICY IF EXISTS "live_gps_select_policy" ON public.courier_live_locations;
CREATE POLICY "live_gps_select_policy" ON public.courier_live_locations
  FOR SELECT TO authenticated
  USING (
    -- Administrateurs et gestionnaires voient toute la flotte
    public.current_user_role() IN ('admin', 'gestionnaire')
    -- Le livreur voit sa propre position
    OR EXISTS (
      SELECT 1 FROM public.couriers c
      WHERE c.id = courier_live_locations.courier_id
        AND c.user_id = auth.uid()
    )
    -- Le client ne voit QUE la position du livreur affecté à sa commande active
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.courier_id = courier_live_locations.courier_id
        AND o.user_id = auth.uid()
        AND o.status IN ('livreur_affecte', 'recuperation_effectuee', 'en_livraison')
    )
  );

DROP POLICY IF EXISTS "live_gps_insert_policy" ON public.courier_live_locations;
CREATE POLICY "live_gps_insert_policy" ON public.courier_live_locations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_courier_approved()
    AND EXISTS (
      SELECT 1 FROM public.couriers c
      WHERE c.id = courier_live_locations.courier_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "live_gps_update_policy" ON public.courier_live_locations;
CREATE POLICY "live_gps_update_policy" ON public.courier_live_locations
  FOR UPDATE TO authenticated
  USING (
    public.is_courier_approved()
    AND EXISTS (
      SELECT 1 FROM public.couriers c
      WHERE c.id = courier_live_locations.courier_id
        AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_courier_approved()
    AND EXISTS (
      SELECT 1 FROM public.couriers c
      WHERE c.id = courier_live_locations.courier_id
        AND c.user_id = auth.uid()
    )
  );

-- 5. POLITIQUES RLS SUR public.courier_location_history
DROP POLICY IF EXISTS "gps_history_select_policy" ON public.courier_location_history;
CREATE POLICY "gps_history_select_policy" ON public.courier_location_history
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR EXISTS (
      SELECT 1 FROM public.couriers c
      WHERE c.id = courier_location_history.courier_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "gps_history_insert_policy" ON public.courier_location_history;
CREATE POLICY "gps_history_insert_policy" ON public.courier_location_history
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_courier_approved()
    AND EXISTS (
      SELECT 1 FROM public.couriers c
      WHERE c.id = courier_location_history.courier_id
        AND c.user_id = auth.uid()
    )
  );

-- 6. PERMISSIONS EXPLICITES AUTHENTICATED
GRANT SELECT, INSERT, UPDATE ON public.courier_live_locations TO authenticated;
GRANT SELECT, INSERT ON public.courier_location_history TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.courier_location_history_id_seq TO authenticated;

-- 7. PUBLICATION SUPABASE REALTIME SUR courier_live_locations
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'courier_live_locations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.courier_live_locations;
    END IF;
  END IF;
END $$;

-- 8. FONCTION DE RÉTENTION 30 JOURS (Exécutable par admin/cron)
CREATE OR REPLACE FUNCTION public.purge_old_courier_location_history(days_to_keep INTEGER DEFAULT 30)
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER := 0;
BEGIN
  IF days_to_keep < 7 THEN
    RAISE EXCEPTION 'La durée minimale de rétention GPS est de 7 jours.';
  END IF;
  DELETE FROM public.courier_location_history
  WHERE recorded_at < now() - make_interval(days => days_to_keep);
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.purge_old_courier_location_history(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purge_old_courier_location_history(INTEGER) TO service_role;
