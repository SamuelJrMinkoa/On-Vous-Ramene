(() => {
  'use strict';
  const widget = document.querySelector('[data-quokka-help]');
  if (!widget) return;
  const launch = widget.querySelector('.myovr-quokka-launch');
  const dialog = widget.querySelector('dialog');
  const form = widget.querySelector('form');
  const input = form.elements.question;
  const send = form.querySelector('button[type=submit]');
  let responseTimer = null, thinking = null;
  const log = widget.querySelector('.myovr-quokka-log');
  const choices = widget.querySelector('.myovr-quokka-suggestions');
  const scroll = widget.querySelector('.myovr-quokka-scroll');
  const closing = widget.querySelector('[data-quokka-close]');
  const intro = widget.querySelector('[data-quokka-intro]');
  const welcomeLines = [...widget.querySelectorAll('[data-quokka-line]')];
  let timers = [], greeting = 'Bonjour !';
  function reduceIntro(){
    timers.forEach(clearTimeout);
    timers = [];
    intro.hidden = true;
  }
  function showIntro() {
    if (!allowed) return;
    welcomeLines.forEach((line,i) => {line.hidden = i !== 0;});
    intro.hidden = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    welcomeLines.slice(1).forEach((line,i) => {
      if(reduced) line.hidden = false;
      else timers.push(setTimeout(() => {line.hidden = false;}, 700 + i * 850));
    });
  }
  intro.querySelector('[data-quokka-intro-close]').addEventListener('click', () => {
    reduceIntro();
    launch.focus({preventScroll:true});
  });
  const faq = [
    ['réserver','Comment réserver ?', ['reserver','reservation','commander','demande','faire venir','comment faire'],
      'Sur l’accueil myOVR, choisissez votre départ et votre arrivée pour obtenir une estimation. Touchez ensuite « Commander la course », choisissez le service et l’horaire, au moins deux heures à l’avance, puis choisissez votre mode de paiement : carte bancaire en ligne ou espèces à la prise en charge. En espèces, validez votre demande sans paiement préalable ; par carte, elle sera transmise à OVR après confirmation du paiement en ligne. Votre réservation n’est confirmée qu’après attribution d’un voiturier et validation par OVR.', 'Faire une estimation', 'overview'],
    ['tarif','Combien coûte une course ?', ['tarif','prix','cout','coute','combien','estimation','devis','montant'],
      'Le montant estimé s’affiche après avoir saisi vos deux adresses sur l’accueil. Vous pouvez voir le tarif avant d’envoyer votre demande.', 'Estimer mon trajet','overview'],
    ['suivi','Où en est ma réservation ?', ['statut','suivi','ou en est','en cours','confirmee','confirme','refusee','chauffeur arrive','ou est mon','retard','acceptee','attente'],
      'Le dernier statut de votre demande est dans « Mes réservations ». Une fois la course confirmée et un chauffeur attribué, le bloc « Votre chauffeur » peut afficher son prénom et sa photo. Si le départ approche et que vous avez un doute, contactez un opérateur OVR sur WhatsApp.', 'Voir mes réservations','bookings'],
    ['paiement','Comment régler ma course ?', ['paiement','payer','regler','especes','liquide','stripe','carte bancaire','cb','carte bleue','carte de credit','en ligne'],
      'Dans myOVR, vous pouvez choisir le paiement sécurisé par carte bancaire en ligne ou le paiement en espèces auprès de votre voiturier au moment de la prise en charge. La demande est transmise après confirmation du paiement en ligne ou, en espèces, dès sa validation. Le formulaire ne propose pas de paiement par carte sur place ni par WhatsApp. Votre réservation n’est confirmée qu’après attribution d’un voiturier et validation par OVR.', 'Voir mes réservations','bookings'],
    ['annulation','Comment annuler ?', ['annuler ma reservation','annuler une reservation','annuler ma course','annuler','annulation','annulee','modifier ma reservation','modifier ma course','changer mon horaire','decaler','reporter','remboursement','rembourser'],
      'Ouvrez la course dans « Mes réservations ». Si l’annulation est disponible, son bouton apparaît dans le détail. Pour un changement d’horaire ou si vous n’y trouvez pas l’action recherchée, contactez OVR sur WhatsApp avec votre numéro de réservation.', 'Voir mes réservations','bookings'],
    ['délai','Combien de temps à l’avance ?', ['combien de temps','avance','derniere minute','maintenant','ce soir','delai','minimum','disponibilite','heures avant'],
      'La réservation myOVR doit être faite au moins deux heures avant l’heure de prise en charge souhaitée. La course reste soumise à confirmation.', 'Préparer un trajet','overview'],
    ['service','Est-ce ma voiture qui est conduite ?', ['comment ca marche','c est quoi','ma voiture','mon vehicule','mon auto','passager','seule','sans moi','deplacer','raccompagn','cles','voiturier conduit'],
      'Avec « Moi et ma voiture », un chauffeur vous ramène au volant de votre voiture pendant que vous êtes passager. Si vous choisissez « Ma voiture uniquement », précisez où récupérer les clés et qui les remettra au chauffeur.', 'Voir les services OVR','overview'],
    ['zone','Intervenez-vous à mon adresse ?', ['zone','ville','clermont','alentours','a mon adresse','secteur','desserv','hors zone','adresse de depart'],
      'Saisissez les adresses de départ et d’arrivée dans l’estimation myOVR. C’est le moyen de vérifier si ce trajet peut faire l’objet d’une demande.', 'Vérifier mon trajet','overview'],
    ['facture','Où retrouver ma facture ?', ['facture','recu','justificatif','facturation'],
      'Retrouvez vos documents disponibles dans « Mes factures ». Si le document attendu ne s’affiche pas, contactez l’équipe OVR avec la référence de la course.', 'Mes factures','invoices'],
    ['préférences','Comment gérer mes adresses et mes voitures ?', ['adresse favorite','mes adresses','favoris','ajouter un vehicule','ajouter une voiture','mes voitures','preferences','favori'],
      'Dans « Mes préférences », vous pouvez gérer vos adresses favorites, vos voitures, et vos choix de voiturier et de service. Ces informations peuvent être reprises lors de votre prochaine réservation.', 'Mes préférences','preferences'],
    ['profil','Comment changer mes coordonnées ?', ['mot de passe','profil','coordonnees','telephone','photo','adresse e-mail','adresse email','google','deconnect','securite','session'],
      'Ouvrez « Mon profil » pour retrouver vos informations et changer votre mot de passe. « Connexion et sécurité » sert à gérer vos identifiants ; « Sessions » affiche les connexions à votre compte.', 'Mon profil','profile'],
    ['notifications','Comment changer mes notifications ?', ['notification','notifications','communication','push','sms','courriel','e mail','email de reservation'],
      'Ouvrez « Notifications » pour régler les e-mails facultatifs. Le suivi « En cours d’étude » peut être coupé ; les confirmations et messages de sécurité restent envoyés. Les SMS et le push ne sont pas disponibles.', 'Mes notifications','notifications'],
    ['entreprise','J’ai reçu une invitation de mon entreprise', ['entreprise','invitation','evenement','code entreprise','service entreprise'],
      'Retrouvez les invitations et les courses associées dans « Mes réservations », sous « Mes événements d’entreprise ». Suivez les étapes de l’invitation avant de demander votre trajet.', 'Mes réservations','bookings'],
    ['assistance','Comment contacter OVR ?', ['humain','assistance','aide','contact','equipe','urgent','probleme','reclamation','perdu','objet','accident'],
      'Je peux vous mettre en contact avec l’équipe OVR sur WhatsApp. Si votre question porte sur une course, précisez sa référence, sans envoyer de mot de passe ni de données bancaires.', 'Aide et assistance','support'],
  ];
  const clean = text => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
  const normalizedFaq=faq.map(item=>({item, keys:item[2].map(clean)}));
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
  const chauffeurProfile = [
    'chauffeur-profile', '', [],
    'Oui. Une fois votre réservation confirmée et votre chauffeur attribué, vous recevez son prénom et sa photo dans l’e-mail de confirmation. Vous les retrouvez aussi dans « Mes réservations », sous « Votre chauffeur ».',
    'Voir mes réservations', 'bookings',
  ];
  function asksAboutChauffeurProfile(plain) {
    return /\b(?:profil|photo|prenom|nom|identite) (?:du |de |d |l |la |le |mon |ma |mes |notre |votre |ce |cette |son |sa ){0,4}(?:chauffeurs?|voituriers?|voiturieres?|chauffeuses?)\b/.test(plain)
      || /\b(?:chauffeur|voiturier|voituriere|chauffeuse) (?:qui est |quel est |quelle est |ou est |voir |afficher )?(?:son |sa |le |la )(?:profil|photo|prenom|nom|identite)\b/.test(plain)
      || /\b(?:qui va me conduire|qui va me ramener|qui va me raccompagner|qui est (?:mon|le) (?:chauffeur|voiturier))\b/.test(plain);
  }

  const changeChauffeur = [
    'change-chauffeur', '', [],
    'Si vous ne souhaitez pas être pris en charge par le chauffeur attribué, contactez un opérateur OVR sur WhatsApp avec votre référence de réservation. Si vous ne vous sentez pas en sécurité, ne montez pas dans le véhicule. L’équipe vérifiera si un autre chauffeur peut prendre la course.',
    null, null,
  ];
  const lateChauffeur = [
    'late-chauffeur', '', [],
    'Si votre chauffeur n’est pas arrivé à l’heure prévue, vérifiez d’abord le statut de la course dans « Mes réservations ». Contactez ensuite OVR sur WhatsApp avec votre référence pour que l’équipe puisse vérifier la situation.',
    'Voir mes réservations', 'bookings',
  ];
  const paymentQuestion = /^(?!.*\b(?:rembours\w*|annul\w*|factures?|recu|justificatif|combien|montant|prix|tarif)\b)(?=.*\b(?:paiements?|pay(?:er|e|ez|ement)|regl(?:er|e|ez|ement)|especes|liquide|cash|stripe|cb|carte (?:bancaire|bleue|de credit)|visa|mastercard|payer sur place|paiement sur place)\b).+$/;
  const naturalRoutes = [
    [/\b(?:refuser|changer|remplacer|un autre|une autre|pas avec ce|pas avec cette)\b.{0,30}\b(?:chauffeur|chauffeuse|voiturier|voituriere)\b|\b(?:chauffeur|chauffeuse|voiturier|voituriere)\b.{0,35}\b(?:me fait peur|pas confiance|pas a l aise|pas en securite)\b/, changeChauffeur],
    [/\b(?:chauffeur|chauffeuse|voiturier|voituriere)\b.{0,25}\b(?:en retard|pas arrive|pas venue|n est pas la|est pas la|je l attends)\b|\b(?:j attends toujours|je ne vois pas)\b.{0,20}\b(?:chauffeur|voiturier)\b/, lateChauffeur],
    [/\b(?:changer|modifier|decaler|reporter)\b.{0,20}\b(?:heure|horaire|creneau|date|depart|prise en charge)\b|\b(?:annuler|annulation)\b.{0,24}\b(?:course|trajet|reservation|commande)\b/, 'annulation'],
    [/\b(?:payer|regler|paiement)\b.{0,24}\b(?:carte|especes|liquide|sur place|en ligne|avant la course)\b|\b(?:vous prenez|vous acceptez)\b.{0,18}\b(?:cb|les especes|la carte|le liquide)\b/, 'paiement'],
    [/\b(?:combien de temps|dans combien de temps|combien d heures)\b.{0,28}\b(?:avant|reserver|commander|prevenir)\b|\b(?:pour tout de suite|pour maintenant|a la derniere minute)\b/, 'délai'],
    [/\b(?:prix|combien ca coute|combien coute|a combien revient|combien je vais payer|avoir un devis|connaitre le tarif)\b/, 'tarif'],
    [/\b(?:sans moi|sans passager|juste ma voiture|ma voiture seule|recuperer mes cles|rouler a ma place|rentrer avec ma voiture)\b/, 'service'],
    [/\b(?:vous intervenez|vous venez|vous desservez|vous couvrez|vous travaillez ou|jusqu ou allez vous)\b/, 'zone'],
    [/\b(?:ou en est|vous avez confirme|est ce confirme|est elle confirmee|toujours pas de confirmation|j ai pas recu de confirmation)\b/, 'suivi'],
    [/\b(?:comment (?:je )?(?:reserver|reserve|commander|commande)|comment (?:est ce que je )?fais pour (?:reserver|commander)|je veux (?:reserver|commander)|prendre une course)\b/, 'réserver'],
  ];
  const safetyQuestion = /\bprotocole(?:s)?\b.{0,30}\b(?:securite|surete|chauffeur|course|ovr|trajet)\b|\b(?:securite|surete|chauffeur|course|ovr|trajet)\b.{0,40}\bprotocole(?:s)?\b|^(?:protocole(?: de securite)?|securite|surete)$|^(?!.*\b(?:compte|connexion|identifiant|mot de passe|paiement|carte bancaire|session|donnees personnelles)\b)(?=.*\b(?:securite|surete|securis\w*|rassur\w*|confiance)\b)(?=.*\b(?:ovr|chauffeurs?|voituriers?|course|trajet|conduite|passagers?|clients?|voiture|transport)\b).+$/;
  const safetyAnswer = 'OVR a mis en place un protocole de sécurité que ses chauffeurs doivent respecter afin d’encadrer votre prise en charge et votre trajet. La sécurité routière et celle des passagers sont une priorité pour On Vous Ramène.';
  const partnerQuestion = /\b(?:partenair\w*|partenariat\w*|collaborations?|collaborer|collabore|collaborez|collabore(?:nt|s)?)\b/;
  const partnerAnswer = 'Oui, On Vous Ramène a déjà développé des partenariats et des collaborations à Clermont-Ferrand avec des acteurs locaux.';
  const missingPickupQuestion = /\b(?:chauffeurs?|chauffeuses?|voituriers?|voiturieres?)\b.{0,45}\b(?:ne (?:me |nous |vous )?trouve(?:nt)? pas|(?:me |nous |vous )trouve(?:nt)? pas|n arrive pas a (?:me |nous |vous )?trouver|(?:me |nous )?localise(?:nt)? pas|ne sait pas ou (?:je suis|nous sommes))\b|\b(?:je|nous) (?:ne )?(?:trouve|trouvons|vois|voyons) pas (?:mon|ma|le|la|notre) (?:chauffeur|voiturier|chauffeuse)\b|\b(?:point|lieu|adresse) (?:de |du )?(?:rendez vous|prise en charge)\b.{0,25}\b(?:different|autre|changer|introuvable)\b/;
  const missingPickupAnswer = 'Pas d’inquiétude ! Si votre chauffeur ne vous trouve pas au point de rendez-vous, il vous contactera directement. Vous pourrez convenir ensemble d’un autre lieu de prise en charge à proximité, accessible et sécurisé.';
  const businessQuestion = /\b(?:contacter|joindre|ecrire a|parler a)\b.{0,80}\b(?:en tant que|comme|pour un|pour une)\b.{0,15}\b(?:professionnel|professionnelle|entreprise|etablissement)\b|\b(?:organiser|preparer|demander|planifier)\b.{0,35}\b(?:evenement|seminaire|afterwork|mariage|prestation)\b|\b(?:ovr club)\b.{0,30}\b(?:compte|contact|evenement|professionnel|prestation|devis)\b|\b(?:compte|contact|evenement|professionnel|prestation|devis)\b.{0,30}\bovr club\b|\b(?:je suis|nous sommes|en tant que|pour mon|pour notre|je represente)\b.{0,30}\b(?:entreprise|professionnel|professionnelle|etablissement|organisation|bar|restaurant|hotel|cse)\b|\b(?:travailler|collaborer|partenariat|collaboration|proposer vos services|faire appel)\b.{0,35}\b(?:ovr|on vous ramene|entreprise|professionnel|etablissement)\b|\b(?:offres?|solutions?|services?) (?:pour |aux |des? )?(?:les |l )?(?:entreprises?|professionnels?|etablissements?|cse)\b/;
  const businessAnswer = 'Vous êtes une entreprise ou un établissement ? OVR propose des solutions de raccompagnement pour vos événements, vos clients et vos collaborateurs. Vous pouvez nous contacter directement (06 38 02 18 38 ou contact@onvousramene.fr), remplir le formulaire de demande de devis pour décrire vos besoins, ou simuler votre événement dans la rubrique Professionnels de notre site. OVR Club est l’espace dédié aux professionnels : créez votre compte OVR Club, renseignez votre entreprise et, après validation, ouvrez « Demander une prestation ». Indiquez la date, le lieu et vos besoins pour obtenir une estimation et transmettre votre demande. L’équipe OVR confirme ensuite votre devis avant tout engagement. Pour nous joindre depuis votre compte, ouvrez « Assistance et contact ».';
  const customerSituations = [
    [/\b(?:pas (?:le meme |la meme )?(?:chauffeur|voiturier)|ne correspond pas)\b.{0,35}\b(?:photo|portrait)\b|\b(?:photo|portrait)\b.{0,25}\b(?:ne correspond pas|different|differente)\b|\b(?:pas celui|pas celle|pas la personne) (?:de |sur )?(?:la )?(?:photo|portrait)\b/, 'identity-check',
      'Si la personne qui se présente ne correspond pas à la photo de votre chauffeur, ne lui remettez pas vos clés. Écrivez-nous sur WhatsApp avec votre référence de réservation pour que l’équipe OVR puisse vérifier son identité.', 'Voir mes réservations','bookings',true],
    [/\b(?:aucun|pas de) (?:chauffeur|voiturier)\b.{0,25}\b(?:disponible|libre|accepte|trouve)\b|\b(?:personne|aucun chauffeur) (?:ne )?(?:prend|accepte)\b.{0,20}\b(?:course|reservation)\b/, 'no-driver',
      'Une demande n’est pas une course confirmée. Vérifiez son statut dans « Mes réservations ». Si l’heure de départ approche et qu’aucun chauffeur n’est confirmé, contactez l’équipe OVR sur WhatsApp pour faire le point.', 'Voir mes réservations','bookings',true],
    [/\b(?:cles?|voiture|vehicule|carrosserie)\b.{0,30}\b(?:abime|endommage|raye|casse|perdu|choc|dommage)\w*\b|\b(?:abime|endommage|raye|casse|perdu|dommage)\w*\b.{0,30}\b(?:cles?|voiture|vehicule|carrosserie)\b/, 'vehicle-incident',
      'Signalez-le tout de suite à OVR. Si le chauffeur est encore sur place, prévenez-le aussi. Donnez votre référence de réservation et, si vous pouvez le faire en sécurité, prenez quelques photos du problème. Un opérateur pourra prendre votre signalement.', null,null,true],
    [/\b(?:reserver|reservation|commander|commande)\b.{0,28}\b(?:pour quelqu un d autre|pour un proche|pour une autre personne|pour mon ami|pour ma mere|pour mon pere)\b/, 'another-person',
      'Avant de réserver pour quelqu’un d’autre, contactez-nous sur WhatsApp. Indiquez qui voyagera et qui remettra les clés : l’équipe vous indiquera comment organiser la prise en charge.', null,null,true],
    [/\b(?:personne ne repond|personne n est la|personne (?:a|est a) l arrivee|je ne serai pas la|injoignable a l arrivee)\b/, 'nobody-at-arrival',
      'Si personne ne peut réceptionner la voiture ou les clés à l’arrivée, prévenez OVR dès que possible. Donnez votre référence et dites-nous si une personne de confiance peut les récupérer. L’équipe vous indiquera quoi faire.', null,null,true],
    [/\b(?:voiture|vehicule)\b.{0,25}\b(?:location|loue|louee|prete|pretee|emprunte|empruntee)\b|\b(?:location|prete|pretee|emprunte|empruntee)\b.{0,20}\b(?:voiture|vehicule)\b/, 'borrowed-vehicle',
      'Si la voiture n’est pas à vous, vous devez être autorisé à en disposer. Pour une voiture de location ou prêtée, dites-nous de quel véhicule il s’agit sur WhatsApp avant de réserver : l’équipe vérifiera si la prise en charge est possible.', null,null,true],
    [/\b(?:un|plusieurs|deux) arrets?\b.{0,25}\b(?:route|chemin|trajet)\b|\b(?:faire un arret|faire un detour|plusieurs destinations|plusieurs arrets|m arreter en route)\b/, 'extra-stop',
      'Si vous voulez faire un arrêt en route, indiquez-nous l’adresse et l’arrêt souhaité sur WhatsApp avant de réserver. L’équipe vous dira si le trajet est possible. Toute réservation se fait ensuite exclusivement dans myOVR.', null,null,true],
    [/\b(?:d autres passagers|passagers supplementaires?|combien de passagers|nombre de passagers|(?:deux|trois|quatre) passagers|mes amis peuvent monter)\b/, 'extra-passengers',
      'Vous pouvez être accompagné dans la limite des places autorisées du véhicule. Pour le dispositif pilote OVR, le maximum est de trois passagers au total, en plus du chauffeur. Indiquez-nous le nombre de personnes avant le départ.', null,null,true],
    [/\b(?:parking|garage)\b.{0,25}\b(?:ferme|prive|souterrain|barriere|code|badge|inaccessible)\b|\b(?:code|badge|barriere)\b.{0,25}\b(?:parking|garage)\b/, 'parking-access',
      'Précisez à OVR l’entrée du parking, le niveau où se trouve la voiture et qui pourra ouvrir l’accès. Ne partagez pas de code d’accès dans ce chat automatique. Si l’accès est fermé ou incertain, contactez l’équipe sur WhatsApp avant l’arrivée du chauffeur.', null,null,true],
    [/\b(?:voiture|vehicule)\b.{0,25}\b(?:ne demarre pas|demarre plus|en panne|pneu creve)\b/, 'vehicle-breakdown',
      'Le service OVR consiste à conduire votre véhicule. S’il ne peut pas rouler, contactez votre assistance dépannage. Si vous avez déjà une réservation, prévenez aussi OVR sur WhatsApp avec sa référence.', null,null,true],
    [/\b(?:as{1,2}ur(?:[ae]nces?|e|ee|es|ees|er)|as{1,2}urr?ance|couvert(?:e|es|s)?|couverture|sinistres?)\b/, 'insurance',
      'Les courses sont couvertes par la RC professionnelle OVR du point A au point B.', null,null,false],
  ];
  let lastTopic = '';
  function matchNaturalQuestion(plain) {
    if (accountRequiredQuestion.test(plain)) return ['signin-required','',[],accountRequiredAnswer,'Ouvrir myOVR','overview'];
    if (coverageAreaQuestion.test(plain)) return faq.find(item=>item[0]==='zone');
    if (paymentQuestion.test(plain)) return faq.find(item=>item[0]==='paiement');
    const situation = customerSituations.find(([pattern])=>pattern.test(plain));
    if(situation){
      const [,id,answer,label,target,operator]=situation;
      return [id,'',[],answer,label,target,operator];
    }
    if (missingPickupQuestion.test(plain)) return ['pickup-rendezvous','',[],missingPickupAnswer,null,null];
    if (businessQuestion.test(plain)) return ['business-partnership','',[],businessAnswer,'Découvrir les offres professionnelles','/professionnels.html'];
    if (safetyQuestion.test(plain) && !naturalRoutes[0][0].test(plain)) return ['safety-protocol','',[],safetyAnswer,null,null];
    if (partnerQuestion.test(plain)) return ['local-partnerships','',[],partnerAnswer,null,null];
    if (whatsappOperatorQuestion.test(plain) || (lastTopic === 'whatsapp-operator' && whatsappFollowupQuestion.test(plain))) return ['whatsapp-operator','',[],whatsappOperatorAnswer,null,null];
    if (whatsappPurposeQuestion.test(plain)) return ['whatsapp-purpose','',[],whatsappPurposeAnswer,'Écrire à OVR sur WhatsApp',contactWhatsApp];
    const topic = (naturalRoutes[0][0].test(plain) ? changeChauffeur : null)
      || (naturalRoutes[1][0].test(plain) ? lateChauffeur : null)
      || (asksAboutChauffeurProfile(plain) ? chauffeurProfile : null);
    if (topic) return topic;
    const channel = contactChannel(plain);
    if (channel) {
      const shortcut = channel === 'phone' ? ['Appeler OVR','tel:+33638021838'] : channel === 'email' ? ['Écrire à OVR','mailto:'+contactEmail] : ['Écrire à OVR sur WhatsApp',contactWhatsApp];
      return ['ovr-contact','',[],contactAnswers[channel],shortcut[0],shortcut[1]];
    }
    if (driverRecoveryQuestion.test(plain)) return ['driver-recovery','',[],driverRecoveryAnswer,null,null];
    if (pickupLocationQuestion.test(plain) && !/\b(?:sans moi|sans passager|voiture uniquement|ma voiture seule|recuperer ma voiture)\b/.test(plain)) return ['pickup-location','',[],pickupLocationAnswer,null,null];
    if (lastTopic === 'chauffeur-profile' && /^(?:et )?(?:sa photo|son prenom|son profil|quelles (?:infos|informations)|par mail|quand exactement|ou le voir)$/.test(plain)) return chauffeurProfile;
    const match = naturalRoutes.slice(2).find(([pattern])=>pattern.test(plain))?.[1];
    return typeof match === 'string' ? faq.find(item=>item[0]===match) : match;
  }
  const suggested = ['réserver','tarif','suivi'];
  let started = false, allowed = true;
  function message(text, mine = false, action = null, offerOperator = false) {
    const row = document.createElement('div');
    row.className='myovr-quokka-message'+(mine?' is-mine':'');
    const words=document.createElement('p'); words.textContent=text; row.append(words);
    if (action && ['tel:+33638021838', 'mailto:'+contactEmail,contactWhatsApp,'/professionnels.html'].includes(action[1])) {
      const shortcut=document.createElement('a'); shortcut.className='myovr-quokka-shortcut'; shortcut.textContent=action[0]; shortcut.href=action[1];
      if(action[1]===contactWhatsApp){shortcut.target='_blank';shortcut.rel='noopener noreferrer';}
      row.append(shortcut);
    } else if (action) {
      const shortcut=document.createElement('button'); shortcut.type='button'; shortcut.textContent=action[0];
      shortcut.className='myovr-quokka-shortcut';
      shortcut.addEventListener('click', () => {
        dialog.close();
        const target=[...document.querySelectorAll('#account-dashboard [data-myovr-view]')]
          .find(node=>node.dataset.myovrView===action[1]);
        target?.click();
      });
      row.append(shortcut);
    }
    if (offerOperator) {
      const operator=widget.querySelector('[data-quokka-whatsapp]').cloneNode(true);
      operator.removeAttribute('data-quokka-whatsapp');
      operator.className='myovr-quokka-operator';
      row.append(operator);
    }
    log.append(row);
    while(log.children.length>42) log.firstElementChild.remove();
    scroll.scrollTop=scroll.scrollHeight;
  }
  function clearThinking(){
    if(responseTimer!==null)clearTimeout(responseTimer);
    responseTimer=null;
    thinking?.remove();
    thinking=null;
    send.disabled=false;
  }
  const recentQuestions = [];
  const repeatFillers = new Set('est ce que je vous tu me moi mon ma mes votre le la les un une du de des d l en sur a au et ou peux puis pourrais pouvez peut pourrais-je voudrais aimerais veux savoir voir avoir connaitre infos information informations svp plait merci'.split(' '));
  function isRepeatedQuestion(plain) {
    if (/^(?:bonjour|bonsoir|salut|coucou|merci(?: beaucoup)?|ok|oui|non)$/.test(plain)) return false;
    const now=Date.now();
    const tokens=plain.split(' ').filter(token=>!repeatFillers.has(token));
    const fingerprint=tokens.length>=2 ? tokens.join(' ') : '';
    const repeat=recentQuestions.some(item=>now-item.at<5*60*1000 && (item.plain===plain || (fingerprint && fingerprint===item.fingerprint)));
    recentQuestions.push({plain,fingerprint,at:now});
    if(recentQuestions.length>6) recentQuestions.shift();
    return repeat;
  }
  function answer(question, chosen = null) {
    const plain=clean(question);
    if(!plain||responseTimer!==null)return false;
    const repeated = isRepeatedQuestion(plain);
    choices.hidden = true;
    message(question,true);
    thinking=document.createElement('div');
    thinking.className='myovr-quokka-thinking';
    thinking.innerHTML='<span class="myovr-quokka-sr">Réponse automatique en préparation…</span><span class="myovr-quokka-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
    log.append(thinking);
    scroll.scrollTop=scroll.scrollHeight;
    send.disabled=true;
    responseTimer=setTimeout(()=>{
      clearThinking();
      if(repeated) {
        message('On a peut-être mal compris votre question. Vous pouvez la reformuler ici ou écrire à l’équipe OVR sur WhatsApp.',false,null,true);
        window.OVR_QUOKKA_ANALYTICS?.record('unknown', question, false);
      } else reply(plain,chosen,question);
    },1000+Math.floor(Math.random()*2001));
    return true;
  }
  function reply(plain, chosen, question) {
    let entry=chosen || matchNaturalQuestion(plain);
    if (!entry) {
      let best=0;
      const searchable=' '+plain+' ';
      for(const row of normalizedFaq) {
        const candidates=row.keys.filter(key=>searchable.includes(' '+key+' ') || (key.length>=7&&searchable.includes(' '+key)));
        const score=Math.max(0,...candidates.map(key=>key.includes(' ')?key.split(' ').length*10+key.length:5+key.length));
        if(score>best){ best=score; entry=row.item; }
      }
    }
    lastTopic = entry?.[0] || '';
    const canonicalIds = {'réserver':'booking','tarif':'price','suivi':'booking-status','paiement':'payment','annulation':'cancellation','délai':'booking-delay','préférences':'preferences','profil':'profile','notifications':'notifications','entreprise':'enterprise','facture':'invoice','chauffeur-profile':'driver-profile','change-chauffeur':'driver-change','late-chauffeur':'driver-late','another-person':'different-passenger','nobody-at-arrival':'keys'};
    if(entry) window.OVR_QUOKKA_ANALYTICS?.record(canonicalIds[entry[0]] || entry[0],null,true);
    else if (!/^(bonjour|salut|bonsoir|coucou|merci(?: beaucoup)?)$/.test(plain)) window.OVR_QUOKKA_ANALYTICS?.record('unknown',question,false);
    if(entry)message((['réserver','délai'].includes(entry[0]) ? entry[3].replace('deux heures',window.OVRBookingLeadTime?.words() ?? 'deux heures') : entry[3]),false,entry[4]&&entry[0]!=='assistance'?[entry[4],entry[5]]:null,entry[6]===true||['assistance','change-chauffeur','late-chauffeur'].includes(entry[0]));
    else if (/^(bonjour|salut|bonsoir|coucou)$/.test(plain)) message('Bonjour ! Je peux vous guider pour une réservation, un tarif, un paiement ou votre compte myOVR.');
    else if (/^merci(?: beaucoup)?$/.test(plain)) message('Avec plaisir !');
    else message('Je ne suis pas sûr de la réponse. Vous pouvez nous écrire sur WhatsApp : quelqu’un de l’équipe OVR pourra vous aider.',false,null,true);
  }
  for(const id of suggested){
    const item=faq.find(entry=>entry[0]===id);
    const button=document.createElement('button');button.type='button';button.textContent=item[1];button.addEventListener('click',()=>answer(item[1],item));choices.append(button);
  }
  function init(detail){
    if(started)return;
    started=true;
    const raw = detail?.profile?.first_name || detail?.user?.user_metadata?.first_name;
    const name = typeof raw === 'string' ? raw.trim().slice(0, 40) : '';
    greeting = name ? `Bonjour, ${name} !` : 'Bonjour !';
    welcomeLines[0].textContent = greeting;
    widget.hidden=!allowed;
    showIntro();
  }
  function openConversation(){
    if(!started||!allowed||dialog.open)return;
    reduceIntro();
    if(!log.childElementCount)message(greeting+' Comment pouvons-nous vous aider ?');
    dialog.show();
    launch.setAttribute('aria-expanded','true');
    const target = window.matchMedia('(hover: hover) and (pointer: fine)').matches ? input : closing;
    target.focus({preventScroll:true});
  }
  launch.addEventListener('click',openConversation);
  intro.querySelector('[data-quokka-intro-open]').addEventListener('click',openConversation);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const question=input.value.trim().slice(0,240);
    if(!question||!answer(question))return;
    input.value='';input.focus({preventScroll:true});
  });
  closing.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();dialog.close();}
  });
  dialog.addEventListener('close',()=>{
    launch.setAttribute('aria-expanded','false');
    if(started&&allowed)launch.focus({preventScroll:true});
  });
  function setAllowed(enabled) {
    allowed=enabled;
    widget.hidden=!started||!allowed;
    if(!allowed){reduceIntro();if(dialog.open)dialog.close();}
  }
  window.addEventListener('myovr:ready',event=>{
    setAllowed(event.detail?.preferences?.profile_settings?.quokka_help!==false);
    init(event.detail);
  });
  window.addEventListener('myovr:quokka-preference',event=>setAllowed(event.detail?.enabled!==false));
  window.addEventListener('myovr:signed-out',()=>{
    started=false;lastTopic='';recentQuestions.length=0;clearThinking();reduceIntro();welcomeLines[0].textContent='';greeting='Bonjour !';widget.hidden=true;if(dialog.open)dialog.close();log.replaceChildren();choices.hidden=false;form.reset();
  });
})();
