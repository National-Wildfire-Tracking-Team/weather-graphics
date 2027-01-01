/* Live Map batch 2: clickable storm cells, more GOES satellite products (NASA GIBS), VIIRS fire hotspots, NOAA smoke
   forecast, NWS river gauges, NHC wind speed probabilities. Real public data. Local Supabase + :8765. */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const U = await users('lmc' + Date.now().toString(36));
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 } });
await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
const until = (fn, arg, ms) => p.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const legend = () => p.evaluate(() => (document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || '');
await p.goto(SITE + 'index.html#/live'); await until(() => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await p.evaluate(([e, pw]) => NS.Cloud.signIn(e, pw), [U.producer.email, PASSWORD]); await p.evaluate(() => NS.App.render());
await p.waitForSelector('#createSession'); await p.fill('#newSessionTitle', 'Batch 2'); await p.click('#createSession');
await until(() => NS.LiveMap.debug && NS.LiveMap.debug.sync.previewVersion >= 1, null, 30000);
const pv = () => NS.LiveMap.debug.pv;

// ---- satellite products from NASA GIBS (GOES-East RGBs, GOES-West)
await p.evaluate(() => document.querySelectorAll('#lmsLeft details').forEach(d => { d.open = true; })); await p.waitForTimeout(300);   // less-used sections start folded; an opened one stays open
await p.check('input[data-layer="satellite"]'); await until(() => NS.LiveMap.debug.sync.preview.layers.satellite.on && NS.LiveMap.debug.pv.map.getSource('lm-sat'), null, 40000);
for (const prod of ['airmass', 'firetemp', 'geocolorW']) {
  await p.evaluate(v => { const sel = [...document.querySelectorAll('#lmsLeft select, select')].find(x => [...x.options].some(o => o.value === v)); sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); }, prod);
  check('satellite ' + prod + ': GIBS tiles loaded on the preview', await until(v => { const r = NS.LiveMap.debug.pv, m = r.map; return NS.LiveMap.debug.sync.preview.satellite.product === v && m.getSource('lm-sat') && m.getSource('lm-sat').tiles[0].includes('gibs') && m.isSourceLoaded('lm-sat'); }, prod, 60000));
  if (prod === 'airmass') console.log('    airmass tiles:', await p.evaluate(() => { const so = NS.LiveMap.debug.pv.map.getSource('lm-sat'); return so && so.tiles[0]; }), await p.evaluate(() => NS.LiveMap.debug.sync.preview.satellite.product));
}
await p.uncheck('input[data-layer="satellite"]');

// ---- river gauges
await p.check('input[data-layer="rivers"]'); await p.click('button[data-region="conus"]');
check('river gauges at action stage or above loaded (NWS) and keyed in the legend', await until(() => { const f = NS.LiveMap.Data.feeds.rivers; return f.data && !f.error && /RIVER GAUGES/.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || ''); }, null, 60000));
const nRiv = await p.evaluate(() => NS.LiveMap.Data.feeds.rivers.data.features.length); console.log('    gauges at/above action:', nRiv);
if (nRiv) {
  await p.waitForFunction(() => !NS.LiveMap.debug.pv.map.isMoving(), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(800);
  const pt = await p.evaluate(() => { const m = NS.LiveMap.debug.pv.map, b = m.getCanvas().getBoundingClientRect(); const fs = m.queryRenderedFeatures({ layers: ['lm-riv'] }).map(f => { const q = m.project(f.geometry.coordinates); return { x: b.left + q.x, y: b.top + q.y }; }).filter(o => document.elementFromPoint(o.x, o.y) === m.getCanvas()); return fs[0] || null; });
  if (pt) { await p.mouse.click(pt.x, pt.y); check('clicking a gauge shows its flood category, stage and hydrograph link', await until(() => { const e = document.querySelector('.lm-popup .lm-pop'); return e && /(Action stage|flooding)/.test(e.textContent) && /Stage/.test(e.textContent); })); }
}
await p.uncheck('input[data-layer="rivers"]');

// ---- fire hotspots + smoke (West)
await p.check('input[data-layer="hotspots"]'); await p.check('input[data-layer="smoke"]');
check('VIIRS fire hotspots (last 24 h) loaded and drawn', await until(() => { const f = NS.LiveMap.Data.feeds.hotspots; return f.data && !f.error && NS.LiveMap.debug.pv.map.getLayoutProperty('lm-hot', 'visibility') === 'visible'; }, null, 90000));
console.log('    hotspots (US, 24 h):', await p.evaluate(() => NS.LiveMap.Data.feeds.hotspots.data.features.length));
check('smoke forecast: current-hour NOAA tiles on the preview, keyed with the valid time', await until(() => { const m = NS.LiveMap.debug.pv.map, f = NS.LiveMap.Data.feeds.smoke; return f.data && m.getSource('lm-smoke') && /time=\d+/.test(m.getSource('lm-smoke').tiles[0]) && /SMOKE FORECAST · VALID/.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || ''); }, null, 60000));
await p.uncheck('input[data-layer="hotspots"]'); await p.uncheck('input[data-layer="smoke"]');

