/* Fire Starts tab (#/starts): finds possible new wildfire starts from satellite heat detections and hands reporters a source kit for each one.
   Detection: NASA FIRMS VIIRS active-fire detections (NOAA-20, NOAA-21, Suomi NPP; last 7 days) plus NOAA HMS GOES-East/West detections (today, UTC).
   FIRMS is read through the site's /proxy/firms/* rewrite (FIRMS sends no CORS headers); when that is unavailable (local server) the same
   FIRMS VIIRS data is read from Esri's Living Atlas mirror. Detections are clustered (VIIRS 2 km, GOES 5 km); a cluster is a possible new start
   when its first detection falls inside the chosen window (no heat at that spot in the earlier days of the 7-day record). Each candidate is checked
   against NIFC WFIGS incidents (wildfires and prescribed burns) and CAL FIRE, so a reporter can see at a glance whether an agency has reported it.
   Reporter kit (per location, route #/starts/@lat,lon): NWS office + nearest town + active alerts, NIFC dispatch center (phone/email), GACC,
   federal initial-attack frequency zone, land jurisdiction, nearby ALERTCalifornia cameras (live thumbnails), scanner/radio links, social search
   links, unverified Bluesky posts, and team-maintained sources from data/reporter-sources.json (plus this-browser additions).
   Nothing is invented: every lookup shows its own error, satellite hotspots are labeled unconfirmed, and frequencies come only from published
   plans entered by the team. */
