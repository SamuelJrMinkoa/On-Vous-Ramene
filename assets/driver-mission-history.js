(()=>{
 const el=(tag,val,cls)=>{const n=document.createElement(tag);if(val)n.textContent=val;if(cls)n.className=cls;return n;};
 const formatter=new Intl.DateTimeFormat("fr-FR",{weekday:"long",day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Paris"});
 const labels={accepted:"Confirmée",pending_validation:"En attente de validation",under_review:"En cours de validation",in_progress:"En cours",completed:"Terminée",cancelled:"Annulée",refused:"Refusée"};
 function mount(client){
  const upcoming=document.getElementById("driver-assigned-missions-list"),history=document.getElementById("driver-history-missions-list"),prev=document.getElementById("driver-history-prev"),next=document.getElementById("driver-history-next");
  if(!upcoming||!history)return;
  let gone=false,seq=0,offset=0;const limit=50;
  function card(row){
   const item=el("article",null,"driver-history-card");
   item.append(el("h2",row.reservation_number||"Mission myOVR"));
   const date=new Date(row.pickup_at);
   const label=Number.isFinite(date.getTime())?formatter.format(date):"Date non renseignée";
   const status=labels[row.booking_status]||"Statut non renseigné";
   item.append(el("p",label.charAt(0).toUpperCase()+label.slice(1)),el("p","Statut : "+status));
   if(Number.isFinite(row.duration_seconds)&&row.duration_seconds>0)item.append(el("p","Durée estimée : "+Math.ceil(row.duration_seconds/60)+" min"));
   if(row.booking_status==="accepted"&&Number.isFinite(date.getTime())&&date.getTime()<Date.now())item.append(el("p","Horaire passé, fin de mission non enregistrée."));
   return item;
  }
  async function refresh(){
   if(gone)return;const epoch=++seq;
   const panel=document.querySelector('[data-driver-panel="history"]'),past=panel&&!panel.hidden;
   const target=past?history:upcoming;target.replaceChildren(el("p","Chargement des missions…","driver-history-empty"));
   prev.disabled=next.disabled=true;
   try{
    const r=await client.rpc("ovr_driver_myovr_mission_history",{p_limit:limit,p_offset:past?offset:0,p_scope:past?"history":"upcoming"});
    if(gone||epoch!==seq)return;
    if(r.error||!Array.isArray(r.data?.missions)||!Number.isInteger(r.data?.total))throw Error();
    const records=past?r.data.missions:r.data.missions.filter(row=>row.booking_status==="in_progress");
    if(!past)document.getElementById("driver-current-missions").hidden=!records.length;
    target.replaceChildren(...records.map(card));
    if(!records.length&&past)target.append(el("p",past?"Aucune mission dans votre historique pour le moment.":"Vous n’avez aucune mission à venir pour le moment.","driver-history-empty"));
    if(past){prev.disabled=offset===0;next.disabled=offset+limit>=r.data.total;}
   }catch{if(!gone&&epoch===seq)target.replaceChildren(el("p","Impossible de charger vos missions. Actualisez pour réessayer.","driver-history-empty"));}
  }
  prev.addEventListener("click",()=>{offset=Math.max(0,offset-limit);void refresh();});
  next.addEventListener("click",()=>{offset+=limit;void refresh();});
  for(const button of document.querySelectorAll("[data-driver-history-refresh]"))button.addEventListener("click",refresh);
  return {refresh,stop(){gone=true;seq++;upcoming.replaceChildren();history.replaceChildren();}};
 }
 window.OVRDriverMissionHistory=Object.freeze({mount});
})();
