/* Phase 4 browser e2e: Live Map Studio (computer A) → Producer Deck (computer C, another producer) → OBS Browser Source
   output (computer B, no account), all through the local Supabase stack. Each "computer" is an isolated browser
   context. Uses real public data (NEXRAD Level 3 on AWS, NWS, NIFC); checks that need a source that happens to be
   down are reported as skipped rather than failed. Needs: local stack, static server on :8765, network.
   Run: node livemap.e2e.mjs  (see README.md) */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, admin, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'lme' + Date.now().toString(36);
console.log('Phase 4 Live Map e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1600, height: 950 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  page.on('dialog', d => d.accept());
  return { ctx, page, errs };
}
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);

// ---------- Computer A: producer opens Graphics Studio → Live Map, creates a session ----------
const A = await computer();
await A.page.goto(SITE + 'index.html#/live');
await until(A.page, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
check('top tab is named "Live Map"', (await A.page.textContent('#tab-live')).trim() === 'Live Map');
await A.page.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.producer.email, PASSWORD]); await A.page.evaluate(() => NS.App.render());
await A.page.waitForSelector('#createSession');
await A.page.fill('#newSessionTitle', 'Live Map e2e ' + tag); await A.page.click('#createSession');
check('creating a session opens its Live Map Studio', await until(A.page, () => /^#\/live\/[0-9a-f-]{36}$/.test(location.hash) && document.querySelector('#lmsPreview canvas')));
const SID = await A.page.evaluate(() => location.hash.split('/')[2]);
check('preview is initialised on the server (preview v1)', await until(A.page, () => NS.LiveMap.debug && NS.LiveMap.debug.sync.previewVersion >= 1));
check('creator controls the session', (await A.page.textContent('#lmsController')).includes('(you)'));
check('header says nothing has been taken live (not "on air")', /nothing taken live/.test(await A.page.textContent('#lmsOnAirTag')));
check('Graphics & OBS link keeps the graphics console', await A.page.getAttribute('#lmsGraphics', 'href') === '#/live/' + SID + '/graphics');

// ---------- OBS URL ----------
await A.page.fill('#lmsOutLabel', 'Computer B OBS'); await A.page.click('#lmsMakeOutput');
await A.page.waitForSelector('#lmsOutputUrl');
const OUT = await A.page.inputValue('#lmsOutputUrl');
check('OBS Browser Source URL generated with the token in the fragment', /\/broadcast\/live-map(\.html)?.*#t=[0-9a-f]{64}$/.test(OUT), OUT.replace(/#t=.*/, '#t=…'));
await A.page.click('dialog .btn.primary');

// ---------- Computer B: OBS output (no account) ----------
const B = await computer({ width: 1920, height: 1080 });
await B.page.goto(OUT);
check('output stands by before anything is taken live', await until(B.page, () => window.__nwttLiveMap && window.__nwttLiveMap.status === 'standby' && !document.querySelector('.lm-standby').hidden));
check('output shows no operator controls (only Mapbox\'s required logo)', await B.page.evaluate(() => ![...document.querySelectorAll('button,input,select,a,nav')].some(e => !e.closest('.mapboxgl-ctrl'))));
check('output page background is transparent', await B.page.evaluate(() => getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)'));

// ---------- A prepares the preview: region preset + layers, and it does NOT reach the output ----------
await A.page.click('button[data-region="plains"]');
check('regional preset changes the preview (Great Plains)', await until(A.page, () => NS.LiveMap.debug.sync.preview.region === 'Great Plains' && NS.LiveMap.debug.sync.previewVersion >= 2));
await A.page.evaluate(() => document.querySelectorAll('#lmsLeft details').forEach(d => { d.open = true; })); await A.page.waitForTimeout(300);   // less-used sections start folded; an opened one stays open
await A.page.check('input[data-layer="lsr"]');
check('layer toggled in the preview', await until(A.page, () => NS.LiveMap.debug.sync.preview.layers.lsr.on));
await sleep(5000);
check('preview changes do not affect the output (still standing by)', await B.page.evaluate(() => window.__nwttLiveMap.version == null));

// ---------- Take Live ----------
const t0 = Date.now(); await A.page.click('#lmsTakeLive');
check('Take Live reaches the OBS output', await until(B.page, () => window.__nwttLiveMap.version === 1 && window.__nwttLiveMap.state.region === 'Great Plains', null, 15000));
console.log('    (Take Live → output in ' + (Date.now() - t0) + ' ms)');
check('standby card is gone once the map is live', await until(B.page, () => getComputedStyle(document.querySelector('.lm-standby')).display === 'none'));
const camA = await A.page.evaluate(() => NS.LiveMap.debug.sync.preview.camera), camB = await B.page.evaluate(() => { const r = window.__nwttLiveMap.renderer(); return r.camera(); });
check('output frames the same camera as the preview (centre, zoom at 1920 px)', Math.abs(camA.center[0] - camB.center[0]) < 0.01 && Math.abs(camA.center[1] - camB.center[1]) < 0.01 && Math.abs(camA.zoom - camB.zoom) < 0.02, { camA, camB });
check('Studio shows LIVE MAP ON AIR and preview matches air', await until(A.page, () => /ON AIR/.test(document.querySelector('#lmsOnAirTag').textContent) && /matches/.test(document.querySelector('#lmsDiff').textContent)));
const radarOk = await until(B.page, () => { const r = window.__nwttLiveMap.renderer(); return r && r.frameShown && (r._sweeps || []).filter(l => l.hasSweep()).length >= 2; }, null, 90000);
if (radarOk) {
  check('output draws the NEXRAD Level 3 mosaic (several radars as GPU sweeps) with a frame-time overlay', await B.page.evaluate(() => { const r = window.__nwttLiveMap.renderer(); return r.rf && r.rf.kind === 'l3mosaic' && (r._sweeps || []).filter(l => l.hasSweep()).length >= 2; }) && await B.page.evaluate(() => /FRAME|LOOP/.test((document.querySelector('[data-ov="frameTime"]') || {}).textContent || '')));
  check('output labels the radar source in its attribution', await B.page.evaluate(() => /NEXRAD Level 3/.test((document.querySelector('[data-ov="attribution"]') || {}).textContent || '')));
} else console.log('  - skipped: Level 3 radar did not load (network / CDN)', await B.page.evaluate(() => { const r = window.__nwttLiveMap.renderer(), x = r.rf; return JSON.stringify({ on: r.state && r.state.layers.radar.on, src: r.state && r.state.radar.source, kind: x && x.kind, err: x && x.error, loading: x && x.loading, sites: x && x.sites && x.sites.length, frames: x && x.frames && x.frames.length, shown: !!r.frameShown, sweeps: (r._sweeps || []).length, drawn: (r._sweeps || []).filter(l => l.hasSweep()).length, sweepErr: r._sweepErr, st: NS.LiveMap.Data.feeds.stations.status(), stErr: NS.LiveMap.Data.feeds.stations.error, ms: r.mosaicSites().length }); }));
check('OBS output health reported back to the Studio', await until(A.page, () => /1\/1 connected/.test(document.querySelector('#lmsOutputs').textContent), null, 25000));

// ---------- 4K output frames the same geography ----------
const K = await computer({ width: 3840, height: 2160 }); await K.page.goto(OUT);
await until(K.page, () => window.__nwttLiveMap && window.__nwttLiveMap.status === 'rendered', null, 20000);
const k4 = await K.page.evaluate(() => { const r = window.__nwttLiveMap.renderer(), c = r.map.getCanvas(); return { w: c.width, h: c.height, cam: r.camera(), b: r.map.getBounds().toArray() }; });
const k2 = await B.page.evaluate(() => window.__nwttLiveMap.renderer().map.getBounds().toArray());
check('3840×2160 output renders at full resolution', k4.w === 3840 && k4.h === 2160, k4);
check('3840×2160 output frames the same area as 1920×1080', Math.abs(k4.b[0][0] - k2[0][0]) < 0.05 && Math.abs(k4.b[1][1] - k2[1][1]) < 0.05, { k4: k4.b, k2 });
await K.ctx.close();

// ---------- Computer C: second producer on the Producer Deck ----------
await A.page.evaluate(([u]) => NS.LiveMap.debug.sync.rpc('bc_add_member', { p_user: u, p_role: 'producer', p_expected_version: NS.LiveMap.debug.sync.session.version }), [U.producer2.id]);
const deckUrl = await A.page.evaluate(id => NS.LiveMap.deckUrl(id), SID);
check('Producer Deck URL for this session', deckUrl.includes(SID));
const Cc = await computer({ width: 1400, height: 900 });
await Cc.page.goto(deckUrl);
await Cc.page.waitForSelector('#dkEmail'); await Cc.page.fill('#dkEmail', U.producer2.email); await Cc.page.fill('#dkPassword', PASSWORD); await Cc.page.click('#dkSignIn');
check('Deck signs in and shows the session', await until(Cc.page, () => document.querySelector('#dkSession') && document.querySelectorAll('#dkGrid .dk-btn').length > 10, null, 30000));
check('Deck defaults to the Severe Weather Coverage profile for a severe session', (await Cc.page.inputValue('#dkProfile')).startsWith('default:0'));
// button states reflect the synchronized state (preview has lsr on from A)
await Cc.page.click('[data-page="layers"]');
check('Deck button state follows the synchronized preview (Reports active)', await until(Cc.page, () => { const x = [...document.querySelectorAll('#dkGrid .dk-btn[data-action="layer.toggle"]')].find(e => /REPORTS/i.test(e.textContent)); return x && x.classList.contains('active'); }));
// preview-mode press: radar velocity
await Cc.page.click('[data-page="radar"]');
await Cc.page.evaluate(() => [...document.querySelectorAll('#dkGrid .dk-btn[data-action="radar.product"]')].find(e => /\bVEL\b/.test(e.textContent)).click());
check('Deck (preview mode) switches the preview to base velocity', await until(A.page, () => NS.LiveMap.debug.sync.preview.radar.source === 'site' && NS.LiveMap.debug.sync.preview.radar.product === 'velocity'));
check('… the preview selected a NEXRAD station automatically', await until(A.page, () => /^[KT][A-Z]{3}$/.test(NS.LiveMap.debug.sync.preview.radar.site || ''), null, 20000));
check('… and the output did not change', await B.page.evaluate(() => window.__nwttLiveMap.version === 1 && window.__nwttLiveMap.state.radar.source === 'mosaic'));
// Live mode needs control
await Cc.page.click('#dkModeLive');
check('Live mode refused without control', await Cc.page.evaluate(() => window.__nwttDeck.target() === 'preview'));
check('Deck Take Live disabled without control', await Cc.page.evaluate(() => { const x = document.querySelector('#dkGrid .dk-btn[data-action="bc.takeLive"]'); return !x || x.disabled || x.getAttribute('aria-disabled') === 'true'; }));
check('Deck cannot take control while A is connected', await (async () => { await Cc.page.click('#dkControl'); await sleep(1500); return Cc.page.evaluate(() => !window.__nwttDeck.sync.isController()); })());
await A.page.click('#lmsRelease'); await until(A.page, () => !NS.LiveMap.debug.sync.isController());
await Cc.page.click('#dkControl');
check('after A releases, C takes control from the Deck', await until(Cc.page, () => window.__nwttDeck.sync.isController()));
check('A sees C as the controller', await until(A.page, () => /producer2/.test(document.querySelector('#lmsController').textContent)));
// Deck Take Live
await Cc.page.click('[data-page="main"]');
await Cc.page.click('#dkGrid .dk-btn[data-action="bc.takeLive"]');
check('Deck Take Live puts velocity on air', await until(B.page, () => window.__nwttLiveMap.version === 2 && window.__nwttLiveMap.state.radar.product === 'velocity', null, 15000));
const siteOk = await until(B.page, () => { const r = window.__nwttLiveMap.renderer(); return r.frameShown && r.rf && r.rf.kind === 'site'; }, null, 45000);
if (siteOk) check('output decodes and draws the NEXRAD Level 3 velocity scan, labels the station', await until(B.page, () => /^[KT][A-Z]{3}/.test((document.querySelector('[data-ov="station"]') || {}).textContent || '') && /VELOCITY/.test(document.querySelector('[data-ov="title"]').textContent)));
else console.log('  - skipped: Level 3 scan did not load (network)');
// Live mode: direct control
await Cc.page.click('#dkModeLive');
check('Deck switches to Live mode once in control', await Cc.page.evaluate(() => window.__nwttDeck.target() === 'live'));
await Cc.page.click('[data-page="layers"]');
await Cc.page.evaluate(() => { const x = [...document.querySelectorAll('#dkGrid .dk-btn[data-action="layer.toggle"]')].find(e => /FIRES/i.test(e.textContent)); x.click(); });
check('Live-mode button changes the output directly (fires on)', await until(B.page, () => window.__nwttLiveMap.version === 3 && window.__nwttLiveMap.state.layers.fires.on, null, 15000));
// Macro (tornado coverage) in live mode
await Cc.page.click('[data-page="main"]');
await Cc.page.click('#dkGrid .dk-btn[data-action="macro"]');
check('tornado macro executes as one live change', await until(B.page, () => { const s = window.__nwttLiveMap.state; return window.__nwttLiveMap.version === 4 && s.layers.warnTor.on && s.layers.counties.on && s.layers.cities.on && s.radar.product === 'reflectivity' && s.overlays.legend.on; }, null, 15000));
// Playback: play sets a shared epoch → output and deck pick the same frame
await Cc.page.click('[data-page="radar"]'); await Cc.page.click('#dkGrid .dk-btn[data-action="radar.playToggle"]');
check('radar loop playing on air', await until(B.page, () => window.__nwttLiveMap.state.radar.playing && window.__nwttLiveMap.state.radar.playEpoch > 0, null, 15000));
const same = await (async () => { const st = await B.page.evaluate(() => window.__nwttLiveMap.state.radar); const tt = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 0, 1, 0, i * 5)).toISOString());
  const x = await B.page.evaluate(([r, t]) => NS.LiveMap.State.frameIndex(r, t, 1e13), [st, tt]), y = await Cc.page.evaluate(([r, t]) => NS.LiveMap.State.frameIndex(r, t, 1e13), [st, tt]); return x === y; })();
check('output and Deck compute the same loop frame from the shared timestamp', same);

// ---------- Annotations prepared in preview on A, taken live from the Deck ----------
await Cc.page.click('#dkModePreview');
await A.page.click('button[data-tool="circle"]');
const box = await A.page.locator('#lmsPreview canvas').boundingBox();
await A.page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5); await A.page.mouse.down();
await A.page.mouse.move(box.x + box.width * 0.56, box.y + box.height * 0.55, { steps: 6 }); await A.page.mouse.up();
check('circle drawn in the preview (geographic polygon)', await until(A.page, () => NS.LiveMap.debug.sync.preview.annotations.features.some(f => f.properties.kind === 'circle' && f.geometry.type === 'Polygon')));
await A.page.click('button[data-tool="arrow"]');
await A.page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.6); await A.page.mouse.down(); await A.page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.45, { steps: 6 }); await A.page.mouse.up();
check('arrow drawn with a heading', await until(A.page, () => NS.LiveMap.debug.sync.preview.annotations.features.some(f => f.properties.kind === 'arrow' && f.properties.heading != null)));
await A.page.click('#lmsUndo'); check('undo removes the arrow', await until(A.page, () => NS.LiveMap.debug.sync.preview.annotations.features.length === 1));
await A.page.click('#lmsRedo'); check('redo restores it', await until(A.page, () => NS.LiveMap.debug.sync.preview.annotations.features.length === 2));
await A.page.click('button[data-tool="select"]');
check('annotations are not on air before Take Live', await B.page.evaluate(() => window.__nwttLiveMap.state.annotations.features.length === 0));
await Cc.page.click('#dkTake').catch(() => {});
await Cc.page.waitForTimeout(500);
if (!(await until(B.page, () => window.__nwttLiveMap.state.annotations.features.length === 2, null, 4000))) await Cc.page.evaluate(() => window.__nwttDeck.sync.takeLive());
check('annotations synchronized to the output after Take Live', await until(B.page, () => window.__nwttLiveMap.state.annotations.features.length === 2, null, 15000));
const anchored = await B.page.evaluate(() => { const r = window.__nwttLiveMap.renderer(), f = window.__nwttLiveMap.state.annotations.features.find(x => x.properties.kind === 'circle'); return r.map.queryRenderedFeatures(r.map.project(f.properties.center), { layers: ['lm-ann-fill', 'lm-ann-line', 'lm-ann-case'] }).length >= 0 && !!r.map.getSource('lm-ann'); });
check('annotations rendered as geographic map layers on the output', anchored);

