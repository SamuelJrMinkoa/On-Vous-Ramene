(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("portal-notice");
  const authPanel = document.getElementById("auth-panel");
  const signupInvite = document.getElementById("professional-signup-invite");
  const loginForm = document.getElementById("login-form");
  if (loginForm) loginForm.noValidate = true;
  const workspace = document.getElementById("professional-workspace");
  const workspaceNotice = document.getElementById("club-notice");
  const authFeedback = window.ovrAuthFeedback;
  if (!notice) return;
  const clearAuthFlowState = () => {
    for (const key of ["ovr-auth-type", "ovr-auth-source", "ovr-oauth-flow", "ovr-oauth-consent", "ovr-password-recovery-space", "ovr-customer-oauth-details"]) sessionStorage.removeItem(key);
    const authStorageKey = client?.auth?.storageKey;
    if (authStorageKey && authStorageKey.includes("auth-token")) localStorage.removeItem(authStorageKey);
  };
  let currentUser = null;
  let currentBusiness = null;
  let emailMfaPendingSession = "";
  let businessChannel = null;
  let businessChannelUser = null;
  let passwordRecoveryMode = false;
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function message(text, error) { if (/supabase|postgrest|postgres|schema cache|row-level security|jwt|permission denied|relation .* does not exist/i.test(String(text))) text = "Une erreur temporaire est survenue. Réessayez dans quelques instants."; const target = workspace && !workspace.hidden && workspaceNotice ? workspaceNotice : notice; target.textContent = text; target.classList.toggle("is-error", !!error); target.classList.toggle("is-success", !error); }
  function friendlyLoginError(error) {
    return authFeedback?.normalize(error, "Adresse e-mail ou mot de passe incorrect.") || "Adresse e-mail ou mot de passe incorrect.";
  }
  function formObject(form) { return Object.fromEntries(new FormData(form).entries()); }
  function setFormValues(form, values) { Object.keys(values).forEach((key) => { const field = form.elements.namedItem(key); if (field) field.value = values[key] || ""; }); }
  function statusName(value) { return ({ pending: "En attente de validation", approved: "Compte validé", rejected: "Compte refusé", suspended: "Compte suspendu" })[value] || value; }
  function statusClass(value) { return "status-" + value; }
  function showClubView(name) {
    document.querySelectorAll("[data-club-panel]").forEach((panel) => { panel.hidden = panel.dataset.clubPanel !== name; });
    document.querySelectorAll("[data-club-view]").forEach((button) => {
      const active = button.dataset.clubView === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    workspace?.classList.remove("sidebar-open");
    const closeButton = document.querySelector("[data-club-menu-close]");
    if (closeButton) closeButton.hidden = true;
    document.querySelector("[data-club-menu-toggle]")?.setAttribute("aria-expanded", "false");
    document.querySelector(".myovr-main")?.scrollTo({ top: 0, behavior: "smooth" });
  }
  document.querySelectorAll("[data-club-view]").forEach((button) => button.addEventListener("click", () => showClubView(button.dataset.clubView)));
  document.querySelector("[data-club-menu-toggle]")?.addEventListener("click", () => {
    const open = workspace.classList.toggle("sidebar-open");
    document.querySelector("[data-club-menu-toggle]")?.setAttribute("aria-expanded", String(open));
    const backdrop = document.querySelector("[data-club-menu-close]");
    if (backdrop) backdrop.hidden = !open;
  });
  document.querySelector("[data-club-menu-close]")?.addEventListener("click", () => showClubView(document.querySelector("[data-club-view].is-active")?.dataset.clubView || "overview"));

  async function loadDashboard() {
    const [{ data: profile, error: profileError }, { data: business, error: businessError }] = await Promise.all([
      client.from("profiles").select("id,email,first_name,last_name,phone,avatar_path,account_status").eq("id", currentUser.id).single(),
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
    const representative = [profile.first_name, profile.last_name].filter(Boolean).join(" ");
    const companyName = business?.legal_name || business?.name || "Entreprise à renseigner";
    document.getElementById("welcome-title").textContent = "Bienvenue" + (profile.first_name ? ", " + profile.first_name : "") + " !";
    document.querySelector("[data-club-representative]").textContent = representative || "Représentant OVR Club";
    document.querySelector("[data-club-company]").textContent = companyName;
    document.querySelector("[data-club-summary-company]").textContent = companyName;
    const initials = [profile.first_name, profile.last_name].map((part) => String(part || "").trim().charAt(0)).filter(Boolean).join("").toLocaleUpperCase("fr-FR") || "OVR";
    document.querySelector("[data-club-avatar]").textContent = initials;
    document.querySelector("[data-club-topbar-initials]").textContent = initials;
    const profilePhoto = document.querySelector("[data-club-topbar-avatar]");
    const profileInitials = document.querySelector("[data-club-topbar-initials]");
    if (profilePhoto) { profilePhoto.hidden = true; profilePhoto.removeAttribute("src"); }
    if (profileInitials) profileInitials.hidden = false;
    if (profile?.avatar_path) {
      try {
        const { data: avatar } = await client.storage.from("my-ovr-avatars").createSignedUrl(profile.avatar_path, 3600);
        if (avatar?.signedUrl && profilePhoto) {
          profilePhoto.src = avatar.signedUrl;
          profilePhoto.hidden = false;
          profilePhoto.onload = () => { if (profileInitials) profileInitials.hidden = true; };
          profilePhoto.onerror = () => { profilePhoto.hidden = true; if (profileInitials) profileInitials.hidden = false; };
        }
      } catch (_) { /* Le cercle conserve les initiales si aucune photo n’est accessible. */ }
    }
    const badge = document.getElementById("business-status");
    badge.textContent = business ? statusName(business.status) : "Entreprise à renseigner";
    badge.className = "ovrclub-status " + (business ? statusClass(business.status) : "status-pending");
    const locked = !business || business.status !== "approved" || profile.account_status === "suspended";
    document.getElementById("approval-lock").hidden = !locked;
    document.getElementById("event-request-fields").disabled = locked;
    document.querySelector('#event-request-form button[type="submit"]').disabled = locked;
    const { data: requests, error } = await client.from("event_requests").select("id,request_type,event_name,event_date,status,created_at").order("created_at", { ascending: false });
    if (error) throw error;
    const { data: documentRequests, error: documentRequestError } = await client.from("business_document_requests").select("id,reason,status,created_at,submitted_at").eq("business_id", business?.id || "00000000-0000-0000-0000-000000000000").in("status", ["requested", "submitted"]).order("created_at", { ascending: false }).limit(1);
    if (documentRequestError && !["42P01", "PGRST205"].includes(documentRequestError.code)) throw documentRequestError;
    const documentRequest = documentRequests?.[0];
    const documentCard = document.getElementById("club-document-request-card");
    if (documentCard) {
      if (!documentRequest) documentCard.innerHTML = '<p>Votre entreprise n’a actuellement aucun document à transmettre.</p>';
      else if (documentRequest.status === "submitted") documentCard.innerHTML = '<div class="portal-lock-note" role="status"><p><strong>Document transmis.</strong><br>L’analyse de votre dossier sera effectuée sous 48 heures maximum. Vous recevrez une notification dès que l’examen sera terminé.</p></div>';
      else documentCard.innerHTML = `<p><strong>OVR a besoin de ce document pour poursuivre l’étude de votre dossier.</strong></p><p>${txt(documentRequest.reason)}</p><p>Formats acceptés : PDF, JPG ou PNG. Taille maximale : 10 Mo.</p><form data-club-document-form><label>Document demandé<input type="file" name="document" accept="application/pdf,image/jpeg,image/png" required></label><button class="button button-gold" type="submit">Transmettre le document</button><p class="club-document-feedback" role="status" aria-live="polite"></p></form>`;
      documentCard.querySelector("[data-club-document-form]")?.addEventListener("submit", async (event) => {
        event.preventDefault(); const form = event.currentTarget; const file = form.elements.document.files?.[0]; const button = form.querySelector("button[type=submit]"); const feedback = form.querySelector("[role=status]");
        if (!file || !["application/pdf", "image/jpeg", "image/png"].includes(file.type) || file.size < 1 || file.size > 10 * 1024 * 1024) { feedback.textContent = "Choisissez un fichier PDF, JPG ou PNG de 10 Mo maximum."; feedback.classList.add("is-error"); return; }
        button.disabled = true; feedback.textContent = "Envoi sécurisé du document…"; feedback.classList.remove("is-error");
        const safeName = file.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "document";
        const path = `${currentUser.id}/${documentRequest.id}/${crypto.randomUUID()}-${safeName}`;
        try {
          const { error: uploadError } = await client.storage.from("ovr-business-review").upload(path, file, { contentType: file.type, upsert: false });
          if (uploadError) throw uploadError;
          const { error: submitError } = await client.rpc("submit_ovr_business_review_document", { target_request_id: documentRequest.id, requested_storage_path: path, requested_original_name: file.name, requested_content_type: file.type, requested_file_size: file.size });
          if (submitError) { await client.storage.from("ovr-business-review").remove([path]); throw submitError; }
          await loadDashboard(); showClubView("documents");
        } catch (uploadError) { console.error("[OVR Club] Document upload failed", uploadError); feedback.textContent = "Le document n’a pas pu être transmis. Vérifiez le fichier et réessayez."; feedback.classList.add("is-error"); button.disabled = false; }
      });
    }
    const renderRows = (rows) => rows.length ? rows.map((row) => `<tr><td>${txt(row.event_name)}</td><td>${row.request_type === "prebooking" ? "Pré-réservation" : "Événement"}</td><td>${new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR")}</td><td>${txt(({ submitted: "Transmise à OVR", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" })[row.status] || row.status)}</td></tr>`).join("") : '<tr><td colspan="4">Aucune demande transmise.</td></tr>';
    document.getElementById("own-requests").innerHTML = renderRows(requests);
    document.getElementById("overview-requests").innerHTML = renderRows(requests.slice(0, 4));
    document.querySelector("[data-club-request-count]").textContent = String(requests.length);
    authPanel.hidden = true;
    workspace.hidden = false;
    showClubView(documentRequest ? "documents" : "overview");
    message(business?.status === "suspended" || profile.account_status === "suspended"
      ? "Votre espace reste accessible, mais le compte OVR Club est suspendu. Contactez OVR pour connaître la suite."
      : documentRequest?.status === "requested" || business?.status === "needs_information"
        ? "Des informations sont attendues pour poursuivre l’étude de votre dossier. Consultez la rubrique Documents."
        : locked ? "Votre espace est ouvert. Les demandes se débloqueront après validation de votre entreprise." : "Votre entreprise est validée. Vous pouvez transmettre vos demandes événementielles.", business?.status === "suspended" || profile.account_status === "suspended" || documentRequest?.status === "requested" || business?.status === "needs_information");
  }

  async function renderSession(session) {
    if (passwordRecoveryMode) return;
    currentUser = session && session.user;
    if (!currentUser) { workspace.hidden = true; authPanel.hidden = false; const params = new URLSearchParams(location.search); const updated = params.get("password-updated") === "1"; const resend = document.getElementById("professional-login-resend-confirmation"); if (params.get("signup") === "confirmation") { if (resend) resend.hidden = false; const pendingEmail = sessionStorage.getItem("ovr-professional-pending-email"); const emailField = document.querySelector('#login-form input[name="email"]'); if (pendingEmail && emailField && !emailField.value) emailField.value = pendingEmail; message("Si cette adresse peut être utilisée pour un nouveau compte OVR Club, vous recevrez un lien de confirmation. Sinon, utilisez une autre adresse professionnelle.", false); } else if (params.get("email-confirmed") === "1") { message("Adresse e-mail confirmée. Connectez-vous pour ouvrir OVR Club.", false); } else if (params.get("session-expired") === "1") { message("Votre session a expiré. Veuillez vous reconnecter.", true); } else if (params.get("email-confirmation-required") === "1") { message("Veuillez confirmer votre adresse e-mail pour accéder à votre compte.", true); const emailField = document.querySelector('#login-form input[name="email"]'); const pendingEmail = sessionStorage.getItem("ovr-professional-pending-email"); if (pendingEmail && emailField && !emailField.value) emailField.value = pendingEmail; if (resend) resend.hidden = false; } else if (params.get("account-type") === "1") { message("Ce compte n’est pas autorisé à accéder à OVR Club.", true); } else { message(updated ? "Votre mot de passe a été mis à jour. Vous pouvez vous connecter." : "Connectez-vous ou créez votre compte OVR Club.", false); } return; }
      if (!currentUser.email_confirmed_at && !currentUser.confirmed_at) { workspace.hidden = true; authPanel.hidden = false; const resend = document.getElementById("professional-login-resend-confirmation"); if (resend) resend.hidden = false; authFeedback?.show(document.getElementById("login-form"), "Veuillez confirmer votre adresse e-mail pour accéder à votre compte."); return; }
    let { data: accountRole, error: roleError } = await client.from("user_roles").select("role").eq("user_id", currentUser.id).maybeSingle();
    const pendingProfessionalOAuth = sessionStorage.getItem("ovr-auth-type") === "professional" && sessionStorage.getItem("ovr-oauth-flow") === "professional";
    if (!roleError && !accountRole && currentUser.user_metadata?.account_type === "customer") { await client.auth.signOut({ scope: "local" }); currentUser = null; workspace.hidden = true; authPanel.hidden = false; message("Ce compte est rattaché à myOVR. Connectez-vous avec un compte OVR Club. Votre session myOVR reste séparée.", true); return; }
    if (!roleError && pendingProfessionalOAuth) {
      if (!accountRole || accountRole.role === "customer") {
        const { data: blocked, error: checkError } = await client.rpc("ovr_club_registration_address_blocked_self");
        if (checkError) { workspace.hidden = true; authPanel.hidden = false; message("Nous n’avons pas pu vérifier cette adresse. Réessayez.", true); return; }
        if (blocked === true) { await client.auth.signOut({ scope: "local" }); currentUser = null; workspace.hidden = true; authPanel.hidden = false; message("Cette adresse mail est déjà utilisée", true); return; }
      }
      if (accountRole?.role === "customer") { await client.auth.signOut({ scope: "local" }); currentUser = null; workspace.hidden = true; authPanel.hidden = false; message("Ce compte est rattaché à myOVR. Connectez-vous avec un compte OVR Club. Votre session myOVR reste séparée.", true); return; }
      if (accountRole?.role === "admin") { location.replace("administration.html"); return; }
      if (!accountRole || accountRole.role === "professional") {
        if (accountRole?.role === "professional") {
          const { data: existingBusiness, error: existingBusinessError } = await client.from("businesses").select("id").eq("owner_id", currentUser.id).maybeSingle();
          if (existingBusinessError) { console.error("[OVR Club] Existing business lookup failed", existingBusinessError); sessionStorage.removeItem("ovr-oauth-flow"); authPanel.hidden = false; workspace.hidden = true; message("La vérification de votre dossier est temporairement indisponible. Réessayez depuis ce portail OVR Club.", true); return; }
          if (existingBusiness) { sessionStorage.removeItem("ovr-oauth-flow"); }
          else {
            // A sign-in attempt must never turn into a forced second signup.
            sessionStorage.removeItem("ovr-oauth-flow");
            sessionStorage.removeItem("ovr-auth-type");
            authPanel.hidden = false; workspace.hidden = true;
            message("Votre compte OVR Club existe, mais aucune entreprise ne lui est rattachée. Votre connexion reste sur ce portail ; contactez OVR pour rattacher votre dossier.", true);
            return;
          }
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
        if (completionError) {
          workspace.hidden = true; authPanel.hidden = false;
          const detail = String(completionError.message || "").toLowerCase();
          if (completionError.details === "OVR_CLUB_EMAIL_IN_USE" || completionError.message === "Cette adresse mail est déjà utilisée") {
            message("Cette adresse mail est déjà utilisée", true);
            return;
          }
          const isDuplicateSiret = completionError.code === "23505" || detail.includes("businesses_siret_unique");
          message(isDuplicateSiret
            ? "Ce numéro SIRET est déjà associé à une entreprise OVR Club. Connectez-vous avec le compte de cette entreprise ou contactez l’équipe OVR pour demander le rattachement de votre accès."
            : "La création de votre espace professionnel n’a pas pu être finalisée. Vérifiez les informations saisies ou contactez l’équipe OVR.", true);
          console.error("[OVR Club] Registration completion failed", completionError);
          return;
        }
        ({ data: accountRole, error: roleError } = await client.from("user_roles").select("role").eq("user_id", currentUser.id).maybeSingle());
      }
    }
    if (!roleError && accountRole?.role === "customer") { await client.auth.signOut({ scope: "local" }); currentUser = null; workspace.hidden = true; authPanel.hidden = false; message("Ce compte est rattaché à myOVR. Connectez-vous avec un compte OVR Club. Votre session myOVR reste séparée.", true); return; }
    if (!roleError && accountRole?.role === "admin") { location.replace("administration.html"); return; }
    if (roleError) { workspace.hidden = true; authPanel.hidden = false; message("Nous ne pouvons pas vérifier les droits OVR Club pour le moment. Réessayez.", true); return; }
    if (!accountRole || accountRole.role !== "professional") {
      await client.auth.signOut({ scope: "local" }); currentUser = null; workspace.hidden = true; authPanel.hidden = false;
      message("Ce compte n’est pas autorisé à accéder à OVR Club. Connectez-vous avec un compte professionnel.", true); return;
    }
    const emailVerified = await window.OVREmailMfa?.isVerified(client);
    if (!emailVerified) {
      workspace.hidden = true; authPanel.hidden = true;
      const gate = document.getElementById("club-auth-mfa-gate");
      if (gate && emailMfaPendingSession !== session.access_token) {
        emailMfaPendingSession = session.access_token;
        gate.hidden = false;
        await window.OVREmailMfa.show(gate, client, "professional", async () => {
          emailMfaPendingSession = "";
          const { data } = await client.auth.getSession();
          await renderSession(data.session);
        });
      }
      return;
    }
    emailMfaPendingSession = "";
    const { data: profileStatus, error: statusError } = await client.from("profiles").select("account_status").eq("id", currentUser.id).single();
    if (statusError) { workspace.hidden = true; authPanel.hidden = true; message(statusError.message, true); return; }
    // Keep the sign-in form and the authenticated OVR Club area on separate
    // pages. This check is reached only after email and professional role have
    // both been verified.
    if (!location.pathname.endsWith("/espace-club.html")) {
      location.replace(new URL("/espace-club.html", location.origin).href);
      return;
    }
    try { await loadDashboard(); }
    catch (error) { console.error("[OVR Club] Dashboard loading failed", error); workspace.hidden = true; authPanel.hidden = false; authFeedback?.show(document.getElementById("login-form"), "Une erreur est survenue. Veuillez réessayer dans quelques instants."); }
  }

  if (!client) { authPanel.hidden = false; document.getElementById("professional-workspace").hidden = true; authFeedback?.show(document.getElementById("login-form"), "Une erreur est survenue. Veuillez réessayer dans quelques instants."); return; }
  client.auth.getSession().then(({ data, error }) => error ? (console.error("[OVR Club] Auth session check failed", error), authFeedback?.show(document.getElementById("login-form"), authFeedback?.normalize(error))) : renderSession(data.session));
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") { passwordRecoveryMode = true; sessionStorage.setItem("ovr-password-recovery-space", "professional"); location.replace("reinitialiser-mot-de-passe.html?space=professional"); }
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
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault(); const form = event.currentTarget; if (!form.elements.email.value.trim() || !form.elements.password.value) return authFeedback?.show(form, "Veuillez compléter tous les champs obligatoires."); const data = formObject(form); if (signupInvite) signupInvite.hidden = true; authFeedback?.show(form, "");
    sessionStorage.setItem("ovr-auth-type", "professional");
    sessionStorage.setItem("ovr-oauth-flow", "professional");
    const submit = form.querySelector('[type="submit"]'); if (submit) submit.disabled = true;
    try {
      const { error } = await client.auth.signInWithPassword({ email: data.email, password: data.password });
      if (error) {
        sessionStorage.removeItem("ovr-auth-type");
        sessionStorage.removeItem("ovr-oauth-flow");
        const unconfirmed = error.code === "email_not_confirmed" || /email.*not.*confirm/i.test(error.message || "");
        authFeedback?.show(form, unconfirmed ? "Veuillez confirmer votre adresse e-mail pour accéder à votre compte." : friendlyLoginError(error));
        if (unconfirmed) { const resend = document.getElementById("professional-login-resend-confirmation"); if (resend) resend.hidden = false; }
        if (signupInvite) signupInvite.hidden = false;
      }
    } catch (error) {
      sessionStorage.removeItem("ovr-auth-type");
      sessionStorage.removeItem("ovr-oauth-flow");
      console.error("[OVR Club] Login request failed", error);
      authFeedback?.show(form, authFeedback?.normalize(error));
    } finally { if (submit) submit.disabled = false; }
  });
  const resendConfirmation = document.getElementById("professional-login-resend-confirmation");
  if (resendConfirmation) resendConfirmation.addEventListener("click", async () => {
    const login = document.getElementById("login-form");
    const email = String(login.elements.email.value || "").trim();
    if (!email || !login.elements.email.checkValidity()) { authFeedback?.show(login, "Veuillez saisir une adresse e-mail valide pour renvoyer le lien de confirmation."); return; }
    resendConfirmation.disabled = true;
    message("Vérification de la demande…", false);
    try {
      const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: new URL("/espace-professionnel.html", location.origin).href } });
      if (error) { console.error("[OVR Club] Confirmation resend failed", error); authFeedback?.show(login, authFeedback?.normalize(error)); }
      else authFeedback?.show(login, "Si cette adresse attend une confirmation, un nouveau lien va être envoyé. Vérifiez aussi vos courriers indésirables.", false);
    } catch (error) { console.error("[OVR Club] Confirmation resend failed", error); authFeedback?.show(login, authFeedback?.normalize(error)); }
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
