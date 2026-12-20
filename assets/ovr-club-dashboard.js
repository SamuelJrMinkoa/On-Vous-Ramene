(function () {
  const client = window.ovrSupabase;
  const gate = document.getElementById("club-gate");
  const workspace = document.getElementById("professional-workspace");
  const notice = document.getElementById("club-notice");
  if (!gate || !workspace) return;

  let user = null;
  let business = null;
  let channel = null;
  let loading = false;
  const loginUrl = new URL("/espace-professionnel.html", location.origin);
  const safe = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const formValues = (form) => Object.fromEntries(new FormData(form).entries());
  const setValues = (form, values) => Object.entries(values || {}).forEach(([key, value]) => { const field = form?.elements.namedItem(key); if (field) field.value = value || ""; });
  const statusText = (value) => ({ pending: "En attente de validation", approved: "Compte validé", rejected: "Compte refusé", suspended: "Compte suspendu", needs_information: "Informations complémentaires demandées" })[value] || value;

  function showGate(text, isError = false) {
    gate.hidden = false;
    gate.innerHTML = `<img src="assets/ovrclub_logo_entreprise-dark.png" alt="OVR Club"><p${isError ? ' class="is-error"' : ""}>${safe(text)}</p><a class="button button-gold" href="/espace-professionnel.html">Retour à la connexion</a>`;
    workspace.hidden = true;
  }
  function showMessage(text, isError = false) {
    if (!notice) return;
    notice.textContent = text;
    notice.classList.toggle("is-error", isError);
    notice.classList.toggle("is-success", !isError);
  }
  function redirectToLogin(reason) {
    if (reason) loginUrl.searchParams.set(reason, "1");
    location.replace(loginUrl.href);
  }
  function showView(name) {
    document.querySelectorAll("[data-club-panel]").forEach((panel) => { panel.hidden = panel.dataset.clubPanel !== name; });
    document.querySelectorAll("[data-club-view]").forEach((button) => {
      const active = button.dataset.clubView === name;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    workspace.classList.remove("sidebar-open");
    const backdrop = document.querySelector("[data-club-menu-close]");
    if (backdrop) backdrop.hidden = true;
    document.querySelector("[data-club-menu-toggle]")?.setAttribute("aria-expanded", "false");
    document.querySelector(".myovr-main")?.scrollTo({ top: 0, behavior: "smooth" });
  }

  document.querySelectorAll("[data-club-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.clubView)));
  document.querySelector("[data-club-menu-toggle]")?.addEventListener("click", () => {
    const open = workspace.classList.toggle("sidebar-open");
    document.querySelector("[data-club-menu-toggle]")?.setAttribute("aria-expanded", String(open));
    const backdrop = document.querySelector("[data-club-menu-close]");
    if (backdrop) backdrop.hidden = !open;
  });
  document.querySelector("[data-club-menu-close]")?.addEventListener("click", () => showView(document.querySelector("[data-club-view].is-active")?.dataset.clubView || "overview"));

  async function loadDashboard() {
    if (loading || !user) return;
    loading = true;
    try {
      const [{ data: profile, error: profileError }, { data: currentBusiness, error: businessError }] = await Promise.all([
        client.from("profiles").select("id,email,first_name,last_name,phone,avatar_path,account_status").eq("id", user.id).single(),
        client.from("businesses").select("id,owner_id,name,legal_name,phone,address,siret,status,created_at").eq("owner_id", user.id).maybeSingle(),
      ]);
      if (profileError || businessError) throw profileError || businessError;
      if (profile.account_status === "suspended") { showGate("Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.", true); return; }
      business = currentBusiness;
      if (channel) client.removeChannel(channel);
      channel = client.channel("ovr-business-status-" + user.id)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "businesses", filter: "owner_id=eq." + user.id }, () => loadDashboard())
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "professional_notifications", filter: "user_id=eq." + user.id }, () => loadDashboard())
        .subscribe();

      setValues(document.getElementById("profile-form"), profile);
      setValues(document.getElementById("business-form"), business || {});
      const firstName = String(profile.first_name || "").trim();
      const lastName = String(profile.last_name || "").trim();
      const company = business?.legal_name || business?.name || "Entreprise à renseigner";
      const initials = [firstName, lastName].map((part) => part.charAt(0)).filter(Boolean).join("").toLocaleUpperCase("fr-FR") || "OVR";
      document.getElementById("welcome-title").textContent = `Bienvenue${firstName ? ", " + firstName : ""} !`;
      document.querySelector("[data-club-representative]").textContent = [firstName, lastName].filter(Boolean).join(" ") || "Représentant OVR Club";
      document.querySelector("[data-club-company]").textContent = company;
      document.querySelector("[data-club-summary-company]").textContent = company;
      document.querySelector("[data-club-avatar]").textContent = initials;
      document.querySelector("[data-club-topbar-initials]").textContent = initials;
      const photo = document.querySelector("[data-club-topbar-avatar]");
      const photoFallback = document.querySelector("[data-club-topbar-initials]");
      if (photo) { photo.hidden = true; photo.removeAttribute("src"); }
      if (photoFallback) photoFallback.hidden = false;
      if (profile.avatar_path) {
        const { data: avatar } = await client.storage.from("my-ovr-avatars").createSignedUrl(profile.avatar_path, 3600);
        if (avatar?.signedUrl && photo) {
          photo.src = avatar.signedUrl;
          photo.hidden = false;
          photo.onload = () => { if (photoFallback) photoFallback.hidden = true; };
          photo.onerror = () => { photo.hidden = true; if (photoFallback) photoFallback.hidden = false; };
        }
      }

      const badge = document.getElementById("business-status");
      badge.textContent = business ? statusText(business.status) : "Entreprise à renseigner";
      badge.className = "ovrclub-status " + (business ? "status-" + business.status : "status-pending");
      const locked = !business || business.status !== "approved";
      const approvalBanner = document.getElementById("club-approval-banner");
      if (approvalBanner) {
        const showPending = !business || business.status === "pending";
        const showRejected = business?.status === "rejected";
        approvalBanner.hidden = !showPending && !showRejected;
        if (showRejected) {
          approvalBanner.querySelector("strong").textContent = "Votre compte professionnel n’a pas été validé.";
          approvalBanner.querySelector("p").innerHTML = "Votre demande ne permet pas encore d’accéder aux prestations professionnelles. Contactez l’équipe OVR pour connaître la suite à donner à votre dossier.";
        }
      }
      document.getElementById("approval-lock").hidden = !locked;
      document.getElementById("event-request-fields").disabled = locked;
      document.querySelector('#event-request-form button[type="submit"]').disabled = locked;

      const { data: requests, error: requestError } = await client.from("event_requests").select("id,request_type,event_name,event_date,status,created_at").order("created_at", { ascending: false });
      if (requestError) throw requestError;
      const rows = Array.isArray(requests) ? requests : [];
      const { data: notifications, error: notificationError } = await client.from("professional_notifications").select("id,notification_type,title,body,created_at,read_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
      if (notificationError && !["42P01", "PGRST205"].includes(notificationError.code)) console.error("[OVR Club] Notifications unavailable", notificationError);
      const notificationRows = notificationError ? [] : (notifications || []);
      const unreadCount = notificationRows.filter((item) => !item.read_at).length;
      const unreadBadge = document.querySelector("[data-club-unread-count]");
      if (unreadBadge) { unreadBadge.textContent = unreadCount > 99 ? "99+" : String(unreadCount); unreadBadge.hidden = unreadCount === 0; }
      const notificationList = document.getElementById("club-notifications-list");
      if (notificationList) notificationList.innerHTML = notificationRows.length ? notificationRows.map((item) => `<li class="${item.read_at ? "" : "is-unread"}"><strong>${safe(item.title)}</strong><span>${safe(item.body)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}</small>${item.read_at ? "" : `<button class="button button-secondary" type="button" data-notification-read="${safe(item.id)}">Marquer comme lu</button>`}</li>`).join("") : '<li>Aucune notification professionnelle pour le moment.</li>';
      notificationList?.querySelectorAll("[data-notification-read]").forEach((button) => button.addEventListener("click", async () => {
        const { error } = await client.from("professional_notifications").update({ read_at: new Date().toISOString() }).eq("id", button.dataset.notificationRead).eq("user_id", user.id).is("read_at", null);
        if (error) { console.error("[OVR Club] Could not mark notification read", error); showMessage("La notification n’a pas pu être mise à jour.", true); return; }
        await loadDashboard();
      }));
      document.querySelector("[data-club-mark-all-read]")?.addEventListener("click", async (event) => {
        const button = event.currentTarget; button.disabled = true;
        const { error } = await client.from("professional_notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).is("read_at", null);
        if (error) { console.error("[OVR Club] Could not mark all notifications read", error); showMessage("Les notifications n’ont pas pu être mises à jour.", true); button.disabled = false; return; }
        await loadDashboard();
      });
      const currentDate = new Date();
      const today = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}-${String(currentDate.getDate()).padStart(2, "0")}`;
      const pendingCount = rows.filter((row) => row.status === "submitted" || row.status === "under_review").length;
      const acceptedRows = rows.filter((row) => row.status === "accepted");
      const upcomingCount = acceptedRows.filter((row) => row.event_date >= today).length;
      const prebookingCount = rows.filter((row) => row.request_type === "prebooking").length;
      document.querySelector("[data-club-pending-count]").textContent = String(pendingCount);
      document.querySelector("[data-club-accepted-count]").textContent = String(acceptedRows.length);
      document.querySelector("[data-club-prebooking-count]").textContent = String(prebookingCount);
      document.querySelector("[data-club-upcoming-count]").textContent = String(upcomingCount);
      const renderRows = (items) => items.length ? items.map((row) => `<tr><td>${safe(row.event_name)}</td><td>${row.request_type === "prebooking" ? "Pré-réservation" : "Événement"}</td><td>${new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR")}</td><td>${safe(({ submitted: "Transmise à OVR", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" })[row.status] || row.status)}</td></tr>`).join("") : '<tr><td colspan="4">Aucune demande transmise.</td></tr>';
      document.getElementById("own-requests").innerHTML = renderRows(rows);
      document.getElementById("overview-requests").innerHTML = renderRows(rows.slice(0, 4));
      gate.hidden = true;
      workspace.hidden = false;
      showView("overview");
      showMessage(locked ? "Votre espace est ouvert. Les demandes se débloqueront après validation de votre entreprise." : "Votre entreprise est validée. Vous pouvez transmettre vos demandes événementielles.");
      await window.OVRClubOnboarding?.renderSecurity();
    } finally { loading = false; }
  }

  async function verifyAccess(session) {
    if (!session?.user) { redirectToLogin("session-expired"); return; }
    user = session.user;
    if (!user.email_confirmed_at && !user.confirmed_at) { redirectToLogin("email-confirmation-required"); return; }
    const { data: role, error: roleError } = await client.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
    if (roleError) { showGate("Impossible de vérifier les droits OVR Club pour le moment. Réessayez.", true); return; }
    if (role?.role === "admin") { location.replace("/administration.html"); return; }
    if (role?.role !== "professional") {
      await client.auth.signOut({ scope: "local" });
      redirectToLogin("account-type");
      return;
    }
    try {
      const access = await window.OVRClubOnboarding?.finishAccess(client, user, () => loadDashboard());
      if (access === "blocked" || access === "onboarding") return;
      await loadDashboard();
    }
    catch (error) {
      console.error("[OVR Club] Dashboard loading failed", error);
      showGate("L’espace professionnel n’a pas pu être chargé. Réessayez dans quelques instants.", true);
    }
  }

  if (!client) { showGate("L’accès à OVR Club est temporairement indisponible.", true); return; }
  client.auth.getSession().then(({ data, error }) => {
    if (error) { console.error("[OVR Club] Session check failed", error); redirectToLogin("session-expired"); return; }
    verifyAccess(data.session);
  }).catch((error) => { console.error("[OVR Club] Session check failed", error); redirectToLogin("session-expired"); });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") redirectToLogin();
    else if (event === "MFA_CHALLENGE_VERIFIED") return;
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) client.auth.getSession().then(({ data, error }) => error || !data.session ? redirectToLogin("session-expired") : verifyAccess(data.session));
  });

  document.getElementById("profile-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formValues(event.currentTarget);
    const { error } = await client.from("profiles").update({ first_name: data.first_name, last_name: data.last_name, phone: data.phone }).eq("id", user.id);
    if (error) { console.error("[OVR Club] Profile update failed", error); showMessage("Vos coordonnées n’ont pas pu être enregistrées. Réessayez.", true); return; }
    showMessage("Vos coordonnées ont été enregistrées.");
    await loadDashboard();
  });
  document.getElementById("business-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formValues(event.currentTarget);
    showMessage("Enregistrement de l’entreprise…");
    const result = await client.rpc("upsert_ovr_business_profile", { business_name: data.name, business_legal_name: data.legal_name || "", business_phone: data.phone || "", business_address: data.address || "", business_siret: data.siret || "" });
    if (result.error) { console.error("[OVR Club] Business update failed", result.error); showMessage("Les informations de l’entreprise n’ont pas pu être enregistrées. Réessayez.", true); return; }
    showMessage("Informations enregistrées. Le compte est en attente de validation OVR.");
    await loadDashboard();
  });
  document.getElementById("event-request-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!business || business.status !== "approved") { showMessage("La transmission des demandes est disponible après validation de votre compte.", true); return; }
    const data = formValues(event.currentTarget);
    const row = { business_id: business.id, created_by: user.id, request_type: data.request_type, event_name: data.event_name, event_type: data.event_type, event_date: data.event_date, start_time: data.start_time, end_time: data.end_time || null, venue: data.venue, participant_count: Number(data.participant_count), potential_clients: Number(data.potential_clients), potential_drivers: Number(data.potential_drivers), additional_info: data.additional_info || "", contact_name: data.contact_name, contact_email: data.contact_email, contact_phone: data.contact_phone || "" };
    const { error } = await client.from("event_requests").insert(row);
    if (error) { console.error("[OVR Club] Event request failed", error); showMessage("Votre demande n’a pas pu être transmise. Réessayez.", true); return; }
    event.currentTarget.reset();
    showMessage(data.request_type === "prebooking" ? "Votre pré-réservation a été transmise à OVR pour étude. Elle n’est pas une réservation confirmée." : "Votre demande événementielle a été transmise à OVR.");
    await loadDashboard();
  });
  document.getElementById("sign-out")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (data.session) throw new Error("local_sign_out_failed");
      location.replace("/espace-professionnel.html");
    } catch (error) {
      console.error("[OVR Club] Sign out failed", error);
      showMessage("La déconnexion n’a pas abouti. Réessayez.", true);
      button.disabled = false;
    }
  });
})();
