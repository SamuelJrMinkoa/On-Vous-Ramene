(() => {
  const MAPLIBRE_VERSION = "6.19.0";
  const MAP_CENTER = [3.087, 45.777];
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const PENDING_TRIP_KEY = "ovr-pending-trip";
  const defaultRouteRates = [{ band_key: "0to4", min_seconds: 0, max_seconds: 240, amount_cents: 800 }, { band_key: "5to15", min_seconds: 241, max_seconds: 900, amount_cents: 1490 }, { band_key: "16to20", min_seconds: 901, max_seconds: 1200, amount_cents: 2490 }, { band_key: "21to29", min_seconds: 1201, max_seconds: 1740, amount_cents: 3990 }, { band_key: "gt29", min_seconds: 1741, max_seconds: null, amount_cents: 6900 }];
  let routeRates = defaultRouteRates;
  let pricingPromise = null;

  function loadRoutePricing() {
    if (pricingPromise) return pricingPromise;
    pricingPromise = (async () => {
      const supabase = window.ovrSupabase;
      let data, error;
      if (supabase) {
        ({ data, error } = await supabase.from("ovr_route_tariff_bands").select("band_key,min_seconds,max_seconds,amount_cents").eq("active", true).order("min_seconds"));
      } else {
        const config = window.OVR_SUPABASE_CONFIG;
        if (!config?.url || !config?.anonKey) return routeRates;
        const endpoint = new URL("/rest/v1/ovr_route_tariff_bands", config.url);
        if (endpoint.protocol !== "https:" || !endpoint.hostname.endsWith(".supabase.co")) return routeRates;
        endpoint.search = new URLSearchParams({select:"band_key,min_seconds,max_seconds,amount_cents",active:"eq.true",order:"min_seconds.asc"});
        const response = await fetch(endpoint.href, {headers:{apikey:config.anonKey,Authorization:"Bearer "+config.anonKey},credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(6000)});
        if (!response.ok) throw new Error("Route tariff unavailable");
        data = await response.json();
      }
      if (!error && Array.isArray(data) && data.length === defaultRouteRates.length && data.every((item,i) => {
        const expected = defaultRouteRates[i];
        return item.band_key === expected.band_key && item.min_seconds === expected.min_seconds && item.max_seconds === expected.max_seconds && Number.isInteger(Number(item.amount_cents)) && Number(item.amount_cents) >= 0;
      })) {
        routeRates = data.map((item) => ({ ...item, amount_cents: Number(item.amount_cents) }));
        window.dispatchEvent(new CustomEvent("ovr-route-pricing-updated"));
      } else if (error) console.warn("[OVR] Route tariff unavailable; last loaded rates are used.");
      return routeRates;
    })().catch(() => routeRates);
    return pricingPromise;
  }

  function getRouteQuote(durationSeconds) {
    const seconds = Math.ceil(Number(durationSeconds));
    if (!Number.isFinite(seconds) || seconds < 0) throw new TypeError("Invalid route duration");
    const band = routeRates.find((item) => seconds >= item.min_seconds && (item.max_seconds == null || seconds <= item.max_seconds));
    if (!band) throw new Error("Tarif indisponible");
    return { amountCents: band.amount_cents, label: `${(band.amount_cents / 100).toLocaleString("fr-FR", { minimumFractionDigits: band.amount_cents % 100 ? 2 : 0, maximumFractionDigits: 2 })} €` };
  }

  function savePendingTrip(estimate) {
    if (!estimate?.origin || !estimate?.destination) return false;
    try {
      localStorage.setItem(PENDING_TRIP_KEY, JSON.stringify({ ...estimate, savedAt: Date.now() }));
      return true;
    } catch (_) { return false; }
  }

  window.OVR_ROUTE_PRICING = Object.freeze({ getQuote: getRouteQuote, load: loadRoutePricing, savePendingTrip });
  void loadRoutePricing();

  class OvrRouteSimulator extends HTMLElement {
    connectedCallback() {
      if (this.dataset.ready) return;
      this.dataset.ready = "true";
      this.innerHTML = `
        <section class="route-sim" aria-labelledby="route-sim-title">
          <header class="route-sim-heading">
            <p class="eyebrow"><span></span> VOTRE RETOUR, EN UN COUP D’ŒIL</p>
            <h2 id="route-sim-title">Estimez votre trajet</h2>
            <p class="route-sim-intro">Indiquez votre départ et votre destination. Nous calculons un itinéraire routier réel pour votre propre voiture.</p>
          </header>
          <div class="route-map-wrap">
            <div class="route-map" role="region" aria-label="Carte de l’itinéraire calculé"></div>
            <div class="route-map-placeholder"><span aria-hidden="true">⌖</span><strong>Votre itinéraire s’affichera ici</strong><small>La carte se mettra à jour dès la sélection des adresses</small></div>
            <img class="route-map-logo" src="assets/logo-ovr-transparent.png" alt="OVR – On Vous Ramène" width="150" height="70">
            <form class="route-form route-form-floating" novalidate>
              <div class="address-field"><label for="route-origin">Adresse de départ</label><input id="route-origin" name="origin" data-address autocomplete="street-address" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="route-origin-suggestions" aria-expanded="false" placeholder="Saisissez une adresse de départ" required><button type="button" class="route-geolocate" data-geolocate aria-label="Utiliser ma position actuelle" title="Utiliser ma position actuelle"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg></button><div class="address-suggestions" id="route-origin-suggestions" role="listbox" aria-label="Suggestions pour l’adresse de départ" hidden></div><small class="address-hint" aria-live="polite">Saisissez au moins 4 caractères, puis choisissez une suggestion.</small></div>
              <div class="address-field"><label for="route-destination">Adresse d’arrivée</label><input id="route-destination" name="destination" data-address autocomplete="street-address" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-controls="route-destination-suggestions" aria-expanded="false" placeholder="Ex. 12 rue de la Paix, Riom" required><div class="address-suggestions" id="route-destination-suggestions" role="listbox" aria-label="Suggestions pour l’adresse d’arrivée" hidden></div><small class="address-hint" aria-live="polite">Saisissez au moins 4 caractères, puis choisissez une suggestion.</small></div>
              <p class="route-status" role="status" aria-live="polite"></p>
              <p class="route-privacy-note">Votre saisie est transmise à Geoapify pour proposer des adresses. L’itinéraire est calculé depuis les suggestions sélectionnées.</p>
            </form>
            <div class="route-result route-result-floating" hidden aria-live="polite"></div>
            <p class="route-attribution-note">Itinéraire routier estimatif · Le temps réel peut varier selon la circulation.</p>
          </div>
        </section>`;
      this.myovrLayout = this.dataset.layout === "myovr";
      if (this.myovrLayout) {
        const heading = this.querySelector(".route-sim-heading");
        heading.querySelector(".eyebrow").replaceChildren("ESTIMEZ VOTRE TRAJET");
        heading.querySelector("h2").textContent = "Où faut-il venir vous chercher ?";
        heading.querySelector(".route-sim-intro").remove();
        this.querySelector("#route-origin").placeholder = "Rue, ville ou lieu";
        this.querySelector("#route-destination").placeholder = "Domicile ou nouvelle adresse";
        this.querySelector(".route-map-placeholder > span").remove();
        const mapFrame = this.querySelector(".route-map-wrap");
        const form = this.querySelector(".route-form");
        const result = this.querySelector(".route-result");
        mapFrame.before(form, result);
        mapFrame.after(this.querySelector(".route-attribution-note"));
        const label = document.createElement("span");
        label.className = "route-map-label";
        label.textContent = "Carte myOVR";
        label.id = "route-home-map-label";
        this.querySelector(".route-map").setAttribute("aria-labelledby", label.id);
        this.querySelector(".route-map").removeAttribute("aria-label");
        mapFrame.append(label);
        const logo = this.querySelector(".route-map-logo");
        logo.src = "/assets/myovr_logo_grandpublic.png";
        logo.alt = "myOVR";
        logo.width = 2079;
        logo.height = 693;
      }
      this.form = this.querySelector("form");
      this.status = this.querySelector(".route-status");
      this.result = this.querySelector(".route-result");
      this.button = this.querySelector(".route-submit");
      this.mapNode = this.querySelector(".route-map");
      this.selectedAddresses = {};
      this.calculationSequence = 0;
      this.currentLocation = null;
      this.suggestionState = {};
      this.result.addEventListener("click", (event) => {
        const bookingLink = event.target.closest("[data-route-booking]");
        if (!bookingLink) return;
        event.preventDefault();
        if (!savePendingTrip(this.lastEstimate)) {
          this.showStatus("Impossible de conserver cette estimation sur cet appareil. Réessayez ou contactez OVR.", "error");
          return;
        }
        const open = async () => {
          try {
            const session = await window.ovrSupabase?.auth?.getSession();
            if (session?.data?.session?.user) {
              const user = session.data.session.user;
              const { data: role, error } = await window.ovrSupabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
              if ((!error && role?.role === "customer") || user.user_metadata?.account_type === "customer") {
                location.assign("/espace-personnel.html?intent=booking");
                return;
              }
              location.assign("/espace-personnel.html?intent=booking");
              return;
            }
          } catch (_) { /* Continue to the customer account portal. */ }
          location.assign("/creation-compte.html?intent=booking");
        };
        void open();
      });
      this.addressInputs = [...this.form.querySelectorAll("[data-address]")];
      this.addressInputs.forEach((input) => this.bindAddressSuggestions(input));
      this.querySelector("[data-geolocate]")?.addEventListener("click", () => this.useCurrentLocation(this.suggestionState.origin));
      this.form.addEventListener("submit", (event) => this.calculate(event));
      this.mapObserver = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          this.mapObserver.disconnect();
          this.loadMap();
        }
      }, { rootMargin: "250px" });
      this.mapObserver.observe(this);
    }

    bindAddressSuggestions(input) {
      const name = input.name;
      const list = this.querySelector(`#${input.getAttribute("aria-controls")}`);
      const hint = input.parentElement.querySelector(".address-hint");
      this.suggestionState[name] = { input, list, hint, timer: null, controller: null, items: [], activeIndex: -1, lastQuery: "" };
      const state = this.suggestionState[name];
      input.addEventListener("input", () => {
        const state = this.suggestionState[name];
        delete this.selectedAddresses[name];
        this.calculationSequence++;
        this.result.hidden = true;
        if (this.myovrLayout) { this.showStatus("", "info"); void this.calculate(); }
        this.clearRoute();
        state.controller?.abort();
        this.closeSuggestions(state);
        const query = input.value.trim();
        if (query.length < 4) {
          state.hint.textContent = "Saisissez au moins 4 caractères, puis choisissez une suggestion.";
          if (name === "origin") { this.renderSuggestions(state); this.showSuggestions(state); }
          return;
        }
        state.hint.textContent = "Recherche de suggestions…";
        clearTimeout(state.timer);
        state.timer = setTimeout(() => this.fetchSuggestions(state, query), 450);
      });
      input.addEventListener("focus", () => {
        const state = this.suggestionState[name];
        if (input.value.trim().length >= 4 && state.lastQuery === input.value.trim() && state.items.length) { this.renderSuggestions(state); this.showSuggestions(state); } else if (name === "origin") { this.renderSuggestions(state); this.showSuggestions(state); }
      });
      input.addEventListener("keydown", (event) => {
        const state = this.suggestionState[name];
        if (state.list.hidden || !state.items.length) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const direction = event.key === "ArrowDown" ? 1 : -1;
          state.activeIndex = state.activeIndex < 0
            ? (direction > 0 ? 0 : state.items.length - 1)
            : (state.activeIndex + direction + state.items.length) % state.items.length;
          this.updateActiveSuggestion(state);
        } else if (event.key === "Enter" && state.activeIndex >= 0) {
          event.preventDefault();
          this.selectSuggestion(state, state.activeIndex);
        } else if (event.key === "Escape") {
          this.closeSuggestions(state);
        }
      });
      list.addEventListener("click", (event) => {
        if (event.target.closest("[data-use-current-location]")) {
          this.useCurrentLocation(state);
          return;
        }
        const option = event.target.closest("[role=option]");
        if (option) this.selectSuggestion(state, Number(option.dataset.index));
      });
      input.addEventListener("blur", () => setTimeout(() => {
        if (!list.contains(document.activeElement)) this.closeSuggestions(this.suggestionState[name]);
      }, 120));
    }

    async fetchSuggestions(state, query) {
      const apiKey = window.OVR_MAP_CONFIG?.apiKey?.trim();
      if (!apiKey) {
        state.hint.textContent = "La recherche d’adresses sera disponible après la configuration du service cartographique.";
        return;
      }
      state.controller?.abort();
      state.controller = new AbortController();
      state.lastQuery = query;
      const params = new URLSearchParams({ text: query, apiKey, ...(!this.myovrLayout && { filter: "countrycode:fr" }), bias: `proximity:${MAP_CENTER[0]},${MAP_CENTER[1]}`, lang: "fr", limit: "5", format: "json" });
      try {
        const response = await fetch(`https://api.geoapify.com/v1/geocode/autocomplete?${params}`, { signal: state.controller.signal });
        if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "Vérifiez la clé Geoapify, l’accès à l’API d’autocomplétion et les domaines autorisés." : response.status === 429 ? "Limite de recherches atteinte. Patientez un instant puis réessayez." : "La recherche d’adresses est momentanément indisponible.");
        const body = await response.json();
        if (state.input.value.trim() !== query) return;
        state.items = (body.results || []).filter((item) =>
          item.lon !== null && item.lon !== undefined && item.lat !== null && item.lat !== undefined &&
          Number.isFinite(Number(item.lon)) && Number.isFinite(Number(item.lat)) &&
          (item.result_type === "building" || item.result_type === "amenity" || Boolean(item.housenumber && item.street))
        );
        state.activeIndex = -1;
        this.renderSuggestions(state);
        if (state.items.length) {
          state.hint.textContent = "Choisissez l’adresse précise dans la liste pour calculer le trajet.";
          this.showSuggestions(state);
        } else {
          state.hint.textContent = "Aucun point précis trouvé. Ajoutez le numéro et la rue, ou saisissez le nom d’un lieu.";
          this.closeSuggestions(state);
        }
      } catch (error) {
        if (error.name === "AbortError") return;
        state.hint.textContent = error.message || "Impossible de charger les suggestions.";
        this.closeSuggestions(state);
      }
    }

    renderSuggestions(state) {
      state.list.replaceChildren();
      if (state.input.name === "origin") {
        const locate = document.createElement("button");
        locate.type = "button";
        locate.className = "address-suggestion address-suggestion-location";
        locate.dataset.useCurrentLocation = "true";
        locate.innerHTML = "<strong>◎ Utiliser ma position actuelle</strong><small>Autoriser la géolocalisation de cet appareil</small>";
        state.list.append(locate);
      }
      state.items.forEach((item, index) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "address-suggestion";
        option.id = `${state.input.id}-option-${index}`;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        option.tabIndex = -1;
        option.dataset.index = String(index);
        const title = document.createElement("strong");
        title.textContent = item.formatted || [item.address_line1, item.address_line2].filter(Boolean).join(", ") || "Adresse";
        const details = document.createElement("small");
        details.textContent = item.result_type === "building" || item.housenumber ? "Adresse précise" : item.result_type === "amenity" ? "Lieu précis" : [item.postcode, item.city || item.town || item.village].filter(Boolean).join(" · ") || "Adresse précise";
        option.append(title, details);
        state.list.append(option);
      });
    }

    showSuggestions(state) {
      if (!state.items.length && state.input.name !== "origin") return;
      state.list.hidden = false;
      state.input.setAttribute("aria-expanded", "true");
    }

    closeSuggestions(state) {
      state.list.hidden = true;
      state.input.setAttribute("aria-expanded", "false");
      state.input.removeAttribute("aria-activedescendant");
      state.activeIndex = -1;
    }

    updateActiveSuggestion(state) {
      [...state.list.querySelectorAll("[role=option]")].forEach((option, index) => {
        const active = index === state.activeIndex;
        option.setAttribute("aria-selected", String(active));
        option.classList.toggle("is-active", active);
      });
      const active = state.list.querySelector(`[data-index="${state.activeIndex}"]`);
      if (active) {
        state.input.setAttribute("aria-activedescendant", active.id);
        active.scrollIntoView({ block: "nearest" });
      }
    }

    selectSuggestion(state, index) {
      const item = state.items[index];
      if (!item) return;
      const label = item.formatted || [item.address_line1, item.address_line2].filter(Boolean).join(", ");
      state.input.value = label;
      this.selectedAddresses[state.input.name] = this.myovrLayout && window.OVR_ROUTE_COVERAGE ? window.OVR_ROUTE_COVERAGE.fromGeoapify(item, label) : { coordinates: [Number(item.lon), Number(item.lat)], label };
      state.hint.textContent = this.myovrLayout ? label : "Adresse sélectionnée.";
      this.closeSuggestions(state);
      this.calculate();
    }

    async useCurrentLocation(state) {
      if (!navigator.geolocation) {
        state.hint.textContent = "La géolocalisation n’est pas disponible sur cet appareil. Vous pouvez saisir l’adresse manuellement.";
        this.showStatus(state.hint.textContent, "info");
        return;
      }
      state.hint.textContent = "Autorisez la localisation pour détecter votre adresse…";
      this.showStatus("Demande d’autorisation de votre position…", "info");
      navigator.geolocation.getCurrentPosition(async (position) => {
        try {
          const apiKey = window.OVR_MAP_CONFIG?.apiKey?.trim();
          if (!apiKey) throw new Error("Le service d’adresse est temporairement indisponible. Saisissez votre départ manuellement.");
          const { latitude, longitude } = position.coords;
          const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude), apiKey, lang: "fr", limit: "1", format: "json" });
          const response = await fetch(`https://api.geoapify.com/v1/geocode/reverse?${params}`);
          if (!response.ok) throw new Error("L’adresse détectée n’a pas pu être convertie. Saisissez votre départ manuellement.");
          const result = (await response.json()).results?.[0];
          if (!result?.formatted) throw new Error("Aucune adresse n’a été trouvée près de votre position. Saisissez-la manuellement.");
          const label = result.formatted;
          state.input.value = label;
          this.selectedAddresses.origin = { label, coordinates: [longitude, latitude] };
          this.currentLocation = [longitude, latitude];
          state.hint.textContent = "Position détectée. Vérifiez ou corrigez l’adresse avant de calculer.";
          this.closeSuggestions(state);
          this.showStatus("Adresse de départ renseignée depuis votre position. Vous pouvez la corriger manuellement.", "success");
          this.calculate();
          void this.loadMap().then(() => {
            if (!this.map || !this.currentLocation || this.selectedAddresses.destination) return;
            this.map.easeTo({ center: this.currentLocation, zoom: 15, duration: reducedMotion.matches ? 0 : 650 });
            this.setCurrentPosition(this.currentLocation);
          }).catch(() => { /* The address is usable without map rendering. */ });
        } catch (error) {
          state.hint.textContent = error.message || "La position n’a pas pu être convertie en adresse. Vous pouvez saisir l’adresse manuellement.";
          this.showStatus(state.hint.textContent, "error");
        }
      }, (error) => {
        const message = error.code === 1 ? "Autorisation de localisation refusée. Vous pouvez saisir l’adresse manuellement." : error.code === 3 ? "La localisation a pris trop de temps. Vous pouvez saisir l’adresse manuellement." : "Position indisponible. Vérifiez les réglages de localisation ou saisissez l’adresse manuellement.";
        state.hint.textContent = message;
        this.showStatus(message, "info");
      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
    }

    setCurrentPosition(coordinates) {
      this.currentPositionMarker?.remove();
      const node = document.createElement("span");
      node.className = "route-current-position";
      node.setAttribute("role", "img");
      node.setAttribute("aria-label", "Votre position actuelle");
      this.currentPositionMarker = new this.maplibre.Marker({ element: node, anchor: "center" }).setLngLat(coordinates).addTo(this.map);
    }

    recenterCurrentPosition() {
      if (!this.currentLocation) return this.useCurrentLocation(this.suggestionState.origin);
      this.map?.easeTo({ center: this.currentLocation, zoom: Math.max(this.map.getZoom(), 14), duration: reducedMotion.matches ? 0 : 500 });
    }

    showMapError(message) {
      const placeholder = this.querySelector(".route-map-placeholder");
      if (placeholder) {
        placeholder.innerHTML = `${this.myovrLayout ? "" : '<span aria-hidden="true">⌖</span>'}<strong>Carte momentanément indisponible</strong><small>${message}</small>`;
        placeholder.classList.add("is-error");
      }
    }

    addRecenterControl() {
      const control = document.createElement("button");
      control.type = "button";
      control.className = "route-map-recenter";
      control.setAttribute("aria-label", "Recentrer la carte sur ma position actuelle");
      control.title = "Recentrer sur ma position";
      control.innerHTML = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"7\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/><path d=\"M12 2v3m0 14v3M2 12h3m14 0h3\"/></svg>";
      control.addEventListener("click", () => this.recenterCurrentPosition());
      this.mapNode.append(control);
    }

    async loadMap() {
      if (this.map) return;
      if (this.mapLoading) return this.mapLoading;
      this.mapLoading = this.initializeMap();
      return this.mapLoading;
    }

    async initializeMap() {
      const apiKey = window.OVR_MAP_CONFIG?.apiKey?.trim();
      if (!apiKey) {
        this.showStatus("Le calcul cartographique sera disponible après la configuration du service de carte.", "info");
        return;
      }
      try {
        this.maplibre = await OvrRouteSimulator.loadMapLibre();
        this.map = new this.maplibre.Map({
          container: this.mapNode,
          style: `https://maps.geoapify.com/v1/styles/${this.myovrLayout ? "dark-matter" : "osm-carto"}/style.json?apiKey=${encodeURIComponent(apiKey)}`,
          center: MAP_CENTER,
          zoom: 10,
          attributionControl: true,
          cooperativeGestures: true
        });
        this.map.addControl(new this.maplibre.NavigationControl({ showCompass: false }), "top-right");
        this.addRecenterControl();
        this.map.on("load", () => { this.mapReady = true; this.mapNode.classList.add("is-loaded"); if (this.currentLocation) this.setCurrentPosition(this.currentLocation); });
        this.map.on("error", (event) => {
          if (event.error?.status === 401 || event.error?.status === 403) this.showMapError("Vous pouvez toujours estimer votre trajet et le réserver sans afficher la carte.");
        });
      } catch (error) {
        this.showMapError("Vous pouvez toujours estimer votre trajet et le réserver sans afficher la carte.");
      }
    }

    static loadMapLibre() {
      if (OvrRouteSimulator.maplibre) return Promise.resolve(OvrRouteSimulator.maplibre);
      if (OvrRouteSimulator.mapLibrePromise) return OvrRouteSimulator.mapLibrePromise;
      OvrRouteSimulator.mapLibrePromise = import(`https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.mjs`).then((library) => {
        const css = document.createElement("link");
        css.rel = "stylesheet";
        css.href = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/maplibre-gl.css`;
        document.head.append(css);
        OvrRouteSimulator.maplibre = library;
        return library;
      });
      return OvrRouteSimulator.mapLibrePromise;
    }

    async calculate(event) {
      event?.preventDefault();
      const origin = this.selectedAddresses.origin;
      const destination = this.selectedAddresses.destination;
      const sequence = ++this.calculationSequence;
      if (this.myovrLayout && (origin || destination)) {
        this.lastEstimate = null;
        this.result.hidden = true;
        this.clearRoute();
        this.mapNode.classList.remove("is-calculating");
        const coverage = window.OVR_ROUTE_COVERAGE;
        const issue = coverage ? await coverage.issue(origin, destination) : 'La zone ne peut pas être vérifiée pour le moment. Réessayez.';
        if (sequence !== this.calculationSequence || !this.isConnected) return;
        if (issue) {
          this.lastEstimate = null;
          this.result.hidden = true;
          this.clearRoute();
          this.mapNode.classList.remove("is-calculating");
          this.showStatus(issue, "error");
          return;
        }
      }
      if (!origin || !destination) return;
      const apiKey = window.OVR_MAP_CONFIG?.apiKey?.trim();
      if (!apiKey) {
        this.showStatus("Le simulateur n’est pas encore configuré. Réessayez ultérieurement ou réservez directement en ligne.", "error");
        return;
      }
      this.result.hidden = true;
      this.showStatus("Calcul de votre itinéraire…", "info");
      this.mapNode.classList.add("is-calculating");
      try {
        const mapLoad = this.loadMap();
        const [, route] = await Promise.all([loadRoutePricing(), this.getRoute(origin, destination, apiKey)]);
        if (sequence !== this.calculationSequence || !this.isConnected) return;
        this.renderResult(origin, destination, route);
        this.showStatus("Itinéraire calculé. Vous pouvez continuer sans le fond de carte.", "success");
        void mapLoad.then(() => {
          if (!this.map || sequence !== this.calculationSequence || !this.isConnected) return;
          const draw = () => {
            if (sequence !== this.calculationSequence || !this.isConnected) return;
            try {
              this.displayRoute(origin, destination, route);
              this.showStatus("Itinéraire actualisé à partir des données cartographiques.", "success");
            } catch {
              this.showMapError("Vous pouvez toujours estimer votre trajet et le réserver sans afficher la carte.");
            }
          };
          if (this.mapReady) draw(); else this.map.once("load", draw);
        }).catch(() => { /* The result and booking link are already available. */ });
      } catch (error) {
        if (sequence !== this.calculationSequence) return;
        const message = error instanceof TypeError
          ? "La recherche n’a pas abouti. Vérifiez votre connexion et réessayez."
          : error.message || "Impossible de calculer cet itinéraire. Vérifiez les adresses saisies.";
        this.showStatus(message, "error");
      } finally {
        if (sequence === this.calculationSequence) this.mapNode.classList.remove("is-calculating");
      }
    }

    clearRoute() {
      const source = this.map?.getSource("ovr-route");
      if (source) source.setData({ type: "FeatureCollection", features: [] });
      this.startMarker?.remove(); this.endMarker?.remove(); this.carMarker?.remove();
      this.startMarker = this.endMarker = this.carMarker = null;
      if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    }

    async getRoute(origin, destination, token) {
      const waypoints = `${origin.coordinates[1]},${origin.coordinates[0]}|${destination.coordinates[1]},${destination.coordinates[0]}`;
      const params = new URLSearchParams({ waypoints, mode: "drive", format: "geojson", apiKey: token });
      const response = await fetch(`https://api.geoapify.com/v1/routing?${params}`);
      if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "La clé Geoapify est invalide ou le domaine n’est pas autorisé." : "Le calcul d’itinéraire est momentanément indisponible.");
      const body = await response.json();
      const feature = body.features?.[0];
      const properties = feature?.properties;
      const lines = feature?.geometry?.type === "LineString" ? [feature.geometry.coordinates] : feature?.geometry?.coordinates;
      const coordinates = Array.isArray(lines) ? lines.flat().filter((point) => Array.isArray(point) && point.length >= 2) : [];
      if (!coordinates.length || !Number.isFinite(properties?.time) || !Number.isFinite(properties?.distance)) {
        throw new Error("Aucun itinéraire routier n’a été trouvé entre ces deux adresses.");
      }
      return { geometry: { type: "LineString", coordinates }, duration: properties.time, distance: properties.distance };
    }

    displayRoute(origin, destination, route) {
      const sourceData = { type: "Feature", properties: {}, geometry: route.geometry };
      const apply = () => {
        const source = this.map.getSource("ovr-route");
        if (source) source.setData(sourceData);
        else {
          this.map.addSource("ovr-route", { type: "geojson", data: sourceData });
          this.map.addLayer({ id: "ovr-route-casing", type: "line", source: "ovr-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": this.myovrLayout ? "#101f2e" : "#210B4D", "line-width": this.myovrLayout ? 9 : 10, "line-opacity": this.myovrLayout ? .94 : .9 } });
          this.map.addLayer({ id: "ovr-route-line", type: "line", source: "ovr-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": this.myovrLayout ? "#6deaf4" : "#35E7F2", "line-width": this.myovrLayout ? 4.5 : 5, "line-opacity": this.myovrLayout ? .98 : .95 } });
        }
      };
      if (!this.mapReady) this.map.once("load", apply); else apply();
      const bounds = new this.maplibre.LngLatBounds(origin.coordinates, origin.coordinates);
      bounds.extend(destination.coordinates);
      route.geometry.coordinates.forEach((point) => bounds.extend(point));
      // Reserve the floating form and estimate panels so the route stays visible behind them.
      const mobile = window.matchMedia("(max-width: 700px)").matches;
      const mapRect = this.map.getContainer().getBoundingClientRect();
      const formRect = this.querySelector(".route-form-floating").getBoundingClientRect();
      const resultRect = this.result.getBoundingClientRect();
      const padding = this.myovrLayout ? { top: 44, right: 48, bottom: 52, left: 48 } : mobile
        ? {
            top: Math.ceil(Math.max(24, formRect.bottom - mapRect.top + 18)),
            right: 18,
            bottom: Math.ceil(Math.max(24, mapRect.bottom - resultRect.top + 18)),
            left: 18,
          }
        : {
            top: Math.ceil(Math.max(24, formRect.bottom - mapRect.top + 18)),
            right: 24,
            bottom: 24,
            left: Math.ceil(Math.max(formRect.right, resultRect.right) - mapRect.left + 18),
          };
      this.map.fitBounds(bounds, { padding, maxZoom: 14, duration: reducedMotion.matches ? 0 : this.myovrLayout ? 650 : 900 });
      this.setPoint("ovr-start", origin.coordinates, "D", "Départ");
      this.setPoint("ovr-end", destination.coordinates, "A", "Arrivée");
      this.animateCar(route.geometry.coordinates);
    }

    setPoint(id, coordinates, text, label) {
      this[id === "ovr-start" ? "startMarker" : "endMarker"]?.remove();
      const node = document.createElement("div");
      node.className = `route-map-marker route-map-marker-${id === "ovr-start" ? "start" : "end"}`;
      const markerText = document.createElement("span");
      markerText.textContent = text;
      node.append(markerText);
      node.setAttribute("aria-label", label);
      node.title = label;
      this[`${id === "ovr-start" ? "start" : "end"}Marker`] = new this.maplibre.Marker({ element: node, anchor: "center" }).setLngLat(coordinates).addTo(this.map);
    }

    animateCar(coords) {
      if (this.myovrLayout) return this.animateMyovrCar(coords);
      this.carMarker?.remove();
      const car = document.createElement("div");
      car.className = "route-car-marker";
      car.setAttribute("aria-label", "Véhicule OVR sur l’itinéraire");
      car.innerHTML = `<svg viewBox="0 0 34 56" aria-hidden="true"><path d="m8 47-3-7V18l3-9c.7-2.2 2.1-3.5 4.4-3.5h9.2c2.3 0 3.7 1.3 4.4 3.5l3 9v22l-3 7z" fill="#7028E8" stroke="#fff" stroke-width="2"/><path d="m9 18 2.5-8h10l2.5 8v9H9z" fill="#35E7F2"/><path d="M6 18h4v7H6m18-7h4v7h-4m-18 13h4v7H6m18-7h4v7h-4" fill="#210B4D" stroke="#fff" stroke-width="1.5"/><text x="17" y="34" text-anchor="middle" font-size="6" font-weight="900" fill="#fff">OVR</text></svg>`;
      this.carMarker = new this.maplibre.Marker({ element: car, anchor: "center", rotationAlignment: "map" }).setLngLat(coords[0]).addTo(this.map);
      if (reducedMotion.matches || coords.length < 2) return;
      const cumulative = [0];
      for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + haversine(coords[i - 1], coords[i]));
      const total = cumulative[cumulative.length - 1];
      if (!total) return;
      let start;
      const tick = (now) => {
        if (!this.isConnected || !this.carMarker) return;
        start ??= now;
        const progress = ((now - start) % 18000) / 18000;
        const target = progress * total;
        let i = 1;
        while (i < cumulative.length - 1 && cumulative[i] < target) i++;
        const segment = cumulative[i] - cumulative[i - 1];
        const ratio = segment ? (target - cumulative[i - 1]) / segment : 0;
        const a = coords[i - 1], b = coords[i];
        const point = [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
        const bearing = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
        this.carMarker.setLngLat(point).setRotation(bearing);
        this.animationFrame = requestAnimationFrame(tick);
      };
      this.animationFrame = requestAnimationFrame(tick);
    }

    animateMyovrCar(coordinates) {
      if (!coordinates || coordinates.length < 2 || !this.maplibre) return;
      if (this.animationFrame) cancelAnimationFrame(this.animationFrame); this.carMarker?.remove();
      const element = document.createElement('span');
      element.className = "route-car-marker";
      element.setAttribute('aria-hidden', 'true');
      const car = document.createElement('img');
      car.src = '/assets/myovr-route-car.svg';
      car.alt = '';
      element.append(car);
      const segments = [];
      let total = 0;
      for (let i = 1; i < coordinates.length; i++) {
        const a = coordinates[i - 1], b = coordinates[i];
        const east = (b[0] - a[0]) * Math.cos((a[1] + b[1]) * Math.PI / 360);
        const north = b[1] - a[1];
        const distance = Math.hypot(east, north);
        if (!distance) continue;
        segments.push({ a, b, distance, start: total, bearing: Math.atan2(east, north) * 180 / Math.PI });
        total += distance;
      }
      if (!segments.length) return;
      let rotation = segments[0].bearing;
      this.carMarker = new this.maplibre.Marker({ element, anchor: 'center', rotationAlignment: 'map' })
        .setLngLat(coordinates[0]).setRotation(rotation).addTo(this.map);
      const place = (progress, smooth = true) => {
        const travelled = progress * total;
        let low = 0, high = segments.length - 1;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (segments[mid + 1].start <= travelled) low = mid + 1; else high = mid;
        }
        const { a, b, distance, start, bearing } = segments[low];
        const f = (travelled - start) / distance;
        const turn = ((bearing - rotation + 180) % 360 + 360) % 360 - 180;
        rotation = smooth ? rotation + turn * .22 : bearing;
        this.carMarker.setLngLat([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]).setRotation(rotation);
      };
      if (reducedMotion.matches) { place(.5, false); return; }
      const duration = 18000, started = performance.now();
      const step = (now) => {
        if (!this.carMarker || !this.map || !this.isConnected) return;
        if (reducedMotion.matches) { place(.5, false); car.style.opacity = '1'; this.animationFrame = 0; return; }
        const progress = ((now - started) % duration) / duration;
        place(progress, progress > .02);
        car.style.opacity = String(Math.min(1, progress * 40, (1 - progress) * 40));
        this.animationFrame = requestAnimationFrame(step);
      };
      this.animationFrame = requestAnimationFrame(step);
    }

    renderResult(origin, destination, route) {
      const minutes = route.duration / 60;
      const roundedMinutes = Math.ceil(minutes);
      const distance = route.distance / 1000;
      const quote = getRouteQuote(route.duration);
      const eligible = minutes < 50;
      this.lastEstimate = {
        origin: origin.label,
        destination: destination.label,
        originCoordinates: origin.coordinates,
        destinationCoordinates: destination.coordinates,
        routeGeometry: route.geometry,
        durationSeconds: route.duration,
        distanceMeters: route.distance,
        amountCents: quote.amountCents,
      };
      const priceText = `<div class="route-stat"><small>Prix estimatif</small><strong>${quote.label}</strong></div>`;
      if (this.myovrLayout) {
        this.result.innerHTML = `
          <span class="route-home-amount-label">Montant du trajet</span>
          <strong class="route-home-amount">${quote.label}</strong>
          <span class="route-home-metrics">${distance.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km · ${roundedMinutes} min</span>
          <dl class="route-home-address-summary">
            <div><dt>Adresse de départ</dt><dd>${escapeHtml(origin.label)}</dd></div>
            <div><dt>Adresse d’arrivée</dt><dd>${escapeHtml(destination.label)}</dd></div>
          </dl>
          ${eligible ? `<a class="button button-primary route-booking" data-route-booking href="espace-personnel.html?intent=booking">Commander la course <span aria-hidden="true">→</span></a>` : `<p class="route-home-ineligible">Notre service ne couvre malheureusement pas encore cette zone.</p>`}
        `;
        this.result.hidden = false;
        return;
      }
      this.result.innerHTML = `
        <div class="route-addresses"><p><span>Départ</span>${escapeHtml(origin.label)}</p><p><span>Arrivée</span>${escapeHtml(destination.label)}</p></div>
        <div class="route-stats"><div class="route-stat"><small>Distance routière</small><strong>${distance.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km</strong></div><div class="route-stat"><small>Durée estimée</small><strong>${roundedMinutes} min</strong></div>${priceText}</div>
        <p class="route-eligibility ${eligible ? "is-eligible" : "is-ineligible"}">${eligible ? "Bonne nouvelle ! Votre course est éligible au service OVR." : "Notre service ne couvre malheureusement pas encore cette zone."}</p>
        ${eligible ? `<a class="button button-primary route-booking" data-route-booking href="espace-personnel.html?intent=booking">Réserver mon trajet <span aria-hidden="true">↗</span></a>` : ""}`;
      this.result.hidden = false;
    }

    showStatus(message, type) {
      this.status.textContent = message;
      this.status.dataset.type = type;
    }

    disconnectedCallback() {
      this.mapObserver?.disconnect();
      Object.values(this.suggestionState || {}).forEach((state) => {
        clearTimeout(state.timer);
        state.controller?.abort();
      });
      if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
      this.map?.remove();
    }
  }

  function haversine(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b[1] - a[1]) * rad;
    const dLon = (b[0] - a[0]) * rad;
    const lat1 = a[1] * rad, lat2 = b[1] * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
  }

  if (!customElements.get("ovr-route-simulator")) customElements.define("ovr-route-simulator", OvrRouteSimulator);
})();
