(() => {
  'use strict';
  const unit=document.querySelector('[data-ovr-public-help]');
  const dialog=document.getElementById('ovr-public-help-dialog');
  if(!unit || !dialog) return;
  const dock=unit.querySelector('[data-public-dock]');
  const figure=unit.querySelector('[data-public-figure]');
  const intro=unit.querySelector('[data-public-intro]');
  const bubbles=[...intro.querySelectorAll('[data-public-line]')];
  const log=dialog.querySelector('[data-public-log]');
  const scroll=dialog.querySelector('[data-public-scroll]');
  const form=dialog.querySelector('[data-public-form]');
  const input=form.elements.question;
  const send=form.querySelector('button');
  const suggestions=dialog.querySelector('[data-public-suggestions]');
  const whatsapp=dialog.querySelector('[data-public-whatsapp]');
  const prefersCalm=matchMedia('(prefers-reduced-motion: reduce)');
  const clean=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  const link=(text,href)=>({text,href});
  const estimate=link('Estimer mon trajet','#estimateur-course');
  const reserve=link('Ouvrir myOVR','/espace-personnel');
  const human=link('Parler à l’équipe sur WhatsApp',whatsapp.getAttribute('href'));
  const how=link('Voir comment ça marche','/fonctionnement.html');
  const rules=[
    [/\b(annul|modifi|deplac).*(course|reservation|heure)|\b(retard|en retard|suivi|statut|profil du chauffeur)\b/, 'Si vous avez déjà une réservation, retrouvez son statut et les actions disponibles dans « Mes réservations ». Pour un changement urgent ou une question sur votre chauffeur, contactez l’équipe OVR.',reserve],
    [/\b(assur|sinistre|accident|degat)/,'Le trajet OVR est pris en charge du point A au point B. Si vous avez une question sur un incident ou un cas précis, l’équipe OVR pourra vous répondre.',human],
    [/\b(parking|garag|sans moi|sans passager|voiture uniquement|seulement ma voiture|uniquement ma voiture|recuperer ma voiture|recuperer mon vehicule|convoy)/,'Oui, OVR peut prendre en charge uniquement votre voiture. Sélectionnez ce service dans myOVR et indiquez qui remettra les clés au chauffeur.',reserve],
    [/\b(combien|tarif|prix|cout|coute|estim|calcul|devis)/,'Indiquez le départ et l’arrivée sur la carte de l’accueil. Vous verrez l’estimation avant de décider si vous souhaitez demander une course.',estimate],
    [/\b(zone|commune|secteur|couvert|distance|clermont|lyon|disponible a|desserv)/,'Le plus simple est de vérifier les adresses exactes sur le simulateur. Vous pouvez aussi consulter la zone présentée sur le site.',link('Consulter la zone OVR','/zone.html')],
    [/\b(reserv|command|minimum|combien de temps|deux heures|2 heures|2h|delai|dernier moment)/,'Estimez votre trajet sur la carte, puis connectez-vous à myOVR pour envoyer votre demande. Prévoyez au moins deux heures avant l’heure souhaitée. La course n’est confirmée qu’après validation d’OVR.',reserve],
    [/\b(taxi|vtc|mon vehicule|ma voiture|notre voiture|qui conduit|comment ca marche|fonctionne|restaurant|soir|rentr|ramen|raccompagn|apres avoir bu)/,'Un chauffeur vous rejoint, prend le volant de votre propre voiture et vous conduit à destination. Vous voyagez côté passager et vous gardez votre voiture à l’arrivée.',how],
    [/\b(vestiaire|stand|evenement|entreprise|mariage|seminaire|afterwork)/,'OVR peut organiser une présence sur certains événements, avec un stand ou un vestiaire de clés selon l’organisation prévue. Pour vérifier ce qui est proposé sur votre événement, contactez l’équipe.',link('Découvrir OVR pour les événements','/professionnels.html')],
    [/\b(compte|inscri|connexion|connecter|mot de passe|google|myovr)/,'Ouvrez myOVR pour vous connecter ou créer un compte. Vous pourrez ensuite demander une course et retrouver vos réservations.',reserve],
    [/\b(whatsapp|operateur|humain|telephone|contact|appeler|equipe)/,'Vous pouvez poser votre question directement à l’équipe OVR sur WhatsApp.',human],
    [/^(bonjour|bonsoir|salut|coucou)\s*!?$/,'Bonjour ! Vous pouvez m’écrire votre question sur le service, le tarif ou la réservation.',null]
  ];
  let timer=0, shown=false, dismissed=false, busy=false, latestTrigger=figure, previous='';
  const pendingIntros=[];
  const cancelIntro=()=>{for(const t of pendingIntros.splice(0))clearTimeout(t);intro.hidden=true;};
  const wave=()=>{
    if(prefersCalm.matches || dialog.open || figure.classList.contains('is-waving')) return;
    figure.classList.add('is-waving');
    setTimeout(()=>figure.classList.remove('is-waving'),1350);
  };
  const showWelcome=()=>{
    if(shown || dismissed || dialog.open) return;
    shown=true;
    bubbles.forEach((bubble,i)=>{
      const show=()=>{if(dismissed||dialog.open)return;intro.hidden=false;bubble.hidden=false;};
      if(prefersCalm.matches)show();else pendingIntros.push(setTimeout(show,i*470));
    });
  };
  function add(text,{mine=false,action=null}={}) {
    const row=document.createElement('div'), copy=document.createElement('p');
    row.className='ovr-public-help-message'+(mine?' is-mine':'');
    copy.textContent=text;row.append(copy);
    if(action){
      const a=document.createElement('a');a.textContent=action.text;a.setAttribute('href',action.href);
      if(action===human){a.target='_blank';a.rel='noopener noreferrer';}
      if(action.href.startsWith('#')) a.addEventListener('click',()=>dialog.close());
      row.append(a);
    }
    log.append(row);
    scroll.scrollTop=scroll.scrollHeight;
  }
  function open(event){
    if(dialog.open) return;
    latestTrigger=event.currentTarget;
    dismissed=true;cancelIntro();
    if(!log.childElementCount) add('Bonjour ! Je peux vous expliquer comment fonctionne OVR, comment estimer un trajet ou comment réserver.');
    if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
    // Keep the mobile keyboard closed until the visitor chooses to type.
    dialog.querySelector('[data-public-close]').focus({preventScroll:true});
  }
  unit.querySelectorAll('[data-public-open]').forEach(button=>button.addEventListener('click',open));
  figure.addEventListener('pointerenter',wave);
  unit.querySelector('[data-public-dismiss]').addEventListener('click',()=>{dismissed=true;cancelIntro();figure.focus({preventScroll:true});});
  dialog.querySelector('[data-public-close]').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>((latestTrigger.closest('[hidden]')?figure:latestTrigger)||figure).focus({preventScroll:true}));
  function ask(value){
    const text=String(value).trim().slice(0,400), question=clean(text);
    if(!question || busy) return;
    busy=true;input.value='';send.disabled=true;suggestions.hidden=true;
    add(text,{mine:true});
    const indicator=document.createElement('div');
    indicator.className='ovr-public-help-message ovr-public-help-thinking';indicator.setAttribute('aria-label','Le quokka prépare sa réponse');
    indicator.innerHTML='<span aria-hidden="true">●</span><span aria-hidden="true">●</span><span aria-hidden="true">●</span>';
    log.append(indicator);scroll.scrollTop=scroll.scrollHeight;
    timer=setTimeout(()=>{
      indicator.remove();
      const match=rules.find(([pattern])=>pattern.test(question));
      if(question===previous) add('J’ai peut-être mal compris. Vous pouvez reformuler votre question ou écrire à l’équipe OVR sur WhatsApp.',{action:human});
      else if(match) add(match[1],{action:match[2]});
      else add('Je ne suis pas sûr de pouvoir vous répondre. Vous pouvez écrire à l’équipe OVR sur WhatsApp.',{action:human});
      previous=question;busy=false;send.disabled=false;timer=0;
    },prefersCalm.matches?500:1250);
  }
  form.addEventListener('submit',event=>{event.preventDefault();ask(input.value);});
  suggestions.querySelectorAll('[data-public-suggest]').forEach(button=>button.addEventListener('click',()=>ask(button.dataset.publicSuggest)));
  const setDocked=visible=>dock.classList.toggle('is-docked',!visible);
  if('IntersectionObserver' in window){
    new IntersectionObserver(([entry])=>setDocked(entry.intersectionRatio>=.38),{threshold:[.38]}).observe(unit);
  }
  const visibleHeight=Math.min(innerHeight,unit.getBoundingClientRect().bottom)-Math.max(0,unit.getBoundingClientRect().top);
  setDocked(visibleHeight>=unit.clientHeight*.38);
  dock.classList.add('is-ready','is-entering');
  setTimeout(()=>{dock.classList.remove('is-entering');wave();showWelcome();},prefersCalm.matches?0:970);
  setTimeout(()=>{if(!dismissed && !document.hidden)wave();},12000);
  window.addEventListener('pagehide',event=>{if(!event.persisted){clearTimeout(timer);cancelIntro();}});
})();
