-- ==============================================================================
-- BKO-LIVRAISON : INTÉGRATION OFFICIELLE ZOMLOA SMS & ACCUSÉS DE RÉCEPTION (DLR)
-- Migration 10 (100% idempotente) — Préserve toutes les tables et RLS existantes
-- ==============================================================================

-- 1. Journal des envois SMS sortants (statut initial 'SENT', jamais 'DELIVERED' sans webhook)
CREATE TABLE IF NOT EXISTS public.sms_dispatch_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_message_id TEXT UNIQUE,
    otp_id TEXT,
    order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    recipient TEXT NOT NULL,
    sender_id TEXT,
    category TEXT NOT NULL CHECK (
        category IN ('otp', 'order_confirm', 'mission_update', 'courier_validation', 'client_notif', 'courier_notif')
    ),
    delivery_status TEXT NOT NULL DEFAULT 'SENT' CHECK (
        delivery_status IN ('QUEUED', 'SENT', 'DELIVERED', 'FAILED')
    ),
    total_units NUMERIC(10,2),
    failure_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Table isolée des événements webhook Zomloa (sms.delivered / sms.failed)
CREATE TABLE IF NOT EXISTS public.sms_delivery_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    external_delivery_id TEXT,
    provider_message_id TEXT NOT NULL,
    recipient TEXT NOT NULL,
    sender_id TEXT,
    event_type TEXT NOT NULL CHECK (event_type IN ('sms.delivered', 'sms.failed')),
    status TEXT NOT NULL,
    units NUMERIC(10,2),
    delivered_at TIMESTAMPTZ,
    failure_reason TEXT,
    provider_timestamp TIMESTAMPTZ,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    payload JSONB NOT NULL,

    CONSTRAINT uq_sms_delivery_events_msg_event UNIQUE (provider_message_id, event_type)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sms_delivery_events_external_id
    ON public.sms_delivery_events (external_delivery_id)
    WHERE external_delivery_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sms_delivery_events_message_id
    ON public.sms_delivery_events (provider_message_id);

CREATE INDEX IF NOT EXISTS idx_sms_delivery_events_recipient_received
    ON public.sms_delivery_events (recipient, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_sms_dispatch_logs_order_id
    ON public.sms_dispatch_logs (order_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sms_dispatch_logs_user_created
    ON public.sms_dispatch_logs (user_id, created_at DESC);

-- Isolation stricte : accès exclusif service_role (aucun accès anon / public / authenticated)
REVOKE ALL ON public.sms_dispatch_logs, public.sms_delivery_events FROM anon, public, authenticated;
ALTER TABLE public.sms_dispatch_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_delivery_events ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
