(function () {
  const originalBanner = document.querySelector('[data-club-panel="overview"] .ovrclub-home-banner');
  let bannerCount=0;
  function cloneBanner(){
    if(!originalBanner)return null;
    const banner=originalBanner.cloneNode(true);
    banner.classList.add("ovrclub-request-banner");
    const title=banner.querySelector("h2");
    if(title){
      title.id="club-request-banner-title-"+(++bannerCount);
      banner.setAttribute("aria-labelledby",title.id);
    }
    return banner;
  }
  window.OVRClubRequestBanner=cloneBanner;
  const form = document.getElementById("event-request-form");
  const fields = document.getElementById("event-request-fields");
  const submit = form?.querySelector('button[type="submit"]');
  const staffing = window.OVRClubStaffing;
  if (!form || !fields || !submit || !staffing) return;
  const footnote = submit.nextElementSibling;
  const services = fields.querySelector(".ovrclub-service-grid");
  const serviceChoices = [...(services?.querySelectorAll('input[name="services"]') || [])];
  if (!serviceChoices.length) return;
  const serviceLabels = [
    ["customer_drive","Raccompagnement des clients ou collaborateurs","Vos invités rentrent avec leur propre voiture."],
    ["vehicle_move","Déplacement de véhicules","Sans passager à bord."],
    ["shuttle","Navettes d’entreprise","Organisez les déplacements de vos participants."],
    ["key_vestiaire","Service de vestiaire de clés","Confiez les clés à notre équipe sur place."]
  ];
  for (const [value,title,description] of serviceLabels) {
    const field = serviceChoices.find(input => input.value === value);
    if (!field) continue;
    const card=field.closest("label");
    const content=document.createElement("span");
    const heading=document.createElement("strong");
    const detail=document.createElement("span");
    heading.textContent=title;
    heading.id="club-service-"+value;
    detail.textContent=description;
    detail.id=heading.id+"-description";
    field.setAttribute("aria-labelledby",heading.id);
    field.setAttribute("aria-describedby",detail.id);
    content.append(heading,detail);
    card.replaceChildren(field,content);
  }
  services.replaceChildren(...serviceLabels.map(([value]) => serviceChoices.find(field => field.value === value).closest("label")));
  const keyCard=serviceChoices.find(field=>field.value==="key_vestiaire").closest("label");
  const keyWrap=document.createElement("div");
  keyWrap.className="ovrclub-key-service";
  keyCard.replaceWith(keyWrap);keyWrap.append(keyCard);
  const keyInfo=document.createElement("button");
  keyInfo.type="button";keyInfo.className="ovrclub-service-info";keyInfo.textContent="i";
  keyInfo.setAttribute("aria-label","Informations sur le service de vestiaire de clés");
  keyInfo.setAttribute("aria-controls","ovrclub-key-service-details");
  const keyDetails=document.createElement("p");
  keyDetails.id="ovrclub-key-service-details";keyDetails.className="ovrclub-service-info-details";
  keyDetails.textContent="OVR peut installer un stand avant la soirée pour recueillir les clés des participants et organiser leur retour, qu’ils aient déjà réservé une course ou non.";
  let keyInfoPinned=false, keyInfoHover=false;
  function showKeyInfo(){
    const open=keyInfoPinned||keyInfoHover;
    keyDetails.hidden=!open;keyInfo.setAttribute("aria-expanded",String(open));
  }
  keyInfo.addEventListener("pointerenter",e=>{if(e.pointerType==="mouse"){keyInfoHover=true;showKeyInfo();}});
  keyWrap.addEventListener("pointerleave",()=>{keyInfoHover=false;showKeyInfo();});
  keyInfo.addEventListener("click",()=>{keyInfoPinned=!keyInfoPinned;if(!keyInfoPinned)keyInfoHover=false;showKeyInfo();});
  keyWrap.addEventListener("keydown",e=>{if(e.key==="Escape"){keyInfoHover=keyInfoPinned=false;showKeyInfo();keyInfo.focus();}});
  keyWrap.append(keyInfo,keyDetails);showKeyInfo();

  const E = (tag, cls, value) => {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (value) element.textContent = value;
    return element;
  };
  const input = name => form.elements.namedItem(name);
  const label = name => input(name)?.closest("label");
  const labels = Object.fromEntries([...fields.querySelectorAll("input[name],select[name],textarea[name]")].map(x => [x.name, x.closest("label")]));
  const controls = Object.fromEntries([...fields.querySelectorAll("input[name],select[name],textarea[name]")].map(x => [x.name, x]));
  const stage = E("div","ovrclub-request-wizard");
  const steps = [];
  const add = (title, nodes, options = {}) => {
    const section = E("section");
    const heading = E("h2","",title);
    heading.tabIndex = -1;
    section.append(heading);
    if (options.help) section.append(E("p","portal-copy",options.help));
    for (const n of nodes.filter(Boolean)) section.append(n);
    stage.append(section);
    steps.push({ section, heading, ...options });
    return section;
  };
  const group = (nodes, cls = "portal-two-fields") => {
    const div = E("div",cls);
    div.append(...nodes.filter(Boolean));
    return div;
  };
  const button = (text, primary = false) => {
    const b = E("button", "button " + (primary ? "button-gold" : "button-secondary"), text);
    b.type = "button";
    return b;
  };
  const choice = (entries, onChoose) => {
    const wrap = E("div","ovrclub-wizard-choices");
    for (const [value,title] of entries) {
      const b = button(title);
      b.dataset.value = value;
      b.addEventListener("click", () => { if (!fields.disabled && !submitting) onChoose(value); });
      wrap.append(b);
    }
    return wrap;
  };
  const newLabel = (title, control) => {
    const l = E("label","",title);
    l.append(control);
    return l;
  };
  const contactFirst = controls.contact_name;
  contactFirst.name = "contact_first_name";
  contactFirst.autocomplete = "section-event-contact given-name";
  const contactLast = E("input");
  contactLast.name = "contact_last_name";
  contactLast.autocomplete = "section-event-contact family-name";
  contactLast.required = true;
  controls.contact_phone.required = true;
  labels.contact_name.firstChild.textContent = "Prénom";
  labels.contact_email.firstChild.textContent = "Adresse e-mail";
  labels.contact_phone.firstChild.textContent = "Numéro de téléphone";
  const contact = { firstName: contactFirst, lastName: contactLast, email: controls.contact_email, phone: controls.contact_phone };
  let organizer = "", needsContact = false, accountContact = {}, drafts = {};
  form.addEventListener("ovrclub-account-contact", e => { accountContact = { ...e.detail }; });
  const organizerChoices = choice([["self","Oui"],["other","Non"]], value => {
    if (organizer) drafts[organizer] = Object.fromEntries(Object.entries(contact).map(([field,x])=>[field,x.value]));
    organizer = value;
    const source = drafts[value] || (value === "self" ? accountContact : {});
    for (const [field,x] of Object.entries(contact)) x.value = source[field] || "";
    needsContact = value === "other" || Object.values(contact).some(x => !x.value.trim() || !x.validity.valid);
    move(1);
  });
  const eventChoices = [
    ["afterwork","Afterwork","corporate_party"],["seminar","Séminaire","seminar"],
    ["business_event","Événement d’entreprise","business_event"],["corporate_party","Soirée d’entreprise","corporate_party"],
    ["conference","Conférence ou congrès","business_event"],["commercial_event","Salon professionnel","commercial_event"],
    ["private_party","Événement privé","private_party"],["other","Autre","other"]
  ];
  controls.event_type.replaceChildren(new Option("Sélectionnez",""));
  for (const [k,v,kind] of eventChoices) {
    const o = new Option(v,k);
    o.dataset.backendValue = kind;
    controls.event_type.append(o);
  }
  controls.event_type.value = "";
  labels.event_type.hidden = true;
  const eventButtons = choice(eventChoices, value => {
    controls.event_type.value = value;
    controls.event_name.value = eventChoices.find(x=>x[0]===value)?.[1] || "Événement";
    controls.request_type.value = "event";
    move(1);
  });
  const welcome = add("Bienvenue dans votre espace OVR Club", []);
  welcome.className = "ovrclub-wizard-welcome";
  const welcomeHeading = welcome.querySelector("h2");
  const welcomeCopy = group([E("p","ovrclub-wizard-kicker","Votre événement commence ici"),welcomeHeading,
    E("p","ovrclub-wizard-welcome-copy","Demandez une prestation pour les retours de vos collaborateurs ou de vos invités. On vous guide étape par étape.")],"ovrclub-wizard-welcome-content");
  const welcomePhoto = E("img","ovrclub-wizard-welcome-art");
  welcomePhoto.src = "/assets/quokka-remise-cles.png"; welcomePhoto.alt = "";
  welcomePhoto.width = 748; welcomePhoto.height = 1144;
  welcome.append(welcomeCopy,welcomePhoto);
  add("Êtes-vous le point de contact pour l’organisation de cet événement ?", [organizerChoices], { selection: () => organizer });
  const contactStep = add("Quelles sont les coordonnées du responsable ?", [group([
    newLabel("Nom",contactLast),labels.contact_name,labels.contact_email,labels.contact_phone
  ])], { if: () => needsContact, persist: true });
  add("Pour quel type d’événement demandez-vous une prestation aujourd’hui ?", [eventButtons,labels.event_type], { selection: () => controls.event_type.value });
  const venueParts = ["address-line1","address-level2","postal-code"].map(part=>{
    const i=E("input");
    i.required=true;
    i.autocomplete="section-club-event "+part;
    i.maxLength=part==="postal-code"?12:180;
    i.pattern=part==="postal-code"?"[0-9]{5}":".*\\S.*";
    if(part==="postal-code")i.inputMode="numeric";
    return i;
  });
  const [venueStreet,venueCity,venuePostcode]=venueParts;
  function syncVenue(){
    venueStreet.setCustomValidity(venueStreet.value.trim() ? "" : "Renseignez l’adresse du lieu.");
    venueCity.setCustomValidity(venueCity.value.trim() ? "" : "Renseignez la ville.");
    venuePostcode.setCustomValidity(/^[0-9]{5}$/.test(venuePostcode.value) ? "" : "Saisissez un code postal à cinq chiffres.");
    controls.venue.value=venueParts.every(i=>i.value.trim()&&i.validity.valid)
      ? venueStreet.value.trim()+", "+venuePostcode.value.trim()+" "+venueCity.value.trim() : "";
  }
  venueParts.forEach(i=>i.addEventListener("input",syncVenue));
  const carriedFields = E("div");
  carriedFields.hidden=true;
  carriedFields.append(labels.venue,labels.event_name,labels.request_type);
  const eventPlace=add("Quand et où a lieu votre événement ?",[
    E("p","ovrclub-wizard-kicker","Date, horaires et lieu"),
    group(["event_date","start_time","end_time"].map(n=>labels[n]),"ovrclub-wizard-schedule"),
    group([newLabel("Adresse du lieu",venueStreet),group([newLabel("Ville",venueCity),newLabel("Code postal",venuePostcode)],"portal-two-fields")],"ovrclub-wizard-venue"),
    carriedFields
  ],{eventPlace:true});
  eventPlace.className="ovrclub-wizard-event-place";
  eventPlace.prepend(eventPlace.querySelector(".ovrclub-wizard-kicker"));
  const range = E("select"); range.name = "participant_range"; range.required = true;
  range.append(new Option("Sélectionnez",""));
  for (const [min,max,title] of [[1,50,"1 à 50"],[51,100,"51 à 100"],[101,150,"101 à 150"],[151,200,"151 à 200"],[201,0,"Plus de 200"]]) {
    const o = new Option(title,String(min)); o.dataset.max = String(max); range.append(o);
  }
  const exact = controls.participant_count;
  exact.required = false; exact.min = "1";
  labels.participant_count.firstChild.textContent = "Nombre exact, si connu (facultatif)";
  const riders = E("select"); riders.name = "potential_clients"; riders.required = true;
  riders.append(new Option("Sélectionnez",""));
  for (let i=1;i<=staffing.capacity;i++) riders.append(new Option(String(i),String(i)));
  riders.setAttribute("aria-describedby","club-wizard-capacity-note");
  const assigned = E("p","ovrclub-staffing-result");
  assigned.setAttribute("role","status"); assigned.hidden = true;
  const participants = add("Combien de personnes sont attendues ?", [group([
    group([newLabel("Nombre de participants à l’événement",range),labels.participant_count],"ovrclub-participant-total"),
    group([newLabel("Nombre de personnes susceptibles d’utiliser On vous ramène",riders),assigned],"ovrclub-participant-total")
  ],"ovrclub-participant-columns")], { participants: true, help: "Capacité actuelle d’On vous ramène : 60 personnes maximum par événement." });
  participants.querySelector(".portal-copy").id = "club-wizard-capacity-note";
  function updateParticipants() {
    const lower = Number(range.value), upper = Number(range.selectedOptions[0]?.dataset.max) || Infinity, total = exact.valueAsNumber, n = Number(riders.value);
    exact.setCustomValidity(lower && Number.isFinite(total) && (total < lower || total > upper) ? "Le nombre exact doit correspondre à la tranche sélectionnée." : "");
    const count = staffing.forCourses(n);
    riders.setCustomValidity(n && (count === null || n > (Number.isFinite(total) ? total : upper)) ? "Vérifiez la limite de 60 et le nombre total de participants." : "");
    assigned.hidden = count === null || !riders.validity.valid;
    assigned.replaceChildren();
    if (!assigned.hidden) {
      assigned.append(E("strong","","Sollicitation de " + count + " voituriers"));
      assigned.append(E("span","",count > 10 ? "Sur devis" : "Forfait 4 heures"));
    }
  }
  let participantTimer;
  function cancelParticipantAdvance() { clearTimeout(participantTimer); }
  range.addEventListener("change", () => { cancelParticipantAdvance(); updateParticipants(); });
  exact.addEventListener("focus", cancelParticipantAdvance);
  exact.addEventListener("input", () => { cancelParticipantAdvance(); updateParticipants(); });
  riders.addEventListener("change", () => {
    cancelParticipantAdvance();
    updateParticipants();
    if (participants.hidden || fields.disabled || !range.validity.valid || !exact.validity.valid || !riders.validity.valid) return;
    participantTimer = setTimeout(() => {
      if (!participants.hidden && !form.closest("[data-club-panel]").hidden && document.activeElement !== exact) move(1);
    }, 2400);
  });
  const durationNote = E("div","ovrclub-wizard-package-note");
  const durationCopy = group([E("strong","","Mise à disposition incluse"),
    E("span","","Le forfait couvre les quatre premières heures.")],"ovrclub-wizard-package-copy");
  durationNote.append(E("span","ovrclub-wizard-package-hours","4 h"),durationCopy);
  const optionalDetails = E("details","ovrclub-wizard-optional");
  const optionalSummary=E("summary","ovrclub-wizard-optional-summary");
  optionalSummary.append(E("span","ovrclub-wizard-optional-title","Précisions sur les courses et l’événement"),
    E("span","ovrclub-wizard-optional-tag","Facultatif"));
  optionalDetails.append(optionalSummary);
  optionalDetails.append(E("p","portal-copy","Si vous connaissez les durées, vous pouvez préciser les volumes estimés."));
  optionalDetails.append(group(["ride_lt15","ride_15_19","ride_20_29","ride_30_40","ride_gt40","additional_info"].map(n=>labels[n])));
  add("Quelle prestation souhaitez-vous ?",[durationNote,services,optionalDetails],{ services:true,help:"Vous pouvez choisir plusieurs prestations." });
  const split = E("div","ovrclub-funding");
  const leftPercent = E("strong");
  const rightPercent = E("strong");
  const employer = E("p","ovrclub-funding-employer","Employeur");
  const rider = E("p","ovrclub-funding-rider","Salarié ou client");
  employer.append(leftPercent); rider.append(rightPercent);
  const slider = controls.funding_percent;
  slider.type = "range";
  slider.min = "0";
  slider.max = "100";
  slider.step = "1";
  slider.value = "0";
  slider.defaultValue = "0";
  slider.className = "ovrclub-funding-slider";
  slider.setAttribute("aria-label","Pourcentage du prix des courses pris en charge par l’employeur");
  slider.setAttribute("aria-describedby","club-funding-summary");
  const splitSummary = E("p","ovrclub-funding-summary");
  splitSummary.id = "club-funding-summary";
  splitSummary.setAttribute("role","status");
  labels.funding_model.hidden = true;
  split.append(group([employer,rider],"ovrclub-funding-sides"), slider, splitSummary, labels.funding_model);
  let confirmedFunding = null;
  function paintFunding() {
    const employerShare = Number(slider.value), riderShare = 100 - employerShare;
    leftPercent.textContent = employerShare + " %";
    rightPercent.textContent = riderShare + " %";
    slider.style.setProperty("--employer-share", employerShare+"%");
    slider.setAttribute("aria-valuetext", employerShare+" % à la charge de l’employeur et "+riderShare+" % à la charge du salarié ou du client");
    controls.funding_model.value = employerShare === 0 ? "drivers_only" : employerShare === 100 ? "full" : "partial";
    splitSummary.textContent = "Confirmez-vous cette répartition ? "+employerShare+" % à la charge de l’employeur et "+riderShare+" % à la charge du salarié ou du client.";
  }
  slider.addEventListener("input", () => { confirmedFunding = null; paintFunding(); });
  paintFunding();
  add("Comment souhaitez-vous répartir le prix des courses réalisées par On Vous Ramène ?",[split,footnote],{ funding:true,finish:true,help:"Cette répartition concerne les courses, pas le forfait de mise à disposition des voituriers." });
  const back=button("Retour"), next=button("Suivant",true);
  back.className="button ovrclub-wizard-back";
  next.classList.add("ovrclub-wizard-next");
  const issue=E("p","ovrclub-wizard-error");
  issue.setAttribute("role","alert");
  const quoteProgress = E("p","ovrclub-quote-progress","Devis en cours de création");
  quoteProgress.setAttribute("role","status");
  quoteProgress.hidden=true;
  const actions=group([back,next,submit],"ovrclub-wizard-actions");
  const requestBanner=cloneBanner();
  fields.replaceChildren(...[stage,issue,actions,requestBanner,quoteProgress].filter(Boolean));
  form.noValidate=true;
  form.dataset.clubStaffingAutomatic="true";
  let index=0, submitting=false;
  const applicable = step => !step.if || step.if();
  function show(n, focus=true) {
    cancelParticipantAdvance();
    index=n;
    const step=steps[n];
    steps.forEach((s,i)=>{
      s.section.hidden=i!==n;
      for(const field of s.section.querySelectorAll("input,select,textarea")) field.disabled=!applicable(s)&&!s.persist;
    });
    for(const [wrap,value] of [[organizerChoices,organizer],[eventButtons,controls.event_type.value]]) {
      for(const b of wrap.children) b.setAttribute("aria-pressed",String(b.dataset.value===value));
    }
    contactStep.querySelector("h2").textContent=organizer==="self"?"Complétez vos coordonnées":"Quelles sont les coordonnées du responsable ?";
    back.hidden=n===0; next.hidden=Boolean(step.selection); submit.hidden=true;
    next.classList.toggle("ovrclub-is-next",!step.funding);
    next.textContent = step.funding ? "Confirmer la répartition" : "Suivant";
    issue.textContent="";
    if(focus) step.heading.focus();
  }
  function valid(step, report) {
    if(step.participants) updateParticipants();
    if(step.eventPlace) syncVenue();
    if(step.selection) return Boolean(step.selection());
    if(step.funding && confirmedFunding !== slider.value){
      if(report){issue.textContent="Confirmez la répartition pour continuer.";next.focus();}
      return false;
    }
    if(step.services&&!serviceChoices.some(x=>x.checked)){
      if(report){issue.textContent="Sélectionnez au moins une prestation.";serviceChoices[0]?.focus();}
      return false;
    }
    const invalid=[...step.section.querySelectorAll("input,select,textarea")].find(x=>{
      const hidden=x.closest("[hidden]");
      return x.type!=="hidden" && !(hidden && hidden!==step.section && step.section.contains(hidden)) && !x.checkValidity();
    });
    if(invalid&&report) invalid.reportValidity();
    return !invalid;
  }
  function move(change) {
    if(fields.disabled||submitting||(change>0&&!valid(steps[index],true))) return;
    let n=index+change;
    while(n>=0&&n<steps.length&&!applicable(steps[n])) n+=change;
    if(n>=0&&n<steps.length) show(n);
  }
  back.addEventListener("click",()=>move(-1));
  next.addEventListener("click",()=> {
    if (fields.disabled || submitting) return;
    if (steps[index].funding) { paintFunding(); confirmedFunding=slider.value; form.requestSubmit(submit); return; }
    move(1);
  });
  form.addEventListener("submit",event=>{
    if(fields.disabled||submitting||!steps[index].finish){
      event.preventDefault();event.stopImmediatePropagation();
      if(!steps[index].finish)move(1);
      return;
    }
    const n=steps.findIndex(s=>applicable(s)&&!valid(s,false));
    if(n>=0){event.preventDefault();event.stopImmediatePropagation();show(n);valid(steps[n],true);}
  },true);
  form.addEventListener("ovrclub-request-submitting",e=>{
    submitting=e.detail===true;
    form.setAttribute("aria-busy",String(submitting));
    stage.hidden=submitting; actions.hidden=submitting; if(requestBanner)requestBanner.hidden=submitting; quoteProgress.hidden=!submitting;
  });
  form.addEventListener("reset",()=>setTimeout(()=>{organizer="";needsContact=false;drafts={};submitting=false;confirmedFunding=null;paintFunding();updateParticipants();show(0,false);},0));
  show(0,false);
})();
