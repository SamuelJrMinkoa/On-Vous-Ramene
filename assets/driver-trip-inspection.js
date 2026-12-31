(()=>{
 const root=document.getElementById('driver-trip-inspection'),body=document.getElementById('driver-trip-inspection-body'),title=document.getElementById('driver-trip-inspection-title');
 if(!root||!body||!title)return;
 const closeButton=root.querySelector('[data-trip-close]');
 const angles=[['front','Avant'],['rear','Arrière'],['left','Côté gauche'],['right','Côté droit'],['dashboard','Compteur']];
 const el=(tag,txt,cls)=>{let n=document.createElement(tag);if(txt)n.textContent=txt;if(cls)n.className=cls;return n};
 const btn=(txt,fn,cls='primary')=>{let b=el('button',txt,'trip-button trip-'+cls);b.type='button';b.addEventListener('click',fn);return b};
 const dt=new Intl.DateTimeFormat('fr-FR',{dateStyle:'full',timeStyle:'short',timeZone:'Europe/Paris'});
 let current=null,client=null,driver=null,onChange=null,seq=0,busy=false,urls=[],chooser=null;
 const release=()=>{for(const u of urls)URL.revokeObjectURL(u);urls=[]};
 const clear=()=>{chooser?.close();chooser?.remove();chooser=null;release();body.replaceChildren()};
 const fail=(txt)=>{const s=body.querySelector('.trip-status')||el('p',null,'trip-status');s.textContent=txt;s.setAttribute('role','alert');if(!s.isConnected)body.prepend(s)};
 function showModal(){if(!root.open)root.showModal();}
 function finish(){if(!busy&&root.open)root.close()}
 closeButton?.addEventListener('click',finish);
 root.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
 root.addEventListener('close',()=>{if(root.open)return;seq++;clear();current=null;client=null;driver=null;onChange=null;});
 function step(heading,description,wide=false){
   clear();root.dataset.wide=String(wide);title.textContent=heading;
   const panel=el('section',null,'trip-card');const h=el('h2',heading);panel.append(h);if(description)panel.append(el('p',description,'trip-intro'));body.append(panel);
   root.scrollTop=0;return panel;
 }
 async function rpc(action,payload={}){const r=await client.rpc('ovr_driver_trip_inspection',{p_booking_id:current,p_action:action,p_payload:payload});if(r.error||!r.data?.stage)throw Error('Enregistrement impossible. Vérifiez la connexion et les informations, puis réessayez.');return r.data}
 function control(panel,label,fn){
   const b=btn(label,async()=>{if(busy)return;busy=true;b.disabled=true;if(closeButton)closeButton.disabled=true;const e=seq;
      try{await fn(b);}catch(err){if(e===seq)fail(err.message||'Une erreur est survenue. Réessayez.');}
      finally{busy=false;b.disabled=false;if(closeButton)closeButton.disabled=false;}});
   panel.append(b);return b;
 }
 async function execute(action,payload={}){
   const e=seq,changed=onChange;const data=await rpc(action,payload);
   if(e===seq&&root.open){
     if(action==='start'&&data.stage==='in_progress'){
       step('Vous êtes maintenant prêt à faire la course.');
     }else render(data);
   }
   changed?.(data.stage);return data;
 }
 async function imageBlob(file){
  if(!file||file.size>25*1024*1024||(!file.type.startsWith('image/')&&!/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)))throw Error('Choisissez une photo ou un document image de 25 Mo maximum.');
  let url=URL.createObjectURL(file);try{
    const img=new Image();img.src=url;try{await img.decode()}catch{throw Error('Cette image ne peut pas être ouverte. Choisissez un JPG, PNG ou WebP.')}
    if(img.naturalWidth<400||img.naturalHeight<300)throw Error('Photo trop petite. Prenez une image nette, en meilleure résolution.');
    let scale=Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return await new Promise((resolve,reject)=>canvas.toBlob(b=>b&&b.size<=5242880?resolve(b):reject(Error('Photo trop lourde.')),'image/jpeg',.9));
  }finally{URL.revokeObjectURL(url)}
 }
 function photoChoice(label,choices){
  if(busy||chooser)return;
  const d=el('dialog',null,'trip-photo-chooser');chooser=d;const close=()=>{if(d.open)d.close();};
  const h=el('h3',label);d.append(h);
  for(const [text,input] of choices){d.append(btn(text,()=>{close();input.click()},'secondary'))}
  d.append(btn('Annuler',close,'secondary'));root.after(d);
  d.addEventListener('close',()=>{d.remove();if(chooser===d)chooser=null;},{once:true});
  try{d.showModal()}catch{chooser=null;d.remove()}
 }
 function photos(data,phase){
   const before=phase==='before',panel=step(before?'Photographiez le véhicule avant le départ':'Photographiez le véhicule à l’arrivée','Stationnez le véhicule. Reproduisez les cinq angles indiqués.',true);
   panel.append(el('p','Images d’illustration','trip-example-label'));
   const grid=el('div',null,'trip-photos');panel.append(grid);
   const saved={...data.pending_photos},selected={},statuses={},previews={};
   const e=seq;let processing=0;
   function update(){const count=angles.filter(([k])=>saved[k]||selected[k]).length;countLabel.textContent=count+' / 5 photos';submit.disabled=processing>0||count!==5;}
   for(const [key,label] of angles){
    const c=el('article',null,'trip-photo-card'),ref=el('img',null,'trip-example');ref.src='/assets/ovr-inspection-v2-'+key+'.webp';ref.alt='Exemple : '+label;ref.loading='eager';
    const preview=el('button',null,'trip-photo-preview');preview.type='button';preview.setAttribute('aria-label','Ajouter ou remplacer la photo : '+label);previews[key]=preview;
    const s=el('p',saved[key]?'Enregistrée':'Photo manquante','trip-photo-status');statuses[key]=s;s.dataset.state=saved[key]?'saved':'missing';
    const gallery=document.createElement('input'),capture=document.createElement('input'),documentFile=document.createElement('input');
    for(const f of [gallery,capture,documentFile]){f.type='file';f.accept='image/*';f.hidden=true;}capture.setAttribute('capture','environment');documentFile.accept='.jpg,.jpeg,.png,.webp,.heic,.heif,image/jpeg,image/png,image/webp,image/heic,image/heif';
    preview.addEventListener('click',()=>photoChoice('Ajouter une photo : '+label,[['Prendre une photo',capture],['Sélectionner une photo',gallery],['Sélectionner un document image',documentFile]]));
    const setFile=async file=>{if(!file||busy||e!==seq)return;processing++;update();try{const blob=await imageBlob(file);if(e!==seq)return;selected[key]=blob;const url=URL.createObjectURL(blob);urls.push(url);const im=el('img');im.src=url;im.alt='Votre photo : '+label;preview.replaceChildren(im);s.textContent='Photo prête';s.dataset.state='selected';}catch(err){s.textContent=err.message;s.dataset.state='missing'}finally{processing--;if(e===seq)update()}};
    for(const f of [gallery,capture,documentFile])f.addEventListener('change',()=>{void setFile(f.files?.[0]);f.value=''});
    c.append(el('h3',label),ref,preview,s,gallery,capture,documentFile);grid.append(c);
    if(saved[key])void client.storage.from('ovr-trip-inspections').download(saved[key]).then(r=>{if(!r.error&&r.data&&e===seq&&!selected[key]){const u=URL.createObjectURL(r.data);urls.push(u);const im=el('img');im.src=u;im.alt='Photo enregistrée : '+label;preview.replaceChildren(im)}}).catch(()=>{});
   }
   const countLabel=el('p',null,'trip-count');panel.append(countLabel);
   const submit=control(panel,before?'Valider les photos':'Valider les photos de fin',async()=>{
    const spin=el('div',null,'trip-processing');spin.append(el('span',null,'trip-spinner'),el('strong','Transmission sécurisée…'));panel.append(spin);
    try{
     const start=Date.now();
     for(const [key] of angles){if(!selected[key])continue;const path=driver+'/'+current+'/'+phase+'/'+key+'/'+crypto.randomUUID()+'.jpg';
       const r=await client.storage.from('ovr-trip-inspections').upload(path,selected[key],{contentType:'image/jpeg',upsert:false,cacheControl:'0'});if(r.error)throw Error('La photo « '+angles.find(a=>a[0]===key)[1]+' » n’a pas pu être transmise. Réessayez.');
       saved[key]=path;delete selected[key];statuses[key].textContent='Enregistrée';statuses[key].dataset.state='saved';
     }
     await new Promise(r=>setTimeout(r,Math.max(0,3000-(Date.now()-start))));
     await execute(before?'start':'validate_return',{photos:saved});
    }finally{spin.remove();update()}
   });update();
 }
 function confirmIdentity(data){
   const d=data.details||{};
   if(d.service_type==='vehicle_only'){
    const p=step('Pouvez-vous confirmer la personne qui remet les clés ?');
    p.append(el('p',d.key_pickup_contact||'Personne non renseignée','trip-identify'));
    if(!d.key_pickup_contact||!d.key_pickup_address){p.append(el('p','Contactez OVR pour vérifier la remise des clés.','trip-intro'));return}
    p.append(el('p',d.key_pickup_address,'trip-intro'));if(d.key_pickup_phone)p.append(el('p',d.key_pickup_phone,'trip-intro'));
    p.append(btn('Confirmer',()=>confirmAddresses(data)));return;
   }
   const p=step('Pouvez-vous confirmer que vous êtes bien avec le client ?');
   p.append(el('p',d.first_name||'Prénom non renseigné','trip-identify'));
   if(!d.first_name||d.first_name==='Non renseigné'){p.append(el('p','Contactez OVR pour vérifier l’identité du client.','trip-intro'));return}
   p.append(btn('Confirmer',()=>confirmAddresses(data)));
 }
 function confirmAddresses(data){
   const d=data.details||{};const p=step('Pouvez-vous confirmer ces informations ?');
   const items=[['Adresse de départ',d.origin],['Adresse d’arrivée',d.destination],['Date et heure de prise en charge',d.pickup_at?dt.format(new Date(d.pickup_at)):'Non renseignée']];const facts=el('dl',null,'trip-facts');for(const [k,v] of items){const div=el('div');div.append(el('dt',k),el('dd',v||'Non renseigné'));facts.append(div)}p.append(facts);
   control(p,'Confirmer',()=>execute('confirm',{confirmed:true,details:d}));
 }
 function finishArrival(data){
  const d=data.details||{};const p=step(d.service_type==='vehicle_only'?'Le véhicule a-t-il bien été déposé en sécurité ?':'Avez-vous déposé le client en sécurité ?');
  p.append(btn('Je confirme',()=>finishOutcome(data)));
  p.append(btn('Je ne peux pas confirmer',()=>{step('Contactez OVR avant de confirmer l’arrivée.','Si le client ou le véhicule n’est pas en sécurité, la course ne doit pas être clôturée.');},'secondary'));
 }
 function finishOutcome(data){
  const p=step('Comment s’est passée la course ?');
  control(p,'Tout s’est bien passé',()=>execute('arrival',{safe:true,outcome:'ok'}));
  p.append(btn('Un événement s’est produit',()=>finishIncident(data),'secondary'));
 }
 function finishIncident(data){
  const p=step('Quel événement s’est produit ?');
  const label=el('label',null,'trip-incident-label');const ta=document.createElement('textarea');ta.maxLength=4000;ta.rows=4;ta.placeholder='Décrivez les faits, avec les informations utiles uniquement.';ta.setAttribute('aria-label','Décrivez l’événement');label.append(ta);p.append(label);
  const next=btn('Continuer',()=>finishInvestigation(data,ta.value.trim()));next.disabled=true;ta.addEventListener('input',()=>next.disabled=ta.value.trim().length<3);p.append(next);
 }
 function finishInvestigation(data,incident){
  const p=step('Souhaitez-vous qu’OVR examine cet événement ?');
  control(p,'Oui, je souhaite un suivi par OVR',()=>execute('arrival',{safe:true,outcome:'incident',incident,investigation:true}));
  const no=control(p,'Non, pas de suivi particulier',()=>execute('arrival',{safe:true,outcome:'incident',incident,investigation:false}));no.classList.remove('trip-primary');no.classList.add('trip-secondary');
 }
 function render(data){
  if(data.stage==='confirm')confirmIdentity(data);
  else if(data.stage==='pickup_photos')photos(data,'before');
  else if(data.stage==='in_progress')finishArrival(data);
  else if(data.stage==='return_photos')photos(data,'after');
  else if(data.stage==='ready_to_close'){
   const p=step('Souhaitez-vous clôturer cette réservation ?');
   control(p,'Oui, clôturer la réservation',()=>execute('close',{confirmed:true}));
  }else if(data.stage==='completed'){step('Course terminée.');}
  else {step('Suivi de la réservation','Cette course ne dispose pas d’un dossier de prise en charge actif. Contactez OVR Admin pour vérifier son état.');}
 }
 async function open(id,api,user,changed){
  if(busy||root.open)return;
  seq++;current=id;client=api;driver=user;onChange=changed;const e=seq;
  step('Chargement…');try{showModal()}catch{return}
  try{const d=await rpc('read');if(e===seq&&root.open)render(d);}catch(err){if(e===seq&&root.open){const p=step('Dossier indisponible');fail(err.message);p.append(btn('Réessayer',async()=>{try{const d=await rpc('read');if(e===seq&&root.open)render(d);}catch(error){fail(error.message)}},'secondary'))}}
 }
 window.OVRDriverTripInspection={open,stop(){seq++;if(chooser?.open)chooser.close();if(root.open)root.close();current=null;client=null;driver=null;clear()}};
})();
