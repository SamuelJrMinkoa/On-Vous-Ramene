import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const originAllowlist = new Set(['https://onvousramene.com', 'https://www.onvousramene.com', 'http://localhost:8888', 'http://127.0.0.1:8888']);
const cors = (request: Request) => {
  const origin = request.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': originAllowlist.has(origin) ? origin : 'https://onvousramene.com',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-ovr-booking-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
};
const json = (request: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(request), 'Content-Type': 'application/json' } });
const safeEqual = (a: string, b: string) => { let diff = a.length ^ b.length; const size = Math.max(a.length, b.length); for (let i = 0; i < size; i += 1) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0); return diff === 0; };
const esc = (value: unknown) => String(value ?? 'Non renseigné').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const formatDate = (value: string) => new Date(value).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
const amount = (cents: number | null) => cents == null ? 'Tarif à confirmer par OVR' : `${(cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €`;
const baseUrl = 'https://onvousramene.com';
const logoUrl = `${baseUrl}/assets/logo-ovr-transparent.png`;
const serviceLabel = (service: string) => service === 'personal_return' ? 'Retour avec le véhicule du client' : 'Conduite du véhicule sans passager';
const genderLabel = (value: string) => ({ man: 'Homme', woman: 'Femme', no_preference: 'Sans préférence' }[value] || value || 'Sans préférence');

