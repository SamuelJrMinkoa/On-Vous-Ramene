(()=>{
 const form=document.getElementById('unsubscribe-form'), error=document.getElementById('unsubscribe-error'),success=document.getElementById('unsubscribe-success'),unavailable=document.getElementById('unsubscribe-unavailable');
 const cfg=window.OVR_SUPABASE_CONFIG;
 if(!cfg?.anonKey||cfg.url?.replace(/\/$/,'')!=='https://wipiaowobcylrqqcpmlt.supabase.co'){unavailable.textContent='Service temporairement indisponible. Réessayez ultérieurement.';return;}
 form.hidden=false;unavailable.hidden=true;
 const submit=form.querySelector('button[type="submit"]');
 form.addEventListener('submit',async event=>{
   event.preventDefault();if(submit.disabled)return;
   const email=form.elements.email.value.trim().toLowerCase();
   if(!form.reportValidity())return;
   submit.disabled=true;error.textContent='Validation en cours…';
   try{
    const response=await fetch(cfg.url.replace(/\/$/,'')+'/functions/v1/marketing-unsubscribe',{
      method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+cfg.anonKey,'apikey':cfg.anonKey},
      // Existing API contract: submit the single address without a second UI field.
      body:JSON.stringify({email,confirm_email:email}),credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(15000)
    });
    const data=await response.json().catch(()=>({}));
    if(response.ok&&data.ok===true){form.reset();form.hidden=true;error.textContent='';success.hidden=false;success.focus();return;}
    error.textContent=response.status===429?'Trop de tentatives. Réessayez dans une minute.':response.status===400?'Vérifiez votre adresse e-mail.':'La désinscription n’a pas pu être confirmée. Veuillez réessayer.';
   }catch{error.textContent='La désinscription n’a pas pu être confirmée. Veuillez réessayer.';}
   finally{submit.disabled=false;}
 });
})();
