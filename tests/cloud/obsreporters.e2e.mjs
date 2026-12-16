/* OBS bridge → field reporter sources (obsbridge.js "Field reporters" card + bc_obs_reporters): each time the bridge
   connects it compares the approved reporters with OBS, lists the missing ones and, when the broadcaster presses
   "Add to OBS", adds one hidden Media Source per reporter with a working SRT read address (this bridge's own read login).
   OBS is simulated (fakeobs.mjs). Needs the local Supabase stack and the static site on :8765. Run: node obsreporters.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { users, admin, anonClient, URL_, ANON, check, summary } from './env.mjs';
import { obs, OBS_PW, fakeObs } from './fakeobs.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'obre' + Date.now().toString(36);
console.log('OBS bridge reporter sources e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const auth = (user, password, path) => admin.rpc('gs_relay_auth', { p_user: user, p_password: password, p_action: 'read', p_path: path }).then(r => r.data);
const parse = url => { const m = /^srt:\/\/([a-z0-9.-]+):(\d+)\?streamid=read:([a-z0-9-]+):([a-z0-9-]+):([0-9a-f]{32})&passphrase=([^&]*)&latency=(\d+)&mode=caller$/.exec(url || ''); return m && { host: m[1], port: +m[2], stream: m[3], user: m[4], pass: m[5], passphrase: decodeURIComponent(m[6]), latency: +m[7] }; };
const input = n => obs.inputs.find(i => i.inputName === n);
const sceneOf = n => obs.scenes.find(s => s.items.some(i => i.sourceName === n));

// relay with an SRT address; two approved reporters (one already has a source in OBS, made by hand), one waiting
await admin.from('field_reporters').delete().neq('stream_name', '');
await admin.from('relay_config').delete().eq('id', true);
await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: 'https://relay.example.org', p_preview_user: 'preview', p_preview_pass: 'preview-pass-' + tag + '-xyz', p_reporters: [] });
await U.admin.c.rpc('gs_set_relay_srt', { p_host: 'relay.example.org', p_port: 8890, p_passphrase: 'abcdefghijkl', p_latency_ms: 2000 });
await admin.from('field_reporters').insert([{ stream_name: 'jane-doe', label: 'Jane Doe', status: 'approved' }, { stream_name: 'bob-field', label: 'Bob Field', status: 'approved' }, { stream_name: 'waiting-one', label: 'Waiting', status: 'pending' }]);
obs.inputs.push({ inputName: 'Reporter · Bob Field', inputKind: 'ffmpeg_source', settings: { is_local_file: false, input: 'srt://relay.example.org:8890?streamid=read:bob-field:obs:handmade' }, placed: true });
obs.scenes.push({ sceneName: '07 — Correspondent', items: [{ sceneItemId: 50, sourceName: 'Reporter · Bob Field', sceneItemEnabled: true, sceneItemIndex: 0 }] });

const S = (await U.producer.c.rpc('bc_create_session', { p_title: 'Bridge reporters ' + tag, p_type: 'wildfire', p_broadcaster: U.broadcaster.id })).data;
const T = (await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S.id, p_label: 'Studio OBS', p_ttl_hours: 12, p_scope: 'obs' })).data;

const ctx = await b.newContext({ viewport: { width: 460, height: 1000 } });
await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
await ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
const O = await ctx.newPage(), errs = [];
O.on('pageerror', e => errs.push(e.message)); O.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404/.test(m.text())) errs.push(m.text()); });
const LINK = SITE + 'broadcast/obs-bridge.html#t=' + T.token;
await O.goto(LINK);
await until(O, () => window.__nwttObsBridge.server === 'connected');
await O.fill('#obsbPw', OBS_PW); await O.click('#obsbConnect');
check('bridge connected to Graphics Studio and OBS', await until(O, () => window.__nwttObsBridge.obs === 'connected' && window.__nwttObsBridge.state));

// ---------- the check on connect ----------
check('on connect the dock lists the reporter without an OBS source (and not the one who has one, nor the waiting one)', await until(O, () => {
  const s = document.querySelector('#obsbRepState'); return s && s.dataset.state === 'missing' && /Jane Doe/.test(document.querySelector('#obsbReporters').textContent) && !/Bob Field ?<|Waiting/.test(document.querySelector('#obsbReporters ul').textContent); }, null, 20000));
check('it says where the new source goes: the scene that already has a reporter source', /"07 — Correspondent"/.test(await O.textContent('#obsbReporters')));
check('nothing was added to OBS before the broadcaster agreed', !obs.requests.includes('CreateInput'));
await O.click('#obsbRepLater');
check('"Not now" folds the card away', await until(O, () => document.querySelector('#obsbRepState').dataset.state === 'dismissed'));
await O.click('#obsbRepShow');
check('"Show" brings it back', await until(O, () => document.querySelector('#obsbRepState').dataset.state === 'missing'));

// ---------- Add to OBS ----------
await O.click('#obsbRepAdd');
check('Add to OBS: the card turns to "all have a source"', await until(O, () => document.querySelector('#obsbRepState') && document.querySelector('#obsbRepState').dataset.state === 'ok', null, 20000), await O.textContent('#obsbReporters').catch(() => ''));
const jane = input('Reporter · Jane Doe'), it = sceneOf('Reporter · Jane Doe'), J = parse(jane && jane.settings.input);
check('a Media Source "Reporter · Jane Doe" was added to "07 — Correspondent"', !!jane && jane.inputKind === 'ffmpeg_source' && it && it.sceneName === '07 — Correspondent', { jane, scene: it && it.sceneName });
check('it is hidden (Put on air shows it) and fills the canvas', it.items.find(i => i.sourceName === 'Reporter · Jane Doe').sceneItemEnabled === false && it.items.find(i => i.sourceName === 'Reporter · Jane Doe').transform.boundsWidth === 1280);
check('its address is the reporter\'s SRT read address on the relay, with the relay passphrase (network stream, reconnects)', J && J.host === 'relay.example.org' && J.port === 8890 && J.stream === 'jane-doe' && /^obs-[0-9a-f]{12}$/.test(J.user) && J.latency === 2000000 && J.passphrase === 'abcdefghijkl' &&
  jane.settings.is_local_file === false && jane.settings.restart_on_activate === true, jane && jane.settings.input.replace(/:[0-9a-f]{32}&/, ':…&'));
check('the read login in it really works at the relay', await auth(J.user, J.pass, 'jane-doe') === true);
check('the source the broadcaster made by hand was left alone', input('Reporter · Bob Field').settings.input.endsWith('handmade') && obs.scenes.find(s => s.sceneName === '07 — Correspondent').items.find(i => i.sourceName === 'Reporter · Bob Field').sceneItemEnabled);
check('the read password is not shown in the dock', !(await O.content()).includes(J.pass));

// ---------- a new reporter is approved: next time the bridge is set up it offers just that one ----------
await admin.from('field_reporters').insert({ stream_name: 'sam-ridge', label: 'Sam Ridge', status: 'approved' });
await O.reload(); await until(O, () => window.__nwttObsBridge.server === 'connected');
if (await O.$('#obsbConnect')) { const st = await O.evaluate(() => window.__nwttObsBridge.obs); if (st !== 'connected') { await O.fill('#obsbPw', OBS_PW); await O.click('#obsbConnect'); } }
check('after a reload the dock offers only the new reporter', await until(O, () => { const s = document.querySelector('#obsbRepState'); return s && s.dataset.state === 'missing' && /Sam Ridge/.test(document.querySelector('#obsbReporters').textContent) && !/Jane Doe/.test(document.querySelector('#obsbReporters ul').textContent); }, null, 30000));
await O.click('#obsbRepAdd');
await until(O, () => document.querySelector('#obsbRepState').dataset.state === 'ok', null, 20000);
const S1 = parse(input('Reporter · Sam Ridge') && input('Reporter · Sam Ridge').settings.input);
check('the same read login is reused on this computer (password kept locally, not replaced)', S1 && S1.user === J.user && S1.pass === J.pass);
let audit = (await admin.from('audit_log').select('detail').eq('session_id', S.id).eq('action', 'obs.reader')).data;
check('one read login was made so far (audited)', audit.length === 1, audit);

// ---------- another browser on the OBS computer (no copy of the password): the login is replaced, our sources follow ----------
await O.evaluate(() => localStorage.removeItem('nwtt.obsbridge.reader.v1'));
await admin.from('field_reporters').insert({ stream_name: 'kim-lee', label: 'Kim Lee', status: 'approved' });
await O.reload(); await until(O, () => window.__nwttObsBridge.server === 'connected');
check('the new reporter is offered again after a reload', await until(O, () => { const s = document.querySelector('#obsbRepState'); return s && s.dataset.state === 'missing' && /Kim Lee/.test(document.querySelector('#obsbReporters').textContent); }, null, 30000));
await O.click('#obsbRepAdd');
await until(O, () => document.querySelector('#obsbRepState').dataset.state === 'ok', null, 20000);
const K = parse(input('Reporter · Kim Lee') && input('Reporter · Kim Lee').settings.input), J2 = parse(input('Reporter · Jane Doe').settings.input), S2 = parse(input('Reporter · Sam Ridge').settings.input);
check('without the password here the login is replaced and every source this bridge made gets the new one', K && K.user === J.user && K.pass !== J.pass && J2.pass === K.pass && S2.pass === K.pass, { K: !!K, same: J2 && J2.pass === K.pass });
check('the old password stops working, the new one works', await auth(J.user, J.pass, 'jane-doe') === false && await auth(K.user, K.pass, 'kim-lee') === true);
check('the hand-made source is still untouched', input('Reporter · Bob Field').settings.input.endsWith('handmade'));

// ---------- sources made before the passphrase fix, and a new relay passphrase: the dock offers to update them ----------
const old = input('Reporter · Jane Doe').settings.input.replace(/&passphrase=[^&]*/, '').replace('&mode=caller', '');
input('Reporter · Jane Doe').settings.input = old;          // what the first version of the bridge wrote (no passphrase)
await U.admin.c.rpc('gs_set_relay_srt', { p_host: 'relay.example.org', p_port: 8890, p_passphrase: 'new-pass-1234', p_latency_ms: 2000 });
await O.reload(); await until(O, () => window.__nwttObsBridge.server === 'connected');
check('after a reload the dock lists the reporter sources whose address is out of date (all three of ours, not the hand-made one)', await until(O, () => {
  const s = document.querySelector('#obsbRepState'), t = document.querySelector('#obsbReporters') && document.querySelector('#obsbReporters').textContent;
  return s && s.dataset.state === 'stale' && /Jane Doe/.test(t) && /Sam Ridge/.test(t) && /Kim Lee/.test(t) && !/Bob Field/.test(t); }, null, 30000), await O.textContent('#obsbReporters').catch(() => ''));
