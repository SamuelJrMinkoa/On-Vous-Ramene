import {createClient} from 'npm:@supabase/supabase-js@2';

const origins=new Set(['https://onvousramene.com','https://www.onvousramene.com']);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pathPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/portrait\.jpg$/i;
Deno.serve(async request=>{
  const origin=request.headers.get('Origin')||'';
  const headers=new Headers({
    'Cache-Control':'private, no-store',
    'Content-Type':'application/json; charset=utf-8',
    'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'
  });
  if(origins.has(origin)) headers.set('Access-Control-Allow-Origin',origin);
  const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(request.method!=='POST')return reply({error:'Méthode non autorisée.'},405);
  const jwt=request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if(!jwt)return reply({error:'Connexion requise.'},401);
  const url=Deno.env.get('SUPABASE_URL');
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if(!url||!key)return reply({error:'Service indisponible.'},503);
  let ids:unknown, contact=false;
  try {
    const body=await request.json();
    ids=body?.booking_ids;
    contact=body?.assigned_driver_contact===true;
  }
  catch { return reply({error:'Demande invalide.'},400); }
  if(!Array.isArray(ids)||ids.length<1||ids.length>50||(contact&&ids.length!==1)||!ids.every(id=>typeof id==='string'&&uuid.test(id)))
    return reply({error:'Demande invalide.'},400);
  try {
    const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const {data:{user},error:authError}=await client.auth.getUser(jwt);
    if(authError||!user||!user.email_confirmed_at)return reply({error:'Connexion requise.'},401);
    const {data,error}=contact
      ? await client.rpc('ovr_myovr_assigned_driver_contact',{p_owner:user.id,p_booking_id:ids[0].toLowerCase()})
      : await client.rpc('ovr_myovr_booking_chauffeurs',{p_owner:user.id,p_booking_ids:[...new Set(ids.map(id=>id.toLowerCase()))]});
    if(error||!Array.isArray(data))return reply({error:'Service indisponible.'},503);
    const valid=data.filter(row=>uuid.test(row.booking_id||'')&&pathPattern.test(row.portrait_path||'')&&
      typeof row.first_name==='string'&&row.first_name.trim().length>0&&row.first_name.length<=80);
    if(!valid.length)return reply({chauffeurs:[]});
    const {data:photos,error:photoError}=await client.storage.from('ovr-driver-portraits')
      .createSignedUrls([...new Set(valid.map(row=>row.portrait_path as string))],120);
    if(photoError||!Array.isArray(photos))return reply({error:'Service indisponible.'},503);
    const urls=new Map(photos.filter(item=>item.path&&item.signedUrl&&!item.error).map(item=>[item.path,item.signedUrl]));
    return reply({chauffeurs:valid.filter(row=>urls.has(row.portrait_path))
      .map(row=>({
        booking_id:row.booking_id,first_name:row.first_name,portrait_url:urls.get(row.portrait_path),
        ...(contact ? {
          license_years:Number.isInteger(row.license_years)&&row.license_years>=0&&row.license_years<=99 ? row.license_years : null,
          phone:typeof row.phone==='string'&&/^(?:\+[1-9][0-9]{7,14}|0[1-9][0-9]{8})$/.test(row.phone) ? row.phone : null
        } : {})
      }))});
  }catch { return reply({error:'Service indisponible.'},503); }
});
