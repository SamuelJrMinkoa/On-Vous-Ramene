(() => {
  const form = document.getElementById("driver-login");
  const status = document.getElementById("driver-status");
  const logout = document.getElementById("driver-signout");
  const replacePhoto = document.getElementById("driver-replace-photo");
  const cfg = window.OVR_SUPABASE_CONFIG;
  if (!cfg?.url || !cfg?.anonKey || !window.supabase) {
    status.textContent = "Le service de connexion est momentanément indisponible.";
    return;
  }
  const client = window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: { storageKey: "ovr-driver-" + new URL(cfg.url).hostname + "-auth", detectSessionInUrl: false }
  });
  async function render(session) {
    form.hidden = Boolean(session);
    logout.hidden = !session;
    if (replacePhoto) replacePhoto.hidden = true;
    if (!session) { status.textContent = ""; return; }
    const { data, error } = await client.rpc("ovr_driver_profile_self");
    if (error) {
      status.textContent = "L’accès chauffeur ne peut pas être vérifié pour le moment.";
      return;
    }
    if (data?.state === "pending" && data?.photo_status === "rejected") {
      status.textContent = "Photo refusée : " + (data.photo_reason || "Veuillez envoyer une autre photo.");
      if (replacePhoto) replacePhoto.hidden = false;
      return;
    }
    status.textContent = data?.state === "active" ? "Votre espace chauffeur est ouvert."
      : data?.state === "pending" ? "Votre photo est en attente de validation par OVR."
      : "Ce compte ne dispose pas d’un accès chauffeur actif.";
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "Connexion…";
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: form.elements.email.value.trim(),
        password: form.elements.password.value
      });
      if (error || !data.session) { status.textContent = "Connexion impossible. Vérifiez vos identifiants."; return; }
      await render(data.session);
    } catch {
      status.textContent = "Le service de connexion est momentanément indisponible.";
    } finally { form.elements.password.value = ""; button.disabled = false; }
  });
  logout.addEventListener("click", async () => {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) { status.textContent = "Déconnexion impossible. Réessayez."; return; }
    await render(null);
  });
  client.auth.getSession().then(({ data }) => render(data.session)).catch(() => {
    status.textContent = "Le service de connexion est momentanément indisponible.";
  });
})();