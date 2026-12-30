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
   const date=new Date(row.pickup_at);
   const label=row.pickup_at&&Number.isFinite(date.getTime())?formatter.format(date):"Date non renseignée";
   const status=labels[row.booking_status]||"Statut non renseigné";
   const firstName=typeof row.first_name==="string"?row.first_name.trim().slice(0,100):"";
   const main=row.booking_status==="completed"?(firstName?"Votre course avec "+firstName+" est terminée":"Votre course est terminée"):row.booking_status==="cancelled"?(firstName?"Course annulée avec "+firstName:"Course annulée"):firstName?"Mission avec "+firstName:"Votre mission";
   const header=el("div",null,"driver-history-header"),badge=el("span",status,"driver-history-badge");
   badge.dataset.state=row.booking_status||"unknown";header.append(el("h2",main,"driver-history-title"),badge);item.append(header);
   const facts=el("dl",null,"driver-history-facts");
   function fact(name,value){const group=el("div");group.append(el("dt",name),el("dd",value));facts.append(group);}
   fact("Date et heure de prise en charge",label.charAt(0).toUpperCase()+label.slice(1));
   fact("Durée estimée du trajet",Number.isFinite(row.duration_seconds)&&row.duration_seconds>0?Math.ceil(row.duration_seconds/60)+" min":"Non renseignée");
   item.append(facts);
   if(row.reservation_number)item.append(el("p","Réservation : "+row.reservation_number,"driver-history-reference"));
   if(row.booking_status==="accepted"&&Number.isFinite(date.getTime())&&date.getTime()<Date.now())item.append(el("p","Horaire passé, fin de mission non enregistrée.","driver-history-note"));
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
    const records=past?r.data.missions:[]; // Active courses are shown with their process button in the assigned list.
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
