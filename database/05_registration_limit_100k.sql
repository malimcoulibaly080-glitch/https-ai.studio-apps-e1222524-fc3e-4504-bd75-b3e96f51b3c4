-- ==============================================================================
-- BKO-LIVRAISON : PLAFOND STRICT À 100 000 CLIENTS ET 100 000 LIVREURS EN BASE
-- Version 5.0 (Idempotent & Non-Destructif — Aucune donnée existante supprimée)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.enforce_max_clients_100k()
RETURNS TRIGGER AS $$
DECLARE
  v_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_count FROM public.clients;
  IF v_count >= 100000 THEN
    RAISE EXCEPTION 'Limite maximale de 100 000 clients atteinte.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_enforce_max_clients_100k ON public.clients;
CREATE TRIGGER trg_enforce_max_clients_100k
  BEFORE INSERT ON public.clients
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_clients_100k();

CREATE OR REPLACE FUNCTION public.enforce_max_couriers_100k()
RETURNS TRIGGER AS $$
DECLARE
  v_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_count FROM public.couriers;
  IF v_count >= 100000 THEN
    RAISE EXCEPTION 'Limite maximale de 100 000 livreurs atteinte.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_enforce_max_couriers_100k ON public.couriers;
CREATE TRIGGER trg_enforce_max_couriers_100k
  BEFORE INSERT ON public.couriers
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_couriers_100k();
