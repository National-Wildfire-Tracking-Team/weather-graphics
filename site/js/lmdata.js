/* Live Map data feeds (Phase 4). Every operational layer comes from a real provider; nothing is simulated.
   A feed is shared by every map on the page (Studio preview + on-air monitor, Deck previews), refreshes only while
   something uses it, keeps its LAST GOOD data when a refresh fails (labelled stale, never replaced with sample data),
   retries with back-off, and reports its own data time so overlays can show freshness.
   Sources (reused from Graphics Studio and Project Sentinel wherever they exist):
     radar mosaic    NOAA MRMS frames from Sentinel's MRMS builder (CDN, config mrmsFrames)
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

  /* ---------- radar mosaic: MRMS (Sentinel's builder; manifest + 8-bit frames coloured on the GPU) ---------- */
  D.mrmsBase = () => {
    const c = NS.config || {};
    if (c.mrmsFrames === 'off') return null;
    if (typeof c.mrmsFrames === 'string') return c.mrmsFrames.replace(/\/+$/, '');
    return c.modelFrames ? c.modelFrames.replace(/\/weather-models\/?$/, '/mrms') : null;
  };
  feed('mrms', { label: 'MRMS radar mosaic', attribution: 'Radar: NOAA MRMS (AWS Open Data)', refreshMs: MIN, staleMs: 12 * MIN,
    get unconfigured() { return !D.mrmsBase(); },
    async load() {
      const m = await getJSON(D.mrmsBase() + '/v1/manifest.json', 15000);
      if (!m || m.schemaVersion !== 1 || m.kind !== 'mrms-manifest' || !m.products || !m.image) throw new Error('Unexpected MRMS manifest');
      return { data: m, dataTime: Date.parse(m.generatedAt) };
    } });
  D.mrmsFrameUrl = (m, productId, frameId, res) => { const p = m.products[productId]; return D.mrmsBase() + '/v1/' + productId + '/' + p.encodingId + '/' + (m.image.levels[res] ? res : 'lo') + '/' + frameId + '.png'; };
  /* Palette → Mapbox raster-color expression over the 8-bit value (byte 0 = no coverage). Same encoding as Sentinel. */
  D.mrmsRasterColor = function (p) {
    const e = p.encoding, lo = e.lo, hi = e.hi, toByte = v => e.min + (v - lo) / (hi - lo) * (e.max - e.min);
    const stops = ['interpolate', ['linear'], ['raster-value'], 0, 'rgba(0,0,0,0)', Math.max(0.5, e.min - 0.5), 'rgba(0,0,0,0)'];
    let last = Math.max(0.5, e.min - 0.5);   /* byte values 0-255 (raster-color-range [0, 255]) */
    (p.palette || []).forEach(([v, hex, a]) => { const b = +Math.max(e.min, Math.min(e.max, toByte(v))).toFixed(3); if (b <= last + 0.001) return; last = b; const n = parseInt(hex.slice(1), 16); stops.push(b, `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`); });
    return stops;
  };

  /* Hourly MRMS accumulations (3 h, 24 h, 72 h) listed straight from NOAA's AWS bucket (js/mrms.js decodes them). */
  const qpeFeeds = {};
  D.qpeFeed = id => qpeFeeds[id] || (qpeFeeds[id] = new Feed({ id: 'qpe:' + id, label: (NS.MRMS.PRODUCTS[id] || {}).label || id, attribution: NS.MRMS.ATTRIBUTION, refreshMs: 5 * MIN, staleMs: 150 * MIN,
    async load() { const fr = await NS.MRMS.listFrames(id, 30); return { data: fr, dataTime: fr[fr.length - 1].time }; } }));

  /* ---------- NEXRAD stations + per-site scan lists ---------- */
  feed('stations', { label: 'NEXRAD stations', refreshMs: 10 * MIN, staleMs: 0, async load() { return { data: await NS.Nexrad.loadStations(true) }; } });
  const siteFeeds = new Map();
  D.siteFeed = function (siteId, kind) {
    const k = siteId + '|' + kind; if (siteFeeds.has(k)) return siteFeeds.get(k);
    const f = new Feed({ id: 'site:' + k, label: siteId + ' ' + kind, refreshMs: MIN, staleMs: 20 * MIN,
      async load() {
        const st = (await feeds.stations.data) || await NS.Nexrad.loadStations();
        const site = st.find(s => s.id === siteId); if (!site) throw new Error('Unknown radar station ' + siteId);
        if (!NS.Nexrad.siteProduct(site, kind)) throw new Error(siteId + ' is a ' + site.type.toUpperCase() + ' and does not measure ' + kind);
        const scans = await NS.Nexrad.listScans(site, kind, Date.now() - 2 * 3600000);
        if (!scans.length) throw new Error('No ' + kind + ' scans from ' + siteId + ' in the last 2 hours' + (site.down ? ' (NWS reports the radar down)' : ''));
        return { data: { site, scans }, dataTime: scans[scans.length - 1].time };
      } });
    siteFeeds.set(k, f); return f;
  };
  /* Decoded scan images, shared and bounded (object URLs are revoked when evicted). */
  const scanCache = new Map(), SCAN_MAX = 48;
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
     providers.js). If a nationwide "all alerts" selection needs too many zones, only polygon alerts are drawn and the
     note says so. */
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
          const fc = await NS.NWS.build(zoned, { scheme: 'official' });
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
    geocolor: { gibs: 'GOES-East_ABI_GeoColor', level: 7, label: 'GOES-East GeoColor (NASA GIBS)' }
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
