(()=>{
 const root=document.getElementById("driver-mission-alert-settings");
 function mount(client){
  if(!root||root.dataset.mounted||!client)return;
  root.dataset.mounted="true";root.hidden=false;
  const toggle=document.getElementById("driver-mission-alert-switch"),status=document.getElementById("driver-mission-alert-status"),retry=document.getElementById("driver-mission-alert-retry");
  let enabled=null,busy=false,stopped=false,seq=0;
  function paint(value){enabled=value;toggle.setAttribute("aria-checked",String(value));status.textContent=value?"Alertes activées.":"Alertes désactivées.";retry.hidden=true;}
  async function load(){
   if(stopped||busy)return;busy=true;const epoch=++seq;toggle.disabled=true;retry.hidden=true;status.textContent="Chargement de votre préférence…";
   try{const r=await client.rpc("ovr_driver_mission_alert_preference");if(stopped||epoch!==seq)return;if(r.error||typeof r.data?.enabled!=="boolean")throw Error();paint(r.data.enabled);}
   catch{if(!stopped){enabled=null;status.textContent="Impossible de charger votre préférence. Réessayez.";retry.hidden=false;}}
   finally{if(!stopped&&epoch===seq){busy=false;toggle.disabled=enabled===null;}}
  }
  async function change(){
   if(stopped||busy||enabled===null)return;
   busy=true;toggle.disabled=true;retry.hidden=true;const epoch=++seq,previous=enabled;
   status.textContent="Enregistrement…";
   try{const r=await client.rpc("ovr_driver_set_mission_alert_preference",{p_enabled:!previous});if(stopped||epoch!==seq)return;if(r.error||typeof r.data?.enabled!=="boolean")throw Error();paint(r.data.enabled);}
   catch{if(!stopped){enabled=null;status.textContent="Enregistrement non confirmé. Actualisez votre préférence.";retry.hidden=false;}}
   finally{if(!stopped&&epoch===seq){busy=false;toggle.disabled=enabled===null;}}
  }
  toggle.addEventListener("click",change);retry.addEventListener("click",load);void load();
  return {stop(){stopped=true;seq++;enabled=null;toggle.disabled=true;root.hidden=true;}};
 }
 window.OVRDriverMissionAlerts=Object.freeze({mount});
})();
