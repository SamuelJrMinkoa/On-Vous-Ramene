(function () {
  const client = window.ovrSupabase;
  const root = document.querySelector('[data-account-type="customer"]');
  const notice = document.getElementById('account-notice');
  const auth = document.getElementById('account-auth');
  const dashboard = document.getElementById('account-dashboard');
  if (!root || !notice || !auth) return;

  const loginView = document.getElementById('account-login-view');
  const loginForm = document.getElementById('account-login');
  const resetForm = document.getElementById('account-reset-request');
  const passwordForm = document.getElementById('account-password-update');
  const oauthConsentForm = document.getElementById('oauth-registration-consent');
  const signupSuccess = document.getElementById('account-signup-success');
  const say = (message, isError = false) => {
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.classList.toggle('is-success', !isError);
  };
  const readForm = (form) => Object.fromEntries(new FormData(form).entries());
  const isInstagramBrowser = /Instagram/i.test(navigator.userAgent);
  const googleBrowserHelp = 'Google ne peut pas finaliser la connexion depuis le navigateur intégré d’Instagram. Ouvrez onvousramene.com dans Safari ou votre navigateur habituel (menu ⋯ d’Instagram, puis « Ouvrir dans le navigateur ») et réessayez.';
  const setView = (view) => {
    loginView.hidden = view !== 'login';
    resetForm.hidden = view !== 'reset';
    passwordForm.hidden = view !== 'password';
    oauthConsentForm.hidden = view !== 'oauth-consent';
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

  function showOAuthRegistration(user) {
    const saved = JSON.parse(sessionStorage.getItem('ovr-customer-oauth-details') || '{}');
    const metadata = user.user_metadata || {};
    oauthConsentForm.elements.first_name.value = saved.first_name || metadata.first_name || metadata.given_name || '';
    oauthConsentForm.elements.last_name.value = saved.last_name || metadata.last_name || metadata.family_name || '';
    oauthConsentForm.elements.phone.value = saved.phone || metadata.phone || '';
    oauthConsentForm.reset();
    oauthConsentForm.elements.first_name.value = saved.first_name || metadata.first_name || metadata.given_name || '';
    oauthConsentForm.elements.last_name.value = saved.last_name || metadata.last_name || metadata.family_name || '';
    oauthConsentForm.elements.phone.value = saved.phone || metadata.phone || '';
    setView('oauth-consent');
    say('Terminez la création de votre compte en renseignant vos informations et en acceptant les documents légaux.');
  }

  let finishing = null;
  let finalizingOAuth = false;
  async function finish(session) {
    if (!session?.user) return;
    if (finishing?.userId === session.user.id) return finishing.promise;
    const promise = (async () => {
      const user = session.user;
      const metadata = user.user_metadata || {};
      const selectedType = sessionStorage.getItem('ovr-auth-type');
      let role = await getRole(user);

      if (metadata.account_type === 'customer' && (role === 'professional' || !role)) {
        if (metadata.terms_accepted !== true || metadata.privacy_accepted !== true) {
          throw new Error('Les consentements requis pour ce compte sont absents. Contactez OVR pour terminer la création du compte.');
        }
        await completeCustomer(user, metadata);
        role = await getRole(user);
      } else if ((selectedType === 'customer' || (metadata.account_type == null && user.app_metadata?.provider === 'google'))
        && !metadata.account_type && (role === 'professional' || !role)) {
        const { data: ownedBusiness, error: businessError } = await client.from('businesses').select('id').eq('owner_id', user.id).maybeSingle();
        if (businessError) throw businessError;
        if (ownedBusiness) {
          if (role === 'professional') { location.replace('espace-professionnel.html'); return; }
          throw new Error('Un profil professionnel est déjà associé à ce compte. Connectez-vous à l’espace professionnel OVR.');
        }
        // OAuth can create an Auth user at first sign-in. Collect legal consent
        // and customer details before completing the customer registration.
        showOAuthRegistration(user);
        return;
      }

      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      sessionStorage.removeItem('ovr-customer-oauth-details');
      if (role === 'professional') { location.replace('espace-professionnel.html'); return; }
      if (role === 'admin') { location.replace('administration.html'); return; }
      if (role !== 'customer') throw new Error('Le type de compte personnel n’a pas été finalisé. Reprenez la création du compte.');

      const { data: profile, error } = await client.from('profiles').select('first_name,last_name,phone,account_status').eq('id', user.id).single();
      if (error) throw error;
      if (profile.account_status === 'suspended') throw new Error('Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.');
      auth.hidden = true;
      signupSuccess.hidden = true;
      dashboard.hidden = false;
      document.getElementById('account-welcome').textContent = 'Bienvenue' + (profile.first_name ? ' ' + profile.first_name : '');
      document.getElementById('customer-first-name').value = profile.first_name || '';
      document.getElementById('customer-last-name').value = profile.last_name || '';
      document.getElementById('customer-phone').value = profile.phone || '';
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
  client.auth.getSession().then(({ data, error }) => {
    if (error) say(error.message, true);
    else if (data.session) finish(data.session);
    else say('Connectez-vous ou créez votre compte personnel.');
  }).catch((error) => say(error.message, true));

  client.auth.onAuthStateChange((event, session) => {
    if (finalizingOAuth) return;
    if (event === 'PASSWORD_RECOVERY') {
      setView('password');
      say('Saisissez et confirmez votre nouveau mot de passe.');
    } else if (event !== 'INITIAL_SESSION' && session) {
      setTimeout(() => finish(session), 0);
    }
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = readForm(loginForm);
    say('Connexion…');
    const { error } = await client.auth.signInWithPassword({ email: values.email, password: values.password });
    if (error) say(error.message, true);
  });

  document.querySelectorAll('[data-provider]').forEach((button) => button.addEventListener('click', async () => {
    const provider = button.dataset.provider;
    if (provider === 'google' && isInstagramBrowser) return say(googleBrowserHelp, true);
    sessionStorage.setItem('ovr-auth-type', 'customer');
    sessionStorage.setItem('ovr-auth-source', 'login');
    say('Redirection vers ' + (provider === 'google' ? 'Google' : 'Apple') + '…');
    const { error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: new URL('espace-personnel.html', location.href).href },
    });
    if (error) {
      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      say(error.message, true);
    }
  }));

  document.querySelector('[data-show-reset]').addEventListener('click', () => {
    resetForm.reset();
    resetForm.elements.email.value = loginForm.elements.email.value;
    setView('reset');
    say('Indiquez l’adresse e-mail de votre compte pour recevoir un lien sécurisé.');
  });
  document.querySelector('[data-back-login]').addEventListener('click', () => { setView('login'); say('Connectez-vous à votre espace personnel.'); });
  document.querySelector('[data-confirmation-back]').addEventListener('click', () => { setView('login'); say('Vous pouvez vous connecter après avoir confirmé votre adresse e-mail.'); });

  resetForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = resetForm.elements.email.value.trim();
    say('Envoi du lien…');
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: new URL('espace-personnel.html', location.href).href });
    say(error ? error.message : 'Si cette adresse correspond à un compte, un lien de réinitialisation vient de lui être envoyé.', !!error);
  });

  passwordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = readForm(passwordForm);
    if (values.password !== values.password_confirm) return say('Les deux mots de passe ne correspondent pas.', true);
    say('Mise à jour du mot de passe…');
    const { error } = await client.auth.updateUser({ password: values.password });
    if (error) return say(error.message, true);
    await client.auth.signOut();
    passwordForm.reset();
    setView('login');
    say('Mot de passe mis à jour. Vous pouvez maintenant vous connecter.');
  });

  oauthConsentForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!oauthConsentForm.reportValidity()) return;
    finalizingOAuth = true;
    const values = readForm(oauthConsentForm);
    say('Finalisation sécurisée du compte…');
    let updatedUserMetadata = false;
    let originalMetadata = {};
    try {
      const { data: currentUserData, error: currentUserError } = await client.auth.getUser();
      if (currentUserError || !currentUserData.user) throw currentUserError || new Error('Session expirée. Recommencez la connexion.');
      originalMetadata = currentUserData.user.user_metadata || {};
      const currentRole = await getRole(currentUserData.user);
      if (currentRole === 'professional') {
        const { data: ownedBusiness, error: businessError } = await client.from('businesses').select('id').eq('owner_id', currentUserData.user.id).maybeSingle();
        if (businessError) throw businessError;
        if (ownedBusiness) throw new Error('Ce compte est déjà rattaché à une entreprise. Utilisez l’espace professionnel OVR.');
      }
      const { data: userData, error: userError } = await client.auth.updateUser({ data: {
        account_type: 'customer', first_name: values.first_name.trim(), last_name: values.last_name.trim(), phone: (values.phone || '').trim(),
        terms_accepted: true, privacy_accepted: true,
      } });
      if (userError) throw userError;
      updatedUserMetadata = true;
      await completeCustomer(userData.user, values);
      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      sessionStorage.removeItem('ovr-customer-oauth-details');
      const { data } = await client.auth.getSession();
      await finish(data.session);
    } catch (error) {
      if (updatedUserMetadata && originalMetadata.account_type !== 'customer') {
        await client.auth.updateUser({ data: { account_type: null, terms_accepted: false, privacy_accepted: false } });
      }
      say(error.message || 'Impossible de finaliser votre inscription.', true);
    } finally {
      finalizingOAuth = false;
    }
  });

  document.querySelector('[data-signout]').addEventListener('click', async () => {
    const { error } = await client.auth.signOut();
    if (error) say(error.message, true);
    else location.reload();
  });
  document.querySelectorAll('[data-coming]').forEach((button) => button.addEventListener('click', () => say('Cette rubrique sera activée lorsque les données métier correspondantes seront connectées.')));
  document.querySelector('[data-save-profile]').addEventListener('click', async () => {
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) return say(userError?.message || 'Session expirée. Reconnectez-vous.', true);
    const { error } = await client.from('profiles').update({
      first_name: document.getElementById('customer-first-name').value.trim(),
      last_name: document.getElementById('customer-last-name').value.trim(),
      phone: document.getElementById('customer-phone').value.trim(),
    }).eq('id', userData.user.id);
    say(error ? error.message : 'Profil enregistré.', !!error);
  });
})();
