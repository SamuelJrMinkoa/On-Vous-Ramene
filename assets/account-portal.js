(function () {
  const client = window.ovrSupabase;
  const root = document.querySelector('[data-account-type="customer"]');
  const notice = document.getElementById('account-notice');
  const auth = document.getElementById('account-auth');
  const dashboard = document.getElementById('account-dashboard');
  if (!root || !notice || !auth) return;

  const loginView = document.getElementById('account-login-view');
  const loginForm = document.getElementById('account-login');
  const signupSuccess = document.getElementById('account-signup-success');
  const signupInvite = document.getElementById('account-signup-invite');
  const resendConfirmation = document.getElementById('account-login-resend-confirmation');
  const dashboardNotice = document.getElementById('myovr-notice');
  const say = (message, isError = false) => {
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
    return 'Connexion impossible. Vérifiez vos identifiants et réessayez. Si vous n’avez pas encore de compte, vous pouvez en créer un.';
  };
  const readForm = (form) => Object.fromEntries(new FormData(form).entries());
  function showPendingRoute() {
    const panel = document.getElementById('pending-route-card');
    if (!panel) return;
    let trip;
    try { trip = JSON.parse(localStorage.getItem('ovr-pending-trip') || 'null'); } catch (_) { trip = null; }
    if (!trip || !trip.origin || !trip.destination || !Number.isFinite(trip.savedAt) || Date.now() - trip.savedAt > 2 * 60 * 60 * 1000) {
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
    localStorage.removeItem('ovr-pending-trip');
  }
  const setView = (view) => {
    loginView.hidden = view !== 'login';
    auth.hidden = view === 'success';
    signupSuccess.hidden = view !== 'success';
    dashboard.hidden = true;
  };

  if (!client) {
    say(window.ovrSupabaseSetupError || 'Supabase n’est pas configuré.', true);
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
  let customerPreferences = null;
  let onboardingAnswers = {};
  let onboardingIndex = 0;
  const onboardingQuestions = [
    { key: 'main_service', multiple: false, title: 'Quel service pensez-vous utiliser le plus souvent ?', options: [['vehicle_without_client','Un voiturier récupère et conduit mon véhicule sans moi.','🚘'],['return_with_client','Un voiturier me raccompagne avec mon propre véhicule.','🔑'],['both','Les deux, selon mes besoins.','↔'],['unknown','Je ne sais pas encore.','✦']] },
    { key: 'situations', multiple: true, title: 'Dans quelles situations pourriez-vous avoir besoin d’OVR ?', options: [['friends','Sorties entre amis.','☼'],['work','Déplacements professionnels.','▤'],['events','Événements et soirées.','✦'],['appointments','Rendez-vous.','◷'],['daily','Besoins du quotidien.','⌂']] },
    { key: 'priorities', multiple: true, title: 'Qu’est-ce qui est le plus important pour vous ?', options: [['safety','La sécurité.','♡'],['trust','La confiance envers votre voiturier.','✓'],['punctuality','La ponctualité.','◷'],['comfort','Le confort.','☁'],['price','Le prix.','€']] },
    { key: 'folding_transport', multiple: false, title: 'Accepteriez-vous qu’un voiturier transporte une trottinette ou un vélo électrique pliable dans votre coffre ?', options: [['yes','Oui.','✓'],['no','Non.','×'],['depends','Cela dépend de mon véhicule.','?']] },
  ];

  async function savePreferences(patch) {
    if (!activeUser) throw new Error('Session expirée. Reconnectez-vous.');
    const payload = { user_id: activeUser.id, ...patch, updated_at: new Date().toISOString() };
    const { data, error } = await client.from('customer_preferences').upsert(payload, { onConflict: 'user_id' }).select().single();
    if (error) throw error;
    customerPreferences = data;
    return data;
  }

  function applyTheme(theme) {
    const selected = themeNames.has(theme) ? theme : 'normal';
    dashboard.dataset.theme = selected;
    getAll('[data-theme-choice]').forEach((button) => {
      const active = button.dataset.themeChoice === selected;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function navigateDashboard(name) {
    getAll('[data-myovr-panel]').forEach((panel) => { panel.hidden = panel.dataset.myovrPanel !== name; });
    getAll('[data-myovr-view]').forEach((button) => {
      const active = button.dataset.myovrView === name;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    dashboard.classList.remove('sidebar-open');
    const backdrop = get('[data-menu-close]');
    if (backdrop) backdrop.hidden = true;
    const toggle = get('[data-menu-toggle]');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    get('.myovr-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function markAvatar(path) {
    const fallbackNodes = getAll('[data-avatar-fallback]');
    const imageNodes = getAll('[data-avatar-image]');
    const topInitials = get('[data-topbar-initials]');
    const first = get('[data-sidebar-first-name]')?.textContent || '';
    const initials = first.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'OVR';
    if (topInitials) topInitials.textContent = initials;
    fallbackNodes.forEach((node) => { node.textContent = initials; node.hidden = !!path; });
    imageNodes.forEach((node) => { node.hidden = !path; node.removeAttribute('src'); });
    if (!path) return;
    client.storage.from('my-ovr-avatars').createSignedUrl(path, 3600).then(({ data, error }) => {
      if (error || !data?.signedUrl) return;
      imageNodes.forEach((node) => { node.src = data.signedUrl; });
    }).catch(() => {});
  }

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
        description.textContent = [row.make, row.model, row.registration, row.color].filter(Boolean).join(' · ') || 'Véhicule personnel';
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

  function showOnboarding() {
    const modal = get('#customer-onboarding');
    if (!modal) return;
    onboardingAnswers = { ...(customerPreferences?.onboarding_answers || {}) };
    onboardingIndex = 0;
    renderOnboardingQuestion();
    modal.hidden = false;
    get('[data-onboarding-next]')?.focus();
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
    const selectedValues = Array.isArray(onboardingAnswers[item.key]) ? onboardingAnswers[item.key] : (onboardingAnswers[item.key] ? [onboardingAnswers[item.key]] : []);
    item.options.forEach(([value, label, art]) => {
      const choice = document.createElement('label');
      choice.className = 'myovr-answer';
      const input = document.createElement('input');
      input.type = item.multiple ? 'checkbox' : 'radio';
      input.name = `onboarding-${item.key}`;
      input.value = value;
      input.checked = selectedValues.includes(value);
      const text = document.createElement('span');
      text.textContent = `${art}  ${label}`;
      choice.append(input, text);
      list.append(choice);
    });
    get('[data-onboarding-next]').textContent = onboardingIndex === onboardingQuestions.length - 1 ? 'Enregistrer mes réponses' : 'Continuer';
  }

  async function completeOnboardingStep() {
    const item = onboardingQuestions[onboardingIndex];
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
      if (onboardingIndex === onboardingQuestions.length - 1) patch.onboarding_completed_at = new Date().toISOString();
      await savePreferences(patch);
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

  async function initializeDashboard(user, profile) {
    activeUser = user;
    root.classList.add('is-dashboard-active');
    if (dashboardNotice) dashboardNotice.textContent = '';
    auth.hidden = true;
    signupSuccess.hidden = true;
    dashboard.hidden = false;
    const firstName = profile.first_name || user.user_metadata?.first_name || '';
    const firstNameNode = get('[data-sidebar-first-name]');
    if (firstNameNode) firstNameNode.textContent = firstName || 'Mon compte';
    get('#account-welcome').textContent = `Bonjour, ${firstName || 'cher client'} !`;
    get('#account-welcome-copy').textContent = 'Bienvenue dans votre espace My OVR. Votre voiturier personnel qui conduit votre véhicule à votre place.';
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
    const { error: preferenceError } = await client.from('customer_preferences').upsert({ user_id: user.id }, { onConflict: 'user_id', ignoreDuplicates: true });
    if (preferenceError) throw preferenceError;
    const { data: preferences, error: settingsError } = await client.from('customer_preferences').select('*').eq('user_id', user.id).single();
    if (settingsError) throw settingsError;
    customerPreferences = preferences;
    applyTheme(preferences.appearance_theme);
    const notificationOptions = preferences.notification_preferences || {};
    get('#customer-notifications-form').elements.account_updates.checked = notificationOptions.account_updates !== false;
    get('#customer-notifications-form').elements.ovr_news.checked = notificationOptions.ovr_news === true;
    await Promise.all([loadOwnedRecords('vehicle'), loadOwnedRecords('address')]);
    showPendingRoute();
    navigateDashboard('overview');
    if (!preferences.onboarding_completed_at && !preferences.onboarding_prompted_at && !sessionStorage.getItem('my-ovr-onboarding-dismissed')) {
      await savePreferences({ onboarding_prompted_at: new Date().toISOString() });
      showOnboarding();
    }
  }



  let finishing = null;
  async function finish(session) {
    if (!session?.user) return;
    if (finishing?.userId === session.user.id) return finishing.promise;
    const promise = (async () => {
      const user = session.user;
      const metadata = user.user_metadata || {};
      const selectedType = sessionStorage.getItem('ovr-auth-type');
      let role = await getRole(user);

      // The persisted role is authoritative. If Auth metadata identifies a
      // professional but the role row is missing, continue in that portal.
      if (!role && metadata.account_type === 'professional') {
        location.replace('espace-professionnel.html');
        return;
      }

      if (role === 'professional' && metadata.account_type === 'customer') {
        const { data: ownedBusiness, error: businessError } = await client.from('businesses').select('id').eq('owner_id', user.id).maybeSingle();
        if (businessError) throw businessError;
        if (ownedBusiness) { location.replace('espace-professionnel.html'); return; }
      }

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
        const { data: ownedBusiness, error: businessError } = await client.from('businesses').select('id').eq('owner_id', user.id).maybeSingle();
        if (businessError) throw businessError;
        if (ownedBusiness) {
          sessionStorage.setItem('ovr-auth-type', 'professional');
          sessionStorage.setItem('ovr-oauth-flow', 'professional');
          location.replace('espace-professionnel.html');
          return;
        }
        // Legacy customers can lack Auth metadata and a public role. Ask them
        // to confirm the personal account and legal consents before the RPC.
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
      if (role === 'professional') { location.replace('espace-professionnel.html'); return; }
      if (role === 'admin') { location.replace('administration.html'); return; }
      if (role !== 'customer') {
        // The original OVR trigger assigned `professional` by default to every
        // Auth user. For a profile with no linked company, require explicit
        // confirmation in My OVR, then the server RPC can safely repair that
        // legacy role based on the user's own metadata and consent.
        if (selectedType === 'customer' && role === 'professional') {
          const { data: company, error: companyError } = await client.from('businesses').select('id').eq('owner_id', user.id).maybeSingle();
          if (companyError) throw companyError;
          if (!company) { location.replace('creation-compte.html?complete=customer'); return; }
        }
        throw new Error('Ce compte n’est pas encore finalisé pour My OVR. Votre compte existe : complétez son rattachement personnel ou contactez OVR.');
      }

      const { data: profile, error } = await client.from('profiles').select('first_name,last_name,phone,home_address,work_address,additional_info,avatar_path,account_status').eq('id', user.id).single();
      if (error) throw error;
      if (profile.account_status === 'suspended') throw new Error('Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.');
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
    if (error) say(error.message, true);
    else if (data.session) finish(data.session);
    else say('Connectez-vous ou créez votre compte personnel.');
  }).catch((error) => say(error.message, true));

  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      sessionStorage.setItem('ovr-password-recovery-space', 'customer');
      location.replace('reinitialiser-mot-de-passe.html');
    } else if (event !== 'INITIAL_SESSION' && session) {
      setTimeout(() => finish(session), 0);
    }
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = readForm(loginForm);
    if (signupInvite) signupInvite.hidden = true;
    sessionStorage.setItem('ovr-auth-type', 'customer');
    say('Connexion…');
    const submit = loginForm.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const { error } = await client.auth.signInWithPassword({ email: values.email, password: values.password });
      if (error) {
        sessionStorage.removeItem('ovr-auth-type');
        say(friendlyLoginError(error), true);
        if (signupInvite) signupInvite.hidden = false;
      }
    } catch (_) {
      sessionStorage.removeItem('ovr-auth-type');
      say('La connexion n’a pas pu aboutir. Vérifiez votre connexion Internet et réessayez.', true);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  document.querySelectorAll('[data-provider]').forEach((button) => button.addEventListener('click', async () => {
    if (button.disabled) return;
    const provider = button.dataset.provider;
    if (provider === 'google' && /Instagram/i.test(navigator.userAgent)) {
      say('Pour terminer la connexion Google, ouvrez onvousramene.com dans Safari ou votre navigateur habituel.', true);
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
        say(error.message || 'La connexion Google n’a pas pu démarrer.', true);
      }
    } catch (_) {
      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      say('La connexion Google n’a pas pu démarrer. Réessayez.', true);
    }
  }));

  if (resendConfirmation) resendConfirmation.addEventListener('click', async () => {
    const email = String(loginForm.elements.email.value || '').trim();
    if (!email || !loginForm.elements.email.checkValidity()) {
      loginForm.elements.email.reportValidity();
      say('Saisissez une adresse e-mail valide pour demander un nouveau lien.', true);
      return;
    }
    resendConfirmation.disabled = true;
    say('Vérification de la demande…');
    try {
      const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: new URL('/espace-personnel.html', location.origin).href } });
      say(error ? 'La demande n’a pas pu être traitée. Réessayez plus tard ou contactez OVR.' : 'Si cette adresse attend une confirmation, un nouveau lien va être envoyé. Vérifiez aussi vos courriers indésirables.', !!error);
    } catch (_) { say('La demande n’a pas pu être traitée. Réessayez plus tard ou contactez OVR.', true); }
    finally { resendConfirmation.disabled = false; }
  });



  get('[data-confirmation-back]')?.addEventListener('click', () => { setView('login'); say('Vous pouvez vous connecter après avoir confirmé votre adresse e-mail.'); });

  getAll('[data-signout]').forEach((button) => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const { error } = await client.auth.signOut();
      if (error) throw error;
      location.replace('espace-personnel.html');
    } catch (error) { say(error.message || 'La déconnexion a échoué.', true); button.disabled = false; }
  }));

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
      const { error: metadataError } = await client.auth.updateUser({ data: { first_name: updatedProfile.first_name, last_name: updatedProfile.last_name, phone: updatedProfile.phone } });
      if (metadataError) throw metadataError;
      get('#account-welcome').textContent = `Bonjour, ${updatedProfile.first_name || 'cher client'} !`;
      get('[data-sidebar-first-name]').textContent = updatedProfile.first_name || 'Mon compte';
      markAvatar(activeAvatarPath);
      say('Votre profil a été enregistré.');
    } catch (error) { say(error.message || 'Le profil n’a pas pu être enregistré. Réessayez.', true); }
    finally { submit.disabled = false; }
  });

  get('#customer-vehicle-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const values = Object.fromEntries(new FormData(form).entries());
    const record = { user_id: activeUser.id, label: values.label.trim(), make: values.make.trim(), model: values.model.trim(), registration: values.registration.trim(), color: values.color.trim() };
    try {
      const { error } = await client.from('customer_vehicles').insert(record);
      if (error) throw error;
      form.reset();
      await loadOwnedRecords('vehicle');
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
      say('Votre adresse favorite a été enregistrée.');
    } catch (error) { say(error.message || 'L’adresse n’a pas pu être enregistrée.', true); }
    finally { submit.disabled = false; }
  });

  getAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', async () => {
    const theme = button.dataset.themeChoice;
    applyTheme(theme);
    try { await savePreferences({ appearance_theme: theme }); say('Votre thème a été enregistré.'); }
    catch (error) { applyTheme(customerPreferences?.appearance_theme || 'normal'); say(error.message || 'Le thème n’a pas pu être enregistré.', true); }
  }));

  get('#customer-notifications-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await savePreferences({ notification_preferences: { account_updates: form.elements.account_updates.checked, ovr_news: form.elements.ovr_news.checked } });
      say('Vos préférences de notification ont été enregistrées.');
    } catch (error) { say(error.message || 'Les préférences n’ont pas pu être enregistrées.', true); }
    finally { submit.disabled = false; }
  });

  get('#customer-password-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const password = form.elements.password.value;
    if (password !== form.elements.password_confirm.value) return say('Les deux mots de passe ne correspondent pas.', true);
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw error;
      form.reset();
      say('Votre mot de passe a été modifié.');
    } catch (error) { say(error.message || 'Le mot de passe n’a pas pu être modifié.', true); }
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

  get('#customer-avatar-file')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      say('Choisissez une image JPG, PNG ou WebP de 3 Mo maximum.', true);
      event.target.value = '';
      return;
    }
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
    const oldPath = customerPreferences?.avatar_path;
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

  get('[data-delete-account-open]')?.addEventListener('click', () => {
    get('#delete-account-confirmation').value = '';
    get('#delete-account-error').textContent = '';
    get('#customer-delete-dialog').hidden = false;
    get('#delete-account-confirmation').focus();
  });
  get('[data-delete-account-cancel]')?.addEventListener('click', () => { get('#customer-delete-dialog').hidden = true; });
  get('[data-delete-account-confirm]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (get('#delete-account-confirmation').value.trim() !== 'SUPPRIMER') {
      get('#delete-account-error').textContent = 'Saisissez SUPPRIMER pour confirmer.';
      return;
    }
    button.disabled = true;
    get('#delete-account-error').textContent = 'Suppression sécurisée en cours…';
    try {
      const { error } = await client.functions.invoke('delete-my-ovr-account', { body: { confirmation: 'SUPPRIMER' } });
      if (error) throw error;
      await client.auth.signOut();
      location.replace('index.html?account-deleted=1');
    } catch (error) {
      get('#delete-account-error').textContent = error.message || 'La suppression a échoué. Contactez OVR pour obtenir de l’aide.';
      button.disabled = false;
    }
  });
})();
