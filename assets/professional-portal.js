(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("portal-notice");
  const authPanel = document.getElementById("auth-panel");
  const workspace = document.getElementById("professional-workspace");
  if (!notice) return;
  let currentUser = null;
  let currentBusiness = null;
  let businessChannel = null;
  let businessChannelUser = null;
  let passwordRecoveryMode = false;
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function message(text, error) { notice.textContent = text; notice.classList.toggle("is-error", !!error); notice.classList.toggle("is-success", !error); }
  function formObject(form) { return Object.fromEntries(new FormData(form).entries()); }
  function setFormValues(form, values) { Object.keys(values).forEach((key) => { const field = form.elements.namedItem(key); if (field) field.value = values[key] || ""; }); }
  function statusName(value) { return ({ pending: "En attente de validation", approved: "Compte validé", rejected: "Compte refusé", suspended: "Compte suspendu" })[value] || value; }
  function statusClass(value) { return "status-" + value; }

  async function loadDashboard() {
    const [{ data: profile, error: profileError }, { data: business, error: businessError }] = await Promise.all([
      client.from("profiles").select("id,email,first_name,last_name,phone").eq("id", currentUser.id).single(),
      client.from("businesses").select("id,owner_id,name,legal_name,phone,address,siret,status,created_at").eq("owner_id", currentUser.id).maybeSingle(),
    ]);
    if (profileError) throw profileError;
    if (businessError) throw businessError;
    currentBusiness = business;
    if (currentUser && businessChannelUser !== currentUser.id) {
      if (businessChannel) client.removeChannel(businessChannel);
      businessChannelUser = currentUser.id;
      businessChannel = client.channel("ovr-business-status-" + currentUser.id).on("postgres_changes", { event: "UPDATE", schema: "public", table: "businesses", filter: "owner_id=eq." + currentUser.id }, () => loadDashboard().catch((error) => message(error.message, true))).subscribe();
    }
    setFormValues(document.getElementById("profile-form"), profile);
    setFormValues(document.getElementById("business-form"), business || {});
    document.getElementById("welcome-title").textContent = "Bienvenue" + (profile.first_name ? ", " + profile.first_name : "");
    const badge = document.getElementById("business-status");
    badge.textContent = business ? statusName(business.status) : "Entreprise à renseigner";
    badge.className = "status-badge " + (business ? statusClass(business.status) : "status-pending");
    const locked = !business || business.status !== "approved";
    document.getElementById("approval-lock").hidden = !locked;
    document.getElementById("event-request-fields").disabled = locked;
    document.querySelector('#event-request-form button[type="submit"]').disabled = locked;
    const { data: requests, error } = await client.from("event_requests").select("id,request_type,event_name,event_date,status,created_at").order("created_at", { ascending: false });
    if (error) throw error;
    const body = document.getElementById("own-requests");
    body.innerHTML = requests.length ? requests.map((row) => `<tr><td>${txt(row.event_name)}</td><td>${row.request_type === "prebooking" ? "Pré-réservation" : "Événement"}</td><td>${new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR")}</td><td>${txt(({ submitted: "Transmise à OVR", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" })[row.status] || row.status)}</td></tr>`).join("") : '<tr><td colspan="4">Aucune demande envoyée.</td></tr>';
    authPanel.hidden = true;
    workspace.hidden = false;
    message(locked ? "Votre espace est ouvert. Les demandes se débloqueront après validation de votre entreprise." : "Votre entreprise est validée. Vous pouvez transmettre vos demandes événementielles.", false);
  }

  async function renderSession(session) {
    if (passwordRecoveryMode) return;
    currentUser = session && session.user;
    if (!currentUser) { workspace.hidden = true; authPanel.hidden = false; message(window.ovrSupabaseSetupError || "Connectez-vous ou créez votre compte entreprise.", !!window.ovrSupabaseSetupError); return; }
    let { data: accountRole, error: roleError } = await client.from("user_roles").select("role").eq("user_id", currentUser.id).maybeSingle();
    if (!roleError && !accountRole) {
      const metadata = currentUser.user_metadata || {};
      if (metadata.account_type === "professional" && metadata.terms_accepted === true && metadata.privacy_accepted === true) {
        const { error: completionError } = await client.rpc("complete_ovr_registration", {
          account_type: "professional",
          account_data: {
            business_name: metadata.business_name || "",
            legal_name: metadata.legal_name || "",
            first_name: metadata.first_name || "",
            last_name: metadata.last_name || "",
            phone: metadata.phone || "",
            business_phone: metadata.business_phone || metadata.phone || "",
            address: metadata.address || "",
            siret: metadata.siret || "",
            terms_accepted: true,
            privacy_accepted: true,
          },
        });
        if (completionError) { workspace.hidden = true; authPanel.hidden = true; message(completionError.message, true); return; }
        ({ data: accountRole, error: roleError } = await client.from("user_roles").select("role").eq("user_id", currentUser.id).maybeSingle());
      }
    }
    if (!roleError && accountRole?.role === "customer") { location.replace("espace-personnel.html"); return; }
    if (!roleError && accountRole?.role === "admin") { location.replace("administration.html"); return; }
    if (roleError || !accountRole || !["professional", "admin"].includes(accountRole.role)) { workspace.hidden = true; authPanel.hidden = true; message(roleError ? roleError.message : "Ce compte n’est pas encore finalisé pour l’espace professionnel.", true); return; }
    const { data: profileStatus, error: statusError } = await client.from("profiles").select("account_status").eq("id", currentUser.id).single();
    if (statusError) { workspace.hidden = true; authPanel.hidden = true; message(statusError.message, true); return; }
    if (profileStatus.account_status === "suspended") { workspace.hidden = true; authPanel.hidden = true; message("Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.", true); return; }
    try { await loadDashboard(); }
    catch (error) { workspace.hidden = true; message(error.message || "Impossible de charger votre espace. Vérifiez le schéma Supabase.", true); }
  }

  if (!client) { authPanel.hidden = false; document.getElementById("professional-workspace").hidden = true; message(window.ovrSupabaseSetupError, true); return; }
  client.auth.getSession().then(({ data, error }) => error ? message(error.message, true) : renderSession(data.session));
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") { passwordRecoveryMode = true; workspace.hidden = true; authPanel.hidden = false; document.getElementById("password-update-form").hidden = false; document.getElementById("login-form").hidden = true; document.getElementById("signup-form").hidden = true; }
    else if (event !== "INITIAL_SESSION") setTimeout(() => renderSession(session), 0);
  });
  document.getElementById("login-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const data = formObject(event.currentTarget); message("Connexion…", false);
    const { error } = await client.auth.signInWithPassword({ email: data.email, password: data.password });
    if (error) message(error.message, true);
  });
  document.getElementById("signup-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const data = formObject(event.currentTarget); message("Création du compte et envoi de l’e-mail de confirmation…", false);
    const { data: result, error } = await client.auth.signUp({ email: data.email, password: data.password, options: { emailRedirectTo: new URL("espace-professionnel.html", location.href).href, data: { business_name: data.business_name, first_name: data.first_name, last_name: data.last_name, phone: data.phone } } });
    if (error) return message(error.message, true);
    if (!result.session) message("Compte créé. Consultez votre boîte e-mail et confirmez votre adresse avant de vous connecter.", false);
    else await renderSession(result.session);
  });
  document.getElementById("google-login").addEventListener("click", async () => {
    const { error } = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: new URL("espace-professionnel.html", location.href).href } });
    if (error) message(error.message, true);
  });
  document.getElementById("reset-password").addEventListener("click", async () => {
    const email = document.querySelector('#login-form input[name="email"]').value.trim();
    if (!email) return message("Saisissez d’abord votre adresse e-mail dans le formulaire de connexion.", true);
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: new URL("espace-professionnel.html", location.href).href });
    message(error ? error.message : "Si cette adresse est associée à un compte, un e-mail de réinitialisation vient d’être envoyé.", !!error);
  });
  document.getElementById("password-update-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const password = new FormData(event.currentTarget).get("password");
    const { error } = await client.auth.updateUser({ password });
    if (error) return message(error.message, true);
    passwordRecoveryMode = false; event.currentTarget.reset(); event.currentTarget.hidden = true; document.getElementById("login-form").hidden = false; document.getElementById("signup-form").hidden = false;
    message("Votre mot de passe a été mis à jour. Vous pouvez accéder à votre espace.", false); await renderSession((await client.auth.getSession()).data.session);
  });
  document.getElementById("profile-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const data = formObject(event.currentTarget); const { error } = await client.from("profiles").update({ first_name: data.first_name, last_name: data.last_name, phone: data.phone }).eq("id", currentUser.id);
    if (error) return message(error.message, true); message("Vos coordonnées ont été enregistrées.", false); await loadDashboard();
  });
  document.getElementById("business-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const data = formObject(event.currentTarget); message("Enregistrement de l’entreprise…", false);
    const result = await client.rpc("upsert_ovr_business_profile", { business_name: data.name, business_legal_name: data.legal_name || "", business_phone: data.phone || "", business_address: data.address || "", business_siret: data.siret || "" });
    if (result.error) return message(result.error.message, true); message("Informations enregistrées. Le compte est en attente de validation OVR.", false); await loadDashboard();
  });
  document.getElementById("event-request-form").addEventListener("submit", async (event) => {
    event.preventDefault(); if (!currentBusiness || currentBusiness.status !== "approved") return message("La transmission des demandes est disponible après validation de votre compte.", true);
    const data = formObject(event.currentTarget);
    const row = { business_id: currentBusiness.id, created_by: currentUser.id, request_type: data.request_type, event_name: data.event_name, event_type: data.event_type, event_date: data.event_date, start_time: data.start_time, end_time: data.end_time || null, venue: data.venue, participant_count: Number(data.participant_count), potential_clients: Number(data.potential_clients), potential_drivers: Number(data.potential_drivers), additional_info: data.additional_info || "", contact_name: data.contact_name, contact_email: data.contact_email, contact_phone: data.contact_phone || "" };
    const { error } = await client.from("event_requests").insert(row);
    if (error) return message(error.message, true);
    event.currentTarget.reset(); message(data.request_type === "prebooking" ? "Votre pré-réservation a été transmise à OVR pour étude. Elle n’est pas une réservation confirmée." : "Votre demande événementielle a été transmise à OVR.", false); await loadDashboard();
  });
  document.getElementById("sign-out").addEventListener("click", async () => { const { error } = await client.auth.signOut(); if (error) message(error.message, true); });
})();