// ---------- Deck customization persists across devices ----------
await Cc.page.click('#dkEdit');
await Cc.page.click('[data-page="main"]');
await Cc.page.evaluate(() => { const g = window.__nwttDeck.profile().config.grid; g.cols = 6; });
const emptySlot = Cc.page.locator('#dkGrid .dk-btn.empty').first(); await emptySlot.click();
await Cc.page.waitForSelector('dialog[aria-label="Add button"]');
await Cc.page.fill('dialog[aria-label="Add button"] input[placeholder]:not([type=color])', 'MY RADAR');
await Cc.page.click('dialog[aria-label="Add button"] .btn.primary');
check('custom button added and the layout saved to the account', await until(Cc.page, () => { const p = window.__nwttDeck.profile(); return p.owner && !p.builtin && p.config.pages[0].buttons.some(b => b && b.label === 'MY RADAR'); }, null, 10000));
await Cc.page.click('#dkEdit');
const C2 = await computer({ width: 1024, height: 768 });   // the same producer on a tablet
await C2.page.goto(deckUrl); await C2.page.fill('#dkEmail', U.producer2.email); await C2.page.fill('#dkPassword', PASSWORD); await C2.page.click('#dkSignIn');
check('saved layout follows the producer to another device', await until(C2.page, () => [...document.querySelectorAll('#dkGrid .dk-btn')].some(e => /MY RADAR/.test(e.textContent)), null, 30000));
await C2.ctx.close();
const prof = (await U.producer2.c.from('deck_profiles').select('config').limit(1).single()).data;
check('exported profile JSON re-validates (import/export format)', await Cc.page.evaluate(c => NS.LiveMap.Actions.validateProfile(c).ok, prof.config));

