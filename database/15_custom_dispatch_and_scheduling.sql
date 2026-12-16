-- ==============================================================================
-- BKO-LIVRAISON : SYSTÈME D'ENVOI PERSONNALISÉ, SÉCURITÉ COLIS & LIVRAISON PROGRAMMÉE
-- Version 1.0 (Migration #15 — 100% Idempotente & Non-Destructive)
-- Fuseau horaire métier : Heure locale du Mali (UTC+0 / Africa/Bamako)
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------------------------
-- 1. CATÉGORIES D'ARTICLES CONFIGURABLES (10 catégories officielles + "Autre chose")
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.item_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon_key TEXT NOT NULL DEFAULT 'package',
  sort_order INTEGER NOT NULL DEFAULT 100,
  requires_inspection BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.item_categories (slug, label, description, icon_key, sort_order, requires_inspection, is_active)
VALUES
  ('documents-dossiers', 'Documents et dossiers', 'Contrats, courriers administratifs, passeports, pièces scellées', 'file-text', 10, false, true),
  ('vetements-chaussures', 'Vêtements et chaussures', 'Prêt-à-porter, tissus bazin, chaussures, accessoires mode', 'shirt', 20, false, true),
  ('nourriture-boissons', 'Nourriture et boissons autorisées', 'Plats préparés, denrées sèches, boissons non alcoolisées emballées', 'utensils', 30, false, true),
  ('telephones-accessoires', 'Téléphones et accessoires', 'Smartphones, chargeurs, écouteurs, coques, montres connectées', 'smartphone', 40, true, true),
  ('ordinateurs-electronique', 'Ordinateurs et appareils électroniques', 'PC portables, tablettes, imprimantes, petit électroménager', 'laptop', 50, true, true),
  ('cadeaux', 'Cadeaux', 'Coffrets cadeaux, fleurs, paniers gourmands, présents emballés', 'gift', 60, false, true),
  ('achats-marchandises', 'Achats et marchandises', 'Commandes boutiques, stock e-commerce, articles de marché', 'shopping-bag', 70, false, true),
  ('colis-paquets', 'Colis et paquets', 'Cartons fermés, paquets standards et expéditions multi-articles', 'package', 80, false, true),
  ('objets-personnels', 'Objets personnels', 'Clés, lunettes, effets personnels ou oublis urgents', 'briefcase', 90, false, true),
  ('autres-articles', 'Autres articles', 'Articles divers autorisés ne figurant pas ci-dessus', 'layers', 100, true, true)
ON CONFLICT (slug) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  icon_key = EXCLUDED.icon_key,
  sort_order = EXCLUDED.sort_order;

CREATE INDEX IF NOT EXISTS idx_item_categories_active_sort
  ON public.item_categories (is_active, sort_order ASC);

-- ------------------------------------------------------------------------------
-- 2. LISTE CONFIGURABLE DES ARTICLES INTERDITS OU SOUS CONTRÔLE (SÉCURITÉ COLIS)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.prohibited_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL UNIQUE,
  category_reason TEXT NOT NULL DEFAULT 'Sécurité & Conformité Mali',
  severity TEXT NOT NULL DEFAULT 'bloquant' CHECK (severity IN ('bloquant', 'inspection_requise')),
  keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.prohibited_items (title, category_reason, severity, keywords, description, is_active)
VALUES
  (
    'Armes à feu, munitions et explosifs',
    'Objets illégaux & dangereux',
    'bloquant',
    ARRAY['arme', 'armes', 'pistolet', 'fusil', 'munition', 'balle', 'cartouche', 'explosif', 'petard', 'grenade', 'couteau de combat'],
    'Strictement interdit sur le réseau BKO-Livraison selon la réglementation malienne.',
    true
  ),
  (
    'Stupéfiants, drogues et substances illicites',
    'Substances prohibées',
    'bloquant',
    ARRAY['drogue', 'stupefiant', 'cannabis', 'cocaine', 'tramadol', 'heroin', 'shit', 'chicha illicite'],
    'Transport strictement interdit et passible de signalement immédiat aux autorités.',
    true
  ),
  (
    'Carburants, gaz et matières inflammables',
    'Matières dangereuses',
    'bloquant',
    ARRAY['essence', 'carburant', 'gasoil', 'petrole', 'bouteille de gaz', 'butane', 'propane', 'inflammable', 'acide', 'solvant'],
    'Risque d’incendie ou d’explosion pendant le transport à moto ou véhicule.',
    true
  ),
  (
    'Produits chimiques toxiques ou corrosifs',
    'Matières dangereuses',
    'bloquant',
    ARRAY['toxique', 'poison', 'mercure', 'cyanure', 'pesticide concentre', 'corrosif', 'radioactif'],
    'Interdit pour la sécurité des livreurs et des tiers.',
    true
  ),
  (
    'Espèces monétaires, devises et lingots non déclarés',
    'Conformité financière',
    'bloquant',
    ARRAY['billets de banque', 'cash non declare', 'argent liquide', 'lingot', 'or brut', 'fausse monnaie'],
    'Les transferts d’argent liquide ou métaux précieux non autorisés sont interdits.',
    true
  ),
  (
    'Animaux vivants et espèces protégées',
    'Bien-être animal & loi',
    'bloquant',
    ARRAY['animal vivant', 'chiot', 'chaton', 'oiseau vivant', 'serpent', 'ivoire'],
    'Le transport d’animaux vivants n’est pas couvert par nos coursiers standard.',
    true
  ),
  (
    'Alcool, produits contrefaits ou marchandises suspectes',
    'Contrôle administratif requis',
    'inspection_requise',
    ARRAY['alcool', 'vin', 'whisky', 'biere', 'contrefacon', 'sans facture', 'inconnu', 'scelle suspect'],
    'Soumis à vérification obligatoire par l’administration BKO-Livraison avant prise en charge.',
    true
  ),
  (
    'Batteries lithium industrielles ou appareils endommagés',
    'Contrôle sécurité batterie',
    'inspection_requise',
    ARRAY['batterie gonflee', 'lithium haute capacite', 'onduleur industriel'],
    'Vérification de l’emballage et de la sécurité thermique requise.',
    true
  )
ON CONFLICT (title) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_prohibited_items_active
  ON public.prohibited_items (is_active, severity);

-- ------------------------------------------------------------------------------
-- 3. CRÉNEAUX DE LIVRAISON PROGRAMMÉE & DISPONIBILITÉS RÉELLES LIVREURS (UTC+0 MALI)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.delivery_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  start_at_utc TIMESTAMPTZ NOT NULL,
  end_at_utc TIMESTAMPTZ NOT NULL,
  label TEXT NOT NULL,
  max_capacity INTEGER NOT NULL DEFAULT 1 CHECK (max_capacity >= 0),
  booked_count INTEGER NOT NULL DEFAULT 0 CHECK (booked_count >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT delivery_slots_time_order CHECK (end_time > start_time),
  CONSTRAINT delivery_slots_unique_window UNIQUE (slot_date, start_time, end_time)
);

CREATE INDEX IF NOT EXISTS idx_delivery_slots_date_active
  ON public.delivery_slots (slot_date ASC, is_active, start_time ASC);

CREATE TABLE IF NOT EXISTS public.courier_availability_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id UUID NOT NULL REFERENCES public.couriers(id) ON DELETE CASCADE,
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  start_at_utc TIMESTAMPTZ NOT NULL,
  end_at_utc TIMESTAMPTZ NOT NULL,
  is_available BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT courier_avail_time_order CHECK (end_time > start_time),
  CONSTRAINT courier_avail_unique_window UNIQUE (courier_id, slot_date, start_time, end_time)
);

