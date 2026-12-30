(()=>{
 const root=document.getElementById('driver-trip-inspection'),body=document.getElementById('driver-trip-inspection-body'),title=document.getElementById('driver-trip-inspection-title'),progress=document.getElementById('driver-trip-inspection-progress');
 const angles=[['front','Avant du véhicule','Photographiez toute la face avant.'],['rear','Arrière du véhicule','Photographiez toute la face arrière.'],['left','Côté gauche','Prenez le véhicule en entier côté conducteur.'],['right','Côté droit','Prenez le véhicule en entier côté passager.'],['dashboard','Compteur','Photographiez le compteur et le kilométrage lisible.']];
 const el=(tag,txt,cls)=>{let n=document.createElement(tag);if(txt)n.textContent=txt;if(cls)n.className=cls;return n};
 const btn=(txt,fn,cls='primary')=>{let b=el('button',txt,'trip-button trip-'+cls);b.type='button';b.addEventListener('click',fn);return b};
 const dt=new Intl.DateTimeFormat('fr-FR',{dateStyle:'full',timeStyle:'short',timeZone:'Europe/Paris'});
 let current=null,client=null,driver=null,onChange=null,seq=0,busy=false,urls=[];
 const release=()=>{for(const u of urls)URL.revokeObjectURL(u);urls=[]};
 const clear=()=>{release();body.replaceChildren()};
 const fail=(txt)=>{const s=body.querySelector('.trip-status')||el('p',null,'trip-status');s.textContent=txt;s.setAttribute('role','alert');if(!s.isConnected)body.prepend(s)};
 const steps=['Informations','Photos de départ','Course','Photos d’arrivée','Clôture'];
 function renderProgress(stage){const n={confirm:0,pickup_photos:1,in_progress:2,return_photos:3,ready_to_close:4,completed:5}[stage]??0;progress.replaceChildren(...steps.map((s,i)=>{const p=el('span',(i+1)+' · '+s,'trip-step');p.dataset.state=i<n?'done':i===n?'current':'next';return p}));}
 async function rpc(action,payload={}){const r=await client.rpc('ovr_driver_trip_inspection',{p_booking_id:current,p_action:action,p_payload:payload});if(r.error||!r.data?.stage)throw Error('Enregistrement impossible. Vérifiez la connexion et les informations, puis réessayez.');return r.data}
 function check(label){let wrap=el('label',null,'trip-check'),input=document.createElement('input');input.type='checkbox';wrap.append(input,el('span',label));return {wrap,input}}
 function radio(group,label,value){let wrap=el('label',null,'trip-check'),input=document.createElement('input');input.type='radio';input.name=group;input.value=value;wrap.append(input,el('span',label));return {wrap,input}}
 function section(heading,description){let panel=el('section',null,'trip-card');panel.append(el('h2',heading));if(description)panel.append(el('p',description,'trip-intro'));body.append(panel);return panel}
 function control(panel,label,fn){const b=btn(label,async()=>{if(busy)return;busy=true;b.disabled=true;const e=seq;try{await fn(b); }catch(err){if(e===seq)fail(err.message||'Une erreur est survenue. Réessayez.');}finally{busy=false;b.disabled=false;}});panel.append(b);return b}
 async function execute(action,payload={}){const e=seq;const data=await rpc(action,payload);if(e===seq)render(data);onChange?.(data.stage);return data}
 async function imageBlob(file){
  if(!file||file.size>25*1024*1024||!file.type.startsWith('image/'))throw Error('Choisissez une photo de 25 Mo maximum.');
  let url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();if(img.naturalWidth<400||img.naturalHeight<300)throw Error('Photo trop petite. Prenez une image nette, en meilleure résolution.');
    let scale=Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return await new Promise((resolve,reject)=>canvas.toBlob(b=>b&&b.size<=5242880?resolve(b):reject(Error('Photo trop lourde.')),'image/jpeg',.9));
  }finally{URL.revokeObjectURL(url)}
 }
 function photoCredits(panel){const d=el('details',null,'trip-credits');d.append(el('summary','Crédits des photos d’exemple'));const list=[['M 93 — avant','Toyota Yaris (II) – Frontansicht, 13. Juni 2011, Wuppertal.jpg','3.0/de'],['M 93 — arrière','Toyota Yaris (II) – Heckansicht, 13. Juni 2011, Wuppertal.jpg','3.0/de'],['Overlaet — côté gauche','Renault Clio IV RS (side).JPG','3.0'],['Bindydad123 — côté droit','2020 Toyota Yaris 1.5 G 56.jpg','4.0'],['Pampuco — compteur','Contachilometri Renault Clio.png','4.0']];for(const [name,file,license] of list){const p=el('p');const a=el('a',name);a.href='https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(file.replaceAll(' ','_'));a.target='_blank';a.rel='noopener noreferrer';const l=el('a','CC BY-SA '+license);l.href='https://creativecommons.org/licenses/by-sa/'+license+'/';l.target='_blank';l.rel='noopener noreferrer';p.append(a,' · ',l,' · image redimensionnée');d.append(p)}panel.append(d);}
 function photos(data,phase){
   const before=phase==='before',panel=section(before?'Photographiez le véhicule avant le départ':'Photographiez le véhicule après la course','Stationnez le véhicule. Reproduisez les cinq angles, avec une photo nette par case. Les photos sont réservées à OVR Admin.');
   const grid=el('div',null,'trip-photos');panel.append(grid);
   const saved={...data.pending_photos}, selected={}, statuses={}, previews={}, states={};
   const e=seq;
   function update(){const count=angles.filter(([k])=>saved[k]||selected[k]).length;countLabel.textContent=count+' / 5 photos';submit.disabled=busy||count!==5;}
   for(const [key,label,desc] of angles){
    const c=el('article',null,'trip-photo-card'),ref=el('img',null,'trip-example');ref.src='/assets/ovr-inspection-'+key+'.webp';ref.alt='Exemple : '+label;ref.loading='eager';
    const preview=el('div',null,'trip-photo-preview');previews[key]=preview;
    const s=el('p',saved[key]?'Photo enregistrée':'Photo manquante','trip-photo-status');statuses[key]=s;s.dataset.state=saved[key]?'saved':'missing';
    const input=document.createElement('input'),capture=document.createElement('input');for(const f of [input,capture]){f.type='file';f.accept='image/*';f.hidden=true;}capture.setAttribute('capture','environment');
    const setFile=async file=>{if(!file||busy||e!==seq)return;try{const blob=await imageBlob(file);if(e!==seq)return;selected[key]=blob;const url=URL.createObjectURL(blob);urls.push(url);const im=el('img');im.src=url;im.alt='Votre photo : '+label;preview.replaceChildren(im);s.textContent='Photo prête à transmettre';s.dataset.state='selected';update()}catch(err){s.textContent=err.message;s.dataset.state='missing'}};
    for(const f of [input,capture])f.addEventListener('change',()=>{void setFile(f.files?.[0]);f.value=''});
    c.append(el('h3',label),ref,el('p',desc,'trip-photo-desc'),preview,s,btn('Prendre une photo',()=>capture.click(),'secondary'),btn('Choisir un fichier',()=>input.click(),'secondary'),input,capture);grid.append(c);states[key]=c;
    if(saved[key])void client.storage.from('ovr-trip-inspections').download(saved[key]).then(r=>{if(!r.error&&r.data&&e===seq&&!selected[key]){const u=URL.createObjectURL(r.data);urls.push(u);const im=el('img');im.src=u;im.alt='Photo enregistrée : '+label;preview.replaceChildren(im)}}).catch(()=>{});
   }
   const countLabel=el('p',null,'trip-count');panel.append(countLabel);
   const submit=control(panel,before?'Valider les photos et commencer la course':'Valider les photos de fin',async()=>{
    const spin=el('div',null,'trip-processing');spin.append(el('span',null,'trip-spinner'),el('strong','Transmission sécurisée des photos…'));panel.append(spin);
    try{
     const start=Date.now();
     for(const [key] of angles){if(!selected[key])continue;const path=driver+'/'+current+'/'+phase+'/'+key+'/'+crypto.randomUUID()+'.jpg';
       const r=await client.storage.from('ovr-trip-inspections').upload(path,selected[key],{contentType:'image/jpeg',upsert:false,cacheControl:'0'});if(r.error)throw Error('La photo « '+angles.find(a=>a[0]===key)[1]+' » n’a pas pu être transmise. Réessayez.');
       saved[key]=path;delete selected[key];statuses[key].textContent='Photo enregistrée';statuses[key].dataset.state='saved';
     }
     await new Promise(r=>setTimeout(r,Math.max(0,3000-(Date.now()-start))));
     await execute(before?'start':'validate_return',{photos:saved});
    }finally{spin.remove();update()}
   });photoCredits(panel);update();
 }
 function render(data){
  clear();renderProgress(data.stage);const d=data.details||{};root.scrollIntoView({block:"start",behavior:"instant"});
  title.textContent='Réservation '+(d.reference||'');
  if(data.stage==='confirm'){
   const p=section('Commencer le processus de prise en charge','Confirmez ces informations avec votre client, avant de prendre les clés.');
   const items=[['Prénom du client',d.first_name],['Adresse de départ',d.origin],['Adresse d’arrivée',d.destination],['Date et heure de prise en charge',d.pickup_at?dt.format(new Date(d.pickup_at)):'Non renseignée']];const facts=el('dl',null,'trip-facts');for(const [k,v] of items){const div=el('div');div.append(el('dt',k),el('dd',v||'Non renseigné'));facts.append(div)}p.append(facts);
   const c1=check('Je confirme avoir vérifié le prénom du client.'),c2=check('Je confirme les adresses de départ et d’arrivée, la date et l’heure de prise en charge.');p.append(c1.wrap,c2.wrap);
   const b=control(p,'Confirmer et prendre les photos',()=>execute('confirm',{confirmed:c1.input.checked&&c2.input.checked,details:d}));b.disabled=true;for(const c of [c1,c2])c.input.addEventListener('change',()=>b.disabled=!(c1.input.checked&&c2.input.checked));
  }else if(data.stage==='pickup_photos'){photos(data,'before')}
  else if(data.stage==='in_progress'){
   const p=section('Vous pouvez maintenant commencer la course','Les cinq photos de départ sont transmises à OVR Admin. Ne reprenez votre téléphone qu’une fois le véhicule stationné à destination. N’oubliez pas de reprendre les cinq photos à la fin.');
   p.append(el('h2','Fin du processus de course'));
   const safe=check(d.service_type==='vehicle_only'?'Je confirme que le véhicule a été déposé en sécurité.':'Je confirme avoir déposé le client en sécurité.');p.append(safe.wrap);
   p.append(el('h3','Comment s’est passée la course ?'));
   const ok=radio('trip-outcome','Oui, tout s’est bien passé','ok'),event=radio('trip-outcome','Un événement s’est produit','incident');p.append(ok.wrap,event.wrap);
   const details=el('div',null,'trip-incident');details.hidden=true;const label=el('label','Quel événement s’est produit ?'),ta=document.createElement('textarea');ta.maxLength=4000;ta.rows=5;ta.placeholder='Décrivez les faits, avec les informations utiles uniquement.';label.append(ta);details.append(label,el('h3','Souhaitez-vous qu’OVR examine cet événement ?'));const yes=radio('trip-investigation','Oui, je souhaite un suivi par OVR','yes'),no=radio('trip-investigation','Non, je ne demande pas de suivi particulier','no');details.append(yes.wrap,no.wrap,el('p','Le signalement restera visible par OVR Admin, même sans demande de suivi.'));p.append(details);
   const b=control(p,'Confirmer l’arrivée et reprendre les photos',()=>execute('arrival',{safe:safe.input.checked,outcome:event.input.checked?'incident':'ok',incident:ta.value,investigation:yes.input.checked}));const update=()=>{details.hidden=!event.input.checked;b.disabled=!safe.input.checked||(!ok.input.checked&&!event.input.checked)||(event.input.checked&&(ta.value.trim().length<3||(!yes.input.checked&&!no.input.checked)))};for(const n of [safe.input,ok.input,event.input,yes.input,no.input,ta])n.addEventListener('input',update);update();
   p.append(el('p','Si le client ou le véhicule n’est pas en sécurité, contactez immédiatement OVR avant de confirmer l’arrivée.','trip-intro'));
  }else if(data.stage==='return_photos'){photos(data,'after')}
  else if(data.stage==='ready_to_close'){
   const p=section('Souhaitez-vous clôturer cette réservation ?','Les dix photos et les confirmations sont enregistrées. La course rejoindra votre historique après validation définitive.');
   const c=check('Je confirme la clôture définitive de ma mission.');p.append(c.wrap);const b=control(p,'Oui, clôturer la réservation',()=>execute('close',{confirmed:c.input.checked}));b.disabled=true;c.input.addEventListener('change',()=>b.disabled=!c.input.checked);
  }else if(data.stage==='completed'){const p=section('Votre mission est terminée','Le dossier a été transmis à OVR Admin. Retrouvez votre course dans l’historique de vos missions.');p.append(btn('Voir mon historique',()=>document.getElementById('driver-dash-history-nav').click()));}
  else {section('Suivi de la réservation','Cette course ne dispose pas d’un dossier de prise en charge actif. Contactez OVR Admin pour vérifier son état.');}
 }
 async function open(id,api,user,changed){if(!root||busy)return;seq++;current=id;client=api;driver=user;onChange=changed;const e=seq;clear();title.textContent='Processus de réservation';progress.replaceChildren();body.append(el('p','Chargement sécurisé du dossier…','trip-intro'));window.dispatchEvent(new CustomEvent('ovr:driver-inspection-open'));try{const d=await rpc('read');if(e===seq)render(d);}catch(err){if(e===seq){clear();fail(err.message);body.append(btn('Réessayer',()=>open(id,api,user,changed),'secondary'))}}}
 window.OVRDriverTripInspection={open,stop(){seq++;current=null;client=null;driver=null;clear()}};
})();