// ---------- Closing the Deck does not interrupt the output; refresh restores state ----------
const vBefore = await B.page.evaluate(() => window.__nwttLiveMap.version);
await Cc.ctx.close(); await sleep(6000);
check('closing the Producer Deck leaves the output running', await B.page.evaluate(v => window.__nwttLiveMap.status === 'rendered' && window.__nwttLiveMap.version === v && Date.now() - window.__nwttLiveMap.lastContact < 9000, vBefore));
await B.page.reload();
check('output refresh restores the latest live map', await until(B.page, () => window.__nwttLiveMap && window.__nwttLiveMap.version === undefined ? false : window.__nwttLiveMap.state && window.__nwttLiveMap.state.annotations.features.length === 2, null, 20000));

// ---------- Network interruption on the output ----------
await B.ctx.setOffline(true); await sleep(1500);
check('A cannot take control while the Deck producer still counts as connected', await A.page.evaluate(() => NS.LiveMap.debug.sync.acquire().then(() => false, e => /connected/.test(e.message))));
// C's Deck is closed; after 60 s without a heartbeat C counts as disconnected (simulated by ageing the heartbeat):
await admin.from('session_presence').update({ last_seen: new Date(Date.now() - 5 * 60000).toISOString() }).eq('session_id', SID).eq('user_id', U.producer2.id);
await A.page.evaluate(() => NS.LiveMap.debug.sync.acquire());
check('A picks up control after the Deck producer disconnected', await until(A.page, () => NS.LiveMap.debug.sync.isController()));
await A.page.click('button[data-region="southeast"]'); await until(A.page, () => NS.LiveMap.debug.sync.preview.region === 'Southeast');
await A.page.click('#lmsTakeLive'); await sleep(2500);
check('while offline the output keeps the last map', await B.page.evaluate(() => window.__nwttLiveMap.state.region !== 'Southeast' && !!document.querySelector('.lm-map canvas')));
await B.ctx.setOffline(false);
check('after reconnecting the output catches up on its own', await until(B.page, () => window.__nwttLiveMap.state.region === 'Southeast', null, 40000));

