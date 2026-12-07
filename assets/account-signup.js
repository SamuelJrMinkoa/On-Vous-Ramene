(function () {
  const client = window.ovrSupabase;
  const form = document.getElementById('customer-signup-form');
  const panel = document.getElementById('customer-signup-panel');
  const confirmation = document.getElementById('signup-confirmation');
  const notice = document.getElementById('signup-notice');
  if (!form || !panel || !confirmation || !notice) return;

  const say = (message, isError = false) => {
    notice.textContent = message;
    notice.classList.toggle('is-error', isError);
    notice.classList.toggle('is-success', !isError);
  };
  const isInstagramBrowser = /Instagram/i.test(navigator.userAgent);
  if (!client) {
    say(window.ovrSupabaseSetupError || 'Supabase n’est pas configuré.', true);
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    if (data.password !== data.password_confirm) return say('Les deux mots de passe ne correspondent pas.', true);
    say('Création de votre compte…');
    const { data: result, error } = await client.auth.signUp({
      email: data.email.trim(),
      password: data.password,
      options: {
        emailRedirectTo: new URL('espace-personnel.html', location.href).href,
        data: {
          account_type: 'customer', first_name: data.first_name.trim(), last_name: data.last_name.trim(), phone: data.phone.trim(),
          terms_accepted: true, privacy_accepted: true,
        },
      },
    });
    if (error) return say(error.message, true);

    if (result.session) {
      await client.auth.signOut();
      panel.hidden = true;
      confirmation.hidden = false;
      confirmation.querySelector('h2').textContent = 'La confirmation par e-mail est désactivée';
      confirmation.querySelector('p:not(.eyebrow)').textContent = 'Supabase a créé une session sans attendre la validation de votre adresse. Pour appliquer le parcours demandé, l’option Confirm email doit être activée dans Supabase Auth avant les inscriptions suivantes.';
      say('Configuration Supabase à corriger : les confirmations par e-mail doivent être obligatoires.', true);
      return;
    }

    form.reset();
    panel.hidden = true;
    confirmation.hidden = false;
    say('Un e-mail de confirmation a été envoyé.');
  });

  document.querySelectorAll('[data-provider]').forEach((button) => button.addEventListener('click', async () => {
    const provider = button.dataset.provider;
    if (provider === 'google' && isInstagramBrowser) {
      return say('Google ne peut pas finaliser la connexion depuis le navigateur intégré d’Instagram. Ouvrez onvousramene.com dans Safari ou votre navigateur habituel (menu ⋯ d’Instagram, puis « Ouvrir dans le navigateur ») et réessayez.', true);
    }
    const details = Object.fromEntries(new FormData(form).entries());
    sessionStorage.setItem('ovr-auth-type', 'customer');
    sessionStorage.setItem('ovr-auth-source', 'signup');
    sessionStorage.setItem('ovr-customer-oauth-details', JSON.stringify({
      first_name: (details.first_name || '').trim(), last_name: (details.last_name || '').trim(), phone: (details.phone || '').trim(),
    }));
    say('Redirection vers ' + (provider === 'google' ? 'Google' : 'Apple') + '…');
    const { error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: new URL('espace-personnel.html', location.href).href },
    });
    if (error) {
      sessionStorage.removeItem('ovr-auth-type');
      sessionStorage.removeItem('ovr-auth-source');
      sessionStorage.removeItem('ovr-customer-oauth-details');
      say(error.message, true);
    }
  }));
})();
