(() => {
  const form = document.getElementById("driver-login");
  const status = document.getElementById("driver-status");
  const google = document.getElementById("driver-signin-google");
  const passwordSubmit = form.querySelector('button[type="submit"]');
  const googlePendingKey = "ovr-driver-portal-google-pending";
  const logout = document.getElementById("driver-signout");
  const replacePhoto = document.getElementById("driver-replace-photo");
  const draftRetry=document.getElementById("driver-draft-retry");
  const secretCheck=document.getElementById("driver-secret-check");
  const secretSetup=document.getElementById("driver-secret-setup");
  const recovery=document.getElementById("driver-secret-recovery");
  const alternate=document.getElementById("driver-secret-alternate");
  const sendCode=document.getElementById("driver-secret-send-code");
  const otpFields=document.getElementById("driver-secret-otp-fields");
  const otpDigits=Array.from(otpFields.querySelectorAll(".driver-otp-digit"));
  const otpValue=()=>otpDigits.map(input=>input.value).join("");
  const clearOtp=()=>otpDigits.forEach(input=>{input.value="";});
  const focusOtp=()=>{
    const first=otpDigits.find(input=>!input.value)||otpDigits[0];
    first?.focus();first?.select();
  };
  function distributeOtp(text,index){
    const digits=String(text).replace(/[^0-9]/g,"").slice(0,6);
    if(!digits)return;
    const start=digits.length===6?0:index;
    digits.split("").forEach((digit,offset)=>{if(otpDigits[start+offset])otpDigits[start+offset].value=digit;});
    const next=otpDigits[Math.min(start+digits.length,otpDigits.length-1)];
    next.focus();next.select();
  }
  otpDigits.forEach((input,index)=>{
    input.addEventListener("input",()=>{
      const value=input.value.replace(/[^0-9]/g,"");
      input.value="";
      distributeOtp(value,index);
    });
    input.addEventListener("paste",event=>{
      event.preventDefault();distributeOtp(event.clipboardData?.getData("text"),index);
    });
    input.addEventListener("keydown",event=>{
      if(event.key==="Backspace"&&!input.value&&index>0){
        event.preventDefault();const previous=otpDigits[index-1];previous.value="";previous.focus();
      }else if(event.key==="ArrowLeft"&&index>0){
        event.preventDefault();otpDigits[index-1].focus();otpDigits[index-1].select();
      }else if(event.key==="ArrowRight"&&index<otpDigits.length-1){
        event.preventDefault();otpDigits[index+1].focus();otpDigits[index+1].select();
      }
    });
    input.addEventListener("focus",()=>input.select());
  });
  const verifyCode=document.getElementById("driver-secret-verify-code");
  const recoveryBack=document.getElementById("driver-secret-back");
  let recoveryEpoch=0;
  function resetRecovery(){
    recoveryEpoch++;
    recovery.hidden=true;otpFields.hidden=true;clearOtp();
    sendCode.textContent="M’envoyer un code par e-mail";
    sendCode.disabled=false;verifyCode.disabled=false;recoveryBack.disabled=false;
  }

  const secretQuestion=document.getElementById("driver-secret-question");
  const questions={dernier_pays:"Quel est le dernier pays que vous avez visité ?",pref_equipe:"Quelle est votre équipe préférée ?",nom_jeune_fille_mere:"Quel est le nom de jeune fille de votre mère ?",premiere_banque:"Quel était le nom de votre première banque ?","premier_amour":"Quel était le prénom de votre première copine ?","animal":"Quel était le nom de votre premier animal de compagnie ?","equipe":"Quelle est votre équipe sportive préférée ?","pays":"Quel est le premier pays que vous avez visité ?","film":"Quel est votre film ou série préféré ?","voiture":"Quelle était la marque de votre première voiture ?","phrase_film": "Quel titre donneriez-vous à un film imaginaire ?", "phrase_aventure": "Comment commencerait votre récit d’aventure imaginaire ?", "phrase_devise": "Quelle devise inventeriez-vous pour une équipe fictive ?", "phrase_cafe": "Quel slogan inventeriez-vous pour un café imaginaire ?", "phrase_carnet": "Quelle phrase écririez-vous dans un carnet secret ?", "phrase_cle": "Quelle formule inventeriez-vous pour ouvrir une porte magique ?"};
  const cfg = window.OVR_SUPABASE_CONFIG;
  if (!cfg?.url || !cfg?.anonKey || !window.supabase) {
    status.textContent = "Le service de connexion est momentanément indisponible.";
    return;
  }
  const client = window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: { storageKey: "ovr-driver-" + new URL(cfg.url).hostname + "-auth", detectSessionInUrl: false, flowType: "pkce" }
  });
  const params = new URLSearchParams(location.search);
  const postSignup=params.get("inscription");
  const setupOptionalSecret=params.get("question")==="activer";
  function lockLogin(locked) { passwordSubmit.disabled = locked; google.disabled = locked; }
  async function render(session, viaGoogle = false) {
    form.hidden = Boolean(session);
    logout.hidden = !session;
    if (replacePhoto) replacePhoto.hidden = true;
    draftRetry.hidden=true;
    secretCheck.hidden=true;secretSetup.hidden=true;resetRecovery();
    if (!session) {
      if(params.get("compte")==="ferme"){status.textContent="Votre espace chauffeur OVR a été définitivement fermé.";return;}
      status.textContent = ["confirmer","verification"].includes(postSignup) ? "Merci de valider votre e-mail. Ouvrez le lien reçu, puis connectez-vous ici." : postSignup==="lien-invalide" ? "Le lien de confirmation est invalide ou expiré. Contactez OVR pour reprendre votre inscription." : postSignup==="connexion" ? "Une fois votre adresse e-mail validée, connectez-vous pour poursuivre votre inscription." : ["recue","transmise"].includes(postSignup) ? "Votre dossier a bien été reçu. Connectez-vous pour suivre sa validation par OVR." : "";
      return;
    }
    if(typeof window.ovrResumeDriverRegistration==="function"){
      let draft;
      try{draft=await window.ovrResumeDriverRegistration(client);}catch{draft="retryable";}
      if(draft==="retryable"){
        status.textContent="Votre dossier est enregistré mais n’a pas encore pu être finalisé. Réessayez.";
        draftRetry.hidden=false;return;
      }
    }
    const { data, error } = await client.rpc("ovr_driver_profile_self");
    if (error) {
      status.textContent = "L’accès chauffeur ne peut pas être vérifié pour le moment.";
      return;
    }
    if(data?.state==="archived"){status.textContent="Votre espace chauffeur OVR est définitivement fermé.";return;}
    if(data?.state==="secret_required"){
      secretQuestion.textContent=questions[data.question_id]||"Quelle est votre réponse secrète ?";
      secretCheck.hidden=false;status.textContent="Confirmez votre identité pour accéder à l’espace chauffeur.";
      secretCheck.elements.secretAnswer.focus();return;
    }
    if(data?.state==="secret_setup"){
      secretSetup.hidden=false;status.textContent="Ajoutez ce contrôle supplémentaire à votre connexion chauffeur.";return;
    }
    if (setupOptionalSecret && ["pending","active"].includes(data?.state) && data.secret_enabled===false) {
      secretSetup.hidden=false;status.textContent="Vous pouvez ajouter une question secrète si vous le souhaitez.";return;
    }
    if (["pending","active","suspended"].includes(data?.state)) {
      location.replace("/tableau-de-bord-chauffeur");
      return;
    }
    if (viaGoogle) {
      await client.auth.signOut({ scope: "local" });
      await render(null);
    }
    status.textContent = "Ce compte ne dispose pas encore d’un profil chauffeur.";
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (passwordSubmit.disabled) return;
    lockLogin(true);
    status.textContent = "Connexion…";
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: form.elements.email.value.trim(),
        password: form.elements.password.value
      });
      if (error || !data.session) { status.textContent = "Connexion impossible. Vérifiez vos identifiants."; return; }
      await render(data.session);
    } catch {
      status.textContent = "Le service de connexion est momentanément indisponible.";
    } finally { form.elements.password.value = ""; lockLogin(false); }
  });
  google.addEventListener("click", async () => {
    if (google.disabled) return;
    lockLogin(true);
    form.elements.password.value = "";
    status.textContent = "Redirection vers Google…";
    try {
      sessionStorage.removeItem("ovr-driver-google-pending");
      sessionStorage.setItem(googlePendingKey, String(Date.now() + 10 * 60 * 1000));
      const { error } = await client.auth.signInWithOAuth({ provider: "google", options: {
        redirectTo: new URL("/espace-personnel.html", location.origin).href,
        queryParams: { prompt: "select_account" }
      }});
      if (error) throw error;
    } catch {
      try { sessionStorage.removeItem(googlePendingKey); } catch {}
      lockLogin(false);
      status.textContent = "La connexion Google est momentanément indisponible. Réessayez.";
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    try { sessionStorage.removeItem(googlePendingKey); } catch {}
    lockLogin(false);
    if (status.textContent === "Redirection vers Google…") status.textContent = "";
  });
  async function resumeGoogle() {
    const code = params.get("code");
    history.replaceState(null, "", location.pathname);
    let pending = 0;
    try {
      pending = Number(sessionStorage.getItem(googlePendingKey));
      sessionStorage.removeItem(googlePendingKey);
    } catch {}
    if (!code || !(pending > Date.now())) {
      await render(null);
      status.textContent = "La connexion Google a été annulée ou a expiré. Vous pouvez réessayer.";
      return;
    }
    lockLogin(true);
    status.textContent = "Vérification de votre accès chauffeur…";
    try {
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      if (error || !data?.session) throw error || new Error("No session");
      const verified = await client.auth.getUser();
      if (verified.error || !verified.data?.user?.email_confirmed_at ||
          verified.data.user.id !== data.session.user.id) {
        await client.auth.signOut({ scope: "local" });
        throw new Error("Unverified account");
      }
      await render(data.session, true);
    } catch {
      await render(null);
      status.textContent = "La connexion Google n’a pas pu être vérifiée. Réessayez.";
    } finally {
      lockLogin(false);
    }
  }
  for(const [f,enroll] of [[secretCheck,false],[secretSetup,true]])f.addEventListener("submit",async e=>{
    e.preventDefault();const button=f.querySelector('button[type="submit"]');
    const answer=f.elements.secretAnswer.value.trim();
    if(enroll&&([...answer].length<3||new TextEncoder().encode(answer).length>64)){
      status.textContent="Choisissez une réponse de 3 caractères minimum (64 octets maximum).";return;
    }
    button.disabled=true;
    try{
       const r=enroll
         ? await client.rpc("ovr_driver_secret_enroll",{p_question_id:f.elements.secretQuestion.value,p_answer:answer})
         : await client.rpc("ovr_driver_secret_verify",{p_answer:answer});
       if (r.error || (enroll?r.data!==true:r.data!=="verified")) {
         status.textContent=r.data==="try_later"?"Trop de tentatives. Réessayez dans 15 minutes."
           : enroll?"Impossible d’enregistrer la réponse. Choisissez une réponse de 3 caractères minimum."
           :"La réponse secrète ne correspond pas.";
         return;
       }
       const {data}=await client.auth.getSession();await render(data.session);
    }catch{status.textContent="Le service est momentanément indisponible. Réessayez.";}
    finally{f.elements.secretAnswer.value="";button.disabled=false;}
  });
  alternate.addEventListener("click",()=>{
    if(secretCheck.hidden)return;
    secretCheck.elements.secretAnswer.value="";
    resetRecovery();secretCheck.hidden=true;recovery.hidden=false;
    status.textContent="Une vérification par e-mail peut remplacer la question secrète pour cette connexion.";
    sendCode.focus();
  });
  async function checkRecoveryResult(epoch){
    const {data}=await client.auth.getSession();
    if(epoch===recoveryEpoch&&!recovery.hidden)await render(data.session);
  }
  async function recoverAction(action){
    if(recovery.hidden||sendCode.disabled||verifyCode.disabled)return;
    if(action==="verify"&&!/^\d{6}$/.test(otpValue())){
      status.textContent="Saisissez les six chiffres de votre code.";focusOtp();return;
    }
    const epoch=recoveryEpoch;
    const body=action==="send"?{action}:{action,code:otpValue()};
    sendCode.disabled=true;verifyCode.disabled=true;recoveryBack.disabled=true;
    status.textContent=action==="send"?"Envoi du code…":"Vérification du code…";
    try{
      const {data,error}=await client.functions.invoke("driver-secret-recovery",{body});
      if(epoch!==recoveryEpoch||recovery.hidden)return;
      if(error) {status.textContent="La vérification est momentanément indisponible. Réessayez dans quelques instants.";return;}
      if(data?.verified===true){clearOtp();await checkRecoveryResult(epoch);return;}
      if(action==="send"){
        if(data?.sent===true){
          clearOtp();otpFields.hidden=false;sendCode.textContent="Renvoyer un code";
          status.textContent="Code envoyé à votre adresse e-mail vérifiée. Consultez votre boîte de réception.";focusOtp();return;
        }
        if(data?.status==="wait"){
          otpFields.hidden=false;sendCode.textContent="Renvoyer un code";
          status.textContent="Un code a été demandé récemment. Attendez une minute avant de le renvoyer, ou saisissez le code reçu.";focusOtp();return;
        }
        if(data?.status==="limited"){status.textContent="Trop de codes demandés. Réessayez plus tard, ou utilisez votre dernier code encore valide.";return;}
      }else{
        clearOtp();
        status.textContent=data?.status==="expired"?"Ce code est expiré. Demandez un nouveau code."
          :data?.status==="locked"?"Trop de tentatives. Demandez un nouveau code."
          :"Code incorrect. Vérifiez les six chiffres et réessayez.";
        focusOtp();return;
      }
      status.textContent="La vérification est momentanément indisponible. Réessayez.";
    }catch{if(epoch===recoveryEpoch)status.textContent="La vérification est momentanément indisponible. Réessayez.";}
    finally{if(epoch===recoveryEpoch){sendCode.disabled=false;verifyCode.disabled=false;recoveryBack.disabled=false;}}
  }
  sendCode.addEventListener("click",()=>recoverAction("send"));
  recovery.addEventListener("submit",event=>{event.preventDefault();recoverAction("verify");});
  recoveryBack.addEventListener("click",async()=>{if(recoveryBack.disabled)return;resetRecovery();const {data}=await client.auth.getSession();await render(data.session);});
  draftRetry.addEventListener("click",async()=>{draftRetry.disabled=true;try{const {data}=await client.auth.getSession();await render(data.session);}finally{draftRetry.disabled=false;}});
  logout.addEventListener("click", async () => {
    if(logout.disabled||!await (window.OVRConfirmLogout?.ask({scope:"driver",trigger:logout}) ?? window.confirm("Confirmer la déconnexion de votre espace chauffeur ?")))return;
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) { status.textContent = "Déconnexion impossible. Réessayez."; return; }
    await render(null);
  });
  const start=params.get("driver-google")==="1"
    ? resumeGoogle()
    : client.auth.getSession().then(({ data }) => render(data.session));
  start.catch(() => {
    status.textContent = "Le service de connexion est momentanément indisponible.";
  });
})();