/* Live Map renderer (Phase 4): draws a Live Map state (lmstate.js) on a Mapbox GL map, with on-air overlays.
   The SAME renderer runs the Studio's preview and on-air monitor, the Producer Deck previews and the OBS output, so
   a producer previews exactly what airs. The map is created once and updated in place (style swaps only when the
   basemap changes); sources are shared feeds (lmdata.js) and only change when their data changes.
   Camera zoom in the state is the zoom at a 1920 px wide output; a smaller or larger container adds log2(width/1920)
   so every screen frames the same geography. Radar frames are picked from the server clock (State.frameIndex), so
   every screen shows the same frame at the same moment.
   Honesty rules: the overlays name the frame actually on screen (not the one requested), label past frames, delayed
   radar and stale data, and never show an expired warning as current. */
(function () {
  const S = () => NS.LiveMap.State, D = () => NS.LiveMap.Data;
  const fmtT = (t, opts) => t ? new Date(t).toLocaleTimeString([], Object.assign({ hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }, opts || {})) : '—';
  const ago = t => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? s + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h'; };
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const BLANK = (() => { try { const c = document.createElement('canvas'); c.width = c.height = 1; return c.toDataURL(); } catch (e) { return ''; } })();
  const TRANSPARENT_STYLE = { version: 8, name: 'Transparent', glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf', sources: {}, layers: [] };
  const FONT = ['DIN Pro Bold', 'Arial Unicode MS Bold'], FONT_M = ['DIN Pro Medium', 'Arial Unicode MS Regular'];
  const MOSAIC_MAX = 30;   // radars drawn at once in the Level 3 mosaic (nearest the centre of the view)

  class Renderer {
    constructor(el, opts) {
      this.el = el; this.opts = Object.assign({ interactive: true, overlays: true, mode: 'preview' }, opts || {});
      this.now = this.opts.now || (() => Date.now());
      this.state = null; this.map = null; this.styleId = null; this.unsubs = new Map(); this.frameShown = null; this.destroyed = false; this.conn = { ok: true };
      this.wrap = document.createElement('div'); this.wrap.className = 'lm-wrap'; el.append(this.wrap);
      this.mapEl = document.createElement('div'); this.mapEl.className = 'lm-map'; this.wrap.append(this.mapEl);
      if (this.opts.overlays) { this.ov = new Overlays(this.wrap, this); }
      this.ready = this._init();
    }
    zoff() { return Math.log2(Math.max(50, this.mapEl.clientWidth || S().DESIGN_W) / S().DESIGN_W); }
    styleUrl(id) {
      if (id === 'transparent') return TRANSPARENT_STYLE;
      const st = NS.STYLES[id] || NS.STYLES.dark; const u = st.url; return u || NS.STYLES.dark.url;
    }
    async _init() {
      if (!NS.config.token) throw new Error('No Mapbox token configured (config.json → token).');
      mapboxgl.accessToken = NS.config.token;
      const s = this.state || S().defaultState();
      this.styleId = s.style;
      this.map = new mapboxgl.Map({ container: this.mapEl, style: this.styleUrl(s.style), center: s.camera.center, zoom: s.camera.zoom + this.zoff(), bearing: s.camera.bearing, pitch: s.camera.pitch,
        projection: 'mercator', interactive: this.opts.interactive, attributionControl: false, logoPosition: 'bottom-right', fadeDuration: 0, preserveDrawingBuffer: !!this.opts.preserve,
        maxPitch: 60, dragRotate: this.opts.interactive, pitchWithRotate: false,
        trackResize: false });   // _ro below handles resizing; Mapbox's own tracking reports a resize as a user gesture, which would rewrite the shared camera
      this.map.on('error', e => { this.lastError = (e && e.error && e.error.message) || String(e); });
      await new Promise((res, rej) => { this.map.once('load', res); setTimeout(() => rej(new Error('The map did not load within 30 s (network or token problem).')), 30000); });
      this.map.on('style.load', () => this._installAll());
      this.map.on('moveend', e => { this._resub(); if (e.originalEvent && this.opts.onCamera) this.opts.onCamera(this.camera()); if (this.ov) this.ov.update(); if (this.state && this.state.layers.stormTracks.on) this._tracks(true); if (this.state && this.state.layers.mesos.on) this._mesos(true); });
      // Follow the operator's gesture: while they drag / zoom, send the view ~5 times a second (not only at the end),
      // so the live map moves with them under automatic sync. Their own map is never re-positioned mid-gesture.
      this.map.on('movestart', e => { if (e.originalEvent) this._gesture = true; });
      this.map.on('move', () => { if (!this._gesture || !this.opts.onCamera) return; const t = Date.now(); if (t - (this._camT || 0) < 200) return; this._camT = t; this.opts.onCamera(this.camera()); });
      this.map.on('moveend', () => { this._gesture = false; });
      this.map.on('styleimagemissing', e => { if (/^lm-pill-/.test(e.id)) pillImage(this.map, e.id); else barbImage(this.map, e.id); });
      this.map.on('zoom', () => { if (this.ov) this.ov.scaleBar(); });
      if (this.opts.onPick) this.map.on('click', e => this._pick(e));
      this._ro = new ResizeObserver(() => { if (this.map) { this.map.resize(); if (this.state) this._camera(this.state, true); if (this.ov) this.ov.fit(); } }).observe(this.mapEl);
      this._installAll();
      this.tick = setInterval(() => this._tick(), 120);
      this.slow = setInterval(() => { if (this.ov) this.ov.update(); this._applyData(); }, 5000);
      return this;
    }
    camera() { const m = this.map, c = m.getCenter(); return { center: [+c.lng.toFixed(5), +c.lat.toFixed(5)], zoom: +(m.getZoom() - this.zoff()).toFixed(3), bearing: +m.getBearing().toFixed(1), pitch: +m.getPitch().toFixed(1) }; }

    /* ---------- state ---------- */
    async setState(st, o) {
      o = o || {}; const prev = this.state, s = this.state = S().normalize(st);
      await this.ready;
      if (this.destroyed) return;
      if (s.style !== this.styleId) { this.styleId = s.style; this.map.setStyle(this.styleUrl(s.style)); /* style.load → _installAll */ }
      if (!o.keepCamera && !this._gesture) this._camera(s, !prev || o.instant, prev);
      this._subscribe(); this._applyAll();
      if (this.ov) this.ov.update();
    }
    _camera(s, instant, prev) {
      const m = this.map, c = s.camera, z = c.zoom + this.zoff(), cur = m.getCenter();
      if (Math.abs(cur.lng - c.center[0]) < 1e-5 && Math.abs(cur.lat - c.center[1]) < 1e-5 && Math.abs(m.getZoom() - z) < 0.005 && Math.abs(m.getBearing() - c.bearing) < 0.1 && Math.abs(m.getPitch() - c.pitch) < 0.1) return;
      const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
      const opts = { center: c.center, zoom: z, bearing: c.bearing, pitch: c.pitch };
      if (!instant && !reduce && prev && prev !== s && !this.opts.interactive && s.transition.type === 'cut' && this._small(opts)) m.easeTo(Object.assign(opts, { duration: 350, easing: t => 1 - (1 - t) * (1 - t), essential: true }));   // gesture steps / small moves glide on air instead of snapping
      else if (instant || reduce || s.transition.type === 'cut' || s.transition.durationMs === 0 || (prev && prev === s)) m.jumpTo(opts);
      else if (s.transition.type === 'ease') m.easeTo(Object.assign(opts, { duration: s.transition.durationMs }));
      else m.flyTo(Object.assign(opts, { duration: s.transition.durationMs, essential: true }));
    }
    /* A small camera step (operator zooming / panning): at most 1.5 zoom levels and the new centre within ~60% of the
       view. Bigger cuts (go to another region or warning) still cut. */
    _small(o) {
      const m = this.map, el = m.getContainer(), p = m.project(o.center), w = el.clientWidth || 1, h = el.clientHeight || 1;
      return Math.abs(m.getZoom() - o.zoom) <= 1.5 && Math.hypot(p.x - w / 2, p.y - h / 2) < 0.6 * Math.max(w, h);
    }
    setConnection(c) { this.conn = c; if (this.ov) this.ov.update(); }

    /* ---------- feeds in use ---------- */
    wanted() {
      const s = this.state, L = k => s.layers[k].on, w = [];
      if (L('radar')) { w.push(['stations', D().feeds.stations]);
        if (s.radar.source === 'mosaic') this.mosaicSites().forEach(x => w.push(['msite', D().siteFeed(x.id, s.radar.product)]));
        else if (s.radar.source === 'future') w.push(['future', D().feeds[s.radar.model] || D().feeds.hrrr]);
        else { const site = this.siteId(); if (site) w.push(['site', D().siteFeed(site, s.radar.product, s.radar.tilt)]); } }
      if (L('spc')) w.push(['spc', D().spcFeed(s.spc.day, s.spc.type)]);
      if (L('windProb')) w.push(['wprob', D().windProbFeed(s.windProb.kt)]);
      [['hotspots', 'hotspots'], ['smoke', 'smoke'], ['rivers', 'rivers'], ['awcams', 'awcams']].forEach(([k, f]) => { if (L(k)) w.push([f, D().feeds[f]]); });
      if (L('spcMd')) w.push(['spcMd', D().feeds.spcMd]);
      if (S().ALERT_LAYERS.some(l => L(l.key)) || s.selected.warning) w.push(['alerts', D().feeds.alerts]);
      if ((L('radarSites') || L('stormTracks') || L('mesos')) && !w.some(x => x[0] === 'stations')) w.push(['stations', D().feeds.stations]);
      [['fires', 'fires'], ['perimeters', 'perimeters'], ['tropical', 'tropical'], ['counties', 'counties'], ['lsr', 'lsr'], ['lightning', 'lightning'], ['obs', 'obs']].forEach(([k, f]) => { if (L(k)) w.push([f, D().feeds[f]]); });
      if (s.selected.incident && !L('fires')) w.push(['fires', D().feeds.fires]);
      if (L('satellite')) w.push(['sat', D().satFeed(s.satellite.product)]);
      return w;
    }
    _subscribe() {
      const want = new Map(this.wanted().map(([k, f]) => [f.id, f]));
      for (const [id, un] of this.unsubs) if (!want.has(id)) { un(); this.unsubs.delete(id); }
      for (const [id, f] of want) if (!this.unsubs.has(id)) this.unsubs.set(id, f.use(() => { this._resub(); this._applyData(); if (this.ov) this.ov.update(); }));
    }
    /* What a screen needs can change without a state change: the mosaic's radars depend on the station list and on the
       view. Re-check (deferred, once per tick) whenever a feed updates or the map stops moving, so an OBS output that only
       ever receives one state still subscribes to every radar it draws. */
    _resub() {
      if (this._resubQ || this.destroyed) return; this._resubQ = true;
      setTimeout(() => { this._resubQ = false; if (this.destroyed || !this.state) return; const n = this.unsubs.size, keys = [...this.unsubs.keys()].join(); this._subscribe(); if (n !== this.unsubs.size || keys !== [...this.unsubs.keys()].join()) this._radar(false); }, this.opts.interactive ? 0 : 400);   // on air, wait for a run of glides to settle
    }
    siteId() {
      const s = this.state; if (s.radar.source !== 'site') return null;
      if (s.radar.site && !s.radar.autoSite) return s.radar.site;
      const st = D().feeds.stations.data; if (!st) return s.radar.site;
      const n = NS.Nexrad.nearestStation(st, s.camera.center[0], s.camera.center[1], s.radar.product === 'reflectivity' || s.radar.product === 'velocity');
      return s.radar.autoSite ? (n && n.id) || s.radar.site : s.radar.site || (n && n.id);
    }

    /* ---------- map layers ---------- */
    _before() { const ls = (this.map.getStyle() || {}).layers || []; const l = ls.find(x => x.type === 'symbol' && !/^lm-/.test(x.id)); return l ? l.id : undefined; }
    _installAll() {
      const m = this.map; if (!m || !m.getStyle()) return;
      const before = this._before(), add = (l, top) => { if (!m.getLayer(l.id)) m.addLayer(l, top ? undefined : before); };
      const src = (id, def) => { if (!m.getSource(id)) m.addSource(id, def || { type: 'geojson', data: EMPTY }); };
      ['lm-counties', 'lm-perim', 'lm-alerts', 'lm-trop', 'lm-sites', 'lm-ring', 'lm-trk', 'lm-meso', 'lm-spc', 'lm-md', 'lm-hot', 'lm-riv', 'lm-wprob', 'lm-lsr', 'lm-ltg', 'lm-obs', 'lm-fires', 'lm-focus', 'lm-ann', 'lm-draft', 'lm-awc'].forEach(id => src(id));
      if (!m.getSource('lm-radar')) m.addSource('lm-radar', { type: 'image', url: BLANK, coordinates: [[-130, 55], [-60, 55], [-60, 20], [-130, 20]] });
      this._satKey = null;
      add({ id: 'lm-radar', type: 'raster', source: 'lm-radar', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0, 'raster-opacity': 0.85, 'raster-resampling': 'nearest', 'raster-color-mix': [255, 0, 0, 0], 'raster-color-range': [0, 255], 'raster-color-mix-transition': { duration: 0 }, 'raster-color-range-transition': { duration: 0 }, 'raster-opacity-transition': { duration: 0 } } });
      // NHC wind probabilities under the radar, coloured by percentage
      if (!m.getLayer('lm-wprob-fill')) m.addLayer({ id: 'lm-wprob-fill', type: 'fill', source: 'lm-wprob', layout: { visibility: 'none' }, paint: { 'fill-color': ['step', ['get', 'pct']].concat(['rgba(0,0,0,0)'], ...D().WIND_PROB_SCALE.map(([v, c]) => [v, c])), 'fill-opacity': 0.5 } }, 'lm-radar');
      // SPC outlook under the radar (SPC's own colours), outline and mesoscale discussions above it
      if (!m.getLayer('lm-spc-fill')) m.addLayer({ id: 'lm-spc-fill', type: 'fill', source: 'lm-spc', filter: ['!', ['has', 'hatch']], layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': 0.55 } }, 'lm-radar');
      // SPC's hatched (conditional intensity) areas on top of the probabilities, still under the radar; images re-added after a style change
      if (NS.installHatches) NS.installHatches(m);
      if (!m.getLayer('lm-spc-hatch')) m.addLayer({ id: 'lm-spc-hatch', type: 'fill', source: 'lm-spc', filter: ['has', 'hatch'], layout: { visibility: 'none' }, paint: { 'fill-pattern': ['get', 'hatch'], 'fill-opacity': 1 } }, 'lm-radar');
      add({ id: 'lm-spc-line', type: 'line', source: 'lm-spc', layout: { visibility: 'none' }, paint: { 'line-color': ['get', 'stroke'], 'line-width': 1.6 } });
      add({ id: 'lm-md-line', type: 'line', source: 'lm-md', layout: { visibility: 'none' }, paint: { 'line-color': '#3F8CFF', 'line-width': 2.6, 'line-dasharray': [3, 1.5] } });
      add({ id: 'lm-md-lbl', type: 'symbol', source: 'lm-md', layout: { visibility: 'none', 'symbol-placement': 'point', 'text-field': ['concat', ['get', 'name'], ['case', ['!=', ['get', 'till'], ''], ['concat', '\nUNTIL ', ['get', 'till']], '']], 'text-font': FONT, 'text-size': 13, 'text-allow-overlap': true }, paint: { 'text-color': '#BFD8FF', 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 2 } }, true);
      add({ id: 'lm-counties-line', type: 'line', source: 'lm-counties', layout: { visibility: 'none' }, paint: { 'line-color': '#FFFFFF', 'line-opacity': 0.28, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.3, 8, 0.9] } });
      add({ id: 'lm-perim-fill', type: 'fill', source: 'lm-perim', layout: { visibility: 'none' }, paint: { 'fill-color': '#FF6A1F', 'fill-opacity': 0.35 } });
      add({ id: 'lm-perim-line', type: 'line', source: 'lm-perim', layout: { visibility: 'none' }, paint: { 'line-color': '#FFB15C', 'line-width': 2 } });
      add({ id: 'lm-alerts-fill', type: 'fill', source: 'lm-alerts', layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['>=', ['get', 'rank'], 4], 0.06, 0.05] } });
      add({ id: 'lm-alerts-case', type: 'line', source: 'lm-alerts', layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': ['case', ['>=', ['get', 'rank'], 4], 5.5, 3.5], 'line-opacity': 0.95 } });
      add({ id: 'lm-alerts-line', type: 'line', source: 'lm-alerts', layout: { visibility: 'none', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['>=', ['get', 'rank'], 4], 3.2, 2] } });
      add({ id: 'lm-trop-fill', type: 'fill', source: 'lm-trop', filter: ['==', ['get', 'nhcKind'], 'cone'], layout: { visibility: 'none' }, paint: { 'fill-color': '#E8EDF3', 'fill-opacity': 0.22 } });
      add({ id: 'lm-trop-line', type: 'line', source: 'lm-trop', filter: ['in', ['get', 'nhcKind'], ['literal', ['cone', 'forecastTrack', 'pastTrack']]], layout: { visibility: 'none' },
        paint: { 'line-color': ['match', ['get', 'nhcKind'], 'forecastTrack', '#F2B53D', '#E8EDF3'], 'line-width': ['match', ['get', 'nhcKind'], 'cone', 1.4, 3], 'line-dasharray': ['match', ['get', 'nhcKind'], 'forecastTrack', ['literal', [2, 1.5]], ['literal', [1, 0]]] } });
      add({ id: 'lm-trop-pts', type: 'circle', source: 'lm-trop', filter: ['in', ['get', 'nhcKind'], ['literal', ['forecastPoint', 'pastPoint']]], layout: { visibility: 'none' }, paint: { 'circle-radius': 5, 'circle-color': ['match', ['get', 'nhcKind'], 'forecastPoint', '#F2B53D', '#E8EDF3'], 'circle-stroke-color': '#0C1119', 'circle-stroke-width': 1.2 } });
      // Radar sites: operating stations green, NWS-reported down grey, the selected one ringed and labelled.
      // radar coverage ring of the selected station (its product's real range), then the station pills
      add({ id: 'lm-ring-case', type: 'line', source: 'lm-ring', layout: { visibility: 'none' }, paint: { 'line-color': 'rgba(255,255,255,0.45)', 'line-width': 3.6 } });
      add({ id: 'lm-ring', type: 'line', source: 'lm-ring', layout: { visibility: 'none' }, paint: { 'line-color': '#05080C', 'line-width': 1.6 } });
      add({ id: 'lm-sites', type: 'symbol', source: 'lm-sites', layout: { visibility: 'none', 'text-field': ['get', 'id'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 8, 13],
          'icon-image': ['case', ['==', ['get', 'sel'], 1], 'lm-pill-sel', ['==', ['get', 'down'], 1], 'lm-pill-down', ['==', ['get', 'tdwr'], 1], 'lm-pill-tdwr', 'lm-pill-88d'],
          'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 6, 2, 6], 'symbol-sort-key': ['-', 1, ['get', 'sel']], 'text-padding': 1, 'icon-padding': 1 },
        paint: { 'text-color': ['case', ['all', ['==', ['get', 'tdwr'], 1], ['!=', ['get', 'sel'], 1]], '#14181F', '#FFFFFF'] } });
      add({ id: 'lm-lsr', type: 'circle', source: 'lm-lsr', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 3, 8, 6], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#05080C', 'circle-stroke-width': 1.2 } });
      add({ id: 'lm-ltg', type: 'circle', source: 'lm-ltg', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.6, 8, 3.5], 'circle-color': ['get', 'color'], 'circle-opacity': 0.95 } });
      // Station plots: wind barb (from the direction the wind blows from), temperature (top left), dew point (bottom left).
      add({ id: 'lm-obs', type: 'symbol', source: 'lm-obs', minzoom: 5.5, layout: { visibility: 'none', 'icon-image': ['get', 'barb'], 'icon-rotate': ['get', 'wdir'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true,
        'text-field': ['to-string', ['get', 'tf']], 'text-font': FONT, 'text-size': 14, 'text-anchor': 'bottom-right', 'text-offset': [-0.4, -0.1], 'text-allow-overlap': false, 'symbol-sort-key': ['get', 'tf'] },
        paint: { 'text-color': '#FFD23F', 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 1.6 } });
      add({ id: 'lm-obs-dew', type: 'symbol', source: 'lm-obs', minzoom: 6.5, layout: { visibility: 'none', 'text-field': ['get', 'df'], 'text-font': FONT, 'text-size': 13, 'text-anchor': 'top-right', 'text-offset': [-0.4, 0.1] },
        paint: { 'text-color': '#7E8CFF', 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 1.6 } });
      // Storm tracks: past track (dashed), forecast track with 15-minute cross ticks, current cell.
      add({ id: 'lm-trk-case', type: 'line', source: 'lm-trk', filter: ['in', ['get', 'kind'], ['literal', ['forecast', 'tick']]], layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-color': '#05080C', 'line-width': 4, 'line-opacity': 0.7 } });
      add({ id: 'lm-trk-line', type: 'line', source: 'lm-trk', filter: ['in', ['get', 'kind'], ['literal', ['forecast', 'tick']]], layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': 2 } });
      add({ id: 'lm-trk-past', type: 'line', source: 'lm-trk', filter: ['==', ['get', 'kind'], 'past'], layout: { visibility: 'none' }, paint: { 'line-color': '#FFFFFF', 'line-width': 1.4, 'line-dasharray': [2, 2], 'line-opacity': 0.8 } });
      add({ id: 'lm-hot', type: 'circle', source: 'lm-hot', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['interpolate', ['linear'], ['get', 'frp'], 0, 1.6, 100, 3.5], 9, ['interpolate', ['linear'], ['get', 'frp'], 0, 3.5, 100, 8]],
        'circle-color': ['case', ['<', ['coalesce', ['get', 'age'], 99], 6], '#FF2A00', ['<', ['coalesce', ['get', 'age'], 99], 12], '#FF8C00', '#FFD24D'], 'circle-stroke-color': 'rgba(5,8,12,0.7)', 'circle-stroke-width': 0.6, 'circle-opacity': 0.95 } }, true);
      // AlertWest cameras: wildfire networks orange, DOT / FAA cameras blue, offline grey; names from zoom 9
      add({ id: 'lm-awc', type: 'circle', source: 'lm-awc', layout: { visibility: 'none', 'circle-sort-key': ['get', 'fire'] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['==', ['get', 'fire'], 1], 2.6, 1.6], 9, ['case', ['==', ['get', 'fire'], 1], 6.5, 4.5]],
        'circle-color': ['case', ['==', ['get', 'off'], 1], '#5A6577', ['==', ['get', 'fire'], 1], '#FF7B39', '#58A6FF'], 'circle-stroke-color': '#05080C', 'circle-stroke-width': 1, 'circle-opacity': ['case', ['==', ['get', 'off'], 1], 0.6, 0.95] } }, true);
      add({ id: 'lm-awc-lbl', type: 'symbol', source: 'lm-awc', minzoom: 9, filter: ['==', ['get', 'fire'], 1], layout: { visibility: 'none', 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#FFC9A8', 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 1.6 } }, true);
      add({ id: 'lm-riv', type: 'circle', source: 'lm-riv', layout: { visibility: 'none', 'circle-sort-key': ['get', 'rank'] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4.5, 9, 8], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#05080C', 'circle-stroke-width': 1.4 } }, true);
      add({ id: 'lm-meso', type: 'circle', source: 'lm-meso', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 5, 9, 11], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ['case', ['==', ['get', 'level'], 'low'], '#FFD400', '#FFFFFF'], 'circle-stroke-width': ['case', ['==', ['get', 'level'], 'low'], 3.2, 2] } }, true);
      add({ id: 'lm-meso-lbl', type: 'symbol', source: 'lm-meso', layout: { visibility: 'none', 'text-field': 'MESO', 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1.6], 'text-allow-overlap': true }, paint: { 'text-color': '#FFD400', 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 2 } }, true);
      add({ id: 'lm-trk-pt', type: 'circle', source: 'lm-trk', filter: ['in', ['get', 'kind'], ['literal', ['cell', 'pastPoint']]], layout: { visibility: 'none' }, paint: { 'circle-radius': ['case', ['==', ['get', 'kind'], 'cell'], 5, 2], 'circle-color': '#FFFFFF', 'circle-stroke-color': '#05080C', 'circle-stroke-width': 1.2 } });
      // Top of the stack: incidents, the selected warning / incident, annotations, drawing draft.
      add({ id: 'lm-fires', type: 'circle', source: 'lm-fires', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, ['case', ['==', ['get', 'big'], 1], 5, 3], 9, ['case', ['==', ['get', 'big'], 1], 10, 6]], 'circle-color': '#FF5A1F', 'circle-stroke-color': '#FFF3E0', 'circle-stroke-width': 1.5 } }, true);
      add({ id: 'lm-fires-lbl', type: 'symbol', source: 'lm-fires', filter: ['==', ['get', 'big'], 1], minzoom: 5, layout: { visibility: 'none', 'text-field': ['upcase', ['get', 'name']], 'text-font': FONT, 'text-size': 13, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#FFD9C2', 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 1.6 } }, true);
      add({ id: 'lm-focus-case', type: 'line', source: 'lm-focus', paint: { 'line-color': '#05080C', 'line-width': 8, 'line-opacity': 0.9 } }, true);
      add({ id: 'lm-focus-line', type: 'line', source: 'lm-focus', paint: { 'line-color': '#FFFFFF', 'line-width': 3.5 } }, true);
      add({ id: 'lm-focus-pt', type: 'circle', source: 'lm-focus', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 18, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 3 } }, true);
      if (!m.hasImage('lm-arrowhead')) { const N = 64, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.beginPath(); x.moveTo(N / 2, 4); x.lineTo(N - 8, N - 8); x.lineTo(N / 2, N - 20); x.lineTo(8, N - 8); x.closePath(); x.fill(); m.addImage('lm-arrowhead', x.getImageData(0, 0, N, N), { sdf: true, pixelRatio: 2 }); }
      const P = ['==', ['geometry-type'], 'Polygon'], Ln = ['==', ['geometry-type'], 'LineString'], Pt = ['==', ['geometry-type'], 'Point'];
      add({ id: 'lm-ann-fill', type: 'fill', source: 'lm-ann', filter: ['all', P, ['==', ['get', 'kind'], 'area']], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.25 } }, true);
      add({ id: 'lm-ann-case', type: 'line', source: 'lm-ann', filter: ['any', P, Ln], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#05080C', 'line-width': ['+', ['get', 'width'], 3], 'line-opacity': 0.75 } }, true);
      add({ id: 'lm-ann-line', type: 'line', source: 'lm-ann', filter: ['any', P, Ln], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-dasharray': ['case', ['==', ['get', 'kind'], 'measure'], ['literal', [2, 1.2]], ['literal', [1, 0]]] } }, true);
      add({ id: 'lm-ann-head', type: 'symbol', source: 'lm-ann', filter: ['==', ['get', 'kind'], 'arrowhead'], layout: { 'icon-image': 'lm-arrowhead', 'icon-size': ['/', ['+', ['get', 'width'], 6], 9], 'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-color': ['get', 'color'], 'icon-halo-color': '#05080C', 'icon-halo-width': 1.5 } }, true);
      add({ id: 'lm-ann-pt', type: 'circle', source: 'lm-ann', filter: ['all', Pt, ['==', ['get', 'kind'], 'marker']], paint: { 'circle-radius': ['+', ['get', 'width'], 6], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2.5 } }, true);
      add({ id: 'lm-ann-text', type: 'symbol', source: 'lm-ann', filter: ['all', ['has', 'text'], ['!=', ['get', 'kind'], 'arrowhead']], layout: { 'text-field': ['get', 'text'], 'text-font': FONT, 'text-size': ['case', ['==', ['get', 'kind'], 'label'], 26, 18],
        'symbol-placement': ['case', ['==', ['get', 'kind'], 'measure'], 'line-center', 'point'], 'text-anchor': ['case', ['==', ['get', 'kind'], 'marker'], 'top', 'center'], 'text-offset': ['case', ['==', ['get', 'kind'], 'marker'], ['literal', [0, 1.1]], ['literal', [0, 0]]],
        'text-allow-overlap': true, 'text-ignore-placement': true, 'text-max-width': 14 }, paint: { 'text-color': ['case', ['==', ['get', 'kind'], 'label'], ['get', 'color'], '#FFFFFF'], 'text-halo-color': 'rgba(5,8,12,0.95)', 'text-halo-width': 2 } }, true);
      add({ id: 'lm-draft-line', type: 'line', source: 'lm-draft', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['coalesce', ['get', 'color'], '#FFFFFF'], 'line-width': ['coalesce', ['get', 'width'], 3], 'line-dasharray': [1.5, 1] } }, true);
      add({ id: 'lm-draft-pt', type: 'circle', source: 'lm-draft', filter: Pt, paint: { 'circle-radius': 5, 'circle-color': '#FFFFFF' } }, true);
      this._radarKey = null; this._rcKey = null; this._smokeKey = null; this._slotKey = []; (this._sweeps || []).forEach(l => { if (!m.getLayer(l.id)) { try { m.addLayer(l, 'lm-counties-line'); } catch (e) {} } }); this._dataKeys = {}; this._data = {}; this._alertKey = null;
      if (this.state) this._applyAll();
    }
    _vis(ids, on) { ids.forEach(id => { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }); }
    _applyAll() { if (!this.map || !this.state || !this.map.getLayer('lm-radar')) return; this._applyBase(); this._applyData(); this._applyAnn(); this._radar(true); }
    _applyBase() {
      const m = this.map, s = this.state, layers = (m.getStyle() || {}).layers || [];
      S().LAYERS.filter(l => l.base).forEach(l => { const t = (NS.STYLE_TOGGLES || []).find(x => x.id === l.base); if (!t) return;
        layers.forEach(x => { if (!/^lm-/.test(x.id) && t.re.test(x.id)) { try { m.setLayoutProperty(x.id, 'visibility', s.layers[l.key].on ? 'visible' : 'none'); } catch (e) {} } }); });
    }
    _set(src, key, data) { if (this._dataKeys[src] === key) return; const so = this.map.getSource(src); if (!so) return; so.setData(data || EMPTY); this._dataKeys[src] = key; (this._data = this._data || {})[src] = data || EMPTY; }
    _applyData() {
      const m = this.map, s = this.state; if (!m || !s || !m.getLayer('lm-radar')) return;
      const L = k => s.layers[k].on, F = D().feeds, now = this.now();
      this._vis(['lm-counties-line'], L('counties')); if (L('counties') && F.counties.data) this._set('lm-counties', F.counties.fetchedAt, F.counties.data);
      this._vis(['lm-perim-fill', 'lm-perim-line'], L('perimeters')); if (L('perimeters') && F.perimeters.data) { this._set('lm-perim', F.perimeters.fetchedAt, F.perimeters.data); m.setPaintProperty('lm-perim-fill', 'fill-opacity', 0.45 * s.layers.perimeters.opacity); }
      this._vis(['lm-trop-fill', 'lm-trop-line', 'lm-trop-pts'], L('tropical')); if (L('tropical') && F.tropical.data) this._set('lm-trop', F.tropical.fetchedAt, F.tropical.data);
      this._vis(['lm-sites'], L('radarSites')); this._ring();
      if (L('radarSites') && F.stations.data) { const sel = s.radar.source === 'site' ? this.siteId() : null;
        this._set('lm-sites', F.stations.fetchedAt + '|' + sel, { type: 'FeatureCollection', features: F.stations.data.map(x => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x.lon, x.lat] },
          properties: { id: x.id, name: x.name, type: x.type, tdwr: x.type === 'tdwr' ? 1 : 0, down: x.down ? 1 : 0, sel: x.id === sel ? 1 : 0 } })) }); }
      this._vis(['lm-lsr'], L('lsr')); if (L('lsr') && F.lsr.data) this._set('lm-lsr', F.lsr.fetchedAt, F.lsr.data);
      this._vis(['lm-obs', 'lm-obs-dew'], L('obs'));
      const sk = this._sigKey(), scopeChanged = sk !== this._sigScope; this._sigScope = sk;
      this._vis(['lm-trk-case', 'lm-trk-line', 'lm-trk-past', 'lm-trk-pt'], L('stormTracks')); if (L('stormTracks')) this._tracks(scopeChanged); if (L('obs') && F.obs.data) this._set('lm-obs', F.obs.fetchedAt, F.obs.data);
      this._vis(['lm-hot'], L('hotspots')); if (L('hotspots') && F.hotspots.data) this._set('lm-hot', F.hotspots.fetchedAt, F.hotspots.data);
      this._vis(['lm-riv'], L('rivers')); if (L('rivers') && F.rivers.data) this._set('lm-riv', F.rivers.fetchedAt, F.rivers.data);
      this._vis(['lm-awc', 'lm-awc-lbl'], L('awcams')); if (L('awcams') && F.awcams.data) this._set('lm-awc', F.awcams.fetchedAt, F.awcams.data);
      const wpF = L('windProb') && D().windProbFeed(s.windProb.kt); this._vis(['lm-wprob-fill'], L('windProb'));
      if (wpF && wpF.data) { this._set('lm-wprob', wpF.id + wpF.fetchedAt, wpF.data); m.setPaintProperty('lm-wprob-fill', 'fill-opacity', 0.5 * s.layers.windProb.opacity); }
      this._smoke();
      this._vis(['lm-meso', 'lm-meso-lbl'], L('mesos')); if (L('mesos')) this._mesos(scopeChanged);
      const spcF = L('spc') && D().spcFeed(s.spc.day, s.spc.type); this._vis(['lm-spc-fill', 'lm-spc-hatch', 'lm-spc-line'], L('spc'));
      if (spcF && spcF.data) { this._set('lm-spc', spcF.id + spcF.fetchedAt, spcF.data); m.setPaintProperty('lm-spc-fill', 'fill-opacity', 0.55 * s.layers.spc.opacity); m.setPaintProperty('lm-spc-hatch', 'fill-opacity', Math.min(1, s.layers.spc.opacity / 0.85)); }
      this._vis(['lm-md-line', 'lm-md-lbl'], L('spcMd')); if (L('spcMd') && F.spcMd.data) this._set('lm-md', F.spcMd.fetchedAt, F.spcMd.data);
      this._vis(['lm-fires', 'lm-fires-lbl'], L('fires')); if (F.fires.data) { this._set('lm-fires', F.fires.fetchedAt, F.fires.data); this._follow(); }
      this._vis(['lm-ltg'], L('lightning'));
      if (L('lightning') && F.lightning.data) {   // age bands recomputed each refresh; flashes older than 15 min dropped
        const k = F.lightning.fetchedAt + '|' + Math.floor(now / 30000);
        if (this._dataKeys['lm-ltg'] !== k) this._set('lm-ltg', k, { type: 'FeatureCollection', features: F.lightning.data.features.map(f => { const a = (now - f.properties.t) / 60000; return a > 15 ? null : { type: 'Feature', geometry: f.geometry, properties: { color: a < 2 ? '#FFFFFF' : a < 5 ? '#FFE14D' : a < 10 ? '#FF9F1C' : '#FF4D2E' } }; }).filter(Boolean) });
      }
      // alerts (only types switched on; expired alerts dropped)
      const events = D().eventsFor(s.layers), anyAlerts = events === null || events.length;
      this._vis(['lm-alerts-fill', 'lm-alerts-case', 'lm-alerts-line'], !!anyAlerts);
      if (F.alerts.data && (anyAlerts || s.selected.warning)) {
        const key = F.alerts.fetchedAt + '|' + JSON.stringify(events) + '|' + Math.floor(now / 60000);
        if (this._alertKey !== key) { this._alertKey = key; const my = key;
          D().alertFeatures(anyAlerts ? events : []).then(fc => { if (this._alertKey !== my || this.destroyed) return; this.alertNotes = fc.notes; this._set('lm-alerts', my, fc); this._focus(); if (this.ov) this.ov.update(); }); }
      }
      this._satellite(); this._focus();
    }
    /* Smoke forecast: NOAA ImageServer tiles for the current hour (a raster source rebuilt when the hour changes), above satellite, under radar. */
    _smoke() {
      const m = this.map, s = this.state, on = s.layers.smoke.on, d = on && D().feeds.smoke.data, key = d ? d.tiles : null;
      if (key !== this._smokeKey) {
        if (m.getLayer('lm-smoke')) m.removeLayer('lm-smoke'); if (m.getSource('lm-smoke')) m.removeSource('lm-smoke');
        if (key) { m.addSource('lm-smoke', { type: 'raster', tiles: [key], tileSize: 256, maxzoom: 9 }); m.addLayer({ id: 'lm-smoke', type: 'raster', source: 'lm-smoke', paint: { 'raster-fade-duration': 0, 'raster-opacity': 0.8 } }, m.getLayer('lm-wprob-fill') ? 'lm-wprob-fill' : 'lm-radar'); }
        this._smokeKey = key;
      }
      if (key && m.getLayer('lm-smoke')) m.setPaintProperty('lm-smoke', 'raster-opacity', 0.8 * s.layers.smoke.opacity);
    }
    _satellite() {
      const m = this.map, s = this.state, on = s.layers.satellite.on, f = on && D().satFeed(s.satellite.product), d = f && f.data;
      const key = on && d ? d.tiles : null;
      if (key !== this._satKey) {
        if (m.getLayer('lm-sat')) m.removeLayer('lm-sat'); if (m.getSource('lm-sat')) m.removeSource('lm-sat');
        if (key) { m.addSource('lm-sat', { type: 'raster', tiles: [d.tiles], tileSize: 256, maxzoom: d.maxzoom }); m.addLayer({ id: 'lm-sat', type: 'raster', source: 'lm-sat', paint: { 'raster-fade-duration': 0 } }, 'lm-radar'); }
        this._satKey = key;
      }
      if (m.getLayer('lm-sat')) m.setPaintProperty('lm-sat', 'raster-opacity', s.layers.satellite.opacity);
    }
    /* Selected warning outline (official polygon / zones) or incident ring. An expired warning loses its outline. */
    _focus() {
      const s = this.state, w = s.selected.warning, i = s.selected.incident, feats = [];
      if (w && !(w.expires && Date.parse(w.expires) <= this.now())) {
        const data = this._data && this._data['lm-alerts'];
        const fs = (data ? data.features : []).filter(f => f.properties.id === w.id);
        if (fs.length) fs.forEach(f => feats.push({ type: 'Feature', geometry: f.geometry, properties: {} }));
        else { const a = (D().feeds.alerts.data || []).find(x => x.id === w.id); if (a && a.geometry) feats.push({ type: 'Feature', geometry: a.geometry, properties: {} }); }
      }
      if (i) { const f = this.incident(); const c = f ? f.geometry.coordinates : i.center; if (c) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: {} }); }
      this._set('lm-focus', JSON.stringify([w && w.id, i && i.id, feats.length, D().feeds.alerts.fetchedAt, D().feeds.fires.fetchedAt]), { type: 'FeatureCollection', features: feats });
    }
    incident() { const i = this.state && this.state.selected.incident, d = D().feeds.fires.data; return i && d ? d.features.find(f => f.properties.id === i.id) : null; }
    /* Follow the selected incident: re-centre when its reported location moves (data permitting). */
    _follow() {
      const s = this.state; if (!s.selected.follow || !s.selected.incident || !this.opts.follow) return;
      const f = this.incident(); if (!f) return; const c = f.geometry.coordinates, cur = this.map.getCenter();
      if (S().distKm([cur.lng, cur.lat], c) > 1) this.map.easeTo({ center: c, duration: 1500 });
    }
    _applyAnn() {
      const fs = []; this.state.annotations.features.forEach(f => { fs.push(f);
        if (f.properties.kind === 'arrow' && f.geometry.coordinates.length > 1) fs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: f.geometry.coordinates[f.geometry.coordinates.length - 1] }, properties: { kind: 'arrowhead', heading: f.properties.heading || 0, color: f.properties.color, width: f.properties.width } }); });
      this._set('lm-ann', JSON.stringify(this.state.annotations), { type: 'FeatureCollection', features: fs });
    }
    setDraft(fc) { const so = this.map && this.map.getSource('lm-draft'); if (so) so.setData(fc || EMPTY); }

    /* ---------- radar ---------- */
    /* Mosaic: the operating WSR-88Ds whose coverage reaches the view, nearest the centre first (at most MOSAIC_MAX). */
    mosaicSites() {
      const st = D().feeds.stations.data; if (!st || !this.map) return [];
      const b = this.map.getBounds(), c = this.map.getCenter(), w = b.getWest() - 2.5, e = b.getEast() + 2.5, so = b.getSouth() - 2, n = b.getNorth() + 2;
      const key = [w, e, so, n].map(x => x.toFixed(1)).join() + '|' + D().feeds.stations.fetchedAt;
      if (this._msKey === key) return this._ms;
      const k = Math.cos(c.lat * Math.PI / 180);
      this._ms = st.filter(x => x.type === 'wsr88d' && !x.down && x.lat >= so && x.lat <= n && x.lon >= w && x.lon <= e)
        .sort((a, b2) => ((a.lon - c.lng) * k) ** 2 + (a.lat - c.lat) ** 2 - (((b2.lon - c.lng) * k) ** 2 + (b2.lat - c.lat) ** 2)).slice(0, MOSAIC_MAX);
      this._msKey = key; this._msCapped = this._ms.length === MOSAIC_MAX;
      return this._ms;
    }
    radarFrames() {
      const s = this.state; if (!s || !s.layers.radar.on) return null;
      if (s.radar.source === 'mosaic') {
        const sites = this.mosaicSites(); if (!sites.length) return { error: D().feeds.stations.error || (D().feeds.stations.data ? 'No operating radar covers this view' : null), loading: !D().feeds.stations.data, feed: D().feeds.stations };
        const feeds = sites.map(x => ({ site: x, f: D().siteFeed(x.id, s.radar.product) })), ready = feeds.filter(x => x.f.data && x.f.data.scans.length);
        if (!ready.length) { const err = feeds.every(x => x.f.error) ? feeds[0].f.error : null; return { error: err, loading: !err, feed: feeds[0].f }; }
        // Shared frame times: the newest scan of any radar, then back in steps; each radar shows its newest scan at or
        // before the frame time (within tolerance), so a loop moves all radars together.
        const hourly = s.radar.product === 'rain3h', step = (hourly ? 60 : 5) * 60000, tol = (hourly ? 75 : 11) * 60000, n = hourly ? 6 : 12;
        const latest = Math.max(...ready.map(x => x.f.data.scans[x.f.data.scans.length - 1].time)), frames = [];
        for (let i = n - 1; i >= 0; i--) frames.push({ id: 'T' + (latest - i * step), time: latest - i * step });
        const pick = (x, T) => { const sc = x.f.data && x.f.data.scans; if (!sc) return null; let best = null; for (const q of sc) if (q.time <= T + 30000 && q.time >= T - tol) best = q; return best; };
        return { kind: 'l3mosaic', feed: ready[0].f, frames, sites: feeds, pick, capped: this._msCapped, stale: Date.now() - latest > (hourly ? 90 : 20) * 60000 };
      }
      if (s.radar.source === 'future') {
        const f = D().feeds[s.radar.model] || D().feeds.hrrr, mname = S().futureModelName(s.radar); if (f.unconfigured) return { error: 'Future radar needs modelFrames in config.json', feed: f };
        if (!f.data) return { error: f.error, loading: !f.error, feed: f };
        // From the hour before now, as many forecast hours as the loop length (frames on the hour, model valid times).
        const now = this.now(), all = f.data.frames.filter(x => x.time >= now - 3600000), frames = all.slice(0, Math.max(2, s.radar.frames));
        if (!frames.length) return { error: 'The newest ' + mname + ' run on AWS has no forecast hours left', feed: f };
        return { kind: 'future', model: mname, feed: f, frames, run: f.data.run, coords: f.data.coordinates, encoding: f.data.encoding, stale: now - f.data.run > ((D().FUTURE_MODELS[s.radar.model] || D().FUTURE_MODELS.hrrr).staleH) * 3600000 };
      }
      const site = this.siteId(); if (!site) return { error: D().feeds.stations.error || (D().feeds.stations.data ? 'No radar station selected' : null), loading: !D().feeds.stations.data, feed: D().feeds.stations };
      const f = D().siteFeed(site, s.radar.product, s.radar.tilt); if (!f.data) return { error: f.error, loading: !f.error, feed: f, site };
      return { kind: 'site', feed: f, site, station: f.data.site, frames: f.data.scans.map(x => ({ id: x.key, time: x.time })), stale: Date.now() - f.data.scans[f.data.scans.length - 1].time > (s.radar.product === 'rain3h' ? 90 : 20) * 60000 };
    }
    _tick() { if (this.state && this.state.layers.radar.on) this._radar(false); if (this.ov && Date.now() - (this._ovT || 0) > 1000) { this._ovT = Date.now(); this.ov.clock(); } }
    /* Coverage ring around the selected single-site radar: radius = the decoded product's last gate (230 km until a scan is in). */
    _ring() {
      const m = this.map, s = this.state; if (!m || !m.getSource('lm-ring')) return;
      const on = s.layers.radarSites.on && s.layers.radar.on && s.radar.source === 'site', st = on && D().feeds.stations.data, site = st && st.find(x => x.id === this.siteId());
      this._vis(['lm-ring-case', 'lm-ring'], !!site);
      if (!site) return;
      const sw = this.scanMeta && this.scanMeta.sweep, km = sw ? (sw.firstGate + sw.gates) * sw.gateKm : 230, key = site.id + '|' + Math.round(km);
      if (this._dataKeys['lm-ring'] === key) return;
      const k = Math.cos(site.lat * Math.PI / 180), ring = [];
      for (let a = 0; a <= 360; a += 3) { const r = a * Math.PI / 180; ring.push([site.lon + km * Math.sin(r) / (111.32 * k), site.lat + km * Math.cos(r) / 111.32]); }
      this._set('lm-ring', key, { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: ring }, properties: { id: site.id, km } }] });
    }
    /* Reflectivity gate filter on a sweep layer: dBZ products only (other products always unfiltered). */
    _gate(l, img) {
      const g = this.state.radar.gate, dbz = img && [153, 180, 94, 19].includes(img.productCode);
      if (dbz && S().gateActive(this.state.radar)) l.setValueRange(g.min > -30 ? g.min : null, g.max < 90 ? g.max : null); else l.setValueRange(null, null);
    }
    /* A pool of GPU sweep layers ('lm-sweep-<i>'), just above the radar image and under every data layer; slot i + 1 draws over slot i. */
    _slot(i) {
      const m = this.map; this._sweeps = this._sweeps || [];
      while (this._sweeps.length <= i) this._sweeps.push(NS.RadarSweep.create('lm-sweep-' + this._sweeps.length));
      for (let k = 0; k <= i; k++) if (!m.getLayer(this._sweeps[k].id)) { try { m.addLayer(this._sweeps[k], m.getLayer('lm-counties-line') ? 'lm-counties-line' : undefined); } catch (e) { this._sweepErr = e.message; } }
      return this._sweeps[i];
    }
    _clearSlots(from) { (this._sweeps || []).forEach((l, k) => { if (k >= from) { l.setSweep(null); if (this._slotKey) this._slotKey[k] = null; } }); }
    _radar(force) {
      const m = this.map, s = this.state; if (!m || !m.getLayer('lm-radar')) return;
      const R = this.rf = this.radarFrames();
      if (!R || R.kind !== 'future') this._vis(['lm-radar'], false);
      if (!R || !R.frames) { this._clearSlots(0); this.frameShown = null; return; }
      const times = R.frames.map(f => new Date(f.time).toISOString()), idx = S().frameIndex(s.radar, times, this.now());
      const want = R.frames[idx]; this.frameWanted = want; this._slotKey = this._slotKey || [];
      const op = s.layers.radar.opacity;
      if (s.radar.playing) this._prefetch(R);
      if (R.kind === 'future') {
        this._clearSlots(0);
        if (this._radarKey === want.url && !force && this._gateKey === JSON.stringify(s.radar.gate)) { this.map.setPaintProperty('lm-radar', 'raster-opacity', op); return; }
        this._gateKey = JSON.stringify(s.radar.gate);
        this._radarKey = want.url; const rcx = D().hrrrRasterColor(R.encoding, this.state.radar.gate), rc = JSON.stringify(rcx);
        if (this._rcKey !== rc) { this.map.setPaintProperty('lm-radar', 'raster-color', rcx); this._rcKey = rc; }
        const src = this.map.getSource('lm-radar'); try { src.updateImage({ url: want.url, coordinates: R.coords }); } catch (e) { this.radarError = e.message; return; }
        this.map.setPaintProperty('lm-radar', 'raster-resampling', 'linear'); this.map.setPaintProperty('lm-radar', 'raster-opacity', op);
        this._vis(['lm-radar'], true); this.frameShown = want; this.scanMeta = null; this.radarError = null; if (this.ov) this.ov.radar();
        return;
      }
      this._radarKey = null;
      if (R.kind === 'site') {
        const key = want.id; this._clearSlots(1);
        if (this._slotKey[0] === key && !force) { const l = this._slot(0); l.setOpacity(op); this._gate(l, this.scanMeta); return; }
        this._slotKey[0] = key;
        D().scanImage(key).then(img => { if (this._slotKey[0] !== key || this.destroyed) return; const l = this._slot(0); l.setOpacity(this.state.layers.radar.opacity); this._gate(l, img); l.setSweep(img.sweep || null);
          this.frameShown = want; this.scanMeta = img; this.radarError = null; this._ring(); if (this._sigKey() !== this._sigScope) this._applyData(); if (this.ov) this.ov.radar(); },
          e => { if (this._slotKey[0] === key) { this.radarError = e.message; this._slotKey[0] = null; } });
        return;
      }
      // Mosaic: farthest radar in slot 0, nearest in the top slot.
      const order = R.sites.slice().reverse(); this._clearSlots(order.length); let shown = 0;
      order.forEach((x, k) => {
        const sc = R.pick(x, want.time), key = sc ? sc.key : null;
        if (this._slotKey[k] === key && !force) { if (key) { const l = this._slot(k); l.setOpacity(op); this._gate(l, this._slotImg && this._slotImg[k]); shown++; } return; }
        this._slotKey[k] = key; if (!key) { if (this._sweeps && this._sweeps[k]) this._sweeps[k].setSweep(null); return; }
        D().scanImage(key).then(img => { if (this._slotKey[k] !== key || this.destroyed) return; const l = this._slot(k); (this._slotImg = this._slotImg || [])[k] = img; l.setOpacity(this.state.layers.radar.opacity); this._gate(l, img); l.setSweep(img.sweep || null); if (this.ov) this.ov.radar(); }, () => {});
      });
      this.frameShown = want; this.scanMeta = null; this.radarError = null;
    }
    /* Playing: decode the loop's scans in the background (mosaic loops are limited to the radars' scans in the loop). */
    _prefetch(R) {
      const keys = []; const loop = R.frames.slice(Math.max(0, R.frames.length - this.state.radar.frames));
      if (R.kind === 'future') { const k = R.frames.map(f => f.url).join(); if (this._pref === k) return; this._pref = k; R.frames.forEach(f => { const im = new Image(); im.crossOrigin = 'anonymous'; im.src = f.url; }); return; }
      if (R.kind === 'site') loop.forEach(f => keys.push(f.id)); else loop.forEach(f => R.sites.forEach(x => { const sc = R.pick(x, f.time); if (sc) keys.push(sc.key); }));
      const k = keys.join(); if (this._pref === k) return; this._pref = k;
      (async () => { for (const key of keys) { if (this._pref !== k || this.destroyed) return; try { await D().scanImage(key); } catch (e) {} await new Promise(r => setTimeout(r, 20)); } })();
    }
    _show(url, coords, rasterColor, frame, img) {
      const m = this.map, src = m.getSource('lm-radar'); if (!src) return;
      try { src.updateImage({ url, coordinates: coords }); } catch (e) { return; }
      if (rasterColor) { if (this._rcKey !== rasterColor) { m.setPaintProperty('lm-radar', 'raster-color', rasterColor); this._rcKey = rasterColor; } m.setPaintProperty('lm-radar', 'raster-resampling', 'linear'); }
      else { if (this._rcKey) { m.setPaintProperty('lm-radar', 'raster-color', null); this._rcKey = null; } m.setPaintProperty('lm-radar', 'raster-resampling', 'nearest'); }
      m.setPaintProperty('lm-radar', 'raster-opacity', this.state.layers.radar.opacity);
      this._vis(['lm-radar'], true); this.frameShown = frame; this.scanMeta = img || null; this.radarError = null;
      if (this.ov) this.ov.radar();
    }

    /* ---------- picking ---------- */
    _pick(e) {
      const m = this.map, ls = ['lm-awc', 'lm-sites', 'lm-meso', 'lm-trk-pt', 'lm-riv', 'lm-lsr', 'lm-hot', 'lm-md-line', 'lm-fires', 'lm-alerts-fill', 'lm-ann-line', 'lm-ann-pt', 'lm-ann-text', 'lm-ann-fill'].filter(id => m.getLayer(id) && m.getLayoutProperty(id, 'visibility') !== 'none');
      const f = m.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ls })[0];
      this.opts.onPick(f ? { layer: f.layer.id, props: f.properties, geometry: f.geometry } : null, e.lngLat);
    }
    /* Storm tracks for the current view (NEXRAD NST from AWS): refreshed every 2 minutes and when the view moves. */
    _tracks(force) {
      if (this._trkBusy) { if (force) this._trkAgain = true; return; }   // the view moved during a load: load again for the new view
      if (!force && Date.now() - (this._trkAt || 0) < 120000) return;
      this._trkBusy = true; this._trkAt = Date.now();
      const b = this.map.getBounds(), c = this.map.getCenter();
      NS.StormTracks.fetch(this._sigView())
        .then(fc => { if (this.destroyed) return; this.tracksAt = Date.now(); this.tracksError = null; this._set('lm-trk', 'trk' + this.tracksAt, fc); },
          e => { this.tracksError = e.message; })
        .finally(() => { this._trkBusy = false; if (this._trkAgain && !this.destroyed) { this._trkAgain = false; this._tracks(true); } });
    }
    /* Storm tracks / mesocyclones scope: a selected single-site radar shows only its own detections, inside its ring. */
    _sigView() {
      const b = this.map.getBounds(), c = this.map.getCenter(), s = this.state, v = { bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], center: [c.lng, c.lat] };
      if (s.layers.radar.on && s.radar.source === 'site' && this.siteId()) { const sw = this.scanMeta && this.scanMeta.sweep; v.site = this.siteId(); v.rangeKm = sw ? (sw.firstGate + sw.gates) * sw.gateKm : 230; }
      return v;
    }
    _sigKey() { const v = this._sigView(); return v.site ? v.site + '|' + Math.round(v.rangeKm) : 'all'; }
    /* Mesocyclones near the view (NEXRAD MDA, Level 3 NMD from AWS): every 2 minutes and when the view moves. */
    _mesos(force) {
      if (this._mesoBusy) { if (force) this._mesoAgain = true; return; }
      if (!force && Date.now() - (this._mesoAt || 0) < 120000) return;
      this._mesoBusy = true; this._mesoAt = Date.now();
      const b = this.map.getBounds(), c = this.map.getCenter();
      NS.StormTracks.fetchMesos(this._sigView())
        .then(fc => { if (this.destroyed) return; this.mesosAt = Date.now(); this.mesosError = null; this._set('lm-meso', 'meso' + this.mesosAt, fc); }, e => { this.mesosError = e.message; })
        .finally(() => { this._mesoBusy = false; if (this._mesoAgain && !this.destroyed) { this._mesoAgain = false; this._mesos(true); } });
    }
    /* Details of a storm report in a popup on this map (operator screens only; never on the output). */
    showReport(p, ll) {
      if (this._popup) this._popup.remove();
      const T = v => v ? new Date(typeof v === 'number' || /^\d+$/.test(v) ? +v : v).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
      const pop = html => { this._popup = new mapboxgl.Popup({ closeButton: true, maxWidth: '320px', className: 'lm-popup' }).setLngLat(ll).setHTML(html).addTo(this.map); };
      if (p.kind === 'cell') return pop('<div class="lm-pop"><b>Storm cell ' + esc(p.cellId || '') + '</b>' + (p.moveDir != null && p.moveDir !== '' && p.moveDir !== 'null' ? ' · moving ' + esc(['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(((+p.moveDir + 180) % 360) / 22.5) % 16]) + ' at ' + esc(Math.round(p.speedKt * 1.15078)) + ' mph' : ' · new cell, no motion yet') + '<div>Forecast track: ' + esc(p.forecastSteps || 0) + ' × 15 min</div><div class="lm-pop-t">' + esc(p.siteId || '') + ' storm tracking · ' + esc(T(p.time)) + '</div></div>');
      if (p.status && p.river !== undefined) return pop('<div class="lm-pop"><b style="color:' + esc(p.color) + '">' + esc(D().RIVER_NAMES[p.status] || p.status) + '</b><div>' + esc(p.name || '') + (p.river ? ' · ' + esc(p.river) : '') + '</div><div>Stage ' + esc(p.obs) + ' ' + esc(p.units || '') + (p.flood ? ' · flood stage ' + esc(p.flood) : '') + (p.moderate ? ' · moderate ' + esc(p.moderate) : '') + (p.major ? ' · major ' + esc(p.major) : '') + '</div>' + (p.url ? '<div><a href="' + esc(p.url) + '" target="_blank" rel="noopener">Hydrograph (NWS)</a></div>' : '') + '<div class="lm-pop-t">' + esc(p.id || '') + ' · observed ' + esc(p.obstime || '') + ' · NWS</div></div>');
      if (p.frp !== undefined && p.conf !== undefined) return pop('<div class="lm-pop"><b style="color:#FF8C00">Satellite fire hotspot</b><div>Fire radiative power ' + esc(Math.round(p.frp * 10) / 10) + ' MW · confidence ' + esc(p.conf) + '</div><div class="lm-pop-t">VIIRS ' + esc(p.sat) + ' · ' + esc(T(p.t)) + ' (' + esc(p.age) + ' h ago) · a heat detection, not a confirmed fire</div></div>');
      if (p.kind === 'meso' || /^MD /.test(p.name || '')) {
        const t = p.time ? new Date(p.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
        const html = p.kind === 'meso'
          ? '<div class="lm-pop"><b style="color:#FFD400">Mesocyclone ' + esc(p.id || '') + '</b>' + (p.rank ? ' · strength rank ' + esc(p.rank) : '') + '<div>' + (p.level === 'low' ? 'Low-level (base ≤ 1 km or below the lowest beam)' : 'Elevated') + (p.maxRv ? ' · max rotational velocity ' + esc(p.maxRv) + ' kt' : '') + (p.tvs === true || p.tvs === 'true' ? ' · TVS' : '') + '</div><div class="lm-pop-t">' + esc(p.siteId || '') + ' MDA · ' + esc(t) + ' · NWS NEXRAD algorithm, not a warning</div></div>'
          : '<div class="lm-pop"><b style="color:#3F8CFF">SPC ' + esc(p.name) + '</b>' + (p.till ? ' · until ' + esc(p.till) : '') + (p.url ? '<div><a href="' + esc(p.url) + '" target="_blank" rel="noopener">Read the discussion</a></div>' : '') + '<div class="lm-pop-t">NOAA / NWS Storm Prediction Center</div></div>';
        this._popup = new mapboxgl.Popup({ closeButton: true, maxWidth: '320px', className: 'lm-popup' }).setLngLat(ll).setHTML(html).addTo(this.map);
        return;
      }
      const t = p.valid ? new Date(p.valid).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';
      const mag = p.mag ? ' · ' + esc(p.mag) + (p.unit ? ' ' + esc(p.unit) : '') : '';
      const html = '<div class="lm-pop"><b style="color:' + esc(p.color || '#fff') + '">' + esc(p.text || 'Report') + '</b>' + mag + '<div>' + esc([p.city, p.county && p.county + ' Co.', p.st].filter(Boolean).join(', ')) + '</div><div class="lm-pop-t">' + esc(t) + (p.source ? ' · ' + esc(p.source) : '') + (p.wfo ? ' · NWS ' + esc(p.wfo) : '') + '</div>' + (p.remark ? '<div class="lm-pop-r">' + esc(p.remark) + '</div>' : '') + '<div class="lm-pop-t">NWS Local Storm Report (preliminary)</div></div>';
      this._popup = new mapboxgl.Popup({ closeButton: true, maxWidth: '320px', className: 'lm-popup' }).setLngLat(ll).setHTML(html).addTo(this.map);
    }
    /* An AlertWest camera's latest image in a popup on this map (operator screens only). actions = [{ label, id, run }]. */
    showCam(p, ll, actions) {
      if (this._popup) this._popup.remove();
      const AW = NS.AlertWest, box = document.createElement('div'); box.className = 'lm-pop lm-pop-aw';
      box.innerHTML = '<b style="color:' + (+p.off ? '#9AA7B8' : '#FF7B39') + '">' + esc(p.name || 'Camera ' + p.awcam) + '</b>' + (+p.off ? ' · OFFLINE' : '') +
        '<div>' + esc([p.co && p.co + ' Co.', p.st].filter(Boolean).join(', ')) + '</div><img alt="" referrerpolicy="no-referrer"><div class="lm-pop-t aw-t">Loading the latest image…</div>' +
        '<div class="lm-pop-t">' + esc(p.credit || '') + '</div><div class="lms-row"></div>';
      const row = box.querySelector('.lms-row');
      (actions || []).forEach(a => { const b = document.createElement('button'); b.className = 'btn sm' + (a.primary ? ' primary' : ''); if (a.id) b.id = a.id; b.textContent = a.label; b.onclick = () => a.run(); row.append(b); });
      this._popup = new mapboxgl.Popup({ closeButton: true, maxWidth: '330px', className: 'lm-popup' }).setLngLat(ll).setDOMContent(box).addTo(this.map);
      if (AW) AW.latest(p.awcam).then(f => { box.querySelector('img').src = f.url; box.querySelector('.aw-t').textContent = 'Image from ' + new Date(f.time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) + (f.offline ? ' · camera offline' : ''); },
        e => { box.querySelector('.aw-t').textContent = e.message; });
    }
    closePopup() { if (this._popup) { this._popup.remove(); this._popup = null; } }
    destroy() { this.destroyed = true; if (this._popup) this._popup.remove(); if (this._ro) this._ro.disconnect(); clearInterval(this.tick); clearInterval(this.slow); this.unsubs.forEach(u => u()); this.unsubs.clear(); try { this.map && this.map.remove(); } catch (e) {} this.map = null; this.wrap.remove(); }
  }

  /* ---------- on-air overlays (DOM, scaled to the output: 1 em = 16 px at 1920 wide × overlay size) ---------- */
  class Overlays {
    constructor(parent, r) {
      this.r = r; this.el = document.createElement('div'); this.el.className = 'lm-ov'; parent.append(this.el);
      this.slots = {}; S().POSITIONS.forEach(p => { const d = document.createElement('div'); d.className = 'lm-slot lm-' + p; this.el.append(d); this.slots[p] = d; });
      this.standby = document.createElement('div'); this.standby.className = 'lm-standby'; this.standby.hidden = true; parent.append(this.standby);
      this.items = {}; this.fit();
    }
    fit() { const w = this.r.mapEl.clientWidth || 1920, k = (this.r.state ? this.r.state.overlayScale : 1); this.el.style.fontSize = (16 * w / 1920 * k) + 'px'; this.standby.style.fontSize = (16 * w / 1920) + 'px'; }
    item(key, cls) { let e = this.items[key]; if (!e) { e = this.items[key] = document.createElement('div'); e.dataset.ov = key; } e.className = 'lm-item ' + (cls || ''); return e; }
    put(key, pos, html, cls) {
      const e = this.item(key, cls); if (html == null) { e.remove(); return; }
      if (e.innerHTML !== html) e.innerHTML = html;
      const slot = this.slots[pos]; if (e.parentNode !== slot) slot.append(e);
    }
    on(k) { const s = this.r.state; return s && s.overlays[k].on; }
    pos(k) { return this.r.state.overlays[k].pos; }
    clock() {
      const s = this.r.state; if (!s) return;
      const t = this.r.now();
      this.put('clock', this.pos('clock'), this.on('clock') ? '<b>' + esc(new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: undefined, timeZoneName: 'short' })) + '</b><span>' + esc(new Date(t).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })) + '</span>' : null, 'lm-clock');
      if (this.on('zoom') && this.r.map) this.put('zoom', this.pos('zoom'), 'ZOOM ' + (this.r.map.getZoom() - this.r.zoff()).toFixed(1), 'lm-chip'); else this.put('zoom', 'br', null);
      this.conn();
    }
    conn() {
      const c = this.r.conn || { ok: true };
      this.put('connection', this.pos('connection') || 'tr', this.on('connection') && !c.ok ? '● ' + esc(c.label || 'RECONNECTING — showing the last received map') : null, 'lm-chip lm-warn');
    }
    radar() {
      const r = this.r, s = r.state, R = r.rf, f = r.frameShown;
      const on = s && s.layers.radar.on;
      this.put('title', this.pos('title'), this.on('title') && on ? '<span class="lm-live">' + (s.radar.source === 'mosaic' ? 'RADAR MOSAIC' + (R && R.sites ? ' · ' + R.sites.length + ' RADARS' : '') : s.radar.source === 'future' ? 'MODEL FORECAST · NOT OBSERVED RADAR' : 'SINGLE-SITE RADAR') + '</span>' + esc(S().radarTitle(Object.assign({}, s, { radar: Object.assign({}, s.radar, { site: R && R.site || s.radar.site }) }))) : null, 'lm-title');
      let line = null, warn = false;
      if (on && R) {
        if (!R.frames) { line = R.loading ? 'RADAR LOADING…' : 'RADAR UNAVAILABLE' + (R.error ? ' — ' + R.error : ''); warn = !R.loading; }
        else if (f && R.kind === 'future') {
          const hrs = Math.round((f.time - R.run) / 3600000), z = new Date(R.run).getUTCHours();
          line = 'FORECAST VALID ' + fmtT(f.time) + ' · ' + (R.model || 'HRRR') + ' ' + String(z).padStart(2, '0') + 'Z RUN +' + hrs + ' H';
        }
        else if (f) {
          const last = R.frames[R.frames.length - 1];
          if (s.radar.playing) { const first = R.frames[Math.max(0, R.frames.length - s.radar.frames)]; line = 'LOOP ' + fmtT(first.time, { timeZoneName: undefined }) + ' – ' + fmtT(last.time) + ' · FRAME ' + fmtT(f.time); }
          else if (f.id !== last.id) { line = 'PAST FRAME ' + fmtT(f.time) + ' — NOT CURRENT'; warn = true; }
          else line = 'FRAME ' + fmtT(f.time);
        }
      }
      this.put('frameTime', this.pos('frameTime'), this.on('frameTime') && line ? esc(line) : null, 'lm-chip' + (warn ? ' lm-warn' : ''));
      const latest = on && R && R.frames && R.kind !== 'future' && R.frames[R.frames.length - 1];
      this.put('latestScan', this.pos('latestScan'), this.on('latestScan') && latest ? (R.stale ? 'RADAR DELAYED · LATEST ' + (s.radar.product === 'rain3h' ? 'HOUR ENDING ' : 'SCAN ') + fmtT(latest.time) + ' (' + ago(latest.time) + ' ago)' : (s.radar.product === 'rain3h' ? 'ACCUMULATION ENDING ' : 'LATEST SCAN ') + fmtT(latest.time)) : null, 'lm-chip' + (R && R.stale ? ' lm-warn' : ''));
      const st = R && R.station;
      this.put('station', this.pos('station'), this.on('station') && on && s.radar.source === 'site' && R && R.site ? esc(R.site + (st ? ' · ' + st.name : '') + (r.scanMeta ? ' · ' + r.scanMeta.elevation.toFixed(1) + '° · VCP ' + r.scanMeta.vcp : '') + (st && st.down ? ' · NWS REPORTS RADAR DOWN' : '') + (r.scanMeta && r.scanMeta.noPrecip ? ' · NO PRECIPITATION DETECTED' : '')) : null, 'lm-chip');
      this.legend();
    }
    legend() {
      const r = this.r, s = r.state, R = r.rf; let html = null;
      if (this.on('legend') && s.layers.radar.on && R && R.frames && NS.Nexrad.LEGENDS[s.radar.product]) {
        let stops, unit, label;
        const L = NS.Nexrad.LEGENDS[s.radar.product]; unit = L.unit; label = s.radar.source === 'future' ? 'Simulated reflectivity (' + S().futureModelName(s.radar) + ')' : (S().SITE_PRODUCTS.find(p => p[0] === s.radar.product) || [])[1]; stops = L.stops;
        if (L.categories) html = '<div class="lm-lg-h">' + esc((label || '').toUpperCase()) + '</div><div class="lm-lg-cats">' + L.categories.map(([n, c]) => '<span><i style="background:' + c + '"></i>' + esc(n) + '</span>').join('') + '</div>';
        else if (stops && stops.length > 1) {
          const n = stops.length, grad = stops.map((x, i) => x[1] + ' ' + (i / (n - 1) * 100).toFixed(1) + '%').join(',');
          const ticks = stops.filter((x, i) => i % Math.ceil(n / 7) === 0 || i === n - 1).map(x => '<span style="left:' + (stops.indexOf(x) / (n - 1) * 100).toFixed(1) + '%">' + esc(String(Math.round(x[0] * 100) / 100)) + '</span>').join('');
          const gr = s.radar.gate, gated = unit === 'dBZ' && S().gateActive(s.radar) ? ' <small>· FILTERED ' + (gr.min > -30 && gr.max < 90 ? gr.min + '–' + gr.max : gr.min > -30 ? '≥ ' + gr.min : '≤ ' + gr.max) + ' dBZ</small>' : '';
          html = '<div class="lm-lg-h">' + esc((label || '').toUpperCase()) + ' <small>' + esc(unit || '') + '</small>' + gated + '</div><div class="lm-lg-bar" style="background:linear-gradient(90deg,' + grad + ')"></div><div class="lm-lg-t">' + ticks + '</div>';
        }
      }
      // SPC outlook key: the categories / probabilities on the map, in SPC's colours, with the outlook day
      const spcF = this.on('legend') && s.layers.spc.on && D().spcFeed(s.spc.day, s.spc.type);
      if (spcF && spcF.data) {
        // hatched areas get a hatched key swatch (white lines on navy), matching the map pattern
        const HATCH = { 'spc-hatch-1': 'repeating-linear-gradient(45deg,#0C1119 0 2px,#FFFFFF 2px 3.5px)', 'spc-hatch-2': 'repeating-linear-gradient(-45deg,#0C1119 0 2px,#FFFFFF 2px 3.5px)', 'spc-hatch-3': 'repeating-linear-gradient(45deg,transparent 0 2px,#FFFFFF 2px 3.5px),repeating-linear-gradient(-45deg,#0C1119 0 2px,#FFFFFF 2px 3.5px)' };
        const seen = new Map(); spcF.data.features.forEach(f => seen.set(f.properties.name, f.properties.hatch ? HATCH[f.properties.hatch] : f.properties.fill));
        const t = (S().SPC_TYPES.find(x => x[0] === s.spc.type) || [0, ''])[1], head = 'SPC DAY ' + s.spc.day + (s.spc.type === 'cat' ? ' OUTLOOK' : ' ' + t.toUpperCase() + ' PROBABILITY');
        html = (html || '') + '<div class="lm-lg-h">' + esc(head) + '</div><div class="lm-lg-cats">' + (seen.size ? [...seen].map(([n, c]) => '<span><i style="background:' + esc(c) + '"></i>' + esc(n) + '</span>').join('') : '<span>No outlook area</span>') + '</div>';
      }
      const key = (head, items) => { html = (html || '') + '<div class="lm-lg-h">' + esc(head) + '</div><div class="lm-lg-cats">' + items + '</div>'; };
      if (this.on('legend')) {
        const sm = s.layers.smoke.on && D().feeds.smoke.data;
        if (sm) key('SMOKE FORECAST · VALID ' + fmtT(sm.time).toUpperCase(), sm.legend.length ? sm.legend.filter((x, i) => i % 3 === 0).map(x => '<span><img src="' + x.img + '" alt="" style="width:.95em;height:.95em">' + esc(x.label) + '</span>').join('') : '<span>Light → heavy</span>');
        const wp = s.layers.windProb.on && D().windProbFeed(s.windProb.kt).data;
        if (wp) key('NHC ' + s.windProb.kt + ' KT WIND PROBABILITY (5 DAYS)', wp.features.length ? D().WIND_PROB_SCALE.filter((x, i) => i % 2 === 0).map(([v, c]) => '<span><i style="background:' + c + '"></i>' + v + '%+</span>').join('') : '<span>No active tropical cyclones</span>');
        if (s.layers.rivers.on && D().feeds.rivers.data) key('RIVER GAUGES', Object.keys(D().RIVER_COLORS).map(k => '<span><i style="background:' + D().RIVER_COLORS[k] + '"></i>' + esc(D().RIVER_NAMES[k]) + '</span>').join(''));
        if (s.layers.hotspots.on && D().feeds.hotspots.data) key('VIIRS HOTSPOTS', [['#FF2A00', '< 6 h'], ['#FF8C00', '6–12 h'], ['#FFD24D', '12–24 h']].map(([c, l]) => '<span><i style="background:' + c + ';border-radius:50%"></i>' + l + '</span>').join(''));
      }
      this.put('legend', this.pos('legend'), html, 'lm-legend');
    }
    scaleBar() {
      const r = this.r, s = r.state; if (!s || !r.map || !this.on('scale')) { this.put('scale', 'br', null); return; }
      const lat = r.map.getCenter().lat, mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * Math.pow(2, r.map.getZoom())), maxMi = mpp * (r.mapEl.clientWidth * 0.12) / 1609.34;
      const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].reduce((b, x) => x <= maxMi ? x : b, 1), px = nice * 1609.34 / mpp, em = px / parseFloat(this.el.style.fontSize || 16);
      this.put('scale', this.pos('scale'), '<div class="lm-scalebar" style="width:' + em.toFixed(2) + 'em"></div>' + nice + ' MI', 'lm-chip lm-scale');
    }
    update() {
      const r = this.r, s = r.state; if (!s) return;
      this.fit(); this.radar(); this.clock(); this.scaleBar();
      this.put('region', this.pos('region'), this.on('region') && s.region ? esc(s.region.toUpperCase()) : null, 'lm-chip lm-region');
      const b = NS.config.brand || {};
      this.put('brand', this.pos('brand'), this.on('brand') ? '<b>' + esc((b.orgName || 'NWTT').toUpperCase()) + '</b><span>' + esc((b.tagline || 'LIVE MAP').toUpperCase()) + '</span>' : null, 'lm-brand');
      // selected warning / incident (an expired warning is not shown as current)
      let sel = null; const w = s.selected.warning, i = s.selected.incident;
      if (this.on('selected')) {
        if (w) { const exp = w.expires && Date.parse(w.expires); sel = exp && exp <= r.now() ? null : '<b>' + esc((w.event || w.label).toUpperCase()) + '</b>' + (exp ? ' UNTIL ' + esc(fmtT(exp)) : '') + (w.label && w.label !== w.event ? '<span>' + esc(w.label) + '</span>' : ''); }
        else if (i) { const f = r.incident(), p = f ? f.properties : i; sel = '<b>' + esc(String(p.name || i.label || '').toUpperCase()) + '</b>' + (p.acres != null ? ' · ' + Math.round(p.acres).toLocaleString() + ' ACRES' : '') + (p.contained != null ? ' · ' + Math.round(p.contained) + '% CONTAINED' : '') + '<span>Source: NIFC WFIGS' + (f ? '' : ' (no longer listed)') + '</span>'; }
      }
      this.put('selected', this.pos('selected'), sel, 'lm-selected');
      // data freshness (only problems are shown on air)
      const probs = [];
      r.wanted().forEach(([k, f]) => { if (k === 'msite') return; const st = f.status(); if (st === 'stale') probs.push(f.label.toUpperCase() + ' DELAYED' + (f.dataTime ? ' · ' + ago(f.dataTime) + ' old' : '')); if (st === 'error') probs.push(f.label.toUpperCase() + ' UNAVAILABLE'); if (st === 'off') probs.push(f.label.toUpperCase() + ' NOT CONFIGURED'); });
      (r.alertNotes || []).forEach(n => probs.push(n.toUpperCase()));
      this.put('freshness', this.pos('freshness'), this.on('freshness') && probs.length ? probs.slice(0, 4).map(esc).join('<br>') : null, 'lm-chip lm-warn');
      // attribution: basemap + every data source shown
      const src = new Set([s.style === 'transparent' ? null : D().ATTRIBUTION_BASE]);
      if (s.layers.stormTracks.on) src.add('Storm tracks: NWS NEXRAD (NST)');
      if (s.layers.mesos.on) src.add('Mesocyclones: NWS NEXRAD (MDA)');
      r.wanted().forEach(([k, f]) => { if (k === 'msite') return; if (k === 'future') { src.add(f.attribution); return; } if (k === 'site' || (k === 'stations' && s.layers.radar.on)) src.add(NS.Nexrad.ATTRIBUTION); else if (k === 'sat') src.add(f.data && f.data.attribution); else if (k !== 'stations') src.add(f.attribution || f.label); });
      this.put('attribution', this.pos('attribution'), this.on('attribution') ? esc([...src].filter(Boolean).join(' · ')) : null, 'lm-attr');
      this.cam();
      // standby card
      this.standby.hidden = !s.fallback; if (s.fallback) this.standby.innerHTML = '<b>' + esc((b.orgName || 'NWTT').toUpperCase()) + ' LIVE MAP</b><span>' + esc(s.fallback.reason || 'STANDING BY') + '</span>';
    }
    /* On-air camera inset: the camera's latest image (checked every 15 s, crossfaded), its time, and the camera
       network's credit (always shown). An old image is labelled with its time, never shown as current. */
    cam() {
      const s = this.r.state, c = s && s.cam, AW = NS.AlertWest;
      if (!c || !AW) { if (this.camEl) { this.camEl.remove(); this.camEl = null; clearTimeout(this.camT); this.camId = null; } return; }
      if (!this.camEl) {
        this.camEl = document.createElement('div'); this.camEl.dataset.ov = 'cam';
        this.camEl.innerHTML = '<div class="lm-cam-img"><img alt="" referrerpolicy="no-referrer"><img class="off" alt="" referrerpolicy="no-referrer"><div class="lm-cam-msg" hidden></div></div><div class="lm-cam-bar"><b></b><span></span></div><div class="lm-cam-credit"></div>';
        this.el.append(this.camEl);
      }
      this.camEl.className = 'lm-cam ' + c.pos + ' ' + c.size;
      this.camEl.querySelector('.lm-cam-bar b').textContent = c.label;
      this.camEl.querySelector('.lm-cam-credit').textContent = 'Camera: ' + c.credit;
      if (this.camId !== c.id) { this.camId = c.id; this.camUrl = null; this.camTime = null; clearTimeout(this.camT); this._camTick(); }
      this._camChip();
    }
    _camChip() {
      if (!this.camEl) return; const sp = this.camEl.querySelector('.lm-cam-bar span'), t = this.camTime;
      const old = t && this.r.now() - t > 10 * 60000;
      sp.className = old ? 'old' : ''; sp.textContent = t ? (old ? 'LAST IMAGE ' : '') + fmtT(t) : '';
    }
    async _camTick() {
      const id = this.camId; if (!id || this.r.destroyed) return;
      const el = this.camEl, msg = el.querySelector('.lm-cam-msg');
      try {
        const f = await NS.AlertWest.latest(id); if (this.camId !== id) return;
        if (f.url !== this.camUrl) {
          const imgs = el.querySelectorAll('img'), front = imgs[0].classList.contains('off') ? imgs[1] : imgs[0], back = front === imgs[0] ? imgs[1] : imgs[0];
          await new Promise((res, rej) => { back.onload = res; back.onerror = () => rej(new Error('image did not load')); back.src = f.url; });
          if (this.camId !== id) return;
          back.classList.remove('off'); front.classList.add('off'); this.camUrl = f.url;
        }
        this.camTime = f.time; this.camErr = 0;
        msg.hidden = !f.offline; msg.textContent = f.offline ? 'Camera offline' : '';
      } catch (e) { this.camErr = (this.camErr || 0) + 1; if (!this.camUrl) { msg.hidden = false; msg.textContent = 'Camera unavailable'; } }
      this._camChip();
      if (this.camId === id) this.camT = setTimeout(() => this._camTick(), this.camErr ? Math.min(60000, 15000 * this.camErr) : 15000);
    }
    showStandby(text) { this.standby.hidden = !text; if (text) this.standby.innerHTML = '<b>' + esc(((NS.config.brand || {}).orgName || 'NWTT').toUpperCase()) + ' LIVE MAP</b><span>' + esc(text) + '</span>'; }
  }
  /* Wind barbs (station model, Northern Hemisphere): staff up = toward where the wind comes from; short line 5 kt, long 10 kt,
     pennant 50 kt. Drawn on demand for 'lm-barb-<kt>' (and '-vrb' for variable direction). Same geometry as Sentinel's. */
  /* Radar station pill (WeatherWise-style): a stretchable rounded rectangle, the station ID fitted inside (icon-text-fit). */
  const PILLS = { 'lm-pill-88d': ['#0E1F45', '#E8EDF3'], 'lm-pill-tdwr': ['#F2A52B', '#3A2A08'], 'lm-pill-sel': ['#1E9E4A', '#FFFFFF'], 'lm-pill-down': ['#4A5566', '#9AA7B8'] };
  function pillImage(map, id) {
    const c = PILLS[id]; if (!c || map.hasImage(id)) return;
    const W = 48, H = 32, R = 12, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
    const rr = (o, col) => { x.beginPath(); x.moveTo(R + o, o); x.lineTo(W - R - o, o); x.arcTo(W - o, o, W - o, R + o, R - o); x.lineTo(W - o, H - R - o); x.arcTo(W - o, H - o, W - R - o, H - o, R - o); x.lineTo(R + o, H - o); x.arcTo(o, H - o, o, H - R - o, R - o); x.lineTo(o, R + o); x.arcTo(o, o, R + o, o, R - o); x.closePath(); x.fillStyle = col; x.fill(); };
    rr(1, c[1]); rr(3.5, c[0]);
    map.addImage(id, x.getImageData(0, 0, W, H), { pixelRatio: 2, stretchX: [[R, W - R]], stretchY: [[R, H - R]], content: [R - 4, 6, W - R + 4, H - 6] });
  }
  function barbImage(map, id) {
    const m = /^lm-barb-(\d+)(-vrb)?$/.exec(id); if (!m || map.hasImage(id)) return;
    const kt = +m[1], R = 2, HALF = 32, c = document.createElement('canvas'); c.width = c.height = HALF * 2 * R; const x = c.getContext('2d'); x.scale(R, R);
    const cx = HALF, cy = HALF, tip = cy - 25, seg = [], flags = [];
    if (kt < 3) { x.strokeStyle = '#05080C'; x.lineWidth = 3.5; x.beginPath(); x.arc(cx, cy, 4.5, 0, 7); x.stroke(); x.strokeStyle = '#FFFFFF'; x.lineWidth = 1.6; x.beginPath(); x.arc(cx, cy, 4.5, 0, 7); x.stroke(); }
    else {
      const pen = Math.floor(kt / 50), full = Math.floor(kt % 50 / 10), half = kt % 10 >= 5; let y = tip;
      seg.push([cx, cy, cx, tip]);
      for (let i = 0; i < pen; i++) { flags.push([[cx, y], [cx + 10, y - 4.5], [cx, y + 5]]); y += 6.5; }
      for (let i = 0; i < full; i++) { seg.push([cx, y, cx + 10, y - 4.5]); y += 4; }
      if (half) { if (!pen && !full) y += 4; seg.push([cx, y, cx + 5, y - 2.25]); }
      x.lineCap = 'round';
      [[3.5, '#05080C'], [1.5, '#FFFFFF']].forEach(([w, col]) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); seg.forEach(([a, b2, c2, d]) => { x.moveTo(a, b2); x.lineTo(c2, d); }); x.stroke();
        flags.forEach(f => { x.beginPath(); x.moveTo(...f[0]); x.lineTo(...f[1]); x.lineTo(...f[2]); x.closePath(); x.stroke(); }); });
      x.fillStyle = '#FFFFFF'; flags.forEach(f => { x.beginPath(); x.moveTo(...f[0]); x.lineTo(...f[1]); x.lineTo(...f[2]); x.closePath(); x.fill(); });
      x.fillStyle = '#FFFFFF'; x.beginPath(); x.arc(cx, cy, 2.2, 0, 7); x.fill();
    }
    map.addImage(id, x.getImageData(0, 0, c.width, c.height), { pixelRatio: R });
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- annotation drawing (geographic, so it stays anchored when the map moves) ---------- */
  class Draw {
    constructor(r, onAdd) { this.r = r; this.onAdd = onAdd; this.tool = null; this.pts = []; this.style = { color: '#F2453D', width: 4 }; this._h = {}; }
    setTool(t) {
      const m = this.r.map; this.cancel(); this.tool = t;
      const pan = !t || t === 'select'; ['dragPan', 'boxZoom', 'doubleClickZoom'].forEach(k => m[k] && m[k][pan ? 'enable' : 'disable']());
      m.getCanvas().style.cursor = t && t !== 'select' ? 'crosshair' : '';
      if (!this._bound) { this._bound = true;
        m.on('mousedown', e => this._down(e)); m.on('mousemove', e => this._move(e)); m.on('mouseup', e => this._up(e)); m.on('dblclick', e => this._dbl(e));
        m.on('touchstart', e => { if (e.points.length === 1) this._down(e); }); m.on('touchmove', e => this._move(e)); m.on('touchend', e => this._up(e)); }
    }
    cancel() { this.pts = []; this.dragging = false; this.r.setDraft(null); }
    _ll(e) { return [e.lngLat.lng, e.lngLat.lat]; }
    _draft(extra) {
      const cs = this.pts.concat(extra ? [extra] : []), f = [];
      if (this.tool === 'circle' && cs.length === 2) f.push(S().annotation('circle', cs, this.style));
      else if (cs.length > 1) f.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: this.tool === 'area' ? cs.concat([cs[0]]) : cs }, properties: this.style });
      cs.forEach(c => f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: {} }));
      if (this.tool === 'measure' && cs.length > 1) this.r.map.getCanvas().title = S().fmtDist(S().pathKm(cs));
      this.r.setDraft({ type: 'FeatureCollection', features: f });
    }
    _down(e) {
      const t = this.tool; if (!t || t === 'select') return;
      if (e.preventDefault) e.preventDefault();
      const p = this._ll(e);
      if (t === 'freehand' || t === 'circle' || t === 'arrow') { this.pts = [p]; this.dragging = true; return; }
      if (t === 'label' || t === 'marker') { this._finish([p]); return; }
      this.pts.push(p); this._draft();
    }
    _move(e) {
      const t = this.tool; if (!t || t === 'select') return;
      const p = this._ll(e);
      if (this.dragging && t === 'freehand') { const m = this.r.map, a = m.project(this.pts[this.pts.length - 1]), b = e.point; if (Math.hypot(a.x - b.x, a.y - b.y) > 4) { this.pts.push(p); this._draft(); } return; }
      if (this.dragging) { this._draft(p); return; }
      if (this.pts.length) this._draft(p);
    }
    _up(e) {
      const t = this.tool; if (!this.dragging) return; this.dragging = false;
      const p = this._ll(e);
      if (t === 'freehand') { if (this.pts.length > 1) this._finish(this.pts); else this.cancel(); return; }
      const a = this.r.map.project(this.pts[0]), b = e.point || this.r.map.project(p);
      if (Math.hypot(a.x - b.x, a.y - b.y) < 6) { this.cancel(); return; }   // a click, not a drag
      this._finish([this.pts[0], p]);
    }
    _dbl(e) { const t = this.tool; if (!['line', 'area', 'measure'].includes(t)) return; e.preventDefault(); const cs = this.pts.slice(0, -1); if (cs.length >= (t === 'area' ? 3 : 2)) this._finish(cs); else this.cancel(); }
    finishPending() { const t = this.tool; if (['line', 'area', 'measure'].includes(t) && this.pts.length >= (t === 'area' ? 3 : 2)) this._finish(this.pts); }
    async _finish(cs) {
      const t = this.tool, o = Object.assign({}, this.style);
      if (t === 'label') { o.text = this.askText ? await this.askText('Label text') : 'Label'; if (!o.text) { this.cancel(); return; } }
      if (t === 'marker' && this.askText) { const x = await this.askText('Marker label (optional)'); if (x) o.text = x; }
      if (t === 'freehand') cs = S().simplify(cs, 0.05);
      const f = S().annotation(t, cs, o); this.cancel(); this.r.map.getCanvas().title = '';
      this.onAdd(f);
    }
  }

  NS.LiveMap = Object.assign(NS.LiveMap || {}, { Renderer, Draw, fmtT, ago, esc });
})();
