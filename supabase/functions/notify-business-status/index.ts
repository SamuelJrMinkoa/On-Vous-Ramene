import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char] || char));

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return reply('ok', 200);
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);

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
  const { data: role, error: roleError } = await client.from('user_roles').select('role').eq('user_id', userData.user.id).maybeSingle();
  if (roleError || role?.role !== 'admin') return reply({ error: 'Administrator access required.' }, 403);

  let input: { businessId?: string; action?: string; reason?: string };
  try { input = await request.json(); } catch { return reply({ error: 'Invalid request body.' }, 400); }
  const businessId = String(input.businessId || '');
  let action = String(input.action || '');
  const reason = String(input.reason || '').trim().slice(0, 1200);
  const allowedActions = ['pending', 'approved', 'rejected', 'suspended', 'needs_information'];
  if (!businessId || (action && !allowedActions.includes(action))) return reply({ error: 'Invalid business review action.' }, 400);

  const { data: business, error } = await client.from('businesses')
    .select('name,status,owner:profiles!businesses_owner_id_fkey(email,first_name,last_name)')
    .eq('id', businessId).maybeSingle();
  if (error || !business) return reply({ error: 'Business not found.' }, 404);
  // Keep the earlier approval-only client compatible during a staggered deploy.
  if (!action) action = String(business.status || '');
  if (!allowedActions.includes(action)) return reply({ error: 'Invalid business review action.' }, 400);
  if (['rejected', 'suspended', 'needs_information'].includes(action) && reason.length < 3) return reply({ error: 'A reason is required.' }, 422);
  const expectedStatus = action === 'needs_information' ? 'pending' : action;
  if (business.status !== expectedStatus) return reply({ error: 'Business status changed. Refresh the admin page before retrying.' }, 409);
  const owner = Array.isArray(business.owner) ? business.owner[0] : business.owner;
  if (!owner?.email) return reply({ error: 'Business contact email is missing.' }, 422);

  const firstName = String(owner.first_name || '').trim();
  const greeting = firstName ? `Bonjour ${firstName},` : 'Bonjour,';
  const messages: Record<string, { subject: string; lead: string; detail: string }> = {
    approved: {
      subject: 'Votre compte professionnel OVR Club est validé',
      lead: `Le compte professionnel de ${business.name} a été validé par OVR.`,
      detail: 'Vous pouvez maintenant accéder aux fonctionnalités professionnelles disponibles dans votre espace OVR Club.',
    },
    rejected: {
      subject: 'Mise à jour de votre dossier OVR Club',
      lead: `La demande de validation du compte professionnel de ${business.name} n’a pas été acceptée.`,
      detail: `Motif communiqué par OVR : ${reason}`,
    },
    suspended: {
      subject: 'Information concernant votre compte OVR Club',
      lead: `L’accès professionnel de ${business.name} est suspendu.`,
      detail: `Motif communiqué par OVR : ${reason}`,
    },
    needs_information: {
      subject: 'Informations complémentaires requises — OVR Club',
      lead: `OVR étudie le dossier de ${business.name} et a besoin d’informations complémentaires.`,
      detail: `Éléments demandés : ${reason}`,
    },
    pending: {
      subject: 'Mise à jour de votre dossier OVR Club',
      lead: `Le dossier de ${business.name} est de nouveau en attente de validation par OVR.`,
      detail: 'Vous recevrez une notification lorsque son statut évoluera.',
    },
  };
  const content = messages[action];
  const detail = escapeHtml(content.detail);
  const safeLead = escapeHtml(content.lead);
  const safeGreeting = escapeHtml(greeting);
  const portalUrl = 'https://onvousramene.com/espace-club.html';
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#101010;color:#f7f5ef;font-family:Arial,sans-serif"><div style="max-width:620px;margin:32px auto;padding:32px;border:1px solid #b9943c;border-radius:18px;background:#171615"><img src="https://onvousramene.com/assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club" style="display:block;width:190px;height:auto;margin:0 auto 28px"><p style="color:#e2bf63;font-weight:bold">OVR CLUB · DOSSIER PROFESSIONNEL</p><p>${safeGreeting}</p><h1 style="color:#f0d477;font-size:25px">${safeLead}</h1><p style="line-height:1.6">${detail}</p><p style="text-align:center;margin:30px 0"><a href="${portalUrl}" style="display:inline-block;padding:14px 22px;border-radius:28px;background:#e2bf63;color:#17130a;text-decoration:none;font-weight:bold">Ouvrir OVR Club</a></p><p style="color:#d5d0c4">L’équipe OVR Club – On Vous Ramène</p></div></body></html>`;
  const result = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [owner.email],
      subject: content.subject,
      html,
      text: `${greeting}\n\n${content.lead}\n\n${content.detail}\n\nOVR Club : ${portalUrl}\n\nL’équipe OVR Club – On Vous Ramène`,
    }),
  });
  if (!result.ok) {
    const responseText = await result.text();
    console.error('[notify-business-status] Resend rejected message', result.status, responseText.slice(0, 1000));
    return reply({ emailSent: false }, 502);
  }
  const responseData = await result.json().catch(() => ({}));
  return reply({ emailSent: true, emailId: responseData.id || null }, 200);

  function reply(body: unknown, status: number) {
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