function shell(title: string, body: string) {
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f2eff8;font-family:Arial,sans-serif;color:#21143b"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2eff8;padding:24px 10px"><tr><td align="center"><table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background:#fff;border-radius:18px;overflow:hidden"><tr><td style="padding:24px;text-align:center;background:#351078"><img src="${logoUrl}" width="150" alt="OVR — On Vous Ramène" style="display:block;width:150px;max-width:100%;height:auto;margin:auto"></td></tr><tr><td style="padding:28px 30px"><h1 style="margin:0 0 18px;font-size:24px;color:#351078">${esc(title)}</h1>${body}<p style="margin:28px 0 0;color:#6b6376">À très bientôt,<br><strong>L’équipe OVR</strong></p></td></tr><tr><td style="height:6px;background:linear-gradient(90deg,#7028e8,#35e7f2)"></td></tr></table></td></tr></table></body></html>`;
}
function detailRows(booking: Record<string, any>) {
  const vehicle = booking.vehicle_snapshot || {};
  const statusLabels: Record<string, string> = { pending_validation: 'En attente de validation', under_review: 'En cours d’étude', accepted: 'Acceptée', refused: 'Refusée', in_progress: 'En cours', completed: 'Terminée', cancelled: 'Annulée' };
  const details: [string, unknown][] = [
    ['Numéro de réservation', booking.reservation_number],
    ['Client', [booking.customer_first_name, booking.customer_last_name].filter(Boolean).join(' ') || 'Non renseigné'],
    ['Téléphone', booking.customer_phone], ['E-mail', booking.customer_email],
    ['Date et heure souhaitées', formatDate(booking.pickup_at)], ['ADRESSE DE PRISE EN CHARGE', booking.origin_label], ['ADRESSE DE DESTINATION', booking.destination_label],
    ['Distance', `${(booking.distance_meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`],
    ['Durée estimée', `${Math.ceil(booking.duration_seconds / 60)} min`], ['Tarif estimé', amount(booking.estimated_price_cents)],
    ['Moyen de paiement', booking.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : booking.payment_method === 'cash_on_site' ? 'Espèces sur place' : 'Non renseigné'],
    ['Statut du paiement', booking.payment_status === 'paid_card_on_site' ? 'Réglé par carte bancaire' : booking.payment_status === 'paid_cash_on_site' ? 'Réglé en espèces' : booking.payment_status === 'partially_paid' ? 'Paiement partiel' : 'À régler sur place'],
    ['Service', serviceLabel(booking.service_type)],
    ['Véhicule', [vehicle.make, vehicle.model, vehicle.year, vehicle.color].filter(Boolean).join(' · ') || vehicle.label || 'Non renseigné'],
    ['Immatriculation', vehicle.registration || 'Non renseignée'],
    ['Boîte de vitesses', vehicle.transmission === 'manual' ? 'Manuelle' : vehicle.transmission === 'automatic' ? 'Automatique' : 'Non renseignée'],
    ['Préférence de voiturier', genderLabel(booking.preferred_valet)],
    ['Transport vélo/trottinette pliable autorisé', booking.allow_foldable_transport ? 'Oui' : 'Non'],
    ['Informations complémentaires', booking.additional_info || 'Aucune'],
    ['Statut', statusLabels[booking.status] || booking.status],
  ];
  return details.map(([label, value]) => `<tr><td style="padding:9px 10px;border-bottom:1px solid #eee8f5;color:#685d78;font-size:13px;width:42%">${esc(label)}</td><td style="padding:9px 10px;border-bottom:1px solid #eee8f5;font-size:13px;font-weight:600">${esc(value)}</td></tr>`).join('');
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request) });
  if (request.method !== 'POST') return json(request, { error: 'Méthode non autorisée.' }, 405);
  const url = Deno.env.get('SUPABASE_URL');
  const publishable = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const resendKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_FROM_EMAIL');
  if (!url || !publishable || !serviceRole || !resendKey || !from) return json(request, { error: 'Le service de notification des réservations n’est pas complètement configuré.' }, 503);
  const adminClient = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
  const webhookExpected = Deno.env.get('OVR_BOOKING_WEBHOOK_SECRET') || '';
  const webhookProvided = request.headers.get('x-ovr-booking-secret') || '';
  const systemWebhook = Boolean(webhookExpected && webhookProvided && safeEqual(webhookExpected, webhookProvided));
  const authorization = request.headers.get('Authorization');
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json(request, { error: 'Requete invalide.' }, 400); }
  const bookingId = String(body.bookingId || '');
  const requestedOutboxId = String(body.outboxId || '');
  if (!bookingId) return json(request, { error: 'Numero de reservation manquant.' }, 400);
  if (!systemWebhook && !authorization) return json(request, { error: 'Connexion requise.' }, 401);
  if (systemWebhook && !requestedOutboxId) return json(request, { error: 'Outbox identifier required.' }, 400);

  let userClient: ReturnType<typeof createClient> | null = null;
  let authUserId = '';
  let role: { role?: string } | null = null;
  if (!systemWebhook) {
    userClient = createClient(url, publishable, { global: { headers: { Authorization: authorization! } }, auth: { persistSession: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json(request, { error: 'Session expiree. Reconnectez-vous.' }, 401);
    authUserId = authData.user.id;
    const { data: roleData } = await userClient.from('user_roles').select('role').eq('user_id', authUserId).maybeSingle();
    role = roleData;
  }
  // Signed database webhooks carry their immutable row snapshots. This avoids
  // querying the booking before its inserting transaction becomes visible.
  let booking: Record<string, any> | null = systemWebhook && body.booking && typeof body.booking === 'object'
    ? body.booking as Record<string, any>
    : null;
  let outbox: Record<string, any> | null = systemWebhook && body.outbox && typeof body.outbox === 'object'
    ? body.outbox as Record<string, any>
    : null;
  if (systemWebhook && (!booking || String(booking.id) !== bookingId || !outbox || String(outbox.id) !== requestedOutboxId || String(outbox.booking_id) !== bookingId)) {
    return json(request, { error: 'Données de notification invalides.' }, 400);
  }
  if (!systemWebhook) {
    const { data: userBooking, error: bookingError } = await userClient!.from('customer_bookings').select('*').eq('id', bookingId).maybeSingle();
    if (bookingError || !userBooking) return json(request, { error: 'Réservation introuvable ou accès refusé.' }, 404);
    booking = userBooking;
    const { data: outboxRows, error: outboxError } = await adminClient.from('customer_booking_email_outbox').select('*').eq('booking_id', bookingId).order('created_at', { ascending: false }).limit(10);
    if (outboxError) return json(request, { error: 'La notification n’a pas pu être préparée.' }, 500);
    outbox = requestedOutboxId ? outboxRows.find((row) => row.id === requestedOutboxId) || null : outboxRows.find((row) => row.event_type === 'booking_created') || null;
  }
  if (!outbox) return json(request, { error: 'Notification introuvable.' }, 404);
  if (!booking) return json(request, { error: 'Réservation introuvable.' }, 404);
  const isOwner = Boolean(authUserId && booking.user_id === authUserId);
  const isAdmin = role?.role === 'admin';
  if (systemWebhook && !['booking_created', 'status_changed'].includes(outbox.event_type)) return json(request, { error: 'System action not allowed.' }, 403);
  if (!systemWebhook && ((outbox.event_type === 'booking_created' && !isOwner && !isAdmin) || (outbox.event_type === 'status_changed' && !isAdmin))) return json(request, { error: 'Acc\u00e8s refus\u00e9.' }, 403);
  if (outbox.delivery_status === 'sent') return json(request, { sent: true, duplicate: true });
  let pushStatus = 'not_applicable';
  let bookingAdminEmailEnabled = true;
  if (outbox.event_type === 'booking_created') {
    const { data: preference } = await adminClient.from('admin_notification_preferences').select('email_enabled,push_enabled').eq('notification_key', 'customer_booking').maybeSingle();
    bookingAdminEmailEnabled = preference?.email_enabled !== false;
    pushStatus = preference?.push_enabled === false ? 'disabled' : 'not_configured';
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY'); const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
    if (preference?.push_enabled !== false && vapidPublic && vapidPrivate) {
      try {
        webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'mailto:contact@onvousramene.fr', vapidPublic, vapidPrivate);
        const { data: adminRows, error: adminRowsError } = await adminClient.from('user_roles').select('user_id').eq('role', 'admin');
        if (adminRowsError) throw adminRowsError;
        const adminIds = (adminRows || []).map((item) => item.user_id).filter(Boolean);
        const { data: subscriptions, error: subscriptionsError } = adminIds.length ? await adminClient.from('web_push_subscriptions').select('subscription').in('user_id', adminIds).is('disabled_at', null) : { data: [], error: null };
        if (subscriptionsError) throw subscriptionsError;
        const outcomes = await Promise.allSettled((subscriptions || []).map((subscriptionRow) => webpush.sendNotification(subscriptionRow.subscription, JSON.stringify({ title: 'Nouvelle réservation myOVR', body: `${booking.reservation_number} · ${booking.customer_first_name || 'Nouveau client'} · ${booking.origin_label}`, url: `/administration.html?booking_id=${booking.id}`, tag: `ovr-customer-booking-${booking.id}` }))));
        pushStatus = outcomes.length === 0 ? 'no_subscribers' : outcomes.some((outcome) => outcome.status === 'fulfilled') ? 'sent' : 'failed';
      } catch (error) { console.error('My OVR booking push delivery failed', error?.name || 'push_error'); pushStatus = 'failed'; }
    }
    if (!bookingAdminEmailEnabled) {
      await adminClient.from('customer_booking_email_outbox').update({ delivery_status: 'failed', attempt_count: Number(outbox.attempt_count || 0) + 1, last_error: 'Notification e-mail OVR désactivée par l’administrateur' }).eq('id', outbox.id);
      return json(request, { sent: false, skipped: true, reason: 'email_disabled', pushStatus });
    }
  }

  if (booking.vehicle_id && !booking.vehicle_snapshot?.registration) {
    const { data: vehicle, error: vehicleError } = await adminClient.from('customer_vehicles')
      .select('registration').eq('id', booking.vehicle_id).eq('user_id', booking.user_id).maybeSingle();
    if (vehicleError) return json(request, { error: 'Les informations du véhicule n’ont pas pu être lues.' }, 500);
    booking.vehicle_snapshot = { ...(booking.vehicle_snapshot || {}), registration: vehicle?.registration || '' };
  }

  const { data: historyEvent } = await adminClient.from('customer_booking_status_history').select('status,reason,created_at').eq('id', outbox.event_id).maybeSingle();
  const bodyRows = detailRows({ ...booking, status: historyEvent?.status || booking.status });
  let smsStatus = 'not_applicable';
  if (outbox.event_type === 'status_changed' && historyEvent?.status === 'accepted') {
    const { data: preferences } = await adminClient.from('customer_preferences').select('notification_preferences').eq('user_id', booking.user_id).maybeSingle();
    if (preferences?.notification_preferences?.booking_sms === true) {
      const sid = Deno.env.get('TWILIO_ACCOUNT_SID'); const authToken = Deno.env.get('TWILIO_AUTH_TOKEN'); const fromNumber = Deno.env.get('TWILIO_FROM_NUMBER');
      const phone = String(booking.customer_phone || '').trim();
      if (!sid || !authToken || !fromNumber) {
        smsStatus = 'not_configured';
        await adminClient.from('customer_booking_sms_outbox').upsert({ event_id: outbox.event_id, booking_id: booking.id, delivery_status: 'not_configured', last_error: 'SMS provider credentials are not configured' }, { onConflict: 'event_id' });
      } else if (!/^\+[1-9]\d{7,14}$/.test(phone) || !/^\+[1-9]\d{7,14}$/.test(fromNumber)) {
        smsStatus = 'failed';
        await adminClient.from('customer_booking_sms_outbox').upsert({ event_id: outbox.event_id, booking_id: booking.id, delivery_status: 'failed', last_error: 'Phone number is not in E.164 format' }, { onConflict: 'event_id' });
      } else {
        const { data: previous } = await adminClient.from('customer_booking_sms_outbox').select('delivery_status,provider_message_id').eq('event_id', outbox.event_id).maybeSingle();
        if (previous?.delivery_status === 'sent') smsStatus = 'sent';
        else if (previous?.delivery_status === 'pending') smsStatus = 'pending';
        else {
          const { error: reserveError } = await adminClient.from('customer_booking_sms_outbox').upsert({ event_id: outbox.event_id, booking_id: booking.id, delivery_status: 'pending', last_error: '' }, { onConflict: 'event_id' });
          if (reserveError) { console.error('OVR booking SMS reservation failed', reserveError.code || 'database'); smsStatus = 'failed'; }
          else {
            const date = formatDate(booking.pickup_at);
            const smsText = `OVR : votre réservation ${booking.reservation_number} est acceptée. Préparez-vous pour le ${date}. Détails dans votre espace myOVR.`;
            const form = new URLSearchParams({ To: phone, From: fromNumber, Body: smsText });
            try {
              const sms = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${btoa(`${sid}:${authToken}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(12000) });
              const result = await sms.json().catch(() => ({}));
              if (!sms.ok) throw new Error(`Twilio ${sms.status}`);
              await adminClient.from('customer_booking_sms_outbox').update({ delivery_status: 'sent', provider_message_id: result.sid || null, last_error: '', sent_at: new Date().toISOString() }).eq('event_id', outbox.event_id);
              smsStatus = 'sent';
            } catch (error) {
              console.error('OVR booking SMS send failed', error?.message || 'provider_error');
              await adminClient.from('customer_booking_sms_outbox').update({ delivery_status: 'failed', last_error: 'SMS provider delivery failed' }).eq('event_id', outbox.event_id);
              smsStatus = 'failed';
            }
          }
        }
      }
    } else smsStatus = 'not_requested_by_customer';
  }
  let to: string[]; let subject: string; let html: string; let text: string;
  if (outbox.event_type === 'booking_created') {
    to = ['contact@onvousramene.fr'];
    subject = `Nouvelle demande de réservation OVR – ${booking.reservation_number}`;
    const actions = [
      ['accepted', 'ACCEPTER', '#16834b'], ['under_review', 'ÉTUDIER LA DEMANDE', '#d98212'], ['refused', 'REFUSER', '#bf3445'],
    ].map(([action, label, color]) => `<a href="${baseUrl}/administration.html?booking_id=${encodeURIComponent(booking.id)}&booking_action=${action}" style="display:inline-block;margin:6px 5px;padding:12px 15px;border-radius:9px;background:${color};color:#fff;text-decoration:none;font-size:12px;font-weight:bold">${label}</a>`).join('');
    const intro = `<p>Une nouvelle demande a été transmise depuis My OVR. Connectez-vous à l’administration pour confirmer toute action.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${bodyRows}</table><div style="margin:24px 0;text-align:center">${actions}</div><p style="font-size:12px;color:#786e84">Les liens ouvrent l’interface d’administration. Aucune action n’est appliquée avant connexion et confirmation explicite.</p>`;
    html = shell('Nouvelle demande de réservation', intro);
    text = `Nouvelle demande ${booking.reservation_number}\n${booking.customer_first_name} ${booking.customer_last_name}\n${booking.customer_email} · ${booking.customer_phone}\nDépart : ${booking.origin_label}\nDestination : ${booking.destination_label}\n${formatDate(booking.pickup_at)} · ${amount(booking.estimated_price_cents)}\nPaiement : ${booking.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : booking.payment_method === 'cash_on_site' ? 'Espèces sur place' : 'Non renseigné'}\n\nTraiter dans l’interface sécurisée : ${baseUrl}/administration.html?booking_id=${booking.id}`;
  } else {
    if (!booking.customer_email) return json(request, { error: 'Adresse e-mail du client absente.' }, 422);
    to = [booking.customer_email];
    const status = historyEvent?.status || booking.status;
    const greeting = booking.customer_first_name ? `Bonjour ${esc(booking.customer_first_name)},` : 'Bonjour,';
    const message = status === 'accepted'
      ? 'Bonne nouvelle ! Votre demande de réservation OVR a été acceptée. Votre voiturier vous retrouvera à l’adresse et à l’heure convenues.'
      : status === 'under_review'
        ? 'Notre équipe étudie actuellement votre demande. Nous vous tiendrons informé de la suite.'
        : status === 'refused'
          ? `Nous ne pouvons malheureusement pas donner suite à votre demande.${historyEvent?.reason ? `<br><strong>Motif :</strong> ${esc(historyEvent.reason)}` : ''}`
          : `Le statut de votre demande est désormais : ${esc(status)}.`;
    subject = status === 'accepted' ? 'Votre réservation OVR est confirmée !' : status === 'refused' ? 'Mise à jour de votre demande OVR' : 'Votre demande OVR est en cours d’étude';
    const customerBody = `<p>${greeting}</p><p>${message}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${bodyRows}</table><p style="margin:24px 0;text-align:center"><a href="${baseUrl}/espace-personnel.html#view=bookings" style="display:inline-block;padding:14px 20px;border-radius:10px;background:linear-gradient(100deg,#7028e8,#35cfe1);color:#fff;text-decoration:none;font-weight:bold">Consulter ma réservation</a></p>`;
    html = shell(subject, customerBody);
    text = `${booking.customer_first_name ? `Bonjour ${booking.customer_first_name},\n\n` : 'Bonjour,\n\n'}${status === 'accepted' ? 'Bonne nouvelle ! Votre demande de réservation OVR a été acceptée. Votre voiturier vous retrouvera à l’adresse et à l’heure convenues.' : status === 'refused' ? `Nous ne pouvons malheureusement pas donner suite à votre demande. Motif : ${historyEvent?.reason || booking.decline_reason}` : 'Notre équipe étudie actuellement votre demande.'}\n\nRéservation ${booking.reservation_number}\n${booking.origin_label} → ${booking.destination_label}\n${formatDate(booking.pickup_at)} · ${amount(booking.estimated_price_cents)}\nMoyen de paiement : ${booking.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : booking.payment_method === 'cash_on_site' ? 'Espèces sur place' : 'Non renseigné'}\nRèglement à l’arrivée du voiturier.\n\nConsulter ma réservation : ${baseUrl}/espace-personnel.html#view=bookings\n\nL’équipe OVR`;
  }

  let delivery: Response | null = null;
  let attemptsMade = 0;
  let networkFailure = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    attemptsMade = attempt;
    try {
      delivery = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `ovr-booking-${outbox.id}` },
        body: JSON.stringify({ from, to, subject, html, text }), signal: AbortSignal.timeout(15000),
      });
      networkFailure = false;
      if (delivery.ok || ![408, 429, 500, 502, 503, 504].includes(delivery.status) || attempt === 3) break;
    } catch {
      networkFailure = true;
      if (attempt === 3) break;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 600));
  }
  const providerResult = delivery?.ok ? await delivery.json().catch(() => ({})) : {};
  if (!delivery?.ok) {
    const status = delivery?.status || 0;
    await adminClient.from('customer_booking_email_outbox').update({ delivery_status: 'failed', attempt_count: outbox.attempt_count + attemptsMade, last_error: networkFailure ? 'Resend network failure after retries' : `Resend ${status}` }).eq('id', outbox.id);
    console.error('OVR reservation email failed after retries', status || 'network');
    return json(request, { error: 'La r\u00e9servation est conserv\u00e9e, mais Resend n\u2019a pas confirm\u00e9 l\u2019envoi apr\u00e8s plusieurs tentatives.' }, 502);
  }
  await adminClient.from('customer_booking_email_outbox').update({ delivery_status: 'sent', resend_email_id: providerResult.id || null, attempt_count: outbox.attempt_count + attemptsMade, last_error: '', sent_at: new Date().toISOString() }).eq('id', outbox.id);
  return json(request, { sent: true, recipientType: outbox.event_type === 'booking_created' ? 'ovr' : 'customer', pushStatus, smsStatus });
});
