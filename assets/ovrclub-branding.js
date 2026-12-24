(()=>{
 const form=document.getElementById("club-branding-form"),top=document.querySelector("[data-club-private-brand]");
 if(!form||!top)return;
 const fields=form.querySelector("fieldset"),state=form.querySelector("[data-club-brand-status]"),preview=form.querySelector("[data-club-brand-preview]");
 const name=form.elements.display_name,accent=form.elements.accent;
 const colors=new Set(["gold","blue","green","purple"]);
 const normalize=r=>({display_name:typeof r?.display_name==="string"?r.display_name.trim():"",accent:colors.has(r?.accent)?r.accent:"gold"});
 let context=null,saved=normalize(),epoch=0;
 const draw=(el,r)=>{el.textContent=r.display_name||context?.business?.name||"Votre entreprise";el.dataset.accent=r.accent;};
 const paint=()=>draw(preview,normalize({display_name:name.value,accent:accent.value}));
 function apply(){name.value=saved.display_name;accent.value=saved.accent;paint();draw(top,saved);top.hidden=!saved.display_name&&saved.accent==="gold";}
 async function hydrate({client,user,business}){
  if(context&&context.user.id===user?.id&&context.business.id===business?.id){context.business=business;draw(top,saved);paint();return;}
  const run=++epoch;context=null;saved=normalize();fields.disabled=true;apply();
  if(!user?.id||!business?.id){state.textContent="Renseignez votre entreprise avant de personnaliser votre espace.";return;}
  context={client,user,business};state.textContent="Chargement…";
  try{
   const r=await client.from("professional_brand_preferences").select("display_name,accent").eq("business_id",business.id).maybeSingle();
   if(run!==epoch)return;
   if(r.error)throw r.error;saved=normalize(r.data);apply();fields.disabled=false;state.textContent="";
  }catch{if(run===epoch){context=null;state.textContent="Ce réglage n’est pas disponible pour le moment.";}}
 }
 form.addEventListener("input",paint);
 form.addEventListener("change",paint);
 form.addEventListener("reset",e=>{e.preventDefault();if(!fields.disabled){apply();state.textContent="Modifications non enregistrées annulées.";}});
 form.addEventListener("submit",async e=>{
  e.preventDefault();if(!context||fields.disabled||!form.reportValidity())return;
  const record=normalize({display_name:name.value,accent:accent.value}),run=epoch,snap=context;
  if([...record.display_name].length>60||/[\u0000-\u001f\u007f]/.test(record.display_name)){state.textContent="Saisissez un nom valide de 60 caractères maximum.";return;}
  fields.disabled=true;state.textContent="Enregistrement…";
  try{
   const {data,error}=await snap.client.from("professional_brand_preferences").upsert({business_id:snap.business.id,...record},{onConflict:"business_id"}).select("display_name,accent").single();
   if(run!==epoch)return;
   if(error||!data)throw Error("Enregistrement non confirmé");
   saved=normalize(data);apply();state.textContent="Votre bandeau OVR Club a été personnalisé.";
  }catch{if(run===epoch)state.textContent="Enregistrement impossible. Réessayez.";}
  finally{if(run===epoch)fields.disabled=false;}
 });
 window.OVRClubBranding=Object.freeze({hydrate});
})();
