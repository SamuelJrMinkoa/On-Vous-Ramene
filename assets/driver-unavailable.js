(()=>{
 const button=document.getElementById("driver-unavailable-confirm"),title=document.getElementById("driver-unavailable-title"),text=document.getElementById("driver-unavailable-text"),status=document.getElementById("driver-unavailable-status"),icon=document.getElementById("driver-unavailable-icon");
 const match=/^#token=([a-f0-9]{64})$/.exec(location.hash);let token=match?.[1]||null,pending=false;
 // Do not retain tokens in browser history, storage, URLs or telemetry.
 if(location.hash)history.replaceState(null,"",location.pathname);
 function finish(state){
  token=null;button.hidden=true;icon.textContent="✓";
  if(state==="success"){title.textContent="Vous êtes désormais indisponible";text.textContent="Votre profil chauffeur est désactivé pour les prochaines courses. Vous ne recevrez plus de nouvelles demandes ni leurs e-mails. Vos missions déjà attribuées restent inchangées.";}
  else{title.textContent="Lien déjà utilisé";text.textContent="Votre disponibilité a déjà été traitée via ce lien. Ouvrez votre espace chauffeur pour vérifier votre statut actuel.";}
  status.textContent="";
 }
 if(!token){button.hidden=true;title.textContent="Ce lien n’est pas disponible";text.textContent="Ouvrez votre espace chauffeur pour modifier votre disponibilité.";return;}
 button.disabled=false;
 button.addEventListener("click",async()=>{
  if(pending||!token)return;pending=true;button.disabled=true;status.textContent="Désactivation de votre disponibilité…";
  try{
   const cfg=window.OVR_SUPABASE_CONFIG;
   const headers={"Content-Type":"application/json"};if(cfg?.anonKey)headers.apikey=cfg.anonKey;
   const r=await fetch("https://wipiaowobcylrqqcpmlt.supabase.co/functions/v1/driver-mission-unavailable",{method:"POST",headers,body:JSON.stringify({token}),cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer"});
   const data=await r.json().catch(()=>({}));
   if(data.state==="success"||data.state==="already_used"){finish(data.state);return;}
   if(r.status>=500){status.textContent="Le service est momentanément indisponible. Réessayez.";return;}
   if(data.state==="unavailable"){token=null;button.hidden=true;title.textContent="Ce lien a expiré ou n’est plus disponible";text.textContent="Vous pouvez modifier votre disponibilité depuis votre espace chauffeur.";status.textContent="";return;}
   status.textContent=data.state==="rate_limited"?"Trop de tentatives. Réessayez dans quelques instants.":"La désactivation n’a pas été confirmée. Réessayez.";
  }catch{status.textContent="La désactivation n’a pas été confirmée. Réessayez.";}
  finally{pending=false;if(token)button.disabled=false;}
 });
})();
