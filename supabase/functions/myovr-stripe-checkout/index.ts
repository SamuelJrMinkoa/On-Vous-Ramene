import Stripe from 'npm:stripe@20.0.0';
import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {createCheckoutService,idOK} from './checkout.mjs';
import {serverQuote} from './verify-route.mjs';

const env = (key: string) => Deno.env.get(key) || '';
const mode = env('MYOVR_CHECKOUT_MODE');
const live = mode === 'live';
const key = env('MYOVR_CHECKOUT_STRIPE_KEY');
const signing = env('MYOVR_CHECKOUT_SIGNING_SECRET');
const account = env('MYOVR_CHECKOUT_STRIPE_ACCOUNT');
const routingKey = env('GEOAPIFY_API_KEY');
const active = env('MYOVR_CHECKOUT_ENABLED') === 'true' && (!live || env('MYOVR_CHECKOUT_PRICE_POLICY') === 'booking_quote');
const project = new URL(env('SUPABASE_URL')).hostname.split('.')[0];
const homepage = live ? 'https://onvousramene.com' : env('MYOVR_CHECKOUT_TEST_ORIGIN');
const supportedTestOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::[0-9]+)?$/.test(homepage) ||
  /^https:\/\/[a-z0-9-]+\.netlify\.app$/.test(homepage);
const origins = new Set(live ? [homepage,'https://www.onvousramene.com'] : supportedTestOrigin ? [homepage] : []);
const safeMode = (live && project === 'wipiaowobcylrqqcpmlt') ||
  (mode === 'test' && project !== 'wipiaowobcylrqqcpmlt' && supportedTestOrigin);
const configured = safeMode && new RegExp('^(rk|sk)_'+mode+'_').test(key) && signing.startsWith('whsec_') && /^acct_[A-Za-z0-9]+$/.test(account);
const stripe = configured ? new Stripe(key,{httpClient:Stripe.createFetchHttpClient(),timeout:8000,maxNetworkRetries:1}) : null;
const db = createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
const service = stripe && createCheckoutService({stripe,db,live,base:homepage,expectedAccount:account});
let checkedUntil = 0;
async function available() {
  if (!service || !active || !routingKey) return false;
  if (checkedUntil > Date.now()) return true;
  if (!await service.checkAccount()) return false;
  checkedUntil=Date.now()+60_000;
  return true;
}
async function boundedBody(request: Request, max: number) {
  const body=request.body?.getReader();
  if (!body) return '';
  const decoder=new TextDecoder();
  let total=0,out='';
  for (;;) {
    const {done,value}=await body.read();
    if (done) return out+decoder.decode();
    total+=value.byteLength;
    if(total>max){await body.cancel(); throw new Error('body_size');}
    out+=decoder.decode(value,{stream:true});
  }
}
Deno.serve(async (request: Request) => {
  const origin=request.headers.get('origin') || '';
  const allowed=origins.has(origin);
  const headers={...(allowed?{'Access-Control-Allow-Origin':origin}:{}),'Vary':'Origin',
    'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Content-Type':'application/json'};
  const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
  if (new URL(request.url).searchParams.get('webhook') === '1') {
    if (request.method !== 'POST') return json({},405);
    if (!service || !stripe) return json({},503);
    let event;
    try {
      event=await stripe.webhooks.constructEventAsync(await boundedBody(request,256_000),
        request.headers.get('stripe-signature')||'',signing,300,Stripe.createSubtleCryptoProvider());
    } catch { return json({},400); }
    try { if(!await service.checkAccount(false)) return json({},503); await service.event(event); return json({received:true}); }
    catch { console.error('myovr_checkout_webhook_retry',event.type); return json({},503); }
  }
  if (!allowed) return json({},403);
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
  if (request.method!=='POST') return json({},405);
  const bearer=request.headers.get('authorization');
  if(!bearer?.startsWith('Bearer '))return json({},401);
  const {data,error}=await db.auth.getUser(bearer.slice(7));
  if(error || !data.user?.email_confirmed_at)return json({},401);
  const user=data.user.id;
  let input;
  try { input=JSON.parse(await boundedBody(request,512)); } catch { return json({},400); }
  try {
    if(input?.action==='available')return json({available:await available()});
    if(!service || !idOK(input?.bookingId))return json({status:'unavailable'});
    if(input.action==='start' && await available()) {
      const authenticated=createClient(env('SUPABASE_URL'),env('SUPABASE_PUBLISHABLE_KEY')||env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
      const current=await authenticated.from('customer_bookings').select('service_type, payment_status, status, pickup_at, origin_point, destination_point, estimated_price_cents')
        .eq('id',input.bookingId).eq('user_id',user).maybeSingle();
      if(current.error)return json({status:'unavailable'});
      const row=current.data;
      if(!row || !['personal_return','vehicle_only'].includes(row.service_type) || !['pending_payment','pending_validation','under_review'].includes(row.status) ||
         Date.parse(row.pickup_at)<=Date.now()+45*60_000)return json({status:'ineligible'});
      if(row.payment_status==='due_on_site' || (row.status==='pending_payment'&&row.payment_status==='pending_online')) {
        const verified=await serverQuote({record:row,key:routingKey,quote:async(duration:number)=>{
          let quote=await authenticated.rpc('quote_my_ovr_booking_snapshot',{p_booking_id:input.bookingId,p_duration_seconds:duration});
          // Transitional compatibility only before the tariff migration is applied.
          if(quote.error?.code==='PGRST202') quote=await authenticated.rpc('quote_my_ovr_booking',{p_service_type:row.service_type,p_duration_seconds:duration});
          if(quote.error)throw new Error('quote_unavailable');
          return quote.data;
        }});
        if(verified===null)return json({status:'unavailable'});
        if(!verified)return json({status:'quote_changed'});
      } else if(row.payment_status!=='checkout_open') {
        return json({status:'ineligible'});
      }
      return json(await service.start(input.bookingId,user));
    }
    if(input.action==='status' || input.action==='abandon')return json(await service.status(input.bookingId,user,input.action==='abandon'));
    return json({status:'unavailable'});
  } catch {
    console.error('myovr_checkout_request_failed');
    return json({status:'unavailable'});
  }
});
