-- ==============================================================================
-- BKO-LIVRAISON : EXTENSION CENTRE D'ADMINISTRATION & VALIDATION CANDIDATS
-- Version 3.1 (100% Idempotent & Non-Destructif — Préserve toutes les tables)
-- ==============================================================================

-- 1. Élargissement non-destructif des statuts livreurs pour supporter 'info_requise'
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.couriers'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.couriers DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.couriers
    ADD CONSTRAINT couriers_status_check
    CHECK (status IN ('en_attente', 'approuve', 'rejete', 'suspendu', 'info_requise'));
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 2. Mise à jour sécurisée de la fonction d'examen des candidatures livreurs
CREATE OR REPLACE FUNCTION public.admin_review_courier_candidate(
  p_courier_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL,
  p_commission_rate NUMERIC DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_role TEXT;
  v_norm_status TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_courier RECORD;
BEGIN
  v_role := public.current_user_role();
  IF v_role NOT IN ('admin', 'gestionnaire') THEN
    RAISE EXCEPTION 'Accès refusé : rôle administrateur requis.';
  END IF;

  v_norm_status := CASE p_status
    WHEN 'approved' THEN 'approuve'
    WHEN 'rejected' THEN 'rejete'
    WHEN 'pending' THEN 'en_attente'
    WHEN 'suspended' THEN 'suspendu'
    WHEN 'information_required' THEN 'info_requise'
    ELSE p_status
  END;

  IF v_norm_status NOT IN ('approuve', 'rejete', 'suspendu', 'info_requise', 'en_attente') THEN
    RAISE EXCEPTION 'Statut livreur invalide : %', p_status;
  END IF;

  UPDATE public.couriers
  SET
    status = v_norm_status,
    is_active = (v_norm_status = 'approuve'),
    is_online = CASE WHEN v_norm_status = 'approuve' THEN is_online ELSE false END,
    approved_at = CASE WHEN v_norm_status = 'approuve' THEN v_now ELSE approved_at END,
    approved_by = CASE WHEN v_norm_status = 'approuve' THEN auth.uid() ELSE approved_by END,
    rejection_reason = CASE WHEN v_norm_status = 'approuve' THEN NULL ELSE COALESCE(p_reason, rejection_reason) END,
    commission_rate_percent = COALESCE(p_commission_rate, commission_rate_percent)
  WHERE id = p_courier_id
  RETURNING * INTO v_courier;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Candidat livreur introuvable.';
  END IF;

  IF v_norm_status = 'approuve' AND v_courier.user_id IS NOT NULL THEN
    UPDATE public.profiles
    SET role = 'livreur', is_active = true, updated_at = v_now
    WHERE id = v_courier.user_id AND role NOT IN ('admin', 'gestionnaire', 'comptable');
  END IF;

  IF v_courier.user_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, message)
    VALUES (
      v_courier.user_id,
      CASE WHEN v_norm_status = 'approuve' THEN 'livreur_valide' ELSE 'alerte_admin' END,
      CASE
        WHEN v_norm_status = 'approuve' THEN 'Candidature livreur acceptée !'
        WHEN v_norm_status = 'info_requise' THEN 'Informations complémentaires requises'
        WHEN v_norm_status = 'rejete' THEN 'Candidature livreur refusée'
        ELSE 'Statut du compte livreur mis à jour'
      END,
      CASE
        WHEN v_norm_status = 'approuve' THEN format('Félicitations %s, votre compte est approuvé.', v_courier.full_name)
        WHEN v_norm_status = 'info_requise' THEN COALESCE(p_reason, 'Merci de compléter votre dossier.')
        ELSE COALESCE(p_reason, format('Statut : %s', v_norm_status))
      END
    );
  END IF;

  INSERT INTO public.audit_logs (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (
    auth.uid(),
    v_role,
    format('COURIER_%s', UPPER(v_norm_status)),
    'courier',
    p_courier_id::TEXT,
    format('Dossier livreur %s passé à %s%s', v_courier.full_name, v_norm_status, COALESCE(' (' || p_reason || ')', ''))
  );

  RETURN jsonb_build_object(
    'courier_id', v_courier.id,
    'user_id', v_courier.user_id,
    'status', v_courier.status,
    'is_active', v_courier.is_active,
    'approved_at', v_courier.approved_at,
    'approved_by', v_courier.approved_by,
    'commission_rate_percent', v_courier.commission_rate_percent
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.admin_review_courier_candidate(UUID, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_courier_candidate(UUID, TEXT, TEXT, NUMERIC) TO authenticated;

-- 3. Catalogue sécurisé en lecture seule de la structure & relations (ADMIN UNIQUEMENT)
CREATE OR REPLACE FUNCTION public.admin_get_schema_catalog()
RETURNS JSONB AS $$
DECLARE
  v_role TEXT;
  v_tables JSONB;
BEGIN
  v_role := public.current_user_role();
  IF v_role <> 'admin' THEN
    RAISE EXCEPTION 'Accès refusé : réservé exclusivement à l''administrateur.';
  END IF;

  SELECT COALESCE(jsonb_agg(t_obj ORDER BY t_name), '[]'::jsonb)
  INTO v_tables
  FROM (
    SELECT
      c.table_name AS t_name,
      jsonb_build_object(
        'table_name', c.table_name,
        'columns', jsonb_agg(
          jsonb_build_object(
            'column_name', c.column_name,
            'data_type', c.data_type,
            'is_nullable', c.is_nullable = 'YES'
          ) ORDER BY c.ordinal_position
        )
      ) AS t_obj
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name IN (
        'profiles', 'clients', 'addresses', 'couriers', 'orders',
        'order_status_history', 'payments', 'payment_events',
        'delivery_pricing', 'expenses', 'notifications', 'audit_logs', 'logements'
      )
    GROUP BY c.table_name
  ) sub;

  RETURN v_tables;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

REVOKE ALL ON FUNCTION public.admin_get_schema_catalog() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_schema_catalog() TO authenticated;
