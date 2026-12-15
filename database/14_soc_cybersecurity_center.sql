-- ==============================================================================
-- BKO-LIVRAISON : MIGRATION 14 — CENTRE DE CYBERSÉCURITÉ (SOC 24/7)
-- Script 100% idempotent & non destructif.
-- À exécuter dans le SQL Editor de Supabase après sauvegarde.
-- Aucune table existante n'est modifiée ni supprimée, aucune politique RLS désactivée.
-- ==============================================================================

-- 1. TABLE DES INCIDENTS DE SÉCURITÉ & ANOMALIES
CREATE TABLE IF NOT EXISTS public.soc_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_code TEXT NOT NULL UNIQUE,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  source TEXT NOT NULL,
  affected_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  affected_actor_label TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'INVESTIGATING', 'CONTAINED', 'RESOLVED', 'FALSE_POSITIVE')),
  recommended_action TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  intervention_history JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_soc_incidents_created_severity
  ON public.soc_incidents (created_at_utc DESC, severity, status);
CREATE INDEX IF NOT EXISTS idx_soc_incidents_fingerprint
  ON public.soc_incidents (fingerprint);

-- 2. TABLE DES ALERTES 24/7 DÉDUPLIQUÉES
CREATE TABLE IF NOT EXISTS public.soc_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_code TEXT NOT NULL UNIQUE,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_triggered_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  priority TEXT NOT NULL CHECK (priority IN ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  recommended_action TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  incident_id UUID REFERENCES public.soc_incidents(id) ON DELETE SET NULL,
  history JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_soc_alerts_status_created
  ON public.soc_alerts (status, created_at_utc DESC);

-- 3. JOURNAL D'AUDIT CHAÎNÉ SHA-256 (APPEND-ONLY / ANTI-ALTÉRATION)
CREATE TABLE IF NOT EXISTS public.soc_audit_trail (
  seq_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  occurred_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  action_type TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'ERROR')),
  correlation_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_soc_audit_trail_occurred
  ON public.soc_audit_trail (occurred_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_soc_audit_trail_actor_action
  ON public.soc_audit_trail (actor_role, action_type);

CREATE OR REPLACE FUNCTION public.prevent_soc_audit_tampering()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(current_setting('bko.allow_retention_prune', true), 'off') = 'on' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Les entrées du journal SOC sont immuables (opération % interdite).', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_soc_audit_immutable ON public.soc_audit_trail;
CREATE TRIGGER trg_soc_audit_immutable
  BEFORE UPDATE OR DELETE ON public.soc_audit_trail
  FOR EACH ROW EXECUTE FUNCTION public.prevent_soc_audit_tampering();

-- 4. HISTORIQUE DES SONDES DE DISPONIBILITÉ
CREATE TABLE IF NOT EXISTS public.soc_uptime_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checked_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  service_name TEXT NOT NULL CHECK (service_name IN ('app', 'supabase_db', 'supabase_auth', 'maps', 'paydunya', 'zomloa')),
  status TEXT NOT NULL CHECK (status IN ('UP', 'DEGRADED', 'DOWN', 'UNCONFIGURED')),
  latency_ms INTEGER,
  details TEXT
);

CREATE INDEX IF NOT EXISTS idx_soc_uptime_service_checked
  ON public.soc_uptime_checks (service_name, checked_at_utc DESC);

-- 5. CONFIGURATION DE SURVEILLANCE SOC
CREATE TABLE IF NOT EXISTS public.soc_monitoring_config (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_failed_logins_window INTEGER NOT NULL DEFAULT 5,
  gps_stale_threshold_seconds INTEGER NOT NULL DEFAULT 180,
  http_5xx_alert_threshold INTEGER NOT NULL DEFAULT 5,
  audit_retention_days INTEGER NOT NULL DEFAULT 90,
  telemetry_retention_days INTEGER NOT NULL DEFAULT 30,
  auto_refresh_seconds INTEGER NOT NULL DEFAULT 30,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT DEFAULT 'system'
);

INSERT INTO public.soc_monitoring_config (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 6. SÉCURISATION STRICTE RLS (ZÉRO ACCÈS ANON/CLIENT/LIVREUR)
REVOKE ALL ON public.soc_incidents FROM anon, public;
REVOKE ALL ON public.soc_alerts FROM anon, public;
REVOKE ALL ON public.soc_audit_trail FROM anon, public;
REVOKE ALL ON public.soc_uptime_checks FROM anon, public;
REVOKE ALL ON public.soc_monitoring_config FROM anon, public;

ALTER TABLE public.soc_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soc_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soc_audit_trail ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soc_uptime_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soc_monitoring_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "soc_incidents_admin_only" ON public.soc_incidents;
CREATE POLICY "soc_incidents_admin_only" ON public.soc_incidents
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "soc_alerts_admin_only" ON public.soc_alerts;
CREATE POLICY "soc_alerts_admin_only" ON public.soc_alerts
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "soc_audit_admin_select_only" ON public.soc_audit_trail;
CREATE POLICY "soc_audit_admin_select_only" ON public.soc_audit_trail
  FOR SELECT TO authenticated
  USING (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "soc_uptime_admin_only" ON public.soc_uptime_checks;
CREATE POLICY "soc_uptime_admin_only" ON public.soc_uptime_checks
  FOR SELECT TO authenticated
  USING (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "soc_config_admin_only" ON public.soc_monitoring_config;
CREATE POLICY "soc_config_admin_only" ON public.soc_monitoring_config
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

GRANT SELECT, INSERT, UPDATE ON public.soc_incidents TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.soc_alerts TO authenticated;
GRANT SELECT ON public.soc_audit_trail TO authenticated;
GRANT SELECT ON public.soc_uptime_checks TO authenticated;
GRANT SELECT, UPDATE ON public.soc_monitoring_config TO authenticated;
