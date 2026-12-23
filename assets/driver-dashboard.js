(() => {
 const byId=id=>document.getElementById(id);
 const logout=byId("driver-dash-logout"),badge=byId("driver-dash-badge"),heading=byId("driver-dash-heading");
 const status=byId("driver-dash-status"),photo=byId("driver-dash-replace-photo"),back=byId("driver-dash-return");
 const cfg=window.OVR_SUPABASE_CONFIG;
 function unavailable(){heading.textContent="Accès indisponible";status.textContent="Votre profil n’a pas pu être vérifié. Réessayez depuis la connexion chauffeur.";back.hidden=false;}
 if(!cfg?.url||!cfg?.anonKey||!window.supabase){unavailable();return;}
 const client=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{storageKey:"ovr-driver-"+new URL(cfg.url).hostname+"-auth",detectSessionInUrl:false}});
 const go=()=>location.replace("/espace-chauffeur");
 logout.addEventListener("click",async()=>{logout.disabled=true;
 try{const r=await client.auth.signOut({scope:"local"});if(r.error)throw r.error;go();}
 catch{status.textContent="Déconnexion impossible. Réessayez.";logout.disabled=false;}});
 (async()=>{
  try {
   const {data:sessionInfo,error:sessionError}=await client.auth.getSession();
   if(sessionError)throw sessionError;
   if(!sessionInfo?.session){go();return;}
   const {data,error}=await client.rpc("ovr_driver_profile_self");
   if(error)throw error;
   if(!data||["secret_setup","secret_required"].includes(data.state)||!["pending","active","suspended"].includes(data.state)){go();return;}
   logout.hidden=false;badge.hidden=false;badge.dataset.state=data.state;
   if(data.state==="suspended"){
      badge.textContent="Profil suspendu";heading.textContent="Votre accès chauffeur est suspendu";status.textContent="Contactez OVR pour en savoir plus.";return;
   }
   if(data.state==="pending"&&data.photo_status==="rejected"){
     badge.textContent="Action requise";heading.textContent="Votre photo doit être remplacée";
     status.textContent=data.photo_reason?"Motif : "+data.photo_reason:"Ajoutez une nouvelle photo pour que nous puissions valider votre profil.";
     photo.hidden=false;return;
   }
   if(data.state==="pending"){
     badge.textContent="En attente de validation OVR";heading.textContent="Votre dossier a bien été reçu";
     status.textContent="L’équipe OVR vérifie votre profil. Vous recevrez un e-mail dès qu’il sera validé.";return;
   }
   badge.textContent="Profil actif";heading.textContent="Votre compte chauffeur est validé";status.textContent="Bienvenue dans votre espace chauffeur OVR.";
  }catch{unavailable();}
 })();
})();