/* Live Map: radar sites and storm reports are clickable on the producer's preview (Studio and Producer Deck).
   Real data: NEXRAD station list (api.weather.gov), NEXRAD Level 3 on AWS and NWS Local Storm Reports (IEM). Local Supabase + :8765. */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const U = await users('lms' + Date.now().toString(36));
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 } });
await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
const until = (fn, arg, ms) => p.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
await p.goto(SITE + 'index.html#/live'); await until(() => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await p.evaluate(([e, pw]) => NS.Cloud.signIn(e, pw), [U.producer.email, PASSWORD]); await p.evaluate(() => NS.App.render());
await p.waitForSelector('#createSession'); await p.fill('#newSessionTitle', 'Sites'); await p.click('#createSession');
await until(() => NS.LiveMap.debug && NS.LiveMap.debug.sync.previewVersion >= 1, null, 30000);

// Single-site mode shows the radar sites layer
await p.evaluate(() => document.querySelectorAll('#lmsLeft details').forEach(d => { d.open = true; })); await p.waitForTimeout(300);   // less-used sections start folded; an opened one stays open
await p.click('#lmsSrcSite');
check('choosing single-station radar turns on the Radar sites layer', await until(() => NS.LiveMap.debug.sync.preview.layers.radarSites.on && NS.LiveMap.debug.sync.preview.radar.source === 'site'));
await p.click('button[data-region="splains"]');
check('radar sites drawn on the preview (operating stations, selected one ringed)', await until(() => { const m = NS.LiveMap.debug.pv.map; return m.getLayoutProperty('lm-sites', 'visibility') === 'visible' && m.queryRenderedFeatures({ layers: ['lm-sites'] }).length > 5; }, null, 40000));
// click a station that is not the current one
const target = await p.evaluate(() => { const r = NS.LiveMap.debug.pv, m = r.map, cur = NS.LiveMap.debug.sync.preview.radar.site, b = m.getCanvas().getBoundingClientRect();
  const fs = m.queryRenderedFeatures({ layers: ['lm-sites'] }).filter(f => f.properties.id !== cur && !f.properties.down && f.properties.type === 'wsr88d');
  // a dot the on-air overlay chips (title, legend…) do not cover, so the click reaches the map
  const free = fs.map(f => { const pt = m.project(f.geometry.coordinates); return { f, x: b.left + pt.x, y: b.top + pt.y }; }).filter(o => document.elementFromPoint(o.x, o.y) === m.getCanvas());
  const o = free[Math.floor(free.length / 2)]; return { id: o.f.properties.id, x: o.x, y: o.y }; });
await p.mouse.click(target.x, target.y);
check('clicking a radar site selects it for the preview (' + target.id + ')', await until(id => { const r = NS.LiveMap.debug.sync.preview.radar; return r.site === id && !r.autoSite && r.source === 'site'; }, target.id));
check('the clicked site is the highlighted one on the map', await until(id => NS.LiveMap.debug.pv.map.queryRenderedFeatures({ layers: ['lm-sites'] }).some(f => f.properties.id === id && f.properties.sel === 1), target.id));
check('station dropdown follows the map click', await until(id => document.getElementById('lmsSite') && document.getElementById('lmsSite').value === id, target.id));
check('stations drawn as labelled pills (symbol layer, ID as text)', await p.evaluate(() => { const m = NS.LiveMap.debug.pv.map; return m.getLayer('lm-sites').type === 'symbol' && m.hasImage('lm-pill-sel') && m.queryRenderedFeatures({ layers: ['lm-sites'] }).some(f => f.properties.sel === 1); }));
check('range ring drawn around the selected station at its product range', await until(id => { const r = NS.LiveMap.debug.pv, d = r._data['lm-ring']; return r.map.getLayoutProperty('lm-ring', 'visibility') === 'visible' && d && d.features[0] && d.features[0].properties.id === id && d.features[0].properties.km > 100; }, target.id, 60000));
console.log('    ring radius km:', await p.evaluate(() => Math.round(NS.LiveMap.debug.pv._data['lm-ring'].features[0].properties.km)));
await p.waitForFunction(() => !NS.LiveMap.debug.pv.map.isMoving(), null, { timeout: 15000 }).catch(() => {});
const again = await p.evaluate(id => { const m = NS.LiveMap.debug.pv.map, b = m.getCanvas().getBoundingClientRect(); const f = m.queryRenderedFeatures({ layers: ['lm-sites'] }).find(x => x.properties.id === id); const q = m.project(f.geometry.coordinates); return { x: b.left + q.x, y: b.top + q.y }; }, target.id);
await p.mouse.click(again.x, again.y);
check('clicking the selected station again turns its radar off (ring hidden)', await until(() => !NS.LiveMap.debug.sync.preview.layers.radar.on && NS.LiveMap.debug.pv.map.getLayoutProperty('lm-ring', 'visibility') === 'none'));
await p.mouse.click(again.x, again.y);
check('… and clicking it once more turns it back on', await until(id => { const r = NS.LiveMap.debug.sync.preview; return r.layers.radar.on && r.radar.site === id; }, target.id));

// Station rainfall (NEXRAD Level 3 on AWS): pick a wet-season-proof station product and check it draws (or reports no rain)
await p.selectOption('#lmsProduct', 'rain1h');
check('station 1-hour rainfall drawn from AWS Level 3 (or "no precipitation detected")', await until(() => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.kind === 'site' && r.frameShown && r.scanMeta && r.scanMeta.productCode === 170; }, null, 60000));
check('… title and legend in inches', await until(() => /1-HOUR RAINFALL/.test(document.querySelector('#lmsPreview [data-ov="title"]').textContent) && /RAINFALL in/i.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || '')));
await p.selectOption('#lmsProduct', 'reflectivity');
check('single-site radar drawn as true polar gates on the GPU (custom sweep layer, no resampled image)', await until(() => { const r = NS.LiveMap.debug.pv; return !!r.map.getLayer('lm-sweep-0') && r.rf && r.rf.kind === 'site' && r.scanMeta && r.scanMeta.sweep && r.scanMeta.productCode === 153 && r.map.getLayoutProperty('lm-radar', 'visibility') === 'none'; }, null, 60000));
await p.check('input[data-layer="stormTracks"]');
check('storm tracks (NEXRAD NST from AWS) loaded for the view (empty is valid when no storms are tracked)', await until(() => { const r = NS.LiveMap.debug.pv; return r._data['lm-trk'] && !r.tracksError; }, null, 90000));
console.log('    storm-track features in view:', await p.evaluate(() => NS.LiveMap.debug.pv._data['lm-trk'].features.length));
check('with a station selected, storm tracks are only that station\'s cells inside its ring', await until(() => { const r = NS.LiveMap.debug.pv, site = NS.LiveMap.debug.sync.preview.radar.site, d = r._data['lm-trk'];
  return d && r._sigKey().startsWith(site + '|') && d.features.every(f => f.properties.siteId === site); }, null, 60000));
