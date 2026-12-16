/* Producer Deck → Field reporters (deckreporters.js + reporters.js): live preview tiles on the Deck, and "Put on air"
   through OBS remote control (show the reporter's own OBS source, hide the other reporters' sources in that scene,
   switch OBS to the scene). The relay's WHEP endpoint is simulated (every reporter offline: real video can't be tested
   here) and so is OBS (WebSocket v5 via Playwright routing, as in obsremote.e2e.mjs).
   Needs the local Supabase stack and the static site on :8765 (README.md). Run: node deckreporters.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { users, URL_, ANON, PASSWORD, check, summary, admin } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const RELAY = 'https://relay.example.test';
const tag = 'dkr' + Date.now().toString(36);
console.log('Deck field reporters e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1600, height: 1000 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  await ctx.route(RELAY + '/**', r => r.request().method() === 'OPTIONS'
    ? r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, OPTIONS' } })
    : r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'no stream is available on path' }));
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

/* ---------- simulated OBS: one source per reporter in "07 — Correspondent" ---------- */
const OBS_PW = 'obs-secret-on-the-obs-computer';
const sha64 = s => createHash('sha256').update(s).digest('base64');
const obs = { program: 'Map', preview: 'Map', studio: false, requests: [],
  scenes: [{ sceneName: 'Map', sceneIndex: 2, items: [{ sceneItemId: 5, sourceName: 'NWTT Live Map', sceneItemEnabled: true, sceneItemIndex: 0 }] },
    { sceneName: 'Cam 1', sceneIndex: 1, items: [{ sceneItemId: 1, sourceName: 'Webcam', sceneItemEnabled: true, sceneItemIndex: 0 }] },
    { sceneName: '07 — Correspondent', sceneIndex: 0, items: [
      { sceneItemId: 11, sourceName: 'Reporter · Jane Doe', sceneItemEnabled: false, sceneItemIndex: 2 },
      { sceneItemId: 12, sourceName: 'Reporter · bob-field', sceneItemEnabled: true, sceneItemIndex: 1 },
      { sceneItemId: 13, sourceName: 'Reporter ID banner', sceneItemEnabled: true, sceneItemIndex: 0 }] }] };
const item = (scene, id) => obs.scenes.find(s => s.sceneName === scene).items.find(i => i.sceneItemId === id);
function fakeObs(ws) {
  const salt = 'c2FsdA==', challenge = 'Y2hhbGxlbmdl', expect = sha64(sha64(OBS_PW + salt) + challenge);
  let ident = false; const send = o => ws.send(JSON.stringify(o)), ev = (eventType, eventData) => send({ op: 5, d: { eventType, eventIntent: 4, eventData } });
  send({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1, authentication: { challenge, salt } } });
  ws.onMessage(raw => {
    const m = JSON.parse(raw);
    if (m.op === 1) { if (m.d.authentication !== expect) { ws.close({ code: 4009, reason: 'Authentication failed.' }); return; } ident = true; send({ op: 2, d: { negotiatedRpcVersion: 1 } }); return; }
    if (m.op !== 6 || !ident) return;
    const { requestType: t, requestId, requestData: q } = m.d; obs.requests.push(t);
    const ok = d => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: true, code: 100 }, responseData: d || {} } });
    const bad = (code, comment) => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: false, code, comment } } });
    const sc = n => obs.scenes.find(s => s.sceneName === n);
    if (t === 'GetVersion') return ok({ obsVersion: '31.0.0', obsWebSocketVersion: '5.5.4' });
    if (t === 'GetSceneList') return ok({ currentProgramSceneName: obs.program, currentPreviewSceneName: obs.studio ? obs.preview : null, scenes: obs.scenes.map(s => ({ sceneName: s.sceneName, sceneIndex: s.sceneIndex })) });
    if (t === 'GetSceneItemList') return sc(q.sceneName) ? ok({ sceneItems: sc(q.sceneName).items }) : bad(600, 'No source was found');
    if (t === 'GetStudioModeEnabled') return ok({ studioModeEnabled: obs.studio });
    if (t === 'GetStreamStatus' || t === 'GetRecordStatus') return ok({ outputActive: false });
    if (t === 'SetCurrentProgramScene') { if (!sc(q.sceneName)) return bad(600, 'No source was found'); obs.program = q.sceneName; ok(); return ev('CurrentProgramSceneChanged', { sceneName: q.sceneName }); }
    if (t === 'SetCurrentPreviewScene') { obs.preview = q.sceneName; ok(); return ev('CurrentPreviewSceneChanged', { sceneName: q.sceneName }); }
    if (t === 'TriggerStudioModeTransition') { [obs.program, obs.preview] = [obs.preview, obs.program]; ok(); return ev('CurrentProgramSceneChanged', { sceneName: obs.program }); }
    if (t === 'SetSceneItemEnabled') { const it = sc(q.sceneName) && sc(q.sceneName).items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found'); it.sceneItemEnabled = q.sceneItemEnabled; ok(); return ev('SceneItemEnableStateChanged', { sceneName: q.sceneName, sceneItemId: q.sceneItemId, sceneItemEnabled: q.sceneItemEnabled }); }
    bad(204, 'not simulated');
  });
}

