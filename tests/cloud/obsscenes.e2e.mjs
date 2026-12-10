/* OBS scene designer e2e: Graphics Studio #/live/<id>/scenes (lay out scenes on the 16:9 frame, save, send) →
   server → OBS bridge on the OBS computer (confirm, pick cameras) → simulated OBS (WebSocket v5 with the scene-build
   requests). Needs: local Supabase stack, static server on :8765 (see README.md). Run: node obsscenes.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { users, anonClient, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'ose' + Date.now().toString(36);
console.log('OBS scene designer e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 20000)) { if (await fn()) return true; await new Promise(r => setTimeout(r, 200)); } return false; };
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1500, height: 950 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

/* ---------- simulated OBS at 1280×720 (so the bridge has to scale the 1920×1080 layout) ---------- */
const OBS_PW = 'obs-scenes-secret';
const sha64 = s => createHash('sha256').update(s).digest('base64');
let nextId = 100;
const obs = { program: 'Cam', requests: [], log: [],
  inputs: [{ inputName: 'Logitech Webcam', inputKind: 'dshow_input', settings: { video_device_id: 'logi' } }, { inputName: 'Desktop audio', inputKind: 'wasapi_output_capture', settings: {} }],
  scenes: [{ sceneName: 'Cam', items: [{ sceneItemId: 1, sourceName: 'Logitech Webcam', sceneItemEnabled: true, sceneItemIndex: 0 }] }] };
const input = n => obs.inputs.find(i => i.inputName === n), scn = n => obs.scenes.find(s => s.sceneName === n);
function fakeObs(ws) {
  const salt = 'c2FsdA==', challenge = 'Y2hhbGxlbmdl', expect = sha64(sha64(OBS_PW + salt) + challenge);
  let ident = false; const send = o => ws.send(JSON.stringify(o)), ev = (eventType, eventData) => send({ op: 5, d: { eventType, eventIntent: 4, eventData } });
  send({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1, authentication: { challenge, salt } } });
  ws.onMessage(raw => {
    const m = JSON.parse(raw);
    if (m.op === 1) { if (m.d.authentication !== expect) { ws.close({ code: 4009, reason: 'Authentication failed.' }); return; } ident = true; send({ op: 2, d: { negotiatedRpcVersion: 1 } }); return; }
    if (m.op !== 6 || !ident) return;
    const { requestType: t, requestId, requestData: q } = m.d; obs.requests.push(t); obs.log.push({ t, q });
    const ok = d => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: true, code: 100 }, responseData: d || {} } });
    const bad = (code, comment) => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: false, code, comment } } });
    if (t === 'GetVersion') return ok({ obsVersion: '31.0.0', obsWebSocketVersion: '5.5.4' });
    if (t === 'GetSceneList') return ok({ currentProgramSceneName: obs.program, currentPreviewSceneName: null, scenes: obs.scenes.map((s, i) => ({ sceneName: s.sceneName, sceneIndex: obs.scenes.length - 1 - i })) });
    if (t === 'GetSceneItemList') return scn(q.sceneName) ? ok({ sceneItems: scn(q.sceneName).items }) : bad(600, 'No source was found');
    if (t === 'GetStudioModeEnabled') return ok({ studioModeEnabled: false });
    if (t === 'GetStreamStatus' || t === 'GetRecordStatus') return ok({ outputActive: false });
    if (t === 'GetVideoSettings') return ok({ baseWidth: 1280, baseHeight: 720, outputWidth: 1280, outputHeight: 720, fpsNumerator: 30, fpsDenominator: 1 });
    if (t === 'GetInputList') return ok({ inputs: obs.inputs.map(i => ({ inputName: i.inputName, inputKind: i.inputKind, unversionedInputKind: i.inputKind })) });
    if (t === 'GetInputKindList') return ok({ inputKinds: ['browser_source', 'color_source_v3', 'ffmpeg_source', 'dshow_input', 'wasapi_output_capture'] });
    if (t === 'CreateScene') { if (scn(q.sceneName)) return bad(601, 'A source already exists by that scene name.'); obs.scenes.unshift({ sceneName: q.sceneName, items: [] }); ok({ sceneUuid: 'u' + nextId++ }); return ev('SceneCreated', { sceneName: q.sceneName, isGroup: false }); }
    if (t === 'CreateInput') {
      if (input(q.inputName)) return bad(601, 'A source already exists by that input name.'); const s = scn(q.sceneName); if (!s) return bad(600, 'No source was found');
      obs.inputs.push({ inputName: q.inputName, inputKind: q.inputKind, settings: q.inputSettings || {} }); const id = nextId++;
      s.items.push({ sceneItemId: id, sourceName: q.inputName, sceneItemEnabled: q.sceneItemEnabled !== false, sceneItemIndex: s.items.length }); return ok({ sceneItemId: id, inputUuid: 'i' + id });
    }
    if (t === 'CreateSceneItem') { const s = scn(q.sceneName); if (!s || !input(q.sourceName)) return bad(600, 'No source was found'); const id = nextId++; s.items.push({ sceneItemId: id, sourceName: q.sourceName, sceneItemEnabled: true, sceneItemIndex: s.items.length }); return ok({ sceneItemId: id }); }
    if (t === 'SetSceneItemTransform') { const it = scn(q.sceneName) && scn(q.sceneName).items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found'); it.transform = q.sceneItemTransform; return ok(); }
    if (t === 'SetSceneItemEnabled') { const it = scn(q.sceneName) && scn(q.sceneName).items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found'); it.sceneItemEnabled = q.sceneItemEnabled; ok(); return ev('SceneItemEnableStateChanged', { sceneName: q.sceneName, sceneItemId: q.sceneItemId, sceneItemEnabled: q.sceneItemEnabled }); }
    if (t === 'SetInputSettings') { const i = input(q.inputName); if (!i) return bad(600, 'No source was found'); i.settings = q.overlay === false ? q.inputSettings : Object.assign({}, i.settings, q.inputSettings); return ok(); }
    if (t === 'GetInputSettings') { const i = input(q.inputName); return i ? ok({ inputSettings: i.settings, inputKind: i.inputKind }) : bad(600, 'No source was found'); }
    if (t === 'GetInputPropertiesListPropertyItems') return input(q.inputName) ? ok({ propertyItems: [{ itemName: 'Logitech C920', itemValue: 'logi', itemEnabled: true }, { itemName: 'Elgato Cam Link 4K', itemValue: 'elgato', itemEnabled: true }] }) : bad(600, 'No source was found');
    bad(204, 'not simulated');
  });
}

