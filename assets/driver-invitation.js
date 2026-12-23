(() => {
 const byId = id => document.getElementById(id);
 const codeForm = byId("driver-invite-code"), profileForm = byId("driver-invite-profile"), authForm = byId("driver-invite-auth");
 const passwordInput=byId("driver-create-password"), passwordEye=byId("driver-create-password-eye");
 const setPasswordShown=(shown)=>{passwordInput.type=shown?"text":"password";passwordEye.dataset.visible=String(shown);passwordEye.setAttribute("aria-label",shown?"Masquer le mot de passe":"Afficher le mot de passe");};
 passwordEye.addEventListener("click",()=>setPasswordShown(passwordInput.type==="password"));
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
 let code, email, firstName, lastName, accountMode;
 const passwordTitle=byId("driver-password-heading"),passwordNote=byId("driver-password-note");
 const showAccountMode=(mode,message="")=>{accountMode=mode;passwordTitle.textContent=mode==="existing"?"Connectez-vous pour continuer":"Créez votre mot de passe";authForm.elements.password.autocomplete=mode==="existing"?"current-password":"new-password";passwordNote.hidden=!message;passwordNote.textContent=message;};
 const report = msg => { notice.textContent = msg; };
 function lock(form, locked) { form.querySelectorAll("button").forEach(button => {button.disabled = locked;}); }

 const addressForm=byId("driver-invite-address");
 const missionForm=byId("driver-invite-missions"),dayForm=byId("driver-invite-days"),periodForm=byId("driver-invite-periods");
 const onCallForm=byId("driver-invite-oncall"),areaForm=byId("driver-invite-area"),mobilityForm=byId("driver-invite-mobility");
 const steps={welcome,email:emailForm,code:codeForm,profile:profileForm,address:addressForm,missions:missionForm,days:dayForm,periods:periodForm,oncall:onCallForm,area:areaForm,mobility:mobilityForm,auth:authForm,photo:photoForm};
 onCallForm.addEventListener("submit",event=>{event.preventDefault();if(!onCallForm.reportValidity())return;showStep("area");});
 areaForm.addEventListener("submit",event=>{event.preventDefault();if(!areaForm.reportValidity()||areaForm.elements.area.value.trim().length<2){report("Indiquez au moins une commune ou un secteur.");return;}showStep("mobility");});
 mobilityForm.addEventListener("submit",event=>{event.preventDefault();if(!mobilityForm.reportValidity())return;showStep("photo");});
 const getChoices=(form,name)=>Array.from(form.querySelectorAll('input[name="'+name+'"]:checked'),el=>el.value);
 for(const [form,name,next,message] of [
   [missionForm,"mission","days","Choisissez au moins un type de mission."],
   [periodForm,"period","oncall","Choisissez au moins un moment de la journée."]
 ])form.addEventListener("submit",event=>{event.preventDefault();if(!getChoices(form,name).length){report(message);return;}showStep(next);});
 const customDays=byId("driver-custom-days");
 const getDriverDays=()=>({week:["mon","tue","wed","thu","fri"],weekend:["sat","sun"]})[dayForm.elements.dayMode.value] || getChoices(dayForm,"day");
 dayForm.addEventListener("change",()=>{customDays.hidden=dayForm.elements.dayMode.value!=="custom";report("");});
 dayForm.addEventListener("submit",event=>{event.preventDefault();if(!dayForm.reportValidity())return;if(!getDriverDays().length){report("Choisissez au moins un jour.");return;}showStep("periods");});
 function showStep(key) {
   for(const [name,step] of Object.entries(steps))step.hidden=name!==key;
   if(key!=="auth")setPasswordShown(false);
   report("");
   const el=steps[key].querySelector(key==="welcome"?"button":"input");
   el?.focus();
 }
 document.querySelectorAll("[data-driver-back]").forEach(button=>button.addEventListener("click",()=>{
   if(retake && button.dataset.driverBack==="mobility"){location.href="/espace-chauffeur";return;}
   showStep(button.dataset.driverBack);
 }));
 byId("driver-invite-next").addEventListener("click",()=>showStep("email"));
 emailForm.addEventListener("submit",e=>{
   e.preventDefault();
   if(!emailForm.reportValidity())return;
   email=emailForm.elements.email.value.trim().toLowerCase();
   showStep("code");
 });
 codeForm.addEventListener("submit",async e=>{
   e.preventDefault();
   if(!email){showStep("email");return;}
   if(!codeForm.reportValidity())return;
   code=codeForm.elements.code.value.replace(/[\s-]/g,"");
   if(!code){report("Saisissez le code remis par OVR.");return;}
   lock(codeForm,true);report("Vérification du code…");
   try{
     const {data,error}=await client.rpc("ovr_driver_invite_account_state",{p_email:email,p_code:code});
     if(error){report("La vérification est indisponible. Réessayez.");return;}
     if(data!=="new"&&data!=="existing"){report("Ce code ne correspond pas à cette adresse, a expiré ou a déjà été utilisé.");return;}
     showAccountMode(data,data==="existing"?"Un compte OVR utilise déjà cette adresse. Connectez-vous avec son mot de passe pour continuer, sans créer de deuxième compte.":"");
     showStep("profile");
   }catch{report("La vérification est indisponible. Réessayez.");}
   finally{lock(codeForm,false);}
 });
 profileForm.addEventListener("submit", e => {
   e.preventDefault(); firstName=profileForm.elements.firstName.value.trim(); lastName=profileForm.elements.lastName.value.trim();
   if (!firstName || !lastName) {report("Renseignez votre prénom et votre nom."); return;}
   showStep("address");
 });
 addressForm.addEventListener("submit",event=>{event.preventDefault();if(!addressForm.reportValidity())return;if(["street","city","postalCode"].some(key=>addressForm.elements[key].value.trim().length<2)){report("Renseignez l’adresse, la ville et le code postal.");return;}showStep("missions");});
 const preferences=()=>({
   missions:getChoices(missionForm,"mission"),days:getDriverDays(),periods:getChoices(periodForm,"period"),
   on_call:onCallForm.elements.onCall.value==="yes",area:areaForm.elements.area.value.trim(),
   mobility_interest:mobilityForm.elements.mobility.value==="yes",address:{street:addressForm.elements.street.value.trim(),
   city:addressForm.elements.city.value.trim(),postal_code:addressForm.elements.postalCode.value.trim()}
 });
 const photoBase64=async blob=>{
   const bytes=new Uint8Array(await blob.arrayBuffer());
   let data="";for(let i=0;i<bytes.length;i+=32768)data+=String.fromCharCode(...bytes.subarray(i,i+32768));
   return btoa(data);
 };
 const sendPortrait=async (u,portrait)=>client.storage.from("ovr-driver-portraits")
   .upload(u.id+"/portrait.jpg",portrait,{upsert:true,contentType:"image/jpeg",cacheControl:"60"});
 authForm.addEventListener("submit", async e => {
   e.preventDefault();
   if(!accountMode){showStep("email");return;}
   if(!photo){showStep("photo");report("Ajoutez votre portrait avant de terminer.");return;}
   const existing=accountMode==="existing",password=authForm.elements.password.value;
   const question=authForm.elements.secretQuestion.value,answer=authForm.elements.secretAnswer.value.trim();
   const length=new TextEncoder().encode(answer).length;
   if(!question || length<12 || length>64){report("Choisissez une question et une réponse secrète de 12 à 64 octets.");return;}
   if(answer===password){report("La réponse secrète doit être différente de votre mot de passe.");return;}
   if(!existing && password.length<12){report("Choisissez un mot de passe de 12 caractères minimum.");return;}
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
         report("Le dossier n’a pas pu être enregistré. Vérifiez votre invitation ou réessayez dans deux minutes.");return;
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
       location.replace("/espace-chauffeur?inscription=verification");
       return;
     }
     const result=await client.auth.signInWithPassword({email,password});
     if(result.error||!result.data?.user){report("Connexion impossible. Vérifiez le mot de passe et la confirmation de votre adresse e-mail.");return;}
     const configured=await client.rpc("ovr_driver_secret_enroll",{p_question_id:question,p_answer:answer,p_invitation_code:code});
     if(configured.error){report("La question secrète n’a pas pu être enregistrée.");return;}
     if(configured.data!==true){
       const check=await client.rpc("ovr_driver_secret_verify",{p_answer:answer});
       if(check.error||check.data!=="verified"){report(check.data==="try_later"?"Trop de tentatives. Réessayez dans 15 minutes.":"La réponse secrète ne correspond pas.");return;}
     }
     if((await sendPortrait(result.data.user,photo)).error){report("La photo n’a pas été envoyée. Réessayez.");return;}
     const saved=await client.rpc("ovr_driver_submit_onboarding",{p_code:code,p_first_name:firstName,p_last_name:lastName,p_preferences:preferences()});
     if(saved.error||saved.data!==true){report("Le profil n’a pas été transmis. Vérifiez votre invitation ou contactez OVR.");return;}
     await client.auth.signOut({scope:"local"});
     location.replace("/espace-chauffeur?inscription=transmise");
   } catch {report("Le service est momentanément indisponible. Réessayez.");}
   finally{authForm.elements.password.value="";authForm.elements.secretAnswer.value="";setPasswordShown(false);lock(authForm,false);}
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
   try {const blob=await prepare(file); if(version!==photoVersion)return; photo=blob; showPreview(photo);photoButton.disabled=false;}
   catch(error) {if(version===photoVersion)report(error.message || "Choisissez une autre photo.");}
 });
 photoForm.addEventListener("submit",async e=>{
   e.preventDefault(); if(!photo) return;
   if(!retake){showStep("auth");return;}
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
 if(new URLSearchParams(location.search).get("photo")==="remplacer") {
   welcome.hidden=true;
   client.rpc("ovr_driver_profile_self").then(({data,error})=>{
    if(error || data?.photo_status!=="rejected" || data?.state!=="pending") {report("Reconnectez-vous à votre espace chauffeur pour vérifier votre profil.");return;}
    retake=true;photoForm.hidden=false;
    report(data.photo_reason ? "Motif du refus : "+data.photo_reason : "Ajoutez une nouvelle photo.");
   }).catch(()=>report("Le service est momentanément indisponible."));
 }
})();