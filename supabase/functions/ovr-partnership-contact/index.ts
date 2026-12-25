const ALLOWED = new Set(['https://onvousramene.com','https://www.onvousramene.com']);
const TO = 'contact@onvousramene.fr';
const SUBJECT = 'Construisons un partenariat — Nouvelle demande';
const fields = {name:['Nom et prénom',100],company:['Entreprise ou organisation',120],email:['E-mail',160],phone:['Téléphone',40],structure:['Type de structure',80],place:['Ville ou zone d’activité',120],message:['Proposition',1500]};
const choices = new Set(['','Bar, restaurant ou hôtel','Entreprise ou CSE','Assurance ou mutuelle','Organisateur d’événements','Association ou autre structure']);
const env = key => Deno.env.get(key)?.trim() || '';
async function readJSON(request) {
 const reader=request.body?.getReader(); if(!reader)throw new Error('body');
 const decoder=new TextDecoder('utf-8',{fatal:true});let buf='',size=0;
 for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();throw new Error('length');}buf+=decoder.decode(value,{stream:true});}
 return JSON.parse(buf+decoder.decode());
}
async function slot(key,value) {
 const enc=new TextEncoder();
 const h=await crypto.subtle.importKey('raw',enc.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const u=new Uint8Array(await crypto.subtle.sign('HMAC',h,enc.encode(value)));
 return ((u[0]<<8)+u[1])%2048;
}
export async function handle(req) {
 const origin=req.headers.get('origin') || '';
 const headers={'Cache-Control':'no-store','Vary':'Origin'};
 if(ALLOWED.has(origin))Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'apikey, content-type','Access-Control-Max-Age':'600'});
 const respond=(status,error,extra={})=>Response.json(error?{error}:{sent:true},{status,headers:{...headers,...extra}});
 if(!ALLOWED.has(origin))return respond(403,'origin');
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return respond(405,'method',{'Allow':'POST, OPTIONS'});
 let browserKeys=[];try{browserKeys=Object.values(JSON.parse(env('SUPABASE_PUBLISHABLE_KEYS')||'{}'));}catch{}
 const requestKey=req.headers.get('apikey')||'';
 if(!requestKey||![env('SUPABASE_ANON_KEY'),...browserKeys].includes(requestKey))return respond(401,'apikey');
 if(!/^application\/json(?:\s*;.*)?$/i.test(req.headers.get('content-type')||''))return respond(415,'content_type');
 let data;try{data=await readJSON(req);}catch{return respond(400,'invalid');}
 if(!data||typeof data!=='object'||Array.isArray(data)||data.website!==''||typeof data.requestId!=='string'||!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(data.requestId))return respond(400,'invalid');
 const v={};
 for(const [k,[,limit]] of Object.entries(fields)){
  const value=data[k];if(typeof value!=='string'||value.length>limit||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))return respond(400,'invalid');
  v[k]=value.trim();if(k!=='message'&&/[\r\n]/.test(v[k]))return respond(400,'invalid');
 }
 if(!v.name||!v.message||!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(v.email)||!choices.has(v.structure))return respond(400,'invalid');
 const service=env('SUPABASE_SERVICE_ROLE_KEY'), base=env('SUPABASE_URL'), resend=env('RESEND_API_KEY'), shared=env('RESEND_FROM_EMAIL');
 const mailbox=shared.match(/<([^>]+)>/)?.[1]||shared;
 const from=env('RESEND_FROM_PROFESSIONAL')||(mailbox?'OVR Club <'+mailbox+'>':'');
 if(!service||!base||!resend||!from)return respond(503,'unavailable');
 try{
  const ip=(req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'unknown').trim().slice(0,80);
  const [network,sender]=await Promise.all([slot(service,'network:'+ip),slot(service,'sender:'+v.email.toLowerCase())]);
  const quota=await fetch(base.replace(/\/$/,'')+'/rest/v1/rpc/ovr_partnership_consume_quota_v1',{method:'POST',headers:{apikey:service,authorization:'Bearer '+service,'Content-Type':'application/json'},body:JSON.stringify({p_network:network,p_sender:sender}),signal:AbortSignal.timeout(4000)});
  if(!quota.ok)return respond(503,'unavailable');
  if(await quota.json()!==true)return respond(429,'rate',{'Retry-After':'3600'});
  const text=Object.entries(fields).map(([k,[label]])=>label+' : '+(v[k]||'Non renseigné')).join('\n');
  const result=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:'Bearer '+resend,'Content-Type':'application/json','Idempotency-Key':'ovr-partnership/'+data.requestId.toLowerCase()},body:JSON.stringify({from,to:[TO],reply_to:v.email,subject:SUBJECT,text}),signal:AbortSignal.timeout(8000)});
  if(!result.ok||!(await result.json())?.id)return respond(502,'provider');
  return respond(200,null);
 }catch{return respond(503,'unavailable');}
}
if(typeof Deno!=='undefined')Deno.serve(handle);