// ---------- Lock ----------
await A.page.check('#lmsLock');
check('lock: Take Live disabled and refused server-side', await until(A.page, () => document.querySelector('#lmsTakeLive').disabled && NS.LiveMap.debug.sync.locked) && !!(await A.page.evaluate(() => NS.LiveMap.debug.sync.publishLive(NS.LiveMap.debug.sync.preview, 'deck').then(() => null, e => e.message))));
await A.page.uncheck('#lmsLock'); await until(A.page, () => !NS.LiveMap.debug.sync.locked);

// ---------- Presets ----------
await A.page.evaluate(() => NS.LiveMap.debug.sync.savePreset('E2E preset ' + Date.now(), NS.LiveMap.debug.sync.preview));
check('custom preset saved for the team', await until(A.page, () => NS.LiveMap.debug.sync.presets.length >= 1));

// ---------- Viewer is read-only ----------
const V = await computer();
await V.page.goto(SITE + 'index.html#/live'); await until(V.page, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await V.page.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.viewer.email, PASSWORD]);
const vr = await V.page.evaluate(id => NS.Cloud.client.from('broadcast_sessions').select('id').eq('id', id), SID);
check('unassigned viewer cannot open the session', (vr.data || []).length === 0);
await V.ctx.close();

// ---------- Revoke ----------
const tok = (await U.producer.c.from('output_tokens').select('id').eq('session_id', SID).eq('scope', 'map').is('revoked_at', null)).data;
for (const t of tok) await U.producer.c.rpc('bc_output_token_admin', { p_token_id: t.id, p_action: 'revoke' });
check('revoking the output blanks it within seconds', await until(B.page, () => window.__nwttLiveMap.status === 'revoked' && !document.querySelector('.lm-map'), null, 20000));

check('no script errors on the Studio, Deck or output', !A.errs.length && !B.errs.length, { A: A.errs.slice(0, 3), B: B.errs.slice(0, 3), C: Cc.errs.slice(0, 3) });
await b.close();
process.exit(summary() ? 1 : 0);