// ---- NHC wind probabilities (often no active storm: then the legend says so)
await p.selectOption('#lmsWindProb', '64');
check('NHC 64 kt wind probabilities loaded (or "No active tropical cyclones")', await until(() => { const s = NS.LiveMap.debug.sync.preview, f = NS.LiveMap.Data.windProbFeed(64); return s.layers.windProb.on && s.windProb.kt === 64 && f.data && !f.error && /NHC 64 KT WIND PROBABILITY/.test((document.querySelector('#lmsPreview [data-ov="legend"]') || {}).textContent || ''); }, null, 60000));
console.log('    wind-prob areas:', await p.evaluate(() => NS.LiveMap.Data.windProbFeed(64).data.features.length));

// ---- clickable storm cells
await p.check('input[data-layer="stormTracks"]'); await p.click('button[data-region="southeast"]');
check('storm tracks loaded for the view', await until(() => { const r = NS.LiveMap.debug.pv; return r._data['lm-trk'] && !r.tracksError; }, null, 90000));
await p.waitForFunction(() => !NS.LiveMap.debug.pv.map.isMoving(), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(800);
const cell = await p.evaluate(() => { const m = NS.LiveMap.debug.pv.map, b = m.getCanvas().getBoundingClientRect(); const fs = m.queryRenderedFeatures({ layers: ['lm-trk-pt'] }).filter(f => f.properties.kind === 'cell').map(f => { const q = m.project(f.geometry.coordinates); return { x: b.left + q.x, y: b.top + q.y }; }).filter(o => document.elementFromPoint(o.x, o.y) === m.getCanvas()); return fs[0] || null; });
if (cell) { await p.mouse.click(cell.x, cell.y); check('clicking a storm cell shows its ID, motion and forecast track', await until(() => { const e = document.querySelector('.lm-popup .lm-pop'); return e && /Storm cell/.test(e.textContent) && /(moving|new cell)/.test(e.textContent); })); }
else {
  // none on screen: use any tracked cell the feed returned (popup path is the same), else skip
  const any = await p.evaluate(() => { const fc = NS.LiveMap.debug.pv._data['lm-trk']; const f = fc && fc.features.find(x => x.properties.kind === 'cell'); if (!f) return false; NS.LiveMap.debug.pv.showReport(f.properties, f.geometry.coordinates); return true; });
  if (any) check('a storm cell popup shows its ID, motion and forecast track', await until(() => { const e = document.querySelector('.lm-popup .lm-pop'); return e && /Storm cell/.test(e.textContent) && /(moving|new cell)/.test(e.textContent); }));
  else console.log('  - skipped: no tracked storm cells in view right now');
}
check('no page errors', !errs.length, errs.slice(0, 3));
await b.close(); process.exit(summary() ? 1 : 0);
