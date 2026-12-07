(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("admin-notice");
  const authPanel = document.getElementById("admin-auth");
  const workspace = document.getElementById("admin-workspace");
  if (!notice) return;
  let notificationChannel = null;
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function message(text, error) { notice.textContent = text; notice.classList.toggle("is-error", !!error); notice.classList.toggle("is-success", !error); }
  const businessStatuses = { pending: "En attente", approved: "Validé", rejected: "Refusé", suspended: "Suspendu" };
  const requestStatuses = { submitted: "Transmise", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" };
  function statusSelect(current, values, attr, id) { return `<select class="admin-status-select" aria-label="Modifier le statut" data-${attr}="${txt(id)}">${Object.entries(values).map(([key, name]) => `<option value="${key}" ${key === current ? "selected" : ""}>${name}</option>`).join("")}</select>`; }

  async function loadData() {
    const currentAdminId = (await client.auth.getUser()).data.user?.id;
    const [{ data: businesses, error: businessError }, { data: requests, error: requestError }, { data: roles, error: rolesError }, { data: profiles, error: profilesError }, { data: notifications, error: notificationsError }] = await Promise.all([
      client.from("businesses").select("id,name,legal_name,siret,phone,address,status,created_at,owner:profiles!businesses_owner_id_fkey(id,email,first_name,last_name,phone)").order("created_at", { ascending: false }),
      client.from("event_requests").select("id,business_id,request_type,event_name,event_type,event_date,start_time,end_time,venue,participant_count,potential_clients,potential_drivers,additional_info,contact_name,contact_email,contact_phone,status,created_at,businesses(name),admin_request_notes(note)").order("created_at", { ascending: false }),
      client.from("user_roles").select("user_id,role"),
      client.from("profiles").select("id,email,first_name,last_name,phone,account_status,created_at").order("created_at", { ascending: false }),
      client.from("admin_notifications").select("id,notification_type,account_type,payload,created_at,read_at").order("created_at", { ascending: false }).limit(25),
    ]);
    if (businessError) throw businessError; if (requestError) throw requestError; if (rolesError) throw rolesError; if (profilesError) throw profilesError; if (notificationsError) throw notificationsError;
    const roleById = new Map(roles.map((item) => [item.user_id, item.role]));
    const customers = profiles.filter((item) => roleById.get(item.id) === "customer");
    const professionals = profiles.filter((item) => roleById.get(item.id) === "professional");
    const pending = businesses.filter((item) => item.status === "pending").length;
    const suspendedCount = profiles.filter((item) => item.account_status === "suspended").length + businesses.filter((item) => item.status === "suspended").length;
    const stats = document.getElementById("admin-account-stats");
    if (stats) stats.innerHTML = [["Particuliers", customers.length], ["Professionnels", professionals.length], ["Nouveaux inscrits", profiles.filter((item) => Date.now() - new Date(item.created_at).getTime() < 7 * 86400000).length], ["Comptes actifs", Math.max(0, profiles.length - suspendedCount)], ["Suspendus", suspendedCount], ["Pros en attente", pending]].map(([label, count]) => `<article class="admin-stat"><small>${label}</small><strong>${count}</strong></article>`).join("");
    const customerList = document.getElementById("admin-customer-list");
    if (customerList) customerList.innerHTML = customers.length ? customers.map((customer) => `<tr><td><strong>${txt([customer.first_name, customer.last_name].filter(Boolean).join(" ") || "Particulier")}</strong></td><td><a href="mailto:${txt(customer.email)}">${txt(customer.email)}</a><small>${txt(customer.phone)}</small></td><td>${new Date(customer.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${customer.account_status === "suspended" ? "status-suspended" : "status-approved"}">${customer.account_status === "suspended" ? "Suspendu" : "Actif"}</span></td><td><select class="admin-status-select" data-customer-id="${txt(customer.id)}"><option value="active" ${customer.account_status !== "suspended" ? "selected" : ""}>Réactiver</option><option value="suspended" ${customer.account_status === "suspended" ? "selected" : ""}>Suspendre</option></select></td></tr>`).join("") : '<tr><td colspan="5">Aucun compte particulier.</td></tr>';
    if (customerList) document.querySelectorAll("[data-customer-id]").forEach((select) => select.addEventListener("change", async (event) => { const { error } = await client.rpc("admin_set_customer_status", { target_user_id: event.currentTarget.dataset.customerId, new_status: event.currentTarget.value }); if (error) { message(error.message, true); return; } message("Statut du compte particulier mis à jour.", false); await loadData(); }));
    const notificationList = document.getElementById("admin-notification-list");
    if (notificationList) notificationList.innerHTML = notifications.length ? notifications.map((item) => `<li><strong>${item.account_type === "professional" ? "Inscription professionnelle" : "Inscription particulière"}</strong><span>${txt([item.payload.first_name, item.payload.last_name].filter(Boolean).join(" "))} · ${txt(item.payload.email)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}${item.payload.business_name ? " · " + txt(item.payload.business_name) + " · SIRET " + txt(item.payload.siret) : ""}</small></li>`).join("") : "<li>Aucune notification.</li>";
    const roleList = document.getElementById("admin-role-list");
    if (roleList) roleList.innerHTML = profiles.filter((item) => roleById.has(item.id)).map((item) => { const current = roleById.get(item.id); const name = [item.first_name,item.last_name].filter(Boolean).join(" ") || item.email; return `<tr><td>${txt(name)}</td><td>${txt(item.email)}</td><td>${txt(current)}</td><td><select class="admin-status-select" data-role-user="${txt(item.id)}" ${item.id === currentAdminId ? "disabled" : ""}><option value="customer" ${current === "customer" ? "selected" : ""}>Particulier</option><option value="professional" ${current === "professional" ? "selected" : ""}>Professionnel</option><option value="admin" ${current === "admin" ? "selected" : ""}>Administrateur</option></select></td></tr>`; }).join("");
    if (roleList) document.querySelectorAll("[data-role-user]").forEach((select) => select.addEventListener("change", async (event) => { const { error } = await client.rpc("admin_set_user_role", { target_user_id: event.currentTarget.dataset.roleUser, new_role: event.currentTarget.value }); if (error) { message(error.message, true); return; } message("Rôle du compte mis à jour.", false); await loadData(); }));
    document.getElementById("business-list").innerHTML = businesses.length ? businesses.map((business) => {
      const owner = Array.isArray(business.owner) ? business.owner[0] : business.owner;
      const ownerName = owner ? [owner.first_name, owner.last_name].filter(Boolean).join(" ") : "";
      return `<tr><td><strong>${txt(business.name)}</strong><small>${txt(ownerName)}${business.legal_name ? " · " + txt(business.legal_name) : ""}</small><small>SIRET ${txt(business.siret || "À vérifier")}</small></td><td><a href="mailto:${txt(owner?.email)}">${txt(owner?.email)}</a><small>${txt(owner?.phone || business.phone)}</small></td><td>${new Date(business.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${"status-" + business.status}">${businessStatuses[business.status] || business.status}</span></td><td>${statusSelect(business.status, businessStatuses, "business-id", business.id)}</td></tr>`;
    }).join("") : '<tr><td colspan="5">Aucun compte professionnel pour le moment.</td></tr>';
    document.getElementById("admin-request-list").innerHTML = requests.length ? requests.map((row) => {
      const business = Array.isArray(row.businesses) ? row.businesses[0] : row.businesses;
      const privateNote = Array.isArray(row.admin_request_notes) ? row.admin_request_notes[0]?.note : row.admin_request_notes?.note;
      return `<tr><td><strong>${txt(business?.name || "Entreprise")}</strong><small>${txt(row.event_name)} · ${row.request_type === "prebooking" ? "Pré-réservation" : "Événement"}</small><small>${txt(row.contact_name)} · <a href="mailto:${txt(row.contact_email)}">${txt(row.contact_email)}</a> · ${txt(row.contact_phone)}</small></td><td>${new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR")} · ${txt(String(row.start_time).slice(0, 5))}${row.end_time ? "–" + txt(String(row.end_time).slice(0, 5)) : ""}<small>${txt(row.venue)}</small></td><td>${row.participant_count} participants<small>${row.potential_clients} clients OVR · ${row.potential_drivers} chauffeurs</small></td><td><span class="status-badge status-${row.status}">${requestStatuses[row.status] || row.status}</span></td><td>${statusSelect(row.status, requestStatuses, "request-id", row.id)}<details class="admin-details"><summary>Détails</summary><p>${txt(row.additional_info) || "Pas d’information complémentaire."}</p><label>Note interne OVR<textarea data-note="${txt(row.id)}" rows="2">${txt(privateNote)}</textarea></label><button class="button button-secondary" type="button" data-save-note="${txt(row.id)}">Enregistrer la note</button></details></td></tr>`;
    }).join("") : '<tr><td colspan="5">Aucune demande transmise.</td></tr>';
    document.querySelectorAll("[data-business-id]").forEach((select) => select.addEventListener("change", async (event) => {
      const id = event.currentTarget.dataset.businessId; const next = event.currentTarget.value;
      const { data, error } = await client.rpc("admin_set_business_status", { target_business_id: id, new_status: next });
      if (error) { message(error.message, true); await loadData(); return; }
      let emailMessage = "";
      if (next === "approved") {
        const { error: emailError } = await client.functions.invoke("notify-business-status", { body: { businessId: id } });
        emailMessage = emailError ? " Statut enregistré, mais la notification e-mail a échoué : " + emailError.message : " E-mail de validation envoyé.";
      }
      message("Statut du compte mis à jour." + emailMessage, false); await loadData();
    }));
    document.querySelectorAll("[data-request-id]").forEach((select) => select.addEventListener("change", async (event) => {
      const id = event.currentTarget.dataset.requestId; const row = requests.find((item) => item.id === id); const note = document.querySelector(`[data-note="${CSS.escape(id)}"]`)?.value || "";
      const { error } = await client.rpc("admin_set_request_status", { target_request_id: id, new_status: event.currentTarget.value, note });
      if (error) { message(error.message, true); return; } message("État de la demande mis à jour pour « " + row.event_name + " ».", false); await loadData();
    }));
    document.querySelectorAll("[data-save-note]").forEach((button) => button.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.saveNote;
      const select = document.querySelector(`[data-request-id="${CSS.escape(id)}"]`);
      const note = document.querySelector(`[data-note="${CSS.escape(id)}"]`)?.value || "";
      const { error } = await client.rpc("admin_set_request_status", { target_request_id: id, new_status: select?.value || "submitted", note });
      if (error) { message(error.message, true); return; } message("Note interne enregistrée.", false); await loadData();
    }));
    message("Administration connectée : " + businesses.length + " compte(s), " + requests.length + " demande(s).", false);
  }

  async function renderSession(session) {
    if (!session?.user) { authPanel.hidden = false; workspace.hidden = true; message(window.ovrSupabaseSetupError || "Connectez-vous avec le compte administrateur OVR.", !!window.ovrSupabaseSetupError); return; }
    const { data: role, error } = await client.from("user_roles").select("role").eq("user_id", session.user.id).maybeSingle();
    if (error || role?.role !== "admin") { authPanel.hidden = true; workspace.hidden = true; message("Ce compte ne possède pas le rôle administrateur. L’accès est refusé.", true); return; }
    authPanel.hidden = true; workspace.hidden = false;
    if (!notificationChannel) notificationChannel = client.channel("ovr-admin-registration-notifications").on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_notifications" }, () => loadData().catch((error) => message(error.message, true))).subscribe();
    if (!document.getElementById("admin-account-stats")) {
      const overview = document.createElement("section"); overview.className = "portal-card"; overview.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> VUE D’ENSEMBLE</p><h2>Comptes OVR</h2></div><button class="button button-secondary" id="admin-push-optin" type="button">Activer les notifications</button></div><div class="admin-stats-grid" id="admin-account-stats"></div>';
      workspace.prepend(overview);
      const customerSection = document.createElement("section"); customerSection.className = "portal-card"; customerSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> ESPACE PERSONNEL</p><h2>Comptes particuliers</h2></div></div><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Nom</th><th>Coordonnées</th><th>Inscription</th><th>Statut</th><th>Actions</th></tr></thead><tbody id="admin-customer-list"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>';
      const customerSearch = document.createElement("input"); customerSearch.id = "admin-customer-search"; customerSearch.type = "search"; customerSearch.placeholder = "Rechercher un nom, e-mail ou téléphone"; customerSearch.setAttribute("aria-label", "Rechercher un compte particulier"); customerSearch.className = "admin-search"; customerSearch.addEventListener("input", () => document.querySelectorAll("#admin-customer-list tr").forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(customerSearch.value.toLowerCase()); })); customerSection.querySelector(".portal-card-heading").after(customerSearch);
      workspace.prepend(customerSection);
      const notificationSection = document.createElement("section"); notificationSection.className = "portal-card"; notificationSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> NOTIFICATIONS</p><h2>Nouvelles inscriptions</h2></div></div><ul class="admin-notifications" id="admin-notification-list"><li>Chargement…</li></ul>';
      workspace.prepend(notificationSection);
      const rolesSection = document.createElement("section"); rolesSection.className = "portal-card"; rolesSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> SÉCURITÉ</p><h2>Rôles administrateur</h2></div></div><p class="portal-copy">La modification est validée côté serveur. Un compte ne peut pas se promouvoir lui-même.</p><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Compte</th><th>E-mail</th><th>Rôle actuel</th><th>Gestion</th></tr></thead><tbody id="admin-role-list"></tbody></table></div>';
      workspace.prepend(rolesSection);
    }
    try { await loadData(); } catch (loadError) { message(loadError.message || "Impossible de lire les données administrateur.", true); }
  }
  if (!client) { authPanel.hidden = false; message(window.ovrSupabaseSetupError, true); return; }
  client.auth.getSession().then(({ data, error }) => error ? message(error.message, true) : renderSession(data.session));
  client.auth.onAuthStateChange((_event, session) => { if (_event !== "INITIAL_SESSION") setTimeout(() => renderSession(session), 0); });
  document.getElementById("admin-login-form").addEventListener("submit", async (event) => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); const { error } = await client.auth.signInWithPassword({ email: data.email, password: data.password }); if (error) message(error.message, true); });
  document.getElementById("admin-refresh").addEventListener("click", () => loadData().catch((error) => message(error.message, true)));
  document.addEventListener("click", async (event) => {
    if (!event.target.matches("#admin-push-optin")) return;
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !window.PushManager) return message("Les notifications push ne sont pas prises en charge par ce navigateur.", true);
    if (!window.OVR_VAPID_PUBLIC_KEY) return message("La clé publique VAPID n’est pas encore définie dans la variable Netlify OVR_VAPID_PUBLIC_KEY.", true);
    const permission = await Notification.requestPermission(); if (permission !== "granted") return message("Autorisation de notification non accordée.", true);
    try { const registration = await navigator.serviceWorker.register("/service-worker.js"); const existing = await registration.pushManager.getSubscription(); const encoded = window.OVR_VAPID_PUBLIC_KEY.replace(/-/g,"+").replace(/_/g,"/"); const padded = encoded + "=".repeat((4 - encoded.length % 4) % 4); const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(padded), c => c.charCodeAt(0)) }); const user = (await client.auth.getUser()).data.user; const { error } = await client.from("web_push_subscriptions").upsert({ user_id: user.id, endpoint: subscription.endpoint, subscription: subscription.toJSON(), disabled_at: null }, { onConflict: "endpoint" }); if (error) throw error; message("Notifications push activées sur cet appareil.", false); }
    catch (error) { message("Activation push impossible : " + error.message, true); }
  });
  document.getElementById("admin-sign-out").addEventListener("click", async () => { const { error } = await client.auth.signOut(); if (error) message(error.message, true); });
})();
