(() => {
 const byId=id=>document.getElementById(id);
 const logout=byId("driver-dash-logout"),badge=byId("driver-dash-badge"),heading=byId("driver-dash-heading");
 const status=byId("driver-dash-status"),photo=byId("driver-dash-replace-photo"),back=byId("driver-dash-return");
 const app=byId("driver-dash-app"),nav=byId("driver-dash-nav"),menu=byId("driver-dash-menu"),backdrop=byId("driver-dash-backdrop");
 const toggleMenu=opened=>{app.classList.toggle("sidebar-open",opened);menu.setAttribute("aria-expanded",String(opened));menu.setAttribute("aria-label",opened?"Fermer le menu":"Ouvrir le menu");backdrop.hidden=!opened;};
 menu.addEventListener("click",()=>toggleMenu(!app.classList.contains("sidebar-open")));backdrop.addEventListener("click",()=>toggleMenu(false));
 document.addEventListener("keydown",event=>{if(event.key==="Escape")toggleMenu(false);});
 const views=Array.from(document.querySelectorAll("[data-driver-view]"));
 let myovrRequests=null, driverDossier=null;
 for(const button of views)button.addEventListener("click",()=>{const view=button.dataset.driverView;
   if(view==="requests"&&!myovrRequests)return;
   document.querySelectorAll("[data-driver-panel]").forEach(panel=>{panel.hidden=panel.dataset.driverPanel!==view;});
   for(const link of views){link.classList.toggle("is-active",link===button);if(link===button)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");}
   toggleMenu(false);
   if(view==="requests")myovrRequests.refresh();
 });
 const cfg=window.OVR_SUPABASE_CONFIG;
 function unavailable(){heading.textContent="Accès indisponible";status.textContent="Votre profil n’a pas pu être vérifié. Réessayez depuis la connexion chauffeur.";back.hidden=false;}
 if(!cfg?.url||!cfg?.anonKey||!window.supabase){unavailable();return;}
 const client=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{storageKey:"ovr-driver-"+new URL(cfg.url).hostname+"-auth",detectSessionInUrl:false}});
 const go=()=>{driverDossier?.stop();myovrRequests?.stop();myovrRequests=null;location.replace("/espace-chauffeur");};
 client.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT")go();});
 logout.addEventListener("click",async()=>{
 if(logout.disabled||!await (window.OVRConfirmLogout?.ask({scope:"driver",trigger:logout}) ?? window.confirm("Confirmer la déconnexion de votre espace chauffeur ?")))return;
 logout.disabled=true;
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
   logout.hidden=false;nav.hidden=false;badge.hidden=false;badge.dataset.state=data.state;
   window.OVRMemberFollowup?.start({client,userId:sessionInfo.session.user?.id,scope:"driver",onLogout:go});
   byId("driver-dash-email").textContent=sessionInfo.session.user?.email||"Non renseignée";
   byId("driver-dash-profile-state").textContent={active:"Actif",pending:"En attente de validation OVR",suspended:"Suspendu"}[data.state];
   if(data.state==="suspended"){
      badge.textContent="Profil suspendu";heading.textContent="Votre accès chauffeur est suspendu";status.textContent="Contactez OVR pour en savoir plus.";return;
   }
   driverDossier=window.OVRDriverSelfDossier?.attach(client,sessionInfo.session.user?.id);
   if(data.state==="pending")window.OVRDriverLicenseUpload?.mount(client);
   if(data.state==="pending"&&data.photo_status==="rejected"){
     badge.textContent="Action requise";heading.textContent="Votre photo doit être remplacée";
     status.textContent=data.photo_reason?"Motif : "+data.photo_reason:"Ajoutez une nouvelle photo pour que nous puissions valider votre profil.";
     photo.hidden=false;return;
   }
   if(data.state==="pending"){
     badge.textContent="En attente de validation OVR";heading.textContent="Votre dossier a bien été reçu";
     const justSent=data.photo_status==="pending"&&new URLSearchParams(location.search).get("photo")==="transmise";
     status.textContent=justSent?"Votre nouvelle photo a été transmise. OVR va l’examiner ; votre dossier est en attente de validation.":"L’équipe OVR vérifie votre profil. Vous recevrez un e-mail dès qu’il sera validé.";
     if(justSent){const url=new URL(location.href);url.searchParams.delete("photo");history.replaceState(history.state,"",url);}
     return;
   }
   badge.textContent="Profil actif";heading.textContent="Votre compte chauffeur est validé";status.textContent="Bienvenue dans votre espace chauffeur OVR.";
   if(typeof window.createOvrMyovrRequests==="function"){
     myovrRequests=window.createOvrMyovrRequests(client,go,sessionInfo.session.user?.id);
     myovrRequests.start();
   }
  }catch{unavailable();}
 })();
})();