import { createClient } from 'npm:@supabase/supabase-js@2';
import { renderConfirmation,formatDriverRating,normalizeDriverPhone } from './template.mjs';
import { cancellationMail } from './cancellation.mjs';
import { receiptMail } from './receipt.mjs';
import { feedbackMail } from './feedback.mjs';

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
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media screen{@font-face{font-family:Poppins;src:url(https://onvousramene.com/assets/myovr-bienvenue-poppins-regular.woff);font-weight:400;font-display:swap}@font-face{font-family:Poppins;src:url(https://onvousramene.com/assets/myovr-bienvenue-poppins-bold.woff);font-weight:700;font-display:swap}}</style></head><body style="margin:0;background:#f2eff8;font-family:Poppins,Arial,sans-serif;color:#21143b"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2eff8;padding:24px 10px"><tr><td align="center"><table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background:#fff;border-radius:18px;overflow:hidden"><tr><td style="padding:24px;text-align:center;background:#351078"><img src="${logoUrl}" width="150" alt="OVR — On Vous Ramène" style="display:block;width:150px;max-width:100%;height:auto;margin:auto"></td></tr><tr><td style="padding:28px 30px"><h1 style="margin:0 0 18px;font-size:24px;color:#351078">${esc(title)}</h1>${body}<p style="margin:28px 0 0;color:#6b6376">À très bientôt,<br><strong>L’équipe OVR</strong></p></td></tr><tr><td style="height:6px;background:linear-gradient(90deg,#7028e8,#35e7f2)"></td></tr></table></td></tr></table></body></html>`;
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
    ['Moyen de paiement', booking.payment_method === 'card_online' ? 'Carte bancaire en ligne' : booking.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : booking.payment_method === 'cash_on_site' ? 'Espèces sur place' : 'Non renseigné'],
    ['Statut du paiement', booking.payment_status === 'paid_online' ? 'Déjà réglé en ligne' : booking.payment_status === 'refund_review' ? 'Remboursement à examiner' : booking.payment_status === 'refund_partial' ? 'Remboursement partiel' : booking.payment_status === 'refunded' ? 'Remboursé' : booking.payment_status === 'checkout_open' || booking.payment_status === 'pending_online' ? 'Paiement en ligne en cours' : booking.payment_status === 'paid_card_on_site' ? 'Réglé par carte bancaire' : booking.payment_status === 'paid_cash_on_site' ? 'Réglé en espèces' : booking.payment_status === 'partially_paid' ? 'Paiement partiel' : 'À régler sur place'],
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

const portraitPath = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/portrait\.jpg$/i;
const maximumPortraitBytes = 2 * 1024 * 1024;
const driverPortraitContentId = 'ovr-driver-portrait';
function imageBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index=0; index<bytes.length; index+=8192) binary += String.fromCharCode(...bytes.subarray(index,index+8192));
  return btoa(binary);
}
function confirmationMail(booking: Record<string,any>, driver: Record<string,any>) {
  const subject = 'Votre réservation est confirmée, voici votre chauffeur';
  const firstName=driver.first_name.trim();
  const customerFirstName=typeof booking.customer_first_name==='string'?booking.customer_first_name.trim():'';
  const pickupDate=new Intl.DateTimeFormat('fr-FR',{dateStyle:'full',timeZone:'Europe/Paris'}).format(new Date(booking.pickup_at));
  const pickupTime=new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Paris'}).format(new Date(booking.pickup_at));
  const licenseYears=Number.isInteger(driver.license_years)&&driver.license_years>=0&&driver.license_years<=99?driver.license_years:null;
  const driverPhone=normalizeDriverPhone(driver.driver_phone); // Service-role RPC returns only the assigned, active driver's profile contact.
  const html=renderConfirmation({reservationNumber:booking.reservation_number,customerFirstName,driverFirstName:firstName,driverPermitYears:licenseYears,driverRatingAverage:driver.rating_average,driverRatingCount:driver.rating_count,driverPhone,driverPortraitUrl:'cid:'+driverPortraitContentId,pickupAddress:booking.origin_label,pickupDate,pickupTime,logoUrl:baseUrl+'/assets/myovr_logo_grandpublic-white.png'});
  const rating=formatDriverRating(driver.rating_average,driver.rating_count);
  const experience=licenseYears===null?'':'Expérience de conduite : '+licenseYears+' an'+(licenseYears>1?'s':'')+'.\n';
  const text=`Bonjour${customerFirstName?' '+customerFirstName:''},\n\nNous avons trouvé votre chauffeur ! Votre réservation est confirmée.\nN° de réservation : ${booking.reservation_number}\n\n${firstName} s’occupera de votre course.\n${rating?rating+'\n':''}${experience}Son profil est vérifié par OVR et la sécurité au volant est une priorité pour ce chauffeur.\n\nVotre prise en charge : ${booking.origin_label}\n${pickupDate} · ${pickupTime}\nVotre chauffeur vous appellera peu avant votre prise en charge pour confirmer la course.\n${driverPhone?'Vous pouvez contacter '+firstName+' au '+driverPhone+' par SMS ou téléphone. Si les boutons ne s’ouvrent pas, recopiez ce numéro ou retrouvez votre chauffeur dans myOVR.\n':''}Vous constatez une erreur ? Vous pouvez contacter l’équipe OVR via WhatsApp : https://wa.me/message/AFZCT7KP6PD4C1\nVoir ma réservation : ${baseUrl}/espace-personnel#view=bookings\n\nÀ la fin de votre course, une navette de l’entreprise On Vous Ramène viendra récupérer ${firstName}.\n\nÀ très bientôt,\nL’équipe OVR`;
  return {subject,html,text};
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
  if (systemWebhook && !['booking_created', 'status_changed', 'booking_received', 'booking_feedback'].includes(outbox.event_type)) return json(request, { error: 'System action not allowed.' }, 403);
  if (!systemWebhook && ((outbox.event_type === 'booking_created' && !isOwner && !isAdmin) || (['status_changed','booking_received','booking_feedback'].includes(outbox.event_type) && !isAdmin))) return json(request, { error: 'Acc\u00e8s refus\u00e9.' }, 403);
  if (outbox.delivery_status === 'sent') return json(request, { sent: true, duplicate: true });

  if (outbox.delivery_status === 'skipped') return json(request, { sent:false, skipped:true, duplicate:true });

  const { data: historyEvent, error: historyError } = await adminClient.from('customer_booking_status_history')
    .select('status,reason,created_at').eq('id', outbox.event_id).eq('booking_id', booking.id).maybeSingle();
  // Feedback follows the estimated arrival, not a manual completion event.
  if (outbox.event_type === 'status_changed' && (historyEvent?.status === 'completed' || booking.status === 'completed' && (historyError || !historyEvent))) {
    if (historyError || !historyEvent) return json(request,{error:'Le type de notification n’a pas pu être vérifié. Réessayez.'},503);
    const { error: skipError } = await adminClient.from('customer_booking_email_outbox')
      .update({delivery_status:'skipped',last_error:''}).eq('id',outbox.id).eq('booking_id',booking.id)
      .in('delivery_status',['pending','failed']);
    if (skipError) return json(request,{error:'La notification n’a pas pu être vérifiée. Réessayez.'},503);
    return json(request,{sent:false,skipped:true});
  }
  let feedbackContext: Record<string,any> | null = null;
  if (outbox.event_type === 'booking_feedback') {
    const {data: context,error: contextError} = await adminClient.rpc('ovr_booking_feedback_context',{
      p_booking_id:booking.id,p_event_id:outbox.event_id,p_outbox_id:outbox.id,
    });
    if(contextError||!context) return json(request,{error:'La notification de fin de course n’a pas pu être vérifiée.'},503);
    if(context.delivery_status==='sent')return json(request,{sent:true,duplicate:true});
    if(context.delivery_status==='skipped')return json(request,{sent:false,skipped:true,duplicate:true});
    if(!context.eligible)return json(request,{sent:false,status:'not_eligible'},409);
    feedbackContext=context;
  }
  if (outbox.event_type === 'status_changed' && booking.status === 'under_review' && (historyError || !historyEvent)) {
    return json(request, { error:'Le type de notification n’a pas pu être vérifié. Réessayez.' }, 503);
  }
  if (outbox.event_type === 'status_changed' && historyEvent?.status === 'under_review') {
    const {data: receipt, error: receiptError} = await adminClient.from('customer_booking_email_outbox')
      .select('id').eq('booking_id',booking.id).eq('event_type','booking_received').limit(1).maybeSingle();
    if (receiptError) return json(request,{error:'La notification n’a pas pu être vérifiée. Réessayez.'},503);
    if (receipt) {
      const {error:skipError}=await adminClient.from('customer_booking_email_outbox')
        .update({delivery_status:'skipped',last_error:''}).eq('id',outbox.id).eq('booking_id',booking.id).in('delivery_status',['pending','failed']);
      if(skipError)return json(request,{error:'La notification n’a pas pu être vérifiée. Réessayez.'},503);
      return json(request,{sent:false,skipped:true});
    }

    // Read the live outbox so retrying the original immutable webhook cannot undo a skip.
    const { data: current, error: currentError } = await adminClient.from('customer_booking_email_outbox')
      .select('delivery_status').eq('id',outbox.id).eq('booking_id',booking.id).eq('event_id',outbox.event_id).maybeSingle();
    if (currentError || !current) return json(request,{error:'La notification n’a pas pu être vérifiée. Réessayez.'},503);
    if (current.delivery_status === 'sent') return json(request,{sent:true,duplicate:true});
    if (current.delivery_status === 'skipped') return json(request,{sent:false,skipped:true,duplicate:true});
    const { data: prefs, error: prefsError } = await adminClient.from('customer_preferences')
      .select('notification_preferences').eq('user_id',booking.user_id).maybeSingle();
    if (prefsError) return json(request,{error:'La préférence e-mail n’a pas pu être vérifiée. Réessayez.'},503);
    if (prefs?.notification_preferences?.booking_review_email === false) {
      const { error: skipError } = await adminClient.from('customer_booking_email_outbox')
        .update({delivery_status:'skipped',last_error:''}).eq('id',outbox.id).eq('booking_id',booking.id)
        .in('delivery_status',['pending','failed']);
      if (skipError) return json(request,{error:'La préférence e-mail n’a pas pu être appliquée. Réessayez.'},503);
      return json(request,{sent:false,skipped:true});
    }
  }

  if (booking.vehicle_id && !Object.prototype.hasOwnProperty.call(booking.vehicle_snapshot || {}, 'registration')) {
    const { data: vehicle, error: vehicleError } = await adminClient.from('customer_vehicles')
      .select('registration').eq('id', booking.vehicle_id).eq('user_id', booking.user_id).maybeSingle();
    if (vehicleError) console.error('OVR booking optional registration lookup failed', vehicleError.code || 'database');
    booking.vehicle_snapshot = { ...(booking.vehicle_snapshot || {}), registration: vehicle?.registration || '' };
  }

  const bodyRows = detailRows({ ...booking, status: historyEvent?.status || booking.status });
  let to: string[]; let subject: string; let html: string; let text: string;
  let attachments: { filename: string; content: string; content_type: string; content_id: string }[] | undefined;
  if (outbox.event_type === 'booking_created') {
    to = ['contact@onvousramene.fr'];
    subject = `Nouvelle demande de réservation OVR – ${booking.reservation_number}`;
    const actions = [
      ['accepted', 'ACCEPTER', '#16834b'], ['under_review', 'ÉTUDIER LA DEMANDE', '#d98212'], ['refused', 'REFUSER', '#bf3445'],
    ].map(([action, label, color]) => `<a href="${baseUrl}/administration.html?booking_id=${encodeURIComponent(booking.id)}&booking_action=${action}" style="display:inline-block;margin:6px 5px;padding:12px 15px;border-radius:9px;background:${color};color:#fff;text-decoration:none;font-size:12px;font-weight:bold">${label}</a>`).join('');
    const intro = `<p>Une nouvelle demande a été transmise depuis My OVR. Connectez-vous à l’administration pour confirmer toute action.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${bodyRows}</table><div style="margin:24px 0;text-align:center">${actions}</div><p style="font-size:12px;color:#786e84">Les liens ouvrent l’interface d’administration. Aucune action n’est appliquée avant connexion et confirmation explicite.</p>`;
    html = shell('Nouvelle demande de réservation', intro);
    text = `Nouvelle demande ${booking.reservation_number}\n${booking.customer_first_name} ${booking.customer_last_name}\n${booking.customer_email} · ${booking.customer_phone}\nDépart : ${booking.origin_label}\nDestination : ${booking.destination_label}\n${formatDate(booking.pickup_at)} · ${amount(booking.estimated_price_cents)}\nPaiement : ${booking.payment_method === 'card_online' ? 'Carte bancaire en ligne' : booking.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : booking.payment_method === 'cash_on_site' ? 'Espèces sur place' : 'Non renseigné'}${booking.payment_status === 'paid_online' ? ' · Déjà réglé en ligne' : ''}\n\nTraiter dans l’interface sécurisée : ${baseUrl}/administration.html?booking_id=${booking.id}`;
  } else if (outbox.event_type === 'booking_feedback' && feedbackContext) {
    const {data: feedbackToken,error: tokenError} = await adminClient.rpc('ovr_booking_feedback_token_issue',{
      p_booking_id:booking.id,p_event_id:outbox.event_id,p_outbox_id:outbox.id,
    });
    if(tokenError||typeof feedbackToken!=='string'||!/^[0-9a-f]{64}$/.test(feedbackToken))
      return json(request,{error:'Le lien d’évaluation n’a pas pu être préparé. Réessayez.'},503);
    to=[feedbackContext.customer_email];
    ({subject,html,text}=feedbackMail(feedbackToken,feedbackContext,Deno.env.get('OVR_GOOGLE_REVIEW_URL')||'https://g.page/r/CTDLWynVlmyCECE/review'));
  } else {
    if (!booking.customer_email) return json(request, { error: 'Adresse e-mail du client absente.' }, 422);
    to = [booking.customer_email];
    const status = historyEvent?.status || booking.status;
    if (outbox.event_type === 'booking_received' || status === 'under_review' || status === 'pending_validation') {
      ({subject, html, text} = receiptMail(booking));
    } else if (status === 'cancelled') {
      ({subject, html, text} = cancellationMail(booking));
    } else if (status === 'accepted') {
      const {data: driver, error: driverError} = await adminClient.rpc('ovr_booking_confirmation_portrait', {
        p_booking_id: booking.id, p_event_id: outbox.event_id,
      });
      const firstName = typeof driver?.first_name === 'string' ? driver.first_name.trim() : '';
      let jpeg: Uint8Array | null = null;
      if (!driverError && firstName && typeof driver?.portrait_path === 'string' && portraitPath.test(driver.portrait_path)) {
        const { data: photo, error: photoError } = await adminClient.storage.from('ovr-driver-portraits').download(driver.portrait_path);
        if (!photoError && photo && photo.size>=4 && photo.size<=maximumPortraitBytes) {
          const bytes = new Uint8Array(await photo.arrayBuffer());
          if (bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff && bytes[bytes.length-2]===0xff && bytes[bytes.length-1]===0xd9) jpeg = bytes;
        }
      }
      if (!jpeg) {
        await adminClient.from('customer_booking_email_outbox').update({
          delivery_status:'failed', attempt_count:(Number(outbox.attempt_count)||0)+1,
          last_error:'Confirmation non envoyée : chauffeur ou portrait indisponible, ou statut remplacé.',
        }).eq('id',outbox.id).neq('delivery_status','sent');
        return json(request,{error:'Le portrait validé du chauffeur n’a pas pu être joint, ou cette confirmation n’est plus valable.'},409);
      }
      attachments = [{ filename:'chauffeur-ovr.jpg',content:imageBase64(jpeg),content_type:'image/jpeg',content_id:driverPortraitContentId }];
      ({subject, html, text} = confirmationMail(booking,driver));
    } else {
    const greeting = booking.customer_first_name ? `Bonjour ${esc(booking.customer_first_name)},` : 'Bonjour,';
    const message = status === 'refused'
          ? `Nous ne pouvons malheureusement pas donner suite à votre demande.${historyEvent?.reason ? `<br><strong>Motif :</strong> ${esc(historyEvent.reason)}` : ''}`
          : `Le statut de votre demande est désormais : ${esc(status)}.`;
    subject = 'Mise à jour de votre demande OVR';
    const customerBody = `<p>${greeting}</p><p>${message}</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${bodyRows}</table><p style="margin:24px 0;text-align:center"><a href="${baseUrl}/espace-personnel.html#view=bookings" style="display:inline-block;padding:14px 20px;border-radius:10px;background:linear-gradient(100deg,#7028e8,#35cfe1);color:#fff;text-decoration:none;font-weight:bold">Consulter ma réservation</a></p>`;
    html = shell(subject, customerBody);
    text = `${booking.customer_first_name ? `Bonjour ${booking.customer_first_name},\n\n` : 'Bonjour,\n\n'}${status === 'refused' ? `Nous ne pouvons malheureusement pas donner suite à votre demande. Motif : ${historyEvent?.reason || booking.decline_reason}` : 'Le statut de votre demande a été mis à jour.'}\n\nRéservation ${booking.reservation_number}\n${booking.origin_label} → ${booking.destination_label}\n${formatDate(booking.pickup_at)} · ${amount(booking.estimated_price_cents)}\nMoyen de paiement : ${booking.payment_method === 'card_online' ? 'Carte bancaire en ligne' : booking.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : booking.payment_method === 'cash_on_site' ? 'Espèces sur place' : 'Non renseigné'}\n${booking.payment_status === 'paid_online' ? 'Déjà réglé en ligne.' : booking.payment_method === 'card_online' ? 'Paiement en ligne.' : 'Règlement à l’arrivée du voiturier.'}\n\nConsulter ma réservation : ${baseUrl}/espace-personnel.html#view=bookings\n\nL’équipe OVR`;
    }
  }

  let delivery: Response | null = null;
  let attemptsMade = 0;
  let networkFailure = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    attemptsMade = attempt;
    try {
      delivery = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `ovr-booking-${outbox.id}` },
        body: JSON.stringify({ from: outbox.event_type!=='booking_created' ? ('myOVR <'+(from.match(/<([^<>\s]+@[^<>\s]+)>\s*$/)?.[1]||from.trim())+'>') : from, to, subject, html, text, ...(attachments ? { attachments } : {}) }), signal: AbortSignal.timeout(15000),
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
  return json(request, { sent: true, recipientType: outbox.event_type === 'booking_created' ? 'ovr' : 'customer' });
});