CREATE INDEX IF NOT EXISTS idx_courier_availability_date
  ON public.courier_availability_windows (slot_date ASC, is_available, courier_id);

-- ------------------------------------------------------------------------------
-- 4. REFUS DE MISSION PAR LIVREUR
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_mission_refusals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  courier_id UUID NOT NULL REFERENCES public.couriers(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT 'Indisponible pour cette mission',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_mission_refusals_unique UNIQUE (order_id, courier_id)
);

CREATE INDEX IF NOT EXISTS idx_order_mission_refusals_courier
  ON public.order_mission_refusals (courier_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 5. EXTENSION NON-DESTRUCTIVE DE PUBLIC.ORDERS (PROGRAMMATION, CONFORMITÉ, IDEMPOTENCE)
-- ------------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_mode TEXT NOT NULL DEFAULT 'immediate'
    CHECK (delivery_mode IN ('immediate', 'scheduled')),
  ADD COLUMN IF NOT EXISTS scheduled_date DATE,
  ADD COLUMN IF NOT EXISTS scheduled_slot_id UUID REFERENCES public.delivery_slots(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pickup_instructions TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_instructions TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS declared_total_weight_kg NUMERIC(8,2) DEFAULT 1.0,
  ADD COLUMN IF NOT EXISTS declared_dimensions_cm JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS price_breakdown JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS compliance_status TEXT NOT NULL DEFAULT 'approved'
    CHECK (compliance_status IN ('pending_review', 'approved', 'flagged', 'rejected')),
  ADD COLUMN IF NOT EXISTS compliance_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS compliance_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS compliance_reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_delivery_mode_scheduled
  ON public.orders (delivery_mode, scheduled_date, status);

CREATE INDEX IF NOT EXISTS idx_orders_compliance_status
  ON public.orders (compliance_status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_idempotency
  ON public.orders (user_id, idempotency_key)
  WHERE user_id IS NOT NULL AND idempotency_key IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 6. ARTICLES DÉTAILLÉS PAR COMMANDE (RELATION 1 -> N ORDER_ITEMS)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.item_categories(id) ON DELETE SET NULL,
  category_label TEXT NOT NULL,
  is_custom_item BOOLEAN NOT NULL DEFAULT false,
  custom_item_name TEXT,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 500),
  description TEXT NOT NULL DEFAULT '',
  weight_kg NUMERIC(8,2) NOT NULL DEFAULT 0.5 CHECK (weight_kg >= 0),
  length_cm NUMERIC(8,2),
  width_cm NUMERIC(8,2),
  height_cm NUMERIC(8,2),
  courier_notes TEXT DEFAULT '',
  photo_paths JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items (order_id, created_at ASC);

-- ------------------------------------------------------------------------------
-- 7. EXTENSION RÉELLE DE PUBLIC.DELIVERY_PRICING (PARAMÈTRES ADMIN COMPLETS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.delivery_pricing
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS river_crossing_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS extra_weight_per_kg_fcfa NUMERIC(10,2) NOT NULL DEFAULT 250,
  ADD COLUMN IF NOT EXISTS peripherie_extra_fcfa NUMERIC(10,2) NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS price_per_km_fcfa NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_weight_kg NUMERIC(6,2) NOT NULL DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS volume_surcharge_fcfa NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS volume_threshold_cm3 NUMERIC(12,2) NOT NULL DEFAULT 50000,
  ADD COLUMN IF NOT EXISTS immediate_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS scheduled_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_service_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS min_order_fee_fcfa NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pricing_configured_by_admin BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- ------------------------------------------------------------------------------
-- 8. BUCKET PRIVÉ SUPABASE STORAGE POUR LES PHOTOS DES COLIS ('order-photos')
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'order-photos',
  'order-photos',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS "order_photos_insert_owner" ON storage.objects;
CREATE POLICY "order_photos_insert_owner" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'order-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "order_photos_select_authorized" ON storage.objects;
CREATE POLICY "order_photos_select_authorized" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'order-photos' AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.current_user_role() IN ('admin', 'gestionnaire')
      OR public.is_courier_approved()
    )
  );

DROP POLICY IF EXISTS "order_photos_delete_owner_or_admin" ON storage.objects;
CREATE POLICY "order_photos_delete_owner_or_admin" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'order-photos' AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.current_user_role() = 'admin'
    )
  );

