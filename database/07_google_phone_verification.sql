-- ==============================================================================
-- BKO-LIVRAISON : VÉRIFICATION GOOGLE EMAIL & VALIDATION TÉLÉPHONE SMS (IDEMPOTENT)
-- Ajoute le suivi de vérification Google/SMS sur public.profiles et la table
-- public.phone_verifications pour stocker les codes OTP générés à chaque inscription.
-- ==============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'google_verified') THEN
        ALTER TABLE public.profiles ADD COLUMN google_verified BOOLEAN NOT NULL DEFAULT false;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'google_sub') THEN
        ALTER TABLE public.profiles ADD COLUMN google_sub TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'phone_verified') THEN
        ALTER TABLE public.profiles ADD COLUMN phone_verified BOOLEAN NOT NULL DEFAULT false;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'phone_verified_at') THEN
        ALTER TABLE public.profiles ADD COLUMN phone_verified_at TIMESTAMPTZ;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'auth_provider') THEN
        ALTER TABLE public.profiles ADD COLUMN auth_provider TEXT DEFAULT 'google';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.phone_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('client', 'livreur')),
    code_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    verified BOOLEAN NOT NULL DEFAULT false,
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_phone_verifications_phone_created
    ON public.phone_verifications(phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_phone_verifications_expires
    ON public.phone_verifications(expires_at);

REVOKE ALL ON public.phone_verifications FROM anon, public, authenticated;
ALTER TABLE public.phone_verifications ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