// ---------- session + OBS bridge link (API), bridge on the OBS computer ----------
let r = await U.producer.c.rpc('bc_create_session', { p_title: 'OBS scenes e2e ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;
r = await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: SID, p_label: 'Studio B OBS', p_ttl_hours: 12, p_scope: 'obs' });
const O = await computer({ width: 460, height: 900 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(SITE + 'broadcast/obs-bridge.html#t=' + r.data.token);
await until(O.page, () => window.__nwttObsBridge && window.__nwttObsBridge.server === 'connected');
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('OBS bridge connected to Graphics Studio and (simulated) OBS', await until(O.page, () => window.__nwttObsBridge.obs === 'connected' && window.__nwttObsBridge.state && window.__nwttObsBridge.state.scenes.length === 1));

// ---------- the producer opens the scene designer ----------
const P = await computer();
await P.page.goto(SITE + 'index.html#/live');
await until(P.page, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await P.page.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.producer.email, PASSWORD]);
await P.page.evaluate(sid => { location.hash = '#/live/' + sid + '/scenes'; NS.App.render(); }, SID);
check('designer opens with the built-in NWTT standard scenes (00–10)', await until(P.page, () => document.querySelectorAll('#osdScenes .osd-scene').length === 11 && /00 — Starting Soon/.test(document.querySelector('#osdScenes').textContent), null, 30000));
check('designer sees the OBS computer connected and allows sending (creator holds control)', await until(P.page, () => /Studio B OBS connected/.test(document.querySelector('#osdObsStatus').textContent) && !document.querySelector('#osdSend').disabled, null, 20000));
check('the frame is 16:9', await P.page.evaluate(() => { const f = document.querySelector('#osdFrame'); return Math.abs(f.clientWidth / f.clientHeight - 16 / 9) < 0.02; }));

// a new scene: full-screen map, a camera picture-in-picture, live graphics on top
await P.page.click('#osdAddScene');
await P.page.fill('#osdSceneName', 'Storm Desk');
await P.page.click('#osdTools [data-add="map"]');
await P.page.click('#osdTools [data-add="camera"]');
check('a second source lands as a picture-in-picture box, with the next free camera slot', await P.page.evaluate(() => { const so = NS.ObsScenes.debug.cur().data.scenes[NS.ObsScenes.debug.scene()].sources[1]; return so.kind === 'camera' && so.cam === 4 && so.w === 480 && so.x === 1392; }));
await P.page.selectOption('#osdCam', '1');
await P.page.fill('#osdLabel', 'Host'); await P.page.press('#osdLabel', 'Tab');
// drag the camera box left/up on the frame
const so = () => P.page.evaluate(() => Object.assign({}, NS.ObsScenes.debug.cur().data.scenes[NS.ObsScenes.debug.scene()].sources[1]));
const k = await P.page.evaluate(() => document.querySelector('#osdFrame').clientWidth / 1920);
let bb = await P.page.locator('#osdFrame .osd-box[data-src="1"]').boundingBox();
await P.page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await P.page.mouse.down();
await P.page.mouse.move(bb.x + bb.width / 2 - 300 * k, bb.y + bb.height / 2 - 200 * k, { steps: 8 }); await P.page.mouse.up();
let s1 = await so();
check('dragging moves the source (in 1920×1080 units, snapped to 10 px)', Math.abs(s1.x - 1092) <= 10 && Math.abs(s1.y - 538) <= 10 && s1.x % 10 === 0 && s1.y % 10 === 0, s1);
bb = await P.page.locator('#osdFrame .osd-box[data-src="1"] .osd-handle[data-h="se"]').boundingBox();
await P.page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await P.page.mouse.down();
await P.page.mouse.move(bb.x + bb.width / 2 + 160 * k, bb.y + bb.height / 2 + 20 * k, { steps: 6 }); await P.page.mouse.up();
s1 = await so();
check('resizing a camera from its corner keeps 16:9', Math.abs(s1.w - 640) <= 10 && s1.h === Math.round(s1.w * 9 / 16), s1);
await P.page.click('[data-spot="Picture-in-picture ↙"]');
s1 = await so(); check('a placement preset puts it exactly (48, 738, 480×270)', s1.x === 48 && s1.y === 738 && s1.w === 480 && s1.h === 270, s1);
await P.page.click('#osdTools [data-add="graphics"]');
await P.page.click('#osdTools [data-add="color"]');
await P.page.click('#osdHidden');   // a hidden colour slab on top (shown later from the Deck)
check('sources are listed top first, the frame stacks them bottom → top', await P.page.evaluate(() => [...document.querySelectorAll('#osdProps .osd-layer')].map(x => x.dataset.layer).join() === '3,2,1,0' && document.querySelector('.osd-box[data-src="3"]').classList.contains('hidden')));

// save for the team
await P.page.fill('#osdName', 'E2E set ' + tag);
await P.page.click('#osdSave');
let row = null;
check('saved as a team layout (validated by the server)', await waitFor(async () => { row = (await U.viewer.c.from('obs_layouts').select('*').eq('name', 'E2E set ' + tag).maybeSingle()).data; return !!row; }) && row.data.scenes.length === 12 && row.data.scenes[11].name === 'Storm Desk' && row.data.scenes[11].sources[1].cam === 1 && row.data.scenes[11].sources[3].hidden === true, row && row.data.scenes[11]);
await until(P.page, () => !!document.querySelector('#osdSaveAs') && !/unsaved/.test(document.querySelector('.lms-head').textContent));   // saved in this page too
await P.page.reload();
await until(P.page, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading' && NS.Cloud.signedIn());
check('the last layout reopens after a reload', await until(P.page, n => document.querySelector('#osdName') && document.querySelector('#osdName').value === n && document.querySelectorAll('#osdScenes .osd-scene').length === 12, 'E2E set ' + tag, 30000));
await until(P.page, () => !document.querySelector('#osdSend').disabled, null, 20000);

// ---------- send two scenes ----------
async function send(names) {
  await P.page.click('#osdSend');
  await P.page.waitForSelector('dialog[open] [data-send]');
  await P.page.evaluate(ns => document.querySelectorAll('dialog[open] [data-send]').forEach(c => { c.checked = ns.includes(NS.ObsScenes.debug.cur().data.scenes[+c.dataset.send].name); }), names);
  // scenes OBS already has: this suite checks the "add a new copy" path (update in place is in obsmanage.e2e.mjs)
  await P.page.evaluate(() => document.querySelectorAll('dialog[open] select[data-mode]').forEach(x => { x.value = 'add'; }));
  await P.page.locator('dialog[open] .dlgfoot button', { hasText: 'Send to OBS' }).click();
}
const nScenes = obs.scenes.length;
await send(['Storm Desk', '06 — Host + Map']);
check('the bridge shows the scenes for confirmation', await until(O.page, () => document.querySelector('#obsbBuild') && /wants to add 2 scenes/.test(document.querySelector('#obsbBuild').textContent) && /Storm Desk/.test(document.querySelector('#obsbBuild').textContent), null, 20000));
check('camera slot 1 is pre-matched to the existing webcam', await O.page.inputValue('#obsbCam1') === 'in:Logitech Webcam');
check('the designer says it waits for the broadcaster', await until(P.page, () => /broadcaster to confirm/.test(document.querySelector('#osdSendStatus').textContent), null, 15000));
check('nothing is created in OBS before the broadcaster confirms', obs.scenes.length === nScenes && !obs.requests.some(t => /^Create/.test(t)));
await O.page.click('#obsbBuildAdd');
check('designer reports the result from OBS', await until(P.page, () => /Added 2 scenes \(9 sources\) to OBS/.test(document.querySelector('#osdSendStatus').textContent), null, 20000));
const desk = scn('Storm Desk'), hm = scn('06 — Host + Map');
check('both scenes now exist in OBS', !!desk && !!hm);
check('Storm Desk has map, camera, graphics, colour — bottom → top', desk && desk.items.map(i => i.sourceName).join('|') === 'NWTT Live Map|Logitech Webcam|NWTT Live Graphics|NWTT Colour #0C1119', desk && desk.items.map(i => i.sourceName));
const camT = desk && desk.items[1].transform;
check('positions are scaled to OBS\'s 1280×720 canvas (PiP at 32,492 320×180, fit inside)', camT && camT.positionX === 32 && camT.positionY === 492 && camT.boundsWidth === 320 && camT.boundsHeight === 180 && camT.boundsType === 'OBS_BOUNDS_SCALE_INNER' && camT.alignment === 5, camT);
check('the map fills the canvas (stretch to 1280×720)', desk && desk.items[0].transform.boundsWidth === 1280 && desk.items[0].transform.boundsHeight === 720 && desk.items[0].transform.boundsType === 'OBS_BOUNDS_STRETCH');
check('the hidden colour slab is added switched off', desk && desk.items[3].sceneItemEnabled === false && desk.items[2].sceneItemEnabled === true);
check('the live map / graphics inputs are shared between the scenes (one each)', obs.inputs.filter(i => /^NWTT Live/.test(i.inputName)).length === 2 && hm.items.map(i => i.sourceName).join('|') === 'NWTT Live Map|Logitech Webcam|NWTT Lower third: Host name|NWTT Clock: local time|NWTT Live Graphics', hm && hm.items.map(i => i.sourceName));
check('the existing webcam is reused, not duplicated or changed', !obs.inputs.some(i => /NWTT Camera/.test(i.inputName)) && !obs.log.some(x => x.t === 'SetInputSettings' && x.q.inputName === 'Logitech Webcam'));
const mapUrl = input('NWTT Live Map').settings.url, gfxUrl = input('NWTT Live Graphics').settings.url;
check('map browser source points at this session\'s live map output with a credential', new RegExp('/broadcast/live-map\\.html\\?session=' + SID + '#t=[0-9a-f]{64}$').test(mapUrl) && input('NWTT Live Map').settings.width === 1280, mapUrl.replace(/#t=.*/, '#t=…'));
check('graphics browser source points at the graphics output', new RegExp('/broadcast/output\\.html\\?session=' + SID + '#t=[0-9a-f]{64}$').test(gfxUrl));
const anon = anonClient();
r = await anon.rpc('bc_map_output_state', { p_token: mapUrl.split('#t=')[1] });
check('the map credential in OBS works', r.data && r.data.ok === true, r.data || r.error);
check('the bridge logs the build', await until(O.page, () => /Added scenes: (Storm Desk, 06 — Host \+ Map|06 — Host \+ Map, Storm Desk) ✓/.test(document.querySelector('#obsbLog').textContent)), await O.page.textContent('#obsbLog'));
check('the build card is gone', !(await O.page.$('#obsbBuild')));

// ---------- again as a new copy, with a new camera: scene names get " (2)", own inputs are refreshed, not duplicated ----------
await until(P.page, () => !document.querySelector('#osdSend').disabled, null, 10000);
await send(['Storm Desk']);
await until(O.page, () => !!document.querySelector('#obsbCam1'), null, 20000);
await O.page.selectOption('#obsbCam1', 'new');
await O.page.click('#obsbBuildAdd');
check('second build done', await until(P.page, () => /Added 1 scene \(4 sources\)/.test(document.querySelector('#osdSendStatus').textContent), null, 20000));
const desk2 = scn('Storm Desk (2)');
check('the scene is added as "Storm Desk (2)"; the first one is untouched', !!desk2 && desk.items.length === 4);
check('a new "NWTT Camera 1" capture source is made (Windows: dshow_input)', input('NWTT Camera 1') && input('NWTT Camera 1').inputKind === 'dshow_input' && desk2.items[1].sourceName === 'NWTT Camera 1');
check('the live map source is reused with its new output link', obs.inputs.filter(i => /^NWTT Live Map/.test(i.inputName)).length === 1 && input('NWTT Live Map').settings.url !== mapUrl && desk2.items[0].sourceName === 'NWTT Live Map');
check('the broadcaster is offered the camera devices for the new camera', await until(O.page, () => document.querySelector('#obsbCams [data-cam-device="NWTT Camera 1"]') && document.querySelectorAll('#obsbCams [data-cam-device] option').length >= 2, null, 15000));
await O.page.selectOption('#obsbCams [data-cam-device="NWTT Camera 1"]', 'elgato');
check('picking a device sets it on the new camera', await waitFor(() => input('NWTT Camera 1').settings.video_device_id === 'elgato', 10000));

// ---------- text box, lower third, clock and two colour slabs of one colour ----------
await until(P.page, () => !document.querySelector('#osdSend').disabled, null, 10000);
await P.page.click('#osdAddScene'); await P.page.fill('#osdSceneName', 'Graphics Test');
await P.page.click('#osdTools [data-add="color"]');
await P.page.click('#osdTools [data-add="color"]'); await P.page.click('[data-spot="Left half"]');
await P.page.click('#osdTools [data-add="text"]');
await P.page.fill('#osdText', 'TORNADO WARNING\nMoore, OK'); await P.page.press('#osdText', 'Tab');
check('the text box is drawn in the frame as OBS will show it', await until(P.page, () => { const b = document.querySelector('.osd-box.el[data-src="2"] .osd-el'); return b && /TORNADO WARNING/.test(b.textContent) && [...b.querySelectorAll('div')].some(d => getComputedStyle(d).textTransform === 'uppercase'); }));
await P.page.click('#osdTools [data-add="lower"]');
await P.page.fill('#osdLowerTitle', 'Kyle B.'); await P.page.fill('#osdLowerSub', 'Moore, Oklahoma'); await P.page.press('#osdLowerSub', 'Tab');
await P.page.click('#osdTools [data-add="clock"]');
await P.page.selectOption('#osdProps select[data-prop="tz"]', 'America/Denver');
check('the clock preview shows Mountain time', await until(P.page, () => / (MST|MDT)$/.test(document.querySelector('.osd-box.el[data-src="4"] .osd-el').textContent.trim())));
await P.page.click('#osdSave');
await until(P.page, () => !/unsaved/.test(document.querySelector('.lms-head').textContent));
r = (await U.viewer.c.from('obs_layouts').select('data').eq('name', 'E2E set ' + tag).single()).data;
const gt = r.data.scenes.find(x => x.name === 'Graphics Test');
check('saved: text, lower third and clock with their settings', gt && gt.sources[2].text === 'TORNADO WARNING\nMoore, OK' && gt.sources[3].title === 'Kyle B.' && gt.sources[4].tz === 'America/Denver', gt);
await send(['Graphics Test']);
await until(O.page, () => !!document.querySelector('#obsbBuildAdd'), null, 20000);
await O.page.click('#obsbBuildAdd');
check('elements build done', await until(P.page, () => /Added 1 scene \(5 sources\)/.test(document.querySelector('#osdSendStatus').textContent), null, 20000), await P.page.textContent('#osdSendStatus'));
const g = scn('Graphics Test');
const txt = g && input(g.items[2].sourceName), low = g && input(g.items[3].sourceName), clk = g && input(g.items[4].sourceName);
check('text, lower third and clock are Browser Sources on the NWTT element page, sized to their boxes', txt && txt.inputKind === 'browser_source' && /\/broadcast\/element\.html#e=/.test(txt.settings.url) && txt.settings.width === 600 && txt.settings.height === 93
  && /^NWTT Text: TORNADO WARNING Moore, OK/.test(txt.inputName) && /^NWTT Lower third: Kyle B\./.test(low.inputName) && /^NWTT Clock/.test(clk.inputName), txt && { n: txt.inputName, s: txt.settings });
const c1 = input(g.items[0].sourceName), c2 = input(g.items[1].sourceName);
check('two colour slabs of one colour are separate sources; the earlier build\'s slab is untouched', c1 !== c2 && c1.settings.width === 1280 && c2.settings.width === 640 && input('NWTT Colour #0C1119').settings.width === 1280 && g.items[0].sourceName !== 'NWTT Colour #0C1119', [g.items[0].sourceName, g.items[1].sourceName]);
// what OBS would load: the element page at the source's size
const EL = await computer({ width: txt.settings.width, height: txt.settings.height });
await EL.page.goto(txt.settings.url.replace(/^https?:\/\/[^/]+\//, SITE));
check('the element page renders the text box (transparent page, text scaled to the source)', await until(EL.page, () => { const t = document.querySelector('#el div div'); return t && /TORNADO WARNING/.test(t.textContent) && Math.abs(parseFloat(t.style.fontSize) - 72 * 600 / 900) < 0.5 && getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)'; }));
await EL.page.goto(low.settings.url.replace(/^https?:\/\/[^/]+\//, SITE));
check('…and the lower third', await until(EL.page, () => /Kyle B\./.test(document.querySelector('#el').textContent) && /Moore, Oklahoma/.test(document.querySelector('#el').textContent)));
await EL.page.goto(SITE + 'broadcast/element.html#e=nonsense');
check('a broken element address says so instead of showing nothing', await until(EL.page, () => /incomplete/.test(document.body.textContent)));
check('element pages: no script errors', !EL.errs.length, EL.errs);

// ---------- the designer without a session (#/scenes): pick the session to send to ----------
await P.page.evaluate(() => { location.hash = '#/live'; });
await P.page.waitForSelector('#openScenes');
await P.page.click('#openScenes');
check('Live Map → "OBS Scene Designer" opens the designer, remembering the last session', await until(P.page, sid => location.hash === '#/live/' + sid + '/scenes' && document.querySelector('#osdSession') && document.querySelector('#osdSession').value === sid, SID, 20000));
await P.page.selectOption('#osdSession', '');
check('with no session picked, Send is disabled and the page says why', await until(P.page, () => document.querySelector('#osdSend').disabled && /Pick the broadcast session/.test(document.querySelector('#osdObsStatus').textContent) && location.hash === '#/scenes'));
await P.page.selectOption('#osdSession', SID);
check('picking the session again re-enables sending (no reload, layout kept)', await until(P.page, () => !document.querySelector('#osdSend').disabled && document.querySelectorAll('#osdScenes .osd-scene').length === 13, null, 20000));
check('the sidebar search finds the designer', await P.page.evaluate(() => { const i = document.querySelector('#navFind'); i.value = 'lower third'; i.dispatchEvent(new Event('input')); return [...document.querySelectorAll('a')].some(a => a.getAttribute('href') === '#/scenes'); }));

// ---------- declined ----------
await until(P.page, () => !document.querySelector('#osdSend').disabled, null, 10000);
const before = obs.scenes.length;
await send(['00 — Starting Soon']);
await until(O.page, () => !!document.querySelector('#obsbBuildDecline'), null, 20000);
await O.page.click('#obsbBuildDecline');
check('declining on the OBS computer is reported in the designer', await until(P.page, () => /Declined on the OBS computer/.test(document.querySelector('#osdSendStatus').textContent), null, 20000));
check('…and nothing was added', obs.scenes.length === before);

check('OBS was never asked to remove, rename or change anything it did not get from the bridge', !obs.requests.some(t => /^(Remove|Delete|Set(SceneName|InputName|CurrentProgramScene))/.test(t))
  && obs.log.filter(x => x.t === 'SetInputSettings').every(x => /^NWTT /.test(x.q.inputName)), [...new Set(obs.requests)]);

// ---------- templates: open one as an editable copy, save it as a team layout ----------
await P.page.click('#osdTemplates');
check('the template gallery lists the built-in scene sets', await until(P.page, () => ['builtin:nwtt', 'builtin:severe', 'builtin:wildfire', 'builtin:hurricane', 'builtin:interview'].every(id => document.querySelector('dialog[open] [data-template="' + id + '"]')) && document.querySelectorAll('dialog[open] .osd-mini').length >= 16, null, 15000));
await P.page.click('dialog[open] [data-use="builtin:severe"]');
const discard = P.page.locator('dialog[open] button', { hasText: 'Discard' });
if (await discard.count().catch(() => 0)) await discard.first().click();
check('"Use this template" opens the severe weather set as an unsaved copy', await until(P.page, () => document.querySelectorAll('#osdScenes .osd-scene').length === 6 && /SVR — Chaser \+ Radar/.test(document.querySelector('#osdScenes').textContent) && document.querySelector('#osdName').value === 'Severe weather coverage' && /copy of a template/.test(document.body.textContent), null, 15000));
check('template lower thirds and live NWS warning elements are ordinary editable sources', await P.page.evaluate(() => { const sc = NS.ObsScenes.debug.cur().data.scenes; return sc.some(s => s.sources.some(x => x.kind === 'lower')) && sc.every(s => s.sources.some(x => x.kind === 'warnbar') && s.sources.some(x => x.kind === 'warnalert')) && !NS.ObsScenes.debug.cur().id; }));
await P.page.fill('#osdName', 'E2E severe ' + tag); await P.page.dispatchEvent('#osdName', 'input');
await P.page.click('#osdSave');
let sev = null;
check('saving a template copy creates a team layout; the template itself is unchanged', await waitFor(async () => { sev = (await U.viewer.c.from('obs_layouts').select('*').eq('name', 'E2E severe ' + tag).maybeSingle()).data; return !!sev; }) && sev.data.scenes.length === 6
  && await P.page.evaluate(() => NS.ObsScenes.TEMPLATES.find(t => t.id === 'builtin:severe').data.scenes.length === 6 && !!NS.ObsScenes.debug.cur().id), sev && sev.data.scenes.map(x => x.name));

// ---------- an editor: view only ----------
const E = await computer();
await E.page.goto(SITE + 'index.html#/live');
await until(E.page, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await E.page.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.editor.email, PASSWORD]);
await U.producer.c.rpc('bc_add_member', { p_session: SID, p_user: U.editor.id, p_role: 'editor', p_expected_version: (await U.producer.c.from('broadcast_sessions').select('version').eq('id', SID).single()).data.version });
await E.page.evaluate(sid => { location.hash = '#/live/' + sid + '/scenes'; NS.App.render(); }, SID);
check('an editor can look but not edit or send', await until(E.page, () => document.querySelector('#osdTools') && /View only/.test(document.querySelector('#osdTools').textContent) && !document.querySelector('#osdSend') && !document.querySelector('#osdSave'), null, 30000));

check('no script errors (designer, bridge, editor)', !P.errs.length && !O.errs.length && !E.errs.length, P.errs.concat(O.errs, E.errs));
await b.close();
process.exit(summary() ? 1 : 0);
