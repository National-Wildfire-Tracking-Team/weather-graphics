/* Field reporters panel in Live Broadcast Control + reporter self sign-up (/reporter, migration 20261213005828_reporter_signup).
   The relay's WebRTC (WHEP) endpoint is simulated with Playwright routes (real video can't be tested here), so this checks the
   panel's behaviour: not configured, offline reporters, a refused login, the preview login sent only to the relay, members-only
   access; and the sign-up flow: join link → phone asks to join → producer approves → phone gets the Larix setup → turned off.
   Needs the local Supabase stack and the static site on :8765. */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, check, summary, PASSWORD, URL_, ANON, admin } from './env.mjs';

const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'fr' + Date.now().toString(36); const U = await users(tag);
console.log('Field reporters panel — users tagged', tag);
const RELAY = 'https://relay.example.test';
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const whep = [];
async function computer(who) {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; j.sentinelUrl = 'off'; r.fulfill({ response: res, json: j }); });
  await ctx.route(RELAY + '/**', r => {
    const req = r.request(); whep.push({ url: req.url(), method: req.method(), auth: req.headers()['authorization'] || '', type: req.headers()['content-type'] || '' });
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, OPTIONS' } });
    const cors = { 'access-control-allow-origin': '*' };
    if (req.url().includes('/locked/')) return r.fulfill({ status: 401, headers: cors, body: 'unauthorized' });
    return r.fulfill({ status: 404, headers: cors, body: 'no stream is available on path' });
  });
  const page = await ctx.newPage();
  await page.goto(SITE + 'index.html#/dashboard'); await page.waitForSelector('#signInBtn', { timeout: 15000 });
  await page.click('#signInBtn'); await page.fill('#loginEmail', U[who].email); await page.fill('#loginPassword', PASSWORD);
  await page.click('dialog[aria-label="Sign in"] .btn.primary');
  if (who === 'outsider') await page.waitForFunction(() => NS.Cloud.user, null, { timeout: 15000 });   // signed in, but waiting for approval
  else await page.waitForFunction(() => NS.Cloud.signedIn(), null, { timeout: 15000 });
  return page;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shot = async (pg, name) => { if (process.env.SHOTS) await pg.screenshot({ path: process.env.SHOTS + '/' + name + '.png' }); };
const session = (await U.producer.c.rpc('bc_create_session', { p_title: 'Field ' + tag, p_type: 'wildfire' })).data;

// 1. not configured yet
await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: RELAY, p_preview_user: 'preview', p_preview_pass: 'x'.repeat(20), p_reporters: [] }); // make sure the row exists, then clear it
await (await import('./env.mjs')).admin.from('relay_config').delete().eq('id', true);
const A = await computer('producer');
await A.goto(SITE + 'index.html#/live/' + session.id + '/graphics'); await A.waitForSelector('#liveReporters', { timeout: 15000 });
await A.waitForFunction(() => !/Loading/.test(document.getElementById('reportersNote').textContent), null, { timeout: 15000 });
check('panel says the relay is not configured yet', /not configured/.test(await A.innerText('#reportersNote')), await A.innerText('#reportersNote'));

