/* Live Map batch: more Level 3 radar (SRV, hydrometeor classification, echo tops, VIL, higher tilts), mesocyclones,
   SPC outlooks + mesoscale discussions, HRRR future radar, new-warning alerts, Deck Radar 2 page.
   Real public data (AWS Level 3, NOAA MapServer, Sentinel's AWS model frames). Local Supabase + :8765. */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const U = await users('lmb' + Date.now().toString(36));
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 } });
await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
const until = (fn, arg, ms) => p.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const title = () => document.querySelector('#lmsPreview [data-ov="title"]') ? document.querySelector('#lmsPreview [data-ov="title"]').textContent : '';
await p.goto(SITE + 'index.html#/live'); await until(() => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await p.evaluate(([e, pw]) => NS.Cloud.signIn(e, pw), [U.producer.email, PASSWORD]); await p.evaluate(() => NS.App.render());
await p.waitForSelector('#createSession'); await p.fill('#newSessionTitle', 'Batch'); await p.click('#createSession');
await until(() => NS.LiveMap.debug && NS.LiveMap.debug.sync.previewVersion >= 1, null, 30000);

// ---- single-station Level 3 products (KTLX: WSR-88D; clear air still sends valid products)
await p.evaluate(() => document.querySelectorAll('#lmsLeft details').forEach(d => { d.open = true; })); await p.waitForTimeout(300);   // less-used sections start folded; an opened one stays open
await p.click('#lmsSrcSite');
await p.evaluate(() => NS.LiveMap.debug.sync.setPreview(Object.assign(NS.LiveMap.State.clone(NS.LiveMap.debug.sync.preview), { radar: Object.assign({}, NS.LiveMap.debug.sync.preview.radar, { source: 'site', site: 'KTLX', autoSite: false }) })));
for (const [prod, code, re] of [['srv', 56, 'STORM-RELATIVE VELOCITY'], ['echoTops', 135, 'ECHO TOPS'], ['vil', 134, 'VERTICALLY INTEGRATED LIQUID'], ['hhc', 165, 'HYDROMETEOR CLASSIFICATION']]) {
  await p.selectOption('#lmsProduct', prod);
  check(prod + ': Level 3 product ' + code + ' decoded and drawn as a GPU sweep, titled', await until(([c, t]) => { const r = NS.LiveMap.debug.pv; const el = document.querySelector('#lmsPreview [data-ov="title"]'); return r.rf && r.rf.kind === 'site' && r.scanMeta && r.scanMeta.productCode === c && r.scanMeta.sweep && el && new RegExp(t).test(el.textContent); }, [code, re], 60000));
}
check('hydrometeor classification legend lists the classes', await until(() => /HAIL/i.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || '')));
await p.selectOption('#lmsProduct', 'reflectivity'); await p.selectOption('#lmsTilt', '1');
check('2nd tilt: N1B (product 153 above 0.5°), title says TILT 2', await until(() => { const r = NS.LiveMap.debug.pv; const el = document.querySelector('#lmsPreview [data-ov="title"]'); return r.scanMeta && r.scanMeta.productCode === 153 && r.scanMeta.elevation > 0.6 && el && /TILT 2/.test(el.textContent); }, null, 60000));
console.log('    tilt 2 elevation:', await p.evaluate(() => NS.LiveMap.debug.pv.scanMeta.elevation));
// ---- reflectivity gate filter
await p.fill('#lmsGateMin', '20'); await p.press('#lmsGateMin', 'Enter'); await p.locator('#lmsGateMin').blur();
check('gate filter ≥ 20 dBZ: shared state, applied on the GPU sweep, noted in the on-air legend', await until(() => { const s = NS.LiveMap.debug.sync.preview.radar, l = NS.LiveMap.debug.pv._sweeps[0]; return s.gate.min === 20 && s.gate.max === 90 && l.valueRange()[0] === 20 && l.valueRange()[1] > 1e8 && /FILTERED ≥ 20 dBZ/.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || ''); }, null, 30000));
await p.selectOption('#lmsProduct', 'velocity');
check('… not applied to velocity (only dBZ products)', await until(() => { const r = NS.LiveMap.debug.pv; return r.scanMeta && r.scanMeta.productCode === 154 && r._sweeps[0].valueRange()[0] < -1e8; }, null, 60000));
await p.selectOption('#lmsProduct', 'reflectivity');

