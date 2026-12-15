/* Map runtime shared by the interactive Map Studio and the high-resolution export renderer.
   Engine: Mapbox GL JS v3.9.0 (already used by the Weather Plate Builder in this repo).
   Map state is plain JSON (see NS.defaultMapState) and is stored separately from the canvas composition. */
(function () {
  NS.config = { token: '', style: '', projection: null, brand: null };
  NS.loadConfig = async function () {
    try {
      const r = await fetch(NS.configUrl || 'config.json', { cache: 'no-store' });   // pages at deep paths (Producer Deck, OBS outputs) set NS.configUrl = '/config.json'
      if (r.ok) { const c = await r.json(); ['token', 'style'].forEach(k => { if (typeof c[k] === 'string' && !/REPLACE_ME/.test(c[k])) NS.config[k] = c[k]; }); NS.config.projection = c.projection || null;
        if (c.supabase && typeof c.supabase === 'object') NS.config.supabase = { url: c.supabase.url, anonKey: c.supabase.anonKey };   // validated in cloud.js
        if (NS.talkIce && c.talkback && Array.isArray(c.talkback.iceServers)) NS.config.talkback = { iceServers: NS.talkIce(c.talkback.iceServers) };   // talkback.js: optional STUN/TURN servers
        // Sentinel (embedded live map panel in Live Broadcast Control): https origin, local http for development, or "off".
        // Live Map: Sentinel's MRMS radar-mosaic frames (CDN base, or "off") and GOES GLM lightning file (public bucket base).
        if (typeof c.mrmsFrames === 'string' && (c.mrmsFrames === 'off' || /^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(c.mrmsFrames))) NS.config.mrmsFrames = c.mrmsFrames;
        if (typeof c.lightningUrl === 'string' && /^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(c.lightningUrl)) NS.config.lightningUrl = c.lightningUrl;
        if (c.modelCache === false) NS.config.modelCache = false;   // Supabase model-render cache off
        if (typeof c.modelFrames === 'string' && /^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(c.modelFrames)) NS.config.modelFrames = c.modelFrames;   // AWS model frames (Sentinel's weather-models CDN)
        if (typeof c.sentinelUrl === 'string' && (c.sentinelUrl === 'off' || /^https:\/\/[\w.-]+(:\d+)?\/?$|^http:\/\/([\w-]+\.)?(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(c.sentinelUrl))) NS.config.sentinelUrl = c.sentinelUrl;
        // Optional shared brand defaults (orgName, tagline, attribution, colors, fonts) so every broadcaster's browser starts with the same branding.
        if (c.brand && typeof c.brand === 'object') { const b = {}; ['orgName', 'tagline', 'attribution'].forEach(k => { if (typeof c.brand[k] === 'string') b[k] = c.brand[k]; }); if (Array.isArray(c.brand.colors)) b.colors = c.brand.colors.filter(x => x && typeof x.name === 'string' && /^#[0-9a-f]{6}$/i.test(x.hex)); if (c.brand.fonts && typeof c.brand.fonts === 'object') b.fonts = c.brand.fonts; NS.config.brand = b; } }
    } catch (e) { /* offline or file:// */ }
    try { const s = await NS.Store.get('settings', 'map'); if (s) { if (s.token && !NS.config.token) NS.config.token = s.token; if (s.style && !NS.config.style) NS.config.style = s.style; } } catch (e) {}
  };

  NS.prepareFonts = async function (extra) {
    const fams = new Set(['Barlow Condensed', 'Barlow', 'Oswald', 'Merriweather', 'Roboto Mono'].concat(extra || [])); const jobs = [];
    fams.forEach(f => [400, 500, 600, 700, 800].forEach(w => jobs.push(document.fonts.load(w + ' 24px "' + f + '"').catch(() => {}))));
    await Promise.all(jobs); if (fabric.util.clearFabricFontCache) fabric.util.clearFabricFontCache();
  };
  NS.STYLES = {
    broadcast: { name: 'Broadcast dark (Studio style)', get url() { return NS.config.style; }, projection: 'albers', note: 'Custom Mapbox Studio style from config.json.' },
    dark: { name: 'Dark', url: 'mapbox://styles/mapbox/dark-v11' },
    light: { name: 'Light', url: 'mapbox://styles/mapbox/light-v11' },
    streets: { name: 'Streets', url: 'mapbox://styles/mapbox/streets-v12' },
    satellite: { name: 'Satellite imagery', url: 'mapbox://styles/mapbox/satellite-v9' },
    'satellite-labels': { name: 'Satellite with labels', url: 'mapbox://styles/mapbox/satellite-streets-v12' },
    outdoors: { name: 'Terrain (Outdoors)', url: 'mapbox://styles/mapbox/outdoors-v12', note: 'Hillshade and contour lines; 3D terrain optional.' },
    minimal: { name: 'Minimal / muted', url: 'mapbox://styles/mapbox/light-v11', hide: /(road|bridge|tunnel|poi|transit|label)/, note: 'Light basemap with roads and labels hidden by default.' },
    regional: { name: 'Regional slate (county detail)', get url() { return REGIONAL; }, note: 'Slate-blue land, navy state lines, white spaced-caps city labels: built for zoomed-in alert and model maps with the county-boundary layer drawn on top of the fills.' },
    custom: { name: 'Custom style URL', get url() { return ''; } }
  };
  /* Regional basemap (slate-blue land, navy state borders, white spaced-caps city labels), from Mapbox Streets v8 with the same token.
     Layer IDs follow the repo contract (water, admin-1-boundary, state-label, city-label, city-dot) so toggles and overlay placement work. */
  const REGIONAL = {
    version: 8, name: 'Regional slate', glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
    sources: { composite: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#4B5668' } },
      { id: 'water', type: 'fill', source: 'composite', 'source-layer': 'water', paint: { 'fill-color': '#1F2836' } },
      { id: 'waterway-river', type: 'line', source: 'composite', 'source-layer': 'waterway', minzoom: 7, filter: ['==', ['get', 'class'], 'river'],
        paint: { 'line-color': '#1F2836', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 9, 2.5] } },
      { id: 'admin-1-boundary', type: 'line', source: 'composite', 'source-layer': 'admin', filter: ['all', ['==', ['get', 'admin_level'], 1], ['==', ['get', 'maritime'], 'false'], ['match', ['get', 'worldview'], ['all', 'US'], true, false]],
        layout: { 'line-join': 'round' }, paint: { 'line-color': '#0C1119', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.4, 7, 3, 10, 4] } },
      { id: 'admin-0-boundary', type: 'line', source: 'composite', 'source-layer': 'admin', filter: ['all', ['==', ['get', 'admin_level'], 0], ['==', ['get', 'maritime'], 'false'], ['match', ['get', 'worldview'], ['all', 'US'], true, false]],
        layout: { 'line-join': 'round' }, paint: { 'line-color': '#0C1119', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.8, 7, 3.4] } },
      { id: 'state-label', type: 'symbol', source: 'composite', 'source-layer': 'place_label', maxzoom: 6, filter: ['==', ['get', 'class'], 'state'],
        layout: { 'text-field': ['upcase', ['get', 'name_en']], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-size': 15, 'text-letter-spacing': 0.15 },
        paint: { 'text-color': '#AEB8C6', 'text-halo-color': 'rgba(12,17,25,0.85)', 'text-halo-width': 1.5 } },
      { id: 'city-label', type: 'symbol', source: 'composite', 'source-layer': 'place_label',
        filter: ['all', ['==', ['get', 'class'], 'settlement'], ['==', ['get', 'iso_3166_1'], 'US'], ['<=', ['get', 'symbolrank'], ['step', ['zoom'], 6, 5, 7, 6, 8, 7, 10, 8, 12]]],
        layout: { 'text-field': ['upcase', ['get', 'name_en']], 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 12, 6, 16, 9, 19], 'text-letter-spacing': 0.08, 'text-padding': 28, 'symbol-sort-key': ['get', 'symbolrank'] },
        paint: { 'text-color': '#FFFFFF', 'text-halo-color': 'rgba(12,17,25,0.95)', 'text-halo-width': 1.8 } }
    ]
  };

  // Basemap layer groups: toggles match style layer IDs by pattern, so they work with any Mapbox-style basemap.
  NS.STYLE_TOGGLES = [
    { id: 'roads', name: 'Roads and highways', re: /(^|-)(road|bridge|tunnel|motorway|trunk|street)/ },
    { id: 'labels', name: 'Cities and geographic labels', re: /(label|city-dot)/ },
    { id: 'admin1', name: 'State boundaries', re: /admin-1/ },
    { id: 'water', name: 'Rivers and lakes', re: /water/ },
    { id: 'terrain', name: 'Terrain shading and contours', re: /(hillshade|contour)/ },
    { id: 'countyStyle', name: 'County lines (Studio style only)', re: /^county-lines$/ }
  ];

  NS.defaultMapState = function (viewName) {
    const v = NS.VIEWS[viewName || 'Southeast'] || NS.VIEWS.Southeast;
    return {
      v: 1, style: NS.config.style ? 'broadcast' : 'dark', customStyle: '', projection: NS.config.style ? 'albers' : 'mercator',
      center: [(v[0][0] + v[1][0]) / 2, (v[0][1] + v[1][1]) / 2], zoom: 5, bearing: 0, pitch: 0, extent: v, size: null,
      fit: { extent: v, padding: 0 },   // until the user frames the map themselves: fit this extent to the frame
      basemap: true, terrain3d: false, showAttribution: true,
      toggles: {}, layers: {}, layerOrder: [], layerData: {},
      features: { type: 'FeatureCollection', features: [] }
    };
  };
  NS.VIEWS = {
    'Southeast': [[-92.5, 24.5], [-76.5, 37.8]], 'Gulf Coast': [[-98, 24], [-80, 33.5]], 'Midwest': [[-98, 36], [-80, 49]],
    'Plains': [[-107, 28], [-90, 49]], 'Northeast': [[-83, 38], [-66, 47.8]], 'West': [[-125.5, 31], [-102, 49.2]],
    'Lower 48': [[-126, 23.5], [-65, 50]], 'Alaska': [[-170, 51], [-129, 72]], 'Hawaii': [[-161, 18.5], [-154.5, 22.5]],
    'Atlantic basin': [[-100, 5], [-10, 50]], 'Gulf of Mexico': [[-98.5, 17.5], [-80, 31]]
  };

  const emptyFC = () => ({ type: 'FeatureCollection', features: [] });
  const FONT = ['DIN Pro Medium', 'Arial Unicode MS Regular'];

  /* ---- geometry helpers ---- */
  const R = 6371;
  NS.geo = {
    circlePolygon(center, km, n) {
      n = n || 72; const [lng, lat] = center, d = km / R, la = lat * Math.PI / 180, lo = lng * Math.PI / 180, ring = [];
      for (let i = 0; i <= n; i++) {
        const b = 2 * Math.PI * i / n;
        const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
        const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
        ring.push([lo2 * 180 / Math.PI, la2 * 180 / Math.PI]);
      }
      return { type: 'Polygon', coordinates: [ring] };
    },
    distKm(a, b) {
      const p = Math.PI / 180, dLa = (b[1] - a[1]) * p, dLo = (b[0] - a[0]) * p;
      const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * p) * Math.cos(b[1] * p) * Math.sin(dLo / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(h));
    }
  };

  /* Derived (non-editable) render features: arrowheads, track dots, circle outlines. Source of truth stays state.features. */
  function derive(map, fc) {
    const out = [];
    (fc.features || []).forEach(f => {
      out.push(f);
      const p = f.properties || {};
      if (f.geometry && f.geometry.type === 'LineString' && f.geometry.coordinates.length > 1) {
        const cs = f.geometry.coordinates;
        if (p.kind === 'arrow' && map) {
          const a = map.project(cs[cs.length - 2]), b = map.project(cs[cs.length - 1]);
          const ang = Math.atan2(b.y - a.y, b.x - a.x), s = Math.max(8, (p.strokeWidth || 4) * 3.2);
          const pt = (len, off) => map.unproject([b.x + Math.cos(ang) * len - Math.sin(ang) * off, b.y + Math.sin(ang) * len + Math.cos(ang) * off]).toArray();
          const ring = [pt(s * 0.4, 0), pt(-s, s * 0.7), pt(-s, -s * 0.7), pt(s * 0.4, 0)];
          out.push({ type: 'Feature', properties: { kind: 'arrowhead', parentId: p.id, fill: p.stroke, fillOpacity: 1 }, geometry: { type: 'Polygon', coordinates: [ring] } });
        }
        if (p.kind === 'track') {
          const labels = (p.pointLabels || '').split('\n');
          cs.forEach((c, i) => out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c },
            properties: { kind: 'trackdot', parentId: p.id, fill: p.stroke, size: p.size || 6, label: labels[i] || '', labelColor: p.labelColor || '#E8EDF3', labelSize: p.labelSize || 14 } }));
        }
      }
    });
    return { type: 'FeatureCollection', features: out };
  }

  class MapScene {
    constructor(container, opts) {
      this.el = container; this.opts = opts || {}; this.map = null; this.state = null; this.token = NS.config.token;
      this.destroyed = false; this.onFeaturesNeedRefresh = null;
    }
    async init(state) {
      if (!this.token) throw new Error('No Mapbox token configured. Add one in Brand Settings → Map settings.');
      this.state = state;
      mapboxgl.accessToken = this.token;
      const url = this.styleUrl(state);
      if (!url) throw new Error('The selected map style has no URL. Choose another style or set a custom style URL.');
      const o = {
        container: this.el, style: url, center: state.center, zoom: state.zoom, bearing: state.bearing || 0, pitch: state.pitch || 0,
        projection: state.projection || 'mercator', preserveDrawingBuffer: true, attributionControl: false, fadeDuration: 0, antialias: true,
        interactive: this.opts.interactive !== false, optimizeForTerrain: true
      };
      await NS.ensureStatic(state);
      this.map = new mapboxgl.Map(o);
      this.map.on('error', e => { this.lastError = (e && e.error && e.error.message) || String(e); if (this.opts.onError) this.opts.onError(this.lastError); });
      await new Promise((res, rej) => { this.map.once('load', res); this.map.once('error', e => { if (!this.map.loaded()) rej(new Error('Map failed to load: ' + ((e.error && e.error.message) || 'unknown'))); }); });
      this.map.on('style.load', () => this.installAll());
      if (this.opts.interactive !== false) this.map.on('moveend', () => this._cvCheck());
      if (state.fit && state.fit.extent) this.map.fitBounds(state.fit.extent, { padding: state.fit.padding || 0, duration: 0 });
      await this.installAll();
      this.map.on('zoom', () => this.refreshFeatures()); this.map.on('rotate', () => this.refreshFeatures());
      return this;
    }
    styleUrl(s) {
      if (s.style === 'custom') return s.customStyle;
      const d = NS.STYLES[s.style]; return d && d.url;
    }
    async setStyle(state) {
      const changed = this.styleUrl(state) !== this.styleUrl(this.state) || state.style !== this.state.style;
      this.state = state;
      if (changed) {
        await new Promise(res => { this.map.once('style.load', res); this.map.setStyle(this.styleUrl(state)); }); this._lbl = null;   // new style: its own label colors
        await this.installAll();
      } else await this.installAll();
    }
    /* Idempotent: (re)adds our sources/layers and applies toggles; safe after any style swap. */
    async installAll() {
      const m = this.map, s = this.state; if (!m || this.destroyed || !m.isStyleLoaded && !m.getStyle()) return;
      try { m.setProjection(s.projection || 'mercator'); } catch (e) {}
      this.applyToggles();
      this.installOverlays();
      this.installFocus();
      this.installFeatureLayers();
      this.refreshFeatures();
      this.applyTerrain();
      if (this.onInstall) this.onInstall();
    }
    applyToggles() {
      const m = this.map, s = this.state, st = NS.STYLES[s.style] || {}, layers = (m.getStyle() || {}).layers || [];
      const setVis = (id, on) => { try { m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); } catch (e) {} };
      layers.forEach(l => { if (/^ns-/.test(l.id)) return; if (s.basemap === false) { setVis(l.id, false); return; } setVis(l.id, true); });
      if (s.basemap === false) return;
      NS.STYLE_TOGGLES.forEach(t => {
        const def = t.id in (s.toggles || {}) ? s.toggles[t.id] : !(st.hide && st.hide.test(t.id));
        // Minimal style hides roads/labels by default; other styles default to on.
        const on = (t.id in (s.toggles || {})) ? s.toggles[t.id] : !(st.hide && (st.hide.test(t.id) || (t.id === 'labels' && st.hide.test('label'))));
        layers.forEach(l => { if (!/^ns-/.test(l.id) && t.re.test(l.id)) setVis(l.id, on); });
      });
    }
    applyTerrain() {
      const m = this.map, s = this.state;
      try {
        if (s.terrain3d && (s.projection || 'mercator') !== 'albers') {
          if (!m.getSource('ns-dem')) m.addSource('ns-dem', { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 });
          m.setTerrain({ source: 'ns-dem', exaggeration: 1.3 });
        } else if (m.getTerrain()) m.setTerrain(null);
      } catch (e) { this.lastError = 'Terrain: ' + e.message; }
    }
    firstLabelLayer() {
      const ls = (this.map.getStyle() || {}).layers || [];
      const a = ls.find(l => l.id === 'admin-1-boundary'); if (a) return a.id;
      const sym = ls.find(l => l.type === 'symbol' && !/^ns-/.test(l.id)); return sym ? sym.id : undefined;
    }
    /* onlyId: just that layer changed (a model frame swap during Play / scrubbing): leave every other layer alone, and re-order only
       when that layer added new map layers. */
    installOverlays(onlyId) {
      const m = this.map, s = this.state, water = s.clipWater && m.getLayer('water') ? 'water' : null, before = water || this.firstLabelLayer();   // "Hide data over water": data layers sit under the basemap's water, so oceans and lakes stay clean
      const order = (s.layerOrder || []).filter(id => s.layers[id] && s.layers[id].on);
      NS.Providers.forEach(p => {
        if (p.mode === 'none' || onlyId && p.id !== onlyId) return;
        const cfg = s.layers[p.id], on = !!(cfg && cfg.on), op = cfg && cfg.opacity != null ? cfg.opacity : 0.85, sid = 'ns-ov-' + p.id;
        const ids = [sid + '-fill', sid + '-case', sid + '-line', sid + '-pts', sid + '-lbl', sid + '-raster'];
        if (!on) { ids.forEach(i => { if (m.getLayer(i)) m.removeLayer(i); }); if (m.getSource(sid)) m.removeSource(sid);
          if (p.mode === 'image') { this.dropImages(sid); if (this._imgKey) delete this._imgKey[p.id]; }
          this.installSmooth(p, sid, null); return; }
        if (p.mode === 'raster') {
          if (!m.getSource(sid)) m.addSource(sid, { type: 'raster', tiles: p.tiles, tileSize: p.tileSize || 256, maxzoom: p.maxzoom || 18, attribution: '' });
          if (!m.getLayer(sid + '-raster')) m.addLayer({ id: sid + '-raster', type: 'raster', source: sid, paint: { 'raster-opacity': op, 'raster-fade-duration': 0 } }, before);
          else m.setPaintProperty(sid + '-raster', 'raster-opacity', op);
          return;
        }
        if (p.mode === 'image') {   // model fields: georeferenced image patches per snapshot (js/models.js)
          const d0 = s.layerData[p.id] && s.layerData[p.id].data;
          if (d0 && d0.frame && d0.raster && this.opts.interactive !== false) { this.showFrame(p, sid, d0, op, before); return; }   // AWS frame in an interactive map: instant swap
          if (this._cv && this._cv[sid]) this.dropCanvas(sid);
          const d = d0, tiles = d && d.tiles || [], key = tiles.length + '|' + (tiles[0] ? tiles[0].image.length + tiles[0].image.slice(-40) : '');
          this._imgKey = this._imgKey || {}; this._imgGen = this._imgGen || {}; this._imgShown = this._imgShown || {};
          if (!tiles.length) { this.dropImages(sid); this._imgKey[p.id] = key; this._imgShown[p.id] = null; return; }
          if (this._imgKey[p.id] === key && m.getLayer(sid + '-img-g' + this._imgGen[p.id] + '-0')) {   // same snapshot already on the map (or loading): opacity only
            const g = this._imgShown[p.id]; if (g === this._imgGen[p.id]) tiles.forEach((t, k) => { const l = sid + '-img-g' + g + '-' + k; if (m.getLayer(l)) m.setPaintProperty(l, 'raster-opacity', Math.min(1, op / 0.85)); });
            return;
          }
          if (this._imgShown[p.id] != null && !m.getLayer(sid + '-img-g' + this._imgShown[p.id] + '-0')) this._imgShown[p.id] = null;   // style was replaced: nothing on screen
          /* New snapshot (another hour, run or a refresh). Smooth swap: the hour on screen stays while the new patches load
             hidden; when every patch has loaded they fade in together and the old ones are removed. Off-screen export renders
             (non-interactive) add them directly, since the export waits for the map to finish loading anyway. */
          this._imgKey[p.id] = key;
          const g = (this._imgGen[p.id] || 0) + 1, prev = this._imgShown[p.id], smooth = this.opts.interactive !== false;
          this._imgGen[p.id] = g;
          this.dropImages(sid, x => prev == null ? x != null && x < g : x > prev);   // a newer hour replaces hours still loading; the one on screen (and any still fading out under it) stays until the new one has faded in
          const ids = tiles.map((t, k) => { const id = sid + '-g' + g + '-' + k; m.addSource(id, { type: 'image', url: t.image, coordinates: t.coordinates });
            m.addLayer({ id: sid + '-img-g' + g + '-' + k, type: 'raster', source: id, paint: Object.assign({ 'raster-opacity': smooth ? 0 : Math.min(1, op / 0.85), 'raster-opacity-transition': { duration: smooth ? 220 : 0, delay: 0 }, 'raster-fade-duration': 0, 'raster-resampling': 'linear' },
              d.raster ? { 'raster-color': d.raster, 'raster-color-mix': [255, 0, 0, 0], 'raster-color-range': [0, 255] } : {}) }, before); return id; });   // AWS frames: 8-bit values coloured here with our scale
          this._needOrder = true; (this._patch = this._patch || {})[sid] = true;
          if (!smooth) { this.dropImages(sid, x => x !== g); this._imgShown[p.id] = g; return; }
          const show = () => {
            if (this._imgGen[p.id] !== g || !this.map) return;   // superseded while loading
            const o = this.state.layers[p.id] && this.state.layers[p.id].opacity != null ? this.state.layers[p.id].opacity : 0.85;
            /* Crossfade over D ms: the new hour fades in on top; the old one fades out over the second half, so opaque fields
               never dip and echoes in transparent fields (radar) dissolve instead of vanishing. Play sets fadeMs from its speed. */
            const D = this.fadeMs === 0 ? 0 : Math.max(150, this.fadeMs || 220), old = ((m.getStyle() || {}).layers || []).filter(l => l.id.startsWith(sid + '-img-') && !l.id.includes('-img-g' + g + '-'));
            tiles.forEach((t, k) => { const l = sid + '-img-g' + g + '-' + k; if (m.getLayer(l)) { m.setPaintProperty(l, 'raster-opacity-transition', { duration: D, delay: 0 }); m.setPaintProperty(l, 'raster-opacity', Math.min(1, o / 0.85)); } });
            old.forEach(l => { m.setPaintProperty(l.id, 'raster-opacity-transition', { duration: D / 2, delay: D / 2 }); m.setPaintProperty(l.id, 'raster-opacity', 0); });
            this._imgShown[p.id] = g;
            if (!D) this.dropImages(sid, x => x != null && x < g); else setTimeout(() => { if (this.map) this.dropImages(sid, x => x != null && x < g); }, D + 60);   // only older hours: never the next one still loading; instant swap (fadeMs 0, scrubbing): at once
          };
          // Image sources give no reliable "loaded" event, so check every 60 ms (16 ms when swapping instantly; at most 10 s, then show whatever has loaded).
          const t0 = Date.now(), iv = setInterval(() => {
            if (this._imgGen[p.id] !== g || !this.map) { clearInterval(iv); return; }
            if (ids.some(id => !m.getSource(id))) { clearInterval(iv); return; }   // removed meanwhile: never show an empty hour
            if (ids.every(id => m.isSourceLoaded(id)) || Date.now() - t0 > 10000) { clearInterval(iv); show(); }
          }, this.fadeMs === 0 ? 16 : 60);
          return;
        }
        const snap = s.layerData[p.id]; const data = p.mode === 'geojson-static' ? (NS.staticCache[p.id] || emptyFC()) : (snap && snap.data ? NS.visibleData(s, p) : emptyFC());
        if (!m.getSource(sid)) m.addSource(sid, { type: 'geojson', data }); else m.getSource(sid).setData(data);
        const col0 = (cfg && cfg.color) || (p.style && p.style.color) || '#F2453D', col = p.style && p.style.perFeatureColor ? ['coalesce', ['get', 'color'], col0] : col0;
        const solid = (p.style && p.style.solid) || (cfg && cfg.solid);
        const fillOp = cfg.outline ? 0 : solid ? Math.min(1, op / 0.85) : Math.min(1, ((p.style && p.style.fillOpacity) || 0.35) * op / 0.85);   // solid fills are opaque at the default opacity; outline-only = borders   // solid fills are opaque at the default opacity
        if (p.style && p.style.kind === 'tropical') this.installTropical(sid, op, before);
        else if (p.style && p.style.kind === 'point') {   // point datasets (river gauges): dots in each feature's color with an optional label
          const r = cfg.size || p.style.size || 8, lo = Math.min(1, op / 0.85);
          if (!m.getLayer(sid + '-pts')) m.addLayer({ id: sid + '-pts', type: 'circle', source: sid, paint: {} }, before);
          [['circle-radius', ['coalesce', ['get', 'size'], r]], ['circle-color', col], ['circle-opacity', lo], ['circle-stroke-color', p.style.casing || '#0C1119'], ['circle-stroke-width', Math.max(1.5, r / 4)], ['circle-stroke-opacity', lo]].forEach(([k, v]) => m.setPaintProperty(sid + '-pts', k, v));
          if (!m.getLayer(sid + '-lbl')) m.addLayer({ id: sid + '-lbl', type: 'symbol', source: sid, filter: ['all', ['has', 'label'], ['!=', ['get', 'label'], '']],
            layout: { 'text-field': ['get', 'label'], 'text-font': ['literal', ['DIN Pro Bold', 'Arial Unicode MS Bold']], 'text-size': cfg.labelSize || 19, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-max-width': 14, 'text-allow-overlap': false, 'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'rank'], 0]] },
            paint: { 'text-color': '#FFFFFF', 'text-halo-color': 'rgba(8,12,18,0.92)', 'text-halo-width': 1.8 } }, before);
          m.setLayoutProperty(sid + '-lbl', 'visibility', cfg.labels === false ? 'none' : 'visible');
        } else {
          /* Outline only: risk areas as thick colored lines over a dark edge (the data underneath stays visible), like broadcast
             outlook graphics; outlook layers get 5 px lines, NWS alerts 3 px. Smooth (WPC QPF): the contour bands are painted into an
             image and softly blended (mapscene installSmooth); the vector fill is hidden. */
          const outline = !!cfg.outline && p.style.kind === 'poly', smooth = !!cfg.smooth && p.smoothable && !outline;
          const lw = cfg.lineWidth || p.lineWidth || (outline ? (p.legend || /^(spc|ero|rain|snow|fire|wssi|ice)/.test(p.id) ? 5 : 3) : p.style.kind === 'line' ? 0.5 : solid ? 0.6 : 2);
          const casing = p.style.casing || (outline ? '#0C1119' : null), caseW = outline ? lw + 4 : 4.5;
          const hatch = !!p.style.hatch, hatchOp = Math.min(1, op / 0.85);   // SPC intensity areas: hatched, even when the other risks are outlines
          if (hatch) NS.installHatches(m);
          if (p.style.kind === 'poly' && !m.getLayer(sid + '-fill')) m.addLayer({ id: sid + '-fill', type: 'fill', source: sid, paint: hatch ? { 'fill-pattern': ['coalesce', ['get', 'hatch'], 'spc-hatch-1'], 'fill-opacity': hatchOp } : { 'fill-color': col, 'fill-opacity': fillOp } }, before);
          if (casing && !m.getLayer(sid + '-case')) m.addLayer({ id: sid + '-case', type: 'line', source: sid, layout: { 'line-join': 'round' }, paint: { 'line-color': casing, 'line-width': caseW, 'line-opacity': Math.min(1, op / 0.85) } }, before);   // dark edge so bright fills / outlines stand out on any background
          if (!casing && m.getLayer(sid + '-case')) m.removeLayer(sid + '-case');
          if (m.getLayer(sid + '-case')) { m.setPaintProperty(sid + '-case', 'line-color', casing); m.setPaintProperty(sid + '-case', 'line-width', caseW); }
          if (!m.getLayer(sid + '-line')) m.addLayer({ id: sid + '-line', type: 'line', source: sid, layout: { 'line-join': 'round' }, paint: { 'line-color': col, 'line-width': lw, 'line-opacity': cfg.lineOpacity != null ? cfg.lineOpacity : p.style.opacity != null ? p.style.opacity : op } }, before);
          if (m.getLayer(sid + '-fill')) m.setPaintProperty(sid + '-fill', 'fill-opacity', smooth ? 0 : hatch ? hatchOp : fillOp);
          if (m.getLayer(sid + '-line')) { m.setPaintProperty(sid + '-line', 'line-color', col); m.setPaintProperty(sid + '-line', 'line-width', lw); m.setPaintProperty(sid + '-line', 'line-opacity', smooth ? 0 : cfg.lineOpacity != null ? cfg.lineOpacity : p.style.opacity != null ? p.style.opacity : op); }
          this.installSmooth(p, sid, smooth ? data : null, op, before);
        }
      });
      if (onlyId && !this._needOrder) return;
      this._needOrder = false;
      // layer order: later in layerOrder = higher
      const all = ((m.getStyle() || {}).layers || []).map(l => l.id), bIdx = all.findIndex(l => !/^ns-/.test(l) && /admin|boundar/.test(l)), lIdx = before ? all.indexOf(before) : -1;
      const imgBefore = water || (bIdx >= 0 && (lIdx < 0 || bIdx < lIdx) ? all[bIdx] : before);   // model images under the state/country lines (or the water)
      order.forEach(id => {
        all.filter(l => l.startsWith('ns-ov-' + id + '-sm-')).forEach(l => m.moveLayer(l, before));   // smoothed fill under its own lines
        ['-fill', '-case', '-line', '-raster', '-pts', '-lbl'].forEach(sfx => { const l = 'ns-ov-' + id + sfx; if (m.getLayer(l)) m.moveLayer(l, before); });
        all.filter(l => l.startsWith('ns-ov-' + id + '-img-')).forEach(l => m.moveLayer(l, imgBefore));
      });
      this.labelsOverFields(NS.Providers.some(p => p.mode === 'image' && s.layers[p.id] && s.layers[p.id].on && s.layerData[p.id] && s.layerData[p.id].data && (s.layerData[p.id].data.frame || (s.layerData[p.id].data.tiles || []).length)));
    }
    /* Basemap labels are styled for a plain dark map (grey text, dark halo) and disappear on a bright model field: while a field is
       shown they become white with a dark halo; the style's own colors come back when no field is shown. */
    labelsOverFields(on) {
      const m = this.map, ls = ((m.getStyle() || {}).layers || []).filter(l => l.type === 'symbol' && !/^ns-/.test(l.id));
      if (on && !this._lbl) {
        this._lbl = {}; ls.forEach(l => { this._lbl[l.id] = ['text-color', 'text-halo-color', 'text-halo-width'].map(k => m.getPaintProperty(l.id, k)); try { m.setPaintProperty(l.id, 'text-color', '#FFFFFF'); m.setPaintProperty(l.id, 'text-halo-color', 'rgba(8,12,18,0.9)'); m.setPaintProperty(l.id, 'text-halo-width', 1.6); } catch (e) {} });
      } else if (!on && this._lbl) {
        Object.entries(this._lbl).forEach(([id, v]) => { if (!m.getLayer(id)) return; ['text-color', 'text-halo-color', 'text-halo-width'].forEach((k, i) => { try { m.setPaintProperty(id, k, v[i] === undefined ? null : v[i]); } catch (e) {} }); });
        this._lbl = null;
      }
    }
    /* True once the newest snapshot of an image layer is on screen (Play waits for it before the next hour). */
    imagesReady(id) { return !this._imgGen || this._imgGen[id] == null || this._imgShown[id] === this._imgGen[id]; }
    /* Remove model image patches of a layer; with keepGen, only the generations it returns true for. */
    /* Interactive maps show AWS frames on two canvas sources that take turns: a new frame's 8-bit values are written into the hidden
       canvas (no image decoding, ~ms) and coloured on the GPU by raster-color, then it crossfades in (fadeMs; 0 = instant swap while
       scrubbing). Saved projects and exports still use the image patches (data.tiles). */
    showFrame(p, sid, d, op, before) {
      const m = this.map, fr = d.frame, merc = (this.state.projection || 'mercator') === 'mercator', tgt = Math.min(1, op / 0.85);
      const w = d.coordinates[0][0], n = d.coordinates[0][1], e = d.coordinates[1][0], s = d.coordinates[2][1];
      const my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)), y0 = my(n), y1 = my(s), iy = y => 2 * Math.atan(Math.exp(y0 + (y1 - y0) * y / fr.H)) * 180 / Math.PI - 90, ix = x => w + (e - w) * x / fr.W;
      /* Mercator: one canvas for the whole frame (exact). Albers / globe stretch a canvas linearly between its corners, so ~8°×4° pieces,
         only around the part of the frame in view (+ half a view each side; rebuilt by _cvCheck when the map moves past it). */
      let cx0 = 0, cx1 = fr.W, cy0 = 0, cy1 = fr.H, nx = 1, ny = 1;
      if (!merc) {
        const b = m.getBounds(), bw = b.getWest(), be = b.getEast(), bs = b.getSouth(), bn = b.getNorth(), mx = (be - bw) / 2, myy = (bn - bs) / 2;
        const W0 = Math.max(w, bw - mx), E0 = Math.min(e, be + mx), S0 = Math.max(s, bs - myy), N0 = Math.min(n, bn + myy);
        if (E0 > W0 && N0 > S0) {
          cx0 = Math.max(0, Math.floor((W0 - w) / (e - w) * fr.W)); cx1 = Math.min(fr.W, Math.ceil((E0 - w) / (e - w) * fr.W));
          cy0 = Math.max(0, Math.floor((my(N0) - y0) / (y1 - y0) * fr.H)); cy1 = Math.min(fr.H, Math.ceil((my(S0) - y0) / (y1 - y0) * fr.H));
        }
        nx = Math.max(1, Math.round((ix(cx1) - ix(cx0)) / 8)); ny = Math.max(1, Math.round((iy(cy0) - iy(cy1)) / 4));
      }
      const key = fr.W + 'x' + fr.H + '|' + d.coordinates.join(',') + '|' + [cx0, cx1, cy0, cy1, nx, ny].join(',');
      this._cv = this._cv || {}; this._imgGen = this._imgGen || {}; this._imgShown = this._imgShown || {}; this._imgKey = this._imgKey || {};
      const D = this.fadeMs === 0 ? 0 : Math.max(150, this.fadeMs || 220);
      let fromPatches = false;
      if (this._patch && this._patch[sid]) {   // image patches of an earlier hour (e.g. the hour saved with the graphic): fade them out under the first canvas frame, then remove them
        this._patch[sid] = false; fromPatches = true;
        const old = ((m.getStyle() || {}).layers || []).filter(l => l.id.startsWith(sid + '-img-g'));
        old.forEach(l => { m.setPaintProperty(l.id, 'raster-opacity-transition', { duration: D / 2, delay: D / 2 }); m.setPaintProperty(l.id, 'raster-opacity', 0); });
        setTimeout(() => { if (this.map) this.dropImages(sid, x => x != null); }, D + 60);
      }
      let c = this._cv[sid];
      if (c && !m.getSource(sid + '-cv0-0')) c = null;   // style was replaced
      if (!c || c.key !== key) {
        const keep = c && c.frame, wasK = c ? c.k : 0;
        this.dropCanvas(sid);
        const parts = []; for (let a = 0; a < ny; a++) for (let b = 0; b < nx; b++) {
          const X0 = cx0 + Math.round((cx1 - cx0) * b / nx), X1 = cx0 + Math.round((cx1 - cx0) * (b + 1) / nx), Y0 = cy0 + Math.round((cy1 - cy0) * a / ny), Y1 = cy0 + Math.round((cy1 - cy0) * (a + 1) / ny);
          const x0 = Math.max(0, X0 - (b ? 1 : 0)), x1 = Math.min(fr.W, X1 + (b < nx - 1 ? 1 : 0)), ya = Math.max(0, Y0 - (a ? 1 : 0)), yb = Math.min(fr.H, Y1 + (a < ny - 1 ? 1 : 0));
          parts.push({ x0, x1, y0: ya, y1: yb, coordinates: [[ix(x0), iy(ya)], [ix(x1), iy(ya)], [ix(x1), iy(yb)], [ix(x0), iy(yb)]] });
        }
        c = this._cv[sid] = { key, pid: p.id, k: 0, top: 1, frame: null, parts, view: merc ? null : [ix(cx0), iy(cy1), ix(cx1), iy(cy0)],
          s: [0, 1].map(() => parts.map(q => { const cv = document.createElement('canvas'); cv.width = q.x1 - q.x0; cv.height = q.y1 - q.y0; const x = cv.getContext('2d'), img = x.createImageData(cv.width, cv.height); for (let j = 3; j < img.data.length; j += 4) img.data[j] = 255; return { cv, x, img }; })) };
        c.L = [0, 1].map(i => parts.map((q, k) => sid + '-img-cv' + i + '-' + k));
        [0, 1].forEach(i => parts.forEach((q, k) => { m.addSource(sid + '-cv' + i + '-' + k, { type: 'canvas', canvas: c.s[i][k].cv, coordinates: q.coordinates, animate: false });
          m.addLayer({ id: c.L[i][k], type: 'raster', source: sid + '-cv' + i + '-' + k, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0, delay: 0 }, 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-color': d.raster, 'raster-color-mix': [255, 0, 0, 0], 'raster-color-range': [0, 255] } }, before); }));
        this._needOrder = true;   // set 1 was added after set 0 with the same `before`, so it is on top (c.top); re-ordering keeps that
        if (keep === fr) { c.frame = null; c.k = wasK; }   // rebuilt for a new view: redraw the same frame without a fade
      }
      if (c.frame === fr) { c.L[c.k].forEach(l => m.setPaintProperty(l, 'raster-opacity', tgt)); return; }   // same frame: opacity only
      const nk = c.frame ? 1 - c.k : c.k, ok = 1 - nk, by = fr.bytes, W = fr.W;
      c.parts.forEach((q, k) => { const t = c.s[nk][k], a = t.img.data;
        for (let y = q.y0, j = 0; y < q.y1; y++) { const o = y * W; for (let x = q.x0; x < q.x1; x++, j += 4) a[j] = by[o + x]; }
        t.x.putImageData(t.img, 0, 0); const src = m.getSource(sid + '-cv' + nk + '-' + k); src.play(); m.once('render', () => { try { if (this._cv[sid] === c) src.pause(); } catch (e2) {} }); });
      /* Crossfade without moving layers: if the new frame's set is on top it fades in while the old one fades out over the second half;
         if it is underneath it appears at once and the old one fades out over it. Either way the field never dips. */
      const fade = (ls, op2, dur, delay) => ls.forEach(l => { m.setPaintProperty(l, 'raster-opacity-transition', { duration: dur, delay }); m.setPaintProperty(l, 'raster-opacity', op2); });
      if (!c.frame) fade(c.L[nk], tgt, fromPatches ? D : 0, 0);
      else if (nk === c.top) { fade(c.L[nk], tgt, D, 0); fade(c.L[ok], 0, D / 2, D / 2); }
      else { fade(c.L[nk], tgt, 0, 0); fade(c.L[ok], 0, D, 0); }
      c.k = nk; c.frame = fr; const g = (this._imgGen[p.id] || 0) + 1; this._imgGen[p.id] = g; this._imgShown[p.id] = g; this._imgKey[p.id] = null;
    }
    /* Albers / globe: when the map moves beyond the canvases built around the view, rebuild them for the new view. */
    _cvCheck() {
      if (!this._cv || !this.map) return; const b = this.map.getBounds();
      Object.values(this._cv).forEach(c => { if (!c.view) return; const [w, s, e, n] = c.view;
        if (b.getWest() < w || b.getEast() > e || b.getSouth() < s || b.getNorth() > n) this.installOverlays(c.pid); });   // rebuilds only if the pieces for the new view differ
    }
    dropCanvas(sid) {
      const m = this.map, st = m.getStyle() || {};
      (st.layers || []).filter(l => l.id.startsWith(sid + '-img-cv')).forEach(l => m.removeLayer(l.id));
      Object.keys(st.sources || {}).filter(id => id.startsWith(sid + '-cv')).forEach(id => m.removeSource(id));
      if (this._cv) delete this._cv[sid];
    }
    dropImages(sid, keep) {
      if (!keep && this._cv && this._cv[sid]) this.dropCanvas(sid);
      const m = this.map, st = m.getStyle() || {}, gen = id => { const x = /-g(\d+)-\d+$/.exec(id); return x ? +x[1] : null; };
      (st.layers || []).filter(l => l.id.startsWith(sid + '-img-') && (!keep || keep(gen(l.id)))).forEach(l => m.removeLayer(l.id));
      Object.keys(st.sources || {}).filter(id => id.startsWith(sid + '-') && /-(g\d+-)?\d+$/.test(id.slice(sid.length)) && (!keep || keep(gen(id)))).forEach(id => { if (m.getSource(id)) m.removeSource(id); });
    }
    installTropical(sid, op, before) {
      const m = this.map; if (m.getLayer(sid + '-fill')) return;
      m.addLayer({ id: sid + '-fill', type: 'fill', source: sid, filter: ['==', ['get', 'nhcKind'], 'cone'], paint: { 'fill-color': '#E8EDF3', 'fill-opacity': 0.25 * op / 0.85 } }, before);
      m.addLayer({ id: sid + '-line', type: 'line', source: sid, filter: ['in', ['get', 'nhcKind'], ['literal', ['cone', 'forecastTrack', 'pastTrack']]],
        paint: { 'line-color': ['match', ['get', 'nhcKind'], 'forecastTrack', '#F2B53D', 'pastTrack', '#E8EDF3', '#E8EDF3'], 'line-width': ['match', ['get', 'nhcKind'], 'cone', 1.2, 3],
          'line-dasharray': ['match', ['get', 'nhcKind'], 'forecastTrack', ['literal', [2, 1.5]], ['literal', [1, 0]]] } }, before);
      m.addLayer({ id: sid + '-pts', type: 'circle', source: sid, filter: ['in', ['get', 'nhcKind'], ['literal', ['forecastPoint', 'pastPoint']]],
        paint: { 'circle-radius': 5, 'circle-color': ['match', ['get', 'nhcKind'], 'forecastPoint', '#F2B53D', '#E8EDF3'], 'circle-stroke-color': '#0C1119', 'circle-stroke-width': 1 } }, before);
    }
    /* Smoothed contour fill (WPC QPF): the polygons (sorted low to high) are painted into an image in Web Mercator rows over the data's
       box and blurred by ~0.3°, so the bands blend into a continuous field that fades out at its outer edge; one image in Mercator,
       ~8°×4° pieces in Albers / globe (an image is stretched linearly between its corners). The values are WPC's contours; only the
       transitions between bands are softened. data = null removes it. */
    installSmooth(p, sid, data, op, before) {
      const m = this.map, pre = sid + '-sm-', st = () => (m.getStyle() || {});
      const drop = () => { (st().layers || []).filter(l => l.id.startsWith(pre)).forEach(l => m.removeLayer(l.id)); Object.keys(st().sources || {}).filter(x => x.startsWith(pre)).forEach(x => m.removeSource(x)); };
      this._sm = this._sm || {};
      if (!data || !(data.features || []).length) { if (this._sm[sid]) { drop(); delete this._sm[sid]; } return; }
      const split = (this.state.projection || 'mercator') !== 'mercator', key = (data.features.length + '|' + JSON.stringify(data.features[0].geometry).length + '|' + split);
      if (this._sm[sid] !== key || !m.getLayer(pre + '0')) {
        drop(); this._sm[sid] = key;
        const imgs = NS.paintSmooth ? NS.paintSmooth(data, split) : [];
        imgs.forEach((im, n) => { m.addSource(pre + n, { type: 'image', url: im.url, coordinates: im.coordinates }); m.addLayer({ id: pre + n, type: 'raster', source: pre + n, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before); });
        this._needOrder = true;
      }
      (st().layers || []).filter(l => l.id.startsWith(pre)).forEach(l => m.setPaintProperty(l.id, 'raster-opacity', Math.min(1, (op == null ? 0.85 : op) / 0.85)));
    }
    /* "Show only" (NS.Focus): mask everything outside the chosen states / counties / region (hidden or dimmed, over the basemap,
       data layers and labels), with an outline around the area; drawn features stay on top. Loads the shapes on first use. */
    installFocus() {
      const m = this.map, f = this.state.focus, st = () => (m.getStyle() || {});
      const imgs = () => (st().layers || []).filter(l => l.id.startsWith('ns-focus-img')).map(l => l.id);
      const dropImg = () => { imgs().forEach(l => m.removeLayer(l)); Object.keys(st().sources || {}).filter(x => x.startsWith('ns-focus-img')).forEach(x => m.removeSource(x)); };
      const off = () => { dropImg(); ['ns-focus-mask', 'ns-focus-line'].forEach(i => { if (m.getLayer(i)) m.removeLayer(i); }); ['ns-focus-mask', 'ns-focus-area'].forEach(i => { if (m.getSource(i)) m.removeSource(i); }); this._focusKey = null; };
      if (!NS.Focus || !NS.Focus.active(f)) { off(); return; }
      if (!NS.Focus.ready()) { NS.Focus.load().then(() => { if (this.map && !this.destroyed) { this.installFocus(); this.installFeatureLayers(); } }).catch(e => this.opts.onError && this.opts.onError('Show only: ' + e.message)); return; }
      const split = (this.state.projection || 'mercator') !== 'mercator', key = JSON.stringify([f.kind, f.ids, f.region, split]);
      if (key !== this._focusKey || !imgs().length) {   // shapes or projection changed: rebuild (colour / mode / outline changes only repaint)
        const g = NS.Focus.build(f, { split }); if (!g) { off(); return; }
        dropImg();
        if (m.getSource('ns-focus-mask')) m.getSource('ns-focus-mask').setData(g.mask); else m.addSource('ns-focus-mask', { type: 'geojson', data: g.mask });
        if (m.getSource('ns-focus-area')) m.getSource('ns-focus-area').setData(g.area); else m.addSource('ns-focus-area', { type: 'geojson', data: g.area });
        g.images.forEach((im, n) => { m.addSource('ns-focus-img-' + n, { type: 'image', url: im.url, coordinates: im.coordinates });
          m.addLayer({ id: 'ns-focus-img-' + n, type: 'raster', source: 'ns-focus-img-' + n, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', 'raster-color-mix': [1, 0, 0, 0], 'raster-color-range': [0, 1] } }); });
        this._focusKey = key;
      }
      if (!m.getLayer('ns-focus-mask')) m.addLayer({ id: 'ns-focus-mask', type: 'fill', source: 'ns-focus-mask', paint: { 'fill-antialias': false } });
      if (!m.getLayer('ns-focus-line')) m.addLayer({ id: 'ns-focus-line', type: 'line', source: 'ns-focus-area', layout: { 'line-join': 'round' }, paint: {} });
      const col = f.color || '#0C1119', op = f.mode === 'dim' ? 0.62 : 1, il = imgs();
      m.setPaintProperty('ns-focus-mask', 'fill-color', col); m.setPaintProperty('ns-focus-mask', 'fill-opacity', op);
      il.forEach(l => { m.setPaintProperty(l, 'raster-color', ['interpolate', ['linear'], ['raster-value'], 0, 'rgba(0,0,0,0)', 1, col]); m.setPaintProperty(l, 'raster-opacity', op); });
      m.setPaintProperty('ns-focus-line', 'line-color', f.lineColor || '#FFFFFF'); m.setPaintProperty('ns-focus-line', 'line-width', f.lineWidth || 2.5); m.setPaintProperty('ns-focus-line', 'line-opacity', f.outline === false ? 0 : 0.95);
      const top = (st().layers || []).find(l => /^ns-(fill|line-|pts|labels|draft|sel)/.test(l.id));   // drawn features and Map Studio handles stay above
      ['ns-focus-mask'].concat(il, ['ns-focus-line']).forEach(i => m.moveLayer(i, top && top.id));   // above the basemap, data layers and labels
    }
    installFeatureLayers() {
      const m = this.map;
      if (!m.getSource('ns-features')) m.addSource('ns-features', { type: 'geojson', data: emptyFC() });
      const P = ['==', ['geometry-type'], 'Polygon'], L = ['==', ['geometry-type'], 'LineString'], Pt = ['==', ['geometry-type'], 'Point'];
      const add = l => { if (!m.getLayer(l.id)) m.addLayer(Object.assign({ source: 'ns-features' }, l)); };
      add({ id: 'ns-fill', type: 'fill', filter: P, paint: { 'fill-color': ['coalesce', ['get', 'fill'], '#F2453D'], 'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.35] } });
      const ls = ['coalesce', ['get', 'lineStyle'], 'solid'];
      const lineBase = { 'line-color': ['coalesce', ['get', 'stroke'], '#F2453D'], 'line-width': ['coalesce', ['get', 'strokeWidth'], 3], 'line-opacity': ['coalesce', ['get', 'strokeOpacity'], 1] };
      const notHead = ['!=', ['get', 'kind'], 'arrowhead'];
      add({ id: 'ns-line-solid', type: 'line', filter: ['all', ['any', P, L], ['==', ls, 'solid'], notHead], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: lineBase });
      add({ id: 'ns-line-dashed', type: 'line', filter: ['all', ['any', P, L], ['==', ls, 'dashed']], layout: { 'line-join': 'round' }, paint: Object.assign({ 'line-dasharray': [2.2, 1.6] }, lineBase) });
      add({ id: 'ns-line-dotted', type: 'line', filter: ['all', ['any', P, L], ['==', ls, 'dotted']], layout: { 'line-cap': 'round' }, paint: Object.assign({ 'line-dasharray': [0.01, 2] }, lineBase) });
      const isVal = ['==', ['get', 'kind'], 'value'];
      if (!m.hasImage('ns-chip')) {   // stretchable rounded pill behind model value labels
        const N = 32, cv = document.createElement('canvas'); cv.width = cv.height = N; const x = cv.getContext('2d');
        x.fillStyle = 'rgba(12,17,25,0.88)'; x.strokeStyle = 'rgba(255,255,255,0.35)'; x.lineWidth = 2; x.beginPath(); x.roundRect(1, 1, N - 2, N - 2, 8); x.fill(); x.stroke();
        m.addImage('ns-chip', x.getImageData(0, 0, N, N), { pixelRatio: 2, stretchX: [[10, 22]], stretchY: [[10, 22]], content: [7, 5, 25, 27] });
      }
      add({ id: 'ns-pts', type: 'circle', filter: ['all', Pt, ['!', isVal]], paint: { 'circle-radius': ['coalesce', ['get', 'size'], 9], 'circle-color': ['coalesce', ['get', 'fill'], '#F2453D'],
        'circle-stroke-color': ['coalesce', ['get', 'stroke'], '#FFFFFF'], 'circle-stroke-width': ['case', ['==', ['get', 'kind'], 'trackdot'], 1.5, 2.5] } });
      add({ id: 'ns-labels', type: 'symbol', filter: ['all', ['has', 'label'], ['!=', ['get', 'label'], '']], layout: {
        'text-field': ['get', 'label'], 'text-font': ['case', isVal, ['literal', ['DIN Pro Bold', 'Arial Unicode MS Bold']], ['literal', FONT]], 'text-size': ['coalesce', ['get', 'labelSize'], 16],
        'text-anchor': ['case', ['==', ['get', 'pinned'], true], 'center', isVal, 'bottom', ['coalesce', ['get', 'labelAnchor'], 'top']],
        'text-offset': ['case', ['==', ['get', 'pinned'], true], ['literal', [0, 0]], isVal, ['literal', [0, -0.7]], Pt, ['literal', [0, 1]], ['literal', [0, 0]]], 'text-allow-overlap': true, 'text-ignore-placement': true, 'text-max-width': 12,
        'icon-image': ['case', isVal, 'ns-chip', ''], 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 6, 2, 6], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'text-color': ['coalesce', ['get', 'labelColor'], '#FFFFFF'], 'text-halo-color': 'rgba(8,12,18,0.9)', 'text-halo-width': 1.6 } });
      // top of the stack
      ['ns-fill', 'ns-line-solid', 'ns-line-dashed', 'ns-line-dotted', 'ns-pts', 'ns-labels'].forEach(id => m.moveLayer(id));
    }
    refreshFeatures(sel) {
      const m = this.map; if (!m || this.destroyed) return;
      const src = m.getSource('ns-features'); if (!src) return;
      src.setData(derive(m, this.state.features));
    }
    setFeatures(fc) { this.state.features = fc; this.refreshFeatures(); }
    getView() {
      const m = this.map, b = m.getBounds();
      return { center: m.getCenter().toArray(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch(), extent: [b.getSouthWest().toArray(), b.getNorthEast().toArray()] };
    }
    fit(extent, padding) { this.map.fitBounds(extent, { padding: padding || 0, duration: 0 }); }
    whenIdle(ms) {
      const m = this.map;
      return new Promise(res => {
        let done = false; const fin = ok => { if (!done) { done = true; res(ok); } };
        const chk = () => { if (m.loaded() && !m.isMoving()) fin(true); else m.once('idle', () => fin(true)); };
        m.triggerRepaint(); chk(); setTimeout(() => fin(false), ms || 20000);
      });
    }
    destroy() { this.destroyed = true; try { this.map && this.map.remove(); } catch (e) {} this.map = null; }
  }
  NS.MapScene = MapScene;

  /* ---- provider data ---- */
  NS.staticCache = {};   // large static boundary sets are cached in memory, never saved into projects
  NS.ensureStatic = async function (state) { for (const p of NS.Providers) if (p.mode === 'geojson-static' && state.layers[p.id] && state.layers[p.id].on && !NS.staticCache[p.id]) { try { NS.staticCache[p.id] = await p.fetch(); state.layerData[p.id] = state.layerData[p.id] || { fetchedAt: Date.now(), static: true }; } catch (e) { NS.layerStatus[p.id] = { state: 'error', error: e.message }; } } };
  NS.layerStatus = {};   // id -> {state:'idle|loading|ok|empty|error|stale', fetchedAt, count, error}
  NS.layerCount = d => d && d.features ? d.features.length : 0;
  NS.statusFor = function (state, p) {
    const cfg = state.layers[p.id]; if (p.mode === 'none') return { state: 'unavailable', text: 'Not configured' };
    if (!cfg || !cfg.on) return { state: 'off', text: 'Off' };
    if (p.mode === 'raster') return { state: 'ok', text: 'Live tiles · current at render time' };
    if (p.mode === 'image') {
      const live = NS.layerStatus[p.id] || {}; if (live.state === 'loading') return { state: 'loading', text: p.mrms ? 'Loading radar from AWS…' : 'Loading model data…' };
      if (live.state === 'error') return { state: 'error', text: 'Error: ' + live.error };
      const snap = state.layerData[p.id]; if (!snap || !snap.data) return { state: 'idle', text: 'No data fetched yet' };
      return { state: p.staleAfter && Date.now() - snap.fetchedAt > p.staleAfter ? 'stale' : 'ok', text: p.describe(snap.data) + ' · fetched ' + new Date(snap.fetchedAt).toLocaleTimeString() };
    }
    const live = NS.layerStatus[p.id] || {}; if (live.state === 'loading') return { state: 'loading', text: 'Loading…' };
    if (live.state === 'error') return { state: 'error', text: 'Error: ' + live.error };
    const snap = state.layerData[p.id]; if (!snap) return { state: 'idle', text: 'No data fetched yet' };
    const age = Date.now() - snap.fetchedAt, n = NS.layerCount(snap.static ? NS.staticCache[p.id] : snap.data), when = new Date(snap.fetchedAt).toLocaleString();
    if (p.staleAfter && age > p.staleAfter) return { state: 'stale', text: 'Stale · fetched ' + when + (n ? ' · ' + n + ' features' : ' · empty') };
    return { state: n ? 'ok' : 'empty', text: (n ? n + ' features' : 'Fetched; no active features') + ' · ' + when };
  };
  /* "Only inside flood-risk areas" (layers with `within`, e.g. burn scars): keep the features that touch an Excessive Rainfall
     Outlook area ('ero') or also a flood / flash flood warning ('flood') from the layers that are on in the same map.
     Used by the map (preview and export) and the legend, so they always agree. Cached per data snapshot. */
  const FLOOD_EVENT = /Flood/i;
  function floodAreas(state, mode) {
    const out = [];
    (state.layerOrder || []).forEach(id => {
      const c = state.layers[id], snap = state.layerData[id], fs = snap && snap.data && snap.data.features; if (!c || !c.on || !fs) return;
      if (/^ero-d\d$/.test(id)) out.push(...fs);
      else if (id === 'hazards-outlook') out.push(...fs.filter(f => f.properties && f.properties.src === 'ero'));
      else if (mode === 'flood' && /^nws-(ffw|flood)$/.test(id)) out.push(...fs);
      else if (mode === 'flood' && id === 'nws-custom') out.push(...fs.filter(f => FLOOD_EVENT.test((f.properties || {}).event || '')));
    });
    return out.filter(f => f.geometry && /Polygon$/.test(f.geometry.type));
  }
  const polysOf = g => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const bboxOf = rings => { let a = 180, b = 90, c = -180, d = -90; rings[0].forEach(([x, y]) => { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }); return [a, b, c, d]; };
  const inRing = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) o = !o; } return o; };
  const inPoly = (x, y, P) => inRing(x, y, P[0]) && !P.slice(1).some(h => inRing(x, y, h));
  const overlap = (A, B) => A[0] <= B[2] && B[0] <= A[2] && A[1] <= B[3] && B[1] <= A[3];
  function touches(f, areas) {
    const Ps = polysOf(f.geometry).map(P => ({ P, b: bboxOf(P) }));
    return areas.some(A => Ps.some(({ P, b }) => overlap(b, A.b) && (P[0].some(([x, y]) => inPoly(x, y, A.P)) || (A.P[0].some(([x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inPoly(x, y, P))))));
  }
  const visCache = new WeakMap();
  NS.WITHIN = { ero: 'inside excessive rainfall areas', flood: 'inside flood-risk areas' };
  NS.visibleData = function (state, p) {
    const snap = state.layerData[p.id], d = snap && snap.data, cfg = state.layers[p.id] || {};
    if (!d || !p.within || !cfg.within || !NS.WITHIN[cfg.within]) return d;
    const src = floodAreas(state, cfg.within), key = cfg.within + '|' + src.length + '|' + (state.layerOrder || []).map(id => id + ':' + ((state.layerData[id] || {}).fetchedAt || 0) + ':' + !!(state.layers[id] || {}).on).join(',');
    const c = visCache.get(d); if (c && c.key === key) return c.out;
    const areas = []; src.forEach(f => polysOf(f.geometry).forEach(P => areas.push({ P, b: bboxOf(P) })));
    const out = { type: 'FeatureCollection', features: d.features.filter(f => f.geometry && touches(f, areas)).map(f => Object.assign({}, f, { properties: Object.assign({}, f.properties, f.properties.lgSub ? { lgSub: f.properties.lgSub + ' · ' + NS.WITHIN[cfg.within] } : {}) })), within: { mode: cfg.within, areas: src.length, of: d.features.length } };
    visCache.set(d, { key, out }); return out;
  };
  NS.fetchLayer = async function (state, id, onChange) {
    const p = NS.Providers.find(x => x.id === id); if (!p || !p.fetch) return;
    NS.layerStatus[id] = { state: 'loading' }; onChange && onChange();
    try {
      const data = await p.fetch(state.layers[id]);
      if (p.mode === 'geojson-static') { NS.staticCache[id] = data; state.layerData[id] = { fetchedAt: Date.now(), static: true }; }
      else state.layerData[id] = { fetchedAt: Date.now(), data };
      NS.layerStatus[id] = { state: 'ok' };
    } catch (e) { NS.layerStatus[id] = { state: 'error', error: e.message }; }
    onChange && onChange();
  };

  /* ---- high-resolution export renderer ----
     Renders a fresh, off-screen Mapbox map at (w x h CSS px) x ratio device pixels, so labels and lines are drawn
     natively at the target resolution rather than upscaled from a preview screenshot. */
  /* Paint contour polygons (each with properties.color, sorted low to high) into a blurred image in Web Mercator rows; returns
     [{url, coordinates}] (one piece, or ~8°×4° pieces when split for Albers / globe). Used for the smooth WPC QPF look. */
  NS.paintSmooth = function (fc, split) {
    let w = 180, s = 90, e = -180, n = -90;
    const each = (g, f) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).forEach(f);
    fc.features.forEach(ft => ft.geometry && each(ft.geometry, poly => poly[0].forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; })));
    if (!(e > w && n > s)) return [];
    w = Math.max(-180, w - 0.6); e = Math.min(180, e + 0.6); s = Math.max(-80, s - 0.6); n = Math.min(80, n + 0.6);
    const my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI, Y0 = my(n), Y1 = my(s), ar = (e - w) / (Y0 - Y1);
    let Wp = 2048, Hp = Math.round(Wp / ar); if (Hp > 2048) { Hp = 2048; Wp = Math.max(1, Math.round(Hp * ar)); }
    const cv = document.createElement('canvas'); cv.width = Wp; cv.height = Hp; const x = cv.getContext('2d');
    const px = ([lon, lat]) => [(lon - w) / (e - w) * Wp, (Y0 - my(lat)) / (Y0 - Y1) * Hp];
    x.filter = 'blur(' + Math.max(1.5, Math.min(24, 0.3 / (e - w) * Wp)).toFixed(1) + 'px)';   // ~0.3°: blends neighbouring bands, fades the outer edge
    fc.features.forEach(ft => { if (!ft.geometry) return; x.fillStyle = (ft.properties && (ft.properties.color || ft.properties.fill)) || '#4C9BFF'; x.beginPath();
      each(ft.geometry, poly => poly.forEach(r => r.forEach((p, k) => { const [X, Y] = px(p); k ? x.lineTo(X, Y) : x.moveTo(X, Y); }))); x.fill('evenodd'); });
    const lat = y => Math.atan(Math.exp((Y0 + (Y1 - Y0) * y / Hp) * Math.PI / 180)) * 360 / Math.PI - 90, lon = X => w + (e - w) * X / Wp;
    const nx = split ? Math.max(1, Math.round((e - w) / 8)) : 1, ny = split ? Math.max(1, Math.round((n - s) / 4)) : 1;
    if (nx * ny === 1) return [{ url: cv.toDataURL('image/png'), coordinates: [[w, n], [e, n], [e, s], [w, s]] }];
    const out = [], pc = document.createElement('canvas'), pcx = pc.getContext('2d');
    for (let a = 0; a < ny; a++) for (let b = 0; b < nx; b++) {
      const x0 = Math.max(0, Math.round(Wp * b / nx) - 1), x1 = Math.min(Wp, Math.round(Wp * (b + 1) / nx) + 1), y0 = Math.max(0, Math.round(Hp * a / ny) - 1), y1 = Math.min(Hp, Math.round(Hp * (a + 1) / ny) + 1);
      pc.width = x1 - x0; pc.height = y1 - y0; pcx.clearRect(0, 0, pc.width, pc.height); pcx.drawImage(cv, x0, y0, pc.width, pc.height, 0, 0, pc.width, pc.height);
      out.push({ url: pc.toDataURL('image/png'), coordinates: [[lon(x0), lat(y0)], [lon(x1), lat(y0)], [lon(x1), lat(y1)], [lon(x0), lat(y1)]] });
    }
    return out;
  };
  NS.renderMapCanvas = async function (state, w, h, ratio) {
    const warnings = [];
    await NS.renderMapCanvas.prepare(state);
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + w + 'px;height:' + h + 'px;pointer-events:none';
    document.body.appendChild(holder);
    const desc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true, writable: true });
    const st = JSON.parse(JSON.stringify(state));
    let scene;
    try {
      scene = new MapScene(holder, { interactive: false });
      await scene.init(st);
      // Same extent when the frame's aspect differs from the one the map was framed in.
      if (!st.fit && st.size && (Math.abs(st.size[0] / st.size[1] - w / h) > 0.01 || st.size[0] !== w) && st.extent) scene.fit(st.extent, 0);
      await scene.whenIdle(25000);
      scene.refreshFeatures(); await scene.whenIdle(8000);
      const src = scene.map.getCanvas(), c = document.createElement('canvas');
      c.width = src.width; c.height = src.height;
      c.getContext('2d').drawImage(src, 0, 0);
      if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) warnings.push('Map rendered at ' + c.width + '×' + c.height + ' instead of ' + Math.round(w * ratio) + '×' + Math.round(h * ratio) + ' (browser limit).');
      if (scene.lastError) warnings.push('Map warning: ' + scene.lastError);
      return { canvas: c, warnings };
    } finally {
      if (scene) scene.destroy();
      holder.remove();
      if (desc) Object.defineProperty(window, 'devicePixelRatio', desc); else delete window.devicePixelRatio;
    }
  };
  /* Data every enabled layer needs before an off-screen render (shared by renderMapCanvas and MapRenderSession). */
  NS.renderMapCanvas.prepare = async function (state) {
    for (const p of NS.Providers) {
      const cfg = state.layers[p.id]; if (!(cfg && cfg.on) || p.mode === 'none' || p.mode === 'raster') continue;
      if (p.mode === 'geojson-static') { await NS.ensureStatic(state); if (!NS.staticCache[p.id]) throw new Error('Layer "' + p.name + '" could not be loaded (' + ((NS.layerStatus[p.id] || {}).error || 'unknown error') + ').'); continue; }
      if (!state.layerData[p.id]) { await NS.fetchLayer(state, p.id); }
      if (!state.layerData[p.id]) throw new Error('Layer "' + p.name + '" is enabled but its data could not be loaded (' + ((NS.layerStatus[p.id] || {}).error || 'unknown error') + '). Disable the layer or try again.');
    }
    if (NS.Focus && NS.Focus.active(state.focus)) await NS.Focus.load();   // "Show only" shapes ready before the off-screen map installs
  };
  /* Render many frames of the same map quickly (GIF / animation export): the first render builds the off-screen map as
     renderMapCanvas does; later renders with the same map (style, view, layers, size: everything but the model layers' data,
     run/hour and the value labels) keep that map and only swap the data, instead of loading the style and tiles again for
     every frame. A different map gets a fresh scene. close() when done. */
  NS.MapRenderSession = class {
    constructor() { this.maps = new Map(); }
    static key(state, w, h, ratio) {
      const s = Object.assign({}, state, { layerData: null, features: null }), layers = {};
      Object.keys(state.layers || {}).forEach(k => { const c = Object.assign({}, state.layers[k]); delete c.run; delete c.fhr; delete c.min; layers[k] = c; });
      s.layers = layers; return JSON.stringify([s, w, h, ratio]);
    }
    async render(id, state, w, h, ratio) {
      const key = NS.MapRenderSession.key(state, w, h, ratio), e = this.maps.get(id);
      if (!e || e.key !== key || !e.scene.map) { if (e) this.drop(id); return this.fresh(id, key, state, w, h, ratio); }
      const desc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
      Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true, writable: true });
      try {
        const warnings = [], st = JSON.parse(JSON.stringify(state)), sc = e.scene; sc.lastError = null;
        await NS.renderMapCanvas.prepare(st);
        sc.state = st; sc.installOverlays(); sc.refreshFeatures();
        await sc.whenIdle(25000);
        return { canvas: NS.MapRenderSession.grab(sc, w, h, ratio, warnings), warnings };
      } finally { if (desc) Object.defineProperty(window, 'devicePixelRatio', desc); else delete window.devicePixelRatio; }
    }
    static grab(sc, w, h, ratio, warnings) {
      const src = sc.map.getCanvas(), c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0);
      if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) warnings.push('Map rendered at ' + c.width + '×' + c.height + ' instead of ' + Math.round(w * ratio) + '×' + Math.round(h * ratio) + '.');
      if (sc.lastError) warnings.push('Map warning: ' + sc.lastError);
      return c;
    }
    async fresh(id, key, state, w, h, ratio) {
      const holder = document.createElement('div');
      holder.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + w + 'px;height:' + h + 'px;pointer-events:none';
      document.body.appendChild(holder);
      const desc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
      Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true, writable: true });
      let scene;
      try {
        await NS.renderMapCanvas.prepare(state);
        const st = JSON.parse(JSON.stringify(state)), warnings = [];
        scene = new MapScene(holder, { interactive: false }); await scene.init(st);
        if (!st.fit && st.size && (Math.abs(st.size[0] / st.size[1] - w / h) > 0.01 || st.size[0] !== w) && st.extent) scene.fit(st.extent, 0);
        await scene.whenIdle(25000); scene.refreshFeatures(); await scene.whenIdle(8000);
        const canvas = NS.MapRenderSession.grab(scene, w, h, ratio, warnings);
        this.maps.set(id, { key, scene, holder }); scene = null;
        return { canvas, warnings };
      } finally {
        if (scene) { scene.destroy(); holder.remove(); }
        if (desc) Object.defineProperty(window, 'devicePixelRatio', desc); else delete window.devicePixelRatio;
      }
    }
    drop(id) { const e = this.maps.get(id); if (e) { e.scene.destroy(); e.holder.remove(); this.maps.delete(id); } }
    close() { [...this.maps.keys()].forEach(id => this.drop(id)); }
  };
  // Attribution text required by the providers behind the enabled layers/styles.
  NS.attributionFor = function (state) {
    const parts = [];
    if (state.basemap !== false) parts.push('© Mapbox © OpenStreetMap');
    NS.Providers.forEach(p => { if (state.layers[p.id] && state.layers[p.id].on && p.attribution) parts.push(p.attribution.replace(/\s*\(.*\)/, '')); });
    return Array.from(new Set(parts)).join(' · ');
  };

  /* SPC conditional-intensity hatching (CIG1 "\\\\", CIG2 "////", CIG3 crosshatch, as SPC draws them): white lines with a dark edge
     so they read on any fill or basemap; transparent between the lines. Images live on the map, so re-add after a style change. */
  NS.installHatches = function (m) {
    const N = 32, defs = { 'spc-hatch-1': ['\\'], 'spc-hatch-2': ['/'], 'spc-hatch-3': ['\\', '/'] };
    Object.entries(defs).forEach(([id, dirs]) => {
      if (m.hasImage(id)) return;
      const c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
      const seg = (d, k) => { x.beginPath(); if (d === '/') { x.moveTo(k - N, N); x.lineTo(k, 0); } else { x.moveTo(k - N, 0); x.lineTo(k, N); } x.stroke(); };
      x.lineCap = 'square';
      [['rgba(12,17,25,.85)', 7], ['#FFFFFF', 3]].forEach(([col, lw]) => { x.strokeStyle = col; x.lineWidth = lw; dirs.forEach(d => [0, N, 2 * N].forEach(k => seg(d, k))); });
      m.addImage(id, x.getImageData(0, 0, N, N), { pixelRatio: 2 });
    });
  };
})();
