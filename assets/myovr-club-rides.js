(() => {
  const box=document.querySelector('#myovr-club-rides');
  const bookingPanel=box?.closest('[data-myovr-panel="bookings"]');
  const client=window.ovrSupabase;
  if(!box||!bookingPanel||!client)return;
  const list=box.querySelector('[data-club-rides-list]');
  const status=box.querySelector('[data-club-rides-status]');
  const retry=box.querySelector('[data-club-rides-retry]');
  const validations={
    validated:'Trajet validé',
    pending_event:'Événement en attente de validation',
    cancelled:'Trajet annulé',
  };
  const costs={
    awaiting_estimate:'Tarif à calculer',
    awaiting_payment:'Paiement en attente',
  };
  const timeFormatter=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Paris'});
  const el=(tag,txt,cls)=>{const node=document.createElement(tag);if(txt)node.textContent=txt;if(cls)node.className=cls;return node;};
  const clean=(value,fallback,max=350)=>typeof value==='string'&&value.trim()?value.trim().slice(0,max):fallback;
  let identity=null, generation=0, inflight=false, queued=false;
  function reset(){
    generation++;
    inflight=false;queued=false;identity=null;
    status.textContent='';retry.hidden=true;list.replaceChildren();box.hidden=true;
  }
  function pickupText(value){
    const t=typeof value==='string'?new Date(value):null;
    return t&&!isNaN(t)?timeFormatter.format(t):'Horaire non renseigné';
  }
  function row(data){
    const card=el('li',null,'myovr-club-ride');
    const heading=el('header');
    const cancelled=data.validation_state==='cancelled'||data.state==='cancelled';
    const validation=cancelled?validations.cancelled:(Object.hasOwn(validations,data.validation_state)?validations[data.validation_state]:'Statut du trajet non renseigné');
    heading.append(el('h3',clean(data.event_name,'Événement OVR Club',180)),el('span',validation,'myovr-club-ride-state'));
    const cost=!cancelled&&Object.hasOwn(costs,data.state)?costs[data.state]:null;
    const details=el('dl');
    for(const [label,value] of [
      ['Date et heure demandées',pickupText(data.pickup_at)],
      ['Lieu de prise en charge',clean(data.pickup_label,'Lieu non renseigné')],
      ['Ville de destination',clean(data.destination_city,'Ville non renseignée',100)],
    ]){const detail=el('div');detail.append(el('dt',label),el('dd',value));details.append(detail);}
    card.append(heading);if(cost)card.append(el('p',cost,'myovr-club-ride-cost'));card.append(details);return card;
  }
  async function refresh(){
    if(!identity||bookingPanel.hidden)return;
    if(inflight){queued=true;return;}
    inflight=true;retry.hidden=true;
    const current=generation;
    box.hidden=false;
    if(!list.childElementCount)status.textContent='Chargement des courses OVR Club…';
    try{
      const {data,error}=await client.rpc('myovr_list_club_event_rides_v2');
      if(current!==generation)return;
      if(error||!Array.isArray(data))throw new Error();
      const seen=new Set(), own=[];
      // Only render this owner-specific authenticated RPC's returned rows, never membership rows.
      for(const entry of data){
        if(!entry||typeof entry.id!=='string'||!entry.id||seen.has(entry.id))continue;
        seen.add(entry.id);own.push(row(entry));
      }
      list.replaceChildren(...own);
      status.textContent=own.length?'':'Aucune course d’événement enregistrée pour le moment.';
    }catch{
      if(current===generation){list.replaceChildren();status.textContent='Vos courses OVR Club ne sont pas disponibles pour le moment.';retry.hidden=false;}
    }finally{
      if(current===generation){inflight=false;if(queued){queued=false;void refresh();}}
    }
  }
  window.addEventListener('myovr:ready',event=>{
    const id=event.detail?.user?.id;
    if(typeof id!=='string'||!id)return;
    const changed=id!==identity;
    if(changed){reset();identity=id;void refresh();}
  });
  window.addEventListener('myovr:view-changed',event=>{if(event.detail?.view==='bookings')void refresh();});
  window.addEventListener('myovr:club-ride-saved',()=>{void refresh();});
  window.addEventListener('myovr:signed-out',reset);
  retry.addEventListener('click',()=>{void refresh();});
})();
