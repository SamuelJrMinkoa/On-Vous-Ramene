(()=>{
 const byId=id=>document.getElementById(id);
 function mount(client,onSigned){
  const form=byId("driver-attestation-form"),paper=byId("driver-attestation-paper"),status=byId("driver-attestation-status"),submit=form?.querySelector('[type="submit"]');
  if(!form||!paper||!submit)return;
  let active=null,busy=false,stopped=false,signed=false,epoch=0;
  const consent=paper.parentElement.querySelector('.driver-attestation-sign > p');
  function gate(){submit.disabled=stopped||busy||signed||!active||!form.elements.accepted.checked||!form.elements.first_name.value.trim()||!form.elements.last_name.value.trim();}
  async function load(){
   if(stopped||busy)return;busy=true;const e=++epoch;active=null;gate();status.textContent="Chargement de l’attestation officielle…";
   try{
    const r=await client.rpc("ovr_driver_attestation_self");if(stopped||e!==epoch)return;
    const d=r.data;if(r.error||!d||typeof d.content_text!=="string"||typeof d.version!=="string"||!/^[a-f0-9]{64}$/.test(d.content_hash||""))throw Error();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(d.content_text)))).map(x=>x.toString(16).padStart(2,"0")).join("");
    if(stopped||e!==epoch)return;if(hash!==d.content_hash)throw Error();
    const doc=JSON.parse(d.content_text);if(doc.version!==d.version||!Array.isArray(doc.sections)||!doc.sections.every(x=>typeof x.title==="string"&&typeof x.text==="string")||typeof doc.title!=="string"||typeof doc.intro!=="string"||typeof doc.consent!=="string")throw Error();
    paper.dataset.version=d.version;paper.dataset.contentSha256=d.content_hash;
    paper.querySelector("h2").textContent=doc.title;
    paper.querySelector(":scope > p").textContent=doc.intro;
    for(const section of paper.querySelectorAll(":scope > section"))section.remove();
    for(const clause of doc.sections){const section=document.createElement("section"),title=document.createElement("h3"),copy=document.createElement("p");title.textContent=clause.title;copy.textContent=clause.text;section.append(title,copy);paper.append(section);}
    if(consent)consent.textContent=doc.consent;
    active={version:d.version,hash:d.content_hash};signed=d.state==="signed";
    if(signed){form.reset();form.elements.first_name.disabled=form.elements.last_name.disabled=form.elements.accepted.disabled=true;const date=new Date(d.signed_at);status.textContent="Attestation signée"+(Number.isFinite(date.getTime())?" le "+new Intl.DateTimeFormat("fr-FR",{dateStyle:"long",timeStyle:"short",timeZone:"Europe/Paris"}).format(date):"")+".";
    }else{form.elements.first_name.disabled=form.elements.last_name.disabled=form.elements.accepted.disabled=false;status.textContent="";}
   }catch{if(!stopped&&e===epoch)status.textContent="Impossible de charger l’attestation officielle. Revenez dans Mes documents puis réessayez.";}
   finally{if(!stopped&&e===epoch){busy=false;gate();}}
  }
  form.addEventListener("input",gate);
  form.addEventListener("submit",async e=>{
   e.preventDefault();gate();if(submit.disabled||!form.reportValidity())return;
   const version=active.version,hash=active.hash,first=form.elements.first_name.value.trim(),last=form.elements.last_name.value.trim();
   busy=true;gate();status.textContent="Enregistrement de votre signature…";
   try{
    const r=await client.rpc("ovr_driver_attestation_sign",{p_version:version,p_content_hash:hash,p_first_name:first,p_last_name:last,p_accepted:true});if(stopped)return;
    if(r.error||r.data?.state!=="signed"){status.textContent="Signature non confirmée. Saisissez votre prénom et votre nom exactement comme dans votre profil.";return;}
    signed=true;status.textContent="Votre attestation est signée. Merci.";form.elements.first_name.disabled=form.elements.last_name.disabled=form.elements.accepted.disabled=true;onSigned?.();
   }catch{if(!stopped)status.textContent="Enregistrement non confirmé. Réessayez.";}
   finally{busy=false;gate();}
  });
  gate();
  return {load,stop(){stopped=true;epoch++;form.reset();active=null;gate();}};
 }
 window.OVRDriverAttestation=Object.freeze({mount});
})();
