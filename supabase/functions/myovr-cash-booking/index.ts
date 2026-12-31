import {createClient} from 'npm:@supabase/supabase-js@2.49.4';
import {rings} from './region.ts';
import {verifyCashRoute} from './route.mjs';
const env=(k:string)=>Deno.env.get(k)||'';
const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
const key=env('GEOAPIFY_API_KEY');
const allowed=new Set(['https://onvousramene.com','https://www.onvousramene.com']);
const fields=['p_service_type','p_origin_label','p_destination_label','p_origin_point','p_destination_point','p_route_geometry','p_distance_meters','p_duration_seconds','p_pickup_at','p_vehicle_id','p_allow_foldable_transport','p_additional_info','p_terms_accepted','p_terms_version','p_privacy_accepted','p_privacy_version'];
const uuid=(a:unknown)=>typeof a==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(a);
Deno.serve(async(req)=>{
 const origin=req.headers.get('origin')||'',headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':allowed.has(origin)?origin:'https://onvousramene.com','Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
 const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST'||(origin&&!allowed.has(origin)))return reply({error:'Accès indisponible.'},403);
 const bearer=req.headers.get('authorization');if(!bearer?.startsWith('Bearer '))return reply({error:'Reconnectez-vous à myOVR.'},401);
 try{
  const {data,error}=await db.auth.getUser(bearer.slice(7)),user=data?.user;
  if(error||!user?.id||!user.email_confirmed_at)return reply({error:'Compte myOVR vérifié requis.'},401);
  const text=await req.text();if(text.length>1100000)return reply({error:'Demande trop volumineuse.'},413);
  let input;try{input=JSON.parse(text)}catch{return reply({error:'Demande invalide.'},400)}
  const args=input?.booking;if(!args||typeof args!=='object'||Array.isArray(args)||!uuid(input.idempotencyKey)||!['personal_return','vehicle_only'].includes(args.p_service_type)||!Number.isInteger(args.p_duration_seconds)||args.p_duration_seconds<=0||args.p_duration_seconds>=3000||!uuid(args.p_vehicle_id)||!fields.every(f=>Object.hasOwn(args,f)))return reply({error:'Demande invalide.'},400);
  const clean=Object.fromEntries(fields.map(f=>[f,args[f]]));
  // Existing authenticated customer quote, same tariff as the map and Stripe checkout.
  const authenticated=createClient(env('SUPABASE_URL'),env('SUPABASE_PUBLISHABLE_KEY')||env('SUPABASE_ANON_KEY'),{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
  if(!key)return reply({error:'Vérification du trajet momentanément indisponible.'},503);
  const r=await verifyCashRoute({args:clean,key,rings,quote:async(duration:number)=>{const q=await authenticated.rpc('quote_my_ovr_booking',{p_service_type:clean.p_service_type,p_duration_seconds:duration});if(q.error)throw Error();return q.data;}});
  if(r.error)return reply({error:r.error},422);
  const booked=await db.rpc('create_my_ovr_cash_booking',{...r.verified,p_idempotency_key:input.idempotencyKey,p_user:user.id});
  if(booked.error||!booked.data?.id)return reply({error:'La demande en espèces n’a pas pu être enregistrée. Vérifiez vos réservations avant de réessayer.'},409);
  return reply(booked.data);
 }catch{return reply({error:'Le service est momentanément indisponible. Réessayez.'},503)}
});
