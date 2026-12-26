import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const adminOrigin = "https://admin.onvousramene.com";
const subject = "Votre compte chauffeur OVR est validé";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const businessStatuses = new Set(["not_queued","manual_review","in_progress","retryable"]);

const baseUrl = "https://onvousramene.com";
const logoUrl = `${baseUrl}/assets/logo-ovr-transparent.png`;
const dashboardUrl = `${baseUrl}/espace-chauffeur`;
const portraitId = "ovr-driver-portrait";
const maxPortraitBytes = 2 * 1024 * 1024;
const esc = (value: unknown) => String(value ?? 'Non renseigné').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function shell(title: string, body: string) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f2eff8;font-family:Arial,sans-serif;color:#21143b"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2eff8;padding:24px 10px"><tr><td align="center"><table role="presentation" width="640" cellspacing="0" cellpadding="0" style="max-width:640px;width:100%;background:#fff;border-radius:18px;overflow:hidden"><tr><td style="padding:24px;text-align:center;background:#351078"><img src="${logoUrl}" width="150" alt="OVR — On Vous Ramène" style="display:block;width:150px;max-width:100%;height:auto;margin:auto"></td></tr><tr><td style="padding:28px 30px"><h1 style="margin:0 0 18px;font-size:24px;color:#351078">${esc(title)}</h1>${body}<p style="margin:28px 0 0;color:#6b6376">À très bientôt,<br><strong>L’équipe OVR</strong></p></td></tr><tr><td style="height:6px;background:linear-gradient(90deg,#7028e8,#35e7f2)"></td></tr></table></td></tr></table></body></html>`;
}

function imageBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index=0; index<bytes.length; index+=8192) binary += String.fromCharCode(...bytes.subarray(index,index+8192));
  return btoa(binary);
}

function approvalMail(firstName: string, portrait: Uint8Array) {
 const greeting=firstName.trim() ? `Bonjour ${firstName.trim()},` : "Bonjour,";
 const message="Vous pouvez désormais recevoir des courses OVR.";
 const body=`<p style="margin:0 0 20px;line-height:1.5">${esc(greeting)}</p>
   <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f2ff;border-radius:18px">
     <tr><td align="center" style="padding:24px 16px">
       <img src="cid:${portraitId}" width="144" height="144" alt="Votre portrait chauffeur" style="display:block;width:144px;height:144px;margin:0 auto;object-fit:cover;border-radius:50%;border:3px solid #7028e8">
       <p style="margin:16px 0 0;font-size:18px;line-height:1.45;color:#351078"><strong>${message}</strong></p>
     </td></tr>
   </table>
   <p style="margin:24px 0 0;text-align:center"><a href="${dashboardUrl}" style="display:inline-block;padding:14px 20px;border-radius:10px;background:#542094;color:#fff;text-decoration:none;font-weight:bold">Accéder à mon espace chauffeur</a></p>`;
 const text=`${greeting}\n\n${subject}. ${message}\n\nAccéder à mon espace chauffeur : ${dashboardUrl}\n\nÀ très bientôt,\nL’équipe OVR`;
 return {subject,text,html:shell(subject,body),attachments:[
   {filename:"portrait-chauffeur.jpg",content:imageBase64(portrait),content_type:"image/jpeg",content_id:portraitId},
 ]};
}

async function approvedPortrait(server: ReturnType<typeof createClient>, userId: string) {
 // The owner is the admin-approved job's UUID; neither the request nor the profile can supply a storage URL.
 const {data,error}=await server.storage.from("ovr-driver-portraits").download(`${userId.toLowerCase()}/portrait.jpg`);
 if(error||!data||data.size<5||data.size>maxPortraitBytes)throw new Error("Approved portrait unavailable");
 const bytes=new Uint8Array(await data.arrayBuffer());
 if(bytes[0]!==0xff||bytes[1]!==0xd8||bytes[2]!==0xff||bytes[bytes.length-2]!==0xff||bytes[bytes.length-1]!==0xd9){
   throw new Error("Approved portrait is not a JPEG");
 }
 return bytes;
}

