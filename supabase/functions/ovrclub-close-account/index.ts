const allowed = new Set(["https://onvousramene.com", "https://www.onvousramene.com"]);
const fromEnv = (name: string) => Deno.env.get(name)?.trim() || "";
const hex = (bytes: Uint8Array) => Array.from(bytes, b=>b.toString(16).padStart(2,"0")).join("");
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
async function digest(user: string, token: string, code: string, secret: string) {
 const enc=new TextEncoder();
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode("ovrclub-close:v1:"+user+":"+token+":"+code))));
}
Deno.serve(async (request: Request)=>{
 const origin=request.headers.get("origin")||"";
 const reply=(status:number,body:Record<string,unknown>={})=>new Response(status===204?null:JSON.stringify(body),{status,headers:{
  "Content-Type":"application/json","Cache-Control":"no-store", "Vary":"Origin",
  "Access-Control-Allow-Origin":allowed.has(origin)?origin:"https://onvousramene.com",
  "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods":"POST, OPTIONS"
 }});
 if (!allowed.has(origin)) return reply(403,{status:"forbidden"});
 if (request.method==="OPTIONS") return reply(204);
 if (request.method!=="POST") return reply(405,{status:"invalid"});
 try {
  const base=fromEnv("SUPABASE_URL").replace(/\/$/,""), key=fromEnv("SUPABASE_SERVICE_ROLE_KEY"), anon=fromEnv("SUPABASE_ANON_KEY");
  const bearer=request.headers.get("authorization")||"";
  if(!/^Bearer [^\s]+$/i.test(bearer))return reply(401,{status:"sign_in"});
  if(!base||!key||!anon)return reply(503,{status:"unavailable"});
  const userRes=await fetch(base+"/auth/v1/user",{headers:{apikey:anon,authorization:bearer}});
  if(!userRes.ok)return reply(401,{status:"sign_in"});
  const user=await userRes.json();
  if(!uuid.test(user.id)||!user.email_confirmed_at)return reply(403,{status:"forbidden"});
  const rpc=(name:string,body:Record<string,unknown>,asUser=false)=>fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers:{
   apikey:asUser?anon:key,authorization:asUser?bearer:"Bearer "+key,"Content-Type":"application/json"
  },body:JSON.stringify(body)});
  // This user-authenticated RPC enforces the Club role and current MFA state.
  const access=await rpc("ovrclub_can_start_closure",{},true);
  if(!access.ok||await access.json()!==true)return reply(403,{status:"forbidden"});
  const raw=await request.text(); if(raw.length>1500)return reply(400,{status:"invalid"});
  const body=JSON.parse(raw);
  if(body.action==="start"){
   const email=typeof user.email==="string"?user.email.trim().toLowerCase():"";
   if(email.length>254||!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email))return reply(400,{status:"invalid"});
   const resend=fromEnv("RESEND_API_KEY");
   const shared=fromEnv("RESEND_FROM_EMAIL");
   const address=shared.match(/<([^>]+)>/)?.[1]||shared;
   const from=fromEnv("RESEND_FROM_PROFESSIONAL")||(address?"OVR Club <"+address+">":"");
   if(!resend||!from)return reply(503,{status:"unavailable"});
   const token=crypto.randomUUID(), code=hex(crypto.getRandomValues(new Uint8Array(4)));
   const prepared=await rpc("ovrclub_prepare_closure_code",{p_user:user.id,p_email:email,p_challenge:token,p_digest:await digest(user.id,token,code,key)});
   if(!prepared.ok)return reply(503,{status:"unavailable"});
   const state=await prepared.json();
   if(state!=="prepared")return reply(200,{status:state});
   const result=await fetch("https://api.resend.com/emails",{method:"POST",headers:{authorization:"Bearer "+resend,"Content-Type":"application/json","Idempotency-Key":"ovrclub-close/"+token},body:JSON.stringify({
    from,to:[email],subject:"OVR Club | Confirmation de fermeture",
    text:"Vous avez demandé la fermeture de votre accès OVR Club. Pour confirmer, saisissez ce code dans votre espace : "+code.toUpperCase()+"\n\nCe code expire dans 10 minutes. Si vous n’avez pas demandé cette fermeture, ignorez ce message. Votre compte myOVR n’est pas concerné."
   })});
   return result.ok?reply(200,{status:"sent",token}):reply(502,{status:"send_failed"});
  }
  if(body.action==="verify" && body.confirmation==="FERMER" && typeof body.token==="string" && uuid.test(body.token)&&typeof body.code==="string"&&/^[a-f0-9]{8}$/i.test(body.code.trim())){
   const token=body.token.toLowerCase(), code=body.code.trim().toLowerCase();
   const confirmed=await rpc("ovrclub_confirm_closure",{p_user:user.id,p_email:user.email,p_challenge:token,p_digest:await digest(user.id,token,code,key),p_confirmation:body.confirmation});
   if(!confirmed.ok)return reply(503,{status:"unavailable"});
   return reply(200,{status:await confirmed.json()});
  }
  return reply(400,{status:"invalid"});
 } catch {
  return reply(503,{status:"unavailable"});
 }
});
