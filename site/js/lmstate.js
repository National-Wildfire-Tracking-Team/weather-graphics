/* Live Map state (Phase 4). One plain JSON object describes everything a Live Map shows: camera, basemap, layers,
   radar (source, product, station, playback), satellite, selected warning / incident, annotations and on-air overlays.
   The same object is the PREVIEW (server: broadcast_map_state.preview_state) and the LIVE map (state).
   Wire format: Sentinel's Phase 3 broadcast state (camera, tab, basemap, layers, radar, annotations, chrome, …) plus a
   `gs` namespace with the full Graphics Studio state, so Sentinel's OBS output keeps understanding a state published from
   here, and a state published by Sentinel still renders here (fromWire derives what it can).
   Pure functions only (no DOM, no network): also loaded by Node unit tests (tests/livemap-unit.test.mjs). */
(function (root) {
  const LM = {};
  const clamp = (n, lo, hi, d) => (Number.isFinite(+n) ? Math.min(hi, Math.max(lo, +n)) : d);
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
  LM.DESIGN_W = 1920; LM.DESIGN_H = 1080;   // camera zoom is the zoom at a 1920 px wide output

  /* ---------- basemaps (ids of NS.STYLES in mapscene.js, plus a transparent "data only" output) ---------- */
  LM.STYLES = [['broadcast', 'NWTT broadcast dark'], ['dark', 'Dark'], ['regional', 'Regional slate'], ['satellite-labels', 'Satellite with labels'], ['satellite', 'Satellite imagery'], ['outdoors', 'Terrain'], ['light', 'Light'], ['transparent', 'Transparent (data only, for OBS layering)']];
  const STYLE_IDS = LM.STYLES.map(s => s[0]);

  /* ---------- layers a producer can switch ----------
     kind drives on-air labelling: official | observed | forecast. base: basemap style-layer group (NS.STYLE_TOGGLES). */
  LM.LAYERS = [
    { key: 'radar', label: 'Weather radar', short: 'Radar', group: 'Radar', kind: 'observed', opacity: true },
    { key: 'stormTracks', label: 'Storm tracks (NEXRAD cell tracks and 15–60 min forecasts)', short: 'Tracks', group: 'Radar', kind: 'observed' },
    { key: 'radarSites', label: 'Radar sites (click one to select it)', short: 'Sites', group: 'Radar', kind: 'base' },
    { key: 'mesos', label: 'Mesocyclones (NEXRAD MDA, strength rank 5+)', short: 'Mesos', group: 'Radar', kind: 'observed' },
    { key: 'spc', label: 'SPC convective outlook', short: 'SPC', group: 'Outlooks', kind: 'official' },
    { key: 'spcMd', label: 'SPC mesoscale discussions', short: 'MDs', group: 'Outlooks', kind: 'official' },
    { key: 'warnTor', label: 'Tornado warnings', short: 'TOR', group: 'NWS alerts', kind: 'official', events: ['Tornado Warning'] },
    { key: 'warnSvr', label: 'Severe thunderstorm warnings', short: 'SVR', group: 'NWS alerts', kind: 'official', events: ['Severe Thunderstorm Warning'] },
    { key: 'warnFfw', label: 'Flash flood warnings', short: 'FFW', group: 'NWS alerts', kind: 'official', events: ['Flash Flood Warning', 'Flash Flood Emergency'] },
    { key: 'watches', label: 'NWS watches (tornado, severe)', short: 'Watches', group: 'NWS alerts', kind: 'official', events: ['Tornado Watch', 'Severe Thunderstorm Watch'] },
    { key: 'fireWx', label: 'Fire weather alerts (Red Flag, Fire Weather Watch)', short: 'Fire wx', group: 'NWS alerts', kind: 'official', events: ['Red Flag Warning', 'Fire Weather Watch', 'Extreme Fire Danger', 'Fire Warning'] },
    { key: 'tropicalAlerts', label: 'Tropical alerts (hurricane, tropical storm, surge)', short: 'Trop alerts', group: 'NWS alerts', kind: 'official', events: ['Hurricane Warning', 'Hurricane Watch', 'Tropical Storm Warning', 'Tropical Storm Watch', 'Storm Surge Warning', 'Storm Surge Watch', 'Extreme Wind Warning'] },
    { key: 'winterAlerts', label: 'Winter alerts (storm, blizzard, ice, advisory)', short: 'Winter', group: 'NWS alerts', kind: 'official', events: ['Winter Storm Warning', 'Winter Storm Watch', 'Blizzard Warning', 'Ice Storm Warning', 'Winter Weather Advisory', 'Snow Squall Warning', 'Lake Effect Snow Warning'] },
    { key: 'alertsAll', label: 'All NWS warnings, watches and advisories', short: 'All alerts', group: 'NWS alerts', kind: 'official', events: null },
    { key: 'fires', label: 'Wildfire incidents', short: 'Fires', group: 'Wildfire', kind: 'official' },
    { key: 'perimeters', label: 'Wildfire perimeters', short: 'Perimeters', group: 'Wildfire', kind: 'official', opacity: true },
    { key: 'hotspots', label: 'Satellite fire hotspots (VIIRS, last 24 h)', short: 'Hotspots', group: 'Wildfire', kind: 'observed' },
    { key: 'awcams', label: 'AlertWest cameras (click one to see it; put it on air as an inset)', short: 'Cameras', group: 'Wildfire', kind: 'observed' },
    { key: 'smoke', label: 'Smoke forecast (near surface, NOAA)', short: 'Smoke', group: 'Wildfire', kind: 'forecast', opacity: true },
    { key: 'rivers', label: 'River gauges at or above action stage (NWS)', short: 'Rivers', group: 'Weather', kind: 'observed' },
    { key: 'windProb', label: 'NHC wind speed probabilities (5 days)', short: 'Wind prob', group: 'Weather', kind: 'forecast', opacity: true },
    { key: 'satellite', label: 'Satellite imagery (GOES)', short: 'Satellite', group: 'Weather', kind: 'observed', opacity: true },
    { key: 'lightning', label: 'Lightning (GOES GLM, last 15 min)', short: 'Lightning', group: 'Weather', kind: 'observed' },
    { key: 'lsr', label: 'Storm reports (last 24 h)', short: 'Reports', group: 'Weather', kind: 'observed' },
    { key: 'obs', label: 'Weather observations (METAR)', short: 'Obs', group: 'Weather', kind: 'observed' },
    { key: 'tropical', label: 'Tropical cyclone tracks and forecast cones', short: 'Tropical', group: 'Weather', kind: 'official' },
    { key: 'counties', label: 'County boundaries', short: 'Counties', group: 'Map', kind: 'base' },
    { key: 'states', label: 'State boundaries', short: 'States', group: 'Map', kind: 'base', base: 'admin1', def: true },
    { key: 'roads', label: 'Highways and major roads', short: 'Roads', group: 'Map', kind: 'base', base: 'roads' },
    { key: 'cities', label: 'City and town labels', short: 'Cities', group: 'Map', kind: 'base', base: 'labels', def: true },
    { key: 'water', label: 'Rivers and lakes', short: 'Water', group: 'Map', kind: 'base', base: 'water', def: true }
  ];
  LM.LAYER_KEYS = LM.LAYERS.map(l => l.key);
  LM.layer = k => LM.LAYERS.find(l => l.key === k);
  LM.ALERT_LAYERS = LM.LAYERS.filter(l => l.group === 'NWS alerts');

  /* ---------- radar ----------
     mosaic: every operating WSR-88D in view, NEXRAD Level 3 from AWS, each drawn as its own sweep (nearest on top). site: one NEXRAD (WSR-88D / TDWR) Level 3 product. */
  /* All radar is NEXRAD Level 3 (AWS). Mosaic = every operating WSR-88D in view drawn together; site = one station. */
  LM.MOSAIC_PRODUCTS = [['reflectivity', 'Reflectivity'], ['rate', 'Precipitation rate'], ['rain1h', '1-hour rainfall'], ['rain3h', '3-hour rainfall'], ['rainTotal', 'Storm total rainfall'], ['echoTops', 'Echo tops'], ['vil', 'Vertically integrated liquid']];
  LM.DIRECT_PRODUCTS = [];
  LM.SITE_PRODUCTS = [['reflectivity', 'Base reflectivity', 'REF'], ['srv', 'Storm-relative velocity', 'SRV'], ['hhc', 'Hydrometeor classification', 'HC'], ['echoTops', 'Echo tops', 'TOPS'], ['vil', 'Vertically integrated liquid', 'VIL'], ['rate', 'Precipitation rate', 'RATE'], ['rain1h', '1-hour rainfall', '1H RAIN'], ['rain3h', '3-hour rainfall', '3H RAIN'], ['rainTotal', 'Storm total rainfall', 'TOTAL'], ['velocity', 'Base velocity', 'VEL'], ['cc', 'Correlation coefficient', 'CC'], ['zdr', 'Differential reflectivity', 'ZDR']];
  /* Future radar: HRRR or RRFS simulated composite reflectivity (model forecast, never labelled as observed radar); radar.model picks the model. */
  LM.FUTURE_PRODUCTS = [['reflectivity', 'Future radar (model)']];
  LM.FUTURE_MODELS = [['hrrr', 'HRRR'], ['rrfs', 'RRFS']];
  LM.futureModelName = r => ((LM.FUTURE_MODELS.find(m => m[0] === (r && r.model)) || LM.FUTURE_MODELS[0])[1]);
  /* Higher tilts (Level 3 N1/N2/N3 = the 2nd-4th elevation angles) for these station products; the rest are single products. */
  LM.TILT_PRODUCTS = ['reflectivity', 'velocity', 'srv', 'cc', 'zdr', 'hhc'];
  LM.TILTS = [[0, 'Lowest tilt (0.5°)'], [1, '2nd tilt'], [2, '3rd tilt'], [3, '4th tilt']];
  /* Reflectivity gate filter (dBZ): gates below min or above max are not drawn (reflectivity products, any tilt, mosaic, future radar).
     -30 / 90 = no filter. Shown on air in the legend whenever it is active. */
  LM.GATE_LIMITS = [-30, 90];
  const gateOf = g => { g = g || {}; let lo = Math.round(clamp(g.min, -30, 90, -30)), hi = Math.round(clamp(g.max, -30, 90, 90)); if (lo > hi) lo = hi; return { min: lo, max: hi }; };
  LM.gateActive = r => !!(r && r.gate && (r.gate.min > -30 || r.gate.max < 90));
  LM.SPC_DAYS = [1, 2, 3];
  LM.SPC_TYPES = [['cat', 'Categorical'], ['torn', 'Tornado'], ['wind', 'Wind'], ['hail', 'Hail']];   // probabilities: Days 1-2
  LM.SITE_RAIN = ['rate', 'rain1h', 'rain3h', 'rainTotal'];   // NEXRAD Level 3 DPR / DAA / DU3 / DTA (WSR-88D only)
  LM.SATELLITE_PRODUCTS = [['ir', 'Clean infrared (Band 13)'], ['vis', 'Visible (Band 2)'], ['wv', 'Water vapor (Band 9)'], ['geocolor', 'GeoColor (10-min mosaic)'],
    ['airmass', 'Air Mass RGB'], ['dust', 'Dust RGB'], ['firetemp', 'Fire Temperature RGB'],
    ['geocolorW', 'GeoColor (GOES-West)'], ['irW', 'Clean infrared (GOES-West)'], ['visW', 'Visible (GOES-West)'], ['airmassW', 'Air Mass RGB (GOES-West)']];
  LM.WIND_PROB = [[34, '34 kt (tropical-storm-force)'], [50, '50 kt'], [64, '64 kt (hurricane-force)']];
  LM.SPEEDS = [1200, 900, 700, 500, 350, 250, 150];   // frame interval (ms), slow → fast
  LM.LOOP_LENGTHS = [6, 10, 15, 20, 30];

  /* ---------- on-air overlays ---------- */
  LM.OVERLAYS = [
    { key: 'title', label: 'Radar product title', pos: 'tl', def: true },
    { key: 'legend', label: 'Radar color legend', pos: 'bl', def: true },
    { key: 'frameTime', label: 'Radar frame time', pos: 'tl', def: true, group: 'info' },
    { key: 'latestScan', label: 'Latest scan time', pos: 'tl', def: true, group: 'info' },
    { key: 'station', label: 'Radar station', pos: 'tl', def: true, group: 'info' },
    { key: 'region', label: 'Current region', pos: 'tl', def: false },
    { key: 'zoom', label: 'Zoom level', pos: 'br', def: false },
    { key: 'clock', label: 'Live date and time', pos: 'tr', def: true },
    { key: 'brand', label: 'NWTT branding', pos: 'tr', def: true },
    { key: 'scale', label: 'Map scale', pos: 'br', def: false },
    { key: 'attribution', label: 'Data sources and attribution', pos: 'br', def: true },
    { key: 'freshness', label: 'Data freshness warnings', pos: 'bl', def: true },
    { key: 'connection', label: 'Connection interruption indicator', pos: 'tr', def: true },
    { key: 'selected', label: 'Selected warning / incident label', pos: 'bc', def: true }
  ];
  LM.OVERLAY_KEYS = LM.OVERLAYS.map(o => o.key);
  LM.POSITIONS = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];

  /* ---------- annotations ----------
     Kinds shared with Sentinel's output: line, arrow, circle, area, label, marker. freehand and measure are drawn only
     by Graphics Studio's renderer. */
  LM.ANNOTATION_KINDS = ['freehand', 'arrow', 'circle', 'line', 'area', 'label', 'measure', 'marker'];
  LM.MAX_ANNOTATIONS = 300;
  LM.COLORS = ['#F2453D', '#F2B53D', '#FFE14D', '#3FD47A', '#4C9BFF', '#B06CFF', '#FFFFFF', '#0C1119'];

  /* ---------- regional presets (bounds [w, s, e, n]) ---------- */
  LM.REGIONS = [
    ['conus', 'Continental U.S.', [-125, 24, -66.5, 49.5]], ['northeast', 'Northeast', [-82.5, 38.5, -66.5, 47.6]], ['southeast', 'Southeast', [-92.5, 24.5, -75.5, 37.5]],
    ['midwest', 'Midwest', [-97.5, 36.5, -80.5, 49]], ['plains', 'Great Plains', [-106, 30, -92, 49]], ['nplains', 'Northern Plains', [-106, 40, -94, 49.2]],
    ['splains', 'Southern Plains', [-106.5, 26, -92.5, 40]], ['gulf', 'Gulf Coast', [-98, 25.5, -81.5, 33.5]], ['florida', 'Florida', [-87.7, 24.4, -79.8, 31.1]],
    ['california', 'California', [-124.6, 32.4, -114, 42.1]], ['pnw', 'Pacific Northwest', [-125, 41.8, -110.5, 49.2]], ['rockies', 'Rocky Mountains', [-117, 35, -102, 49]],
    ['southwest', 'Southwest', [-120.5, 31, -102.5, 38.5]], ['alaska', 'Alaska', [-170, 51.5, -129.5, 71.5]], ['hawaii', 'Hawaii', [-160.6, 18.8, -154.6, 22.4]]
  ].map(([id, name, b]) => ({ id, name, bounds: b }));

  /* Camera (center, zoom at the 1920×1080 design size) that frames bounds in Web Mercator with padding. */
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85, 85, 0) * Math.PI / 360));
  const invY = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  LM.fitCamera = function (b, opts) {
    opts = opts || {}; const W = opts.w || LM.DESIGN_W, H = opts.h || LM.DESIGN_H, pad = opts.padding == null ? 60 : opts.padding, top = opts.top == null ? pad : opts.top;
    const [w, s, e, n] = b, fx = Math.max(1e-6, (e - w) / 360), fy = Math.max(1e-6, (mercY(n) - mercY(s)) / (2 * Math.PI));
    const z = Math.log2(Math.min((W - 2 * pad) / (512 * fx), (H - pad - top) / (512 * fy)));
    const yc = (mercY(n) + mercY(s)) / 2, dy = (top - pad) / 2 / (512 * Math.pow(2, z)) * 2 * Math.PI;   // shift down for a top header
    return { center: [+((w + e) / 2).toFixed(5), +invY(yc + dy).toFixed(5)], zoom: +clamp(z, 0, 18, 4).toFixed(3), bearing: 0, pitch: 0 };
  };
  LM.boundsOf = function (geom) {
    let w = 180, s = 90, e = -180, n = -90;
    const walk = c => { if (typeof c[0] === 'number') { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); };
    if (geom && geom.coordinates) walk(geom.coordinates); else if (geom && geom.geometries) geom.geometries.forEach(g => g.coordinates && walk(g.coordinates));
    return e >= w ? [w, s, e, n] : null;
  };

  /* ---------- defaults / normalization ---------- */
  LM.defaultOverlays = () => Object.fromEntries(LM.OVERLAYS.map(o => [o.key, { on: o.def, pos: o.pos }]));
  LM.defaultState = function (o) {
    o = o || {};
    const layers = {}; LM.LAYERS.forEach(l => { layers[l.key] = { on: !!l.def, opacity: l.opacity ? 0.8 : 1 }; });
    layers.radar.on = true; layers.warnTor.on = true; layers.warnSvr.on = true; layers.warnFfw.on = true; layers.radar.opacity = 0.85;
    return {
      v: 1, camera: LM.fitCamera(LM.REGIONS[0].bounds), transition: { type: 'fly', durationMs: 2500 },
      style: o.style || 'broadcast', layers,
      radar: { source: 'mosaic', product: 'reflectivity', model: 'hrrr', site: null, autoSite: false, tilt: 0, gate: { min: -30, max: 90 }, playing: false, frameMs: 500, frames: 10, playEpoch: 0, frameTime: null },
      satellite: { product: 'ir' }, windProb: { kt: 34 }, spc: { day: 1, type: 'cat' },
      selected: { warning: null, incident: null, follow: false },
      overlays: LM.defaultOverlays(), overlayScale: 1,
      annotations: { type: 'FeatureCollection', features: [] },
      region: 'Continental U.S.', fallback: null, cam: null
    };
  };
  /* On-air camera inset (an AlertWest camera's latest image with its network's credit, which can't be turned off). */
  LM.CAM_SIZES = [['sm', 'Small'], ['md', 'Medium'], ['lg', 'Large']];
  LM.CAM_POSITIONS = [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left']];
  const normCam = c => !c || typeof c !== 'object' || !/^\d{1,7}$/.test(String(c.id)) ? null : {
    id: String(c.id), label: str(c.label, 80) || 'Camera ' + c.id, credit: str(c.credit, 120) || 'ALERTWest',
    pos: pick(c.pos, LM.CAM_POSITIONS.map(x => x[0]), 'br'), size: pick(c.size, LM.CAM_SIZES.map(x => x[0]), 'md') };
  LM.normCam = normCam;
  const normSel = (x, kind) => {
    if (!x || typeof x !== 'object' || typeof x.id !== 'string') return null;
    const b = Array.isArray(x.bounds) && x.bounds.length === 4 && x.bounds.every(Number.isFinite) ? x.bounds.map(Number) : null;
    const c = Array.isArray(x.center) && x.center.length === 2 && x.center.every(v => Number.isFinite(+v)) ? [+x.center[0], +x.center[1]] : null;
    const out = { id: x.id.slice(0, 300), label: str(x.label, 200) || '', bounds: b, center: c };
    if (kind === 'warning') { out.event = str(x.event, 80) || ''; out.expires = str(x.expires, 40); }
    if (kind === 'incident') { out.acres = Number.isFinite(+x.acres) ? +x.acres : null; out.contained = Number.isFinite(+x.contained) ? +x.contained : null; out.source = str(x.source, 40); }
    return out;
  };
  LM.isAnnotation = f => !!(f && f.type === 'Feature' && f.geometry && ['Point', 'LineString', 'Polygon'].includes(f.geometry.type) && f.properties && LM.ANNOTATION_KINDS.includes(f.properties.kind)
    && JSON.stringify(f.geometry.coordinates).length < 60000);
  LM.normalize = function (input) {
    const d = LM.defaultState(), s = input && typeof input === 'object' ? input : {}, cam = s.camera || {};
    const center = Array.isArray(cam.center) && cam.center.length === 2 ? cam.center : d.camera.center;
    const layers = {}; LM.LAYERS.forEach(l => { const x = (s.layers || {})[l.key]; layers[l.key] = { on: x && typeof x === 'object' ? !!x.on : typeof x === 'boolean' ? x : d.layers[l.key].on, opacity: clamp(x && x.opacity, 0.05, 1, d.layers[l.key].opacity) }; });
    const r = s.radar || {}, src = pick(r.source, ['mosaic', 'site', 'future'], 'mosaic');
    const prods = (src === 'mosaic' ? LM.MOSAIC_PRODUCTS : src === 'future' ? LM.FUTURE_PRODUCTS : LM.SITE_PRODUCTS).map(p => p[0]);
    const spc = s.spc || {}, spcDay = pick(spc.day, LM.SPC_DAYS, 1);
    const ov = {}; LM.OVERLAYS.forEach(o => { const x = (s.overlays || {})[o.key]; ov[o.key] = { on: x && typeof x === 'object' && 'on' in x ? !!x.on : o.def, pos: pick(x && x.pos, LM.POSITIONS, o.pos) }; });
    const feats = (s.annotations && Array.isArray(s.annotations.features) ? s.annotations.features : []).filter(LM.isAnnotation).slice(0, LM.MAX_ANNOTATIONS);
    const sel = s.selected || {};
    return {
      v: 1,
      camera: { center: [clamp(center[0], -180, 180, d.camera.center[0]), clamp(center[1], -85, 85, d.camera.center[1])], zoom: clamp(cam.zoom, 0, 20, d.camera.zoom), bearing: clamp(cam.bearing, -180, 180, 0), pitch: clamp(cam.pitch, 0, 60, 0) },
      transition: { type: pick(s.transition && s.transition.type, ['fly', 'ease', 'cut'], 'fly'), durationMs: clamp(s.transition && s.transition.durationMs, 0, 8000, 2500) },
      style: pick(s.style, STYLE_IDS, d.style), layers,
      radar: { source: src, product: pick(r.product, prods, 'reflectivity'), model: pick(r.model, LM.FUTURE_MODELS.map(m => m[0]), 'hrrr'), site: typeof r.site === 'string' && /^[KTPR][A-Z0-9]{3}$/.test(r.site) ? r.site : null, autoSite: !!r.autoSite, tilt: pick(r.tilt, [0, 1, 2, 3], 0), gate: gateOf(r.gate),
        playing: !!r.playing, frameMs: clamp(r.frameMs, 100, 2000, 500), frames: clamp(r.frames, 2, 30, 10), playEpoch: clamp(r.playEpoch, 0, 4e12, 0), frameTime: typeof r.frameTime === 'string' && Number.isFinite(Date.parse(r.frameTime)) ? r.frameTime : null },
      satellite: { product: pick(s.satellite && s.satellite.product, LM.SATELLITE_PRODUCTS.map(p => p[0]), 'ir') },
      windProb: { kt: pick(s.windProb && s.windProb.kt, [34, 50, 64], 34) },
      spc: { day: spcDay, type: spcDay > 2 ? 'cat' : pick(spc.type, LM.SPC_TYPES.map(t => t[0]), 'cat') },
      selected: { warning: normSel(sel.warning, 'warning'), incident: normSel(sel.incident, 'incident'), follow: !!sel.follow },
      overlays: ov, overlayScale: clamp(s.overlayScale, 0.6, 1.8, 1),
      annotations: { type: 'FeatureCollection', features: feats },
      region: str(s.region, 80) || '', fallback: s.fallback && typeof s.fallback === 'object' ? { reason: String(s.fallback.reason || 'Standing by').slice(0, 160) } : null,
      cam: normCam(s.cam)
    };
  };

  /* ---------- wire format (what the server stores; Sentinel-compatible) ---------- */
  const SENTINEL_ANN = ['circle', 'arrow', 'line', 'area', 'label', 'marker'];
  LM.toWire = function (st) {
    const s = LM.normalize(st), L = k => s.layers[k].on;
    const alertsOn = LM.ALERT_LAYERS.some(l => L(l.key));
    return {
      v: 1, camera: s.camera, transition: { type: s.transition.type === 'cut' ? 'cut' : 'fly', durationMs: s.transition.durationMs },
      tab: L('radar') || L('lsr') || L('lightning') ? (L('fires') || L('perimeters') ? 'allhazard' : 'weather') : L('fires') || L('perimeters') ? 'wildfire' : 'allhazard',
      basemap: /^satellite/.test(s.style) ? 'satellite' : 'rendered',
      layers: { mrms: L('radar') && s.radar.source === 'mosaic', radarSites: L('radar') && s.radar.source === 'site', weatherAlerts: alertsOn, stormReports: L('lsr'), lightning: L('lightning'),
        satellite: L('satellite'), nhcTropical: L('tropical'), incidentLocations: L('fires') || L('perimeters') },
      alerts: { categories: L('alertsAll') ? ['warning', 'watch', 'advisory'] : L('watches') ? ['warning', 'watch'] : ['warning'], focusId: s.selected.warning ? s.selected.warning.id : null, focusLabel: s.selected.warning ? s.selected.warning.label : null },
      focus: s.selected.warning ? { kind: 'warning', id: s.selected.warning.id, label: s.selected.warning.label, center: s.selected.warning.center, bounds: s.selected.warning.bounds ? [[s.selected.warning.bounds[0], s.selected.warning.bounds[1]], [s.selected.warning.bounds[2], s.selected.warning.bounds[3]]] : null }
        : s.selected.incident ? { kind: 'incident', id: s.selected.incident.id, label: s.selected.incident.label, center: s.selected.incident.center, bounds: s.selected.incident.bounds ? [[s.selected.incident.bounds[0], s.selected.incident.bounds[1]], [s.selected.incident.bounds[2], s.selected.incident.bounds[3]]] : null } : null,
      radar: { product: s.radar.source === 'mosaic' ? s.radar.product : 'reflectivity', playing: s.radar.playing, frameMs: s.radar.frameMs, frameId: null, opacity: s.layers.radar.opacity },
      annotations: { type: 'FeatureCollection', features: s.annotations.features },   // Sentinel draws the kinds it knows (SENTINEL_ANN)
      chrome: { timestamps: s.overlays.frameTime.on, attribution: s.overlays.attribution.on, legend: s.overlays.legend.on, safeArea: 'none' },
      fallback: s.fallback,
      gs: { style: s.style, layers: s.layers, radar: s.radar, satellite: s.satellite, spc: s.spc, windProb: s.windProb, selected: s.selected, overlays: s.overlays, overlayScale: s.overlayScale, region: s.region, transition: s.transition, cam: s.cam }
    };
  };
  LM.SENTINEL_ANN = SENTINEL_ANN;
  /* From the server: a Graphics Studio state (has gs) or a Sentinel-published one (derive what maps across). */
  LM.fromWire = function (w) {
    if (!w || typeof w !== 'object' || !w.camera) return null;
    if (w.gs && typeof w.gs === 'object') return LM.normalize(Object.assign({}, w.gs, { camera: w.camera, annotations: w.annotations, fallback: w.fallback, transition: w.gs.transition || w.transition }));
    const l = w.layers || {}, s = LM.defaultState();
    Object.keys(s.layers).forEach(k => { s.layers[k].on = !!(LM.layer(k).def); });
    s.layers.radar.on = !!(l.mrms || l.radarSites); s.radar.source = l.radarSites && !l.mrms ? 'site' : 'mosaic';
    if (w.radar && LM.MOSAIC_PRODUCTS.some(p => p[0] === w.radar.product)) s.radar.product = w.radar.product;
    s.radar.playing = !!(w.radar && w.radar.playing); if (w.radar && w.radar.opacity) s.layers.radar.opacity = w.radar.opacity;
    const cats = (w.alerts && w.alerts.categories) || ['warning'];
    if (l.weatherAlerts) { ['warnTor', 'warnSvr', 'warnFfw'].forEach(k => { s.layers[k].on = true; }); if (cats.includes('watch')) s.layers.watches.on = true; if (cats.includes('advisory')) s.layers.alertsAll.on = true; }
    else ['warnTor', 'warnSvr', 'warnFfw'].forEach(k => { s.layers[k].on = false; });
    s.layers.lsr.on = !!l.stormReports; s.layers.lightning.on = !!l.lightning; s.layers.satellite.on = !!l.satellite; s.layers.tropical.on = !!l.nhcTropical;
    s.layers.fires.on = !!l.incidentLocations; s.layers.perimeters.on = !!l.incidentLocations;
    s.style = w.basemap === 'satellite' ? 'satellite-labels' : 'broadcast';
    const f = w.focus;
    if (f && f.kind === 'warning') s.selected.warning = { id: f.id, label: f.label, center: f.center, bounds: f.bounds ? [f.bounds[0][0], f.bounds[0][1], f.bounds[1][0], f.bounds[1][1]] : null };
    if (f && f.kind === 'incident') s.selected.incident = { id: f.id, label: f.label, center: f.center, bounds: f.bounds ? [f.bounds[0][0], f.bounds[0][1], f.bounds[1][0], f.bounds[1][1]] : null };
    return LM.normalize(Object.assign(s, { camera: w.camera, annotations: w.annotations, fallback: w.fallback, region: '' }));
  };

  /* Which parts differ (for "Preview differs from live"). */
  LM.diff = function (a, b) {
    if (!a || !b) return ['everything'];
    const A = LM.normalize(a), B = LM.normalize(b), out = [];
    const ca = A.camera, cb = B.camera;
    if (Math.abs(ca.center[0] - cb.center[0]) > 1e-3 || Math.abs(ca.center[1] - cb.center[1]) > 1e-3 || Math.abs(ca.zoom - cb.zoom) > 0.02 || Math.abs(ca.bearing - cb.bearing) > 0.5 || Math.abs(ca.pitch - cb.pitch) > 0.5) out.push('camera');
    const lab = { style: 'basemap', layers: 'layers', radar: 'radar', satellite: 'satellite', spc: 'SPC outlook', windProb: 'wind probabilities', selected: 'selection', overlays: 'overlays', annotations: 'annotations', fallback: 'standby card', overlayScale: 'overlays', cam: 'camera inset' };
    Object.keys(lab).forEach(k => { if (JSON.stringify(k === 'radar' ? Object.assign({}, A.radar, { playEpoch: 0 }) : A[k]) !== JSON.stringify(k === 'radar' ? Object.assign({}, B.radar, { playEpoch: 0 }) : B[k]) && !out.includes(lab[k])) out.push(lab[k]); });
    return out;
  };

  /* ---------- radar frame timing ----------
     Every screen picks the frame from the SAME inputs: the frame list (from the data source), the state and the server
     clock. Playing: frame = floor((serverNow − playEpoch) / frameMs) mod (frames + dwell); paused: the frame nearest
     frameTime (or the newest). Never an independent per-screen timer. */
  LM.DWELL = 3;   // the newest frame holds for 3 extra steps at the end of each loop
  LM.frameIndex = function (radar, frameTimes, serverNow) {
    const n = frameTimes.length; if (!n) return -1;
    const future = radar.source === 'future';   // future radar starts at the first forecast hour (now), observed radar at the newest scan
    if (!radar.playing) {
      if (!radar.frameTime) return future ? 0 : n - 1;
      const t = Date.parse(radar.frameTime); let best = 0;
      frameTimes.forEach((ft, i) => { if (Math.abs(Date.parse(ft) - t) < Math.abs(Date.parse(frameTimes[best]) - t)) best = i; });
      return best;
    }
    const loop = Math.min(n, radar.frames), start = n - loop, steps = loop + LM.DWELL;
    const k = Math.floor(Math.max(0, serverNow - (radar.playEpoch || 0)) / radar.frameMs) % steps;
    return start + Math.min(k, loop - 1);
  };

  /* ---------- annotation geometry (geographically anchored GeoJSON) ---------- */
  let aseq = 0; const annId = () => 'a' + Date.now().toString(36) + (aseq++).toString(36);
  const R = 6371.0088, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI, r5 = c => [+c[0].toFixed(5), +c[1].toFixed(5)];
  LM.distKm = (a, b) => { const dLa = rad(b[1] - a[1]), dLo = rad(b[0] - a[0]); const h = Math.sin(dLa / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  LM.bearing = (a, b) => (deg(Math.atan2(Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1])), Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0])))) + 360) % 360;
  LM.pathKm = cs => cs.slice(1).reduce((t, c, i) => t + LM.distKm(cs[i], c), 0);
  LM.fmtDist = km => { const mi = km * 0.621371; return (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + ' mi (' + (km < 10 ? km.toFixed(1) : Math.round(km)) + ' km)'; };
  const style = o => ({ color: /^#[0-9a-f]{6}$/i.test(o && o.color) ? o.color : '#F2453D', width: clamp(o && o.width, 1, 16, 4) });
  LM.annotation = function (kind, coords, o) {
    o = o || {}; const p = Object.assign({ kind, id: annId() }, style(o));
    if (o.text) p.text = String(o.text).slice(0, 120);
    if (kind === 'circle') {
      const c = coords[0], km = Math.max(0.05, o.radiusKm || LM.distKm(coords[0], coords[1] || coords[0])), ring = [];
      for (let i = 0; i <= 64; i++) { const t = i / 64 * 2 * Math.PI, la = rad(c[1]), d = km / R, la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
        ring.push(r5([deg(rad(c[0]) + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2))), deg(la2)])); }
      Object.assign(p, { center: r5(c), radiusKm: +km.toFixed(3) });
      return { type: 'Feature', id: p.id, geometry: { type: 'Polygon', coordinates: [ring] }, properties: p };
    }
    if (kind === 'area') { const ring = coords.map(r5); if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push(ring[0]); return { type: 'Feature', id: p.id, geometry: { type: 'Polygon', coordinates: [ring] }, properties: p }; }
    if (kind === 'label' || kind === 'marker') { if (kind === 'label' && !p.text) p.text = 'Label'; return { type: 'Feature', id: p.id, geometry: { type: 'Point', coordinates: r5(coords[0]) }, properties: p }; }
    const cs = coords.map(r5);
    if (kind === 'arrow' && cs.length >= 2) p.heading = +LM.bearing(cs[cs.length - 2], cs[cs.length - 1]).toFixed(1);
    if (kind === 'measure') p.text = LM.fmtDist(LM.pathKm(cs));
    return { type: 'Feature', id: p.id, geometry: { type: 'LineString', coordinates: cs }, properties: p };
  };
  /* Drop near-duplicate points from a freehand stroke (screen-space tolerance applied by the caller). */
  LM.simplify = (cs, minKm) => cs.filter((c, i) => i === 0 || i === cs.length - 1 || LM.distKm(cs[i - 1], c) >= minKm);

  /* ---------- saved presets (map_presets.state = { lm: 1, state }) ----------
     A preset keeps camera, radar product / station / playback speed, layers + opacity, basemap, satellite product,
     overlays and region; never annotations, selections or the standby card. */
  LM.presetFromState = function (st) { const s = LM.normalize(st); return { lm: 1, state: { camera: s.camera, style: s.style, layers: s.layers, radar: Object.assign({}, s.radar, { playEpoch: 0, frameTime: null }), satellite: s.satellite, overlays: s.overlays, overlayScale: s.overlayScale, region: s.region } }; };
  LM.applyPreset = function (st, preset) {
    const s = LM.normalize(st), p = preset && (preset.state || preset); if (!p || !p.camera) return s;
    const n = LM.normalize(Object.assign({}, s, p, { annotations: s.annotations, selected: s.selected, fallback: s.fallback }));
    n.transition = { type: 'fly', durationMs: s.transition.durationMs || 2500 };
    if (n.radar.playing) n.radar.playEpoch = s.radar.playEpoch || 0;
    return n;
  };

  /* ---------- helpers ---------- */
  LM.clone = s => JSON.parse(JSON.stringify(s));
  LM.radarTitle = function (s) {
    const r = s.radar;
    if (r.source === 'future') return 'FUTURE RADAR · ' + LM.futureModelName(r) + ' MODEL FORECAST';
    const tilt = r.source === 'site' && r.tilt && LM.TILT_PRODUCTS.includes(r.product) ? ' · TILT ' + (r.tilt + 1) : '';
    if (r.source === 'mosaic') return 'NEXRAD MOSAIC · ' + ((LM.MOSAIC_PRODUCTS.find(p => p[0] === r.product) || [0, 'Reflectivity'])[1]).toUpperCase();
    return (r.site || 'NEXRAD') + ' · ' + ((LM.SITE_PRODUCTS.find(p => p[0] === r.product) || [0, 'Base reflectivity'])[1]).toUpperCase() + tilt;
  };
  LM.clamp = clamp;

  if (typeof module !== 'undefined' && module.exports) module.exports = LM;
  else { root.NS = root.NS || {}; root.NS.LiveMap = Object.assign(root.NS.LiveMap || {}, { State: LM }); }
})(typeof window !== 'undefined' ? window : globalThis);
