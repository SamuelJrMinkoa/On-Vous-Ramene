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
  const pickupLocationQuestion = /\b(?:me|nous) (?:recuper(?:e|er|ez|era)|chercher|prendre en charge|retrouver)\b.{0,60}\b(?:n importe ou|ou je suis|ou nous sommes|ou on est|bar|restaurant|domicile|chez|adresse|endroit|partout|lieu)\b|\b(?:ou|a quel endroit|a quelle adresse)\b.{0,50}\b(?:me|nous) (?:recuper(?:e|er|ez|era)|chercher|prendre en charge|retrouver)\b|\b(?:venez|venez vous|peut venir|pouvez venir|chauffeur vient)\b.{0,25}\b(?:me|nous) (?:chercher|recuperer|retrouver)\b|\b(?:recuper(?:e|er|ez|era)|chercher|prise en charge)\b.{0,20}\b(?:n importe ou|au bar|au restaurant|a domicile|chez un ami)\b/;
  const pickupLocationAnswer = 'OVR peut venir vous chercher à l’adresse de votre choix (bar, restaurant, chez un ami ou à domicile), à condition que le départ et l’arrivée soient situés en Auvergne-Rhône-Alpes et que le trajet estimé dure moins de 50 minutes. Vérifiez votre trajet sur la carte myOVR.';
  const contactPhone = '06 38 02 18 38';
  const contactEmail = 'contact@onvousramene.fr';
  const contactWhatsApp = 'https://wa.me/message/AFZCT7KP6PD4C1';
  function contactChannel(plain) {
    if (/\b(?:numero(?: de telephone)?|telephone|coordonnees|contact|(?:adresse )?(?:e ?mail|mail|courriel)) (?:du|de|de mon|de ma|de votre|de notre|d un|d une|mon|ma|le) (?:chauf{1,2}eurs?|chauf{1,2}euses?|voituriers?|voiturieres?)\b|\b(?:chauf{1,2}eurs?|chauf{1,2}euses?|voituriers?|voiturieres?)\b.{0,18}\b(?:son|sa) (?:numero|telephone|mail|email)\b|\b(?:contacter|appeler|joindre) (?:mon|ma|le|la) (?:chauffeur|chauffeuse|voiturier|voituriere)\b/.test(plain)) return null;
    if (/\b(?:changer|modifier|mettre a jour|verifier|confirmer)\b.{0,30}\b(?:mon|ma|mes) (?:numero|telephone|adresse|email|mail|coordonnees)\b|\b(?:mon numero de telephone|mon telephone|mon email|mon e mail|mon mail|mon adresse e mail|mon adresse email)\b/.test(plain)) return null;
    if (/\b(?:numero (?:de telephone|pour (?:vous |les |le )?(?:contacter|appeler|joindre))|quel(?: est (?:le|votre))? numero|votre numero|telephone|telephoner)\b/.test(plain) && !/\bnumero (?:de|d) (?:reservation|commande|course)\b/.test(plain)) return 'phone';
    if (/\b(?:adresse (?:e ?mail|mail|courriel)|quel(?:le)? (?:est )?(?:votre|l )?(?:e ?mail|mail|courriel)|(?:e ?mail|mail|courriel) (?:de contact|contact|d ovr)|(?:votre|un) (?:e ?mail|mail|courriel))\b/.test(plain) || /^(?:e ?mail|mail|courriel)$/.test(plain)) return 'email';
    if (/^(?:sur )?(?:whats?\s?app|whatsap|watsapp)$/.test(plain)|| /\b(?:contacter|ecrire|joindre|envoyer)\b.{0,35}\b(?:whats?\s?app|whatsap|watsapp)\b/.test(plain)) return 'whatsapp';
    if (/\b(?:comment|ou|pour)\b.{0,35}\b(?:contacter|joindre|appeler|ecrire a|parler a|prendre contact)\b.{0,25}\b(?:ovr|on vous ramene|l equipe|votre equipe|vous|les|le service client)\b|\b(?:coordonnees|contact|service client) (?:d |de )?(?:ovr|on vous ramene)\b/.test(plain)) return 'general';
    return null;
  }
  const contactAnswers = {
    phone: 'Vous pouvez contacter l’équipe OVR au ' + contactPhone + '.',
    email: 'Vous pouvez écrire à l’équipe OVR à l’adresse ' + contactEmail + '.',
    whatsapp: 'Retrouvez l’équipe OVR sur WhatsApp : ' + contactWhatsApp + '.',
    general: 'Vous pouvez contacter l’équipe OVR par téléphone au ' + contactPhone + ', par e-mail à ' + contactEmail + ' ou sur WhatsApp : ' + contactWhatsApp + '.'
  };
  const accountRequiredQuestion = /\b(?:reserv\w*|command\w*|demander|prendre)\b.{0,65}\b(?:sans (?:passer par |avoir |creer |ouvrir |utiliser |un |de |mon |compte |espace ){0,5}(?:my\s?ovr|compte|connexion|inscription)|(?:par|sur|via|en|au|avec) (?:un |une |l |le |la |mon |ma |votre |appel |appelant |appeler ){0,4}(?:sms|whats?\s?app|whatsap|watsapp|e ?mail|mail|courriel|telephone|appel)|en appelant(?: ovr)?)\b|\b(?:sans (?:un |de |avoir |creer |ouvrir ){0,4}(?:my\s?ovr|compte|connexion|inscription)|(?:sms|whats?\s?app|whatsap|watsapp|e ?mail|mail|courriel|telephone|appel))\b.{0,45}\b(?:reserv\w*|command\w*)\b/;
  const accountRequiredAnswer = 'Non, vous ne pouvez pas réserver sans passer par l’espace myOVR.';
  const whatsappPurposeQuestion = /^(?=.*\b(?:whats?\s?app|whatsap|watsapp|e ?mail|mail|courriel)\b)(?=.*\b(?:a quoi|sert|servent|utilite|usage|fonction|role|pourquoi|pour quoi|quoi faire|informations?|litiges?|reclamations?|suivi|plainte)\b).+$/;
  const whatsappPurposeAnswer = 'WhatsApp et l’e-mail servent à vos demandes d’informations, au suivi d’une course existante, aux informations supplémentaires sur votre chauffeur et aux problèmes ou litiges rencontrés lors d’une course. Les réservations se font uniquement dans myOVR.';
  const whatsappOperatorQuestion = /^(?=.*\b(?:whats?\s?app|whatsap|watsapp)\b)(?=.*\b(?:qui|robot|automatique|automatise|humain|personne|quelqu un|operateur|conseiller|repond|repondre|repondez|disponib\w*|dispo|quand|jours?|horaires?|heures?|ouvert|joignable)\b).+$/;
  const whatsappFollowupQuestion = /^(?:et )?(?:quand (?:dispo|disponible|joignable|ouvert)|quels? (?:jours?|horaires?)|(?:dispo|disponible|joignable) quand|a quelle heure|7 jours sur 7|tous les jours)$/;
  const whatsappOperatorAnswer = 'Vous échangez avec un opérateur de l’équipe OVR, disponible 7 jours sur 7.';
  const coverageAreaQuestion = /^(?!.*\b(?:as{1,2}ur\w*|sinistres?)\b)(?=.*\b(?:couvert(?:e|es|s)?|couverture)\b)(?=.*\b(?:zones?|communes?|secteurs?|regions?|villes?|clermont|lyon|departements?|alentours?|distance|adresses?)\b).+$/;
  const driverRecoveryQuestion = /\b(?:chauf{1,2}eurs?|chauf{1,2}euses?|voitu(?:ri|r)ers?|voiturieres?)\b(?: (?:il|elle|va|vont|fait|pour|son|apres|la|ma|votre|course|trajet|comment|de|du|un|une|d|l|estre)){0,8} (?:rentr(?:e|er|era|ent)|repar(?:t|tir|tira|tent)|retour|se fait recuperer|se fait ramener|est recupere|est ramene|navet{1,2}es?)\b|\b(?:rentr(?:e|er|era|ent)|repar(?:t|tir|tira|tent)|retour|recuper(?:e|er|era|ent)|ramener|navet{1,2}es?)\b(?: (?:t|il|elle|le|la|les|du|de|d|l|mon|ma|mes|son|sa|ses|votre|notre|un|une|pour)){0,6} (?:chauf{1,2}eurs?|chauf{1,2}euses?|voitu(?:ri|r)ers?|voiturieres?)\b|\bqui (?:le|la) recuper(?:e|era|ent)\b|\b(?:navet{1,2}es?)\b.{0,25}\bapres (?:la|ma|une|notre|votre) course\b|^(?:la )?navet{1,2}es?$/;
  const driverRecoveryAnswer = 'À la fin de votre course, une navette de l’entreprise On Vous Ramène vient récupérer votre chauffeur. Vous n’avez rien à organiser.';
  const safetyQuestion = /\bprotocole(?:s)?\b.{0,30}\b(?:securite|surete|chauffeur|course|ovr|trajet)\b|\b(?:securite|surete|chauffeur|course|ovr|trajet)\b.{0,40}\bprotocole(?:s)?\b|^(?:protocole(?: de securite)?|securite|surete)$|^(?!.*\b(?:compte|connexion|identifiant|mot de passe|paiement|carte bancaire|session|donnees personnelles)\b)(?=.*\b(?:securite|surete|securis\w*|rassur\w*|confiance)\b)(?=.*\b(?:ovr|chauffeurs?|voituriers?|course|trajet|conduite|passagers?|clients?|voiture|transport)\b).+$/;
  const safetyAnswer = 'OVR a mis en place un protocole de sécurité que ses chauffeurs doivent respecter afin d’encadrer votre prise en charge et votre trajet. La sécurité routière et celle des passagers sont une priorité pour On Vous Ramène.';
  const partnerQuestion = /\b(?:partenair\w*|partenariat\w*|collaborations?|collaborer|collabore|collaborez|collabore(?:nt|s)?)\b/;
  const partnerAnswer = 'Oui, On Vous Ramène a déjà développé des partenariats et des collaborations à Clermont-Ferrand avec des acteurs locaux.';
  const missingPickupQuestion = /\b(?:chauffeurs?|chauffeuses?|voituriers?|voiturieres?)\b.{0,45}\b(?:ne (?:me |nous |vous )?trouve(?:nt)? pas|(?:me |nous |vous )trouve(?:nt)? pas|n arrive pas a (?:me |nous |vous )?trouver|(?:me |nous )?localise(?:nt)? pas|ne sait pas ou (?:je suis|nous sommes))\b|\b(?:je|nous) (?:ne )?(?:trouve|trouvons|vois|voyons) pas (?:mon|ma|le|la|notre) (?:chauffeur|voiturier|chauffeuse)\b|\b(?:point|lieu|adresse) (?:de |du )?(?:rendez vous|prise en charge)\b.{0,25}\b(?:different|autre|changer|introuvable)\b/;
  const missingPickupAnswer = 'Pas d’inquiétude ! Si votre chauffeur ne vous trouve pas au point de rendez-vous, il vous contactera directement. Vous pourrez convenir ensemble d’un autre lieu de prise en charge à proximité, accessible et sécurisé.';
  const businessQuestion = /\b(?:contacter|joindre|ecrire a|parler a)\b.{0,80}\b(?:en tant que|comme|pour un|pour une)\b.{0,15}\b(?:professionnel|professionnelle|entreprise|etablissement)\b|\b(?:organiser|preparer|demander|planifier)\b.{0,35}\b(?:evenement|seminaire|afterwork|mariage|prestation)\b|\b(?:ovr club)\b.{0,30}\b(?:compte|contact|evenement|professionnel|prestation|devis)\b|\b(?:compte|contact|evenement|professionnel|prestation|devis)\b.{0,30}\bovr club\b|\b(?:je suis|nous sommes|en tant que|pour mon|pour notre|je represente)\b.{0,30}\b(?:entreprise|professionnel|professionnelle|etablissement|organisation|bar|restaurant|hotel|cse)\b|\b(?:travailler|collaborer|partenariat|collaboration|proposer vos services|faire appel)\b.{0,35}\b(?:ovr|on vous ramene|entreprise|professionnel|etablissement)\b|\b(?:offres?|solutions?|services?) (?:pour |aux |des? )?(?:les |l )?(?:entreprises?|professionnels?|etablissements?|cse)\b/;
  const businessAnswer = 'Vous êtes une entreprise ou un établissement ? OVR propose des solutions de raccompagnement pour vos événements, vos clients et vos collaborateurs. Vous pouvez nous contacter directement (06 38 02 18 38 ou contact@onvousramene.fr), remplir le formulaire de demande de devis pour décrire vos besoins, ou simuler votre événement dans la rubrique Professionnels de notre site. OVR Club est l’espace dédié aux professionnels : créez votre compte OVR Club, renseignez votre entreprise et, après validation, ouvrez « Demander une prestation ». Indiquez la date, le lieu et vos besoins pour obtenir une estimation et transmettre votre demande. L’équipe OVR confirme ensuite votre devis avant tout engagement. Pour nous joindre depuis votre compte, ouvrez « Assistance et contact ».';
  const paymentQuestion = /^(?!.*\b(?:rembours\w*|annul\w*|factures?|recu|justificatif|combien|montant|prix|tarif)\b)(?=.*\b(?:paiements?|pay(?:er|e|ez|ement)|regl(?:er|e|ez|ement)|especes|liquide|cash|stripe|cb|carte (?:bancaire|bleue|de credit)|visa|mastercard|payer sur place|paiement sur place)\b).+$/;
  const paymentAnswer = 'Dans myOVR, vous pouvez choisir le paiement sécurisé par carte bancaire en ligne ou le paiement en espèces auprès de votre voiturier au moment de la prise en charge. La demande est transmise après confirmation du paiement en ligne ou, en espèces, dès sa validation. Le formulaire ne propose pas de paiement par carte sur place ni par WhatsApp. Votre réservation n’est confirmée qu’après attribution d’un voiturier et validation par OVR.';
  const rules=[
    [accountRequiredQuestion,accountRequiredAnswer,reserve,'signin-required'],
    [coverageAreaQuestion,'Le plus simple est de vérifier les adresses exactes sur le simulateur. Vous pouvez aussi consulter la zone présentée sur le site.',link('Consulter la zone OVR','/zone.html'),'zone'],
    [/\b(annul|modifi|deplac).*(course|reservation|heure)|\b(retard|en retard|suivi|statut|profil du chauffeur)\b/, 'Si vous avez déjà une réservation, retrouvez son statut et les actions disponibles dans « Mes réservations ». Pour un changement urgent ou une question sur votre chauffeur, contactez l’équipe OVR.',reserve,'booking-status'],
    [/\b(?:as{1,2}ur(?:[ae]nces?|e|ee|es|ees|er)|as{1,2}urr?ance|couvert(?:e|es|s)?|couverture|sinistres?)\b/,'Les courses sont couvertes par la RC professionnelle OVR du point A au point B.',null,'insurance'],
    [/\b(?:accident|degat)/,'Le trajet OVR est pris en charge du point A au point B. Si vous avez une question sur un incident ou un cas précis, l’équipe OVR pourra vous répondre.',human,'vehicle-incident'],
    [missingPickupQuestion,missingPickupAnswer,null,'pickup-rendezvous'],
    [paymentQuestion,paymentAnswer,reserve,'payment'],
    [businessQuestion,businessAnswer,link('Découvrir OVR pour les professionnels','/professionnels.html'),'business-partnership'],
    [safetyQuestion,safetyAnswer,null,'safety-protocol'],
    [partnerQuestion,partnerAnswer,null,'local-partnerships'],
    [driverRecoveryQuestion,driverRecoveryAnswer,null,'driver-recovery'],
    [whatsappOperatorQuestion,whatsappOperatorAnswer,null,'whatsapp-operator'],
    [whatsappPurposeQuestion,whatsappPurposeAnswer,human,'whatsapp-purpose'],
    [{test:question=>contactChannel(question)==='phone'},contactAnswers.phone,link('Appeler OVR','tel:+33638021838'),'ovr-contact'],
    [{test:question=>contactChannel(question)==='email'},contactAnswers.email,link('Écrire à OVR','mailto:'+contactEmail),'ovr-contact'],
    [{test:question=>contactChannel(question)==='whatsapp'},contactAnswers.whatsapp,human,'ovr-contact'],
    [{test:question=>contactChannel(question)==='general'},contactAnswers.general,human,'ovr-contact'],
    [{test:question=>pickupLocationQuestion.test(question)&&!(/\b(?:sans moi|sans passager|voiture uniquement|ma voiture seule|recuperer ma voiture)\b/.test(question))},pickupLocationAnswer,null,'pickup-location'],
    [/\b(parking|garag|sans moi|sans passager|voiture uniquement|seulement ma voiture|uniquement ma voiture|recuperer ma voiture|recuperer mon vehicule|convoy)/,'Oui, OVR peut prendre en charge uniquement votre voiture. Sélectionnez ce service dans myOVR et indiquez qui remettra les clés au chauffeur.',reserve,'service'],
    [/\b(combien|tarif|prix|cout|coute|estim|calcul|devis)/,'Indiquez le départ et l’arrivée sur la carte de l’accueil. Vous verrez l’estimation avant de décider si vous souhaitez demander une course.',estimate,'price'],
    [/\b(zone|commune|secteur|couvert|distance|clermont|lyon|disponible a|desserv)/,'Le plus simple est de vérifier les adresses exactes sur le simulateur. Vous pouvez aussi consulter la zone présentée sur le site.',link('Consulter la zone OVR','/zone.html'),'zone'],
    [/\b(reserv|command|minimum|combien de temps|deux heures|2 heures|2h|delai|dernier moment)/,'Estimez votre trajet sur la carte, puis connectez-vous à myOVR. Choisissez le service et l’horaire, au moins deux heures à l’avance, puis choisissez votre mode de paiement : carte bancaire en ligne ou espèces à la prise en charge. En espèces, validez votre demande sans paiement préalable ; par carte, elle sera transmise à OVR après confirmation du paiement en ligne. Votre réservation n’est confirmée qu’après attribution d’un voiturier et validation par OVR.',reserve,'booking'],
    [/\b(taxi|vtc|mon vehicule|ma voiture|notre voiture|qui conduit|comment ca marche|fonctionne|restaurant|soir|rentr|ramen|raccompagn|apres avoir bu)/,'Un chauffeur vous rejoint, prend le volant de votre propre voiture et vous conduit à destination. Vous voyagez côté passager et vous gardez votre voiture à l’arrivée.',how,'service'],
    [/\b(vestiaire|stand|evenement|entreprise|mariage|seminaire|afterwork)/,'OVR peut organiser une présence sur certains événements, avec un stand ou un vestiaire de clés selon l’organisation prévue. Pour vérifier ce qui est proposé sur votre événement, contactez l’équipe.',link('Découvrir OVR pour les événements','/professionnels.html'),'events'],
    [/\b(compte|inscri|connexion|connecter|mot de passe|google|myovr)/,'Ouvrez myOVR pour vous connecter ou créer un compte. Vous pourrez ensuite demander une course et retrouver vos réservations.',reserve,'profile'],
    [/\b(whatsapp|operateur|humain|telephone|contact|appeler|equipe)/,'Vous pouvez poser votre question directement à l’équipe OVR sur WhatsApp.',human,'assistance'],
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
      if(question===previous) {
        add('J’ai peut-être mal compris. Vous pouvez reformuler votre question ou écrire à l’équipe OVR sur WhatsApp.',{action:human});
        window.OVR_QUOKKA_ANALYTICS?.record('unknown',text,false);
      } else if(whatsappOperatorQuestion.test(previous) && whatsappFollowupQuestion.test(question)) {
        add(whatsappOperatorAnswer);
        window.OVR_QUOKKA_ANALYTICS?.record('whatsapp-operator',null,true);
      } else if(match) {
        add(match[3] === 'booking' ? match[1].replace('deux heures',window.OVRBookingLeadTime?.words() ?? 'deux heures') : match[1],{action:match[2]});
        if(match[3]) window.OVR_QUOKKA_ANALYTICS?.record(match[3],null,true);
      } else {
        add('Je ne suis pas sûr de pouvoir vous répondre. Vous pouvez écrire à l’équipe OVR sur WhatsApp.',{action:human});
        if (!/^merci(?: beaucoup)?$/.test(question)) window.OVR_QUOKKA_ANALYTICS?.record('unknown',text,false);
      }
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
