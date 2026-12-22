import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const text = (value: unknown, fallback = 'Non renseigné') => typeof value === 'string' && value.trim() ? value.trim() : fallback;
const escapeHtml = (value: unknown) => text(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const safeEqual = (left: string, right: string) => {
  const a = new TextEncoder().encode(left); const b = new TextEncoder().encode(right);
  if (a.length !== b.length) return false;
  let mismatch = 0; for (let index = 0; index < a.length; index += 1) mismatch |= a[index] ^ b[index];
  return mismatch === 0;
};
const labels: Record<string, string> = {
  customer_drive: 'Raccompagnement des clients avec leur véhicule', employee_drive: 'Raccompagnement des collaborateurs avec leur véhicule',
  vehicle_move: 'Déplacement de véhicules sans passager', shuttle: 'Navettes d’entreprise', van: 'Transport de personnes en van',
  valet_staff: 'Mise à disposition de voituriers', key_vestiaire: 'Vestiaire de clés sécurisé', custom: 'Besoin personnalisé',
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (request.method !== 'POST') return json({ error: 'Méthode non autorisée.' }, 405);
  const expected = Deno.env.get('OVR_BOOKING_WEBHOOK_SECRET') || '';
  const supplied = request.headers.get('x-ovr-booking-secret') || '';
  if (!expected || !safeEqual(expected, supplied)) return json({ error: 'Non autorisé.' }, 401);
  let body: Record<string, any>;
  try { body = await request.json(); } catch { return json({ error: 'Requête invalide.' }, 400); }
  const item = body.request && typeof body.request === 'object' ? body.request : null;
  const business = body.business && typeof body.business === 'object' ? body.business : {};
  const outbox = body.outbox && typeof body.outbox === 'object' ? body.outbox : null;
  if (!item?.id || !item.contact_email || !outbox?.id || outbox.request_id !== item.id) return json({ error: 'Données de demande incomplètes.' }, 400);
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_FROM_EMAIL');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!resendKey || !from || !supabaseUrl || !serviceRole) return json({ error: 'Service de notification indisponible.' }, 503);

  let emailEnabled = true; let pushEnabled = true;
  const preferencesResponse = await fetch(`${supabaseUrl}/rest/v1/admin_notification_preferences?notification_key=eq.professional_service_request&select=email_enabled,push_enabled`, { headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` }, signal: AbortSignal.timeout(8000) });
  if (preferencesResponse.ok) { const preferences = await preferencesResponse.json().catch(() => []); if (preferences[0]) { emailEnabled = preferences[0].email_enabled !== false; pushEnabled = preferences[0].push_enabled !== false; } }
  const adminClient = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } });
  let pushStatus = pushEnabled ? 'not_configured' : 'disabled';
  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY'); const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
  if (pushEnabled && vapidPublic && vapidPrivate) {
    try {
      webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'mailto:contact@onvousramene.fr', vapidPublic, vapidPrivate);
      const { data: adminRows, error: adminsError } = await adminClient.from('user_roles').select('user_id').eq('role', 'admin');
      if (adminsError) throw adminsError;
      const adminIds = (adminRows || []).map((admin) => admin.user_id).filter(Boolean);
      const { data: subscriptions, error: subscriptionError } = adminIds.length ? await adminClient.from('web_push_subscriptions').select('subscription').in('user_id', adminIds).is('disabled_at', null) : { data: [], error: null };
      if (subscriptionError) throw subscriptionError;
      const results = await Promise.allSettled((subscriptions || []).map((subscriptionRow) => webpush.sendNotification(subscriptionRow.subscription, JSON.stringify({ title: 'Nouvelle demande OVR Club', body: `${text(business.legal_name || business.name)} · ${text(item.event_name, 'Nouvelle prestation')}`, url: '/administration.html', tag: `ovr-club-request-${item.id}` }))));
      pushStatus = results.length === 0 ? 'no_subscribers' : results.some((result) => result.status === 'fulfilled') ? 'sent' : 'failed';
    } catch (error) { console.error('OVR Club request push delivery failed', error?.name || 'push_error'); pushStatus = 'failed'; }
  }
  if (!emailEnabled) {
    await adminClient.from('ovrclub_service_request_email_outbox').update({ delivery_status: 'failed', attempt_count: Number(outbox.attempt_count || 0) + 1, last_error: 'Notification e-mail désactivée par l’administrateur' }).eq('id', outbox.id);
    return json({ sent: false, skipped: true, reason: 'email_disabled', pushStatus });
  }

  const services = (Array.isArray(item.service_codes) ? item.service_codes : []).map((code: string) => labels[code] || code).join(', ') || 'Non renseignées';
  const rows: [string, unknown][] = [
    ['Entreprise', business.legal_name || business.name], ['SIRET', business.siret], ['Contact', item.contact_name], ['E-mail de contact', item.contact_email],
    ['Téléphone', item.contact_phone], ['Type de demande', item.request_type], ['Événement', item.event_name], ['Type d’événement', item.event_type],
    ['Date', item.event_date], ['Horaires', `${text(item.start_time)}${item.end_time ? ` – ${item.end_time}` : ''}`], ['Lieu', item.venue],
    ['Participants', item.participant_count], ['Clients potentiels', item.potential_clients], ['Voituriers demandés', item.requested_driver_count],
    ['Prestations', services], ['Modèle de prise en charge', item.funding_model], ['Prévision de courses', JSON.stringify(item.ride_counts || {})], ['Informations complémentaires', item.additional_info],
  ];
  const htmlRows = rows.map(([label, value]) => `<tr><td style="padding:9px;border-bottom:1px solid #e8dfc7;color:#665a3e">${escapeHtml(label)}</td><td style="padding:9px;border-bottom:1px solid #e8dfc7;font-weight:600">${escapeHtml(value)}</td></tr>`).join('');
  const plain = rows.map(([label, value]) => `${label} : ${text(value)}`).join('\n');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `ovr-club-service-${outbox.id}` },
    body: JSON.stringify({
      from, to: ['contact@onvousramene.fr'], subject: `Nouvelle demande de prestation OVR Club — ${text(item.event_name)}`,
      text: `Une nouvelle demande de prestation OVR Club a été déposée.\n\n${plain}\n\nConsulter OVR Admin : https://admin.onvousramene.com/administration.html`,
      html: `<!doctype html><html lang="fr"><meta charset="utf-8"><body style="margin:0;background:#f4f1e8;font-family:Arial,sans-serif;color:#211d14"><main style="max-width:680px;margin:24px auto;background:#fff;border:1px solid #ddc987;border-radius:16px;overflow:hidden"><header style="padding:22px;text-align:center;background:#10100f"><img src="https://onvousramene.com/assets/ovrclub_logo_entreprise-dark.png" width="170" alt="OVR Club"></header><section style="padding:26px"><p style="color:#9a7824;font-weight:700;letter-spacing:.08em">OVR CLUB · NOUVELLE DEMANDE</p><h1 style="color:#211d14;font-size:24px">Demande de prestation reçue</h1><p>Une entreprise vient de transmettre une demande de prestation depuis son espace professionnel.</p><table role="presentation" style="width:100%;border-collapse:collapse">${htmlRows}</table><p style="margin:24px 0"><a href="https://admin.onvousramene.com/administration.html" style="padding:13px 18px;background:#c9a847;border-radius:8px;color:#17140b;text-decoration:none;font-weight:bold">Ouvrir OVR Admin</a></p><p style="color:#6b665b">L’équipe OVR Club – On Vous Ramène</p></section></main></body></html>`,
    }), signal: AbortSignal.timeout(15000),
  }).catch((error) => { console.error('Resend request failed', error?.name || 'network'); return null; });
  if (!response?.ok) {
    await createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } }).from('ovrclub_service_request_email_outbox')
      .update({ delivery_status: 'failed', attempt_count: Number(outbox.attempt_count || 0) + 1, last_error: response ? `Resend ${response.status}` : 'Resend network failure' }).eq('id', outbox.id);
    return json({ error: 'L’envoi de la notification a échoué.' }, 502);
  }
  const result = await response.json().catch(() => ({}));
  const { error: updateError } = await adminClient.from('ovrclub_service_request_email_outbox')
    .update({ delivery_status: 'sent', resend_email_id: result.id || null, attempt_count: Number(outbox.attempt_count || 0) + 1, last_error: '', sent_at: new Date().toISOString() }).eq('id', outbox.id);
  if (updateError) console.error('OVR Club notification status update failed', updateError.code || 'database');
  return json({ sent: true, pushStatus });
});
