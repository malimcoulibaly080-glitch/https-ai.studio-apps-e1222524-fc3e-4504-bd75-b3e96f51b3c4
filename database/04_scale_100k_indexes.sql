-- ==============================================================================
-- BKO-LIVRAISON : INDEXATION & COMPTEURS EXACTS HAUTE CAPACITÉ (100 000+ RÉELS)
-- Version 4.0 (100% Idempotent & Non-Destructif — Aucune donnée fictive)
-- ==============================================================================

-- 1. Index de performance pour supporter 100 000+ clients réels
CREATE INDEX IF NOT EXISTS idx_clients_created_at_desc ON public.clients (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clients_user_id ON public.clients (user_id);
CREATE INDEX IF NOT EXISTS idx_clients_phone ON public.clients (phone);
CREATE INDEX IF NOT EXISTS idx_clients_email ON public.clients (email);
CREATE INDEX IF NOT EXISTS idx_clients_commune ON public.clients (commune);

-- 2. Index de performance pour supporter 100 000+ livreurs réels
CREATE INDEX IF NOT EXISTS idx_couriers_created_at_desc ON public.couriers (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_couriers_status_active ON public.couriers (status, is_active);
CREATE INDEX IF NOT EXISTS idx_couriers_user_id ON public.couriers (user_id);
CREATE INDEX IF NOT EXISTS idx_couriers_phone ON public.couriers (phone);
CREATE INDEX IF NOT EXISTS idx_couriers_vehicle_plate ON public.couriers (vehicle_plate);
CREATE INDEX IF NOT EXISTS idx_couriers_commune ON public.couriers (commune);

-- 3. Index de performance sur commandes & profils
CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_courier_status ON public.orders (courier_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_client_id ON public.orders (client_id);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS idx_profiles_role_created ON public.profiles (role, created_at DESC);

-- 4. Fonction RPC rapide & sécurisée pour compteurs exacts en base (ADMIN UNIQUEMENT)
CREATE OR REPLACE FUNCTION public.admin_get_platform_counts()
RETURNS JSONB AS $$
DECLARE
  v_role TEXT;
BEGIN
  v_role := public.current_user_role();
  IF v_role NOT IN ('admin', 'gestionnaire', 'comptable') THEN
    RAISE EXCEPTION 'Accès refusé : rôle administrateur requis.';
  END IF;

  RETURN jsonb_build_object(
    'totalClients', (SELECT COUNT(*) FROM public.clients),
    'totalCouriers', (SELECT COUNT(*) FROM public.couriers),
    'pendingCouriers', (SELECT COUNT(*) FROM public.couriers WHERE status IN ('en_attente', 'info_requise')),
    'infoRequiredCouriers', (SELECT COUNT(*) FROM public.couriers WHERE status = 'info_requise'),
    'approvedCouriers', (SELECT COUNT(*) FROM public.couriers WHERE status = 'approuve'),
    'suspendedCouriers', (SELECT COUNT(*) FROM public.couriers WHERE status = 'suspendu'),
    'rejectedCouriers', (SELECT COUNT(*) FROM public.couriers WHERE status = 'rejete'),
    'onlineCouriers', (SELECT COUNT(*) FROM public.couriers WHERE status = 'approuve' AND is_online IS DISTINCT FROM false),
    'totalOrders', (SELECT COUNT(*) FROM public.orders),
    'pendingOrders', (SELECT COUNT(*) FROM public.orders WHERE status IN ('en_attente', 'confirmee')),
    'inProgressOrders', (SELECT COUNT(*) FROM public.orders WHERE status IN ('livreur_affecte', 'recuperation_effectuee', 'en_livraison')),
    'completedOrders', (SELECT COUNT(*) FROM public.orders WHERE status = 'livree'),
    'cancelledOrders', (SELECT COUNT(*) FROM public.orders WHERE status = 'annulee'),
    'maxClientsCapacity', 100000,
    'maxCouriersCapacity', 100000
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

REVOKE ALL ON FUNCTION public.admin_get_platform_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_platform_counts() TO authenticated;
