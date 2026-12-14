(() => {
  const form = document.getElementById('myovr-booking-form');
  if (!form) return;
  const client = window.ovrSupabase;
  const key = () => window.OVR_MAP_CONFIG?.apiKey?.trim();
  const styleForTheme = (theme) => theme === 'black' ? 'dark-matter-dark-purple' : theme === 'white' ? 'positron' : 'osm-carto';
  const inputs = { origin: form.elements.origin, destination: form.elements.destination };
  const chosen = {};
  let user, profile, favorites = [], vehicles = [], map, maplibre, routeLayerReady = false;
  let points = [];
  const note = (text, error = false) => { const n = document.getElementById('myovr-booking-notice'); n.textContent = text; n.classList.toggle('is-error', error); };
  const setAddressToSave = (address) => { const target=document.querySelector('#myovr-save-address-form [name="address"]');if(target)target.value=address||''; };
  const endpoint = (p) => `${p[1]},${p[0]}`;
  const marker = (coordinates, title, kind = 'favorite') => {
    if (!map || !maplibre) return;
    const node = document.createElement('span'); node.className = `myovr-map-marker ${kind}`; node.textContent = kind === 'home' ? '⌂' : kind === 'work' ? '▣' : kind === 'start' ? 'D' : kind === 'end' ? 'A' : '★'; node.title = title;
    return new maplibre.Marker({ element: node }).setLngLat(coordinates).addTo(map);
  };
  async function loadMap() {
    if (map) return;
    if (!key()) throw new Error('La carte Geoapify n’est pas configurée. Contactez OVR.');
    maplibre = await import('https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.mjs');
    if (!document.querySelector('link[data-myovr-maplibre]')) { const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.css'; css.dataset.myovrMaplibre = 'true'; document.head.append(css); }
    const activeTheme=document.querySelector('.myovr-app')?.dataset.theme;
    const mapStyle=styleForTheme(activeTheme);
    map = new maplibre.Map({ container: 'myovr-booking-map', style: `https://maps.geoapify.com/v1/styles/${mapStyle}/style.json?apiKey=${encodeURIComponent(key())}`, center: [3.087,45.777], zoom: 10, cooperativeGestures: true });
    map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
    const recenter=document.createElement('button');recenter.type='button';recenter.className='myovr-map-recenter';recenter.title='Recentrer sur ma position';recenter.setAttribute('aria-label','Recentrer la carte sur ma position actuelle');recenter.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';recenter.addEventListener('click',()=>currentLocation?map.easeTo({center:currentLocation,zoom:Math.max(map.getZoom(),14),duration:450}):useCurrentLocation());document.getElementById('myovr-booking-map').append(recenter);
    map.on('load', () => { const saved=[...favorites];if(profile?.home_address&&!saved.some(f=>f.category==='home'))saved.push({label:'Mon domicile',address:profile.home_address,category:'home'});if(profile?.work_address&&!saved.some(f=>f.category==='work'))saved.push({label:'Mon travail',address:profile.work_address,category:'work'});saved.forEach((f) => { if (Number.isFinite(f.longitude) && Number.isFinite(f.latitude)) marker([f.longitude,f.latitude], f.label, f.category); else if(f.address)resolve(f.address).then(p=>marker(p.coordinates,f.label,f.category)).catch(()=>{}); }); });
    map.on('error', (event) => { if ([401,403].includes(event.error?.status)) note('Geoapify refuse la clé pour la carte. Vérifiez le domaine autorisé.', true); });
  }
  let currentLocation = null, currentPositionMarker = null;
  function useCurrentLocation() {
    if(!key()){note('Le service de géolocalisation est indisponible. Vous pouvez saisir votre départ manuellement.',true);return;}
    if(!navigator.geolocation){note('La géolocalisation n’est pas disponible. Saisissez votre départ manuellement.',true);return;}
    note('Autorisez la localisation pour détecter votre adresse.');
    navigator.geolocation.getCurrentPosition(async(position)=>{
      try {
        const {latitude,longitude}=position.coords;
        const params=new URLSearchParams({lat:String(latitude),lon:String(longitude),apiKey:key(),lang:'fr',limit:'1',format:'json'});
        const response=await fetch('https://api.geoapify.com/v1/geocode/reverse?'+params);
        if(!response.ok)throw new Error('Geoapify ne peut pas convertir votre position en adresse.');
        const result=(await response.json()).results?.[0];if(!result?.formatted)throw new Error('Aucune adresse trouvée près de votre position.');
        inputs.origin.value=result.formatted;chosen.origin={label:result.formatted,coordinates:[longitude,latitude]};currentLocation=[longitude,latitude];setAddressToSave(result.formatted);
        const box=form.querySelector('[data-suggestions="origin"]');box.hidden=true;form.querySelector('[data-booking-submit]').disabled=true;
        if(!map)await loadMap();if(map){map.easeTo({center:currentLocation,zoom:15,duration:450});setCurrentPosition(currentLocation);}
        note('Adresse détectée. Vérifiez-la ou corrigez-la avant de calculer.');
      } catch(error){note(error.message||'La position n’a pas pu être convertie. Saisissez votre départ manuellement.',true);}
    },(error)=>{const message=error.code===1?'Autorisation refusée. Vous pouvez saisir votre départ manuellement.':error.code===3?'La localisation a expiré. Vous pouvez saisir votre départ manuellement.':'Position indisponible. Vous pouvez saisir votre départ manuellement.';note(message,true);},{enableHighAccuracy:true,timeout:12000,maximumAge:60000});
  }
  function setCurrentPosition(coordinates){currentPositionMarker?.remove();const node=document.createElement('span');node.className='myovr-map-marker current-position';node.setAttribute('aria-label','Votre position actuelle');currentPositionMarker=new maplibre.Marker({element:node,anchor:'center'}).setLngLat(coordinates).addTo(map);}
  async function resolve(text) {
    const url = new URL('https://api.geoapify.com/v1/geocode/search'); url.search = new URLSearchParams({ text, apiKey: key(), filter: 'countrycode:fr', lang: 'fr', limit: '1', format: 'json' });
    const response = await fetch(url); if (!response.ok) throw new Error('Cette adresse ne peut pas être localisée.');
    const data = await response.json(); const p = data.results?.[0]; if (!p) throw new Error('Adresse introuvable.');
    return { label: p.formatted, coordinates: [Number(p.lon),Number(p.lat)] };
  }
  function addLocationOption(box){const b=document.createElement('button');b.type='button';b.className='myovr-suggestion-location';b.textContent='◎ Utiliser ma position actuelle';b.addEventListener('click',useCurrentLocation);box.append(b);}
  document.querySelector('[data-myovr-geolocate]')?.addEventListener('click',useCurrentLocation);
  function bindAutocomplete(name) {
    const input = inputs[name], box = form.querySelector(`[data-suggestions="${name}"]`); let timer, controller;
    if(name==='origin'){input.addEventListener('focus',()=>{if(!input.value.trim()||input.value.trim().length<4){box.replaceChildren();addLocationOption(box);box.hidden=false;}});}
    input.addEventListener('input', () => { delete chosen[name]; form.querySelector('[data-booking-submit]').disabled=true; clearTimeout(timer); controller?.abort(); box.replaceChildren(); box.hidden = true; if (input.value.trim().length < 4) { if(name==='origin'){addLocationOption(box);box.hidden=false;} return; }
      timer = setTimeout(async () => { if (!key()) return; controller = new AbortController(); try { const params = new URLSearchParams({ text: input.value.trim(), apiKey: key(), filter: 'countrycode:fr', lang: 'fr', limit: '5' }); const res = await fetch(`https://api.geoapify.com/v1/geocode/autocomplete?${params}`, { signal: controller.signal }); if (!res.ok) throw new Error(); const data = await res.json(); box.replaceChildren(); if(name==='origin')addLocationOption(box); (data.features || []).forEach((feature) => { const p = feature.properties; const b = document.createElement('button'); b.type='button'; b.role='option'; b.textContent=p.formatted; b.addEventListener('click',()=>{ input.value=p.formatted; chosen[name]={label:p.formatted,coordinates:[+p.lon,+p.lat]}; setAddressToSave(p.formatted); box.hidden=true; }); box.append(b); }); box.hidden = !box.childElementCount; } catch (e) { if (e.name !== 'AbortError') note('Les suggestions d’adresses sont momentanément indisponibles.', true); } }, 250);
    });
  }
  async function loadOwned() {
    if (!client) return;
    const { data: sessionData } = await client.auth.getSession(); user = sessionData.session?.user; if (!user) return;
    const [{ data: p }, { data: a, error: ae }, { data: v, error: ve }] = await Promise.all([
      client.from('profiles').select('home_address,work_address').eq('id',user.id).maybeSingle(),
      client.from('customer_favorite_addresses').select('id,label,address,category,latitude,longitude').eq('user_id',user.id).order('created_at',{ascending:false}),
      client.from('customer_vehicles').select('id,label,make,model,year,color,transmission').eq('user_id',user.id).order('created_at',{ascending:false})
    ]);
    if (ae) throw ae; if (ve) throw ve; profile=p||{}; favorites=a||[]; vehicles=v||[];
    const select=form.elements.vehicle_id; vehicles.forEach((x)=>{const o=document.createElement('option');o.value=x.id;o.textContent=[x.label,[x.make,x.model,x.year].filter(Boolean).join(' ')].filter(Boolean).join(' — ');select.append(o);});
    const savedHome=favorites.find(x=>x.category==='home');
    const home=profile.home_address?{...(savedHome?.address===profile.home_address?savedHome:{}),label:'Mon domicile',address:profile.home_address,category:'home'}:savedHome;
    renderFavoriteButtons();
    if (home) { inputs.destination.value=home.address; setAddressToSave(home.address); try { const located=Number.isFinite(home.longitude)&&Number.isFinite(home.latitude)?{label:home.address,coordinates:[home.longitude,home.latitude]}:await resolve(home.address); chosen.destination=located; } catch (_) {} }
    await loadMap();
  }
  function renderFavoriteButtons(){
    ['origin','destination'].forEach((field)=>{const wrap=document.querySelector(`[data-favorites-for="${field}"]`);wrap.replaceChildren();
      const entries=[...favorites]; if(profile?.home_address&&!entries.some(x=>x.category==='home')) entries.unshift({label:'Mon domicile',address:profile.home_address,category:'home'}); if(profile?.work_address&&!entries.some(x=>x.category==='work')) entries.push({label:'Mon travail',address:profile.work_address,category:'work'});
      entries.forEach((f)=>{const b=document.createElement('button');b.type='button';b.className='myovr-favorite-chip';b.textContent=`${f.category==='home'?'🏠':f.category==='work'?'💼':'⭐'} ${f.label}`;b.addEventListener('click',async()=>{let picked=f;try{if(!Number.isFinite(f.longitude)||!Number.isFinite(f.latitude)){const p=await resolve(f.address);picked={...f,longitude:p.coordinates[0],latitude:p.coordinates[1]};} inputs[field].value=f.address;chosen[field]={label:f.address,coordinates:[picked.longitude,picked.latitude]};setAddressToSave(f.address); if(map) marker(chosen[field].coordinates,f.label,f.category); }catch(e){note(e.message,true);}});wrap.append(b);});
    });
  }
  window.addEventListener('myovr:addresses-updated', async()=>{try{const {data}=await client.from('customer_favorite_addresses').select('id,label,address,category,latitude,longitude').eq('user_id',user.id).order('created_at',{ascending:false});favorites=data||[];renderFavoriteButtons();}catch(e){note('Les adresses favorites n’ont pas pu être actualisées.',true);}});
  window.addEventListener('myovr:profile-updated',async(e)=>{const previous=profile?.home_address;profile={...profile,...e.detail.profile};if((!inputs.destination.value||inputs.destination.value===previous)&&profile.home_address){inputs.destination.value=profile.home_address;try{chosen.destination=await resolve(profile.home_address);}catch(_){delete chosen.destination;}}renderFavoriteButtons();});
  async function attachAddressSuggestions(input, box, category) {
    if(!input||!box||!key())return;
    let timer, controller;
    input.addEventListener('input',()=>{input.dataset.lon='';input.dataset.lat='';clearTimeout(timer);controller?.abort();box.replaceChildren();box.hidden=true;if(input.value.trim().length<4)return;
      timer=setTimeout(async()=>{try{controller=new AbortController();const params=new URLSearchParams({text:input.value.trim(),apiKey:key(),filter:'countrycode:fr',lang:'fr',limit:'5'});const response=await fetch(`https://api.geoapify.com/v1/geocode/autocomplete?${params}`,{signal:controller.signal});if(!response.ok)throw new Error();const data=await response.json();(data.features||[]).forEach(feature=>{const p=feature.properties;const button=document.createElement('button');button.type='button';button.textContent=p.formatted;button.addEventListener('click',()=>{input.value=p.formatted;input.dataset.lon=p.lon;input.dataset.lat=p.lat;box.replaceChildren();box.hidden=true;});box.append(button);});box.hidden=!box.childElementCount;}catch(err){if(err.name!=='AbortError')note('Les suggestions d’adresses sont indisponibles.',true);}},250);
    });
    input.addEventListener('blur',()=>setTimeout(()=>{box.hidden=true;},180));
    input.addEventListener('focus',()=>{if(input.value.length>=4&&box.childElementCount)box.hidden=false;});
    input.dataset.favoriteCategory=category;
  }
  attachAddressSuggestions(document.getElementById('customer-home-address'),document.getElementById('profile-home-suggestions'),'home');
  attachAddressSuggestions(document.getElementById('customer-work-address'),document.getElementById('profile-work-suggestions'),'work');
  function setRoute(origin,destination,geometry){
    const data={type:'Feature',properties:{},geometry}; const draw=()=>{if(map.getSource('myovr-route'))map.getSource('myovr-route').setData(data);else{map.addSource('myovr-route',{type:'geojson',data});map.addLayer({id:'myovr-route-line',type:'line',source:'myovr-route',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#7028e8','line-width':6}});}};
    if(map.isStyleLoaded())draw();else map.once('load',draw);
    const bounds=new maplibre.LngLatBounds(origin.coordinates,origin.coordinates);geometry.coordinates.forEach(p=>bounds.extend(p));map.fitBounds(bounds,{padding:48,maxZoom:14,duration:450});marker(origin.coordinates,'Départ','start');marker(destination.coordinates,'Arrivée','end');
  }
  async function calculate(){
    const origin=chosen.origin, destination=chosen.destination; if(!origin||!destination) throw new Error('Choisissez une suggestion pour chaque adresse.');
    const params=new URLSearchParams({waypoints:`${endpoint(origin.coordinates)}|${endpoint(destination.coordinates)}`,mode:'drive',format:'geojson',apiKey:key()}); const res=await fetch(`https://api.geoapify.com/v1/routing?${params}`);if(!res.ok)throw new Error('Le calcul d’itinéraire Geoapify a échoué.');
    const f=(await res.json()).features?.[0], p=f?.properties;if(!f||!Number.isFinite(p?.time)||!Number.isFinite(p?.distance))throw new Error('Aucun itinéraire routier trouvé.');
    const coords=f.geometry.type==='LineString'?f.geometry.coordinates:f.geometry.coordinates.flat(); if(!coords.length)throw new Error('L’itinéraire est vide.');
    const duration=Math.ceil(p.time),distance=Math.round(p.distance),service=form.elements.service_type.value;
    if(duration>=50*60)throw new Error('Cette course dépasse la zone actuellement couverte par OVR.');
    const quote=service==='personal_return'?window.OVR_ROUTE_PRICING.getQuote(duration):null;
    points={origin,destination,geometry:{type:'LineString',coordinates:coords},duration,distance,quote}; setRoute(origin,destination,points.geometry);
    document.getElementById('myovr-booking-estimate').textContent=`${(distance/1000).toLocaleString('fr-FR',{maximumFractionDigits:1})} km · ${Math.ceil(duration/60)} min · ${quote?quote.label:'Tarif à confirmer par OVR'}`;
    form.querySelector('[data-booking-submit]').disabled=false; note('Itinéraire calculé. Vérifiez la date, le véhicule et les adresses avant d’envoyer la demande.');
  }
  document.querySelector('[data-booking-estimate]').addEventListener('click',async()=>{try{await calculate();}catch(e){note(e.message,true);form.querySelector('[data-booking-submit]').disabled=true;}});
  form.elements.service_type.addEventListener('change',()=>{form.querySelector('[data-booking-submit]').disabled=true;document.getElementById('myovr-booking-estimate').textContent='Recalculez l’itinéraire avec le service choisi.';});
  for(const name of Object.keys(inputs))bindAutocomplete(name);
  const pickup=form.elements.pickup_at; const minDate=new Date(Date.now()+2*60*60*1000+60*1000);minDate.setSeconds(0,0); pickup.min=new Date(minDate.getTime()-minDate.getTimezoneOffset()*60000).toISOString().slice(0,16);
  form.addEventListener('submit',async(e)=>{e.preventDefault();const button=form.querySelector('[data-booking-submit]');if(!points?.quote&&form.elements.service_type.value==='personal_return')return note('Calculez d’abord un itinéraire.',true);button.disabled=true;
    try{const pickupAt=new Date(pickup.value);if(!pickup.value||pickupAt.getTime()<Date.now()+2*60*60*1000)throw new Error('Choisissez une récupération au moins deux heures à l’avance.');
      const {error}=await client.rpc('create_my_ovr_booking',{p_service_type:form.elements.service_type.value,p_origin_label:points.origin.label,p_destination_label:points.destination.label,p_origin_point:{type:'Point',coordinates:points.origin.coordinates},p_destination_point:{type:'Point',coordinates:points.destination.coordinates},p_route_geometry:points.geometry,p_distance_meters:points.distance,p_duration_seconds:points.duration,p_pickup_at:pickupAt.toISOString(),p_vehicle_id:form.elements.vehicle_id.value||null,p_allow_foldable_transport:form.elements.allow_foldable_transport.checked});if(error)throw error;
      note('Votre demande a bien été enregistrée.');await window.MyOVRRefreshBookings?.();button.disabled=true;
    }catch(err){note(err.message||'La demande n’a pas pu être enregistrée.',true);button.disabled=false;}
  });
  document.getElementById('myovr-save-address-form').addEventListener('submit',async(e)=>{e.preventDefault();const f=e.currentTarget;try{const selected=Object.values(chosen).find(x=>x.label===f.elements.address.value);const p=selected||await resolve(f.elements.address.value);const {error}=await client.from('customer_favorite_addresses').insert({user_id:user.id,label:f.elements.label.value.trim(),address:p.label,category:f.elements.category.value,longitude:p.coordinates[0],latitude:p.coordinates[1]});if(error)throw error;const {data}=await client.from('customer_favorite_addresses').select('id,label,address,category,latitude,longitude').eq('user_id',user.id).order('created_at',{ascending:false});favorites=data||[];renderFavoriteButtons();f.reset();note('Adresse favorite enregistrée.');}catch(err){note(err.message||'Adresse non enregistrée.',true);}});
  const bookingPanel=document.querySelector('[data-myovr-panel="booking"]');if(bookingPanel){new MutationObserver(()=>{if(!bookingPanel.hidden&&map)requestAnimationFrame(()=>map.resize());}).observe(bookingPanel,{attributes:true,attributeFilter:['hidden']});}
  window.addEventListener('myovr:ready',async(e)=>{try{user=e.detail.user;profile=e.detail.profile;await loadOwned();}catch(err){note(err.message||'Le parcours de réservation est indisponible.',true);}});
  window.addEventListener('myovr:booking-created',()=>{const p=document.querySelector('[data-myovr-panel="bookings"]');if(p)window.MyOVRRefreshBookings?.();});
  window.addEventListener('myovr:theme-changed',(event)=>{if(!map)return;const style=`https://maps.geoapify.com/v1/styles/${styleForTheme(event.detail?.theme||document.querySelector('.myovr-app')?.dataset.theme)}/style.json?apiKey=${encodeURIComponent(key())}`;map.setStyle(style);map.once('styledata',()=>{if(points?.geometry)setRoute(points.origin,points.destination,points.geometry);});});
  window.addEventListener('myovr:onboarding-render',async(e)=>{if(e.detail.question!=='home_address'||!key())return;const input=document.getElementById('onboarding-home-address');if(!input)return;let box=document.createElement('div');box.className='myovr-suggestions';box.setAttribute('role','listbox');input.after(box);let timer,controller;input.addEventListener('input',()=>{clearTimeout(timer);controller?.abort();if(input.value.length<4){box.replaceChildren();return;}timer=setTimeout(async()=>{try{controller=new AbortController();const q=new URLSearchParams({text:input.value,apiKey:key(),filter:'countrycode:fr',lang:'fr',limit:'5'});const r=await fetch(`https://api.geoapify.com/v1/geocode/autocomplete?${q}`,{signal:controller.signal});const d=await r.json();box.replaceChildren();d.features?.forEach(f=>{const b=document.createElement('button');b.type='button';b.textContent=f.properties.formatted;b.addEventListener('click',()=>{input.value=f.properties.formatted;input.dataset.lon=f.properties.lon;input.dataset.lat=f.properties.lat;box.replaceChildren();});box.append(b);});}catch(_){}} ,250);});});
})();
