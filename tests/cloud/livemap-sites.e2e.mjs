/* Live Map: radar sites and storm reports are clickable on the producer's preview (Studio and Producer Deck).
   Real data: NEXRAD station list (api.weather.gov) and NWS Local Storm Reports (IEM). Local Supabase + :8765. */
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
await p.click('#lmsSrcSite');
check('choosing single-station radar turns on the Radar sites layer', await until(() => NS.LiveMap.debug.sync.preview.layers.radarSites.on && NS.LiveMap.debug.sync.preview.radar.source === 'site'));
await p.click('button[data-region="splains"]');
check('radar sites drawn on the preview (operating stations, selected one ringed)', await until(() => { const m = NS.LiveMap.debug.pv.map; return m.getLayoutProperty('lm-sites', 'visibility') === 'visible' && m.queryRenderedFeatures({ layers: ['lm-sites'] }).length > 5; }, null, 40000));
// click a station that is not the current one
const target = await p.evaluate(() => { const r = NS.LiveMap.debug.pv, m = r.map, cur = NS.LiveMap.debug.sync.preview.radar.site, b = m.getCanvas().getBoundingClientRect();
  const fs = m.queryRenderedFeatures({ layers: ['lm-sites'] }).filter(f => f.properties.id !== cur && !f.properties.down && f.properties.type === 'wsr88d');
  const f = fs[Math.floor(fs.length / 2)], pt = m.project(f.geometry.coordinates); return { id: f.properties.id, x: b.left + pt.x, y: b.top + pt.y }; });
await p.mouse.click(target.x, target.y);
check('clicking a radar site selects it for the preview (' + target.id + ')', await until(id => { const r = NS.LiveMap.debug.sync.preview.radar; return r.site === id && !r.autoSite && r.source === 'site'; }, target.id));
check('the clicked site is the highlighted one on the map', await until(id => NS.LiveMap.debug.pv.map.queryRenderedFeatures({ layers: ['lm-sites'] }).some(f => f.properties.id === id && f.properties.sel === 1), target.id));
check('station dropdown follows the map click', await until(id => document.getElementById('lmsSite') && document.getElementById('lmsSite').value === id, target.id));

// Storm reports: click one → details popup
await p.check('input[data-layer="lsr"]');
await p.click('button[data-region="conus"]');
const rep = await until(() => NS.LiveMap.Data.feeds.lsr.data && NS.LiveMap.debug.pv.map.queryRenderedFeatures({ layers: ['lm-lsr'] }).length > 0, null, 40000);
if (rep) {
  const pt = await p.evaluate(() => { const m = NS.LiveMap.debug.pv.map, b = m.getCanvas().getBoundingClientRect(), W = m.getCanvas().clientWidth, H = m.getCanvas().clientHeight, d = f => { const q = m.project(f.geometry.coordinates); return Math.hypot(q.x - W / 2, q.y - H / 2); }, f = m.queryRenderedFeatures({ layers: ['lm-lsr'] }).sort((a, c) => d(a) - d(c))[0], q = m.project(f.geometry.coordinates); return { x: b.left + q.x, y: b.top + q.y, text: f.properties.text }; });
  await p.mouse.click(pt.x, pt.y);
  check('clicking a storm report opens its details (type, place, time, source)', await until(() => { const e = document.querySelector('.lm-popup .lm-pop'); return e && /Local Storm Report/.test(e.textContent); }));
} else console.log('  - skipped: no storm reports in the last 24 h');
check('no page errors', !errs.length, errs.slice(0, 3));
await b.close(); process.exit(summary() ? 1 : 0);