(function () {
  const { h, toast } = NS.ui;
  // DOM append/replace that skips null/false (Element.append would print them as text).
  const ok = n => n.filter(x => x != null && x !== false), fill = (el, ...n) => el.replaceChildren(...ok(n)), put2 = (el, ...n) => el.append(...ok(n));
  const HOUR = 3600000, DAY = 24 * HOUR, KM = 1000, LS = 'nsgs.firestarts.v1', LS_SRC = 'nsgs.firestarts.sources.v1', AUTO_MS = 10 * 60000;
  const FIPS = { '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY', '72': 'PR' };
  const STATE_FIPS = Object.fromEntries(Object.entries(FIPS).map(([k, v]) => [v, k]));
  const BOXES = [[-125, 24, -66, 50], [-170, 51, -129, 72], [-161, 18, -154, 23]]; // CONUS, Alaska, Hawaii
  const inBoxes = (lat, lon) => BOXES.some(b => lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]);
  const R = { viirs: 2, goes: 5 };     // clustering radius per sensor, km (VIIRS pixel 375 m; GOES pixel 2-4 km, HMS positions are pixel centers)
  const NEAR_OLD_KM = 8;               // earlier heat within this distance = maybe spread from an existing fire / recurring burn site
  const ARC = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/';
  const WFIGS = ARC + 'WFIGS_Incident_Locations_Current/FeatureServer/0/query';
  const DISPATCH = ARC + 'DMP_National_Dispatch_Boundaries_Public/FeatureServer/0/query', DISPATCH_LOC = ARC + 'DMP_National_Dispatch_Locations_Public/FeatureServer/0/query';
  const GACC = ARC + 'DMP_NationalGACCBoundaries_Public/FeatureServer/0/query', IAZONE = ARC + 'DMP_National_IA_Frequency_Zones_Federal_Public/FeatureServer/0/query';
  const JURIS = ARC + 'DMP_JurisdictionalUnits_Public/FeatureServer/0/query';
  const MIRROR = 'https://services9.arcgis.com/RHVPKKiFTONKtxq3/arcgis/rest/services/Satellite_VIIRS_Thermal_Hotspots_and_Fire_Activity/FeatureServer/0/query';
  const HMS = 'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/NOAA_Satellite_Fire_Detections_(v1)/FeatureServer/0/query';
  const AC_CAMS = 'https://cameras.alertcalifornia.org/public-camera-data/all_cameras-v3.json';
  const FIRMS_FILES = [['noaa-20-viirs-c2', 'J1_VIIRS_C2'], ['noaa-21-viirs-c2', 'J2_VIIRS_C2'], ['suomi-npp-viirs-c2', 'SUOMI_VIIRS_C2']]
    .flatMap(([dir, pre]) => ['USA_contiguous_and_Hawaii', 'Alaska'].map(reg => 'data/active_fire/' + dir + '/csv/' + pre + '_' + reg + '_7d.csv'));
  const GACC_URL = a => a === 'AICC' ? 'https://fire.ak.blm.gov/' : 'https://gacc.nifc.gov/' + a.toLowerCase() + '/';

  const fmtI = () => NS.Incidents.fmt;
  const ago = t => fmtI().ago(t), when = t => fmtI().when(t), acres = a => fmtI().acres(a);
  const copy = t => NS.Incidents.copy(t);
  const phone = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : p || ''; };
  const httpUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch (e) { return null; } };
  function km(aLat, aLon, bLat, bLon) { const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r, s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2; return 12742 * Math.asin(Math.sqrt(s)); }
  function bearing(aLat, aLon, bLat, bLon) { const r = Math.PI / 180, y = Math.sin((bLon - aLon) * r) * Math.cos(bLat * r), x = Math.cos(aLat * r) * Math.sin(bLat * r) - Math.sin(aLat * r) * Math.cos(bLat * r) * Math.cos((bLon - aLon) * r); return (Math.atan2(y, x) / r + 360) % 360; }
  const compass = d => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(d / 22.5) % 16];

  async function get(url, ms, kind) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 30000), host = new URL(url, location.href).host;
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + host);
      if (kind === 'text') { const ct = r.headers.get('content-type') || ''; if (/html/.test(ct)) throw new Error('Unexpected HTML from ' + host); return await r.text(); }
      const d = await r.json(); if (d && d.error) throw new Error(host + ': ' + (d.error.message || 'query failed')); return d;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'Timed out contacting ' + host : e.message === 'Failed to fetch' ? 'Could not reach ' + host + ' (network or CORS)' : e.message || 'Network error'); }
    finally { clearTimeout(t); }
  }
  // ArcGIS paging (resultOffset) until the service stops saying exceededTransferLimit.
  async function arcAll(base, params, page, max) {
    const out = [];
    for (let off = 0; off < (max || 60000); off += page) {
      const d = await get(base + '?' + new URLSearchParams(Object.assign({ f: 'json', returnGeometry: 'false', resultRecordCount: String(page), resultOffset: String(off) }, params)), 45000);
      out.push(...(d.features || []).map(f => f.attributes || {}));
      if (!d.exceededTransferLimit || !(d.features || []).length) break;
    }
    return out;
  }
  const arcPoint = (base, lat, lon, fields) => get(base + '?' + new URLSearchParams({ geometry: lon + ',' + lat, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: fields || '*', returnGeometry: 'false', f: 'json' }), 20000).then(d => (d.features || []).map(f => f.attributes || {}));

  /* ---------- detection sources ---------- */
  const satName = s => ({ N20: 'NOAA-20', N21: 'NOAA-21', N: 'Suomi NPP', 1: 'NOAA-20' })[s] || s;
  function parseCsv(text) {
    const lines = text.trim().split(/\r?\n/), head = lines.shift().split(','), ix = n => head.indexOf(n);
    const I = { lat: ix('latitude'), lon: ix('longitude'), d: ix('acq_date'), t: ix('acq_time'), sat: ix('satellite'), conf: ix('confidence'), frp: ix('frp'), dn: ix('daynight') };
    if (I.lat < 0 || I.d < 0) throw new Error('FIRMS file has an unexpected format');
    return lines.map(l => { const c = l.split(','), hm = String(c[I.t]).padStart(4, '0');
      return { lat: +c[I.lat], lon: +c[I.lon], t: Date.parse(c[I.d] + 'T' + hm.slice(0, 2) + ':' + hm.slice(2) + ':00Z'), sat: satName(c[I.sat]), kind: 'viirs', conf: c[I.conf], frp: +c[I.frp], dn: c[I.dn] }; })
      .filter(p => isFinite(p.lat) && isFinite(p.t));
  }
  const SOURCES = [
    { id: 'firms', name: 'NASA FIRMS VIIRS', short: 'FIRMS', home: 'https://firms.modaps.eosdis.nasa.gov/usfs/map/',
      about: 'VIIRS 375 m active-fire detections from NOAA-20, NOAA-21 and Suomi NPP, last 7 days (about 3-4 overpasses a day; data usually 1-3 h behind the overpass).',
      async load() {
        const res = await Promise.allSettled(FIRMS_FILES.map(f => get('/proxy/firms/' + f, 45000, 'text').then(parseCsv)));
        if (res.some(r => r.status === 'fulfilled')) { const pts = res.flatMap(r => r.status === 'fulfilled' ? r.value : []); pts.via = 'NASA FIRMS'; return pts; }
        // Same FIRMS VIIRS data, mirrored by Esri (CORS-enabled), used when the Netlify proxy is not available.
        const rows = (await Promise.all(BOXES.map(b => arcAll(MIRROR, { where: 'hours_old <= 168', geometry: b.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
          outFields: 'latitude,longitude,acq_time,satellite,confidence,frp,daynight', orderByFields: 'OBJECTID' }, 16000)))).flat();
        const pts = rows.map(a => ({ lat: +a.latitude, lon: +a.longitude, t: +a.acq_time, sat: satName(a.satellite), kind: 'viirs', conf: a.confidence, frp: +a.frp, dn: a.daynight })).filter(p => isFinite(p.lat) && p.t);
        pts.via = 'FIRMS via Esri Living Atlas mirror (proxy unavailable: ' + (res[0].reason && res[0].reason.message) + ')';
        return pts;
      } },
    { id: 'hms', name: 'NOAA HMS GOES detections', short: 'GOES', home: 'https://www.ospo.noaa.gov/products/land/hms.html',
      about: 'GOES-East/West fire detections (Next Generation Fire System) collected by NOAA\'s Hazard Mapping System, today (UTC). GOES scans every 5-10 minutes, so it often sees a start hours before the next VIIRS overpass.',
      async load() {
        const rows = await arcAll(HMS, { where: "Satellite LIKE 'GOES%'", outFields: 'Lon,Lat,YearDay,Time,Satellite,Method,FRP', orderByFields: 'FID' }, 2000, 40000);
        return rows.map(a => { const yd = String(a.YearDay), hm = String(a.Time).padStart(4, '0');
          const t = Date.UTC(+yd.slice(0, 4), 0, 1) + (+yd.slice(4) - 1) * DAY + (+hm.slice(0, 2)) * HOUR + (+hm.slice(2)) * 60000;
          return { lat: +a.Lat, lon: +a.Lon, t, sat: a.Satellite === 'GOES-EAST' ? 'GOES-East' : a.Satellite === 'GOES-WEST' ? 'GOES-West' : a.Satellite, kind: 'goes', frp: +a.FRP }; })
          .filter(p => isFinite(p.lat) && isFinite(p.t) && inBoxes(p.lat, p.lon));
      } },
    { id: 'wfigs', name: 'NIFC WFIGS incidents (WF + RX)', short: 'NIFC', home: 'https://data-nifc.opendata.arcgis.com/',
      about: 'Current interagency wildfire and prescribed-fire incident points, used to tell reported fires from unreported hotspots.',
      async load() {
        const q = new URLSearchParams({ where: "IncidentTypeCategory IN ('WF','RX')", outFields: 'IncidentName,IncidentTypeCategory,IncidentSize,POOState,POOCounty,FireDiscoveryDateTime,UniqueFireIdentifier,IrwinID',
          returnGeometry: 'true', outSR: '4326', resultRecordCount: '4000', f: 'geojson' });
        const d = await get(WFIGS + '?' + q, 45000);
        return (d.features || []).filter(f => f.geometry).map(f => { const p = f.properties || {}, c = f.geometry.coordinates;
          return { src: 'wfigs', name: (p.IncidentName || 'Unnamed').trim(), rx: p.IncidentTypeCategory === 'RX', acres: p.IncidentSize, state: String(p.POOState || '').replace(/^US-/, ''), county: p.POOCounty || '',
            start: p.FireDiscoveryDateTime || null, ref: p.UniqueFireIdentifier, lat: +c[1], lon: +c[0] }; });
      } },
    { id: 'calfire', name: 'CAL FIRE incidents', short: 'CAL FIRE', home: 'https://www.fire.ca.gov/incidents',
      about: 'Active CAL FIRE incidents (California; read through the site\'s /proxy/calfire rewrite).',
      async load() {
        const s = NS.Incidents && NS.Incidents.srcById('calfire'); if (!s) throw new Error('Incident module not loaded');
        return (await s.load()).filter(x => x.lat != null).map(x => ({ src: 'calfire', name: x.name, rx: /prescribed/i.test(x.type || ''), acres: x.acres, state: 'CA', county: x.county, start: x.start, url: x.url, lat: +x.lat, lon: +x.lon }));
      } }
  ];
  const srcById = id => SOURCES.find(s => s.id === id);

  /* ---------- clustering + classification (pure; exposed for tests) ---------- */
  function cluster(points) {
    const CELL = 0.1, grid = new Map(), parent = points.map((_, i) => i);
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const key = (a, b) => a + ':' + b;
    points.forEach((p, i) => { const k = key(Math.floor(p.lat / CELL), Math.floor(p.lon / CELL)); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
    points.forEach((p, i) => {
      const gy = Math.floor(p.lat / CELL), gx = Math.floor(p.lon / CELL);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) (grid.get(key(gy + dy, gx + dx)) || []).forEach(j => {
        if (j <= i) return; const q = points[j];
        if (km(p.lat, p.lon, q.lat, q.lon) <= Math.max(R[p.kind] || 2, R[q.kind] || 2)) { const a = find(i), b = find(j); if (a !== b) parent[a] = b; }
      });
    });
    const groups = new Map(); points.forEach((p, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(p); });
    return [...groups.values()].map(pts => {
      const vi = pts.filter(p => p.kind === 'viirs'), base = vi.length ? vi : pts;  // VIIRS positions are ~10x sharper than GOES
      const lat = base.reduce((s, p) => s + p.lat, 0) / base.length, lon = base.reduce((s, p) => s + p.lon, 0) / base.length;
      const ts = pts.map(p => p.t);
      return { lat, lon, pts, n: pts.length, first: Math.min(...ts), last: Math.max(...ts), sats: [...new Set(pts.map(p => p.sat))], maxFrp: Math.max(0, ...pts.map(p => p.frp || 0)),
        high: pts.some(p => p.conf === 'high' || p.conf === 'h'), goes: pts.some(p => p.kind === 'goes'), viirs: vi.length };
    });
  }
  // strong: seen by 2+ satellites, or 4+ detections, or FRP >= 25 MW. moderate: 2+ detections, FRP >= 8 MW or a high-confidence pixel. weak: one detection.
  const signal = c => (c.sats.length >= 2 || c.n >= 4 || c.maxFrp >= 25) ? 'strong' : (c.n >= 2 || c.maxFrp >= 8 || c.high) ? 'moderate' : 'weak';
  const SIG_RANK = { strong: 0, moderate: 1, weak: 2 };
  // Incident search radius: 5 km, or twice the radius of a circle of the incident's reported size (large fires spread far from the origin point).
  const incRadius = x => Math.max(5, 2 * Math.sqrt(Math.max(0, +x.acres || 0) * 4046.86 / Math.PI) / KM);
  function nearestIncident(lat, lon, incidents) {
    let best = null;
    incidents.forEach(x => { if (!isFinite(x.lat)) return; const d = km(lat, lon, x.lat, x.lon); if (d <= incRadius(x) && (!best || d < best.d)) best = { x, d }; });
    return best;
  }
  /* Candidates for the window [now - hours, now]: satellite clusters whose first detection is inside the window, plus agency-reported new
     wildfires with no satellite heat nearby. status: new (unreported hotspot) | confirmed (agency incident discovered in or near the window) |
     known (activity at an older incident) | rx (prescribed burn) | report (agency report, no satellite heat yet). */
  function classify(clusters, incidents, hours, now) {
    now = now || Date.now(); const since = now - hours * HOUR, out = [];
    const older = clusters.filter(c => c.first < since);
    clusters.filter(c => c.first >= since).forEach(c => {
      const m = nearestIncident(c.lat, c.lon, incidents), sig = signal(c);
      let status = 'new';
      if (m) status = m.x.rx ? 'rx' : (m.x.start && m.x.start >= c.first - DAY) ? 'confirmed' : 'known';
      const nearOld = status === 'new' && older.some(o => Math.abs(o.lat - c.lat) < 0.15 && km(o.lat, o.lon, c.lat, c.lon) <= NEAR_OLD_KM);
      out.push({ id: 'hs:' + c.lat.toFixed(3) + ',' + c.lon.toFixed(3), kind: 'hotspot', lat: c.lat, lon: c.lon, t: c.first, c, sig, status, match: m, nearOld });
    });
    incidents.filter(x => !x.rx && x.start && x.start >= since && isFinite(x.lat)).forEach(x => {
      if (out.some(o => o.match && o.match.x === x)) return;
      const heat = clusters.find(c => km(c.lat, c.lon, x.lat, x.lon) <= incRadius(x));
      if (heat) return; // satellite saw heat there before the window: a known burn area, not a new-start signal
      if (out.some(o => o.kind === 'report' && km(o.lat, o.lon, x.lat, x.lon) < 3)) return; // same fire in NIFC and CAL FIRE
      out.push({ id: 'inc:' + (x.ref || x.name + x.lat.toFixed(2)), kind: 'report', lat: x.lat, lon: x.lon, t: x.start, sig: null, status: 'report', match: { x, d: 0 } });
    });
    // One agency incident = one row: keep the earliest/strongest hotspot cluster that matched it.
    const byInc = new Map();
    out.forEach(o => { if (!o.match || o.kind !== 'hotspot') return; const k = o.match.x; const prev = byInc.get(k); if (!prev || o.t < prev.t) byInc.set(k, o); });
    return out.filter(o => o.kind !== 'hotspot' || !o.match || byInc.get(o.match.x) === o);
  }
  const STATUS = {
    new: ['Possible new start', 'err', 'Satellite heat with no NIFC or CAL FIRE incident nearby. Unconfirmed: could be a new wildfire, an agricultural or debris burn, or an industrial heat source.'],
    confirmed: ['Agency-reported new fire', 'warn', 'Satellite heat at an incident an agency reported recently.'],
    known: ['Activity at older incident', '', 'New heat at an incident discovered more than a day before the first detection.'],
    rx: ['Prescribed burn', 'ok', 'Matches a prescribed-fire incident in NIFC.'],
    report: ['Agency report, no satellite heat yet', 'warn', 'New wildfire in NIFC or CAL FIRE with no satellite detection nearby (small or brief fires are often never detected).']
  };

  /* ---------- county lookup (us-atlas, point in polygon) ---------- */
  let countiesP = null;
  function loadCounties() {
    return countiesP || (countiesP = NS.fetchJSON('https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/counties-10m.json', 45000).then(t => {
      const feats = NS.topoToFC(t).features.map(f => { const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; let a = 180, b = 90, c = -180, d = -90;
        polys.forEach(p => p[0].forEach(([x, y]) => { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }));
        return { geoid: f.properties.GEOID, name: f.properties.NAME, polys, bb: [a, b, c, d] }; });
      const idx = new Map(); feats.forEach(f => { for (let y = Math.floor(f.bb[1]); y <= Math.floor(f.bb[3]); y++) for (let x = Math.floor(f.bb[0]); x <= Math.floor(f.bb[2]); x++) { const k = y + ':' + x; (idx.get(k) || idx.set(k, []).get(k)).push(f); } });
      return idx;
    }).catch(e => { countiesP = null; throw e; }));
  }
  const inRing = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) o = !o; } return o; };
  function countyAt(idx, lat, lon) {
    const f = (idx.get(Math.floor(lat) + ':' + Math.floor(lon)) || []).find(f => lon >= f.bb[0] && lon <= f.bb[2] && lat >= f.bb[1] && lat <= f.bb[3] && f.polys.some(p => inRing(lon, lat, p[0]) && !p.slice(1).some(hole => inRing(lon, lat, hole))));
    return f ? { fips: f.geoid, name: f.name, state: FIPS[f.geoid.slice(0, 2)] || '' } : null;
  }

  /* ---------- shared cache ---------- */
  const cache = { data: {}, err: {}, at: 0, clusters: null, inflight: null, counties: null, countyErr: '' };
  async function loadAll() {
    if (cache.inflight) return cache.inflight;
    cache.inflight = (async () => {
      await Promise.all([...SOURCES.map(s => s.load().then(d => { cache.data[s.id] = d; cache.err[s.id] = ''; }, e => { cache.data[s.id] = null; cache.err[s.id] = e.message || String(e); })),
        loadCounties().then(i => { cache.counties = i; cache.countyErr = ''; }, e => { cache.countyErr = e.message; })]);
      const pts = [...(cache.data.firms || []), ...(cache.data.hms || [])];
      cache.clusters = cluster(pts); cache.at = Date.now();
    })();
    try { await cache.inflight; } finally { cache.inflight = null; }
  }
  const incidents = () => [...(cache.data.wfigs || []), ...(cache.data.calfire || [])];

  /* ---------- team source directory ---------- */
  let teamP = null;
  const loadTeam = () => teamP || (teamP = get('data/reporter-sources.json', 15000).then(d => ({ entries: Array.isArray(d.entries) ? d.entries : [], err: '' }), e => { teamP = null; return { entries: [], err: e.message }; }));
  const localSources = () => { try { const v = JSON.parse(localStorage.getItem(LS_SRC)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const saveLocal = a => { try { localStorage.setItem(LS_SRC, JSON.stringify(a)); return true; } catch (e) { toast('Could not save in this browser: ' + e.message, 'err'); return false; } };
  const prefs = () => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } };
  const savePrefs = p => { try { localStorage.setItem(LS, JSON.stringify(p)); } catch (e) {} };

  NS.FireStarts = { SOURCES, cluster, classify, signal, nearestIncident, countyAt, loadCounties, cache, loadAll, STATUS, km, parseCsv };

  /* ================= view ================= */
  NS.FireStartsView = async function (arg) {
    const p = prefs();
    const st = { hours: p.hours || 24, state: p.state || '', minSig: p.minSig || 'moderate', showKnown: !!p.showKnown, showRx: !!p.showRx, sort: p.sort || 'new', auto: !!p.auto,
      busy: false, sel: null, seen: null, fresh: new Set(), showAll: false };
    const persist = () => savePrefs({ hours: st.hours, state: st.state, minSig: st.minSig, showKnown: st.showKnown, showRx: st.showRx, sort: st.sort, auto: st.auto });
    const m = /^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(decodeURIComponent(arg || ''));
    if (m) st.sel = { lat: +m[1], lon: +m[2] };

    const root = h('div', { class: 'incidents firestarts' }, h('h1', {}, 'New Starts'),
      h('p', { class: 'sub' }, 'Possible new fires and other incidents to cover, on one map: radio traffic from NWTT scanners (transcribed, keyword-detected and geocoded) and satellite heat detections (NASA FIRMS VIIRS and NOAA GOES), checked against agency incident reports. Click any item for a reporter kit: who dispatches it, radio, cameras, weather and social channels to watch. Radio and satellite items are unconfirmed until an agency confirms them.'));
    const bar = h('div', { class: 'bar' }), srcs = h('div', { id: 'fsSources', class: 'incsrc' }), mapBox = h('div', { id: 'fsMap', class: 'fsmap' });
    const list = h('section', { id: 'fsList', class: 'fslist' }), kit = h('section', { id: 'fsKit', class: 'fskit' }), scan = h('section', { id: 'fsScanner' });
    root.append(bar, srcs, mapBox, h('div', { class: 'fscols' }, h('div', { class: 'fsleft' }, scan, list), kit));
    let rows = [], map = null;
    st.radio = { incidents: [], unlocated: [] };
    /* ---------- radio scanner layer ---------- */
    function regroupRadio() {
      const R = NS.Radio, since = Date.now() - st.hours * HOUR;
      const g = R.group(R.store.calls.filter(c => c.t >= since));
      g.incidents.forEach(i => { const c = cache.counties && countyAt(cache.counties, i.lat, i.lon); i.county = c; i.state = c ? c.state : ''; i.kind = 'radio'; i.t = i.last; i.status = 'radio';
        const rx = R.rxById(i.rx); i.rxName = rx ? rx.name : 'Unknown receiver'; });
      const disp = ((st.feeds && st.feeds.incidents) || []).filter(i => i.t >= since);
      disp.forEach(i => { const c = cache.counties && countyAt(cache.counties, i.lat, i.lon); i.county = c; i.state = c ? c.state : (i.feed.state || ''); i.status = 'radio'; i.rxName = i.feed.name; });
      const all = [...g.incidents, ...disp].sort((a, b) => b.t - a.t);
      st.radio = { incidents: all.filter(i => !st.state || i.state === st.state), unlocated: g.unlocated, all };
    }
    const nearSat = i => rows.find(r => r.kind === 'hotspot' && km(r.lat, r.lon, i.lat, i.lon) <= 5);
    const nearRadio = r => (st.radio.all || []).find(i => km(r.lat, r.lon, i.lat, i.lon) <= 5);
    async function refreshFeeds() { try { st.feeds = await NS.Radio.loadFeeds(Math.max(st.hours, 24)); } catch (e) { st.feeds = { incidents: [], status: [{ name: 'Dispatch feeds', err: e.message }] }; } }
    async function loadRadio() {
      st.radioBusy = true; drawScanner(); const fp = refreshFeeds();
      try { await NS.Radio.load(Math.max(st.hours, 24), c => { regroupRadio(); drawScanner(); drawList(); drawMap(); if (c.cls && c.cls.cat === 'wildfire') toast('Radio: ' + c.cls.label + (c.geo ? ' near ' + c.geo.name : '') + ' — "' + c.transcript.slice(0, 80) + '"', 'ok', 9000); }); }
      catch (e) { NS.Radio.store.err = e.message; }
      await fp; st.radioBusy = false; regroupRadio(); drawScanner(); drawList(); drawMap();
    }
    function drawScanner() {
      const R = NS.Radio, S = R.store, cloud = S.status;
      const head = h('h2', {}, 'Radio & dispatch', h('span', { class: 'hint' }, ' · last ' + st.hours + ' h'), ' ', h('span', { class: 'tag warn' }, 'UNVERIFIED'));
      const feedLine = h('div', { class: 'row', id: 'fsFeeds', style: 'flex-wrap:wrap;gap:6px;margin-bottom:6px' }, h('span', { class: 'hint' }, 'Free dispatch feeds:'),
        ...((st.feeds && st.feeds.status) || []).map(f => f.err ? h('span', { class: 'tag err', title: f.err }, f.name + ': error') : h('a', { class: 'tag ok', href: f.home || '#', target: '_blank', rel: 'noopener', title: f.n + ' calls in window, ' + f.kept + ' fire/hazmat-related' }, f.name + ' · ' + f.kept)),
        st.feeds ? null : h('span', { class: 'hint' }, 'loading…'));
      const status = st.radioBusy ? h('p', { class: 'hint' }, 'Reading scanner calls…')
        : cloud === 'cloud' ? h('p', { class: 'hint', id: 'fsRxStatus' }, 'NWTT receivers (optional): ', S.receivers.length ? S.receivers.map(r => r.name + (r.active ? '' : ' (revoked)') + ' · last call ' + (r.last_seen ? ago(Date.parse(r.last_seen)) : 'never')).join(' · ') + ' · ' + S.calls.length + ' calls loaded, live updates on' : 'No receivers registered yet. An administrator can add one below; setup guide: OBS Setup Guide → Radio scanner.')
        : cloud === 'error' ? h('div', { class: 'tag err', style: 'white-space:normal', id: 'fsRxStatus' }, S.err)
        : h('p', { class: 'hint', id: 'fsRxStatus' }, cloud === 'signedout' ? 'Optional NWTT receivers: sign in to the cloud to see them. Live listening and pasted notes work without them.' : 'Optional NWTT receivers need the shared cloud. Live listening and pasted notes work without them.');
      const items = st.radio.incidents;
      const lst = items.length ? h('ul', { class: 'incfeed fsrows' }, items.slice(0, 60).map(i => {
        const lastCall = i.kind === 'dispatch' ? { transcript: 'Dispatched as: ' + i.type } : i.calls[i.calls.length - 1], sat = nearSat(i), isSel = st.sel && Math.abs(st.sel.lat - i.lat) < 1e-6 && Math.abs(st.sel.lon - i.lon) < 1e-6;
        return h('li', { class: 'fsrow st-radio' + (isSel ? ' sel' : ''), style: 'border-left-color:' + i.color, 'data-id': i.id, tabindex: '0', role: 'button', onclick: () => select({ lat: i.lat, lon: i.lon }, i), onkeydown: e => { if (e.key === 'Enter') select({ lat: i.lat, lon: i.lon }, i); } },
          h('span', { class: 'when', title: when(i.first) }, ago(i.last)), h('span', { class: 'tag', style: 'border-color:' + i.color + ';color:' + i.color }, i.label), i.kind === 'dispatch' ? h('span', { class: 'tag ok', title: 'Official dispatch (CAD) record from ' + i.feed.name }, 'dispatch') : null,
          h('span', { class: 'grow' }, h('b', {}, i.place || (i.lat.toFixed(3) + ', ' + i.lon.toFixed(3))), i.exact ? '' : h('span', { class: 'hint', title: 'Located from a street, highway or landmark, not an exact address' }, ' (approx.)'),
            h('span', { class: 'hint' }, ' · ' + i.rxName + (i.kind === 'dispatch' ? '' : ' · ' + i.calls.length + ' call' + (i.calls.length === 1 ? '' : 's'))), h('div', { class: 'posttext hint' }, '"' + lastCall.transcript.slice(0, 160) + '"')),
          ...i.ups.map(u => h('span', { class: 'tag err' }, u)), ...i.downs.map(d => h('span', { class: 'tag ok' }, d)), sat ? h('span', { class: 'tag warn', title: 'Satellite hotspot within 5 km' }, 'satellite heat') : null);
      })) : h('div', { class: 'empty', id: 'fsRadioEmpty' }, st.radioBusy ? 'Loading…' : 'No located fire, evacuation, hazmat or vehicle traffic in this window. Start live listening on an online scanner feed, paste notes, or add a dispatch feed.');
      const un = st.radio.unlocated;
      const unl = un.length ? h('details', { id: 'fsUnlocated' }, h('summary', { class: 'hint' }, un.length + ' detected call' + (un.length === 1 ? '' : 's') + ' without a usable location'),
        h('ul', { class: 'incsocial' }, un.slice(0, 50).map(c => { const rx = NS.Radio.rxById(c.rx); return h('li', {}, h('div', { class: 'row' }, h('span', { class: 'tag', style: 'border-color:' + R.CATS[c.cls.cat].color + ';color:' + R.CATS[c.cls.cat].color }, c.cls.label), h('span', { class: 'hint' }, ago(c.t) + ' · ' + (rx ? rx.name : '') + (c.channel ? ' · ' + c.channel : '')), c.geoErr ? h('span', { class: 'tag err', title: c.geoErr }, 'geocoding failed') : null), h('div', { class: 'posttext' }, c.transcript.slice(0, 400))); }))) : null;
      fill(scan, head, feedLine, listenBox(), lst, unl, notesForm(), status, receiversPanel());
    }
    /* Listen live: Whisper in the browser on a shared tab (online scanner feed) or an audio input (scanner line-in). */
    function listenBox() {
      const L = NS.RadioListen, act = L.active;
      L.hook = () => { if (!scan.isConnected) return; const s = document.getElementById('fsListenStatus'), lg = document.getElementById('fsListenLog'); if (s && L.statusText) { s.textContent = L.statusText[0]; s.className = 'tag ' + (L.statusText[1] || ''); } if (lg) fill(lg, ...logItems()); };
      const logItems = () => L.log.slice(0, 12).map(e => h('li', { class: e.keep ? 'keep' : '' }, h('span', { class: 'hint' }, new Date(e.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) + ' '), e.keep ? h('span', { class: 'tag warn' }, 'saved') : null, ' ' + e.text));
      const src = h('select', { id: 'fsListenSrc', 'aria-label': 'Audio source' }, h('option', { value: 'tab' }, 'A browser tab playing a scanner feed'), h('option', { value: 'input' }, 'Audio input (scanner line-in or mic)'));
      const area = h('input', { type: 'text', id: 'fsListenArea', placeholder: 'Area the feed covers, e.g. Hemet, CA', style: 'width:230px', value: (L.lastArea || ''), 'aria-label': 'Area the feed covers' });
      const label = h('input', { type: 'text', id: 'fsListenLabel', placeholder: 'Feed name, e.g. Riverside Co. Fire', style: 'width:200px', value: (L.lastLabel || ''), 'aria-label': 'Feed name' });
      const model = h('select', { id: 'fsListenModel', 'aria-label': 'Speech model' }, h('option', { value: 'tiny.en' }, 'Fast (tiny.en)'), h('option', { value: 'base.en' }, 'Accurate (base.en)'));
      const start = async () => {
        if (!area.value.trim()) { toast('Enter the area the feed covers, so spoken places can be found on the map.', 'err'); return; }
        if (!NS.config.token) { toast('A Mapbox token is needed to place calls on the map.', 'err'); return; }
        let g; try { g = (await NS.geocode(area.value.trim(), NS.config.token, { country: 'us' }))[0]; } catch (e) { toast('Area lookup failed: ' + e.message, 'err'); return; }
        if (!g) { toast('Area not found: ' + area.value, 'err'); return; }
        L.lastArea = area.value.trim(); L.lastLabel = label.value.trim();
        const rxInfo = { id: 'listen:' + g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: (label.value.trim() || 'Live listen') + ' (' + g.name.split(',')[0] + ')', center_lat: g.center[1], center_lon: g.center[0], radius_km: 60 };
        try {
          await L.start({ source: src.value, rxInfo, model: model.value, label: label.value.trim() || 'Live listen',
            onStatus: (t, lvl) => { L.statusText = [t, lvl]; L.hook && L.hook(); },
            onLine: e => { L.hook && L.hook(); if (e.keep && scan.isConnected) loadRadio(); },
            onStop: () => { if (scan.isConnected) drawScanner(); } });
          drawScanner();
        } catch (e) { toast(e.name === 'NotAllowedError' ? 'Audio sharing was cancelled.' : e.message, 'err', 9000); }
      };
      return h('div', { class: 'fssec fslisten', id: 'fsListen' },
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('b', {}, 'Listen live (free)'), act ? h('span', { class: 'tag ok' }, 'ON · ' + act.label) : null,
          act ? h('span', { id: 'fsListenStatus', class: 'tag ' + ((L.statusText || [])[1] || '') }, (L.statusText || ['Listening'])[0]) : null),
        act ? null : h('div', { class: 'bar' }, src, label, area, model, h('button', { class: 'btn primary', id: 'fsListenStart', onclick: start }, 'Start listening')),
        act ? h('div', { class: 'row' }, h('button', { class: 'btn danger', id: 'fsListenStop', onclick: () => { L.stop(); drawScanner(); } }, 'Stop listening'), h('span', { class: 'hint' }, 'Keeps listening while you use other tabs of the Studio.')) : null,
        h('p', { class: 'hint' }, 'Open an online scanner feed in another tab (', h('a', { href: 'https://www.broadcastify.com/listen/', target: '_blank', rel: 'noopener' }, 'Broadcastify'), ', ', h('a', { href: 'https://openmhz.com/', target: '_blank', rel: 'noopener' }, 'OpenMHz'),
          ' or an agency stream), press Start, pick that tab and tick "Share tab audio". Speech-to-text runs in this browser (free; the model downloads once). Only fire, smoke, evacuation and hazmat lines are kept, in this browser; audio is never stored.'),
        L.log.length ? h('ul', { class: 'fslog', id: 'fsListenLog' }, ...logItems()) : act ? h('ul', { class: 'fslog', id: 'fsListenLog' }) : null);
    }
    function notesForm() {
      const area = h('input', { type: 'text', id: 'fsNotesArea', placeholder: 'Area, e.g. Hemet, CA', style: 'width:200px', 'aria-label': 'Area the scanner covers' });
      const ta = h('textarea', { id: 'fsNotes', rows: 4, style: 'width:100%', placeholder: '14:32 Engine 31 respond vegetation fire 4500 Pine Canyon Road\n14:40 E31 on scene, 2 acres, moderate rate of spread', 'aria-label': 'Scanner notes, one call per line' });
      const add = async () => {
        if (!ta.value.trim() || !area.value.trim()) { toast('Enter the area and at least one line.', 'err'); return; }
        if (!NS.config.token) { toast('A Mapbox token is needed to place calls on the map.', 'err'); return; }
        try {
          const g = (await NS.geocode(area.value.trim(), NS.config.token, { country: 'us' }))[0]; if (!g) { toast('Area not found: ' + area.value, 'err'); return; }
          const rxInfo = { id: 'manual:' + g.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: 'Scanner notes (' + g.name.split(',')[0] + ')', center_lat: g.center[1], center_lon: g.center[0], radius_km: 50 };
          NS.Radio.saveManual([...NS.Radio.loadManual(), ...NS.Radio.parseNotes(ta.value, rxInfo)]); ta.value = ''; toast('Notes added.', 'ok'); loadRadio();
        } catch (e) { toast('Could not add notes: ' + e.message, 'err'); }
      };
      return h('details', { id: 'fsNotesBox' }, h('summary', { class: 'hint' }, 'Paste scanner notes (this browser only)'),
        h('div', { class: 'fsform' }, h('label', { class: 'row' }, 'Area ', area), ta, h('div', { class: 'row' }, h('button', { class: 'btn', id: 'fsNotesAdd', onclick: add }, 'Add notes'),
          h('button', { class: 'btn sm', onclick: () => { NS.Radio.saveManual([]); loadRadio(); } }, 'Clear my notes'),
          h('span', { class: 'hint' }, 'One call per line, optionally starting with a time (14:32). Lines are classified and located like receiver calls.'))));
    }
    function receiversPanel() {
      if (!(NS.Cloud && NS.Cloud.status === 'ready' && NS.Cloud.can('admin')) || NS.Radio.store.status !== 'cloud') return null;
      const f = { name: h('input', { type: 'text', placeholder: 'Hemet Pi', 'aria-label': 'Receiver name', style: 'width:140px' }), area: h('input', { type: 'text', placeholder: 'Riverside Co. fire dispatch', 'aria-label': 'Area', style: 'width:200px' }),
        ll: h('input', { type: 'text', placeholder: 'lat, lon of coverage center', 'aria-label': 'Center', style: 'width:170px' }), r: h('input', { type: 'number', value: 60, min: 5, max: 400, 'aria-label': 'Radius km', style: 'width:70px' }) };
      const create = async () => {
        const m = /(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/.exec(f.ll.value); if (!f.name.value.trim() || !m) { toast('Name and center (lat, lon) are required.', 'err'); return; }
        const r = await NS.Cloud.client.rpc('gs_radio_receiver_create', { p_name: f.name.value.trim(), p_area: f.area.value.trim(), p_lat: +m[1], p_lon: +m[2], p_radius_km: +f.r.value || 60 });
        if (r.error) { toast(NS.Cloud.msg(r.error), 'err'); return; }
        const cfg = 'SUPABASE_URL=' + NS.config.supabase.url + '\nSUPABASE_ANON_KEY=' + NS.config.supabase.anonKey + '\nRECEIVER_TOKEN=' + r.data.token;
        await NS.ui.dialog('Receiver token (shown once)', h('div', {}, h('p', {}, 'Put these lines in /etc/nwtt-radio.env on the receiver. The token cannot be shown again; revoke the receiver and create a new one if it is lost.'), h('pre', { class: 'inctext', id: 'fsRxToken', style: 'user-select:all' }, cfg),
          h('button', { class: 'btn', onclick: () => copy(cfg) }, 'Copy')));
        loadRadio();
      };
      return h('details', { id: 'fsReceivers' }, h('summary', { class: 'hint' }, 'Radio receivers (administrators)'),
        h('table', { class: 't' }, h('tbody', {}, NS.Radio.store.receivers.map(r => h('tr', {}, h('td', {}, h('b', {}, r.name), h('div', { class: 'hint' }, r.area)), h('td', {}, r.center_lat.toFixed(3) + ', ' + r.center_lon.toFixed(3) + ' · ' + r.radius_km + ' km'),
          h('td', {}, r.last_seen ? 'last call ' + ago(Date.parse(r.last_seen)) + ' · ' + r.last_count + ' total' : 'never connected'),
          h('td', {}, h('button', { class: 'btn sm' + (r.active ? ' danger' : ''), onclick: async () => { if (!(await NS.ui.confirm(r.active ? 'Revoke receiver' : 'Re-enable receiver', (r.active ? 'Revoke "' : 'Re-enable "') + r.name + '"? ' + (r.active ? 'It will be refused until re-enabled.' : ''), r.active ? 'Revoke' : 'Enable', r.active))) return; const x = await NS.Cloud.client.rpc('gs_radio_receiver_set_active', { p_id: r.id, p_active: !r.active }); x.error ? toast(NS.Cloud.msg(x.error), 'err') : loadRadio(); } }, r.active ? 'Revoke' : 'Enable')))))),
        h('div', { class: 'bar' }, f.name, f.area, f.ll, h('label', { class: 'row' }, 'Radius km ', f.r), h('button', { class: 'btn', id: 'fsRxCreate', onclick: create }, 'Register receiver')));
    }

    function computeRows() {
      if (!cache.clusters) return [];
      const all = classify(cache.clusters, incidents(), st.hours);
      all.forEach(r => { const c = cache.counties && countyAt(cache.counties, r.lat, r.lon); r.county = c; r.state = c ? c.state : (r.match && r.match.x.state) || ''; });
      st.allRows = all.filter(r => r.county || r.kind === 'report');
      return all.filter(r => (r.county || r.kind === 'report') && (!st.state || r.state === st.state) && (st.showKnown || r.status !== 'known') && (st.showRx || r.status !== 'rx') &&
        (!r.sig || SIG_RANK[r.sig] <= SIG_RANK[st.minSig]))
        .sort(st.sort === 'signal' ? (a, b) => (SIG_RANK[a.sig] ?? 3) - (SIG_RANK[b.sig] ?? 3) || b.t - a.t : (a, b) => b.t - a.t);
    }
    async function load() {
      if (st.busy) return; st.busy = true; drawBar(); drawSources();
      const rp = loadRadio();
      await loadAll(); await rp;
      rows = computeRows();
      const ids = new Set(rows.filter(r => r.status === 'new' || r.status === 'report' || r.status === 'confirmed').map(r => r.id));
      st.fresh = st.seen ? new Set([...ids].filter(i => !st.seen.has(i))) : new Set();
      if (st.seen && st.fresh.size) toast(st.fresh.size + ' new possible start' + (st.fresh.size === 1 ? '' : 's') + ' since the last check.', 'ok', 8000);
      st.seen = ids; st.busy = false; draw();
      if (st.sel && !st.selRow) { const r = [...rows, ...st.radio.incidents].find(r => Math.abs(r.lat - st.sel.lat) < 1e-4 && Math.abs(r.lon - st.sel.lon) < 1e-4); if (r) { st.selRow = r; drawKit(); } }
    }
    function draw() { rows = computeRows(); regroupRadio(); drawBar(); drawSources(); drawScanner(); drawList(); drawMap(); if (st.sel && !kit.dataset.at) drawKit(); }

    function drawBar() {
      const states = [...new Set([...(st.allRows || []), ...(st.radio.all || [])].map(r => r.state).filter(Boolean))].sort();
      if (st.state && !states.includes(st.state)) states.push(st.state);
      const sel = (id, label, opts, val, on) => h('label', { class: 'row' }, label + ' ', h('select', { id, 'aria-label': label, onchange: e => on(e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val) }, l))));
      const chk = (id, label, val, on, title) => h('label', { class: 'row', title }, h('input', { type: 'checkbox', id, checked: val, onchange: e => on(e.target.checked) }), label);
      const coord = h('input', { type: 'text', id: 'fsCoord', placeholder: 'lat, lon', style: 'width:150px', 'aria-label': 'Build a reporter kit for coordinates' });
      const go = () => { const mm = /(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/.exec(coord.value); if (!mm || Math.abs(+mm[1]) > 90 || Math.abs(+mm[2]) > 180) { toast('Enter coordinates as "lat, lon", e.g. 34.12, -117.45', 'err'); return; } select({ lat: +mm[1], lon: +mm[2] }); };
      coord.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      fill(bar, 
        h('button', { class: 'btn primary', id: 'fsRefresh', disabled: st.busy, onclick: load }, st.busy ? 'Checking satellites…' : 'Refresh'),
        sel('fsWindow', 'First detected within', [[3, '3 hours'], [6, '6 hours'], [12, '12 hours'], [24, '24 hours'], [48, '48 hours']], st.hours, v => { st.hours = +v; persist(); draw(); }),
        sel('fsState', 'State', [['', 'All states'], ...states.map(s => [s, s])], st.state, v => { st.state = v; persist(); draw(); }),
        sel('fsSignal', 'Signal', [['weak', 'All (incl. single pixels)'], ['moderate', 'Moderate or strong'], ['strong', 'Strong only']], st.minSig, v => { st.minSig = v; persist(); draw(); }),
        sel('fsSort', 'Sort', [['new', 'Newest first'], ['signal', 'Strongest first']], st.sort, v => { st.sort = v; persist(); draw(); }),
        chk('fsKnown', 'Older incidents', st.showKnown, v => { st.showKnown = v; persist(); draw(); }, 'Also list new heat at incidents discovered more than a day earlier'),
        chk('fsRx', 'Prescribed burns', st.showRx, v => { st.showRx = v; persist(); draw(); }, 'Also list hotspots that match a NIFC prescribed burn'),
        chk('fsAuto', 'Auto-refresh (10 min)', st.auto, v => { st.auto = v; persist(); }),
        h('span', { class: 'row' }, coord, h('button', { class: 'btn', id: 'fsCoordGo', onclick: go }, 'Kit for location')));
    }
    function drawSources() {
      fill(srcs, ...SOURCES.map(s => {
        const d = cache.data[s.id], e = cache.err[s.id], newest = d && d.length && (s.id === 'firms' || s.id === 'hms') ? Math.max(...d.map(x => x.t || 0)) : null;
        const status = e ? 'error' : d ? d.length + (s.id === 'firms' || s.id === 'hms' ? ' detections' : ' incidents') + (newest ? ' · newest ' + ago(newest) : '') : st.busy ? 'loading…' : 'not loaded';
        return h('div', { class: 'incsrcitem' + (e ? ' err' : ''), 'data-src': s.id, title: e || (s.about + (d && d.via ? '\nSource: ' + d.via : '')) }, h('b', {}, s.short), h('span', { class: 'tag' + (e ? ' err' : '') }, status),
          d && d.via && d.via !== 'NASA FIRMS' ? h('span', { class: 'tag warn', title: d.via }, 'mirror') : null);
      }), cache.countyErr ? h('div', { class: 'incsrcitem err', 'data-src': 'counties', title: cache.countyErr }, h('b', {}, 'Counties'), h('span', { class: 'tag err' }, 'error')) : null);
    }

    function rowLine(r) {
      const x = r.match && r.match.x, where = r.county ? r.county.name + ' Co., ' + r.county.state : [x && x.county && x.county + ' Co.', x && x.state].filter(Boolean).join(', ');
      return { where, x };
    }
    function drawList() {
      fill(list, h('h2', {}, 'Satellite hotspots & agency reports', h('span', { class: 'hint' }, ' · first detected in the last ' + st.hours + ' h')));
      const errs = ['firms', 'hms'].filter(id => cache.err[id]);
      errs.forEach(id => list.append(h('div', { class: 'tag err', style: 'white-space:normal;margin:0 6px 6px 0', 'data-src': id }, srcById(id).name + ': ' + cache.err[id])));
      if (!cache.clusters) { list.append(h('p', { class: 'hint' }, st.busy ? 'Reading NASA FIRMS, NOAA HMS, NIFC and CAL FIRE…' : 'Press Refresh to check the satellites.')); return; }
      if (errs.length === 2) { list.append(h('div', { class: 'empty' }, 'No satellite source could be loaded, so new starts cannot be detected right now. Agency reports are listed below if they loaded.')); }
      if (cache.countyErr) list.append(h('div', { class: 'tag err', style: 'white-space:normal' }, 'County boundaries failed to load (' + cache.countyErr + '); satellite hotspots cannot be placed and are hidden.'));
      if (!rows.length) { list.append(h('div', { class: 'empty', id: 'fsEmpty' }, 'No new starts' + (st.state ? ' in ' + st.state : '') + ' in this window with these filters.')); return; }
      const shown = st.showAll ? rows : rows.slice(0, 60);
      put2(list, h('ul', { class: 'incfeed fsrows' }, shown.map(r => {
        const [label, tag, tip] = STATUS[r.status], { where, x } = rowLine(r), c = r.c, isSel = st.sel && Math.abs(st.sel.lat - r.lat) < 1e-6 && Math.abs(st.sel.lon - r.lon) < 1e-6;
        return h('li', { class: 'fsrow st-' + r.status + (st.fresh.has(r.id) ? ' fresh' : '') + (isSel ? ' sel' : ''), 'data-id': r.id, tabindex: '0', role: 'button', 'aria-label': label + ' ' + where,
          onclick: () => select({ lat: r.lat, lon: r.lon }, r), onkeydown: e => { if (e.key === 'Enter') select({ lat: r.lat, lon: r.lon }, r); } },
          h('span', { class: 'when', title: when(r.t) }, ago(r.t)), h('span', { class: 'tag ' + tag, title: tip }, label),
          h('span', { class: 'grow' }, h('b', {}, where || r.lat.toFixed(3) + ', ' + r.lon.toFixed(3)),
            x ? ' · ' + (x.rx ? 'Rx: ' : '') + x.name + (x.acres != null ? ' (' + acres(x.acres) + ')' : '') : '',
            c ? h('span', { class: 'hint' }, ' · ' + c.n + ' detection' + (c.n === 1 ? '' : 's') + ', ' + c.sats.join(' + ') + (c.maxFrp ? ', max ' + c.maxFrp.toFixed(0) + ' MW' : '')) : null,
            r.nearOld ? h('span', { class: 'tag', title: 'Earlier satellite heat within ' + NEAR_OLD_KM + ' km: may be spread from an existing fire or a recurring burn site' }, 'near earlier heat') : null),
          r.sig ? h('span', { class: 'tag sig-' + r.sig, title: 'Signal: strong = 2+ satellites, 4+ detections or FRP ≥ 25 MW; moderate = 2+ detections, FRP ≥ 8 MW or high confidence; weak = one detection' }, r.sig) : null,
          nearRadio(r) ? h('span', { class: 'tag warn', title: 'Radio traffic about a fire within 5 km' }, 'radio traffic') : null,
          st.fresh.has(r.id) ? h('span', { class: 'tag ok' }, 'NEW') : null);
      })), rows.length > 60 && !st.showAll ? h('button', { class: 'btn sm', onclick: () => { st.showAll = true; drawList(); } }, 'Show all ' + rows.length) : null,
      h('p', { class: 'hint' }, 'A hotspot is "new" when no satellite saw heat within 2 km (5 km for GOES) earlier in the 7-day record. Farm, debris and industrial burns also show up; check cameras, radio and the dispatch center before reporting a fire.'));
    }

    function drawMap() {
      if (!NS.config.token || !window.mapboxgl) { fill(mapBox, h('div', { class: 'hint' }, 'Add a Mapbox token to show the map.')); return; }
      const fc = { type: 'FeatureCollection', features: rows.map(r => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { status: r.status, lat: r.lat, lon: r.lon } })) };
      const rfc = () => ({ type: 'FeatureCollection', features: st.radio.incidents.map(i => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [i.lon, i.lat] }, properties: { id: i.id, color: i.color, lat: i.lat, lon: i.lon } })) });
      if (map) { const s = map.getSource('fs'), r = map.getSource('fsr'); if (s) s.setData(fc); if (r) r.setData(rfc()); return; }
      try {
        mapboxgl.accessToken = NS.config.token;
        map = new mapboxgl.Map({ container: mapBox, style: NS.config.style || 'mapbox://styles/mapbox/dark-v11', center: [-98, 39], zoom: 2.6, projection: 'mercator', attributionControl: true });
        map.on('load', () => {
          map.addSource('fs', { type: 'geojson', data: fc });
          map.addLayer({ id: 'fs-pts', type: 'circle', source: 'fs', paint: { 'circle-radius': 6, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#0C1119',
            'circle-color': ['match', ['get', 'status'], 'new', '#F2453D', 'confirmed', '#F2B53D', 'report', '#F2B53D', 'rx', '#3FB6C9', '#9AA7B8'] } });
          map.on('click', 'fs-pts', e => { const pr = e.features[0].properties; select({ lat: +pr.lat, lon: +pr.lon }, rows.find(r => r.lat === +pr.lat && r.lon === +pr.lon)); });
          map.on('mouseenter', 'fs-pts', () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', 'fs-pts', () => { map.getCanvas().style.cursor = ''; });
          const s = map.getSource('fs'); s.setData({ type: 'FeatureCollection', features: rows.map(r => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { status: r.status, lat: r.lat, lon: r.lon } })) });
          map.addSource('fsr', { type: 'geojson', data: rfc() });
          map.addLayer({ id: 'fsr-pts', type: 'circle', source: 'fsr', paint: { 'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#E8EDF3' } });
          map.on('click', 'fsr-pts', e => { const id = e.features[0].properties.id, i = st.radio.incidents.find(x => x.id === id); if (i) select({ lat: i.lat, lon: i.lon }, i); });
          map.on('mouseenter', 'fsr-pts', () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', 'fsr-pts', () => { map.getCanvas().style.cursor = ''; });
          if (st.sel) addSel();
        });
      } catch (e) { fill(mapBox, h('div', { class: 'tag err' }, 'Map failed: ' + e.message)); map = null; }
    }
    let selMarker = null;
    function addSel() {
      if (!map || !st.sel) return;
      if (selMarker) selMarker.remove();
      selMarker = new mapboxgl.Marker({ color: '#E8EDF3' }).setLngLat([st.sel.lon, st.sel.lat]).addTo(map);
      map.easeTo({ center: [st.sel.lon, st.sel.lat], zoom: Math.max(map.getZoom(), 7) });
    }

    function select(pt, row) {
      st.sel = pt; st.selRow = row || rows.find(r => Math.abs(r.lat - pt.lat) < 1e-6 && Math.abs(r.lon - pt.lon) < 1e-6) || null;
      history.replaceState(null, '', '#/starts/@' + pt.lat.toFixed(4) + ',' + pt.lon.toFixed(4));
      drawList(); drawScanner(); addSel(); drawKit();
      if (window.innerWidth < 1100) kit.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    /* ---------- reporter kit ---------- */
    let kitSeq = 0;
    async function drawKit() {
      const my = ++kitSeq, { lat, lon } = st.sel, row = st.selRow || [...rows, ...st.radio.incidents].find(r => Math.abs(r.lat - lat) < 1e-4 && Math.abs(r.lon - lon) < 1e-4) || null;
      kit.dataset.at = lat + ',' + lon;
      const ll = lat.toFixed(4) + ', ' + lon.toFixed(4), county = cache.counties ? countyAt(cache.counties, lat, lon) : null;
      const put = (el, ...n) => el.append(...n.filter(x => x != null && x !== false));
      const sec = (id, title, ...kids) => h('div', { class: 'fssec', id }, h('h3', {}, title), ...kids);
      const pending = id => h('p', { class: 'hint', 'data-pending': id }, 'Looking up…');
      const link = (label, url) => h('a', { class: 'btn sm', href: url, target: '_blank', rel: 'noopener' }, label + ' ↗');
      const kv = (k, ...v) => h('div', { class: 'fskv' }, h('span', { class: 'hint' }, k), h('span', {}, ...v));
      const head = h('div', { class: 'fskithead' }, h('h2', {}, 'Reporter kit'),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, row && row.kind === 'dispatch' ? h('span', { class: 'tag ok' }, 'Dispatch: ' + row.type) : row && row.kind === 'radio' ? h('span', { class: 'tag', style: 'border-color:' + row.color + ';color:' + row.color }, 'Radio: ' + row.label) : row ? h('span', { class: 'tag ' + STATUS[row.status][1], title: STATUS[row.status][2] }, STATUS[row.status][0]) : h('span', { class: 'tag' }, 'Custom location'),
          h('b', { id: 'fsKitWhere' }, county ? county.name + ' County, ' + county.state : ll), h('span', { class: 'hint' }, ll),
          h('button', { class: 'btn sm', id: 'fsCopyBrief', onclick: () => copy(brief()) }, 'Copy brief'),
          h('button', { class: 'btn sm', onclick: () => copy(location.href.split('#')[0] + '#/starts/@' + lat.toFixed(4) + ',' + lon.toFixed(4)) }, 'Copy link'),
          h('button', { class: 'btn sm', onclick: () => { st.sel = null; st.selRow = null; delete kit.dataset.at; fill(kit); history.replaceState(null, '', '#/starts'); drawList(); if (selMarker) selMarker.remove(); } }, 'Close')));
      const det = sec('fsDet', 'Detection');
      if (row && row.kind === 'dispatch') {
        put(det, kv('Dispatch feed', row.feed.name), kv('Dispatched as', h('b', {}, row.type)), kv('Address', row.place || '—'), kv('Time', when(row.t) + ' (' + ago(row.t) + ')'),
          row.feed.home ? h('div', {}, link('Feed', row.feed.home)) : null,
          h('p', { class: 'hint' }, 'Official dispatch (CAD) record published by the agency. The call type is what was dispatched; crews may find something else on arrival.'));
        const sat = nearSat(row); if (sat) put(det, kv('Satellite', 'Hotspot ' + km(sat.lat, sat.lon, row.lat, row.lon).toFixed(1) + ' km away, first seen ' + ago(sat.t)));
      }
      if (row && row.kind === 'radio') {
        put(det, kv('Scanner', row.rxName), kv('First call', when(row.first) + ' (' + ago(row.first) + ')'), kv('Located from', (row.calls.find(c => c.geo) || { geo: {} }).geo.from + ' → ' + (row.place || '') + (row.exact ? '' : ' (approximate)')),
          row.acres != null ? kv('Size on radio', row.acres + ' acres') : null, row.ups.length ? kv('Escalation', row.ups.join(', ')) : null, row.downs.length ? kv('De-escalation', row.downs.join(', ')) : null,
          h('ul', { class: 'incsocial fscalls' }, row.calls.slice().reverse().map(c => h('li', {}, h('div', { class: 'row' }, h('span', { class: 'hint' }, when(c.t) + (c.channel ? ' · ' + c.channel : '') + (c.dur ? ' · ' + Math.round(c.dur) + ' s' : '')), c.cls ? h('span', { class: 'tag' }, c.cls.label) : null), h('div', { class: 'posttext' }, c.transcript)))),
          h('p', { class: 'hint fswarn' }, 'Machine-transcribed radio traffic: names, numbers and places can be wrong. Confirm with the agency before reporting; never air medical details or names heard on the radio.'));
        const sat = nearSat(row); if (sat) put(det, kv('Satellite', 'Hotspot ' + km(sat.lat, sat.lon, row.lat, row.lon).toFixed(1) + ' km away, first seen ' + ago(sat.t)));
      }
      if (row && row.c) {
        const c = row.c;
        put(det, kv('First detected', when(c.first) + ' (' + ago(c.first) + ')'), kv('Last detected', when(c.last) + ' (' + ago(c.last) + ')'),
          kv('Detections', c.n + ' (' + c.sats.join(', ') + ')'), kv('Max fire radiative power', c.maxFrp ? c.maxFrp.toFixed(1) + ' MW' : '—'), kv('Signal', row.sig),
          row.nearOld ? h('p', { class: 'hint' }, 'Earlier heat within ' + NEAR_OLD_KM + ' km: this may be spread from an existing fire or a recurring burn site.') : null);
      }
      if (row && row.match) { const x = row.match.x; put(det, kv(x.src === 'calfire' ? 'CAL FIRE' : 'NIFC', (x.rx ? 'Prescribed burn: ' : '') + x.name + (x.acres != null ? ' · ' + acres(x.acres) : '') + (x.start ? ' · discovered ' + when(x.start) : '') + (row.match.d ? ' · ' + row.match.d.toFixed(1) + ' km away' : ''), x.url ? ' ' : '', x.url ? link('CAL FIRE page', x.url) : null)); }
      if (row && row.status === 'new') put(det, h('p', { class: 'hint fswarn' }, 'Not in NIFC or CAL FIRE yet. Treat as unconfirmed: check a camera, listen to dispatch, or call the dispatch center before reporting a fire.'));
      if (!row) put(det, h('p', { class: 'hint' }, 'Custom location: no satellite or radio item selected.'));
      put(det, h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:6px' },
        link('Satellite view (Google Maps)', 'https://www.google.com/maps/@?api=1&map_action=map&center=' + lat + ',' + lon + '&zoom=14&basemap=satellite'),
        link('FIRMS fire map', 'https://firms.modaps.eosdis.nasa.gov/usfs/map/#d:24hrs;@' + lon.toFixed(4) + ',' + lat.toFixed(4) + ',12.0z'),
        link('Watch Duty', 'https://app.watchduty.org/'), link('Zoom Earth (GOES imagery)', 'https://zoom.earth/maps/satellite/#view=' + lat.toFixed(3) + ',' + lon.toFixed(3) + ',10z/overlays=fires')));
      const wx = sec('fsWx', 'Weather (NWS)', pending('nws')), disp = sec('fsDispatch', 'Dispatch & jurisdiction', pending('dispatch'));
      const radio = sec('fsRadio', 'Radio & scanners'), cams = sec('fsCams', 'Cameras'), social = sec('fsSocial', 'Social media'), team = sec('fsTeam', 'Team sources');
      fill(kit, head, h('div', { class: 'fskitgrid' }, det, wx, disp, radio, cams, social, team));

      // Facts collected for the brief and for matching team sources.
      const facts = { ll, county, place: null, office: null, alerts: [], dispatch: null, gacc: null, zone: null, juris: null, cams: [] };
      function brief() {
        const L = [];
        L.push((row && row.kind === 'dispatch' ? ('DISPATCH: ' + row.type).toUpperCase() : row && row.kind === 'radio' ? ('RADIO: ' + row.label).toUpperCase() : row ? STATUS[row.status][0].toUpperCase() : 'LOCATION') + ' — ' + (county ? county.name + ' County, ' + county.state : ll) + (facts.place ? ' (' + facts.place + ')' : ''));
        L.push('Coordinates: ' + ll);
        if (row && row.c) L.push('Satellite: first ' + when(row.c.first) + ', ' + row.c.n + ' detection(s) by ' + row.c.sats.join(', ') + ', max FRP ' + row.c.maxFrp.toFixed(1) + ' MW, signal ' + row.sig + '. UNCONFIRMED until an agency confirms.');
        if (row && row.kind === 'dispatch') L.push('Dispatch (' + row.feed.name + '): ' + row.type + ' at ' + row.place + ', ' + when(row.t));
        if (row && row.kind === 'radio') L.push('Radio (' + row.rxName + ', UNVERIFIED transcript): ' + row.calls.map(c => when(c.t) + ' "' + c.transcript.slice(0, 200) + '"').join(' / '));
        if (row && row.match) L.push((row.match.x.src === 'calfire' ? 'CAL FIRE' : 'NIFC') + ': ' + row.match.x.name + (row.match.x.start ? ', discovered ' + when(row.match.x.start) : ''));
        if (facts.dispatch) L.push('Dispatch: ' + facts.dispatch.DispName + ' (' + facts.dispatch.DispUnitID + ')' + (facts.dispatch.phone ? ', ' + phone(facts.dispatch.phone) : '') + (facts.dispatch.email ? ', ' + facts.dispatch.email : ''));
        if (facts.gacc) L.push('GACC: ' + facts.gacc.GACCName + ' — ' + GACC_URL(facts.gacc.GACCAbbreviation));
        if (facts.zone) L.push('Federal IA frequency zone: ' + facts.zone + ' (look up in the National Interagency Aviation Frequency Guide)');
        if (facts.juris) L.push('Land: ' + facts.juris);
        if (facts.office) L.push('NWS: ' + facts.office + (facts.alerts.length ? ' — active: ' + facts.alerts.join(', ') : ''));
        if (facts.cams.length) L.push('Cameras: ' + facts.cams.map(c => c.name + ' (' + c.d.toFixed(0) + ' km, https://cameras.alertcalifornia.org/?id=' + c.id + ')').join('; '));
        L.push('Kit: ' + location.href.split('#')[0] + '#/starts/@' + lat.toFixed(4) + ',' + lon.toFixed(4));
        return L.join('\n');
      }
      const alive = () => my === kitSeq && kit.dataset.at === lat + ',' + lon;
      const done = (box, ...nodes) => { if (!alive()) return; const p = box.querySelector('[data-pending]'); if (p) p.remove(); put(box, ...nodes); };
      const fail = (box, what, e) => done(box, h('div', { class: 'tag err', style: 'white-space:normal' }, what + ': ' + (e.message || e)));

      // NWS: office, nearest town, alerts at the point.
      (async () => {
        try {
          const pt = await get('https://api.weather.gov/points/' + lat.toFixed(4) + ',' + lon.toFixed(4), 20000), pp = pt.properties || {}, rl = (pp.relativeLocation || {}).properties || {};
          const cwa = pp.gridId || pp.cwa;
          if (rl.city) { const dist = rl.distance && rl.distance.value ? rl.distance.value / 1609.34 : 0, brg = rl.bearing && rl.bearing.value != null ? compass((rl.bearing.value + 180) % 360) : '';
            facts.place = dist >= 1 ? Math.round(dist) + ' mi ' + brg + ' of ' + rl.city + ', ' + rl.state : 'near ' + rl.city + ', ' + rl.state; }
          facts.office = 'NWS ' + cwa;
          let al = []; try { al = ((await get('https://api.weather.gov/alerts/active?point=' + lat.toFixed(4) + ',' + lon.toFixed(4), 20000)).features || []).map(f => f.properties || {}); } catch (e) { al = null; }
          if (al) facts.alerts = [...new Set(al.map(a => a.event))];
          const where = document.getElementById('fsKitWhere'); if (where && facts.place && alive()) where.after(h('span', { class: 'hint', id: 'fsKitPlace' }, ' ' + facts.place));
          done(wx, facts.place ? kv('Nearest town', facts.place) : null, kv('Forecast office', cwa || '—'), pp.fireWeatherZone ? kv('Fire weather zone', String(pp.fireWeatherZone).split('/').pop()) : null,
            al == null ? h('div', { class: 'tag err' }, 'Alerts for this point could not be loaded') : al.length ? h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, al.map(a => h('span', { class: 'tag ' + (/red flag|fire|evacuat/i.test(a.event) ? 'err' : 'warn'), title: a.headline || '' }, a.event))) : h('p', { class: 'hint' }, 'No active NWS alerts at this point.'),
            h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, cwa ? link('NWS ' + cwa, 'https://www.weather.gov/' + cwa.toLowerCase()) : null, link('Point forecast', 'https://forecast.weather.gov/MapClick.php?lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4)), link('SPC fire weather outlook', 'https://www.spc.noaa.gov/products/fire_wx/')));
          drawSocial(); drawTeam();
        } catch (e) { fail(wx, 'NWS lookup failed', e); }
      })();

      // NIFC dispatch boundary (+ contact), GACC, IA frequency zone, jurisdiction.
      (async () => {
        const [dRes, gRes, zRes, jRes] = await Promise.allSettled([arcPoint(DISPATCH, lat, lon), arcPoint(GACC, lat, lon), arcPoint(IAZONE, lat, lon, 'FrequencyID,State'), arcPoint(JURIS, lat, lon, 'JurisdictionalUnitName,JurisdictionalUnitID,JurisdictionalKind,LandownerKind,LandownerCategory,LandownerDepartment')]);
        const nodes = [];
        if (dRes.status === 'fulfilled' && dRes.value[0]) {
          const d = facts.dispatch = Object.assign({}, dRes.value[0], { phone: dRes.value[0].ContactPhone });
          try { const loc = (await get(DISPATCH_LOC + '?' + new URLSearchParams({ where: "DispUnitID='" + String(d.DispUnitID).replace(/[^A-Z0-9]/gi, '') + "'", outFields: 'DispAddress,DispContactPhone,DispEmail', returnGeometry: 'false', f: 'json' }), 15000)).features || [];
            const a = loc[0] && loc[0].attributes; if (a) { d.email = a.DispEmail; d.addr = a.DispAddress; d.phone = d.phone || a.DispContactPhone; } } catch (e) { /* contact details are optional */ }
          nodes.push(kv('Dispatch center', h('b', {}, d.DispName), ' (' + d.DispUnitID + ')' + (d.DispLocation ? ', ' + d.DispLocation : '')),
            d.phone ? kv('Phone', h('a', { href: 'tel:' + String(d.phone).replace(/\D/g, '') }, phone(d.phone))) : null, d.email ? kv('Email', h('a', { href: 'mailto:' + d.email }, d.email)) : null);
        } else nodes.push(dRes.status === 'rejected' ? h('div', { class: 'tag err', style: 'white-space:normal' }, 'Dispatch boundaries: ' + dRes.reason.message) : h('p', { class: 'hint' }, 'No NIFC dispatch area here (outside the U.S.?).'));
        if (gRes.status === 'fulfilled' && gRes.value[0]) { const g = facts.gacc = gRes.value[0]; nodes.push(kv('GACC', g.GACCName + (g.ContactPhone ? ' · ' + phone(g.ContactPhone) : '') + ' ', link(g.GACCAbbreviation, GACC_URL(g.GACCAbbreviation)))); }
        else if (gRes.status === 'rejected') nodes.push(h('div', { class: 'tag err' }, 'GACC: ' + gRes.reason.message));
        if (zRes.status === 'fulfilled' && zRes.value[0]) facts.zone = zRes.value[0].FrequencyID;
        if (jRes.status === 'fulfilled') { const j = jRes.value.find(x => x.JurisdictionalUnitName) || jRes.value[0];
          if (j) { facts.juris = j.JurisdictionalUnitName ? j.JurisdictionalUnitName + (j.JurisdictionalUnitID ? ' (' + j.JurisdictionalUnitID + ')' : '') : [j.LandownerCategory, j.LandownerKind].filter(Boolean).join(' / ');
            nodes.push(kv('Land / jurisdiction', facts.juris + (j.LandownerDepartment ? ' · ' + j.LandownerDepartment : ''))); } }
        else nodes.push(h('div', { class: 'tag err' }, 'Jurisdiction: ' + jRes.reason.message));
        nodes.push(h('p', { class: 'hint' }, 'NIFC dispatch boundaries name the interagency center that sends the first resources. Local fire departments and county dispatch may run the incident instead, especially on private land.'));
        done(disp, ...nodes); drawRadio(); drawTeam();
      })();

      function drawRadio() {
        if (!alive()) return;
        const sf = county ? county.fips.slice(0, 2) : STATE_FIPS[(facts.dispatch && facts.dispatch.DispUnitID || '').slice(2, 4)];
        fill(radio, h('h3', {}, 'Radio & scanners'),
          facts.zone ? kv('Federal IA frequency zone', h('b', {}, facts.zone)) : null,
          facts.zone ? h('p', { class: 'hint' }, 'Initial-attack frequencies for zone ' + facts.zone + ' are listed in the current National Interagency Aviation Frequency Guide (see Team sources). Incidents move to their own channels (ICS-205) once staffed.') : null,
          h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
            sf ? link('Broadcastify feeds (' + (FIPS[sf] || 'state') + ')', 'https://www.broadcastify.com/listen/stid/' + (+sf)) : null,
            sf ? link('RadioReference frequencies (' + (FIPS[sf] || 'state') + ')', 'https://www.radioreference.com/db/browse/stid/' + (+sf)) : null,
            facts.dispatch ? link('Search "' + facts.dispatch.DispName + '"', 'https://www.google.com/search?q=' + encodeURIComponent('"' + facts.dispatch.DispName + '" scanner frequencies')) : null),
          h('p', { class: 'hint' }, 'Pick the county on Broadcastify/RadioReference: fire dispatch and sheriff feeds usually carry the first reports. Frequencies the team has verified for this area appear under Team sources.'));
      }
      drawRadio();

      // Cameras: ALERTCalifornia public camera list (CA + a few neighbors), nearest within 60 km, with live thumbnails.
      (async () => {
        if (!(lat > 32 && lat < 43.5 && lon > -124.6 && lon < -109)) { done(cams, h('p', { class: 'hint' }, 'No public camera list is wired for this area.'), h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, link('ALERTWildfire cameras', 'https://www.alertwildfire.org/'), link('Find webcams nearby (Windy)', 'https://www.windy.com/-Webcams/webcams?' + lat.toFixed(3) + ',' + lon.toFixed(3) + ',10'))); return; }
        cams.append(pending('cams'));
        try {
          NS.FireStarts._cams = NS.FireStarts._cams || get(AC_CAMS, 30000).catch(e => { NS.FireStarts._cams = null; throw e; });
          const d = await NS.FireStarts._cams;
          const near = (d.features || []).map(f => { const [x, y] = f.geometry.coordinates, p = f.properties || {}, dd = km(lat, lon, y, x), brg = bearing(y, x, lat, lon);
            const az = p.az_current, facing = az != null && p.fov ? Math.abs(((brg - az + 540) % 360) - 180) <= p.fov / 2 : null;
            return { id: p.id, name: p.name, d: dd, brg, facing, stale: p.last_frame_ts && Date.now() / 1000 - p.last_frame_ts > 600 }; })
            .filter(c => c.d <= 60).sort((a, b) => (b.facing === true) - (a.facing === true) || a.d - b.d).slice(0, 6);
          facts.cams = near;
          if (!near.length) { done(cams, h('p', { class: 'hint' }, 'No ALERTCalifornia camera within 60 km.'), link('ALERTCalifornia map', 'https://cameras.alertcalifornia.org/')); return; }
          done(cams, h('div', { class: 'fscams' }, near.map(c => h('a', { class: 'fscam', href: 'https://cameras.alertcalifornia.org/?id=' + encodeURIComponent(c.id), target: '_blank', rel: 'noopener', 'data-cam': c.id },
            h('img', { src: 'https://cameras.alertcalifornia.org/public-camera-data/' + encodeURIComponent(c.id) + '/latest-thumb.jpg', alt: 'Latest image from ' + c.name, loading: 'lazy' }),
            h('span', {}, h('b', {}, c.name), ' · ' + c.d.toFixed(0) + ' km, looking ' + compass(c.brg) + ' to the spot'), c.facing ? h('span', { class: 'tag ok' }, 'pointed at it now') : null, c.stale ? h('span', { class: 'tag warn' }, 'image may be stale') : null))),
            h('p', { class: 'hint' }, 'Live ALERTCalifornia frames (UC San Diego). "Pointed at it now" compares the camera\'s current heading and field of view with the bearing to the spot; operators move cameras often.'));
        } catch (e) { fail(cams, 'ALERTCalifornia cameras', e); }
      })();

      // Social: search links for the county / nearest town, plus a live (unverified) Bluesky search.
      let socialSeq = 0;
      function drawSocial() {
        if (!alive()) return; const s = ++socialSeq;
        const town = facts.place ? facts.place.replace(/^.* of |^near /, '').replace(/,.*$/, '') : null, cty = county ? county.name : null;
        const qs = [town && town + ' fire', cty && cty + ' County fire'].filter(Boolean);
        const q = qs[0] || 'wildfire ' + ll;
        fill(social, h('h3', {}, 'Social media'),
          h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
            link('X live search', 'https://x.com/search?f=live&q=' + encodeURIComponent(qs.map(x => '"' + x + '"').join(' OR ') || q)),
            link('Bluesky', 'https://bsky.app/search?q=' + encodeURIComponent(q)), link('Facebook', 'https://www.facebook.com/search/posts?q=' + encodeURIComponent(q)),
            link('Reddit (new)', 'https://www.reddit.com/search/?sort=new&q=' + encodeURIComponent(q)), link('TikTok', 'https://www.tiktok.com/search?q=' + encodeURIComponent(q)),
            link('YouTube live', 'https://www.youtube.com/results?sp=EgJAAQ%253D%253D&search_query=' + encodeURIComponent(q))),
          h('p', { class: 'hint' }, 'Searches: ' + (qs.join(' · ') || q) + '. Posts are leads, not confirmation.'), h('div', { id: 'fsBsky' }, h('p', { class: 'hint' }, qs.length ? 'Searching Bluesky…' : '')));
        if (!qs.length) return;
        const sinceIso = new Date(Math.min(Date.now() - 6 * HOUR, (row && row.t ? row.t : Date.now()) - 6 * HOUR)).toISOString();
        Promise.allSettled(qs.map(x => get('https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?' + new URLSearchParams({ q: x, sort: 'latest', limit: '15', since: sinceIso }), 15000))).then(res => {
          if (!alive() || s !== socialSeq) return; const box = document.getElementById('fsBsky'); if (!box) return;
          if (res.every(r => r.status === 'rejected')) { fill(box, h('div', { class: 'tag err' }, 'Bluesky: ' + res[0].reason.message)); return; }
          const seen = new Set(), posts = res.flatMap(r => r.status === 'fulfilled' ? r.value.posts || [] : []).filter(p => !seen.has(p.uri) && seen.add(p.uri))
            .map(p => ({ who: (p.author && (p.author.displayName || p.author.handle)) || 'unknown', handle: p.author && p.author.handle, text: (p.record && p.record.text) || '', t: Date.parse((p.record && p.record.createdAt) || p.indexedAt), url: p.author ? 'https://bsky.app/profile/' + p.author.handle + '/post/' + p.uri.split('/').pop() : null }))
            .sort((a, b) => b.t - a.t).slice(0, 8);
          fill(box, h('div', { class: 'row' }, h('b', {}, 'Bluesky, last few hours'), h('span', { class: 'tag warn' }, 'UNVERIFIED')),
            posts.length ? h('ul', { class: 'incsocial' }, posts.map(p => h('li', {}, h('div', { class: 'row' }, h('b', {}, p.who), p.handle ? h('span', { class: 'hint' }, '@' + p.handle) : null, h('span', { class: 'hint' }, ago(p.t)), h('span', { class: 'grow' }), p.url ? link('Open', p.url) : null), h('div', { class: 'posttext' }, p.text.slice(0, 300))))) : h('p', { class: 'hint' }, 'No matching posts.'));
        });
      }
      drawSocial();

      // Team-maintained sources whose scope matches this location.
      async function drawTeam() {
        if (!alive()) return;
        const t = await loadTeam(); if (!alive()) return;
        const keys = ['national', county && 'state:' + county.state, county && 'county:' + county.fips, facts.dispatch && 'dispatch:' + facts.dispatch.DispUnitID, facts.gacc && 'gacc:' + facts.gacc.GACCAbbreviation,
          facts.office && 'nws:' + facts.office.replace('NWS ', ''), facts.zone && 'freqzone:' + facts.zone].filter(Boolean);
        const all = [...t.entries.map(e => Object.assign({ team: true }, e)), ...localSources()].filter(e => keys.includes(e.scope));
        const order = ['radio', 'official', 'social', 'media', 'camera', 'other'];
        all.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || keys.indexOf(b.scope) - keys.indexOf(a.scope));
        const scopeLabel = s => s === 'national' ? 'National' : s.replace(/^county:(\d+)$/, (_, f) => county && county.fips === f ? county.name + ' Co.' : 'County ' + f).replace(/^(\w+):/, (_, k) => ({ state: '', dispatch: 'Dispatch ', gacc: 'GACC ', nws: 'NWS ', freqzone: 'Zone ' })[k] ?? k + ' ');
        fill(team, h('h3', {}, 'Team sources'),
          t.err ? h('div', { class: 'tag err', style: 'white-space:normal' }, 'Team directory (data/reporter-sources.json): ' + t.err) : null,
          all.length ? h('ul', { class: 'fsteam' }, all.map(e => { const u = e.url && httpUrl(e.url);
            return h('li', { 'data-scope': e.scope }, h('span', { class: 'tag' }, e.type), h('span', { class: 'grow' }, u ? h('a', { href: u, target: '_blank', rel: 'noopener' }, e.label + ' ↗') : h('b', {}, e.label), e.freq ? h('span', { class: 'fsfreq' }, ' ' + e.freq) : null, e.note ? h('div', { class: 'hint' }, e.note) : null),
              h('span', { class: 'tag', title: e.scope }, scopeLabel(e.scope)), e.team ? null : h('span', { class: 'tag warn', title: 'Saved only in this browser. Export and commit to share.' }, 'this browser'),
              e.team ? null : h('button', { class: 'btn sm', title: 'Remove', onclick: () => { saveLocal(localSources().filter(x => !(x.scope === e.scope && x.label === e.label && x.added === e.added))); drawTeam(); } }, '×')); })) : h('p', { class: 'hint' }, 'No team sources for this area yet.'),
          h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('button', { class: 'btn sm', id: 'fsAddSrc', onclick: () => addSource(keys) }, 'Add a source for this area'),
            h('button', { class: 'btn sm', id: 'fsExportSrc', onclick: exportSources }, 'Export team sources')));
      }
      drawTeam();
    }

    async function addSource(keys) {
      const scope = h('select', { 'aria-label': 'Applies to' }, keys.map(k => h('option', { value: k, selected: k.startsWith('county:') }, k)));
      const type = h('select', { 'aria-label': 'Type' }, ['radio', 'social', 'media', 'official', 'camera', 'other'].map(t => h('option', { value: t }, t)));
      const label = h('input', { type: 'text', placeholder: 'e.g. Riverside Co. Fire dispatch (Broadcastify)', style: 'width:100%', 'aria-label': 'Label' });
      const url = h('input', { type: 'url', placeholder: 'https://…', style: 'width:100%', 'aria-label': 'Link' });
      const freq = h('input', { type: 'text', placeholder: 'e.g. 154.2800 MHz (radio only)', style: 'width:100%', 'aria-label': 'Frequency' });
      const note = h('input', { type: 'text', placeholder: 'Where this came from (ICS-205, agency site…)', style: 'width:100%', 'aria-label': 'Note' });
      const body = h('div', { class: 'fsform' }, h('label', {}, 'Applies to ', scope), h('label', {}, 'Type ', type), h('label', {}, 'Label ', label), h('label', {}, 'Link ', url), h('label', {}, 'Frequency ', freq), h('label', {}, 'Source / note ', note),
        h('p', { class: 'hint' }, 'Saved in this browser. Use "Export team sources" and commit the file as site/data/reporter-sources.json to share it with everyone.'));
      const ok = await NS.ui.dialog('Add a reporter source', body, [{ label: 'Cancel', value: false }, { label: 'Save', value: true, primary: true }]);
      if (!ok) return;
      if (!label.value.trim()) { toast('A label is required.', 'err'); return; }
      if (url.value.trim() && !httpUrl(url.value.trim())) { toast('Links must start with http:// or https://', 'err'); return; }
      const e = { scope: scope.value, type: type.value, label: label.value.trim().slice(0, 140), added: Date.now() };
      if (url.value.trim()) e.url = httpUrl(url.value.trim()); if (freq.value.trim()) e.freq = freq.value.trim().slice(0, 60); if (note.value.trim()) e.note = note.value.trim().slice(0, 300);
      if (saveLocal([...localSources(), e])) { toast('Source saved in this browser.', 'ok'); drawKit(); }
    }
    async function exportSources() {
      const t = await loadTeam(), merged = [...t.entries, ...localSources().map(({ added, ...e }) => e)];
      const seen = new Set(), entries = merged.filter(e => { const k = e.scope + '|' + e.label + '|' + (e.url || '') + '|' + (e.freq || ''); return !seen.has(k) && seen.add(k); });
      const out = { version: 1, about: (await get('data/reporter-sources.json', 15000).catch(() => ({}))).about || 'Team-maintained reporter sources for the Fire Starts tab.', entries };
      NS.ui.download(new Blob([JSON.stringify(out, null, 2) + '\n'], { type: 'application/json' }), 'reporter-sources.json');
    }

    const timer = setInterval(() => { if (!root.isConnected) { clearInterval(timer); NS.Radio.unsubscribe(); return; } if (st.auto && !st.busy && !document.hidden) load(); }, AUTO_MS);
    const feedTimer = setInterval(async () => { if (!root.isConnected) { clearInterval(feedTimer); return; } if (document.hidden || st.busy) return; await refreshFeeds(); regroupRadio(); drawScanner(); drawList(); drawMap(); }, 2 * 60000);
    const leave = () => setTimeout(() => { if (!root.isConnected) { NS.Radio.unsubscribe(); window.removeEventListener('hashchange', leave); } }, 0);
    window.addEventListener('hashchange', leave);
    drawBar(); drawSources(); drawList();
    setTimeout(() => {
      if (cache.clusters && Date.now() - cache.at < AUTO_MS) { draw(); st.seen = new Set(rows.filter(r => r.status === 'new' || r.status === 'report' || r.status === 'confirmed').map(r => r.id)); }
      else { if (st.sel) drawKit(); load(); }
    }, 0);
    return root;
  };
})();
