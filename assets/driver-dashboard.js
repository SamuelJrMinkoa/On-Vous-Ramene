(() => {
 const byId=id=>document.getElementById(id);
 const logout=byId("driver-dash-logout"),badge=byId("driver-dash-badge"),heading=byId("driver-dash-heading");
 const status=byId("driver-dash-status"),photo=byId("driver-dash-replace-photo"),back=byId("driver-dash-return");
 const validation=byId("driver-dash-validation"),dismissValidation=byId("driver-validation-dismiss"),reopenValidation=byId("driver-validation-reopen");
 let validationKey=null,validationActive=false;
 function toggleValidation(open,persist){
   if(!validationActive)return;
   validation.hidden=!open;reopenValidation.hidden=open;
   if(persist&&validationKey)try{localStorage.setItem(validationKey,open?"open":"dismissed");}catch{}
 }
 dismissValidation.addEventListener("click",()=>toggleValidation(false,true));
 reopenValidation.addEventListener("click",()=>toggleValidation(true,true));
 const app=byId("driver-dash-app"),nav=byId("driver-dash-nav"),menu=byId("driver-dash-menu"),backdrop=byId("driver-dash-backdrop");
 const toggleMenu=opened=>{app.classList.toggle("sidebar-open",opened);menu.setAttribute("aria-expanded",String(opened));menu.setAttribute("aria-label",opened?"Fermer le menu":"Ouvrir le menu");backdrop.hidden=!opened;};
 menu.addEventListener("click",()=>toggleMenu(!app.classList.contains("sidebar-open")));backdrop.addEventListener("click",()=>toggleMenu(false));
 document.addEventListener("keydown",event=>{if(event.key==="Escape")toggleMenu(false);});
 const views=Array.from(document.querySelectorAll("[data-driver-view]"));
 let myovrRequests=null, driverDossier=null, driverDocuments=null, driverMissionAlerts=null;
 function openView(view){
   const button=views.find(el=>el.dataset.driverView===view)||byId("driver-dash-settings-nav");
   if(view==="requests"&&!myovrRequests)return;
   document.querySelectorAll("[data-driver-panel]").forEach(panel=>{panel.hidden=panel.dataset.driverPanel!==view;});
   for(const link of views){link.classList.toggle("is-active",link===button);if(link===button)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");}
   toggleMenu(false);
   if(view==="requests")myovrRequests.refresh();
 }
 for(const button of views)button.addEventListener("click",()=>openView(button.dataset.driverView));
 for(const button of document.querySelectorAll("[data-driver-settings-link]"))button.addEventListener("click",()=>openView(button.dataset.driverSettingsLink));
 byId("driver-settings-signout").addEventListener("click",()=>logout.click());
 byId("driver-documents-complete").addEventListener("click",()=>openView("documents"));
 const cfg=window.OVR_SUPABASE_CONFIG;
 function unavailable(){heading.textContent="Accès indisponible";status.textContent="Votre profil n’a pas pu être vérifié. Réessayez depuis la connexion chauffeur.";back.hidden=false;}
 if(!cfg?.url||!cfg?.anonKey||!window.supabase){unavailable();return;}
 const client=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{storageKey:"ovr-driver-"+new URL(cfg.url).hostname+"-auth",detectSessionInUrl:false}});
 const go=()=>{driverMissionAlerts?.stop();driverDocuments?.stop();driverDossier?.stop();myovrRequests?.stop();myovrRequests=null;location.replace("/espace-chauffeur");};
 client.auth.onAuthStateChange((event)=>{if(event==="SIGNED_OUT")go();});
 logout.addEventListener("click",async()=>{
 if(logout.disabled||!await (window.OVRConfirmLogout?.ask({scope:"driver",trigger:logout}) ?? window.confirm("Confirmer la déconnexion de votre espace chauffeur ?")))return;
 logout.disabled=true;
 try{const r=await client.auth.signOut({scope:"local"});if(r.error)throw r.error;go();}
 catch{status.textContent="Déconnexion impossible. Réessayez.";logout.disabled=false;}});
 const secretCard=byId("driver-dash-secret"), secretStatus=byId("driver-dash-secret-status");
 const secretEnable=byId("driver-dash-secret-enable"), secretDisable=byId("driver-dash-secret-disable");
 function displaySecret(enabled){
   secretCard.hidden=false;
   secretStatus.textContent=enabled?"La question secrète est activée.":"La question secrète est désactivée. Vous pouvez l’activer quand vous voulez.";
   secretEnable.hidden=enabled;secretDisable.hidden=!enabled;
 }
 secretDisable.addEventListener("click",async()=>{
   if(secretDisable.disabled||!window.confirm("Désactiver la question secrète de votre compte chauffeur ?"))return;
   secretDisable.disabled=true;
   try{
     const {data,error}=await client.rpc("ovr_driver_secret_disable");
     if(error||data!==true)throw error||new Error();
     displaySecret(false);
   }catch{secretStatus.textContent="Impossible de désactiver la question. Reconnectez-vous, puis réessayez.";}
   finally{secretDisable.disabled=false;}
 });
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
   if(data.state==="suspended"){
      badge.textContent="Profil suspendu";heading.textContent="Votre accès chauffeur est suspendu";status.textContent="Contactez OVR pour en savoir plus.";return;
   }
   if(typeof data.secret_enabled==="boolean")displaySecret(data.secret_enabled);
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
   badge.textContent="Profil actif";heading.textContent="Votre compte chauffeur est validé";status.textContent="Bienvenue dans votre espace chauffeur OVR.";
   driverMissionAlerts=window.OVRDriverMissionAlerts?.mount(client);
   validationActive=true;validation.dataset.state="active";dismissValidation.hidden=false;
   const driverId=sessionInfo.session.user?.id;
   if(typeof driverId==="string"&&/^[0-9a-f-]{36}$/i.test(driverId))validationKey="ovr-driver-validation-v1:"+driverId;
   let dismissed=false;
   if(validationKey)try{dismissed=localStorage.getItem(validationKey)==="dismissed";}catch{}
   toggleValidation(!dismissed,false);
   if(typeof window.createOvrMyovrRequests==="function"){
     myovrRequests=window.createOvrMyovrRequests(client,go,sessionInfo.session.user?.id);
     myovrRequests.start();
   }
  }catch{unavailable();}
 })();
})();