// ---- mosaic echo tops
await p.click('#lmsSrcMosaic'); await p.selectOption('#lmsProduct', 'echoTops');
check('Level 3 mosaic echo tops (EET from every radar in view)', await until(() => { const r = NS.LiveMap.debug.pv, el = document.querySelector('#lmsPreview [data-ov="title"]'); return r.rf && r.rf.kind === 'l3mosaic' && r.frameShown && el && /ECHO TOPS/.test(el.textContent); }, null, 90000));

// ---- future radar (HRRR)
await p.click('#lmsSrcFuture');
check('future radar honours the gate filter (no colour below 20 dBZ)', await until(() => { const r = NS.LiveMap.debug.pv; if (!r.rf || r.rf.kind !== 'future') return false; const rc = r.map.getPaintProperty('lm-radar', 'raster-color'); if (!rc) return false;
  const enc = r.rf.encoding; for (let i = 5; i + 1 < rc.length; i += 2) { const b = rc[i], dbz = enc.lo + (b - 1) / 254 * (enc.hi - enc.lo); if (dbz < 19.5 && dbz > 5 && !/,0\)$/.test(rc[i + 1])) return false; } return true; }, null, 60000));
check('future radar: HRRR frames from AWS drawn on the preview', await until(() => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.kind === 'future' && r.frameShown && r.map.getLayoutProperty('lm-radar', 'visibility') === 'visible'; }, null, 60000));
check('… labelled as a model forecast, not observed radar, with valid time and run', await until(() => /MODEL FORECAST · NOT OBSERVED RADAR/.test(document.querySelector('#lmsPreview [data-ov="title"]').textContent) && /FORECAST VALID .* HRRR \d\dZ RUN \+\d+ H/.test((document.querySelector('#lmsPreview [data-ov="frameTime"]') || {}).textContent || '')));
check('… attribution names the HRRR model', await until(() => /HRRR/.test(document.querySelector('#lmsPreview [data-ov="attribution"]').textContent)));
console.log('    future frames:', await p.evaluate(() => NS.LiveMap.debug.pv.rf.frames.length), 'run', await p.evaluate(() => new Date(NS.LiveMap.debug.pv.rf.run).toISOString()));

