/* Reusing OBS scenes across shows, end to end: scene designer → server → OBS bridge → simulated OBS.
   Send scenes, update them in place (no " (2)" copies, the broadcaster's own sources kept), remove a scene (the
   broadcaster is told which of their own sources go with it), end the session (the dock waits), move the OBS link to
   the next session (same dock, no new link), reconnect the live map / graphics sources to it.
   Needs: local Supabase stack, static server on :8765 (see README.md). Run: node obsmanage.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, admin, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
import { obs, OBS_PW, fakeObs } from './fakeobs.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'ome' + Date.now().toString(36);
console.log('OBS scene management e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1500, height: 950 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}
const scn = n => obs.scenes.find(s => s.sceneName === n), inp = n => obs.inputs.find(i => i.inputName === n);
const items = n => (scn(n) ? scn(n).items.map(i => i.sourceName) : null);

// ---------- show 1: session, OBS link, bridge on the OBS computer ----------
let r = await U.producer.c.rpc('bc_create_session', { p_title: 'Show one ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const S1 = r.data.id;
r = await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S1, p_label: 'Studio OBS', p_ttl_hours: 4, p_scope: 'obs' });
const O = await computer({ width: 460, height: 1000 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(SITE + 'broadcast/obs-bridge.html#t=' + r.data.token);
await until(O.page, () => window.__nwttObsBridge && window.__nwttObsBridge.server === 'connected');
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('bridge connected to the simulated OBS', await until(O.page, () => window.__nwttObsBridge.obs === 'connected' && window.__nwttObsBridge.state && window.__nwttObsBridge.state.scenes.length === 1));

const P = await computer();
await P.page.goto(SITE + 'index.html#/live');
await until(P.page, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await P.page.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.producer.email, PASSWORD]);
await P.page.evaluate(sid => { location.hash = '#/live/' + sid + '/scenes'; NS.App.render(); }, S1);
check('designer ready to send', await until(P.page, () => document.querySelector('#osdSend') && !document.querySelector('#osdSend').disabled, null, 30000));
const src = (kind, o) => Object.assign({ kind, label: '', x: 0, y: 0, w: 1920, h: 1080 }, o || {});
const layout = text => ({ id: 'tmp', builtin: true, name: 'Show set', data: { scenes: [
  { name: 'Radar', sources: [src('map'), src('text', { text, w: 400, h: 120, x: 40, y: 40 })] },
  { name: 'Host', sources: [src('camera', { cam: 1 }), src('graphics')] }] } });
await P.page.evaluate(l => NS.ObsScenes.debug.open(l), layout('LIVE'));

async function send(expectCard, modes) {
  await P.page.click('#osdSend'); await P.page.waitForSelector('dialog[open] [data-send]');
  if (modes) for (const [n, v] of Object.entries(modes)) await P.page.selectOption(`dialog[open] select[data-mode="${n}"]`, v);
  if (modes) await P.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/send.png' : '/dev/null' }).catch(() => {});
  await P.page.locator('dialog[open] .dlgfoot button', { hasText: 'Send to OBS' }).click();
  const shown = await until(O.page, re => document.querySelector('#obsbBuild') && new RegExp(re).test(document.querySelector('#obsbBuild').textContent), expectCard.source, 20000);
  return shown;
}
const accept = async () => { await O.page.click('#obsbBuildAdd'); return until(P.page, () => /tag ok/.test(document.querySelector('#osdSendStatus').className), null, 20000); };

// 1. first send: both scenes are new
check('first send: the dock asks to add 2 scenes', await send(/wants to add 2 scenes/));
check('scenes added', await accept() && !!scn('Radar') && !!scn('Host'));
const mapUrl1 = inp('NWTT Live Map').settings.url;
check('the live map source points at show one', mapUrl1.includes(S1));
check('camera slot 1 uses the existing webcam', items('Host').includes('Logitech Webcam'));
// the broadcaster adds their own source to Host by hand
obs.inputs.push({ inputName: 'My Logo', inputKind: 'image_source', settings: {}, placed: true });
scn('Host').items.push({ sceneItemId: 9001, sourceName: 'My Logo', sceneItemEnabled: true, sceneItemIndex: 9 });

// 2. change the layout and send again: update in place
await P.page.evaluate(l => NS.ObsScenes.debug.open(l), layout('BREAKING'));
await until(P.page, () => !document.querySelector('#osdSend').disabled && NS.ObsScenes.debug.obs().hasScene('Radar'), null, 20000);
const nScenes = obs.scenes.length;
check('second send: the dock asks to update 2 scenes (update is the default for scenes already in OBS)', await send(/wants to update 2 scenes/));
await O.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/dock-update.png' : '/dev/null' }).catch(() => {});
check('the dock says the existing scenes get the new layout', /update the existing scene/.test(await O.page.innerText('#obsbBuild')));
check('update done', await accept());
check('no " (2)" copies: same number of scenes', obs.scenes.length === nScenes && !obs.scenes.some(s => / \(2\)$/.test(s.sceneName)), obs.scenes.map(s => s.sceneName));
check('Radar now has the live map and the new text, the old text is gone', JSON.stringify(items('Radar').slice().sort()) === JSON.stringify(['NWTT Live Map', 'NWTT Text: BREAKING'].sort()), items('Radar'));
check('the old text source was released by OBS (not left behind)', !inp('NWTT Text: LIVE'));
check('the live map is still one source, with a fresh link', obs.inputs.filter(i => /^NWTT Live Map/.test(i.inputName)).length === 1 && inp('NWTT Live Map').settings.url !== mapUrl1);
check("Host keeps the broadcaster's own source and the webcam (once)", items('Host').includes('My Logo') && items('Host').filter(n => n === 'Logitech Webcam').length === 1 && !!inp('Logitech Webcam'), items('Host'));
check('the designer reports the kept source', /Kept 1 source you added there yourself/.test(await P.page.innerText('#osdSendStatus')));

// 3. "add a new copy" still works
// both scenes again: Radar stays "update", Host is set to "add a new copy"
check('mixed send: the dock asks to add 1 scene and update 1 scene', await send(/wants to add 1 scene and update 1 scene/, { Host: 'add' }));
check('copy + update in one go', await accept() && !!scn('Host (2)'));

// 4. remove scenes
obs.inputs.push({ inputName: 'Radar Clock', inputKind: 'text_gdiplus_v3', settings: {}, placed: true });
scn('Host (2)').items.push({ sceneItemId: 9002, sourceName: 'Radar Clock', sceneItemEnabled: true, sceneItemIndex: 9 });
await until(P.page, () => !document.querySelector('#osdRemove').disabled && NS.ObsScenes.debug.obs().hasScene('Host (2)'), null, 20000);
await P.page.click('#osdRemove'); await P.page.waitForSelector('dialog[open] [data-remove]');
check('the scene on air (Cam) cannot be ticked', await P.page.isDisabled('dialog[open] [data-remove="Cam"]'));
await P.page.check('dialog[open] [data-remove="Host (2)"]');
await P.page.locator('dialog[open] .dlgfoot button', { hasText: 'Remove from OBS' }).click();
check('the dock asks to remove 1 scene', await until(O.page, () => document.querySelector('#obsbBuild') && /wants to remove 1 scene/.test(document.querySelector('#obsbBuild').textContent), null, 20000));
check("the dock names the broadcaster's own source that OBS would delete with it", /Radar Clock/.test(await O.page.innerText('#obsbBuild')) && !/Logitech/.test(await O.page.innerText('#obsbBuild')));
check('nothing removed before confirming', !!scn('Host (2)'));
await O.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/dock-remove.png' : '/dev/null' }).catch(() => {});
check('removed after confirming', await accept() && !scn('Host (2)') && !!scn('Host') && !!inp('Logitech Webcam'));

// 5. end show one: the dock stays and waits
await P.page.evaluate(async sid => { const s = (await NS.Cloud.client.from('broadcast_sessions').select('version').eq('id', sid).single()).data; return NS.Cloud.client.rpc('bc_end_session', { p_session: sid, p_expected_version: s.version }); }, S1);
check('after the session ends the dock says it waits for the next session', await until(O.page, () => window.__nwttObsBridge.server === 'ended' && /reconnects by itself/.test(document.querySelector('#obsbServer').textContent), null, 30000));

// 6. show two: move the OBS link, then reconnect the live sources
r = await U.producer.c.rpc('bc_create_session', { p_title: 'Show two ' + tag, p_type: 'severe' }); const S2 = r.data.id;
await P.page.evaluate(sid => { location.hash = '#/live/' + sid + '/scenes'; NS.App.render(); }, S2);
await until(P.page, () => document.querySelector('#osdObsStatus'), null, 30000);
await P.page.waitForSelector('text=OBS links…', { timeout: 20000 }); await P.page.click('text=OBS links…');
check('OBS links offers the OBS computer from show one', await until(P.page, () => !!document.querySelector('dialog[open] [data-move]'), null, 15000) && /Show one/.test(await P.page.innerText('dialog[open] #obsEarlier')));
await P.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/links.png' : '/dev/null' }).catch(() => {});
await P.page.click('dialog[open] [data-move]');
check('the same dock picks up show two by itself', await until(O.page, n => window.__nwttObsBridge.server === 'connected' && window.__nwttObsBridge.session === n, 'Show two ' + tag, 40000));
await P.page.locator('dialog[open] .dlgfoot button', { hasText: 'Done' }).click();
check('the designer sees OBS connected for show two', await until(P.page, () => !document.querySelector('#osdSend').disabled && !!document.querySelector('#osdRelink'), null, 30000));
await P.page.click('#osdRelink');
check('the dock asks to reconnect the live sources to show two', await until(O.page, () => document.querySelector('#obsbBuild') && /reconnect the live sources/.test(document.querySelector('#obsbBuild').textContent), null, 20000)
  && /NWTT Live Map/.test(await O.page.innerText('#obsbBuild')) && /NWTT Live Graphics/.test(await O.page.innerText('#obsbBuild')));
check('reconnected', await accept());
check('live map and graphics now point at show two; scenes unchanged', inp('NWTT Live Map').settings.url.includes(S2) && inp('NWTT Live Graphics').settings.url.includes(S2) && !!scn('Radar') && !!scn('Host'));
r = await admin.from('output_tokens').select('scope').eq('session_id', S2).is('revoked_at', null);
check('show two has the OBS link plus fresh map + graphics outputs', ['graphics', 'map', 'obs'].every(x => r.data.some(t => t.scope === x)), r.data);
// 7. the user's sequence in show two: reconnect, then update scenes, then switch OBS from the Producer Deck
await P.page.evaluate(l => NS.ObsScenes.debug.open(l), layout('LATER'));
await until(P.page, () => !document.querySelector('#osdSend').disabled && NS.ObsScenes.debug.obs().hasScene('Radar'), null, 20000);
check('show two: update the scenes again', await send(/wants to update 2 scenes/) && await accept());
await P.page.goto(SITE + 'deck.html?session=' + S2);
check('Deck shows OBS connected after reconnect + update', await until(P.page, () => document.querySelector('#dkObsStatus') && /OBS connected/.test(document.querySelector('#dkObsStatus').textContent) && document.querySelector('#dkObs [data-obs-scene="Radar"]'), null, 30000),
  await P.page.evaluate(() => document.querySelector('#dkObs') && document.querySelector('#dkObs').innerText));
check('Deck scene buttons are enabled', await until(P.page, () => { const x = document.querySelector('#dkObs [data-obs-scene="Radar"]'); return x && !x.disabled; }, null, 15000),
  await P.page.evaluate(() => ({ ctl: window.__nwttDeck && window.__nwttDeck.obs && window.__nwttDeck.obs().sync.isController(), why: window.__nwttDeck && window.__nwttDeck.obs().reason() })));
await P.page.click('#dkObs [data-obs-scene="Radar"]').catch(() => {});
check('clicking Radar on the Deck switches OBS', await until(O.page, () => window.__nwttObsBridge.state.program_scene === 'Radar' || window.__nwttObsBridge.state.preview_scene === 'Radar', null, 10000), obs.program);
await O.page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/dock-end.png' : '/dev/null', fullPage: true }).catch(() => {});
check('no page errors', !P.errs.length && !O.errs.length, P.errs.concat(O.errs));
await b.close(); process.exit(summary() ? 1 : 0);