-- ------------------------------------------------------------------------------
-- 9. POLITIQUES RLS STRICTES SUR LES NOUVELLES TABLES
-- ------------------------------------------------------------------------------
REVOKE ALL ON
  public.item_categories,
  public.prohibited_items,
  public.delivery_slots,
  public.courier_availability_windows,
  public.order_mission_refusals,
  public.order_items
FROM anon, public;

ALTER TABLE public.item_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prohibited_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courier_availability_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_mission_refusals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

-- Catégories : lecture authentifiée, écriture admin/gestionnaire
DROP POLICY IF EXISTS "item_categories_select" ON public.item_categories;
CREATE POLICY "item_categories_select" ON public.item_categories
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "item_categories_admin_write" ON public.item_categories;
CREATE POLICY "item_categories_admin_write" ON public.item_categories
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('admin', 'gestionnaire'))
  WITH CHECK (public.current_user_role() IN ('admin', 'gestionnaire'));

-- Articles interdits : lecture authentifiée, écriture admin/gestionnaire
DROP POLICY IF EXISTS "prohibited_items_select" ON public.prohibited_items;
CREATE POLICY "prohibited_items_select" ON public.prohibited_items
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "prohibited_items_admin_write" ON public.prohibited_items;
CREATE POLICY "prohibited_items_admin_write" ON public.prohibited_items
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('admin', 'gestionnaire'))
  WITH CHECK (public.current_user_role() IN ('admin', 'gestionnaire'));

