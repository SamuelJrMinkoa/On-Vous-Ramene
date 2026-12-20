(function () {
  const client = window.ovrSupabase;
  const form = document.getElementById('customer-signup-form');
  const panel = document.getElementById('customer-signup-panel');
  const confirmation = document.getElementById('signup-confirmation');
  const notice = document.getElementById('signup-notice');
  const authFeedback = window.ovrAuthFeedback;
  const oauthPanel = document.getElementById('customer-oauth-panel');
  const oauthForm = document.getElementById('customer-oauth-completion');
  const resendConfirmation = document.getElementById('customer-resend-confirmation');
  // OAuth completion is optional; missing OAuth markup must not disable email signup.
  if (!form || !panel || !confirmation || !notice) return;
  form.noValidate = true;
  if (oauthForm) oauthForm.noValidate = true;

  const say = (message, isError = false) => {
    if (/supabase|postgrest|postgres|schema cache|row-level security|jwt|permission denied|relation .* does not exist/i.test(String(message))) message = 'La demande n’a pas abouti. Réessayez dans quelques instants.';
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.classList.toggle('is-success', !isError);
  };
  const clearOAuthState = () => {
    sessionStorage.removeItem('ovr-auth-type');
    sessionStorage.removeItem('ovr-auth-source');
    sessionStorage.removeItem('ovr-customer-oauth-details');
  };
  const bookingIntent = new URLSearchParams(location.search).get('intent') === 'booking';
  const customerPortalUrl = () => new URL(`/espace-personnel.html${bookingIntent ? '?intent=booking' : ''}`, location.origin).href;
  if (bookingIntent) document.querySelectorAll('.account-switch a, .account-back a, #signup-confirmation a').forEach((link) => {
    const target = new URL(link.href, location.href);
    if (target.pathname.endsWith('/espace-personnel.html')) target.searchParams.set('intent', 'booking');
    link.href = target.href;
  });
  const friendlyError = (error) => {
    const message = String(error?.message || '').toLowerCase();
    if (message.includes('already registered') || message.includes('already been registered')) return 'Cette adresse ne peut pas être inscrite. Essayez de vous connecter ou demandez un lien de réinitialisation.';
    if (message.includes('password') && (message.includes('weak') || message.includes('least'))) return 'Choisissez un mot de passe plus robuste (12 caractères minimum).';
    if (message.includes('rate limit') || message.includes('too many')) return 'Trop de tentatives. Patientez quelques minutes avant de réessayer.';
    if (message.includes('email') && message.includes('invalid')) return 'Saisissez une adresse e-mail valide.';
    return authFeedback?.normalize(error) || 'Une erreur est survenue. Veuillez réessayer dans quelques instants.';
  };
  if (!client) {
    authFeedback?.show(form, 'Une erreur est survenue. Veuillez réessayer dans quelques instants.');
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.checkValidity()) return authFeedback?.show(form, 'Veuillez compléter tous les champs obligatoires.');
    const data = Object.fromEntries(new FormData(form).entries());
    if (data.password !== data.password_confirm) return authFeedback?.show(form, 'Les mots de passe ne correspondent pas.');
    authFeedback?.show(form, '');
    say('Cr\u00e9ation de votre compte\u2026');
    let result;
    let error;
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      ({ data: result, error } = await client.auth.signUp({
        email: data.email.trim(),
        password: data.password,
        options: {
          emailRedirectTo: customerPortalUrl(),
          data: {
            account_type: 'customer', first_name: data.first_name.trim(), last_name: data.last_name.trim(), phone: data.phone.trim(),
            terms_accepted: true, privacy_accepted: true,
          },
        },
      }));
    } catch (_) {
      console.error('[myOVR] Signup request failed');
      if (submit) submit.disabled = false;
      return authFeedback?.show(form, 'Une erreur est survenue. Veuillez réessayer dans quelques instants.');
    }
    if (submit) submit.disabled = false;
    if (error) { console.error('[myOVR] Signup rejected', error); return authFeedback?.show(form, friendlyError(error)); }
    if (!result?.user) return authFeedback?.show(form, 'Une erreur est survenue. Veuillez réessayer dans quelques instants.');
    sessionStorage.setItem('ovr-pending-confirmation-email', data.email.trim());
    if (result.session) {
      await client.auth.signOut();
      panel.hidden = true;
      confirmation.hidden = false;
      confirmation.querySelector('h2').textContent = 'Confirmation requise';
      confirmation.querySelector('p:not(.eyebrow)').textContent = 'Bienvenue ! Consultez votre boîte mail pour activer votre compte.';
      return authFeedback?.show(form, 'Une erreur est survenue. Veuillez réessayer dans quelques instants.');
    }
    form.reset();
    panel.hidden = true;
    confirmation.hidden = false;
    if (resendConfirmation) resendConfirmation.hidden = false;
    say('Bienvenue ! Consultez votre boîte mail pour activer votre compte.');
  });

  if (resendConfirmation) resendConfirmation.addEventListener('click', async () => {
    const email = sessionStorage.getItem('ovr-pending-confirmation-email');
    if (!email) return say('Pour renvoyer le lien, recommencez la cr\u00e9ation de compte avec votre adresse e-mail.', true);
    resendConfirmation.disabled = true;
    say('Demande de renvoi en cours...');
    try {
      const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: customerPortalUrl() } });
      say(error ? 'Le renvoi n’a pas abouti. Réessayez dans quelques instants.' : 'Si votre compte attend une confirmation, un e-mail va être renvoyé. Consultez aussi vos courriers indésirables.', !!error);
    } catch (_) { say('Le renvoi a \u00e9chou\u00e9. R\u00e9essayez plus tard ou contactez OVR.', true); }
    finally { resendConfirmation.disabled = false; }
  });

  let oauthWork = null;
  async function handleOAuthSession(session) {
    if (!session?.user) return;
    const params = new URLSearchParams(location.search);
    const recoveryCompletion = params.get('complete') === 'customer'
      && sessionStorage.getItem('ovr-auth-type') === 'customer';
    const signupIntent = recoveryCompletion || ['google', 'apple'].includes(params.get('oauth'))
      || (sessionStorage.getItem('ovr-auth-type') === 'customer' && sessionStorage.getItem('ovr-auth-source') === 'signup');
    if (!signupIntent) return;
    if (oauthWork) return oauthWork;
    oauthWork = (async () => {
      const user = session.user;
      const metadata = user.user_metadata || {};
      const { data: roleRow, error: roleError } = await client.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
      if (roleError) throw roleError;
      const role = roleRow?.role || null;
      if (role === 'professional') {
        if (recoveryCompletion) {
          const { data: business, error: businessError } = await client.from('businesses').select('id').eq('owner_id', user.id).maybeSingle();
          if (businessError) throw businessError;
          if (business) { clearOAuthState(); location.replace('espace-professionnel.html'); return; }
        } else { clearOAuthState(); location.replace('espace-professionnel.html'); return; }
      }
      if (role === 'admin') { clearOAuthState(); location.replace('administration.html'); return; }
      if (role === 'customer' && metadata.account_type === 'customer' && metadata.terms_accepted === true && metadata.privacy_accepted === true) {
        clearOAuthState(); location.replace(`espace-personnel.html${bookingIntent ? '?intent=booking' : ''}`); return;
      }
      const age = Date.now() - Date.parse(user.created_at || '');
      if (role === 'customer' && Number.isFinite(age) && age > 5 * 60 * 1000) {
        clearOAuthState(); location.replace(`espace-personnel.html${bookingIntent ? '?intent=booking' : ''}`); return;
      }
      if (metadata.account_type === 'professional') {
        clearOAuthState(); location.replace('espace-professionnel.html'); return;
      }

      const saved = JSON.parse(sessionStorage.getItem('ovr-customer-oauth-details') || '{}');
      oauthForm.elements.first_name.value = saved.first_name || metadata.first_name || metadata.given_name || '';
      oauthForm.elements.last_name.value = saved.last_name || metadata.last_name || metadata.family_name || '';
      oauthForm.elements.phone.value = saved.phone || metadata.phone || '';
      panel.hidden = true;
      oauthPanel.hidden = false;
      say(recoveryCompletion
        ? 'Votre compte My OVR n\u2019est pas encore finalis\u00e9. V\u00e9rifiez vos informations et acceptez les documents requis pour r\u00e9tablir votre acc\u00e8s.'
        : 'Terminez la cr\u00e9ation de votre compte en confirmant vos informations et les documents l\u00e9gaux.');
    })();
    try { await oauthWork; }
    catch (error) { console.error('[myOVR] OAuth completion failed', error); authFeedback?.show(oauthForm || form, authFeedback?.normalize(error)); }
    finally { oauthWork = null; }
  }

  client.auth.getSession().then(({ data, error }) => {
    if (error) { console.error('[myOVR] Session check failed', error); return authFeedback?.show(form, authFeedback?.normalize(error)); }
    if (data.session) handleOAuthSession(data.session);
  }).catch((error) => { console.error('[myOVR] Session check failed', error); authFeedback?.show(form, authFeedback?.normalize(error)); });
  client.auth.onAuthStateChange((event, session) => {
    if (event !== 'INITIAL_SESSION' && session) setTimeout(() => handleOAuthSession(session), 0);
  });

  oauthForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!oauthForm.checkValidity()) return authFeedback?.show(oauthForm, 'Veuillez compléter tous les champs obligatoires.');
    const values = Object.fromEntries(new FormData(oauthForm).entries());
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) return authFeedback?.show(oauthForm, 'Votre session a expiré. Veuillez vous reconnecter.');
    const user = userData.user;
    const originalMetadata = user.user_metadata || {};
    const details = {
      first_name: values.first_name.trim(), last_name: values.last_name.trim(), phone: (values.phone || '').trim(),
      terms_accepted: true, privacy_accepted: true,
    };
    say('Finalisation s\u00e9curis\u00e9e de votre compte\u2026');
    const { data: updated, error: updateError } = await client.auth.updateUser({ data: { account_type: 'customer', ...details } });
    if (updateError) { console.error('[myOVR] OAuth profile update failed', updateError); return authFeedback?.show(oauthForm, authFeedback?.normalize(updateError)); }
    const { error } = await client.rpc('complete_ovr_registration', { account_type: 'customer', account_data: details });
    if (error) {
      if (originalMetadata.account_type !== 'customer') await client.auth.updateUser({ data: { account_type: null, terms_accepted: false, privacy_accepted: false } });
      console.error('[myOVR] OAuth registration RPC failed', error);
      return authFeedback?.show(oauthForm, authFeedback?.normalize(error));
    }
    clearOAuthState();
    location.replace(`espace-personnel.html${bookingIntent ? '?intent=booking' : ''}`);
  });

  document.querySelectorAll('[data-provider]').forEach((button) => button.addEventListener('click', async () => {
    const provider = button.dataset.provider;
    const data = Object.fromEntries(new FormData(form).entries());
    sessionStorage.setItem('ovr-auth-type', 'customer');
    sessionStorage.setItem('ovr-auth-source', 'signup');
    sessionStorage.setItem('ovr-customer-oauth-details', JSON.stringify({
      first_name: (data.first_name || '').trim(), last_name: (data.last_name || '').trim(), phone: (data.phone || '').trim(),
    }));
    say('Redirection vers ' + (provider === 'google' ? 'Google' : 'Apple') + '\u2026');
    const { error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: customerPortalUrl() },
    });
    if (error) { clearOAuthState(); console.error('[myOVR] OAuth sign-in failed', error); authFeedback?.show(form, authFeedback?.normalize(error)); }
  }));
})();