check('nothing was changed in OBS before the broadcaster agreed', input('Reporter · Jane Doe').settings.input === old);
await O.click('#obsbRepAdd');
check('Update in OBS: the card turns to "all have a source"', await until(O, () => document.querySelector('#obsbRepState') && document.querySelector('#obsbRepState').dataset.state === 'ok', null, 20000));
const up = ['Jane Doe', 'Sam Ridge', 'Kim Lee'].map(n => parse(input('Reporter · ' + n).settings.input));
check('every source this bridge made now has the new passphrase and the same working read login', up.every(x => x && x.passphrase === 'new-pass-1234' && x.user === K.user && x.pass === K.pass) && await auth(K.user, K.pass, 'jane-doe') === true, up.map(x => x && x.passphrase));
check('the hand-made source is still untouched after the update', input('Reporter · Bob Field').settings.input.endsWith('handmade'));

// ---------- a host joins this session from a host link (another session has a host too): the dock adds "Host · <name>" ----------
const mtx = k => 'sha256:' + createHash('sha256').update(k).digest('base64');
async function hostJoin(sid, name) {
  const l = (await U.producer.c.rpc('gs_producer_link_create', { p_session: sid, p_kind: 'host' })).data, c = anonClient(); await c.auth.signInAnonymously();
  return (await c.rpc('gs_host_link_redeem', { p_code: l.code, p_passcode: l.passcode, p_name: name, p_key_hash: mtx(name + tag) })).data;
}
const S9 = (await U.producer.c.rpc('bc_create_session', { p_title: 'Other show ' + tag, p_type: 'severe' })).data;
const HJ = await hostJoin(S.id, 'Dana Cole'); await hostJoin(S9.id, 'Other Host');
await O.reload(); await until(O, () => window.__nwttObsBridge.server === 'connected');
check('a host of this session is offered as a host source in "NWTT Hosts" (not another session\'s host)', await until(O, () => {
  const s = document.querySelector('#obsbRepState'), t = document.querySelector('#obsbReporters') && document.querySelector('#obsbReporters').textContent;
  return s && s.dataset.state === 'missing' && /Host · Dana Cole/.test(t) && /NWTT Hosts/.test(t) && !/Other Host/.test(t); }, null, 30000), await O.textContent('#obsbReporters').catch(() => ''));
