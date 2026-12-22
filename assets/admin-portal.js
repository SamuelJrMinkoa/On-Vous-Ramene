(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("admin-notice");
  const authFeedback = window.ovrAuthFeedback;
  const authPanel = document.getElementById("admin-auth");
  const workspace = document.getElementById("admin-workspace");
  const mfaGate = document.getElementById("admin-mfa-gate");
  if (!notice) return;
  const ADMIN_EMAIL = "contact@onvousramene.fr";
  let emailMfaPendingSession = "";
  let renderSequence = 0;
  let adminIdleTimer = 0;
  document.getElementById("admin-login-form")?.reset();
  let notificationChannel = null;
  let priorityAlertDismissed = false;
  let activeNotificationPreferences = [];
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const money = (cents) => `${(Number(cents || 0) / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} €`;
  function message(text, error) { notice.textContent = text; notice.classList.toggle("is-error", !!error); notice.classList.toggle("is-success", !error); }
  function loginMessage(text, error = true) { const form = document.getElementById("admin-login-form"); if (authFeedback) authFeedback.show(form, text, error); else message(text, error); }
  function resetAdminIdleTimer() {
    if (adminIdleTimer) clearTimeout(adminIdleTimer);
    adminIdleTimer = window.setTimeout(async () => {
      try { await client.auth.signOut({ scope: "local" }); } catch (error) { console.error("[OVR Admin] Idle sign-out failed", error); }
      workspace.hidden = true;
      authPanel.hidden = false;
      message("Votre session administrateur a expiré après dix minutes d’inactivité. Reconnectez-vous.", true);
    }, 10 * 60 * 1000);
  }
  function setupAdminNavigation() {
    if (workspace.dataset.navigationReady) return;
    workspace.dataset.navigationReady = "true";
    const categories = [
      { group: "GÉNÉRAL" },
      ["overview", "Tableau de bord", ["#admin-account-stats"]],
      { group: "COMPTES MYOVR" },
      ["customers", "Comptes particuliers", ["#admin-customer-list"]],
      ["bookings", "Réservations", ["#admin-booking-list"]],
      ["finances", "Finances", ["#admin-financial-stats"]],
      { group: "COMPTES OVR CLUB" },
      ["club", "Entreprises", ["#business-list", "#admin-professional-onboarding-list"]],
      ["requests", "Demandes de prestation", ["#admin-request-list"]],
      ["pricing", "Tarification", ["#admin-ovrclub-tariffs", "#admin-route-tariffs"]],
      { group: "ADMINISTRATION" },
      ["notifications", "Notifications", ["#admin-notification-list", "#admin-notification-preferences"]],
      ["security", "Accès & sécurité", ["#admin-role-list"]],
    ];
    const shell = document.createElement("div"); shell.className = "admin-workspace-layout";
    const nav = document.createElement("nav"); nav.className = "admin-sidebar"; nav.setAttribute("aria-label", "Navigation OVR Admin");
    const content = document.createElement("div"); content.className = "admin-section-content";
    const existing = Array.from(workspace.children); existing.forEach((element) => content.append(element));
    let activeIndex = 0;
    categories.forEach((category) => {
      if (category.group) { const heading = document.createElement("p"); heading.className = "admin-nav-group"; heading.textContent = category.group; nav.append(heading); return; }
      const [key, label, selectors] = category; const index = activeIndex++;
      selectors.forEach((selector) => {
        const target = content.querySelector(selector)?.closest(".portal-card");
        if (target) { target.dataset.adminPage = key; target.hidden = index !== 0; }
      });
      const button = document.createElement("button"); button.type = "button"; button.className = "admin-nav-item"; button.dataset.adminNav = key; button.textContent = label; button.setAttribute("aria-current", index === 0 ? "page" : "false"); nav.append(button);
      button.addEventListener("click", () => {
        content.querySelectorAll("[data-admin-page]").forEach((page) => { page.hidden = page.dataset.adminPage !== key; });
        nav.querySelectorAll("[data-admin-nav]").forEach((item) => item.setAttribute("aria-current", item.dataset.adminNav === key ? "page" : "false"));
      });
    });
    content.querySelectorAll(":scope > .portal-card:not([data-admin-page])").forEach((card) => { card.dataset.adminPage = "overview"; card.hidden = true; });
    const firstPage = content.querySelector('[data-admin-page="overview"]'); if (firstPage) firstPage.hidden = false;
    const logout = document.createElement("button"); logout.type = "button"; logout.className = "admin-nav-item admin-nav-logout"; logout.textContent = "Déconnexion"; logout.addEventListener("click", () => document.getElementById("admin-sign-out")?.click()); nav.append(logout);
    const oldLogout = content.querySelector("#admin-sign-out"); if (oldLogout) oldLogout.hidden = true;
    shell.append(nav, content); workspace.append(shell);
  }
  const businessStatuses = { pending: "En attente", approved: "Validé", rejected: "Refusé", suspended: "Suspendu", needs_information: "Demander des informations" };
  const requestStatuses = { submitted: "Transmise", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" };
  function statusSelect(current, values, attr, id) { return `<select class="admin-status-select" aria-label="Modifier le statut" data-${attr}="${txt(id)}">${Object.entries(values).map(([key, name]) => `<option value="${key}" ${key === current ? "selected" : ""}>${name}</option>`).join("")}</select>`; }
  const bookingLabels = { pending_validation: "En attente de validation", under_review: "En cours d’étude", accepted: "Acceptée", refused: "Refusée", in_progress: "En cours", completed: "Terminée", cancelled: "Annulée" };
  const smsStatusText = (status) => ({ sent: "SMS envoyé au numéro enregistré.", not_requested_by_customer: "Le client n’a pas activé les notifications SMS.", not_configured: "L’envoi de SMS n’est pas encore configuré.", failed: "L’envoi du SMS a échoué.", pending: "L’envoi du SMS est en cours de vérification." })[status] || "";
  const notificationTypes = {
    account_registration: { label: "Nouvelle inscription · myOVR et OVR Club" },
    customer_booking: { label: "Demande de réservation · myOVR" },
    professional_service_request: { label: "Demande de prestation · OVR Club" },
  };
  async function ensureAdminPushSubscription() {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !window.PushManager) throw new Error("Les notifications push ne sont pas prises en charge par ce navigateur.");
    if (!window.OVR_VAPID_PUBLIC_KEY) throw new Error("Les notifications push ne sont pas configurées sur ce site.");
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") throw new Error("Autorisation de notification non accordée.");
    const registration = await navigator.serviceWorker.register("/service-worker.js");
    const existing = await registration.pushManager.getSubscription();
    const encoded = window.OVR_VAPID_PUBLIC_KEY.replace(/-/g, "+").replace(/_/g, "/");
    const padded = encoded + "=".repeat((4 - encoded.length % 4) % 4);
    const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(padded), (char) => char.charCodeAt(0)) });
    const user = (await client.auth.getUser()).data.user;
    const { error } = await client.from("web_push_subscriptions").upsert({ user_id: user.id, endpoint: subscription.endpoint, subscription: subscription.toJSON(), disabled_at: null }, { onConflict: "endpoint" });
    if (error) throw error;
  }
  function renderNotificationPreferences(preferences) {
    const host = document.getElementById("admin-notification-preferences");
    if (!host) return;
    const byKey = new Map((preferences || []).map((item) => [item.notification_key, item]));
    host.innerHTML = `<div class="admin-notification-preferences"><p>Les e-mails et les notifications push peuvent être réglés séparément. Les demandes restent visibles dans OVR Admin.</p><div class="admin-notification-preference-list">${Object.entries(notificationTypes).map(([key, type]) => { const setting = byKey.get(key); const emailOn = setting?.email_enabled !== false; const pushOn = setting?.push_enabled === true; return `<div class="admin-notification-preference" data-notification-setting="${key}"><strong>${type.label}</strong><label><input type="checkbox" data-notification-channel="email" ${emailOn ? "checked" : ""}> E-mail</label><label><input type="checkbox" data-notification-channel="push" ${pushOn ? "checked" : ""}> Push navigateur</label></div>`; }).join("")}</div><p class="admin-notification-push-state" role="status">Push navigateur : ${"Notification" in window ? (Notification.permission === "granted" ? "autorisé sur cet appareil" : Notification.permission === "denied" ? "bloqué dans le navigateur" : "à autoriser sur cet appareil") : "non disponible sur cet appareil"}</p></div>`;
    host.querySelectorAll("[data-notification-channel]").forEach((input) => input.addEventListener("change", async (event) => {
      const checkbox = event.currentTarget; const key = checkbox.closest("[data-notification-setting]").dataset.notificationSetting; const channel = checkbox.dataset.notificationChannel;
      checkbox.disabled = true;
      try {
        if (channel === "push" && checkbox.checked) await ensureAdminPushSubscription();
        const row = { notification_key: key, email_enabled: true, push_enabled: false };
        byKey.forEach((value, preferenceKey) => { if (preferenceKey === key) Object.assign(row, value); });
        row[`${channel}_enabled`] = checkbox.checked;
        const user = (await client.auth.getUser()).data.user; row.updated_by = user.id; row.updated_at = new Date().toISOString();
        const { error } = await client.from("admin_notification_preferences").upsert(row, { onConflict: "notification_key" });
        if (error) throw error;
        const updated = byKey.get(key) || { notification_key: key, email_enabled: true, push_enabled: false };
        updated[`${channel}_enabled`] = checkbox.checked; byKey.set(key, updated);
        activeNotificationPreferences = [...byKey.values()];
        message("Préférence de notification enregistrée.", false);
      } catch (error) { checkbox.checked = !checkbox.checked; message(error.message || "La préférence n’a pas pu être enregistrée.", true); }
      finally { checkbox.disabled = false; }
    }));
  }
  function renderPriorityAlert(bookings, requests) {
    let panel = document.getElementById("admin-priority-alert");
    if (!panel) {
      panel = document.createElement("section"); panel.id = "admin-priority-alert"; panel.className = "admin-priority-alert"; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-labelledby", "admin-priority-title");
      document.body.append(panel);
    }
    const pendingBookings = bookings.filter((item) => ["pending_validation", "under_review"].includes(item.status));
    const pendingRequests = requests.filter((item) => ["submitted", "under_review"].includes(item.status));
    const allCount = pendingBookings.length + pendingRequests.length;
    if (!allCount || priorityAlertDismissed || workspace.hidden) { panel.hidden = true; return; }
    panel.innerHTML = `<div class="admin-priority-card"><button class="admin-priority-close" type="button" aria-label="Fermer la notification">×</button><p class="eyebrow"><span></span> ACTION REQUISE</p><h2 id="admin-priority-title">${allCount} demande${allCount > 1 ? "s" : ""} en attente de traitement</h2><p>Statuez sur les nouvelles courses myOVR et demandes de prestation OVR Club.</p><div class="admin-priority-list">${pendingBookings.slice(0, 5).map((item) => `<article><strong>myOVR · ${txt(item.reservation_number)}</strong><span>${txt([item.customer_first_name,item.customer_last_name].filter(Boolean).join(" "))} · ${txt(item.origin_label)} → ${txt(item.destination_label)}</span><div><button class="button button-secondary" type="button" data-alert-detail="${txt(item.id)}">Voir le détail</button><button class="button button-primary" type="button" data-alert-accept="${txt(item.id)}">Accepter</button></div></article>`).join("")}${pendingRequests.slice(0, 5).map((item) => { const business = Array.isArray(item.businesses) ? item.businesses[0] : item.businesses; return `<article><strong>OVR Club · ${txt(item.event_name || "Demande de prestation")}</strong><span>${txt(business?.name)} · ${new Date(item.event_date + "T12:00:00").toLocaleDateString("fr-FR")}</span><button class="button button-secondary" type="button" data-alert-request="${txt(item.id)}">Voir la demande</button></article>`; }).join("")}</div></div>`;
    panel.hidden = false;
    panel.querySelector(".admin-priority-close").addEventListener("click", () => { priorityAlertDismissed = true; panel.hidden = true; });
    panel.querySelectorAll("[data-alert-detail]").forEach((button) => button.addEventListener("click", () => { panel.hidden = true; priorityAlertDismissed = true; openBookingFromLink(button.dataset.alertDetail); }));
    panel.querySelectorAll("[data-alert-accept]").forEach((button) => button.addEventListener("click", () => quickBookingAction(button.dataset.alertAccept, "accepted")));
    panel.querySelectorAll("[data-alert-request]").forEach((button) => button.addEventListener("click", () => { panel.hidden = true; priorityAlertDismissed = true; document.querySelector('[data-admin-nav="requests"]')?.click(); document.querySelector(`[data-request-id="${CSS.escape(button.dataset.alertRequest)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }));
  }
  async function quickBookingAction(bookingId, status) {
    const reason = status === "refused" ? window.prompt("Motif du refus (obligatoire)") : "";
    if (status === "refused" && (!reason || reason.trim().length < 3)) return message("Saisissez un motif d’au moins trois caractères.", true);
    if (!window.confirm(status === "accepted" ? "Confirmer l’acceptation et prévenir le client par e-mail ?" : "Confirmer le refus et prévenir le client ?")) return;
    try { const { data, error } = await client.functions.invoke("admin-update-myovr-booking", { body: { bookingId, status, reason: reason || "" } }); if (error) throw error; message((data.emailSent ? "La demande a été mise à jour et l’e-mail au client a été transmis. " : "La demande a été mise à jour. L’e-mail au client reste à relancer. ") + smsStatusText(data.smsStatus), !data.emailSent); await loadData(); }
    catch (error) { console.error("[OVR Admin] Quick booking action failed", error); message("La réservation n’a pas pu être mise à jour. Réessayez.", true); }
  }

  async function openBookingFromLink(bookingIdOverride) {
    const params = new URLSearchParams(location.search);
    const id = bookingIdOverride || params.get("booking_id");
    if (!id) return;
    let panel = document.getElementById("admin-customer-booking-action");
    if (!panel) {
      panel = document.createElement("section"); panel.id = "admin-customer-booking-action"; panel.className = "portal-card admin-booking-action";
      panel.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> RÉSERVATION MY OVR</p><h2>Traitement sécurisé d’une demande</h2></div></div><p class="portal-copy" data-booking-action-notice>Chargement de la demande…</p><dl class="admin-booking-details" data-booking-action-details></dl><label class="admin-booking-reason-wrap" data-booking-reason-wrap hidden>Motif obligatoire du refus<textarea data-booking-reason rows="3" maxlength="2000"></textarea></label><div class="myovr-booking-actions admin-booking-actions"><button class="button button-secondary" type="button" data-booking-admin-action="under_review">Étudier la demande</button><button class="button button-primary" type="button" data-booking-admin-action="accepted">Accepter</button><button class="button button-danger" type="button" data-booking-admin-action="refused">Refuser</button><button class="button button-secondary" type="button" data-booking-admin-action="in_progress">Course en cours</button><button class="button button-secondary" type="button" data-booking-admin-action="completed">Terminer la course</button></div><section class="admin-payment-entry"><h3>Enregistrer un règlement sur place</h3><label>Montant reçu (€)<input type="number" min="0.01" step="0.01" data-payment-amount></label><label>Moyen de paiement<select data-payment-method><option value="card_on_site">Carte bancaire sur place</option><option value="cash_on_site">Espèces sur place</option></select></label><label>Référence (facultative)<input type="text" maxlength="160" data-payment-reference></label><button class="button button-primary" type="button" data-record-payment>Enregistrer le règlement</button><div data-payment-history></div></section><div class="admin-booking-retries"><button class="button button-secondary" type="button" data-booking-created-email-retry>Relancer la notification à OVR</button><button class="button button-secondary" type="button" data-booking-email-retry hidden>Relancer l’e-mail au client</button></div>';
      workspace.prepend(panel);
    }
    panel = panel.cloneNode(true);
    document.getElementById("admin-customer-booking-action").replaceWith(panel);
    const noticeNode = panel.querySelector("[data-booking-action-notice]");
    const detailsNode = panel.querySelector("[data-booking-action-details]");
    try {
      const { data: row, error } = await client.from("customer_bookings").select("id,reservation_number,service_type,status,origin_label,destination_label,distance_meters,duration_seconds,estimated_price_cents,pickup_at,created_at,updated_at,decline_reason,vehicle_snapshot,allow_foldable_transport,customer_first_name,customer_last_name,customer_email,customer_phone,preferred_valet,additional_info,payment_method,payment_status,amount_paid_cents,payment_received_at,payment_reference").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!row) throw new Error("Réservation introuvable ou accès refusé.");
      noticeNode.textContent = `${row.reservation_number} · statut actuel : ${bookingLabels[row.status] || row.status}. Choisissez une action, puis confirmez-la.`;
      const vehicle = row.vehicle_snapshot || {};
      const values = [
        ["Client", [row.customer_first_name, row.customer_last_name].filter(Boolean).join(" ") || "Non renseigné"], ["Téléphone", row.customer_phone], ["E-mail", row.customer_email],
        ["ADRESSE DE PRISE EN CHARGE", row.origin_label], ["ADRESSE DE DESTINATION", row.destination_label], ["Date et heure", new Date(row.pickup_at).toLocaleString("fr-FR")],
        ["Distance / durée", `${(row.distance_meters / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km · ${Math.ceil(row.duration_seconds / 60)} min`],
        ["Tarif estimé", row.estimated_price_cents == null ? "À confirmer" : `${(row.estimated_price_cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} €`],
        ["Service", row.service_type === "personal_return" ? "Retour avec le véhicule du client" : "Conduite du véhicule sans passager"],
        ["Véhicule", [vehicle.make, vehicle.model, vehicle.year, vehicle.color].filter(Boolean).join(" · ") || vehicle.label || "Non renseigné"],
        ["Boîte", vehicle.transmission === "manual" ? "Manuelle" : vehicle.transmission === "automatic" ? "Automatique" : "Non renseignée"],
        ["Préférence voiturier", ({ man: "Homme", woman: "Femme", no_preference: "Sans préférence" })[row.preferred_valet] || row.preferred_valet],
        ["Transport pliable autorisé", row.allow_foldable_transport ? "Oui" : "Non"], ["Informations complémentaires", row.additional_info || "Aucune"],
        ["Statut de la course", bookingLabels[row.status] || row.status], ["Moyen de paiement", row.payment_method === "card_on_site" ? "Carte bancaire sur place" : row.payment_method === "cash_on_site" ? "Espèces sur place" : "Non renseigné"], ["Statut du paiement", row.payment_status || "À régler sur place"], ["Montant encaissé / restant", `${(Number(row.amount_paid_cents||0)/100).toLocaleString("fr-FR",{minimumFractionDigits:2})} € / ${(Math.max(0,Number(row.estimated_price_cents||0)-Number(row.amount_paid_cents||0))/100).toLocaleString("fr-FR",{minimumFractionDigits:2})} €`], ["Règlement enregistré le", row.payment_received_at ? new Date(row.payment_received_at).toLocaleString("fr-FR") : "—"], ["Référence de transaction", row.payment_reference || "—"], ["Motif de refus", row.decline_reason || "—"],
      ];
      detailsNode.replaceChildren();
      values.forEach(([label, value]) => { const dt = document.createElement("dt"); dt.textContent = label; const dd = document.createElement("dd"); dd.textContent = value; detailsNode.append(dt, dd); });
      const reasonWrap = panel.querySelector("[data-booking-reason-wrap]");
      const { data: paymentHistory, error: paymentHistoryError } = await client.from("customer_booking_payment_history").select("payment_method,amount_cents,payment_status,reference,created_at").eq("booking_id",row.id).order("created_at",{ascending:true});
      const historyNode = panel.querySelector("[data-payment-history]");
      if (paymentHistoryError && !["42P01","PGRST205"].includes(paymentHistoryError.code)) throw paymentHistoryError;
      if (historyNode) historyNode.innerHTML = paymentHistory?.length ? `<h4>Historique des règlements</h4><ul>${paymentHistory.map((p) => `<li>${new Date(p.created_at).toLocaleString("fr-FR")} · ${money(p.amount_cents)} · ${p.payment_method === "card_on_site" ? "Carte" : "Espèces"}${p.reference ? " · " + txt(p.reference) : ""}</li>`).join("")}</ul>` : "<p>Aucun règlement enregistré.</p>";
      panel.querySelector("[data-record-payment]").addEventListener("click", async (event) => {
        const button=event.currentTarget; const cents=Math.round(Number(panel.querySelector("[data-payment-amount]").value)*100);
        if (!Number.isInteger(cents) || cents<=0) { noticeNode.textContent="Saisissez un montant reçu supérieur à zéro."; return; }
        if (!window.confirm(`Enregistrer le règlement de ${(cents/100).toLocaleString("fr-FR",{minimumFractionDigits:2})} € ?`)) return;
        button.disabled=true;
        try { const {data:result,error:payError}=await client.functions.invoke("admin-update-myovr-booking",{body:{bookingId:row.id,action:"record_payment",amountCents:cents,paymentMethod:panel.querySelector("[data-payment-method]").value,reference:panel.querySelector("[data-payment-reference]").value.trim()}}); if(payError)throw payError; noticeNode.textContent=`Règlement enregistré. Solde restant : ${money(result.balance_cents)}.`; await loadData(); await openBookingFromLink(); }
        catch(payError){noticeNode.textContent=payError.message||"Le règlement n’a pas pu être enregistré."; button.disabled=false;}
      });
      panel.querySelectorAll("[data-booking-admin-action]").forEach((button) => button.addEventListener("click", async () => {
        const status = button.dataset.bookingAdminAction;
        reasonWrap.hidden = status !== "refused";
        const reason = panel.querySelector("[data-booking-reason]").value.trim();
        if (status === "refused" && reason.length < 3) { noticeNode.textContent = "Saisissez le motif du refus avant de continuer."; panel.querySelector("[data-booking-reason]").focus(); return; }
        const confirmation = status === "accepted" ? "Confirmer l’acceptation et envoyer l’e-mail au client ?" : status === "refused" ? "Confirmer le refus et envoyer son motif au client ?" : status === "under_review" ? "Passer la demande en cours d’étude et prévenir le client ?" : status === "in_progress" ? "Indiquer que la course a commencé ?" : "Confirmer que la course est terminée ?";
        if (!window.confirm(confirmation)) return;
        panel.querySelectorAll("[data-booking-admin-action]").forEach((item) => { item.disabled = true; });
        try {
          const { data: result, error: actionError } = await client.functions.invoke("admin-update-myovr-booking", { body: { bookingId: row.id, status, reason } });
          if (actionError) throw actionError;
          noticeNode.textContent = result.emailSent ? `${row.reservation_number} : ${bookingLabels[result.status]}. E-mail envoyé au client. ${smsStatusText(result.smsStatus)}` : `${row.reservation_number} : statut enregistré. L’e-mail n’a pas été envoyé : ${result.emailError || "relance nécessaire"}`;
          panel.querySelectorAll("[data-booking-admin-action]").forEach((item) => { item.hidden = true; });
          const retry = panel.querySelector("[data-booking-email-retry]"); retry.hidden = !!result.emailSent; retry.dataset.bookingId = row.id; retry.dataset.outboxId = result.outboxId || "";
          const clean = new URL(location.href); clean.searchParams.delete("booking_action"); clean.searchParams.delete("booking_id"); history.replaceState({}, "", clean);
          await loadData();
        } catch (actionError) { noticeNode.textContent = actionError.message || "La demande n’a pas pu être traitée."; panel.querySelectorAll("[data-booking-admin-action]").forEach((item) => { item.disabled = false; }); }
      }));
      const intent = params.get("booking_action");
      if (intent && ["accepted", "under_review", "refused", "in_progress", "completed"].includes(intent)) {
        panel.querySelector(`[data-booking-admin-action="${intent}"]`)?.classList.add("is-email-action");
        if (intent === "refused") reasonWrap.hidden = false;
      }
      panel.querySelector("[data-booking-email-retry]").addEventListener("click", async (event) => {
        const button = event.currentTarget; button.disabled = true;
        try { const { error: retryError } = await client.functions.invoke("process-customer-booking-email", { body: { bookingId: button.dataset.bookingId, outboxId: button.dataset.outboxId } }); if (retryError) throw retryError; noticeNode.textContent = "L’e-mail a été transmis au fournisseur."; button.hidden = true; }
        catch (retryError) { noticeNode.textContent = retryError.message || "La relance de l’e-mail a échoué."; button.disabled = false; }
      });
      panel.querySelector("[data-booking-created-email-retry]").addEventListener("click", async (event) => {
        const button = event.currentTarget; button.disabled = true;
        try { const { data: result, error: retryError } = await client.functions.invoke("process-customer-booking-email", { body: { bookingId: row.id } }); if (retryError) throw retryError; noticeNode.textContent = result.duplicate ? "La notification à OVR avait déjà été envoyée." : "La notification à OVR a été transmise au fournisseur."; }
        catch (retryError) { noticeNode.textContent = retryError.message || "La relance de la notification OVR a échoué."; button.disabled = false; }
      });
    } catch (error) { noticeNode.textContent = error.message || "Impossible de charger cette réservation."; }
  }

  async function loadData() {
    const currentAdminId = (await client.auth.getUser()).data.user?.id;
    const [{ data: businesses, error: businessError }, { data: requests, error: requestError }, { data: roles, error: rolesError }, { data: profiles, error: profilesError }, { data: notifications, error: notificationsError }, { data: notificationPreferences, error: notificationPreferencesError }, quoteResult, tariffVersionResult, tariffItemResult] = await Promise.all([
      client.from("businesses").select("id,owner_id,name,legal_name,siret,phone,address,status,created_at,owner:profiles!businesses_owner_id_fkey(id,email,first_name,last_name,phone)").order("created_at", { ascending: false }),
      client.from("event_requests").select("id,business_id,request_type,event_name,event_type,event_date,start_time,end_time,venue,participant_count,potential_clients,potential_drivers,additional_info,contact_name,contact_email,contact_phone,status,created_at,service_codes,requested_driver_count,funding_model,funding_config,ride_counts,quote_note,businesses(name),admin_request_notes(note)").order("created_at", { ascending: false }),
      client.from("user_roles").select("user_id,role"),
      client.from("profiles").select("id,email,first_name,last_name,phone,account_status,created_at").order("created_at", { ascending: false }),
      client.from("admin_notifications").select("id,notification_type,account_type,payload,created_at,read_at").order("created_at", { ascending: false }).limit(25),
      client.from("admin_notification_preferences").select("notification_key,email_enabled,push_enabled").order("notification_key"),
      client.from("professional_quotes").select("id,request_id,business_id,quote_number,quote_kind,status,fixed_ht_cents,variable_ht_cents,company_variable_ht_cents,subtotal_ht_cents,snapshot,created_at").order("created_at", { ascending: false }),
      client.from("ovrclub_tariff_versions").select("id,version_number,effective_from,note,created_at").lte("effective_from", new Date().toISOString().slice(0,10)).order("effective_from", { ascending: false }).limit(20),
      client.from("ovrclub_tariff_items").select("version_id,tariff_key,category,amount_ht_cents,label,min_value,max_value,unit"),
    ]);
    const bookingResult = await client.from("customer_bookings").select("id,reservation_number,customer_first_name,customer_last_name,customer_email,customer_phone,origin_label,destination_label,pickup_at,distance_meters,duration_seconds,estimated_price_cents,service_type,vehicle_snapshot,preferred_valet,additional_info,status,payment_method,payment_status,amount_paid_cents,payment_received_at,payment_reference,created_at").order("created_at", { ascending: false }).limit(500);
    if (bookingResult.error) throw bookingResult.error;
    const bookings = bookingResult.data || [];
    if (businessError) throw businessError; if (requestError) throw requestError; if (rolesError) throw rolesError; if (profilesError) throw profilesError; if (notificationsError) throw notificationsError; if (notificationPreferencesError && !["42P01", "PGRST205"].includes(notificationPreferencesError.code)) throw notificationPreferencesError;
    activeNotificationPreferences = notificationPreferences || [];
    const quoteRows = quoteResult.error ? [] : (quoteResult.data || []);
    if (quoteResult.error && !["42P01", "PGRST205"].includes(quoteResult.error.code)) throw quoteResult.error;
    const tariffVersions = tariffVersionResult.error ? [] : (tariffVersionResult.data || []);
    const tariffItems = tariffItemResult.error ? [] : (tariffItemResult.data || []);
    for (const result of [tariffVersionResult, tariffItemResult]) if (result.error && !["42P01", "PGRST205"].includes(result.error.code)) throw result.error;
    const { data: reviewHistory, error: reviewHistoryError } = await client.from("business_status_history").select("business_id,previous_status,action,reason,admin_id,created_at").order("created_at", { ascending: false }).limit(500);
    if (reviewHistoryError) throw reviewHistoryError;
    const [documentRequestResult, reviewDocumentResult] = await Promise.all([
      client.from("business_document_requests").select("id,business_id,owner_id,reason,status,created_at,submitted_at,reviewed_at").order("created_at", { ascending: false }),
      client.from("business_review_documents").select("id,request_id,business_id,owner_id,storage_path,original_name,content_type,file_size,uploaded_at").order("uploaded_at", { ascending: false }),
    ]);
    const documentRequests = documentRequestResult.error ? [] : (documentRequestResult.data || []);
    const reviewDocuments = reviewDocumentResult.error ? [] : (reviewDocumentResult.data || []);
    for (const result of [documentRequestResult, reviewDocumentResult]) if (result.error && !["42P01", "PGRST205"].includes(result.error.code)) throw result.error;
    const [qualificationResult, securityResult] = await Promise.all([
      client.from("professional_onboarding").select("user_id,business_id,questionnaire_version,current_step,answers,company_info_confirmed,status,completed_at,created_at,updated_at").order("updated_at", { ascending: false }),
      client.from("professional_security_settings").select("user_id,mfa_required"),
    ]);
    const routeTariffResult = await client.from("ovr_route_tariff_bands").select("band_key,label,min_seconds,max_seconds,amount_cents,active").eq("active", true).order("min_seconds");
    const qualificationRows = qualificationResult.error ? [] : (qualificationResult.data || []);
    const reviewHistoryByBusiness = new Map();
    (reviewHistory || []).forEach((item) => { const entries = reviewHistoryByBusiness.get(item.business_id) || []; entries.push(item); reviewHistoryByBusiness.set(item.business_id, entries); });
    const securityRows = securityResult.error ? [] : (securityResult.data || []);
    if (qualificationResult.error && !["42P01", "PGRST205"].includes(qualificationResult.error.code)) console.error("[OVR Admin] Professional qualifications unavailable", qualificationResult.error);
    if (securityResult.error && !["42P01", "PGRST205"].includes(securityResult.error.code)) console.error("[OVR Admin] Professional security status unavailable", securityResult.error);
    if (routeTariffResult.error && !["42P01", "PGRST205"].includes(routeTariffResult.error.code)) throw routeTariffResult.error;
    const roleById = new Map(roles.map((item) => [item.user_id, item.role]));
    const customers = profiles.filter((item) => roleById.get(item.id) === "customer");
    const professionals = profiles.filter((item) => roleById.get(item.id) === "professional");
    const pending = businesses.filter((item) => item.status === "pending").length;
    const suspendedCount = profiles.filter((item) => item.account_status === "suspended").length + businesses.filter((item) => item.status === "suspended").length;
    const stats = document.getElementById("admin-account-stats");
    if (stats) stats.innerHTML = [["Particuliers", customers.length], ["Professionnels", professionals.length], ["Nouveaux inscrits", profiles.filter((item) => Date.now() - new Date(item.created_at).getTime() < 7 * 86400000).length], ["Comptes actifs", Math.max(0, profiles.length - suspendedCount)], ["Suspendus", suspendedCount], ["Pros en attente", pending]].map(([label, count]) => `<article class="admin-stat"><small>${label}</small><strong>${count}</strong></article>`).join("");
    const paidRows = bookings.filter((b) => Number(b.amount_paid_cents || 0) > 0);
    const totalDue = bookings.reduce((n, b) => n + Number(b.estimated_price_cents || 0), 0);
    const totalPaid = bookings.reduce((n, b) => n + Number(b.amount_paid_cents || 0), 0);
    const finStats = document.getElementById("admin-financial-stats");
    if (finStats) finStats.innerHTML = [["Courses payées", paidRows.filter((b) => Number(b.amount_paid_cents) >= Number(b.estimated_price_cents || 0)).length], ["Courses non soldées", bookings.filter((b) => Number(b.amount_paid_cents || 0) < Number(b.estimated_price_cents || 0)).length], ["Montant encaissé", money(totalPaid)], ["Reste à encaisser", money(Math.max(0, totalDue - totalPaid))], ["Carte sur place", money(paidRows.filter((b) => b.payment_status === "paid_card_on_site" || b.payment_method === "card_on_site").reduce((n,b) => n + Number(b.amount_paid_cents || 0), 0))], ["Espèces", money(paidRows.filter((b) => b.payment_status === "paid_cash_on_site" || b.payment_method === "cash_on_site").reduce((n,b) => n + Number(b.amount_paid_cents || 0), 0))]].map(([label,value]) => `<article class="admin-stat"><small>${txt(label)}</small><strong>${txt(value)}</strong></article>`).join("");
    const bookingList = document.getElementById("admin-booking-list");
    if (bookingList) {
      const filterStatus = document.getElementById("admin-booking-status-filter")?.value || "all";
      const filterPay = document.getElementById("admin-booking-payment-filter")?.value || "all";
      const filterMethod = document.getElementById("admin-booking-method-filter")?.value || "all";
      const matchingBookings = bookings.filter((b) => (filterStatus === "all" || b.status === filterStatus) && (filterPay === "all" || b.payment_status === filterPay) && (filterMethod === "all" || b.payment_method === filterMethod));
      const paymentLabels = { due_on_site: "À régler sur place", paid_card_on_site: "Réglé par carte", paid_cash_on_site: "Réglé en espèces", partially_paid: "Paiement partiel", failed: "Échec", authorized: "Autorisation seule", cancelled: "Annulé", refunded: "Remboursé" };
      bookingList.innerHTML = matchingBookings.length ? matchingBookings.map((b) => `<tr><td><strong>${txt(b.reservation_number)}</strong><small>${new Date(b.created_at).toLocaleString("fr-FR")}</small></td><td><strong>${txt([b.customer_first_name,b.customer_last_name].filter(Boolean).join(" "))}</strong><small>${txt(b.customer_phone)} · ${txt(b.customer_email)}</small></td><td class="admin-booking-route-cell"><strong>Départ</strong> ${txt(b.origin_label)}<br><strong>Destination</strong> ${txt(b.destination_label)}<small>${new Date(b.pickup_at).toLocaleString("fr-FR",{timeZone:"Europe/Paris"})}</small></td><td>${Math.ceil(Number(b.duration_seconds||0)/60)} min · ${(Number(b.distance_meters||0)/1000).toLocaleString("fr-FR",{maximumFractionDigits:1})} km</td><td>${txt(b.vehicle_snapshot?.make)} ${txt(b.vehicle_snapshot?.model)}<small>${txt(b.vehicle_snapshot?.transmission)}</small></td><td><strong>${money(b.estimated_price_cents)}</strong><small>Reçu ${money(b.amount_paid_cents)} · Solde ${money(Math.max(0,Number(b.estimated_price_cents||0)-Number(b.amount_paid_cents||0)))}</small><span class="status-badge payment-${txt(b.payment_status)}">${txt(paymentLabels[b.payment_status]||b.payment_status||"À régler sur place")}</span><small>${txt(b.payment_method === "card_on_site" ? "Carte sur place" : b.payment_method === "cash_on_site" ? "Espèces sur place" : "Moyen non renseigné")}${b.payment_received_at ? " · " + new Date(b.payment_received_at).toLocaleString("fr-FR") : ""}${b.payment_reference ? " · Réf. " + txt(b.payment_reference) : ""}</small></td><td>${txt(bookingLabels[b.status]||b.status)}</td><td><div class="admin-row-actions"><button class="button button-secondary" type="button" data-booking-detail="${txt(b.id)}">Détail</button>${["pending_validation","under_review"].includes(b.status) ? `<button class="button button-primary" type="button" data-booking-quick-action="accepted" data-booking-id="${txt(b.id)}">Accepter</button><button class="button button-danger" type="button" data-booking-quick-action="refused" data-booking-id="${txt(b.id)}">Refuser</button>` : ""}</div></td></tr>`).join("") : '<tr><td colspan="8">Aucune réservation correspondant aux filtres.</td></tr>';
      bookingList.querySelectorAll("[data-booking-detail]").forEach((button) => button.addEventListener("click", () => openBookingFromLink(button.dataset.bookingDetail)));
      bookingList.querySelectorAll("[data-booking-quick-action]").forEach((button) => button.addEventListener("click", () => quickBookingAction(button.dataset.bookingId, button.dataset.bookingQuickAction)));
    }
    const customerList = document.getElementById("admin-customer-list");
    if (customerList) customerList.innerHTML = customers.length ? customers.map((customer) => `<tr><td><strong>${txt([customer.first_name, customer.last_name].filter(Boolean).join(" ") || "Particulier")}</strong></td><td><a href="mailto:${txt(customer.email)}">${txt(customer.email)}</a><small>${txt(customer.phone)}</small></td><td>${new Date(customer.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${customer.account_status === "suspended" ? "status-suspended" : "status-approved"}">${customer.account_status === "suspended" ? "Suspendu" : "Actif"}</span></td><td><div class="admin-row-actions"><select class="admin-status-select" data-customer-id="${txt(customer.id)}"><option value="active" ${customer.account_status !== "suspended" ? "selected" : ""}>Réactiver</option><option value="suspended" ${customer.account_status === "suspended" ? "selected" : ""}>Suspendre</option></select><button class="button button-danger" type="button" data-delete-customer="${txt(customer.id)}" data-customer-label="${txt([customer.first_name,customer.last_name].filter(Boolean).join(" ") || customer.email)}">Supprimer le compte</button></div></td></tr>`).join("") : '<tr><td colspan="5">Aucun compte particulier.</td></tr>';
    if (customerList) document.querySelectorAll("[data-customer-id]").forEach((select) => select.addEventListener("change", async (event) => { const { error } = await client.rpc("admin_set_customer_status", { target_user_id: event.currentTarget.dataset.customerId, new_status: event.currentTarget.value }); if (error) { message(error.message, true); return; } message("Statut du compte particulier mis à jour.", false); await loadData(); }));
    customerList?.querySelectorAll("[data-delete-customer]").forEach((button) => button.addEventListener("click", async () => {
      const customerId = button.dataset.deleteCustomer; const customerName = button.dataset.customerLabel;
      const typedConfirmation = window.prompt(`Cette suppression est définitive. Saisissez SUPPRIMER pour effacer le compte myOVR de ${customerName}.`);
      if (typedConfirmation !== "SUPPRIMER") return;
      if (!window.confirm("Confirmer la suppression définitive des données personnelles associées ?")) return;
      button.disabled = true;
      try { const { data, error } = await client.functions.invoke("admin-delete-myovr-account", { body: { userId: customerId, confirmed: true } }); if (error) throw error; if (!data?.deleted) throw new Error("La suppression n’a pas été confirmée."); message("Le compte myOVR et ses données personnelles supprimables ont été supprimés.", false); await loadData(); }
      catch (error) { console.error("[OVR Admin] Customer deletion failed", error); message(error.message || "Le compte n’a pas pu être supprimé.", true); button.disabled = false; }
    }));
    const notificationList = document.getElementById("admin-notification-list");
    if (notificationList) notificationList.innerHTML = notifications.length ? notifications.map((item) => item.notification_type === "customer_booking" ? `<li><strong>Nouvelle réservation · ${txt(item.payload.reservation_number)}</strong><span>${txt(item.payload.origin)} → ${txt(item.payload.destination)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")} · ${txt(item.payload.pickup_at ? new Date(item.payload.pickup_at).toLocaleString("fr-FR") : "")}</small><button class="button button-secondary" type="button" data-booking-detail="${txt(item.payload.booking_id)}">Ouvrir et traiter</button></li>` : item.notification_type === "professional_service_request" ? `<li><strong>Nouvelle demande de prestation OVR Club · ${txt(item.payload.event_name)}</strong><span>${txt(item.payload.business_name)} · ${txt(item.payload.contact_name)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}</small><button class="button button-secondary" type="button" data-show-requests>Voir les demandes</button></li>` : `<li><strong>${item.account_type === "professional" ? "Inscription professionnelle" : "Inscription particulière"}</strong><span>${txt([item.payload.first_name, item.payload.last_name].filter(Boolean).join(" "))} · ${txt(item.payload.email)}</span><small>${new Date(item.created_at).toLocaleString("fr-FR")}${item.payload.business_name ? " · " + txt(item.payload.business_name) + " · SIRET " + txt(item.payload.siret) : ""}</small></li>`).join("") : "<li>Aucune notification.</li>";
    notificationList?.querySelectorAll("[data-booking-detail]").forEach((button) => button.addEventListener("click", () => openBookingFromLink(button.dataset.bookingDetail)));
    notificationList?.querySelector("[data-show-requests]")?.addEventListener("click", () => document.querySelector('[data-admin-nav="requests"]')?.click());
    renderNotificationPreferences(activeNotificationPreferences);
    renderPriorityAlert(bookings, requests);
    const roleList = document.getElementById("admin-role-list");
    if (roleList) roleList.innerHTML = profiles.filter((item) => roleById.has(item.id)).map((item) => { const current = roleById.get(item.id); const name = [item.first_name,item.last_name].filter(Boolean).join(" ") || item.email; return `<tr><td>${txt(name)}</td><td>${txt(item.email)}</td><td>${txt(current)}</td><td><select class="admin-status-select" data-role-user="${txt(item.id)}" ${item.id === currentAdminId ? "disabled" : ""}><option value="customer" ${current === "customer" ? "selected" : ""}>Particulier</option><option value="professional" ${current === "professional" ? "selected" : ""}>Professionnel</option><option value="admin" ${current === "admin" ? "selected" : ""}>Administrateur</option></select></td></tr>`; }).join("");
    if (roleList) document.querySelectorAll("[data-role-user]").forEach((select) => select.addEventListener("change", async (event) => { const { error } = await client.rpc("admin_set_user_role", { target_user_id: event.currentTarget.dataset.roleUser, new_role: event.currentTarget.value }); if (error) { message(error.message, true); return; } message("Rôle du compte mis à jour.", false); await loadData(); }));
    const businessReviewerById = new Map(profiles.map((profile) => [profile.id, profile]));
    document.getElementById("business-list").innerHTML = businesses.length ? businesses.map((business) => {
      const owner = Array.isArray(business.owner) ? business.owner[0] : business.owner;
      const ownerName = owner ? [owner.first_name, owner.last_name].filter(Boolean).join(" ") : "";
      const history = reviewHistoryByBusiness.get(business.id) || [];
      const historyMarkup = history.length ? `<details class="admin-details"><summary>Historique des décisions (${history.length})</summary><ol>${history.map((item) => { const reviewer = businessReviewerById.get(item.admin_id); const reviewerName = [reviewer?.first_name, reviewer?.last_name].filter(Boolean).join(" ") || reviewer?.email || "Administrateur OVR"; return `<li><strong>${txt(businessStatuses[item.action] || (item.action === "needs_information" ? "Informations demandées" : item.action))}</strong><small>${new Date(item.created_at).toLocaleString("fr-FR")} · ${txt(reviewerName)}</small>${item.reason ? `<p>${txt(item.reason)}</p>` : ""}</li>`; }).join("")}</ol></details>` : "<small>Aucune décision enregistrée.</small>";
      return `<tr data-admin-business="${txt(business.id)}"><td><strong>${txt(business.name)}</strong><small>${txt(ownerName)}${business.legal_name ? " · " + txt(business.legal_name) : ""}</small><small>SIRET ${txt(business.siret || "À vérifier")}</small></td><td><a href="mailto:${txt(owner?.email)}">${txt(owner?.email)}</a><small>${txt(owner?.phone || business.phone)}</small></td><td>${new Date(business.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${"status-" + business.status}">${businessStatuses[business.status] || business.status}</span></td><td>${historyMarkup}${statusSelect(business.status, businessStatuses, "business-id", business.id)}<label class="admin-business-reason" data-business-reason-wrap="${txt(business.id)}" hidden>Motif obligatoire<textarea data-business-reason="${txt(business.id)}" rows="2" maxlength="1200" placeholder="Indiquez le motif communiqué à l’entreprise."></textarea></label><button class="button button-secondary" data-confirm-business="${txt(business.id)}" type="button" hidden>Confirmer la décision</button></td></tr>`;
    }).join("") : '<tr><td colspan="5">Aucun compte professionnel pour le moment.</td></tr>';
    document.querySelectorAll("#business-list tr[data-admin-business]").forEach((row) => {
      const companyRequests = documentRequests.filter((request) => request.business_id === row.dataset.adminBusiness);
      if (!companyRequests.length) return;
      const details = document.createElement("details"); details.className = "admin-details";
      const summary = document.createElement("summary"); summary.textContent = `Documents demandés et transmis (${companyRequests.length})`; details.append(summary);
      companyRequests.forEach((request) => {
        const block = document.createElement("section"); const heading = document.createElement("strong");
        heading.textContent = request.status === "submitted" ? "Document transmis · à examiner" : request.status === "reviewed" ? "Document examiné" : request.status === "cancelled" ? "Demande clôturée" : "En attente du document"; block.append(heading);
        const reason = document.createElement("p"); reason.textContent = request.reason; block.append(reason);
        reviewDocuments.filter((file) => file.request_id === request.id).forEach((file) => {
          const button = document.createElement("button"); button.type = "button"; button.className = "button button-secondary"; button.dataset.adminReviewDocument = file.id; button.textContent = `Ouvrir ${file.original_name}`;
          const meta = document.createElement("small"); meta.textContent = `Reçu le ${new Date(file.uploaded_at).toLocaleString("fr-FR")} · ${Math.ceil(file.file_size / 1024)} Ko`; block.append(button, meta);
        });
        details.append(block);
      });
      row.lastElementChild.prepend(details);
    });
    document.querySelectorAll("[data-admin-review-document]").forEach((button) => button.addEventListener("click", async () => {
      const file = reviewDocuments.find((item) => item.id === button.dataset.adminReviewDocument); if (!file) return;
      button.disabled = true; const documentTab = window.open("about:blank", "_blank"); if (documentTab) documentTab.opener = null;
      try { const { data, error } = await client.storage.from("ovr-business-review").createSignedUrl(file.storage_path, 300); if (error || !data?.signedUrl) throw error || new Error("Unavailable"); if (documentTab) documentTab.location = data.signedUrl; else { const link = document.createElement("a"); link.className = "button button-secondary"; link.href = data.signedUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = `Ouvrir ${file.original_name}`; button.replaceWith(link); } }
      catch (error) { documentTab?.close(); console.error("[OVR Admin] Private document could not be opened", error); message("Le document n’a pas pu être ouvert. Réessayez.", true); }
      finally { button.disabled = false; }
    }));
    const qualificationList = document.getElementById("admin-professional-onboarding-list");
    if (qualificationList) {
      const businessByOwner = new Map(businesses.map((item) => [item.owner_id, item]));
      const profileById = new Map(profiles.map((item) => [item.id, item]));
      const mfaByUser = new Map(securityRows.map((item) => [item.user_id, Boolean(item.mfa_required)]));
      const answerLabels = { sector: "Secteur d’activité", workforce: "Effectif", monthly_events: "Événements par mois", event_types: "Types d’événements", services: "Prestations souhaitées", event_attendance: "Participants habituels", service_areas: "Zones géographiques", usage_frequency: "Fréquence d’utilisation", current_provider: "Prestataire actuel", use_cases: "Cadre d’utilisation", monthly_budget: "Budget mensuel", start_timing: "Échéance de démarrage", advisor_contact: "Accompagnement souhaité", special_needs: "Besoins particuliers", company_correction_request: "Correction professionnelle demandée" };
      const answerText = (value) => Array.isArray(value) ? value.join(" · ") : String(value || "—");
      const detailHtml = (answers) => Object.entries(answerLabels).filter(([key]) => answers?.[key]).map(([key, label]) => `<div><dt>${label}</dt><dd>${txt(answerText(answers[key]))}</dd></div>`).join("");
      qualificationList.innerHTML = qualificationRows.length ? qualificationRows.map((row) => {
        const business = businesses.find((item) => item.id === row.business_id) || businessByOwner.get(row.user_id);
        const owner = profileById.get(row.user_id);
        const name = [owner?.first_name, owner?.last_name].filter(Boolean).join(" ") || "Représentant à renseigner";
        const answers = row.answers || {};
        const advisor = String(answers.advisor_contact || "");
        return `<tr data-qualification-search="${txt([business?.name,business?.legal_name,name,owner?.email,answers.sector,answers.services,answers.service_areas,answers.monthly_budget,advisor].join(" ").toLowerCase())}" data-advisor="${advisor.startsWith("Oui") ? "yes" : advisor ? "no" : "unset"}"><td><strong>${txt(business?.legal_name || business?.name || "Entreprise à renseigner")}</strong><small>${txt(name)} · ${txt(owner?.email || "E-mail indisponible")}</small><small>SIRET ${txt(business?.siret || "À renseigner")}</small></td><td>${txt(answers.sector || "—")}<small>${txt(answers.workforce || "Effectif non renseigné")}</small><small>${txt(answers.service_areas || "Zone non renseignée")}</small></td><td>${txt(answerText(answers.services))}<small>${txt(answers.usage_frequency || "Fréquence non renseignée")}</small><small>${txt(answers.monthly_budget || "Budget non renseigné")}</small></td><td>${txt(answers.start_timing || "Échéance non renseignée")}<small>${txt(answers.advisor_contact || "Souhait de contact non renseigné")}</small><small>2FA : ${mfaByUser.get(row.user_id) ? "Activée" : "Non activée"}</small></td><td><span class="status-badge ${row.status === "completed" ? "status-approved" : "status-pending"}">${row.status === "completed" ? "Parcours terminé" : "En cours · étape " + Number(row.current_step || 0)}</span><small>Version ${txt(row.questionnaire_version)}</small><details class="admin-details"><summary>Réponses complètes</summary><dl class="admin-qualification-details">${detailHtml(answers) || "<div><dt>Réponses</dt><dd>Aucune réponse enregistrée.</dd></div>"}</dl><p>Informations professionnelles : ${row.company_info_confirmed ? "vérifiées par le représentant" : "à confirmer"}. Validation administrative : ${businessStatuses[business?.status] || "non renseignée"}.</p></details></td></tr>`;
      }).join("") : '<tr><td colspan="5">Aucun parcours de bienvenue enregistré depuis son activation.</td></tr>';
      const search = document.getElementById("admin-professional-onboarding-search")?.value.toLowerCase() || "";
      const advisorFilter = document.getElementById("admin-professional-advisor-filter")?.value || "all";
      qualificationList.querySelectorAll("tr[data-qualification-search]").forEach((row) => { row.hidden = !row.dataset.qualificationSearch.includes(search) || (advisorFilter !== "all" && row.dataset.advisor !== advisorFilter); });
    }
    document.getElementById("admin-request-list").innerHTML = requests.length ? requests.map((row) => {
      const business = Array.isArray(row.businesses) ? row.businesses[0] : row.businesses;
      const privateNote = Array.isArray(row.admin_request_notes) ? row.admin_request_notes[0]?.note : row.admin_request_notes?.note;
      const quote = quoteRows.find((item) => item.request_id === row.id);
      const services = (row.service_codes || []).map((code) => ({ customer_drive:"Raccompagnement clients",employee_drive:"Raccompagnement collaborateurs",vehicle_move:"Déplacement de véhicule",shuttle:"Navette",van:"Van",valet_staff:"Voituriers",key_vestiaire:"Vestiaire de clés",custom:"Prestation personnalisée" }[code] || code)).join(" · ");
      const euros = (cents) => (Number(cents || 0) / 100).toLocaleString("fr-FR", { style:"currency", currency:"EUR" });
      const quoteMarkup = quote ? `<h4>Estimation ${txt(quote.quote_number)}</h4><p>${quote.quote_kind === "custom_quote_required" ? "Devis personnalisé à chiffrer" : "Estimation HT préliminaire"} · Forfait ${euros(quote.fixed_ht_cents)} · Courses estimées ${euros(quote.variable_ht_cents)} · Part entreprise ${euros(quote.company_variable_ht_cents)} · Total entreprise ${euros(quote.subtotal_ht_cents)} HT</p><p>Financement : ${txt(row.funding_model)}. TVA à confirmer ; aucun paiement n’est demandé.</p>` : "<p>Aucun devis associé.</p>";
      return `<tr><td><strong>${txt(business?.name || "Entreprise")}</strong><small>${txt(row.event_name)} · ${row.request_type === "prebooking" ? "Pré-réservation" : "Événement"}</small><small>${txt(row.contact_name)} · <a href="mailto:${txt(row.contact_email)}">${txt(row.contact_email)}</a> · ${txt(row.contact_phone)}</small></td><td>${new Date(row.event_date + "T12:00:00").toLocaleDateString("fr-FR")} · ${txt(String(row.start_time).slice(0, 5))}${row.end_time ? "–" + txt(String(row.end_time).slice(0, 5)) : ""}<small>${txt(row.venue)}</small></td><td>${row.participant_count} participants<small>${row.potential_clients} clients OVR · ${row.potential_drivers} chauffeurs</small></td><td><span class="status-badge status-${row.status}">${requestStatuses[row.status] || row.status}</span></td><td>${statusSelect(row.status, requestStatuses, "request-id", row.id)}<details class="admin-details"><summary>Détails & devis</summary><p>${txt(row.additional_info) || "Pas d’information complémentaire."}</p><p>Prestations : ${txt(services || "Non renseignées")} · ${txt(String(row.requested_driver_count || "—"))} voituriers · prise en charge ${txt(row.funding_model || "—")}</p>${quoteMarkup}<label>Note interne OVR<textarea data-note="${txt(row.id)}" rows="2">${txt(privateNote)}</textarea></label><button class="button button-secondary" type="button" data-save-note="${txt(row.id)}">Enregistrer la note</button></details></td></tr>`;
    }).join("") : '<tr><td colspan="5">Aucune demande transmise.</td></tr>';
    const tariffHost = document.getElementById("admin-ovrclub-tariffs");
    if (tariffHost) {
      const activeVersion = tariffVersions[0];
      const activeItems = tariffItems.filter((item) => item.version_id === activeVersion?.id);
      const tariffLabels = { staff_2:"2 voituriers · 4 h",staff_3:"3 voituriers · 4 h",staff_4:"4 voituriers · 4 h",staff_5:"5 voituriers · 4 h",ride_lt15:"Moins de 15 min",ride_15_19:"15 à moins de 20 min",ride_20_29:"20 à moins de 30 min",ride_30_40:"30 à 40 min incluses",ride_gt40:"Plus de 40 min" };
      const tariffField = (key) => { const item = activeItems.find((entry) => entry.tariff_key === key); return `<label>${tariffLabels[key]} (€ HT)<input type="number" min="0" step="0.01" required data-tariff-key="${key}" value="${item ? (item.amount_ht_cents / 100).toFixed(2) : ""}"></label>`; };
      tariffHost.innerHTML = `<p>Version active : ${activeVersion ? `v${activeVersion.version_number}, depuis le ${new Date(activeVersion.effective_from + "T12:00:00").toLocaleDateString("fr-FR")}` : "non disponible"}. Les versions précédentes restent conservées et les devis existants ne sont pas recalculés.</p><form id="admin-ovrclub-tariff-form" class="portal-form"><div class="admin-tariff-fields">${["staff_2","staff_3","staff_4","staff_5","ride_lt15","ride_15_19","ride_20_29","ride_30_40","ride_gt40"].map(tariffField).join("")}</div><div class="portal-two-fields"><label>Date d’effet<input type="date" name="effective_date" required min="${new Date().toISOString().slice(0,10)}" value="${new Date().toISOString().slice(0,10)}"></label><label>Motif de la modification<input name="version_note" maxlength="500" required></label></div><button class="button button-secondary" type="submit">Créer une nouvelle version tarifaire</button><p class="portal-copy">Les navettes, vans, vestiaire de clés et prestations personnalisées restent sur devis. Aucun tarif complémentaire n’est inventé.</p></form><ol>${tariffVersions.map((version) => `<li>Version ${version.version_number} · effet ${new Date(version.effective_from + "T12:00:00").toLocaleDateString("fr-FR")} · ${txt(version.note)}</li>`).join("")}</ol>`;
      document.getElementById("admin-ovrclub-tariff-form")?.addEventListener("submit", async (event) => {
        event.preventDefault(); const form = event.currentTarget; const values = Object.fromEntries(new FormData(form));
        const keys = ["staff_2","staff_3","staff_4","staff_5"], rides = ["ride_lt15","ride_15_19","ride_20_29","ride_30_40","ride_gt40"];
        const packageRates = keys.map((key) => ({ key, amount_ht_cents: Math.round(Number(form.querySelector(`[data-tariff-key="${key}"]`).value) * 100) }));
        const rideRates = rides.map((key) => ({ key, amount_ht_cents: Math.round(Number(form.querySelector(`[data-tariff-key="${key}"]`).value) * 100) }));
        const { error: saveError } = await client.rpc("admin_create_ovrclub_tariff_version", { effective_date: values.effective_date, package_rates: packageRates, ride_rates: rideRates, version_note: values.version_note });
        if (saveError) { message("La nouvelle grille n’a pas été enregistrée. Vérifiez la date, les montants et vos droits.", true); console.error("[OVR Admin] Tariff version rejected", saveError); return; }
        message("Nouvelle version de la grille tarifaire OVR Club enregistrée.", false); await loadData();
      });
    }
    const routeTariffHost = document.getElementById("admin-route-tariffs");
    if (routeTariffHost) {
      const bands = routeTariffResult.data || [];
      routeTariffHost.innerHTML = bands.length ? `<form class="portal-form admin-route-tariff-form"><p class="portal-copy">Tarifs du simulateur public et de l’estimation myOVR, par durée de trajet.</p><div class="admin-route-tariff-grid">${bands.map((band) => `<label>${txt(band.label)}<span>${Math.floor(band.min_seconds / 60)}${band.max_seconds ? " à " + Math.floor(band.max_seconds / 60) : "+"} min</span><input type="number" min="0" step="0.01" required data-route-tariff="${txt(band.band_key)}" value="${(band.amount_cents / 100).toFixed(2)}" aria-label="Tarif ${txt(band.label)} en euros"></label>`).join("")}</div><label>Motif de la modification<textarea name="reason" required minlength="3" maxlength="1000" rows="2"></textarea></label><button class="button button-primary" type="submit">Publier la nouvelle grille</button><p class="admin-route-tariff-feedback" role="status" aria-live="polite"></p></form>` : '<p>La grille de trajet n’est pas encore configurée.</p>';
      routeTariffHost.querySelector("form")?.addEventListener("submit", async (event) => {
        event.preventDefault(); const form = event.currentTarget; const submit = form.querySelector("button[type=submit]"); const feedback = form.querySelector("[role=status]");
        const rates = Object.fromEntries([...form.querySelectorAll("[data-route-tariff]")].map((input) => [input.dataset.routeTariff, Math.round(Number(input.value) * 100)]));
        if (Object.values(rates).some((amount) => !Number.isInteger(amount) || amount < 0)) { feedback.textContent = "Vérifiez les montants renseignés."; return; }
        submit.disabled = true;
        try { const { error } = await client.rpc("admin_update_ovr_route_tariffs", { requested_rates: rates, change_reason: form.elements.reason.value.trim() }); if (error) throw error; feedback.textContent = "Nouvelle grille publiée. Les prochains trajets utiliseront ces tarifs."; await loadData(); }
        catch (error) { console.error("[OVR Admin] Route tariff update failed", error); feedback.textContent = "La grille n’a pas pu être mise à jour. Réessayez."; }
        finally { submit.disabled = false; }
      });
    }
    const applyBusinessDecision = async (id, next, reason) => {
      const { error } = await client.rpc("admin_review_business", { target_business_id: id, requested_action: next, decision_reason: reason });
      if (error) { console.error("[OVR Admin] Business review action failed", error); message("La décision n’a pas été enregistrée. Vérifiez vos droits et réessayez.", true); return; }
      const { data: emailResult, error: emailError } = await client.functions.invoke("notify-business-status", { body: { businessId: id, action: next, reason } });
      const emailMessage = emailError || emailResult?.emailSent === false ? " La notification est enregistrée dans OVR Club, mais l’e-mail n’a pas été confirmé comme accepté." : " Notification transmise par e-mail.";
      message((next === "needs_information" ? "Demande d’informations enregistrée." : "Statut du compte mis à jour.") + emailMessage, false);
      await loadData();
    };
    document.querySelectorAll("[data-business-id]").forEach((select) => select.addEventListener("change", (event) => {
      const id = event.currentTarget.dataset.businessId; const next = event.currentTarget.value;
      const reasonRequired = ["rejected", "suspended", "needs_information"].includes(next);
      const reasonWrap = document.querySelector(`[data-business-reason-wrap="${CSS.escape(id)}"]`);
      const confirmButton = document.querySelector(`[data-confirm-business="${CSS.escape(id)}"]`);
      if (reasonWrap) reasonWrap.hidden = !reasonRequired;
      if (confirmButton) confirmButton.hidden = !reasonRequired;
      if (reasonRequired) { document.querySelector(`[data-business-reason="${CSS.escape(id)}"]`)?.focus(); return; }
      applyBusinessDecision(id, next, "");
    }));
    document.querySelectorAll("[data-confirm-business]").forEach((button) => button.addEventListener("click", () => {
      const id = button.dataset.confirmBusiness;
      const next = document.querySelector(`[data-business-id="${CSS.escape(id)}"]`)?.value || "";
      const reason = document.querySelector(`[data-business-reason="${CSS.escape(id)}"]`)?.value.trim() || "";
      if (reason.length < 3) { message("Indiquez un motif d’au moins trois caractères avant de confirmer.", true); document.querySelector(`[data-business-reason="${CSS.escape(id)}"]`)?.focus(); return; }
      button.disabled = true;
      applyBusinessDecision(id, next, reason).finally(() => { button.disabled = false; });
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
    const sequence = ++renderSequence;
    if (mfaGate) mfaGate.hidden = true;
    if (!session?.user) { if (adminIdleTimer) clearTimeout(adminIdleTimer); authPanel.hidden = false; workspace.hidden = true; message(window.ovrSupabaseSetupError || "Connectez-vous avec le compte administrateur OVR.", !!window.ovrSupabaseSetupError); return; }
    if (String(session.user.email || "").toLowerCase() !== ADMIN_EMAIL) {
      await client.auth.signOut({ scope: "local" });
      authPanel.hidden = false; workspace.hidden = true; message("Ce compte n’est pas autorisé à accéder à OVR Admin.", true); return;
    }
    const { data: role, error } = await client.from("user_roles").select("role").eq("user_id", session.user.id).maybeSingle();
    if (sequence !== renderSequence) return;
    if (error || role?.role !== "admin") { await client.auth.signOut({ scope: "local" }); authPanel.hidden = false; workspace.hidden = true; message("Ce compte n’est pas autorisé à accéder à OVR Admin.", true); return; }
    const emailVerified = await window.OVREmailMfa?.isVerified(client);
    if (sequence !== renderSequence) return;
    if (!emailVerified) {
      authPanel.hidden = true; workspace.hidden = true; mfaGate.hidden = false;
      if (emailMfaPendingSession !== session.access_token) {
        emailMfaPendingSession = session.access_token;
        await window.OVREmailMfa.show(mfaGate, client, "admin", async () => {
          emailMfaPendingSession = "";
          const { data } = await client.auth.getSession();
          await renderSession(data.session);
        });
      }
      return;
    }
    emailMfaPendingSession = "";
    authPanel.hidden = true; workspace.hidden = false;
    resetAdminIdleTimer();
    if (!document.documentElement.dataset.adminIdleBound) {
      document.documentElement.dataset.adminIdleBound = "true";
      ["pointerdown", "keydown", "touchstart", "wheel", "scroll"].forEach((eventName) => document.addEventListener(eventName, () => { if (!workspace.hidden) resetAdminIdleTimer(); }, { passive: true }));
    }
    if (!notificationChannel) notificationChannel = client.channel("ovr-admin-registration-notifications").on("postgres_changes", { event: "INSERT", schema: "public", table: "admin_notifications" }, () => { priorityAlertDismissed = false; loadData().catch((error) => message(error.message, true)); }).subscribe();
    if (!document.getElementById("admin-account-stats")) {
      const overview = document.createElement("section"); overview.className = "portal-card"; overview.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> VUE D’ENSEMBLE</p><h2>Comptes OVR</h2></div><button class="button button-secondary" id="admin-open-notification-settings" type="button">Gérer les notifications</button></div><div class="admin-stats-grid" id="admin-account-stats"></div>';
      workspace.prepend(overview);
      const customerSection = document.createElement("section"); customerSection.className = "portal-card"; customerSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> ESPACE PERSONNEL</p><h2>Comptes particuliers</h2></div></div><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Nom</th><th>Coordonnées</th><th>Inscription</th><th>Statut</th><th>Actions</th></tr></thead><tbody id="admin-customer-list"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>';
      const customerSearch = document.createElement("input"); customerSearch.id = "admin-customer-search"; customerSearch.type = "search"; customerSearch.placeholder = "Rechercher un nom, e-mail ou téléphone"; customerSearch.setAttribute("aria-label", "Rechercher un compte particulier"); customerSearch.className = "admin-search"; customerSearch.addEventListener("input", () => document.querySelectorAll("#admin-customer-list tr").forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(customerSearch.value.toLowerCase()); })); customerSection.querySelector(".portal-card-heading").after(customerSearch);
      workspace.prepend(customerSection);
      const bookingSection = document.createElement("section"); bookingSection.className = "portal-card"; bookingSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> RÉSERVATIONS MYOVR</p><h2>Suivi des demandes et règlements</h2></div></div><div class="admin-booking-filters"><label>Course<select id="admin-booking-status-filter"><option value="all">Tous les statuts</option><option value="pending_validation">En attente</option><option value="under_review">À l’étude</option><option value="accepted">Acceptée</option><option value="refused">Refusée</option><option value="in_progress">En cours</option><option value="completed">Terminée</option><option value="cancelled">Annulée</option></select></label><label>Paiement<select id="admin-booking-payment-filter"><option value="all">Tous</option><option value="due_on_site">À régler</option><option value="partially_paid">Partiel</option><option value="paid_card_on_site">Réglé par carte</option><option value="paid_cash_on_site">Réglé en espèces</option><option value="failed">Échec</option><option value="cancelled">Annulé</option><option value="refunded">Remboursé</option></select></label><label>Moyen<select id="admin-booking-method-filter"><option value="all">Tous</option><option value="card_on_site">Carte bancaire sur place</option><option value="cash_on_site">Espèces sur place</option></select></label></div><div class="portal-table-wrap"><table class="portal-table admin-bookings-table"><thead><tr><th>Réservation</th><th>Client et coordonnées</th><th>Adresses et horaire</th><th>Distance / durée</th><th>Véhicule</th><th>Montants et paiement</th><th>Statut course</th><th>Action</th></tr></thead><tbody id="admin-booking-list"><tr><td colspan="8">Chargement…</td></tr></tbody></table></div>';
      workspace.append(bookingSection);
      const financeSection = document.createElement("section"); financeSection.className = "portal-card"; financeSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> FINANCES MYOVR</p><h2>Encaissements sur place</h2></div></div><p class="portal-copy">Les paiements en ligne restent indisponibles. Une course acceptée n’est pas considérée comme payée.</p><div class="admin-stats-grid" id="admin-financial-stats"><article class="admin-stat">Chargement…</article></div>';
      workspace.append(financeSection);
      ["admin-booking-status-filter", "admin-booking-payment-filter", "admin-booking-method-filter"].forEach((id) => document.getElementById(id).addEventListener("change", () => loadData().catch((error) => message(error.message, true))));
      const notificationSection = document.createElement("section"); notificationSection.className = "portal-card"; notificationSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> NOTIFICATIONS</p><h2>Préférences et alertes</h2></div></div><div id="admin-notification-preferences"></div><h3>Activité récente</h3><ul class="admin-notifications" id="admin-notification-list"><li>Chargement…</li></ul>';
      workspace.prepend(notificationSection);
      const rolesSection = document.createElement("section"); rolesSection.className = "portal-card"; rolesSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> SÉCURITÉ</p><h2>Rôles administrateur</h2></div></div><p class="portal-copy">La modification est validée côté serveur. Un compte ne peut pas se promouvoir lui-même.</p><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Compte</th><th>E-mail</th><th>Rôle actuel</th><th>Gestion</th></tr></thead><tbody id="admin-role-list"></tbody></table></div>';
      workspace.prepend(rolesSection);
      const qualificationSection = document.createElement("section"); qualificationSection.className = "portal-card"; qualificationSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> OVR CLUB</p><h2>Qualification des entreprises</h2></div></div><p class="portal-copy">Réponses transmises par les représentants. Les secrets MFA ne sont jamais affichés.</p><div class="admin-qualification-filters"><label>Recherche<input id="admin-professional-onboarding-search" type="search" placeholder="Entreprise, besoin, zone, budget…"></label><label>Souhait de contact<select id="admin-professional-advisor-filter"><option value="all">Tous</option><option value="yes">Souhaite être accompagné</option><option value="no">Ne souhaite pas être accompagné</option></select></label></div><div class="portal-table-wrap"><table class="portal-table"><thead><tr><th>Entreprise / représentant</th><th>Secteur / effectif / zone</th><th>Besoins / budget</th><th>Échéance / contact / sécurité</th><th>Parcours et réponses</th></tr></thead><tbody id="admin-professional-onboarding-list"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>';
      workspace.append(qualificationSection);
      const tariffSection = document.createElement("section"); tariffSection.className = "portal-card"; tariffSection.innerHTML = '<div class="portal-card-heading"><div><p class="eyebrow"><span></span> OVR CLUB</p><h2>Grille tarifaire professionnelle</h2></div></div><p class="portal-copy">Les changements créent une nouvelle version datée ; ils ne changent pas les devis déjà enregistrés. Les prestations non tarifées restent à chiffrer par OVR.</p><div id="admin-ovrclub-tariffs"><p>Chargement de la grille…</p></div><hr><h3>Tarification des trajets myOVR</h3><div id="admin-route-tariffs"><p>Chargement de la grille…</p></div>';
      workspace.append(tariffSection);
      const applyQualificationFilters = () => {
        const search = document.getElementById("admin-professional-onboarding-search").value.toLowerCase();
        const advisor = document.getElementById("admin-professional-advisor-filter").value;
        document.querySelectorAll("#admin-professional-onboarding-list tr[data-qualification-search]").forEach((row) => { row.hidden = !row.dataset.qualificationSearch.includes(search) || (advisor !== "all" && row.dataset.advisor !== advisor); });
      };
      document.getElementById("admin-professional-onboarding-search").addEventListener("input", applyQualificationFilters);
      document.getElementById("admin-professional-advisor-filter").addEventListener("change", applyQualificationFilters);
    }
    setupAdminNavigation();
    try { await loadData(); await openBookingFromLink(); } catch (loadError) { message(loadError.message || "Impossible de lire les données administrateur.", true); }
  }
  if (!client) { authPanel.hidden = false; message(window.ovrSupabaseSetupError, true); return; }
  client.auth.getSession().then(({ data, error }) => error ? message(error.message, true) : renderSession(data.session));
  client.auth.onAuthStateChange((_event, session) => { if (_event !== "INITIAL_SESSION") setTimeout(() => renderSession(session), 0); });
  document.getElementById("admin-login-form").addEventListener("submit", async (event) => {
    event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
    if (!data.email || !data.password) return loginMessage("Veuillez compléter tous les champs obligatoires.");
    if (String(data.email).trim().toLowerCase() !== ADMIN_EMAIL) return loginMessage("Adresse e-mail ou mot de passe incorrect.");
    const button = form.querySelector('[type="submit"]'); button.disabled = true;
    try { const { error } = await client.auth.signInWithPassword({ email: data.email.trim(), password: data.password }); if (error) loginMessage(authFeedback?.normalize(error, "Adresse e-mail ou mot de passe incorrect.")); else { loginMessage(""); form.elements.password.value = ""; } }
    catch (error) { console.error("[OVR Admin] Sign-in failed", error); loginMessage("La connexion est temporairement indisponible. Veuillez réessayer dans quelques instants."); }
    finally { button.disabled = false; }
  });
  document.getElementById("admin-forgot-password").addEventListener("click", async (event) => {
    const resetButton = event.currentTarget;
    const email = document.querySelector('#admin-login-form [name="email"]').value.trim().toLowerCase();
    if (email !== ADMIN_EMAIL) return loginMessage("Saisissez l’adresse e-mail autorisée pour demander un lien de réinitialisation.");
    resetButton.disabled = true;
    try {
      sessionStorage.setItem("ovr-password-recovery-space", "admin");
      const { error } = await client.auth.resetPasswordForEmail(ADMIN_EMAIL, { redirectTo: "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=admin" });
      if (error) throw error;
      loginMessage("Si cette adresse est enregistrée, un e-mail de réinitialisation va lui être envoyé.", false);
    } catch (error) { console.error("[OVR Admin] Password reset request failed", error); loginMessage("La demande de réinitialisation est temporairement indisponible. Veuillez réessayer dans quelques instants."); }
    finally { resetButton.disabled = false; }
  });
  document.querySelector(".admin-password-toggle")?.addEventListener("click", (event) => {
    const button = event.currentTarget; const input = button.closest(".admin-password-field").querySelector("input");
    const shown = input.type === "password"; input.type = shown ? "text" : "password";
    button.setAttribute("aria-pressed", String(shown)); button.setAttribute("aria-label", shown ? "Masquer le mot de passe" : "Afficher le mot de passe");
    input.focus({ preventScroll: true });
  });
  document.getElementById("admin-refresh").addEventListener("click", () => loadData().catch((error) => message(error.message, true)));
  document.addEventListener("click", (event) => {
    if (event.target.closest("#admin-open-notification-settings")) { document.querySelector('[data-admin-nav="notifications"]')?.click(); document.getElementById("admin-notification-preferences")?.scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  document.getElementById("admin-sign-out").addEventListener("click", async () => { const { error } = await client.auth.signOut(); if (error) message(error.message, true); });
})();
