import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const adminOrigin = "https://admin.onvousramene.com";
const subject = "Nouvelle demande dans votre espace chauffeur OVR";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const businessStatuses = new Set(["not_queued","manual_review","in_progress","retryable","ineligible"]);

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
   let requestId;
   try{requestId=JSON.parse(data)?.request_id;}catch{return reply(400,{sent:false,error:"request"});}
   if(typeof requestId!=="string"||!uuid.test(requestId))return reply(400,{sent:false,error:"request"});
   const authSettings={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
   const userClient=createClient(url,anon,{auth:authSettings,global:{headers:{Authorization:token}}});
   const userResult=await userClient.auth.getUser(token.slice(7));
   if(userResult.error||!userResult.data?.user?.email_confirmed_at)return reply(401,{sent:false,error:"unauthorized"});
   const permitted=await userClient.rpc("is_ovr_admin");
   if(permitted.error||permitted.data!==true)return reply(403,{sent:false,error:"forbidden"});
   const server=createClient(url,service,{auth:authSettings});
   const claim=await server.rpc("ovr_driver_followup_email_claim",{p_request_id:requestId});
   if(claim.error||!claim.data)return reply(200,{sent:false,status:"retryable"});
   const job=claim.data;
   if(job.status==="sent")return reply(200,{sent:true,already_sent:true,status:"sent"});
   if(job.status!=="claimed")return reply(200,{sent:false,status:businessStatuses.has(job.status)?job.status:"retryable"});
   if(!uuid.test(job.lease_id)||typeof job.recipient_email!=="string")
     return reply(200,{sent:false,status:"retryable"});
   const text="Une demande d’informations a été faite sur votre profil. Merci de le consulter.\n\nhttps://onvousramene.com/espace-chauffeur\n\nL’équipe On Vous Ramène";
   const html=`<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nouvelle demande dans votre espace chauffeur OVR</title></head>
<body style="margin:0;padding:0;background-color:#f1f7f3;color:#142c23;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f7f3" style="background-color:#f1f7f3;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:560px;background-color:#ffffff;border:1px solid #dce9e0;border-radius:16px;">
<tr><td bgcolor="#153d30" style="padding:26px 28px;background-color:#153d30;color:#ffffff;border-radius:15px 15px 0 0;">
<p style="margin:0 0 9px;color:#d0eadd;font-size:13px;line-height:1.4;font-weight:bold;letter-spacing:1.2px;">OVR CHAUFFEUR</p>
<h1 style="margin:0;color:#ffffff;font-size:25px;line-height:1.24;">Nouvelle demande dans votre espace chauffeur</h1>
</td></tr>
<tr><td style="padding:28px;color:#142c23;">
<p style="margin:0 0 24px;font-size:16px;line-height:1.6;">Une demande d’informations a été faite sur votre profil. Merci de le consulter.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td bgcolor="#153d30" style="background-color:#153d30;border-radius:8px;">
<a href="https://onvousramene.com/espace-chauffeur" style="display:inline-block;padding:14px 18px;color:#ffffff;font-size:15px;font-weight:bold;line-height:1.35;text-decoration:none;">Ouvrir mon espace chauffeur</a>
</td></tr></table>
<p style="margin:25px 0 0;color:#35564a;font-size:14px;line-height:1.5;">L’équipe On Vous Ramène</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
   let providerId=null, retryable=true;
   try{
     const response=await fetch("https://api.resend.com/emails",{
       method:"POST",
       headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":"ovr-driver-followup/"+requestId.toLowerCase()},
       body:JSON.stringify({from,to:[job.recipient_email],subject,text,html}),
       signal:AbortSignal.timeout(10000),
     });
     if(response.ok){
       const accepted=await response.json();
       if(typeof accepted?.id==="string"&&accepted.id.trim()&&accepted.id.length<=128)providerId=accepted.id;
     }else retryable=[408,409,425,429].includes(response.status)||response.status>=500;
   }catch{/* Ambiguous delivery: retry only under the same idempotency key and expiry policy. */}
   const result=await server.rpc("ovr_driver_followup_email_finish",{
     p_request_id:requestId,p_lease_id:job.lease_id,p_provider_email_id:providerId,p_retryable:retryable && !providerId,
   });
   if(result.error||result.data!==true)return reply(200,{sent:false,status:"retryable"});
   if(providerId)return reply(200,{sent:true,already_sent:false,status:"sent"});
   return reply(200,{sent:false,status:retryable?"retryable":"manual_review"});
 } catch {
   return reply(200,{sent:false,status:"retryable"});
 }
});
