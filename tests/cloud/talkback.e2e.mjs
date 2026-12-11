/* Crew talkback + scanner audio, end to end in real browsers with fake microphones (local Supabase stack, site on :8765).
   Four people on one session: producer (desk), field reporter, a second crew member, and a scanner radio computer.
   Audio is checked from WebRTC stats (energy received from each person), not just the UI. */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, admin, check, summary, PASSWORD, URL_, ANON } from './env.mjs';

const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'tke' + Date.now().toString(36); const U = await users(tag);
console.log('Talkback e2e — users tagged', tag);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });

// session with three assigned members
let r = await U.producer.c.rpc('bc_create_session', { p_title: 'Talkback ' + tag, p_type: 'wildfire' }); const S = r.data;
for (const [u, role] of [['viewer', 'viewer'], ['editor', 'editor'], ['broadcaster', 'broadcaster']]) {
  const v = (await admin.from('broadcast_sessions').select('version').eq('id', S.id).single()).data.version;
  r = await U.producer.c.rpc('bc_add_member', { p_session: S.id, p_user: U[u].id, p_role: role, p_expected_version: v }); if (r.error) throw r.error;
}
// a tiny WAV served as an https "scanner stream"
const wav = (() => { const sr = 8000, n = sr * 3, d = Buffer.alloc(44 + n * 2); d.write('RIFF', 0); d.writeUInt32LE(36 + n * 2, 4); d.write('WAVEfmt ', 8); d.writeUInt32LE(16, 16); d.writeUInt16LE(1, 20); d.writeUInt16LE(1, 22);
  d.writeUInt32LE(sr, 24); d.writeUInt32LE(sr * 2, 28); d.writeUInt16LE(2, 32); d.writeUInt16LE(16, 34); d.write('data', 36); d.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(8000 * Math.sin(i / sr * 2 * Math.PI * 440)), 44 + i * 2); return d; })();

