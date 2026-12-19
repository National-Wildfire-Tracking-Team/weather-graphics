/* Live Map data feeds (Phase 4). Every operational layer comes from a real provider; nothing is simulated.
   A feed is shared by every map on the page (Studio preview + on-air monitor, Deck previews), refreshes only while
   something uses it, keeps its LAST GOOD data when a refresh fails (labelled stale, never replaced with sample data),
   retries with back-off, and reports its own data time so overlays can show freshness.
   Sources (reused from Graphics Studio and Project Sentinel wherever they exist):
     radar           NEXRAD Level 3 on AWS (Unidata bucket): one station, or every station in view as the mosaic
     single site     NEXRAD Level 3 from the Unidata/NOAA bucket (js/nexrad.js, ported from Sentinel)
     NWS alerts      api.weather.gov via NS.NWS (providers.js), zone shapes for zone-based alerts
     fires           NIFC WFIGS incident locations (the Incident Detection source)
     perimeters      NIFC WFIGS perimeters (providers.js nifc-fire)
     tropical        NHC MapServer (providers.js nhc-tropical)
     counties        us-atlas Census counties (providers.js us-counties)
     storm reports   NWS Local Storm Reports via the Iowa Environmental Mesonet
     lightning       GOES GLM flashes published by Sentinel's lightning builder (config lightningUrl)
     satellite       GOES-East ABI via IEM WMS (scan time from IEM), GeoColor via NASA GIBS
     observations    Aviation Weather Center METARs (through the /proxy/awc rewrite; AWC sends no CORS headers) */
