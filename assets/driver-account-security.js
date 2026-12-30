(()=>{
 const byId=id=>document.getElementById(id);
 function mount(client,enabled){
  let stopped=false,secretBusy=false,passwordBusy=false;
  const secretCard=byId("driver-dash-secret"),secretStatus=byId("driver-dash-secret-status"),secretEnable=byId("driver-dash-secret-enable"),secretChange=byId("driver-dash-secret-change");
  const secretForm=byId("driver-secret-change-form"),secretFormStatus=byId("driver-secret-change-status"),currentLabel=byId("driver-secret-current-label"),prompt=byId("driver-secret-current-prompt");
  const passwordForm=byId("driver-password-form"),passwordStatus=byId("driver-password-status"),passwordOpen=byId("driver-password-open"),verification=byId("driver-password-verification"),resend=byId("driver-password-resend");
  const digits=Array.from(verification.querySelectorAll("[data-password-digit]"));let passwordNonceRequired=false;
  const sButton=secretForm.querySelector('button[type="submit"]'),pButton=passwordForm.querySelector('button[type="submit"]');
  function configureSecret(){
   if(typeof enabled!=="boolean")return;secretCard.hidden=false;
   secretStatus.textContent=enabled?"Votre question secrète est activée. Vous pouvez la modifier à tout moment.":"Vous pouvez ajouter une question secrète à votre compte.";
   secretEnable.hidden=enabled;secretChange.hidden=!enabled;
  }
  configureSecret();
  async function openSecret(){
   if(secretBusy||stopped)return;secretForm.reset();secretForm.hidden=false;secretFormStatus.textContent="";
   currentLabel.hidden=!enabled;secretForm.elements.current.required=Boolean(enabled);sButton.disabled=Boolean(enabled);
   if(enabled)try{
    const r=await client.rpc("ovr_driver_secret_question_self");
    if(stopped)return;if(r.error||!r.data)throw Error();
    const option=Array.from(secretForm.elements.question.options).find(o=>o.value===r.data);
    prompt.textContent=option?option.textContent:"Réponse à votre question secrète actuelle";sButton.disabled=false;secretForm.elements.current.focus();
   }catch{secretFormStatus.textContent="Impossible de charger votre question actuelle. Réessayez.";sButton.disabled=true;}
   else secretForm.elements.question.focus();
  }
  secretEnable.addEventListener("click",openSecret);secretChange.addEventListener("click",openSecret);
  byId("driver-secret-change-cancel").addEventListener("click",()=>{if(!secretBusy){secretForm.reset();secretForm.hidden=true;secretFormStatus.textContent="";}});
  secretForm.addEventListener("submit",async e=>{
   e.preventDefault();if(stopped||secretBusy||sButton.disabled)return;
   const f=secretForm.elements,answer=f.answer.value.trim(),confirm=f.confirmation.value.trim(),question=f.question.value;
   if(answer!==confirm){secretFormStatus.textContent="Les deux réponses ne correspondent pas.";return;}
   if(answer.length<3||new TextEncoder().encode(answer).length>64){secretFormStatus.textContent="Votre réponse doit contenir au moins 3 caractères et au maximum 64 octets.";return;}
   if(!question)return;secretBusy=true;sButton.disabled=true;secretFormStatus.textContent="Vérification…";
   try{
    const r=enabled?await client.rpc("ovr_driver_secret_change",{p_current_answer:f.current.value,p_question_id:question,p_new_answer:answer,p_confirm_answer:confirm}):await client.rpc("ovr_driver_secret_enroll",{p_question_id:question,p_answer:answer});
    if(stopped)return;
    const ok=enabled?r.data==="changed":r.data===true;
    if(r.error||!ok){secretFormStatus.textContent=r.data==="invalid_current"?"La réponse actuelle est incorrecte.":r.data==="try_later"?"Trop de tentatives. Réessayez dans 15 minutes.":r.data==="invalid_new"?"Vérifiez votre nouvelle réponse et sa confirmation.":"Impossible de confirmer la modification. Reconnectez-vous si nécessaire.";f.current.value="";return;}
    enabled=true;configureSecret();secretForm.reset();secretForm.hidden=true;secretStatus.textContent="Votre nouvelle question secrète est enregistrée.";
   }catch{if(!stopped)secretFormStatus.textContent="Vérification indisponible. Réessayez.";}
   finally{secretBusy=false;if(!stopped)sButton.disabled=false;}
  });
  const clearDigits=()=>digits.forEach(d=>d.value="");
  const fillDigits=(v,i)=>{const a=String(v||"").replace(/[^0-9]/g,"").slice(0,6);if(!a)return;const start=a.length===6?0:i;[...a].forEach((x,j)=>{if(digits[start+j])digits[start+j].value=x;});digits[Math.min(start+a.length,5)].focus();digits[Math.min(start+a.length,5)].select();};
  digits.forEach((d,i)=>{d.addEventListener("input",()=>{const v=d.value;d.value="";fillDigits(v,i);});d.addEventListener("paste",e=>{e.preventDefault();fillDigits(e.clipboardData?.getData("text"),i);});d.addEventListener("keydown",e=>{if(e.key==="Backspace"&&!d.value&&i){e.preventDefault();digits[i-1].value="";digits[i-1].focus();}});d.addEventListener("focus",()=>d.select());});
  function resetPassword(){passwordForm.reset();clearDigits();verification.hidden=true;passwordNonceRequired=false;passwordStatus.textContent="";}
  passwordOpen.addEventListener("click",()=>{if(!passwordBusy){resetPassword();passwordForm.hidden=false;passwordForm.elements.password.focus();}});
  byId("driver-password-cancel").addEventListener("click",()=>{if(!passwordBusy){resetPassword();passwordForm.hidden=true;}});
  async function sendCode(){
   passwordNonceRequired=true;verification.hidden=false;clearDigits();
   const r=await client.auth.reauthenticate();if(stopped)return;
   if(r.error){passwordStatus.textContent="L’envoi du code n’a pas abouti. Réessayez.";return;}
   passwordStatus.textContent="Code envoyé à votre adresse e-mail. Saisissez les six chiffres.";digits[0].focus();
  }
  resend.addEventListener("click",async()=>{if(stopped||passwordBusy)return;passwordBusy=true;pButton.disabled=resend.disabled=true;try{await sendCode();}catch{passwordStatus.textContent="L’envoi du code n’a pas abouti.";}finally{passwordBusy=false;pButton.disabled=resend.disabled=false;}});
  passwordForm.addEventListener("submit",async e=>{
   e.preventDefault();if(stopped||passwordBusy)return;
   const password=passwordForm.elements.password.value;
   if(password.length<12){passwordStatus.textContent="Choisissez un mot de passe d’au moins 12 caractères.";return;}
   if(password!==passwordForm.elements.confirm.value){passwordStatus.textContent="Les mots de passe ne correspondent pas.";return;}
   const nonce=digits.map(d=>d.value).join("");
   if(passwordNonceRequired&&!/^\d{6}$/.test(nonce)){passwordStatus.textContent="Saisissez les six chiffres de votre code.";return;}
   passwordBusy=true;pButton.disabled=resend.disabled=true;passwordStatus.textContent="Enregistrement…";
   try{
    const r=await client.auth.updateUser(passwordNonceRequired?{password,nonce}:{password});
    if(stopped)return;
    if(r.error){
     if(r.error.code==="reauthentication_needed"){await sendCode();return;}
     passwordStatus.textContent=passwordNonceRequired?"Vérifiez le code reçu et le nouveau mot de passe.":"La modification n’a pas été confirmée. Vérifiez le mot de passe choisi.";
     return;
    }
    resetPassword();passwordForm.hidden=true;passwordOpen.textContent="Mot de passe modifié · Modifier à nouveau";
   }catch{if(!stopped)passwordStatus.textContent="Modification indisponible. Réessayez.";}
   finally{passwordBusy=false;if(!stopped)pButton.disabled=resend.disabled=false;}
  });
  return {stop(){stopped=true;secretForm.reset();resetPassword();secretForm.hidden=passwordForm.hidden=true;}};
 }
 window.OVRDriverAccountSecurity=Object.freeze({mount});
})();
