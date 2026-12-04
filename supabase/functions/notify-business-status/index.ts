import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY');
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_FROM_EMAIL');
  if (!url || !anonKey || !resendKey || !from) return reply({ error: 'Notification service is not configured.' }, 503);

  const authorization = request.headers.get('Authorization');
  if (!authorization) return reply({ error: 'Authentication required.' }, 401);
  const client = createClient(url, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError || !userData.user) return reply({ error: 'Invalid session.' }, 401);
  const { data: role } = await client.from('user_roles').select('role').eq('user_id', userData.user.id).maybeSingle();
  if (role?.role !== 'admin') return reply({ error: 'Administrator access required.' }, 403);

  let businessId: string;
  try { businessId = (await request.json()).businessId; } catch { return reply({ error: 'Invalid request body.' }, 400); }
  if (!businessId) return reply({ error: 'Missing business id.' }, 400);

  const { data: business, error } = await client.from('businesses')
    .select('name,status,owner:profiles!businesses_owner_id_fkey(email,first_name,last_name)')
    .eq('id', businessId).maybeSingle();
  if (error || !business || business.status !== 'approved') return reply({ error: 'Approved business not found.' }, 404);
  const owner = Array.isArray(business.owner) ? business.owner[0] : business.owner;
  if (!owner?.email) return reply({ error: 'Business contact email is missing.' }, 422);

  const name = [owner.first_name, owner.last_name].filter(Boolean).join(' ') || 'Bonjour';
  const result = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [owner.email],
      subject: 'Votre compte professionnel OVR est validé',
      text: `${name},\n\nLe compte professionnel de ${business.name} a été validé par OVR. Vous pouvez maintenant accéder aux demandes événementielles et aux pré-réservations dans votre espace professionnel.\n\nL’équipe OVR`,
    }),
  });
  if (!result.ok) return reply({ error: 'Email provider rejected the message.' }, 502);
  return reply({ sent: true }, 200);

  function reply(body: unknown, status: number) {
    return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