(function () {
  const MIN = 60000;
  const S = () => NS.LiveMap.State;
  const D = {};
  async function get(url, ms, opts) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 25000);
    try {
      const r = await fetch(url, Object.assign({ signal: ctl.signal, cache: 'no-cache' }, opts || {}));
      if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + (url.startsWith('/') ? 'this site' : new URL(url).host));
      return r;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'Timed out contacting ' + (url.startsWith('/') ? 'this site' : new URL(url).host) : (e.message || 'Network error')); }
    finally { clearTimeout(t); }
  }
  const getJSON = async (url, ms, opts) => (await get(url, ms, opts)).json();
  const FC = f => ({ type: 'FeatureCollection', features: f });
  const prov = id => (NS.Providers || []).find(p => p.id === id);

  /* ---------- Feed ---------- */
  class Feed {
    constructor(def) { Object.assign(this, { refreshMs: 5 * MIN, staleMs: 15 * MIN, retryMs: 20000 }); /* descriptors keep getters (unconfigured) live */ Object.defineProperties(this, Object.getOwnPropertyDescriptors(def)); this.subs = new Set(); this.data = null; this.error = null; this.fetchedAt = 0; this.dataTime = null; this.timer = null; this.loading = false; this.errors = 0; this.note = ''; }
    use(fn) { this.subs.add(fn); if (this.subs.size === 1 && !this.timer && !this.loading) this.refresh(); else if (this.data || this.error) setTimeout(() => fn(this), 0); return () => { this.subs.delete(fn); if (!this.subs.size) { clearTimeout(this.timer); this.timer = null; } }; }
    emit() { this.subs.forEach(fn => { try { fn(this); } catch (e) { console.error(e); } }); }
    async refresh() {
      if (this.loading) return; this.loading = true; clearTimeout(this.timer);
      try {
        const r = await this.load();
        this.data = r.data; this.dataTime = r.dataTime || Date.now(); this.note = r.note || ''; this.fetchedAt = Date.now(); this.error = null; this.errors = 0;
      } catch (e) { this.error = e.message || String(e); this.errors++; }
      finally {
        this.loading = false;
        if (this.subs.size && this.refreshMs) this.timer = setTimeout(() => this.refresh(), this.error ? Math.min(this.refreshMs, this.retryMs * Math.min(this.errors, 6)) : this.refreshMs);
        this.emit();
      }
    }
    /* ok | loading | stale (old data shown, labelled) | error (nothing to show) | off (not configured) */
    status(now) {
      now = now || Date.now();
      if (this.unconfigured) return 'off';
      if (!this.data) return this.error ? 'error' : 'loading';
      if (this.error || (this.staleMs && this.dataTime && now - this.dataTime > this.staleMs)) return 'stale';
      return 'ok';
    }
  }
  D.Feed = Feed;
  const feeds = D.feeds = {};
  const feed = (id, def) => (feeds[id] = new Feed(Object.defineProperties({ id }, Object.getOwnPropertyDescriptors(def))));

  /* ---------- radar: NEXRAD Level 3 only (AWS). The mosaic is drawn from the per-site feeds below. ---------- */
  /* ---------- NEXRAD stations + per-site scan lists ---------- */
  feed('stations', { label: 'NEXRAD stations', refreshMs: 10 * MIN, staleMs: 0, async load() { return { data: await NS.Nexrad.loadStations(true) }; } });
  const siteFeeds = new Map();
  D.siteFeed = function (siteId, kind, tilt) {
    tilt = tilt > 0 && S().TILT_PRODUCTS.includes(kind) ? tilt : 0;
    const k = siteId + '|' + kind + (tilt ? '|t' + tilt : ''); if (siteFeeds.has(k)) return siteFeeds.get(k);
    const f = new Feed({ id: 'site:' + k, label: siteId + ' ' + kind + (tilt ? ' tilt ' + (tilt + 1) : ''), refreshMs: MIN, staleMs: 20 * MIN,
      async load() {
        const st = (await feeds.stations.data) || await NS.Nexrad.loadStations();
        const site = st.find(s => s.id === siteId); if (!site) throw new Error('Unknown radar station ' + siteId);
        if (!NS.Nexrad.siteProduct(site, kind, tilt)) throw new Error(siteId + ' is a ' + site.type.toUpperCase() + ' and does not measure ' + kind);
        const scans = await NS.Nexrad.listScans(site, kind, Date.now() - 2 * 3600000, undefined, site.type === 'wsr88d' ? tilt : 0);
        if (!scans.length) throw new Error('No ' + kind + ' scans from ' + siteId + ' in the last 2 hours' + (site.down ? ' (NWS reports the radar down)' : ''));
        return { data: { site, scans }, dataTime: scans[scans.length - 1].time };
      } });
    siteFeeds.set(k, f); return f;
  };
  /* Decoded scan images, shared and bounded (object URLs are revoked when evicted). */
  const scanCache = new Map(), SCAN_MAX = 200;   // the Level 3 mosaic holds up to 30 radars × its loop
  D.scanImage = function (key) {
    if (scanCache.has(key)) { const v = scanCache.get(key); scanCache.delete(key); scanCache.set(key, v); return v; }
    const p = NS.Nexrad.loadScan(key); scanCache.set(key, p);
    p.catch(() => scanCache.delete(key));
    while (scanCache.size > SCAN_MAX) { const [k0, v0] = scanCache.entries().next().value; scanCache.delete(k0); v0.then(x => setTimeout(() => URL.revokeObjectURL(x.url), 30000), () => {}); }
    return p;
  };

  /* ---------- NWS alerts ---------- */
  feed('alerts', { label: 'NWS alerts', attribution: 'NOAA / National Weather Service', refreshMs: MIN, staleMs: 6 * MIN,
    async load() { const r = await NS.NWS.loadActive(); return { data: r.alerts, dataTime: r.fetchedAt }; } });
  const rank = ev => /Emergency/.test(ev) ? 5 : /Warning$/.test(ev) ? 4 : /Watch$/.test(ev) ? 3 : /Advisory$/.test(ev) ? 2 : 1;
  D.alertRank = rank;
  /* Alerts in effect now: expired (expires / ends in the past) and cancelled alerts are never shown. */
  D.activeAlerts = function (now) {
    now = now || Date.now();
    return (feeds.alerts.data || []).filter(a => { const end = Date.parse(a.ends || a.expires || ''); return !(Number.isFinite(end) && end <= now) && !/cancel/i.test(a.headline || ''); })
      .sort((a, b) => rank(b.event) - rank(a.event) || Date.parse(b.sent) - Date.parse(a.sent));
  };
  D.eventsFor = function (layers) {
    const on = NS.LiveMap.State.ALERT_LAYERS.filter(l => layers[l.key] && layers[l.key].on);
    if (!on.length) return [];
    if (on.some(l => !l.events)) return null;   // all alerts
    return [...new Set(on.flatMap(l => l.events))];
  };
  /* GeoJSON for the selected alert types: polygon alerts as issued, zone-based alerts from NWS zone shapes (cached by
     providers.js). The Live Map allows up to 3000 zones (cached after the first load); beyond that the most important
     alerts' zones are drawn and the note says how many were left out. */
  let alertBuild = { key: null, p: null };
  D.alertFeatures = function (events, now) {
    const list = D.activeAlerts(now).filter(a => !events || events.includes(a.event));
    const key = feeds.alerts.fetchedAt + '|' + (events ? events.join(',') : '*') + '|' + list.length;
    if (alertBuild.key === key) return alertBuild.p;
    const color = a => NS.NWS.officialColor(a.event);
    const poly = list.filter(a => a.geometry).map(a => ({ type: 'Feature', id: a.id, geometry: a.geometry, properties: { id: a.id, event: a.event, color: color(a), rank: rank(a.event), expires: a.ends || a.expires, headline: a.headline } }));
    const zoned = list.filter(a => !a.geometry && a.zones && a.zones.length);
    const p = (async () => {
      let notes = [], extra = [];
      if (zoned.length) {
        try {
          const fc = await NS.NWS.build(zoned, { scheme: 'official', maxZones: 3000, partial: true });
          extra = fc.features.map(f => { const a = zoned.find(z => z.event === f.properties.event && z.sent === f.properties.sent && z.areaDesc === f.properties.areaDesc);
            return { type: 'Feature', geometry: f.geometry, properties: { id: a ? a.id : '', event: f.properties.event, color: color(f.properties), rank: rank(f.properties.event), expires: f.properties.expires, headline: f.properties.headline, zone: true } }; });
          notes = fc.notes || [];
        } catch (e) { notes.push('Zone-based alerts not drawn: ' + e.message); }
      }
      const all = poly.concat(extra).sort((a, b) => a.properties.rank - b.properties.rank);
      const out = FC(all); out.notes = notes; return out;
    })();
    alertBuild = { key, p }; return p;
  };
  D.alertBounds = async function (a) {
    if (a.geometry) return NS.LiveMap.State.boundsOf(a.geometry);
    const fc = await D.alertFeatures([a.event]); const fs = fc.features.filter(f => f.properties.id === a.id);
    return fs.length ? NS.LiveMap.State.boundsOf({ type: 'GeometryCollection', geometries: fs.map(f => f.geometry) }) : null;
  };

  /* ---------- wildfire incidents and perimeters ---------- */
  const WFIGS = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query';
  feed('fires', { label: 'Wildfire incidents', attribution: 'NIFC WFIGS incidents', refreshMs: 5 * MIN, staleMs: 30 * MIN,
    async load() {
      const src = NS.Incidents && NS.Incidents.SOURCES && NS.Incidents.SOURCES.find(s => s.id === 'wfigs');
      let list;
      if (src) list = await src.load();
      else {
        const q = new URLSearchParams({ where: "IncidentTypeCategory='WF'", outFields: 'IncidentName,IncidentSize,PercentContained,POOState,POOCounty,FireDiscoveryDateTime,ModifiedOnDateTime_dt,UniqueFireIdentifier',
          returnGeometry: 'true', outSR: '4326', orderByFields: 'FireDiscoveryDateTime DESC', resultRecordCount: '2000', f: 'geojson' });
        const d = await getJSON(WFIGS + '?' + q, 45000);
        list = (d.features || []).map(f => { const p = f.properties || {}, c = f.geometry && f.geometry.coordinates;
          return { src: 'wfigs', id: 'wfigs:' + (p.UniqueFireIdentifier || p.IncidentName), name: (p.IncidentName || 'Unnamed').trim(), state: String(p.POOState || '').replace(/^US-/, ''), county: p.POOCounty || '',
            acres: p.IncidentSize, contained: p.PercentContained, start: p.FireDiscoveryDateTime, updated: p.ModifiedOnDateTime_dt, lat: c ? +c[1] : null, lon: c ? +c[0] : null }; });
      }
      const pts = list.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lon)).map(x => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x.lon, x.lat] },
        properties: { id: x.id, name: x.name, acres: x.acres == null ? null : +x.acres, contained: x.contained == null ? null : +x.contained, state: x.state, county: x.county, big: (+x.acres || 0) >= 1000 ? 1 : 0, updated: x.updated } }));
      return { data: FC(pts) };
    } });
  feed('perimeters', { label: 'Wildfire perimeters', attribution: 'NIFC WFIGS perimeters', refreshMs: 15 * MIN, staleMs: 90 * MIN, async load() { return { data: await prov('nifc-fire').fetch() }; } });
  feed('tropical', { label: 'NHC tropical cyclones', attribution: 'NOAA / National Hurricane Center', refreshMs: 15 * MIN, staleMs: 7 * 3600000, async load() { return { data: await prov('nhc-tropical').fetch() }; } });
  feed('counties', { label: 'County boundaries', attribution: 'US Census via us-atlas', refreshMs: 0, staleMs: 0, async load() { return { data: await prov('us-counties').fetch() }; } });

  /* ---------- SPC convective outlooks + mesoscale discussions (NOAA MapServer, CORS open) ---------- */
  const SPC = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer';
  const SPC_LAYER = { '1cat': 1, '1torn': 3, '1hail': 5, '1wind': 7, '2cat': 9, '2torn': 11, '2hail': 13, '2wind': 15, '3cat': 17 };
  // Conditional intensity (SPC's hatched areas) for the Day 1-2 tornado/hail/wind probabilities: CIG1 '\\', CIG2 '/', CIG3 cross,
  // drawn with the same fill-pattern images as the Studio (NS.installHatches in mapscene.js).
  const SPC_INT = { '1torn': 2, '1hail': 4, '1wind': 6, '2torn': 10, '2hail': 12, '2wind': 14 };
  const SPC_CAT = { 2: 'THUNDERSTORMS', 3: '1/5 MARGINAL', 4: '2/5 SLIGHT', 5: '3/5 ENHANCED', 6: '4/5 MODERATE', 8: '5/5 HIGH' };
  const spcTime = v => /^\d{12}$/.test(v || '') ? Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12)) : null;
  const spcFeeds = {};
  D.SPC_CAT = SPC_CAT;
  D.spcFeed = (day, type) => { const k = day + (day > 2 ? 'cat' : type); return spcFeeds[k] || (spcFeeds[k] = new Feed({ id: 'spc:' + k, label: 'SPC Day ' + day + ' outlook', attribution: 'NOAA / NWS Storm Prediction Center', refreshMs: 10 * MIN, staleMs: 26 * 3600000,
    async load() {
      const q = n => getJSON(SPC + '/' + n + '/query?where=1%3D1&outFields=dn,label,label2,stroke,fill,valid,expire,issue&outSR=4326&geometryPrecision=3&f=geojson', 45000);
      // A failed hatch fetch never hides the probabilities: the map shows them and the feed note says the hatch is missing.
      const [d, di] = await Promise.all([q(SPC_LAYER[k]), SPC_INT[k] ? q(SPC_INT[k]).catch(e => ({ error: e.message || 'failed' })) : null]);
      // SPC returns a placeholder row (no fill) when there is no outlook; higher categories sit inside lower ones, so draw low first.
      const fs = (d.features || []).filter(f => f.geometry && f.properties && f.properties.fill && f.properties.dn != null && !/SIGN/i.test(f.properties.label || '')).map(f => {
        const p = f.properties, cat = /cat$/.test(k), name = cat ? SPC_CAT[p.dn] || String(p.label2 || p.label || '').toUpperCase() : Math.round(parseFloat(p.label) * 100) + '%';
        return { type: 'Feature', geometry: f.geometry, properties: { dn: p.dn, name, fill: p.fill, stroke: p.stroke || p.fill, valid: spcTime(p.valid), expire: spcTime(p.expire), issued: spcTime(p.issue) } };
      }).sort((a, b) => a.properties.dn - b.properties.dn);
      ((di && di.features) || []).filter(f => f.geometry && f.properties && /^CIG\d$/.test(f.properties.label || '')).forEach(f => {
        const p = f.properties, n = +p.label.slice(3), torn = /torn$/.test(k);
        fs.push({ type: 'Feature', geometry: f.geometry, properties: { dn: 100 + n, hatch: 'spc-hatch-' + Math.min(3, n),
          name: torn && n === 1 ? 'EF2+ POSSIBLE' : String(p.label2 || p.label).replace(/\s*Risk$/i, '').toUpperCase(), fill: '#FFFFFF', stroke: '#FFFFFF',
          valid: spcTime(p.valid), expire: spcTime(p.expire), issued: spcTime(p.issue) } });
      });
      const issued = fs.reduce((m, f) => Math.max(m, f.properties.issued || 0), 0);
      return { data: FC(fs), dataTime: issued || Date.now(), note: (fs.length ? '' : 'No outlook area') + (di && di.error ? (fs.length ? '' : ' · ') + 'Hatched areas unavailable (' + di.error + ')' : '') };
    } })); };
  feed('spcMd', { label: 'SPC mesoscale discussions', attribution: 'NOAA / NWS Storm Prediction Center', refreshMs: 3 * MIN, staleMs: 30 * MIN,
    async load() {
      const d = await getJSON('https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/spc_mesoscale_discussion/MapServer/0/query?where=' + encodeURIComponent("name <> 'NoArea'") + '&outFields=name,folderpath,popupinfo,idp_filedate&outSR=4326&f=geojson', 30000);
      const fs = (d.features || []).filter(f => f.geometry && f.properties && !/noarea/i.test(f.properties.name || '')).map(f => { const p = f.properties, till = /till\s+(\d{4})\s*utc/i.exec(p.folderpath || '');
        return { type: 'Feature', geometry: f.geometry, properties: { name: String(p.name || 'MD').toUpperCase(), till: till ? till[1] + 'Z' : '', url: String(p.popupinfo || '').replace(/^http:/, 'https:'), issued: p.idp_filedate || null } }; });
      return { data: FC(fs), dataTime: Date.now() };
    } });

  /* ---------- future radar: HRRR / RRFS simulated composite reflectivity (Sentinel's AWS model frames, config modelFrames) ----------
     One feed per model (feeds.hrrr, feeds.rrfs): the model's current run from the frame manifest, one 8-bit frame per forecast hour. */
  D.hrrrBase = () => { const u = NS.config && NS.config.modelFrames; return u ? String(u).replace(/\/+$/, '') + '/fields/v1' : null; };
  /* staleH: when the newest run counts as delayed. HRRR runs hourly; RRFS every 3 h, and its 84-hour runs take ~3 h to publish
     (Sentinel builds them once complete), so a current RRFS run is normally 4-7 h old. */
  D.FUTURE_MODELS = { hrrr: { name: 'HRRR', staleH: 4 }, rrfs: { name: 'RRFS', staleH: 8 } };
  Object.entries(D.FUTURE_MODELS).forEach(([mid, { name, staleH }]) => feed(mid, { label: name + ' future radar', attribution: 'Model: NOAA ' + name + ' (dynamical.org, AWS)', refreshMs: 10 * MIN, staleMs: staleH * 3600000,
    get unconfigured() { return !D.hrrrBase(); },
    async load() {
      const m = await getJSON(D.hrrrBase() + '/manifest.json', 20000), md = m && m.models && m.models[mid], v = m && m.variables && m.variables.compositeReflectivity;
      if (!md || !md.current || !v || !(md.variables || []).includes('compositeReflectivity')) throw new Error(name + ' reflectivity is not in the model frame manifest');
      const c = md.current, lvl = md.image.levels && md.image.levels.hi ? 'hi' : 'lo', run = Date.parse(c.runTime);
      const frames = c.hours.map((h, i) => ({ id: 'F' + h, fhr: h, time: Date.parse(c.validTimes[i]), url: D.hrrrBase() + '/' + mid + '/' + c.id + '/compositeReflectivity/' + lvl + '/' + String(h).padStart(3, '0') + '.png' }));
      return { data: { model: mid, run, runId: c.id, frames, coordinates: md.image.coordinates, encoding: v.encoding }, dataTime: run };
    } }));
  /* Byte -> dBZ -> NEXRAD reflectivity colours as a Mapbox raster-color (byte 0 = no data; below 5 dBZ clear). */
  D.hrrrRasterColor = (enc, gate) => {
    const lo = gate && gate.min > -30 ? gate.min : -Infinity, hi = gate && gate.max < 90 ? gate.max : Infinity;
    const out = ['interpolate', ['linear'], ['raster-value'], 0, 'rgba(0,0,0,0)'], sc = NS.Nexrad.REFLECTIVITY_SCALE;
    let last = 0;
    for (let b = 1; b <= 255; b++) { const dbz = enc.lo + (b - 1) / 254 * (enc.hi - enc.lo); let c = null; sc.forEach(([v, hex]) => { if (dbz >= v) c = hex; });
      const col = c && dbz >= 5 && dbz >= lo && dbz <= hi ? 'rgba(' + parseInt(c.slice(1, 3), 16) + ',' + parseInt(c.slice(3, 5), 16) + ',' + parseInt(c.slice(5, 7), 16) + ',1)' : 'rgba(0,0,0,0)';
      if (b > last) { out.push(b, col); last = b; } }
    return out;
  };

  /* ---------- satellite fire hotspots: NASA FIRMS VIIRS (S-NPP, NOAA-20, NOAA-21) via Esri's public Living Atlas service ---------- */
  feed('hotspots', { label: 'VIIRS fire hotspots', attribution: 'NASA FIRMS VIIRS (Esri Living Atlas)', refreshMs: 10 * MIN, staleMs: 6 * 3600000,
    async load() {
      const base = 'https://services9.arcgis.com/RHVPKKiFTONKtxq3/arcgis/rest/services/Satellite_VIIRS_Thermal_Hotspots_and_Fire_Activity/FeatureServer/0/query?';
      const q = { where: 'hours_old <= 24', geometry: '-170,15,-60,72', geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'frp,confidence,acq_time,satellite,daynight,hours_old', outSR: '4326', f: 'geojson', resultRecordCount: '2000' };
      const out = []; let newest = 0;
      for (let page = 0; page < 15; page++) {
        const d = await getJSON(base + new URLSearchParams(Object.assign({}, q, { resultOffset: String(page * 2000) })), 40000);
        (d.features || []).forEach(f => { if (!f.geometry) return; const p = f.properties || {}; newest = Math.max(newest, p.acq_time || 0);
          out.push({ type: 'Feature', geometry: f.geometry, properties: { frp: p.frp || 0, conf: p.confidence || '', t: p.acq_time || null, sat: p.satellite || '', dn: p.daynight || '', age: p.hours_old } }); });
        if (!(d.properties && d.properties.exceededTransferLimit) && !d.exceededTransferLimit) break;
      }
      return { data: FC(out), dataTime: newest || Date.now() };
    } });

  /* ---------- AlertWest cameras (alertwest.live, js/alertwest.js): wildfire networks plus DOT / FAA cameras ---------- */
  feed('awcams', { label: 'AlertWest cameras', attribution: 'Cameras: AlertWest', refreshMs: 10 * MIN, staleMs: 2 * 3600000,
    async load() {
      if (!NS.AlertWest) throw new Error('AlertWest module not loaded');
      const all = await NS.AlertWest.list(true);
      return { data: FC(all.map(c => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
        properties: { awcam: c.id, name: c.name, st: c.st, co: c.co, pr: c.pr, credit: c.credit, fire: c.fire ? 1 : 0, off: c.offline ? 1 : 0, az: c.az == null ? -1 : c.az } }))) };
    } });

  /* ---------- smoke: NOAA NDGD near-surface smoke forecast (HRRR-Smoke based ImageServer, hourly, transparent PNG tiles) ---------- */
  const SMOKE = 'https://mapservices.weather.noaa.gov/raster/rest/services/air_quality/ndgd_smoke_sfc_1hr_avg_time/ImageServer';
  feed('smoke', { label: 'Smoke forecast', attribution: 'NOAA NWS NDGD smoke forecast', refreshMs: 15 * MIN, staleMs: 3 * 3600000,
    async load() {
      const info = await getJSON(SMOKE + '?f=json', 20000), ext = info.timeInfo && info.timeInfo.timeExtent;
      if (!ext) throw new Error('Smoke forecast has no valid times');
      const hour = Math.floor(Date.now() / 3600000) * 3600000, t = Math.min(Math.max(hour, ext[0]), ext[1]);
      let legend = [];
      try { const lg = await getJSON(SMOKE + '/legend?f=json', 20000); legend = ((lg.layers || [])[0] || { legend: [] }).legend.map(x => ({ label: x.label, img: 'data:' + (x.contentType || 'image/png') + ';base64,' + x.imageData })); } catch (e) {}
      return { data: { time: t, tiles: SMOKE + '/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&time=' + t + '&f=image', legend, first: ext[0], last: ext[1] }, dataTime: t };
    } });

  /* ---------- river gauges at or above action stage (NWS NWPS via the NOAA riv_gauges MapServer) ---------- */
  D.RIVER_COLORS = { action: '#FFFF00', minor: '#FF9900', moderate: '#FF0000', major: '#CC33FF' };
  D.RIVER_NAMES = { action: 'Action stage', minor: 'Minor flooding', moderate: 'Moderate flooding', major: 'Major flooding' };
  feed('rivers', { label: 'River gauges', attribution: 'NOAA NWS river observations (NWPS)', refreshMs: 15 * MIN, staleMs: 3 * 3600000,
    async load() {
      const d = await getJSON('https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/0/query?' + new URLSearchParams({ where: "status IN ('action','minor','moderate','major')", outFields: 'gaugelid,status,location,waterbody,state,obstime,url,units,flood,moderate,major,action,observed,wfo', outSR: '4326', f: 'geojson' }), 40000);
      const rank = { action: 1, minor: 2, moderate: 3, major: 4 };
      const fs = (d.features || []).filter(f => f.geometry && f.properties && rank[f.properties.status]).map(f => { const p = f.properties;
        return { type: 'Feature', geometry: f.geometry, properties: { id: p.gaugelid, status: p.status, rank: rank[p.status], color: D.RIVER_COLORS[p.status], name: p.location, river: p.waterbody, st: p.state, obs: p.observed, units: p.units, action: p.action, flood: p.flood, moderate: p.moderate, major: p.major, obstime: p.obstime, url: String(p.url || '').replace(/^http:/, 'https:'), wfo: p.wfo } }; })
        .sort((a, b) => a.properties.rank - b.properties.rank);
      return { data: FC(fs), dataTime: Date.now() };
    } });

  /* ---------- NHC wind speed probabilities (5-day, 34 / 50 / 64 kt) ---------- */
  const WP_LAYER = { 34: 395, 50: 396, 64: 397 }, wpFeeds = {};
  D.windProbFeed = kt => wpFeeds[kt] || (wpFeeds[kt] = new Feed({ id: 'wprob:' + kt, label: 'NHC ' + kt + ' kt wind probabilities', attribution: 'NOAA / National Hurricane Center', refreshMs: 15 * MIN, staleMs: 8 * 3600000,
    async load() {
      const d = await getJSON('https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather/MapServer/' + WP_LAYER[kt] + '/query?' + new URLSearchParams({ where: '1=1', outFields: 'percentage,idp_filedate', outSR: '4326', geometryPrecision: '3', f: 'geojson' }), 40000);
      const fs = (d.features || []).filter(f => f.geometry && f.properties).map(f => { const pct = parseFloat(String(f.properties.percentage).replace(/[^0-9.]/g, '')) || 0; return { type: 'Feature', geometry: f.geometry, properties: { pct, label: String(f.properties.percentage || pct + '%') } }; }).sort((a, b) => a.properties.pct - b.properties.pct);
      const t = (d.features || []).reduce((m, f) => Math.max(m, (f.properties && f.properties.idp_filedate) || 0), 0);
      return { data: FC(fs), dataTime: t || Date.now(), note: fs.length ? '' : 'No active tropical cyclones' };
    } }));
  D.WIND_PROB_SCALE = [[5, '#2f8ad3'], [10, '#3fb6d6'], [20, '#4fd18b'], [30, '#9ee04a'], [40, '#e8e83a'], [50, '#f2b230'], [60, '#f07c28'], [70, '#e64427'], [80, '#c41f3a'], [90, '#9b1b8f']];

  /* ---------- storm reports, lightning, observations ---------- */
  feed('lsr', { label: 'Storm reports', attribution: 'NWS Local Storm Reports via Iowa Environmental Mesonet', refreshMs: 5 * MIN, staleMs: 30 * MIN,
    async load() {
      const d = await getJSON('https://mesonet.agron.iastate.edu/geojson/lsr.php?hours=24', 30000);
      const typ = t => /TORNADO|FUNNEL/i.test(t) ? 'tornado' : /HAIL/i.test(t) ? 'hail' : /WIND|TSTM WND|GUST/i.test(t) ? 'wind' : /FLOOD|RAIN/i.test(t) ? 'flood' : /SNOW|ICE|SLEET|BLIZZARD/i.test(t) ? 'winter' : 'other';
      const col = { tornado: '#FF2D2D', hail: '#3FD47A', wind: '#4C9BFF', flood: '#2BB5A0', winter: '#C9B6FF', other: '#C8CDD6' };
      return { data: FC((d.features || []).filter(f => f.geometry).map(f => { const p = f.properties || {}, t = typ(p.typetext || p.type || ''); return { type: 'Feature', geometry: f.geometry, properties: { kind: t, color: col[t], text: p.typetext, mag: p.magnitude, unit: p.unit, valid: p.valid, city: p.city, county: p.county, st: p.st || p.state, remark: p.remark, source: p.source, wfo: p.wfo } }; })) };
    } });
  feed('lightning', { label: 'Lightning', attribution: 'NOAA GOES GLM (Sentinel lightning builder)', refreshMs: MIN, staleMs: 6 * MIN,
    get unconfigured() { return !(NS.config && NS.config.lightningUrl); },
    async load() {
      const r = await get(NS.config.lightningUrl.replace(/\/+$/, '') + '/v1/latest.json.gz', 15000);
      const bytes = new Uint8Array(await r.arrayBuffer());
      const text = bytes[0] === 0x1f && bytes[1] === 0x8b ? await new Response(new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(bytes);
      const b = JSON.parse(text); if (b.schemaVersion !== 1) throw new Error('Lightning data is in an unexpected format');
      const { lon = [], lat = [], t = [] } = b.flashes || {}, feats = new Array(t.length);
      for (let i = 0; i < t.length; i++) feats[i] = { type: 'Feature', geometry: { type: 'Point', coordinates: [lon[i] / 100, lat[i] / 100] }, properties: { t: (b.base + t[i]) * 1000 } };
      return { data: FC(feats), dataTime: b.generatedAt ? Date.parse(b.generatedAt) : Date.now() };
    } });
  feed('obs', { label: 'Observations (METAR)', attribution: 'Aviation Weather Center METARs', refreshMs: 10 * MIN, staleMs: 40 * MIN,
    async load() {
      const q = 'api/data/metar?bbox=17,-170,72,-60&format=geojson&hours=1';
      let d = null, err = null;
      for (const u of ['/proxy/awc/' + q, 'https://aviationweather.gov/' + q]) { try { d = await getJSON(u, 30000); break; } catch (e) { err = err || e; } }
      if (!d) throw new Error('Observations need the site\'s /proxy/awc rewrite (deployed on Netlify): ' + (err ? err.message : ''));
      const seen = new Set(), feats = [];
      (d.features || []).forEach(f => { const p = f.properties || {}; if (!f.geometry || seen.has(p.id) || p.temp == null) return; seen.add(p.id);
        const tf = Math.round(p.temp * 9 / 5 + 32), kt = p.wspd != null ? Math.round(p.wspd) : null;
        const wd = typeof p.wdir === 'number' ? p.wdir : null, df = p.dewp != null ? Math.round(p.dewp * 9 / 5 + 32) : null;
        feats.push({ type: 'Feature', geometry: f.geometry, properties: { id: p.id, tf, df: df == null ? '' : String(df), wdir: wd == null ? 0 : wd, barb: kt == null ? '' : 'lm-barb-' + (kt < 3 ? 0 : Math.round(kt / 5) * 5) + (wd == null && kt >= 3 ? '-vrb' : ''), label: tf + '°' + (kt != null ? ' ' + (kt === 0 ? 'calm' : kt + (p.wgst ? 'G' + Math.round(p.wgst) : '') + 'kt') : ''), t: Date.parse(p.obsTime) } }); });
      return { data: FC(feats), dataTime: Date.now() };
    } });

  /* ---------- satellite ---------- */
  D.SAT = {
    ir: { iem: 'conus_ch13', json: 'conus/channel13/GOES-19_C13.json', label: 'GOES-East Clean IR (Band 13)' },
    vis: { iem: 'conus_ch02', json: 'conus/channel02/GOES-19_C02.json', label: 'GOES-East Visible (Band 2)' },
    wv: { iem: 'conus_ch09', json: 'conus/channel09/GOES-19_C09.json', label: 'GOES-East Water Vapor (Band 9)' },
    geocolor: { gibs: 'GOES-East_ABI_GeoColor', level: 7, label: 'GOES-East GeoColor (NASA GIBS)' },
    airmass: { gibs: 'GOES-East_ABI_Air_Mass', level: 6, label: 'GOES-East Air Mass RGB (NASA GIBS)' },
    dust: { gibs: 'GOES-East_ABI_Dust', level: 7, label: 'GOES-East Dust RGB (NASA GIBS)' },
    firetemp: { gibs: 'GOES-East_ABI_FireTemp', level: 7, label: 'GOES-East Fire Temperature RGB (NASA GIBS)' },
    geocolorW: { gibs: 'GOES-West_ABI_GeoColor', level: 7, label: 'GOES-West GeoColor (NASA GIBS)' },
    irW: { gibs: 'GOES-West_ABI_Band13_Clean_Infrared', level: 6, label: 'GOES-West Clean IR (NASA GIBS)' },
    visW: { gibs: 'GOES-West_ABI_Band2_Red_Visible_1km', level: 7, label: 'GOES-West Visible (NASA GIBS)' },
    airmassW: { gibs: 'GOES-West_ABI_Air_Mass', level: 6, label: 'GOES-West Air Mass RGB (NASA GIBS)' }
  };
  const satFeeds = {};
  D.satFeed = function (product) {
    if (satFeeds[product]) return satFeeds[product];
    const s = D.SAT[product];
    return (satFeeds[product] = new Feed({ id: 'sat:' + product, label: s.label, refreshMs: 5 * MIN, staleMs: 30 * MIN,
      async load() {
        if (s.gibs) return { data: { tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/' + s.gibs + '/default/default/GoogleMapsCompatible_Level' + s.level + '/{z}/{y}/{x}.png', maxzoom: s.level, attribution: 'NOAA GOES ABI via NASA GIBS' }, dataTime: Date.now(), note: 'latest 10-minute GIBS mosaic' };
        const j = await getJSON('https://mesonet.agron.iastate.edu/data/gis/images/GOES/' + s.json, 15000), valid = j && j.meta && Date.parse(j.meta.valid);
        if (!Number.isFinite(valid)) throw new Error('Satellite scan time unavailable');
        return { data: { tiles: 'https://mesonet.agron.iastate.edu/cgi-bin/wms/goes_east.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=' + s.iem + '&FORMAT=image/png&TRANSPARENT=true&SRS=EPSG:3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}&_v=' + valid, maxzoom: 9, attribution: 'NOAA GOES ABI via Iowa Environmental Mesonet' }, dataTime: valid };
      } }));
  };

  /* ---------- geocoding (Mapbox, same public token as the map) ---------- */
  D.search = async function (q) {
    const ll = /^\s*(-?\d+(\.\d+)?)\s*[, ]\s*(-?\d+(\.\d+)?)\s*$/.exec(q);
    if (ll) { const a = +ll[1], b = +ll[3]; const [lat, lng] = Math.abs(a) <= 90 && Math.abs(b) > 90 ? [a, b] : Math.abs(b) <= 90 && Math.abs(a) > 90 ? [b, a] : [a, b];
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [{ name: lat.toFixed(4) + ', ' + lng.toFixed(4), center: [lng, lat], bbox: null, type: 'coordinates' }]; }
    if (!NS.config.token) throw new Error('No Mapbox token configured.');
    return NS.geocode(q, NS.config.token, { country: 'us,ca,mx,pr' });
  };

  D.ATTRIBUTION_BASE = 'Basemap © Mapbox © OpenStreetMap';
  NS.LiveMap = Object.assign(NS.LiveMap || {}, { Data: D });
})();
