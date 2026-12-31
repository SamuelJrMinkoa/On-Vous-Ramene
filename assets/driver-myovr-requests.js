(() => {
  "use strict";
  const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const frenchTime = new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris"
  });
  const str = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const timeFor = raw => {
    const date = new Date(raw);
    return raw && Number.isFinite(date.getTime()) ? { iso: date.toISOString(), label: frenchTime.format(date) } : null;
  };
  function routeUrls(origin, destination) {
    if (!origin || !destination) return [];
    function url(base, data) {
      const result = new URL(base);
      for (const [key, val] of Object.entries(data)) result.searchParams.set(key, val);
      return result.href;
    }
    const google = url("https://www.google.com/maps/dir/", { api: "1", origin, destination, travelmode: "driving" });
    const apple = url("https://maps.apple.com/directions", { source: origin, destination, mode: "driving" });
    const waze = address => url("https://waze.com/ul", { q: address, navigate: "yes" });
    return [
      ["Google Maps", google], ["Apple Plans", apple],
      ["Waze : vers le départ", waze(origin)], ["Waze : vers l’arrivée", waze(destination)]
    ].filter(([, href]) => href.length <= 2048);
  }
  function el(tag, label, cls) {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    if (cls) node.className = cls;
    return node;
  }
  function liveEmpty(busy=false) {
    const box=el("div", "", "driver-live-empty");
    const art=el("div", "", "driver-live-art");
    art.setAttribute("aria-hidden", "true");
    const ring=el("span", "", "driver-live-orbit");
    const halo=el("span", "", "driver-live-halo");
    const mascot=el("img", "", "driver-live-mascot");
    mascot.src="/assets/ovr-live-quokka-thinking.png"; mascot.alt="";
    mascot.width=1024; mascot.height=1535; mascot.decoding="async";
    const dots=el("span", "", "driver-live-dots");
    for(let i=0;i<3;i++)dots.append(el("i"));
    art.append(halo,ring,mascot,dots);
    const copy=el("div", "", "driver-live-empty-copy");
    copy.append(el("p","Aucune demande en cours pour le moment.","driver-live-empty-title"),
      el("p",busy?"Terminez vos réservations en cours pour recevoir de nouvelles demandes.":"Le Live reste à l’écoute des nouvelles courses.","driver-live-empty-detail"),
      el("p","Vous êtes indisponible. Réactivez votre profil pour recevoir de nouvelles demandes.","driver-live-empty-paused"),
      el("p","Vérification de votre disponibilité…","driver-live-empty-checking"));
    box.append(art,copy);return box;
  }
  function action(label, cls) {
    const node = el("button", label, cls);
    node.type = "button";
    return node;
  }
  function parse(data) {
    if (!Array.isArray(data)) throw Error("Unexpected request list");
    const seen = new Set();
    return data.filter(r => UUID.test(r?.booking_id || "") && ["available", "accepted"].includes(r.state)).filter(r => {
      const key = r.booking_id.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(r => ({
      id: r.booking_id,
      reference: str(r.reservation_number, 100),
      pickup: timeFor(r.pickup_at),
      origin: str(r.origin_label, 500),
      destination: str(r.destination_label, 500),
      distanceMeters: Number.isSafeInteger(r.distance_meters) && r.distance_meters > 0 ? r.distance_meters : null,
      durationSeconds: Number.isSafeInteger(r.duration_seconds) && r.duration_seconds > 0 ? r.duration_seconds : null,
      service: r.service_type === "vehicle_only" ? "Acheminement de véhicule" : r.service_type === "personal_return" ? "Accompagnement d’une personne" : "",
      keyPickup: r.service_type==="vehicle_only"&&r.state==="accepted"&&["accepted","in_progress"].includes(r.booking_status)?{address:str(r.key_pickup_address,250),contact:str(r.key_pickup_contact,100),phone:str(r.key_pickup_phone,30)}:null,
      state: r.state,
      assignedByAdmin: r.assigned_by_admin === true,
      confirmed: ["accepted","in_progress"].includes(r.booking_status),
      cashPayment: r.payment_method==="cash_on_site" && Number.isInteger(r.estimated_price_cents)&&r.estimated_price_cents>0 ? {total:r.estimated_price_cents,paid:Number.isInteger(r.amount_paid_cents)?r.amount_paid_cents:0,status:r.payment_status} : null,
      avatarPath: typeof r.customer_avatar_path==="string"&&/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(r.customer_avatar_path)?r.customer_avatar_path:null,
      inProgress: r.booking_status === "in_progress",
      pickupValidated: r.pickup_validated === true,
      completed: r.booking_status === "completed",
      source: r.source === "club" || r.source === "ovr_club" ? "OVR Club" : "myOVR",
      confirmationPending: ["pending_validation", "under_review"].includes(r.booking_status)
    })).sort((a, b) => (a.pickup?.iso || "z").localeCompare(b.pickup?.iso || "z"));
  }
  window.createOvrMyovrRequests = function (client, onAccessLost, driverId) {
    const byId = id => document.getElementById(id);
    const nav = byId("driver-dash-requests-nav"), home = byId("driver-dash-requests-home");
    const nextCard=byId("driver-next-mission"),nextBody=byId("driver-next-mission-body"),nextOpen=byId("driver-next-mission-open"),nextConfirmed=byId("driver-next-confirmed");
    let nextMissionId=null,nextSignature="";
    const liveFeed=byId("driver-live-feed"),liveList=byId("driver-live-feed-list"),liveStatus=byId("driver-live-feed-status"),liveRefresh=byId("driver-live-feed-refresh");
    let feedSignature="",availableSignature="",acceptedSignature="";

    const countNav = byId("driver-dash-requests-nav-count"), countPanel = byId("driver-dash-requests-panel-count");
    const countHome = byId("driver-dash-requests-home-count"), open = byId("driver-dash-requests-open");
    const inbox = byId("driver-dash-requests-list"), courses = byId("driver-dash-accepted-list");
    const status = byId("driver-dash-requests-status"), retry = byId("driver-dash-requests-refresh");
    const missionsStatus=byId("driver-dash-missions-status"),missionsRefresh=byId("driver-dash-missions-refresh");
    const modal = byId("driver-myovr-new-request");
    const modalFields = byId("driver-myovr-new-request-detail"), modalStatus = byId("driver-myovr-new-request-status");
    const modalAccept = byId("driver-myovr-new-request-accept"), modalReject = byId("driver-myovr-new-request-reject"), modalLater = byId("driver-myovr-new-request-later");
    const heading = byId("driver-myovr-new-request-title");
    const modalViewAssigned = byId("driver-myovr-assigned-open");
    const manual = row => row?.state === "accepted" && row.assignedByAdmin && !row.inProgress && !row.completed;
    const assignmentStorageKey = UUID.test(driverId || "") ? "ovr-driver-manual-alert-v1:" + driverId.toLowerCase() : null;
    const acknowledged = new Set();
    if (assignmentStorageKey) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(assignmentStorageKey) || "[]");
        if (Array.isArray(saved)) for (const id of saved.slice(-200)) if (UUID.test(id)) acknowledged.add(id);
      } catch {}
    }
    function acknowledgeAssignment(id) {
      acknowledged.add(id);
      if (assignmentStorageKey) {
        try { sessionStorage.setItem(assignmentStorageKey, JSON.stringify([...acknowledged].slice(-200))); } catch {}
      }
    }
    let active = false, rows = [], pending = null, loading = false, ready = false, message = "", rejectedRefresh = false, interval = null;
    let assignedReady=false,assignedError=false,focusAssignedId=null,missionMessage="";
    let life = 0, decisions = 0, queued = false, channel = null, modalId = null, modalSignature = "", modalFeedback = null, followupObserver = null;
    const dismissed = new Set(), decided = new Set();
    let assignmentReading = null;
    const distanceFormat = new Intl.NumberFormat("fr-FR", {maximumFractionDigits:1});
    const ownFullscreen = Boolean(modal && modalViewAssigned && typeof modal.showModal === "function");
    function travelFacts(row) {
      const duration = row.durationSeconds ? Math.max(1, Math.ceil(row.durationSeconds / 60)) : null;
      const facts=el("dl","","driver-request-route driver-request-trip-facts");
      const distance=row.distanceMeters
        ? (row.distanceMeters < 1000 ? distanceFormat.format(row.distanceMeters) + " m" : distanceFormat.format(row.distanceMeters/1000) + " km")
        : "Non renseignée";
      const length=duration
        ? (duration < 60 ? duration + " min" : Math.floor(duration/60) + " h" + (duration%60 ? " " + String(duration%60).padStart(2,"0") : ""))
        : "Non renseignée";
      for(const [key,value] of [["Distance",distance],["Durée estimée",length]]){
        const fact=el("div");fact.append(el("dt",key),el("dd",value));facts.append(fact);
      }
      return facts;
    }
    function navigationFor(address, title) {
      const actions=el("span","","driver-navigation-actions");
      actions.setAttribute("role","group"); actions.setAttribute("aria-label","Navigation vers le point "+(title==="Départ"?"de départ":"d’arrivée"));
      const url=(base,params)=>{const u=new URL(base);for(const [key,value] of Object.entries(params))u.searchParams.set(key,value);return u.href;};
      const apps=[
        ["Waze","waze",url("https://waze.com/ul",{q:address,navigate:"yes"})],
        ["Google Maps","google-maps",url("https://www.google.com/maps/dir/",{api:"1",destination:address,travelmode:"driving",dir_action:"navigate"})],
        ["Apple Plans","apple-maps",url("https://maps.apple.com/",{daddr:address,dirflg:"d"})]
      ];
      for(const [name,icon,href] of apps){
        if(href.length>2048)continue;
        const link=el("a","","driver-navigation-app");link.href=href;link.target="_blank";link.rel="noopener noreferrer";
        link.title=name+" · "+title;link.setAttribute("aria-label","Ouvrir "+name+" vers "+(title==="Départ"?"le départ":"l’arrivée"));
        const image=el("img");image.src="/assets/navigation-"+icon+".png";image.alt="";image.width=32;image.height=32;
        link.append(image);actions.append(link);
      }
      return actions;
    }
    function routeFor(row, withNavigation=false) {
      const route = el("dl", "", "driver-request-route");
      for (const [title, address] of [["Départ", row.origin], ["Arrivée", row.destination]]) {
        const place = el("div");
        place.append(el("dt", title), el("dd", address || "Adresse non renseignée"));
        if(withNavigation&&row.state==="accepted"&&row.confirmed&&!row.completed&&address&&(title==="Départ"||(row.inProgress&&row.pickupValidated))) {
          place.classList.add("driver-navigation-place");place.append(navigationFor(address,title));
        }
        route.append(place);
      }
      return route;
    }
    function followupOpen() {
      return Boolean(document.querySelector("dialog.ovr-member-followup[open]"));
    }
    const photoUrls=new Map();
    function releasePortraits(all=false){for(const [node,url] of photoUrls){if(all||!node.isConnected){URL.revokeObjectURL(url);photoUrls.delete(node);}}}
    function clientPortrait(row){
      const wrap=el("span","OVR","driver-live-client-portrait");wrap.setAttribute("aria-label","Photo de profil non partagée");
      if(!row.avatarPath||row.source!=="myOVR")return wrap;
      const img=el("img");img.alt="Photo de profil du client";const current=life;
      void client.storage.from("my-ovr-avatars").download(row.avatarPath).then(r=>{
       if(r.error||!r.data||!active||life!==current||!wrap.isConnected||!rows.some(x=>x.id===row.id&&x.avatarPath===row.avatarPath))return;
       const url=URL.createObjectURL(r.data);photoUrls.set(img,url);img.onerror=()=>{URL.revokeObjectURL(url);photoUrls.delete(img);wrap.replaceChildren("OVR");};wrap.replaceChildren(img);wrap.removeAttribute("aria-label");img.src=url;
      }).catch(()=>{});
      return wrap;
    }
    function closePopup() {
      if (!ownFullscreen) return;
      if (modal.open) modal.close();
      modalId = null; modalSignature = "";
      modalStatus.textContent = "";
      modalFields.replaceChildren();releasePortraits();
    }
    function syncPopup() {
      if (!ownFullscreen || !active) return;
      if (document.getElementById('driver-trip-inspection')?.open===true || document.querySelector('[data-driver-panel="inspection"]')?.hidden===false || followupOpen() || assignmentReading !== null || document.visibilityState === "hidden") { closePopup(); return; }
      const homeFeedVisible=Boolean(liveFeed&&!liveFeed.hidden&&!liveFeed.closest("[data-driver-panel]")?.hidden);
      const missionsReading=document.querySelector('[data-driver-panel="missions"]')?.hidden===false||document.querySelector('[data-driver-panel="history"]')?.hidden===false;
      const mayShowOffer=!homeFeedVisible&&!missionsReading;
      let current = rows.find(row => row.id === modalId && (
        (mayShowOffer && row.state === "available" && !decided.has(row.id)) || (manual(row) && !acknowledged.has(row.id) && !decided.has(row.id))
      ));
      const newAssignment = !pending && rows.find(row => manual(row) && !acknowledged.has(row.id) && !decided.has(row.id));
      if (newAssignment && !manual(current)) current = newAssignment;
      if (!current) {
        closePopup();
        if(mayShowOffer)current = rows.find(row => row.state === "available" && !dismissed.has(row.id) && !decided.has(row.id));
      }
      if (!current) return;
      const sig = JSON.stringify(current);
      if (modalSignature !== sig) {
        const when = current.pickup ? "Prise en charge : " + current.pickup.label : "Horaire de prise en charge non renseigné";
        modalFields.replaceChildren(clientPortrait(current),el("p",when,"driver-request-popup-time"),routeFor(current),travelFacts(current));const cash=cashNote(current);if(cash)modalFields.append(cash);releasePortraits();
        if (current.assignedByAdmin) modalFields.prepend(el("p","Attribuée par OVR","driver-request-popup-assign"));
        if (current.confirmationPending) modalFields.append(el("p","Confirmation client en attente","driver-request-confirmation"));
        modalSignature = sig;
      }
      const changed = modalId !== current.id;
      modalId = current.id;
      const assigned = manual(current);
      modal.dataset.assignment = assigned ? "manual" : "offer";
      heading.textContent = assigned ? "Course attribuée par OVR" : "Nouvelle demande de course myOVR";
      modalAccept.hidden = modalReject.hidden = assigned;
      modalViewAssigned.hidden = !assigned;
      modalLater.textContent = assigned ? "Fermer" : "Voir les demandes";
      modalStatus.textContent = !assigned && modalFeedback?.id === current.id ? modalFeedback.text : "";
      modalAccept.disabled = modalReject.disabled = Boolean(pending);
      modalLater.disabled = modalViewAssigned.disabled = Boolean(pending);
      if (!modal.open) {
        try { modal.showModal(); heading.focus({preventScroll:true}); }
        catch { closePopup(); }
      } else if (changed) heading.focus({preventScroll:true});
    }
    function viewRequests() {
      if (pending || !active) return;
      for (const row of rows) if (row.state === "available") dismissed.add(row.id);
      closePopup();
      nav.click();
    }
    function completeAssignmentAlert(openCourse) {
      if (!active || pending) return;
      const row = rows.find(item => item.id === modalId && manual(item));
      if (!row) return;
      acknowledgeAssignment(row.id);
      closePopup();
      if (openCourse) {
        // Let the driver read the selected card before presenting a queued alert.
        assignmentReading = setTimeout(() => { assignmentReading = null; syncPopup(); }, 8000);
        (byId("driver-dash-missions-nav")||nav).click();
        const card = courses.querySelector('[data-driver-booking-id="' + row.id + '"]');
        card?.focus({preventScroll:true});
        card?.scrollIntoView({block:"nearest"});
      } else syncPopup();
    }
    const dismissPopup = () => modal.dataset.assignment === "manual" ? completeAssignmentAlert(false) : viewRequests();
    if (ownFullscreen) {
      modalAccept.addEventListener("click", () => respond(modalId, "accept", modalAccept));
      modalReject.addEventListener("click", () => respond(modalId, "reject", modalReject));
      modalViewAssigned.addEventListener("click", () => completeAssignmentAlert(true));
      modalLater.addEventListener("click", dismissPopup);
      modal.addEventListener("cancel", event => {event.preventDefault();dismissPopup();});
    }
    const openedMaps = new Set();
    const setStatus = s => { if (status.textContent !== s) status.textContent = s; };
    const contactTimers=new Map();
    function clearContact(card){
      const timeout=contactTimers.get(card);if(timeout)clearTimeout(timeout);contactTimers.delete(card);
      const link=card.querySelector("[data-driver-client-contact]");if(link){link.removeAttribute("href");link.setAttribute("aria-disabled","true");link.title="Contact indisponible pour cette course";}
    }
    function clearContacts(){for(const card of contactTimers.keys())clearContact(card);}
    function addContact(card,row){
      const link=el("a","Contacter mon client","driver-request-button driver-request-primary driver-client-call");
      link.dataset.driverClientContact="";link.setAttribute("role","link");link.setAttribute("aria-disabled","true");link.title="Vérification du numéro pour l’appel";
      let expiry=0,loadingContact=false;
      const eligible=()=>active&&!assignedError&&rows.some(r=>r.id===row.id&&r.state==="accepted"&&r.confirmed&&!r.completed);
      async function prepareContact(openAfter=false){
        if(!eligible()||loadingContact)return;
        loadingContact=true;const current=life;
        try{
          const {data,error}=await client.rpc("ovr_driver_myovr_customer_contact",{p_booking_id:row.id});
          if(!eligible()||life!==current||!card.isConnected)return;
          expiry=Date.parse(data?.expires_at);const phone=str(data?.phone,20);
          if(error||data?.status!=="available"||!Number.isFinite(expiry)||expiry<=Date.now()||!/^\+[1-9]\d{6,14}$/.test(phone))throw Error();
          link.href="tel:"+phone;link.removeAttribute("aria-disabled");link.title="Appeler mon client";
          contactTimers.set(card,setTimeout(()=>clearContact(card),Math.min(expiry-Date.now()+10,2147483647)));
          if(openAfter)window.location.href=link.href;
        }catch{if(eligible()&&card.isConnected){clearContact(card);link.title="Numéro indisponible. Réessayer";}}
        finally{loadingContact=false;}
      }
      link.addEventListener("click",event=>{
        if(!eligible()){event.preventDefault();clearContact(card);return;}
        if(link.hasAttribute("href")&&Date.now()<expiry)return; // A native tel: link preserves the click gesture on mobile.
        event.preventDefault();void prepareContact(true);
      });
      card.append(link);queueMicrotask(()=>{if(card.isConnected)void prepareContact();});
    }
    function openInspection(row){if(!active||assignedError||!row.confirmed||row.source!=="myOVR"||!rows.some(r=>r.id===row.id&&r.state==="accepted"&&r.confirmed))return;closePopup();window.OVRDriverTripInspection?.open(row.id,client,driverId,()=>{void refresh();});}
    function inspectionButton(row){const b=action(row.inProgress?"Terminer le processus de prise en charge":"Commencer le processus de prise en charge","driver-request-button driver-request-primary trip-entry");b.addEventListener("click",()=>openInspection(row));return b;}
    function cashNote(row){if(!row.cashPayment)return null;const p=row.cashPayment,due=Math.max(0,p.total-p.paid),amount=(due/100).toLocaleString("fr-FR",{style:"currency",currency:"EUR"});return el("p",due>0?"Paiement en espèces à la prise en charge : "+amount+" à encaisser.":"Paiement en espèces enregistré.","driver-request-confirmation driver-cash-note");}
    function card(row, compact=false) {
      const result = el("article", "", "myovr-card driver-request-card");
      if (row.state === "accepted") { result.dataset.driverBookingId = row.id; result.dataset.missionStatus=row.completed?"completed":row.inProgress?"in-progress":row.confirmationPending?"pending":"accepted";result.tabIndex = -1; }
      const header = el("div", "", "driver-request-card-header");
      const identity=el("div","","driver-live-client-identity");if(!row.completed)identity.append(clientPortrait(row));identity.append(el("h3", row.reference || "Course "+row.source));header.append(identity);
      header.append(el("span", row.completed ? "Course terminée" : row.inProgress ? "Course en cours" : row.assignedByAdmin ? "Attribuée par OVR" : row.state === "accepted" ? "Acceptée" : "Nouvelle demande", "driver-request-chip"));
      if (row.state === "accepted") header.lastElementChild.dataset.state = result.dataset.missionStatus;
      result.append(header);
      if(compact)result.append(el("p", row.source, "driver-feed-source"));
      const schedule = el("p", "", "driver-request-schedule");
      if (row.pickup) {
        const date = el("time", row.pickup.label); date.dateTime = row.pickup.iso; schedule.append("Prise en charge : ", date);
      } else schedule.textContent = "Heure de prise en charge non renseignée";
      if (row.service) schedule.append(" · " + row.service);
      result.append(schedule);
      if(row.completed){result.append(travelFacts(row));return result;} // Read-only, no customer details, links or process actions.
      if (row.confirmationPending) result.append(el("p", "Confirmation client en attente", "driver-request-confirmation"));
      result.append(routeFor(row,!compact),travelFacts(row));const cash=cashNote(row);if(cash)result.append(cash);
      if(row.keyPickup&&row.keyPickup.contact&&row.keyPickup.address){
        const keys=el("section","","driver-request-route");keys.append(el("h4","Remise des clés du véhicule"),el("p",row.keyPickup.contact),el("p",row.keyPickup.address));
        if(row.keyPickup.phone){const dial=row.keyPickup.phone.replace(/[^+0-9]/g,"");if(/^\+?[0-9]{8,15}$/.test(dial)){const call=el("a","Appeler la personne qui remet les clés","driver-request-button driver-request-secondary");call.href="tel:"+dial;keys.append(call);}}
        if(!compact&&!row.inProgress)keys.append(navigationFor(row.keyPickup.address,"Départ"));result.append(keys);
      }
      const links = routeUrls(row.origin, row.destination);
      if (links.length && !compact && row.state!=="accepted") {
        const maps = el("details", "", "driver-request-maps");
        maps.append(el("summary", "Aperçu du trajet"));
        if (openedMaps.has(row.id)) maps.open = true;
        maps.addEventListener("toggle", () => {
          if (!maps.isConnected) return;
          if (maps.open) openedMaps.add(row.id); else openedMaps.delete(row.id);
        });
        maps.append(el("p", "Les adresses sont transmises à l’application choisie uniquement au clic. Waze vous propose un point à la fois, depuis votre position actuelle."));
        const buttons = el("div", "", "driver-request-map-actions");
        for (const [label, href] of links) {
          const preview = action(label, "driver-request-button driver-request-secondary");
          preview.addEventListener("click", () => {
            if (active) window.open(href, "_blank", "noopener,noreferrer");
          });
          buttons.append(preview);
        }
        maps.append(buttons);
        result.append(maps);
      }
      if (row.state === "accepted" && row.confirmed && !compact) {addContact(result,row);if(row.source==="myOVR")result.append(inspectionButton(row));}
      if (row.state === "available") {
        const controls = el("div", "", "driver-request-actions");
        for (const [label, decision, style] of [["Accepter", "accept", "driver-request-primary"], [compact?"Passer":"Refuser", "reject", "driver-request-secondary"]]) {
          const button = action(label, "driver-request-button " + style);
          button.disabled = Boolean(pending);
          if (row.reference) button.setAttribute("aria-label", label + " la course " + row.reference);
          button.addEventListener("click", () => respond(row.id, decision, button));
          controls.append(button);
        }
        result.append(controls);
      }
      return result;
    }
    const nextDateFormat=new Intl.DateTimeFormat("fr-FR",{weekday:"long",day:"numeric",month:"long",hour:"2-digit",minute:"2-digit",timeZone:"Europe/Paris"});
    function renderNext(){
      if(!nextCard)return;
      const upcoming=assignedReady&&!assignedError?(rows.find(row=>row.state==="accepted"&&row.inProgress&&row.pickup)||rows.find(row=>row.state==="accepted"&&row.confirmed&&row.pickup)):null;
      const signature=JSON.stringify(upcoming||{loading:!assignedReady&&loading,error:assignedError,ready:assignedReady});
      if(signature===nextSignature)return;
      nextSignature=signature;nextMissionId=upcoming?.id||null;
      nextConfirmed.hidden=!upcoming;nextOpen.hidden=!upcoming;
      if(!upcoming){
        nextBody.replaceChildren(el("p",assignedError?"Impossible d’actualiser vos missions. Ouvrez Mes réservations pour réessayer.":!assignedReady?"Chargement de votre prochaine mission…":"Aucune mission confirmée à venir pour le moment.","driver-next-empty"));return;
      }
      const date=nextDateFormat.format(new Date(upcoming.pickup.iso));
      const time=el("time",date.charAt(0).toUpperCase()+date.slice(1),"driver-next-date");
      time.dateTime=upcoming.pickup.iso;
      const details=el("div","","driver-next-route");
      details.append(routeFor(upcoming),travelFacts(upcoming));
      nextBody.replaceChildren(el("p","Date et heure de prise en charge","driver-next-label"),time,details);
      if(upcoming.service)nextBody.append(el("p",upcoming.service,"driver-next-service"));const cash=cashNote(upcoming);if(cash)nextBody.append(cash);
      if(upcoming.source==="myOVR"){nextBody.append(el("p",upcoming.inProgress?"Finalisez le processus à votre arrivée.":"Avant le départ, complétez le processus obligatoire de prise en charge.","trip-reminder"),inspectionButton(upcoming));}
    }
    nextOpen?.addEventListener("click",()=>{
      if(!active||!nextMissionId)return;
      const id=nextMissionId;(byId("driver-dash-missions-nav")||nav).click();
      const selected=courses.querySelector('[data-driver-booking-id="'+id+'"]');
      selected?.focus({preventScroll:true});selected?.scrollIntoView({block:"nearest"});
    });
    function renderFeed(available,busy){
      if(!liveFeed)return;
      liveRefresh.disabled=loading||Boolean(pending);
      const text=message|| (rejectedRefresh?"Actualisation indisponible. Réessayez.":ready?(available.length>0?available.length+" demande"+(available.length===1?"":"s")+" en cours":""): "Chargement des demandes…");
      if(liveStatus.textContent!==text)liveStatus.textContent=text;
      const signature=JSON.stringify({available,ready,pending,rejectedRefresh,busy});
      if(signature===feedSignature)return;
      feedSignature=signature;
      // Do not allow acting on a stale offer after a failed refresh.
      if(rejectedRefresh){liveList.replaceChildren(el("p","Les demandes vont réapparaître après actualisation.","driver-feed-empty"));return;}
      liveList.replaceChildren(...available.map(row=>card(row,true)));
      if(ready&&!available.length)liveList.append(liveEmpty(busy));
    }
    function render() {
      if (!active) return;
      renderNext();
      const accepted = rows.filter(r => r.state === "accepted");
      const busy=accepted.some(row=>!row.completed);
      const available = busy||assignedError?[]:rows.filter(r => r.state === "available" && !decided.has(r.id));
      renderFeed(available,busy);
      const count = ready && !rejectedRefresh ? String(available.length) : "—";
      countNav.textContent = countPanel.textContent = count;
      const display = available.length === 0 ? "Aucune demande en cours pour le moment." : available.length === 1 ? "1 demande en cours" : available.length + " demandes en cours";
      nav.setAttribute("aria-label", ready&&!rejectedRefresh ? "Live, " + display : "Live");
      countHome.textContent = ready&&!rejectedRefresh ? display : loading ? "Chargement des demandes…" : "Compteur indisponible.";
      const aSig=JSON.stringify({available,ready,pending,rejectedRefresh,busy});
      if(aSig!==availableSignature){
        availableSignature=aSig;inbox.replaceChildren(...(rejectedRefresh?[]:available.map(row=>card(row))));
        if(rejectedRefresh)inbox.append(el("p","Actualisation indisponible. Réessayez.","driver-request-empty"));
        else if(ready&&!available.length)inbox.append(liveEmpty(busy));
      }
      const cSig=JSON.stringify({accepted,assignedReady,assignedError});
      if(cSig!==acceptedSignature){
        acceptedSignature=cSig;
        const focusedAssignment = courses.contains(document.activeElement) ? document.activeElement?.dataset.driverBookingId : null;
        clearContacts();
        courses.replaceChildren(...(assignedError?[]:accepted.map(row=>card(row))));
        if (UUID.test(focusedAssignment || "")) courses.querySelector('[data-driver-booking-id="' + focusedAssignment + '"]')?.focus({preventScroll:true});
        if(assignedError)courses.append(el("p","Impossible de charger vos réservations. Actualisez pour réessayer.","driver-request-empty"));
        else if(!assignedReady)courses.append(el("p","Chargement de vos réservations…","driver-request-empty"));
        else if(!accepted.length)courses.append(el("p","Aucune course attribuée pour le moment.","driver-request-empty"));
      }
      if(missionsRefresh)missionsRefresh.disabled=loading||Boolean(pending);
      if(missionsStatus)missionsStatus.textContent=assignedError?"Les réservations n’ont pas pu être actualisées.":focusAssignedId&&assignedReady&&!accepted.some(r=>r.id===focusAssignedId)?"La course a été acceptée. Son attribution reste à actualiser.":missionMessage;
      if(focusAssignedId&&!assignedError&&assignedReady&&!document.querySelector('[data-driver-panel="missions"]')?.hidden){
        const selected=courses.querySelector('[data-driver-booking-id="'+focusAssignedId+'"]');
        if(selected){focusAssignedId=null;selected.focus({preventScroll:true});selected.scrollIntoView({block:"nearest"});}
      }
      retry.disabled = loading || Boolean(pending);
      if (loading&&!ready) setStatus(message || "Chargement des demandes…");
      else if (rejectedRefresh) setStatus(message ? message + " L’actualisation n’a pas abouti. Réessayez." : "Chargement impossible. Actualisez pour réessayer.");
      else setStatus(message);
      syncPopup();releasePortraits();
    }
    async function refresh() {
      if (!active) return;
      if (loading || pending) {queued = true;return;}
      const current = life, snapshot = decisions;
      loading = true;
      render();
      try {
        const [offersResult,assignedResult]=await Promise.allSettled([
          Promise.resolve().then(()=>client.rpc("ovr_driver_myovr_requests")),
          Promise.resolve().then(()=>client.rpc("ovr_driver_myovr_assigned_missions"))
        ]);
        if (!active || current !== life) return;
        if ([offersResult,assignedResult].some(r=>r.status==="fulfilled"&&r.value?.error?.code==="42501")){lostAccess();return;}
        if (pending || decisions!==snapshot){queued=true;return;}
        let offers=[],assigned=[];
        try{
          if(offersResult.status!=="fulfilled"||offersResult.value.error)throw Error();
          offers=parse(offersResult.value.data).filter(r=>r.state==="available");
          ready=true;rejectedRefresh=false;
        }catch{ready=false;rejectedRefresh=true;}
        try{
          if(assignedResult.status!=="fulfilled"||assignedResult.value.error)throw Error();
          assigned=parse(assignedResult.value.data).filter(r=>r.state==="accepted").sort((a,b)=>Number(a.completed)-Number(b.completed)||Number(b.inProgress)-Number(a.inProgress)||(a.completed?(b.pickup?.iso||"").localeCompare(a.pickup?.iso||""):(a.pickup?.iso||"z").localeCompare(b.pickup?.iso||"z")));
          assignedReady=true;assignedError=false;
        }catch{assignedReady=false;assignedError=true;}
        const realAssignments=new Set(assigned.map(r=>r.id));
        rows=[...assigned,...(assigned.some(r=>!r.completed)||assignedError?[]:offers.filter(r=>!realAssignments.has(r.id)))];
        const visibleIds = new Set(rows.map(r => r.id));
        for (const id of openedMaps) if (!visibleIds.has(id)) openedMaps.delete(id);
      } catch {
        if (!active || current !== life) return;
        rows=[];ready=assignedReady=false;rejectedRefresh=assignedError=true;
      } finally {
        if (active && current === life) {
          loading = false;
          render();
          if (queued && !pending) {queued=false;void refresh();}
        }
      }
    }
    async function respond(id, decision, button) {
      if (!active || rejectedRefresh || pending || !id || decided.has(id) || !rows.some(r => r.id === id && r.state === "available")) return;
      const current = life;
      pending = id;
      decisions++;
      message = decision === "accept" ? "Acceptation en cours…" : "Refus en cours…";
      modalFeedback = {id, text: message};
      if (document.activeElement === button && button !== modalAccept && button !== modalReject) status.focus({ preventScroll: true });
      render();
      let resolved = false,navigateAssigned=false;
      try {
        const { data, error } = await client.rpc("ovr_driver_respond_myovr_request", { p_booking_id: id, p_decision: decision });
        if (!active || current !== life) return;
        if (error?.code === "42501") { lostAccess(); return; }
        if (error || !["accepted", "rejected", "unavailable"].includes(data?.state)) throw error || Error("Unexpected decision response");
        decided.add(id);
        modalFeedback = null;
        resolved = true;
        if (data.state === "accepted") {
          // Server acceptance is authoritative, but never synthesize an assigned
          // card using stale data from the offer. Reload the owner-only list.
          rows = rows.filter(row=>row.id!==id);navigateAssigned=true;focusAssignedId=id;
          assignedReady=false;assignedError=false;
          message = data.booking_status==="accepted"?"Course validée et attribuée. Le client va recevoir sa confirmation.":"Cette course vous est attribuée.";missionMessage=message;
        } else {
          rows = rows.filter(row => row.id !== id);
          message = data.state === "rejected" ? "Vous avez refusé cette demande." : "Cette course est déjà prise ou n’est plus disponible.";
        }
      } catch {
        if (active && current === life) {
          message = "Impossible de confirmer votre choix. Réessayez.";
          modalFeedback = {id, text: message};
        }
      } finally {
        if (active && current === life) {
          pending = null;
          if (resolved && modalId === id) closePopup();
          if(navigateAssigned){
            if(assignmentReading!==null)clearTimeout(assignmentReading);
            assignmentReading=setTimeout(()=>{assignmentReading=null;syncPopup();},8000);
            const target=byId("driver-dash-missions-nav");if(target)target.click();else void refresh();
          }
          render();
          if (resolved || queued) { queued = false;void refresh(); }
        }
      }
    }
    const foreground = () => { if (document.visibilityState === "visible") refresh(); else {closePopup();clearContacts();} };
    function stop() {
      active = false;
      life++;
      if (interval !== null) clearInterval(interval);
      interval = null;
      if(assignmentReading !== null) clearTimeout(assignmentReading);
      assignmentReading = null;
      if(channel){try{void client.removeChannel(channel);}catch{}channel=null;}
      followupObserver?.disconnect();followupObserver=null;
      closePopup();
      clearContacts();releasePortraits(true);openedMaps.clear();dismissed.clear();decided.clear();
      pending=null;loading=false;queued=false;message="";modalFeedback=null;rejectedRefresh=false;
      assignedReady=assignedError=false;focusAssignedId=null;missionMessage="";if(missionsStatus)missionsStatus.textContent="";
      rows = [];
      ready = false;
      nav.hidden = home.hidden = true;
      if(liveFeed){liveFeed.hidden=true;liveList.replaceChildren();feedSignature="";}
      if(nextCard){nextCard.hidden=true;nextBody.replaceChildren();nextOpen.hidden=true;nextConfirmed.hidden=true;nextSignature="";nextMissionId=null;}
      document.querySelector('[data-driver-panel="requests"]').hidden = true;
      inbox.replaceChildren();
      courses.replaceChildren();
      availableSignature=acceptedSignature="";
      setStatus("");
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
    }
    function lostAccess() {
      stop();
      if (typeof onAccessLost === "function") onAccessLost();
    }
    liveRefresh?.addEventListener("click",()=>{message="";refresh();});
    retry.addEventListener("click", () => { message = ""; refresh(); });
    missionsRefresh?.addEventListener("click",()=>{missionMessage="";void refresh();});
    open.addEventListener("click", () => nav.click());
    return {
      start() {
        if (active) return;
        active = true;
        nav.hidden = home.hidden = false;
        if(nextCard)nextCard.hidden=false;
        if(liveFeed)liveFeed.hidden=false;
        document.addEventListener("visibilitychange", foreground);
        window.addEventListener("focus", foreground);
        let tick=0;
        interval=setInterval(()=>{
          if(document.visibilityState!=="visible")return;
          const homeVisible=!document.querySelector('[data-driver-panel="home"]')?.hidden;
          const liveVisible=!document.querySelector('[data-driver-panel="requests"]')?.hidden;
          const missionsVisible=!document.querySelector('[data-driver-panel="missions"]')?.hidden;
          const availableNow=liveFeed?.dataset.online!=="false";
          if(missionsVisible||(availableNow&&(homeVisible||liveVisible))||++tick%4===0)foreground();
        },3000);
        if(ownFullscreen&&typeof MutationObserver==="function"){
          followupObserver=new MutationObserver(mutations=>{
            if(mutations.some(mutation=>mutation.target instanceof HTMLDialogElement&&mutation.target.classList.contains("ovr-member-followup") ||
              [...mutation.addedNodes,...mutation.removedNodes].some(node=>node instanceof HTMLDialogElement&&node.classList.contains("ovr-member-followup"))))syncPopup();
          });
          followupObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open"]});
        }
        if(typeof client.channel==="function"){
          try{
            const current=life;
            channel=client.channel("ovr-driver-inbox-signal")
              .on("postgres_changes",{event:"UPDATE",schema:"public",table:"ovr_driver_inbox_signal"},()=>{
                if(active&&current===life&&document.visibilityState==="visible")void refresh();
              }).subscribe();
          }catch{channel=null;}
        }
        refresh();
      },
      refresh,
      stop
    };
  };
})();
