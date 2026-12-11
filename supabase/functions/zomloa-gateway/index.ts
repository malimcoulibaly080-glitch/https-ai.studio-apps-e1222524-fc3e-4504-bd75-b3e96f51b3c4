// ==============================================================================
// Supabase Edge Function : zomloa-gateway
// Passerelle serveur sécurisée pour les appels authentifiés vers https://api.sms.zomloa.app
// (envoi SMS transactionnel, OTP send/verify, consultation solde admin, consultation DLR).
// Secrets requis : ZOMLOA_API_URL, ZOMLOA_API_KEY, ZOMLOA_SENDER_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// ==============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function sanitizeSenderId(raw: string | undefined): string | undefined {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 11);
  return cleaned.length >= 3 ? cleaned : undefined;
}

function formatMobilesWithoutPlus(input: string): string {
  return input
    .split(',')
    .map((m) => m.replace(/[^\d]/g, ''))
    .filter((m) => m.length >= 8 && m.length <= 15)
    .join(',');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const zomloaBase = (Deno.env.get('ZOMLOA_API_URL') || 'https://api.sms.zomloa.app').replace(/\/+$/, '');
  const zomloaApiKey = (Deno.env.get('ZOMLOA_API_KEY') || '').trim();
  const senderId = sanitizeSenderId(Deno.env.get('ZOMLOA_SENDER_ID'));

  if (!supabaseUrl || !serviceRoleKey || !zomloaApiKey) {
    return new Response(JSON.stringify({ error: 'Configuration Zomloa manquante' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    return new Response(JSON.stringify({ error: 'Authentification requise' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const { data: userRes, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
  if (userErr || !userRes?.user) {
    return new Response(JSON.stringify({ error: 'Session invalide' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', userRes.user.id)
    .maybeSingle();

  if (!profile || profile.is_active === false) {
    return new Response(JSON.stringify({ error: 'Compte inactif' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || '').trim();

  if (action === 'credit') {
    if (profile.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Réservé à l’administrateur' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const r = await fetch(`${zomloaBase}/api/v1/gateway/sms/credit`, {
      method: 'GET',
      headers: { 'X-Api-Key': zomloaApiKey, Accept: 'application/json' },
    });
    const data = await r.json().catch(() => ({}));
    return new Response(JSON.stringify({ success: r.ok, data }), {
      status: r.status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (action === 'delivery_events') {
    if (!['admin', 'gestionnaire'].includes(profile.role)) {
      return new Response(JSON.stringify({ error: 'Réservé à l’administration' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const { data: events, error: evErr } = await supabaseAdmin
      .from('sms_delivery_events')
      .select('id, provider_message_id, recipient, sender_id, event_type, status, units, delivered_at, failure_reason, received_at')
      .order('received_at', { ascending: false })
      .limit(100);
    if (evErr) {
      return new Response(JSON.stringify({ error: 'Lecture événements impossible' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ success: true, events: events || [] }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (action === 'send_sms') {
    if (!['admin', 'gestionnaire'].includes(profile.role)) {
      return new Response(JSON.stringify({ error: 'Permission insuffisante' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const mobiles = formatMobilesWithoutPlus(String(body?.mobiles || ''));
    const sms = String(body?.sms || '').trim().slice(0, 480);
    if (!mobiles || !sms) {
      return new Response(JSON.stringify({ error: 'Numéro et message requis' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const tenMinAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const { count } = await supabaseAdmin
      .from('sms_dispatch_logs')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', profile.id)
      .gte('created_at', tenMinAgo);
    if ((count || 0) >= 30) {
      return new Response(JSON.stringify({ error: 'Limite d’envoi SMS atteinte' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const r = await fetch(`${zomloaBase}/api/v1/gateway/sms/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Api-Key': zomloaApiKey,
      },
      body: JSON.stringify({
        ...(senderId ? { senderid: senderId } : {}),
        countryCode: 'ML',
        sms,
        mobiles,
      }),
    });

    const resJson = await r.json().catch(() => ({}));
    if (r.ok && resJson?.messageId) {
      await supabaseAdmin.from('sms_dispatch_logs').insert([
        {
          provider_message_id: String(resJson.messageId),
          user_id: profile.id,
          order_id: typeof body?.orderId === 'string' ? body.orderId : null,
          recipient: mobiles,
          sender_id: resJson.senderid || senderId || null,
          category: 'client_notif',
          delivery_status: 'SENT',
          total_units: typeof resJson.totalUnits === 'number' ? resJson.totalUnits : null,
        },
      ]);
    }

    return new Response(
      JSON.stringify({
        success: r.ok,
        messageId: resJson?.messageId,
        status: 'SENT',
      }),
      {
        status: r.status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }

  return new Response(JSON.stringify({ error: 'Action invalide' }), {
    status: 400,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
