(() => {
  const unknown = 'Nous ne pouvons pas vérifier la zone pour le moment. Réessayez ou choisissez une autre adresse.';
  let regionData;
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  async function getRegion() {
    regionData ||= fetch('/assets/ovr-region-84.geojson?v=2026').then(async response => {
      if (!response.ok) throw new Error(unknown);
      const feature = await response.json();
      const geometry = feature.geometry;
      if (feature.properties?.code !== '84' || geometry?.type !== 'Polygon' || !geometry.coordinates?.[0]?.length) throw new Error(unknown);
      return geometry.coordinates;
    }).catch(error => { regionData = null; throw error; });
    return regionData;
  }
  function inRing([x, y], ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j], [bx, by] = ring[i];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }
  async function inside(point) {
    const coords = point.coordinates;
    if (!Array.isArray(coords) || coords.length !== 2 || !coords.every(Number.isFinite)) throw new Error(unknown);
    const country = normalize(point.countryCode);
    const region = normalize(point.regionCode);
    const state = normalize(point.regionName);
    if (country && country !== 'fr') return false;
    if (region === 'frara' || region === 'ara' || (country === 'fr' && region === '84') || state === 'auvergnerhonealpes') return true;
    if (/^fr[a-z]{3}$/.test(region) || ['iledefrance','bourgognefranchecomte','nouvelleaquitaine','occitanie','centrevaldeloire','provencealpescotedazur','bretagne','corse','grandest','hautsdefrance','normandie','paysdelaloire'].includes(state)) return false;
    const [lon,lat] = coords;
    if (lon < 1.8 || lon > 7.3 || lat < 44 || lat > 47) return false;
    const rings = await getRegion();
    return inRing(coords, rings[0]) && !rings.slice(1).some(ring => inRing(coords, ring));
  }
  async function issue(origin, destination) {
    try {
      const results = await Promise.all([origin, destination].map(point => point ? inside(point) : true));
      if (results.every(Boolean)) return '';
      const endpoint = !results[0] && !results[1] ? 'Les adresses de départ et d’arrivée sont' : !results[0] ? 'L’adresse de départ est' : 'L’adresse d’arrivée est';
      return `Nous ne couvrons pas encore ce secteur. ${endpoint} hors d’Auvergne-Rhône-Alpes.`;
    } catch { return unknown; }
  }
  function fromGeoapify(point, label = point.formatted) {
    return { label, coordinates: [Number(point.lon), Number(point.lat)], countryCode: point.country_code, regionCode: point.state_code, regionName: point.state };
  }
  window.OVR_ROUTE_COVERAGE = Object.freeze({ issue, fromGeoapify, unknown });
})();
