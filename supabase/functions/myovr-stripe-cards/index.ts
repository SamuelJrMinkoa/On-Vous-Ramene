import Stripe from 'npm:stripe@20.0.0';
import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {createCardService} from './service.mjs';

const key = Deno.env.get('MYOVR_STRIPE_LIVE_CARD_KEY') || '';
const url = Deno.env.get('SUPABASE_URL');
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const ready = /^(?:rk|sk)_live_/.test(key) && Boolean(url && secret);
const db = ready && url && secret ? createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}}) : null;
const stripe = ready ? new Stripe(key,{httpClient:Stripe.createFetchHttpClient(),timeout:8000,maxNetworkRetries:0}) : null;
const origins = new Set(['https://onvousramene.com','https://www.onvousramene.com']);
const mappingTable = 'myovr_stripe_card_customers';

Deno.serve(async (request: Request)=>{
 const origin=request.headers.get('origin')||'';
 const allowed=origins.has(origin);
 const headers={
  ...(allowed?{'Access-Control-Allow-Origin':origin}:{}),
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type',
  'Vary':'Origin','Cache-Control':'no-store','Content-Type':'application/json',
 };
 const json=(body:object,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(!allowed)return json({error:'forbidden'},403);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='POST')return json({error:'method'},405);
 const token=request.headers.get('authorization');
 if(!token?.startsWith('Bearer '))return json({error:'authentication_required'},401);
 if(!db||!stripe)return json({available:false});
 try{
  const {data,error}=await db.auth.getUser(token.slice(7));
  const account=data?.user;
  if(error||!account?.email_confirmed_at||!account.email)return json({error:'authentication_required'},401);
  const userId=account.id;
  const [profile,role]=await Promise.all([
   db.from('profiles').select('account_status').eq('id',userId).maybeSingle(),
   db.from('user_roles').select('role').eq('user_id',userId).eq('role','customer').maybeSingle(),
  ]);
  if(profile.error||role.error)return json({error:'unavailable'},503);
  if(profile.data?.account_status!=='active'||role.data?.role!=='customer')return json({error:'forbidden'},403);
  const reader=request.body?.getReader(); if(!reader)return json({error:'request'},400);
  let raw='',size=0; const decoder=new TextDecoder();
  while(true){ const chunk=await reader.read(); if(chunk.done)break; size+=chunk.value.byteLength;
   if(size>450){await reader.cancel();return json({error:'request'},400);}
   raw+=decoder.decode(chunk.value,{stream:true});
  }
  raw+=decoder.decode();
  let input;try{input=JSON.parse(raw);}catch{return json({error:'request'},400);}
  if(!input||Object.getPrototypeOf(input)!==Object.prototype||!['list','add','confirm'].includes(input.action))return json({error:'request'},400);
  const owner=await db.from(mappingTable).select('stripe_customer_id').eq('user_id',userId).maybeSingle();
  if(owner.error)return json({error:'unavailable'},503);
  const cards=createCardService(stripe,origin);
  let customerId=owner.data?.stripe_customer_id;
  if(input.action==='add'){
   if(!customerId){
    const customer=await cards.createCustomer(userId);
    const {error:linkError}=await db.from(mappingTable).upsert({user_id:userId,stripe_customer_id:customer},{onConflict:'user_id',ignoreDuplicates:true});
    if(linkError)return json({error:'unavailable'},503);
    const link=await db.from(mappingTable).select('stripe_customer_id').eq('user_id',userId).single();
    if(link.error||!link.data)return json({error:'unavailable'},503);
    customerId=link.data.stripe_customer_id;
   }
   return json({available:true,url:await cards.start(customerId)});
  }
  if(input.action==='confirm'){
   if(!customerId||!await cards.verify(customerId,input.sessionId))return json({error:'card_not_confirmed'},409);
  }
  return json({available:true,cards:customerId?await cards.list(customerId):[]});
 }catch(error){
  const e=error as {code?:string,statusCode?:number};
  const code=typeof e?.code==='string'&&/^[A-Za-z_]{1,50}$/.test(e.code)?e.code:null;
  console.error('myovr_card_setup_failed',JSON.stringify({code,status:Number(e?.statusCode)||null}));
  return json({error:'unavailable'},503);
 }
});
