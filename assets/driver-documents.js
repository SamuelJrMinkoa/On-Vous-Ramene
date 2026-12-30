(()=>{
 const labels={license:{title:'Permis de conduire',description:'Une copie lisible et à jour du permis.'},identity:{title:'Pièce d’identité',description:'Une copie lisible de votre pièce d’identité.'},cv:{title:'CV',description:'Votre parcours et votre expérience professionnelle.'}};
 const states={missing:'À transmettre',draft:'Dépôt à terminer',submitted:'En attente de validation',approved:'Validé par OVR',rejected:'À remplacer'};
 const types={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
 function mount(client,profileState){
  const root=document.getElementById('driver-documents'), list=document.getElementById('driver-documents-list'),summary=document.getElementById('driver-documents-summary');
  if(!root||root.dataset.mounted||!client)return;
  root.dataset.mounted='true';root.hidden=false;
  let epoch=0,stopped=false,pending=false;
  async function refresh(){
   const seq=++epoch;
   try{const {data,error}=await client.rpc('ovr_driver_documents_self');
    if(stopped||seq!==epoch)return;
    if(error||!Array.isArray(data)||data.length!==3)throw new Error('inaccessible');
    const count=data.filter(x=>x.state==='approved').length;
    summary.textContent=count===3?'Tous vos documents sont validés par OVR.':(profileState==='active'?'Documents à compléter · ':'Dossier en cours de validation · ')+count+' document'+(count===1?'':'s')+' validé'+(count===1?'':'s')+' sur 3.';
    list.replaceChildren();
    for(const row of data){
     if(!Object.hasOwn(labels,row.kind)||!Object.hasOwn(states,row.state))continue;
     const card=el('article',null,'ovr-driver-document');
     const badge=el('span',states[row.state],'ovr-driver-document-state');badge.dataset.state=row.state;
     const title=el('h3',labels[row.kind].title);
     card.append(title,badge,el('p',labels[row.kind].description,'ovr-driver-document-description'));
     if(row.reason&&row.state==='rejected')card.append(el('p','Motif : '+row.reason,'ovr-driver-document-reason'));
     if(['missing','draft','rejected'].includes(row.state)){
      const input=el('input');input.type='file';input.accept='application/pdf,image/jpeg,image/png,image/webp';input.setAttribute('aria-label','Sélectionner '+labels[row.kind].title);input.className='ovr-driver-document-input';
      const action=el('button',row.state==='draft'?'Reprendre le dépôt':'Transmettre','button button-primary');action.type='button';action.disabled=row.state!=='draft';
      const status=el('p',null,'ovr-driver-document-status');status.setAttribute('role','status');
      input.addEventListener('change',()=>{action.disabled=!input.files?.length&&row.state!=='draft';status.textContent='';});
      action.addEventListener('click',async()=>{
       if(pending||action.disabled||stopped)return;
       const file=input.files?.[0];
       if(file&&(!types[file.type]||file.size<1||file.size>10485760)){status.textContent='Choisissez un PDF, JPG, PNG ou WEBP jusqu’à 10 Mo.';return;}
       pending=true;action.disabled=true;input.disabled=true;status.textContent='Préparation du dépôt…';
       try{
        const {data:begin,error}=await client.rpc('ovr_driver_document_begin',{p_kind:row.kind});
        if(stopped)return;if(error||!begin)throw new Error();
        if(begin.state==='submitted'||begin.state==='approved'){await refresh();return;}
        if(begin.state!=='draft'||!uuid.test(begin.document_id)||typeof begin.upload_prefix!=='string')throw new Error();
        let path=begin.uploaded_path, name='document';
        if(path){
         if(!window.confirm('Un fichier a déjà été déposé. Confirmer sa transmission à OVR ?')){status.textContent='Le fichier est conservé. Vous pouvez terminer son dépôt ultérieurement.';return;}
         name='document.'+path.split('.').pop();
        }else{
         if(!file){status.textContent='Sélectionnez un document pour reprendre le dépôt.';return;}
         path=begin.upload_prefix+'.'+types[file.type];name=file.name.replace(/[\\/\u0000-\u001f\u007f]/g,'_').trim().slice(0,180)||'document.'+types[file.type];
         status.textContent='Envoi sécurisé du document…';
         const upload=await client.storage.from('ovr-driver-dossier').upload(path,file,{contentType:file.type,upsert:false});
         if(upload.error)throw upload.error;
        }
        const result=await client.rpc('ovr_driver_document_submit',{p_document_id:begin.document_id,p_path:path,p_name:name});
        if(result.error||result.data?.state!=='submitted')throw new Error();
        status.textContent='Document transmis à OVR.';await refresh();
       }catch{if(!stopped){status.textContent='Le dépôt n’a pas pu être confirmé. Réessayez pour reprendre votre dépôt.';}}
       finally{pending=false;action.disabled=false;input.disabled=false;}
      });
      card.append(input,action,status);
     }
     list.append(card);
    }
   }catch{if(!stopped&&seq===epoch){summary.textContent='Vos documents sont momentanément indisponibles. Reconnectez-vous ou réessayez.';list.replaceChildren();}}
  }
  const reload=document.getElementById('driver-documents-refresh');reload?.addEventListener('click',()=>refresh());
  void refresh();
  return {stop(){stopped=true;epoch++;root.hidden=true;},refresh};
 }
 window.OVRDriverDocuments=Object.freeze({mount});
})();
