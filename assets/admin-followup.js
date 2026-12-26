(() => {
  const client=window.ovrSupabase;
  if(!client)return;
  const scopes={personal:'Particulier myOVR',professional:'Entreprise OVR Club',driver:'Chauffeur OVR'};
  const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const datetime=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Paris'});
  const E=(tag,value,cls)=>{const n=document.createElement(tag);if(value)n.textContent=value;if(cls)n.className=cls;return n;};
  const action=(label,cls='button button-secondary')=>{const b=E('button',label,cls);b.type='button';return b;};
  const date=value=>{const d=new Date(value||'');return Number.isFinite(d.getTime())?datetime.format(d):'';};
  const rules=row=>[row.require_document?'Document demandé':'',row.require_confirmation?'Confirmation demandée':''].filter(Boolean).join(' · ');
  const rowsInScope=(row,target)=>row.scope===target.scope&&row.target_user_id===target.userId&&(row.business_id||null)===(target.businessId||null);
  const normalize=data=>Array.isArray(data)?data[0]:data;
  let dialog=null,generation=0;
  const filename=name=>{
    const source=String(name||'').replace(/^.*[\\/]/,'').normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"|?*]/g,'_').slice(-120).trim();
    return /^[^.].*\.(pdf|png|jpe?g|webp)$/i.test(source)?source:'document-ovr.bin';
  };
  async function download(row,valid){
    const path=row.document_path;
    if(typeof path!=='string'||path.length>512||path.split('/').some(segment=>!segment||segment==='..'||segment==='.')||/[\\\u0000-\u001f]/.test(path))throw new Error();
    const {data,error}=await client.storage.from('ovr-followup-documents').download(path);
    if(error||!(data instanceof Blob)||!valid())throw new Error();
    const link=document.createElement('a'), url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
    link.href=url;link.download=filename(row.document_name);link.hidden=true;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  function open(target){
    if(!Object.hasOwn(scopes,target?.scope)||!uuid.test(target.userId||'')||
      (target.scope==='professional'?!uuid.test(target.businessId||''):Boolean(target.businessId)))return;
    if(dialog?.open){dialog.close();dialog.remove();}
    const active=++generation;
    const popup=E('dialog',null,'admin-followup-dialog');
    dialog=popup;popup.setAttribute('aria-labelledby','admin-followup-title');
    const title=E('h2',target.requireDocument?'Demander un document':'Demander des informations');title.id='admin-followup-title';
    const close=action('Fermer');
    popup.append(title,E('p',scopes[target.scope]+' · '+(target.label||'Compte sélectionné')),E('p','La demande est envoyée dans l’espace du destinataire. Elle ne change pas le statut du compte.'));
    const form=E('form',null,'portal-form admin-followup-form');
    function field(label,tag,name,max){
      const control=E(tag);control.name=name;control.maxLength=max;control.minLength=3;control.required=true;
      const wrap=E('label',label);wrap.append(control);return wrap;
    }
    function check(label,name){
      const wrap=E('label',null,'admin-followup-check');
      const input=E('input');input.type='checkbox';input.name=name;
      wrap.append(input,document.createTextNode(label));return wrap;
    }
    const inputs=E('fieldset');
    const legend=E('legend','Réponse attendue (au moins une option)');
    const documentCheck=check(target.requireDocument?'Document requis':'Demander un document','document');
    if(target.requireDocument){
      Object.assign(documentCheck.querySelector('input'),{defaultChecked:true,checked:true,disabled:true});
    }
    inputs.append(legend,documentCheck,check('Demander une confirmation','confirmation'));
    const go=action('Envoyer la demande','button button-primary');go.type='submit';
    const general=E('p');general.setAttribute('role','status');general.setAttribute('aria-live','polite');
    form.append(field('Titre de la demande','input','title',120),field('Instructions pour le destinataire','textarea','message',2000),inputs,go,general);
    const history=E('section',null,'admin-followup-history');
    const historyStatus=E('p');historyStatus.setAttribute('role','status');
    const list=E('ol');
    history.append(E('h3','Historique des demandes d’informations'),historyStatus,list);
    if(target.readOnly){form.hidden=true;popup.append(E('p','Ce compte ne peut pas recevoir de nouvelle demande dans son état actuel. L’historique reste accessible.'));}
    popup.append(form,history,close);document.body.append(popup);
    const valid=()=>active===generation&&popup.open;
    let busy=false,listSequence=0;
    popup.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
    popup.addEventListener('close',()=>{popup.remove();if(dialog===popup){dialog=null;generation++;}});
    close.addEventListener('click',()=>{if(!busy)popup.close();});
    async function notifyDriver(requestId){
      try{
        const {data,error}=await client.functions.invoke('driver-followup-email',{body:{request_id:requestId}});
        if(!error&&data?.sent===true)return 'sent';
        if(!error&&['manual_review','ineligible','not_queued','in_progress'].includes(data?.status))return data.status;
      }catch{}
      return 'retryable';
    }
    const mailNotes={
      sent:'E-mail transmis au fournisseur.',
      ineligible:'E-mail non envoyé : le destinataire ou la demande n’est plus éligible.',
      manual_review:'Envoi non confirmé. Vérifiez avant toute relance.',
      not_queued:'Aucun e-mail n’a été mis en file.',
      in_progress:'Envoi en cours. Actualisez l’historique pour vérifier.',
      retryable:'Envoi de l’e-mail non confirmé. Réessayez depuis l’historique.',
    };
    async function load(){
      const seq=++listSequence;
      historyStatus.textContent='Chargement de l’historique…';list.replaceChildren();
      try{
        let query=client.from('ovr_followup_requests').select('id,scope,target_user_id,business_id,title,message,require_document,require_confirmation,status,created_at,submitted_at,confirmed_at,document_path,document_name')
          .eq('scope',target.scope).eq('target_user_id',target.userId);
        query=target.businessId?query.eq('business_id',target.businessId):query.is('business_id',null);
        const {data,error}=await query.order('created_at',{ascending:false}).limit(50);
        if(!valid()||seq!==listSequence)return;
        if(error||!Array.isArray(data))throw new Error();
        const entries=data.filter(row=>row&&rowsInScope(row,target));
        const mailById=new Map();
        if(target.scope==='driver'&&entries.length){
          try{
            const {data: mailRows}=await client.rpc('ovr_driver_followup_email_status',{p_request_ids:entries.map(row=>row.id)});
            if(Array.isArray(mailRows))mailRows.forEach(item=>mailById.set(item.request_id,item.status));
          }catch{}
          if(!valid()||seq!==listSequence)return;
        }
        historyStatus.textContent=entries.length?'':'Aucune demande pour ce compte.';
        entries.forEach(row=>{
          const item=E('li');
          const status=({requested:'En attente',submitted:'Réponse reçue',cancelled:'Annulée'})[row.status]||'Statut non renseigné';
          item.append(E('strong',row.title||'Demande OVR'),E('small',[status,date(row.created_at),rules(row)].filter(Boolean).join(' · ')),E('p',row.message||''));
          if(row.submitted_at)item.append(E('p','Réponse reçue le '+date(row.submitted_at)));
          if(row.confirmed_at)item.append(E('p','Confirmation reçue le '+date(row.confirmed_at)));
          const feedback=E('p');feedback.setAttribute('role','status');
          const mailState=mailById.get(row.id);
          if(mailState){
            const state=E('p',mailNotes[mailState==='pending'?'retryable':mailState==='sending'?'in_progress':mailState]||'');
            item.append(state);
            if(row.status==='requested'&&['pending','sending'].includes(mailState)){
              const retry=action('Réessayer l’envoi de l’e-mail');
              retry.addEventListener('click',async()=>{
                retry.disabled=true;
                const result=await notifyDriver(row.id);
                if(!valid())return;
                state.textContent=mailNotes[result];
                retry.disabled=false;
                if(['sent','manual_review','ineligible','not_queued'].includes(result))retry.remove();
              });
              item.append(retry);
            }
          }
          if(row.status==='submitted'&&row.document_path){
            const file=action('Télécharger le document');
            file.addEventListener('click',async ()=>{
              if(!valid()||file.disabled)return;
              file.disabled=true;
              try{await download(row,valid);if(valid())feedback.textContent='Téléchargement demandé.';}
              catch{if(valid())feedback.textContent='Document indisponible. Vérifiez vos droits puis réessayez.';}
              finally{file.disabled=false;}
            });
            item.append(file);
          }
          if(row.status==='requested'&&uuid.test(row.id||'')){
            const cancel=action('Annuler cette demande');
            cancel.addEventListener('click',async()=>{
              if(!valid()||cancel.disabled||!window.confirm('Annuler cette demande d’informations ?'))return;
              cancel.disabled=true;
              try{
                const {data,error}=await client.rpc('ovr_followup_cancel',{p_request_id:row.id});
                const result=normalize(data);
                if(!valid())return;
                if(error||result?.id!==row.id||result.status!=='cancelled')throw new Error();
                general.textContent='Demande d’informations annulée.';await load();
              }catch{if(valid())feedback.textContent='Annulation non confirmée. Réessayez.';}
              finally{cancel.disabled=false;}
            });item.append(cancel);
          }
          item.append(feedback);list.append(item);
        });
      }catch{if(valid()&&seq===listSequence)historyStatus.textContent='Historique inaccessible pour le moment.';}
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault(); if(target.readOnly||busy||!valid()||!form.reportValidity())return;
      const record=new FormData(form), titleValue=String(record.get('title')||'').trim(), text=String(record.get('message')||'').trim();
      const wantsDocument=target.requireDocument===true||record.has('document'),wantsConfirmation=record.has('confirmation');
      if(titleValue.length<3||text.length<3||(!wantsDocument&&!wantsConfirmation)){general.textContent='Ajoutez un titre, des instructions et au moins une réponse attendue.';return;}
      busy=true;close.disabled=go.disabled=true;general.textContent='Enregistrement de la demande…';
      try{
        const {data,error}=await client.rpc('ovr_followup_create',{
          p_scope:target.scope,p_target_user_id:target.userId,p_business_id:target.businessId||null,
          p_title:titleValue,p_message:text,p_require_document:wantsDocument,p_require_confirmation:wantsConfirmation,
        });
        const result=normalize(data);
        if(!valid())return;
        if(error?.message==='Too many open requests.'){general.textContent='Ce compte a déjà huit demandes en attente. Attendez une réponse ou annulez une demande.';return;}
        if(error||!result?.id||!rowsInScope(result,target))throw new Error();
        general.textContent='Demande enregistrée. Le statut du compte reste inchangé.';
        form.reset();
        if(target.scope==='driver'){
          general.textContent='Demande enregistrée. Envoi de l’e-mail en cours…';
          const mail=await notifyDriver(result.id);
          if(!valid())return;
          general.textContent='Demande enregistrée. '+mailNotes[mail];
        }
        await load();
      }catch{if(valid())general.textContent='Demande non confirmée. Vérifiez votre accès puis réessayez.';}
      finally{busy=false;close.disabled=go.disabled=false;}
    });
    popup.showModal();void load();
  }
  window.OVRAdminFollowup=Object.freeze({open,button(target){
    const btn=action('Demander des informations','button button-secondary admin-followup-trigger');
    btn.addEventListener('click',()=>open(target));return btn;
  }});
  client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){generation++;dialog?.close();dialog?.remove();dialog=null;}});
})();
