(()=>{
 const labels={license:'Permis de conduire',identity:'Pièce d’identité',cv:'CV'};
 const states={missing:'À transmettre',draft:'Dépôt à terminer',submitted:'À contrôler',approved:'Validé',rejected:'Refusé'};
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
 const button=(text,primary=false)=>{const n=el('button',text,primary?'button button-primary':'button button-secondary');n.type='button';return n;};
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 function attach({client,row,onActivated,onChanged}){
  const section=el('section',null,'ovr-admin-driver-documents');
  section.append(el('h3','Mes documents · vérification du dossier'));
  const summary=el('p','Chargement du dossier…');summary.setAttribute('role','status');
  const list=el('div',null,'ovr-admin-driver-document-list');
  const refreshButton=button('Actualiser les documents');
  const activation=button('Valider définitivement le profil',true);activation.hidden=row.state!=='pending';activation.disabled=true;
  const notice=el('p',null,'ovr-admin-document-notice');notice.setAttribute('role','status');
  section.append(summary,refreshButton,list,activation,notice);
  let sequence=0,busy=false,complete=false;
  function canActivate(){activation.hidden=row.state!=='pending';activation.disabled=busy||!complete||row.photo_status!=='approved';}
  async function load(){
   const seq=++sequence;activation.disabled=true;refreshButton.disabled=true;
   try{
    const {data,error}=await client.rpc('ovr_driver_admin_documents',{p_user_id:row.user_id});
    if(seq!==sequence)return;
    if(error||!Array.isArray(data)||data.length!==3)throw new Error();
    const count=data.filter(x=>x.state==='approved').length;complete=count===3;
    summary.textContent=count+' document'+(count===1?'':'s')+' validé'+(count===1?'':'s')+' sur 3'+(row.state==='active'&&!complete?' · Documents à compléter':'')+'.';
    list.replaceChildren();
    for(const doc of data){
     if(!Object.hasOwn(labels,doc.kind)||!Object.hasOwn(states,doc.state))continue;
     const card=el('article',null,'ovr-admin-driver-document');
     const badge=el('span',states[doc.state],'ovr-admin-document-state');badge.dataset.state=doc.state;
     card.append(el('h4',labels[doc.kind]),badge);
     if(doc.name)card.append(el('p',doc.name));
     if(doc.submitted_at)card.append(el('small','Transmis le '+new Date(doc.submitted_at).toLocaleString('fr-FR')));
     if(doc.reason)card.append(el('p','Motif : '+doc.reason));
     if(['submitted','approved','rejected'].includes(doc.state)&&uuid.test(doc.document_id)&&['ovr-driver-dossier','ovr-followup-documents'].includes(doc.bucket)&&typeof doc.path==='string'){
       const open=button('Consulter le document');
       const approve=button('Valider ce document',true),reject=button('Refuser ce document');
       approve.disabled=true;reject.disabled=true;
       open.addEventListener('click',async()=>{
         if(busy||open.disabled)return;open.disabled=true;notice.textContent='Ouverture du document…';
         const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;
         try{
          const r=await client.storage.from(doc.bucket).createSignedUrl(doc.path,120);
          if(r.error||!r.data?.signedUrl)throw new Error();
          const safe=new URL(r.data.signedUrl);if(safe.protocol!=='https:')throw new Error();
          if(popup)popup.location.replace(safe.href);
          else{const link=el('a','Ouvrir le fichier sécurisé');link.href=safe.href;link.target='_blank';link.rel='noopener noreferrer';card.append(link);}
          approve.disabled=false;reject.disabled=false;notice.textContent='Consultez le document avant de prendre une décision.';
         }catch{popup?.close();notice.textContent='Impossible d’ouvrir ce document. Réessayez.';}
         finally{open.disabled=false;}
       });
       const decide=async ok=>{
         if(busy||approve.disabled||reject.disabled)return;
         let reason=null;
         if(ok){if(!window.confirm('Confirmez-vous avoir contrôlé ce document et le valider ?'))return;}
         else{reason=window.prompt('Motif du refus à afficher au chauffeur (300 caractères maximum) :')?.trim();if(!reason||reason.length>300)return;}
         busy=true;approve.disabled=true;reject.disabled=true;canActivate();notice.textContent='Enregistrement…';
         try{
          const r=await client.rpc('ovr_driver_admin_document_review',{p_document_id:doc.document_id,p_approved:ok,p_reason:reason});
          if(r.error||r.data!==true)throw new Error();
          notice.textContent=ok?'Document validé.':'Document refusé. Le chauffeur pourra le remplacer.';
          await load();onChanged?.();
         }catch{notice.textContent='La décision n’a pas été enregistrée.';approve.disabled=false;reject.disabled=false;}
         finally{busy=false;canActivate();}
       };
       approve.addEventListener('click',()=>decide(true));reject.addEventListener('click',()=>decide(false));
       card.append(open);if(doc.state==='submitted')card.append(approve,reject);
     }
     list.append(card);
    }
   }catch{if(seq===sequence){complete=false;summary.textContent='Impossible de vérifier les documents. Aucune activation possible.';list.replaceChildren();}}
   finally{if(seq===sequence){refreshButton.disabled=false;canActivate();}}
  }
  refreshButton.addEventListener('click',()=>load());
  activation.addEventListener('click',async()=>{
    if(activation.disabled||busy||!window.confirm('Valider définitivement ce chauffeur après contrôle de la photo et des trois documents ?'))return;
    busy=true;canActivate();notice.textContent='Activation du profil…';
    try{const r=await client.rpc('ovr_driver_admin_activate',{p_user_id:row.user_id});
     if(r.error||r.data!=='active')throw new Error();
     row.state='active';notice.textContent='Profil chauffeur définitivement validé.';activation.hidden=true;
     await onActivated?.();
    }catch{notice.textContent='Activation refusée : vérifiez la photo et les trois documents.';await load();}
    finally{busy=false;canActivate();}
  });
  return {section,load,updatePhoto:canActivate};
 }
 window.OVRAdminDriverDocuments=Object.freeze({attach});
})();
