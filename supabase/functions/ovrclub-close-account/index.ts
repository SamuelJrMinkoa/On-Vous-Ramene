import { createClient } from "npm:@supabase/supabase-js@2";

const origins = new Set(["https://onvousramene.com", "https://www.onvousramene.com", "https://admin.onvousramene.com"]);
const reasons = new Set(["not_using","price","technical","unsatisfied","privacy","other","no_answer"]);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const bytes = new TextEncoder();

async function digest(secret: string, user: string, challenge: string, email: string, code: string) {
  const key = await crypto.subtle.importKey("raw",bytes.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature = await crypto.subtle.sign("HMAC",key,bytes.encode(JSON.stringify(["club-close",user,challenge,email.toLowerCase(),code])));
  return [...new Uint8Array(signature)].map(n=>n.toString(16).padStart(2,"0")).join("");
}

async function send(email:string, apiKey:string, sender:string, id:string, subject:string, lines:string[]) {
  const address=sender.match(/<([^>]+)>/)?.[1] || sender;
  const html='<div style="font:16px Arial;color:#242018;background:#f8f3e7;padding:24px"><div style="max-width:540px;margin:auto;background:white;border:1px solid #c7a453;border-radius:16px;overflow:hidden"><div style="background:#191713;color:#f0d78f;padding:20px;text-align:center;font-size:22px;font-weight:bold">OVR Club</div><div style="padding:24px">'+lines.map(line=>'<p>'+line+'</p>').join("")+'</div></div></div>';
  try {
    return (await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+apiKey,"Content-Type":"application/json","Idempotency-Key":id},body:JSON.stringify({from:"OVR Club <"+address+">",to:[email],subject,html,text:lines.join("\n\n")}),signal:AbortSignal.timeout(9000)})).ok;
  } catch { return false; }
}

