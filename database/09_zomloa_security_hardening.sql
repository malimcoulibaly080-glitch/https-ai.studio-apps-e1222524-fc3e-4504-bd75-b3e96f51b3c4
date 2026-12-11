-- ==============================================================================
-- BKO-LIVRAISON : DURCISSEMENT SÉCURITÉ, ZOMLOA SMS & CONTRAINTES MÉTIER
-- Migration 09 (100% idempotente) — Préserve l'Admin UUID et toutes les données
-- ==============================================================================

-- 1. Nettoyage des anciennes contraintes de paiement (suppression moov_money / carte)
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'orders') THEN
    UPDATE public.orders
      SET payment_method = 'orange_money'
      WHERE payment_method IN ('moov_money', 'carte');

    FOR v_conname IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
      JOIN pg_namespace n ON t.relnamespace = n.oid
      WHERE n.nspname = 'public'
        AND t.relname = 'orders'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%payment_method%'
    LOOP
      EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT %I', v_conname);
    END LOOP;

    ALTER TABLE public.orders
      ADD CONSTRAINT orders_payment_method_check
      CHECK (payment_method IN ('especes', 'orange_money'));
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payments') THEN
    UPDATE public.payments
      SET method = 'orange_money'
      WHERE method IN ('moov_money', 'carte');

    FOR v_conname IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON c.conrelid = t.oid
      JOIN pg_namespace n ON t.relnamespace = n.oid
      WHERE n.nspname = 'public'
        AND t.relname = 'payments'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%method%'
    LOOP
      EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT %I', v_conname);
    END LOOP;

    ALTER TABLE public.payments
      ADD CONSTRAINT payments_method_check
      CHECK (method IN ('especes', 'orange_money'));
  END IF;
END $$;

-- 2. S'assurer que public.phone_verifications possède la colonne purpose
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'phone_verifications') THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'phone_verifications' AND column_name = 'purpose'
    ) THEN
      ALTER TABLE public.phone_verifications ADD COLUMN purpose TEXT NOT NULL DEFAULT 'register';
    END IF;
  END IF;
END $$;

-- 3. Index unique partiel sur public.profiles(phone) pour accélérer les recherches SMS OTP
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'profiles' AND indexname = 'idx_profiles_phone_unique'
  ) THEN
    IF NOT EXISTS (
      SELECT phone FROM public.profiles
      WHERE phone IS NOT NULL AND btrim(phone) <> ''
      GROUP BY phone HAVING COUNT(*) > 1
    ) THEN
      CREATE UNIQUE INDEX idx_profiles_phone_unique
        ON public.profiles (phone)
        WHERE phone IS NOT NULL AND btrim(phone) <> '';
    END IF;
  END IF;
END $$;

-- 4. Protection stricte des colonnes OTP sur public.orders via PostgREST (authenticated)
REVOKE SELECT ON public.orders FROM authenticated;
DO $$
DECLARE
  v_cols TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ')
  INTO v_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'orders'
    AND column_name NOT IN ('otp_code', 'confirmation_code');
  IF v_cols IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON public.orders TO authenticated', v_cols);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
