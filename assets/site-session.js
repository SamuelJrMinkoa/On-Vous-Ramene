(() => {
  const cta = [...document.querySelectorAll('.site-header .header-cta')]
    .find((item) => item.href.includes('espace-personnel.html') || item.href.endsWith('/espace-personnel'));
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
    // OVR Club uses its own Supabase storage slot on every professional route.
    // The session seen by a public page is consequently myOVR. The exclusions
    // below protect browsers that still hold a legacy, shared professional token.
    if (['professional', 'admin'].includes(String(metadata.account_type || '').toLowerCase())) {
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
    fallback.textContent = initials(metadata.first_name, metadata.last_name);
    link.append(fallback);
    if (currentNode?.isConnected) currentNode.replaceWith(link);
    currentNode = link;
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
      link.append(photo);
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
