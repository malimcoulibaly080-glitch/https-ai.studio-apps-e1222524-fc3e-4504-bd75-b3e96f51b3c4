// Supabase Edge Function (Deno): admin-db-manager
// Couche d'accès sécurisée côté serveur aux tables autorisées pour l'administrateur uniquement.
// Aucun identifiant PostgreSQL ni clé Service Role n'est renvoyé au client.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALLOWED_TABLES: Record<
  string,
  { editable: string[]; deletable: boolean; defaultSort: string }
> = {
  profiles: { editable: ['full_name', 'phone', 'role', 'is_active'], deletable: false, defaultSort: 'created_at' },
  clients: { editable: ['full_name', 'phone', 'commune', 'quartier', 'address_details'], deletable: false, defaultSort: 'created_at' },
  couriers: { editable: ['full_name', 'phone', 'commune', 'quartier', 'vehicle_type', 'vehicle_plate', 'status', 'commission_rate_percent', 'is_active'], deletable: false, defaultSort: 'created_at' },
  orders: { editable: ['status', 'courier_id', 'courier_name', 'payment_status'], deletable: false, defaultSort: 'created_at' },
  payments: { editable: ['status', 'reconciled_by_admin'], deletable: false, defaultSort: 'created_at' },
  expenses: { editable: ['title', 'category', 'amount_fcfa', 'date'], deletable: true, defaultSort: 'created_at' },
  addresses: { editable: ['title', 'commune', 'quartier', 'contact_name', 'contact_phone'], deletable: true, defaultSort: 'created_at' },
  notifications: { editable: [], deletable: true, defaultSort: 'created_at' },
  audit_logs: { editable: [], deletable: false, defaultSort: 'created_at' },
  delivery_pricing: { editable: ['from_commune', 'to_commune', 'base_fee_fcfa', 'is_active'], deletable: false, defaultSort: 'created_at' },
  order_status_history: { editable: [], deletable: false, defaultSort: 'created_at' },
  payment_events: { editable: [], deletable: false, defaultSort: 'created_at' },
  logements: { editable: [], deletable: false, defaultSort: 'created_at' },
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();

    if (!jwt) {
      return new Response(JSON.stringify({ success: false, error: 'Token requis.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(jwt);
    if (authErr || !authData?.user) {
      return new Response(JSON.stringify({ success: false, error: 'Session expirée.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: adminProfile } = await supabaseAdmin
      .from('profiles')
      .select('id, email, role, is_active')
      .eq('id', authData.user.id)
      .maybeSingle();

    if (!adminProfile || adminProfile.is_active === false || adminProfile.role !== 'admin') {
      return new Response(JSON.stringify({ success: false, error: 'Accès refusé (403).' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { action, table, id, patch, confirmDelete } = await req.json();
    const meta = ALLOWED_TABLES[String(table || '')];
    if (!meta) {
      return new Response(JSON.stringify({ success: false, error: 'Table non autorisée.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'update') {
      const safePatch: Record<string, unknown> = {};
      for (const col of meta.editable) {
        if (patch && col in patch) safePatch[col] = patch[col];
      }
      const { data, error } = await supabaseAdmin
        .from(table)
        .update(safePatch)
        .eq('id', id)
        .select()
        .maybeSingle();

      if (error) {
        return new Response(JSON.stringify({ success: false, error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: adminProfile.id,
          user_email: adminProfile.email,
          user_role: 'admin',
          action: 'DB_ROW_UPDATED',
          entity_type: 'system',
          entity_id: String(id),
          details: `Edge admin-db-manager: mise à jour ${table} (${Object.keys(safePatch).join(', ')})`,
        },
      ]);

      return new Response(JSON.stringify({ success: true, row: data }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'delete') {
      if (!meta.deletable || confirmDelete !== true) {
        return new Response(JSON.stringify({ success: false, error: 'Suppression refusée.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { error } = await supabaseAdmin.from(table).delete().eq('id', id);
      if (error) {
        return new Response(JSON.stringify({ success: false, error: error.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      await supabaseAdmin.from('audit_logs').insert([
        {
          user_id: adminProfile.id,
          user_email: adminProfile.email,
          user_role: 'admin',
          action: 'DB_ROW_DELETED',
          entity_type: 'system',
          entity_id: String(id),
          details: `Edge admin-db-manager: suppression confirmée sur ${table}`,
        },
      ]);
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data, error } = await supabaseAdmin
      .from(table)
      .select('*')
      .order(meta.defaultSort, { ascending: false })
      .limit(50);

    if (error) {
      return new Response(JSON.stringify({ success: false, error: error.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true, rows: data || [] }), {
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
