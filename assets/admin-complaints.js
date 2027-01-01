(() => {
 "use strict";
 const bucket='myovr-complaint-evidence';
 const categories={assault:'Agression ou menace par le chauffeur',fine:'Amende reçue après la course',vehicle_damage:'Dommages au véhicule',bad_experience:'Course mal passée',payment:'Problème de paiement',delay:'Retard ou absence du chauffeur',other:'Autre motif'};
 const areas={interior:'Intérieur',exterior:'Extérieur',both:'Intérieur et extérieur'};
 const fields='id,booking_id,category,damage_area,details,photo_paths,submitted_at,resolution_state,resolved_at,customer_bookings(reservation_number,pickup_at,customer_first_name,customer_last_name,customer_email)';
 const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
 const button=(cls,label,fn)=>{const b=node('button',cls,label);b.type='button';if(fn)b.addEventListener('click',fn);return b;};
 const date=v=>v?new Date(v).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}):'';
 const resolved=claim=>claim.resolution_state==='resolved';
 let state=null,seq=0,counterSeq=0;
 function statusBadge(claim){return node('span','admin-claim-badge '+(resolved(claim)?'is-resolved':'is-urgent'),resolved(claim)?'✓ TRAITÉE':'! PRIORITÉ HAUTE · À RÉGLER');}
 function emailLink(email){
   if(typeof email!=='string'||!/^[^\s@?&#]+@[^\s@?&#]+$/.test(email))return null;
   const a=node('a','admin-claim-action admin-claim-secondary','Contacter le client par e-mail');a.href='mailto:'+email+'?subject='+encodeURIComponent('Votre réclamation myOVR');return a;
 }
 function appendDetail(block,claim,client,{onResolved,showBooking=true}={}){
   const booking=claim.customer_bookings||{};
   block.classList.add('admin-claim-card',resolved(claim)?'is-resolved':'is-urgent');
   const top=node('div','admin-claim-card-top');top.append(statusBadge(claim),node('span','admin-claim-date','Reçue le '+date(claim.submitted_at)));block.append(top);
   block.append(node('h3','admin-claim-title',categories[claim.category]||'Réclamation'));
   const ref=node('p','admin-claim-reference',booking.reservation_number||'Course myOVR');
   if(booking.pickup_at)ref.append(document.createTextNode(' · '+date(booking.pickup_at)));block.append(ref);
   const person=[booking.customer_first_name,booking.customer_last_name].filter(Boolean).join(' ');
   if(person||booking.customer_email){const info=node('div','admin-claim-client');if(person)info.append(node('strong',null,person));if(booking.customer_email)info.append(node('span',null,booking.customer_email));block.append(info);}
   if(claim.damage_area)block.append(node('p','admin-claim-damage','Dommages : '+(areas[claim.damage_area]||'')));
   block.append(node('p','admin-claim-description',claim.details));
   const files=Array.isArray(claim.photo_paths)?claim.photo_paths:[];
   const attachments=node('div','admin-claim-attachments');
   attachments.append(node('strong',null,files.length?files.length+' justificatif(s) privé(s)':'Aucun justificatif joint'));
   files.forEach((path,i)=>{
     const file=button('admin-claim-action admin-claim-secondary','Télécharger le justificatif '+(i+1),async()=>{
       file.disabled=true;const old=file.textContent;file.textContent='Chargement…';
       try{const {data,error}=await client.storage.from(bucket).download(path);if(error||!data)throw Error();
         const url=URL.createObjectURL(data),a=node('a');a.href=url;a.download='justificatif-'+(i+1)+'.'+(path.split('.').pop()||'jpg');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);file.textContent=old;
       }catch{file.textContent='Téléchargement impossible · Réessayer';}
       finally{file.disabled=false;}
     });attachments.append(file);
   });
   block.append(attachments);
   const actions=node('div','admin-claim-actions');
   if(showBooking){const link=node('a','admin-claim-action admin-claim-secondary','Ouvrir le dossier de la course');link.href='?booking_id='+encodeURIComponent(claim.booking_id);actions.append(link);}
   const mail=emailLink(booking.customer_email);if(mail)actions.append(mail);
   if(!resolved(claim)){
     const close=button('admin-claim-action admin-claim-resolve','Marquer comme traitée',async()=>{
       if(close.disabled||!window.confirm('Confirmez-vous que la réclamation a été traitée et que le client a reçu une réponse ?'))return;
       close.disabled=true;const initial=close.textContent;close.textContent='Enregistrement…';
       try{
         const {data,error}=await client.rpc('ovr_admin_resolve_complaint',{p_complaint_id:claim.id});
         if(error||data?.resolution_state!=='resolved')throw Error();
         close.textContent='Réclamation traitée';claim.resolution_state='resolved';await onResolved?.();
       }catch{close.disabled=false;close.textContent='Échec · Réessayer';}
     });actions.append(close);
   }else if(claim.resolved_at)actions.append(node('span','admin-claim-date','Traitée le '+date(claim.resolved_at)));
   block.append(actions);
 }
 async function attachDetail(client,panel,bookingId){
   panel.querySelector('[data-admin-claim-detail]')?.remove();
   try{
     const {data,error}=await client.from('myovr_booking_complaints').select(fields).eq('booking_id',bookingId).eq('status','submitted').maybeSingle();
     if(error||!data||!panel.isConnected)return;
     const block=node('section','admin-claim-detail');block.dataset.adminClaimDetail='';block.append(node('p','admin-claim-kicker','RÉCLAMATION MYOVR'));
     appendDetail(block,data,client,{showBooking:false,onResolved:async()=>{await attachDetail(client,panel,bookingId);await refresh(client);}});panel.prepend(block);
   }catch{}
 }
 async function refreshCount(client){
   if(!state)return;const own=state,request=++counterSeq;
   try{
     const {count,error}=await client.from('myovr_booking_complaints').select('id',{head:true,count:'exact'}).eq('status','submitted').eq('resolution_state','open');
     if(request!==counterSeq||state!==own)return;if(error||!Number.isFinite(count))throw error||Error();
     own.count=count;own.banner.hidden=count===0;
     own.countText.textContent=count===1?'1 réclamation à régler':count+' réclamations à régler';
     own.bannerButton.setAttribute('aria-label','Voir '+own.countText.textContent);
     decorateNavigation();
   }catch{if(request===counterSeq&&state===own){own.banner.hidden=false;own.countText.textContent='Réclamations : statut à vérifier';}}
 }
 async function refreshList(client){
   if(!state?.pane||state.pane.hidden)return;
   const own=state,pane=own.pane,request=++seq,mode=own.filter;
   pane.replaceChildren();
   const hero=node('section','admin-claim-hero');hero.append(node('p','admin-claim-kicker','MYOVR · PRIORITÉ CLIENT'),node('h2',null,'Réclamations'),node('p',null,'Les dossiers en rouge pourpre nécessitent votre attention. Ils restent à régler jusqu’à leur traitement.'));
   pane.append(hero);
   const toolbar=node('div','admin-claim-toolbar');
   const open=button('admin-claim-tab','À régler',()=>{own.filter='open';own.offset=0;void refreshList(client);});
   const done=button('admin-claim-tab','Traitées',()=>{own.filter='resolved';own.offset=0;void refreshList(client);});
   open.setAttribute('aria-pressed',String(mode==='open'));done.setAttribute('aria-pressed',String(mode==='resolved'));
   const reload=button('admin-claim-action admin-claim-secondary','Actualiser',()=>refresh(client));toolbar.append(open,done,reload);pane.append(toolbar);
   const status=node('p','admin-claim-list-status','Chargement…');status.setAttribute('role','status');pane.append(status);const list=node('div','admin-claim-list');pane.append(list);
   try{
     const {data,error,count}=await client.from('myovr_booking_complaints').select(fields,{count:'exact'}).eq('status','submitted').eq('resolution_state',mode).order('submitted_at',{ascending:false}).order('id',{ascending:false}).range(own.offset,own.offset+24);
     if(request!==seq||state!==own||pane.hidden)return;if(error)throw error;
     if(own.offset>0&&!data?.length){own.offset=Math.max(0,own.offset-25);return refreshList(client);}
     const total=Number.isFinite(count)?count:(data||[]).length;status.textContent=data?.length?total+(total===1?' réclamation':' réclamations')+(mode==='open'?' à régler':(total===1?' traitée':' traitées')):(mode==='open'?'Aucune réclamation à régler.':'Aucune réclamation traitée.');
     for(const claim of data||[]){
       const item=node('article','admin-claim-card');
       appendDetail(item,claim,client,{onResolved:()=>refresh(client)});list.append(item);
     }
     if(own.offset||data?.length===25){
       const pagination=node('div','admin-claim-toolbar');
       const prev=button('admin-claim-action admin-claim-secondary','Précédent',()=>{own.offset=Math.max(0,own.offset-25);void refreshList(client);});
       const next=button('admin-claim-action admin-claim-secondary','Suivant',()=>{own.offset+=25;void refreshList(client);});
       prev.disabled=own.offset===0;next.disabled=Number.isFinite(count)?own.offset+25>=count:(data||[]).length<25;pagination.append(prev,next);pane.append(pagination);
     }
   }catch{if(request===seq&&state===own)status.textContent='Impossible de lire les réclamations. Actualisez la rubrique.';}
 }
 function mountWorkspace(client,shell,pane,openSection){
   if(!shell||!pane||state?.shell===shell)return;
   const banner=node('section','admin-claim-global-alert');banner.hidden=true;banner.setAttribute('role','status');
   const signal=node('span','admin-claim-signal','!');signal.setAttribute('aria-hidden','true');
   const text=node('div','admin-claim-alert-copy');text.append(node('span',null,'MYOVR · PRIORITÉ HAUTE'));
   const countText=node('strong',null,'Réclamations à régler');text.append(countText,node('small',null,'Traitement requis. Ne laissez aucun dossier sans réponse.'));
   const bannerButton=button('admin-claim-open-button','Voir les réclamations',openSection);banner.append(signal,text,bannerButton);
   shell.querySelector('.admin-universe-nav')?.after(banner);
   state={client,shell,pane,banner,countText,bannerButton,count:0,filter:'open',offset:0};void refreshCount(client);
 }
 async function refresh(client){if(state?.client!==client)return;await Promise.all([refreshCount(client),refreshList(client)]);}
 function decorateNavigation(){if(!state)return;const count=state.count;state.shell.querySelectorAll('[data-admin-section="complaints"]').forEach(b=>{b.classList.toggle('has-urgent-complaints',count>0);b.textContent=count>0?'Réclamations · '+count:'Réclamations';});}
 function onOpen(client){if(state?.client!==client)return;void refreshList(client);void refreshCount(client);}
 window.OVRAdminComplaints={attachDetail,mountWorkspace,refresh,onOpen,decorateNavigation};
})();
