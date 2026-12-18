(() => {
  const cta = [...document.querySelectorAll('.site-header .header-cta')]
    .find((item) => item.href.includes('espace-personnel.html'));
  const client = window.ovrSupabase;
  if (!cta || !client?.auth) return;

  const mySpace = new URL('espace-personnel.html', location.href).href;
  const originalCta = cta.cloneNode(true);
  let currentNode = cta;
  let mountedUserId = null;
  let renderGeneration = 0;

  const initials = (first, last) => [first, last]
    .map((part) => String(part || '').trim().charAt(0))
    .filter(Boolean)
    .join('')
    .toLocaleUpperCase('fr-FR') || 'OVR';

  const restoreCta = () => {
    renderGeneration += 1;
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

    // Customer metadata is already part of the authenticated Supabase
    // session. Show the account control immediately instead of making it wait
    // for a profiles/user_roles request. Profile fields and the private avatar
    // URL are hydrated after the control is visible.
    if (metadata.account_type === 'customer') {
      const link = document.createElement('a');
      link.className = 'ovr-account-trigger';
      link.href = mySpace;
      link.setAttribute('aria-label', 'Ouvrir mon espace myOVR');
      link.title = 'Mon espace myOVR';
      const fallback = document.createElement('span');
      fallback.className = 'ovr-account-initials';
      fallback.textContent = initials(metadata.first_name, metadata.last_name);
      link.append(fallback);
      if (currentNode?.isConnected) currentNode.replaceWith(link);
      currentNode = link;
      mountedUserId = user.id;

      Promise.resolve(client.from('profiles').select('first_name,last_name,avatar_path').eq('id', user.id).maybeSingle())
        .then(async ({ data: profile, error }) => {
          if (error || !profile || generation !== renderGeneration) return;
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
          link.append(photo);
        })
        .catch(() => {});
      return;
    }

    let profile = null;
    let role = null;
    try {
      const results = await Promise.all([
        client.from('user_roles').select('role').eq('user_id', user.id).maybeSingle(),
        client.from('profiles').select('first_name,last_name,avatar_path').eq('id', user.id).maybeSingle(),
      ]);
      role = results[0]?.error ? null : results[0]?.data?.role || null;
      profile = results[1]?.error ? null : results[1]?.data || null;
    } catch (_) {
      // If the profile cannot be loaded, still show the signed-in customer with initials.
    }

    if (generation !== renderGeneration) return;
    // An explicit database role remains authoritative. Auth metadata is a
    // fallback for older customer accounts when their self-role row is not
    // available to the public-page session check.
    const isCustomer = role === 'customer'
      || (role == null && metadata.account_type === 'customer')
      || (role == null && !metadata.account_type && Boolean(profile));
    if (!isCustomer) {
      restoreCta();
      return;
    }

    const link = document.createElement('a');
    link.className = 'ovr-account-trigger';
    link.href = mySpace;
    link.setAttribute('aria-label', 'Ouvrir mon espace myOVR');
    link.title = 'Mon espace myOVR';

    const fallback = document.createElement('span');
    fallback.className = 'ovr-account-initials';
    fallback.textContent = initials(profile?.first_name || metadata.first_name, profile?.last_name || metadata.last_name);
    link.append(fallback);

    if (profile?.avatar_path) {
      try {
        const { data } = await client.storage.from('my-ovr-avatars').createSignedUrl(profile.avatar_path, 86400);
        if (generation !== renderGeneration) return;
        if (data?.signedUrl) {
          const photo = document.createElement('img');
          photo.src = data.signedUrl;
          photo.alt = '';
          photo.setAttribute('aria-hidden', 'true');
          photo.addEventListener('load', () => { fallback.hidden = true; }, { once: true });
          photo.addEventListener('error', () => { photo.remove(); fallback.hidden = false; }, { once: true });
          link.append(photo);
        }
      } catch (_) {
        // Keep initials visible if a signed avatar URL cannot be obtained.
      }
    }

    if (generation !== renderGeneration) return;
    if (currentNode?.isConnected) currentNode.replaceWith(link);
    currentNode = link;
    mountedUserId = user.id;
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
