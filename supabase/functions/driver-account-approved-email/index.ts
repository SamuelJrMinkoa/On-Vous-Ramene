import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const adminOrigin = "https://admin.onvousramene.com";
const subject = "Votre compte chauffeur OVR est validé";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const businessStatuses = new Set(["not_queued","manual_review","in_progress","retryable"]);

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
   const text="Bonjour "+job.first_name+",\n\nVotre compte chauffeur OVR est validé. Vous pouvez maintenant vous connecter à votre espace chauffeur : https://onvousramene.com/espace-chauffeur\n\nÀ bientôt,\nL’équipe On Vous Ramène";
   let providerId=null, retryable=true;
   try{
     const response=await fetch("https://api.resend.com/emails",{
       method:"POST",
       headers:{Authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":"ovr-driver-approved/"+job.delivery_id},
       body:JSON.stringify({from,to:[job.recipient_email],subject,text}),
       signal:AbortSignal.timeout(10000),
     });
     if(response.ok){
       const accepted=await response.json();
       if(typeof accepted?.id==="string"&&accepted.id.trim()&&accepted.id.length<=128)providerId=accepted.id;
     }else retryable=[408,409,425,429].includes(response.status)||response.status>=500;
   }catch{/* Ambiguous delivery: retry only under the same idempotency key and expiry policy. */}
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
