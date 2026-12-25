(() => {
 const form=document.getElementById('pro-partnership');if(!form)return;
 const status=document.getElementById('pro-partnership-status'),receipt=document.getElementById('pro-partnership-success'),button=form.querySelector('button[type=submit]');
 const config=window.OVR_SUPABASE_CONFIG||{};
 if(!config.url||!config.anonKey){status.textContent="L’envoi est momentanément indisponible. Réessayez plus tard.";return;}
 const keys=['name','company','email','phone','structure','place','message','website'];
 let requestId,submitting=false;
 form.addEventListener('input',()=>{if(!submitting){requestId=null;status.textContent='';}});
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(submitting||!form.reportValidity())return;
  const data=new FormData(form), payload=Object.fromEntries(keys.map(k=>[k,String(data.get(k)||'').trim()]));
  if(!payload.name||!payload.message){status.textContent='Renseignez votre nom et votre proposition.';return;}
  requestId=requestId||crypto.randomUUID();payload.requestId=requestId;
  submitting=true;button.disabled=true;form.setAttribute('aria-busy','true');status.textContent='Envoi de votre demande…';
  try{
   const response=await fetch(config.url.replace(/\/$/,'')+'/functions/v1/ovr-partnership-contact',{method:'POST',headers:{apikey:config.anonKey,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(18000)});
   const data=await response.json().catch(()=>null);
   if(!response.ok||data?.sent!==true){
    status.textContent=response.status===429?'Trop de tentatives. Réessayez un peu plus tard.':'L’envoi n’a pas pu être confirmé. Réessayez sans ressaisir votre demande.';
    return;
   }
   form.reset();form.hidden=true;receipt.hidden=false;receipt.focus();requestId=null;
  }catch{status.textContent='L’envoi n’a pas pu être confirmé. Réessayez sans ressaisir votre demande.';}
  finally{submitting=false;form.removeAttribute('aria-busy');button.disabled=false;}
 });
 button.disabled=false;
})();