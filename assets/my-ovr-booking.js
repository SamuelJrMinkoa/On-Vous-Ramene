(() => {
  const form = document.getElementById('myovr-booking-form');
  const layout = document.getElementById('myovr-booking-layout');
  if (!form || !layout) return;

  const client = window.ovrSupabase;
  const key = () => window.OVR_MAP_CONFIG?.apiKey?.trim();
  const mapStyle = 'dark-matter'; // Visual basemap only; keep geocoding, routing and pricing unchanged.
  const inputs = { origin: form.elements.origin, destination: form.elements.destination };
  const chosen = {};
  const tripSummary = form.querySelector('#myovr-trip-selected-addresses');
  const tripLink = form.querySelector('#myovr-trip-open-simulation');
  const tripOrigin = form.querySelector('#myovr-trip-summary-origin');
  const tripDestination = form.querySelector('#myovr-trip-summary-destination');
  const keysSection = form.querySelector('#myovr-keys-address-section');
  const keysAddress = form.elements.key_pickup_address;
  const keysContact = form.elements.key_pickup_contact;
  // These values are enforced by the already deployed consent RPC.
  const TERMS_VERSION = 'cgv-ovr-experimentation-2026-11-v1';
  const PRIVACY_VERSION = 'privacy-ovr-2026-12-v1';
  const bookingIntent = new URLSearchParams(location.search).get('intent') === 'booking';
  const pendingTripKey = 'ovr-pending-trip';
  let user, profile, favorites = [], vehicles = [], map, maplibre, mapLoading, points = null;
  let currentLocation = null, currentPositionMarker = null, startMarker = null, endMarker = null, routeCarMarker = null, routeCarFrame = 0;
  let routeController = null, routeTimer = null, routeSequence = 0, realtimeChannel = null;
  let isSubmitting = false, confirmedQuoteCents = null;
  let bookingStep = 1, resetBookingSteps;

  const note = (text, error = false) => {
    const node = document.getElementById('myovr-booking-notice');
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('is-error', error);
  };
  let coverageError = '';
  const coverageAlert = document.getElementById('myovr-coverage-notice');
  function showCoverage(text) {
    coverageError = text;
    if (!coverageAlert) return;
    coverageAlert.hidden = !text;
    coverageAlert.textContent = text;
  }
  const checkCoverage = (origin, destination) => window.OVR_ROUTE_COVERAGE?.issue(origin, destination)
    ?? Promise.resolve('La zone ne peut pas être vérifiée pour le moment. Réessayez.');
  const locatedAddress = point => window.OVR_ROUTE_COVERAGE?.fromGeoapify(point)
    ?? { label: point.formatted, coordinates: [Number(point.lon), Number(point.lat)] };
  const message = (text) => {
    const node = document.getElementById('myovr-booking-consent-note');
    if (node) node.textContent = text || '';
  };
  const endpoint = (coordinate) => `${coordinate[1]},${coordinate[0]}`;
  const serviceType = () => form.querySelector('[name="service_type"]:checked')?.value || 'personal_return';
  const onlineOption = form.querySelector('[data-myovr-online-option]');
  const onlineInput = onlineOption?.querySelector('input');
  const selectedPayment = () => form.querySelector('[name="payment_method"]:checked')?.value;
  let stripeAvailable = false;
  function refreshOnlineOption() {
    if (!onlineOption || !onlineInput) return;
    const cents = points?.quote?.amountCents;
    const enabled = stripeAvailable && serviceType() === 'personal_return' && Number.isInteger(cents) && cents >= 50;
    onlineOption.hidden = !enabled;
    onlineOption.style.display = enabled ? '' : 'none';
    onlineInput.disabled = !enabled;
    if (!enabled) onlineInput.checked = false;
  }
  async function checkOnlineAvailability() {
    const owner = user?.id;
    const stripe = window.MyOVRStripeCheckout;
    if (!owner || !stripe?.available) return;
    const enabled = await stripe.available(client, owner);
    if (user?.id !== owner) return;
    stripeAvailable = enabled;
    updateSubmitState();
  }
  const parisParts = (date = new Date()) => {
    const parts = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  };
  const parisDateValue = (date = new Date()) => { const p = parisParts(date); return `${p.year}-${p.month}-${p.day}`; };
  function parisInstant(dateValue, timeValue) {
    const [year, month, day] = dateValue.split('-').map(Number);
    const [hour, minute] = timeValue.split(':').map(Number);
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    let instant = wanted;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const p = parisParts(new Date(instant));
      const observed = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
      const delta = wanted - observed;
      if (!delta) break;
      instant += delta;
    }
    const result = new Date(instant);
    const final = parisParts(result);
    if (`${final.year}-${final.month}-${final.day}` !== dateValue || `${final.hour}:${final.minute}` !== timeValue) return null;
    return result;
  }
  function refreshPickupTimes() {
    const dateInput = form.elements.pickup_date;
    const timeSelect = form.elements.pickup_time;
    const previous = timeSelect.value;
    timeSelect.replaceChildren(new Option('Choisir une heure', ''));
    if (!dateInput.value) return;
    const earliest = Date.now() + 2 * 60 * 60 * 1000;
    for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
      const value = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      const instant = parisInstant(dateInput.value, value);
      const option = new Option(value, value);
      if (!instant || instant.getTime() < earliest) option.disabled = true;
      timeSelect.add(option);
    }
    if (previous && [...timeSelect.options].some((option) => option.value === previous && !option.disabled)) timeSelect.value = previous;
  }
  function selectedPickupInstant() {
    if (!form.elements.pickup_date.value || !form.elements.pickup_time.value) return null;
    return parisInstant(form.elements.pickup_date.value, form.elements.pickup_time.value);
  }
  function updateBookingRecap() {
    const list = form.querySelector('[data-booking-recap]'); if (!list) return;
    const pickup = selectedPickupInstant();
    const vehicle = vehicles.find((entry) => entry.id === form.elements.vehicle_id.value);
    const method = selectedPayment();
    const methodLabel = method === 'online_card' ? 'Carte bancaire en ligne (Stripe)' : method === 'cash_on_site' ? 'Espèces sur place' : 'À sélectionner';
    const action = form.querySelector('[data-booking-submit] span:first-child');
    if (action) action.textContent = method === 'online_card' ? 'Continuer vers le paiement Stripe' : 'Commander mon chauffeur';
    const price = points?.quote?.label || document.getElementById('myovr-route-price')?.textContent?.trim() || 'À calculer';
    const entries = [['Prise en charge', chosen.origin?.label || 'À renseigner'], ['Destination', chosen.destination?.label || 'À renseigner'], ['Date et heure', pickup ? pickup.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : 'À renseigner'], ['Durée et distance estimées', points ? `${Math.ceil(points.duration / 60)} min · ${(points.distance / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km` : 'À calculer'], ['Véhicule', vehicle ? [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ') || vehicle.label : 'À sélectionner'], ['Tarif total', price], ['Moyen de paiement', methodLabel]];
    if (serviceType() === 'vehicle_only') entries.splice(2, 0, ['Adresse de récupération des clés', keysAddress?.value.trim() || 'À renseigner'], ['Personne qui remettra les clés', keysContact?.value.trim() || 'À renseigner']);
    list.replaceChildren(...entries.map(([label, value]) => { const dt=document.createElement('dt'); dt.textContent=label; const dd=document.createElement('dd'); dd.textContent=value; return [dt,dd]; }).flat());
  }
  function updateSubmitPrice() {
    const amount = form.querySelector('[data-booking-total]');
    if (!amount) return;
    const source = document.getElementById('myovr-route-price');
    amount.textContent = source?.textContent?.trim() || 'Estimation';
    amount.classList.toggle('is-estimated', Boolean(points?.quote?.label));
  }
  function syncTripSummary() {
    const hasAddresses = Boolean(chosen.origin && chosen.destination);
    if (!tripSummary || !tripLink || !tripOrigin || !tripDestination) return;
    const hasEstimate = Boolean(points?.quoteReady);
    tripSummary.hidden = !hasAddresses || !hasEstimate;
    tripLink.closest('.myovr-booking-trip-addresses')?.classList.toggle('is-estimate-required', !hasEstimate);
    tripOrigin.textContent = hasAddresses ? chosen.origin.label : '';
    tripDestination.textContent = hasAddresses ? chosen.destination.label : '';
    tripLink.textContent = points?.quoteReady ? 'Modifier le trajet dans l’accueil' : 'Estimer mon trajet sur la carte';
  }
  function updateSubmitState() {
    refreshOnlineOption();
    syncTripSummary();
    updateSubmitPrice();
    updateBookingRecap();
    form.querySelector('[data-booking-submit]').disabled = isSubmitting || Boolean(bookingIssue());
  }
  function bookingIssue(includePayment = true) {
    const items = [
      [coverageError, tripLink, coverageError],
      [!chosen.origin || !chosen.destination, tripLink, 'Estimez votre trajet sur la carte de l’accueil avant de continuer.'],
      [!points, tripLink, 'L’itinéraire est en cours de calcul ou indisponible. Vérifiez le trajet dans l’accueil.'],
      [!vehicles.length, form.querySelector('[data-myovr-view="vehicles"]'), 'Ajoutez d’abord un véhicule dans « Mes véhicules ».'],
      [!form.elements.vehicle_id.value, form.elements.vehicle_id, 'Sélectionnez le véhicule qui sera pris en charge.'],
      [serviceType() === 'vehicle_only' && !keysAddress?.value.trim(), keysAddress, 'Indiquez à quelle adresse récupérer les clés de la voiture.'],
      [serviceType() === 'vehicle_only' && !keysContact?.value.trim(), keysContact, 'Indiquez qui remettra les clés au chauffeur.'],
      [!form.elements.pickup_date.value, form.elements.pickup_date, 'Choisissez une date de récupération.'],
      [!form.elements.pickup_time.value, form.elements.pickup_time, 'Choisissez une heure de récupération.'],
      [!form.elements.terms_accepted.checked, form.elements.terms_accepted, 'Acceptez les Conditions générales de vente pour continuer.'],
      [!form.elements.privacy_accepted.checked, form.elements.privacy_accepted, 'Acceptez la Politique de confidentialité pour continuer.'],
    ];
    if (includePayment) items.push([!selectedPayment(), form.querySelector('.myovr-payment-options'), 'Choisissez un moyen de paiement.']);
    const missing = items.find(([condition]) => condition);
    if (missing) return { field: missing[1], message: missing[2] };
    const pickup = selectedPickupInstant();
    if (!pickup || pickup.getTime() < Date.now() + 2 * 60 * 60 * 1000) return { field: form.elements.pickup_date, message: 'Choisissez un créneau au moins deux heures à l’avance.' };
    return null;
  }
  function reportBookingIssue(issue) {
    note(issue.message, true);
    const field = issue.field;
    field?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    if (field && typeof field.focus === 'function') field.focus({ preventScroll: true });
    if (field?.type === 'checkbox') message(issue.message);
  }
  function setupBookingSteps() {
    const details = form.querySelector('.myovr-booking-details');
    const payment = details?.querySelector('.myovr-payment-options');
    const recap = details?.querySelector('.myovr-booking-recap');
    const actions = details?.querySelector('.myovr-booking-actions');
    if (!details || !payment || !recap || !actions || details.querySelector('[data-booking-step]')) return;
    const original = [...details.children];
    const paymentIndex = original.indexOf(payment);
    const recapIndex = original.indexOf(recap);
    const stepOne = document.createElement('section'); stepOne.className = 'myovr-booking-step'; stepOne.dataset.bookingStep = '1';
    const stepTwo = document.createElement('section'); stepTwo.className = 'myovr-booking-step'; stepTwo.dataset.bookingStep = '2';
    const stepThree = document.createElement('section'); stepThree.className = 'myovr-booking-step'; stepThree.dataset.bookingStep = '3';
    const headings = [
      ['Étape 1 sur 3', 'Préparez votre course'],
      ['Étape 2 sur 3', 'Choisissez votre moyen de paiement'],
      ['Étape 3 sur 3', 'Vérifiez votre réservation'],
    ];
    [stepOne, stepTwo, stepThree].forEach((section, index) => {
      const heading = document.createElement('div'); heading.className = 'myovr-booking-step-heading';
      const eyebrow = document.createElement('p'); eyebrow.className = 'myovr-eyebrow'; eyebrow.textContent = headings[index][0];
      const title = document.createElement('h2'); title.textContent = headings[index][1];
      const progress = document.createElement('div'); progress.className = 'myovr-booking-progress'; progress.setAttribute('role', 'progressbar'); progress.setAttribute('aria-valuemin', '1'); progress.setAttribute('aria-valuemax', '3'); progress.setAttribute('aria-valuenow', String(index + 1));
      const fill = document.createElement('span'); fill.style.width = `${((index + 1) / 3) * 100}%`; progress.append(fill);
      heading.append(eyebrow, title, progress); section.append(heading);
    });
    original.forEach((node, index) => {
      if (index < paymentIndex) stepOne.append(node);
      else if (index < recapIndex) stepTwo.append(node);
      else stepThree.append(node);
    });
    const makeNavigation = (backLabel, nextLabel, target) => {
      const nav = document.createElement('div'); nav.className = 'myovr-booking-step-actions';
      if (backLabel) { const back = document.createElement('button'); back.type = 'button'; back.className = 'myovr-button myovr-button-secondary'; back.textContent = backLabel; back.dataset.bookingBack = 'true'; nav.append(back); }
      const next = document.createElement('button'); next.type = 'button'; next.className = 'myovr-button myovr-button-bright'; next.textContent = nextLabel; next.dataset.bookingNext = String(target); nav.append(next);
      return nav;
    };
    stepOne.append(makeNavigation('', 'Continuer la réservation →', 2));
    stepTwo.append(makeNavigation('← Retour', 'Finaliser ma commande →', 3));
    const finalBack = document.createElement('button'); finalBack.type = 'button'; finalBack.className = 'myovr-button myovr-button-secondary'; finalBack.textContent = '← Modifier le paiement'; finalBack.dataset.bookingBack = 'true'; stepThree.prepend(finalBack);
    const submit = stepThree.querySelector('[data-booking-submit]');
    if (submit) { submit.querySelector('span:first-child').textContent = 'Commander mon chauffeur'; submit.querySelector('span:last-child').textContent = '→'; }
    details.append(stepOne, stepTwo, stepThree);
    resetBookingSteps = () => showStep(1, false);
    function showStep(step, scroll = true) {
      bookingStep = Math.max(1, Math.min(3, step));
      details.querySelectorAll('[data-booking-step]').forEach((section) => { section.hidden = Number(section.dataset.bookingStep) !== bookingStep; });
      refreshOnlineOption(); updateBookingRecap(); updateSubmitPrice();
      if (bookingStep === 2) void checkOnlineAvailability();
      if (scroll) details.querySelector(`[data-booking-step="${bookingStep}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    details.addEventListener('click', (event) => {
      const back = event.target.closest('[data-booking-back]');
      const next = event.target.closest('[data-booking-next]');
      if (back) { showStep(bookingStep - 1); return; }
      if (!next) return;
      const target = Number(next.dataset.bookingNext);
      if (bookingStep === 1) {
        const issue = bookingIssue(false);
        if (issue) { reportBookingIssue(issue); return; }
      }
      if (bookingStep === 2 && !form.querySelector('[name="payment_method"]:checked')) {
        const issue = { field: payment, message: 'Choisissez un moyen de paiement.' }; reportBookingIssue(issue); return;
      }
      showStep(target);
    });
    showStep(1, false);
  }
  function marker(coordinates, title, kind = 'favorite') {
    if (!map || !maplibre) return null;
    const node = document.createElement('span');
    node.className = `myovr-map-marker ${kind}`;
    node.textContent = kind === 'home' ? '⌂' : kind === 'work' ? '▣' : kind === 'start' ? 'D' : kind === 'end' ? 'A' : '★';
    node.title = title;
    return new maplibre.Marker({ element: node }).setLngLat(coordinates).addTo(map);
  }
  function loadMap() {
    if (map) return Promise.resolve();
    if (!mapLoading) mapLoading = initializeMap().finally(() => { mapLoading = null; });
    return mapLoading;
  }
  async function initializeMap() {
    if (!key()) throw new Error('La carte Geoapify n’est pas configurée. Contactez OVR.');
    maplibre = await import('https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.mjs');
    if (!document.querySelector('link[data-myovr-maplibre]')) {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.css'; css.dataset.myovrMaplibre = 'true'; document.head.append(css);
    }
    map = new maplibre.Map({ container: 'myovr-booking-map', style: `https://maps.geoapify.com/v1/styles/${mapStyle}/style.json?apiKey=${encodeURIComponent(key())}`, center: [3.087, 45.777], zoom: 10, cooperativeGestures: true });
    map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
    const recenter = document.createElement('button'); recenter.type = 'button'; recenter.className = 'myovr-map-recenter'; recenter.title = 'Recentrer sur ma position'; recenter.setAttribute('aria-label', 'Recentrer la carte sur ma position actuelle');
    recenter.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
    recenter.addEventListener('click', () => currentLocation ? map.easeTo({ center: currentLocation, zoom: Math.max(map.getZoom(), 14), duration: 450 }) : useCurrentLocation());
    document.getElementById('myovr-booking-map').append(recenter);
    map.on('load', () => {
      const saved = [...favorites];
      if (profile?.home_address && !saved.some((entry) => entry.category === 'home')) saved.push({ label: 'Mon domicile', address: profile.home_address, category: 'home' });
      if (profile?.work_address && !saved.some((entry) => entry.category === 'work')) saved.push({ label: 'Mon travail', address: profile.work_address, category: 'work' });
      saved.forEach((favorite) => {
        if (Number.isFinite(favorite.longitude) && Number.isFinite(favorite.latitude)) marker([favorite.longitude, favorite.latitude], favorite.label, favorite.category);
        else if (favorite.address) resolve(favorite.address).then((point) => marker(point.coordinates, favorite.label, favorite.category)).catch(() => {});
      });
      if (points?.geometry) tryDrawRoute(points);
    });
    map.on('error', (event) => { if ([401, 403].includes(event.error?.status)) note('Geoapify refuse la clé pour la carte. Vérifiez le domaine autorisé.', true); });
  }
  async function resolve(text) {
    const url = new URL('https://api.geoapify.com/v1/geocode/search');
    url.search = new URLSearchParams({ text, apiKey: key(), bias: 'proximity:3.087,45.777', lang: 'fr', limit: '1', format: 'json' });
    const response = await fetch(url);
    if (!response.ok) throw new Error('Cette adresse ne peut pas être localisée.');
    const point = (await response.json()).results?.[0];
    if (!point) throw new Error('Adresse introuvable.');
    return locatedAddress(point);
  }
  function setCurrentPosition(coordinates) {
    currentPositionMarker?.remove();
    const node = document.createElement('span'); node.className = 'myovr-map-marker current-position'; node.setAttribute('aria-label', 'Votre position actuelle');
    currentPositionMarker = new maplibre.Marker({ element: node, anchor: 'center' }).setLngLat(coordinates).addTo(map);
  }
  async function scheduleCalculate() {
    clearTimeout(routeTimer); routeController?.abort();
    const sequence = ++routeSequence;
    points = null; confirmedQuoteCents = null; updateSubmitState();
    const result = document.getElementById('myovr-route-result');
    const estimateCta = document.getElementById('myovr-estimate-booking-cta');
    if (estimateCta) estimateCta.hidden = true;
    result?.classList.remove('is-calculating', 'is-ready');
    const estimate = document.getElementById('myovr-booking-estimate');
    const price = document.getElementById('myovr-route-price');
    if (price) price.textContent = 'Estimation';
    updateSubmitPrice();
    if (estimate) estimate.textContent = 'Saisissez vos deux adresses';
    clearRoute();
    showCoverage('');
    if (!chosen.origin && !chosen.destination) return;
    const issue = await checkCoverage(chosen.origin, chosen.destination);
    if (sequence !== routeSequence) return;
    if (issue) { showCoverage(issue); updateSubmitState(); return; }
    if (!chosen.origin || !chosen.destination) return;
    result?.classList.add('is-calculating');
    if (estimate) estimate.textContent = 'Calcul de l’itinéraire…';
    routeTimer = setTimeout(() => calculateRoute(sequence), 200);
  }
  function clearRoute() {
    if (routeCarFrame) cancelAnimationFrame(routeCarFrame); routeCarFrame = 0; routeCarMarker?.remove(); routeCarMarker = null;
    document.querySelector('.myovr-map-stage')?.classList.remove('has-route');
    if (!map || !map.getSource('myovr-route')) return;
    map.getSource('myovr-route').setData({ type: 'FeatureCollection', features: [] });
    startMarker?.remove(); endMarker?.remove(); startMarker = null; endMarker = null;
  }
  function animateRouteCar(coordinates) {
    if (!coordinates || coordinates.length < 2 || !maplibre) return;
    if (routeCarFrame) cancelAnimationFrame(routeCarFrame); routeCarMarker?.remove();
    const element = document.createElement('span');
    element.className = 'myovr-route-car';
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
    routeCarMarker = new maplibre.Marker({ element, anchor: 'center', rotationAlignment: 'map' })
      .setLngLat(coordinates[0]).setRotation(rotation).addTo(map);
    function place(progress, smooth = true) {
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
      routeCarMarker.setLngLat([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]).setRotation(rotation);
    }
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduceMotion.matches) { place(.5, false); return; }
    const duration = 18000, started = performance.now();
    const step = (now) => {
      if (!routeCarMarker || !map) return;
      if (reduceMotion.matches) { place(.5, false); car.style.opacity = '1'; routeCarFrame = 0; return; }
      const progress = ((now - started) % duration) / duration;
      place(progress, progress > .02);
      car.style.opacity = String(Math.min(1, progress * 40, (1 - progress) * 40));
      routeCarFrame = requestAnimationFrame(step);
    };
    routeCarFrame = requestAnimationFrame(step);
  }
  function drawRoute(route) {
    if (!map || !maplibre) return;
    const rawGeometry = route.geometry;
    const paths = rawGeometry?.type === 'LineString' ? [rawGeometry.coordinates] : rawGeometry?.type === 'MultiLineString' ? rawGeometry.coordinates : [];
    const coordinates = paths.flat(1).filter((point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])) && Math.abs(Number(point[0])) <= 180 && Math.abs(Number(point[1])) <= 90).map((point) => [Number(point[0]), Number(point[1])]);
    if (coordinates.length < 2) throw new Error('L’itinéraire Geoapify ne contient pas assez de points pour afficher le trajet.');
    const geometry = { type: 'LineString', coordinates };
    const data = { type: 'Feature', properties: {}, geometry };
    const apply = () => {
      const source = map.getSource('myovr-route');
      if (!source) map.addSource('myovr-route', { type: 'geojson', data });
      else source.setData(data);
      if (!map.getLayer('myovr-route-casing')) map.addLayer({ id: 'myovr-route-casing', type: 'line', source: 'myovr-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#101f2e', 'line-width': 9, 'line-opacity': .94 } });
      if (!map.getLayer('myovr-route-line')) map.addLayer({ id: 'myovr-route-line', type: 'line', source: 'myovr-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#6deaf4', 'line-width': 4.5, 'line-opacity': .98 } });
      startMarker?.remove(); endMarker?.remove();
      startMarker = marker(route.origin.coordinates, 'Départ', 'start');
      endMarker = marker(route.destination.coordinates, 'Arrivée', 'end');
      const bounds = new maplibre.LngLatBounds(coordinates[0], coordinates[0]);
      coordinates.forEach((coordinate) => bounds.extend(coordinate));
      const mobile = window.matchMedia('(max-width: 720px)').matches;
      const mapRect = map.getContainer().getBoundingClientRect();
      document.querySelector('.myovr-map-stage')?.classList.add('has-route');
      const welcomeRect = document.querySelector('.myovr-map-welcome')?.getBoundingClientRect();
      const addressesRect = document.querySelector('.myovr-map-addresses')?.getBoundingClientRect();
      const resultRect = document.querySelector('#myovr-route-result')?.getBoundingClientRect();
      const width = mapRect.width, height = mapRect.height;
      const clamp = (value, max) => Math.max(12, Math.min(Math.ceil(value), Math.floor(max)));
      const horizontalLimit = Math.max(16, width * (mobile ? .18 : .28));
      const verticalLimit = Math.max(16, height * (mobile ? .34 : .38));
      const padding = {
        top: clamp(welcomeRect && addressesRect ? Math.max(welcomeRect.bottom, addressesRect.bottom) - mapRect.top + 16 : height * .16, verticalLimit),
        right: mobile ? 16 : clamp(addressesRect ? mapRect.right - addressesRect.left + 16 : width * .16, horizontalLimit),
        bottom: clamp(resultRect ? mapRect.bottom - resultRect.top + 18 : height * .2, height * (mobile ? .24 : .28)),
        left: mobile ? 16 : clamp(Math.max(welcomeRect?.right || 0, resultRect?.right || 0) - mapRect.left + 16, horizontalLimit),
      };
      // Avoid MapLibre rejecting over-constrained padding on narrow screens.
      if (padding.top + padding.bottom > height * .7) padding.top = Math.max(16, Math.floor(height * .7 - padding.bottom));
      if (padding.left + padding.right > width * .7) { padding.left = Math.floor(width * .32); padding.right = Math.floor(width * .32); }
      animateRouteCar(coordinates);
      try { map.fitBounds(bounds, { padding, maxZoom: 14, duration: 650 }); }
      catch (error) {
        console.warn('OVR route framing fallback', error?.name || 'map_error');
        map.fitBounds(bounds, { padding: Math.max(28, Math.min(64, Math.floor(Math.min(width, height) * .08))), maxZoom: 13, duration: 0 });
      }
    };
    if (map.isStyleLoaded()) apply(); else map.once('load', () => {
      if (points !== route) return;
      try { apply(); } catch { /* The estimate remains usable without the map. */ }
    });
  }
  function tryDrawRoute(route) {
    try { drawRoute(route); } catch { /* The estimate remains usable without the map. */ }
  }
  async function calculateRoute(sequence) {
    const result = document.getElementById('myovr-route-result');
    try {
      const params = new URLSearchParams({ waypoints: `${endpoint(chosen.origin.coordinates)}|${endpoint(chosen.destination.coordinates)}`, mode: 'drive', format: 'geojson', apiKey: key() });
      routeController = new AbortController();
      const response = await fetch(`https://api.geoapify.com/v1/routing?${params}`, { signal: routeController.signal });
      if (!response.ok) throw new Error('Le calcul d’itinéraire Geoapify a échoué.');
      const feature = (await response.json()).features?.[0], properties = feature?.properties;
      if (!feature || !Number.isFinite(properties?.time) || !Number.isFinite(properties?.distance)) throw new Error('Aucun itinéraire routier trouvé.');
      const routePaths = feature.geometry?.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry?.type === 'MultiLineString' ? feature.geometry.coordinates : [];
      const coordinates = routePaths.flat(1).filter((point) => Array.isArray(point) && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])));
      if (coordinates.length < 2) throw new Error('L’itinéraire est vide ou invalide.');
      const duration = Math.ceil(properties.time), distance = Math.round(properties.distance);
      if (duration >= 50 * 60) throw new Error('Cette course dépasse la zone actuellement couverte par OVR.');
      if (sequence !== routeSequence) return;
      const quote = serviceType() === 'personal_return' ? window.OVR_ROUTE_PRICING?.getQuote(duration) : null;
      points = { origin: chosen.origin, destination: chosen.destination, geometry: { type: 'LineString', coordinates }, duration, distance, quote, quoteReady: true };
      tryDrawRoute(points);
      document.getElementById('myovr-route-price').textContent = quote?.label || 'Tarif à confirmer';
      document.getElementById('myovr-booking-estimate').textContent = `${(distance / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km · ${Math.ceil(duration / 60)} min`;
      const estimateCta = document.getElementById('myovr-estimate-booking-cta');
      if (estimateCta) estimateCta.hidden = false;
      result?.classList.remove('is-calculating'); result?.classList.add('is-ready');
      note('Itinéraire calculé. Vous pouvez continuer la réservation.'); updateSubmitState();
    } catch (error) {
      if (error.name === 'AbortError' || sequence !== routeSequence) return;
      points = null; result?.classList.remove('is-calculating', 'is-ready');
      const estimateCta = document.getElementById('myovr-estimate-booking-cta');
      if (estimateCta) estimateCta.hidden = true;
      document.getElementById('myovr-route-price').textContent = 'Estimation indisponible';
      document.getElementById('myovr-booking-estimate').textContent = error.message || 'Impossible de calculer cet itinéraire.';
      note(error.message || 'Impossible de calculer cet itinéraire.', true); updateSubmitState(); clearRoute();
    }
  }
  async function useCurrentLocation() {
    if (!navigator.geolocation) { note('La géolocalisation n’est pas disponible. Saisissez votre départ manuellement.', true); return; }
    note('Autorisez la localisation pour détecter votre adresse.');
    navigator.geolocation.getCurrentPosition(async (position) => {
      try {
        const { latitude, longitude } = position.coords;
        const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude), apiKey: key(), lang: 'fr', limit: '1', format: 'json' });
        const response = await fetch(`https://api.geoapify.com/v1/geocode/reverse?${params}`);
        if (!response.ok) throw new Error('Geoapify ne peut pas convertir votre position en adresse.');
        const result = (await response.json()).results?.[0];
        if (!result?.formatted) throw new Error('Aucune adresse trouvée près de votre position.');
        const coordinates = [longitude, latitude];
        inputs.origin.value = result.formatted; chosen.origin = { label: result.formatted, coordinates }; currentLocation = coordinates;
        form.querySelector('[data-suggestions="origin"]').hidden = true;
        scheduleCalculate();
        void loadMap().then(() => {
          if (!map || currentLocation !== coordinates || chosen.destination) return;
          map.easeTo({ center: coordinates, zoom: 15, duration: 450 }); setCurrentPosition(coordinates);
        }).catch(() => { /* Location lookup is independent from map rendering. */ });
        note('Position détectée. Vous pouvez corriger le départ si nécessaire.');
      } catch (error) { note(error.message || 'La position n’a pas pu être convertie. Saisissez votre départ manuellement.', true); }
    }, (error) => {
      const text = error.code === 1 ? 'Autorisation refusée. Vous pouvez saisir votre départ manuellement.' : error.code === 3 ? 'La localisation a expiré. Vous pouvez saisir votre départ manuellement.' : 'Position indisponible. Vous pouvez saisir votre départ manuellement.';
      note(text, true);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }
  function addLocationOption(box) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'myovr-suggestion-location'; button.textContent = '◎ Utiliser ma position actuelle'; button.addEventListener('click', useCurrentLocation); box.append(button);
  }
  function bindAutocomplete(name) {
    const input = inputs[name], box = form.querySelector(`[data-suggestions="${name}"]`);
    let timer, controller;
    if (name === 'origin') input.addEventListener('focus', () => {
      if (!input.value.trim() || input.value.trim().length < 4) { box.replaceChildren(); addLocationOption(box); box.hidden = false; }
    });
    input.addEventListener('input', () => {
      delete chosen[name]; clearTimeout(timer); controller?.abort(); box.replaceChildren(); box.hidden = true; scheduleCalculate();
      if (input.value.trim().length < 4) { if (name === 'origin') { addLocationOption(box); box.hidden = false; } return; }
      timer = setTimeout(async () => {
        if (!key()) return;
        controller = new AbortController();
        try {
          const params = new URLSearchParams({ text: input.value.trim(), apiKey: key(), bias: 'proximity:3.087,45.777', lang: 'fr', limit: '5' });
          const response = await fetch(`https://api.geoapify.com/v1/geocode/autocomplete?${params}`, { signal: controller.signal });
          if (!response.ok) throw new Error('Suggestions momentanément indisponibles.');
          const data = await response.json(); box.replaceChildren(); if (name === 'origin') addLocationOption(box);
          (data.features || []).forEach((feature) => {
            const point = feature.properties, button = document.createElement('button'); button.type = 'button'; button.role = 'option'; button.textContent = point.formatted;
            button.addEventListener('click', async () => {
              input.value = point.formatted; chosen[name] = locatedAddress(point); box.hidden = true;
              scheduleCalculate();
              if (map && name === 'origin' && currentLocation) setCurrentPosition(currentLocation);
            }); box.append(button);
          }); box.hidden = !box.childElementCount;
        } catch (error) { if (error.name !== 'AbortError') note(error.message || 'Les suggestions d’adresses sont momentanément indisponibles.', true); }
      }, 250);
    });
    input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 180));
  }
  function renderFavoriteButtons() {
    ['origin', 'destination'].forEach((field) => {
      const wrap = form.querySelector(`[data-favorites-for="${field}"]`); wrap.replaceChildren();
      const entries = [...favorites];
      if (profile?.home_address && !entries.some((entry) => entry.category === 'home')) entries.unshift({ label: 'Mon domicile', address: profile.home_address, category: 'home' });
      if (profile?.work_address && !entries.some((entry) => entry.category === 'work')) entries.push({ label: 'Mon travail', address: profile.work_address, category: 'work' });
      entries.forEach((favorite) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'myovr-favorite-chip';
        button.textContent = `${favorite.category === 'home' ? '🏠' : favorite.category === 'work' ? '💼' : '⭐'} ${favorite.label}`;
        button.addEventListener('click', async () => {
          try {
            const located = Number.isFinite(favorite.longitude) && Number.isFinite(favorite.latitude) ? { label: favorite.address, coordinates: [favorite.longitude, favorite.latitude] } : await resolve(favorite.address);
            inputs[field].value = favorite.address; chosen[field] = located; scheduleCalculate();
            void loadMap().then(() => { if (map) marker(located.coordinates, favorite.label, favorite.category); }).catch(() => { /* The saved address is usable without map rendering. */ });
          } catch (error) { note(error.message || 'Cette adresse favorite est introuvable.', true); }
        }); wrap.append(button);
      });
    });
  }
  async function loadOwned() {
    if (!client) throw new Error('La connexion My OVR est indisponible. Reconnectez-vous.');
    const { data: sessionData } = await client.auth.getSession(); user = sessionData.session?.user;
    if (!user) return;
    const [{ data: profileData, error: profileError }, { data: addresses, error: addressError }, { data: ownedVehicles, error: vehiclesError }] = await Promise.all([
      client.from('profiles').select('home_address,work_address').eq('id', user.id).maybeSingle(),
      client.from('customer_favorite_addresses').select('id,label,address,category,latitude,longitude').eq('user_id', user.id).order('created_at', { ascending: false }),
      client.from('customer_vehicles').select('id,label,make,model,year,color,transmission').eq('user_id', user.id).order('created_at', { ascending: false })
    ]);
    if (profileError) throw profileError; if (addressError) throw addressError; if (vehiclesError) throw vehiclesError;
    profile = profileData || {}; favorites = addresses || []; vehicles = ownedVehicles || [];
    const vehicleSelect = form.elements.vehicle_id;
    vehicles.forEach((vehicle) => vehicleSelect.add(new Option([vehicle.label, [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ')].filter(Boolean).join(' — '), vehicle.id)));
    if (vehicles.length === 1) vehicleSelect.value = vehicles[0].id;
    renderFavoriteButtons();
    if (profile.home_address) {
      inputs.destination.value = profile.home_address;
      try { chosen.destination = await resolve(profile.home_address); } catch { /* The customer can still select another saved address. */ }
    }
    void loadMap().catch(() => { /* The map is visual only: address lookup and routing still work. */ });
    if (!await restorePublicEstimate()) void scheduleCalculate();
    subscribeBookings();
    updateSubmitState();
  }
  function readPublicEstimate() {
    if (!bookingIntent) return null;
    let trip;
    try { trip = JSON.parse(localStorage.getItem(pendingTripKey) || 'null'); } catch { return null; }
    return trip?.origin && trip?.destination && Number.isFinite(trip.savedAt) && Date.now() - trip.savedAt <= 7 * 24 * 60 * 60 * 1000 ? trip : null;
  }
  async function restorePublicEstimate() {
    const trip = readPublicEstimate();
    if (!trip) return false;
    try {
      const originCoordinates = trip.originCoordinates;
      const destinationCoordinates = trip.destinationCoordinates;
      if (!Array.isArray(originCoordinates) || originCoordinates.length !== 2 || !originCoordinates.every(Number.isFinite)
        || !Array.isArray(destinationCoordinates) || destinationCoordinates.length !== 2 || !destinationCoordinates.every(Number.isFinite)
        || !trip.routeGeometry?.coordinates?.length || !Number.isFinite(trip.durationSeconds) || !Number.isFinite(trip.distanceMeters)) {
        throw new Error('Les informations complètes du trajet ne sont pas disponibles. Recalculez votre itinéraire.');
      }
      chosen.origin = { label: trip.origin, coordinates: originCoordinates };
      chosen.destination = { label: trip.destination, coordinates: destinationCoordinates };
      inputs.origin.value = trip.origin;
      inputs.destination.value = trip.destination;
      const sequence = ++routeSequence;
      const issue = await checkCoverage(chosen.origin, chosen.destination);
      if (sequence !== routeSequence) return true;
      showCoverage(issue);
      if (issue) { updateSubmitState(); return true; }
      const amountCents = Number.isFinite(trip.amountCents) ? trip.amountCents : null;
      const quote = amountCents === null ? null : { amountCents, label: `${(amountCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` };
      points = { origin: chosen.origin, destination: chosen.destination, geometry: trip.routeGeometry, duration: trip.durationSeconds, distance: trip.distanceMeters, quote, quoteReady: true };
      tryDrawRoute(points);
      document.getElementById('myovr-route-price').textContent = quote?.label || 'Tarif à confirmer';
      document.getElementById('myovr-booking-estimate').textContent = `${(points.distance / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km · ${Math.ceil(points.duration / 60)} min`;
      const estimateCta = document.getElementById('myovr-estimate-booking-cta');
      if (estimateCta) estimateCta.hidden = false;
      document.getElementById('myovr-route-result')?.classList.add('is-ready');
      note('Votre estimation a été reprise. Choisissez le service, le véhicule et l’horaire pour finaliser la demande.');
      return true;
    } catch (error) {
      note(error.message || 'L’estimation a été conservée, mais son itinéraire doit être recalculé.', true);
      if (chosen.origin && chosen.destination) scheduleCalculate();
      return !!chosen.origin && !!chosen.destination;
    }
  }
  function setServiceSelection() {
    const vehicleOnly = serviceType() === 'vehicle_only';
    if (keysSection) keysSection.hidden = !vehicleOnly;
    for (const field of [keysAddress, keysContact]) if (field) { field.required = vehicleOnly; field.disabled = !vehicleOnly; }
    form.querySelectorAll('.myovr-service-option').forEach((card) => card.classList.toggle('is-selected', card.querySelector('input').checked));
  }
  function subscribeBookings() {
    if (!client || !user || realtimeChannel) return;
    realtimeChannel = client.channel(`myovr-bookings-${user.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'customer_bookings', filter: `user_id=eq.${user.id}` }, () => {
      void window.MyOVRRefreshBookings?.();
    }).subscribe();
  }

  for (const name of Object.keys(inputs)) bindAutocomplete(name);
  setupBookingSteps();
  setServiceSelection();
  keysAddress?.addEventListener('input', updateSubmitState);
  keysContact?.addEventListener('input', updateSubmitState);
  form.querySelector('[data-myovr-geolocate]')?.addEventListener('click', useCurrentLocation);
  form.querySelectorAll('[name="service_type"]').forEach((input) => input.addEventListener('change', () => { confirmedQuoteCents = null; setServiceSelection(); if (points) { points.quote = serviceType() === 'personal_return' ? window.OVR_ROUTE_PRICING?.getQuote(points.duration) : null; document.getElementById('myovr-route-price').textContent = points.quote?.label || 'Tarif à confirmer'; } updateSubmitState(); }));
  const pickupDateInput = form.elements.pickup_date;
  const pickupDateLabel = pickupDateInput.closest('label');
  if (pickupDateLabel && !pickupDateLabel.querySelector('[data-open-date-picker]')) {
    const dateControl = document.createElement('span'); dateControl.className = 'myovr-date-control';
    pickupDateInput.before(dateControl); dateControl.append(pickupDateInput);
    const openCalendar = document.createElement('button'); openCalendar.type = 'button'; openCalendar.className = 'myovr-date-picker-button'; openCalendar.dataset.openDatePicker = 'true'; openCalendar.setAttribute('aria-label', 'Ouvrir le calendrier'); openCalendar.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>';
    dateControl.append(openCalendar); openCalendar.addEventListener('click', () => { try { pickupDateInput.showPicker(); } catch (_) { pickupDateInput.focus(); } });
    pickupDateInput.addEventListener('click', () => { try { pickupDateInput.showPicker(); } catch (_) {} });
  }
  form.elements.pickup_date.min = parisDateValue();
  form.elements.pickup_date.addEventListener('change', () => { refreshPickupTimes(); updateSubmitState(); });
  form.elements.pickup_time.addEventListener('change', updateSubmitState);
  form.querySelectorAll('[name="payment_method"]').forEach((input) => input.addEventListener('change', updateSubmitState));
  form.elements.vehicle_id.addEventListener('change', updateSubmitState);
  form.elements.terms_accepted.addEventListener('change', updateSubmitState);
  form.elements.privacy_accepted.addEventListener('change', updateSubmitState);
  form.querySelectorAll('[name="allow_foldable_transport"]').forEach((input) => input.addEventListener('change', (event) => event.target.closest('.myovr-consent-toggle').classList.toggle('is-on', event.target.checked)));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    message('');
    const issue = bookingIssue();
    if (issue) { reportBookingIssue(issue); return; }
    if (!form.reportValidity()) {
      const invalid = form.querySelector(':invalid');
      invalid?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      invalid?.focus?.({ preventScroll: true });
      note('V\u00e9rifiez les champs obligatoires signal\u00e9s dans le formulaire.', true);
      return;
    }
    const pickupAt = selectedPickupInstant();
    const button = form.querySelector('[data-booking-submit]');
    isSubmitting = true;
    updateSubmitState();
    button.classList.add('is-loading');
    try {
      const selectedService = serviceType();
      const onlinePaymentRequested = selectedPayment() === 'online_card';
      if (onlinePaymentRequested && (!user?.id || !await window.MyOVRStripeCheckout?.available?.(client, user.id))) {
        throw new Error('Stripe est momentanément indisponible. Réessayez ou choisissez les espèces à l’étape précédente.');
      }
      const { data: serverQuote, error: quoteError } = await client.rpc('quote_my_ovr_booking', {
        p_service_type: selectedService, p_duration_seconds: Math.ceil(points.duration),
      });
      if (quoteError) throw quoteError;
      if (!serverQuote?.eligible) throw new Error('Cette course n\u2019est pas \u00e9ligible au service OVR. Modifiez votre trajet.');
      const serverPriceCents = Number.isFinite(serverQuote.estimated_price_cents) ? serverQuote.estimated_price_cents : null;
      const shownPriceCents = Number.isFinite(points.quote?.amountCents) ? points.quote.amountCents : null;
      if (selectedService === 'personal_return' && serverPriceCents !== shownPriceCents && confirmedQuoteCents !== serverPriceCents) {
        confirmedQuoteCents = serverPriceCents;
        points.quote = serverPriceCents === null ? null : {
          amountCents: serverPriceCents,
          label: (serverPriceCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' \u20ac',
        };
        document.getElementById('myovr-route-price').textContent = points.quote?.label || 'Tarif \u00e0 confirmer';
        updateSubmitPrice();
        note('Le tarif affich\u00e9 a \u00e9t\u00e9 actualis\u00e9 par OVR. V\u00e9rifiez-le puis cliquez de nouveau sur \u00ab Commander mon chauffeur \u00bb.', true);
        return;
      }
      if (selectedService === 'personal_return') points.quote = serverPriceCents === null ? null : { amountCents: serverPriceCents, label: (serverPriceCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' \u20ac' };
      if (onlinePaymentRequested && (!Number.isInteger(serverPriceCents) || serverPriceCents < 50 || selectedService !== 'personal_return')) {
        throw new Error('Cette course n’est pas éligible au paiement en ligne. Modifiez le moyen de paiement à l’étape précédente.');
      }
      const { data, error } = await client.rpc('create_my_ovr_booking_with_consents', {
        p_service_type: selectedService,
        p_origin_label: points.origin.label,
        p_destination_label: points.destination.label,
        p_origin_point: { type: 'Point', coordinates: points.origin.coordinates },
        p_destination_point: { type: 'Point', coordinates: points.destination.coordinates },
        p_route_geometry: points.geometry,
        p_distance_meters: Math.round(points.distance),
        p_duration_seconds: Math.ceil(points.duration),
        p_pickup_at: pickupAt.toISOString(),
        p_vehicle_id: form.elements.vehicle_id.value,
        p_allow_foldable_transport: form.elements.allow_foldable_transport.checked,
        p_additional_info: [selectedService === 'vehicle_only' && keysAddress?.value.trim() ? `Adresse de récupération des clés : ${keysAddress.value.trim()}` : '', selectedService === 'vehicle_only' && keysContact?.value.trim() ? `Personne qui remettra les clés : ${keysContact.value.trim()}` : '', form.elements.additional_info?.value?.trim() || ''].filter(Boolean).join('\n'),
        p_terms_accepted: form.elements.terms_accepted.checked,
        p_terms_version: TERMS_VERSION,
        p_privacy_accepted: form.elements.privacy_accepted.checked,
        p_privacy_version: PRIVACY_VERSION,
        // The existing server stores an unpaid cash fallback until Stripe opens or settles.
        p_payment_method: 'cash_on_site',
      });
      if (error) throw error;
      const record = Array.isArray(data) ? data[0] : data;
      if (!record?.id) throw new Error('Supabase n\u2019a pas renvoy\u00e9 le num\u00e9ro de r\u00e9servation. Consultez \u00ab Mes r\u00e9servations \u00bb avant de r\u00e9essayer.');
      try { localStorage.removeItem(pendingTripKey); } catch {}
      const confirmation = document.getElementById('myovr-booking-confirmation');
      if (confirmation) confirmation.textContent = onlinePaymentRequested
        ? 'Votre demande est enregistrée. Préparation du paiement Stripe…'
        : 'Votre demande a bien été envoyée. Vous pourrez suivre son statut ici.';
      document.querySelector('.myovr-nav [data-myovr-view="bookings"]')?.click();
      chosen.origin = undefined;
      inputs.origin.value = '';
      confirmedQuoteCents = null;
      scheduleCalculate();
      note('');
      resetBookingSteps?.();
      window.dispatchEvent(new CustomEvent('myovr:booking-created', { detail: { booking: record } }));
      let delivered = false;
      for (let attempt = 0; attempt < 3 && !delivered; attempt += 1) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 750 * attempt));
        try {
          const { data: mailResult, error: mailError } = await client.functions.invoke('process-customer-booking-email', { body: { bookingId: record.id } });
          if (mailError) throw mailError;
          if (mailResult?.sent === true || mailResult?.duplicate === true) delivered = true;
          else throw new Error(mailResult?.error || 'Le fournisseur n?a pas confirm? la notification.');
        } catch (mailError) {
          if (attempt === 2) console.error('OVR booking notification dispatch failed', mailError?.name || 'request_error');
        }
      }
      if (onlinePaymentRequested && !(await window.MyOVRStripeCheckout?.startBooking?.(client, user.id, record.id))) {
        if (confirmation) confirmation.textContent = 'Votre demande est enregistrée. Stripe n’a pas pu s’ouvrir. Vous pouvez reprendre le paiement dans « Mes réservations ». Ne créez pas de nouvelle demande.';
        void window.MyOVRRefreshBookings?.();
      }
    } catch (error) {
      const lower = String(error?.message || '').toLowerCase();
      const readable = lower.includes('function') && lower.includes('does not exist')
        ? 'La fonction de r\u00e9servation n\u2019est pas disponible. Contactez OVR.'
        : lower.includes('2 hours') || lower.includes('two hours')
          ? 'La r\u00e9cup\u00e9ration doit \u00eatre r\u00e9serv\u00e9e au minimum deux heures \u00e0 l\u2019avance.'
          : error?.message || 'La demande n\u2019a pas pu \u00eatre enregistr\u00e9e. R\u00e9essayez ou contactez OVR.';
      note(readable, true);
    } finally {
      isSubmitting = false;
      button.classList.remove('is-loading');
      updateSubmitState();
    }
  });
  const mapPanelObserver = new MutationObserver(() => { if (map) requestAnimationFrame(() => map.resize()); });
  document.querySelectorAll('[data-myovr-panel="overview"],[data-myovr-panel="booking"]').forEach((panel) => mapPanelObserver.observe(panel, { attributes: true, attributeFilter: ['hidden'] }));
  window.addEventListener('myovr:view-changed', (event) => {
    const isBookingView = event.detail?.view === 'booking';
    const destination = document.getElementById(isBookingView ? 'myovr-booking-panel-mount' : 'myovr-booking-mount');
    if (destination && layout.parentElement !== destination) destination.append(layout);
    if (isBookingView && !points?.quoteReady && bookingStep !== 1) resetBookingSteps?.();
    const sharedNotice = document.getElementById('myovr-booking-notice');
    const noticeMount = form.querySelector(isBookingView ? '.myovr-booking-details' : '.myovr-map-stage');
    if (sharedNotice && noticeMount && sharedNotice.parentElement !== noticeMount) {
      if (isBookingView) noticeMount.prepend(sharedNotice);
      else noticeMount.append(sharedNotice);
    }
    syncTripSummary();
    if (map) requestAnimationFrame(() => map.resize());
  });
  window.addEventListener('myovr:ready', async (event) => { try { user = event.detail.user; profile = event.detail.profile; await loadOwned(); } catch (error) { note(error.message || 'Le parcours de réservation est indisponible.', true); } });
  window.addEventListener('myovr:vehicles-updated', async () => { if (!user) return; try { const { data, error } = await client.from('customer_vehicles').select('id,label,make,model,year,color,transmission').eq('user_id', user.id).order('created_at', { ascending: false }); if (error) throw error; vehicles = data || []; const select = form.elements.vehicle_id; const previous = select.value; select.replaceChildren(new Option('S\u00e9lectionner un v\u00e9hicule', '')); vehicles.forEach((vehicle) => select.add(new Option([vehicle.label, [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ')].filter(Boolean).join(' \u2014 '), vehicle.id))); select.value = vehicles.some((vehicle) => vehicle.id === previous) ? previous : vehicles.length === 1 ? vehicles[0].id : ''; updateSubmitState(); } catch { note('Les v\u00e9hicules enregistr\u00e9s n\u2019ont pas pu \u00eatre actualis\u00e9s.', true); } });
  window.addEventListener('myovr:addresses-updated', async () => { if (!user) return; try { const { data, error } = await client.from('customer_favorite_addresses').select('id,label,address,category,latitude,longitude').eq('user_id', user.id).order('created_at', { ascending: false }); if (error) throw error; favorites = data || []; renderFavoriteButtons(); } catch { note('Les adresses favorites n’ont pas pu être actualisées.', true); } });
  window.addEventListener('myovr:profile-updated', async (event) => { const oldHome = profile?.home_address; profile = { ...profile, ...event.detail.profile }; if (profile.home_address && (!inputs.destination.value || inputs.destination.value === oldHome)) { inputs.destination.value = profile.home_address; try { chosen.destination = await resolve(profile.home_address); scheduleCalculate(); } catch { delete chosen.destination; } } renderFavoriteButtons(); });
  window.addEventListener('myovr:booking-created', () => window.MyOVRRefreshBookings?.());
  window.addEventListener('myovr:theme-changed', () => { /* Keep this map’s dark cartography in all three dashboard themes. */ });
  window.addEventListener('beforeunload', () => { if (realtimeChannel) client.removeChannel(realtimeChannel); });
})();