// ---------- relay configured with two approved reporters (and one waiting) ----------
await admin.from('field_reporters').delete().neq('stream_name', '');
await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: RELAY, p_preview_user: 'preview', p_preview_pass: 'preview-' + tag + '-abcdefghij', p_reporters: [] });
await admin.from('field_reporters').insert([{ stream_name: 'jane-doe', label: 'Jane Doe', status: 'approved' }, { stream_name: 'bob-field', label: 'Bob', status: 'approved' }, { stream_name: 'waiting-one', label: 'Waiting', status: 'pending' }]);

const SID = (await U.producer.c.rpc('bc_create_session', { p_title: 'Deck reporters ' + tag, p_type: 'wildfire', p_broadcaster: U.broadcaster.id })).data.id;
const P = await computer();
await P.page.goto(SITE + 'deck.html?session=' + SID);
await P.page.waitForSelector('#dkEmail'); await P.page.fill('#dkEmail', U.producer.email); await P.page.fill('#dkPassword', PASSWORD); await P.page.click('#dkSignIn');
check('Deck opens the session', await until(P.page, () => document.querySelector('#dkSession') && window.__nwttDeck && window.__nwttDeck.obs(), null, 30000));
check('Deck shows a Field reporters panel with one tile per approved reporter', await until(P.page, () => document.querySelectorAll('#dkReporters [data-reporter]').length === 2 && !document.querySelector('#dkReporters [data-reporter="waiting-one"]')));
check('tiles show the reporter\'s state (offline)', await until(P.page, () => document.querySelector('#dkReporters [data-reporter-status="jane-doe"]').dataset.state === 'offline'));
await P.page.evaluate(() => window.__nwttDeck.sync.acquire());
check('without OBS remote control, Put on air is unavailable and says why', await until(P.page, () => { const x = document.querySelector('[data-rp-air="jane-doe"]'); return x.classList.contains('off') && /OBS remote control is not set up/.test(x.dataset.why); }));