await p.selectOption('#lmsProduct', 'rate');
check('station precipitation rate (Level 3 DPR) drawn or reported dry', await until(() => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.kind === 'site' && r.frameShown && r.scanMeta && r.scanMeta.productCode === 176; }, null, 60000));
// Mosaic: every operating WSR-88D in view, each its own Level 3 sweep (no MRMS)
await p.click('#lmsSrcMosaic');
const mos = async (prod, re) => { await p.selectOption('#lmsProduct', prod); return until(([re_]) => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.kind === 'l3mosaic' && r.rf.sites.length >= 3 && r.frameShown && (r._sweeps || []).some(l => l.hasSweep()) && new RegExp(re_).test(document.querySelector('#lmsPreview [data-ov="title"]').textContent); }, [re], 90000); };
check('Level 3 mosaic reflectivity: several radars drawn together', await mos('reflectivity', 'NEXRAD MOSAIC'));
console.log('    mosaic radars:', await p.evaluate(() => NS.LiveMap.debug.pv.rf.sites.map(x => x.site.id).join(' ')), '· sweeps drawn:', await p.evaluate(() => NS.LiveMap.debug.pv._sweeps.filter(l => l.hasSweep()).length));
check('… attribution names NEXRAD Level 3, no MRMS', await until(() => { const t = document.querySelector('#lmsPreview [data-ov="attribution"]').textContent; return /NEXRAD Level 3/.test(t) && !/MRMS/.test(t); }));
check('Level 3 mosaic precipitation rate (DPR)', await mos('rate', 'PRECIPITATION RATE'));
// rainfall: a dry radar sends a valid "no precipitation" product with nothing to draw, so only the frame and title are required
const rain = async (prod, re) => { await p.selectOption('#lmsProduct', prod); const t0 = Date.now(); const ok = await until(([re_]) => { const r = NS.LiveMap.debug.pv; return r.rf && r.rf.kind === 'l3mosaic' && r.frameShown && new RegExp(re_).test(document.querySelector('#lmsPreview [data-ov="title"]').textContent) && /RAINFALL in/i.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || ''); }, [re], 150000); console.log('    ' + prod + ' mosaic ready in ' + Math.round((Date.now() - t0) / 1000) + ' s'); return ok; };
check('Level 3 mosaic 1-hour rainfall (DAA), legend in inches', await rain('rain1h', '1-HOUR RAINFALL'));
const dta = await rain('rainTotal', 'STORM TOTAL RAINFALL');
if (!dta) console.log('    DTA state:', await p.evaluate(() => { const r = NS.LiveMap.debug.pv; return JSON.stringify({ product: NS.LiveMap.debug.sync.preview.radar.product, kind: r.rf && r.rf.kind, err: r.rf && r.rf.error, loading: r.rf && r.rf.loading, frames: r.rf && r.rf.frames && r.rf.frames.length, shown: !!r.frameShown, title: (document.querySelector('#lmsPreview [data-ov="title"]') || {}).textContent, legend: (document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent }); }));
check('Level 3 mosaic storm total rainfall (DTA)', dta);

// Storm reports: click one → details popup
await p.check('input[data-layer="lsr"]');
await p.click('button[data-region="conus"]');
const rep = await until(() => NS.LiveMap.Data.feeds.lsr.data && NS.LiveMap.debug.pv.map.queryRenderedFeatures({ layers: ['lm-lsr'] }).length > 0, null, 40000);
if (rep) {
  await p.waitForFunction(() => !NS.LiveMap.debug.pv.map.isMoving(), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(500);
  const pt = await p.evaluate(() => { const m = NS.LiveMap.debug.pv.map, b = m.getCanvas().getBoundingClientRect(), W = m.getCanvas().clientWidth, H = m.getCanvas().clientHeight, d = f => { const q = m.project(f.geometry.coordinates); return Math.hypot(q.x - W / 2, q.y - H / 2); }, f = m.queryRenderedFeatures({ layers: ['lm-lsr'] }).sort((a, c) => d(a) - d(c))[0], q = m.project(f.geometry.coordinates); return { x: b.left + q.x, y: b.top + q.y, text: f.properties.text }; });
  await p.mouse.click(pt.x, pt.y);
  check('clicking a storm report opens its details (type, place, time, source)', await until(() => { const e = document.querySelector('.lm-popup .lm-pop'); return e && /Local Storm Report/.test(e.textContent); }));
} else console.log('  - skipped: no storm reports in the last 24 h');
check('no page errors', !errs.length, errs.slice(0, 3));
await b.close(); process.exit(summary() ? 1 : 0);
