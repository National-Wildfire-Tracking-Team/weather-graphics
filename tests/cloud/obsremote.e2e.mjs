/* OBS remote control browser e2e: Producer Deck (remote producer) → server → OBS bridge page (OBS computer) → OBS.
   OBS itself is simulated with Playwright's WebSocket routing: a small OBS WebSocket v5 server (Hello / Identify
   with password auth, the read requests the bridge uses, the four allowed commands + their events).
   Needs: local Supabase stack, static server on :8765 (see README.md). Run: node obsremote.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'obe' + Date.now().toString(36);
console.log('OBS remote control e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1500, height: 950 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

/* ---------- simulated OBS (WebSocket v5) ---------- */
const OBS_PW = 'obs-secret-on-the-obs-computer';
const sha64 = s => createHash('sha256').update(s).digest('base64');
const obs = { program: 'Cam 1', preview: 'Map', studio: false, requests: [], conns: 0,
  scenes: [{ sceneName: 'Cam 1', sceneIndex: 2, items: [{ sceneItemId: 1, sourceName: 'Webcam', sceneItemEnabled: true, sceneItemIndex: 1 }, { sceneItemId: 2, sourceName: 'Lower third', sceneItemEnabled: false, sceneItemIndex: 0 }] },
    { sceneName: 'Map', sceneIndex: 1, items: [{ sceneItemId: 5, sourceName: 'NWTT Live Map', sceneItemEnabled: true, sceneItemIndex: 0 }] },
    { sceneName: 'Reporter', sceneIndex: 0, items: [{ sceneItemId: 9, sourceName: 'SRT reporter', sceneItemEnabled: true, sceneItemIndex: 0 }] }] };
function fakeObs(ws) {
  obs.conns++;
  const salt = 'c2FsdA==', challenge = 'Y2hhbGxlbmdl', expect = sha64(sha64(OBS_PW + salt) + challenge);
  let ident = false; const send = o => ws.send(JSON.stringify(o)), ev = (eventType, eventData) => send({ op: 5, d: { eventType, eventIntent: 4, eventData } });
  send({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1, authentication: { challenge, salt } } });
  ws.onMessage(raw => {
    const m = JSON.parse(raw);
    if (m.op === 1) { if (m.d.authentication !== expect) { ws.close({ code: 4009, reason: 'Authentication failed.' }); return; } ident = true; send({ op: 2, d: { negotiatedRpcVersion: 1 } }); return; }
    if (m.op !== 6 || !ident) return;
    const { requestType: t, requestId, requestData: q } = m.d; obs.requests.push(t);
    const ok = (d) => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: true, code: 100 }, responseData: d || {} } });
    const bad = (code, comment) => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: false, code, comment } } });
    const sc = n => obs.scenes.find(s => s.sceneName === n);
    if (t === 'GetVersion') return ok({ obsVersion: '31.0.0', obsWebSocketVersion: '5.5.4' });
    if (t === 'GetSceneList') return ok({ currentProgramSceneName: obs.program, currentPreviewSceneName: obs.studio ? obs.preview : null, scenes: obs.scenes.map(s => ({ sceneName: s.sceneName, sceneIndex: s.sceneIndex })) });
    if (t === 'GetSceneItemList') return sc(q.sceneName) ? ok({ sceneItems: sc(q.sceneName).items }) : bad(600, 'No source was found');
    if (t === 'GetStudioModeEnabled') return ok({ studioModeEnabled: obs.studio });
    if (t === 'GetStreamStatus' || t === 'GetRecordStatus') return ok({ outputActive: t === 'GetStreamStatus' });
    if (t === 'SetCurrentProgramScene') { if (!sc(q.sceneName)) return bad(600, 'No source was found'); obs.program = q.sceneName; ok(); return ev('CurrentProgramSceneChanged', { sceneName: q.sceneName }); }
    if (t === 'SetCurrentPreviewScene') { obs.preview = q.sceneName; ok(); return ev('CurrentPreviewSceneChanged', { sceneName: q.sceneName }); }
    if (t === 'TriggerStudioModeTransition') { [obs.program, obs.preview] = [obs.preview, obs.program]; ok(); return ev('CurrentProgramSceneChanged', { sceneName: obs.program }); }
    if (t === 'SetSceneItemEnabled') { const it = sc(q.sceneName) && sc(q.sceneName).items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found'); it.sceneItemEnabled = q.sceneItemEnabled; ok(); return ev('SceneItemEnableStateChanged', { sceneName: q.sceneName, sceneItemId: q.sceneItemId, sceneItemEnabled: q.sceneItemEnabled }); }
    bad(204, 'not simulated');
  });
}

