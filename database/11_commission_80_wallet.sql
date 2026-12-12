-- ==============================================================================
-- BKO-LIVRAISON — MIGRATION 11 : COMMISSION 80/20 & PORTEFEUILLE PRÉPAYÉ LIVREUR
-- Script idempotent sans risque pour les données existantes.
-- À exécuter dans le SQL Editor de Supabase si vous souhaitez aligner le DEFAULT
-- PostgreSQL de la colonne couriers.commission_rate_percent sur 80.0 %.
-- ==============================================================================

-- 1. Passage du taux par défaut des nouveaux livreurs à 80 % (20 % plateforme)
ALTER TABLE public.couriers
  ALTER COLUMN commission_rate_percent SET DEFAULT 80.0;

-- 2. Garantie des colonnes et de l'index de suivi portefeuille sur payment_events
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_events' AND column_name = 'provider_token'
  ) THEN
    ALTER TABLE public.payment_events ADD COLUMN provider_token TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_events' AND column_name = 'raw_payload'
  ) THEN
    ALTER TABLE public.payment_events ADD COLUMN raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_events' AND column_name = 'verified'
  ) THEN
    ALTER TABLE public.payment_events ADD COLUMN verified BOOLEAN NOT NULL DEFAULT false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payment_events' AND column_name = 'processed'
  ) THEN
    ALTER TABLE public.payment_events ADD COLUMN processed BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payment_events_provider_created
  ON public.payment_events (provider, created_at DESC);

-- 3. Mise à jour du fallback 80 % dans confirm_order_delivery_otp (si appelé sans taux)
CREATE OR REPLACE FUNCTION public.confirm_order_delivery_otp(
    p_order_id UUID,
    p_courier_id UUID,
    p_otp_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order_record public.orders%ROWTYPE;
    v_courier_record public.couriers%ROWTYPE;
    v_expected_otp TEXT;
    v_earnings NUMERIC(12,2);
    v_now TIMESTAMPTZ := NOW();
BEGIN
    SELECT * INTO v_courier_record
    FROM public.couriers
    WHERE id = p_courier_id;

    IF NOT FOUND OR v_courier_record.status <> 'approuve' OR COALESCE(v_courier_record.is_active, true) = false THEN
        RETURN jsonb_build_object('success', false, 'error_code', 'COURIER_NOT_APPROVED', 'message', 'Livreur non autorisé à clôturer cette mission.');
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
        format('Livraison confirmée avec OTP par %s. Gains livreur : %s FCFA', v_courier_record.full_name, v_earnings)
    );

    RETURN jsonb_build_object(
        'success', true,
        'order', to_jsonb(v_order_record),
        'courier_earnings_fcfa', v_earnings
    );
END;
$$;
