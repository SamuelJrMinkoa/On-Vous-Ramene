(()=>{
 const labels={license:{title:'Permis de conduire',description:'Une copie lisible et à jour du permis.'},identity:{title:'Pièce d’identité',description:'Passeport ou carte nationale d’identité, française ou étrangère.'},cv:{title:'CV',description:'Votre parcours et votre expérience professionnelle.'},honor_attestation:{title:'Attestation sur l’honneur OVR',description:'Lisez les engagements OVR et signez électroniquement votre attestation.'},driving_rights:{title:'Attestation de droits à conduire sécurisée (facultative)',description:'Attestation officielle ADCS si vous souhaitez la joindre. Ne transmettez pas de relevé de points ni de relevé intégral (RII).'}};
 const states={missing:'À transmettre',draft:'Dépôt à terminer',submitted:'Reçu · en attente de validation',metadata_required:'Informations à compléter',approved:'Validé par OVR',rejected:'À remplacer',signed:'Signée'};
 const types={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
 const valid=f=>!f||(types[f.type]&&f.size>=1&&f.size<=10485760);
 const safeName=f=>f.name.replace(/[\\/\u0000-\u001f\u007f]/g,'_').trim().slice(0,180)||'document.'+types[f.type];
 function mount(client,profileState){
  const root=document.getElementById('driver-documents'),list=document.getElementById('driver-documents-list'),summary=document.getElementById('driver-documents-summary');
  if(!root||root.dataset.mounted||!client)return;
  root.dataset.mounted='true';root.hidden=false;
  const transmit=document.getElementById('driver-documents-transmit'),globalStatus=document.getElementById('driver-documents-send-status');
  const reload=document.getElementById('driver-documents-refresh');let epoch=0,stopped=false,pending=false,tasks=[];
  const banner=text=>{if(globalStatus)globalStatus.textContent=text;};
  function updateButton(){if(transmit)transmit.disabled=stopped||pending||!tasks.some(t=>!t.done&&t.selected());}
  function badgeRender(badge,state,kind){
   badge.replaceChildren();badge.dataset.state=state;
   const good=['approved','signed'].includes(state),bad=['missing','rejected'].includes(state),received=state==='submitted'&&kind==='license';
   const mark=el('span',good||received?'✓':bad?'×':'◷','ovr-driver-document-icon');mark.setAttribute('aria-hidden','true');
   badge.append(mark,el('span',states[state]||state));
  }
  function fileInput(name){
   const input=el('input');input.type='file';input.accept='application/pdf,image/jpeg,image/png,image/webp';input.setAttribute('aria-label',name);input.className='ovr-driver-document-input';return input;
  }
  async function upload(file,prefix,existing,existingName){
   if(existing)return {path:existing,name:existingName||'document.'+existing.split('.').pop()};
   if(!file)throw new Error('missing_file');
   const path=prefix+'.'+types[file.type];
   const r=await client.storage.from('ovr-driver-dossier').upload(path,file,{contentType:file.type,upsert:false});
   if(r.error)throw r.error;return {path,name:safeName(file)};
  }
  function addTask(card,row,badge,controls,selected,execute){
   const status=el('p',null,'ovr-driver-document-status');status.setAttribute('role','status');card.append(status);
   const task={row,done:false,selected,controls,status,badge,execute};
   controls.forEach(n=>{n.addEventListener('change',()=>{status.textContent='';updateButton();});n.addEventListener('input',updateButton);});
   tasks.push(task);return task;
  }
  function identityForm(card,row,badge){
   const typeLabel=el('label','Type de justificatif','ovr-driver-document-label'),type=el('select');type.className='ovr-driver-document-select';type.setAttribute('aria-label','Type de justificatif');
   for(const [v,t] of [['','Choisir…'],['passport','Passeport'],['identity_card','Carte nationale d’identité']]){const opt=el('option',t);opt.value=v;type.append(opt);}type.value=row.identity_type||'';typeLabel.append(type);
   const countryLabel=el('label','Pays de délivrance','ovr-driver-document-label'),country=el('input');country.type='text';country.maxLength=80;country.placeholder='Ex. France, Cameroun…';country.value=row.issuing_country||'';country.setAttribute('aria-label','Pays de délivrance');countryLabel.append(country);
   const frontWrap=el('label','Passeport ou recto','ovr-driver-document-label'),front=fileInput('Passeport ou recto');frontWrap.append(front);
   const backWrap=el('label','Verso de la carte (obligatoire)','ovr-driver-document-label'),back=fileInput('Verso de la carte');backWrap.append(back);
   const received=el('p','Le justificatif déjà reçu sera conservé.','ovr-driver-document-description');received.hidden=!row.has_received_front;
   const replaceLabel=el('label',null,'ovr-driver-document-label'),replace=el('input');replace.type='checkbox';replaceLabel.append(replace,document.createTextNode(' Remplacer le justificatif déjà reçu'));replaceLabel.hidden=!row.has_received_front;
   function renderFields(){
    const reuse=row.has_received_front&&!replace.checked;
    frontWrap.hidden=reuse;received.hidden=!reuse;backWrap.hidden=type.value!=='identity_card';
    updateButton();
   }
   for(const n of [type,country,replace]){n.addEventListener('change',renderFields);n.addEventListener('input',renderFields);}
   card.append(typeLabel,countryLabel,received,replaceLabel,frontWrap,backWrap);
   const controls=[type,country,front,back,replace];
   const selected=()=>Boolean(type.value||country.value.trim()||front.files?.length||back.files?.length||replace.checked||row.state==='draft');
   addTask(card,row,badge,controls,selected,async()=>{
    const typeValue=type.value,countryValue=country.value.trim(),frontFile=frontWrap.hidden?null:front.files?.[0],backFile=backWrap.hidden?null:back.files?.[0];
    if(!['passport','identity_card'].includes(typeValue)||countryValue.length<2)throw new Error('identity_fields');
    if(!valid(frontFile)||!valid(backFile))throw new Error('file_type');
    const r=await client.rpc('ovr_driver_identity_begin',{p_type:typeValue,p_country:countryValue,p_replace_front:replace.checked});
    if(r.error||!r.data)throw new Error('unavailable');
    const b=r.data;if(b.state==='submitted'||b.state==='approved')return b.state;
    if(b.state!=='draft'||!uuid.test(b.document_id)||typeof b.front_prefix!=='string'||typeof b.back_prefix!=='string')throw new Error('unavailable');
    if(b.front_path&&!b.front_received&&frontFile&&!window.confirm('Un recto ou passeport a déjà été déposé. Confirmer l’utilisation de ce fichier ?'))throw new Error('cancelled');
    if(b.back_path&&backFile&&!window.confirm('Un verso a déjà été déposé. Confirmer l’utilisation de ce fichier ?'))throw new Error('cancelled');
    if(!b.front_path&&!frontFile)throw new Error('missing_front');
    if(typeValue==='identity_card'&&!b.back_path&&!backFile)throw new Error('missing_back');
    const f=await upload(frontFile,b.front_prefix,b.front_path,null);
    const v=typeValue==='identity_card'?await upload(backFile,b.back_prefix,b.back_path,null):null;
    const done=await client.rpc('ovr_driver_identity_submit',{p_document_id:b.document_id,p_type:typeValue,p_country:countryValue,p_front_path:f.path,p_front_name:f.name,p_back_path:v?.path||null,p_back_name:v?.name||null});
    if(done.error||done.data?.state!=='submitted')throw new Error('unavailable');
    return 'submitted';
   });
   renderFields();
  }
  function ordinaryForm(card,row,badge){
   const input=fileInput('Sélectionner '+labels[row.kind].title);card.append(input);
   addTask(card,row,badge,[input],()=>Boolean(input.files?.length||row.state==='draft'),async()=>{
    const file=input.files?.[0];if(!valid(file))throw new Error('file_type');
    const {data:begin,error}=await client.rpc('ovr_driver_document_begin',{p_kind:row.kind});
    if(error||!begin)throw new Error('unavailable');
    if(begin.state==='submitted'||begin.state==='approved')return begin.state;
    if(begin.state!=='draft'||!uuid.test(begin.document_id)||typeof begin.upload_prefix!=='string')throw new Error('unavailable');
    if(begin.uploaded_path&&file&&!window.confirm('Un fichier a déjà été déposé. Confirmer sa transmission à OVR ?'))throw new Error('cancelled');
    const f=await upload(file,begin.upload_prefix,begin.uploaded_path,null);
    const result=await client.rpc('ovr_driver_document_submit',{p_document_id:begin.document_id,p_path:f.path,p_name:f.name});
    if(result.error||result.data?.state!=='submitted')throw new Error('unavailable');
    return 'submitted';
   });
  }
  async function refresh(){
   if(stopped||pending)return;
   const seq=++epoch;
   try{const {data,error}=await client.rpc('ovr_driver_documents_self');
    if(stopped||seq!==epoch)return;
    if(error||!Array.isArray(data)||data.length!==5)throw new Error('inaccessible');
    if(reload)reload.hidden=true;if(transmit)transmit.hidden=false;
    const count=data.filter(x=>x.kind==='honor_attestation'?x.state==='signed':x.kind!=='driving_rights'&&x.state==='approved').length;
    const founder=data.some(x=>x.founder_exempt===true);const note=root.querySelector('.ovr-driver-documents-note');if(founder&&note)note.textContent='Votre compte fondateur reste actif, même si certains justificatifs sont manquants. Vous pouvez compléter votre dossier à tout moment.';
    summary.textContent=data.some(x=>x.founder_exempt===true)?'Compte fondateur : justificatifs facultatifs.':count===4?'Vos quatre documents obligatoires sont validés par OVR.':(profileState==='active'?'Documents à compléter · ':'Dossier en cours de validation · ')+count+' document'+(count===1?'':'s')+' validé'+(count===1?'':'s')+' sur 4.';
    list.replaceChildren();tasks=[];
    for(const row of data){
     if(!Object.hasOwn(labels,row.kind)||!Object.hasOwn(states,row.state))continue;
     const card=el('article',null,'ovr-driver-document');
     const badge=el('span',null,'ovr-driver-document-state');badgeRender(badge,row.state,row.kind);
     card.append(el('h3',labels[row.kind].title),badge,el('p',labels[row.kind].description,'ovr-driver-document-description'));
     if(row.reason&&row.state==='rejected')card.append(el('p','Motif : '+row.reason,'ovr-driver-document-reason'));
     if(row.kind==='honor_attestation'){
      if(row.signed_at)card.append(el('small','Signée le '+new Date(row.signed_at).toLocaleString('fr-FR')));
      const open=el('button',row.state==='signed'?'Consulter mon attestation':'Lire et signer','button button-primary');open.type='button';open.addEventListener('click',()=>window.dispatchEvent(new CustomEvent('ovr:driver-attestation-open')));card.append(open);
     }else if(row.kind==='identity'){
      if(row.identity_type&&row.issuing_country)card.append(el('p',(row.identity_type==='passport'?'Passeport':'Carte nationale d’identité')+' · '+row.issuing_country,'ovr-driver-document-description'));
      if(['missing','draft','rejected','metadata_required'].includes(row.state))identityForm(card,row,badge);
     }else if(['missing','draft','rejected'].includes(row.state))ordinaryForm(card,row,badge);
     list.append(card);
    }
    updateButton();
   }catch{if(!stopped&&seq===epoch){summary.textContent='Vos documents sont momentanément indisponibles. Reconnectez-vous ou réessayez.';list.replaceChildren();tasks=[];if(reload)reload.hidden=false;if(transmit)transmit.hidden=true;updateButton();}}
  }
  transmit?.addEventListener('click',async()=>{
   if(stopped||pending)return;
   const queue=tasks.filter(t=>!t.done&&t.selected());if(!queue.length)return;
   pending=true;updateButton();banner('Transmission sécurisée en cours…');
   let ok=0,failed=0;
   for(const task of queue){
    if(stopped)break;
    task.controls.forEach(n=>n.disabled=true);task.status.textContent='Transmission en cours…';
    try{const state=await task.execute();task.done=true;ok++;badgeRender(task.badge,state,task.row.kind);task.status.textContent='Document transmis à OVR.';}
    catch(error){failed++;task.controls.forEach(n=>n.disabled=false);
     task.status.textContent=({identity_fields:'Choisissez le type de pièce et son pays de délivrance.',file_type:'Choisissez un PDF, JPG, PNG ou WEBP jusqu’à 10 Mo par fichier.',missing_front:'Ajoutez le passeport ou le recto.',missing_back:'Ajoutez le verso obligatoire.',missing_file:'Sélectionnez un fichier pour terminer le dépôt.',cancelled:'Dépôt conservé, transmission reportée.'})[error?.message]||'La transmission n’a pas été confirmée. Réessayez pour reprendre le dépôt.';
    }
   }
   pending=false;
   if(stopped)return;
   banner(failed?(ok?ok+' document'+(ok>1?'s':'')+' transmis. ':'')+failed+' document'+(failed>1?'s':'')+' à compléter ou à réessayer.':ok+' document'+(ok>1?'s':'')+' transmis à OVR.');
   if(!failed)await refresh();else updateButton();
  });
  reload?.addEventListener('click',()=>refresh());
  void refresh();
  return {stop(){stopped=true;epoch++;root.hidden=true;},refresh};
 }
 window.OVRDriverDocuments=Object.freeze({mount});
})();
