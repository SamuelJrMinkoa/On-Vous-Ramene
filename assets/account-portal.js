(function () {
  const client = window.ovrSupabase;
  const root = document.querySelector('[data-account-type="customer"]');
  const notice = document.getElementById('account-notice');
  const auth = document.getElementById('account-auth');
  const dashboard = document.getElementById('account-dashboard');
  if (!root || !notice || !auth) return;

  const clearAuthFlowState = () => {
    for (const key of ['ovr-auth-type', 'ovr-auth-source', 'ovr-oauth-flow', 'ovr-oauth-consent', 'ovr-customer-oauth-details', 'ovr-password-recovery-space']) {
      sessionStorage.removeItem(key);
    }
    const authStorageKey = client?.auth?.storageKey;
    if (authStorageKey && authStorageKey.includes('auth-token')) localStorage.removeItem(authStorageKey);
  };

  const loginView = document.getElementById('account-login-view');
  const loginForm = document.getElementById('account-login');
  if (loginForm) loginForm.noValidate = true;
  const signupSuccess = document.getElementById('account-signup-success');
  const signupInvite = document.getElementById('account-signup-invite');
  const resendConfirmation = document.getElementById('account-login-resend-confirmation');
  const authFeedback = window.ovrAuthFeedback;
  const dashboardNotice = document.getElementById('myovr-notice');
  const say = (message, isError = false) => {
    if (/supabase|postgrest|postgres|schema cache|row-level security|jwt|permission denied|relation .* does not exist/i.test(String(message))) message = 'Une erreur temporaire est survenue. Réessayez dans quelques instants.';
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.classList.toggle('is-success', !isError);
    if (dashboardNotice) {
      dashboardNotice.textContent = message;
      dashboardNotice.classList.toggle('is-error', isError);
      dashboardNotice.classList.toggle('is-success', !isError);
    }
  };
  const friendlyLoginError = (error) => {
    return authFeedback?.normalize(error, 'Adresse e-mail ou mot de passe incorrect.') || 'Adresse e-mail ou mot de passe incorrect.';
  };
  const readForm = (form) => Object.fromEntries(new FormData(form).entries());
  function showUnconfirmedAccount(email) {
    if (email && loginForm?.elements.email) loginForm.elements.email.value = email;
    const alert = document.getElementById('account-confirmation-alert');
    const status = document.getElementById('account-confirmation-resend-status');
    if (alert) alert.hidden = false;
    if (status) status.textContent = '';
    authFeedback?.show(loginForm, 'Veuillez confirmer votre adresse e-mail pour accéder à votre compte.');
  }
  function hideUnconfirmedAccount() {
    const alert = document.getElementById('account-confirmation-alert');
    const status = document.getElementById('account-confirmation-resend-status');
    if (alert) alert.hidden = true;
    if (status) status.textContent = '';
  }
  const bookingIntent = new URLSearchParams(location.search).get('intent') === 'booking';
  function showPendingRoute() {
    const panel = document.getElementById('pending-route-card');
    if (!panel) return;
    let trip;
    try { trip = JSON.parse(localStorage.getItem('ovr-pending-trip') || 'null'); } catch (_) { trip = null; }
    if (!trip || !trip.origin || !trip.destination || !Number.isFinite(trip.savedAt) || Date.now() - trip.savedAt > 7 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem('ovr-pending-trip');
      panel.hidden = true;
      return;
    }
    const put = (selector, value) => { const node = panel.querySelector(selector); if (node) node.textContent = value; };
    put('[data-pending-origin]', trip.origin);
    put('[data-pending-destination]', trip.destination);
    put('[data-pending-duration]', `${Math.ceil(trip.durationSeconds / 60)} min`);
    put('[data-pending-distance]', `${(trip.distanceMeters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`);
    put('[data-pending-price]', `${(trip.amountCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`);
    panel.hidden = false;
  }
  const setView = (view) => {
    loginView.hidden = view !== 'login';
    auth.hidden = view === 'success';
    signupSuccess.hidden = view !== 'success';
    dashboard.hidden = true;
  };

  if (!client) {
    authFeedback?.show(loginForm, 'Une erreur est survenue. Veuillez réessayer dans quelques instants.');
    return;
  }

  async function completeCustomer(user, details) {
    const { error } = await client.rpc('complete_ovr_registration', {
      account_type: 'customer',
      account_data: {
        first_name: details.first_name || '',
        last_name: details.last_name || '',
        phone: details.phone || '',
        terms_accepted: true,
        privacy_accepted: true,
      },
    });
    if (error) throw error;
  }

  async function getRole(user) {
    const { data, error } = await client.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    return data?.role || null;
  }

  const get = (selector) => document.querySelector(selector);
  const getAll = (selector) => [...document.querySelectorAll(selector)];
  const themeNames = new Set(['normal', 'white', 'black']);
  let activeUser = null;
  let activeAvatarPath = null;
  let avatarRenderVersion = 0;
  let customerPreferences = null;
  let onboardingAnswers = {};
  let onboardingIndex = 0;
  const onboardingQuestions = [
    { key: 'main_service', multiple: false, title: 'Quel service pensez-vous utiliser le plus souvent ?', options: [
      ['return_with_client','Un chauffeur me raccompagne dans ma voiture.',null,['myovr-service-avec-client.webp']],
      ['vehicle_only','Un chauffeur vient chercher uniquement ma voiture.',null,['myovr-service-voiture.webp']],
      ['both','Les deux services.',null,['myovr-service-avec-client.webp','myovr-service-voiture.webp']],
      ['unknown','Je ne sais pas encore.']
    ] },
    { key: 'valet_gender', multiple: false, title: 'Avec quel type de voiturier vous sentiriez-vous le plus à l’aise ?', options: [['man','Un homme.','◉'],['woman','Une femme.','◉'],['no_preference','Sans préférence.','↔']] },
    { key: 'licence_experience', multiple: false, title: 'Nos voituriers doivent avoir au moins 3 ans de permis. Cette exigence vous convient-elle ?', options: [['standard_ok','Oui, cette exigence me convient.','✓'],['more_experience','Je préfère un profil encore plus expérimenté.','★'],['no_preference','Sans préférence.','↔']] },
    { key: 'events', multiple: true, title: 'Pour quel type d’événement utiliserez-vous le plus OVR ?', options: [
      ['friends','Sorties entre amis',null,['myovr-occasion-amis.webp']],
      ['work','Déplacements professionnels',null,['ovr-event-route.webp']],
      ['events','Événements et soirées',null,['ovr-event-evenement.webp']],
      ['appointments','Rendez-vous client',null,['myovr-occasion-rendez-vous.webp']],
      ['other','Autre occasion']
    ] },
    { key: 'vehicle_info', fields: [['make','Marque'],['model','Modèle (facultatif)'],['year','Année'],['color','Couleur'],['transmission','Boîte (manuelle ou automatique)']], title: 'Parlez-nous de votre véhicule.' },
    { key: 'home_address', field: 'Adresse de domicile (facultative)', title: 'Où habitez-vous ?' },
    { key: 'preferences', multiple: true, title: 'Quelles sont vos préférences ?', options: [['foldable_yes','Autoriser un vélo ou une trottinette pliable dans le coffre.','✓'],['favorite_valet','Retrouver un voiturier déjà apprécié.','★'],['booking_notifications','Recevoir les notifications relatives aux réservations.','◷']] },
  ];

  async function savePreferences(patch) {
    if (!activeUser) throw new Error('Session expirée. Reconnectez-vous.');
    const payload = { user_id: activeUser.id, ...patch, updated_at: new Date().toISOString() };
    const { data, error } = await client.from('customer_preferences').upsert(payload, { onConflict: 'user_id' }).select().single();
    if (error) throw error;
    customerPreferences = data;
    renderQuestionnaireAvailability();
    return data;
  }

  const communicationDefaults = Object.freeze({ booking_review_email:true, ovr_news:false });
  function applyCommunicationConsent(preferences) {
    const form=get('#customer-communication-consent-form');
    if (!form) return;
    for (const [name, fallback] of Object.entries(communicationDefaults)) {
      const field=form.elements[name], saved=preferences?.notification_preferences?.[name];
      if (!field) continue;
      field.checked=typeof saved==='boolean' ? saved : fallback;
      field.disabled=communicationPending;
    }
  }
  let communicationPending=false;
  get('#customer-communication-consent-form')?.addEventListener('submit', (event) => event.preventDefault());
  get('#customer-communication-consent-form')?.addEventListener('change', async (event) => {
    const field=event.target, form=event.currentTarget, feedback=get('#myovr-communications-feedback');
    if (!activeUser || communicationPending || !Object.hasOwn(communicationDefaults,field.name)) return;
    const owner=activeUser.id, next=field.checked;
    communicationPending=true;
    for (const name of Object.keys(communicationDefaults)) form.elements[name].disabled=true;
    feedback.textContent='Enregistrement…';
    try {
      const changed=await savePreferences({
        notification_preferences:{...(customerPreferences?.notification_preferences||{}),[field.name]:next}
      });
      if (activeUser?.id!==owner) return;
      feedback.textContent=next?'Préférence activée.':'Préférence désactivée.';
      customerPreferences=changed;
    } catch (_) {
      if (activeUser?.id===owner) feedback.textContent='Impossible d’enregistrer le choix. Le réglage précédent a été rétabli.';
    } finally {
      communicationPending=false;
      if (activeUser?.id===owner) applyCommunicationConsent(customerPreferences);
      if (activeUser?.id===owner && !form.closest('[hidden]')) field.focus({preventScroll:true});
    }
  });

  let quokkaPreferencePending=false;
  const quokkaSwitches = getAll('[data-myovr-quokka-switch]');
  function renderQuokkaPreference(enabled) {
    quokkaSwitches.forEach(field => { field.checked=enabled; field.disabled=quokkaPreferencePending; });
    window.dispatchEvent(new CustomEvent('myovr:quokka-preference',{detail:{enabled}}));
  }
  function showQuokkaPreference(preferences) {
    renderQuokkaPreference(preferences?.profile_settings?.quokka_help !== false);
  }
  quokkaSwitches.forEach(field=>field.addEventListener('change',async (event)=>{
    const source=event.currentTarget;
    const status=source.closest('[data-quokka-setting-card]')?.querySelector('[data-quokka-setting-status]');
    if (!activeUser || quokkaPreferencePending) return;
    const owner=activeUser.id, enabled=source.checked;
    quokkaPreferencePending=true;
    getAll('[data-quokka-setting-status]').forEach(node=>{node.textContent='';});
    if (status) status.textContent='Enregistrement…';
    renderQuokkaPreference(enabled);
    try {
      await savePreferences({profile_settings:{...(customerPreferences?.profile_settings||{}),quokka_help:enabled}});
      if (activeUser?.id===owner && status) status.textContent=enabled?'Aide des quokkas activée.':'Aide des quokkas désactivée.';
    } catch (_) {
      if (activeUser?.id===owner && status) status.textContent='Impossible d’enregistrer le choix. Le réglage précédent a été rétabli.';
    } finally {
      quokkaPreferencePending=false;
      if (activeUser) showQuokkaPreference(customerPreferences);
      if (activeUser?.id===owner && source.getClientRects().length) source.focus({preventScroll:true});
    }
  }));

  function applyTheme(theme) {
    const selected = themeNames.has(theme) ? theme : 'normal';
    dashboard.dataset.theme = selected;
    getAll('[data-theme-choice]').forEach((button) => {
      const active = button.dataset.themeChoice === selected;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  const preferenceHeadings = Object.freeze({ addresses:'#myovr-preferences-addresses', vehicles:'#myovr-preferences-vehicles', valets:'#myovr-preferences-valet', responses:'#myovr-preferences-responses', questionnaire:'#myovr-preferences-questionnaire' });
  let activePreferencePane = 'addresses';
  function renderQuestionnaireResponses() {
    const list=get('[data-myovr-questionnaire-responses]');
    if (!list) return;
    list.replaceChildren();
    const answers=customerPreferences?.onboarding_answers || {};
    const names={
      main_service:'Service OVR préféré',valet_gender:'Préférence de chauffeur',
      licence_experience:'Expérience du chauffeur',events:'Occasions',vehicle_info:'Véhicule',
      home_address:'Adresse de domicile renseignée',preferences:'Préférences de trajet'
    };
    for(const field of onboardingQuestions) {
      const answer=answers[field.key];
      let values;
      if(field.fields) {
        values=field.fields.filter(([key])=>typeof answer?.[key]==='string' && answer[key].trim())
          .map(([key,label])=>label.replace(/ \(facultatif\)/,'')+' : '+answer[key].trim());
      } else if(field.options) {
        const picked=Array.isArray(answer)?answer:[answer];
        values=field.options.filter(([key])=>picked.includes(key)).map(([,label])=>label);
        if(field.key==='events' && picked.includes('daily')) values.push('Besoins du quotidien (ancienne réponse)');
      } else values=typeof answer==='string' && answer.trim() ? [answer.trim()] : [];
      if(!values.length) continue;
      const row=document.createElement('div'), label=document.createElement('dt'), value=document.createElement('dd');
      label.textContent=names[field.key];value.textContent=values.join(' · ');
      row.append(label,value);list.append(row);
    }
    const empty=get('[data-myovr-questionnaire-empty]');
    if(empty) empty.hidden=Boolean(list.childElementCount);
  }
  async function reuseQuestionnaireProfile(options = {}) {
    const owner=activeUser?.id;
    const answers=customerPreferences?.onboarding_answers;
    if(!owner || (!options.p_refresh_vehicle && !options.p_refresh_home && !answers?.vehicle_info && !answers?.home_address)) return null;
    const { data,error }=await client.rpc('myovr_reuse_questionnaire_profile',options);
    if(error) throw error;
    if(activeUser?.id!==owner) return null;
    return data;
  }
  function renderQuestionnaireAvailability() {
    renderQuestionnaireResponses();
    const complete = Boolean(customerPreferences?.onboarding_completed_at);
    getAll('[data-questionnaire-available]').forEach((button) => { button.hidden = complete; });
    if (complete && activePreferencePane === 'questionnaire') showPreferencePane('addresses');
  }
  function showPreferencePane(requested) {
    activePreferencePane = requested === 'questionnaire' && customerPreferences?.onboarding_completed_at ? 'addresses' : requested;
    getAll('[data-preference-pane]').forEach((pane) => { pane.hidden = pane.dataset.preferencePane !== activePreferencePane; });
  }
  function revealMyovrTab(button) {
    const bar = button?.closest('.myovr-title-tabs');
    if (!bar || bar.scrollWidth <= bar.clientWidth) return;
    const area=bar.getBoundingClientRect(), selected=button.getBoundingClientRect();
    const delta=selected.left < area.left ? selected.left-area.left-6
      : selected.right > area.right ? selected.right-area.right+6 : 0;
    if (delta) bar.scrollBy({left:delta,behavior:'instant'});
  }
  getAll('[data-myovr-settings-group-tab]').forEach((button) => button.addEventListener('click', () => {
    const target=button.dataset.myovrSettingsGroupTab;
    getAll('[data-myovr-settings-group]').forEach((section) => { section.hidden=section.dataset.myovrSettingsGroup!==target; });
    getAll('[data-myovr-settings-group-tab]').forEach((tab) => tab.setAttribute('aria-pressed',String(tab===button)));
    revealMyovrTab(button);
  }));
  const profilePanes = ['profile', 'security', 'sessions', 'preferences', 'language', 'units', 'account'];
  function navigateDashboard(name) {
    const preferenceTarget = Object.hasOwn(preferenceHeadings, name) ? name : null;
    const profilePane = preferenceTarget ? 'preferences' : profilePanes.includes(name) ? name : null;
    const visibleView = profilePane ? 'profile' : name;
    const insideProfile = profilePane && get('[data-myovr-panel="profile"]')?.hidden === false;
    if (profilePane === 'preferences') showPreferencePane(preferenceTarget || 'addresses');
    getAll('[data-myovr-panel]').forEach((panel) => { panel.hidden = panel.dataset.myovrPanel !== visibleView; });
    getAll('[data-profile-pane]').forEach((pane) => { pane.hidden = pane.dataset.profilePane !== profilePane; });
    getAll('[data-myovr-view]').forEach((button) => {
      const preferenceShortcut = button.hasAttribute('data-preference-shortcut');
      const profileShortcut = button.hasAttribute('data-profile-shortcut');
      const active = preferenceShortcut ? profilePane === 'preferences' && button.dataset.myovrView === activePreferencePane
        : profileShortcut ? button.dataset.myovrView === profilePane
        : button.classList.contains('myovr-user-profile') ? visibleView === 'profile'
        : button.dataset.myovrView === (profilePane || visibleView);
      button.classList.toggle('is-active', active);
      if (profileShortcut) button.setAttribute('aria-pressed', String(active));
      else if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    dashboard.classList.remove('sidebar-open');
    const backdrop = get('[data-menu-close]');
    if (backdrop) backdrop.hidden = true;
    const toggle = get('[data-menu-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    if (!insideProfile) get('.myovr-main')?.scrollTo({ top: 0, behavior:'instant' });
    if (preferenceTarget) {
      get('[data-preference-shortcut][aria-current="page"]')?.focus({preventScroll:true});
    } else if (insideProfile) {
      get('[data-profile-shortcut][aria-pressed="true"]')?.focus({preventScroll:true});
    } else if (['settings','profile','notifications','appearance','privacy','about'].includes(visibleView)) {
      get('[data-myovr-panel="'+visibleView+'"] h1')?.focus({preventScroll:true});
    }
    if (profilePane) {
      revealMyovrTab(get('[data-profile-shortcut][aria-pressed="true"]'));
      if (profilePane === 'preferences') revealMyovrTab(get('[data-preference-shortcut][aria-current="page"]'));
    }
    window.dispatchEvent(new CustomEvent('myovr:view-changed', { detail: { view: profilePane || visibleView } }));
  }

  function markAvatar(path) {
    const renderVersion = ++avatarRenderVersion;
    const fallbackNodes = getAll('[data-avatar-fallback]');
    const imageNodes = getAll('[data-avatar-image]');
    const first = get('[data-sidebar-first-name]')?.textContent || '';
    const initials = first.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'OVR';
    fallbackNodes.forEach((node) => { node.textContent = initials; node.hidden = false; });
    imageNodes.forEach((node) => { node.hidden = true; node.removeAttribute('src'); });
    if (!path) return;
    client.storage.from('my-ovr-avatars').createSignedUrl(path, 86400).then(({ data, error }) => {
      if (renderVersion !== avatarRenderVersion || error || !data?.signedUrl) return;
      imageNodes.forEach((node) => {
        const target = node.dataset.avatarImage;
        const fallback = target ? get(`[data-avatar-fallback="${target}"]`) : null;
        node.onload = () => { node.hidden = false; if (fallback) fallback.hidden = true; };
        node.onerror = () => { node.hidden = true; if (fallback) fallback.hidden = false; };
        node.src = data.signedUrl;
      });
    }).catch(() => {});
  }
  window.setInterval(() => {
    if (activeUser && activeAvatarPath) markAvatar(activeAvatarPath);
  }, 12 * 60 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && activeUser && activeAvatarPath) markAvatar(activeAvatarPath);
  });

  function renderRecords(container, rows, type) {
    if (!container) return;
    container.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'myovr-empty-note';
      empty.textContent = type === 'vehicle' ? 'Aucun véhicule enregistré.' : 'Aucune adresse favorite enregistrée.';
      container.append(empty);
      return;
    }
    rows.forEach((row) => {
      const card = document.createElement('article');
      card.className = 'myovr-record';
      const details = document.createElement('div');
      const title = document.createElement('strong');
      const description = document.createElement('small');
      const remove = document.createElement('button');
      title.textContent = row.label;
      if (type === 'vehicle') {
        description.textContent = [row.make, row.model, row.year, row.color, {manual:'Manuelle',automatic:'Automatique'}[row.transmission], row.registration].filter(Boolean).join(' · ') || 'Véhicule personnel';
      } else {
        description.textContent = `${row.category === 'home' ? 'Domicile' : row.category === 'work' ? 'Travail' : 'Autre'} · ${row.address}`;
      }
      remove.type = 'button';
      remove.textContent = 'Supprimer';
      remove.setAttribute('aria-label', `Supprimer ${row.label}`);
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Supprimer « ${row.label} » de vos ${type === 'vehicle' ? 'véhicules' : 'adresses favorites'} ?`)) return;
        remove.disabled = true;
        try {
          const table = type === 'vehicle' ? 'customer_vehicles' : 'customer_favorite_addresses';
          const { error } = await client.from(table).delete().eq('id', row.id).eq('user_id', activeUser.id);
          if (error) throw error;
          await loadOwnedRecords(type);
          say(type === 'vehicle' ? 'Véhicule supprimé.' : 'Adresse favorite supprimée.');
        } catch (error) { say(error.message || 'La suppression a échoué.', true); remove.disabled = false; }
      });
      details.append(title, description);
      card.append(details, remove);
      container.append(card);
    });
  }

  async function loadOwnedRecords(type) {
    const table = type === 'vehicle' ? 'customer_vehicles' : 'customer_favorite_addresses';
    const container = get(type === 'vehicle' ? '#customer-vehicles-list' : '#customer-addresses-list');
    const { data, error } = await client.from(table).select('*').eq('user_id', activeUser.id).order('created_at', { ascending: false });
    if (error) throw error;
    renderRecords(container, data || [], type);
  }

  let bookingChauffeurVersion = 0;
  let bookingStatusMonitor=null;
  const contactBookingStatuses=new Set(['accepted','in_progress']);
  function phoneEligible(slot){
    const end=Number(slot.dataset.contactExpires);
    return contactBookingStatuses.has(slot.dataset.contactStatus)&&Number.isFinite(end)&&Date.now()<end;
  }
  function clearSlotPhone(slot){
    slot.querySelector('.myovr-driver-contact-center')?.remove();
    slot.querySelector('.myovr-driver-contact-availability')?.remove();
    slot.classList.add('myovr-driver-no-contact');
  }
  function enforceBookingPhoneExpiry(monitor){
    if(bookingStatusMonitor!==monitor||activeUser?.id!==monitor.ownerId)return;
    clearTimeout(monitor.expiryTimer);
    let next=Infinity;
    document.querySelectorAll('.myovr-booked-chauffeur[data-assigned-driver-booking]').forEach(slot=>{
      if(!phoneEligible(slot))clearSlotPhone(slot);
      else next=Math.min(next,Number(slot.dataset.contactExpires));
    });
    if(Number.isFinite(next))monitor.expiryTimer=setTimeout(()=>enforceBookingPhoneExpiry(monitor),Math.min(2147483647,Math.max(1,next-Date.now())));
  }
  function stopBookingStatusMonitor(){
    const monitor=bookingStatusMonitor;bookingStatusMonitor=null;
    if(!monitor)return;
    clearInterval(monitor.timer);
    clearTimeout(monitor.expiryTimer);
    window.removeEventListener('focus',monitor.check);
    document.removeEventListener('visibilitychange',monitor.check);
    if(monitor.channel) Promise.resolve(client.removeChannel(monitor.channel)).catch(()=>{});
  }
  function hideBookingContact(id){
    document.querySelectorAll('.myovr-booked-chauffeur[data-assigned-driver-booking]').forEach(node=>{
      if(node.dataset.assignedDriverBooking===id)node.remove();
    });
  }
  function bookingStatusChanged(monitor,id,status){
    if(bookingStatusMonitor!==monitor||activeUser?.id!==monitor.ownerId||!monitor.statuses.has(id))return false;
    const previous=monitor.statuses.get(id);
    if(previous===status)return false;
    monitor.statuses.set(id,status);
    if(status==='completed'){
      document.querySelectorAll('.myovr-booked-chauffeur[data-assigned-driver-booking]').forEach(slot=>{if(slot.dataset.assignedDriverBooking===id){slot.dataset.contactStatus=status;clearSlotPhone(slot);}});
    }else if(!contactBookingStatuses.has(status))hideBookingContact(id);
    return true;
  }
  function startBookingStatusMonitor(ownerId){
    if(!ownerId){stopBookingStatusMonitor();return null;}
    if(bookingStatusMonitor?.ownerId===ownerId)return bookingStatusMonitor;
    stopBookingStatusMonitor();
    document.querySelectorAll('.myovr-booked-chauffeur').forEach(node=>node.remove());
    const monitor={ownerId,statuses:new Map(),checking:false,channel:null,timer:null,expiryTimer:null,check:null};
    bookingStatusMonitor=monitor;
    monitor.check=async()=>{
      enforceBookingPhoneExpiry(monitor);
      if(bookingStatusMonitor!==monitor||activeUser?.id!==ownerId||document.visibilityState==='hidden'||monitor.checking)return;
      const ids=[...new Set([...document.querySelectorAll('.myovr-booked-chauffeur[data-assigned-driver-booking]')]
        .filter(node=>!node.hidden&&node.getClientRects().length>0&&phoneEligible(node))
        .map(node=>node.dataset.assignedDriverBooking)
        .filter(id=>contactBookingStatuses.has(monitor.statuses.get(id))))];
      if(!ids.length)return;
      const version=bookingChauffeurVersion;monitor.checking=true;
      try{
        const {data,error}=await client.from('customer_bookings').select('id,status').eq('user_id',ownerId).in('id',ids);
        if(error||!Array.isArray(data)||bookingStatusMonitor!==monitor||activeUser?.id!==ownerId||bookingChauffeurVersion!==version)return;
        const rows=new Map(data.map(row=>[row.id,row.status]));
        let changed=false;
        for(const id of ids)if(bookingStatusChanged(monitor,id,rows.get(id)||'unavailable'))changed=true;
        if(changed)void loadCustomerBookings();
      }catch{/* Realtime remains active; retry on the next visible check. */}
      finally{monitor.checking=false;}
    };
    try{
      monitor.channel=client.channel('myovr-booking-contact-status-'+ownerId)
        .on('postgres_changes',{event:'UPDATE',schema:'public',table:'customer_bookings',filter:'user_id=eq.'+ownerId},payload=>{
          if(payload?.new?.user_id!==ownerId||!bookingStatusChanged(monitor,payload.new.id,payload.new.status))return;
          void loadCustomerBookings();
        }).subscribe();
    }catch{/* Focus and the bounded status check still work if realtime is unavailable. */}
    monitor.timer=setInterval(monitor.check,25000);
    window.addEventListener('focus',monitor.check);
    document.addEventListener('visibilitychange',monitor.check);
    return monitor;
  }
  window.addEventListener('myovr:signed-out', () => {
    bookingChauffeurVersion++;
    stopBookingStatusMonitor();
    document.querySelectorAll('.myovr-booked-chauffeur').forEach(node => node.remove());
  });
  async function renderBookingChauffeurs(cards, ownerId, version) {
    try {
      if (!cards.size || !ownerId) return;
      const {data,error}=await client.functions.invoke('myovr-booking-chauffeurs',{body:{booking_ids:[...cards.keys()]}});
      if(error || version!==bookingChauffeurVersion || activeUser?.id!==ownerId || !Array.isArray(data?.chauffeurs)) return;
      const expectedOrigin=new URL(window.OVR_SUPABASE_CONFIG?.url || client.supabaseUrl).origin;
      const contactRequests=new Map();
      for (const row of data.chauffeurs) {
        if(!cards.has(row.booking_id) || typeof row.first_name!=='string' ||
          !row.first_name.trim() || row.first_name.length>80 || typeof row.portrait_url!=='string') continue;
        let url;
        try { url=new URL(row.portrait_url); } catch { continue; }
        if(url.protocol!=='https:' || url.origin!==expectedOrigin ||
          !url.pathname.startsWith('/storage/v1/object/sign/ovr-driver-portraits/') ||
          !url.searchParams.has('token')) continue;
        for (const slot of cards.get(row.booking_id)) {
          if(!slot.isConnected)continue;
          const name=document.createElement('strong');
          name.textContent=row.first_name.trim();
          const label=document.createElement('span');
          label.textContent='Votre chauffeur';
          const words=document.createElement('span');
          words.append(label,name);
          const image=document.createElement('img');
          image.alt='';image.referrerPolicy='no-referrer';image.decoding='async';image.width=image.height=56;
          image.addEventListener('error',()=>image.remove(),{once:true});
          image.src=url.href;
          const bookingId=slot.dataset.assignedDriverBooking;
          const identity=document.createElement('span');
          identity.className='myovr-booked-chauffeur-identity';
          identity.append(image,words);
          slot.replaceChildren(identity);
          if(bookingId){
            slot.classList.add('myovr-driver-with-contact');
            const contact=driverContact(row.booking_id,slot,ownerId,version,row,contactRequests);
            slot.append(contact.center,contact.toggle,contact.panel);
          }
          if(!phoneEligible(slot))clearSlotPhone(slot);
          slot.dataset.favoriteDriverBooking=row.booking_id;
          slot.hidden=false;
        }
      }
    } catch { /* The travel details stay usable if the portrait service is unavailable. */ }
  }

  function literalPickupTime(date) {
    if (!Number.isFinite(date.getTime())) return 'À confirmer';
    const timeZone='Europe/Paris';
    const parisYear=new Intl.DateTimeFormat('fr-FR',{year:'numeric',timeZone});
    const day=new Intl.DateTimeFormat('fr-FR',{
      weekday:'long',day:'numeric',month:'long',timeZone,
      ...(parisYear.format(date)!==parisYear.format(new Date())?{year:'numeric'}:{})
    }).format(date);
    const parts=new Intl.DateTimeFormat('fr-FR',{hour:'numeric',minute:'2-digit',hourCycle:'h23',timeZone}).formatToParts(date);
    return day[0].toLocaleUpperCase('fr-FR')+day.slice(1)+' à '+parts.find(part=>part.type==='hour').value+' h '+parts.find(part=>part.type==='minute').value;
  }
  function confirmedBookingDetails(row,date,amount,duration) {
    const trip=document.createElement('div'); trip.className='myovr-confirmed-trip';
    const fields=[
      ['Date et heure de prise en charge',literalPickupTime(date),'pickup'],
      ['Adresse de départ',row.origin_label || 'Non renseignée','origin'],
      ['Adresse d’arrivée',row.destination_label || 'Non renseignée','destination']
    ];
    for (const [label,value,kind] of fields) {
      const field=document.createElement('div'); field.className='myovr-confirmed-field myovr-confirmed-field-'+kind;
      const title=document.createElement('span'); title.textContent=label;
      const detail=document.createElement('strong'); detail.textContent=value;
      field.append(title,detail);
      if(kind==='pickup'){
        const price=document.createElement('p'); price.className='myovr-confirmed-cost';
        price.textContent=amount+(Number.isFinite(duration)&&duration>0?' · '+duration+(duration===1?' minute de trajet':' minutes de trajet'):'');
        field.append(price);
      }
      trip.append(field);
    }
    return trip;
  }
  let assignedDriverPanelCounter=0;
  function driverContact(bookingId,slot,ownerId,version,visibleDriver,contactRequests) {
    const center=document.createElement('div');center.className='myovr-driver-contact-center';
    const phoneLabel=document.createElement('span');phoneLabel.textContent='Téléphone de votre chauffeur';
    const phoneValue=document.createElement('span');phoneValue.className='myovr-driver-phone-value';phoneValue.textContent='Téléphone indisponible';
    center.append(phoneLabel,phoneValue);
    const toggle=document.createElement('button');toggle.type='button';toggle.className='myovr-assigned-driver-open';
    const toggleLabel=document.createElement('span');toggleLabel.textContent='Plus d’informations sur le chauffeur';
    const chevron=document.createElement('span');chevron.className='myovr-driver-chevron';chevron.setAttribute('aria-hidden','true');chevron.textContent='⌄';
    toggle.append(toggleLabel,chevron);toggle.setAttribute('aria-expanded','false');
    const panel=document.createElement('div');panel.className='myovr-assigned-driver-inline-panel';
    panel.id='myovr-driver-info-'+(++assignedDriverPanelCounter);panel.hidden=true;
    toggle.setAttribute('aria-controls',panel.id);
    toggle.addEventListener('click',()=>{
      if(version!==bookingChauffeurVersion||activeUser?.id!==ownerId||!slot.isConnected)return;
      panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));
    });
    function paragraph(text,css=''){
      const p=document.createElement('p');if(css)p.className=css;p.textContent=text;panel.append(p);
    }
    function present(row){
      panel.replaceChildren();
      paragraph('Je m’appelle '+row.first_name.trim()+', je suis votre chauffeur OVR.','myovr-driver-intro');
      if(Number.isInteger(row.license_years)&&row.license_years>=0&&row.license_years<=99)
        paragraph(row.license_years===0?'J’ai obtenu mon permis il y a moins d’un an.':`Je possède mon permis de conduire depuis ${row.license_years} ${row.license_years===1?'an':'ans'}.`,'myovr-driver-experience');
      paragraph('✓ Mon profil a été vérifié par OVR.','myovr-driver-verified');
      paragraph('Votre sécurité est ma priorité.','myovr-driver-safety-heading');
      paragraph('Je viens vous chercher à l’adresse et à l’heure convenues lors de votre réservation.');
      paragraph('Je conduis votre propre voiture pour vous accompagner jusqu’à votre destination.');
      paragraph('Avant de partir, je vérifie que les conditions de sécurité sont réunies.');
      paragraph('Pendant le trajet, j’adopte une conduite prudente et je veille à votre confort.');
      if(phoneEligible(slot))paragraph('Je reste joignable pour organiser votre prise en charge.','myovr-driver-contact-availability');
      paragraph('Mon rôle est de vous permettre de rentrer sereinement, sans avoir à prendre le volant.');
      paragraph('Une fois votre trajet terminé, OVR organise mon retour avec sa navette de chauffeurs.');
    }
    paragraph('Chargement des informations de votre chauffeur…');
    // Defer until appended; never render a late result into another session or booking.
    Promise.resolve().then(async()=>{
      const current=()=>slot.isConnected&&panel.isConnected&&version===bookingChauffeurVersion&&activeUser?.id===ownerId;
      if(!current())return;
      try{
        if(!contactRequests.has(bookingId))contactRequests.set(bookingId,client.functions.invoke('myovr-booking-chauffeurs',{body:{booking_ids:[bookingId],assigned_driver_contact:true}}));
        const {data,error}=await contactRequests.get(bookingId);
        if(!current())return;
        if(error||!Array.isArray(data?.chauffeurs))throw Error('unavailable');
        const row=data.chauffeurs.find(item=>item.booking_id===bookingId);
        if(!row||typeof row.first_name!=='string'||row.first_name.trim()!==visibleDriver.first_name.trim()||typeof row.portrait_url!=='string')throw Error('unavailable');
        const url=new URL(row.portrait_url), expectedOrigin=new URL(window.OVR_SUPABASE_CONFIG?.url||client.supabaseUrl).origin;
        const shownPhoto=new URL(visibleDriver.portrait_url);
        if(url.protocol!=='https:'||url.origin!==expectedOrigin||url.pathname!==shownPhoto.pathname||!url.pathname.startsWith('/storage/v1/object/sign/ovr-driver-portraits/')||!url.searchParams.has('token'))throw Error('unavailable');
        present(row);
        if(!phoneEligible(slot))clearSlotPhone(slot);
        if(phoneEligible(slot)&&typeof row.phone==='string'&&/^(?:\+[1-9][0-9]{7,14}|0[1-9][0-9]{8})$/.test(row.phone)){
          const phone=document.createElement('a');phone.className='myovr-assigned-driver-phone';
          const canonical=/^0[1-9][0-9]{8}$/.test(row.phone)?'+33'+row.phone.slice(1):row.phone;
          const local=/^\+33[1-9][0-9]{8}$/.test(canonical)?'0'+canonical.slice(3):canonical;
          phone.href='tel:'+canonical;
          phone.textContent=/^0[1-9][0-9]{8}$/.test(local)?local.match(/../g).join(' '):local;
          const canContact=()=>current()&&phoneEligible(slot);
          const guard=event=>{if(!canContact()){event.preventDefault();clearSlotPhone(slot);}};
          phone.addEventListener('click',guard);
          phoneValue.replaceWith(phone);
          const actions=document.createElement('div');actions.className='myovr-driver-contact-actions';
          const makeLink=(label,href)=>{const a=document.createElement('a');a.textContent=label;a.href=href;a.addEventListener('click',guard);return a;};
          const call=makeLink('Appeler','tel:'+canonical);call.setAttribute('aria-label','Appeler '+row.first_name.trim());
          const sms=makeLink('Envoyer un SMS','sms:'+canonical);sms.setAttribute('aria-label','Envoyer un SMS à '+row.first_name.trim());
          const copy=document.createElement('button');copy.type='button';copy.textContent='Copier le numéro';
          copy.addEventListener('click',async()=>{if(!canContact()){clearSlotPhone(slot);return;}try{await navigator.clipboard.writeText(canonical);if(canContact())copy.textContent='Numéro copié ✓';}catch{if(canContact())copy.textContent='Sélectionnez le numéro ci-dessus';}});
          actions.append(call,sms,copy);center.append(actions);
          const help=document.createElement('small');help.className='myovr-driver-contact-help';help.textContent='Sur ordinateur, vous pouvez copier le numéro si votre application de téléphone ou de SMS ne s’ouvre pas.';center.append(help);
        }
      }catch{if(current()){panel.replaceChildren();paragraph('Informations sur le chauffeur indisponibles.');}}
    });
    return {center,toggle,panel};
  }

  async function loadCustomerBookings() {
    const chauffeurVersion=++bookingChauffeurVersion, ownerId=activeUser?.id, chauffeurCards=new Map();
    const monitor=startBookingStatusMonitor(ownerId);
    if(!monitor)return;
    const containers = [get('#myovr-bookings-list'), get('#myovr-history-list')].filter(Boolean);
    try {
      const { data, error } = await client.from('customer_bookings')
        .select('id,reservation_number,service_type,status,origin_label,destination_label,distance_meters,duration_seconds,estimated_price_cents,pickup_at,created_at,updated_at,decline_reason,vehicle_snapshot,allow_foldable_transport,preferred_valet,additional_info,payment_method,payment_status,amount_paid_cents,payment_received_at,payment_reference,cash_booking_fixed')
        .eq('user_id', ownerId).order('pickup_at', { ascending: false }).limit(50);
      if (error) throw error;
      const rows = data || [];
      const checkout = window.MyOVRStripeCheckout;
      const stripeAvailable = rows.some(row=>['pending_payment','pending_validation','under_review'].includes(row.status)) && await checkout?.available(client,ownerId);
      if (activeUser?.id !== ownerId || chauffeurVersion !== bookingChauffeurVersion) return;
      const historyResult = rows.length
        ? await client.from('customer_booking_status_history').select('booking_id,status,reason,created_at').in('booking_id', rows.map((row) => row.id)).order('created_at', { ascending: true })
        : { data: [], error: null };
      if (historyResult.error) throw historyResult.error;
      const paymentHistoryResult = rows.length ? await client.from('customer_booking_payment_history').select('booking_id,payment_method,amount_cents,payment_status,reference,created_at').in('booking_id', rows.map((row) => row.id)).order('created_at', { ascending: true }) : { data: [], error: null };
      if (paymentHistoryResult.error && !['42P01','PGRST205'].includes(paymentHistoryResult.error.code)) throw paymentHistoryResult.error;
      if(activeUser?.id!==ownerId||chauffeurVersion!==bookingChauffeurVersion||bookingStatusMonitor!==monitor)return;
      monitor.statuses=new Map(rows.map(row=>[row.id,row.status]));
      const paymentHistory = new Map();
      (paymentHistoryResult.data || []).forEach((item) => { if (!paymentHistory.has(item.booking_id)) paymentHistory.set(item.booking_id, []); paymentHistory.get(item.booking_id).push(item); });
      const history = new Map();
      (historyResult.data || []).forEach((item) => {
        if (!history.has(item.booking_id)) history.set(item.booking_id, []);
        history.get(item.booking_id).push(item);
      });
      const labels = { pending_payment:'Brouillon · paiement requis', pending_validation: 'En attente de validation', under_review: 'En cours d\u2019\u00e9tude', accepted: 'Accept\u00e9e', refused: 'Refus\u00e9e', in_progress: 'En cours', completed: 'Termin\u00e9e', cancelled: 'Annul\u00e9e' };
      const messages = {
        pending_payment:'Votre demande n’a pas encore été transmise à OVR. Effectuez votre paiement sécurisé pour l’envoyer.',
        pending_validation: 'Votre demande a bien \u00e9t\u00e9 re\u00e7ue. Notre \u00e9quipe va prochainement la traiter.',
        under_review: 'Notre \u00e9quipe \u00e9tudie actuellement votre demande.',
        accepted: 'Bonne nouvelle ! Votre r\u00e9servation est confirm\u00e9e.',
        refused: 'Nous ne pouvons malheureusement pas donner suite \u00e0 votre demande.',
        in_progress: 'Votre course est en cours.', completed: 'Merci d\u2019avoir voyag\u00e9 avec OVR !', cancelled: 'Votre r\u00e9servation a \u00e9t\u00e9 annul\u00e9e.',
      };
      const classes = { pending_payment:'pending', pending_validation: 'pending', under_review: 'review', accepted: 'accepted', refused: 'refused', in_progress: 'progress', completed: 'completed', cancelled: 'cancelled' };
      const addLine = (parent, label, value) => {
        if (value === null || value === undefined || value === '') return;
        const line = document.createElement('p');
        const title = document.createElement('strong');
        title.textContent = label + ' : ';
        line.append(title, document.createTextNode(String(value)));
        parent.append(line);
      };
      const makeCard = (row) => {
        const card = document.createElement('article');
        const draftRefund = row.status==='pending_payment'&&['refund_review','refund_partial','refunded'].includes(row.payment_status);
        const statusClass = ({ pending_validation: 'pending', under_review: 'review', accepted: 'accepted', refused: 'rejected', cancelled: 'rejected', in_progress: 'progress', completed: 'completed' })[row.status] || 'pending';
        card.className = `myovr-booking-record booking-status-${draftRefund?'rejected':statusClass}`;
        const id = document.createElement('strong');
        id.textContent = draftRefund?'Dossier de remboursement':row.status==='pending_payment'?'Brouillon de course · paiement requis':row.reservation_number || 'Demande de réservation';
        const route = document.createElement('p');
        route.className = 'myovr-booking-route';
        route.textContent = (row.origin_label || 'D\u00e9part') + ' \u2192 ' + (row.destination_label || 'Destination');
        const date = new Date(row.pickup_at);
        const details = document.createElement('small');
        const distance = (row.distance_meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
        const duration = Math.ceil(row.duration_seconds / 60);
        const amount = row.estimated_price_cents === null ? 'Tarif \u00e0 confirmer' : (row.estimated_price_cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 }) + ' \u20ac';
        details.textContent = date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) + ' \u00b7 ' + distance + ' km \u00b7 ' + duration + ' min \u00b7 ' + amount;
        const waitingForDriver=['pending_validation','under_review'].includes(row.status)&&(row.payment_status==='paid_online'||(row.payment_method==='cash_on_site'&&row.payment_status==='due_on_site'));
        const status = document.createElement('span');
        status.className = 'myovr-booking-status status-' + (draftRefund?'refused':(classes[row.status] || 'pending'));
        status.textContent = draftRefund?'Course non transmise':waitingForDriver?'En attente d’un chauffeur':(labels[row.status] || row.status);
        const unpaidClosed = ['cancelled','refused'].includes(row.status) && Number(row.amount_paid_cents||0)===0 && !['checkout_open','refund_review','refund_partial','refunded'].includes(row.payment_status);
        const payment = document.createElement('span');
        payment.className = 'myovr-booking-status payment-' + (row.payment_status || 'due_on_site');
        payment.textContent = (checkout?.labels[row.payment_status] || ({ due_on_site: 'Paiement à régler sur place', paid_card_on_site: 'Réglé par carte bancaire', paid_cash_on_site: 'Réglé en espèces', partially_paid: 'Paiement partiel', failed: 'Paiement échoué', authorized: 'Autorisation bancaire', cancelled: 'Paiement annulé', refunded: 'Remboursé' })[row.payment_status] || 'Paiement à régler sur place');
        if(row.payment_method==='cash_on_site'&&row.payment_status==='due_on_site')payment.textContent='À régler en espèces lors de la prise en charge';
        if(unpaidClosed){payment.className='myovr-booking-status payment-cancelled';payment.textContent='Aucun montant à régler';}
        const message = document.createElement('p');
        message.className = 'myovr-booking-client-message';
        message.textContent = draftRefund?'La course n’a pas été transmise à OVR. Consultez le statut du remboursement ci-dessus ou contactez OVR.':waitingForDriver?'Votre demande de réservation a bien été prise en compte. Nous recherchons votre chauffeur. Vous recevrez ses informations dès qu’il sera confirmé.':(messages[row.status] || '');
        const updated = document.createElement('small');
        updated.className = 'myovr-booking-updated';
        updated.textContent = 'Derni\u00e8re mise \u00e0 jour : ' + new Date(row.updated_at || row.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
        if(row.status==='accepted'){
          card.append(id,status,confirmedBookingDetails(row,date,amount,duration),payment,message);
        }else{
          card.append(id,route,details,status,payment,message);
        }
        if(['accepted','in_progress','completed'].includes(row.status)){
          const chauffeur=document.createElement('div');
          chauffeur.className='myovr-booked-chauffeur';
          chauffeur.hidden=true;
          chauffeur.dataset.assignedDriverBooking=row.id;
          chauffeur.dataset.contactStatus=row.status;
          const end=Date.parse(row.pickup_at)+Math.ceil(Number(row.duration_seconds)/60)*60000;
          chauffeur.dataset.contactExpires=Number.isFinite(end)&&Number(row.duration_seconds)>0?String(end):'0';
          if(!chauffeurCards.has(row.id))chauffeurCards.set(row.id,[]);
          chauffeurCards.get(row.id).push(chauffeur);
          card.append(chauffeur);
        }
        checkout?.addControls(card,row,client,ownerId,stripeAvailable);
        card.append(updated);
        if (row.status === 'refused' && row.decline_reason) addLine(card, 'Motif du refus', row.decline_reason);
        const disclosure = document.createElement('details');
        disclosure.className = 'myovr-booking-details';
        const summary = document.createElement('summary');
        summary.textContent = 'Voir les d\u00e9tails';
        disclosure.append(summary);
        addLine(disclosure, 'Date et heure', date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }));
        addLine(disclosure, 'D\u00e9part', row.origin_label);
        addLine(disclosure, 'Destination', row.destination_label);
        addLine(disclosure, 'Service', row.service_type === 'personal_return' ? 'Prise en charge de moi et de ma voiture' : 'Prise en charge de ma voiture uniquement');
        addLine(disclosure, 'Montant estim\u00e9', amount);
        addLine(disclosure, 'Moyen de paiement', row.payment_method === 'card_on_site' ? 'Carte bancaire sur place' : row.payment_method === 'cash_on_site' ? 'Espèces sur place' : row.payment_method === 'card_online' ? 'Carte en ligne via Stripe' : 'À régler sur place');
        addLine(disclosure, 'Statut du paiement', unpaidClosed ? 'Aucun montant à régler' : checkout?.labels[row.payment_status] || ({ due_on_site: 'À régler sur place', paid_card_on_site: 'Réglé par carte bancaire', paid_cash_on_site: 'Réglé en espèces', partially_paid: 'Paiement partiel', failed: 'Paiement échoué', authorized: 'Autorisation bancaire', cancelled: 'Paiement annulé', refunded: 'Remboursé' })[row.payment_status] || 'À régler sur place');
        addLine(disclosure, 'Montant encaissé', (Number(row.amount_paid_cents || 0) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 }) + ' €');
        if (!unpaidClosed && row.payment_method !== 'card_online') addLine(disclosure, 'Reste à régler', (Math.max(0, Number(row.estimated_price_cents || 0) - Number(row.amount_paid_cents || 0)) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 }) + ' €');
        if (row.payment_received_at) addLine(disclosure, 'Règlement enregistré le', new Date(row.payment_received_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }));
        if (row.payment_reference) addLine(disclosure, 'Référence de transaction', row.payment_reference);
        (paymentHistory.get(row.id) || []).forEach((payment) => addLine(disclosure, 'Règlement du ' + new Date(payment.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }), (payment.amount_cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 }) + ' € · ' + (payment.payment_method === 'card_on_site' ? 'Carte' : 'Espèces') + (payment.reference ? ' · ' + payment.reference : '')));
        addLine(disclosure, 'Distance et dur\u00e9e', distance + ' km \u00b7 ' + duration + ' min');
        const vehicle = row.vehicle_snapshot || {};
        addLine(disclosure, 'V\u00e9hicule', [vehicle.make, vehicle.model, vehicle.year, vehicle.color].filter(Boolean).join(' \u00b7 ') || vehicle.label);
        addLine(disclosure, 'Bo\u00eete de vitesses', vehicle.transmission === 'manual' ? 'Manuelle' : vehicle.transmission === 'automatic' ? 'Automatique' : 'Non renseign\u00e9e');
        addLine(disclosure, 'Pr\u00e9f\u00e9rence de voiturier', ({ man: 'Homme', woman: 'Femme', no_preference: 'Sans pr\u00e9f\u00e9rence' })[row.preferred_valet] || row.preferred_valet);
        addLine(disclosure, 'Transport pliable autoris\u00e9', row.allow_foldable_transport ? 'Oui' : 'Non');
        addLine(disclosure, 'Informations compl\u00e9mentaires', row.additional_info);
        const timelineHeading = document.createElement('h4');
        timelineHeading.textContent = 'Suivi de votre demande';
        disclosure.append(timelineHeading);
        const timeline = document.createElement('ol');
        timeline.className = 'myovr-booking-timeline';
        (history.get(row.id) || []).forEach((entry) => {
          const item = document.createElement('li');
          const label = document.createElement('strong');
          label.textContent = labels[entry.status] || entry.status;
          const timestamp = document.createElement('small');
          timestamp.textContent = new Date(entry.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });
          item.append(label, timestamp);
          if (entry.reason) addLine(item, 'Information', entry.reason);
          timeline.append(item);
        });
        if (!timeline.childElementCount) {
          const item = document.createElement('li');
          item.textContent = labels[row.status] || row.status;
          timeline.append(item);
        }
        disclosure.append(timeline);
        card.append(disclosure);
        if (row.payment_status !== 'checkout_open' && ['pending_validation', 'under_review', 'requested', 'needs_manual_quote'].includes(row.status)) {
          const cancel = document.createElement('button');
          cancel.type = 'button';
          cancel.className = 'myovr-danger-button';
          cancel.textContent = 'Annuler ma demande';
          const feedback = document.createElement('p');
          feedback.setAttribute('role', 'status');
          cancel.addEventListener('click', async () => {
            if (activeUser?.id !== ownerId || !window.confirm('Confirmez-vous l’annulation de cette demande de réservation ?')) return;
            cancel.disabled = true;
            feedback.textContent = 'Annulation en cours…';
            try {
              const { error } = await client.rpc('cancel_my_ovr_booking', { p_booking_id: row.id });
              if (error) throw error;
              const confirmation = get('#myovr-booking-confirmation');
              if (confirmation) confirmation.textContent = 'Votre demande a été annulée.';
              await loadCustomerBookings();
            } catch (error) {
              feedback.textContent = error.message || 'L’annulation n’a pas pu être enregistrée.';
            } finally { cancel.disabled = false; }
          });
          card.append(cancel, feedback);
          feedback.className = 'myovr-notice';
        }
        return card;
      };
      containers.forEach((container) => container.replaceChildren());
      const empty = (container, text) => {
        if (!container) return;
        const node = document.createElement('p');
        node.className = 'myovr-empty-note';
        node.textContent = text;
        container.append(node);
      };
      if (!rows.length) {
        empty(get('#myovr-bookings-list'), 'Aucune demande de course enregistr\u00e9e.');
        empty(get('#myovr-history-list'), 'Votre historique est vide.');
        return;
      }
      rows.forEach((row) => get('#myovr-bookings-list')?.append(makeCard(row)));
      window.OVRComplaint?.mount(get('#myovr-bookings-list'), {client,ownerId,isCurrent:()=>activeUser?.id===ownerId,hasCompleted:rows.some(row=>row.status==='completed')});
      const sentRows=rows.filter(row=>row.status!=='pending_payment').slice(0,50);
      if(!sentRows.length)empty(get('#myovr-history-list'),'Votre historique est vide.');
      sentRows.forEach((row) => get('#myovr-history-list')?.append(makeCard(row)));
      enforceBookingPhoneExpiry(monitor);
      void renderBookingChauffeurs(chauffeurCards,ownerId,chauffeurVersion);
    } catch (error) {
      if(activeUser?.id!==ownerId||chauffeurVersion!==bookingChauffeurVersion||bookingStatusMonitor!==monitor)return;
      containers.forEach((container) => {
        const node = document.createElement('p');
        node.className = 'myovr-empty-note';
        node.textContent = 'Les r\u00e9servations ne sont pas disponibles. Rechargez la page ou contactez OVR.';
        container.replaceChildren(node);
      });
      console.error('My OVR bookings unavailable', error.code || error.message || 'unknown');
    }
  }
  window.MyOVRRefreshBookings = loadCustomerBookings;

  function showOnboarding() {
    const modal = get('#customer-onboarding');
    if (!modal) return;
    onboardingAnswers = { ...(customerPreferences?.onboarding_answers || {}) };
    onboardingIndex = 0;
    renderOnboardingQuestion();
    modal.hidden = false;
    get('[data-onboarding-next]')?.focus();
  }

  const vehicleMakes = [
    'Renault','Peugeot','Citroën','Dacia','Volkswagen','Toyota','Tesla','Audi','BMW','Mercedes-Benz',
    'Alfa Romeo','Alpine','Aston Martin','Bentley','BYD','Cadillac','Chevrolet','Cupra','DS Automobiles',
    'Ferrari','Fiat','Ford','Honda','Hyundai','Infiniti','Isuzu','Jaguar','Jeep','Kia','Lada',
    'Lamborghini','Lancia','Land Rover','Lexus','Lotus','Maserati','Mazda','McLaren','MG','Mini',
    'Mitsubishi','Nissan','Opel','Polestar','Porsche','Saab','Seat','Škoda','Smart','SsangYong',
    'Subaru','Suzuki','Volvo','XPeng'
  ];
  const vehicleMakeKey = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  function vehicleMakeMatches(value) {
    const query=vehicleMakeKey(value);
    if (!query) return vehicleMakes.slice(0,6);
    if (query.length<2) return [];
    return vehicleMakes.map(make=>{
      const key=vehicleMakeKey(make);
      if (key.startsWith(query)) return [make,0];
      if (make.split(/[- ]+/).some(word=>vehicleMakeKey(word).startsWith(query))) return [make,1];
      if (!/[aeiouy]/.test(query) && key.replace(/[aeiouy]/g,'').startsWith(query)) return [make,2];
      if (query.length>=3) {
        const prefix=key.slice(0,query.length);
        const mismatch=[...query].map((c,i)=>c!==prefix[i] ? i : -1).filter(i=>i>=0);
        const transpose=mismatch.length===2 && mismatch[1]===mismatch[0]+1 &&
          prefix[mismatch[0]]===query[mismatch[1]] && prefix[mismatch[1]]===query[mismatch[0]];
        const extended=key.slice(0,query.length+1);
        const missing=[...extended].some((_,i)=>extended.slice(0,i)+extended.slice(i+1)===query);
        const extra=[...query].some((_,i)=>query.slice(0,i)+query.slice(i+1)===key.slice(0,query.length-1));
        if (mismatch.length<=1 || transpose || missing || extra) return [make,3];
      }
      return [make,4];
    }).filter(([,rank])=>rank<4).sort((a,b)=>a[1]-b[1]).slice(0,6).map(([make])=>make);
  }
  function attachVehicleMakeSuggestions(input, wrapper) {
    const list=document.createElement('span');
    list.id='onboarding-vehicle-makes';
    list.className='myovr-make-suggestions';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label','Marques proposées');
    list.hidden=true;
    input.setAttribute('role','combobox');
    input.setAttribute('aria-label','Marque');
    input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-expanded','false');
    input.setAttribute('aria-controls',list.id);
    input.spellcheck=false;
    input.setAttribute('autocapitalize','words');
    wrapper.append(list);
    let highlighted=-1;
    const mark=index=>{
      const options=[...list.children];
      highlighted=index;
      options.forEach((option,i)=>option.setAttribute('aria-selected',String(i===index)));
      if(options[index]) {
        input.setAttribute('aria-activedescendant',options[index].id);
        options[index].scrollIntoView({block:'nearest'});
      } else input.removeAttribute('aria-activedescendant');
    };
    const close=()=>{list.hidden=true;input.setAttribute('aria-expanded','false');mark(-1);};
    const choose=option=>{input.value=option.textContent;close();};
    const update=()=>{
      list.replaceChildren();
      for(const value of vehicleMakeMatches(input.value)) {
        const option=document.createElement('span');
        option.id=list.id+'-'+list.childElementCount;
        option.setAttribute('role','option');
        option.textContent=value;
        option.addEventListener('pointerdown',event=>event.preventDefault());
        option.addEventListener('click',()=>choose(option));
        list.append(option);
      }
      mark(-1);
      list.hidden=!list.childElementCount;
      input.setAttribute('aria-expanded',String(!list.hidden));
    };
    input.addEventListener('focus',update);
    input.addEventListener('input',update);
    input.addEventListener('blur',close);
    input.addEventListener('keydown',event=>{
      if(event.key==='Escape' && !list.hidden) {event.preventDefault();event.stopPropagation();close();return;}
      if(['ArrowDown','ArrowUp'].includes(event.key)) {
        if(list.hidden) update();
        if(list.hidden) return;
        event.preventDefault();
        const count=list.childElementCount;
        mark(highlighted<0?(event.key==='ArrowDown'?0:count-1):(highlighted+(event.key==='ArrowDown'?1:-1)+count)%count);
      } else if(event.key==='Enter' && !list.hidden && highlighted>=0) {
        event.preventDefault();
        choose(list.children[highlighted]);
      }
    });
  }

  function renderOnboardingQuestion() {
    const item = onboardingQuestions[onboardingIndex];
    if (!item) return;
    get('#onboarding-title').textContent = item.title;
    get('#onboarding-count').textContent = `Question ${onboardingIndex + 1} sur ${onboardingQuestions.length}`;
    get('#onboarding-progress').style.width = `${((onboardingIndex + 1) / onboardingQuestions.length) * 100}%`;
    get('#onboarding-error').textContent = '';
    const list = get('#onboarding-answers');
    list.replaceChildren();
    const photoCards = item.key === 'main_service' || item.key === 'events';
    list.classList.toggle('myovr-answer-photo-list',photoCards);
    list.classList.toggle('myovr-answer-occasions',item.key === 'events');
    if (item.fields || item.field) {
      const current = item.key === 'home_address' ? (get('#customer-home-address')?.value || '') : (onboardingAnswers[item.key] || {});
      const fields = item.fields || [[item.key, item.field]];
      fields.forEach(([name, label]) => {
        const wrapper = document.createElement('label'); wrapper.className = 'myovr-answer-field'; wrapper.textContent = label;
        const input = document.createElement('input'); input.name = `onboarding-${name}`; input.value = typeof current === 'string' ? current : (current[name] || ''); input.autocomplete = name === 'home_address' ? 'street-address' : 'off'; input.maxLength = name === 'home_address' ? 300 : 80;
        if (name === 'home_address') { input.id = 'onboarding-home-address'; input.placeholder = 'Commencez à saisir votre adresse…'; }
        wrapper.append(input);
        if (item.key === 'vehicle_info' && name === 'make') attachVehicleMakeSuggestions(input,wrapper);
        list.append(wrapper);
      });
      window.dispatchEvent(new CustomEvent('myovr:onboarding-render', { detail: { question: item.key } }));
      get('[data-onboarding-next]').textContent = onboardingIndex === onboardingQuestions.length - 1 ? 'Enregistrer mes réponses' : 'Continuer';
      return;
    }
    const selectedValues = Array.isArray(onboardingAnswers[item.key]) ? onboardingAnswers[item.key] : (onboardingAnswers[item.key] ? [onboardingAnswers[item.key]] : []);
    item.options.forEach(([value, label, art, photos]) => {
      const choice = document.createElement('label');
      choice.className = 'myovr-answer';
      const input = document.createElement('input');
      input.type = item.multiple ? 'checkbox' : 'radio';
      input.name = `onboarding-${item.key}`;
      input.value = value;
      input.checked = selectedValues.includes(value);
      const text = document.createElement('span');
      text.textContent = art ? `${art}  ${label}` : label;
      choice.append(input);
      if (photoCards) {
        choice.classList.add('myovr-answer-photo');
        if (photos?.length) {
          const media=document.createElement('span');
          media.className='myovr-answer-photo-media';
          media.setAttribute('aria-hidden','true');
          if (photos.length>1) media.classList.add('is-pair');
          for (const photo of photos) {
            const image=document.createElement('img');
            image.src='/assets/'+photo;
            image.alt='';
            image.decoding='async';
            media.append(image);
          }
          choice.append(media);
        }
        text.className='myovr-answer-photo-label';
      }
      choice.append(text);
      list.append(choice);
    });
    get('[data-onboarding-next]').textContent = onboardingIndex === onboardingQuestions.length - 1 ? 'Enregistrer mes réponses' : 'Continuer';
  }

  async function completeOnboardingStep() {
    const item = onboardingQuestions[onboardingIndex];
    if (get('[data-onboarding-next]').disabled) return;
    if (item.fields || item.field) {
      const next=get('[data-onboarding-next]');
      next.disabled=true;
      try {
        const home=item.key==='home_address';
        const homeInput=home ? get('#onboarding-home-address') : null;
        onboardingAnswers[item.key]=home ? homeInput.value.trim()
          : Object.fromEntries(item.fields.map(([name])=>[name,get(`[name="onboarding-${name}"]`).value.trim()]));
        await savePreferences({onboarding_answers:onboardingAnswers});
        const requested=home ? {p_refresh_home:true,p_latitude:homeInput.dataset.lat?Number(homeInput.dataset.lat):null,p_longitude:homeInput.dataset.lon?Number(homeInput.dataset.lon):null} : {p_refresh_vehicle:true};
        const synced=await reuseQuestionnaireProfile(requested);
        if (home && synced?.home_address) {
          get('#customer-home-address').value=synced.home_address;
          window.dispatchEvent(new CustomEvent('myovr:profile-updated',{detail:{profile:{home_address:synced.home_address}}}));
          await loadOwnedRecords('address');
          window.dispatchEvent(new CustomEvent('myovr:addresses-updated'));
        } else if(!home && synced?.vehicle_id) {
          await loadOwnedRecords('vehicle');
          window.dispatchEvent(new CustomEvent('myovr:vehicles-updated'));
        }
        if (onboardingIndex < onboardingQuestions.length - 1) { onboardingIndex += 1; renderOnboardingQuestion(); }
        else { await savePreferences({ onboarding_answers: onboardingAnswers, onboarding_completed_at: new Date().toISOString() }); get('#customer-onboarding').hidden = true; say('Merci, vos préférences ont été enregistrées.'); }
      } catch (error) { get('#onboarding-error').textContent = error.message || 'Vos réponses n’ont pas pu être enregistrées.'; }
      finally { next.disabled = false; }
      return;
    }
    const selected = getAll(`#onboarding-answers input:checked`).map((input) => input.value);
    if (!selected.length) {
      get('#onboarding-error').textContent = 'Choisissez une réponse ou passez cette question.';
      return;
    }
    onboardingAnswers[item.key] = item.multiple ? selected : selected[0];
    const next = get('[data-onboarding-next]');
    next.disabled = true;
    try {
      const patch = { onboarding_answers: onboardingAnswers };
      if(item.key==='main_service' || item.key==='valet_gender') {
        patch.profile_settings={...(customerPreferences?.profile_settings || {})};
        const field=item.key==='main_service'?'preferred_service':'valet_gender';
        const value=item.key==='main_service'?({return_with_client:'personal_return',vehicle_only:'vehicle_only',both:'both',unknown:'unknown'}[selected[0]]):selected[0];
        patch.profile_settings[field]=value;
      }
      if (onboardingIndex === onboardingQuestions.length - 1) patch.onboarding_completed_at = new Date().toISOString();
      await savePreferences(patch);
      const form=get('#myovr-preferences-form');
      if(form && patch.profile_settings) {
        for(const name of ['preferred_service','valet_gender']) {
          if(patch.profile_settings[name]) form.elements[name].value=patch.profile_settings[name];
        }
      }
      if (onboardingIndex < onboardingQuestions.length - 1) {
        onboardingIndex += 1;
        renderOnboardingQuestion();
      } else {
        get('#customer-onboarding').hidden = true;
        say('Merci, vos préférences ont été enregistrées dans votre espace.');
      }
    } catch (error) { get('#onboarding-error').textContent = error.message || 'Vos réponses n’ont pas pu être enregistrées.'; }
    finally { next.disabled = false; }
  }

  const myovrGoogleIdentity = user => Array.isArray(user?.identities) ? user.identities.find(identity=>identity?.provider==="google") : null;
  let googleLinkUnavailable = false;
  function showGoogleFeedback(message = '') {
    const feedback=get('[data-myovr-google-feedback]');
    if (feedback) {
      feedback.textContent=message;
      feedback.hidden=!message;
    }
  }

  async function initializeDashboard(user, profile) {
    const preserveDashboard = !dashboard.hidden && activeUser?.id === user.id;
    activeUser = user;
    const verifiedAddress=get("[data-myovr-verified-email]"),currentConnection=get("[data-myovr-current-session]");
    if(verifiedAddress)verifiedAddress.textContent=(user.email_confirmed_at||user.confirmed_at)&&user.email?"Adresse vérifiée : "+user.email:"Adresse e-mail non vérifiée.";
    if(currentConnection)currentConnection.textContent="Session myOVR ouverte sur ce navigateur.";
    const googleIdentity=myovrGoogleIdentity(user);
    const googleLinked=Boolean(googleIdentity);
    const googleData=googleIdentity?.identity_data || {};
    const googleDisplayName=googleData.full_name || googleData.name || [googleData.given_name,googleData.family_name].filter(x=>typeof x==='string').join(' ');
    const googleEmail=googleData.email;
    const fillGoogleInfo=(field,value) => {
      const row=get('[data-myovr-google-'+field+'-row]');
      const node=get('[data-myovr-google-'+field+']');
      const text=typeof value==='string' ? value.trim() : '';
      if (row && node) { row.hidden=!googleLinked || !text; node.textContent=text; }
    };
    const googleInfo=get('[data-myovr-google-info]');
    if (googleInfo) googleInfo.hidden=!googleLinked;
    fillGoogleInfo('name',googleDisplayName);
    fillGoogleInfo('email',googleEmail);
    getAll("[data-myovr-google-method]").forEach((node) => {
      node.hidden=false;
      node.textContent=googleLinked?"Google est associé à ce compte.":googleLinkUnavailable
        ?"L’association d’un compte Google n’est pas disponible pour le moment."
        :"Aucun compte Google associé.";
    });
    if (get('[data-myovr-google-link]')) get('[data-myovr-google-link]').hidden=googleLinked || googleLinkUnavailable;
    if (googleLinked) showGoogleFeedback();


    root.classList.add('is-dashboard-active');
    if (dashboardNotice) dashboardNotice.textContent = '';
    auth.hidden = true;
    signupSuccess.hidden = true;
    dashboard.hidden = false;
    const firstName = profile.first_name || user.user_metadata?.first_name || '';
    const firstNameNode = get('[data-sidebar-first-name]');
    if (firstNameNode) firstNameNode.textContent = firstName || 'Mon compte';
    const homeWelcomeName = get('[data-myovr-home-first-name]');
    if (homeWelcomeName) homeWelcomeName.textContent = firstName || 'cher client';
    get('#account-welcome').textContent = `Bonjour, ${firstName || 'cher client'} !`;
    get('#account-welcome-copy').textContent = 'Où faut-il venir vous chercher ?';
    get('#customer-first-name').value = profile.first_name || '';
    get('#customer-last-name').value = profile.last_name || '';
    get('#customer-phone').value = profile.phone || '';
    get('#customer-email').value = user.email || '';
    get('#customer-home-address').value = profile.home_address || '';
    get('#customer-work-address').value = profile.work_address || '';
    get('#customer-additional-info').value = profile.additional_info || '';
    if (get('#customer-email-change')) get('#customer-email-change').value = user.email || '';
    activeAvatarPath = profile.avatar_path || null;
    markAvatar(activeAvatarPath);
    { const consent=get('#myovr-live-photo-consent'),status=get('#myovr-live-photo-status'); if(consent){consent.disabled=true;consent.checked=false;try{const r=await client.rpc('myovr_live_portrait_consent');if(!r.error&&typeof r.data==='boolean'&&activeUser?.id===user.id){consent.checked=r.data;consent.disabled=false;status.textContent='';}else status.textContent='Préférence momentanément indisponible.';}catch{status.textContent='Préférence momentanément indisponible.';}}}

    const { error: preferenceError } = await client.from('customer_preferences').upsert({ user_id: user.id }, { onConflict: 'user_id', ignoreDuplicates: true });
    if (preferenceError) throw preferenceError;
    const { data: preferences, error: settingsError } = await client.from('customer_preferences').select('*').eq('user_id', user.id).single();
    if (settingsError) throw settingsError;
    customerPreferences = preferences;
    try {
      const synced=await reuseQuestionnaireProfile();
      if(synced?.home_address) {
        profile={...profile,home_address:synced.home_address};
        get('#customer-home-address').value=synced.home_address;
      }
    } catch { /* The saved profile remains available; this reconciliation can retry next session. */ }
    renderQuestionnaireAvailability();
    applyTheme(preferences.appearance_theme);
    applyCommunicationConsent(preferences);
    showQuokkaPreference(preferences);
      const profileSettings = preferences.profile_settings || {};
      const preferenceForm = get('#myovr-preferences-form');
      const savedService=preferences.onboarding_answers?.main_service;
      const serviceValue={return_with_client:'personal_return',vehicle_only:'vehicle_only',both:'both',unknown:'unknown'}[savedService]||'personal_return';
      const values = { language:'fr', distance_unit:'km', valet_gender:preferences.onboarding_answers?.valet_gender || 'no_preference', preferred_service:serviceValue, ...profileSettings };
      for (const form of [preferenceForm, ...getAll('[data-myovr-regional-setting]')]) {
        if (form) Object.entries(values).forEach(([name,value]) => { if (form.elements[name]) form.elements[name].value=value; });
      }
    await Promise.all([loadOwnedRecords('vehicle'), loadOwnedRecords('address')]);
    showPendingRoute();
    await loadCustomerBookings();
    window.MyOVRStripeCheckout?.returnStatus(client,user.id);
    window.OVRMemberFollowup?.start({ client, userId: user.id, scope: 'personal' });
    window.dispatchEvent(new CustomEvent('myovr:ready', { detail: { user, profile, preferences } }));
    const destination = new URLSearchParams(location.hash.slice(1));
    const initialView = destination.get('view');
    if (bookingIntent) {
      const pendingCard = document.getElementById('pending-route-card');
      if (pendingCard) pendingCard.hidden = true;
    }
    const requestedViewExists = getAll('[data-myovr-panel]').some((panel) => panel.dataset.myovrPanel === initialView);
    const pendingGoogleLink = sessionStorage.getItem('myovr-google-link-return');
    if (pendingGoogleLink) sessionStorage.removeItem('myovr-google-link-return');
    if (pendingGoogleLink === user.id) {
      navigateDashboard('profile');
      if (!googleLinked) showGoogleFeedback('La liaison Google n’a pas été confirmée.');
    } else if (!preserveDashboard) {
      navigateDashboard(bookingIntent ? 'booking' : (requestedViewExists || profilePanes.includes(initialView) || Object.hasOwn(preferenceHeadings, initialView) ? initialView : 'overview'));
    }
    if (!bookingIntent && initialView === 'profile' && destination.get('section') === 'photo') {
      const photo = get('#myovr-profile-photo');
      if (photo) requestAnimationFrame(() => {
        photo.scrollIntoView({block:'center',behavior:'instant'});
        (photo.querySelector('[data-avatar-choose]')||photo).focus({preventScroll:true});
      });
    }
    if (!preferences.onboarding_completed_at && !preferences.onboarding_prompted_at && !sessionStorage.getItem('my-ovr-onboarding-dismissed')) {
      await savePreferences({ onboarding_prompted_at: new Date().toISOString() });
      showOnboarding();
    }
  }



  const wrongClubAccountMessage = 'Votre adresse e-mail existe déjà sur un compte OVR Club. Pour accéder à myOVR, utilisez une autre adresse e-mail.';
  let rejectingClubSession = false;
  async function rejectMyOvrSession(email, message, showSignup = false) {
    rejectingClubSession = true;
    root.classList.remove('is-dashboard-active');
    setView('login');
    hideUnconfirmedAccount();
    if (signupInvite) signupInvite.hidden = !showSignup;
    if (loginForm?.elements.email && email) loginForm.elements.email.value = email;
    say('');
    authFeedback?.show(loginForm, message);
    try {
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
    } finally {
      clearAuthFlowState();
      rejectingClubSession = false;
    }
  }

  let finishing = null;
  async function finish(session) {
    if (!session?.user) return;
    if (finishing?.userId === session.user.id) return finishing.promise;
    const promise = (async () => {
      const authSource = sessionStorage.getItem('ovr-auth-source');
      const { data: verifiedAuth, error: authVerificationError } = await client.auth.getUser();
      if (authVerificationError) throw authVerificationError;
      const user = verifiedAuth?.user;
      if (!user || !user.email_confirmed_at) {
        const unconfirmedEmail = user?.email || session.user.email || '';
        await client.auth.signOut({ scope: 'local' });
        root.classList.remove('is-dashboard-active');
        if (dashboard) dashboard.hidden = true;
        setView('login');
        showUnconfirmedAccount(unconfirmedEmail);
        return;
      }
      const metadata = user.user_metadata || {};
      const selectedType = sessionStorage.getItem('ovr-auth-type');
      let role = await getRole(user);

      if (role === 'professional' || !role) {
        // Club ownership is checked server-side for this verified identity only.
        // Its ordinary business table can be invisible here before Club MFA.
        const { data: accountKind, error: accountKindError } = await client.rpc('ovr_myovr_sign_in_account_kind_self');
        if (accountKindError) throw accountKindError;
        if (accountKind === 'club' || (accountKind !== 'driver' && metadata.account_type === 'professional')) {
          if (accountKind === 'club') {
            const closed = await client.rpc('ovrclub_is_current_access_closed');
            if (closed.data === true && !closed.error) {
              let released = false;
              try {
                const result = await client.functions.invoke('ovrclub-close-account', { body:{action:'release_closed'} });
                released = !result.error && result.data?.releaseStatus === 'released';
              } catch {}
              await rejectMyOvrSession(user.email, released
                ? 'Votre ancien compte OVR Club est supprimé. Vous pouvez créer un compte myOVR avec la même adresse e-mail.'
                : 'Votre ancien compte OVR Club est supprimé. Si votre adresse reste indisponible, contactez l’équipe OVR pour récupérer l’accès à l’inscription.', released);
              return;
            }
          }
          await rejectMyOvrSession(user.email, wrongClubAccountMessage);
          return;
        }
        if (accountKind === 'driver' && selectedType === 'customer' && metadata.account_type !== 'customer') {
          location.replace('creation-compte.html?complete=customer');
          return;
        }
      }

      // Preserve the server-validated repair for personal accounts that were
      // assigned the fallback professional role before OVR split account types.
      if (metadata.account_type === 'customer' && (role === 'professional' || !role)) {
        if (metadata.terms_accepted === true && metadata.privacy_accepted === true) {
          await completeCustomer(user, metadata);
          role = await getRole(user);
        } else if (selectedType === 'customer') {
          location.replace('creation-compte.html?complete=customer');
          return;
        } else {
          throw new Error('Les consentements requis pour ce compte sont absents. Reconnectez-vous depuis My OVR pour terminer sa configuration.');
        }
      } else if (selectedType === 'customer' && !metadata.account_type && (role === 'professional' || !role)) {
        location.replace('creation-compte.html?complete=customer');
        return;
      } else if (selectedType === 'customer' && !metadata.account_type && role === 'customer') {
        const createdAt = Date.parse(user.created_at || '');
        if (Number.isFinite(createdAt) && Date.now() - createdAt < 5 * 60 * 1000) {
          location.replace('creation-compte.html?oauth=google');
          return;
        }
      }

      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      sessionStorage.removeItem('ovr-customer-oauth-details');
      const bookingIntent = new URLSearchParams(location.search).get('intent') === 'booking';
      if (bookingIntent && role !== 'customer') {
        if (role === 'professional' || role === 'admin') await client.auth.signOut();
        say('Pour réserver une course après votre estimation, connectez-vous à un compte personnel My OVR ou créez-en un.', true);
        return;
      }
      if (role === 'admin') { location.replace('administration.html'); return; }
      if (role !== 'customer') {
        throw new Error('Ce compte n’est pas encore finalisé pour My OVR. Votre compte existe : complétez son rattachement personnel ou contactez OVR.');
      }

      const { data: profile, error } = await client.from('profiles').select('first_name,last_name,phone,home_address,work_address,additional_info,avatar_path,account_status').eq('id', user.id).single();
      if (error) throw error;
      if (profile.account_status === 'suspended') throw new Error('Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.');
      if (authSource === 'login') {
        const { error: otherSessionsError } = await client.auth.signOut({ scope: 'others' });
        if (otherSessionsError) {
          await client.auth.signOut({ scope: 'local' });
          throw new Error('La connexion a été interrompue car les autres appareils n’ont pas pu être déconnectés. Réessayez.');
        }
      }
      await initializeDashboard(user, profile);
    })();
    finishing = { userId: session.user.id, promise };
    try {
      await promise;
    } catch (error) {
      say(error.message || 'Impossible de charger votre espace personnel.', true);
    } finally {
      if (finishing?.promise === promise) finishing = null;
    }
  }

  setView('login');
  if (new URLSearchParams(location.search).get('password-updated') === '1') say('Votre mot de passe a été mis à jour. Vous pouvez vous connecter.');
  client.auth.getSession().then(({ data, error }) => {
    if (error) { console.error('[myOVR] Session check failed', error); authFeedback?.show(loginForm, authFeedback?.normalize(error)); }
    else if (data.session) finish(data.session);
    else say('Connectez-vous ou créez votre compte personnel.');
  }).catch((error) => { console.error('[myOVR] Session check failed', error); authFeedback?.show(loginForm, authFeedback?.normalize(error)); });

  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      sessionStorage.setItem('ovr-password-recovery-space', 'customer');
      location.replace('reinitialiser-mot-de-passe.html');
    } else if (event === 'SIGNED_OUT') {
      clearAuthFlowState();
      window.dispatchEvent(new Event('myovr:signed-out'));
      root.classList.remove('is-dashboard-active');
      dashboard.hidden = true;
      setView('login');
      if (!rejectingClubSession) say('Vous êtes déconnecté. Connectez-vous pour accéder à My OVR.');
    } else if (event !== 'INITIAL_SESSION' && session) {
      setTimeout(() => finish(session), 0);
    }
  });

  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    // A page restored from the browser back/forward cache must never display a
    // stale authenticated dashboard while the current Supabase session loads.
    root.classList.remove('is-dashboard-active');
    dashboard.hidden = true;
    setView('login');
    client.auth.getSession().then(({ data, error }) => {
      if (error || !data.session) {
        clearAuthFlowState();
        location.replace(new URL('espace-personnel.html', location.href).href);
        return;
      }
      finish(data.session);
    }).catch(() => {
      clearAuthFlowState();
      location.replace(new URL('espace-personnel.html', location.href).href);
    });
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!loginForm.checkValidity()) return authFeedback?.show(loginForm, 'Veuillez compléter tous les champs obligatoires.');
    const values = readForm(loginForm);
    if (signupInvite) signupInvite.hidden = true;
    hideUnconfirmedAccount();
    sessionStorage.setItem('ovr-auth-type', 'customer');
    sessionStorage.setItem('ovr-auth-source', 'login');
    authFeedback?.show(loginForm, '');
    const submit = loginForm.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const { error } = await client.auth.signInWithPassword({ email: values.email, password: values.password });
      if (error) {
        sessionStorage.removeItem('ovr-auth-type');
        sessionStorage.removeItem('ovr-auth-source');
        const isUnconfirmed = error.code === 'email_not_confirmed' || /email.*not.*confirm|email_not_confirmed/i.test(error.message || '');
        if (isUnconfirmed) {
          if (signupInvite) signupInvite.hidden = true;
          showUnconfirmedAccount(values.email);
        } else {
          hideUnconfirmedAccount();
          authFeedback?.show(loginForm, friendlyLoginError(error));
          if (signupInvite) signupInvite.hidden = false;
        }
      }
    } catch (_) {
      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      authFeedback?.show(loginForm, 'La connexion est temporairement indisponible. Veuillez réessayer dans quelques instants.');
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  document.querySelectorAll('[data-provider]').forEach((button) => button.addEventListener('click', async () => {
    if (button.disabled) return;
    const provider = button.dataset.provider;
    if (provider === 'google' && /Instagram/i.test(navigator.userAgent)) {
      authFeedback?.show(loginForm, 'Pour terminer la connexion Google, ouvrez onvousramene.com dans Safari ou votre navigateur habituel.');
      return;
    }
    sessionStorage.setItem('ovr-auth-type', 'customer');
    sessionStorage.setItem('ovr-auth-source', 'login');
    say('Redirection vers Google…');
    try {
      const { error } = await client.auth.signInWithOAuth({
        provider,
        options: { redirectTo: new URL('/espace-personnel.html', location.origin).href },
      });
      if (error) {
        sessionStorage.removeItem('ovr-auth-type');
        sessionStorage.removeItem('ovr-auth-source');
        authFeedback?.show(loginForm, authFeedback?.normalize(error));
      }
    } catch (_) {
      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      authFeedback?.show(loginForm, 'La connexion est temporairement indisponible. Veuillez réessayer dans quelques instants.');
    }
  }));

  if (resendConfirmation) resendConfirmation.addEventListener('click', async () => {
    const email = String(loginForm.elements.email.value || '').trim();
    if (!email || !loginForm.elements.email.checkValidity()) {
      authFeedback?.show(loginForm, 'Veuillez saisir une adresse e-mail valide pour renvoyer le lien de confirmation.');
      return;
    }
    resendConfirmation.disabled = true;
    say('Vérification de la demande…');
    try {
      const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: new URL('/espace-personnel.html', location.origin).href } });
      const text = error ? authFeedback?.normalize(error) : 'Si cette adresse attend une confirmation, un nouveau lien va être envoyé. Vérifiez aussi vos courriers indésirables.';
      authFeedback?.show(loginForm, text, !!error);
      if (error) console.error('[myOVR] Confirmation resend failed', error);
    } catch (error) { console.error('[myOVR] Confirmation resend failed', error); authFeedback?.show(loginForm, authFeedback?.normalize(error)); }
    finally { resendConfirmation.disabled = false; }
  });



  get('[data-confirmation-back]')?.addEventListener('click', () => { setView('login'); say('Vous pouvez vous connecter après avoir confirmé votre adresse e-mail.'); });


  getAll('[data-signout]').forEach((button) => button.addEventListener('click', async () => {
    if(button.disabled)return;
    if(!await (window.OVRConfirmLogout?.ask({scope:'myovr',trigger:button}) ?? window.confirm('Confirmer la déconnexion de myOVR ?')))return;
    await performSignout(button);
  }));
  async function performSignout(button) {
    button.disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (data.session) throw new Error('La session est toujours active. R\u00e9essayez.');
      clearAuthFlowState();
      root.classList.remove('is-dashboard-active');
      location.replace(new URL('espace-personnel.html', location.href).href);
    } catch (error) { say(error.message || 'La d\u00e9connexion a \u00e9chou\u00e9.', true); button.disabled = false; }
  }
  const sessionList = get('[data-myovr-sessions-list]');
  const sessionStatus = get('[data-myovr-sessions-status]');
  const refreshSessionsButton = get('[data-myovr-refresh-sessions]');
  const signOutOthersButton = get('[data-myovr-signout-others]');
  let sessionListRequest = 0;
  let activeSessionMutation = false;
  const sessionLabel = (record) => record.app_session ? 'Application connectée' : [record.browser, record.device].filter(Boolean).join(' · ');
  function sessionText(tag, text) {
    const node = document.createElement(tag); node.textContent = text; return node;
  }
  async function loadOwnSessions() {
    if (!activeUser || !sessionList) return;
    const request = ++sessionListRequest, owner = activeUser.id;
    sessionList.replaceChildren();
    signOutOthersButton.hidden = true;
    refreshSessionsButton.disabled = true;
    sessionStatus.textContent = 'Chargement…';
    try {
      const { data, error } = await client.rpc('myovr_manage_own_sessions');
      if (request !== sessionListRequest || activeUser?.id !== owner) return;
      if (error || !Number.isSafeInteger(data?.count) || !Array.isArray(data?.sessions)) throw new Error('sessions unavailable');
      sessionStatus.textContent = data.count === 1 ? '1 session connectée' : data.count + ' sessions connectées';
      const formatter = new Intl.DateTimeFormat('fr-FR', { dateStyle:'medium', timeStyle:'short' });
      for (const record of data.sessions) {
        const row = document.createElement('li'); row.className = 'myovr-session-row';
        const copy = document.createElement('div'), label = sessionLabel(record) || 'Connexion non identifiée';
        copy.append(sessionText('strong', label));
        const last = record.last_seen && new Date(record.last_seen);
        if (last && Number.isFinite(last.getTime())) copy.append(sessionText('small', 'Dernière connexion ou vérification : ' + formatter.format(last)));
        if (record.ip_range) copy.append(sessionText('small', 'Réseau IP : ' + record.ip_range));
        row.append(copy);
        if (record.current_session) {
          const current = sessionText('strong', 'Session actuelle');
          current.className='myovr-session-current';
          row.append(current);
        } else if (record.current_session === false && record.id) {
          const button = document.createElement('button');
          button.type='button'; button.className='myovr-button myovr-button-secondary myovr-session-revoke';
          button.setAttribute('aria-label','Déconnecter la session ' + label);
          button.title='Déconnecter cette session';
          button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7"/></svg>';
          button.addEventListener('click', () => disconnectOtherSessions(button, record.id));
          row.append(button);
        }
        sessionList.append(row);
      }
      signOutOthersButton.hidden = data.count < 2;
    } catch (_) {
      if (request === sessionListRequest && activeUser?.id === owner) sessionStatus.textContent = 'Impossible d’afficher les sessions pour le moment. Réessayez.';
    } finally { if (request === sessionListRequest) refreshSessionsButton.disabled = false; }
  }
  async function disconnectOtherSessions(button, id = null) {
    if (activeSessionMutation || !activeUser) return;
    const owner = activeUser.id;
    activeSessionMutation = true;
    try {
      const prompt = id ? 'Déconnecter cette autre session ?' : 'Déconnecter toutes les autres sessions ?';
      if (!await (window.OVRConfirmLogout?.ask({scope:'myovr', remote:id?'one':'others', trigger:button}) ?? window.confirm(prompt))) return;
      if (activeUser?.id !== owner) return;
      button.disabled = true;
      const result = id
        ? await client.rpc('myovr_manage_own_sessions', {p_revoke:id})
        : await client.auth.signOut({scope:'others'});
      if (result.error) throw result.error;
      await loadOwnSessions();
      if (activeUser?.id === owner) refreshSessionsButton?.focus({preventScroll:true});
    } catch (_) {
      if (activeUser?.id === owner) sessionStatus.textContent = 'La déconnexion n’a pas pu être confirmée. Réessayez.';
    } finally { activeSessionMutation=false; button.disabled=false; }
  }
  refreshSessionsButton?.addEventListener('click', loadOwnSessions);
  signOutOthersButton?.addEventListener('click', () => disconnectOtherSessions(signOutOthersButton));
  window.addEventListener('myovr:view-changed', (event) => {
    if (event.detail.view === 'sessions') loadOwnSessions();
  });
  window.addEventListener('myovr:signed-out', () => {
    sessionListRequest++;
    sessionList?.replaceChildren();
    if (sessionStatus) sessionStatus.textContent='Chargement…';
    if (signOutOthersButton) signOutOthersButton.hidden=true;
  });

  get('[data-signout-everywhere]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if(button.disabled||!await (window.OVRConfirmLogout?.ask({scope:'myovr',everywhere:true,trigger:button}) ?? window.confirm('Se déconnecter de tous les appareils ?')))return;
    button.disabled = true;
    try { const { error } = await client.auth.signOut({ scope: 'global' }); if (error) throw error; clearAuthFlowState(); location.replace(new URL('espace-personnel.html', location.href).href); }
    catch (error) { say(error.message || 'Impossible de révoquer les autres sessions.', true); button.disabled = false; }
  });

  getAll('[data-settings-tab]').forEach((button) => button.addEventListener('click', () => {
    const name = button.dataset.settingsTab;
    getAll('[data-settings-section]').forEach((section) => { section.hidden = section.dataset.settingsSection !== name; });
    getAll('[data-settings-tab]').forEach((tab) => tab.classList.toggle('is-active', tab === button));
  }));

  const regionalForms = getAll('[data-myovr-regional-setting]');
  let regionalSaving = false;
  regionalForms.forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (regionalSaving) return;
    const field = form.dataset.myovrRegionalSetting;
    const value = new FormData(form).get(field);
    const allowed = field === 'language' ? ['fr','en'] : field === 'distance_unit' ? ['km','mi'] : [];
    if (!allowed.includes(value)) return;
    const feedback = form.querySelector('[data-myovr-regional-result]');
    regionalSaving = true;
    regionalForms.forEach((entry) => { entry.querySelector('[type="submit"]').disabled = true; });
    try {
      await savePreferences({profile_settings:{...(customerPreferences?.profile_settings || {}), [field]:value}});
      feedback.textContent = field === 'language' ? 'Votre langue préférée a été enregistrée.' : 'Votre unité de distance a été enregistrée.';
    } catch (_) {
      feedback.textContent = 'Le réglage n’a pas pu être enregistré.';
    } finally {
      feedback.hidden = false;
      regionalSaving = false;
      regionalForms.forEach((entry) => { entry.querySelector('[type="submit"]').disabled = false; });
    }
  }));
  get('#myovr-preferences-form')?.addEventListener('submit', async (event) => {
    event.preventDefault(); const form = event.currentTarget; const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      const serviceAnswer={personal_return:'return_with_client',vehicle_only:'vehicle_only',both:'both',unknown:'unknown'}[values.preferred_service]||'return_with_client';
      await savePreferences({ profile_settings: { ...(customerPreferences?.profile_settings || {}), ...values }, onboarding_answers: { ...(customerPreferences?.onboarding_answers || {}), valet_gender: values.valet_gender, main_service: serviceAnswer } });
      say('Vos préférences ont été enregistrées.');
    } catch (error) { say(error.message || 'Les préférences n’ont pas pu être enregistrées.', true); }
    finally { submit.disabled = false; }
  });
  get('[data-clear-preferences]')?.addEventListener('click', async (event) => {
    if (!window.confirm('Effacer les préférences de voiturier et de service ?')) return;
    const button=event.currentTarget;button.disabled=true;
    try {
      const onboarding = { ...(customerPreferences?.onboarding_answers || {}) };
      const settings = { ...(customerPreferences?.profile_settings || {}) };
      delete onboarding.valet_gender; delete onboarding.main_service;
      delete settings.valet_gender; delete settings.preferred_service;
      await savePreferences({ onboarding_answers:onboarding, profile_settings:settings });
      get('#myovr-preferences-form').reset();
      say('Vos préférences de service ont été effacées.');
    }
    catch(error){say(error.message||'Les préférences n’ont pas pu être effacées.',true);}
    finally{button.disabled=false;}
  });

  get('[data-download-data]')?.addEventListener('click', async () => {
    try {
      const [profile, preferences, vehicles, addresses, bookings] = await Promise.all([
        client.from('profiles').select('first_name,last_name,email,phone,home_address,work_address,additional_info,created_at').eq('id', activeUser.id).single(),
        client.from('customer_preferences').select('*').eq('user_id', activeUser.id).single(),
        client.from('customer_vehicles').select('*').eq('user_id', activeUser.id),
        client.from('customer_favorite_addresses').select('*').eq('user_id', activeUser.id),
        client.from('customer_bookings').select('service_type,status,origin_label,destination_label,distance_meters,duration_seconds,estimated_price_cents,pickup_at,created_at').eq('user_id', activeUser.id),
      ]);
      for (const result of [profile, preferences, vehicles, addresses, bookings]) if (result.error) throw result.error;
      const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), profile: profile.data, preferences: preferences.data, vehicles: vehicles.data, favorite_addresses: addresses.data, bookings: bookings.data }, null, 2)], { type: 'application/json' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'my-ovr-mes-donnees.json'; link.click(); URL.revokeObjectURL(link.href); say('Votre export de données a été téléchargé.');
    } catch (error) { say(error.message || 'L’export de vos données a échoué.', true); }
  });

  getAll('[data-myovr-view]').forEach((button) => button.addEventListener('click', () => navigateDashboard(button.dataset.myovrView)));
  get('[data-menu-toggle]')?.addEventListener('click', () => {
    const open = !dashboard.classList.contains('sidebar-open');
    dashboard.classList.toggle('sidebar-open', open);
    get('[data-menu-close]').hidden = !open;
    get('[data-menu-toggle]').setAttribute('aria-expanded', String(open));
  });
  get('[data-menu-close]')?.addEventListener('click', () => {
    dashboard.classList.remove('sidebar-open');
    get('[data-menu-close]').hidden = true;
    get('[data-menu-toggle]').setAttribute('aria-expanded', 'false');
  });

  get('#customer-profile-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const updatedProfile = {
      first_name: form.elements.first_name.value.trim(),
      last_name: form.elements.last_name.value.trim(),
      phone: form.elements.phone.value.trim(),
      home_address: form.elements.home_address.value.trim(),
      work_address: form.elements.work_address.value.trim(),
      additional_info: form.elements.additional_info.value.trim(),
    };
    try {
      const { error } = await client.from('profiles').update(updatedProfile).eq('id', activeUser.id);
      if (error) throw error;
      for (const [category, address] of [['home', updatedProfile.home_address], ['work', updatedProfile.work_address]]) {
        const { data: existing, error: existingError } = await client.from('customer_favorite_addresses').select('id,address,longitude,latitude').eq('user_id', activeUser.id).eq('category', category).order('created_at', { ascending: true });
        if (existingError) throw existingError;
        let coordinates = { longitude: null, latitude: null };
        const input = get(category === 'home' ? '#customer-home-address' : '#customer-work-address');
        if (address && Number.isFinite(Number(input.dataset.lon)) && Number.isFinite(Number(input.dataset.lat))) coordinates = { longitude: Number(input.dataset.lon), latitude: Number(input.dataset.lat) };
        else if (address && existing?.[0]?.address === address) coordinates = { longitude: existing[0].longitude, latitude: existing[0].latitude };
        if (!address) {
          if (existing?.length) { const { error: removeError } = await client.from('customer_favorite_addresses').delete().eq('user_id', activeUser.id).eq('category', category); if (removeError) throw removeError; }
        } else if (existing?.length) {
          const { error: updateError } = await client.from('customer_favorite_addresses').update({ label: category === 'home' ? 'Mon domicile' : 'Mon travail', address, ...coordinates }).eq('id', existing[0].id).eq('user_id', activeUser.id);
          if (updateError) throw updateError;
          if (existing.length > 1) { const { error: duplicateError } = await client.from('customer_favorite_addresses').delete().eq('user_id', activeUser.id).eq('category', category).neq('id', existing[0].id); if (duplicateError) throw duplicateError; }
        } else {
          const { error: insertError } = await client.from('customer_favorite_addresses').insert({ user_id: activeUser.id, label: category === 'home' ? 'Mon domicile' : 'Mon travail', category, address, ...coordinates });
          if (insertError) throw insertError;
        }
      }
      const { error: metadataError } = await client.auth.updateUser({ data: { first_name: updatedProfile.first_name, last_name: updatedProfile.last_name, phone: updatedProfile.phone } });
      if (metadataError) throw metadataError;
      get('#account-welcome').textContent = `Bonjour, ${updatedProfile.first_name || 'cher client'} !`;
      get('[data-sidebar-first-name]').textContent = updatedProfile.first_name || 'Mon compte';
      const homeWelcomeName = get('[data-myovr-home-first-name]');
      if (homeWelcomeName) homeWelcomeName.textContent = updatedProfile.first_name || 'cher client';
      markAvatar(activeAvatarPath);
      say('Votre profil a été enregistré.');
      await loadOwnedRecords('address');
      window.dispatchEvent(new CustomEvent('myovr:profile-updated', { detail: { profile: updatedProfile } }));
    } catch (error) { say(error.message || 'Le profil n’a pas pu être enregistré. Réessayez.', true); }
    finally { submit.disabled = false; }
  });

  get('#customer-vehicle-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const values = Object.fromEntries(new FormData(form).entries());
    const record = { user_id: activeUser.id, label: values.label.trim(), make: values.make.trim(), model: values.model.trim(), year: values.year ? Number(values.year) : null, registration: values.registration.trim(), color: values.color.trim(), transmission: values.transmission || null };
    try {
      const { error } = await client.from('customer_vehicles').insert(record);
      if (error) throw error;
      form.reset();
      await loadOwnedRecords('vehicle');
      window.dispatchEvent(new CustomEvent('myovr:vehicles-updated'));
      say('Votre véhicule a été enregistré.');
    } catch (error) { say(error.message || 'Le véhicule n’a pas pu être enregistré.', true); }
    finally { submit.disabled = false; }
  });

  get('#customer-address-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const values = Object.fromEntries(new FormData(form).entries());
    const record = { user_id: activeUser.id, label: values.label.trim(), category: values.category, address: values.address.trim() };
    try {
      const { error } = await client.from('customer_favorite_addresses').insert(record);
      if (error) throw error;
      form.reset();
      await loadOwnedRecords('address');
      window.dispatchEvent(new CustomEvent('myovr:addresses-updated'));
      say('Votre adresse favorite a été enregistrée.');
    } catch (error) { say(error.message || 'L’adresse n’a pas pu être enregistrée.', true); }
    finally { submit.disabled = false; }
  });

  getAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', async () => {
    const theme = button.dataset.themeChoice;
    applyTheme(theme);
    try { await savePreferences({ appearance_theme: theme }); window.dispatchEvent(new CustomEvent('myovr:theme-changed', { detail: { theme } })); say('Votre thème a été enregistré.'); }
    catch (error) { applyTheme(customerPreferences?.appearance_theme || 'normal'); say(error.message || 'Le thème n’a pas pu être enregistré.', true); }
  }));

  get('[data-myovr-google-link]')?.addEventListener('click', async (event) => {
    const button=event.currentTarget;
    if (!activeUser || button.disabled || button.hidden || googleLinkUnavailable || myovrGoogleIdentity(activeUser)) return;
    button.disabled=true;
    try {
      sessionStorage.setItem('myovr-google-link-return',activeUser.id);
      showGoogleFeedback('Ouverture de Google…');
      const { error } = await client.auth.linkIdentity({
        provider:'google', options:{redirectTo:new URL('/espace-personnel.html',location.origin).href}
      });
      if (error) throw error;
    } catch (error) {
      sessionStorage.removeItem('myovr-google-link-return');
      if (error?.code === 'manual_linking_disabled') {
        googleLinkUnavailable=true;
        button.hidden=true;
        getAll('[data-myovr-google-method]').forEach(node => {
          node.textContent='L’association d’un compte Google n’est pas disponible pour le moment.';
        });
        showGoogleFeedback();
      } else {
        showGoogleFeedback(error?.code === 'identity_already_exists'
          ? 'Ce compte Google est déjà associé à un autre compte.'
          : 'Impossible d’associer Google pour le moment. Réessayez.');
      }
    } finally { button.disabled=false; }
  });
  const passwordDialog = get('#myovr-password-dialog');
  let passwordTrigger;
  getAll('[data-edit-myovr-password]').forEach((button) => button.addEventListener('click', () => {
    passwordTrigger=button;
    passwordDialog?.showModal();
  }));
  get('[data-close-myovr-password]')?.addEventListener('click', () => {
    if (!passwordDialog.querySelector('[type="submit"]').disabled) passwordDialog.close();
  });
  passwordDialog?.addEventListener('cancel', (event) => {
    if (passwordDialog.querySelector('[type="submit"]').disabled) event.preventDefault();
  });
  passwordDialog?.addEventListener('close', () => {
    get('#customer-password-form')?.reset();
    const feedback=passwordDialog.querySelector('[data-auth-feedback]');
    if (feedback) { feedback.hidden=true; feedback.textContent=''; }
    if (passwordTrigger?.isConnected) passwordTrigger.focus({preventScroll:true});
  });
  get('#customer-password-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const password = form.elements.password.value;
    if (password !== form.elements.password_confirm.value) return authFeedback?.show(form, 'Les mots de passe ne correspondent pas.');
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      form.reset();
      passwordDialog?.close();
      say('Votre mot de passe a été modifié.');
    } catch (error) { console.error('[myOVR] Password update failed', error); authFeedback?.show(form, authFeedback?.normalize(error)); }
    finally { submit.disabled = false; }
  });

  get('#customer-email-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const { error } = await client.auth.updateUser({ email: form.elements.email.value.trim() });
      if (error) throw error;
      say('Demande envoyée. Confirmez le changement depuis le ou les e-mails de validation reçus.');
    } catch (error) { say(error.message || 'La demande de changement d’adresse e-mail a échoué.', true); }
    finally { submit.disabled = false; }
  });

  get('#myovr-live-photo-consent')?.addEventListener('change',async event=>{
    const field=event.target,status=get('#myovr-live-photo-status'),value=field.checked,userId=activeUser?.id;field.disabled=true;
    try{const r=await client.rpc('myovr_live_portrait_consent',{p_enabled:value});if(r.error||typeof r.data!=='boolean')throw Error();if(activeUser?.id===userId){field.checked=r.data;status.textContent=r.data?'Partage autorisé.':'Photo de profil privée.';}}
    catch{if(activeUser?.id===userId){field.checked=!value;status.textContent='Enregistrement impossible. Réessayez.';}}
    finally{if(activeUser?.id===userId)field.disabled=false;}
  });
  get('[data-avatar-choose]')?.addEventListener('click', () => get('#customer-avatar-file')?.click());
  get('#customer-avatar-file')?.addEventListener('change', async (event) => {
    let file = event.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      say('Choisissez une image JPG, PNG ou WebP de 3 Mo maximum.', true);
      event.target.value = '';
      return;
    }
    const selectingUser=activeUser?.id;
    try{file=await window.OVRPortraitCrop.open(file,{theme:'myovr'});if(!file||activeUser?.id!==selectingUser){event.target.value='';return;}}catch(error){say(error.message||'Photo impossible à recadrer.',true);event.target.value='';return;}
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const newPath = `${activeUser.id}/${crypto.randomUUID()}.${extension}`;
    const oldPath = activeAvatarPath;
    try {
      const { error: uploadError } = await client.storage.from('my-ovr-avatars').upload(newPath, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      const { error: profileError } = await client.from('profiles').update({ avatar_path: newPath }).eq('id', activeUser.id);
      if (profileError) {
        await client.storage.from('my-ovr-avatars').remove([newPath]);
        throw profileError;
      }
      if (oldPath?.startsWith(`${activeUser.id}/`)) await client.storage.from('my-ovr-avatars').remove([oldPath]);
      activeAvatarPath = newPath;
      get('[data-avatar-fallback]').hidden = true;
      markAvatar(newPath);
      say('Votre photo de profil a été mise à jour.');
    } catch (error) { say(error.message || 'La photo n’a pas pu être enregistrée.', true); }
    finally { event.target.value = ''; }
  });

  get('[data-avatar-delete]')?.addEventListener('click', async () => {
    const oldPath = activeAvatarPath;
    if (!oldPath) return say('Aucune photo de profil à supprimer.', true);
    try {
      const { error } = await client.from('profiles').update({ avatar_path: null }).eq('id', activeUser.id);
      if (error) throw error;
      activeAvatarPath = null;
      markAvatar(null);
      if (oldPath.startsWith(`${activeUser.id}/`)) {
        const { error: storageError } = await client.storage.from('my-ovr-avatars').remove([oldPath]);
        if (storageError) throw storageError;
      }
      say('Votre photo de profil a été supprimée.');
    } catch (error) { say(error.message || 'La photo n’a pas pu être supprimée.', true); }
  });

  getAll('[data-onboarding-open]').forEach((button) => button.addEventListener('click', showOnboarding));
  get('[data-onboarding-next]')?.addEventListener('click', completeOnboardingStep);
  const dismissOnboarding = async () => {
    get('#customer-onboarding').hidden = true;
    sessionStorage.setItem('my-ovr-onboarding-dismissed', '1');
    try { await savePreferences({ onboarding_prompted_at: customerPreferences?.onboarding_prompted_at || new Date().toISOString() }); }
    catch (error) { say(error.message || 'Votre choix n’a pas pu être enregistré.', true); }
  };
  get('[data-onboarding-skip]')?.addEventListener('click', dismissOnboarding);
  get('[data-onboarding-close]')?.addEventListener('click', dismissOnboarding);

  getAll('[data-delete-account-open]').forEach((button) => button.addEventListener('click', () => {
    get('#customer-delete-form').reset();
    get('#delete-account-error').textContent = '';
    get('#customer-delete-dialog').hidden = false;
    get('[data-request-delete-otp]').disabled = false;
    get('[name="reason"]').focus();
  }));
  get('[data-delete-account-cancel]')?.addEventListener('click', () => { get('#customer-delete-dialog').hidden = true; });
  get('[data-request-delete-otp]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget; button.disabled = true;
    try {
      const email = activeUser?.email;
      if (!email) throw new Error('Reconnectez-vous avant de demander la suppression de votre compte.');
      const { data, error } = await client.functions.invoke('delete-my-ovr-account', { body: { action: 'request_code' } });
      if (error) throw error;
      if (data?.sent !== true) throw new Error('Le code n’a pas pu être envoyé. Réessayez.');
      get('#delete-account-error').textContent = 'Un code de vérification à 8 chiffres vient d’être envoyé à votre adresse e-mail. Il ne vous connecte pas à votre compte.';
    } catch (error) { get('#delete-account-error').textContent = await getAccountDeletionError(error); }
    finally { button.disabled = false; }
  });
  async function getAccountDeletionError(error) {
    const context = error?.context;
    if (context && typeof context.clone === 'function') {
      try {
        const payload = await context.clone().json();
        if (typeof payload?.error === 'string' && payload.error.trim()) return payload.error;
      } catch (_) { /* La réponse peut ne pas contenir de JSON. */ }
    }
    return error?.message && error.message !== 'Edge Function returned a non-2xx status code'
      ? error.message
      : 'La suppression sécurisée n’a pas abouti. Vérifiez le code reçu et réessayez.';
  }
  get('#customer-delete-form')?.addEventListener('submit', async (event) => {
    event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('[type="submit"]');
    if (form.elements.confirmation.value.trim() !== 'SUPPRIMER') {
      get('#delete-account-error').textContent = 'Saisissez SUPPRIMER pour confirmer.';
      return;
    }
    const identityCode = String(form.elements.identity_code.value || '').replace(/\D/g, '');
    if (!/^\d{8}$/.test(identityCode)) { get('#delete-account-error').textContent = 'Saisissez les 8 chiffres du code de vérification reçu par e-mail.'; return; }
    button.disabled = true;
    get('#delete-account-error').textContent = 'Vérification de votre identité…';
    try {
      const { data, error } = await client.functions.invoke('delete-my-ovr-account', { body: { identityCode, confirmation: 'SUPPRIMER', reason: form.elements.reason.value, comment: form.elements.comment.value.trim() } });
      if (error) throw error;
      if (data?.deleted !== true) throw new Error('La suppression du compte n’a pas été confirmée par le serveur.');
      location.replace(`index.html?account-deleted=1&email=${data?.confirmationEmailSent ? 'sent' : 'failed'}`);
    } catch (error) {
      get('#delete-account-error').textContent = await getAccountDeletionError(error);
      button.disabled = false;
    }
  });
})();

