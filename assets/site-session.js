(() => {
  const cta = [...document.querySelectorAll('.site-header .header-cta')]
    .find((item) => item.href.includes('espace-personnel.html') || item.href.endsWith('/espace-personnel'));
  const client = window.ovrSupabase;
  if (!cta || !client?.auth) return;

  const mySpace = new URL('espace-personnel.html', location.href).href;
  const profileUrl = new URL(mySpace); profileUrl.hash = 'view=profile';
  const photoUrl = new URL(mySpace); photoUrl.hash = 'view=profile&section=photo';
  const originalCta = cta.cloneNode(true);
  let currentNode = cta;
  let mountedUserId = null;
  let renderGeneration = 0;
  let closeAccountMenu = null;
  document.addEventListener('pointerdown', (event) => {
    if (closeAccountMenu && !currentNode.contains(event.target)) closeAccountMenu();
  });
  document.addEventListener('focusin', (event) => {
    if (closeAccountMenu && !currentNode.contains(event.target)) closeAccountMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeAccountMenu) {
      event.preventDefault();
      closeAccountMenu(true);
    }
  });

  const initials = (first, last) => [first, last]
    .map((part) => String(part || '').trim().charAt(0))
    .filter(Boolean)
    .join('')
    .toLocaleUpperCase('fr-FR') || 'OVR';

  const restoreCta = () => {
    renderGeneration += 1;
    closeAccountMenu?.();
    if (currentNode?.isConnected && currentNode !== originalCta) currentNode.replaceWith(originalCta);
    currentNode = originalCta;
    mountedUserId = null;
  };

  const renderSession = async (session, force = false) => {
    const user = session?.user;
    if (!user) {
      restoreCta();
      return;
    }
    if (!force && mountedUserId === user.id && currentNode?.isConnected) return;

    const generation = ++renderGeneration;
    const metadata = user.user_metadata || {};
    // OVR Club uses its own Supabase storage slot on every professional route.
    // The session seen by a public page is consequently myOVR. The exclusions
    // below protect browsers that still hold a legacy, shared professional token.
    if (['professional', 'admin'].includes(String(metadata.account_type || '').toLowerCase())) {
      restoreCta();
      return;
    }

    closeAccountMenu?.();
    const account = document.createElement('div');
    account.className = 'ovr-account-menu';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ovr-account-trigger';
    trigger.setAttribute('aria-label', 'Options de mon compte myOVR');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', 'ovr-public-account-options');
    trigger.title = 'Mon compte myOVR';

    const fallback = document.createElement('span');
    fallback.className = 'ovr-account-initials';
    fallback.textContent = initials(metadata.first_name, metadata.last_name);
    fallback.setAttribute('aria-hidden','true');
    trigger.append(fallback);

    const menu = document.createElement('div');
    menu.id = 'ovr-public-account-options';
    menu.className = 'ovr-account-options';
    menu.hidden = true;
    const option = (label, target) => {
      const item = document.createElement('a');
      item.textContent = label;
      item.href = target.href;
      return item;
    };
    const profile = option('Afficher mon profil myOVR', profileUrl);
    const change = option('Modifier ma photo', photoUrl);
    const signout = document.createElement('button');
    signout.type = 'button'; signout.textContent = 'Me déconnecter';
    const feedback = document.createElement('p');
    feedback.className = 'ovr-account-feedback';
    feedback.setAttribute('role','status');
    menu.append(profile,change,signout,feedback);
    account.append(trigger,menu);
    const close = (focus = false) => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded','false');
      if (closeAccountMenu === close) closeAccountMenu = null;
      if (focus) trigger.focus({preventScroll:true});
    };
    const open = () => {
      closeAccountMenu?.();
      feedback.textContent = '';
      menu.hidden = false;
      trigger.setAttribute('aria-expanded','true');
      closeAccountMenu = close;
    };
    trigger.addEventListener('click', () => { if(menu.hidden)open();else close(); });
    for (const item of [profile,change]) item.addEventListener('click', () => close());
    signout.addEventListener('click', async () => {
      if(signout.disabled)return;
      signout.disabled = true;
      close();
      try {
        const confirm = window.OVRConfirmLogout?.ask({scope:'myovr',trigger})
          ?? window.confirm('Confirmer la déconnexion de myOVR sur cet appareil ?');
        if (!await confirm) { if(trigger.isConnected){signout.disabled=false;open();signout.focus();} return; }
        const {error} = await client.auth.signOut({scope:'local'});
        if(error)throw error;
        restoreCta();
        if(currentNode.isConnected)currentNode.focus({preventScroll:true});
      } catch {
        if(trigger.isConnected){signout.disabled=false;open();feedback.textContent='La déconnexion n’a pas abouti. Réessayez.';signout.focus();}
      } finally {signout.disabled = false;}
    });
    if (currentNode?.isConnected) currentNode.replaceWith(account);
    currentNode = account;
    mountedUserId = user.id;

    // Always show initials first. An avatar is private storage, so resolve a
    // short-lived URL only after the control is visible.
    try {
      const { data: profile, error } = await client.from('profiles')
        .select('first_name,last_name,avatar_path').eq('id', user.id).maybeSingle();
      if (generation !== renderGeneration || error || !profile) return;
      fallback.textContent = initials(profile.first_name || metadata.first_name, profile.last_name || metadata.last_name);
      if (!profile.avatar_path) return;
      const { data } = await client.storage.from('my-ovr-avatars').createSignedUrl(profile.avatar_path, 86400);
      if (generation !== renderGeneration || !data?.signedUrl) return;
      const photo = document.createElement('img');
      photo.src = data.signedUrl;
      photo.alt = '';
      photo.setAttribute('aria-hidden', 'true');
      photo.addEventListener('load', () => { fallback.hidden = true; }, { once: true });
      photo.addEventListener('error', () => { photo.remove(); fallback.hidden = false; }, { once: true });
      trigger.append(photo);
    } catch (_) {
      // Initials stay visible if profile or private-avatar access is unavailable.
    }
  };

  client.auth.getSession()
    .then(({ data, error }) => { if (!error) renderSession(data?.session); })
    .catch(() => {});

  client.auth.onAuthStateChange((event, session) => {
    if (!session || event === 'SIGNED_OUT') {
      restoreCta();
      return;
    }
    window.setTimeout(() => renderSession(session), 0);
  });

  const recheckSession = async () => {
    if (document.visibilityState === 'hidden') return;
    try {
      const { data, error } = await client.auth.getSession();
      if (!error) await renderSession(data?.session, true);
    } catch (_) {}
  };
  window.addEventListener('focus', recheckSession);
  document.addEventListener('visibilitychange', recheckSession);
})();