await O.click('#obsbRepAdd');
await until(O, () => document.querySelector('#obsbRepState') && document.querySelector('#obsbRepState').dataset.state === 'ok', null, 20000);
const HS = input('Host · Dana Cole'), HSC = sceneOf('Host · Dana Cole'), HP = parse(HS && HS.settings.input);
check('"Host · Dana Cole" was added, hidden, to a new "NWTT Hosts" scene', !!HS && HSC && HSC.sceneName === 'NWTT Hosts' && HSC.items.find(i => i.sourceName === 'Host · Dana Cole').sceneItemEnabled === false, { scene: HSC && HSC.sceneName });
check('…reading the host\'s stream from the relay with this bridge\'s login and the relay passphrase', HP && HP.stream === HJ.stream && HP.user === K.user && HP.passphrase === 'new-pass-1234' && await auth(HP.user, HP.pass, HJ.stream) === true, HP);
check('the reporter sources stayed in "07 — Correspondent"', sceneOf('Reporter · Jane Doe').sceneName === '07 — Correspondent');

// ---------- the relay's SRT address is not set: the dock says so and offers nothing ----------
await admin.from('relay_config').update({ srt_host: null }).eq('id', true);
await admin.from('field_reporters').insert({ stream_name: 'lee-park', label: 'Lee Park', status: 'approved' });
await O.reload(); await until(O, () => window.__nwttObsBridge.server === 'connected');
check('without an SRT address the dock explains who has to set it, no Add button', await until(O, () => { const s = document.querySelector('#obsbRepState'); return s && s.dataset.state === 'no-srt' && /administrator/.test(s.textContent) && !document.querySelector('#obsbRepAdd'); }, null, 30000));

check('the bridge only read OBS, added sources / a scene and set the address of sources it made (no removals, nothing shown or hidden)',
  !obs.requests.some(t => /^(Remove|SetSceneItemEnabled|SetCurrentProgramScene|SetCurrentPreviewScene|TriggerStudioModeTransition)/.test(t)) &&
  obs.log.filter(x => x.t === 'SetInputSettings').every(x => /^Reporter · (Jane Doe|Sam Ridge|Kim Lee)$/.test(x.q.inputName)), [...new Set(obs.requests)]);
check('no script errors in the dock', !errs.length, errs);
await b.close();
process.exit(summary() ? 1 : 0);
