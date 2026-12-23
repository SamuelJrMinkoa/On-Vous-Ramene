(function () {
  const config = window.OVR_SUPABASE_CONFIG || {};
  if (!window.supabase || !config.url || !config.anonKey) {
    window.ovrSupabase = null;
    window.ovrSupabaseSetupError = !window.supabase ? "La bibliothèque Supabase n’a pas pu être chargée. Vérifiez votre connexion." : "Supabase n’est pas encore configuré. Suivez le guide SUPABASE-SETUP.md.";
    return;
  }
  // Keep OVR Club authentication in its own browser storage slot so a
  // professional login never replaces an active myOVR customer session.
  // Netlify clean URLs keep the extensionless pathname (for example,
  // /espace-professionnel) even though they serve the .html file. Normalize
  // both forms before selecting the isolated OVR Club session store.
  const pageName = location.pathname.split("/").pop().toLowerCase().replace(/\.html$/, "");
  const isProfessionalAuthPage = [
    "espace-professionnel",
    "espace-club",
    "creation-compte-professionnel",
    "mot-de-passe-oublie-professionnel",
  ].includes(pageName) || (
    pageName === "reinitialiser-mot-de-passe"
    && new URLSearchParams(location.search).get("space") === "professional"
  );
  const isAdminAuthPage = ["administration", "admin"].includes(pageName)
    || (pageName === "reinitialiser-mot-de-passe" && new URLSearchParams(location.search).get("space") === "admin");
  const isDriverRecoveryPage = pageName === "mot-de-passe-oublie-chauffeur" || (
    pageName === "reinitialiser-mot-de-passe" && new URLSearchParams(location.search).get("space") === "driver"
  );
  const projectRef = new URL(config.url).hostname.split(".")[0];
  const professionalStorageKey = `ovr-professional-${projectRef}-auth-token`;
  const adminStorageKey = `ovr-admin-${projectRef}-auth-token`;
  if (isProfessionalAuthPage) {
    // Preserve an existing OVR Club login created before sessions were split.
    // Move only a clearly marked professional session, never a myOVR session.
    try {
      const standardStorageKey = `sb-${projectRef}-auth-token`;
      if (!localStorage.getItem(professionalStorageKey)) {
        const savedSession = JSON.parse(localStorage.getItem(standardStorageKey) || "null");
        if (savedSession?.user?.user_metadata?.account_type === "professional") {
          localStorage.setItem(professionalStorageKey, JSON.stringify(savedSession));
          localStorage.removeItem(standardStorageKey);
        }
      }
    } catch (_) {
      // Private browsing or storage restrictions should still allow sign-in.
    }
  }
  window.ovrSupabase = window.supabase.createClient(config.url, config.anonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      ...(isProfessionalAuthPage ? { storageKey: professionalStorageKey } : {}),
      ...(isAdminAuthPage ? { storageKey: adminStorageKey } : {}),
      ...(isDriverRecoveryPage ? { storageKey: "ovr-driver-" + new URL(config.url).hostname + "-auth" } : {}),
    },
  });
})();
