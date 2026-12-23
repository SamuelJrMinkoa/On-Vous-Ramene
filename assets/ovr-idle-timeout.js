(() => {
  const client = window.ovrSupabase;
  if (!client?.auth) return;

  const IDLE_LIMIT_MS = 15 * 60 * 1000;
  const WRITE_THROTTLE_MS = 1000;
  const keyFor = (userId) => `ovr-myovr-last-activity:${userId}`;
  let activeUserId = null;
  let activeKey = null;
  let timer = null;
  let lastWrite = 0;
  let lastInteraction = 0;
  let pendingWrite = null;
  let signingOut = false;

  const customerContext = () => /(?:^|\/)espace-personnel(?:\.html)?\/?$/i.test(location.pathname)
    || document.body?.dataset.accountType === 'customer';

  const clearTracking = (removeSavedActivity = false) => {
    if (timer) window.clearInterval(timer);
    timer = null;
    if (pendingWrite) window.clearTimeout(pendingWrite);
    pendingWrite = null;
    lastInteraction = 0;
    if (removeSavedActivity && activeKey) {
      try { localStorage.removeItem(activeKey); } catch (_) {}
    }
    activeUserId = null;
    activeKey = null;
    lastWrite = 0;
    signingOut = false;
  };

  const expireIfIdle = async () => {
    if (!activeUserId || signingOut) return;
    const stored = Math.max(lastInteraction, Number(localStorage.getItem(activeKey) || 0));
    if (stored && Date.now() - stored >= IDLE_LIMIT_MS) {
      signingOut = true;
      try {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) throw error;
      } catch (_) {
        signingOut = false;
      }
    }
  };

  const persistActivity = () => {
    pendingWrite = null;
    if (!activeKey || !lastInteraction) return;
    const newest = Math.max(lastInteraction, Number(localStorage.getItem(activeKey) || 0));
    localStorage.setItem(activeKey, String(newest));
    lastWrite = Date.now();
  };

  const noteActivity = (event) => {
    if (!activeUserId || signingOut || event?.isTrusted === false) return;
    const now = Date.now();
    const stored = Math.max(lastInteraction, Number(localStorage.getItem(activeKey) || 0));
    if (stored && now - stored >= IDLE_LIMIT_MS) {
      expireIfIdle();
      return;
    }
    lastInteraction = now;
    if (pendingWrite) return;
    const wait = WRITE_THROTTLE_MS - (now - lastWrite);
    if (wait > 0) pendingWrite = window.setTimeout(persistActivity, wait);
    else persistActivity();
  };

  const enableForSession = async (session, freshSignIn = false) => {
    const user = session?.user;
    if (!user) { clearTracking(); return; }
    const metadata = user.user_metadata || {};
    const accountType = String(metadata.account_type || '').toLowerCase();
    if (['professional', 'admin'].includes(accountType)) { clearTracking(); return; }
    let isCustomer = customerContext() || accountType === 'customer';
    if (!isCustomer) {
      try {
        const { data, error } = await client.from('user_roles').select('role').eq('user_id', user.id).maybeSingle();
        if (!error) isCustomer = data?.role === 'customer';
      } catch (_) {}
    }
    if (!isCustomer) { clearTracking(); return; }
    if (activeUserId === user.id && timer) { await expireIfIdle(); return; }

    clearTracking();
    activeUserId = user.id;
    activeKey = keyFor(user.id);
    if (freshSignIn) {
      const now = Date.now();
      localStorage.setItem(activeKey, String(now));
      lastWrite = now;
      timer = window.setInterval(expireIfIdle, 15000);
      return;
    }
    const previousActivity = Number(localStorage.getItem(activeKey) || 0);
    if (!previousActivity) {
      localStorage.setItem(activeKey, String(Date.now()));
      lastWrite = Date.now();
    } else {
      lastWrite = previousActivity;
      if (Date.now() - previousActivity >= IDLE_LIMIT_MS) {
        timer = window.setInterval(expireIfIdle, 15000);
        await expireIfIdle();
        return;
      }
    }
    timer = window.setInterval(expireIfIdle, 15000);
  };

  const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel', 'input'];
  activityEvents.forEach((name) => window.addEventListener(name, noteActivity, { passive: true, capture: true }));
  window.addEventListener('focus', expireIfIdle);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) expireIfIdle(); });
  window.addEventListener('storage', (event) => {
    if (event.key === activeKey) {
      lastWrite = Number(event.newValue || 0);
      expireIfIdle();
    }
  });

  client.auth.getSession().then(({ data, error }) => { if (!error) enableForSession(data?.session); }).catch(() => {});
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || !session) clearTracking(true);
    else window.setTimeout(() => enableForSession(session, event === 'SIGNED_IN'), 0);
  });
})();