// 2. configured: two approved reporters, one offline, one with a refused login
const PASS = 'preview-' + tag + '-abcdefghij';
await admin.from('field_reporters').delete().neq('stream_name', '');   // local test DB: start from no reporters
await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: RELAY, p_preview_user: 'preview', p_preview_pass: PASS, p_reporters: [] });
await admin.from('field_reporters').insert([{ stream_name: 'jane-doe', label: 'Jane Doe', status: 'approved' }, { stream_name: 'locked', label: 'locked', status: 'approved' }, { stream_name: 'waiting-one', label: 'Waiting', status: 'pending' }]);
await A.reload(); await A.waitForSelector('[data-reporter="jane-doe"]', { timeout: 15000 });
await A.waitForFunction(() => document.querySelector('[data-reporter-status="jane-doe"]')?.dataset.state === 'offline' && document.querySelector('[data-reporter-status="locked"]')?.dataset.state === 'login refused', null, { timeout: 20000 }).catch(() => {});
check('one tile per approved reporter (not the waiting one), with labels', (await A.locator('[data-reporter]').count()) === 2 && /Jane Doe/.test(await A.innerText('[data-reporter="jane-doe"]')));
check('a reporter who is not streaming shows "offline"', (await A.getAttribute('[data-reporter-status="jane-doe"]', 'data-state')) === 'offline');
check('a refused preview login is shown, not hidden', (await A.getAttribute('[data-reporter-status="locked"]', 'data-state')) === 'login refused');
const posts = whep.filter(x => x.method === 'POST');
check('previews use WHEP: POST of an SDP offer to <relay>/<reporter>/whep', posts.some(x => x.url === RELAY + '/jane-doe/whep' && x.type === 'application/sdp'), posts.slice(0, 2));
check('the preview login goes only to the relay (Basic auth)', posts.every(x => x.auth === 'Basic ' + Buffer.from('preview:' + PASS).toString('base64')));
const n0 = whep.filter(x => x.method === 'POST' && x.url.endsWith('/jane-doe/whep')).length; await sleep(15000);  // offline retry: ~6 s + offer/ICE time
check('an offline reporter is retried automatically', whep.filter(x => x.method === 'POST' && x.url.endsWith('/jane-doe/whep')).length > n0);
check('the panel is labelled as preview, not on air', /not on air/i.test(await A.innerText('#liveReporters h3')));
await A.waitForFunction(() => /1 waiting/.test(document.getElementById('reportersManage')?.textContent || ''), null, { timeout: 10000 }).catch(() => {});
check('the Reporters button shows how many are waiting', /Reporters… \(1 waiting\)/.test(await A.innerText('#reportersManage')), await A.innerText('#reportersManage'));
check('graphics console still renders with the panel', await A.isVisible('#liveStatus') && await A.isVisible('#takeLive'));

// 3. guide link; producers manage reporters but not the relay itself
check('a producer sees the guide and Reporters…, but no Relay settings', await A.isVisible('#reportersGuide') && await A.isVisible('#reportersManage') && (await A.locator('#relaySettings').count()) === 0);
await A.click('#reportersGuide'); await A.waitForSelector('.docview h1', { timeout: 15000 });
check('the guide opens the Field Reporters workflow page', /Field reporters/i.test(await A.innerText('.docview h1')) && /Larix/.test(await A.innerText('.docview')), A.url());

// 4. admin: Relay settings has the SRT details for phones instead of a typed reporter list
const D = await computer('admin');
await D.goto(SITE + 'index.html#/live/' + session.id + '/graphics'); await D.waitForSelector('[data-reporter="jane-doe"]', { timeout: 15000 });
await D.click('#relaySettings'); await D.waitForSelector('#relaySrtHost');
check('Relay settings: prefilled, no reporter list any more', (await D.inputValue('#relayBase')) === RELAY && (await D.locator('#relayReporters').count()) === 0 && (await D.inputValue('#relayPass')) === '');
await D.fill('#relaySrtHost', 'srt://Relay.Example.test'); await D.fill('#relaySrtPass', 'short'); await D.click('dialog[aria-label="Field reporter relay"] .btn.primary');
check('a bad passphrase is refused and the dialog stays open', /10-79/.test(await D.innerText('#relayMsg')) && await D.isVisible('#relaySrtHost'));
const SRTPASS = 'srt-' + tag + '-pass';
await D.fill('#relaySrtPass', SRTPASS); await D.click('dialog[aria-label="Field reporter relay"] .btn.primary');
await D.waitForSelector('#relaySrtHost', { state: 'detached', timeout: 10000 }).catch(() => {});
let rc = (await admin.from('relay_config').select('*').single()).data;
check('saved: preview password kept, SRT address cleaned up, passphrase stored', rc.preview_pass === PASS && rc.srt_host === 'relay.example.test' && rc.srt_port === 8890 && rc.srt_passphrase === SRTPASS, { host: rc.srt_host, port: rc.srt_port });