// ---------- connect OBS (bridge link from the Deck, OBS computer simulated) ----------
await P.page.click('#dkObsLinks'); await P.page.fill('#obsLabel', 'Studio OBS'); await P.page.click('#obsCreate');
await P.page.waitForSelector('#obsBridgeUrl'); const LINK = await P.page.inputValue('#obsBridgeUrl');
await P.page.locator('dialog[open] button', { hasText: 'Done' }).click();
const O = await computer({ width: 420, height: 800 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(LINK.replace(/^https?:\/\/[^/]+\//, SITE));
await until(O.page, () => window.__nwttObsBridge.server === 'connected');
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('OBS bridge connected', await until(O.page, () => window.__nwttObsBridge.obs === 'connected' && window.__nwttObsBridge.state && window.__nwttObsBridge.state.scenes.length === 3));

check('each reporter is matched to their own OBS source by name', await until(P.page, () =>
  /07 — Correspondent › Reporter · Jane Doe \(found by name\)/.test(document.querySelector('[data-reporter="jane-doe"] .dk-rp-note').textContent) &&
  /07 — Correspondent › Reporter · bob-field \(found by name\)/.test(document.querySelector('[data-reporter="bob-field"] .dk-rp-note').textContent), null, 20000));
check('Put on air is available once OBS is connected and the Deck has control', await until(P.page, () => !document.querySelector('[data-rp-air="jane-doe"]').classList.contains('off')));

// ---------- Put on air (reporter offline → confirm) ----------
await P.page.click('[data-rp-air="jane-doe"]');
check('an offline reporter asks for confirmation first', await until(P.page, () => /not streaming right now/.test((document.querySelector('dialog[open]') || {}).textContent || '')));
await P.page.locator('dialog[open] .btn.danger').click();
check('OBS: Jane shown, Bob hidden, banner untouched, scene switched to the correspondent scene', await until(P.page, () => document.querySelector('[data-rp-air="jane-doe"]').classList.contains('onair'), null, 20000)
  && item('07 — Correspondent', 11).sceneItemEnabled === true && item('07 — Correspondent', 12).sceneItemEnabled === false && item('07 — Correspondent', 13).sceneItemEnabled === true && obs.program === '07 — Correspondent',
  { program: obs.program, items: obs.scenes[2].items.map(i => i.sourceName + '=' + i.sceneItemEnabled) });
check('the Deck shows Jane ON AIR and Bob not', await until(P.page, () => document.querySelector('[data-rp-air="jane-doe"]').textContent === 'ON AIR' && document.querySelector('[data-rp-air="bob-field"]').textContent === 'Put on air'));

// switch to Bob: Jane is hidden again, the scene stays
await P.page.click('[data-rp-air="bob-field"]'); await P.page.locator('dialog[open] .btn.danger').click();
check('switching reporters swaps the sources in the same scene', await until(P.page, () => document.querySelector('[data-rp-air="bob-field"]').classList.contains('onair'), null, 20000)
  && item('07 — Correspondent', 12).sceneItemEnabled === true && item('07 — Correspondent', 11).sceneItemEnabled === false && obs.program === '07 — Correspondent');

// ---------- OBS source picked by hand (saved in this browser) ----------
await P.page.click('[data-rp-link="jane-doe"]');
await P.page.waitForSelector('dialog[open] #rpObsPick');
await P.page.selectOption('dialog[open] #rpObsPick', JSON.stringify(['Cam 1', 'Webcam']));
await P.page.locator('dialog[open] .btn.primary').click();
check('a hand-picked source replaces the automatic match', await until(P.page, () => /Cam 1 › Webcam$/.test(document.querySelector('[data-reporter="jane-doe"] .dk-rp-note').textContent)));
await P.page.click('[data-rp-link="jane-doe"]'); await P.page.waitForSelector('dialog[open] #rpObsPick');
await P.page.selectOption('dialog[open] #rpObsPick', ''); await P.page.locator('dialog[open] .btn.primary').click();
check('"Automatic" goes back to matching by name', await until(P.page, () => /Reporter · Jane Doe \(found by name\)/.test(document.querySelector('[data-reporter="jane-doe"] .dk-rp-note').textContent)));

// ---------- Studio Mode: the reporter's scene goes to Preview, producer presses TAKE ----------
obs.studio = true; obs.program = 'Map'; obs.preview = 'Cam 1';
await P.page.click('#dkObs [data-obs-scene="Cam 1"]');   // any OBS event makes the bridge re-read OBS
check('Studio Mode: the button says it puts the reporter in OBS preview', await until(P.page, () => document.querySelector('[data-rp-air="jane-doe"]').textContent === 'Put in OBS preview', null, 15000));
await P.page.click('[data-rp-air="jane-doe"]'); await P.page.locator('dialog[open] .btn.danger').click();
check('Studio Mode: OBS preview = correspondent scene, program untouched', await until(P.page, () => document.querySelector('#dkObs [data-obs-scene="07 — Correspondent"]') && document.querySelector('#dkObs [data-obs-scene="07 — Correspondent"]').classList.contains('pvw'), null, 15000)
  && obs.preview === '07 — Correspondent' && obs.program !== '07 — Correspondent' && item('07 — Correspondent', 11).sceneItemEnabled === true);

// ---------- without control ----------
await P.page.evaluate(() => window.__nwttDeck.sync.release());
check('without session control Put on air is unavailable', await until(P.page, () => { const x = document.querySelector('[data-rp-air="bob-field"]'); return x.classList.contains('off') && /Take control/.test(x.dataset.why); }, null, 15000));
const before = obs.requests.length;
await P.page.$eval('[data-rp-air="bob-field"]', x => x.click());   // aria-disabled: a real tap still lands (and explains); Playwright's click would refuse
await P.page.waitForTimeout(1500);
check('a tap without control explains instead of switching OBS', !obs.requests.slice(before).some(t => /^Set|Trigger/.test(t)) && !(await P.page.$('dialog[open]')));

check('only allowed OBS requests were made', obs.requests.every(t => /^(Get(Version|InputList|SceneList|SceneItemList|StudioModeEnabled|StreamStatus|RecordStatus)|SetCurrentProgramScene|SetCurrentPreviewScene|TriggerStudioModeTransition|SetSceneItemEnabled)$/.test(t)), [...new Set(obs.requests)]);
check('no script errors on the Deck or the bridge', !P.errs.length && !O.errs.length, P.errs.concat(O.errs));
if (process.env.SHOTS) await P.page.screenshot({ path: process.env.SHOTS + '/deck-reporters.png' });
await b.close();
process.exit(summary() ? 1 : 0);
