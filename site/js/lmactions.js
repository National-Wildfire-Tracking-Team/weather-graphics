/* Live Map action system (Phase 4). Every control — a Producer Deck button, a keyboard shortcut, a macro step, a Studio
   button and, later, a physical Elgato Stream Deck or an authorized API — is one registered action:
     { id, label, group, icon, params: [{ name, type, options|min|max }], apply(state, params, ctx) → new state,
       run(params, ctx) → side effect (Take Live, lock, …), active(state, params, ctx), disabled(state, params, ctx) → reason }
   execute() validates the spec against the registry (no arbitrary code: unknown actions or parameters are refused),
   applies every state change to a copy of the target state (preview or live), commits it ONCE through ctx.commit, and
   then runs side effects in order. Macros are lists of validated steps (max 20, not nested).
   Independent of any UI: the Deck, the Studio and tests (tests/livemap-unit.test.mjs) all use the same registry. */
(function (root) {
  const LMS = () => (root.NS && root.NS.LiveMap && root.NS.LiveMap.State) || root.__LMState;
  const A = {}, REG = new Map();
  const GROUPS = { radar: ['Radar', '#1F6FEB'], layers: ['Map layers', '#23864F'], nav: ['Navigation', '#4D5D78'], playback: ['Radar playback', '#7B4FE0'], broadcast: ['Broadcast', '#C8322B'], region: ['Regions', '#B7701A'], macro: ['Macros', '#0E8C8C'], folder: ['Folders', '#3A4658'], obs: ['OBS', '#8A3FC4'] };
  A.GROUPS = GROUPS;
  const def = d => { REG.set(d.id, d); return d; };
  const L = (s, k) => s.layers[k].on;
  const setL = (s, k, on) => { s.layers[k] = Object.assign({}, s.layers[k], { on }); return s; };
  const viewDeg = z => 1920 / (512 * Math.pow(2, z)) * 360;
  const mercY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)), invY = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  const enumOf = (list) => list.map(x => Array.isArray(x) ? x[0] : x);
  const needControl = (s, p, ctx) => ctx && ctx.target === 'live' && !(ctx.session && ctx.session.controller) ? 'Live mode needs map control' : ctx && ctx.target === 'live' && ctx.session && ctx.session.locked ? 'Live map is locked' : null;

  /* ---------------- radar ---------------- */
  def({ id: 'radar.toggle', label: 'Radar on / off', group: 'radar', icon: 'radar', apply: s => setL(s, 'radar', !L(s, 'radar')), active: s => L(s, 'radar') });
  def({ id: 'radar.mosaic', label: 'Radar mosaic (Level 3)', group: 'radar', icon: 'us', params: [{ name: 'product', type: 'enum', options: () => enumOf(LMS().MOSAIC_PRODUCTS), optional: true }],
    apply: (s, p) => { setL(s, 'radar', true); s.radar.source = 'mosaic'; s.radar.product = p.product || 'reflectivity'; s.radar.frameTime = null; return s; },
    active: (s, p) => L(s, 'radar') && s.radar.source === 'mosaic' && s.radar.product === (p.product || 'reflectivity') });
  def({ id: 'radar.product', label: 'Single-site radar product', group: 'radar', icon: 'ref', params: [{ name: 'product', type: 'enum', options: () => enumOf(LMS().SITE_PRODUCTS) }],
    apply: (s, p, ctx) => { setL(s, 'radar', true); s.radar.source = 'site'; s.radar.product = p.product; s.radar.frameTime = null; if (!s.radar.site && !s.radar.autoSite) s.radar.autoSite = true; if (ctx && ctx.nearestSite) { const n = ctx.nearestSite(s); if (n && (s.radar.autoSite || !s.radar.site)) s.radar.site = n; } return s; },
    active: (s, p) => L(s, 'radar') && s.radar.source === 'site' && s.radar.product === p.product,
    disabled: (s, p, ctx) => ctx && ctx.siteType && ctx.siteType(s) === 'tdwr' && !['reflectivity', 'velocity'].includes(p.product) ? 'TDWR radars have no ' + (/rain|rate/.test(p.product) ? 'rainfall' : p.product.toUpperCase()) + ' product' : null });
  def({ id: 'radar.tilt', label: 'Radar tilt', group: 'radar', icon: 'tilt', params: [{ name: 'tilt', type: 'enum', options: [0, 1, 2, 3] }],
    apply: (s, p) => { s.radar.tilt = p.tilt; s.radar.frameTime = null; if (s.radar.source !== 'site') { s.radar.source = 'site'; if (!s.radar.site) s.radar.autoSite = true; } setL(s, 'radar', true); return s; },
    active: (s, p) => s.radar.source === 'site' && s.radar.tilt === p.tilt });
  def({ id: 'radar.tiltStep', label: 'Tilt up / down', group: 'radar', icon: 'tilt', params: [{ name: 'delta', type: 'enum', options: [1, -1] }],
    apply: (s, p) => { const t = Math.max(0, Math.min(3, (s.radar.tilt || 0) + p.delta)); if (t === s.radar.tilt) return null; s.radar.tilt = t; s.radar.frameTime = null; return s; },
    disabled: s => s.radar.source !== 'site' ? 'Tilts are for single-station radar' : !LMS().TILT_PRODUCTS.includes(s.radar.product) ? 'This product has one tilt' : null, badge: s => s.radar.source === 'site' ? 'T' + ((s.radar.tilt || 0) + 1) : '' });
  def({ id: 'radar.gate', label: 'Reflectivity gate filter', group: 'radar', icon: 'filter', params: [{ name: 'min', type: 'number', min: -30, max: 90 }, { name: 'max', type: 'number', min: -30, max: 90, optional: true }],
    apply: (s, p) => { const max = p.max == null ? s.radar.gate.max : p.max; s.radar.gate = { min: Math.min(p.min, max), max }; return s; },
    active: (s, p) => s.radar.gate.min === p.min && (p.max == null || s.radar.gate.max === p.max), badge: s => LMS().gateActive(s.radar) ? s.radar.gate.min + '+' : '' });
  def({ id: 'radar.gateStep', label: 'Gate filter ± 5 dBZ', group: 'radar', icon: 'filter', params: [{ name: 'delta', type: 'enum', options: [5, -5] }],
    apply: (s, p) => { const min = Math.max(-30, Math.min(s.radar.gate.max, s.radar.gate.min + p.delta)); if (min === s.radar.gate.min) return null; s.radar.gate = { min, max: s.radar.gate.max }; return s; },
    badge: s => LMS().gateActive(s.radar) ? '≥' + s.radar.gate.min : '' });
  def({ id: 'radar.gateReset', label: 'No gate filter', group: 'radar', icon: 'filter', apply: s => { if (!LMS().gateActive(s.radar)) return null; s.radar.gate = { min: -30, max: 90 }; return s; }, active: s => !LMS().gateActive(s.radar) });
  /* model: 'hrrr' | 'rrfs'; left out (buttons saved before RRFS) = keep the model already picked. */
  def({ id: 'radar.future', label: 'Future radar (HRRR / RRFS)', group: 'radar', icon: 'future', params: [{ name: 'model', type: 'enum', options: ['hrrr', 'rrfs'], optional: true }],
    apply: (s, p) => { setL(s, 'radar', true); s.radar.source = 'future'; s.radar.product = 'reflectivity'; if (p.model) s.radar.model = p.model; s.radar.frameTime = null; return s; },
    active: (s, p) => L(s, 'radar') && s.radar.source === 'future' && (!p.model || s.radar.model === p.model), badge: s => s.radar.source === 'future' ? LMS().futureModelName(s.radar) : '' });
  def({ id: 'spc.set', label: 'SPC outlook', group: 'layers', icon: 'outlook', params: [{ name: 'day', type: 'enum', options: [1, 2, 3] }, { name: 'type', type: 'enum', options: ['cat', 'torn', 'wind', 'hail'], optional: true }],
    apply: (s, p) => { setL(s, 'spc', true); s.spc = { day: p.day, type: p.day > 2 ? 'cat' : p.type || 'cat' }; return s; }, active: (s, p) => L(s, 'spc') && s.spc.day === p.day && s.spc.type === (p.day > 2 ? 'cat' : p.type || 'cat') });
  def({ id: 'windProb.set', label: 'NHC wind probability', group: 'layers', icon: 'hurricane', params: [{ name: 'kt', type: 'enum', options: [34, 50, 64] }],
    apply: (s, p) => { setL(s, 'windProb', true); s.windProb = { kt: p.kt }; return s; }, active: (s, p) => L(s, 'windProb') && s.windProb.kt === p.kt });
  def({ id: 'radar.site', label: 'Select radar station', group: 'radar', icon: 'tower', params: [{ name: 'site', type: 'string', pattern: /^[KTPR][A-Z0-9]{3}$/, optional: true }],
    apply: async (s, p, ctx) => { let site = p.site; if (!site && ctx && ctx.pickSite) site = await ctx.pickSite(s); if (!site) return null; setL(s, 'radar', true); s.radar.source = 'site'; s.radar.site = site; s.radar.autoSite = false; s.radar.frameTime = null; return s; },
    active: (s, p) => s.radar.source === 'site' && (!p.site || s.radar.site === p.site) && !s.radar.autoSite, badge: s => s.radar.source === 'site' ? s.radar.site || '' : '' });
  def({ id: 'radar.autoSite', label: 'Automatic radar station', group: 'radar', icon: 'auto',
    apply: (s, p, ctx) => { s.radar.autoSite = !s.radar.autoSite; if (s.radar.autoSite) { s.radar.source = 'site'; setL(s, 'radar', true); if (ctx && ctx.nearestSite) s.radar.site = ctx.nearestSite(s) || s.radar.site; } return s; },
    active: s => s.radar.source === 'site' && s.radar.autoSite });
  /* ---------------- playback (frames picked from shared timestamps, see State.frameIndex) ---------------- */
  const frameTimes = ctx => (ctx && ctx.frameTimes ? ctx.frameTimes() : []) || [];
  const shownIdx = (s, ctx) => { const t = frameTimes(ctx); return t.length ? LMS().frameIndex(s.radar, t, ctx.now()) : -1; };
  def({ id: 'radar.play', label: 'Play loop', group: 'playback', icon: 'play', apply: (s, p, ctx) => { s.radar.playing = true; s.radar.frameTime = null; s.radar.playEpoch = ctx && ctx.now ? ctx.now() : Date.now(); return s; }, active: s => s.radar.playing });
  def({ id: 'radar.pause', label: 'Pause loop', group: 'playback', icon: 'pause', apply: (s, p, ctx) => { const t = frameTimes(ctx), i = shownIdx(s, ctx); s.radar.playing = false; s.radar.frameTime = i >= 0 && i < t.length - 1 ? t[i] : null; return s; }, active: s => !s.radar.playing });
  def({ id: 'radar.playToggle', label: 'Play / pause', group: 'playback', icon: 'playpause', apply: (s, p, ctx) => REG.get(s.radar.playing ? 'radar.pause' : 'radar.play').apply(s, p, ctx), active: s => s.radar.playing });
  const step = d => (s, p, ctx) => { const t = frameTimes(ctx); if (!t.length) return null; const i = Math.max(0, Math.min(t.length - 1, shownIdx(s, ctx) + d)); s.radar.playing = false; s.radar.frameTime = i === t.length - 1 ? null : t[i]; return s; };
  def({ id: 'radar.prev', label: 'Previous frame', group: 'playback', icon: 'prev', apply: step(-1), disabled: (s, p, ctx) => ctx && ctx.frameTimes && !frameTimes(ctx).length ? 'No radar frames' : null });
  def({ id: 'radar.next', label: 'Next frame', group: 'playback', icon: 'next', apply: step(1), disabled: (s, p, ctx) => ctx && ctx.frameTimes && !frameTimes(ctx).length ? 'No radar frames' : null });
  def({ id: 'radar.latest', label: 'Latest frame', group: 'playback', icon: 'latest', apply: s => { s.radar.playing = false; s.radar.frameTime = null; return s; }, active: s => !s.radar.playing && !s.radar.frameTime });
  const speed = d => (s, p, ctx) => { const sp = LMS().SPEEDS, i = sp.reduce((b, v, k) => Math.abs(v - s.radar.frameMs) < Math.abs(sp[b] - s.radar.frameMs) ? k : b, 0); s.radar.frameMs = sp[Math.max(0, Math.min(sp.length - 1, i + d))]; if (s.radar.playing) s.radar.playEpoch = ctx && ctx.now ? ctx.now() : Date.now(); return s; };
  def({ id: 'radar.faster', label: 'Faster', group: 'playback', icon: 'faster', apply: speed(1), badge: s => Math.round(1000 / s.radar.frameMs * 10) / 10 + ' fps' });
  def({ id: 'radar.slower', label: 'Slower', group: 'playback', icon: 'slower', apply: speed(-1), badge: s => Math.round(1000 / s.radar.frameMs * 10) / 10 + ' fps' });
  def({ id: 'radar.loop', label: 'Loop length', group: 'playback', icon: 'loop', params: [{ name: 'frames', type: 'number', min: 2, max: 30 }], apply: (s, p) => { s.radar.frames = p.frames; return s; }, active: (s, p) => s.radar.frames === p.frames });

  /* ---------------- layers ---------------- */
  const layerKeys = () => LMS().LAYER_KEYS;
  def({ id: 'layer.toggle', label: 'Toggle layer', group: 'layers', icon: 'layers', params: [{ name: 'layer', type: 'enum', options: layerKeys }], apply: (s, p) => setL(s, p.layer, !L(s, p.layer)), active: (s, p) => L(s, p.layer),
    disabled: (s, p, ctx) => ctx && ctx.layerUnavailable ? ctx.layerUnavailable(p.layer) : null });
  def({ id: 'layer.set', label: 'Layer on / off', group: 'layers', icon: 'layers', params: [{ name: 'layer', type: 'enum', options: layerKeys }, { name: 'on', type: 'bool' }], apply: (s, p) => setL(s, p.layer, p.on), active: (s, p) => L(s, p.layer) === p.on });
  def({ id: 'layer.opacity', label: 'Layer opacity', group: 'layers', icon: 'opacity', params: [{ name: 'layer', type: 'enum', options: layerKeys }, { name: 'delta', type: 'number', min: -1, max: 1, optional: true }, { name: 'value', type: 'number', min: 0.05, max: 1, optional: true }],
    apply: (s, p) => { const l = s.layers[p.layer]; l.opacity = Math.max(0.05, Math.min(1, p.value != null ? p.value : l.opacity + (p.delta || 0.1))); return s; }, badge: (s, p) => Math.round(s.layers[p.layer].opacity * 100) + '%' });
  def({ id: 'satellite.product', label: 'Satellite product', group: 'layers', icon: 'sat', params: [{ name: 'product', type: 'enum', options: () => enumOf(LMS().SATELLITE_PRODUCTS) }], apply: (s, p) => { s.satellite.product = p.product; return setL(s, 'satellite', true); }, active: (s, p) => L(s, 'satellite') && s.satellite.product === p.product });
  def({ id: 'basemap.set', label: 'Basemap', group: 'layers', icon: 'map', params: [{ name: 'style', type: 'enum', options: () => enumOf(LMS().STYLES) }], apply: (s, p) => { s.style = p.style; return s; }, active: (s, p) => s.style === p.style });

  /* ---------------- navigation ---------------- */
  def({ id: 'nav.zoom', label: 'Zoom', group: 'nav', icon: 'zoomin', params: [{ name: 'delta', type: 'number', min: -5, max: 5 }], apply: (s, p) => { s.camera.zoom = Math.max(1, Math.min(18, s.camera.zoom + p.delta)); s.transition = { type: 'ease', durationMs: 600 }; return s; }, badge: s => 'Z ' + s.camera.zoom.toFixed(1) });
  def({ id: 'nav.pan', label: 'Pan', group: 'nav', icon: 'pan', params: [{ name: 'dir', type: 'enum', options: ['north', 'south', 'east', 'west'] }],
    apply: (s, p) => { const d = viewDeg(s.camera.zoom) / 3, c = s.camera.center.slice();
      if (p.dir === 'east') c[0] += d; if (p.dir === 'west') c[0] -= d;
      if (p.dir === 'north' || p.dir === 'south') { const y = mercY(c[1]) + (p.dir === 'north' ? 1 : -1) * (d * 1080 / 1920) * Math.PI / 180; c[1] = Math.max(-84, Math.min(84, invY(y))); }
      c[0] = ((c[0] + 540) % 360) - 180; s.camera.center = [+c[0].toFixed(5), +c[1].toFixed(5)]; s.transition = { type: 'ease', durationMs: 700 }; return s; } });
  def({ id: 'nav.resetBearing', label: 'Reset bearing', group: 'nav', icon: 'compass', apply: s => { s.camera.bearing = 0; s.camera.pitch = 0; s.transition = { type: 'ease', durationMs: 800 }; return s; }, active: s => !s.camera.bearing && !s.camera.pitch });
  def({ id: 'nav.resetView', label: 'Reset view (U.S.)', group: 'nav', icon: 'home', apply: s => { s.camera = LMS().fitCamera(LMS().REGIONS[0].bounds); s.region = LMS().REGIONS[0].name; s.transition = { type: 'fly', durationMs: 2500 }; return s; } });
  def({ id: 'nav.search', label: 'Search location', group: 'nav', icon: 'search', apply: async (s, p, ctx) => { const r = ctx && ctx.search ? await ctx.search() : null; if (!r) return null;
    s.camera = r.bbox ? LMS().fitCamera(r.bbox, { padding: 120 }) : { center: r.center, zoom: Math.max(s.camera.zoom, 8), bearing: 0, pitch: 0 }; if (!r.bbox && r.type !== 'coordinates' && r.zoom) s.camera.zoom = r.zoom; s.region = String(r.name || '').split(',')[0]; s.transition = { type: 'fly', durationMs: 2500 }; return s; } });
  def({ id: 'nav.gotoWarning', label: 'Go to selected warning', group: 'nav', icon: 'warning', apply: s => { const w = s.selected.warning; if (!w || !w.bounds) return null; s.camera = LMS().fitCamera(w.bounds, { padding: 160, top: 220 }); s.camera.zoom = Math.min(s.camera.zoom, 10); s.region = w.label || s.region; s.transition = { type: 'fly', durationMs: 2500 }; return s; },
    disabled: s => s.selected.warning ? null : 'Select a warning first', badge: s => s.selected.warning ? s.selected.warning.event : '' });
  def({ id: 'nav.gotoIncident', label: 'Go to selected incident', group: 'nav', icon: 'fire', apply: s => { const i = s.selected.incident; if (!i || !(i.bounds || i.center)) return null; s.camera = i.bounds ? LMS().fitCamera(i.bounds, { padding: 160 }) : { center: i.center, zoom: 9.5, bearing: 0, pitch: 0 }; s.region = i.label; s.transition = { type: 'fly', durationMs: 2500 }; return s; },
    disabled: s => s.selected.incident ? null : 'Select an incident first', badge: s => s.selected.incident ? s.selected.incident.label : '' });
  def({ id: 'nav.follow', label: 'Follow incident', group: 'nav', icon: 'follow', apply: s => { s.selected.follow = !s.selected.follow; return s; }, active: s => s.selected.follow, disabled: s => s.selected.incident ? null : 'Select an incident first' });
  def({ id: 'select.nextWarning', label: 'Next active warning', group: 'nav', icon: 'next-warning', params: [{ name: 'event', type: 'enum', options: ['tornado', 'severe', 'flash-flood', 'any'] }],
    apply: async (s, p, ctx) => { const w = ctx && ctx.nextWarning ? await ctx.nextWarning(p.event, s.selected.warning && s.selected.warning.id) : null; if (!w) return null; s.selected.warning = w; s.selected.incident = null;
      if (w.bounds) { s.camera = LMS().fitCamera(w.bounds, { padding: 160, top: 220 }); s.camera.zoom = Math.min(s.camera.zoom, 10); s.transition = { type: 'fly', durationMs: 2500 }; } s.region = w.label; return s; },
    disabled: (s, p, ctx) => ctx && ctx.warningCount && !ctx.warningCount(p.event) ? 'No active ' + (p.event === 'any' ? 'warnings' : p.event + ' warnings') : null, badge: (s, p, ctx) => ctx && ctx.warningCount ? String(ctx.warningCount(p.event)) : '' });
  def({ id: 'select.newestWarning', label: 'Newest warning', group: 'nav', icon: 'next-warning', params: [{ name: 'event', type: 'enum', options: ['tornado', 'severe', 'flash-flood', 'any'] }],
    apply: async (s, p, ctx) => { const w = ctx && ctx.newestWarning ? await ctx.newestWarning(p.event) : null; if (!w) return null; s.selected.warning = w; s.selected.incident = null;
      if (w.bounds) { s.camera = LMS().fitCamera(w.bounds, { padding: 160, top: 220 }); s.camera.zoom = Math.min(s.camera.zoom, 10); s.transition = { type: 'fly', durationMs: 2500 }; } s.region = w.label; return s; },
    disabled: (s, p, ctx) => ctx && ctx.warningCount && !ctx.warningCount(p.event) ? 'No active ' + (p.event === 'any' ? 'warnings' : p.event + ' warnings') : null });
  def({ id: 'select.clear', label: 'Clear selection', group: 'nav', icon: 'clear', apply: s => { s.selected = { warning: null, incident: null, follow: false }; return s; } });
  /* AlertWest camera inset (the camera network's credit is always shown with it). */
  def({ id: 'cam.show', label: 'Camera inset', group: 'nav', icon: 'camera', params: [{ name: 'id', type: 'string', pattern: /^\d{1,7}$/ }, { name: 'name', type: 'string', optional: true }],
    apply: async (s, p) => { const c = NS.AlertWest ? await NS.AlertWest.find(p.id).catch(() => null) : null; const old = s.cam || {};
      s.cam = { id: p.id, label: (c && c.name) || p.name || 'Camera ' + p.id, credit: c ? c.credit : 'ALERTWest', pos: old.pos || 'br', size: old.size || 'md' }; return s; },
    active: (s, p) => !!(s.cam && s.cam.id === p.id) });
  def({ id: 'cam.clear', label: 'Remove camera inset', group: 'nav', icon: 'clear', apply: s => { if (!s.cam) return null; s.cam = null; return s; }, disabled: s => s.cam ? null : 'No camera inset on the map', badge: s => s.cam ? s.cam.label : '' });
  def({ id: 'region.go', label: 'Regional preset', group: 'region', icon: 'region', params: [{ name: 'region', type: 'enum', options: () => LMS().REGIONS.map(r => r.id) }],
    apply: (s, p) => { const r = LMS().REGIONS.find(x => x.id === p.region); s.camera = LMS().fitCamera(r.bounds); s.region = r.name; s.transition = { type: 'fly', durationMs: 2500 }; return s; }, active: (s, p) => s.region === (LMS().REGIONS.find(x => x.id === p.region) || {}).name });
  def({ id: 'preset.apply', label: 'Saved preset', group: 'region', icon: 'star', params: [{ name: 'preset', type: 'string', pattern: /^[0-9a-f-]{36}$/ }, { name: 'name', type: 'string', optional: true }],
    apply: (s, p, ctx) => { const pr = ctx && ctx.preset ? ctx.preset(p.preset) : null; if (!pr) return null; return LMS().applyPreset(s, pr); }, disabled: (s, p, ctx) => ctx && ctx.preset && !ctx.preset(p.preset) ? 'Preset not found' : null });

  /* ---------------- broadcast ---------------- */
  def({ id: 'bc.target', label: 'Preview / Live mode', group: 'broadcast', icon: 'mode', params: [{ name: 'mode', type: 'enum', options: ['preview', 'live'] }], run: (p, ctx) => ctx.setTarget(p.mode), active: (s, p, ctx) => ctx && ctx.target === p.mode, side: true });
  def({ id: 'bc.takeLive', label: 'Take Live', group: 'broadcast', icon: 'live', run: (p, ctx) => ctx.takeLive(), side: true,
    disabled: (s, p, ctx) => !ctx || !ctx.session ? 'Not connected' : !ctx.session.controller ? 'Take control first' : ctx.session.locked ? 'Live map is locked' : !ctx.session.hasPreview ? 'Nothing in preview yet' : null, badge: (s, p, ctx) => ctx && ctx.session && ctx.session.differs ? 'CHANGES' : '' });
  def({ id: 'bc.lock', label: 'Lock live map', group: 'broadcast', icon: 'lock', run: (p, ctx) => ctx.setLock(!ctx.session.locked), side: true, active: (s, p, ctx) => !!(ctx && ctx.session && ctx.session.locked), disabled: (s, p, ctx) => ctx && ctx.session && !ctx.session.controller && !ctx.session.admin ? 'Take control first' : null });
  def({ id: 'bc.autoSync', label: 'Automatic sync', group: 'broadcast', icon: 'sync', run: (p, ctx) => ctx.setAutoSync(!ctx.session.liveControl), side: true, active: (s, p, ctx) => !!(ctx && ctx.session && ctx.session.liveControl),
    disabled: (s, p, ctx) => ctx && ctx.session && !ctx.session.controller ? 'Take control first' : ctx && ctx.session && ctx.session.locked ? 'Live map is locked' : null });
  def({ id: 'bc.control', label: 'Take / release control', group: 'broadcast', icon: 'control', run: (p, ctx) => ctx.toggleControl(), side: true, active: (s, p, ctx) => !!(ctx && ctx.session && ctx.session.controller) });
  def({ id: 'overlay.toggle', label: 'Show / hide overlay', group: 'broadcast', icon: 'overlay', params: [{ name: 'overlay', type: 'enum', options: () => LMS().OVERLAY_KEYS.concat(['info', 'all']) }],
    apply: (s, p) => { const keys = p.overlay === 'all' ? LMS().OVERLAY_KEYS : p.overlay === 'info' ? ['frameTime', 'latestScan', 'station'] : [p.overlay]; const on = !keys.every(k => s.overlays[k].on); keys.forEach(k => { s.overlays[k] = Object.assign({}, s.overlays[k], { on }); }); return s; },
    active: (s, p) => (p.overlay === 'all' ? LMS().OVERLAY_KEYS : p.overlay === 'info' ? ['frameTime', 'latestScan', 'station'] : [p.overlay]).every(k => s.overlays[k].on) });
  def({ id: 'overlay.set', label: 'Overlay on / off', group: 'broadcast', icon: 'overlay', params: [{ name: 'overlay', type: 'enum', options: () => LMS().OVERLAY_KEYS.concat(['info', 'all']) }, { name: 'on', type: 'bool' }],
    apply: (s, p) => { (p.overlay === 'all' ? LMS().OVERLAY_KEYS : p.overlay === 'info' ? ['frameTime', 'latestScan', 'station'] : [p.overlay]).forEach(k => { s.overlays[k] = Object.assign({}, s.overlays[k], { on: p.on }); }); return s; } });
  def({ id: 'ann.clear', label: 'Clear annotations', group: 'broadcast', icon: 'eraser', apply: s => { s.annotations = { type: 'FeatureCollection', features: [] }; return s; }, disabled: s => s.annotations.features.length ? null : 'No annotations', badge: s => s.annotations.features.length ? String(s.annotations.features.length) : '' });
  def({ id: 'ann.undo', label: 'Remove last annotation', group: 'broadcast', icon: 'undo', apply: s => { s.annotations.features = s.annotations.features.slice(0, -1); return s; }, disabled: s => s.annotations.features.length ? null : 'No annotations' });
  def({ id: 'bc.standby', label: 'Standby card', group: 'broadcast', icon: 'standby', apply: s => { s.fallback = s.fallback ? null : { reason: 'STANDING BY' }; return s; }, active: s => !!s.fallback });
  def({ id: 'bc.reset', label: 'Reset broadcast map', group: 'broadcast', icon: 'reset', confirm: 'Reset the map to the default national view with default layers and overlays?', apply: s => Object.assign(LMS().defaultState(), { style: s.style }) });

  /* ---------------- macros and folders ---------------- */
  def({ id: 'macro', label: 'Macro', group: 'macro', icon: 'macro', params: [{ name: 'steps', type: 'steps' }] });
  def({ id: 'folder', label: 'Folder', group: 'folder', icon: 'folder', params: [{ name: 'page', type: 'string', pattern: /^[\w-]{1,40}$/ }], side: true, run: (p, ctx) => ctx.openPage(p.page) });
  def({ id: 'deck.back', label: 'Back', group: 'folder', icon: 'back', side: true, run: (p, ctx) => ctx.back() });
  def({ id: 'deck.fullscreen', label: 'Fullscreen', group: 'nav', icon: 'fullscreen', side: true, run: (p, ctx) => ctx.fullscreen() });
  def({ id: 'deck.preview', label: 'Show / hide preview', group: 'nav', icon: 'monitor', side: true, run: (p, ctx) => ctx.togglePreview() });

  /* ---------------- OBS remote control (obsremote.js → OBS bridge on the OBS computer) ----------------
     Side effects only (no map state). ctx.obs is the session's ObsRemote; the server re-checks everything
     (controller only, scene / source must exist in OBS, audited). Buttons name scenes and sources, not ids. */
  const obsWhy = (ctx, more) => { const o = ctx && ctx.obs; if (!o) return 'OBS remote control is not available here'; const r = o.reason(); if (r) return r;
    if (!(ctx.session && ctx.session.controller)) return 'Take control to switch OBS'; return more ? more(o) : null; };
  const OBS_NAME = /^[^\u0000-\u001f]{1,200}$/;
  def({ id: 'obs.scene', label: 'OBS scene', group: 'obs', icon: 'camera', side: true, params: [{ name: 'scene', type: 'string', pattern: OBS_NAME }],
    run: (p, ctx) => ctx.obs.scene(p.scene), active: (s, p, ctx) => !!(ctx && ctx.obs && ctx.obs.program() === p.scene),
    disabled: (s, p, ctx) => obsWhy(ctx, o => o.hasScene(p.scene) ? null : 'OBS has no scene "' + p.scene + '"'),
    badge: (s, p, ctx) => ctx && ctx.obs && ctx.obs.program() === p.scene ? 'ON AIR' : ctx && ctx.obs && ctx.obs.preview() === p.scene ? 'PVW' : '' });
  def({ id: 'obs.preview', label: 'OBS preview scene', group: 'obs', icon: 'monitor', side: true, params: [{ name: 'scene', type: 'string', pattern: OBS_NAME }],
    run: (p, ctx) => ctx.obs.setPreview(p.scene), active: (s, p, ctx) => !!(ctx && ctx.obs && ctx.obs.preview() === p.scene),
    disabled: (s, p, ctx) => obsWhy(ctx, o => !o.studio() ? 'OBS is not in Studio Mode' : o.hasScene(p.scene) ? null : 'OBS has no scene "' + p.scene + '"') });
  def({ id: 'obs.transition', label: 'OBS transition', group: 'obs', icon: 'transition', side: true,
    run: (p, ctx) => ctx.obs.transition(), disabled: (s, p, ctx) => obsWhy(ctx, o => o.studio() ? null : 'OBS is not in Studio Mode') });
  def({ id: 'obs.source', label: 'OBS source show / hide', group: 'obs', icon: 'eye', side: true,
    params: [{ name: 'source', type: 'string', pattern: OBS_NAME }, { name: 'scene', type: 'string', pattern: OBS_NAME, optional: true }, { name: 'mode', type: 'enum', options: ['toggle', 'show', 'hide'], optional: true }],
    run: (p, ctx) => ctx.obs.source(p.scene || ctx.obs.program(), p.source, p.mode || 'toggle'),
    active: (s, p, ctx) => { const o = ctx && ctx.obs, it = o && o.item(p.scene || o.program(), p.source); return !!(it && it.enabled); },
    disabled: (s, p, ctx) => obsWhy(ctx, o => o.item(p.scene || o.program(), p.source) ? null : '"' + p.source + '" is not in OBS scene "' + (p.scene || o.program() || '?') + '"') });

  A.get = id => REG.get(id);
  A.list = () => [...REG.values()];

  /* ---------- validation (refuses unknown actions / parameters; no code is ever evaluated) ---------- */
  A.validate = function (spec, depth) {
    const errs = []; depth = depth || 0;
    if (!spec || typeof spec !== 'object') return ['Not an action'];
    const d = REG.get(spec.action); if (!d) return ['Unknown action "' + String(spec.action).slice(0, 40) + '"'];
    const p = spec.params || {}; if (typeof p !== 'object' || Array.isArray(p)) return ['Parameters must be an object'];
    const known = new Set((d.params || []).map(x => x.name));
    Object.keys(p).forEach(k => { if (!known.has(k)) errs.push(d.id + ': unknown parameter "' + k + '"'); });
    (d.params || []).forEach(x => {
      const v = p[x.name];
      if (v === undefined || v === null) { if (!x.optional) errs.push(d.id + ': "' + x.name + '" is required'); return; }
      if (x.type === 'enum' && !(typeof x.options === 'function' ? x.options() : x.options).includes(v)) errs.push(d.id + ': "' + x.name + '" must be one of the listed values');
      if (x.type === 'number' && !(typeof v === 'number' && isFinite(v) && v >= x.min && v <= x.max)) errs.push(d.id + ': "' + x.name + '" must be a number from ' + x.min + ' to ' + x.max);
      if (x.type === 'bool' && typeof v !== 'boolean') errs.push(d.id + ': "' + x.name + '" must be true or false');
      if (x.type === 'string' && !(typeof v === 'string' && v.length <= 200 && (!x.pattern || x.pattern.test(v)))) errs.push(d.id + ': "' + x.name + '" is not valid');
      if (x.type === 'steps') {
        if (depth > 0) errs.push('Macros cannot contain macros');
        else if (!Array.isArray(v) || !v.length || v.length > 20) errs.push('A macro needs 1 to 20 steps');
        else v.forEach((st, i) => { if (st && ['macro', 'folder', 'deck.back'].includes(st.action)) errs.push('Step ' + (i + 1) + ': not allowed in a macro'); else A.validate(st, depth + 1).forEach(e => errs.push('Step ' + (i + 1) + ': ' + e)); });
      }
    });
    return errs;
  };
  const steps = spec => spec.action === 'macro' ? spec.params.steps : [spec];
  /* ---------- state of a button ---------- */
  A.status = function (spec, state, ctx) {
    try {
      if (A.validate(spec).length) return { disabled: 'Invalid button' };
      const d = REG.get(spec.action), p = spec.params || {};
      if (spec.action === 'macro') { const sts = steps(spec).map(st => A.status(st, state, ctx)); const dis = sts.find(x => x.disabled && !x.optional); return { active: sts.length > 0 && sts.every(x => x.active), disabled: dis ? dis.disabled : (!d.side && needControl(state, p, ctx)) || null }; }
      const dis = (d.disabled && state && d.disabled(state, p, ctx)) || (!d.side && state && needControl(state, p, ctx)) || null;
      return { active: !!(d.active && state && d.active(state, p, ctx)), disabled: dis, badge: d.badge && state ? d.badge(state, p, ctx) : '' };
    } catch (e) { return { disabled: e.message }; }
  };
  /* ---------- execute ----------
     ctx.state(): current target state; ctx.commit(newState, label): saves it (preview save or live publish). */
  A.execute = async function (spec, ctx) {
    const errs = A.validate(spec); if (errs.length) throw new Error(errs.join('; '));
    let s = LMS().clone(ctx.state()), changed = false;
    const sideFx = [];
    for (const st of steps(spec)) {
      const d = REG.get(st.action), p = st.params || {};
      if (d.apply) { const before = JSON.stringify(s); const r = await d.apply(LMS().clone(s), p, Object.assign({}, ctx, { state: () => s })); if (r) { s = LMS().normalize(r); if (JSON.stringify(s) !== before) changed = true; } }
      if (d.run) sideFx.push([d, p]);
    }
    if (changed) { const why = needControl(s, {}, ctx); if (why) throw new Error(why); await ctx.commit(s, spec.label || REG.get(spec.action).label); }
    for (const [d, p] of sideFx) await d.run(p, ctx);
    return { changed, state: s };
  };

  /* ---------- icons (24×24 stroke paths) ---------- */
  A.ICONS = {
    camera: 'M3 7h11v10H3zM14 10l7-4v12l-7-4', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0', transition: 'M4 6h7v12H4zM13 6h7v12h-7zM9 12h6M13 9l3 3-3 3',
    filter: 'M3 5h18l-7 8v6l-4 2v-8z',
    tilt: 'M3 20h18M4 20L18 6M4 20l10-14M4 20l4-12', future: 'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7v5l3 3M3 4l3 3', outlook: 'M3 18c3-6 6-9 9-9s6 3 9 9M6 18c2-4 4-6 6-6s4 2 6 6M3 18h18', meso: 'M12 12m-7 0a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M19 5l-3 3',
    radar: 'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0M12 12L19 5', us: 'M3 8l4-2 6 1 5-2 3 3-1 5-3 2-2 4-3-1-4 1-3-3-2-4z', ref: 'M4 18c3-8 6-12 8-12s5 4 8 12M8 18c1-3 2-5 4-5s3 2 4 5',
    tower: 'M12 3v18M8 21h8M7 7a7 7 0 0 1 10 0M5 4a10 10 0 0 1 14 0', auto: 'M12 3l2 5 5 .5-4 3.5 1.5 5L12 14l-4.5 3 1.5-5-4-3.5 5-.5z', play: 'M8 5v14l11-7z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z', playpause: 'M4 5v14l8-7zM14 5h3v14h-3zM19 5h2v14h-2z',
    prev: 'M18 5v14L8 12zM6 5v14', next: 'M6 5v14l10-7zM18 5v14', latest: 'M5 12h11M12 6l6 6-6 6M20 5v14', faster: 'M4 6l7 6-7 6zM12 6l7 6-7 6z', slower: 'M20 6l-7 6 7 6zM12 6l-7 6 7 6z', loop: 'M4 12a8 8 0 0 1 14-5M20 12a8 8 0 0 1-14 5M18 3v4h-4M6 21v-4h4',
    layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5', opacity: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z', sat: 'M4 14l6 6M7 11l6 6M14 4l6 6-4 4-6-6zM3 21l3-3', map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z',
    zoomin: 'M10 10m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M21 21l-6.5-6.5M7 10h6M10 7v6', zoomout: 'M10 10m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M21 21l-6.5-6.5M7 10h6', pan: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
    north: 'M12 4v16M6 10l6-6 6 6', south: 'M12 4v16M6 14l6 6 6-6', east: 'M4 12h16M14 6l6 6-6 6', west: 'M4 12h16M10 6l-6 6 6 6',
    compass: 'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 5l3 7-3 7-3-7z', home: 'M3 11l9-7 9 7M5 10v10h14V10', search: 'M10 10m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M21 21l-6.5-6.5',
    warning: 'M12 3l10 18H2zM12 10v5M12 18v.5', fire: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-3 0-5 1-8z', follow: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 2v4M12 18v4M2 12h4M18 12h4', 'next-warning': 'M10 4l8 14H2zM10 10v3M20 8v8M17 12h6',
    clear: 'M6 6l12 12M18 6L6 18', region: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 10m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
    mode: 'M3 7h18v10H3zM7 11h4M15 11h2', live: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8', lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4', sync: 'M4 12a8 8 0 0 1 14-5l2-2v6h-6l2-2a5 5 0 0 0-9 3M20 12a8 8 0 0 1-14 5l-2 2v-6h6l-2 2a5 5 0 0 0 9-3',
    control: 'M8 11V6a2 2 0 0 1 4 0v5M12 10V5a2 2 0 0 1 4 0v6M16 10a2 2 0 0 1 4 0v3a8 8 0 0 1-16 0v-2a2 2 0 0 1 4 0', overlay: 'M3 5h18v14H3zM3 15h18M6 8h6', eraser: 'M4 18l8-12 8 8-6 6H8zM9 20h11', undo: 'M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2',
    standby: 'M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0', reset: 'M4 4v6h6M4 10a8 8 0 1 1 2 6', macro: 'M4 6h10M4 12h16M4 18h7M17 4l3 2-3 2M16 16l4 2-4 2', folder: 'M3 6h6l2 2h10v11H3z', back: 'M10 6l-6 6 6 6M4 12h16',
    fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', monitor: 'M3 4h18v12H3zM8 20h8M12 16v4', vel: 'M4 12h7M4 12l3-3M4 12l3 3M20 12h-7M20 12l-3-3M20 12l-3 3', cc: 'M7 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0M17 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
    zdr: 'M5 18V6M5 18h14M9 14l3-5 3 3 3-6', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', report: 'M5 3h10l4 4v14H5zM9 12h6M9 16h6M9 8h3', obs: 'M12 3v10M12 13m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 5h3M15 8h3', hurricane: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3c-5 0-8 4-8 7M12 21c5 0 8-4 8-7',
    county: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z', road: 'M8 3L4 21M16 3l4 18M12 5v3M12 11v3M12 17v3', city: 'M3 21V9l6-3v15M9 21V3l9 4v14M13 8v1M13 12v1M13 16v1', snow: 'M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9'
  };
  A.LAYER_ICONS = { awcams: 'camera', hotspots: 'fire', smoke: 'layers', rivers: 'opacity', windProb: 'hurricane', mesos: 'meso', spc: 'outlook', spcMd: 'outlook', radar: 'radar', radarSites: 'tower', stormTracks: 'latest', warnTor: 'warning', warnSvr: 'warning', warnFfw: 'warning', watches: 'warning', fireWx: 'fire', tropicalAlerts: 'hurricane', winterAlerts: 'snow', alertsAll: 'warning', fires: 'fire', perimeters: 'fire', satellite: 'sat', lightning: 'bolt', lsr: 'report', obs: 'obs', tropical: 'hurricane', counties: 'county', states: 'map', roads: 'road', cities: 'city', water: 'opacity' };
  /* Default label / icon / colour for a button spec. */
  A.describe = function (spec) {
    const d = REG.get(spec.action) || { label: '?', group: 'nav', icon: 'clear' }, p = spec.params || {}, S = LMS();
    let label = d.label, icon = d.icon;
    if (spec.action === 'layer.toggle' || spec.action === 'layer.set') { const l = S.layer(p.layer); label = l ? l.short : p.layer; icon = A.LAYER_ICONS[p.layer] || 'layers'; }
    if (spec.action === 'radar.product') { const x = S.SITE_PRODUCTS.find(q => q[0] === p.product); label = x ? x[2] : p.product; icon = { reflectivity: 'ref', velocity: 'vel', srv: 'vel', cc: 'cc', zdr: 'zdr', hhc: 'cc', echoTops: 'zdr', vil: 'zdr', rate: 'opacity', rain1h: 'opacity', rain3h: 'opacity', rainTotal: 'opacity' }[p.product] || 'ref'; }
    if (spec.action === 'radar.mosaic') { label = p.product && p.product !== 'reflectivity' ? (S.MOSAIC_PRODUCTS.find(q => q[0] === p.product) || [0, p.product])[1] : 'Mosaic'; if (/rain|rate/i.test(label)) icon = 'opacity'; }
    if (spec.action === 'nav.pan' && p.dir) { label = 'Pan ' + p.dir; icon = p.dir; }
    if (spec.action === 'nav.zoom') { label = p.delta > 0 ? 'Zoom in' : 'Zoom out'; icon = p.delta > 0 ? 'zoomin' : 'zoomout'; }
    if (spec.action === 'region.go') label = (S.REGIONS.find(r => r.id === p.region) || {}).name || p.region;
    if (spec.action === 'preset.apply') label = p.name || 'Preset';
    if (spec.action === 'bc.target') label = p.mode === 'live' ? 'Live mode' : 'Preview mode';
    if (spec.action === 'overlay.toggle') label = p.overlay === 'all' ? 'All overlays' : p.overlay === 'info' ? 'Radar info' : ((S.OVERLAYS.find(o => o.key === p.overlay) || {}).label || p.overlay);
    if (spec.action === 'satellite.product') label = String((S.SATELLITE_PRODUCTS.find(q => q[0] === p.product) || [0, p.product || ''])[1]).split(' (')[0];
    if (spec.action === 'basemap.set') label = String((S.STYLES.find(q => q[0] === p.style) || [0, p.style || ''])[1]).split(' (')[0];
    if (spec.action === 'radar.tilt') label = 'Tilt ' + ((p.tilt || 0) + 1);
    if (spec.action === 'radar.tiltStep') label = p.delta > 0 ? 'Tilt up' : 'Tilt down';
    if (spec.action === 'radar.future') label = p.model ? 'Future radar ' + p.model.toUpperCase() : 'Future radar';
    if (spec.action === 'radar.gate') label = 'Filter ' + p.min + (p.max != null && p.max < 90 ? '–' + p.max : '+') + ' dBZ';
    if (spec.action === 'radar.gateStep') label = p.delta > 0 ? 'Filter +5 dBZ' : 'Filter −5 dBZ';
    if (spec.action === 'radar.gateReset') label = 'No filter';
    if (spec.action === 'windProb.set') label = p.kt + ' kt prob';
    if (spec.action === 'spc.set') label = 'SPC D' + p.day + (p.day <= 2 && p.type && p.type !== 'cat' ? ' ' + { torn: 'TOR', wind: 'WIND', hail: 'HAIL' }[p.type] : '');
    if (spec.action === 'select.newestWarning') label = { tornado: 'Newest TOR', severe: 'Newest SVR', 'flash-flood': 'Newest FFW', any: 'Newest warning' }[p.event];
    if (spec.action === 'cam.show') label = p.name ? 'Cam: ' + p.name : 'Camera ' + p.id;
    if (spec.action === 'select.nextWarning') label = { tornado: 'Next TOR', severe: 'Next SVR', 'flash-flood': 'Next FFW', any: 'Next warning' }[p.event];
    if (spec.action === 'radar.loop') label = p.frames + ' frames';
    if (spec.action === 'obs.scene') label = p.scene;
    if (spec.action === 'obs.preview') label = 'PVW ' + p.scene;
    if (spec.action === 'obs.transition') label = 'TAKE (OBS)';
    if (spec.action === 'obs.source') label = ({ show: 'Show ', hide: 'Hide ' }[p.mode] || '') + p.source;
    return { label: spec.label || label || d.label, icon: spec.icon || icon, color: spec.color || GROUPS[d.group][1], group: d.group };
  };

  /* ---------- default Producer Deck profiles ---------- */
  let bid = 0; const B = (action, params, extra) => Object.assign({ id: 'b' + (++bid).toString(36), action, params: params || {} }, extra || {});
  const lt = k => B('layer.toggle', { layer: k }), rg = r => B('region.go', { region: r });
  /* Every radar control lives on the Radar pages (coverage pages keep only their macro, which may set radar as one step):
     "Radar" = one station (products, tilts, station) + playback; "Radar 2" = mosaic, future radar and radar-derived layers. */
  const radarPage = () => ({ id: 'radar', name: 'Radar', buttons: [
    B('radar.product', { product: 'reflectivity' }), B('radar.product', { product: 'velocity' }), B('radar.product', { product: 'srv' }), B('radar.product', { product: 'cc' }), B('radar.product', { product: 'zdr' }),
    B('radar.product', { product: 'hhc' }), B('radar.product', { product: 'echoTops' }), B('radar.product', { product: 'vil' }), B('radar.tiltStep', { delta: -1 }), B('radar.tiltStep', { delta: 1 }),
    B('radar.product', { product: 'rate' }), B('radar.product', { product: 'rain1h' }), B('radar.product', { product: 'rain3h' }), B('radar.product', { product: 'rainTotal' }), B('radar.site', {}),
    B('radar.playToggle'), B('radar.prev'), B('radar.next'), B('radar.latest'), B('radar.autoSite'),
    B('radar.slower'), B('radar.faster'), B('radar.gateStep', { delta: 5 }), B('radar.gateStep', { delta: -5 }), B('radar.gate', { min: 20 }), B('radar.gateReset')] });
  const radar2Page = () => ({ id: 'radar2', name: 'Radar 2', buttons: [
    B('radar.mosaic', {}), B('radar.mosaic', { product: 'rate' }), B('radar.mosaic', { product: 'rain1h' }), B('radar.mosaic', { product: 'rain3h' }), B('radar.mosaic', { product: 'rainTotal' }),
    B('radar.mosaic', { product: 'echoTops' }), B('radar.mosaic', { product: 'vil' }), B('radar.future', { model: 'hrrr' }), B('radar.future', { model: 'rrfs' }), lt('mesos'), lt('stormTracks'),
    lt('radarSites'), lt('radar'), B('layer.opacity', { layer: 'radar', delta: -0.15 }, { label: 'Radar −' }), B('layer.opacity', { layer: 'radar', delta: 0.15 }, { label: 'Radar +' }), B('radar.playToggle'),
    B('radar.prev'), B('radar.next'), B('radar.latest')] });
  const navPage = () => ({ id: 'nav', name: 'Navigate', buttons: [B('nav.zoom', { delta: 1 }), B('nav.pan', { dir: 'north' }), B('nav.zoom', { delta: -1 }), B('nav.search'), B('nav.resetView'),
    B('nav.pan', { dir: 'west' }), B('nav.resetBearing'), B('nav.pan', { dir: 'east' }), B('nav.gotoWarning'), B('nav.gotoIncident'), B('select.clear'), B('nav.pan', { dir: 'south' }), B('nav.follow'), B('select.nextWarning', { event: 'tornado' }), B('select.nextWarning', { event: 'any' })] });
  const regionsPage = () => ({ id: 'regions', name: 'Regions', buttons: LMS().REGIONS.map(r => rg(r.id)) });
  const bcPage = () => ({ id: 'broadcast', name: 'Broadcast', buttons: [B('bc.target', { mode: 'preview' }), B('bc.target', { mode: 'live' }), B('bc.takeLive'), B('bc.lock'), B('bc.autoSync'), B('bc.control'),
    B('overlay.toggle', { overlay: 'legend' }), B('overlay.toggle', { overlay: 'info' }), B('overlay.toggle', { overlay: 'brand' }), B('overlay.toggle', { overlay: 'all' }), B('ann.undo'), B('ann.clear'), B('bc.standby'), B('bc.reset'), B('deck.preview'), B('deck.fullscreen')] });
  const layersPage = () => ({ id: 'layers', name: 'Layers', buttons: ['warnTor', 'warnSvr', 'warnFfw', 'watches', 'alertsAll', 'fires', 'perimeters', 'satellite', 'lsr', 'lightning', 'tropical', 'obs', 'counties', 'roads', 'cities', 'spc', 'spcMd', 'hotspots', 'smoke', 'rivers', 'windProb'].map(lt).concat([B('spc.set', { day: 1 }), B('spc.set', { day: 2 }), B('spc.set', { day: 3 }), B('satellite.product', { product: 'airmass' }), B('satellite.product', { product: 'firetemp' }), B('satellite.product', { product: 'geocolorW' })]) });
  const M = (label, steps, icon) => B('macro', { steps }, { label, icon: icon || 'macro' });
  const S_ = (a, p) => ({ action: a, params: p || {} });
  A.MACROS = {
    tornado: () => M('Tornado coverage', [S_('layer.set', { layer: 'warnTor', on: true }), S_('radar.product', { product: 'reflectivity' }), S_('layer.set', { layer: 'counties', on: true }), S_('layer.set', { layer: 'cities', on: true }), S_('layer.set', { layer: 'stormTracks', on: true }), S_('layer.set', { layer: 'mesos', on: true }), S_('overlay.set', { overlay: 'info', on: true }), S_('overlay.set', { overlay: 'legend', on: true }), S_('layer.set', { layer: 'radar', on: true })], 'warning'),
    wildfire: () => M('Wildfire coverage', [S_('layer.set', { layer: 'radar', on: false }), S_('layer.set', { layer: 'fires', on: true }), S_('layer.set', { layer: 'perimeters', on: true }), S_('layer.set', { layer: 'hotspots', on: true }), S_('layer.set', { layer: 'fireWx', on: true }), S_('basemap.set', { style: 'satellite-labels' })], 'fire'),
    hurricane: () => M('Hurricane coverage', [S_('layer.set', { layer: 'tropical', on: true }), S_('layer.set', { layer: 'satellite', on: true }), S_('satellite.product', { product: 'ir' }), S_('layer.set', { layer: 'tropicalAlerts', on: true }), S_('region.go', { region: 'gulf' })], 'hurricane'),
    winter: () => M('Winter coverage', [S_('layer.set', { layer: 'winterAlerts', on: true }), S_('radar.mosaic', { product: 'reflectivity' }), S_('layer.set', { layer: 'obs', on: true }), S_('layer.set', { layer: 'cities', on: true })], 'snow'),
    disaster: () => M('Disaster overview', [S_('layer.set', { layer: 'alertsAll', on: true }), S_('layer.set', { layer: 'fires', on: true }), S_('layer.set', { layer: 'tropical', on: true }), S_('radar.mosaic', {}), S_('nav.resetView')], 'us')
  };
  const profile = (name, first) => ({ v: 1, name, grid: { cols: 5, rows: 4, size: 'm' }, pages: [first].concat([radarPage(), radar2Page(), layersPage(), navPage(), regionsPage(), bcPage()].filter(p => p.id !== first.id)) });
  A.defaultProfiles = function () {
    bid = 0;
    return [
      profile('Severe Weather Coverage', { id: 'main', name: 'Severe', buttons: [A.MACROS.tornado(), B('select.newestWarning', { event: 'tornado' }), lt('spc'), lt('spcMd'), B('spc.set', { day: 1, type: 'torn' }),
        lt('warnTor'), lt('warnSvr'), lt('warnFfw'), lt('watches'), lt('lsr'), B('select.nextWarning', { event: 'tornado' }), B('nav.gotoWarning'), B('select.clear'), B('bc.lock'), B('bc.takeLive'),
        rg('plains'), rg('southeast'), rg('midwest'), B('nav.zoom', { delta: 1 }), B('nav.zoom', { delta: -1 })] }),
      profile('Wildfire Coverage', { id: 'main', name: 'Wildfire', buttons: [A.MACROS.wildfire(), lt('fires'), lt('perimeters'), lt('fireWx'), lt('satellite'), B('satellite.product', { product: 'geocolor' }), B('nav.gotoIncident'), B('nav.follow'), lt('lightning'), B('bc.takeLive'),
        rg('california'), rg('pnw'), rg('rockies'), rg('southwest'), B('basemap.set', { style: 'satellite-labels' }), lt('hotspots'), B('nav.zoom', { delta: 1 }), B('nav.zoom', { delta: -1 }), lt('smoke'), B('bc.lock')] }),
      profile('Hurricane Coverage', { id: 'main', name: 'Hurricane', buttons: [A.MACROS.hurricane(), lt('tropical'), lt('tropicalAlerts'), lt('satellite'), B('satellite.product', { product: 'ir' }), B('satellite.product', { product: 'geocolor' }), lt('windProb'), B('windProb.set', { kt: 64 }), lt('warnTor'), B('bc.takeLive'),
        rg('gulf'), rg('florida'), rg('southeast'), rg('northeast'), lt('obs'), B('nav.search'), B('nav.zoom', { delta: 1 }), B('nav.zoom', { delta: -1 }), B('select.nextWarning', { event: 'any' }), B('bc.lock')] }),
      profile('Winter Weather Coverage', { id: 'main', name: 'Winter', buttons: [A.MACROS.winter(), lt('winterAlerts'), lt('alertsAll'), lt('counties'), lt('obs'), lt('roads'), lt('cities'), B('nav.search'), B('overlay.toggle', { overlay: 'legend' }), B('bc.takeLive'),
        rg('northeast'), rg('midwest'), rg('nplains'), rg('rockies'), rg('pnw'), lt('satellite'), B('nav.zoom', { delta: 1 }), B('nav.zoom', { delta: -1 }), B('select.nextWarning', { event: 'any' }), B('bc.lock')] }),
      profile('General Disaster Coverage', { id: 'main', name: 'General', buttons: [A.MACROS.disaster(), lt('alertsAll'), lt('fires'), lt('tropical'), lt('obs'), lt('satellite'), lt('lsr'), lt('lightning'), B('nav.search'), B('bc.takeLive'),
        rg('conus'), rg('alaska'), rg('hawaii'), B('nav.resetView'), B('select.nextWarning', { event: 'any' }), B('nav.gotoWarning'), B('nav.gotoIncident'), B('ann.clear'), B('bc.standby'), B('bc.lock')] })
    ];
  };
  /* Validate a whole imported / loaded profile; returns { ok, errors, profile } with invalid buttons dropped. */
  A.validateProfile = function (pr) {
    const errors = [];
    if (!pr || typeof pr !== 'object' || !Array.isArray(pr.pages) || !pr.pages.length) return { ok: false, errors: ['Not a Producer Deck profile'] };
    const g = pr.grid || {}, out = { v: 1, name: String(pr.name || 'Imported deck').slice(0, 80), grid: { cols: Math.max(2, Math.min(10, +g.cols || 5)), rows: Math.max(1, Math.min(8, +g.rows || 4)), size: ['s', 'm', 'l'].includes(g.size) ? g.size : 'm' }, pages: [] };
    const ids = new Set();
    pr.pages.slice(0, 30).forEach((pg, i) => {
      if (!pg || !Array.isArray(pg.buttons)) { errors.push('Page ' + (i + 1) + ' has no buttons'); return; }
      const page = { id: /^[\w-]{1,40}$/.test(pg.id) && !ids.has(pg.id) ? pg.id : 'p' + i, name: String(pg.name || 'Page ' + (i + 1)).slice(0, 40), buttons: [] }; ids.add(page.id);
      pg.buttons.slice(0, 80).forEach((b, k) => {
        if (b === null) { page.buttons.push(null); return; }   // empty slot
        const e = A.validate(b); if (e.length) { errors.push(page.name + ' button ' + (k + 1) + ': ' + e[0]); return; }
        const c = { id: /^[\w-]{1,40}$/.test(b.id) ? b.id : 'b' + i + '_' + k, action: b.action, params: JSON.parse(JSON.stringify(b.params || {})) };
        if (typeof b.label === 'string') c.label = b.label.slice(0, 40); if (typeof b.icon === 'string' && A.ICONS[b.icon]) c.icon = b.icon;
        if (/^#[0-9a-f]{6}$/i.test(b.color)) c.color = b.color; if (typeof b.key === 'string' && /^[\w`\-=[\];',./]$|^F([1-9]|1[0-2])$/.test(b.key)) c.key = b.key;
        page.buttons.push(c);
      });
      out.pages.push(page);
    });
    out.pages.forEach(pg => pg.buttons.forEach(b => { if (b && b.action === 'folder' && !out.pages.some(x => x.id === b.params.page)) errors.push('Folder "' + (b.label || b.params.page) + '" points to a missing page'); }));
    return { ok: !!out.pages.length, errors, profile: out };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = A;
  else { root.NS.LiveMap = Object.assign(root.NS.LiveMap || {}, { Actions: A }); }
})(typeof window !== 'undefined' ? window : globalThis);
