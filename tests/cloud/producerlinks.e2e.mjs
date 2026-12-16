/* Producer links in the browser: a producer makes a link in the Deck; another computer opens it, types the passcode
   and a name, and produces (control, live map, OBS scene switch) with no account. Revoking ends it.
   Needs: local Supabase stack with anonymous sign-ins on, static server on :8765 (see README.md). */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, PASSWORD, URL_, ANON, check, summary, anonClient } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'ple' + Date.now().toString(36);
console.log('Producer links e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer() {
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited|401|403/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

let r = await U.producer.c.rpc('bc_create_session', { p_title: 'Producer link e2e ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;
await U.producer.c.rpc('bc_release_control', { p_session: SID });

// An OBS computer for the session (a simulated bridge, as in obsremote.test.mjs)
r = await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: SID, p_label: 'Studio OBS', p_ttl_hours: 12, p_scope: 'obs' });
const OBS = r.data, bridge = anonClient();
const obsState = { obs_connected: true, obs_version: 'OBS 31 / WS 5.5', paused: false, studio_mode: false, program_scene: 'Cam 1', preview_scene: null, streaming: true, recording: false,
  scenes: [{ name: 'Cam 1', items: [{ id: 1, name: 'Webcam', enabled: true }] }, { name: 'Map', items: [{ id: 5, name: 'NWTT Live Map', enabled: true }] }] };
const sync = async () => (await bridge.rpc('bc_obs_bridge_sync', { p_token: OBS.token, p_state: obsState, p_user_agent: 'e2e' })).data;
await sync(); const beat = setInterval(async () => { const d = await sync(); for (const c of (d && d.commands) || []) { if (c.action === 'scene') obsState.program_scene = c.args.scene;
  await bridge.rpc('bc_obs_bridge_sync', { p_token: OBS.token, p_state: obsState, p_results: [{ id: c.id, ok: true }] }); } }, 1500);

// ---------- the producer makes a link from the Deck
const P = await computer();
await P.page.goto(SITE + 'deck.html?session=' + SID);
await P.page.waitForSelector('#dkEmail'); await P.page.fill('#dkEmail', U.producer.email); await P.page.fill('#dkPassword', PASSWORD); await P.page.click('#dkSignIn');
check('producer: Deck has a "Producer link…" button', await until(P.page, () => !!document.querySelector('#dkProducerLink'), null, 30000));
await P.page.evaluate(() => document.querySelector('#dkProducerLink').click());
await P.page.waitForSelector('#plLabel');
await P.page.fill('#plLabel', 'Sam (remote producer)'); await P.page.click('#plCreate');
check('producer: the link and a 6-digit passcode are shown once', await until(P.page, () => /\/live-map\/control\/[0-9a-f-]{36}#p=[0-9a-f]{32}$/.test((document.querySelector('#plUrl') || {}).value || '') && /^\d{6}$/.test((document.querySelector('#plPasscode') || {}).textContent || '')));
const url = (await P.page.inputValue('#plUrl')).replace(/^https?:\/\/[^/]+\//, SITE), pass = await P.page.textContent('#plPasscode');
check('producer: the link is listed with nobody using it yet', await until(P.page, () => /Sam \(remote producer\)/.test(document.querySelector('#plList').textContent) && /nobody yet/.test(document.querySelector('#plList').textContent)));
await P.page.keyboard.press('Escape');

// ---------- the guest opens it on another computer
const G = await computer();
await G.page.goto(url.replace('/live-map/control/' + SID, '/deck.html?session=' + SID));   // the static test server has no Netlify rewrite
check('guest: the link asks for the passcode and a name (no email/password form)', await until(G.page, () => !!document.querySelector('#plJoinPass') && !document.querySelector('#dkEmail'), null, 20000));
await G.page.fill('#plJoinPass', '000000' === pass ? '111111' : '000000'); await G.page.fill('#plJoinName', 'Sam Rivera'); await G.page.click('#plJoin');
check('guest: a wrong passcode is refused', await until(G.page, () => /Wrong passcode/.test(document.querySelector('#plJoinMsg').textContent)));
await G.page.fill('#plJoinPass', pass); await G.page.click('#plJoin');
check('guest: the right passcode opens the Producer Deck', await until(G.page, () => !!document.querySelector('#dkGrid') && /Guest producer: Sam Rivera/.test((document.querySelector('#dkGuest') || {}).textContent || ''), null, 30000));
check('guest: no OBS output / OBS link / producer-link buttons', await G.page.evaluate(() => !document.querySelector('#dkObsLinks') && !document.querySelector('#dkProducerLink') && ![...document.querySelectorAll('.dk-head button')].some(x => /OBS URL/.test(x.textContent))));
check('guest: OBS scenes are listed', await until(G.page, () => [...document.querySelectorAll('#dkObs [data-obs-scene]')].map(x => x.dataset.obsScene).join('|') === 'Cam 1|Map', null, 20000));
await G.page.locator('#dkControl', { hasText: 'Take control' }).click();
check('guest: takes control', await until(G.page, () => /you/.test(document.querySelector('#dkController').textContent)));
await G.page.click('#dkObs [data-obs-scene="Map"]');
check('guest: switches OBS to "Map"', await until(G.page, () => document.querySelector('#dkObs [data-obs-scene="Map"]').classList.contains('pgm'), null, 15000) && obsState.program_scene === 'Map');
check('producer: sees the guest in the link list, in control', await (async () => { await P.page.evaluate(() => document.querySelector('#dkProducerLink').click()); return until(P.page, () => /Sam Rivera · in control/.test((document.querySelector('#plList') || {}).textContent || '')); })());

// ---------- reload keeps the guest in; revoking ends it
await G.page.reload();
check('guest: reloading the link goes straight back to the Deck', await until(G.page, () => !!document.querySelector('#dkGrid') && !document.querySelector('#plJoinPass'), null, 30000));
await P.page.locator('#plList [data-link] .btn.danger').click(); await P.page.locator('dialog[open]').last().locator('.btn.danger').click();
check('producer: link turned off', await until(P.page, () => /turned off/.test(document.querySelector('#plList').textContent)));
await G.page.reload();
check('guest: after revoking, the link asks for the passcode again', await until(G.page, () => !!document.querySelector('#plJoinPass'), null, 20000));
await G.page.fill('#plJoinPass', pass); await G.page.fill('#plJoinName', 'Sam Rivera'); await G.page.click('#plJoin');
check('guest: …and says it was turned off', await until(G.page, () => /turned off/.test(document.querySelector('#plJoinMsg').textContent)));

check('no page errors (producer)', P.errs.length === 0, P.errs);
check('no page errors (guest)', G.errs.length === 0, G.errs);
clearInterval(beat); await b.close();
process.exit(summary() ? 1 : 0);
