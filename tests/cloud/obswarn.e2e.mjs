/* OBS scene designer: live NWS warning bar + new-warning banner e2e. Added from the designer toolbar, set up in the
   properties panel (warnings, states, speed / time on screen), saved and validated by the server (migration
   20261210032536_obs_warning_elements), sent to the (simulated) OBS as NWTT element pages, and drawn on those pages from
   the NWS API (answered here from tests/fixtures/nws-warnings.json, moved to "now").
   Needs: local Supabase stack, static server on :8765 (see README.md). Run: node obswarn.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
import { obs, OBS_PW, fakeObs } from './fakeobs.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'owx' + Date.now().toString(36);
console.log('OBS warning elements e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 20000)) { if (await fn()) return true; await new Promise(r => setTimeout(r, 200)); } return false; };
const NOW = Date.now(), iso = t => new Date(t).toISOString();
const fx = JSON.parse(readFileSync(new URL('../fixtures/nws-warnings.json', import.meta.url), 'utf8'));
const FEED = JSON.stringify({ type: 'FeatureCollection', features: fx.features.map(f => Object.assign(f, { properties: Object.assign(f.properties, { sent: iso(NOW - 120000), ends: iso(NOW + 18 * 60000), expires: iso(NOW + 18 * 60000) }) })) });
const nwsUrls = [];
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1600, height: 1000 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  await ctx.route('https://api.weather.gov/**', r => { nwsUrls.push(r.request().url()); r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body: FEED }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

let r = await U.producer.c.rpc('bc_create_session', { p_title: 'Warnings ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;
r = await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: SID, p_label: 'Studio OBS', p_ttl_hours: 4, p_scope: 'obs' });
const O = await computer({ width: 460, height: 1000 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(SITE + 'broadcast/obs-bridge.html#t=' + r.data.token);
await until(O.page, () => window.__nwttObsBridge && window.__nwttObsBridge.server === 'connected');
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('bridge connected to the simulated OBS', await until(O.page, () => window.__nwttObsBridge.obs === 'connected' && !!window.__nwttObsBridge.state));

const P = await computer(), pg = P.page;
await pg.goto(SITE + 'index.html#/live');
await until(pg, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await pg.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.producer.email, PASSWORD]);
await pg.evaluate(sid => { location.hash = '#/live/' + sid + '/scenes'; NS.App.render(); }, SID);
check('designer ready', await until(pg, () => document.querySelector('#osdSend') && !document.querySelector('#osdSend').disabled, null, 30000));
await pg.evaluate(l => NS.ObsScenes.debug.open(l), { id: 'tmp', builtin: true, name: 'Warn set', data: { scenes: [
  { name: 'Radar', sources: [{ kind: 'map', label: 'Live map', x: 0, y: 0, w: 1920, h: 1080 }] }] } });
await until(pg, () => document.querySelectorAll('#osdFrame .osd-box').length === 1);
const D = () => pg.evaluate(() => JSON.parse(JSON.stringify(NS.ObsScenes.debug.cur().data.scenes[NS.ObsScenes.debug.scene()].sources)));

// ---------- add both from the toolbar and set them up ----------
check('toolbar offers both warning elements', await pg.locator('#osdTools [data-add="warnbar"]').count() === 1 && await pg.locator('#osdTools [data-add="warnalert"]').count() === 1);
await pg.click('#osdTools [data-add="warnbar"]');
check('warning bar: settings panel (warnings, states, speed, no-warnings choice)', await until(pg, () => !!document.querySelector('#osdWarn [data-prop="scope"]') && !!document.querySelector('#osdWarn [data-prop="speed"]') && !!document.querySelector('#osdWarn [data-prop="idle"]')));
await pg.fill('#osdWarnStates', 'fl, ga  xx1'); await pg.press('#osdWarnStates', 'Tab');
await pg.fill('#osdWarn [data-prop="speed"]', '200'); await pg.press('#osdWarn [data-prop="speed"]', 'Tab');
check('warning bar drawn on the frame from the (fixture) NWS feed: tornado first', await until(pg, () => /tornado warning/i.test(document.querySelector('#osdFrame').innerText), null, 15000));
await pg.click('#osdTools [data-add="warnalert"]');
check('banner: settings panel asks for time on screen, not speed', await until(pg, () => !!document.querySelector('#osdWarn [data-prop="hold"]') && !document.querySelector('#osdWarn [data-prop="speed"]')));
await pg.selectOption('#osdWarn [data-prop="scope"]', 'tornado');
await pg.fill('#osdWarn [data-prop="hold"]', '30'); await pg.press('#osdWarn [data-prop="hold"]', 'Tab');
check('banner preview on the frame is labelled as a preview of the latest active warning', await until(pg, () => /preview · latest active/i.test(document.querySelector('#osdFrame').innerText), null, 15000));
const src = await D();
const bar = src.find(s => s.kind === 'warnbar'), ban = src.find(s => s.kind === 'warnalert');
check('states typed loosely are cleaned to codes', bar.states === 'FL,GA', bar.states);
check('bar along the bottom, banner across the top', bar.y === 930 && bar.h === 150 && ban.y === 0 && ban.w === 1920, [bar, ban]);
if (SHOTS) await pg.screenshot({ path: SHOTS + '/designer.png' });

// ---------- save: the server validates and keeps them ----------
await pg.fill('#osdName', 'Warn ' + tag); await pg.dispatchEvent('#osdName', 'input');
await pg.click('#osdSave');
let row = null;
check('saved', await waitFor(async () => { row = (await U.producer.c.from('obs_layouts').select('*').eq('name', 'Warn ' + tag).maybeSingle()).data; return !!row; }));
const sv = row ? row.data.scenes[0].sources : [];
check('…with their settings', sv.some(s => s.kind === 'warnbar' && s.states === 'FL,GA' && s.speed === 200 && s.scope === 'severe' && s.idle === 'message') && sv.some(s => s.kind === 'warnalert' && s.scope === 'tornado' && s.hold === 30), sv);
r = await U.producer.c.from('obs_layouts').insert({ name: 'Bad ' + tag, data: { scenes: [{ name: 'A', sources: [{ kind: 'warnbar', x: 0, y: 0, w: 100, h: 100, states: 'Illinois' }] }] } });
check('the server refuses states that are not 2-letter codes', !!r.error && /2-letter/.test(r.error.message), r.error && r.error.message);

// ---------- send: both reach OBS as NWTT element pages ----------
await pg.click('#osdSend'); await pg.waitForSelector('dialog[open] [data-send]');
await pg.locator('dialog[open] .dlgfoot button', { hasText: 'Send to OBS' }).click();
check('the dock asks to add the scene', await until(O.page, () => !!document.querySelector('#obsbBuild'), null, 20000));
await O.page.click('#obsbBuildAdd');
check('scene added', await until(pg, () => /tag ok/.test(document.querySelector('#osdSendStatus').className), null, 20000));
const wb = obs.inputs.find(i => /^NWTT Warning bar/.test(i.inputName)), wa = obs.inputs.find(i => /^NWTT Warning banner/.test(i.inputName));
check('both are Browser Sources on the NWTT element page, named for what they follow', !!wb && !!wa && [wb, wa].every(i => i.inputKind === 'browser_source' && /\/broadcast\/element\.html#e=/.test(i.settings.url)) && /FL,GA severe/.test(wb.inputName) && /US tornado/.test(wa.inputName), obs.inputs.map(i => i.inputName));
check('…kept running while hidden (the banner must not miss a warning)', !!wb && wb.settings.shutdown === false && wa.settings.shutdown === false);

// ---------- the pages, as OBS loads them ----------
const E = await computer({ width: 1920, height: 150 });
nwsUrls.length = 0;
await E.page.goto(wb.settings.url);
check('bar page: draws the warning from the NWS feed', await until(E.page, () => /expires in 18 min/i.test(document.body.innerText) && /tornado warning/i.test(document.body.innerText), null, 15000));
check('bar page: asks the NWS only for its states and warnings', nwsUrls.some(u => /area=FL,GA/.test(u) && /event=Tornado%20Warning%2CSevere/.test(u)), nwsUrls);
check('bar page: the crawl moves', await E.page.evaluate(async () => { const tr = [...document.querySelectorAll('#el div')].find(d => d.style.willChange === 'transform'); const a = new DOMMatrix(getComputedStyle(tr).transform).m41; await new Promise(r => setTimeout(r, 600)); return new DOMMatrix(getComputedStyle(tr).transform).m41 < a; }));
check('bar page: transparent page background', await E.page.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgba(0, 0, 0, 0)');
await E.page.goto(wa.settings.url + '&test=1');
check('banner page: &test=1 slides in the latest tornado warning', await until(E.page, () => { const p = document.querySelector('#el > div > div'); return p && getComputedStyle(p).transform === 'none' && /tornado warning/i.test(document.body.innerText) && /atkinson, ga/i.test(document.body.innerText); }, null, 15000));

check('no script errors (designer, bridge, element pages)', !P.errs.length && !O.errs.length && !E.errs.length, [...P.errs, ...O.errs, ...E.errs].slice(0, 5));
await b.close();
summary();
