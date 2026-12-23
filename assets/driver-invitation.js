(() => {
 const byId = id => document.getElementById(id);
 const codeForm = byId("driver-invite-code"), profileForm = byId("driver-invite-profile"), authForm = byId("driver-invite-auth");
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
 let code, email, firstName, lastName;
 const report = msg => { notice.textContent = msg; };
 function lock(form, locked) { form.querySelectorAll("button").forEach(button => {button.disabled = locked;}); }
 byId("driver-invite-next").addEventListener("click", () => {
    welcome.hidden = true; codeForm.hidden = false; codeForm.elements.code.focus();
 });
 codeForm.addEventListener("submit", async e => {
   e.preventDefault(); lock(codeForm,true); report("Vérification du code…");
   code = codeForm.elements.code.value.replace(/[\s-]/g,"");
   try {
     const {data,error} = await client.rpc("ovr_driver_code_check",{p_code:code});
     if (error) {report("La vérification est indisponible. Réessayez."); return;}
     if (!data) {report("Ce code est invalide, a expiré ou a déjà été utilisé."); return;}
     codeForm.hidden=true; emailForm.hidden=false; report(""); emailForm.elements.email.focus();
   } catch {report("La vérification est indisponible. Réessayez.");}
   finally {lock(codeForm,false);}
 });
 emailForm.addEventListener("submit", async e => {
   e.preventDefault(); lock(emailForm,true); report("Vérification de l’adresse…");
   email = emailForm.elements.email.value.trim().toLowerCase();
   try {
     const {data,error} = await client.rpc("ovr_driver_invite_check",{p_email:email,p_code:code});
     if (error) {report("La vérification est indisponible. Réessayez."); return;}
     if (!data) {report("Cette adresse ne correspond pas au code. Vérifiez l’adresse communiquée à OVR."); return;}
     emailForm.hidden=true; profileForm.hidden=false; report(""); profileForm.elements.firstName.focus();
   } catch {report("La vérification est indisponible. Réessayez.");}
   finally {lock(emailForm,false);}
 });
 profileForm.addEventListener("submit", e => {
   e.preventDefault(); firstName=profileForm.elements.firstName.value.trim(); lastName=profileForm.elements.lastName.value.trim();
   if (!firstName || !lastName) {report("Renseignez votre prénom et votre nom."); return;}
   profileForm.hidden=true; authForm.hidden=false; report(""); authForm.elements.password.focus();
 });
 authForm.addEventListener("submit", async e => {
   e.preventDefault();
   const existing = e.submitter?.value === "existing", password = authForm.elements.password.value;
   if (!existing && password.length < 12) {report("Choisissez un mot de passe de 12 caractères minimum."); return;}
   lock(authForm,true);
   try {
     if (!existing) {
       const result = await client.auth.signUp({email,password});
       if (result.error) {report("La création de l’accès a échoué. Si vous avez déjà un compte OVR, utilisez l’option correspondante."); return;}
       if (!result.data?.session) {report("Consultez votre boîte e-mail pour confirmer votre adresse. Si vous avez déjà un compte, choisissez « J’ai déjà un compte OVR »."); return;}
     } else {
       const result=await client.auth.signInWithPassword({email,password});
       if (result.error) {report("Connexion impossible. Vérifiez le mot de passe et la confirmation de votre adresse e-mail."); return;}
     }
     authForm.hidden=true; photoForm.hidden=false; report(""); photoForm.elements.portrait.focus();
   } catch {report("Le service est momentanément indisponible. Réessayez.");}
   finally {authForm.elements.password.value=""; lock(authForm,false);}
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
   photoButton.disabled=true;photoForm.elements.portrait.disabled=true;report("Envoi de la photo…");
   try {
     const {data:userData,error:userError}=await client.auth.getUser();
     if(userError || !userData?.user) {report("Votre session a expiré. Reconnectez-vous avant d’envoyer la photo.");return;}
     const upload=await client.storage.from("ovr-driver-portraits").upload(userData.user.id+"/portrait.jpg",photo,{upsert:true,contentType:"image/jpeg",cacheControl:"60"});
     if(upload.error) {report("La photo n’a pas été envoyée. Vérifiez votre accès et réessayez.");return;}
     const payload=retake ? {} : {p_code:code,p_first_name:firstName,p_last_name:lastName};
     const result=await client.rpc("ovr_driver_submit_photo",payload);
     if(result.error || result.data!==true) {report("Le profil n’a pas été transmis. Vérifiez votre invitation ou contactez OVR.");return;}
     photo=null;code=null;showPreview(null);photoForm.reset();photoForm.hidden=true;byId("driver-invite-done").hidden=false;
     report("Votre photo a été transmise. OVR la vérifiera avant d’activer votre profil.");
   } catch {report("Le service est momentanément indisponible. Réessayez.");}
   finally {photoButton.disabled=!photo;photoForm.elements.portrait.disabled=false;}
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