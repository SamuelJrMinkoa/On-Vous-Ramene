const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const base='https://onvousramene.com';
const detailLink=base+'/espace-personnel#view=bookings';
const fontBase=base+'/assets/myovr-bienvenue-poppins-';
const formatDate=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?'Non renseignée':new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Paris'}).format(d)};
const money=v=>Number.isSafeInteger(v)&&v>=0?(v/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'}):'Tarif à confirmer';
export function receiptMail(b){
 const subject='Nous avons bien reçu votre commande';
 const name=typeof b.customer_first_name==='string'?b.customer_first_name.trim():'';
 const greeting='Bonjour'+(name?' '+name:'')+',';
 const service=b.service_type==='personal_return'?'raccompagnement OVR':'service OVR';
 const body='Nous vous confirmons que votre demande de '+service+' est bien enregistrée et a été transmise à notre équipe. Nous vous remercions de votre confiance.';
 const next='Nous vous préparons la suite : dès qu’un chauffeur aura été attribué à votre course, vous recevrez un e-mail de confirmation avec toutes ses informations. Votre réservation sera alors confirmée.';
 const car=b.vehicle_snapshot||{};
 const rows=[
 ['Numéro de réservation',b.reservation_number],
 ['Service',b.service_type==='personal_return'?'Raccompagnement dans votre propre voiture':'Conduite de votre véhicule'],
 ['Date et heure de prise en charge',formatDate(b.pickup_at)],
 ['Adresse de départ',b.origin_label],
 ['Adresse d’arrivée',b.destination_label],
 ['Distance estimée',Number.isFinite(b.distance_meters)?(b.distance_meters/1000).toLocaleString('fr-FR',{maximumFractionDigits:1})+' km':'Non renseignée'],
 ['Durée estimée',Number.isFinite(b.duration_seconds)?Math.ceil(b.duration_seconds/60)+' min':'Non renseignée'],
 ['Montant',money(b.estimated_price_cents)],
 ['Règlement',b.payment_status==='paid_online'?'Réglé par carte bancaire':b.payment_method==='card_online'?'Paiement en ligne':'Selon votre réservation'],
 ['Véhicule',[car.make,car.model,car.color].filter(Boolean).join(' · ')||car.label||'Non renseigné'],
 ['Immatriculation',car.registration||'Non renseignée'],
 ['Boîte de vitesses',car.transmission==='manual'?'Manuelle':car.transmission==='automatic'?'Automatique':'Non renseignée'],
 ['Préférence de chauffeur',({man:'Homme',woman:'Femme',no_preference:'Sans préférence'}[b.preferred_valet]||'Sans préférence')],
 ['Transport vélo/trottinette pliable autorisé',b.allow_foldable_transport?'Oui':'Non'],
 ['Informations complémentaires',b.additional_info||'Aucune']
 ];
 const rowsHtml=rows.map(([k,v])=>'<tr><td style="padding:10px 8px;border-bottom:1px solid #e8e0f6;color:#625273;font-size:12px;width:42%">'+e(k)+'</td><td style="padding:10px 8px;border-bottom:1px solid #e8e0f6;font-size:13px;font-weight:700;overflow-wrap:anywhere;word-break:break-word">'+e(v||'Non renseigné')+'</td></tr>').join('');
 const html=`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title><style>@font-face{font-family:Poppins;src:url('${fontBase}regular.woff') format('woff');font-weight:400}@font-face{font-family:Poppins;src:url('${fontBase}bold.woff') format('woff');font-weight:700}</style></head><body style="margin:0;background:#f2effa;font-family:Poppins,Arial,sans-serif;color:#291846"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2effa"><tr><td align="center" style="padding:20px 10px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e8e0f6;border-radius:20px;overflow:hidden"><tr><td align="center" style="padding:20px 18px;background:#fff"><img src="${base}/assets/myovr_logo_grandpublic-white.png" width="160" alt="myOVR" style="display:block;width:160px;max-width:100%;height:auto;margin:auto"></td></tr><tr><td align="center" style="padding:25px 20px;background:#341453;color:#fff"><p style="font-size:12px;letter-spacing:1.6px;font-weight:700;color:#63e7ff;margin:0 0 8px">COMMANDE MYOVR</p><h1 style="font-size:29px;line-height:1.25;margin:0">${subject}</h1></td></tr><tr><td style="padding:24px 22px;font-size:15px;line-height:1.65"><p style="font-weight:700;margin:0 0 14px">${e(greeting)}</p><p style="margin:0 0 14px">${body}</p><p style="margin:0 0 22px">${next}</p><h2 style="margin:0 0 10px;color:#351078;font-size:20px">Récapitulatif de votre commande</h2><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed">${rowsHtml}</table><p style="margin:24px 0"><a href="${detailLink}" style="display:inline-block;background:#431779;color:#fff;padding:13px 22px;border-radius:10px;font-weight:700;text-decoration:none">Voir ma commande</a></p><p style="margin:0">À très bientôt,<br><strong>L’équipe OVR</strong></p></td></tr></table></td></tr></table></body></html>`;
 return {subject,html,text:[greeting,body,next,'Récapitulatif de votre commande\n'+rows.map(([k,v])=>k+' : '+(v||'Non renseigné')).join('\n'),'Voir ma commande : '+detailLink,'À très bientôt,\nL’équipe OVR'].join('\n\n')};
}


