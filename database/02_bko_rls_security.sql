-- ==============================================================================
-- BKO-LIVRAISON : POLITIQUES ROW LEVEL SECURITY (RLS) STRICTES
-- Version 3.0 : Sécurisation Commerciale (Anti-Escalade, Zéro Accès Anon)
-- ==============================================================================

-- 0. RÉVOCATION STRICTE DE TOUS LES PRIVILÈGES ANONYMES SUR LES TABLES PRIVÉES
REVOKE ALL ON public.profiles, public.clients, public.addresses, public.couriers,
  public.orders, public.order_status_history, public.payments, public.payment_events,
  public.expenses, public.notifications, public.audit_logs, public.delivery_pricing
FROM anon;
REVOKE ALL ON public.profiles, public.clients, public.addresses, public.couriers,
  public.orders, public.order_status_history, public.payments, public.payment_events,
  public.expenses, public.notifications, public.audit_logs, public.delivery_pricing
FROM public;

-- 1. ACTIVATION DE RLS SUR TOUTES LES TABLES CONTENANT DES DONNÉES PRIVÉES
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.couriers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 2. FONCTION UTILITAIRE POUR VÉRIFIER LE RÔLE DANS LES POLITIQUES (search_path verrouillé)
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT AS $$
  SELECT COALESCE(
    NULLIF(role, ''),
    NULLIF(app_role::TEXT, ''),
    'client'
  )
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

-- 3. FONCTION UTILITAIRE POUR VÉRIFIER LE STATUT D'UN LIVREUR (search_path verrouillé)
CREATE OR REPLACE FUNCTION public.is_courier_approved()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.couriers c
    JOIN public.profiles p ON p.id = c.user_id
    WHERE c.user_id = auth.uid()
      AND c.status = 'approuve'
      AND c.is_active = true
      AND p.role = 'livreur'
      AND p.is_active = true
  );
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

-- ------------------------------------------------------------------------------
-- 4. POLITIQUES PROFILES (Anti-élévation de privilèges)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_select_policy" ON public.profiles;
CREATE POLICY "profiles_select_policy" ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid() 
    OR public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
  );

DROP POLICY IF EXISTS "profiles_insert_policy" ON public.profiles;
CREATE POLICY "profiles_insert_policy" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    (id = auth.uid() AND role IN ('client', 'livreur'))
    OR public.current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "profiles_update_policy" ON public.profiles;
CREATE POLICY "profiles_update_policy" ON public.profiles
  FOR UPDATE TO authenticated
  USING (
    id = auth.uid() 
    OR public.current_user_role() = 'admin'
  )
  WITH CHECK (
    public.current_user_role() = 'admin'
    OR (
      id = auth.uid()
      AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
      AND is_active = (SELECT p.is_active FROM public.profiles p WHERE p.id = auth.uid())
    )
  );

-- ------------------------------------------------------------------------------
-- 5. POLITIQUES CLIENTS & ADRESSES
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "clients_select_policy" ON public.clients;
CREATE POLICY "clients_select_policy" ON public.clients
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
  );

DROP POLICY IF EXISTS "clients_insert_policy" ON public.clients;
CREATE POLICY "clients_insert_policy" ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  );

DROP POLICY IF EXISTS "clients_update_policy" ON public.clients;
CREATE POLICY "clients_update_policy" ON public.clients
  FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  )
  WITH CHECK (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  );

DROP POLICY IF EXISTS "addresses_policy" ON public.addresses;
CREATE POLICY "addresses_policy" ON public.addresses
  FOR ALL TO authenticated
  USING (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  )
  WITH CHECK (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  );

-- ------------------------------------------------------------------------------
-- 6. POLITIQUES LIVREURS (COURIERS) - Auto-approbation impossible
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "couriers_select_policy" ON public.couriers;
CREATE POLICY "couriers_select_policy" ON public.couriers
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
  );