// ---------- the producer creates a session (API), then opens the Producer Deck (remote) ----------
let r = await U.producer.c.rpc('bc_create_session', { p_title: 'OBS remote e2e ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;
const P = await computer();
await P.page.goto(SITE + 'deck.html?session=' + SID);
await P.page.waitForSelector('#dkEmail'); await P.page.fill('#dkEmail', U.producer.email); await P.page.fill('#dkPassword', PASSWORD); await P.page.click('#dkSignIn');
check('Deck opens the session', await until(P.page, () => document.querySelector('#dkSession') && window.__nwttDeck && window.__nwttDeck.obs(), null, 30000));
check('Deck OBS panel says remote control is not set up yet', await until(P.page, () => /Set up OBS remote control/.test(document.querySelector('#dkObs').textContent)));

// create the bridge link from the Deck
await P.page.click('#dkObsLinks'); await P.page.fill('#obsLabel', 'Studio B OBS'); await P.page.click('#obsCreate');
await P.page.waitForSelector('#obsBridgeUrl');
const LINK = await P.page.inputValue('#obsBridgeUrl');
check('bridge link created with the credential in the fragment', /\/broadcast\/obs-bridge\.html#t=[0-9a-f]{64}$/.test(LINK), LINK.replace(/#t=.*/, '#t=…'));
await P.page.locator('dialog[open] button', { hasText: 'Done' }).click();

// ---------- the OBS computer: bridge page as an OBS dock, OBS WebSocket simulated ----------
const O = await computer({ width: 420, height: 800 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(LINK.replace(/^https?:\/\/[^/]+\//, SITE));
check('bridge reaches Graphics Studio', await until(O.page, () => window.__nwttObsBridge.server === 'connected'));
check('without a password the bridge explains what OBS needs', await until(O.page, () => /password/i.test(document.querySelector('#obsbObs').textContent)));
await O.page.fill('#obsbPw', 'wrong'); await O.page.click('#obsbConnect');
check('a wrong OBS password is reported as such', await until(O.page, () => /Wrong OBS WebSocket password/.test(document.querySelector('#obsbObs').textContent)));
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('bridge connects to OBS with the right password', await until(O.page, () => window.__nwttObsBridge.obs === 'connected' && window.__nwttObsBridge.state && window.__nwttObsBridge.state.scenes.length === 3));
check('the OBS password is not in the bridge link or sent to the server', !LINK.includes(OBS_PW) && await O.page.evaluate(pw => !JSON.stringify(window.__nwttObsBridge.state).includes(pw), OBS_PW));

// ---------- the Deck shows OBS and switches it ----------
check('Deck shows OBS connected with its scenes in OBS order, program scene red', await until(P.page, () => {
  const s = [...document.querySelectorAll('#dkObs [data-obs-scene]')]; return /OBS connected/.test(document.querySelector('#dkObsStatus').textContent) && s.map(x => x.dataset.obsScene).join('|') === 'Cam 1|Map|Reporter' && s[0].classList.contains('pgm'); }, null, 20000));
check('Deck lists the on-air scene\'s sources with their visibility', await until(P.page, () => { const i = [...document.querySelectorAll('#dkObs [data-obs-item]')]; return i.length === 2 && i[0].classList.contains('on') && !i[1].classList.contains('on'); }));
const t0 = Date.now();
await P.page.click('#dkObs [data-obs-scene="Map"]');
check('clicking "Map" on the Deck switches OBS\'s program scene', await until(O.page, () => window.__nwttObsBridge.state.program_scene === 'Map', null, 10000) && obs.program === 'Map');
console.log('    (Deck click → OBS switched in ' + (Date.now() - t0) + ' ms)');
check('Deck shows "Map" on air after OBS confirms', await until(P.page, () => document.querySelector('#dkObs [data-obs-scene="Map"]').classList.contains('pgm')));
check('bridge logs who switched it', await until(O.page, (u) => /Program scene → Map/.test(document.querySelector('#obsbLog').textContent) && document.querySelector('#obsbLog').textContent.includes('producer'), null));
await P.page.click('#dkObs [data-obs-scene="Cam 1"]'); await until(P.page, () => document.querySelector('#dkObs [data-obs-scene="Cam 1"]').classList.contains('pgm'));
await P.page.click('#dkObs [data-obs-item="Lower third"]');
check('Deck shows a hidden source (Lower third) in OBS', await until(P.page, () => document.querySelector('#dkObs [data-obs-item="Lower third"]').classList.contains('on'), null, 10000) && obs.scenes[0].items[1].sceneItemEnabled === true);
// GetInputList: the dock reads the input list for the first-time setup card (new OBS links carry the standard scenes).
check('only allowed OBS requests were ever made (reads + the 4 commands)', obs.requests.every(t => /^(Get(Version|InputList|SceneList|SceneItemList|StudioModeEnabled|StreamStatus|RecordStatus)|SetCurrentProgramScene|SetCurrentPreviewScene|TriggerStudioModeTransition|SetSceneItemEnabled)$/.test(t)), [...new Set(obs.requests)]);

// ---------- Deck button editor: an "OBS scene" button (touch-screen typing, no contact AutoFill) ----------
await P.page.click('#dkEdit');
await P.page.evaluate(() => { const g = window.__nwttDeck.profile().config.grid; g.cols = 8; });
await P.page.locator('#dkGrid .dk-btn.empty').first().click();
await P.page.waitForSelector('dialog[aria-label="Add button"]');
await P.page.selectOption('dialog[aria-label="Add button"] .prop select', 'obs.scene');
const sceneBox = 'dialog[aria-label="Add button"] input[name="nwtt-param-scene"]';
await P.page.waitForSelector(sceneBox);
const box = await P.page.evaluate(sel => { const i = document.querySelector(sel), d = i.closest('dialog').querySelector('input[name="nwtt-button-label"]');
  return { ac: i.autocomplete, list: [...i.list.options].map(o => o.value), w: i.getBoundingClientRect().width, lw: d.getBoundingClientRect().width, labAc: d.autocomplete, label: i.closest('.prop').querySelector('label').textContent }; }, sceneBox);
check('OBS scene box: full width, scene list from OBS, AutoFill off, readable label', box.ac === 'off' && box.labAc === 'off' && box.list.includes('Map') && box.w > box.lw * 0.9 && box.label === 'Scene', box);
await P.page.evaluate(() => document.querySelector('dialog[aria-label="Add button"] .btn.primary').click());
check('Save with no scene says what to fill in (no internal code)', await until(P.page, () => /^Fill in Scene\.$/.test(document.querySelector('dialog[aria-label="Add button"] p.hint[style*="accent"]').textContent.trim())));
await P.page.focus(sceneBox); await P.page.keyboard.type('Cam 1');
// tap Save straight away, without leaving the box first (what an iPad does): the typed name must not be lost
await P.page.evaluate(() => document.querySelector('dialog[aria-label="Add button"] .btn.primary').click());
check('typed scene name is kept when Save is tapped right after typing', await until(P.page, () => !document.querySelector('dialog[aria-label="Add button"]') && window.__nwttDeck.profile().config.pages.some(pg => pg.buttons.some(b => b && b.action === 'obs.scene' && b.params.scene === 'Cam 1')), null, 10000));
await P.page.click('#dkEdit');

// ---------- Studio Mode: preview + TAKE ----------
obs.studio = true; obs.preview = 'Reporter';
// The bridge re-reads OBS on OBS events; a direct switch (the Deck still thinks Studio Mode is off) produces one.
await P.page.click('#dkObs [data-obs-scene="Map"]');
check('Deck picks up Studio Mode from OBS (TAKE button, preview green)', await until(P.page, () => !!document.querySelector('#dkObsTake') && document.querySelector('#dkObs .dk-obs-scene.pvw'), null, 15000));
await P.page.click('#dkObs [data-obs-scene="Reporter"]');
check('Studio Mode: a scene click sets OBS preview, not program', await until(P.page, () => document.querySelector('#dkObs [data-obs-scene="Reporter"]').classList.contains('pvw'), null, 10000) && obs.program !== 'Reporter');
await P.page.click('#dkObsTake');
check('TAKE transitions preview → program', await until(P.page, () => document.querySelector('#dkObs [data-obs-scene="Reporter"]').classList.contains('pgm'), null, 10000) && obs.program === 'Reporter');

// ---------- local kill switch on the OBS computer ----------
await O.page.click('#obsbPause');
check('Deck sees "remote control switched off" and disables OBS buttons', await until(P.page, () => /switched off/.test(document.querySelector('#dkObsStatus').textContent) && !document.querySelector('#dkObs [data-obs-scene]'), null, 15000));
const before = obs.requests.length;
const refused = await P.page.evaluate(() => window.__nwttDeck.obs().scene('Map').then(() => 'ok', e => e.message));
check('a command while switched off is refused before reaching OBS', /switched off/.test(refused) && !obs.requests.slice(before).some(t => /^Set|Trigger/.test(t)), refused);
await O.page.click('#obsbPause');
check('switching remote control back on re-enables the Deck', await until(P.page, () => /OBS connected/.test(document.querySelector('#dkObsStatus').textContent), null, 15000));

// ---------- another producer without control ----------
await P.page.evaluate(() => window.__nwttDeck.sync.release());
check('without session control the Deck\'s OBS buttons are disabled', await until(P.page, () => [...document.querySelectorAll('#dkObs [data-obs-scene]')].every(x => x.disabled) && /Take control/.test(document.querySelector('#dkObs').textContent), null, 15000));
await P.page.evaluate(() => window.__nwttDeck.sync.acquire());

// ---------- revoke from the Deck ----------
await P.page.click('#dkObsLinks'); await P.page.click('dialog [data-bridge] .btn.danger'); await P.page.locator('dialog[open]').last().locator('.btn.danger').click();
check('revoking the link stops the bridge', await until(O.page, () => window.__nwttObsBridge.server === 'revoked', null, 20000));

// ---------- no OBS link for the session: the button editor still suggests the scenes OBS last reported, says why, offers setup ----------
await P.page.locator('dialog[open] .dlgfoot .btn.primary').last().click();
await until(P.page, () => !window.__nwttDeck.obs().bridges.length && !!window.__nwttDeck.obs().fallback, null, 20000);
await P.page.click('#dkEdit');
await P.page.locator('#dkGrid .dk-btn.empty').first().click();
await P.page.waitForSelector('dialog[aria-label="Add button"]');
await P.page.selectOption('dialog[aria-label="Add button"] .prop select', 'obs.scene');
const off = await P.page.evaluate(() => { const i = document.querySelector('dialog[aria-label="Add button"] input[name="nwtt-param-scene"]'), n = document.querySelector('#dkObsListNote');
  return { list: [...i.list.options].map(o => o.value), note: n && n.textContent, setup: !!document.querySelector('#dkObsSetup') }; });
check('without an OBS link: last-reported scenes suggested, reason given, "Set up OBS" offered', off.list.includes('Map') && off.list.includes('Cam 1') && /has no OBS link yet/.test(off.note) && /last reported/.test(off.note) && off.setup, off);
await P.page.click('#dkObsSetup');
check('"Set up OBS for this session…" opens the OBS link dialog', await until(P.page, () => !!document.querySelector('dialog[open] #obsCreate')));
await P.page.locator('dialog[open] .dlgfoot .btn.primary').last().click();
await P.page.locator('dialog[aria-label="Add button"] .dlgfoot .btn', { hasText: 'Cancel' }).click();
await P.page.click('#dkEdit');

check('no script errors on the Deck or the bridge', !P.errs.length && !O.errs.length, P.errs.concat(O.errs));
await b.close();
process.exit(summary() ? 1 : 0);
