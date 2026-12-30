(()=>{
 const client=window.ovrSupabase;if(!client)return;
 const valid=v=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v||'');
 const node=(tag,text,cls)=>{let n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 const btn=(text,cls='myovr-button myovr-button-secondary')=>{let b=node('button',text,cls);b.type='button';return b};
 const clean=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=80?v.trim():null;
 let owner=null,generation=0,current=null,busy=false,reviewBusy=false,dialog=null,timer=null,loadingReview=false,loadingPref=false;
 const rpc=async(name,args)=>{const {data,error}=await client.rpc(name,args);if(error)throw error;return data};
 function section(){
  const form=document.querySelector('#myovr-preferences-form');if(!form)return null;
  let section=form.querySelector('[data-myovr-favorite-drivers]');
  if(!section){section=node('section','','myovr-favorite-drivers');section.dataset.myovrFavoriteDrivers='';form.querySelector('h2')?.after(section)}
  return section;
 }
 function render(){
  const s=section(),recap=document.querySelector('.myovr-booking-recap');if(!s)return;
  s.replaceChildren(node('h3','Voituriers préférés'),node('p','Retrouvez les chauffeurs qui vous ont déjà raccompagné. Leur disponibilité n’est pas garantie.'));
  if(!current){s.append(node('p','Préférences indisponibles pour le moment.'));return;}
  const favorites=(Array.isArray(current.favorites)?current.favorites:[]).filter(f=>valid(f.booking_id)&&clean(f.first_name));
  const choices=(Array.isArray(current.choices)?current.choices:[]).filter(f=>valid(f.booking_id)&&clean(f.first_name));
  if(!favorites.length)s.append(node('p','Aucun voiturier préféré pour le moment.'));
  favorites.forEach(f=>{
    const row=node('div','','myovr-favorite-driver-row');row.append(node('strong',clean(f.first_name)+(f.active===true?'':' · Indisponible')));
    const remove=btn('Retirer');remove.disabled=busy;remove.addEventListener('click',()=>change('remove',f.booking_id));row.append(remove);s.append(row);
  });
  const select=node('select');select.setAttribute('aria-label','Choisir un voiturier déjà utilisé');
  const placeholder=node('option','Choisissez un voiturier');placeholder.value='';select.append(placeholder);
  choices.forEach(f=>{let label=clean(f.first_name);if(Number.isFinite(Date.parse(f.pickup_at)))label+=' · '+new Date(f.pickup_at).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris'});const o=node('option',label);o.value=f.booking_id;select.append(o)});
  const add=btn('Ajouter aux voituriers préférés','myovr-button');add.disabled=true;
  select.disabled=busy||!choices.length;select.addEventListener('change',()=>add.disabled=busy||!valid(select.value));add.addEventListener('click',()=>{if(valid(select.value))void change('set',select.value)});
  const row=node('div','','myovr-favorite-driver-choice');row.append(select,add);s.append(row);
  if(!choices.length)s.append(node('small','Les chauffeurs éligibles apparaissent après votre trajet.'));
  if(recap){
   let badge=recap.querySelector('[data-myovr-favorite-summary]');
   if(!badge){badge=node('p','','myovr-favorite-summary');badge.dataset.myovrFavoriteSummary='';recap.append(badge);}
   const available=favorites.filter(f=>f.active===true).map(f=>clean(f.first_name));
   badge.hidden=!available.length;badge.textContent=available.length?'Voituriers préférés : '+available.join(', ')+'. OVR en tiendra compte selon leur disponibilité, sans garantie d’attribution.':'';
  }
 }
 async function refresh(){
  if(!owner||loadingPref||busy)return;loadingPref=true;const g=generation;
  try {const data=await rpc('ovr_myovr_favorite_driver',{p_action:'get'});if(g===generation&&owner){current=data;render();}}
  catch{if(g===generation&&owner){current=null;render();}}finally{if(g===generation)loadingPref=false;}
 }
 async function change(action,id){
  if(!owner||busy||!valid(id))return;const g=generation;busy=true;render();
  try{const data=await rpc('ovr_myovr_favorite_driver',{p_action:action,p_booking_id:id});if(g===generation&&owner)current=data}
  catch{if(g===generation){const s=section();s?.append(node('p','Modification non confirmée. Réessayez.'));}}
  finally{if(g===generation){busy=false;render();}}
 }
 function closeDialog(){const d=dialog;dialog=null;if(d?.open)d.close();d?.remove()}
 function showReview(item){
  if(dialog||!valid(item?.booking_id)||!clean(item?.first_name))return;
  const g=generation;
  const d=node('dialog','','myovr-driver-review-dialog');dialog=d;d.setAttribute('aria-label','Évaluer votre trajet');
  d.append(node('h2','Comment s’est passé votre trajet avec '+clean(item.first_name)+' ?'),node('p','Choisissez une note de 1 à 5 étoiles.'));
  const rating=node('div','','myovr-review-stars');rating.setAttribute('role','group');rating.setAttribute('aria-label','Note de 1 à 5 étoiles');
  let score=0;const stars=[],ratingButtons=[];
  function selectRating(value){score=value;stars.forEach((star,j)=>{const amount=Math.max(0,Math.min(1,score-j));star.style.setProperty('--fill',String(amount*100)+'%')});ratingButtons.forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.value)===score)));submit.disabled=reviewBusy||!score;}
  for(let i=1;i<=5;i++){
   const star=node('span','','myovr-review-star-shape');star.append(node('span','★','myovr-review-star-back'),node('span','★','myovr-review-star-fill'));stars.push(star);
   for(const [value,side] of [[i-.5,'half'],[i,'full']]){const b=btn('', 'myovr-review-hit '+side);b.dataset.value=String(value);b.setAttribute('aria-label',value.toLocaleString('fr-FR')+' étoile'+(value>1?'s':''));b.setAttribute('aria-pressed','false');if(value<1)b.disabled=true;b.addEventListener('click',()=>selectRating(value));ratingButtons.push(b);star.append(b)}
   rating.append(star);
  }
  d.append(rating);
  let include=null;
  if(item.can_add_favorite===true){let label=node('label','','myovr-review-favorite');include=node('input');include.type='checkbox';label.append(include,node('span','Voulez-vous ajouter '+clean(item.first_name)+' dans vos voituriers préférés ?'));d.append(label)}
  const msg=node('p');msg.setAttribute('role','status');
  const actions=node('div','','myovr-review-actions'),submit=btn('Envoyer mon évaluation','myovr-button'),dismiss=btn('Fermer sans évaluer');submit.disabled=true;
  const save=async(action)=>{
   if(g!==generation||!owner||reviewBusy)return;reviewBusy=true;submit.disabled=true;dismiss.disabled=true;msg.textContent='Enregistrement…';
   try{const data=await rpc('ovr_myovr_driver_feedback',{p_action:action,p_booking_id:item.booking_id,p_rating:action==='submit'?score:null,p_add_favorite:action==='submit'&&Boolean(include?.checked)});
    if(g!==generation)return;if(data?.saved!==true)throw Error('not_saved');if(action==='submit'){d.replaceChildren(node('h2','Merci d’avoir participé !'),node('p','Votre avis a bien été enregistré.'));const done=btn('Fermer','myovr-button');done.addEventListener('click',closeDialog);d.append(done);}else closeDialog();void refresh(); }
   catch{if(g===generation){msg.textContent='Votre réponse n’a pas pu être enregistrée. Réessayez.';submit.disabled=!score;dismiss.disabled=false}}
   finally{if(g===generation)reviewBusy=false}
  };
  submit.addEventListener('click',()=>{if(score)void save('submit')});dismiss.addEventListener('click',()=>void save('dismiss'));
  d.addEventListener('cancel',e=>{e.preventDefault();if(!reviewBusy)void save('dismiss')});
  actions.append(submit,dismiss);d.append(msg,actions);document.body.append(d);
  if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');
 }
 async function poll(){
  if(!owner||dialog||loadingReview||document.hidden)return;loadingReview=true;const g=generation;
  try{const query=new URL(location.href);const targeted=query.searchParams.get('feedback_booking');const item=await rpc('ovr_myovr_driver_feedback',{p_action:'get',p_booking_id:valid(targeted)?targeted:null});if(owner&&g===generation){if(targeted){query.searchParams.delete('feedback_booking');history.replaceState(null,'',query.href);}if(item)showReview(item)}}
  catch{/* No unverified completion prompt. */}finally{if(g===generation)loadingReview=false}
 }
 window.addEventListener('myovr:ready',e=>{
  if(!valid(e.detail?.user?.id))return;owner=e.detail.user.id;generation++;current=null;busy=false;loadingPref=false;loadingReview=false;reviewBusy=false;closeDialog();void refresh();void poll();clearInterval(timer);timer=setInterval(poll,30000)
 });
 window.addEventListener('myovr:signed-out',()=>{owner=null;generation++;clearInterval(timer);closeDialog();section()?.replaceChildren();document.querySelector('[data-myovr-favorite-summary]')?.remove()});
 window.addEventListener('myovr:view-changed',()=>{if(owner){const s=section();if(s&&!s.closest('[hidden]'))void refresh();}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void poll()});
})();
