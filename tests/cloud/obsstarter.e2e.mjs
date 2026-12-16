/* One-step OBS setup, end to end: a producer makes the OBS link in the Producer Deck with "NWTT standard scenes"
   attached; the broadcaster pastes it into OBS (here: the dock page against a simulated OBS), connects, and confirms
   one card; the scenes appear in OBS with the live map / graphics sources.
   Needs: local Supabase stack, static server on :8765 (see README.md). */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
import { obs, OBS_PW, fakeObs } from './fakeobs.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'ose' + Date.now().toString(36);
console.log('OBS one-step setup e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1500, height: 950 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

let r = await U.producer.c.rpc('bc_create_session', { p_title: 'One-step OBS ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;

// ---------- producer: Deck → OBS control… → Create link, with the standard scenes attached
const P = await computer();
await P.page.goto(SITE + 'deck.html?session=' + SID);
await P.page.waitForSelector('#dkEmail'); await P.page.fill('#dkEmail', U.producer.email); await P.page.fill('#dkPassword', PASSWORD); await P.page.click('#dkSignIn');
await until(P.page, () => !!document.querySelector('#dkObsLinks'), null, 30000);
await P.page.evaluate(() => document.querySelector('#dkObsLinks').click());
check('producer: the OBS link dialog offers scenes to set up, "NWTT standard scenes" chosen', await until(P.page, () => { const s = document.querySelector('#obsStarter'); return s && s.selectedOptions[0] && s.selectedOptions[0].textContent === 'NWTT standard scenes'; }, null, 15000));
await P.page.fill('#obsLabel', 'Kyle OBS laptop'); await P.page.click('#obsCreate');
check('producer: link shown with a note that the scenes are offered on connect', await until(P.page, () => /^https?:\/\/.+obs-bridge.*#t=[0-9a-f]{64}$/.test((document.querySelector('#obsBridgeUrl') || {}).value || '') && /NWTT standard scenes/.test((document.querySelector('#obsStarterNote') || {}).textContent || '')));
const link = (await P.page.inputValue('#obsBridgeUrl')).replace(/^https?:\/\/[^/]+\//, SITE);

// ---------- broadcaster: paste the link into OBS (the dock), connect, confirm once
const O = await computer({ width: 460, height: 1000 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(link);
await until(O.page, () => window.__nwttObsBridge && window.__nwttObsBridge.server === 'connected');
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('dock: connected to OBS', await until(O.page, () => window.__nwttObsBridge.obs === 'connected'));
check('dock: shows the first-time setup card for the NWTT standard scenes', await until(O.page, () => document.querySelector('#obsbBuild') && /First-time setup from producer/.test(document.querySelector('#obsbBuild').textContent) && /NWTT standard scenes/.test(document.querySelector('#obsbBuild').textContent), null, 30000));
const before = obs.scenes.length;
await O.page.click('#obsbBuildAdd');
check('dock: one click builds the scenes in OBS', await until(O.page, () => !document.querySelector('#obsbBuild'), null, 60000) && obs.scenes.length >= before + 10, obs.scenes.map(s => s.sceneName));
check('OBS now has the live map and graphics sources', obs.inputs.some(i => i.inputName === 'NWTT Live Map') && obs.inputs.some(i => i.inputName === 'NWTT Live Graphics'), obs.inputs.map(i => i.inputName));
check('producer: the Deck lists the new scenes', await until(P.page, () => [...document.querySelectorAll('#dkObs [data-obs-scene]')].some(x => /Full-Screen Map/.test(x.dataset.obsScene)), null, 30000));

check('no page errors (producer)', P.errs.length === 0, P.errs);
check('no page errors (dock)', O.errs.length === 0, O.errs);
await b.close();
process.exit(summary() ? 1 : 0);