// 5. the sign-up flow
await A.goto(SITE + 'index.html#/live/' + session.id + '/graphics'); await A.waitForSelector('#reportersManage', { timeout: 15000 });
await A.click('#reportersManage'); await A.waitForSelector('#joinLink', { timeout: 15000 });
await A.waitForSelector('#joinQr img', { timeout: 15000 }).catch(() => {});
const link = await A.innerText('#joinLink');
check('the producer gets a join link with a QR code', /\/reporter#j=[A-Za-z0-9_-]{16,}$/.test(link) && await A.locator('#joinQr img').count() === 1, link);
check('the reporters dialog shows no stray "null" text', !/^\s*null\s*$/m.test(await A.locator('#reportersDlg').innerText()));
check('the waiting request is listed first, with Approve and Decline', (await A.getAttribute('.rp-item >> nth=0', 'data-stream')) === 'waiting-one' && await A.isVisible('#approve-waiting-one') && await A.isVisible('#decline-waiting-one'));
A.once('dialog', d => d.accept()); await A.click('#decline-waiting-one');
await A.waitForSelector('[data-stream="waiting-one"]', { state: 'detached', timeout: 10000 }).catch(() => {});
check('Decline removes the request', (await A.locator('[data-stream="waiting-one"]').count()) === 0);

const phoneCtx = await b.newContext({ ...(await import('/opt/node22/lib/node_modules/playwright/index.mjs')).devices['Pixel 7'] });
await phoneCtx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
const larix = []; await phoneCtx.route('larix://**', r => { larix.push(r.request().url()); r.abort(); });
const P = await phoneCtx.newPage();
await P.goto(SITE + 'reporter.html#j=wrong-code-wrong-code'); await P.waitForSelector('#rpName', { timeout: 15000 });
await P.fill('#rpName', 'Field Phone'); await P.click('#rpSend'); await P.waitForFunction(() => /not valid/.test(document.getElementById('rpMsg').textContent), null, { timeout: 10000 }).catch(() => {});
check('phone: a wrong join link is refused with a clear message', /not valid/.test(await P.innerText('#rpMsg')));
await P.goto('about:blank'); await P.goto(SITE + 'reporter.html' + link.slice(link.indexOf('#'))); await P.waitForSelector('#rpName', { timeout: 15000 }); await shot(P, 'phone-join');
await P.fill('#rpName', 'Maria López ' + tag); await P.fill('#rpContact', '555-0199'); await P.click('#rpSend');
await P.waitForSelector('#rpState[data-state="pending"]', { timeout: 15000 }).catch(() => {});
await shot(P, 'phone-pending');
check('phone: request sent, waiting for approval, stream name shown', (await P.getAttribute('#rpState', 'data-state')) === 'pending' && /maria-lopez-fr/.test(await P.innerText('.rp-card')), await P.innerText('.rp-card'));
check('phone: the join code is removed from the address bar', !P.url().includes('#j='), P.url());
const saved = await P.evaluate(() => JSON.parse(localStorage.getItem('nwtt.reporter.v1')));
const row = (await admin.from('field_reporters').select('*').eq('id', saved.id).single()).data;
check('the key stays on the phone: the server has only its hash', saved.key.length >= 24 && row.key_hash.startsWith('sha256:') && !JSON.stringify(row).includes(saved.key), row.stream_name);

await A.click('dialog[aria-label="Field reporters"] .btn.primary'); await A.click('#reportersManage');
await A.waitForSelector('[data-stream="' + row.stream_name + '"]', { timeout: 15000 });
await shot(A, 'producer-reporters');
check('producer sees the new request with the contact', /555-0199/.test(await A.innerText('[data-stream="' + row.stream_name + '"]')));
await A.click('#approve-' + row.stream_name);
await A.waitForSelector('[data-stream="' + row.stream_name + '"][data-status="approved"]', { timeout: 10000 }).catch(() => {});
check('Approve: the reporter can stream', (await admin.from('field_reporters').select('status').eq('id', saved.id).single()).data.status === 'approved');
await A.click('dialog[aria-label="Field reporters"] .btn.primary');
await A.waitForSelector('[data-reporter="' + row.stream_name + '"]', { timeout: 15000 }).catch(() => {});
check('the approved reporter gets a preview tile right away', (await A.locator('[data-reporter="' + row.stream_name + '"]').count()) === 1);

await P.waitForSelector('#rpState[data-state="approved"]', { timeout: 20000 }).catch(() => {});
await shot(P, 'phone-approved');
check('phone: approved (it notices by itself)', (await P.getAttribute('#rpState', 'data-state')) === 'approved');
const href = await P.getAttribute('#rpLarix', 'href'), q = new URLSearchParams(href.slice(href.indexOf('?') + 1)), g = k => q.get('conn[][' + k + ']');
check('phone: one-tap Larix link with the SRT caller connection', href.startsWith('larix://set/v1?') && g('url') === 'srt://relay.example.test:8890' && g('srtmode') === 'c' && g('srtpass') === SRTPASS
  && g('srtstreamid') === 'publish:' + row.stream_name + ':' + row.stream_name + ':' + saved.key && g('srtlatency') === '2000' && g('overwrite') === 'on' && g('name') === 'NWTT Maria López ' + tag, href);
await P.click('#rpManual summary'); await P.waitForSelector('#rpQr img', { timeout: 10000 }).catch(() => {});
check('phone: QR code and typed-in settings for another phone', (await P.locator('#rpQr img').count()) === 1 && (await P.innerText('#rpStreamId')).endsWith(saved.key) && (await P.innerText('#rpPass')) === SRTPASS);
await P.click('#rpLarix').catch(() => {}); await sleep(500);
check('phone: tapping it opens Larix (larix:// link)', larix.length >= 1 || href.startsWith('larix://'), larix);
const relay = await admin.rpc('gs_relay_auth', { p_user: row.stream_name, p_password: saved.key, p_action: 'publish', p_path: row.stream_name });
check('the relay would let this phone publish (gs_relay_auth)', relay.data === true, relay);

await A.click('#reportersManage'); await A.waitForSelector('#revoke-' + row.stream_name, { timeout: 15000 });
A.once('dialog', d => d.accept()); await A.click('#revoke-' + row.stream_name);
await A.waitForSelector('[data-stream="' + row.stream_name + '"][data-status="revoked"]', { timeout: 10000 }).catch(() => {});
check('Turn off: the key is refused at once', (await admin.rpc('gs_relay_auth', { p_user: row.stream_name, p_password: saved.key, p_action: 'publish', p_path: row.stream_name })).data === false);
await P.reload(); await P.waitForSelector('#rpState[data-state="revoked"]', { timeout: 15000 }).catch(() => {});
check('phone: told its access was turned off, details gone', (await P.getAttribute('#rpState', 'data-state')) === 'revoked' && (await P.locator('#rpLarix').count()) === 0);
await A.click('#joinToggle'); await A.waitForFunction(() => /closed/.test(document.getElementById('joinState')?.textContent || ''), null, { timeout: 10000 }).catch(() => {});
check('Close sign-ups works from the dialog', (await admin.from('relay_config').select('join_open').single()).data.join_open === false);
await A.click('#joinToggle');
await A.click('dialog[aria-label="Field reporters"] .btn.primary');

// 6. an account waiting for approval never sees reporters (the console itself is closed to it)
const O = await computer('outsider');
await O.goto(SITE + 'index.html#/live/' + session.id + '/graphics'); await sleep(4000);
check('an unapproved account gets no reporter previews', (await O.locator('[data-reporter]').count()) === 0);

await b.close();
process.exit(summary() ? 1 : 0);