-- Créneaux programmés : lecture authentifiée, écriture admin/gestionnaire
DROP POLICY IF EXISTS "delivery_slots_select" ON public.delivery_slots;
CREATE POLICY "delivery_slots_select" ON public.delivery_slots
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "delivery_slots_admin_write" ON public.delivery_slots;
CREATE POLICY "delivery_slots_admin_write" ON public.delivery_slots
  FOR ALL TO authenticated
  USING (public.current_user_role() IN ('admin', 'gestionnaire'))
  WITH CHECK (public.current_user_role() IN ('admin', 'gestionnaire'));

-- Disponibilités livreurs : livreur gère ses créneaux, admin gère tout
DROP POLICY IF EXISTS "courier_availability_select" ON public.courier_availability_windows;
CREATE POLICY "courier_availability_select" ON public.courier_availability_windows
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "courier_availability_courier_write" ON public.courier_availability_windows;
CREATE POLICY "courier_availability_courier_write" ON public.courier_availability_windows
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR (
      public.is_courier_approved()
      AND courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
    )
  )
  WITH CHECK (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR (
      public.is_courier_approved()
      AND courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
    )
  );

-- Articles des commandes : client propriétaire, livreur concerné, admin/gestionnaire/comptable
DROP POLICY IF EXISTS "order_items_select" ON public.order_items;
CREATE POLICY "order_items_select" ON public.order_items
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire', 'comptable')
    OR order_id IN (SELECT id FROM public.orders WHERE user_id = auth.uid())
    OR (
      public.is_courier_approved()
      AND order_id IN (
        SELECT id FROM public.orders
        WHERE courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
           OR (courier_id IS NULL AND status IN ('en_attente', 'confirmee'))
      )
    )
  );

DROP POLICY IF EXISTS "order_items_insert" ON public.order_items;
CREATE POLICY "order_items_insert" ON public.order_items
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR order_id IN (SELECT id FROM public.orders WHERE user_id = auth.uid())
  );

-- Refus de mission : livreur propriétaire + admin/gestionnaire
DROP POLICY IF EXISTS "order_mission_refusals_policy" ON public.order_mission_refusals;
CREATE POLICY "order_mission_refusals_policy" ON public.order_mission_refusals
  FOR ALL TO authenticated
  USING (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
  )
  WITH CHECK (
    public.current_user_role() IN ('admin', 'gestionnaire')
    OR (
      public.is_courier_approved()
      AND courier_id IN (SELECT id FROM public.couriers WHERE user_id = auth.uid())
    )
  );

-- ------------------------------------------------------------------------------
-- 10. GRANTS & RE-SYNCHRONISATION DES COLONNES SÉLECTIVES DE ORDERS (SANS OTP)
-- ------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.item_categories TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.prohibited_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.delivery_slots TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.courier_availability_windows TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.order_mission_refusals TO authenticated;
GRANT SELECT, INSERT ON public.order_items TO authenticated;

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

-- Activation Realtime sur les nouvelles tables opérationnelles (si publication active)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.delivery_slots; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.prohibited_items; EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.item_categories; EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
END $$;
