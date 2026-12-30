(() => {
 const byId = id => document.getElementById(id);
 const codeForm = byId("driver-invite-code"), profileForm = byId("driver-invite-profile"), authForm = byId("driver-invite-auth");
 const secretFields=byId("driver-optional-secret-fields");
 const passwordInput=byId("driver-create-password"), passwordEye=byId("driver-create-password-eye");
 const setPasswordShown=(shown)=>{passwordInput.type=shown?"text":"password";passwordEye.dataset.visible=String(shown);passwordEye.setAttribute("aria-label",shown?"Masquer le mot de passe":"Afficher le mot de passe");};
 passwordEye.addEventListener("click",()=>setPasswordShown(passwordInput.type==="password"));
 function syncOptionalSecret(){
   const enabled=authForm.elements.useSecret.checked;
   secretFields.hidden=!enabled;
   for(const field of [authForm.elements.secretQuestion,authForm.elements.secretAnswer]){
     field.disabled=!enabled;field.required=enabled;
   }
   if(!enabled)authForm.elements.secretAnswer.value="";
 }
 authForm.elements.useSecret.addEventListener("change",syncOptionalSecret);
 syncOptionalSecret();
 const notice = byId("driver-invite-status");
 const photoForm=byId("driver-invite-photo"), preview=byId("driver-photo-preview");
 const photoButton=photoForm.querySelector("button");
 let photo=null, previewURL=null, photoVersion=0, retake=false;
 const welcome = byId("driver-invite-welcome"), emailForm = byId("driver-invite-email");
 const cfg = window.OVR_SUPABASE_CONFIG;
 if (!cfg?.url || !cfg?.anonKey || !window.supabase) {
   welcome.hidden = true; notice.textContent = "Le service est momentanément indisponible."; return;
 }
 const client = window.supabase.createClient(cfg.url, cfg.anonKey, {auth:{storageKey:"ovr-driver-" + new URL(cfg.url).hostname + "-auth",detectSessionInUrl:false}});
 // The SDK handles the normal myOVR session. Never copy or read its tokens ourselves.
 const customerClient=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
 const clubClient=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{
   storageKey:"ovr-professional-"+new URL(cfg.url).hostname.split(".")[0]+"-auth-token",
   persistSession:true,autoRefreshToken:true,detectSessionInUrl:false
 }});
 let memoryClient=null;
 const getMemoryClient=()=>memoryClient??=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{
   storageKey:"ovr-myovr-link-memory-"+new URL(cfg.url).hostname,persistSession:false,autoRefreshToken:true,detectSessionInUrl:false
 }});
 const googlePendingKey="ovr-driver-google-pending";
 let googleClient=null;
 function getGoogleClient(){
   return googleClient??=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{
     storageKey:"ovr-driver-myovr-google-"+new URL(cfg.url).hostname,
     storage:window.sessionStorage,flowType:"pkce",
     persistSession:true,autoRefreshToken:true,detectSessionInUrl:false
   }});
 }
 let code,email,firstName,lastName,accountMode="new",linkedCustomer=null,pendingCustomer=null,validatedInviteEmail=null;
 let separateFrom="", previousInvite=null;
 function showSeparateMode(from=""){
   separateFrom=from;
   byId("driver-separate-note").hidden=!from;
   byId("driver-separate-back").hidden=!from;
   byId("driver-invite-email-title").textContent=from?"Adresse du compte chauffeur séparé":"Quelle est votre adresse e-mail ?";
 }
 let activeStep="welcome", returnToAuth=false, afterLicense="missions";
 const proofKey="ovr-driver-application-proof-v1";
 const proofTtl=30*60*1000;
 const newProof=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
 function clearProof(){try{sessionStorage.removeItem(proofKey);}catch{}}
 function saveProof(owner,proof){try{sessionStorage.setItem(proofKey,JSON.stringify({owner,proof,until:Date.now()+proofTtl}));}catch{}}
 function readProof(owner){
   try{
     const data=JSON.parse(sessionStorage.getItem(proofKey)||"null");
     if(data?.owner===owner&&data.until>Date.now()&&/^[0-9a-f]{32}$/.test(data.proof))return data.proof;
   }catch{}
   return null;
 }
 const isPhotoRetake=new URLSearchParams(location.search).get("photo")==="remplacer";
 const passwordForm=byId("driver-invite-password"),passwordField=byId("driver-create-password-field");
 const showAccountMode=mode=>{
   accountMode=mode;
   passwordField.hidden=mode==="existing";passwordInput.disabled=mode==="existing";passwordInput.required=mode!=="existing";
   passwordInput.value="";
 };
 const accountLogin=byId("driver-myovr-login"),accountConfirm=byId("driver-myovr-confirm"),recoveryForm=byId("driver-myovr-recovery");
 const normalizeEmail=value=>typeof value==="string"?value.trim().toLowerCase():"";
 async function verifiedOvrAccount(authClient, expectedEmail) {
   const result=await authClient.auth.getUser();
   const user=result.data?.user;
   const ownEmail=normalizeEmail(user?.email);
   if(result.error||!user?.id||!user.email_confirmed_at||!ownEmail||ownEmail!==expectedEmail)return null;
   const ownRole=await authClient.rpc("ovr_driver_link_account_kind_self");
   let kind=ownRole.data;
   if(ownRole.error){
     if(!["PGRST202","42883"].includes(ownRole.error.code))throw ownRole.error;
     // Safe compatibility before the additive Club RPC: only the already-supported myOVR role.
     const previous=await authClient.rpc("ovr_myovr_profile_self_for_driver");
     if(previous.error)throw previous.error;
     kind=previous.data===true?"personal":null;
   }
   return ["personal","professional"].includes(kind)?{authClient,user,email:ownEmail,kind}:null;
 }
 async function storedOvrAccount(expectedEmail){
   const sources=[[customerClient,"personal"],[clubClient,"professional"]];
   if(googleClient||sessionStorage.getItem("ovr-driver-myovr-google-"+new URL(cfg.url).hostname))sources.unshift([getGoogleClient(),"personal"]);
   const results=await Promise.allSettled(sources.map(async ([authClient,expectedKind])=>{
     const {data}=await authClient.auth.getSession();
     if(normalizeEmail(data?.session?.user?.email)!==expectedEmail)return null;
     const account=await verifiedOvrAccount(authClient,expectedEmail);
     return account?.kind===expectedKind?account:null;
   }));
   return results.find(result=>result.status==="fulfilled"&&result.value)?.value||null;
 }
 function presentCustomer(account){
   pendingCustomer=account;
   const portal=account.kind==="professional"?"OVR Club":"myOVR";
   byId("driver-linked-account-title").textContent="Souhaitez-vous ajouter un espace chauffeur à votre compte "+portal+" ?";
   showStep("accountConfirm");
 }
 function showNeutral(errorMessage=""){
   showSeparateMode("");previousInvite=null;
   pendingCustomer=null;linkedCustomer=null;resetInviteForIdentity();email=null;
   showAccountMode("new");
   showStep("email");
   if(errorMessage)report(errorMessage);
 }
 function resetInviteForIdentity(){
   clearProof();code=null;validatedInviteEmail=null;codeForm.elements.code.value="";
   for(const form of [profileForm,addressForm,licenseForm,missionForm,dayForm,periodForm,onCallForm,areaForm,mobilityForm,photoForm,passwordForm,authForm])form.reset();
   firstName=lastName=null;photoVersion++;photo=null;photoButton.disabled=true;showPreview(null);
   returnToAuth=false;afterLicense="missions";customDays.hidden=true;byId("driver-days-count").textContent="Aucun jour sélectionné";syncPeriods();
 }
 function prefillField(form,name,value){
   const field=form.elements[name], clean=typeof value==="string"?value.trim():"";
   if(field && !field.value.trim() && clean && (field.maxLength<0||clean.length<=field.maxLength))field.value=clean;
 }
 async function prefillOwnProfile(account){
   try{
     const {data,error}=await account.authClient.from("profiles")
       .select("first_name,last_name,home_address").eq("id",account.user.id).maybeSingle();
     if(error||!data||linkedCustomer?.user?.id!==account.user.id||linkedCustomer?.email!==account.email)return;
     prefillField(profileForm,"firstName",data.first_name);
     prefillField(profileForm,"lastName",data.last_name);
     const raw=typeof data.home_address==="string"?data.home_address.trim():"";
     if(!raw)return;
     const home=raw.replace(/[, ]+France\s*$/i,"").trim();
     const match=home.match(/^(.+?)[,\s]+([0-9]{5})\s+([\p{L}][\p{L}\s'’.-]{0,89})$/u);
     if(match&&match[1].trim().length>=2&&match[3].trim().length>=2){
       prefillField(addressForm,"street",match[1].trim());
       prefillField(addressForm,"postalCode",match[2]);
       prefillField(addressForm,"city",match[3].trim());
     }else prefillField(addressForm,"street",raw);
   }catch{/* No prefill when the source cannot be verified; all fields remain editable. */}
 }
 function advanceAfterAccount(){
   if(validatedInviteEmail===email&&code){afterInvite();return;}
   showStep("code");
 }
 async function assertLinkedCustomer(){
   if(!linkedCustomer)return null;
   const fresh=await verifiedOvrAccount(linkedCustomer.authClient,linkedCustomer.email);
   if(!fresh||fresh.user.id!==linkedCustomer.user.id||fresh.email!==linkedCustomer.email||fresh.kind!==linkedCustomer.kind)return null;
   return fresh;
 }
 const report = msg => { notice.textContent = msg; };
 function lock(form, locked) { form.querySelectorAll("button").forEach(button => {button.disabled = locked;}); }

 const addressForm=byId("driver-invite-address"),licenseForm=byId("driver-invite-license");
 const missionForm=byId("driver-invite-missions"),dayForm=byId("driver-invite-days"),periodForm=byId("driver-invite-periods");
 const onCallForm=byId("driver-invite-oncall"),areaForm=byId("driver-invite-area"),mobilityForm=byId("driver-invite-mobility");
 const steps={welcome,accountLogin,accountConfirm,recovery:recoveryForm,email:emailForm,code:codeForm,profile:profileForm,address:addressForm,license:licenseForm,missions:missionForm,days:dayForm,periods:periodForm,oncall:onCallForm,area:areaForm,mobility:mobilityForm,password:passwordForm,auth:authForm,photo:photoForm};
 onCallForm.addEventListener("submit",event=>{event.preventDefault();if(!onCallForm.reportValidity())return;showStep("area");});
 areaForm.addEventListener("submit",event=>{event.preventDefault();if(!areaForm.reportValidity()||areaForm.elements.area.value.trim().length<2){report("Indiquez au moins une commune ou un secteur.");return;}showStep("mobility");});
 mobilityForm.addEventListener("submit",event=>{event.preventDefault();if(!mobilityForm.reportValidity())return;showStep("photo");});
 const getChoices=(form,name)=>Array.from(form.querySelectorAll('input[name="'+name+'"]:checked'),el=>el.value);
 for(const [form,name,next,message] of [
   [missionForm,"mission","days","Choisissez au moins un type de mission."],
   [periodForm,"period","oncall","Choisissez au moins un moment de la journée."]
 ])form.addEventListener("submit",event=>{event.preventDefault();if(!getChoices(form,name).length){report(message);return;}showStep(next);});
 const periodAll=byId("driver-period-all"),periodCount=byId("driver-period-count");
 const periodInputs=Array.from(periodForm.querySelectorAll('input[name="period"]'));
 function syncPeriods(){
   const count=periodInputs.filter(input=>input.checked).length;
   const all=count===periodInputs.length&&count>0;
   periodAll.setAttribute("aria-pressed",String(all));
   periodAll.querySelector("small").textContent=all?"Tous les moments sont sélectionnés":"Sélectionner tous les moments";
   periodCount.textContent=count ? count+(count===1?" moment sélectionné":" moments sélectionnés") : "Aucun moment sélectionné";
 }
 periodAll.addEventListener("click",()=>{
   const selectAll=periodInputs.some(input=>!input.checked);
   periodInputs.forEach(input=>{input.checked=selectAll;});syncPeriods();report("");saveLocalDraft();
 });
 periodForm.addEventListener("change",()=>{syncPeriods();report("");});
 const customDays=byId("driver-custom-days");
 const getDriverDays=()=>({week:["mon","tue","wed","thu","fri"],weekend:["sat","sun"]})[dayForm.elements.dayMode.value] || getChoices(dayForm,"day");
 dayForm.addEventListener("change",()=>{
   customDays.hidden=dayForm.elements.dayMode.value!=="custom";
   const count=getChoices(dayForm,"day").length;
   byId("driver-days-count").textContent=count ? count+(count===1?" jour sélectionné":" jours sélectionnés") : "Aucun jour sélectionné";
   report("");
 });
 dayForm.addEventListener("submit",event=>{event.preventDefault();if(!dayForm.reportValidity())return;if(!getDriverDays().length){report("Choisissez au moins un jour.");return;}showStep("periods");});

 const draftKey="ovr-driver-local-draft-v1";
 const draftTimeout=30*60*1000;
 const draftSteps=["email","accountLogin","code","profile","address","license","missions","days","periods","oncall","area","mobility","photo","password","auth"];
 const fieldNames={
   email:["email"],profile:["firstName","lastName"],address:["street","city","postalCode"],license:["licenseYears"],
   missions:["mission"],days:["dayMode","day"],periods:["period"],oncall:["onCall"],
   area:["area"],mobility:["mobility"],auth:["useSecret","secretQuestion"]
 };
 function clearLocalDraft(){try{sessionStorage.removeItem(draftKey);}catch{} clearProof();}
 function saveLocalDraft(){
   if(isPhotoRetake||activeStep==="welcome")return;
   const step=activeStep==="recovery"?"accountLogin":draftSteps.includes(activeStep)?activeStep:"code";
   if(code&&validatedInviteEmail===email)saveProof(email,code);
   const fields={};
   for(const [name,keys] of Object.entries(fieldNames)){
     fields[name]={};
     for(const key of keys){
       const inputs=Array.from(steps[name].querySelectorAll('[name="'+key+'"]'));
       if(!inputs.length)continue;
       fields[name][key]=["checkbox","radio"].includes(inputs[0].type)
         ?inputs.filter(i=>i.checked).map(i=>i.value)
         :inputs[0].value.slice(0,254);
     }
   }
   if(normalizeEmail(fields.email.email)!==email){
     // An unsubmitted email edit cannot move another candidate’s draft.
     if(step==="email"){
       try{sessionStorage.setItem(draftKey,JSON.stringify({time:Date.now(),step,fields:{email:fields.email},separateFrom}));}catch{}
     }
     return;
   }
   try{sessionStorage.setItem(draftKey,JSON.stringify({time:Date.now(),step,fields,mode:accountMode,returnToAuth,afterLicense,separateFrom}));}catch{}
 }
 async function restoreLocalDraft(){
   let saved;
   try{saved=JSON.parse(sessionStorage.getItem(draftKey)||"null");}catch{clearLocalDraft();return;}
   if(!saved||!draftSteps.includes(saved.step)||!Number.isFinite(saved.time)||Date.now()-saved.time>draftTimeout||saved.time>Date.now()){clearLocalDraft();return;}
   for(const [name,keys] of Object.entries(fieldNames)){
     for(const key of keys){
       const value=saved.fields?.[name]?.[key];
       for(const input of steps[name].querySelectorAll('[name="'+key+'"]')){
         if(["checkbox","radio"].includes(input.type)){if(Array.isArray(value))input.checked=value.includes(input.value);}
         else if(typeof value==="string")input.value=value.slice(0,254);
       }
     }
   }
   email=normalizeEmail(emailForm.elements.email.value);
   showSeparateMode(normalizeEmail(saved.separateFrom).slice(0,254));
   firstName=profileForm.elements.firstName.value.trim();
   lastName=profileForm.elements.lastName.value.trim();
   showAccountMode(saved.mode==="existing"?"existing":"new");
   returnToAuth=saved.returnToAuth===true;
   afterLicense=saved.afterLicense==="auth"?"auth":"missions";
   syncPeriods();
   syncOptionalSecret();
   dayForm.dispatchEvent(new Event("change"));
   const restoredStep=email&&(saved.step!=="password"||accountMode!=="existing")?saved.step:"email";
   if(restoredStep==="auth")returnToAuth=true;
   if(restoredStep==="accountLogin")showOvrLogin();else showStep(restoredStep);
   if(restoredStep==="email")return;
   const restoredEmail=email, restoredProof=readProof(email);
   if(restoredProof){
     try{
       const {data,error}=await client.rpc("ovr_driver_invite_check",{p_email:restoredEmail,p_code:restoredProof});
       if(email!==restoredEmail||activeStep!==restoredStep)return;
       if(error){report("Le brouillon est rétabli. La vérification de l’invitation est indisponible pour le moment.");return;}
       if(data!==true){code=null;clearProof();report("Le brouillon est rétabli, mais cette invitation n’est plus valide. Demandez un nouveau code à OVR.");return;}
       code=restoredProof;validatedInviteEmail=restoredEmail;
       if(accountMode==="existing"){
         const linked=await storedOvrAccount(restoredEmail);
         if(email!==restoredEmail||activeStep!==restoredStep)return;
         linkedCustomer=linked;
       }
       if(activeStep==="code"){await routeRedeemedInvite(currentLinkedAccount());return;}
     }catch{report("Le brouillon est rétabli. La vérification de l’invitation est indisponible pour le moment.");return;}
   }
   if(activeStep===restoredStep)showStep(restoredStep);
   if(restoredStep==="accountLogin")return;
   report(restoredStep==="auth"
     ?validatedInviteEmail===email?"Brouillon repris. Joignez à nouveau votre photo pour terminer.":"Brouillon repris. Pour terminer, une invitation valide et votre photo sont nécessaires."
     :"Brouillon repris dans cet onglet.");
 }
 async function resumeInvitation(){
   returnToAuth=true;
   if(accountMode==="existing"){
     linkedCustomer=linkedCustomer||await storedOvrAccount(email);
     if(!linkedCustomer){showOvrLogin("Reconnectez-vous pour reprendre votre inscription.");return;}
   }
   const proof=code||readProof(email);
   if(proof){
     try{
       const {data,error}=await client.rpc("ovr_driver_invite_check",{p_email:email,p_code:proof});
       if(error){report("La vérification de l’invitation est indisponible. Réessayez.");return;}
       if(data===true){code=proof;validatedInviteEmail=email;await routeRedeemedInvite(currentLinkedAccount());return;}
     }catch{report("La vérification de l’invitation est indisponible. Réessayez.");return;}
     code=null;clearProof();
   }
   showStep("code");
   report("Si votre invitation a déjà été validée dans un autre onglet, demandez un nouveau code à OVR.");
 }
 document.querySelector("#driver-invite-flow").addEventListener("input",saveLocalDraft);
 document.querySelector("#driver-invite-flow").addEventListener("change",saveLocalDraft);
 window.addEventListener("pagehide",()=>{if(!localDraftFinished)saveLocalDraft();});
 let localDraftFinished=false;
 function finishLocalDraft(){localDraftFinished=true;clearLocalDraft();}

 const resumeRequired=byId("driver-resume-required"), submitApplication=authForm.querySelector('button[type="submit"]');
 resumeRequired.addEventListener("click",async()=>{
   if(!code||validatedInviteEmail!==email){await resumeInvitation();return;}
   if(!photo){showStep("photo");report("Joignez de nouveau votre portrait pour terminer.");return;}
   showStep("password");
 });
 passwordForm.addEventListener("submit",event=>{
   event.preventDefault();
   if(!passwordForm.reportValidity()||passwordInput.value.length<12){report("Choisissez un mot de passe de 12 caractères minimum.");return;}
   showStep("auth");
 });
 function currentLinkedAccount(){return accountMode==="existing"&&linkedCustomer;}
 async function routeRedeemedInvite(linked){
   if(!linked){
     const hint=await client.rpc("ovr_driver_invite_account_state",{p_email:email,p_code:code});
     if(hint.error){report("La vérification est indisponible. Réessayez.");return;}
     if(hint.data==="existing"){
       if(separateFrom){showStep("email");report("Cette adresse est déjà associée à un compte OVR. Choisissez une autre adresse et le code d’invitation correspondant.");}
       else showOvrLogin("Choisissez de relier votre compte OVR ou de continuer avec un compte chauffeur séparé.");
       return;
     }
     if(hint.data!=="new"){report("Cette invitation n’est plus valide. Demandez un nouveau code à OVR.");return;}
   }
   afterInvite();
 }
 function afterInvite(){
   if(!returnToAuth){showStep("profile");return;}
   if(!photo){showStep("photo");report("Joignez de nouveau votre portrait pour revenir à la dernière étape.");return;}
   showStep("auth");
 }
 function showStep(key) {
   activeStep=key;
   const hasProof=!!(code&&validatedInviteEmail===email);
   const codeField=codeForm.elements.code;
   codeField.required=!hasProof;
   codeField.closest("label").hidden=hasProof;
   codeForm.querySelector('button[type="submit"]').textContent=hasProof?"Continuer":"Vérifier le code";
   const mustResume=key==="auth"&&returnToAuth&&(!code||validatedInviteEmail!==email||!photo||(accountMode==="new"&&passwordInput.value.length<12));
   resumeRequired.hidden=!mustResume;
   submitApplication.hidden=mustResume;
   for(const [name,step] of Object.entries(steps))step.hidden=name!==key;
   byId("driver-invite-myovr-connect").hidden=Boolean(separateFrom);
   if(key!=="password")setPasswordShown(false);
   report("");
   const el=steps[key].querySelector("input:not(:disabled),button:not(:disabled)");
   el?.focus();
   saveLocalDraft();
 }
 document.querySelectorAll("[data-driver-back]").forEach(button=>button.addEventListener("click",()=>{
   if(retake && button.dataset.driverBack==="mobility"){location.href="/espace-chauffeur";return;}
   if(button.dataset.driverBack==="beforeCode"||button.dataset.driverBack==="afterCode"){showStep(button.dataset.driverBack==="afterCode"?"code":linkedCustomer?"accountConfirm":"email");return;}
   if(button.dataset.driverBack==="beforeLicense"){showStep(afterLicense==="auth"?"auth":"address");return;}
   if(button.dataset.driverBack==="beforeSecret"){showStep(accountMode==="existing"?"photo":"password");return;}
   if(button.dataset.driverBack==="accountLogin"){showOvrLogin();return;}
   showStep(button.dataset.driverBack);
 }));
 byId("driver-invite-next").addEventListener("click",()=>showStep("email"));
 function showOvrLogin(message=""){
   accountLogin.elements.email.value=email||normalizeEmail(emailForm.elements.email.value);
   accountLogin.elements.password.value="";
   showStep("accountLogin");
   if(message)report(message);
 }
 document.querySelectorAll("[data-driver-separate]").forEach(button=>button.addEventListener("click",()=>{
   const from=normalizeEmail(pendingCustomer?.email||email||emailForm.elements.email.value);
   if(!from){showStep("email");return;}
   const proof=validatedInviteEmail===from?code:readProof(from);
   previousInvite=proof?{email:from,proof,expires:Date.now()+proofTtl}:null;
   showSeparateMode(from);
   pendingCustomer=null;linkedCustomer=null;
   accountLogin.elements.password.value="";
   showAccountMode("new");
   emailForm.elements.email.value="";
   showStep("email");
 }));
 byId("driver-separate-back").addEventListener("click",()=>{
   const from=separateFrom;
   if(!from)return;
   const savedProof=readProof(from) || (previousInvite?.email===from&&previousInvite.expires>Date.now()?previousInvite.proof:null);
   if(email!==from)resetInviteForIdentity();
   email=from;emailForm.elements.email.value=from;
   if(savedProof){code=savedProof;validatedInviteEmail=from;saveProof(from,code);}
   previousInvite=null;
   showSeparateMode("");showOvrLogin();
 });
 byId("driver-invite-myovr-connect").addEventListener("click",()=>showOvrLogin());
 function getLinkEmail(){
   const input=accountLogin.elements.email;
   if(!input.reportValidity())return "";
   const entered=normalizeEmail(input.value);
   if(entered===email)return entered;
   emailForm.elements.email.value=entered;
   showStep("email");report("Validez de nouveau cette adresse pour continuer.");
   return "";
 }
 byId("driver-myovr-google").addEventListener("click",async()=>{
   const expected=getLinkEmail();
   if(!expected)return;
   accountLogin.elements.password.value="";
   lock(accountLogin,true);report("Redirection vers Google…");
   try {
     saveLocalDraft();
     sessionStorage.setItem(googlePendingKey,String(Date.now()+10*60*1000));
     const {error}=await getGoogleClient().auth.signInWithOAuth({provider:"google",options:{
       redirectTo:new URL("/espace-personnel.html",location.origin).href,
       queryParams:{prompt:"select_account",login_hint:expected}
     }});
     if(error)throw error;
   } catch {
     try{sessionStorage.removeItem(googlePendingKey);}catch{}
     report("La connexion Google n’est pas disponible pour le moment. Réessayez.");
     lock(accountLogin,false);
   }
 });
 window.addEventListener("pageshow",event=>{
   if(!event.persisted)return;
   try{sessionStorage.removeItem(googlePendingKey);}catch{}
   lock(accountLogin,false);report("");
 });
 byId("driver-myovr-forgot").addEventListener("click",()=>{
   const expected=getLinkEmail();
   if(!expected)return;
   accountLogin.elements.password.value="";
   recoveryForm.elements.email.value=expected;
   showStep("recovery");
 });
 recoveryForm.addEventListener("submit",async event=>{
   event.preventDefault();
   if(!email||normalizeEmail(recoveryForm.elements.email.value)!==email)return;
   lock(recoveryForm,true);report("Envoi du lien…");
   try{
     const redirectTo=new URL("/reinitialiser-mot-de-passe.html?space=customer&from=chauffeur",location.origin).href;
     const {error}=await customerClient.auth.resetPasswordForEmail(email,{redirectTo});
     if(error&&Number(error.status)!==404)throw error;
     report("Si cette adresse correspond à un compte myOVR, vous recevrez un lien de réinitialisation. Pensez à vérifier vos indésirables.");
   }catch{
     report("Le lien n’a pas pu être envoyé pour le moment. Réessayez dans quelques instants.");
   }finally{lock(recoveryForm,false);}
 });
 async function resumeMyOvrGoogle(params){
   const returnedCode=params.get("code");
   history.replaceState(null,"",location.pathname);
   let pending=0;
   try{pending=Number(sessionStorage.getItem(googlePendingKey));sessionStorage.removeItem(googlePendingKey);}catch{}
   if(!email||activeStep!=="accountLogin"||!(pending>Date.now())){
     report("La demande Google a expiré. Reprenez l’inscription pour réessayer.");return;
   }
   if(!returnedCode){report("La connexion Google a été annulée ou n’a pas abouti. Vous pouvez réessayer.");return;}
   lock(accountLogin,true);report("Vérification de votre compte Google…");
   try {
     const authClient=getGoogleClient();
     const result=await authClient.auth.exchangeCodeForSession(returnedCode);
     if(result.error||!result.data?.session){report("La connexion Google n’a pas pu être vérifiée. Réessayez.");return;}
     const fresh=await verifiedOvrAccount(authClient,email);
     if(!fresh||fresh.kind!=="personal"){
       await authClient.auth.signOut({scope:"local"});
       report("Choisissez le compte Google déjà associé à votre compte myOVR, avec la même adresse e-mail.");
       return;
     }
     presentCustomer(fresh);
   }catch{report("La connexion Google n’a pas pu être vérifiée. Réessayez.");}
   finally{lock(accountLogin,false);}
 }
 byId("driver-myovr-check-session").addEventListener("click",async()=>{
   lock(accountLogin,true);
   try{
     const customer=await storedOvrAccount(email);
     if(customer&&customer.email===email)presentCustomer(customer);else report("Aucune session OVR vérifiée ne correspond à cette adresse. Connectez-vous au bon portail avec la même adresse et validez la connexion.");
   }catch{report("La connexion n’a pas pu être vérifiée. Réessayez.");}
   finally{lock(accountLogin,false);}
 });
 accountLogin.addEventListener("submit",async event=>{
   event.preventDefault();
   if(!accountLogin.reportValidity())return;
   const signInEmail=normalizeEmail(accountLogin.elements.email.value);
   if(signInEmail!==email){
     emailForm.elements.email.value=signInEmail;
     showStep("email");report("Validez de nouveau cette adresse pour continuer.");return;
   }
   const password=accountLogin.elements.password.value;
   lock(accountLogin,true);
   try{
     const authClient=getMemoryClient();
     const auth=await authClient.auth.signInWithPassword({email:signInEmail,password});
     const verified=!auth.error&&auth.data?.session?await verifiedOvrAccount(authClient,email):null;
     if(!verified||verified.email!==email||verified.kind!=="personal"){report("Connexion non vérifiée. Vérifiez vos identifiants ou utilisez le lien vers votre portail (myOVR ou OVR Club).");return;}
     presentCustomer(verified);
   }catch{report("Connexion non vérifiée. Vérifiez vos identifiants ou utilisez le lien vers votre portail (myOVR ou OVR Club).");}
   finally{accountLogin.elements.password.value="";lock(accountLogin,false);}
 });
 byId("driver-myovr-confirm-link").addEventListener("click",async event=>{
   if(!pendingCustomer){showNeutral();return;}
   const button=event.currentTarget;button.disabled=true;
   try{
     const fresh=await verifiedOvrAccount(pendingCustomer.authClient,pendingCustomer.email);
     if(!fresh||fresh.user.id!==pendingCustomer.user.id||fresh.email!==pendingCustomer.email||fresh.kind!==pendingCustomer.kind){
       showOvrLogin("Votre session OVR n’est plus valide. Reconnectez-vous pour rattacher votre compte.");return;
     }
     if(email!==fresh.email)resetInviteForIdentity();
     linkedCustomer=fresh;email=fresh.email;showAccountMode("existing");
     await prefillOwnProfile(fresh);
     if(linkedCustomer?.user?.id===fresh.user.id&&email===fresh.email)advanceAfterAccount();
   }catch{showOvrLogin("Votre session OVR n’a pas pu être vérifiée. Réessayez.");}
   finally{button.disabled=false;}
 });
 emailForm.addEventListener("submit",async event=>{
   event.preventDefault();
   if(!emailForm.reportValidity())return;
   const entered=normalizeEmail(emailForm.elements.email.value);
   if(separateFrom&&entered===separateFrom){report("Utilisez une adresse différente pour créer un compte chauffeur séparé.");return;}
   if(entered!==email)resetInviteForIdentity();
   email=entered;pendingCustomer=null;linkedCustomer=null;showAccountMode("new");
   lock(emailForm,true);
   try{
     // Never disclose an account by looking up an unauthenticated email.
     if(separateFrom){showStep("code");return;}
     const customer=await storedOvrAccount(email);
     if(customer&&customer.email===entered){presentCustomer(customer);return;}
     showStep("code");
   }catch{showStep("code");}
   finally{lock(emailForm,false);}
 });
 codeForm.addEventListener("submit",async e=>{
   e.preventDefault();
   if(!email){showStep("email");return;}
   if(!codeForm.reportValidity())return;
   const entered=codeForm.elements.code.value.replace(/[\s-]/g,"");
   lock(codeForm,true);report("Vérification du code…");
   try{
     const linked=accountMode==="existing"?await assertLinkedCustomer():null;
     if(accountMode==="existing"&&!linked){showOvrLogin("Votre session OVR a expiré. Reconnectez-vous pour poursuivre.");return;}
     const inviteClient=linked?.authClient||client;
     const proof=readProof(email) || (validatedInviteEmail===email?code:null);
     if(proof){
       const checked=await inviteClient.rpc("ovr_driver_invite_check",{p_email:email,p_code:proof});
       if(checked.error){report("La vérification est indisponible. Réessayez.");return;}
       if(checked.data===true){code=proof;validatedInviteEmail=email;codeForm.elements.code.value="";showStep("code");await routeRedeemedInvite(linked);return;}
     }
     if(!/^[0-9a-f]{32}$/i.test(entered)){report("Saisissez le code remis par OVR.");return;}
     const candidate=newProof();
     saveProof(email,candidate);
     const {data,error}=await inviteClient.rpc("ovr_driver_invite_redeem",{p_email:email,p_code:entered,p_proof:candidate});
     if(error){report("La vérification est indisponible. Réessayez dans cet onglet.");return;}
     if(data!==true){code=null;validatedInviteEmail=null;clearProof();report("Ce code ne correspond pas à cette adresse, a expiré ou a déjà été utilisé.");return;}
     code=candidate;validatedInviteEmail=email;
     codeForm.elements.code.value="";
     showStep("code");
     await routeRedeemedInvite(linked);
   }catch{report("La vérification est indisponible. Réessayez.");}
   finally{lock(codeForm,false);}
 });
 profileForm.addEventListener("submit", e => {
   e.preventDefault(); firstName=profileForm.elements.firstName.value.trim(); lastName=profileForm.elements.lastName.value.trim();
   if (!firstName || !lastName) {report("Renseignez votre prénom et votre nom."); return;}
   showStep("address");
 });
 addressForm.addEventListener("submit",event=>{event.preventDefault();if(!addressForm.reportValidity())return;if(["street","city","postalCode"].some(key=>addressForm.elements[key].value.trim().length<2)){report("Renseignez l’adresse, la ville et le code postal.");return;}afterLicense="missions";showStep("license");});
 const licenseYears=()=>{
   const value=licenseForm.elements.licenseYears.value.trim();
   return /^(0|[1-9][0-9]?)$/.test(value)?Number(value):null;
 };
 licenseForm.addEventListener("submit",event=>{
   event.preventDefault();
   if(!licenseForm.reportValidity() || licenseYears()===null){report("Indiquez un nombre entier entre 0 et 99.");return;}
   const next=afterLicense;afterLicense="missions";
   showStep(next);
 });
 const preferences=()=>({
   license_years:licenseYears(),missions:getChoices(missionForm,"mission"),days:getDriverDays(),periods:getChoices(periodForm,"period"),
   on_call:onCallForm.elements.onCall.value==="yes",area:areaForm.elements.area.value.trim(),
   mobility_interest:mobilityForm.elements.mobility.value==="yes",address:{street:addressForm.elements.street.value.trim(),
   city:addressForm.elements.city.value.trim(),postal_code:addressForm.elements.postalCode.value.trim()}
 });
 const photoBase64=async blob=>{
   const bytes=new Uint8Array(await blob.arrayBuffer());
   let data="";for(let i=0;i<bytes.length;i+=32768)data+=String.fromCharCode(...bytes.subarray(i,i+32768));
   return btoa(data);
 };
 const sendPortrait=async (u,portrait,authClient=client)=>authClient.storage.from("ovr-driver-portraits")
   .upload(u.id+"/portrait.jpg",portrait,{upsert:true,contentType:"image/jpeg",cacheControl:"60"});
 authForm.addEventListener("submit", async e => {
   e.preventDefault();
   if(!accountMode){showStep("email");return;}
   if(licenseYears()===null){afterLicense="auth";showStep("license");report("Indiquez depuis combien d’années vous avez le permis pour terminer votre inscription.");return;}
   if(!code||validatedInviteEmail!==email){await resumeInvitation();return;}
   if(!photo){returnToAuth=true;showStep("photo");report("Joignez de nouveau votre portrait pour terminer.");return;}
   const existing=accountMode==="existing",password=passwordInput.value;
   const useSecret=authForm.elements.useSecret.checked;
   const question=useSecret?authForm.elements.secretQuestion.value:"",answer=useSecret?authForm.elements.secretAnswer.value.trim():"";
   const length=new TextEncoder().encode(answer).length;
   if(useSecret&&(!question || [...answer].length<3 || length>64)){report("Choisissez une question et une réponse de 3 caractères minimum (64 octets maximum).");return;}
   if(useSecret&&!existing&&answer===password){report("La réponse secrète doit être différente de votre mot de passe.");return;}
   if(!existing && password.length<12){showStep("password");report("Choisissez un mot de passe de 12 caractères minimum.");return;}
   lock(authForm,true);
   try {
     if(!existing){
       if(!/^[0-9A-Fa-f]{32}$/.test(code)){report("Cette invitation nécessite une vérification par OVR avant de poursuivre.");return;}
       report("Enregistrement sécurisé du dossier…");
       const draft=await client.functions.invoke("driver-stage-signup",{body:{
         email,code,firstName,lastName,preferences:preferences(),question,answer,photoBase64:await photoBase64(photo)
       }});
       const claim=draft.data?.claim;
       if(draft.error||typeof claim!=="string"||!/^[0-9a-f]{48}$/.test(claim)){
         report("Le dossier n’a pas pu être enregistré. Vérifiez votre invitation. Si vous avez déjà un compte myOVR, revenez à l’accueil du formulaire pour vous connecter.");return;
       }
       const result=await client.auth.signUp({email,password,options:{
         data:{ovr_driver_draft_claim:claim},emailRedirectTo:location.origin+"/espace-chauffeur?confirmation=1"
       }});
       if(result.error||!result.data?.user||result.data.user.identities?.length===0){
         report("La création du compte n’a pas pu être confirmée. Vérifiez votre boîte e-mail avant de réessayer.");return;
       }
       if(result.data.session){
         await client.auth.signOut({scope:"local"});
         report("La vérification de l’adresse e-mail n’est pas disponible. Contactez OVR.");return;
       }
       finishLocalDraft();location.replace("/espace-chauffeur?inscription=verification");
       return;
     }
     const linked=await assertLinkedCustomer()||await storedOvrAccount(email);
     if(!linked){showOvrLogin("Votre session OVR a expiré. Reconnectez-vous pour poursuivre.");return;}
     const ownClient=linked.authClient;
     if(useSecret){
       const configured=await ownClient.rpc("ovr_driver_secret_enroll",{p_question_id:question,p_answer:answer,p_invitation_code:code});
       if(configured.error){report("La question secrète n’a pas pu être enregistrée.");return;}
       if(configured.data!==true){
         const check=await ownClient.rpc("ovr_driver_secret_verify",{p_answer:answer});
         if(check.error||check.data!=="verified"){report(check.data==="try_later"?"Trop de tentatives. Réessayez dans 15 minutes.":"La réponse secrète ne correspond pas.");return;}
       }
     }else{
       const skipped=await ownClient.rpc("ovr_driver_secret_skip_signup",{p_invitation_code:code});
       if(skipped.error||skipped.data!==true){report("Impossible de poursuivre sans question. Vérifiez votre invitation. Si une question a déjà été activée, utilisez votre réponse enregistrée.");return;}
     }
     if((await sendPortrait(linked.user,photo,ownClient)).error){report("La photo n’a pas été envoyée. Réessayez.");return;}
     const saved=await ownClient.rpc("ovr_driver_submit_onboarding",{p_code:code,p_first_name:firstName,p_last_name:lastName,p_preferences:preferences()});
     if(saved.error||saved.data!==true){report("Le profil n’a pas été transmis. Vérifiez votre invitation ou contactez OVR.");return;}
     // Leave the active personal myOVR session untouched.
     finishLocalDraft();location.replace("/espace-chauffeur?inscription=transmise");
   } catch {report("Le service est momentanément indisponible. Réessayez.");}
   finally{passwordInput.value="";authForm.elements.secretAnswer.value="";setPasswordShown(false);lock(authForm,false);}
 });

 function showPreview(blob) {
   if (previewURL) URL.revokeObjectURL(previewURL);
   previewURL=blob ? URL.createObjectURL(blob) : null;
   if(previewURL) preview.src=previewURL; else preview.removeAttribute("src");
   preview.hidden=!previewURL;
 }
 function prepare(file) {
   return new Promise((resolve,reject) => {
     if (!file || !["image/jpeg","image/png","image/webp"].includes(file.type) || file.size>12000000) {
       reject(new Error("Choisissez une image JPG, PNG ou WebP de moins de 12 Mo."));return;
     }
     const img=new Image(), url=URL.createObjectURL(file);
     img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("Cette image ne peut pas être ouverte."));};
     img.onload=()=>{
       URL.revokeObjectURL(url);
       try {
         if(Math.min(img.naturalWidth,img.naturalHeight)<400) throw new Error("Choisissez une photo d’au moins 400 × 400 pixels.");
         if(Math.max(img.naturalWidth,img.naturalHeight)>10000) throw new Error("Cette image est trop grande.");
         const scale=Math.min(1,1000/Math.max(img.naturalWidth,img.naturalHeight));
         const c=document.createElement("canvas"); c.width=Math.round(img.naturalWidth*scale); c.height=Math.round(img.naturalHeight*scale);
         const ctx=c.getContext("2d"); ctx.fillStyle="#fff"; ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
         c.toBlob(blob=>blob && blob.size<=2097152 ? resolve(blob) : reject(new Error("Cette image ne peut pas être préparée.")),"image/jpeg",.88);
       } catch(error) { reject(error); }
     };
     img.src=url;
   });
 }
 photoForm.elements.portrait.addEventListener("change",async (event)=>{
   const version=++photoVersion;
   photo=null; photoButton.disabled=true; showPreview(null); report("");
   const file=event.target.files?.[0]; if(!file) return;
   try {if(file.size>12000000)throw Error("Choisissez une image de moins de 12 Mo.");const cropped=await window.OVRPortraitCrop.open(file,{theme:"driver",min:400,max:10000});if(version!==photoVersion)return;if(!cropped){event.target.value="";return;}const blob=await prepare(cropped); if(version!==photoVersion)return; photo=blob; showPreview(photo);photoButton.disabled=false;}
   catch(error) {if(version===photoVersion)report(error.message || "Choisissez une autre photo.");}
 });
 photoForm.addEventListener("submit",async e=>{
   e.preventDefault(); if(!photo) return;
   if(!retake){showStep(accountMode==="existing"||passwordInput.value.length>=12?"auth":"password");return;}
   lock(photoForm,true);photoForm.elements.portrait.disabled=true;report("Envoi de la photo…");
   try {
     const {data:userData,error:userError}=await client.auth.getUser();
     if(userError||!userData?.user){report("Votre session a expiré. Reconnectez-vous avant d’envoyer la photo.");return;}
     if((await sendPortrait(userData.user,photo)).error){report("La photo n’a pas été envoyée. Réessayez.");return;}
     const result=await client.rpc("ovr_driver_submit_onboarding",{});
     if(result.error||result.data!==true){report("La nouvelle photo n’a pas été confirmée. Contactez OVR si le problème persiste.");return;}
     location.replace("/espace-chauffeur");
   }catch{report("Le service est momentanément indisponible. Réessayez.");}
   finally{lock(photoForm,false);photoButton.disabled=!photo;photoForm.elements.portrait.disabled=false;}
 });
 if(isPhotoRetake) {
   welcome.hidden=true;
   client.rpc("ovr_driver_profile_self").then(({data,error})=>{
    if(error || data?.photo_status!=="rejected" || data?.state!=="pending") {report("Reconnectez-vous à votre espace chauffeur pour vérifier votre profil.");return;}
    retake=true;photoForm.hidden=false;
    report(data.photo_reason ? "Motif du refus : "+data.photo_reason : "Ajoutez une nouvelle photo.");
   }).catch(()=>report("Le service est momentanément indisponible."));
 }else{
   const params=new URLSearchParams(location.search);
   restoreLocalDraft().then(async()=>{
     if(params.get("myovr-google")==="1")await resumeMyOvrGoogle(params);
     else if(params.get("password-updated")==="1"){
       history.replaceState(null,"",location.pathname);
       report(activeStep==="welcome"
         ? "Votre mot de passe myOVR a été modifié. Revenez à l’onglet d’inscription d’origine si vous l’avez gardé ouvert."
         : "Votre mot de passe myOVR a été modifié. Vous pouvez reprendre votre inscription chauffeur.");
     }
   });
 }
})();