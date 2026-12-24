(function () {
  const client = window.ovrSupabase;
  const gate = document.getElementById("club-gate");
  const workspace = document.getElementById("professional-workspace");
  const notice = document.getElementById("club-notice");
  if (!gate || !workspace) return;

  let user = null;
  let business = null;
  let channel = null;
  let loading = false;
  const quoteSelect = "id,request_id,quote_number,quote_kind,status,fixed_ht_cents,variable_ht_cents,company_variable_ht_cents,subtotal_ht_cents,snapshot,created_at,event_requests(request_type,status,company_finalized_at,event_name,event_type,event_date,start_time,end_time,venue,contact_name,contact_email,contact_phone,participant_count,potential_clients,additional_info,service_codes,requested_driver_count,funding_model,funding_config,ride_counts)";
  const downloadedQuotes = new Set();
  const linkedRequest = quote => Array.isArray(quote?.event_requests) ? quote.event_requests[0] : quote?.event_requests;
  const isMobilisation = quote => quote?.snapshot?.document_scope === "mobilisation_only";
  const clubRequestStates = {
    draft:["draft","Brouillon · À envoyer","OVR n’a pas encore reçu votre demande."],
    submitted:["pending","En attente de validation par OVR","Votre demande a été transmise. Nos équipes vous répondront sous 24 heures."],
    under_review:["pending","En cours d’étude par OVR","Nos équipes examinent votre demande."],
    accepted:["accepted","Validée par OVR","Votre demande de prestation est confirmée."],
    declined:["closed","Refusée par OVR","Votre demande n’a pas été acceptée."],
    cancelled:["closed","Demande annulée","Cette demande n’est plus active."]
  };
  function requestBadge(request,details=false){
    const [state,label,description]=Object.hasOwn(clubRequestStates,request?.status)
      ? clubRequestStates[request.status] : ["unknown","Statut indisponible",""];
    return `<span class="ovrclub-request-badge ovrclub-request-badge--${state}">${label}</span>${details&&description?`<p class="ovrclub-request-status-note">${description}</p>`:""}`;
  }

  async function downloadMobilisation(quote) {
    if (!linkedRequest(quote)) throw new Error("Dossier événement introuvable.");
    const {data:bank,error:bankError}=await client.rpc("ovrclub_quote_bank_details",{p_quote_id:quote.id});
    if(bankError)throw new Error("Les coordonnées bancaires du devis sont indisponibles.");
    await window.OVRClubQuotePDF.download(quote,linkedRequest(quote),business || {},bank);
    downloadedQuotes.add(quote.id);
    for (const card of document.querySelectorAll("[data-club-quote-confirmation]")) {
      if (card.dataset.clubQuoteConfirmation===quote.id && card.dataset.confirmed!=="true" && card.dataset.deferred!=="true") {
        card.querySelector("[data-club-quote-ask]").hidden=false;
      }
    }

  }
  function bindQuoteConfirmation(node, quote) {
    const yes=node.querySelector("[data-club-quote-yes]");
    const no=node.querySelector("[data-club-quote-no]");
    const ask=node.querySelector("[data-club-quote-ask]");
    const banner=window.OVRClubRequestBanner?.();
    if(banner)ask.append(banner);
    const restore=node.querySelector("[data-club-quote-restore]");
    const state=node.querySelector("[data-club-quote-state]");
    const advance=node.querySelector("[data-club-quote-continue]");
    let inviteState=null;
    function openInvitation(){
      if(!inviteState)return;
      window.OVRClubFinalization?.open({client,quote,request:linkedRequest(quote),business,status:inviteState,showShare:true,returnFocus:advance,onFinalized:()=>loadDashboard()});
    }
    advance.addEventListener("click",openInvitation);
    ask.hidden=!downloadedQuotes.has(quote.id);
    function showInvitation(data,open=false) {
      if (!data || !node.isConnected) return;
      inviteState=data;
      if(data.confirmed_at) node.dataset.confirmed="true";
      let href;
      try{href=data.href ? new URL(data.href,location.origin) : null;}catch{}
      const linkValid=href&&href.origin===location.origin&&/^\/espace-personnel(?:\.html)?$/.test(href.pathname);
      if (linkValid || (data.confirmed_at&&data.finalized_at)) {
        ask.hidden=true; restore.hidden=true; advance.hidden=false;
        state.textContent=linkValid
          ? (data.finalized_at?"Lien à partager avec vos salariés pour votre événement.":"Lien à partager avec vos salariés après l’envoi final de votre demande.")
          : "Le lien d’invitation n’est plus actif.";
        state.classList.toggle("ovrclub-invite-highlight",Boolean(linkValid));
        advance.textContent=linkValid?"Ouvrir le lien à partager":"Voir la confirmation";
        if(open)openInvitation();
      } else if (data.confirmed_at) {
        ask.hidden=true; restore.hidden=true; advance.hidden=true;
        state.classList.remove("ovrclub-invite-highlight");
        state.textContent="Devis confirmé. Le lien d’invitation n’est plus actif.";
      }
    }
    yes.addEventListener("click", async () => {
      if (yes.disabled) return;
      yes.disabled = no.disabled = true;
      state.textContent="Confirmation en cours…";
      try {
        const { data,error }=await client.rpc("ovrclub_confirm_quote_and_get_event_invite",{p_quote_id:quote.id});
        if(error || !data?.confirmed_at) throw new Error("Confirmation non enregistrée.");
        showInvitation(data,true);
      } catch {
        if(node.isConnected) state.textContent="La confirmation n’a pas abouti. Réessayez dans quelques instants.";
      } finally {yes.disabled = no.disabled = false;}
    });
    no.addEventListener("click",()=>{
      node.dataset.deferred="true";
      ask.hidden=true; restore.hidden=false;
      state.textContent="Devis conservé sans confirmation.";
    });
    restore.addEventListener("click",()=>{
      node.dataset.deferred="false";
      restore.hidden=true;ask.hidden=false;state.textContent="";yes.focus();
    });
    client.rpc("ovrclub_get_event_invitation",{p_quote_id:quote.id})
      .then(({data,error})=>{if(!error&&data?.confirmed_at)showInvitation(data);})
      .catch(()=>{});
  }
  async function downloadCreatedQuote(result) {
    if (!result?.quote_id || result.quote_kind !== "preliminary_estimate") return false;
    const { data: quote, error } = await client.from("professional_quotes").select(quoteSelect).eq("id",result.quote_id).eq("business_id",business.id).single();
    if (error || !isMobilisation(quote)) return false;
    await downloadMobilisation(quote);
    return true;
  }

  const loginUrl = new URL("/espace-professionnel.html", location.origin);
  const safe = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const formValues = (form) => Object.fromEntries(new FormData(form).entries());
  const setValues = (form, values) => Object.entries(values || {}).forEach(([key, value]) => { const field = form?.elements.namedItem(key); if (field) field.value = value || ""; });
  const statusText = (value) => ({ pending: "En attente de validation", approved: "Compte validé", rejected: "Compte refusé", suspended: "Compte suspendu", needs_information: "Informations complémentaires demandées" })[value] || value;

  function showGate(text, isError = false) {
    gate.hidden = false;
    gate.innerHTML = `<img src="assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><p${isError ? ' class="is-error"' : ""}>${safe(text)}</p><a class="button button-gold" href="/espace-professionnel.html">Retour à la connexion</a>`;
    workspace.hidden = true;
  }
  function showMessage(text, isError = false) {
    if (!notice) return;
    notice.textContent = text;
    notice.classList.toggle("is-error", isError);
    notice.classList.toggle("is-success", !isError);
  }
  const approvalWelcome = document.getElementById("club-approved-welcome");
  let approvalAccountId;
  const dismissedApprovalAccounts = new Set();
  const approvalStorageKey = (userId) => "ovrclub.approval-welcome.v1." + userId;
  approvalWelcome?.querySelector("[data-club-dismiss-approval]")?.addEventListener("click", () => {
    if (!approvalAccountId) return;
    dismissedApprovalAccounts.add(approvalAccountId);
    try { window.localStorage.setItem(approvalStorageKey(approvalAccountId), "dismissed"); } catch { /* optional browser storage */ }
    approvalWelcome.hidden = true;
    const heading = document.getElementById("welcome-title");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  });
  function showApprovalWelcome(status, userId) {
    if (!approvalWelcome || !userId) return;
    approvalAccountId = userId;
    const storageKey = approvalStorageKey(userId);
    if (status !== "approved") {
      approvalWelcome.hidden = true;
      dismissedApprovalAccounts.delete(userId);
      try { window.localStorage.removeItem(storageKey); } catch { /* optional browser storage */ }
      return;
    }
    let dismissed = dismissedApprovalAccounts.has(userId);
    try { dismissed ||= window.localStorage.getItem(storageKey) === "dismissed"; } catch { /* optional browser storage */ }
    approvalWelcome.hidden = dismissed;
  }
  function redirectToLogin(reason) {
    if (reason) loginUrl.searchParams.set(reason, "1");
    location.replace(loginUrl.href);
  }
  const rideStatusLabels={
    response_pending:"Réponse attendue",details_pending:"Trajet à compléter",not_participating:"Ne participera pas",
    awaiting_estimate:"En attente d’estimation",awaiting_payment:"Paiement salarié en attente",
    awaiting_ovr_validation:"En attente de validation par OVR"
  };
  const employeeFollowup=document.getElementById("club-employee-followup");
  const employeeFeedback=document.getElementById("club-followup-feedback");
  const employeeRefresh=document.getElementById("club-followup-refresh");
  let employeeFetchPending=false;
  async function loadEmployeeFollowup(){
    if(!employeeFollowup||employeeFetchPending)return;
    if(business?.status!=="approved"){employeeFollowup.textContent="Le suivi sera disponible après validation de votre entreprise.";return;}
    employeeFetchPending=true;employeeRefresh.disabled=true;employeeFeedback.textContent="Actualisation…";
    try{
      const {data,error}=await client.rpc("ovrclub_employer_event_followup");
      if(error||!Array.isArray(data))throw new Error();
      const formatter=new Intl.DateTimeFormat("fr-FR",{timeZone:"Europe/Paris",dateStyle:"short",timeStyle:"short"});
      const day=new Intl.DateTimeFormat("fr-FR",{timeZone:"Europe/Paris",dateStyle:"long"});
      employeeFollowup.innerHTML=data.length?data.map(event=>{
        const date=event.event_date?day.format(new Date(event.event_date+"T12:00:00Z")):"Date à préciser";
        const roster=Array.isArray(event.participants)?event.participants:[];
        const people=roster.map(person=>{
          const name=[person.first_name,person.last_name].filter(Boolean).join(" ")||"Nom non renseigné";
          const at=person.pickup_at?formatter.format(new Date(person.pickup_at)):"Non renseignée";
          return `<tr><td>${safe(name)}</td><td>${safe(at)}</td><td><span class="ovrclub-request-badge">${safe(Object.hasOwn(rideStatusLabels,person.state)?rideStatusLabels[person.state]:"Statut indisponible")}</span></td></tr>`;
        }).join("");
        return `<article class="myovr-card ovrclub-employee-event"><p class="myovr-eyebrow">${safe(date)}</p><h2>${safe(event.event_name||"Événement")}</h2>${requestBadge({status:event.event_status})}<dl class="ovrclub-employee-counts"><div><dt>Comptes rattachés via le lien</dt><dd>${Number(event.registered)||0}</dd></div><div><dt>Pré-réservations de trajet</dt><dd>${Number(event.requested)||0}</dd></div></dl>${people?`<div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Salarié</th><th>Prise en charge demandée</th><th>Statut du trajet</th></tr></thead><tbody>${people}</tbody></table></div>`:"<p>Aucun salarié n’a encore confirmé sa participation à cet événement.</p>"}</article>`;
      }).join(""):"<article class='myovr-card'><p>Aucun événement avec un lien salarié actif ou déjà partagé pour le moment.</p></article>";
      employeeFeedback.textContent="";
    }catch{employeeFeedback.textContent="Le suivi n’a pas pu être chargé. Réessayez.";}
    finally{employeeFetchPending=false;employeeRefresh.disabled=false;}
  }
  employeeRefresh?.addEventListener("click",loadEmployeeFollowup);

  const secondary = document.getElementById("club-secondary-email");
  let secondaryToken = null;
  let secondaryBusy = false;
  function secondaryStatus(text,error=false) {
    const target=secondary?.querySelector("[data-secondary-status]");
    if(target){target.textContent=text;target.classList.toggle("is-error",error);}
  }
  async function loadSecondaryEmail() {
    if(!secondary||!user||secondaryBusy)return;
    const owner=user.id;
    try{
      const {data,error}=await client.rpc("ovrclub_secondary_email");
      if(user?.id!==owner)return;
      if(error)throw error;
      secondary.querySelector("[data-secondary-current]").textContent=data?.email ? "Adresse vérifiée : "+data.email : "Aucune adresse secondaire vérifiée.";
      secondary.querySelector("[data-secondary-remove]").hidden=!data?.email;
      if(!secondaryToken)secondary.querySelector("[data-secondary-start]").hidden=false;
    } catch {secondaryStatus("L’adresse secondaire n’a pas pu être chargée.",true);}
  }
  async function secondaryAction(form,body){
    if(secondaryBusy||!user)return;
    secondaryBusy=true;
    const owner=user.id;
    const submit=form.querySelector("[type=submit]");
    submit.disabled=true;
    secondaryStatus(body.action==="start"?"Envoi du code…":"Vérification…");
    try{
      const {data,error}=await client.functions.invoke("ovrclub-secondary-email",{body});
      if(user?.id!==owner)return;
      if(error)throw error;
      if(data?.status==="sent"&&data.token){
        secondaryToken=data.token;
        form.hidden=true;
        const verify=secondary.querySelector("[data-secondary-verify]");
        verify.reset();verify.hidden=false;verify.elements.code.focus();
        secondaryStatus("Code envoyé. Il est valable 10 minutes.");
      }else if(data?.status==="verified"){
        secondaryToken=null;
        secondary.querySelector("[data-secondary-verify]").hidden=true;
        secondary.querySelector("[data-secondary-start]").reset();
        secondaryStatus("L’adresse secondaire est vérifiée.");
      }else {
        const labels={invalid:"Vérifiez l’adresse. Elle doit être différente de votre adresse de connexion.",limited:"Patientez avant de demander un autre code.",incorrect:"Le code est incorrect.",expired:"Ce code n’est plus valable. Demandez-en un nouveau."};
        secondaryStatus(labels[data?.status]||"La vérification n’a pas abouti. Réessayez.",true);
      }
    } catch {secondaryStatus("La vérification est momentanément indisponible.",true);}
    finally {
      submit.disabled=false;secondaryBusy=false;
      if(!secondaryToken&&user?.id===owner)void loadSecondaryEmail();
    }
  }
  secondary?.querySelector("[data-secondary-start]").addEventListener("submit",event=>{
    event.preventDefault();const form=event.currentTarget;
    void secondaryAction(form,{action:"start",email:form.elements.email.value});
  });
  secondary?.querySelector("[data-secondary-verify]").addEventListener("submit",event=>{
    event.preventDefault();const form=event.currentTarget;
    if(secondaryToken)void secondaryAction(form,{action:"verify",token:secondaryToken,code:form.elements.code.value});
  });
  secondary?.querySelector("[data-secondary-cancel]").addEventListener("click",()=>{
    if(secondaryBusy)return;
    secondaryToken=null;
    secondary.querySelector("[data-secondary-verify]").hidden=true;
    const start=secondary.querySelector("[data-secondary-start]");
    start.hidden=false;start.elements.email.focus();secondaryStatus("");
  });
  secondary?.querySelector("[data-secondary-remove]").addEventListener("click",async()=>{
    if(secondaryBusy||!user||!window.confirm("Retirer l’adresse e-mail secondaire ?"))return;
    secondaryBusy=true;
    const owner=user.id;
    try{
      const {error}=await client.rpc("ovrclub_secondary_email",{p_remove:true});
      if(user?.id!==owner)return;
      if(error)throw error;
      secondaryToken=null;
      secondary.querySelector("[data-secondary-verify]").hidden=true;
      secondaryStatus("L’adresse secondaire a été retirée.");
    }catch{secondaryStatus("L’adresse n’a pas pu être retirée.",true);}
    finally{secondaryBusy=false;if(user?.id===owner)void loadSecondaryEmail();}
  });
  let sessionLookup=0;
  const clubLockedToBrowser=()=>/^ovr-professional-[a-z0-9]+-auth-token$/.test(client?.auth?.storageKey||"");
  async function refreshPersonalSession(){
    const status=document.getElementById("club-session-status"),google=document.getElementById("club-session-google"),
      refresh=document.getElementById("club-session-refresh"),disconnect=document.getElementById("club-session-local-signout");
    if(!status||!google||!refresh||!disconnect)return;
    const generation=++sessionLookup,owner=user?.id;
    const isCurrent=()=>generation===sessionLookup&&owner===user?.id;
    status.textContent="Vérification de la session…";google.hidden=true;disconnect.disabled=true;refresh.disabled=true;
    try{
      if(!owner||!clubLockedToBrowser())throw Error("unavailable");
      const {data,error}=await client.auth.getUser();
      if(!isCurrent())return;
      if(error||data?.user?.id!==owner)throw Error("unverified");
      status.textContent="Session OVR Club active sur ce navigateur.";
      disconnect.disabled=false;
      if(Array.isArray(data.user.identities)){
        google.textContent=data.user.identities.some(identity=>identity.provider==="google") ?
          "Google est associé à ce compte." : "Aucune identité Google n’est associée à ce compte.";
        google.hidden=false;
      }
    }catch{if(isCurrent())status.textContent="Impossible de vérifier la session. Actualisez ou reconnectez-vous.";}
    finally{if(isCurrent())refresh.disabled=false;}
  }
  document.getElementById("club-session-refresh")?.addEventListener("click",refreshPersonalSession);
  document.getElementById("club-session-local-signout")?.addEventListener("click",()=>{
    if(clubLockedToBrowser()&&window.confirm("Se déconnecter d’OVR Club sur ce navigateur ?"))document.getElementById("sign-out")?.click();
  });
  const closureForm=document.getElementById("club-closure-confirm"), closureStart=document.getElementById("club-closure-start");
  let closureToken=null, closureBusy=false;
  function closureFeedback(text,error=false){
    const target=document.getElementById("club-closure-feedback");
    if(target){target.textContent=text;target.classList.toggle("is-error",error);}
  }
  async function closureAction(body){
    if(closureBusy||!user||!closureForm||!closureStart)return;
    const owner=user.id, buttons=[closureStart,...closureForm.querySelectorAll("button")];
    closureBusy=true;
    buttons.forEach(button=>button.disabled=true);
    closureFeedback(body.action==="start"?"Envoi du code…":"Vérification…");
    try{
      const {data,error}=await client.functions.invoke("ovrclub-close-account",{body});
      if(user?.id!==owner)return;
      if(error)throw error;
      if(data?.status==="sent"&&data.token){
        closureToken=data.token;closureForm.reset();closureForm.hidden=false;closureStart.hidden=true;
        closureFeedback("Code envoyé à votre adresse de connexion. Il est valable 10 minutes.");
        closureForm.elements.code.focus();
      }else if(data?.status==="closed"){
        closureToken=null;closureForm.reset();closureForm.hidden=true;closureStart.hidden=true;
        showGate("Votre accès OVR Club est fermé. Votre compte personnel myOVR n’a pas été supprimé.");
      }else{
        const labels={active_work:"La fermeture est impossible tant que l’entreprise a une demande ou un événement en cours.",too_soon:"Un code vient d’être demandé. Attendez une minute avant de recommencer.",wrong_code:"Le code est incorrect.",expired:"Ce code a expiré. Annulez puis demandez un nouveau code.",too_many_attempts:"Trop d’essais. Annulez puis demandez un nouveau code."};
        closureFeedback(labels[data?.status]||"La fermeture n’a pas pu être confirmée.",true);
      }
    }catch{closureFeedback("La fermeture est temporairement indisponible.",true);}
    finally{closureBusy=false;buttons.forEach(button=>button.disabled=false);}
  }
  closureStart?.addEventListener("click",()=>void closureAction({action:"start"}));
  document.getElementById("club-closure-cancel")?.addEventListener("click",()=>{
    if(closureBusy)return;
    closureToken=null;closureForm.reset();closureForm.hidden=true;closureStart.hidden=false;
    closureFeedback("");closureStart.focus();
  });
  closureForm?.addEventListener("submit",event=>{
    event.preventDefault();
    if(closureToken)void closureAction({action:"verify",token:closureToken,code:closureForm.elements.code.value,confirmation:closureForm.elements.confirmation.value});
  });
  const capabilities=document.querySelector('[data-club-panel="settings-capabilities"]');
  const capabilityText=(key,text)=>{const target=capabilities?.querySelector('[data-capability-'+key+']');if(target)target.textContent=text;};
  function showCapabilities(profile,events,quotes,quoteError){
    if(!capabilities)return;
    const eligible=profile?.account_status==="active"&&business?.status==="approved";
    capabilityText("requests",eligible?"Disponible":"Disponible après validation de votre entreprise par OVR.");
    capabilityText("events",events.length===0?"Aucun événement ou demande transmis pour le moment.":events.length===1?"1 événement ou demande transmis.":events.length+" événements ou demandes transmis.");
    capabilityText("quotes",quoteError?"Historique indisponible pour le moment.":quotes.length===0?"Aucun devis disponible pour le moment.":quotes.length===1?"1 devis ou estimation disponible.":quotes.length+" devis ou estimations disponibles.");
  }
  capabilities?.querySelector("[data-capability-refresh]")?.addEventListener("click",()=>void loadDashboard());
  function renderClubTeam(profile,business,viewer){
    const status=document.querySelector("[data-club-team-status]"),detail=document.querySelector("[data-club-team-detail]");
    if(!status||!detail)return;
    const owner=Boolean(viewer?.id&&business?.owner_id===viewer.id&&profile?.id===viewer.id);
    detail.hidden=!owner;
    detail.querySelector("[data-club-team-name]").textContent=owner?[profile.first_name,profile.last_name].filter(Boolean).join(" ")||"Non renseigné":"";
    detail.querySelector("[data-club-team-email]").textContent=owner?(viewer.email||"Non renseigné")+((viewer.email_confirmed_at||viewer.confirmed_at)?" · Adresse vérifiée":""):"";
    status.textContent=owner?"Vous êtes propriétaire de cet espace OVR Club.":"Aucun accès propriétaire n’a pu être confirmé.";
  }
  function bindClubNotificationSearch(rows,loaded){
    const input=document.getElementById("club-notification-search"),status=document.getElementById("club-notification-search-result"),list=document.getElementById("club-notifications-list");
    if(!input||!status||!list)return;
    input.disabled=!loaded;
    const normalize=s=>String(s||"").trim().normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase("fr-FR");
    const filter=()=>{
      if(!loaded){status.textContent="Recherche indisponible pour le moment.";return;}
      const query=normalize(input.value);
      let shown=0;const lines=[...list.querySelectorAll("li")];
      rows.forEach((row,i)=>{
        const matches=!query||normalize((row.title||"")+"\n"+(row.body||"")).includes(query);
        if(lines[i])lines[i].hidden=!matches;if(matches)shown++;
      });
      status.textContent=query?(shown===0?"Aucune notification ne correspond à la recherche.":shown+(shown===1?" notification trouvée.":" notifications trouvées.")):"";
    };
    input.oninput=filter;filter();
  }
  const settingsPages = {rates:"settings-rates","settings-capabilities":"settings-capabilities",settings:"settings",personal:"settings-profile",business:"settings-company",security:"settings-security","settings-notifications":"settings-notifications"};
  const viewFromUrl = () => Object.keys(settingsPages).find((key) => "#"+settingsPages[key] === location.hash);
  function showView(name,route=false) {
    if(route){const url=new URL(location.href);if(settingsPages[name])url.hash=settingsPages[name];else if(viewFromUrl())url.hash="";if(url.href!==location.href)history.pushState(null,"",url);}
    document.querySelectorAll("[data-club-panel]").forEach((panel) => { panel.hidden = panel.dataset.clubPanel !== name; });
    if (name === "business") window.OVRClubSettings?.opened();
    if (name === "rates") window.OVRClubRates?.open();
    document.querySelectorAll("[data-club-view]").forEach((button) => {
      const active = button.dataset.clubView === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    workspace.classList.remove("sidebar-open");
    const backdrop = document.querySelector("[data-club-menu-close]");
    if (backdrop) backdrop.hidden = true;
    document.querySelector("[data-club-menu-toggle]")?.setAttribute("aria-expanded", "false");
    document.querySelector(".myovr-main")?.scrollTo({ top: 0, behavior: "smooth" });
    if(name==="prebookings")loadEmployeeFollowup();
    if(name==="personal"){void loadSecondaryEmail();void refreshPersonalSession();}
  }

  document.querySelectorAll("[data-club-view]").forEach(button=>button.addEventListener("click",()=>{
    const view=button.dataset.clubView;
    showView(view,true);
    if(settingsPages[view])document.querySelector('[data-club-panel="'+view+'"] h1')?.focus({preventScroll:true});
  }));
  window.addEventListener("popstate",()=>showView(viewFromUrl()||"overview"));
  document.querySelector("[data-club-menu-toggle]")?.addEventListener("click", () => {
    const open = workspace.classList.toggle("sidebar-open");
    document.querySelector("[data-club-menu-toggle]")?.setAttribute("aria-expanded", String(open));
    const backdrop = document.querySelector("[data-club-menu-close]");
    if (backdrop) backdrop.hidden = !open;
  });
  document.querySelector("[data-club-menu-close]")?.addEventListener("click", () => showView(document.querySelector("[data-club-view].is-active")?.dataset.clubView || "overview"));

  async function loadDashboard() {
    if (loading || !user) return;
    loading = true;
    try {
      const [{ data: profile, error: profileError }, { data: currentBusiness, error: businessError }] = await Promise.all([
        client.from("profiles").select("id,email,first_name,last_name,phone,avatar_path,account_status").eq("id", user.id).single(),
        client.from("businesses").select("id,owner_id,name,legal_name,phone,address,siret,status,created_at").eq("owner_id", user.id).maybeSingle(),
      ]);
      if (profileError || businessError) throw profileError || businessError;
      if (profile.account_status === "suspended") { showGate("Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.", true); return; }
      business = currentBusiness;
      window.OVRClubRates?.hydrate({client,user,business});
      renderClubTeam(profile,business,user);
      const driverCountSelect = document.querySelector('#event-request-form select[name="driver_count"]');
      if (driverCountSelect && business?.status === "approved") {
        const { data: versions, error: versionError } = await client.from("ovrclub_tariff_versions").select("id,version_number").lte("effective_from", new Date().toISOString().slice(0, 10)).order("effective_from", { ascending: false }).limit(1);
        if (versionError) throw versionError;
        const activeTariff = versions?.[0];
        const { data: tariffItems, error: itemError } = activeTariff ? await client.from("ovrclub_tariff_items").select("tariff_key,amount_ht_cents").eq("version_id", activeTariff.id) : { data: [], error: null };
        if (itemError) throw itemError;
        const packageByKey = new Map((tariffItems || []).map((item) => [item.tariff_key, item.amount_ht_cents]));
        const euro = (cents) => (Number(cents || 0) / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        driverCountSelect.innerHTML = '<option value="">Sélectionnez</option>' + [2, 3, 4, 5].map((count) => `<option value="${count}" ${packageByKey.has("staff_" + count) ? "" : "disabled"}>${count} voituriers · 4 h · ${packageByKey.has("staff_" + count) ? euro(packageByKey.get("staff_" + count)) + " € HT" : "tarif à confirmer"}</option>`).join("") + '<option value="6">Plus de 5 · devis personnalisé</option>';
      }
      if (channel) client.removeChannel(channel);
      channel = client.channel("ovr-business-status-" + user.id)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "businesses", filter: "owner_id=eq." + user.id }, () => loadDashboard())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "event_requests", filter: "business_id=eq." + (business?.id || "00000000-0000-0000-0000-000000000000") }, () => loadDashboard())
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "event_requests", filter: "business_id=eq." + (business?.id || "00000000-0000-0000-0000-000000000000") }, () => loadDashboard())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "professional_quotes", filter: "business_id=eq." + (business?.id || "00000000-0000-0000-0000-000000000000") }, () => loadDashboard())
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "professional_quotes", filter: "business_id=eq." + (business?.id || "00000000-0000-0000-0000-000000000000") }, () => loadDashboard())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "professional_notifications", filter: "user_id=eq." + user.id }, () => loadDashboard())
        .subscribe();

      setValues(document.getElementById("profile-form"), profile);
      if (window.OVRClubSettings) window.OVRClubSettings.hydrate({ client, user, profile, business });
      else setValues(document.getElementById("business-form"), business || {});
      void window.OVRClubBranding?.hydrate({ client, user, business });
      const firstName = String(profile.first_name || "").trim();
      const lastName = String(profile.last_name || "").trim();
      document.getElementById("event-request-form")?.dispatchEvent(new CustomEvent("ovrclub-account-contact", { detail: {
        firstName, lastName, email: String(user.email || "").trim(), phone: String(profile.phone || "").trim()
      } }));

      const company = business?.legal_name || business?.name || "Entreprise à renseigner";
      const initials = [firstName, lastName].map((part) => part.charAt(0)).filter(Boolean).join("").toLocaleUpperCase("fr-FR") || "OVR";
      document.getElementById("welcome-title").textContent = `Bienvenue${firstName ? ", " + firstName : ""} !`;
      document.querySelector("[data-club-representative]").textContent = [firstName, lastName].filter(Boolean).join(" ") || "Représentant OVR Club";
      document.querySelector("[data-club-company]").textContent = company;
      document.querySelector("[data-club-summary-company]").textContent = company;
      document.querySelector("[data-club-avatar]").textContent = initials;
      document.querySelector("[data-club-topbar-initials]").textContent = initials;
      const photo = document.querySelector("[data-club-topbar-avatar]");
      const photoFallback = document.querySelector("[data-club-topbar-initials]");
      if (photo) { photo.hidden = true; photo.removeAttribute("src"); }
      if (photoFallback) photoFallback.hidden = false;
      if (profile.avatar_path) {
        const { data: avatar } = await client.storage.from("my-ovr-avatars").createSignedUrl(profile.avatar_path, 3600);
        if (avatar?.signedUrl && photo) {
          photo.src = avatar.signedUrl;
          photo.hidden = false;
          photo.onload = () => { if (photoFallback) photoFallback.hidden = true; };
          photo.onerror = () => { photo.hidden = true; if (photoFallback) photoFallback.hidden = false; };
        }
      }

      const badge = document.getElementById("business-status");
      badge.textContent = business ? statusText(business.status) : "Entreprise à renseigner";
      badge.className = "ovrclub-status " + (business ? "status-" + business.status : "status-pending");
      const locked = !business || business.status !== "approved";
      const approvalBanner = document.getElementById("club-approval-banner");
      if (approvalBanner) {
        const showPending = !business || business.status === "pending";
        const showRejected = business?.status === "rejected";
        approvalBanner.hidden = !showPending && !showRejected;
        if (showRejected) {
          approvalBanner.querySelector("strong").textContent = "Votre compte professionnel n’a pas été validé.";
          approvalBanner.querySelector("p").innerHTML = "Votre demande ne permet pas encore d’accéder aux prestations professionnelles. Contactez l’équipe OVR pour connaître la suite à donner à votre dossier.";
        }
      }
      document.getElementById("approval-lock").hidden = !locked;
      document.getElementById("event-request-fields").disabled = locked;
      document.querySelector('#event-request-form button[type="submit"]').disabled = locked;

      const { data: requests, error: requestError } = await client.from("event_requests").select("id,request_type,event_name,event_type,event_date,start_time,venue,status,participant_count,potential_clients,potential_drivers,service_codes,requested_driver_count,created_at").neq("status","draft").order("created_at", { ascending: false });
      if (requestError) throw requestError;
      const rows = Array.isArray(requests) ? requests : [];
      const { data: quoteData, error: quoteError } = await client.from("professional_quotes").select(quoteSelect).eq("business_id", business?.id || "00000000-0000-0000-0000-000000000000").order("created_at", { ascending: false });
      if (quoteError && !["42P01", "PGRST205"].includes(quoteError.code)) throw quoteError;
      const quotes = quoteError ? [] : (quoteData || []);
      showCapabilities(profile,rows,quotes,quoteError);
      const money = (cents) => (Number(cents || 0) / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
      const quoteList = document.getElementById("club-quotes-list");
      const mobilisationPrice = quote => {
        const {htCents,ttcCents}=window.OVRClubQuotePDF.mobilisationAmounts(Number(quote.fixed_ht_cents));
        return `<dl class="ovrclub-mobilisation-totals"><div><dt>Hors taxes</dt><dd>${money(htCents)} HT</dd></div><div><dt>Toutes taxes comprises</dt><dd>${money(ttcCents)} TTC</dd></div></dl><p class="ovrclub-mobilisation-note">Forfait 4 heures · Hors courses</p>`;
      };
      const mobilisationEvent = (quote,request) => {
        const prefix="Type d’événement :";
        const detail=String(request?.additional_info||"").split(String.fromCharCode(10)).find(row=>row.startsWith(prefix));
        const exact=detail?.slice(prefix.length).trim();
        const typeNames={corporate_party:"Soirée d’entreprise",seminar:"Séminaire",business_event:"Événement d’entreprise",private_party:"Événement privé",commercial_event:"Salon professionnel",other:"Autre événement"};
        const title=exact||request?.event_name||typeNames[request?.event_type]||"Événement";
        const when=/^\d{4}-\d{2}-\d{2}$/.test(request?.event_date||"")
          ? new Intl.DateTimeFormat("fr-FR",{dateStyle:"long",timeZone:"Europe/Paris"}).format(new Date(request.event_date+"T12:00:00Z")) : "";
        return `<div class="ovrclub-mobilisation-event"><p class="myovr-eyebrow">ÉVÉNEMENT PRÉVU · ${safe(quote.quote_number)}</p><h2>${safe(title)}</h2>${when?`<p>${safe(when)}</p>`:""}</div>`;
      };
      if (quoteList) quoteList.innerHTML = quotes.length ? quotes.map((quote) => {
        const request = Array.isArray(quote.event_requests) ? quote.event_requests[0] : quote.event_requests;
        const snapshot = quote.snapshot || {};
        const status = ({ estimate_available: "Devis disponible", awaiting_ovr_review: "Devis personnalisé en cours d’étude", issued: "Devis mis à disposition", accepted: "Devis accepté · confirmation opérationnelle distincte", declined: "Devis refusé", expired: "Devis expiré", superseded: "Remplacé par une nouvelle version" })[quote.status] || "Statut à confirmer auprès d’OVR";
        const unknown = snapshot.unknown_destinations ? "<p>Les destinations ne sont pas encore connues. Les courses variables ne sont pas incluses dans ce montant.</p>" : "";
        if (quote.quote_kind === "custom_quote_required") return `<article class="myovr-card ovrclub-quote-card">${mobilisationEvent(quote,request)}<div class="ovrclub-mobilisation-status">${requestBadge(request,true)}</div><p><strong>Sur devis</strong></p><p>Cette prestation nécessite un chiffrage par OVR.</p>${isMobilisation(quote)?`<button class="button button-gold" type="button" data-club-custom-finalization="${safe(quote.id)}">${request?.company_finalized_at?"Voir la confirmation":"Continuer ma demande"}</button>`:""}</article>`;
        if (isMobilisation(quote) && request?.request_type==="prebooking") return `<article class="myovr-card ovrclub-quote-card">${mobilisationEvent(quote,request)}<div class="ovrclub-mobilisation-status">${requestBadge(request,true)}</div>${mobilisationPrice(quote)}<button class="button button-secondary" type="button" data-download-mobilisation="${safe(quote.id)}">Télécharger le devis PDF</button><button class="button button-gold" type="button" data-club-custom-finalization="${safe(quote.id)}">${request.company_finalized_at?"Voir la confirmation":"Continuer ma demande"}</button></article>`;
        if (isMobilisation(quote)) return `<article class="myovr-card ovrclub-quote-card">${mobilisationEvent(quote,request)}<div class="ovrclub-mobilisation-status">${requestBadge(request,true)}</div>${mobilisationPrice(quote)}<button class="button button-secondary" type="button" data-download-mobilisation="${safe(quote.id)}">Télécharger le devis PDF</button><div class="ovrclub-quote-confirmation" data-club-quote-confirmation="${safe(quote.id)}"><div data-club-quote-ask><h3>Souhaitez-vous confirmer votre devis ?</h3><button class="button button-gold" type="button" data-club-quote-yes>Oui, je confirme</button> <button class="button button-secondary" type="button" data-club-quote-no>Non, pas maintenant</button></div><button class="button button-secondary" type="button" data-club-quote-restore hidden>Revenir à la confirmation</button><p role="status" data-club-quote-state></p><button type="button" class="button button-gold" data-club-quote-continue hidden>Confirmer</button></div></article>`;
        const custom = "";
        return `<article class="myovr-card ovrclub-quote-card"><div><p class="myovr-eyebrow">${safe(quote.quote_number)} · ${new Date(quote.created_at).toLocaleDateString("fr-FR")}</p><h2>${safe(request?.event_name || "Demande de prestation")}</h2><p>${safe(status)}${request?.event_date ? " · événement le " + new Date(request.event_date + "T12:00:00").toLocaleDateString("fr-FR") : ""}</p></div><dl><div><dt>Forfait voituriers</dt><dd>${money(quote.fixed_ht_cents)} HT</dd></div><div><dt>Courses estimées</dt><dd>${money(quote.variable_ht_cents)} HT</dd></div><div><dt>Part entreprise sur les courses</dt><dd>${money(quote.company_variable_ht_cents)} HT</dd></div><div class="ovrclub-quote-total"><dt>Estimation entreprise</dt><dd>${money(quote.subtotal_ht_cents)} HT</dd></div></dl>${unknown}${custom}<button class="button button-secondary" type="button" data-print-quote="${safe(quote.id)}">Imprimer / enregistrer en PDF</button></article>`;
      }).join("") : '<article class="myovr-card"><h2>Aucun devis pour le moment</h2><p>Après l’envoi d’une demande de prestation, une estimation ou une demande de devis personnalisé apparaîtra ici.</p><button class="button button-gold" type="button" data-club-view="bookings">Faire une demande de prestation</button></article>';
      quoteList?.querySelectorAll("[data-club-custom-finalization]").forEach(button => button.addEventListener("click",()=>{
        const quote=quotes.find(item=>item.id===button.dataset.clubCustomFinalization);
        if(quote){
          const request=linkedRequest(quote);
          window.OVRClubFinalization?.open({client,quote,request,business,status:{finalized_at:request?.company_finalized_at},onFinalized:()=>loadDashboard()});
        }
      }));
      quoteList?.querySelectorAll("[data-club-quote-confirmation]").forEach(node => {
        const quote=quotes.find(item=>item.id===node.dataset.clubQuoteConfirmation);
        if(quote) bindQuoteConfirmation(node,quote);
      });
      quoteList?.querySelectorAll("[data-download-mobilisation]").forEach(button => button.addEventListener("click", async () => {
        const quote=quotes.find(item=>item.id===button.dataset.downloadMobilisation);
        if (!quote || button.disabled) return;
        button.disabled=true;
        try { await downloadMobilisation(quote); }
        catch { showMessage("Le PDF n’a pas pu être téléchargé. Vous pouvez réessayer.",true); }
        finally { button.disabled=false; }
      }));
      quoteList?.querySelectorAll("[data-print-quote]").forEach((button) => button.addEventListener("click", () => {
        const quote = quotes.find((item) => item.id === button.dataset.printQuote);
        if (!quote) return;
        const request = Array.isArray(quote.event_requests) ? quote.event_requests[0] : quote.event_requests;
        const popup = window.open("", "_blank", "width=800,height=900");
        if (!popup) { showMessage("Autorisez l’ouverture de la fenêtre d’impression pour enregistrer cette estimation.", true); return; }
        popup.opener = null;
        popup.document.write(`<!doctype html><html lang="fr"><meta charset="utf-8"><title>${safe(quote.quote_number)}</title><style>body{font:16px Arial;color:#17130a;margin:40px}header{text-align:center;border-bottom:3px solid #c8a342;padding-bottom:24px}img{width:180px}h1{color:#8e6e1d}table{width:100%;border-collapse:collapse;margin:28px 0}td{padding:12px;border-bottom:1px solid #ddd}td:last-child{text-align:right;font-weight:bold}.total{font-size:22px;border-top:2px solid #c8a342}aside{background:#f7f2e3;padding:18px;border-radius:12px}@media print{button{display:none}}</style><body><header><img src="https://onvousramene.com/assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><h1>Estimation prévisionnelle OVR Club</h1></header><h2>${safe(quote.quote_number)} · ${safe(request?.event_name || "Demande de prestation")}</h2><p>Établie le ${new Date(quote.created_at).toLocaleDateString("fr-FR")}. Montants hors taxes.</p><table><tr><td>Forfait de mise à disposition</td><td>${money(quote.fixed_ht_cents)} HT</td></tr><tr><td>Courses estimées (total prévisionnel)</td><td>${money(quote.variable_ht_cents)} HT</td></tr><tr><td>Part estimée prise en charge par l’entreprise</td><td>${money(quote.company_variable_ht_cents)} HT</td></tr><tr class="total"><td>Estimation entreprise</td><td>${money(quote.subtotal_ht_cents)} HT</td></tr></table><aside>Document prévisionnel, non contractuel et non payable. Aucun paiement n’est demandé dans OVR Club à ce stade.</aside><p>OVR Club · On Vous Ramène</p><button onclick="window.print()">Imprimer / enregistrer en PDF</button></body></html>`);
        popup.document.close(); setTimeout(() => popup.print(), 300);
      }));
      const { data: notifications, error: notificationError } = await client.from("professional_notifications").select("id,notification_type,title,body,created_at,read_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
      if (notificationError && !["42P01", "PGRST205"].includes(notificationError.code)) console.error("[OVR Club] Notifications unavailable", notificationError);
      const preferredForm = document.getElementById("club-notification-settings-form");
      let preferred = {showBadge:true,unreadOnly:false};
      if (preferredForm) {
        const settingStatus = document.getElementById("club-notification-settings-status");
        const {data:preference,error:preferenceError} = await client.rpc("ovrclub_read_notification_settings");
        const ready = !preferenceError && typeof preference?.showBadge==="boolean" && typeof preference?.unreadOnly==="boolean";
        if(ready) preferred=preference;
        preferredForm.elements.show_badge.checked=preferred.showBadge;
        preferredForm.elements.unread_only.checked=preferred.unreadOnly;
        const save=preferredForm.querySelector('button[type="submit"]');
        save.disabled=preferredForm.elements.show_badge.disabled=preferredForm.elements.unread_only.disabled=!ready;
        if(!ready) settingStatus.textContent="Le chargement des préférences a échoué. Réessayez en actualisant la page.";
        else if(settingStatus.dataset.state!=="saved") settingStatus.textContent="";
        preferredForm.onsubmit=async event=>{
          event.preventDefault();
          if(save.disabled)return;
          save.disabled=true;
          settingStatus.dataset.state="";
          settingStatus.textContent="Enregistrement…";
          const {data:saved,error}=await client.rpc("ovrclub_save_notification_settings",{
            p_show_badge:preferredForm.elements.show_badge.checked,
            p_unread_only:preferredForm.elements.unread_only.checked
          });
          if(error||typeof saved?.showBadge!=="boolean"){
            settingStatus.textContent="Les préférences n’ont pas été enregistrées. Réessayez.";
            save.disabled=false;
            return;
          }
          settingStatus.dataset.state="saved";
          settingStatus.textContent="Préférences enregistrées.";
          const newBadge=document.querySelector("[data-club-unread-count]");
          if(newBadge&&!saved.showBadge)newBadge.hidden=true;
          await loadDashboard();
          save.disabled=false;
        };
      }
      const allNotifications = notificationError ? [] : (notifications || []);
      const notificationRows = preferred.unreadOnly ? allNotifications.filter(item=>!item.read_at) : allNotifications;
      const unreadCount = notificationRows.filter((item) => !item.read_at).length;
      const unreadBadge = document.querySelector("[data-club-unread-count]");
      if (unreadBadge) { unreadBadge.textContent = unreadCount > 99 ? "99+" : String(unreadCount); unreadBadge.hidden = !preferred.showBadge || unreadCount === 0; }
      const notificationList = document.getElementById("club-notifications-list");
      if (notificationList) notificationList.innerHTML = notificationRows.length ? notificationRows.map((item) => `<li class="${item.read_at ? "" : "is-unread"}"><strong>${safe(item.title)}</strong><span>${safe(item.body)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}</small>${item.read_at ? "" : `<button class="button button-secondary" type="button" data-notification-read="${safe(item.id)}">Marquer comme lu</button>`}</li>`).join("") : '<li>Aucune notification professionnelle pour le moment.</li>';
      bindClubNotificationSearch(notificationRows,!notificationError);
      notificationList?.querySelectorAll("[data-notification-read]").forEach((button) => button.addEventListener("click", async () => {
        const { error } = await client.from("professional_notifications").update({ read_at: new Date().toISOString() }).eq("id", button.dataset.notificationRead).eq("user_id", user.id).is("read_at", null);
        if (error) { console.error("[OVR Club] Could not mark notification read", error); showMessage("La notification n’a pas pu être mise à jour.", true); return; }
        await loadDashboard();
      }));
      const markAll=document.querySelector("[data-club-mark-all-read]");
      if(markAll){markAll.disabled=unreadCount===0;markAll.onclick=async (event) => {
        const button = event.currentTarget; button.disabled = true;
        const { error } = await client.from("professional_notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).is("read_at", null);
        if (error) { console.error("[OVR Club] Could not mark all notifications read", error); showMessage("Les notifications n’ont pas pu être mises à jour.", true); button.disabled = false; return; }
        await loadDashboard();
      };}
      const currentDate = new Date();
      const today = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(currentDate.getDate()).padStart(2, "0")}`;
      const pendingCount = rows.filter((row) => row.status === "submitted" || row.status === "under_review").length;
      const acceptedRows = rows.filter((row) => row.status === "accepted");
      const upcomingCount = acceptedRows.filter((row) => row.event_date >= today).length;
      const prebookingCount = rows.filter((row) => row.request_type === "prebooking").length;
      document.querySelector("[data-club-pending-count]").textContent = String(pendingCount);
      document.querySelector("[data-club-accepted-count]").textContent = String(acceptedRows.length);
      document.querySelector("[data-club-prebooking-count]").textContent = String(prebookingCount);
      document.querySelector("[data-club-upcoming-count]").textContent = String(upcomingCount);
      const requestStatus = row => requestBadge(row);
      const serviceLabel = (row) => safe((row.service_codes || []).map((code) => ({ customer_drive:"Raccompagnement des clients ou collaborateurs", employee_drive:"Raccompagnement collaborateurs", vehicle_move:"Déplacement de véhicule", shuttle:"Navette", van:"Transport en van", valet_staff:"Mise à disposition de voituriers", key_vestiaire:"Vestiaire de clés sécurisé", custom:"Prestation personnalisée" }[code] || code)).join(" · ") || "À préciser avec OVR");
      const dateLabel = (row) => row.event_date ? new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR") : "Date à confirmer";
      const submittedEvents = rows.filter((row) => row.request_type === "event" && row.status !== "draft");
      const prebookingRows = rows.filter((row) => row.request_type === "prebooking");
      const eventBody = submittedEvents.length ? submittedEvents.map((row) => `<tr><td>${safe(row.event_name)}</td><td>${dateLabel(row)}<small>${safe(row.venue || "")}</small></td><td>${serviceLabel(row)}<small>${Number(row.requested_driver_count || 0)} voituriers demandés</small></td><td>${requestStatus(row)}</td></tr>`).join("") : '<tr><td colspan="4">Aucun événement envoyé pour l’instant. Les brouillons restent dans Mes devis.</td></tr>';
      const prebookingBody = prebookingRows.length ? prebookingRows.map((row) => `<tr><td>${safe(row.event_name)}</td><td>${dateLabel(row)}<small>${safe(row.venue || "")}</small></td><td>${Number(row.potential_clients || 0)} bénéficiaires estimés</td><td>${requestStatus(row)}</td></tr>`).join("") : '<tr><td colspan="4">Aucune pré-réservation enregistrée.</td></tr>';
      document.getElementById("own-events").innerHTML = eventBody;
      document.getElementById("own-prebookings").innerHTML = prebookingBody;
      document.getElementById("club-legacy-prebookings").hidden=prebookingRows.length===0;
      gate.hidden = true;
      workspace.hidden = false;
      const requestedSettings=viewFromUrl();if(requestedSettings)showView(requestedSettings);else if(!document.querySelector("[data-club-view].is-active"))showView("overview");
      showApprovalWelcome(business?.status, user.id);
      if (locked) showMessage("Votre espace est ouvert. Les demandes se débloqueront après validation de votre entreprise.");
      await window.OVRClubOnboarding?.renderSecurity();
    } finally { loading = false; }
  }

  async function verifyAccess(session) {
    if (!session?.user) { redirectToLogin("session-expired"); return; }
    user = session.user;
    if (!user.email_confirmed_at && !user.confirmed_at) { redirectToLogin("email-confirmation-required"); return; }
    const { data: role, error: roleError } = await client.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
    if (roleError) { showGate("Impossible de vérifier les droits OVR Club pour le moment. Réessayez.", true); return; }
    if (role?.role === "admin") { location.replace("/administration.html"); return; }
    if (role?.role !== "professional") {
      await client.auth.signOut({ scope: "local" });
      redirectToLogin("account-type");
      return;
    }
    try {
      const {data:closed,error:closureError}=await client.rpc("ovrclub_is_current_access_closed");
      if(closureError){showGate("Impossible de vérifier l’accès OVR Club. Réessayez.",true);return;}
      if(closed===true){showGate("Cet accès OVR Club est fermé. Votre compte personnel myOVR n’a pas été supprimé.");return;}
      const access = await window.OVRClubOnboarding?.finishAccess(client, user, () => loadDashboard());
      if (access === "blocked" || access === "onboarding") return;
      await loadDashboard();
    }
    catch (error) {
      console.error("[OVR Club] Dashboard loading failed", error);
      showGate("L’espace professionnel n’a pas pu être chargé. Réessayez dans quelques instants.", true);
    }
  }

  if (!client) { showGate("L’accès à OVR Club est temporairement indisponible.", true); return; }
  client.auth.getSession().then(({ data, error }) => {
    if (error) { console.error("[OVR Club] Session check failed", error); redirectToLogin("session-expired"); return; }
    verifyAccess(data.session);
  }).catch((error) => { console.error("[OVR Club] Session check failed", error); redirectToLogin("session-expired"); });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") redirectToLogin();
    else if (event === "MFA_CHALLENGE_VERIFIED") return;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) client.auth.getSession().then(({ data, error }) => error || !data.session ? redirectToLogin("session-expired") : verifyAccess(data.session));
  });

  const clubSettingsFeedback=(form,text,failed=false)=>{
    const output=form.querySelector("[data-club-form-feedback]");
    output.textContent=text;output.classList.toggle("is-error",failed);
  };
  document.getElementById("profile-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form=event.currentTarget;
    const data = formValues(form);
    const { error } = await client.from("profiles").update({ first_name: data.first_name, last_name: data.last_name, phone: data.phone }).eq("id", user.id);
    if (error) { console.error("[OVR Club] Profile update failed", error); clubSettingsFeedback(form,"Vos coordonnées n’ont pas pu être enregistrées. Réessayez.", true); return; }
    clubSettingsFeedback(form,"Vos coordonnées ont été enregistrées.");
    await loadDashboard();
  });
  document.getElementById("business-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.getAttribute("aria-busy") === "true" || !user?.id || !form.reportValidity()) return;
    const values = formValues(form);
    const controls = Array.from(form.elements).filter(item => !item.disabled && !item.readOnly);
    form.setAttribute("aria-busy", "true");
    controls.forEach(item => { item.disabled = true; });
    clubSettingsFeedback(form, "Enregistrement…");
    try {
      const { data: result, error } = await client.rpc("upsert_ovr_business_profile", {
        business_name: values.name,
        business_legal_name: values.legal_name || "",
        business_phone: values.phone || "",
        business_address: values.address || "",
        business_siret: values.siret || ""
      });
      const record = Array.isArray(result) ? result[0] : result;
      if (error || !record?.id) throw new Error("business_update_unconfirmed");
      window.OVRClubSettings?.saved(form, record);
      clubSettingsFeedback(form, record.status === "pending"
        ? "Informations enregistrées. Votre dossier est en attente de validation OVR."
        : "Les informations de votre entreprise ont été enregistrées.");
      try { await loadDashboard(); } catch { /* The update was already confirmed. */ }
    } catch {
      clubSettingsFeedback(form, "Les informations n’ont pas pu être enregistrées ou vérifiées. Réessayez.", true);
    } finally {
      controls.forEach(item => { item.disabled = false; });
      form.removeAttribute("aria-busy");
    }
  });
  document.getElementById("event-request-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!business || business.status !== "approved") { showMessage("La transmission des demandes est disponible après validation de votre compte.", true); return; }
    const form = event.currentTarget;
    const data = formValues(form);
    const services = [...form.querySelectorAll('input[name="services"]:checked')].map((input) => input.value);
    if (!services.length) { showMessage("Sélectionnez au moins une prestation.", true); form.querySelector('input[name="services"]')?.focus(); return; }
    const moneyCents = (value) => Math.round(Math.max(0, Number(value || 0)) * 100);
    const driverCount = form.dataset.clubStaffingAutomatic === "true"
      ? window.OVRClubStaffing.forCourses(data.potential_clients)
      : Number(data.driver_count);
    if (!driverCount) {
      showMessage("Vérifiez le nombre de personnes susceptibles d’utiliser On vous ramène.", true);
      return;
    }
    const selectedEvent = form.elements.namedItem("event_type")?.selectedOptions?.[0];
    const eventType = selectedEvent?.dataset.backendValue || data.event_type;
    const eventDetail = eventType !== data.event_type && selectedEvent ? "Type d’événement : " + selectedEvent.textContent : "";
    const range = form.elements.namedItem("participant_range")?.selectedOptions?.[0];
    const participantEstimate = !data.participant_count && range?.value
      ? Math.max(Number(range.value), Number(data.potential_clients) || 0) : 0;
    const participantDetail = participantEstimate ? "Participants attendus : " + range.textContent + " (fourchette ; nombre exact non renseigné)." : "";

    const requestData = { request_type: data.request_type, event_name: data.event_name, event_type: eventType, event_date: data.event_date, start_time: data.start_time, end_time: data.end_time || "", venue: data.venue, participant_count: Number(data.participant_count) || participantEstimate, potential_clients: Number(data.potential_clients), potential_drivers: Number(data.potential_drivers || 0), additional_info: [eventDetail, participantDetail, data.additional_info].filter(Boolean).join("\n"), contact_name: [data.contact_first_name, data.contact_last_name].filter(Boolean).join(" ").trim() || data.contact_name, contact_email: data.contact_email, contact_phone: data.contact_phone || "", services, driver_count: driverCount, funding_model: data.funding_model, funding_percent: Number(data.funding_percent || 0), funding_fixed_cents: moneyCents(data.funding_fixed_eur), funding_course_cap_cents: moneyCents(data.funding_course_cap_eur), funding_cap_cents: moneyCents(data.funding_cap_eur), ride_counts: { ride_lt15: Number(data.ride_lt15 || 0), ride_15_19: Number(data.ride_15_19 || 0), ride_20_29: Number(data.ride_20_29 || 0), ride_30_40: Number(data.ride_30_40 || 0), ride_gt40: Number(data.ride_gt40 || 0) } };
    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    form.dispatchEvent(new CustomEvent("ovrclub-request-submitting", { detail: true }));
    let result, error;
    try {
      ({ data: result, error } = await client.rpc("ovrclub_stage_event_quote", { request_data: requestData }));
    } catch (failure) {
      error = failure;
    } finally {
      submit.disabled = document.getElementById("event-request-fields").disabled;
      form.dispatchEvent(new CustomEvent("ovrclub-request-submitting", { detail: false }));
    }
    if (!error && result?.request_status !== "draft") error = new Error("stage_not_confirmed");
    if (error) { console.error("[OVR Club] Service request failed", error); showMessage(error.message?.includes("validée") ? "Votre compte professionnel doit être validé avant de transmettre une demande." : "Votre demande n’a pas pu être transmise. Vérifiez les informations et réessayez.", true); return; }
    const isCustom = result?.quote_kind === "custom_quote_required";
    let downloaded=false;
    if (!isCustom) {
      submit.disabled=true;
      form.dispatchEvent(new CustomEvent("ovrclub-request-submitting", { detail: true }));
      try { downloaded=await downloadCreatedQuote(result); }
      catch { /* use the manual download available in Mes devis */ }
      finally {
        submit.disabled=false;
        form.dispatchEvent(new CustomEvent("ovrclub-request-submitting", { detail: false }));
      }
    }
    form.reset();
    showMessage(isCustom ? "Votre demande est enregistrée en brouillon. Ouvrez Mes devis et envoyez-la pour qu’OVR puisse préparer votre devis personnalisé." : downloaded ? "Votre devis de mobilisation est prêt. Retrouvez aussi le PDF dans Mes devis." : "Votre demande est enregistrée. Consultez Mes devis pour ouvrir le document.");
    await loadDashboard();
    showView("quotes");
  });
  document.getElementById("sign-out")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (data.session) throw new Error("local_sign_out_failed");
      location.replace("/espace-professionnel.html");
    } catch (error) {
      console.error("[OVR Club] Sign out failed", error);
      showMessage("La déconnexion n’a pas abouti. Réessayez.", true);
      button.disabled = false;
    }
  });
})();