DROP POLICY IF EXISTS "couriers_insert_policy" ON public.couriers;
CREATE POLICY "couriers_insert_policy" ON public.couriers
  FOR INSERT TO authenticated
  WITH CHECK (
    (user_id = auth.uid() AND status = 'en_attente' AND is_active = false)
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  );

DROP POLICY IF EXISTS "couriers_update_policy" ON public.couriers;
CREATE POLICY "couriers_update_policy" ON public.couriers
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR user_id = auth.uid()
  )
  WITH CHECK (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR (
      user_id = auth.uid()
      AND status = (SELECT c.status FROM public.couriers c WHERE c.id = couriers.id)
      AND is_active = (SELECT c.is_active FROM public.couriers c WHERE c.id = couriers.id)
      AND commission_rate_percent = (SELECT c.commission_rate_percent FROM public.couriers c WHERE c.id = couriers.id)
    )
  );

-- ------------------------------------------------------------------------------
-- 7. POLITIQUES ORDERS (COMMANDES)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "orders_select_policy" ON public.orders;
CREATE POLICY "orders_select_policy" ON public.orders
  FOR SELECT TO authenticated
  USING (
    -- Admin & dispatchers can view all
    public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
    -- Client can only view their own orders
    OR user_id = auth.uid()
    -- Approved courier can view orders assigned to them OR available unassigned missions
    OR (
      public.is_courier_approved() AND (
        courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
        OR (courier_id IS NULL AND status IN ('en_attente', 'confirmee'))
      )
    )
  );

DROP POLICY IF EXISTS "orders_insert_policy" ON public.orders;
CREATE POLICY "orders_insert_policy" ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (
    -- Clients can create their own order
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire')
  );

DROP POLICY IF EXISTS "orders_update_policy" ON public.orders;
CREATE POLICY "orders_update_policy" ON public.orders
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire')
    -- Approved courier can only update assigned order
    OR (
      public.is_courier_approved() AND
      courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
    )
  );

-- ------------------------------------------------------------------------------
-- 8. POLITIQUES PAYMENTS (PAIEMENTS)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "payments_select_policy" ON public.payments;
CREATE POLICY "payments_select_policy" ON public.payments
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'comptable', 'gestionnaire')
    OR order_id IN (SELECT id FROM public.orders WHERE user_id = auth.uid())
    OR collected_by_courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "payments_insert_policy" ON public.payments;
CREATE POLICY "payments_insert_policy" ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('admin', 'comptable', 'gestionnaire')
    OR order_id IN (SELECT id FROM public.orders WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "payments_update_policy" ON public.payments;
CREATE POLICY "payments_update_policy" ON public.payments
  FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('admin', 'comptable'));

-- ------------------------------------------------------------------------------
-- 9. POLITIQUES DÉPENSES & AUDIT
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "expenses_policy" ON public.expenses;
CREATE POLICY "expenses_policy" ON public.expenses
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('admin', 'comptable'))
  WITH CHECK (public.current_user_role() IN ('admin', 'comptable'));

DROP POLICY IF EXISTS "audit_logs_select_policy" ON public.audit_logs;
CREATE POLICY "audit_logs_select_policy" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.current_user_role() = 'admin');

DROP POLICY IF EXISTS "audit_logs_insert_policy" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_policy" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    OR public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
  );

-- ------------------------------------------------------------------------------
-- 10. POLITIQUES HISTORIQUE COMMANDES, ÉVÉNEMENTS PAIEMENT & GRILLE TARIFAIRE
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "order_status_history_select_policy" ON public.order_status_history;
CREATE POLICY "order_status_history_select_policy" ON public.order_status_history
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
    OR order_id IN (SELECT id FROM public.orders WHERE user_id = auth.uid())
    OR (
      public.is_courier_approved() AND
      order_id IN (SELECT id FROM public.orders WHERE courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid()))
    )
  );

