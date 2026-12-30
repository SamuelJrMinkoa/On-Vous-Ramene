const esc = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = v=>{if(v==='cid:ovr-driver-portrait')return v;try {const u=new URL(v);return u.protocol==='https:'?esc(u.href):'';}catch{return '';}};
const fontBase='https://onvousramene.com/assets/myovr-bienvenue-poppins-';
export function formatDriverRating(average,count){
 const a=Number(average), c=Number(count);
 if(average==null||!Number.isInteger(c)||c<=0||!Number.isFinite(a)||a<1||a>5)return '';
 return new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(a)+'/5 · '+new Intl.NumberFormat('fr-FR').format(c)+' avis';
}
export function normalizeDriverPhone(value){
 const raw=String(value||'').trim();
 if(!/^\+?[0-9 .()/-]{8,22}$/.test(raw))return '';
 let n=raw.replace(/[^+\d]/g,'');
 if(/^00\d{8,15}$/.test(n))n='+'+n.slice(2);
 else if(/^0[1-9]\d{8}$/.test(n))n='+33'+n.slice(1);
 return /^\+[1-9]\d{7,14}$/.test(n)?n:'';
}
export function renderConfirmation(data){
 const driver=esc(data.driverFirstName), name=esc(data.customerFirstName), portrait=safeUrl(data.driverPortraitUrl);
 const rating=formatDriverRating(data.driverRatingAverage,data.driverRatingCount);
 const years=data.driverPermitYears==null?NaN:Number(data.driverPermitYears);
 const permit=Number.isInteger(years)&&years>=0&&years<=99?('Expérience de conduite : '+years+' an'+(years>1?'s':'')+'.'):'';
 const phoneNumber=normalizeDriverPhone(data.driverPhone);
 const phoneLabel=phoneNumber.startsWith('+33')?'0'+phoneNumber.slice(3):phoneNumber;
 const phoneDisplay=/^0[1-9][0-9]{8}$/.test(phoneLabel)?phoneLabel.match(/../g).join(' '):phoneLabel;
 const phoneHref=phoneNumber?'tel:'+phoneNumber:'', smsHref=phoneNumber?'sms:'+phoneNumber:'';
 return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Votre réservation est confirmée, voici votre chauffeur</title><style>
 @font-face{font-family:Poppins;src:url('${fontBase}regular.woff') format('woff');font-weight:400;font-display:swap}
 @font-face{font-family:Poppins;src:url('${fontBase}bold.woff') format('woff');font-weight:700;font-display:swap}
 *{box-sizing:border-box} @media(max-width:480px){.email-pad{padding-left:22px!important;padding-right:22px!important}.heading{font-size:29px!important}.contact-btn{display:block!important;box-sizing:border-box;width:100%!important}}
 </style></head><body style="margin:0;background:#f2effa;font-family:Poppins,Arial,sans-serif;color:#291846">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2effa"><tr><td align="center" style="padding:20px 10px 24px">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#fff;border-radius:22px;overflow:hidden;border:1px solid #e8e0f6">
 <tr><td align="center" style="padding:22px 18px 17px;background:#fff"><img src="${safeUrl(data.logoUrl)}" width="180" alt="myOVR" style="display:block;width:180px;max-width:100%;height:auto;margin:0 auto"></td></tr>
 <tr><td align="center" class="email-pad" style="padding:25px 34px 25px;background:#241232;background-image:linear-gradient(140deg,#180b31,#4f1b83)">
 <p style="margin:0 0 9px;color:#62e7ff;font-size:12px;font-weight:700;letter-spacing:1.9px">RÉSERVATION MYOVR</p>
 <h1 class="heading" style="margin:0;color:#fff;font-size:32px;font-weight:700;line-height:1.2;letter-spacing:-.7px">Votre réservation<br>est confirmée.</h1>
 <p style="margin:15px 0 0;color:#e8dfff;font-size:13px;font-weight:700">N° de réservation : ${esc(data.reservationNumber)}</p>
 </td></tr>
 <tr><td class="email-pad" style="padding:24px 34px 16px">
 <p style="margin:0 0 9px;font-size:17px;font-weight:700">Bonjour${name?' '+name:''},</p>
 <p style="font-size:14px;line-height:1.65;margin:0;color:#493953">Nous avons trouvé votre chauffeur ! Votre réservation est confirmée.</p>
 </td></tr>
 <tr><td class="email-pad" style="padding:0 34px 18px">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #dfd1f6;background:#f8f4ff;border-radius:16px"><tr><td align="center" style="padding:19px 16px 18px">
 ${portrait?`<img src="${portrait}" alt="Portrait de ${driver}" width="106" height="106" style="width:106px;height:106px;object-fit:cover;object-position:center 25%;border:4px solid #fff;border-radius:50%;display:block;margin:0 auto 10px;box-shadow:0 0 0 2px #52d8ee">`:''}
 <p style="margin:0;color:#70518f;font-size:11px;letter-spacing:1.3px;font-weight:700">VOTRE CHAUFFEUR OVR</p>
 <h2 style="margin:5px 0 4px;color:#301450;font-size:23px;line-height:1.3">${driver}</h2>
 ${rating?`<p style="margin:5px 0 7px;font-size:13px;font-weight:700;color:#835b05">★ ${esc(rating)}</p>`: ''}
 <p style="margin:0;font-size:14px;font-weight:700;color:#321b55">${driver} s’occupera de votre course.</p>
 <p style="margin:7px 0 0;font-size:12px;color:#493953">${permit?esc(permit)+' ':''}Son profil est vérifié par OVR et la sécurité au volant est une priorité pour ce chauffeur.</p>
 ${phoneHref?`<p style="font-size:13px;font-weight:700;color:#493953;margin:15px 0 0">TÉLÉPHONE DE VOTRE CHAUFFEUR</p><p style="font-size:22px;font-weight:700;color:#301450;margin:4px 0 0"><a href="${esc(phoneHref)}" style="color:#301450;text-decoration:none">${esc(phoneDisplay)}</a></p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:14px;table-layout:fixed"><tr><td width="50%" style="padding:0 4px 0 0"><a href="${esc(smsHref)}" style="display:block;text-align:center;padding:11px 6px;border-radius:9px;background:#fff;color:#5d269e;font-size:13px;font-weight:700;line-height:1.35;text-decoration:none;border:1px solid #bca4eb">Envoyer un SMS</a></td><td width="50%" style="padding:0 0 0 4px"><a href="${esc(phoneHref)}" style="display:block;text-align:center;padding:11px 6px;border-radius:9px;background:#5d269e;color:#fff;font-size:13px;font-weight:700;line-height:1.35;text-decoration:none;border:1px solid #5d269e">Appeler</a></td></tr></table><p style="margin:12px 0 0;font-size:12px;line-height:1.55;color:#493953">Si le bouton ne s’ouvre pas sur votre ordinateur, copiez le numéro ou <a href="https://onvousramene.com/espace-personnel#view=bookings" style="color:#5d269e;font-weight:700">retrouvez votre chauffeur dans myOVR</a>.</p>`:''}
 </td></tr></table>
 </td></tr>
 <tr><td class="email-pad" style="padding:0 34px 18px">
 <h2 style="margin:0 0 12px;color:#2d164c;font-size:18px;font-weight:700">Votre prise en charge</h2>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8e0f6;border-radius:13px;background:#fff"><tr><td style="padding:15px 16px;border-bottom:1px solid #ece6f6"><p style="margin:0;font-size:11px;line-height:1.4;letter-spacing:.8px;font-weight:700;color:#6b4797">ADRESSE DE DÉPART</p><p style="margin:5px 0 0;font-size:14px;font-weight:700;color:#2d164c">${esc(data.pickupAddress)}</p></td></tr><tr><td style="padding:13px 16px"><p style="margin:0;font-size:11px;line-height:1.4;letter-spacing:.8px;font-weight:700;color:#6b4797">DATE ET HEURE</p><p style="margin:5px 0 0;font-size:14px;font-weight:700;color:#2d164c">${esc(data.pickupDate)} · ${esc(data.pickupTime)}</p></td></tr></table>
 <p style="margin:14px 0 0;font-size:13px;line-height:1.65;color:#493953">Votre chauffeur vous appellera peu avant votre prise en charge pour confirmer la course.</p>
 ${phoneHref?`<p style="margin:9px 0 0;font-size:13px;line-height:1.65;color:#493953">Vous pouvez contacter ${driver} par SMS ou par téléphone grâce aux boutons ci-dessus. Vous constatez une erreur ? Vous pouvez contacter l’équipe OVR via WhatsApp.</p>`:`<p style="margin:9px 0 0;font-size:13px;line-height:1.65;color:#493953">Vous constatez une erreur ? Vous pouvez contacter l’équipe OVR via WhatsApp.</p>`}
 </td></tr>
 <tr><td class="email-pad" style="padding:0 34px 22px" align="center">
 <a href="https://wa.me/message/AFZCT7KP6PD4C1" class="contact-btn" style="display:block;padding:13px 12px;border:1px solid #19a76c;border-radius:11px;color:#137f50;background:#effcf6;font-size:14px;font-weight:700;text-align:center;text-decoration:none;margin-bottom:10px">Contacter OVR sur WhatsApp</a>
 <a href="https://onvousramene.com/espace-personnel#view=bookings" class="contact-btn" style="display:block;padding:15px 12px;background:#5b2ab2;background-image:linear-gradient(105deg,#562ab6,#6334cd);border-radius:11px;color:#fff;font-size:15px;font-weight:700;text-align:center;text-decoration:none">Voir ma réservation</a>
 </td></tr>
 <tr><td class="email-pad" style="padding:0 34px 28px;color:#493953;font-size:14px;line-height:1.6"><p style="margin:0 0 14px">À la fin de votre course, une navette de l’entreprise On Vous Ramène viendra récupérer ${driver}.</p><p style="margin:0">À très bientôt,<br><strong style="color:#301450">L’équipe OVR</strong></p></td></tr>
 <tr><td style="height:5px;background:#46dbf3"></td></tr>
 </table></td></tr></table></body></html>`;
}


