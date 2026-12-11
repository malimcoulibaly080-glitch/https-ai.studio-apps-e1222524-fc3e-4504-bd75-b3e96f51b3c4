-- ==============================================================================
-- BKO-LIVRAISON : MIGRATION AUTHENTIFICATION TÉLÉPHONE + SMS OTP (IDEMPOTENTE)
-- Supprime la dépendance Google Auth, prépare les comptes sans e-mail (phone-only),
-- et préserve INTÉGRALEMENT le compte administrateur existant (UUID, rôle, données).
-- ==============================================================================

-- 1. Adapter public.profiles pour l'authentification téléphone SMS (sans toucher aux données existantes)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'auth_provider') THEN
        ALTER TABLE public.profiles ALTER COLUMN auth_provider SET DEFAULT 'phone';
    ELSE
        ALTER TABLE public.profiles ADD COLUMN auth_provider TEXT DEFAULT 'phone';
    END IF;

    -- S'assurer que email reste nullable pour les nouveaux utilisateurs inscrits uniquement par téléphone
    BEGIN
        ALTER TABLE public.profiles ALTER COLUMN email DROP NOT NULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END $$;

-- Index unique partiel sur phone (uniquement si aucun doublon existant sur numéros non vides)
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

-- 2. Adapter public.phone_verifications (email facultatif, support login/register/admin_bind)
DO $$
DECLARE
    v_conname TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'phone_verifications') THEN
        BEGIN
            ALTER TABLE public.phone_verifications ALTER COLUMN email DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;

        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'phone_verifications' AND column_name = 'purpose'
        ) THEN
            ALTER TABLE public.phone_verifications ADD COLUMN purpose TEXT NOT NULL DEFAULT 'register';
        END IF;

        FOR v_conname IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON c.conrelid = t.oid
            JOIN pg_namespace n ON t.relnamespace = n.oid
            WHERE n.nspname = 'public'
              AND t.relname = 'phone_verifications'
              AND c.contype = 'c'
              AND pg_get_constraintdef(c.oid) ILIKE '%role%'
        LOOP
            EXECUTE format('ALTER TABLE public.phone_verifications DROP CONSTRAINT %I', v_conname);
        END LOOP;

        ALTER TABLE public.phone_verifications
            ADD CONSTRAINT phone_verifications_role_check
            CHECK (role IN ('client', 'livreur', 'admin', 'gestionnaire', 'comptable', 'login'));
    END IF;
END $$;

-- 3. Mettre à jour public.handle_new_user() pour supporter les utilisateurs Supabase Phone-only (NEW.email NULL)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
DECLARE
  v_requested_role TEXT;
  v_safe_role TEXT;
  v_phone TEXT;
  v_full_name TEXT;
  v_phone_verified BOOLEAN;
BEGIN
  v_requested_role := COALESCE(NEW.raw_user_meta_data->>'role', 'client');
  -- Protection stricte : l'inscription publique ne peut jamais créer d'admin, gestionnaire ou comptable
  IF v_requested_role IN ('admin', 'gestionnaire', 'comptable') THEN
    v_safe_role := 'client';
  ELSIF v_requested_role = 'livreur' THEN
    v_safe_role := 'livreur';
  ELSE
    v_safe_role := 'client';
  END IF;

  v_phone := COALESCE(NULLIF(btrim(NEW.phone), ''), NULLIF(btrim(NEW.raw_user_meta_data->>'phone'), ''), '');
  v_full_name := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(v_phone, ''),
    NULLIF(btrim(NEW.email), ''),
    'Utilisateur BKO'
  );
  v_phone_verified := (NEW.phone_confirmed_at IS NOT NULL)
    OR COALESCE((NEW.raw_user_meta_data->>'phone_verified')::BOOLEAN, false);

  INSERT INTO public.profiles (
    id, email, full_name, phone, role, phone_verified, phone_verified_at, auth_provider
  )
  VALUES (
    NEW.id,
    NULLIF(btrim(NEW.email), ''),
    v_full_name,
    NULLIF(v_phone, ''),
    v_safe_role,
    v_phone_verified,
    CASE WHEN v_phone_verified THEN NOW() ELSE NULL END,
    'phone'
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
    phone = COALESCE(NULLIF(EXCLUDED.phone, ''), public.profiles.phone),
    phone_verified = public.profiles.phone_verified OR EXCLUDED.phone_verified,
    updated_at = NOW();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. Mettre à jour verify_auto_login_account pour les comptes Téléphone + SMS OTP (Admin toujours bloqué)
CREATE OR REPLACE FUNCTION public.verify_auto_login_account(p_user_id UUID)
RETURNS JSONB AS $$
DECLARE
  v_profile RECORD;
  v_auth RECORD;
  v_role TEXT;
  v_phone TEXT;
  v_phone_ok BOOLEAN;
BEGIN
  SELECT id, email, phone, role, app_role, is_active, phone_verified
  INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'user_not_found');
  END IF;

  v_role := COALESCE(v_profile.role, v_profile.app_role::TEXT, 'client');
  IF v_role NOT IN ('client', 'livreur') THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'privileged_role_blocked', 'role', v_role);
  END IF;

  IF COALESCE(v_profile.is_active, true) = false THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'account_disabled', 'role', v_role);
  END IF;

  SELECT id, phone, phone_confirmed_at, banned_until
  INTO v_auth
  FROM auth.users
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'user_not_found');
  END IF;

  IF v_auth.banned_until IS NOT NULL AND v_auth.banned_until > NOW() THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'account_banned', 'role', v_role);
  END IF;

  v_phone := COALESCE(NULLIF(btrim(v_profile.phone), ''), NULLIF(btrim(v_auth.phone), ''));
  v_phone_ok := COALESCE(v_profile.phone_verified, false) OR (v_auth.phone_confirmed_at IS NOT NULL);

  IF v_phone IS NULL OR NOT v_phone_ok THEN
    RETURN jsonb_build_object('eligible', false, 'reason', 'phone_not_verified', 'role', v_role);
  END IF;

  RETURN jsonb_build_object('eligible', true, 'role', v_role);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.verify_auto_login_account(UUID) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
