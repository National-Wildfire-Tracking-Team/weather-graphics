/* Live Map pure-logic tests (no browser, no network): state schema + Sentinel wire compatibility, radar frame timing,
   annotations, the action registry (validation, macros, live-mode guard) and default Producer Deck profiles. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../site/js/lmstate.js'); globalThis.__LMState = S;
const A = require('../site/js/lmactions.js');
let pass = 0, fail = 0;
const check = (n, c, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x !== undefined ? JSON.stringify(x).slice(0, 300) : ''); } };

// ---- state
const d = S.defaultState();
check('default state normalizes to itself', JSON.stringify(S.normalize(d)) === JSON.stringify(d));
const bad = S.normalize({ camera: { center: [500, 'x'], zoom: 99, pitch: 200 }, style: 'evil', radar: { source: 'site', product: 'nope', site: '<script>' }, overlays: { clock: { on: false, pos: 'zz' } }, annotations: { features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { kind: 'bogus' } }] } });
check('normalize clamps camera, rejects unknown style / product / station / annotation kinds', bad.camera.center[0] === 180 && bad.camera.zoom === 20 && bad.camera.pitch === 60 && bad.style === 'broadcast' && bad.radar.product === 'reflectivity' && bad.radar.site === null && bad.overlays.clock.on === false && bad.overlays.clock.pos === 'tr' && bad.annotations.features.length === 0, bad);
const cam = S.fitCamera([-125, 24, -66.5, 49.5]);
check('fitCamera frames the U.S. at ~zoom 4.4 for 1920×1080 (512 px tiles)', cam.zoom > 4.2 && cam.zoom < 4.6 && Math.abs(cam.center[0] + 95.75) < 0.01, cam);
// wire / Sentinel compatibility
const s1 = S.normalize(d); s1.radar.source = 'site'; s1.radar.product = 'velocity'; s1.radar.site = 'KTLX'; s1.layers.fires.on = true; s1.selected.warning = { id: 'urn:x', label: 'Tornado Warning for Cleveland County', event: 'Tornado Warning', bounds: [-98, 35, -97, 36] };
s1.annotations.features.push(S.annotation('arrow', [[-98, 35], [-97, 35.5]], { color: '#FFFFFF', width: 5 }), S.annotation('freehand', [[-98, 35], [-97.5, 35.2], [-97, 35.1]], {}));
const w = S.toWire(s1);
check('wire has Sentinel fields (camera, layers, radar, focus, chrome) and the gs namespace', w.camera && w.layers.radarSites === true && w.layers.mrms === false && w.layers.weatherAlerts && w.layers.incidentLocations && w.focus.kind === 'warning' && w.chrome && w.gs.radar.site === 'KTLX', w.layers);
check('wire round-trips exactly through fromWire', JSON.stringify(S.fromWire(JSON.parse(JSON.stringify(w)))) === JSON.stringify(S.normalize(s1)));
const sentinel = { v: 1, camera: { center: [-120, 38], zoom: 6, bearing: 0, pitch: 0 }, tab: 'wildfire', basemap: 'satellite', layers: { incidentLocations: true, weatherAlerts: true, mrms: false }, alerts: { categories: ['warning', 'watch'] }, radar: { product: 'reflectivity', playing: false, opacity: 0.7 }, annotations: { type: 'FeatureCollection', features: [] } };
const fs = S.fromWire(sentinel);
check('a Sentinel-published state renders here (fires, alerts + watches, satellite basemap, radar off)', fs.layers.fires.on && fs.layers.perimeters.on && fs.layers.warnTor.on && fs.layers.watches.on && !fs.layers.radar.on && fs.style === 'satellite-labels', fs.layers);
check('fromWire refuses a state without camera', S.fromWire({ layers: {} }) === null);
check('diff: identical → none; moved camera → camera', S.diff(s1, s1).length === 0 && S.diff(s1, Object.assign(S.clone(s1), { camera: { center: [-90, 35], zoom: 6, bearing: 0, pitch: 0 } }))[0] === 'camera');
// presets
const pr = S.presetFromState(s1), applied = S.applyPreset(S.defaultState(), pr);
check('preset keeps camera, radar station/product and layers but not annotations or selection', applied.radar.site === 'KTLX' && applied.radar.product === 'velocity' && applied.layers.fires.on && applied.annotations.features.length === 0 && !applied.selected.warning);

// ---- radar frame timing (shared timestamps)
const times = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 11, 1, 18, i * 5)).toISOString());
check('paused, no frame pinned → newest frame', S.frameIndex({ playing: false, frameTime: null }, times, 0) === 11);
check('paused on a pinned time → nearest frame', S.frameIndex({ playing: false, frameTime: '2026-12-01T18:21:00Z' }, times, 0) === 4);
const r = { playing: true, frames: 6, frameMs: 500, playEpoch: 1000 };
const seq = [1000, 1499, 1500, 3999, 4000, 5499, 5500].map(t => S.frameIndex(r, times, t));
check('playing: frame from (serverNow − playEpoch) / frameMs over the last N frames, newest dwells', JSON.stringify(seq) === JSON.stringify([6, 6, 7, 11, 11, 11, 6]), seq);
check('two screens with the same server time show the same frame', S.frameIndex(r, times, 123456) === S.frameIndex(Object.assign({}, r), times.slice(), 123456));

// ---- annotations
const c = S.annotation('circle', [[-97, 35], [-96, 35]], { color: '#4C9BFF', width: 3 });
check('circle: 65-point polygon with radius in km', c.geometry.coordinates[0].length === 65 && Math.abs(c.properties.radiusKm - 91.1) < 1, c.properties.radiusKm);
const m = S.annotation('measure', [[-97, 35], [-96, 35]]);
check('measure: distance label in miles and km', /mi \(\d+ km\)/.test(m.properties.text), m.properties.text);
const a = S.annotation('arrow', [[-97, 35], [-97, 36]]);
check('arrow: heading north ≈ 0°', Math.abs(a.properties.heading) < 0.5 || Math.abs(a.properties.heading - 360) < 0.5);
check('colors and widths are sanitized', S.annotation('line', [[0, 0], [1, 1]], { color: 'javascript:x', width: 999 }).properties.color === '#F2453D');

// ---- actions
const ctx = (st, extra) => { const o = Object.assign({ state: () => st, now: () => 5000, target: 'preview', session: { controller: true }, frameTimes: () => times }, extra || {}); o.commit = async n => { o.last = n; }; return o; };
check('unknown action refused', A.validate({ action: 'eval', params: { code: 'x' } })[0].startsWith('Unknown action'));
check('unknown parameter refused', A.validate({ action: 'radar.toggle', params: { x: 1 } }).length === 1);
check('enum parameter checked', A.validate({ action: 'radar.product', params: { product: 'rm -rf' } }).length === 1 && A.validate({ action: 'radar.product', params: { product: 'cc' } }).length === 0);
check('number range checked', A.validate({ action: 'nav.zoom', params: { delta: 100 } }).length === 1);
check('nested macros refused', A.validate({ action: 'macro', params: { steps: [{ action: 'macro', params: { steps: [{ action: 'radar.toggle' }] } }] } }).length > 0);
check('macro of 21 steps refused', A.validate({ action: 'macro', params: { steps: Array.from({ length: 21 }, () => ({ action: 'radar.toggle' })) } }).length > 0);
let st = S.defaultState(), cx = ctx(st);
let res = await A.execute(A.MACROS.tornado(), cx);
check('tornado macro: warnings, single-site reflectivity, counties, cities, radar info on — one commit', res.changed && cx.last.layers.warnTor.on && cx.last.radar.source === 'site' && cx.last.radar.product === 'reflectivity' && cx.last.layers.counties.on && cx.last.overlays.station.on, cx.last.radar);
st = S.defaultState(); cx = ctx(st); res = await A.execute(A.MACROS.wildfire(), cx);
check('wildfire macro: radar off, fires + perimeters + fire weather on, satellite basemap', !cx.last.layers.radar.on && cx.last.layers.fires.on && cx.last.layers.perimeters.on && cx.last.layers.fireWx.on && cx.last.style === 'satellite-labels');
st = S.defaultState(); cx = ctx(st); await A.execute(A.MACROS.hurricane(), cx);
check('hurricane macro: tropical, satellite, tropical alerts, Gulf Coast view', cx.last.layers.tropical.on && cx.last.layers.satellite.on && cx.last.layers.tropicalAlerts.on && cx.last.region === 'Gulf Coast');
st = S.defaultState(); cx = ctx(st); await A.execute({ action: 'radar.play' }, cx);
check('play sets the shared play epoch from the server clock', cx.last.radar.playing && cx.last.radar.playEpoch === 5000);
st = S.normalize(Object.assign(S.defaultState(), { radar: { playing: false, frameTime: null } })); cx = ctx(st); await A.execute({ action: 'radar.prev' }, cx);
check('previous frame pins the frame before the newest', cx.last.radar.frameTime === times[10] && !cx.last.radar.playing);
st = S.defaultState(); cx = ctx(st); const before = st.camera.center[1]; await A.execute({ action: 'nav.pan', params: { dir: 'north' } }, cx);
check('pan north moves the camera north', cx.last.camera.center[1] > before);
st = S.defaultState(); cx = ctx(st, { target: 'live', session: { controller: false } });
let err = null; try { await A.execute({ action: 'radar.toggle' }, cx); } catch (e) { err = e.message; }
check('live mode without control: state actions refused before anything is sent', /control/.test(err || ''), err);
check('button status shows disabled reason in live mode without control', /control/.test(A.status({ action: 'layer.toggle', params: { layer: 'fires' } }, st, cx).disabled || ''));
check('button status: active state reflects the synchronized state', A.status({ action: 'layer.toggle', params: { layer: 'warnTor' } }, S.defaultState(), ctx(S.defaultState())).active === true);
let ran = null; cx = ctx(S.defaultState(), { takeLive: async () => { ran = 'take'; }, session: { controller: true, hasPreview: true } });
await A.execute({ action: 'bc.takeLive' }, cx); check('side-effect action runs (Take Live)', ran === 'take');

// ---- profiles
const P = A.defaultProfiles();
check('five default profiles', P.length === 5 && P.map(p => p.name).join('|') === 'Severe Weather Coverage|Wildfire Coverage|Hurricane Coverage|Winter Weather Coverage|General Disaster Coverage');
const allOk = P.every(p => { const v = A.validateProfile(p); return v.ok && !v.errors.length && v.profile.pages.length === p.pages.length; });
check('radar controls only on the Radar pages: coverage pages have no radar buttons (macros excepted)', P.every(p => !p.pages[0].buttons.some(b => /^radar\./.test(b.action) || (b.action === 'layer.toggle' && /^(radar|radarSites|stormTracks|mesos)$/.test(b.params.layer)))));
// ---- batch: tilts, future radar, SPC, newest warning
{ const st = S.normalize({}); const ctx = { target: 'preview' };
  check('tilt: station products N1/N2/N3; titled "TILT n"; clamped 0-3', S.normalize({ radar: { source: 'site', site: 'KTLX', tilt: 2 } }).radar.tilt === 2 && S.normalize({ radar: { tilt: 9 } }).radar.tilt === 0 && /TILT 3/.test(S.radarTitle(S.normalize({ radar: { source: 'site', site: 'KTLX', tilt: 2, product: 'velocity' } }))));
  check('future radar: own source, labelled as a model forecast, starts at the first forecast hour when paused', S.normalize({ radar: { source: 'future' } }).radar.source === 'future' && /MODEL FORECAST/.test(S.radarTitle(S.normalize({ radar: { source: 'future' } }))) && S.frameIndex({ source: 'future', playing: false }, ['2026-01-01T00:00:00Z', '2026-01-01T01:00:00Z'], 0) === 0 && S.frameIndex({ source: 'site', playing: false }, ['2026-01-01T00:00:00Z', '2026-01-01T01:00:00Z'], 0) === 1);
  check('SPC: day 3 is categorical only; spc change is listed in the preview/live diff', S.normalize({ spc: { day: 3, type: 'torn' } }).spc.type === 'cat' && S.diff(st, S.normalize({ spc: { day: 2, type: 'torn' } })).includes('SPC outlook'));
  check('future radar model: HRRR by default, RRFS kept, junk refused, named on air', S.normalize({ radar: { source: 'future' } }).radar.model === 'hrrr' && S.normalize({ radar: { source: 'future', model: 'rrfs' } }).radar.model === 'rrfs' && S.normalize({ radar: { model: 'nam' } }).radar.model === 'hrrr'
    && /RRFS MODEL FORECAST/.test(S.radarTitle(S.normalize({ radar: { source: 'future', model: 'rrfs' } }))) && S.fromWire(S.toWire(S.normalize({ radar: { source: 'future', model: 'rrfs' } }))).radar.model === 'rrfs');
  check('new actions validate: tilt, tilt step, future radar, SPC day/type, newest warning', ['radar.tilt', 'radar.tiltStep', 'radar.future', 'spc.set', 'select.newestWarning'].every(id => A.list().some(d => d.id === id)) && !A.validate({ action: 'spc.set', params: { day: 1, type: 'torn' } }).length && A.validate({ action: 'radar.tilt', params: { tilt: 7 } }).length === 1);
}
check('radar.future picks the model; a button saved without one keeps the model already picked', await (async () => { const a = (await A.execute({ action: 'radar.future', params: { model: 'rrfs' } }, ctx(S.defaultState()))).state, b = (await A.execute({ action: 'radar.future', params: {} }, ctx(S.normalize({ radar: { model: 'rrfs' } })))).state;
    return a.radar.source === 'future' && a.radar.model === 'rrfs' && b.radar.source === 'future' && b.radar.model === 'rrfs' && A.validate({ action: 'radar.future', params: { model: 'nam' } }).length === 1 && !A.validate({ action: 'radar.future', params: {} }).length; })());
check('Radar pages: every mosaic and station product, tilts, future radar, station picking, playback, radar layers and opacity', P.every(p => { const r = { buttons: p.pages.filter(x => /^radar/.test(x.id)).flatMap(x => x.buttons) }, has = (a, k, v) => r.buttons.some(b => b.action === a && (k ? b.params[k] === v : true));
  return S.MOSAIC_PRODUCTS.every(x => has('radar.mosaic', x[0] === 'reflectivity' ? null : 'product', x[0])) && S.SITE_PRODUCTS.every(x => has('radar.product', 'product', x[0])) && ['radar.site', 'radar.autoSite', 'radar.tiltStep', 'radar.playToggle', 'radar.prev', 'radar.next', 'radar.latest', 'radar.slower', 'radar.faster'].every(a => has(a)) && has('radar.future', 'model', 'hrrr') && has('radar.future', 'model', 'rrfs') && ['radar', 'radarSites', 'stormTracks', 'mesos'].every(l => has('layer.toggle', 'layer', l)) && has('layer.opacity', 'layer', 'radar'); }));
check('all Live Map radar is NEXRAD Level 3: mosaic = reflectivity, rate, 1-h, 3-h, storm total, echo tops, VIL', S.MOSAIC_PRODUCTS.map(x => x[0]).join() === 'reflectivity,rate,rain1h,rain3h,rainTotal,echoTops,vil' && !S.DIRECT_PRODUCTS.length && S.SITE_PRODUCTS.some(x => x[0] === 'rate'));
check('reflectivity gate filter: clamped -30..90, min never above max, active only when narrowed, actions step / set / reset', (() => {
  const g = S.normalize({ radar: { gate: { min: 40, max: 20 } } }).radar.gate, d = S.normalize({}).radar.gate;
  return g.min === 20 && g.max === 20 && d.min === -30 && d.max === 90 && !S.gateActive(S.normalize({}).radar) && S.gateActive({ gate: { min: 20, max: 90 } })
    && !A.validate({ action: 'radar.gate', params: { min: 20 } }).length && A.validate({ action: 'radar.gate', params: { min: 200 } }).length === 1 && ['radar.gateStep', 'radar.gateReset'].every(id => A.list().some(x => x.id === id));
})());
check('every default button validates', allOk, P.map(p => A.validateProfile(p).errors).flat().slice(0, 3));
const imp = A.validateProfile({ name: 'x', grid: { cols: 99 }, pages: [{ id: 'a', buttons: [{ action: 'layer.toggle', params: { layer: 'fires' }, color: 'red;}', key: 'F5' }, { action: 'nope' }, { action: 'folder', params: { page: 'zzz' } }] }] });
check('import: invalid buttons dropped, colours sanitized, grid clamped, missing folder target reported', imp.profile.pages[0].buttons.length === 2 && !imp.profile.pages[0].buttons[0].color && imp.profile.pages[0].buttons[0].key === 'F5' && imp.profile.grid.cols === 10 && imp.errors.length === 2, imp);
check('describe gives every action a label, icon and category colour', A.list().every(d => { const x = A.describe({ action: d.id, params: {} }); return x.label && A.ICONS[x.icon] && /^#/.test(x.color); }));

// ---- OBS remote control actions (side effects only; the server re-validates)
{
  const calls = [];
  const obs = { reason: () => null, program: () => 'Cam 1', preview: () => null, studio: () => false, hasScene: n => ['Cam 1', 'Map'].includes(n),
    item: (sc, n) => sc === 'Cam 1' && n === 'Webcam' ? { id: 3, enabled: true } : null,
    scene: n => calls.push(['scene', n]), setPreview: n => calls.push(['preview', n]), transition: () => calls.push(['transition']), source: (sc, n, m) => calls.push(['source', sc, n, m]) };
  const st = S.defaultState(), ctl = { obs, session: { controller: true } };
  check('obs.scene validates a scene name; empty / control characters refused', !A.validate({ action: 'obs.scene', params: { scene: 'Cam 1' } }).length && A.validate({ action: 'obs.scene', params: {} }).length && A.validate({ action: 'obs.scene', params: { scene: 'a\u0001' } }).length);
  check('obs.scene: active + ON AIR badge for the program scene', (x => x.active && x.badge === 'ON AIR' && !x.disabled)(A.status({ action: 'obs.scene', params: { scene: 'Cam 1' } }, st, ctl)));
  check('obs.scene: disabled for a scene OBS does not have, without control, or when OBS is unreachable',
    /no scene/.test(A.status({ action: 'obs.scene', params: { scene: 'Nope' } }, st, ctl).disabled) && /control/.test(A.status({ action: 'obs.scene', params: { scene: 'Map' } }, st, { obs, session: { controller: false } }).disabled)
    && /not connected/.test(A.status({ action: 'obs.scene', params: { scene: 'Map' } }, st, { obs: Object.assign({}, obs, { reason: () => 'The OBS computer is not connected' }), session: { controller: true } }).disabled)
    && /not available/.test(A.status({ action: 'obs.scene', params: { scene: 'Map' } }, st, { session: { controller: true } }).disabled));
  check('obs.transition / obs.preview need Studio Mode', /Studio Mode/.test(A.status({ action: 'obs.transition' }, st, ctl).disabled) && /Studio Mode/.test(A.status({ action: 'obs.preview', params: { scene: 'Map' } }, st, ctl).disabled));
  check('obs.source: active when the source is visible in the program scene', A.status({ action: 'obs.source', params: { source: 'Webcam' } }, st, ctl).active);
  let committed = 0;
  await A.execute({ action: 'macro', params: { steps: [{ action: 'region.go', params: { region: 'plains' } }, { action: 'obs.scene', params: { scene: 'Map' } }, { action: 'obs.source', params: { source: 'Webcam', mode: 'hide' } }] } },
    { target: 'preview', state: () => st, commit: async () => { committed++; }, obs, session: { controller: true } });
  check('macro: map change committed once, then OBS scene switch and source hide run in order', committed === 1 && JSON.stringify(calls) === JSON.stringify([['scene', 'Map'], ['source', 'Cam 1', 'Webcam', 'hide']]), calls);
  check('describe: OBS buttons are labelled by scene / source', A.describe({ action: 'obs.scene', params: { scene: 'Cam 2' } }).label === 'Cam 2' && A.describe({ action: 'obs.source', params: { source: 'Reporter', mode: 'show' } }).label === 'Show Reporter');
}

console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
