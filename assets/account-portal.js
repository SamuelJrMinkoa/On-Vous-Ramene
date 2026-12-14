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
  const say = (message, isError = false) => {
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.classList.toggle('is-success', !isError);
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

      const { data: profile, error } = await client.from('profiles').select('first_name,last_name,phone,account_status').eq('id', user.id).single();
      if (error) throw error;
      if (profile.account_status === 'suspended') throw new Error('Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.');
      auth.hidden = true;
      signupSuccess.hidden = true;
      dashboard.hidden = false;
      const firstName = profile.first_name || user.user_metadata?.first_name || '';
      document.getElementById('account-welcome').textContent = `Bonjour, ${firstName || 'client'} \u{1F44B}`;
      const welcomeCopy = document.getElementById('account-welcome-copy');
      if (welcomeCopy) welcomeCopy.textContent = 'Bienvenue dans votre espace My OVR. Votre voiturier personnel qui conduit votre véhicule à votre place !';
      showPendingRoute();
      document.getElementById('customer-first-name').value = firstName;
      document.getElementById('customer-last-name').value = profile.last_name || '';
      document.getElementById('customer-phone').value = profile.phone || '';
      document.getElementById('customer-email').value = user.email || '';
      say('Vous êtes connecté à votre espace personnel.');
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



  document.querySelector('[data-confirmation-back]').addEventListener('click', () => { setView('login'); say('Vous pouvez vous connecter après avoir confirmé votre adresse e-mail.'); });



  document.querySelector('[data-signout]').addEventListener('click', async () => {
    const { error } = await client.auth.signOut();
    if (error) say(error.message, true);
    else location.reload();
  });
  document.querySelectorAll('[data-customer-nav]').forEach((link) => link.addEventListener('click', (event) => {
    const target = document.getElementById(`customer-${link.dataset.customerNav}`);
    if (!target) return;
    event.preventDefault();
    document.querySelectorAll('.customer-dashboard-view').forEach((view) => { view.hidden = view !== target; });
    document.querySelectorAll('[data-customer-nav]').forEach((item) => item.classList.toggle('is-active', item === link));
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  document.querySelector('[data-save-profile]').addEventListener('click', async () => {
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) return say(userError?.message || 'Session expirée. Reconnectez-vous.', true);
    const updatedProfile = {
      first_name: document.getElementById('customer-first-name').value.trim(),
      last_name: document.getElementById('customer-last-name').value.trim(),
      phone: document.getElementById('customer-phone').value.trim(),
    };
    const { error } = await client.from('profiles').update(updatedProfile).eq('id', userData.user.id);
    if (error) return say('Le profil n\u2019a pas pu \u00eatre enregistr\u00e9. R\u00e9essayez.', true);
    const { error: metadataError } = await client.auth.updateUser({ data: updatedProfile });
    if (metadataError) return say('Le profil a \u00e9t\u00e9 enregistr\u00e9, mais la personnalisation n\u2019a pas \u00e9t\u00e9 synchronis\u00e9e. R\u00e9essayez.', true);
    document.getElementById('account-welcome').textContent = `Bonjour, ${updatedProfile.first_name || 'client'} \u{1F44B}`;
    say('Votre profil a \u00e9t\u00e9 enregistr\u00e9.');
  });
})();
