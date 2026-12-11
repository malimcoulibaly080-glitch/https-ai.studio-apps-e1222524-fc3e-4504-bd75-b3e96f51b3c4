// Supabase Edge Function (Deno): admin-courier-review
// Vérifie le JWT utilisateur + rôle 'admin' en base avant d'accepter, refuser,
// suspendre ou demander des informations complémentaires à un livreur.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const STATUS_MAP: Record<string, string> = {
  approuve: 'approuve',
  approved: 'approuve',
  rejete: 'rejete',
  rejected: 'rejete',
  suspendu: 'suspendu',
  suspended: 'suspendu',
  info_requise: 'info_requise',
  information_required: 'info_requise',
  en_attente: 'en_attente',
  pending: 'en_attente',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authHeader = req.headers.get('Authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!jwt) {
      return new Response(JSON.stringify({ success: false, error: 'Token manquant.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ success: false, error: 'Session invalide.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('id, email, role, is_active')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (!profile || profile.is_active === false || profile.role !== 'admin') {
      return new Response(
        JSON.stringify({ success: false, error: 'Accès refusé : rôle administrateur requis.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json();
    const courierId = String(body.courierId || '').trim();
    const nextStatus = STATUS_MAP[String(body.status || '').trim()];
    const reason = body.reason ? String(body.reason).trim().slice(0, 300) : null;
    const commissionRate =
      typeof body.commissionRatePercent === 'number' &&
      body.commissionRatePercent >= 50 &&
      body.commissionRatePercent <= 95
        ? Math.round(body.commissionRatePercent)
        : undefined;

    if (!courierId || !nextStatus) {
      return new Response(JSON.stringify({ success: false, error: 'Paramètres invalides.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc(
      'admin_review_courier_candidate',
      {
        p_courier_id: courierId,
        p_status: nextStatus,
        p_reason: reason,
        p_commission_rate: commissionRate ?? null,
      }
    );

    if (rpcErr) {
      return new Response(JSON.stringify({ success: false, error: rpcErr.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true, courier: rpcResult }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ success: false, error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
