(function () {
  const config = window.OVR_SUPABASE_CONFIG || {};
  if (!window.supabase || !config.url || !config.anonKey) {
    window.ovrSupabase = null;
    window.ovrSupabaseSetupError = !window.supabase ? "La bibliothèque Supabase n’a pas pu être chargée. Vérifiez votre connexion." : "Supabase n’est pas encore configuré. Suivez le guide SUPABASE-SETUP.md.";
    return;
  }
  window.ovrSupabase = window.supabase.createClient(config.url, config.anonKey, {
    auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
  });
})();
