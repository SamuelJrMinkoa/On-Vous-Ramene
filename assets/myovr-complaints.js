(() => {
  "use strict";
  const bucket = 'myovr-complaint-evidence';
  const categories = [
    ['assault','J’ai été agressé(e) ou menacé(e) par le chauffeur','Comportement inapproprié, menace, agression.'],
    ['fine','J’ai reçu une amende après ma course','Infraction ou contravention liée à la course.'],
    ['vehicle_damage','Ma voiture est endommagée','Dommages à l’intérieur ou à l’extérieur du véhicule.'],
    ['bad_experience','Ma course s’est mal passée','Mauvaise prise en charge ou comportement du chauffeur.'],
    ['payment','J’ai un problème de paiement','Montant, double débit ou règlement contesté.'],
    ['delay','Le chauffeur était en retard ou absent','Retard important ou prise en charge non effectuée.'],
    ['other','Autre motif','Un autre problème rencontré lors de votre course.']
  ];
  const damageAreas = [['interior','À l’intérieur'],['exterior','À l’extérieur'],['both','À l’intérieur et à l’extérieur']];
  const typeByExt = {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',heif:'image/heif',pdf:'application/pdf'};
  const extensionByType = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif','application/pdf':'pdf'};
  const make=(tag,cls,content)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(content!=null)n.textContent=content;return n;};
  const action=(label,cls='ovr-claim-btn',fn)=>{const b=make('button',cls,label);b.type='button';if(fn)b.addEventListener('click',fn);return b;};
  const date=value=>{const d=new Date(value);return Number.isNaN(+d)?'Date non renseignée':new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Paris'}).format(d);};
  const labelOf=(items,value)=>items.find(a=>a[0]===value)?.[1] || 'Non renseigné';
  let openDialog=null;

  async function getCompleted(client,ownerId){
    const list=[];
    for(let start=0;;start+=100){
      const {data,error}=await client.from('customer_bookings').select('id,reservation_number,service_type,origin_label,destination_label,pickup_at,status')
        .eq('user_id',ownerId).eq('status','completed').order('pickup_at',{ascending:false}).order('id',{ascending:false}).range(start,start+99);
      if(error)throw error;
      list.push(...(data||[]));if(!data||data.length<100)return list;
    }
  }
  function mount(container,{client,ownerId,isCurrent,hasCompleted}){
    if(!container||!ownerId||container.querySelector('[data-myovr-claim-entry]'))return;
    const section=make('section','ovr-claim-entry');
    section.dataset.myovrClaimEntry='';
    section.hidden=true;
    const copy=make('div');
    copy.append(make('h3',null,'Besoin de signaler un problème ?'),make('p',null,'Notre équipe est à votre écoute après votre course.'));
    const button=action('Faire une réclamation','ovr-claim-btn ovr-claim-entry-btn',()=>show(client,ownerId,isCurrent,button));
    section.append(copy,button);container.append(section);
    if(hasCompleted){section.hidden=false;return;}
    void (async()=>{
      try{const {data,error}=await client.from('customer_bookings').select('id').eq('user_id',ownerId).eq('status','completed').limit(1);
      if(!error&&isCurrent()&&section.isConnected&&data?.length)section.hidden=false;}catch{}
    })();
  }

  async function show(client,ownerId,isCurrent,trigger){
    if(!isCurrent()||openDialog?.open)return;
    const dlg=make('dialog','ovr-claim-dialog');openDialog=dlg;
    dlg.setAttribute('aria-labelledby','ovr-claim-title');
    const shell=make('div','ovr-claim-shell'),head=make('header','ovr-claim-header');
    const brand=make('div','ovr-claim-brand'),logo=make('img','ovr-claim-mark');logo.src='/assets/myovr_logo_grandpublic-white.png';logo.alt='myOVR';brand.append(logo,make('span','ovr-claim-brand-label','ESPACE RÉCLAMATIONS'));
    const closer=action('×','ovr-claim-close');closer.setAttribute('aria-label','Fermer le parcours de réclamation');head.append(brand,closer);
    const progress=make('div','ovr-claim-progress');progress.setAttribute('role','status');
    const body=make('div','ovr-claim-body'),footer=make('footer','ovr-claim-footer'),alert=make('p','ovr-claim-alert');alert.setAttribute('role','alert');alert.hidden=true;
    shell.append(head,progress,body,alert,footer);dlg.append(shell);document.body.append(dlg);
    let courses=[],selected=null,existing=null,category='',area='',details='',files=[],step='course',busy=false,sent=false,busyButtons=[];
    function error(msg){alert.textContent=msg||'';alert.hidden=!msg;}
    function current(){return dlg.open&&isCurrent();}
    function close(){if(busy)return;if(!sent&&(category||details||files.length)&&!window.confirm('Fermer cette réclamation non envoyée ?'))return;dlg.close();}
    closer.addEventListener('click',close);
    dlg.addEventListener('cancel',e=>{e.preventDefault();close();});
    dlg.addEventListener('close',()=>{dlg.remove();if(openDialog===dlg)openDialog=null;trigger?.focus();});
    dlg.showModal();
    function title(kicker,h,sub){
      const t=make('h2','ovr-claim-heading',h);t.id='ovr-claim-title';t.tabIndex=-1;
      body.append(make('p','ovr-claim-kicker',kicker),t);
      if(sub)body.append(make('p','ovr-claim-subtitle',sub));
      setTimeout(()=>{if(current())t.focus({preventScroll:true});},0);
    }
    function setBusy(value){busy=value;closer.disabled=value;if(value){busyButtons=[...footer.querySelectorAll('button')].map(b=>[b,b.disabled]);busyButtons.forEach(([b])=>b.disabled=true);}else{busyButtons.forEach(([b,wasDisabled])=>{if(b.isConnected)b.disabled=wasDisabled;});busyButtons=[];}}
    function sequence(){return ['course','category',...(category==='vehicle_damage'?['damage']:[]),'details','evidence','confirm'];}
    function go(next){step=next;render();}
    function back(){const order=sequence(),i=order.indexOf(step);if(i>0)go(order[i-1]);}
    function nav(label,fn,{canBack=true,disabled=false}={}){
      if(canBack&&step!=='course')footer.append(action('Retour','ovr-claim-btn ovr-claim-back',back));
      const next=action(label,'ovr-claim-btn ovr-claim-primary',fn);next.disabled=disabled;footer.append(next);return next;
    }
    function buttonChoice(parent,label,description,isSelected,onPick){
      const b=action('', 'ovr-claim-choice');
      b.setAttribute('aria-pressed',String(isSelected));
      const t=make('strong',null,label);b.append(t);
      if(description)b.append(make('span',null,description));
      const tick=make('i','ovr-claim-choice-tick',isSelected?'✓':'');tick.setAttribute('aria-hidden','true');b.append(tick);
      b.addEventListener('click',()=>{onPick();[...parent.querySelectorAll('.ovr-claim-choice')].forEach(x=>{x.setAttribute('aria-pressed',String(x===b));x.querySelector('i').textContent=x===b?'✓':'';});});
      parent.append(b);return b;
    }
    async function chooseCourse(){
      if(!selected||busy||!current())return;
      setBusy(true);error('');
      try{
        const {data,error:err}=await client.from('myovr_booking_complaints').select('id,category,damage_area,details,status,photo_paths,submitted_at').eq('booking_id',selected.id).maybeSingle();
        if(err)throw err;
        if(!current())return;
        existing=data||null;
        if(existing?.status==='submitted'){sent=true;go('already');return;}
        category=existing?.category||'';area=existing?.damage_area||'';details=existing?.details||'';files=[];
        go('category');
      }catch{error('Nous n’avons pas pu ouvrir la réclamation. Réessayez.');}
      finally{setBusy(false);}
    }
    function fileList(list){
      list.replaceChildren();
      files.forEach((entry,i)=>{
        const row=make('li','ovr-claim-file'),name=make('span',null,entry.file.name||'Justificatif '+(i+1));
        const remove=action('Retirer','ovr-claim-btn ovr-claim-remove',()=>{files.splice(i,1);fileList(list);});
        row.append(name,remove);list.append(row);
      });
      const next=footer.querySelector('.ovr-claim-primary');if(next&&step==='evidence')next.textContent=files.length?'Valider et continuer':'Continuer sans justificatif';
    }
    function addFiles(input,list){
      const incoming=[...(input.files||[])];input.value='';error('');
      for(const file of incoming){
        if(files.length>=5){error('Vous pouvez joindre jusqu’à cinq justificatifs.');break;}
        const ext=(file.name||'').split('.').pop().toLowerCase(),mime=file.type||typeByExt[ext];
        const mapped=extensionByType[mime];
        if(!mapped||file.size<1||file.size>10485760){error('Choisissez une image (JPG, PNG, WebP, HEIC) ou un PDF de 10 Mo maximum.');continue;}
        if(files.some(f=>f.file.name===file.name&&f.file.size===file.size&&f.file.lastModified===file.lastModified))continue;
        files.push({file,mime,key:crypto.randomUUID()+'.'+mapped,uploaded:false});
      }
      fileList(list);
    }
    function summaryLine(box,label,value){const line=make('div','ovr-claim-summary-line');line.append(make('span',null,label),make('strong',null,value));box.append(line);}
    function render(){
      if(!current())return;
      error('');body.replaceChildren();body.scrollTop=0;footer.replaceChildren();busy=false;closer.disabled=false;
      const order=sequence(),i=order.indexOf(step);
      progress.replaceChildren();
      if(i>=0){const bar=make('div','ovr-claim-progress-track'),fill=make('span');fill.style.width=((i+1)/order.length*100)+'%';bar.append(fill);progress.append(make('span',null,'ÉTAPE '+(i+1)+' SUR '+order.length),bar);}
      if(step==='loading'){
        title('MYOVR | ASSISTANCE','Bienvenue dans votre espace de réclamation','Chargement des courses terminées…');return;
      }
      if(step==='course'){
        title('BIENVENUE DANS VOTRE ESPACE DE RÉCLAMATION','Pour quelle course souhaitez-vous faire une réclamation aujourd’hui ?','Sélectionnez la course concernée parmi toutes vos courses terminées.');
        const choices=make('div','ovr-claim-choices');body.append(choices);
        if(!courses.length){body.append(make('p','ovr-claim-info','Aucune course terminée n’est disponible pour le moment.'));nav('Fermer',close,{canBack:false});return;}
        const next=nav('Continuer',chooseCourse,{canBack:false,disabled:!selected});
        courses.forEach(c=>buttonChoice(choices,date(c.pickup_at),(c.origin_label||'Départ')+' → '+(c.destination_label||'Destination')+' · '+(c.reservation_number||''),selected?.id===c.id,()=>{if(selected?.id!==c.id){category='';area='';details='';files=[];existing=null;}selected=c;next.disabled=false;}));return;
      }
      if(step==='already'){
        title('RÉCLAMATION TRANSMISE','Votre réclamation a déjà été envoyée','L’équipe OVR dispose de votre dossier. Vous pouvez contacter OVR si vous souhaitez le compléter.');
        const box=make('div','ovr-claim-summary');summaryLine(box,'Course',selected.reservation_number);summaryLine(box,'Motif',labelOf(categories,existing.category));summaryLine(box,'Date d’envoi',date(existing.submitted_at));body.append(box);
        nav('Fermer',close,{canBack:false});return;
      }
      if(step==='category'){
        title('VOTRE RÉCLAMATION','Quel est l’objet de votre réclamation ?','Choisissez le motif qui correspond le mieux à votre situation.');
        const choices=make('div','ovr-claim-choices');body.append(choices);
        const next=nav('Valider et continuer',()=>go(category==='vehicle_damage'?'damage':'details'),{disabled:!category});
        categories.forEach(item=>buttonChoice(choices,item[1],item[2],category===item[0],()=>{if(category!==item[0])area='';category=item[0];next.disabled=false;}));return;
      }
      if(step==='damage'){
        title('DOMMAGES AU VÉHICULE','Quelle partie de votre voiture est endommagée ?','Précisez où se trouvent les dommages constatés.');
        const choices=make('div','ovr-claim-choices');body.append(choices);
        const next=nav('Valider et continuer',()=>go('details'),{disabled:!area});
        damageAreas.forEach(item=>buttonChoice(choices,item[1],null,area===item[0],()=>{area=item[0];next.disabled=false;}));return;
      }
      if(step==='details'){
        title('EXPLIQUEZ-NOUS','Que s’est-il passé ?','Décrivez les faits le plus précisément possible. Cela aidera l’équipe OVR à comprendre votre situation.');
        const field=make('textarea','ovr-claim-textarea');field.rows=6;field.maxLength=4000;field.minLength=10;field.value=details;field.placeholder='Décrivez ce qui s’est passé…';field.setAttribute('aria-label','Description de votre réclamation');
        const count=make('p','ovr-claim-count',details.length+' / 4 000 caractères');body.append(field,count);
        if(category==='assault')body.append(make('p','ovr-claim-info','Si vous êtes actuellement en danger, contactez immédiatement les secours au 112. Ce formulaire ne remplace pas un appel d’urgence.'));
        field.addEventListener('input',()=>{details=field.value;count.textContent=details.length+' / 4 000 caractères';next.disabled=details.trim().length<10;});
        const next=nav('Valider et continuer',()=>go('evidence'),{disabled:details.trim().length<10});return;
      }
      if(step==='evidence'){
        title('JUSTIFICATIFS FACULTATIFS','Avez-vous des preuves ou des photos à joindre ?','Les éléments que vous transmettez renforcent votre dossier et permettent à OVR de mener une enquête plus précise. Vous pouvez poursuivre sans justificatif.');
        const tools=make('div','ovr-claim-upload-grid'),list=make('ul','ovr-claim-file-list');
        function picker(label,icon,accept,capture,multiple){
          const wrapper=make('label','ovr-claim-upload'),symbol=make('span','ovr-claim-upload-icon');
          const shapes={camera:'<rect x="3" y="7" width="18" height="14" rx="3"/><path d="M8 7l2-4h4l2 4"/><circle cx="12" cy="14" r="4"/>',photo:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="2"/><path d="m3 17 5-5 4 4 4-6 5 8"/>',document:'<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 12h6M9 16h6"/>'};
          symbol.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+shapes[icon]+'</svg>';
          wrapper.append(symbol,make('strong',null,label));
          const input=make('input');input.type='file';input.accept=accept;input.multiple=multiple;input.setAttribute('aria-label',label);
          if(capture)input.setAttribute('capture','environment');
          input.addEventListener('change',()=>addFiles(input,list));wrapper.append(input);tools.append(wrapper);
        }
        picker('Prendre une photo','camera','image/*',true,false);
        picker('Mes photos','photo','image/*',false,true);
        picker('Mes documents','document','image/*,application/pdf',false,true);
        body.append(tools,make('p','ovr-claim-privacy','Jusqu’à 5 fichiers, 10 Mo chacun. Vos pièces sont accessibles uniquement à vous et aux personnes autorisées de l’équipe OVR.'),list);
        nav(files.length?'Valider et continuer':'Continuer sans justificatif',()=>go('confirm'));fileList(list);return;
      }
      if(step==='confirm'){
        title('DERNIÈRE ÉTAPE','Vérifiez votre réclamation','Votre réclamation sera transmise à OVR pour examen.');
        const box=make('div','ovr-claim-summary');summaryLine(box,'Course',selected.reservation_number+' · '+date(selected.pickup_at));summaryLine(box,'Trajet',(selected.origin_label||'Départ')+' → '+(selected.destination_label||'Destination'));summaryLine(box,'Motif',labelOf(categories,category));
        if(category==='vehicle_damage')summaryLine(box,'Partie concernée',labelOf(damageAreas,area));
        summaryLine(box,'Description',details.trim());summaryLine(box,'Justificatifs',files.length?files.length+' fichier(s)':'Aucun fichier joint');
        body.append(box);nav('Envoyer ma réclamation',submit);return;
      }
      if(step==='success'){
        title('MERCI POUR VOTRE CONFIANCE','Votre réclamation a bien été prise en compte','L’équipe On Vous Ramène va analyser votre réclamation et reviendra vers vous par e-mail dans les plus brefs délais. Conservez la référence de votre course.');
        body.append(make('div','ovr-claim-success','✓ Réclamation reçue · '+selected.reservation_number));nav('Terminer',close,{canBack:false});return;
      }
      if(step==='error'){
        title('ESPACE RÉCLAMATIONS','Vos courses sont momentanément indisponibles','Réessayez dans quelques instants.');nav('Fermer',close,{canBack:false});return;
      }
    }
    async function submit(){
      if(busy||!current()||!selected||!category||details.trim().length<10)return;
      setBusy(true);error('');
      let finished=false;
      try{
        footer.querySelector('.ovr-claim-primary').textContent='Envoi en cours…';
        const {data:prepared,error:prepError}=await client.rpc('myovr_prepare_complaint',{p_booking_id:selected.id,p_category:category,p_details:details.trim(),p_damage_area:category==='vehicle_damage'?area:null,p_file_keys:files.map(f=>f.key)});
        if(prepError||!prepared?.id)throw prepError||new Error('Réclamation indisponible.');
        if(!current())return;
        if(prepared.status!=='submitted'){
          if(prepared.photo_paths?.length!==files.length)throw new Error('Justificatifs non confirmés.');
          for(let i=0;i<files.length;i++){
            if(!current())return;
            if(files[i].uploaded)continue;
            const {error:upError}=await client.storage.from(bucket).upload(prepared.photo_paths[i],files[i].file,{contentType:files[i].mime,upsert:false});
            if(upError&&String(upError.statusCode||upError.status)!=='409'&&!/already exists|duplicate/i.test(upError.message||''))throw upError;
            files[i].uploaded=true;
          }
          const {data:response,error:submitError}=await client.rpc('myovr_submit_complaint',{p_complaint_id:prepared.id});
          if(submitError||response?.status!=='submitted')throw submitError||new Error('Envoi non confirmé.');
        }
        sent=true;finished=true;go('success');
      }catch(err){if(current())error('La réclamation n’a pas pu être confirmée. Vos informations restent disponibles : réessayez. '+(err?.code==='22023'?'Vérifiez les justificatifs.':''));}
      finally{if(current()){setBusy(false);if(!finished){const primary=footer.querySelector('.ovr-claim-primary');if(primary)primary.textContent='Envoyer ma réclamation';}}}
    }
    go('loading');
    try{courses=await getCompleted(client,ownerId);if(current())go('course');}
    catch{if(current())go('error');}
  }
  window.OVRComplaint={mount};
})();
