(() => {
 const byId=id=>document.getElementById(id);
 const logout=byId("driver-dash-logout"),badge=byId("driver-dash-badge"),heading=byId("driver-dash-heading");
 const status=byId("driver-dash-status"),photo=byId("driver-dash-replace-photo"),back=byId("driver-dash-return");
 const validation=byId("driver-dash-validation"),dismissValidation=byId("driver-validation-dismiss");
 let validationKey=null,validationActive=false,noticeClosed=false;
 async function saveNoticeDismissal(){
   if(!validationActive)return;
   noticeClosed=true;validation.hidden=true;
   if(validationKey)try{localStorage.setItem(validationKey,"dismissed");}catch{}
   try{await client.rpc("ovr_driver_dismiss_activation_notice");}catch{}
 }
 dismissValidation.addEventListener("click",()=>void saveNoticeDismissal());
 const app=byId("driver-dash-app"),nav=byId("driver-dash-nav"),menu=byId("driver-dash-menu"),backdrop=byId("driver-dash-backdrop");
 const toggleMenu=opened=>{app.classList.toggle("sidebar-open",opened);menu.setAttribute("aria-expanded",String(opened));menu.setAttribute("aria-label",opened?"Fermer le menu":"Ouvrir le menu");backdrop.hidden=!opened;};
 menu.addEventListener("click",()=>toggleMenu(!app.classList.contains("sidebar-open")));backdrop.addEventListener("click",()=>toggleMenu(false));
 document.addEventListener("keydown",event=>{if(event.key==="Escape")toggleMenu(false);});
 const views=Array.from(document.querySelectorAll("[data-driver-view]"));
 let myovrRequests=null, driverDossier=null, driverDocuments=null, driverMissionAlerts=null,driverSecurity=null,driverHistory=null,driverAccountSettings=null,driverAttestation=null,driverAvailability=null;
 function openView(view){
   const button=views.find(el=>el.dataset.driverView===view)||(view.startsWith("tip-")?views.find(el=>el.dataset.driverView==="home"):byId(view==="attestation"?"driver-documents-nav":view==="inspection"?"driver-dash-missions-nav":"driver-dash-settings-nav"));
   if(view==="requests"&&!myovrRequests)return;
   if(view==="missions"&&!myovrRequests)return;
   if(view==="history"&&!driverHistory)return;
   document.querySelectorAll("[data-driver-panel]").forEach(panel=>{panel.hidden=panel.dataset.driverPanel!==view;});
   for(const link of views){link.classList.toggle("is-active",link===button);if(link===button)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");}
   toggleMenu(false);
   window.scrollTo({top:0,behavior:"instant"});
   if(view==="requests")myovrRequests.refresh();
   if(view==="history")driverHistory?.refresh();
   if(view==="missions")myovrRequests?.refresh();
   if(view==="attestation")driverAttestation?.load();
 }
 for(const button of views)button.addEventListener("click",()=>openView(button.dataset.driverView));
 for(const button of document.querySelectorAll("[data-driver-settings-link]"))button.addEventListener("click",()=>openView(button.dataset.driverSettingsLink));
 byId("driver-settings-signout").addEventListener("click",()=>logout.click());
 byId("driver-documents-complete").addEventListener("click",()=>openView("documents"));
 window.addEventListener("ovr:driver-attestation-open",()=>openView("attestation"));
 window.addEventListener("ovr:driver-inspection-open",()=>openView("inspection"));
 const cfg=window.OVR_SUPABASE_CONFIG;
 function unavailable(){heading.textContent="Accès indisponible";status.textContent="Votre profil n’a pas pu être vérifié. Réessayez depuis la connexion chauffeur.";back.hidden=false;}
 if(!cfg?.url||!cfg?.anonKey||!window.supabase){unavailable();return;}
 const client=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{storageKey:"ovr-driver-"+new URL(cfg.url).hostname+"-auth",detectSessionInUrl:false}});
 const go=()=>{window.OVRDriverTripInspection?.stop();driverAvailability?.stop();driverAttestation?.stop();driverAccountSettings?.stop();driverHistory?.stop();driverSecurity?.stop();driverMissionAlerts?.stop();driverDocuments?.stop();driverDossier?.stop();myovrRequests?.stop();myovrRequests=null;location.replace("/espace-chauffeur");};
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
   byId("driver-security-email").textContent=byId("driver-dash-email").textContent;
   byId("driver-dash-profile-state").textContent={active:"Actif",pending:"En attente de validation OVR",suspended:"Suspendu"}[data.state];
   driverDocuments=window.OVRDriverDocuments?.mount(client,data.state);
   driverAttestation=window.OVRDriverAttestation?.mount(client,()=>driverDocuments?.refresh());
   driverAccountSettings=window.OVRDriverAccountSettings?.attach(client,data.state,()=>location.replace("/espace-chauffeur?compte=ferme"));
   if(data.state==="suspended"){
      badge.textContent="Profil suspendu";heading.textContent="Votre accès chauffeur est suspendu";status.textContent="Contactez OVR pour en savoir plus.";return;
   }
   driverSecurity=window.OVRDriverAccountSecurity?.mount(client,data.secret_enabled);
   driverDossier=window.OVRDriverSelfDossier?.attach(client,sessionInfo.session.user?.id);

   byId("driver-documents-complete").hidden=data.state!=="pending";
   if(data.state==="pending"&&data.photo_status==="rejected"){
     badge.textContent="Action requise";heading.textContent="Votre photo doit être remplacée";
     status.textContent=data.photo_reason?"Motif : "+data.photo_reason:"Ajoutez une nouvelle photo pour que nous puissions valider votre profil.";
     photo.hidden=false;return;
   }
   if(data.state==="pending"){
     badge.textContent="En attente de validation OVR";heading.textContent="Votre dossier a bien été reçu";
     const justSent=data.photo_status==="pending"&&new URLSearchParams(location.search).get("photo")==="transmise";
     status.textContent=justSent?"Votre nouvelle photo a été transmise. OVR va l’examiner ; votre dossier est en attente de validation.":"Complétez vos documents pour que l’équipe OVR valide définitivement votre profil. Vous recevrez un e-mail une fois votre dossier validé.";
     if(justSent){const url=new URL(location.href);url.searchParams.delete("photo");history.replaceState(history.state,"",url);}
     return;
   }
   badge.textContent="Profil actif";heading.textContent="Votre compte chauffeur est activé";status.textContent="Bienvenue dans votre espace chauffeur OVR.";
   driverMissionAlerts=window.OVRDriverMissionAlerts?.mount(client);
   driverHistory=window.OVRDriverMissionHistory?.mount(client);
   if(driverHistory)byId("driver-dash-history-nav").hidden=false;
   validationActive=true;validation.dataset.state="active";dismissValidation.hidden=false;
   const driverId=sessionInfo.session.user?.id;
   if(typeof driverId==="string"&&/^[0-9a-f-]{36}$/i.test(driverId))validationKey="ovr-driver-validation-v1:"+driverId;
   validation.hidden=true;
   let dismissed=false;
   if(validationKey)try{dismissed=localStorage.getItem(validationKey)==="dismissed";}catch{}
   if(dismissed){void saveNoticeDismissal();}
   else {
     try{
       const r=await client.rpc("ovr_driver_activation_notice_status");
       if(!r.error&&r.data?.dismissed===false&&!noticeClosed)validation.hidden=false;
       if(!r.error&&r.data?.dismissed===true&&validationKey)try{localStorage.setItem(validationKey,"dismissed");}catch{}
     }catch{}
   }
   if(typeof window.createOvrMyovrRequests==="function"){
     myovrRequests=window.createOvrMyovrRequests(client,go,sessionInfo.session.user?.id);
     myovrRequests.start();
     byId("driver-dash-missions-nav").hidden=false;
     driverAvailability=window.OVRDriverAvailability?.mount(client,online=>{
       const live=byId("driver-live-feed"),off=byId("driver-live-offline"),indicator=live?.querySelector(".driver-live-indicator");
       if(live)live.dataset.online=String(online);app.dataset.available=String(online);
       const subtitle=byId("driver-live-page-subtitle");if(subtitle)subtitle.textContent=online?"Demandes myOVR · actualisation toutes les 3 secondes":"Profil indisponible · aucune nouvelle demande";
       if(off)off.hidden=online;
       if(indicator)indicator.textContent=online?"En direct":"En pause";
       myovrRequests?.refresh();
     });
   }
  }catch{unavailable();}
 })();
})();