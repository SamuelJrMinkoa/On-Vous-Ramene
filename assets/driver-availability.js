(()=>{
 const root=document.getElementById("driver-availability");
 function mount(client,onChange){
  if(!root||root.dataset.mounted||!client)return;
  root.dataset.mounted="true";root.hidden=false;
  const toggle=document.getElementById("driver-availability-switch"),status=document.getElementById("driver-availability-status"),retry=document.getElementById("driver-availability-retry"),label=toggle.querySelector(".driver-availability-switch-label");
  let online=null,eligible=true,pending=false,closed=false,seq=0;
  function paint(value,canGoOnline){
   online=value;eligible=canGoOnline!==false;
   toggle.setAttribute("aria-checked",String(value));label.textContent=value?"ON":"OFF";
   status.textContent=value?"Profil disponible : vous recevez les nouvelles demandes.":eligible?"Profil indisponible : aucune nouvelle demande.":"Complétez votre dossier pour activer votre disponibilité.";
   retry.hidden=true;
  }
  async function load(silent=false){
   if(closed||pending)return;pending=true;const e=++seq,previous=online;toggle.disabled=true;retry.hidden=true;if(!silent||previous===null)status.textContent="Vérification de votre disponibilité…";
   try{const r=await client.rpc("ovr_driver_availability");if(closed||e!==seq)return;if(r.error||typeof r.data?.online!=="boolean")throw Error();paint(r.data.online,r.data.eligible);if(previous!==online)onChange?.(online);}
   catch{if(!closed){online=null;status.textContent="Disponibilité non confirmée. Réessayez.";retry.hidden=false;}}
   finally{if(!closed&&e===seq){pending=false;toggle.disabled=online===null||(!eligible&&!online);}}
  }
  async function change(){
   if(closed||pending||online===null||(!eligible&&!online))return;
   pending=true;toggle.disabled=true;const e=++seq,next=!online;status.textContent=next?"Activation de votre disponibilité…":"Passage en mode indisponible…";
   try{const r=await client.rpc("ovr_driver_set_availability",{p_online:next});if(closed||e!==seq)return;if(r.error||typeof r.data?.online!=="boolean")throw Error();paint(r.data.online,r.data.eligible);onChange?.(online);}
   catch{if(!closed){online=null;retry.hidden=false;status.textContent="Modification non confirmée. Vérifiez votre statut."}}
   finally{if(!closed&&e===seq){pending=false;toggle.disabled=online===null||(!eligible&&!online);}}
  }
  toggle.addEventListener("click",change);retry.addEventListener("click",()=>void load());
  const onFocus=()=>{if(!closed&&!pending)void load(true);};window.addEventListener("focus",onFocus);const timer=setInterval(()=>{if(document.visibilityState==="visible")onFocus();},15000);
  void load();return{stop(){closed=true;seq++;toggle.disabled=true;root.hidden=true;clearInterval(timer);window.removeEventListener("focus",onFocus);}};
 }
 window.OVRDriverAvailability=Object.freeze({mount});
})();
