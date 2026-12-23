(() => {
 const byId = id => document.getElementById(id);
 const codeForm = byId("driver-invite-code"), profileForm = byId("driver-invite-profile"), authForm = byId("driver-invite-auth");
 const notice = byId("driver-invite-status");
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
     const {data,error} = await client.rpc("ovr_driver_profile_activate",{p_code:code,p_first_name:firstName,p_last_name:lastName});
     if (error || data !== true) {report("Le profil n’a pas été activé. Vérifiez le code ou contactez OVR."); return;}
     code = null; codeForm.reset(); authForm.hidden=true; byId("driver-invite-done").hidden=false;
     report("Votre profil chauffeur est activé.");
   } catch {report("Le service est momentanément indisponible. Réessayez.");}
   finally {authForm.elements.password.value=""; lock(authForm,false);}
 });
})();