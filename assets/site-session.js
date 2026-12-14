(() => {
  const cta = [...document.querySelectorAll('.site-header .header-cta')].find((item) => item.href.includes('estimateur-course') || item.textContent.trim().startsWith('Estimer ma course'));
  const client = window.ovrSupabase;
  if (!cta || !client) return;
  const base = location.pathname.replace(/[^/]*$/, '');
  const mySpace = `${base}espace-personnel.html`;
  const profile = `${mySpace}#view=profile`;
  const originalCta = cta.cloneNode(true);
  const clearAuthFlowState = () => {
    for (const key of ['ovr-auth-type', 'ovr-auth-source', 'ovr-oauth-flow', 'ovr-oauth-consent', 'ovr-password-recovery-space', 'ovr-customer-oauth-details']) sessionStorage.removeItem(key);
    const authStorageKey = client?.auth?.storageKey;
    if (authStorageKey && authStorageKey.includes('auth-token')) localStorage.removeItem(authStorageKey);
  };
  let currentWrap = null;
  let mountedUserId = null;
  const initials = (name) => String(name || '').trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || 'OVR';
  const mount = async (session) => {
    if (!session?.user) return;
    if (mountedUserId === session.user.id && currentWrap?.isConnected) return;
    const [{ data: role }, { data: userProfile }] = await Promise.all([
      client.from('user_roles').select('role').eq('user_id', session.user.id).maybeSingle(),
      client.from('profiles').select('first_name,last_name,avatar_path').eq('id', session.user.id).maybeSingle(),
    ]);
    if (role?.role !== 'customer') return;
    const button = document.createElement('button');
    button.className = 'ovr-account-trigger';
    button.type = 'button';
    button.setAttribute('aria-label', 'Ouvrir le menu de mon compte');
    button.setAttribute('aria-expanded', 'false');
    const name = [userProfile?.first_name, userProfile?.last_name].filter(Boolean).join(' ');
    button.textContent = initials(name);
    if (userProfile?.avatar_path) {
      const { data } = await client.storage.from('my-ovr-avatars').createSignedUrl(userProfile.avatar_path, 3600);
      if (data?.signedUrl) { button.textContent = ''; button.style.backgroundImage = `url(${JSON.stringify(data.signedUrl).slice(1,-1)})`; }
    }
    const menu = document.createElement('div');
    menu.className = 'ovr-account-menu'; menu.hidden = true;
    const addLink = (label, href) => { const a = document.createElement('a'); a.href = href; a.textContent = label; menu.append(a); };
    addLink('Mon espace My OVR', mySpace);
    addLink('Mon profil', profile);
    const logout = document.createElement('button'); logout.type = 'button'; logout.textContent = 'Déconnexion';
    logout.addEventListener('click', async () => {
      logout.disabled = true;
      try {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) throw error;
        const { data, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        if (data.session) throw new Error('La session est toujours active.');
        clearAuthFlowState();
        location.reload();
      } catch (_) {
        logout.disabled = false;
        logout.textContent = 'Échec : réessayez';
      }
    });
    menu.append(logout);
    const wrap = document.createElement('div'); wrap.className = 'ovr-account-wrap'; wrap.append(button, menu);
    (currentWrap?.isConnected ? currentWrap : cta).replaceWith(wrap);
    currentWrap = wrap;
    mountedUserId = session.user.id;
    button.addEventListener('click', () => { menu.hidden = !menu.hidden; button.setAttribute('aria-expanded', String(!menu.hidden)); });
    document.addEventListener('click', (event) => { if (!wrap.contains(event.target)) { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); } });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); } });
  };
  client.auth.getSession().then(({ data }) => mount(data.session)).catch(() => {});
  client.auth.onAuthStateChange((_event, session) => {
    if (session) setTimeout(() => mount(session), 0);
    else if (currentWrap?.isConnected) { currentWrap.replaceWith(originalCta); currentWrap = null; mountedUserId = null; }
  });
})();
