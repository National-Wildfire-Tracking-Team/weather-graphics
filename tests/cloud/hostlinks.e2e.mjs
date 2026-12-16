/* Host links in the browser: a producer makes a HOST link; another computer opens /host.html#h=…, types the passcode and a
   name, picks a (fake) camera and goes on camera. The relay is simulated: WHIP requests to https://relay.example.org are
   answered by a second browser page acting as the relay, so the WebRTC connection and the video are real. Also checks the
   host appears in the producer's link list and in talkback, and that turning the link off stops the camera.
   Needs: local Supabase stack with anonymous sign-ins on, static server on :8765 (see README.md). */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { users, admin, PASSWORD, URL_, ANON, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'hle' + Date.now().toString(36);
console.log('Host links e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer(opts) {
  const ctx = await b.newContext(Object.assign({ viewport: { width: 1400, height: 900 }, permissions: ['clipboard-read', 'clipboard-write', 'camera', 'microphone'] }, opts || {}));
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited|401|403/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

await admin.from('relay_config').delete().eq('id', true);
let r = await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: 'https://relay.example.org', p_preview_user: 'preview', p_preview_pass: 'preview-pass-' + tag + '-xyz', p_reporters: [] });
await admin.from('relay_config').update({ srt_host: 'relay.example.org', srt_port: 8890, srt_passphrase: 'pass-' + tag + '-abcdef' }).eq('id', true);
r = await U.producer.c.rpc('bc_create_session', { p_title: 'Host link e2e ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;

// ---------- the simulated relay: a page that answers WHIP offers and counts the video frames it receives
const relayPage = await (await b.newContext()).newPage();
await relayPage.goto('about:blank');
await relayPage.evaluate(() => { window.got = { frames: 0, tracks: [] }; });
const whip = [];
async function relayRoute(route) {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, DELETE, OPTIONS' } });
  if (req.method() === 'DELETE') { whip.push({ del: req.url() }); return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' } }); }
  const auth = Buffer.from((req.headers().authorization || '').replace(/^Basic /, ''), 'base64').toString();
  whip.push({ url: req.url(), auth, sdp: req.postData() });
  const answer = await relayPage.evaluate(async offer => {
    const pc = new RTCPeerConnection(); window.pc = pc;
    pc.ontrack = e => { window.got.tracks.push(e.track.kind); if (e.track.kind === 'video') { const v = document.createElement('video'); v.muted = true; v.srcObject = new MediaStream([e.track]); document.body.append(v); v.play();
      const tick = () => { window.got.frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0; requestAnimationFrame(tick); }; tick(); } };
    await pc.setRemoteDescription({ type: 'offer', sdp: offer }); await pc.setLocalDescription(await pc.createAnswer());
    await new Promise(res => { if (pc.iceGatheringState === 'complete') return res(); pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && res(); setTimeout(res, 2000); });
    return pc.localDescription.sdp;
  }, req.postData());
  route.fulfill({ status: 201, body: answer, headers: { 'content-type': 'application/sdp', location: '/whip-session/1', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Location' } });
}

// ---------- the producer makes a host link
const P = await computer();
await P.page.goto(SITE + 'deck.html?session=' + SID);
await P.page.waitForSelector('#dkEmail'); await P.page.fill('#dkEmail', U.producer.email); await P.page.fill('#dkPassword', PASSWORD); await P.page.click('#dkSignIn');
check('producer: Deck has the link button', await until(P.page, () => !!document.querySelector('#dkProducerLink'), null, 30000));
await P.page.evaluate(() => document.querySelector('#dkProducerLink').click());
await P.page.waitForSelector('#plKind');
await P.page.selectOption('#plKind', 'host'); await P.page.fill('#plLabel', 'Dana (co-host)'); await P.page.click('#plCreate');
check('producer: a host link (/host#h=…) and passcode are shown, with the OBS note', await until(P.page, () => /\/host(\.html)?#h=[0-9a-f]{32}$/.test((document.querySelector('#plUrl') || {}).value || '') && /^\d{6}$/.test((document.querySelector('#plPasscode') || {}).textContent || '') && !!document.querySelector('#plHostNote')));
const url = (await P.page.inputValue('#plUrl')).replace(/^https?:\/\/[^/]+\/host(\.html)?/, SITE + 'host.html'), pass = await P.page.textContent('#plPasscode');
check('producer: the list marks it HOST', await until(P.page, () => /HOST/.test(document.querySelector('#plList').textContent) && /Dana \(co-host\)/.test(document.querySelector('#plList').textContent)));
await P.page.keyboard.press('Escape');

// ---------- the host opens it
const H = await computer();
await H.ctx.route('https://relay.example.org/**', relayRoute);
await H.page.goto(url);
check('host: asks for the passcode and a name', await until(H.page, () => !!document.querySelector('#hsPass') && !!document.querySelector('#hsName')));
await H.page.fill('#hsPass', pass === '000000' ? '111111' : '000000'); await H.page.fill('#hsName', 'Dana Cole'); await H.page.click('#hsJoin');
check('host: a wrong passcode is refused', await until(H.page, () => /Wrong passcode/.test(document.querySelector('#hsMsg').textContent)));
await H.page.fill('#hsPass', pass); await H.page.click('#hsJoin');
check('host: joins and sees the camera preview with camera + microphone pickers', await until(H.page, () => {
  const v = document.querySelector('#hsPreview'); return v && v.srcObject && v.srcObject.getVideoTracks().length === 1 && document.querySelector('#hsCam').options.length > 0 && document.querySelector('#hsMic').options.length > 0;
}, null, 20000));
const tbInfo = await H.page.evaluate(() => ({ join: !!document.querySelector('#tbJoin'), hidden: !!(document.querySelector('#tbKind') && document.querySelector('#tbKind').closest('label').hidden), label: (document.querySelector('#tbLabel') || {}).value }));
check('host: talkback panel on the page, scanner mode hidden, name filled in', tbInfo.join && tbInfo.hidden && tbInfo.label === 'Dana Cole', tbInfo);
check('host: badge says OFF before going on', (await H.page.textContent('#hsBadge')) === 'OFF');
await H.page.click('#hsGo');
check('host: goes ON CAMERA over WebRTC to the (simulated) relay', await until(H.page, () => document.querySelector('#hsBadge').textContent === 'ON CAMERA', null, 30000), await H.page.textContent('#hsStatus'));
const row = (await admin.from('field_reporters').select('stream_name,key_hash').eq('kind', 'host').eq('session_id', SID).single()).data;
const w = whip.find(x => x.url);
const [user, key] = (w && w.auth || ':').split(':');
check('relay got a WHIP POST to <whip_base>/<stream>/whip', w && w.url === 'https://relay.example.org/' + row.stream_name + '/whip', w && w.url);
check('…logged in as the stream with a key whose hash is the one stored (key never stored)', user === row.stream_name && 'sha256:' + createHash('sha256').update(key).digest('base64') === row.key_hash && key.length === 32, { user, row });
check('…offering H.264 video and audio, send only', w && /a=sendonly/.test(w.sdp) && /H264/i.test(w.sdp) && /m=audio/.test(w.sdp));
check('relay receives real video frames', await until(relayPage, () => window.got.frames > 10 && window.got.tracks.includes('audio'), null, 20000), await relayPage.evaluate(() => window.got));
check('host: send stats shown', await until(H.page, () => /kbps/.test(document.querySelector('#hsStats').textContent), null, 10000));

// ---------- talkback: host and producer
await H.page.click('#tbJoin');
const PT = await computer(); await PT.page.goto(SITE + 'talk.html?session=' + SID);
await PT.page.waitForSelector('#tkEmail'); await PT.page.fill('#tkEmail', U.producer.email); await PT.page.fill('#tkPassword', PASSWORD); await PT.page.click('#tkSignIn');
await PT.page.waitForSelector('#tbJoin', { timeout: 15000 }); await PT.page.fill('#tbLabel', 'Desk'); await PT.page.click('#tbJoin');
check('talkback: the producer sees the host', await until(PT.page, () => /Dana Cole/.test(document.querySelector('#tbCrew').textContent), null, 20000), await PT.page.textContent('#tbCrew'));
check('talkback: the host sees the producer', await until(H.page, () => /Desk/.test(document.querySelector('#tbCrew').textContent), null, 20000));

// ---------- the producer's list shows the host on camera; turning the link off stops it
await P.page.evaluate(() => document.querySelector('#dkProducerLink').click());
// the relay would record last_publish when it asked gs_relay_auth; do that the way the relay does (service role)
await admin.rpc('gs_relay_auth', { p_user: user, p_password: key, p_action: 'publish', p_path: user });
await P.page.waitForSelector('#plList tr[data-link]');
check('producer: the list shows Dana Cole on the host link', await until(P.page, () => /Dana Cole/.test(document.querySelector('#plList').textContent), null, 15000));
await P.page.locator('#plList [data-link] .btn.danger').first().click(); await P.page.locator('dialog[open]').last().locator('.btn.danger').click();
check('producer: link turned off', await until(P.page, () => /turned off/.test(document.querySelector('#plList').textContent), null, 15000));
check('host: the page stops the camera and says the link was turned off (within the 15 s check)', await until(H.page, () => /took you off|turned this host link off/.test(document.body.textContent) && !document.querySelector('#hsPreview'), null, 25000));
check('host: the camera tracks are stopped', await H.page.evaluate(() => NS.Host.media.getTracks().every(t => t.readyState === 'ended')));
check('relay auth now refuses the key', (await admin.rpc('gs_relay_auth', { p_user: user, p_password: key, p_action: 'publish', p_path: user })).data === false);

check('no page errors (producer)', P.errs.length === 0, P.errs);
check('no page errors (host)', H.errs.length === 0, H.errs);
await b.close();
process.exit(summary() ? 1 : 0);
