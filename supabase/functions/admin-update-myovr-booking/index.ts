import { createClient } from 'npm:@supabase/supabase-js@2';

const allow = new Set(['https://onvousramene.com', 'https://www.onvousramene.com', 'http://localhost:8888', 'http://127.0.0.1:8888']);
const headers = (request: Request) => ({
  'Access-Control-Allow-Origin': allow.has(request.headers.get('Origin') || '') ? request.headers.get('Origin')! : 'https://onvousramene.com',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin',
});
const reply = (request: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers(request), 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(request) });
  if (request.method !== 'POST') return reply(request, { error: 'Méthode non autorisée.' }, 405);
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !key) return reply(request, { error: 'Configuration Supabase incomplète.' }, 503);
  const authorization = request.headers.get('Authorization');
  if (!authorization) return reply(request, { error: 'Connexion administrateur requise.' }, 401);
  const client = createClient(url, key, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const { data: authData, error: authError } = await client.auth.getUser();
  if (authError || !authData.user) return reply(request, { error: 'Session invalide ou expirée.' }, 401);
  const { data: role, error: roleError } = await client.from('user_roles').select('role').eq('user_id', authData.user.id).maybeSingle();
  if (roleError || role?.role !== 'admin') return reply(request, { error: 'Accès réservé à un administrateur OVR.' }, 403);
  let bookingId = ''; let status = ''; let reason = ''; let action = ''; let amountCents = 0; let paymentMethod = ''; let reference = '';
  try { const body = await request.json(); bookingId = String(body.bookingId || ''); status = String(body.status || ''); reason = String(body.reason || '').trim(); action=String(body.action||''); amountCents=Number(body.amountCents||0); paymentMethod=String(body.paymentMethod||''); reference=String(body.reference||'').trim(); }
  catch { return reply(request, { error: 'Requête invalide.' }, 400); }
  if (!bookingId) return reply(request, { error: 'Réservation introuvable.' }, 400);
  if (action === 'record_payment') {
    if (!Number.isInteger(amountCents) || amountCents <= 0 || !['card_on_site', 'cash_on_site'].includes(paymentMethod)) return reply(request, { error: 'Vérifiez le montant et le moyen de paiement.' }, 400);
    const { data, error } = await client.rpc('admin_record_customer_booking_payment', { p_booking_id: bookingId, p_amount_cents: amountCents, p_payment_method: paymentMethod, p_reference: reference });
    if (error) { console.error('OVR admin payment record rejected', error.code || 'payment_error'); return reply(request, { error: 'Le règlement n’a pas pu être enregistré. Vérifiez le solde restant.' }, error.code === '42501' ? 403 : 409); }
    return reply(request, data || {});
  }
  if (!['under_review', 'accepted', 'refused', 'in_progress', 'completed', 'cancelled'].includes(status)) return reply(request, { error: 'Action de réservation invalide.' }, 400);
  if (status === 'refused' && reason.length < 3) return reply(request, { error: 'Le motif du refus est obligatoire.' }, 400);

  const { data: result, error } = await client.rpc('admin_update_customer_booking', { p_booking_id: bookingId, p_new_status: status, p_reason: reason });
  if (error) {
    console.error('OVR admin booking update rejected', error.code || 'database_error');
    return reply(request, { error: error.message || 'La demande n’a pas pu être mise à jour.' }, error.code === '42501' ? 403 : 409);
  }
  if (!result?.changed) return reply(request, { changed: false, status: result?.status, message: 'Cette demande a déjà été traitée. Aucun nouvel e-mail n’a été envoyé.' }, 409);

  const dispatch = await fetch(`${url.replace(/\/$/, '')}/functions/v1/process-customer-booking-email`, {
    method: 'POST', headers: { Authorization: authorization, apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, outboxId: result.outbox_id }), signal: AbortSignal.timeout(20000),
  });
  const emailResult = await dispatch.json().catch(() => ({}));
  return reply(request, { changed: true, status: result.status, reservationNumber: result.reservation_number, outboxId: result.outbox_id, emailSent: dispatch.ok, emailError: dispatch.ok ? null : emailResult.error || 'Statut enregistré ; envoi e-mail à relancer.', smsStatus: emailResult.smsStatus || 'not_applicable' }, dispatch.ok ? 200 : 202);
});