async function person(u, label, kind) {
  const ctx = await b.newContext({ viewport: { width: 700, height: 1000 }, permissions: ['microphone'] });
  await ctx.route('**/config.json', async rt => { const res = await rt.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; rt.fulfill({ response: res, json: j }); });
  await ctx.route('https://www.broadcastify.com/**', rt => rt.fulfill({ status: 200, body: '<title>Broadcastify player (test stub)</title>', headers: { 'content-type': 'text/html' } }));
  await ctx.route('https://scanner.test/missing**', rt => rt.fulfill({ status: 404, body: 'not found' }));
  await ctx.route('https://scanner.test/feed**', rt => rt.fulfill({ status: 200, body: wav, headers: { 'content-type': 'audio/wav', 'access-control-allow-origin': '*' } }));
  const p = await ctx.newPage(); p.on('pageerror', e => console.log('  [' + u + ' pageerror]', e.message));
  await p.goto(SITE + 'talk.html?session=' + S.id);
  await p.waitForSelector('#tkEmail', { timeout: 15000 }); await p.fill('#tkEmail', U[u].email); await p.fill('#tkPassword', PASSWORD); await p.click('#tkSignIn');
  await p.waitForSelector('#tbJoin', { timeout: 15000 });
  if (kind) await p.selectOption('#tbKind', kind);
  await p.fill('#tbLabel', label); await p.click('#tbJoin');
  await p.waitForFunction(() => window.__nwttTalk && window.__nwttTalk.status === 'on', null, { timeout: 15000 });
  return p;
}
const linked = (p, n) => p.waitForFunction(n => [...window.__nwttTalk.peers.values()].filter(x => x.state === 'connected').length >= n, n, { timeout: 40000 }).then(() => true, () => false);
// audio energy received from the peer with this label over `ms`
const energy = (p, label, ms = 2500) => p.evaluate(async ([label, ms]) => {
  const t = window.__nwttTalk, peer = [...t.peers.values()].find(x => t.displayName(x) === label); if (!peer || !peer.pc) return -1;
  const e = async () => { let s = 0; (await peer.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') s += r.totalAudioEnergy || 0; }); return s; };
  const a = await e(); await new Promise(r => setTimeout(r, ms)); return (await e()) - a;
}, [label, ms]);
const hold = (p, on) => p.evaluate(on => { const el = document.getElementById('tbTalk'); el.dispatchEvent(new PointerEvent(on ? 'pointerdown' : 'pointerup', { bubbles: true, pointerId: 1, button: 0 })); }, on);

const desk = await person('producer', 'Desk');
const field = await person('viewer', 'Field 2');
const crew = await person('editor', 'Graphics');
const radio = await person('broadcaster', 'Scanner box', 'scanner');
check('desk links to field, graphics and the scanner radio', await linked(desk, 3));
check('field links to everyone', await linked(field, 3));
check('scanner radio links to the crew', await linked(radio, 3));
check('desk sees Field 2 and Graphics in Crew; the radio is under Scanner audio', await desk.evaluate(() =>
  [...document.querySelectorAll('#tbCrew .tb-name')].map(e => e.textContent).sort().join() === 'Field 2,Graphics' && !!document.querySelector('#tbScanners [data-radio]')));
check('scanner radio page shows no talk button (always on)', await radio.isHidden('#tbPtt') && await radio.isVisible('#tbScanNote'));

// nobody talking: crew mics are closed
let e0 = await energy(field, 'Desk');
check('no audio from the desk before talking', e0 >= 0 && e0 < 1e-4, e0);
check('scanner radio audio reaches the field reporter without anyone pressing', (await energy(field, 'Scanner box')) > 1e-4);
check('scanner audio is at the scanner volume (0.6)', await field.evaluate(() => { const p = [...window.__nwttTalk.peers.values()].find(x => x.kind === 'scanner'); return Math.abs(p.audio.volume - 0.6) < 0.01; }));

// push-to-talk to everyone
await hold(desk, true);
check('desk talk button shows TALKING TO EVERYONE', /EVERYONE/.test(await desk.textContent('#tbTalk')));
await field.waitForFunction(() => /talking/.test(document.querySelector('#tbCrew .tb-item.talking')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
check('field reporter sees the desk talking', await field.evaluate(() => /Desk/.test(document.querySelector('#tbCrew .tb-item.talking')?.textContent || '')));
check('field reporter receives the desk audio', (await energy(field, 'Desk')) > 1e-4);
check('graphics receives it too', (await energy(crew, 'Desk')) > 1e-4);
check('scanner dips while the desk talks to me (0.6 → 0.12)', await field.evaluate(() => { const p = [...window.__nwttTalk.peers.values()].find(x => x.kind === 'scanner'); return Math.abs(p.audio.volume - 0.12) < 0.01; }));
check('the scanner radio does not get crew audio', await radio.evaluate(() => [...window.__nwttTalk.peers.values()].every(p => !p.audio)));
await hold(desk, false);
await sleep(800);
check('release: desk audio stops', (await energy(field, 'Desk')) < 1e-4);
check('scanner back to full scanner volume', await field.evaluate(() => { const p = [...window.__nwttTalk.peers.values()].find(x => x.kind === 'scanner'); return Math.abs(p.audio.volume - 0.6) < 0.01; }));

// talk to one person
const fieldId = await field.evaluate(() => window.__nwttTalk.client);
await desk.selectOption('#tbTarget', fieldId);
await hold(desk, true); await sleep(600);
check('desk button names the person', /TALKING TO FIELD 2/.test(await desk.textContent('#tbTalk')));
check('field reporter hears the desk ("talking to you")', (await energy(field, 'Desk')) > 1e-4 && /talking to you/.test(await field.textContent('#tbCrew')));
check('graphics does not hear it ("talking to someone else")', (await energy(crew, 'Desk')) < 1e-4 && /someone else/.test(await crew.textContent('#tbCrew')));
await hold(desk, false); await desk.selectOption('#tbTarget', 'all');

// keyboard push-to-talk (hold ` )
await field.keyboard.down('Backquote'); await sleep(600);
check('field reporter holds ` to talk: desk hears it', (await energy(desk, 'Field 2')) > 1e-4);
await field.keyboard.up('Backquote'); await sleep(600);
check('releasing the key stops it', (await energy(desk, 'Field 2')) < 1e-4);

// lock talk on, then mute that person locally
await field.check('#tbLatch'); await sleep(500);
check('lock talk on keeps the mic open', (await energy(desk, 'Field 2')) > 1e-4);
const muteKey = await desk.evaluate(() => { const p = [...window.__nwttTalk.peers.values()].find(x => window.__nwttTalk.displayName(x) === 'Field 2'); return 'p:' + p.user_id + ':crew'; });
await desk.click(`button[data-mute="${muteKey}"]`);
check('desk mutes Field 2 for itself only (volume 0)', await desk.evaluate(() => { const p = [...window.__nwttTalk.peers.values()].find(x => window.__nwttTalk.displayName(x) === 'Field 2'); return p.audio.volume === 0; }));
check('graphics still hears Field 2', (await energy(crew, 'Field 2')) > 1e-4);
await field.uncheck('#tbLatch');

// stream scanner from the team list
await desk.click('#tbAddScanner'); await desk.fill('#tbScName', 'County Fire ' + tag); await desk.fill('#tbScUrl', 'http://scanner.test/feed.wav');
await desk.click('dialog .btn.primary'); await sleep(500);
check('http stream address is refused in the form', /https/.test(await desk.textContent('dialog')));
await desk.fill('#tbScUrl', 'https://scanner.test/feed.wav'); await desk.click('dialog .btn.primary');
await desk.waitForSelector('#tbScanners [data-stream]', { timeout: 10000 });
const scId = await desk.getAttribute('#tbScanners [data-stream]', 'data-stream');
await field.evaluate(() => window.__nwttTalk.loadScanners());
check('field reporter sees the stream in the scanner list (off by default)', await field.isVisible(`[data-stream-toggle="${scId}"]`) && (await field.textContent(`[data-stream-toggle="${scId}"]`)) === 'Off');
await field.click(`[data-stream-toggle="${scId}"]`);
check('turning it on plays the stream', await field.waitForFunction(id => { const s = window.__nwttTalk.streams.get(id); return s && s.state === 'playing'; }, scId, { timeout: 10000 }).then(() => true, () => false));
const status = id => field.textContent(`[data-stream="${id}"] [data-stream-status]`).catch(() => '');
check('the stream shows "Connected"', await field.waitForFunction(id => /^Connected/.test(document.querySelector(`[data-stream="${id}"] [data-stream-status]`)?.textContent || ''), scId, { timeout: 8000 }).then(() => true, () => false), await status(scId));
check('scanner header counts connected sources (radio + stream)', /^2 connected$/.test(await field.textContent('#tbScanLive')), await field.textContent('#tbScanLive'));
check('the scanner radio row shows "Connected"', /^Connected/.test(await field.textContent('[data-radio] [data-stream-status]')));
// the 3 s test stream "ends" like a dropped live stream: it shows Reconnecting…, then reconnects on its own
const saw = await field.waitForFunction(id => /Reconnecting/.test(document.querySelector(`[data-stream="${id}"] [data-stream-status]`)?.textContent || ''), scId, { timeout: 8000, polling: 100 }).then(() => true, () => false);
check('a dropped stream shows "Reconnecting…"', saw);
check('…then reconnects and shows Connected again', await field.waitForFunction(id => /^Connected/.test(document.querySelector(`[data-stream="${id}"] [data-stream-status]`)?.textContent || ''), scId, { timeout: 10000 }).then(() => true, () => false), await status(scId));
check('stream plays at the scanner volume', await field.evaluate(id => Math.abs(window.__nwttTalk.streams.get(id).el.volume - 0.6) < 0.01, scId));
await desk.click('#tbAddScanner'); await desk.fill('#tbScName', 'Dead ' + tag); await desk.fill('#tbScUrl', 'https://scanner.test/missing.mp3'); await desk.click('dialog .btn.primary');
await desk.waitForFunction(t => [...document.querySelectorAll('#tbScanners [data-stream] .tb-name')].some(e => e.textContent === 'Dead ' + t), tag);
const deadId = await desk.evaluate(t => [...document.querySelectorAll('#tbScanners [data-stream]')].find(e => e.querySelector('.tb-name').textContent === 'Dead ' + t).dataset.stream, tag);
await desk.click(`[data-stream-toggle="${deadId}"]`);
check('a stream with no audio shows "No audio, retrying"', await desk.waitForFunction(id => /No audio/.test(document.querySelector(`[data-stream="${id}"] [data-stream-status]`)?.textContent || ''), deadId, { timeout: 8000 }).then(() => true, () => false));
await desk.click(`[data-stream-toggle="${deadId}"]`); await admin.from('talk_scanners').delete().eq('id', deadId);
check('viewer has no edit button on the list', await field.locator('#tbAddScanner').count() === 0);

// a web player page (Broadcastify pop-out) opens in its own window instead of the mixer
await desk.click('#tbAddScanner'); await desk.fill('#tbScName', 'Bcfy ' + tag); await desk.fill('#tbScUrl', 'https://www.broadcastify.com/listen/feed/popout.php?feedId=1541');
await desk.click('dialog .btn.primary'); await desk.waitForSelector('#tbScanners [data-player]', { timeout: 10000 });
const pgId = await desk.getAttribute('#tbScanners [data-player]', 'data-stream');
check('player page is listed as "web player" with Open player (no On/Off)', /web player/.test(await desk.textContent(`[data-stream="${pgId}"]`)) && await desk.locator(`[data-stream="${pgId}"] [data-stream-toggle]`).count() === 0);
const [pop] = await Promise.all([desk.context().waitForEvent('page', { timeout: 10000 }), desk.click(`[data-player-open="${pgId}"]`)]);
await pop.waitForLoadState().catch(() => {});
check('Open player opens the page in its own window', /popout\.php\?feedId=1541/.test(pop.url()), pop.url());
check('the player row shows "Player open"', await desk.waitForFunction(id => /^Player open/.test(document.querySelector(`[data-stream="${id}"] [data-stream-status]`)?.textContent || ''), pgId, { timeout: 5000 }).then(() => true, () => false));
check('nothing is played in the mixer for it', await desk.evaluate(id => !window.__nwttTalk.streams.has(id), pgId));
await pop.close();
check('closing the player window shows "Player closed"', await desk.waitForFunction(id => /Player closed/.test(document.querySelector(`[data-stream="${id}"] [data-stream-status]`)?.textContent || ''), pgId, { timeout: 6000 }).then(() => true, () => false));
await admin.from('talk_scanners').delete().eq('id', pgId);

// Share a scanner input: one computer is both crew and the scanner (e.g. BlackHole on a Mac)
check('share guard: refuses the talkback microphone itself', /your talkback microphone/.test(await crew.evaluate(() => NS.Talkback.shareProblem('default', '', '', []))));
check('share guard: refuses when the earpiece plays into the shared input (loop)', await crew.evaluate(() => {
  const list = [{ kind: 'audioinput', deviceId: 'bh', label: 'BlackHole 2ch (Virtual)' }, { kind: 'audiooutput', deviceId: 'default', label: 'Default - BlackHole 2ch (Virtual)' }, { kind: 'audiooutput', deviceId: 'hp', label: 'AirPods' }];
  return /hear themselves/.test(NS.Talkback.shareProblem('bh', 'mic1', '', list)) && NS.Talkback.shareProblem('bh', 'mic1', 'hp', list) === '';
}));
check('crew panel shows "Share a scanner input" (not on the scanner radio page)', await crew.isVisible('#tbShare') && await radio.isHidden('#tbShare'));
await crew.click('#tbShare summary');
await crew.click('#tbShareBtn');
check('Start without an input explains what to pick', /Pick the input/.test(await crew.textContent('#tbShareError')));
const shareIn = await crew.evaluate(() => [...document.querySelectorAll('#tbShareDev option')].map(o => o.value).find(v => v));
check('the input list offers this computer\'s inputs', !!shareIn, String(shareIn));
await crew.selectOption('#tbShareDev', shareIn); await crew.fill('#tbShareName', 'Scanner – Graphics PC'); await crew.click('#tbShareBtn');
check('sharing starts as a scanner connection', await crew.waitForFunction(() => window.__nwttTalkShare.status === 'on' && window.__nwttTalkShare.kind === 'scanner', null, { timeout: 15000 }).then(() => true, () => false));
check('desk lists it under Scanner audio as Connected', await desk.waitForFunction(() => [...document.querySelectorAll('#tbScanners [data-radio]')].some(r => /Scanner – Graphics PC/.test(r.textContent) && /Connected/.test(r.textContent)), null, { timeout: 40000 }).then(() => true, () => false));
check('desk receives the shared scanner audio', (await energy(desk, 'Scanner – Graphics PC')) > 1e-4);
check('the sharer hears their own scanner in their earpiece', await crew.waitForFunction(() => [...window.__nwttTalk.peers.values()].some(p => p.kind === 'scanner' && window.__nwttTalk.displayName(p) === 'Scanner – Graphics PC' && p.state === 'connected'), null, { timeout: 40000 }).then(() => true, () => false) && (await energy(crew, 'Scanner – Graphics PC')) > 1e-4);
check('the sharer can still talk as crew (desk hears Graphics)', await (async () => { await hold(crew, true); await crew.waitForTimeout(800); const e = await energy(desk, 'Graphics'); await hold(crew, false); return e > 1e-4; })());
check('status shows "Sharing"', /^Sharing · \d+ linked/.test(await crew.textContent('#tbShareStatus')));
check('the shared input keeps its own settings (crew mic unchanged)', await crew.evaluate(id => window.__nwttTalk.prefs.mic === '' && JSON.parse(localStorage.getItem('nwtt.talk.scanshare')).mic === id, shareIn));
await crew.click('#tbShareBtn');
check('Stop sharing removes it for the crew', await desk.waitForFunction(() => ![...window.__nwttTalk.peers.values()].some(p => window.__nwttTalk.displayName(p) === 'Scanner – Graphics PC'), null, { timeout: 40000 }).then(() => true, () => false));

// Studio integration: Talkback button in Live Map Studio opens the floating panel
const sctx = desk.context(); const st = await sctx.newPage();
await st.goto(SITE + 'index.html#/live/' + S.id); await st.waitForSelector('#lmsTalk', { timeout: 30000 }).catch(() => {});
check('Live Map Studio has a Talkback button', await st.locator('#lmsTalk').count() === 1);
if (await st.locator('#lmsTalk').count()) { await st.click('#lmsTalk'); check('it opens the talkback panel', await st.isVisible('#talkDock #tbJoin')); await st.click('#tbClose'); check('× closes it', await st.locator('#talkDock').count() === 0); }
await st.goto(SITE + 'index.html#/live/' + S.id + '/graphics'); check('graphics console has a Talkback button', await st.waitForSelector('#consoleTalk', { timeout: 20000 }).then(() => true, () => false));
await st.goto(SITE + 'deck.html?session=' + S.id); check('Producer Deck has a Talkback button', await st.waitForSelector('#dkTalk', { timeout: 30000 }).then(() => true, () => false));
await st.close();

// leaving and ending
await field.click('#tbJoin');
check('field reporter leaves: desk drops them', await desk.waitForFunction(() => ![...window.__nwttTalk.peers.values()].some(x => window.__nwttTalk.displayName(x) === 'Field 2'), null, { timeout: 15000 }).then(() => true, () => false));
const v = (await admin.from('broadcast_sessions').select('version').eq('id', S.id).single()).data.version;
r = await U.producer.c.rpc('bc_end_session', { p_session: S.id, p_expected_version: v });
check('ending the session closes everyone\'s talkback', await crew.waitForFunction(() => window.__nwttTalk.status === 'error' && /ended/.test(document.getElementById('tbError').textContent), null, { timeout: 25000 }).then(() => true, () => false));
await admin.from('talk_scanners').delete().eq('id', scId);
await b.close();
process.exit(summary() ? 1 : 0);
