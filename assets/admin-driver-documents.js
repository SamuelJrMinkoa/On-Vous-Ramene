(()=>{
 const labels={license:'Permis de conduire',identity:'Pièce d’identité',cv:'CV',honor_attestation:'Attestation sur l’honneur OVR signée',driving_rights:'Attestation de droits à conduire sécurisée (facultative)'};
 const states={missing:'À transmettre',draft:'Dépôt à terminer',submitted:'À contrôler',metadata_required:'Informations à compléter',signed:'Signée',approved:'Validé',rejected:'Refusé'};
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
    if(error||!Array.isArray(data)||data.length!==5)throw new Error();
    const count=data.filter(x=>x.kind==='honor_attestation'?x.state==='signed':x.kind!=='driving_rights'&&x.state==='approved').length;complete=count===4||data.some(x=>x.founder_exempt===true);
    summary.textContent=data.some(x=>x.founder_exempt===true)?'Dérogation fondateur : documents facultatifs.':count+' document'+(count===1?'':'s')+' validé'+(count===1?'':'s')+' sur 4'+(row.state==='active'&&!complete?' · Documents à compléter':'')+'.';
    list.replaceChildren();
    for(const doc of data){
     if(!Object.hasOwn(labels,doc.kind)||!Object.hasOwn(states,doc.state))continue;
     const card=el('article',null,'ovr-admin-driver-document');
     const badge=el('span',states[doc.state],'ovr-admin-document-state');badge.dataset.state=doc.state;
     card.append(el('h4',labels[doc.kind]),badge);
     if(doc.kind==='honor_attestation'){
       if(doc.state==='signed'){
         card.append(el('p','Signataire : '+[doc.signer_first_name,doc.signer_last_name].filter(Boolean).join(' ')),el('small','Signée le '+new Date(doc.signed_at).toLocaleString('fr-FR')),el('small','Version : '+doc.version));
         const details=el('details',null,'ovr-admin-attestation');details.append(el('summary','Consulter le texte signé'));
         try{const content=JSON.parse(doc.content_text);details.append(el('h4',content.title),el('p',content.intro));for(const entry of content.sections||[]){details.append(el('strong',entry.title),el('p',entry.text));}details.append(el('p',content.consent),el('small','Empreinte : '+doc.content_hash));}
         catch{details.append(el('p','Le texte signé est momentanément indisponible.'));}
         card.append(details);
       }
       list.append(card);continue;
     }
     if(doc.name)card.append(el('p',doc.name));
     if(doc.kind==='identity'&&doc.identity_type&&doc.issuing_country)card.append(el('p',(doc.identity_type==='passport'?'Passeport':'Carte nationale d’identité')+' · '+doc.issuing_country));
     if(doc.back_name)card.append(el('p','Verso : '+doc.back_name));
     if(doc.kind==='driving_rights')card.append(el('small','ADCS uniquement : ne pas collecter de relevé de points ni RII.'));
     if(doc.submitted_at)card.append(el('small','Transmis le '+new Date(doc.submitted_at).toLocaleString('fr-FR')));
     if(doc.reason)card.append(el('p','Motif : '+doc.reason));
     if(['submitted','approved','rejected','metadata_required'].includes(doc.state)&&uuid.test(doc.document_id)&&['ovr-driver-dossier','ovr-followup-documents'].includes(doc.bucket)&&typeof doc.path==='string'){
       const cardIdentity=doc.kind==='identity'&&doc.identity_type==='identity_card';
       const open=button(cardIdentity?'Consulter le recto':doc.kind==='identity'?'Consulter le passeport':'Consulter le document');
       const openBack=cardIdentity?button('Consulter le verso'):null;
       const approve=button('Valider ce document',true),reject=button('Refuser ce document');
       approve.disabled=true;reject.disabled=true;
       let seenFront=false,seenBack=!cardIdentity;
       function unlockReview(){approve.disabled=!(seenFront&&seenBack);reject.disabled=!(seenFront&&seenBack);}
       const openFile=(control,bucket,path,side)=>control.addEventListener('click',async()=>{
         if(busy||control.disabled)return;control.disabled=true;notice.textContent='Ouverture du document…';
         const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;
         try{
          const r=await client.storage.from(bucket).createSignedUrl(path,120);
          if(r.error||!r.data?.signedUrl)throw new Error();
          const safe=new URL(r.data.signedUrl);if(safe.protocol!=='https:')throw new Error();
          const seen=()=>{if(side==='front')seenFront=true;else seenBack=true;unlockReview();};
          if(popup){popup.location.replace(safe.href);seen();}
          else{const link=el('a','Ouvrir le fichier sécurisé');link.href=safe.href;link.target='_blank';link.rel='noopener noreferrer';link.addEventListener('click',seen,{once:true});card.append(link);}
          notice.textContent=cardIdentity?'Consultez le recto et le verso avant de prendre une décision.':'Consultez le document avant de prendre une décision.';
         }catch{popup?.close();notice.textContent='Impossible d’ouvrir ce document. Réessayez.';}
         finally{control.disabled=false;}
       });
       openFile(open,doc.bucket,doc.path,'front');
       if(openBack&&doc.back_bucket==='ovr-driver-dossier'&&typeof doc.back_path==='string')openFile(openBack,doc.back_bucket,doc.back_path,'back');
       else if(openBack)openBack.disabled=true;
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
       card.append(open);if(openBack)card.append(openBack);if(doc.state==='submitted')card.append(approve,reject);
     }
     list.append(card);
    }
   }catch{if(seq===sequence){complete=false;summary.textContent='Impossible de vérifier les documents. Aucune activation possible.';list.replaceChildren();}}
   finally{if(seq===sequence){refreshButton.disabled=false;canActivate();}}
  }
  refreshButton.addEventListener('click',()=>load());
  activation.addEventListener('click',async()=>{
    if(activation.disabled||busy||!window.confirm('Valider définitivement ce chauffeur après contrôle de la photo et des quatre documents obligatoires ?'))return;
    busy=true;canActivate();notice.textContent='Activation du profil…';
    try{const r=await client.rpc('ovr_driver_admin_activate',{p_user_id:row.user_id});
     if(r.error||r.data!=='active')throw new Error();
     row.state='active';notice.textContent='Profil chauffeur définitivement validé.';activation.hidden=true;
     await onActivated?.();
    }catch{notice.textContent='Activation refusée : vérifiez la photo et les quatre documents obligatoires.';await load();}
    finally{busy=false;canActivate();}
  });
  return {section,load,updatePhoto:canActivate};
 }
 window.OVRAdminDriverDocuments=Object.freeze({attach});
})();