// ---- future radar: switch to RRFS (Studio model picker) and back
check('future radar model picker shown, HRRR by default', await until(() => { const e = document.querySelector('#lmsFutureModel'); return e && e.value === 'hrrr' && !document.querySelector('#lmsProduct'); }));
await p.selectOption('#lmsFutureModel', 'rrfs');
check('RRFS: preview state carries the model', await until(() => NS.LiveMap.debug.sync.preview.radar.model === 'rrfs'));
check('RRFS: frames from AWS drawn on the preview', await until(() => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.kind === 'future' && r.rf.model === 'RRFS' && r.frameShown && /\/rrfs\//.test(r.frameShown.url) && r.map.getLayoutProperty('lm-radar', 'visibility') === 'visible'; }, null, 60000));
check('RRFS: title, run line, legend and credit name RRFS', await until(() => { const q = k => (document.querySelector('#lmsPreview [data-ov="' + k + '"]') || {}).textContent || '';
  return /NOT OBSERVED RADAR/.test(q('title')) && /RRFS MODEL FORECAST/.test(q('title')) && /FORECAST VALID .* RRFS \d\dZ RUN \+\d+ H/.test(q('frameTime')) && /RRFS/.test(q('legend')) && /NOAA RRFS/.test(q('attribution')); }, null, 30000));
console.log('    RRFS future frames:', await p.evaluate(() => NS.LiveMap.debug.pv.rf.frames.length), 'run', await p.evaluate(() => new Date(NS.LiveMap.debug.pv.rf.run).toISOString()));
await p.selectOption('#lmsFutureModel', 'hrrr');
check('back to HRRR frames', await until(() => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.model === 'HRRR' && r.frameShown && /\/hrrr\//.test(r.frameShown.url); }, null, 60000));

// ---- SPC outlook + MDs + mesocyclones
await p.check('input[data-layer="spc"]');
check('SPC Day 1 categorical outlook loaded from NOAA (legend shows it, or "No outlook area")', await until(() => { const f = NS.LiveMap.Data.spcFeed(1, 'cat'); return f.data && !f.error && /SPC DAY 1 OUTLOOK/.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || ''); }, null, 60000));
console.log('    SPC day 1 areas:', await p.evaluate(() => NS.LiveMap.Data.spcFeed(1, 'cat').data.features.map(f => f.properties.name).join(', ') || 'none'));
await p.selectOption('#lmsSpcDay', '2'); await p.selectOption('#lmsSpcType', 'torn');
check('SPC Day 2 tornado probability selected and loaded', await until(() => { const s = NS.LiveMap.debug.sync.preview.spc, f = NS.LiveMap.Data.spcFeed(2, 'torn'); return s.day === 2 && s.type === 'torn' && f.data && !f.error; }, null, 60000));
// SPC's hatched (conditional intensity) areas: drawn with fill-pattern on top of the probabilities, keyed in the legend.
// Compared against SPC's own Day 1 tornado intensity layer, so the check holds on days with and without a hatch.
await p.selectOption('#lmsSpcDay', '1'); await p.selectOption('#lmsSpcType', 'torn');
const cig = await p.evaluate(async () => ((await (await fetch('https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer/2/query?where=1%3D1&outFields=label&f=json')).json()).features || []).filter(f => /^CIG\d$/.test(f.attributes.label)).map(f => f.attributes.label));
check('SPC Day 1 tornado: every SPC hatched area is in the feed as a hatch feature', await until(n => { const f = NS.LiveMap.Data.spcFeed(1, 'torn'); return f.data && !f.error && f.data.features.filter(x => x.properties.hatch).length === n; }, cig.length, 60000));
check('SPC hatch: pattern images installed and the hatch layer shown with the outlook', await until(() => { const m = NS.LiveMap.debug.pv.map; return ['spc-hatch-1', 'spc-hatch-2', 'spc-hatch-3'].every(i => m.hasImage(i)) && m.getLayoutProperty('lm-spc-hatch', 'visibility') === 'visible' && m.getLayoutProperty('lm-spc-fill', 'visibility') === 'visible'; }, null, 30000));
check('SPC hatch: legend keys "EF2+ POSSIBLE" when SPC has a CIG1 tornado area' + (cig.includes('CIG1') ? '' : ' (none today: legend must not show it)'), await until(want => /EF2\+ POSSIBLE/.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || '') === want, cig.includes('CIG1'), 30000));
console.log('    SPC Day 1 tornado hatched areas:', cig.join(', ') || 'none');
await p.check('input[data-layer="spcMd"]');
check('SPC mesoscale discussions loaded (empty is valid)', await until(() => { const f = NS.LiveMap.Data.feeds.spcMd; return f.data && !f.error; }, null, 40000));
await p.check('input[data-layer="mesos"]'); await p.click('button[data-region="southeast"]');
check('mesocyclones (Level 3 NMD) loaded for the view (empty is valid)', await until(() => { const r = NS.LiveMap.debug.pv; return r._data['lm-meso'] && !r.mesosError; }, null, 90000));
console.log('    mesocyclones in view:', await p.evaluate(() => NS.LiveMap.debug.pv._data['lm-meso'].features.length), '· MDs:', await p.evaluate(() => NS.LiveMap.Data.feeds.spcMd.data.features.length));

// ---- new-warning alert: the watcher announces a warning that was not in the previous load (test-only alert injected into the feed)
await until(() => !!NS.LiveMap.Data.feeds.alerts.data, null, 60000);
await p.evaluate(() => { const f = NS.LiveMap.Data.feeds.alerts, now = Date.now();
  f.data = f.data.concat([{ id: 'test-tor-' + now, event: 'Tornado Warning', headline: 'TEST ONLY Tornado Warning', areaDesc: 'Test County, OK', sent: new Date(now).toISOString(), expires: new Date(now + 3600000).toISOString(),
    geometry: { type: 'Polygon', coordinates: [[[-97.6, 35.3], [-97.2, 35.3], [-97.2, 35.6], [-97.6, 35.6], [-97.6, 35.3]]] } }]); f.emit(); });
check('new tornado warning raises a toast for the producer', await until(() => [...document.querySelectorAll('.lm-toast > div')].some(e => /NEW TORNADO WARNING/.test(e.textContent))));
await p.evaluate(() => [...document.querySelectorAll('.lm-toast > div')].find(e => /NEW TORNADO WARNING/.test(e.textContent)).querySelector('button').click());
check('"Go to it" selects the warning on the preview and frames it', await until(() => { const w = NS.LiveMap.debug.sync.preview.selected.warning; return w && /^test-tor-/.test(w.id) && Math.abs(NS.LiveMap.debug.sync.preview.camera.center[0] + 97.4) < 1; }, null, 20000));
await p.evaluate(() => { const f = NS.LiveMap.Data.feeds.alerts; f.data = f.data.filter(a => !/^test-tor-/.test(a.id)); f.emit(); });
check('no page errors', !errs.length, errs.slice(0, 3));
await b.close(); process.exit(summary() ? 1 : 0);
