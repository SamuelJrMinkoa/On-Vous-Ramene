const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const utf8=new TextEncoder();
const link="https://onvousramene.com/espace-chauffeur";
const logo="https://onvousramene.com/assets/logo-ovr-transparent.png";
const time=new Intl.DateTimeFormat("fr-FR",{dateStyle:"full",timeStyle:"short",timeZone:"Europe/Paris"});
const escape=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
async function missionOffCapability(secret,id){
 const key=await crypto.subtle.importKey("raw",utf8.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const token=hex(await crypto.subtle.sign("HMAC",key,utf8.encode("ovr-driver-mission-off-v1:"+id.toLowerCase())));
 return {token,digest:hex(await crypto.subtle.digest("SHA-256",utf8.encode(token)))};
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function matches(a,b){
  if(!a||!b||b.length>512)return false;
  const left=new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(a)));
  const right=new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(b)));
  let difference=0;for(let i=0;i<left.length;i++)difference|=left[i]^right[i];return difference===0;
}
function json(status,body){return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});}
export function renderMissionAlert(job,offToken=null){
  const offLink=offToken&&/^[0-9a-f]{64}$/.test(offToken)?"https://onvousramene.com/indisponible-chauffeur#token="+offToken:null;
  const pickup=new Date(job.pickup_at);
  if(!job.pickup_at||!Number.isFinite(pickup.getTime()))throw new Error("invalid pickup");
  const label=time.format(pickup);
  const subject="OVR Chauffeurs : une nouvelle course est disponible";
  const text=[
    "Bonjour,","Une nouvelle course myOVR est disponible.",
    "Date et heure de prise en charge : "+label,
    "Connectez-vous à votre espace OVR Chauffeurs pour consulter la demande et, si vous êtes disponible, l’accepter.",
    "La course peut avoir été attribuée entre-temps. Consultez votre espace uniquement lorsque vous êtes à l’arrêt, en sécurité.",
    "Accéder à mon espace chauffeur : "+link,
    ...(offLink?["Vous recevez cet e-mail parce que votre profil chauffeur est actuellement en mode disponible.","Je ne suis pas disponible : désactiver mon profil pour les prochaines courses : "+offLink]:[]),
    "Vous pouvez modifier vos alertes de mission dans les paramètres de votre espace chauffeur.",
    "L’équipe On Vous Ramène"
  ].join("\n\n");
  const html=`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media screen{@font-face{font-family:Poppins;src:url(https://onvousramene.com/assets/myovr-bienvenue-poppins-regular.woff) format("woff");font-weight:400;font-display:swap}@font-face{font-family:Poppins;src:url(https://onvousramene.com/assets/myovr-bienvenue-poppins-bold.woff) format("woff");font-weight:700;font-display:swap}}</style></head>
  <body style="margin:0;padding:0;background:#edf5ef;color:#143a2b;font:16px/1.6 Poppins,Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf5ef"><tr><td align="center" style="padding:22px 10px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:570px;background:#fff;border:1px solid #cfe2d4;border-radius:20px;overflow:hidden;font-family:Poppins,Arial,sans-serif">
  <tr><td style="background:#153d30;padding:23px 26px;color:#fff;text-align:center"><img src="${logo}" width="115" alt="OVR – On Vous Ramène" style="display:block;width:115px;height:auto;margin:0 auto 8px"><p style="font:700 13px/1.4 Poppins,Arial,sans-serif;letter-spacing:1.6px;color:#d4ead7;margin:0 0 12px">OVR CHAUFFEURS</p><h1 style="font:700 27px/1.25 Poppins,Arial,sans-serif;margin:0;color:#fff">Une nouvelle course est disponible</h1></td></tr>
  <tr><td style="padding:26px 26px 20px"><p style="font:700 17px/1.5 Poppins,Arial,sans-serif;margin:0 0 12px">Bonjour,</p><p style="margin:0 0 20px">Une nouvelle demande myOVR est disponible. Consultez-la dans votre espace chauffeur.</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e8f4eb;border:1px solid #b6d2be;border-radius:12px"><tr><td style="padding:18px"><p style="font:700 13px/1.5 Poppins,Arial,sans-serif;color:#285d42;margin:0 0 7px">DATE ET HEURE DE PRISE EN CHARGE</p><p style="font:700 21px/1.4 Poppins,Arial,sans-serif;color:#153d30;margin:0">${escape(label)}</p></td></tr></table>
  <p style="margin:20px 0">Vous êtes disponible ? Connectez-vous pour découvrir la mission et l’accepter si elle est toujours proposée.</p>
  <table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;margin:0 0 16px"><tr><td align="center" bgcolor="#1c593e" style="border-radius:11px"><a href="${link}" style="display:block;padding:15px 9px;color:#fff;text-decoration:none;font:700 16px/1.4 Poppins,Arial,sans-serif">Accéder à mon espace chauffeur</a></td></tr></table>
  <p style="font-size:13px;color:#4b6555;line-height:1.55;margin:0">La course peut avoir été attribuée entre-temps. Consultez votre espace uniquement lorsque vous êtes à l’arrêt, en sécurité.</p><p style="margin:21px 0 0">L’équipe On Vous Ramène</p></td></tr>
  ${offLink?`<tr><td style="background:#e8f4eb;padding:19px 26px;font:400 14px/1.6 Poppins,Arial,sans-serif;color:#285d42;text-align:center;border-top:1px solid #cfe2d4"><p style="margin:0 0 12px">Vous recevez cet e-mail parce que votre profil chauffeur est actuellement en mode disponible.</p><a href="${offLink}" style="display:inline-block;padding:11px 15px;border:1px solid #285d42;border-radius:8px;color:#153d30;font:700 14px/1.45 Poppins,Arial,sans-serif;text-decoration:underline">Je ne suis pas disponible : désactiver mon profil pour les prochaines courses</a></td></tr>
  `:''}<tr><td style="background:#edf5ef;padding:17px 26px;font:400 12px/1.5 Poppins,Arial,sans-serif;color:#42634e;text-align:center">Vous pouvez modifier vos alertes de mission dans les paramètres de votre espace chauffeur.</td></tr>
  </table></td></tr></table></body></html>`;
  return {subject,text,html};
}
async function readWake(request){
  const reader=request.body?.getReader();
  if(!reader)return false;
  const decoder=new TextDecoder();let payload="",size=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>128){await reader.cancel();return false;}
      payload+=decoder.decode(value,{stream:true});
    }
    const result=JSON.parse(payload+decoder.decode());
    return result?.run===true&&Object.keys(result).length===1;
  }catch{return false;}
}
export function createMissionAlertHandler({environment,makeServer,send=fetch,sleep=delay,clock=()=>Date.now()}){
 return async request=>{
  if(request.method!=="POST")return json(405,{error:"method"});
  if(!await matches(environment("OVR_BOOKING_WEBHOOK_SECRET"),request.headers.get("x-ovr-booking-secret")))return json(401,{error:"unauthorized"});
  if(!await readWake(request))return json(400,{error:"request"});
  const url=environment("SUPABASE_URL"),service=environment("SUPABASE_SERVICE_ROLE_KEY"),from=environment("RESEND_FROM_EMAIL"),key=environment("RESEND_API_KEY");
  if(!url||!service||!from||!key)return json(503,{error:"configuration"});
  const deadline=clock()+22000;let processed=0;
  try{
   const server=makeServer(url,service);
   for(let iteration=0;iteration<12&&clock()<deadline;iteration++){
    const {data:job,error}=await server.rpc("ovr_driver_mission_alert_claim");
    if(error||!job)return json(503,{status:"retryable",processed});
    if(job.status==="empty"||job.status==="throttled")return json(200,{status:job.status,processed});
    if(job.status!=="claimed"||!uuid.test(job.id)||!uuid.test(job.lease_id)||typeof job.recipient!=="string"||job.recipient.length>254||!email.test(job.recipient))return json(503,{status:"retryable",processed});
    let mail;
    try{
      const capability=await missionOffCapability(environment("OVR_BOOKING_WEBHOOK_SECRET"),job.id);
      const registered=await server.rpc("ovr_driver_mission_offlink_register",{p_id:job.id,p_lease_id:job.lease_id,p_digest:capability.digest});
      if(registered.error||!registered.data)return json(503,{status:"retryable",processed});
      if(["unavailable","manual_review"].includes(registered.data.state)){await sleep(1000);continue;}
      if(!["ready","legacy"].includes(registered.data.state))return json(503,{status:"retryable",processed});
      // Preserve exact provider body for already-attempted pre-rollout alerts.
      mail=renderMissionAlert(job,registered.data.state==="ready"?capability.token:null);
    }catch{return json(503,{status:"retryable",processed});}
    // Check latest eligibility and preference immediately before Resend.
    const verified=await server.rpc("ovr_driver_mission_alert_verify",{p_id:job.id,p_lease_id:job.lease_id});
    if(verified.error)return json(503,{status:"retryable",processed});
    if(verified.data!==true){await sleep(1000);continue;}
    let providerId=null,retryable=true;
    try{
      const response=await send("https://api.resend.com/emails",{
        method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"ovr-driver-mission-alert/"+job.id.toLowerCase()},
        body:JSON.stringify({from,to:[job.recipient],...mail}),signal:AbortSignal.timeout(8000)
      });
      if(response.ok){const result=await response.json();if(typeof result?.id==="string"&&result.id.trim()&&result.id.length<=128)providerId=result.id;}
      else retryable=[408,425,429].includes(response.status)||response.status>=500;
    }catch{/* Retry uses the same provider idempotency key. */}
    const done=await server.rpc("ovr_driver_mission_alert_finish",{p_id:job.id,p_lease_id:job.lease_id,p_provider_id:providerId,p_retryable:retryable&&!providerId});
    if(done.error||done.data!==true)return json(503,{status:"retryable",processed});
    processed++;
    // A provider throttle may affect other OVR transactional mail; stop this
    // batch and let the database's backoff and cron safely resume.
    if(!providerId&&retryable)return json(200,{status:"retryable",processed});
    await sleep(1000);
   }
   return json(200,{status:"batch_complete",processed});
  }catch{return json(503,{status:"retryable",processed});}
 };
}