Deno.serve(async (req: Request) => {
 const origin = req.headers.get("Origin");
 const headers = {
   ...(origin === adminOrigin ? {"Access-Control-Allow-Origin": adminOrigin} : {}),
   "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
   "Access-Control-Allow-Methods": "OPTIONS, POST",
   "Vary": "Origin", "Cache-Control":"no-store", "Content-Type":"application/json",
 };
 const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers});
 if(origin!==adminOrigin)return reply(403,{sent:false,error:"forbidden"});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply(405,{sent:false,error:"method"});
 const token=req.headers.get("Authorization");
 if(!token?.startsWith("Bearer "))return reply(401,{sent:false,error:"unauthorized"});
 const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_PUBLISHABLE_KEY")||Deno.env.get("SUPABASE_ANON_KEY");
 const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), resend=Deno.env.get("RESEND_API_KEY"), from=Deno.env.get("RESEND_FROM_EMAIL");
 if(!url||!anon||!service||!resend||!from)return reply(503,{sent:false,error:"configuration"});
 try {
   // Limit actual streamed bytes so an untrusted request body isn't fully buffered.
   const reader=req.body?.getReader();
   if(!reader)return reply(400,{sent:false,error:"request"});
   const decoder=new TextDecoder();
   let data="",size=0;
   while(true){
     const chunk=await reader.read();
     if(chunk.done)break;
     size+=chunk.value.byteLength;
     if(size>256){await reader.cancel();return reply(400,{sent:false,error:"request"});}
     data+=decoder.decode(chunk.value,{stream:true});
   }
   data+=decoder.decode();
   let userId;
   try{userId=JSON.parse(data)?.user_id;}catch{return reply(400,{sent:false,error:"request"});}
   if(typeof userId!=="string"||!uuid.test(userId))return reply(400,{sent:false,error:"request"});
   const authSettings={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
   const userClient=createClient(url,anon,{auth:authSettings,global:{headers:{Authorization:token}}});
   const userResult=await userClient.auth.getUser(token.slice(7));
   if(userResult.error||!userResult.data?.user?.email_confirmed_at)return reply(401,{sent:false,error:"unauthorized"});
   const permitted=await userClient.rpc("is_ovr_admin");
   if(permitted.error||permitted.data!==true)return reply(403,{sent:false,error:"forbidden"});
   const server=createClient(url,service,{auth:authSettings});
   const claim=await server.rpc("ovr_driver_approval_email_claim",{p_user_id:userId});
   if(claim.error||!claim.data)return reply(200,{sent:false,status:"retryable"});
   const job=claim.data;
   if(job.status==="sent")return reply(200,{sent:true,already_sent:true,status:"sent"});
   if(job.status!=="claimed")return reply(200,{sent:false,status:businessStatuses.has(job.status)?job.status:"retryable"});
   if(!uuid.test(job.delivery_id)||!uuid.test(job.lease_id)||typeof job.recipient_email!=="string"||typeof job.first_name!=="string")
     return reply(200,{sent:false,status:"retryable"});
   let providerId=null, retryable=true;
   try{
     const portrait=await approvedPortrait(server,userId);
     const mail=approvalMail(job.first_name,portrait);
     const response=await fetch("https://api.resend.com/emails",{
       method:"POST",
       headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":"ovr-driver-approved/"+job.delivery_id},
       body:JSON.stringify({from,to:[job.recipient_email],...mail}),
       signal:AbortSignal.timeout(10000),
     });
     if(response.ok){
       const accepted=await response.json();
       if(typeof accepted?.id==="string"&&accepted.id.trim()&&accepted.id.length<=128)providerId=accepted.id;
     }else retryable=[408,409,425,429].includes(response.status)||response.status>=500;
   }catch{/* Missing portrait or ambiguous delivery: use the existing bounded retry policy. */}
   const result=await server.rpc("ovr_driver_approval_email_finish",{
     p_user_id:userId,p_lease_id:job.lease_id,p_provider_email_id:providerId,p_retryable:retryable && !providerId,
   });
   if(result.error||result.data!==true)return reply(200,{sent:false,status:"retryable"});
   if(providerId)return reply(200,{sent:true,already_sent:false,status:"sent"});
   return reply(200,{sent:false,status:retryable?"retryable":"manual_review"});
 } catch {
   return reply(200,{sent:false,status:"retryable"});
 }
});
