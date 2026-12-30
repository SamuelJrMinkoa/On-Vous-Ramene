(()=>{
 const el=(tag,txt,cls)=>{let n=document.createElement(tag);if(txt)n.textContent=txt;if(cls)n.className=cls;return n};
 const titles={front:'Avant',rear:'Arrière',left:'Côté gauche',right:'Côté droit',dashboard:'Compteur'};
 const stages={pickup_photos:'Informations confirmées · photos de départ attendues',in_progress:'Course en cours · départ validé',return_photos:'Arrivée confirmée · photos de fin attendues',ready_to_close:'Photos de fin validées · clôture attendue',completed:'Mission clôturée'};
 const fmt=v=>v?new Date(v).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}):'Non enregistré';
 function attach(client,container,id){
  const panel=el('section',null,'admin-trip-card');panel.append(el('h3','Suivi de la prise en charge et de la fin de course'),el('p','Dossier interne OVR : les photos, confirmations et signalements ne sont jamais envoyés au client.'));
  const refresh=el('button','Actualiser le suivi','button button-secondary');refresh.type='button';const body=el('div');panel.append(refresh,body);container.append(panel);
  const urls=[];let epoch=0;function clear(){for(const url of urls)URL.revokeObjectURL(url);urls.length=0;body.replaceChildren()}
  const observer=new MutationObserver(()=>{if(!panel.isConnected){epoch++;clear();observer.disconnect()}});observer.observe(document.body,{childList:true,subtree:true});
  async function load(){const e=++epoch;clear();body.append(el('p','Chargement du dossier…'));refresh.disabled=true;
   try{const r=await client.rpc('ovr_admin_trip_inspections',{p_booking_id:id});if(e!==epoch||!panel.isConnected)return;if(r.error||!Array.isArray(r.data))throw Error();clear();
    if(!r.data.length){body.append(el('p','Le processus n’a pas encore commencé.'));return;}
    for(const row of r.data){
     const card=el('article',null,'admin-trip-record');card.append(el('h4',row.driver_name||'Chauffeur'),el('strong',stages[row.stage]||'État non renseigné','admin-trip-stage'));
     const facts=el('dl',null,'admin-trip-facts');const d=row.confirmed_details||{};for(const [k,v] of [['Prénom confirmé',d.first_name],['Départ confirmé',d.origin],['Arrivée confirmée',d.destination],['Date et heure prévues',fmt(d.pickup_at)],['Vérification du client et du trajet',fmt(row.confirmed_at)],['Départ validé',fmt(row.started_at)],['Arrivée en sécurité confirmée',fmt(row.arrived_at)],['Photos de fin validées',fmt(row.after_validated_at)],['Clôture',fmt(row.completed_at)]]){const n=el('div');n.append(el('dt',k),el('dd',v||'—'));facts.append(n)}card.append(facts);
     if(row.incident){const note=el('div',null,'admin-trip-incident');note.append(el('h4','Un événement a été signalé'),el('p',row.incident),el('strong',row.investigation_requested?'Le chauffeur demande un suivi par OVR.':'Le chauffeur ne demande pas de suivi particulier.'));card.append(note)}
     else if(row.arrived_at)card.append(el('p','Le chauffeur déclare que tout s’est bien passé.'));
     for(const [label,paths] of [['Photos avant la course',row.before_photos],['Photos après la course',row.after_photos]]){
      const section=el('section',null,'admin-trip-photo-section');section.append(el('h4',label));const grid=el('div',null,'admin-trip-photo-grid');section.append(grid);
      for(const [slot,n] of Object.entries(titles)){const figure=el('figure');figure.append(el('figcaption',n));grid.append(figure);if(!paths?.[slot]){figure.append(el('p','En attente'));continue}
       const b=el('button','Afficher la photo','button button-secondary');b.type='button';figure.append(b);b.addEventListener('click',async()=>{b.disabled=true;try{const result=await client.storage.from('ovr-trip-inspections').download(paths[slot]);if(e!==epoch||!panel.isConnected)return;if(result.error||!result.data)throw Error();const url=URL.createObjectURL(result.data);urls.push(url);const img=el('img');img.src=url;img.alt=n;const link=el('a','Ouvrir en grand');link.href=url;link.target='_blank';link.rel='noopener noreferrer';b.replaceWith(img,link)}catch{b.textContent='Photo indisponible · Réessayer';b.disabled=false}});}
      card.append(section);}
     body.append(card);
    }
   }catch{if(e===epoch){clear();body.append(el('p','Impossible de charger le dossier. Actualisez pour réessayer.'))}}finally{if(e===epoch)refresh.disabled=false}
  }
  refresh.addEventListener('click',load);void load();
 }
 window.OVRAdminTripInspection={attach};
})();
