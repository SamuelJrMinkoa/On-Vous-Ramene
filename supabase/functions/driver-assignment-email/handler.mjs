const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utf8 = new TextEncoder();
const link = "https://onvousramene.com/espace-chauffeur";
const quokka = "https://onvousramene.com/assets/myovr-quokkas-duo.webp";
const formattedPickup = new Intl.DateTimeFormat("fr-FR", {
  dateStyle:"full",timeStyle:"short",timeZone:"Europe/Paris"
});

async function matches(secret, provided) {
  if(!secret || !provided || provided.length > 512) return false;
  const a=new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(secret)));
  const b=new Uint8Array(await crypto.subtle.digest("SHA-256",utf8.encode(provided)));
  let difference=0;
  for(let i=0;i<a.length;i+=1)difference|=a[i]^b[i];
  return difference===0;
}

const clean = value => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g," ").trim();
const escapeHtml = text => text.replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const photoId="ovr-client-profile";
const avatarPath=/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i;
async function customerPhoto(server,path) {
  if(typeof path!=="string"||!avatarPath.test(path))return null;
  try{
    const {data,error}=await server.storage.from("my-ovr-avatars").download(path);
    if(error||!data||data.size<12||data.size>3145728)return null;
    const bytes=new Uint8Array(await data.arrayBuffer());
    const starts=(signature,offset=0)=>signature.every((byte,index)=>bytes[offset+index]===byte);
    const mime=path.endsWith(".jpg")&&starts([255,216,255])?"image/jpeg":
      path.endsWith(".png")&&starts([137,80,78,71,13,10,26,10])?"image/png":
      path.endsWith(".webp")&&starts([82,73,70,70])&&starts([87,69,66,80],8)?"image/webp":"";
    if(!mime)return null;
    let binary="";
    for(let start=0;start<bytes.length;start+=8192)binary+=String.fromCharCode(...bytes.subarray(start,start+8192));
    return {filename:"photo-client."+path.split(".").at(-1),content:btoa(binary),content_type:mime,content_id:photoId};
  }catch{return null;}
}

export function renderAssignment(job, hasPhoto=false) {
  const ref=clean(job.reference);
  const pickup = new Date(job.pickup_at);
  const details=[
    ["Client",clean(job.customer_name) || "Non renseigné"],
    ["Téléphone",clean(job.customer_phone) || "Non renseigné"],
    ["Date et heure",Number.isNaN(pickup.valueOf())?"À consulter dans votre espace chauffeur":formattedPickup.format(pickup)],
    ["Adresse de prise en charge",clean(job.origin)],
    ["Adresse de destination",clean(job.destination)],
  ];
  const subject="OVR : course confirmée et affectée" + (ref?" · "+ref:"");
  const intro="Une course confirmée vous a été affectée par l’équipe OVR.";
  const text=["Bonjour,",intro,ref?"Réservation : "+ref:"",...details.map(([label,value])=>label+" : "+value),
    "Ouvrir mon espace chauffeur : "+link,"L’équipe On Vous Ramène"].filter(Boolean).join("\n\n");
  const rows=details.map(([label,value])=>`<dt style="font-weight:700;margin-top:12px">${escapeHtml(label)}</dt><dd style="margin:2px 0 0">${escapeHtml(value)}</dd>`).join("");
  const html=`<!doctype html><html lang="fr"><body style="margin:0;background:#f1f7f3;color:#142c23;font:16px/1.5 Arial,sans-serif"><main style="max-width:560px;margin:0 auto;padding:24px"><h1 style="margin:0 0 20px;padding:18px;background:#153d30;color:#fff;border-radius:10px;font-size:24px">Course confirmée et affectée</h1><p>Bonjour,</p><p>${intro}</p>${ref?`<p>Réservation : <strong>${escapeHtml(ref)}</strong></p>`:""}<img src="${hasPhoto?"cid:"+photoId:quokka}" alt="${hasPhoto?"Photo de profil du client":"Mascottes OVR"}" width="88" height="88" style="display:block;border-radius:50%;object-fit:${hasPhoto?"cover":"contain"};background:#e3efe8"><dl>${rows}</dl><p style="margin:24px 0"><a href="${link}" style="display:inline-block;background:#19503d;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:700">Ouvrir mon espace chauffeur</a></p><p>L’équipe On Vous Ramène</p></main></body></html>`;
  return {subject,text,html};
}

function json(status,body) {
  return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
}

export function createAssignmentHandler({environment,makeServer,send=fetch}) {
  return async request=>{
    if(request.method!=="POST")return json(405,{error:"method"});
    const expected=environment("OVR_BOOKING_WEBHOOK_SECRET");
    if(!await matches(expected,request.headers.get("x-ovr-booking-secret")))return json(401,{error:"unauthorized"});
    const url=environment("SUPABASE_URL"), service=environment("SUPABASE_SERVICE_ROLE_KEY");
    const from=environment("RESEND_FROM_EMAIL"), key=environment("RESEND_API_KEY");
    if(!url||!service||!from||!key)return json(503,{error:"configuration"});

    let id;
    try {
      const reader=request.body?.getReader();
      if(!reader)return json(400,{error:"request"});
      const decoder=new TextDecoder();
      let payload="",size=0;
      while(true){
        const value=await reader.read();
        if(value.done)break;
        size+=value.value.byteLength;
        if(size>256){await reader.cancel();return json(400,{error:"request"});}
        payload+=decoder.decode(value.value,{stream:true});
      }
      id=JSON.parse(payload+decoder.decode())?.outbox_id;
    } catch {return json(400,{error:"request"});}
    if(typeof id!=="string"||!uuid.test(id))return json(400,{error:"request"});

    try {
      const server=makeServer(url,service);
      const {data:job,error}=await server.rpc("ovr_driver_assignment_email_claim",{p_id:id});
      if(error||!job)return json(503,{status:"retryable"});
      if(job.status!=="claimed")return json(200,{status:job.status});
      if(!uuid.test(job.lease_id)||typeof job.recipient!=="string")
        return json(503,{status:"retryable"});
      const photo=await customerPhoto(server,job.avatar_path);
      let providerId=null,retryable=true;
      try {
        const response=await send("https://api.resend.com/emails",{
          method:"POST",
          headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"ovr-driver-assignment/"+id.toLowerCase()},
          body:JSON.stringify({from,to:[job.recipient],...renderAssignment(job,Boolean(photo)),...(photo?{attachments:[photo]}:{})}),
          signal:AbortSignal.timeout(8000),
        });
        if(response.ok) {
          const result=await response.json();
          if(typeof result?.id==="string"&&result.id.trim()&&result.id.length<=128)providerId=result.id;
        } else retryable=[408,425,429].includes(response.status)||response.status>=500;
      } catch {/* Retried with the same idempotency key. */}
      const done=await server.rpc("ovr_driver_assignment_email_finish",{
        p_id:id,p_lease_id:job.lease_id,p_provider_id:providerId,p_retryable:retryable&&!providerId
      });
      if(done.error||done.data!==true)return json(503,{status:"retryable"});
      return json(200,{status:providerId?"sent":retryable?"retryable":"manual_review"});
    } catch {return json(503,{status:"retryable"});}
  };
}
