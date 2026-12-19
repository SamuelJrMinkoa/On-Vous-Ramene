(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("portal-notice");
  const authPanel = document.getElementById("auth-panel");
  const signupInvite = document.getElementById("professional-signup-invite");
  const workspace = document.getElementById("professional-workspace");
  if (!notice) return;
  const clearAuthFlowState = () => {
    for (const key of ["ovr-auth-type", "ovr-auth-source", "ovr-oauth-flow", "ovr-oauth-consent", "ovr-password-recovery-space", "ovr-customer-oauth-details"]) sessionStorage.removeItem(key);
    const authStorageKey = client?.auth?.storageKey;
    if (authStorageKey && authStorageKey.includes("auth-token")) localStorage.removeItem(authStorageKey);
  };
  let currentUser = null;
  let currentBusiness = null;
  let businessChannel = null;
  let businessChannelUser = null;
  let passwordRecoveryMode = false;
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function message(text, error) { notice.textContent = text; notice.classList.toggle("is-error", !!error); notice.classList.toggle("is-success", !error); }
  function friendlyLoginError(error) {
    return "Connexion impossible. Vérifiez vos identifiants et réessayez. Si vous n’avez pas encore de compte professionnel, vous pouvez en créer un.";
  }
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
    const workspaceNav = document.getElementById("ovrclub-dashboard-nav");
    if (workspaceNav) workspaceNav.hidden = false;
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
    if (!currentUser) {
      workspace.hidden = true; authPanel.hidden = false;
      const params = new URLSearchParams(location.search);
      const updated = params.get("password-updated") === "1";
      if (params.get("signup") === "confirmation") {
        const resendButton = document.getElementById("professional-login-resend-confirmation");
        if (resendButton) resendButton.hidden = false;
        const pendingEmail = sessionStorage.getItem("ovr-professional-pending-email");
        const emailField = document.querySelector('#login-form input[name="email"]');
        if (pendingEmail && emailField && !emailField.value) emailField.value = pendingEmail;
        message(params.get("delivery") === "requested"
          ? "La demande de création a été acceptée. Supabase a accepté la demande d’envoi du lien, sans pouvoir confirmer sa livraison. Vérifiez la boîte de réception et les courriers indésirables."
          : "La demande de création a été acceptée, mais l’envoi du lien n’a pas pu être confirmé. Vérifiez les spams, puis demandez un nouvel envoi ci-dessous.", params.get("delivery") !== "requested");
      } else if (params.get("email-confirmed") === "1") {
        message("Adresse e-mail confirmée. Connectez-vous pour ouvrir OVR Club.", false);
      } else {
        message(updated ? "Votre mot de passe a été mis à jour. Vous pouvez vous connecter." : (window.ovrSupabaseSetupError || "Connectez-vous ou créez votre compte OVR Club."), !!window.ovrSupabaseSetupError && !updated);
      }
      return;
    }
    if (!currentUser.email_confirmed_at) {
      workspace.hidden = true; authPanel.hidden = false;
      message("Votre adresse e-mail doit être confirmée avant l’accès à OVR Club. Consultez le lien reçu et vos courriers indésirables.", true);
      return;
    }
    let { data: accountRole, error: roleError } = await client.from("user_roles").select("role").eq("user_id", currentUser.id).maybeSingle();
    const pendingProfessionalOAuth = sessionStorage.getItem("ovr-auth-type") === "professional" && sessionStorage.getItem("ovr-oauth-flow") === "professional";
    if (!roleError && !accountRole && currentUser.user_metadata?.account_type === "customer") { location.replace("espace-personnel.html"); return; }
    if (!roleError && pendingProfessionalOAuth) {
      if (accountRole?.role === "customer") { location.replace("espace-personnel.html"); return; }
      if (accountRole?.role === "admin") { location.replace("administration.html"); return; }
      if (!accountRole || accountRole.role === "professional") {
        if (accountRole?.role === "professional") {
          const { data: existingBusiness, error: existingBusinessError } = await client.from("businesses").select("id").eq("owner_id", currentUser.id).maybeSingle();
          if (existingBusinessError) { message(existingBusinessError.message, true); return; }
          if (existingBusiness) { sessionStorage.removeItem("ovr-oauth-flow"); }
          else { location.replace("creation-compte-professionnel.html?oauth=1"); return; }
        } else { location.replace("creation-compte-professionnel.html?oauth=1"); return; }
      }
    }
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
    if (!roleError && accountRole?.role === "professional") {
      const { data: business, error: businessError } = await client.from("businesses").select("id").eq("owner_id", currentUser.id).maybeSingle();
      if (businessError) { message("Nous n’avons pas pu charger le profil de votre entreprise. Réessayez.", true); return; }
      if (!business) {
        const metadata = currentUser.user_metadata || {};
        if (metadata.account_type === "professional" && metadata.terms_accepted === true && metadata.privacy_accepted === true && metadata.business_name && metadata.siret && metadata.address) {
          const { error: completionError } = await client.rpc("complete_ovr_registration", {
            account_type: "professional",
            account_data: { business_name: metadata.business_name, first_name: metadata.first_name || "", last_name: metadata.last_name || "", phone: metadata.phone || "", business_phone: metadata.phone || "", address: metadata.address, siret: metadata.siret, terms_accepted: true, privacy_accepted: true },
          });
          if (completionError) { authPanel.hidden = false; workspace.hidden = true; message("Votre adresse est confirmée, mais la création du profil entreprise n’a pas abouti. Contactez OVR pour finaliser l’accès.", true); return; }
        } else if (metadata.account_type === "professional") {
          location.replace("creation-compte-professionnel.html?oauth=1"); return;
        }
      }
    }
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
    if (event === "PASSWORD_RECOVERY") { passwordRecoveryMode = true; sessionStorage.setItem("ovr-password-recovery-space", "professional"); location.replace("reinitialiser-mot-de-passe.html"); }
    else if (event === "SIGNED_OUT") { clearAuthFlowState(); workspace.hidden = true; authPanel.hidden = false; currentUser = null; currentBusiness = null; }
    else if (event !== "INITIAL_SESSION") setTimeout(() => renderSession(session), 0);
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    workspace.hidden = true;
    authPanel.hidden = false;
    client.auth.getSession().then(({ data, error }) => {
      if (error || !data.session) {
        clearAuthFlowState();
        location.replace(new URL("espace-professionnel.html", location.href).href);
        return;
      }
      renderSession(data.session);
    }).catch(() => {
      clearAuthFlowState();
      location.replace(new URL("espace-professionnel.html", location.href).href);
    });
  });
  document.getElementById("professional-google-login")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    sessionStorage.setItem("ovr-auth-type", "professional");
    sessionStorage.setItem("ovr-oauth-flow", "professional");
    sessionStorage.setItem("ovr-oauth-consent", "yes");
    message("Redirection sécurisée vers Google…", false);
    try {
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: new URL("/espace-professionnel.html", location.origin).href },
      });
      if (error) {
        sessionStorage.removeItem("ovr-auth-type");
        sessionStorage.removeItem("ovr-oauth-flow");
        sessionStorage.removeItem("ovr-oauth-consent");
        message("La connexion Google n’a pas pu démarrer. Réessayez ou contactez OVR si le problème persiste.", true);
        button.disabled = false;
      }
    } catch (_) {
      sessionStorage.removeItem("ovr-auth-type");
      sessionStorage.removeItem("ovr-oauth-flow");
      sessionStorage.removeItem("ovr-oauth-consent");
      message("La connexion Google n’a pas pu démarrer. Vérifiez votre connexion Internet et réessayez.", true);
      button.disabled = false;
    }
  });
  document.getElementById("login-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const form = event.currentTarget; const data = formObject(form); message("Connexion…", false);
    sessionStorage.setItem("ovr-auth-type", "professional");
    sessionStorage.setItem("ovr-oauth-flow", "professional");
    const submit = form.querySelector('[type="submit"]'); if (submit) submit.disabled = true;
    try {
      const { error } = await client.auth.signInWithPassword({ email: data.email, password: data.password });
      if (error) {
        sessionStorage.removeItem("ovr-auth-type");
        sessionStorage.removeItem("ovr-oauth-flow");
        message(friendlyLoginError(error), true);
        if (signupInvite) signupInvite.hidden = false;
      }
    } catch (_) {
      sessionStorage.removeItem("ovr-auth-type");
      sessionStorage.removeItem("ovr-oauth-flow");
      message("La connexion n’a pas pu aboutir. Vérifiez votre connexion Internet et réessayez.", true);
    } finally { if (submit) submit.disabled = false; }
  });
  const resendConfirmation = document.getElementById("professional-login-resend-confirmation");
  if (resendConfirmation) resendConfirmation.addEventListener("click", async () => {
    const login = document.getElementById("login-form");
    const email = String(login.elements.email.value || "").trim();
    if (!email || !login.elements.email.checkValidity()) { login.elements.email.reportValidity(); message("Saisissez une adresse e-mail valide pour demander un nouveau lien.", true); return; }
    resendConfirmation.disabled = true;
    message("Vérification de la demande…", false);
    try {
      const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: new URL("/espace-professionnel.html", location.origin).href } });
      message(error ? "Supabase n’a pas accepté le renvoi. Réessayez plus tard ou contactez OVR." : "Supabase a accepté la demande de renvoi. Cela ne confirme pas la livraison. Vérifiez aussi les courriers indésirables.", !!error);
    } catch (_) { message("La demande n’a pas pu être traitée. Réessayez plus tard ou contactez OVR.", true); }
    finally { resendConfirmation.disabled = false; }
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
  document.getElementById("sign-out").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (data.session) throw new Error("La session est toujours active. Réessayez.");
      clearAuthFlowState();
      location.replace(new URL("espace-professionnel.html", location.href).href);
    } catch (error) {
      message(error.message || "La déconnexion a échoué.", true);
      button.disabled = false;
    }
  });
})();
