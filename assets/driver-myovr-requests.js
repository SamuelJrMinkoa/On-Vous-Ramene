(() => {
  "use strict";
  const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const frenchTime = new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris"
  });
  const str = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const timeFor = raw => {
    const date = new Date(raw);
    return raw && Number.isFinite(date.getTime()) ? { iso: date.toISOString(), label: frenchTime.format(date) } : null;
  };
  function routeUrls(origin, destination) {
    if (!origin || !destination) return [];
    function url(base, data) {
      const result = new URL(base);
      for (const [key, val] of Object.entries(data)) result.searchParams.set(key, val);
      return result.href;
    }
    const google = url("https://www.google.com/maps/dir/", { api: "1", origin, destination, travelmode: "driving" });
    const apple = url("https://maps.apple.com/directions", { source: origin, destination, mode: "driving" });
    const waze = address => url("https://waze.com/ul", { q: address, navigate: "yes" });
    return [
      ["Google Maps", google], ["Apple Plans", apple],
      ["Waze : vers le départ", waze(origin)], ["Waze : vers l’arrivée", waze(destination)]
    ].filter(([, href]) => href.length <= 2048);
  }
  function el(tag, label, cls) {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    if (cls) node.className = cls;
    return node;
  }
  function action(label, cls) {
    const node = el("button", label, cls);
    node.type = "button";
    return node;
  }
  function parse(data) {
    if (!Array.isArray(data)) throw Error("Unexpected request list");
    const seen = new Set();
    return data.filter(r => UUID.test(r?.booking_id || "") && ["available", "accepted"].includes(r.state)).filter(r => {
      const key = r.booking_id.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(r => ({
      id: r.booking_id,
      reference: str(r.reservation_number, 100),
      pickup: timeFor(r.pickup_at),
      origin: str(r.origin_label, 500),
      destination: str(r.destination_label, 500),
      service: r.service_type === "vehicle_only" ? "Acheminement de véhicule" : r.service_type === "personal_return" ? "Accompagnement d’une personne" : "",
      state: r.state,
      confirmationPending: ["pending_validation", "under_review"].includes(r.booking_status)
    })).sort((a, b) => (a.pickup?.iso || "z").localeCompare(b.pickup?.iso || "z"));
  }
  window.createOvrMyovrRequests = function (client, onAccessLost) {
    const byId = id => document.getElementById(id);
    const nav = byId("driver-dash-requests-nav"), home = byId("driver-dash-requests-home");
    const countNav = byId("driver-dash-requests-nav-count"), countPanel = byId("driver-dash-requests-panel-count");
    const countHome = byId("driver-dash-requests-home-count"), open = byId("driver-dash-requests-open");
    const inbox = byId("driver-dash-requests-list"), courses = byId("driver-dash-accepted-list");
    const status = byId("driver-dash-requests-status"), retry = byId("driver-dash-requests-refresh");
    let active = false, rows = [], pending = null, loading = false, ready = false, message = "", rejectedRefresh = false, interval = null;
    const openedMaps = new Set();
    const setStatus = s => { if (status.textContent !== s) status.textContent = s; };
    function card(row) {
      const result = el("article", "", "myovr-card driver-request-card");
      const header = el("div", "", "driver-request-card-header");
      header.append(el("h3", row.reference || "Course myOVR"));
      header.append(el("span", row.state === "accepted" ? "Acceptée" : "À traiter", "driver-request-chip"));
      if (row.state === "accepted") header.lastElementChild.dataset.state = "accepted";
      result.append(header);
      const schedule = el("p", "", "driver-request-schedule");
      if (row.pickup) {
        const date = el("time", row.pickup.label); date.dateTime = row.pickup.iso; schedule.append("Prise en charge : ", date);
      } else schedule.textContent = "Heure de prise en charge non renseignée";
      if (row.service) schedule.append(" · " + row.service);
      result.append(schedule);
      if (row.confirmationPending) result.append(el("p", "Confirmation client en attente", "driver-request-confirmation"));
      const route = el("dl", "", "driver-request-route");
      for (const [title, address] of [["Départ", row.origin], ["Arrivée", row.destination]]) {
        const place = el("div");
        place.append(el("dt", title), el("dd", address || "Adresse non renseignée"));
        route.append(place);
      }
      result.append(route);
      const links = routeUrls(row.origin, row.destination);
      if (links.length) {
        const maps = el("details", "", "driver-request-maps");
        maps.append(el("summary", "Aperçu du trajet"));
        if (openedMaps.has(row.id)) maps.open = true;
        maps.addEventListener("toggle", () => {
          if (!maps.isConnected) return;
          if (maps.open) openedMaps.add(row.id); else openedMaps.delete(row.id);
        });
        maps.append(el("p", "Les adresses sont transmises à l’application choisie uniquement au clic. Waze vous propose un point à la fois, depuis votre position actuelle."));
        const buttons = el("div", "", "driver-request-map-actions");
        for (const [label, href] of links) {
          const preview = action(label, "driver-request-button driver-request-secondary");
          preview.addEventListener("click", () => {
            if (active) window.open(href, "_blank", "noopener,noreferrer");
          });
          buttons.append(preview);
        }
        maps.append(buttons);
        result.append(maps);
      }
      if (row.state === "available") {
        const controls = el("div", "", "driver-request-actions");
        for (const [label, decision, style] of [["Accepter", "accept", "driver-request-primary"], ["Refuser", "reject", "driver-request-secondary"]]) {
          const button = action(label, "driver-request-button " + style);
          button.disabled = Boolean(pending) || loading;
          if (row.reference) button.setAttribute("aria-label", label + " la course " + row.reference);
          button.addEventListener("click", () => respond(row.id, decision, button));
          controls.append(button);
        }
        result.append(controls);
      }
      return result;
    }
    function render() {
      if (!active) return;
      const available = rows.filter(r => r.state === "available");
      const accepted = rows.filter(r => r.state === "accepted");
      const count = ready ? String(available.length) : "—";
      countNav.textContent = countPanel.textContent = count;
      const display = available.length === 1 ? "1 demande à traiter" : available.length + " demandes à traiter";
      nav.setAttribute("aria-label", ready ? "Demandes myOVR, " + display : "Demandes myOVR");
      countHome.textContent = ready ? display : loading ? "Chargement des demandes…" : "Compteur indisponible.";
      inbox.replaceChildren(...available.map(card));
      courses.replaceChildren(...accepted.map(card));
      if (ready && !available.length) inbox.append(el("p", "Aucune demande à traiter pour le moment.", "driver-request-empty"));
      if (ready && !accepted.length) courses.append(el("p", "Aucune course acceptée pour le moment.", "driver-request-empty"));
      retry.disabled = loading || Boolean(pending);
      if (loading) setStatus(message || "Chargement des demandes…");
      else if (rejectedRefresh) setStatus(message ? message + " L’actualisation n’a pas abouti. Réessayez." : "Chargement impossible. Actualisez pour réessayer.");
      else setStatus(message);
    }
    async function refresh() {
      if (!active || loading || pending) return;
      loading = true;
      rejectedRefresh = false;
      render();
      try {
        const { data, error } = await client.rpc("ovr_driver_myovr_requests");
        if (!active) return;
        if (error?.code === "42501") { lostAccess(); return; }
        if (error) throw error;
        rows = parse(data);
        const visibleIds = new Set(rows.map(r => r.id));
        for (const id of openedMaps) if (!visibleIds.has(id)) openedMaps.delete(id);
        ready = true;
      } catch {
        if (!active) return;
        rows = [];
        ready = false;
        rejectedRefresh = true;
      } finally {
        loading = false;
        render();
      }
    }
    async function respond(id, decision, button) {
      if (!active || pending || loading || !rows.some(r => r.id === id && r.state === "available")) return;
      pending = id;
      message = decision === "accept" ? "Acceptation en cours…" : "Refus en cours…";
      // Keep focus on the live status while the card may be removed.
      if (document.activeElement === button) status.focus({ preventScroll: true });
      render();
      try {
        const { data, error } = await client.rpc("ovr_driver_respond_myovr_request", { p_booking_id: id, p_decision: decision });
        if (!active) return;
        if (error?.code === "42501") { lostAccess(); return; }
        if (error || !["accepted", "rejected", "unavailable"].includes(data?.state)) throw error || Error("Unexpected decision response");
        switch (data.state) {
          case "accepted":
            message = "Cette course vous est attribuée.";
            break;
          case "rejected":
            message = "Vous avez refusé cette demande.";
            break;
          default:
            message = "Cette course est déjà prise ou n’est plus disponible.";
        }
      } catch {
        message = "Impossible de confirmer votre choix. Vérifiez la liste avant de réessayer.";
      } finally {
        pending = null;
        if (active) await refresh();
      }
    }
    const foreground = () => { if (document.visibilityState === "visible") refresh(); };
    function stop() {
      active = false;
      if (interval !== null) clearInterval(interval);
      interval = null;
      openedMaps.clear();
      rows = [];
      ready = false;
      nav.hidden = home.hidden = true;
      document.querySelector('[data-driver-panel="requests"]').hidden = true;
      inbox.replaceChildren();
      courses.replaceChildren();
      setStatus("");
      document.removeEventListener("visibilitychange", foreground);
    }
    function lostAccess() {
      stop();
      if (typeof onAccessLost === "function") onAccessLost();
    }
    retry.addEventListener("click", () => { message = ""; refresh(); });
    open.addEventListener("click", () => nav.click());
    return {
      start() {
        if (active) return;
        active = true;
        nav.hidden = home.hidden = false;
        document.addEventListener("visibilitychange", foreground);
        interval = setInterval(foreground, 60000);
        refresh();
      },
      refresh,
      stop
    };
  };
})();