DROP POLICY IF EXISTS "order_status_history_insert_policy" ON public.order_status_history;
CREATE POLICY "order_status_history_insert_policy" ON public.order_status_history
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR (
      public.is_courier_approved() AND
      order_id IN (SELECT id FROM public.orders WHERE courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid()))
    )
  );

DROP POLICY IF EXISTS "payment_events_policy" ON public.payment_events;
CREATE POLICY "payment_events_policy" ON public.payment_events
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('admin', 'comptable'))
  WITH CHECK (public.current_user_role() IN ('admin', 'comptable'));

DROP POLICY IF EXISTS "delivery_pricing_select_policy" ON public.delivery_pricing;
CREATE POLICY "delivery_pricing_select_policy" ON public.delivery_pricing
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "delivery_pricing_admin_policy" ON public.delivery_pricing;
CREATE POLICY "delivery_pricing_admin_policy" ON public.delivery_pricing
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin')
  WITH CHECK (public.current_user_role() = 'admin');

-- ------------------------------------------------------------------------------
-- 11. POLITIQUES NOTIFICATIONS
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "notifications_policy" ON public.notifications;
CREATE POLICY "notifications_policy" ON public.notifications
  FOR ALL TO authenticated
  USING (user_id = auth.uid() OR (user_id IS NULL AND public.current_user_role() IN ('admin', 'gestionnaire')))
  WITH CHECK (user_id = auth.uid() OR public.current_user_role() IN ('admin', 'gestionnaire'));

-- ------------------------------------------------------------------------------
-- 12. PROTECTION DES DOCUMENTS PERSONNELS DES LIVREURS (SUPABASE STORAGE)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "courier_docs_select_policy" ON storage.objects;
CREATE POLICY "courier_docs_select_policy" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'courier-documents' AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.current_user_role() IN ('admin', 'gestionnaire')
    )
  );

DROP POLICY IF EXISTS "courier_docs_insert_policy" ON storage.objects;
CREATE POLICY "courier_docs_insert_policy" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'courier-documents' AND
    (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "courier_docs_update_policy" ON storage.objects;
CREATE POLICY "courier_docs_update_policy" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'courier-documents' AND
    (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'courier-documents' AND
    (storage.foldername(name))[1] = auth.uid()::text
  );

-- ------------------------------------------------------------------------------
-- 13. TRIGGERS POSTGRESQL ANTI-USURPATION DE RÔLE & AUTO-APPROBATION
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_sensitive_columns()
RETURNS trigger AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.current_user_role() = 'admin' THEN
    RETURN NEW;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    RAISE EXCEPTION 'Modification non autorisée des privilèges du profil.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_guard_profile_sensitive_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_sensitive_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_sensitive_columns();

CREATE OR REPLACE FUNCTION public.guard_courier_sensitive_columns()
RETURNS trigger AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role', 'supabase_admin') OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.current_user_role() IN ('admin', 'gestionnaire') THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.commission_rate_percent IS DISTINCT FROM OLD.commission_rate_percent THEN
    RAISE EXCEPTION 'Modification non autorisée du statut ou de la commission livreur.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_guard_courier_sensitive_columns ON public.couriers;
CREATE TRIGGER trg_guard_courier_sensitive_columns
  BEFORE UPDATE ON public.couriers
  FOR EACH ROW EXECUTE FUNCTION public.guard_courier_sensitive_columns();

-- ------------------------------------------------------------------------------
-- 14. PERMISSIONS POSTGRESQL STRICTES POUR AUTHENTICATED & RPC
-- ------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.clients TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.addresses TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.couriers TO authenticated;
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
GRANT INSERT, UPDATE ON public.orders TO authenticated;
GRANT SELECT, INSERT ON public.order_status_history TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.payments TO authenticated;
GRANT SELECT ON public.payment_events TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.delivery_pricing TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notifications TO authenticated;
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_courier_approved() TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_order_mission(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_order_mission_step(UUID, UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_order_delivery_otp(UUID, UUID, TEXT) TO authenticated;