Deno.serve(async request=>{
  const origin=request.headers.get("origin") || "";
  const headers=new Headers({"Cache-Control":"no-store","Content-Type":"application/json"});
  if(origins.has(origin)) {
    headers.set("Access-Control-Allow-Origin",origin);
    headers.set("Vary","Origin");
    headers.set("Access-Control-Allow-Headers","authorization,apikey,content-type,x-client-info");
    headers.set("Access-Control-Allow-Methods","OPTIONS,POST");
  }
  const out=(body:Record<string,unknown>|null,status=200)=>new Response(body===null?null:JSON.stringify(body),{status,headers});
  if(origin&&!origins.has(origin))return out({error:"Origine non autorisée."},403);
  if(request.method==="OPTIONS")return out(null,204);
  if(request.method!=="POST")return out({error:"Méthode non autorisée."},405);
  const token=(request.headers.get("Authorization")||"").match(/^Bearer\s+(\S+)$/i)?.[1];
  if(!token)return out({error:"Reconnectez-vous à OVR Club."},401);
  let body;
  try {body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw Error();}
  catch {return out({error:"Requête invalide."},400);}
  if(!["request_code","delete","release_closed","admin_delete"].includes(body.action))return out({error:"Action invalide."},400);
  if(body.action==="delete"&&(body.confirmation!=="SUPPRIMER"||typeof body.challenge!=="string"||!uuid.test(body.challenge)||typeof body.code!=="string"||!/^\d{8}$/.test(body.code)||!reasons.has(body.reason)))return out({error:"Vérifiez le motif, le code à 8 chiffres et la confirmation."},400);

  const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY"), secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const apiKey=Deno.env.get("RESEND_API_KEY"), sender=Deno.env.get("RESEND_FROM_EMAIL");
  if(!url||!anon||!secret)return out({error:"La suppression sécurisée est temporairement indisponible."},503);
  try {
    const options={auth:{persistSession:false,autoRefreshToken:false}};
    const session=createClient(url,anon,{...options,global:{headers:{Authorization:"Bearer "+token}}});
    const service=createClient(url,secret,options);
    const {data:{user},error:authError}=await session.auth.getUser(token);
    if(authError||!user?.email||!user.email_confirmed_at)return out({error:"Reconnectez-vous avec votre adresse e-mail vérifiée."},401);
    const email=user.email;
    async function release(userId:string|null,businessId:string|null) {
      const lookup=await service.rpc("ovrclub_closed_identity_for_release",{p_user:userId,p_business:businessId});
      if(lookup.error||!lookup.data)return "pending";
      if(lookup.data.status!=="eligible")return lookup.data.status;
      if(!uuid.test(lookup.data.user_id))return "pending";
      try {
        const {error}=await service.auth.admin.deleteUser(lookup.data.user_id,true);
        return error?"pending":"released";
      } catch {return "pending";}
    }
    if(body.action==="release_closed"){
      const allowed=await session.rpc("ovrclub_closed_identity_self_can_release");
      if(allowed.data!==true||allowed.error)return out({error:"Compte Club fermé et session vérifiée requis."},403);
      return out({releaseStatus:await release(user.id,null)});
    }
    if(body.action==="admin_delete"){
      if(typeof body.businessId!=="string"||!uuid.test(body.businessId)||body.confirmation!=="SUPPRIMER"||typeof body.reason!=="string")return out({error:"Confirmez la suppression de ce compte Club."},400);
      const decision=await session.rpc("ovrclub_admin_delete_account",{p_business:body.businessId,p_confirmation:body.confirmation,p_reason:body.reason});
      if(decision.error||!["deleted","closed"].includes(decision.data))return out({error:"La suppression n’a pas été confirmée. Vérifiez vos droits et le compte sélectionné."},403);
      return out({deleted:true,releaseStatus:await release(null,body.businessId)});
    }
    if(!apiKey||!sender)return out({error:"L’envoi de votre code est temporairement indisponible."},503);
    const access=await session.rpc("ovrclub_can_start_closure");
    if(access.error||access.data!==true)return out({error:"Ce compte ne peut pas effectuer cette action. Reconnectez-vous à OVR Club."},403);

    if(body.action==="request_code") {
      const challenge=crypto.randomUUID();
      const value=new Uint32Array(1);
      do {crypto.getRandomValues(value);} while(value[0]>=4200000000);
      const code=String(value[0]%100000000).padStart(8,"0");
      const claim=await service.rpc("ovrclub_prepare_closure_code",{p_user:user.id,p_email:email,p_challenge:challenge,p_digest:await digest(secret,user.id,challenge,email,code)});
      if(claim.data==="too_soon")return out({error:"Attendez une minute avant de demander un autre code."},429);
      if(claim.error||claim.data!=="prepared")return out({error:"Impossible de préparer le code pour ce compte."},409);
      const sent=await send(email,apiKey,sender,"club-delete-code/"+challenge,"OVR Club : votre code de suppression",["Pour supprimer votre compte OVR Club, saisissez ce code dans votre espace :",code,"Ce code expire après 10 minutes. Si vous n’avez pas demandé la suppression, ignorez ce message."]);
      if(!sent) {
        await service.rpc("ovrclub_clear_unsent_closure_code",{p_user:user.id,p_challenge:challenge});
        return out({error:"L’e-mail n’a pas pu être envoyé. Réessayez."},502);
      }
      return out({challenge});
    }

    const deletion=await service.rpc("ovrclub_confirm_deletion",{p_user:user.id,p_email:email,p_challenge:body.challenge,p_digest:await digest(secret,user.id,body.challenge,email,body.code),p_confirmation:body.confirmation,p_reason:body.reason});
    if(deletion.error)return out({error:"La suppression n’a pas pu être confirmée. Réessayez."},503);
    if(deletion.data==="closed")return out({deleted:true,releaseStatus:await release(user.id,null)});
    if(deletion.data!=="deleted") {
      const errors:Record<string,string>={expired:"Le code a expiré. Demandez-en un autre.",wrong_code:"Le code est incorrect.",too_many_attempts:"Trop de tentatives. Demandez un nouveau code."};
      return out({error:errors[deletion.data]||"La suppression n’a pas été effectuée."},deletion.data==="too_many_attempts"?429:400);
    }
    const releaseStatus=await release(user.id,null);
    const next=releaseStatus==="released"?"Vous pouvez utiliser à nouveau cette adresse pour vous inscrire.":releaseStatus==="retained"?"Vos autres accès OVR sont conservés.":"L’adresse n’a pas encore pu être libérée. Contactez OVR si elle reste bloquée.";
    await send(email,apiKey,sender,"club-account-deleted/"+user.id,"Suppression de votre compte OVR Club",["L’accès à votre compte OVR Club est supprimé.","Cette action n’annule pas les réservations existantes.",next]);
    return out({deleted:true,releaseStatus});
  } catch {return out({error:"La suppression n’a pas pu être confirmée. Réessayez."},503);}
});
