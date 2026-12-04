(function () {
  const client = window.ovrSupabase;
  const notice = document.getElementById("admin-notice");
  const authPanel = document.getElementById("admin-auth");
  const workspace = document.getElementById("admin-workspace");
  if (!notice) return;
  const txt = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  function message(text, error) { notice.textContent = text; notice.classList.toggle("is-error", !!error); notice.classList.toggle("is-success", !error); }
  const businessStatuses = { pending: "En attente", approved: "Validé", rejected: "Refusé", suspended: "Suspendu" };
  const requestStatuses = { submitted: "Transmise", under_review: "À l’étude", accepted: "Acceptée", declined: "Refusée", cancelled: "Annulée" };
  function statusSelect(current, values, attr, id) { return `<select class="admin-status-select" aria-label="Modifier le statut" data-${attr}="${txt(id)}">${Object.entries(values).map(([key, name]) => `<option value="${key}" ${key === current ? "selected" : ""}>${name}</option>`).join("")}</select>`; }

  async function loadData() {
    const [{ data: businesses, error: businessError }, { data: requests, error: requestError }] = await Promise.all([
      client.from("businesses").select("id,name,legal_name,phone,address,status,created_at,owner:profiles!businesses_owner_id_fkey(id,email,first_name,last_name,phone)").order("created_at", { ascending: false }),
      client.from("event_requests").select("id,business_id,request_type,event_name,event_type,event_date,start_time,end_time,venue,participant_count,potential_clients,potential_drivers,additional_info,contact_name,contact_email,contact_phone,status,created_at,businesses(name),admin_request_notes(note)").order("created_at", { ascending: false }),
    ]);
    if (businessError) throw businessError; if (requestError) throw requestError;
    document.getElementById("business-list").innerHTML = businesses.length ? businesses.map((business) => {
      const owner = Array.isArray(business.owner) ? business.owner[0] : business.owner;
      const ownerName = owner ? [owner.first_name, owner.last_name].filter(Boolean).join(" ") : "";
      return `<tr><td><strong>${txt(business.name)}</strong><small>${txt(ownerName)}${business.legal_name ? " · " + txt(business.legal_name) : ""}</small></td><td><a href="mailto:${txt(owner?.email)}">${txt(owner?.email)}</a><small>${txt(owner?.phone || business.phone)}</small></td><td>${new Date(business.created_at).toLocaleDateString("fr-FR")}</td><td><span class="status-badge ${"status-" + business.status}">${businessStatuses[business.status] || business.status}</span></td><td>${statusSelect(business.status, businessStatuses, "business-id", business.id)}</td></tr>`;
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
    try { await loadData(); } catch (loadError) { message(loadError.message || "Impossible de lire les données administrateur.", true); }
  }
  if (!client) { authPanel.hidden = false; message(window.ovrSupabaseSetupError, true); return; }
  client.auth.getSession().then(({ data, error }) => error ? message(error.message, true) : renderSession(data.session));
  client.auth.onAuthStateChange((_event, session) => { if (_event !== "INITIAL_SESSION") setTimeout(() => renderSession(session), 0); });
  document.getElementById("admin-login-form").addEventListener("submit", async (event) => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); const { error } = await client.auth.signInWithPassword({ email: data.email, password: data.password }); if (error) message(error.message, true); });
  document.getElementById("admin-refresh").addEventListener("click", () => loadData().catch((error) => message(error.message, true)));
  document.getElementById("admin-sign-out").addEventListener("click", async () => { const { error } = await client.auth.signOut(); if (error) message(error.message, true); });
})();
