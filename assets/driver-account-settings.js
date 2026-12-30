(()=>{
 const byId=id=>document.getElementById(id);
 const phrase='SUPPRIMER MON ESPACE CHAUFFEUR';
 function attach(client,initialState,onClosed){
  const profile=byId('driver-current-profile'),form=byId('driver-current-profile-form'),profileStatus=byId('driver-current-profile-status'),retry=byId('driver-current-profile-retry');
  const account=byId('driver-close-account'),open=byId('driver-close-account-open'),dialog=byId('driver-close-account-dialog'),closeForm=byId('driver-close-account-form'),closeStatus=byId('driver-close-dialog-status');
  if(!client||!profile||!form||!account||!open||!dialog||!closeForm)return;
  let stopped=false,closing=false,saving=false,loading=false;
  const setStatus=(el,text,isError=false)=>{if(el){el.textContent=text;el.dataset.error=String(isError)}};
  const write=data=>{
   form.elements.phone.value=typeof data?.phone==='string'?data.phone:'';
   form.elements.street.value=typeof data?.address?.street==='string'?data.address.street:'';
   form.elements.postal_code.value=typeof data?.address?.postal_code==='string'?data.address.postal_code:'';
   form.elements.city.value=typeof data?.address?.city==='string'?data.address.city:'';
   form.elements.additional_info.value=typeof data?.additional_info==='string'?data.additional_info:'';
   form.elements.license_years.value=Number.isInteger(data?.license_years)&&data.license_years>=0&&data.license_years<=99?String(data.license_years):'';
   form.elements.share_phone.checked=false;form.elements.share_phone.required=Boolean(form.elements.phone.value.trim());
  };
  form.elements.phone.addEventListener('input',()=>{form.elements.share_phone.required=Boolean(form.elements.phone.value.trim());form.elements.share_phone.checked=false;});
  async function load(){
   if(stopped||loading||saving)return;loading=true;retry.hidden=true;setStatus(profileStatus,'Chargement de vos informations…');
   try{const {data,error}=await client.rpc('ovr_driver_profile_contact_self',{p_action:'get'});if(stopped)return;if(error||!data)throw Error('load');write(data);form.hidden=false;setStatus(profileStatus,'');}
   catch{if(!stopped){form.hidden=true;retry.hidden=false;setStatus(profileStatus,'Impossible de charger vos informations. Réessayez.',true)}}
   finally{loading=false;}
  }
  retry.addEventListener('click',load);
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(stopped||saving||!form.reportValidity())return;
   const raw=form.elements.license_years.value,years=raw===''?null:Number(raw);
   if(years!==null&&(!Number.isInteger(years)||years<0||years>99)){setStatus(profileStatus,'Indiquez un nombre entier de 0 à 99 années.',true);return;}
   const phone=form.elements.phone.value.trim();
   if(phone&&!form.elements.share_phone.checked){setStatus(profileStatus,'Confirmez votre numéro de contact chauffeur.',true);return;}
   const payload={p_action:'set',p_phone:phone,p_address:{street:form.elements.street.value.trim(),postal_code:form.elements.postal_code.value.trim(),city:form.elements.city.value.trim()},p_additional_info:form.elements.additional_info.value.trim(),p_license_years:years,p_share_phone:form.elements.share_phone.checked};
   saving=true;const button=form.querySelector('button[type="submit"]');button.disabled=true;setStatus(profileStatus,'Enregistrement…');
   try{const {data,error}=await client.rpc('ovr_driver_profile_contact_self',payload);if(stopped)return;if(error||!data)throw Error('save');write(data);setStatus(profileStatus,'Vos informations chauffeur ont été enregistrées. Votre dossier initial reste inchangé.');}
   catch{if(!stopped)setStatus(profileStatus,'Modification non confirmée. Vérifiez le téléphone, les champs ou reconnectez-vous.',true);}
   finally{saving=false;if(!stopped)button.disabled=false;}
  });
  const confirmation=closeForm.elements.confirmation,submit=closeForm.querySelector('button[type="submit"]'),cancel=closeForm.querySelector('[data-driver-close-cancel]');
  const check=()=>{submit.disabled=closing||confirmation.value!==phrase;};
  confirmation.addEventListener('input',check);
  const closeDialog=()=>{if(!closing&&dialog.open)dialog.close();};
  cancel.addEventListener('click',closeDialog);
  dialog.addEventListener('cancel',e=>{if(closing)e.preventDefault()});
  open.addEventListener('click',()=>{if(stopped||closing)return;closeForm.reset();setStatus(closeStatus,'');check();dialog.showModal();confirmation.focus();});
  closeForm.addEventListener('submit',async e=>{
   e.preventDefault();if(stopped||closing||confirmation.value!==phrase)return;
   closing=true;check();cancel.disabled=true;open.disabled=true;setStatus(closeStatus,'Fermeture de votre espace chauffeur…');
   try{
    const {data,error}=await client.rpc('ovr_driver_close_account_self',{p_confirmation:phrase});
    if(stopped)return;if(error||!data)throw Error('close');
    if(data.state==='has_assignment'){setStatus(closeStatus,'Une mission est encore attribuée à votre compte. Terminez-la ou contactez OVR avant de fermer votre espace.',true);return}
    if(data.state!=='closed')throw Error('close');
    setStatus(closeStatus,'Votre accès chauffeur a été fermé. Les espaces liés sont préservés.');
    // Local driver session only; no global auth/user deletion.
    try{await client.auth.signOut({scope:'local'})}catch{}
    if(typeof onClosed==='function')onClosed();else location.replace('/espace-chauffeur?compte=ferme');
   }catch{if(!stopped)setStatus(closeStatus,'Fermeture non confirmée. Reconnectez-vous puis réessayez.',true);}
   finally{closing=false;if(!stopped){cancel.disabled=false;open.disabled=false;check();}}
  });
  profile.hidden=!['pending','active'].includes(initialState);account.hidden=!['pending','active','suspended'].includes(initialState);
  if(!profile.hidden)void load();
  return {stop(){stopped=true;form.reset();closeForm.reset();profile.hidden=true;account.hidden=true;if(dialog.open)dialog.close();}};
 }
 window.OVRDriverAccountSettings=Object.freeze({attach});
})();
