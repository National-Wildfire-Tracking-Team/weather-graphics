/* Live Map Studio Build / Live modes: the simple Live layout (scenes, views, quick layers, playback, TAKE LIVE), and that
   switching modes or picking a scene never changes what is on air. Needs: local stack, static server on :8765.
   Run: node livemodes.e2e.mjs   (SHOTS=<dir> also saves screenshots) */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/', SHOTS = process.env.SHOTS, tag = 'lmm' + Date.now().toString(36);
const U = await users(tag);
const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 950 } });
await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
const until = (fn, arg, ms) => p.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const shot = n => SHOTS ? p.screenshot({ path: SHOTS + '/' + n + '.png' }) : null;
const vis = s => p.locator(s).first().isVisible();
await p.goto(SITE + 'index.html#/live'); await until(() => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await p.evaluate(([e, pw]) => NS.Cloud.signIn(e, pw), [U.producer.email, PASSWORD]); await p.evaluate(() => NS.App.render());
await p.waitForSelector('#createSession'); await p.fill('#newSessionTitle', 'Modes ' + tag); await p.click('#createSession');
check('the Studio opens', await until(() => NS.LiveMap.debug && NS.LiveMap.debug.sync.previewVersion >= 1 && document.querySelector('#lmsPreview canvas')));
check('a session with nothing on air opens in Build, with its controls and no scene list', await vis('#lmsLeft') && await vis('#lmsRight') && !(await vis('#lmsScenes')));
await p.waitForTimeout(3000); await shot('build');
await p.click('#lmsTakeLive'); await until(() => NS.LiveMap.debug.sync.liveVersion === 1);

const before = await p.evaluate(() => JSON.stringify(NS.LiveMap.debug.sync.preview));
await p.click('[data-mode="live"]');
check('Live shows scenes, views, quick layers, playback and TAKE LIVE; the setup panels are gone', await vis('#lmsSceneList') && await vis('[data-view="plains"]') && await vis('[data-quick="radar"]') && await vis('[data-act="radar.playToggle"]') && await vis('#lmsTakeLive') && await vis('#lmsOnAir') && !(await vis('#lmsLeft')) && !(await vis('#lmsRight')));
await p.waitForTimeout(1500);   // the map has resized by now: a resize must not count as a camera move
check('switching to Live changes neither the preview nor what is on air', await p.evaluate(x => JSON.stringify(NS.LiveMap.debug.sync.preview) === x && NS.LiveMap.debug.sync.liveVersion === 1, before));

const fits = async () => p.evaluate(() => { const r = document.querySelector('#lmsPreview').getBoundingClientRect(), s = document.querySelector('.lms-stage').getBoundingClientRect(), t = document.querySelector('#lmsTransport').getBoundingClientRect(); return { ratio: r.width / r.height, ok: Math.abs(r.width / r.height - 16 / 9) < 0.02 && r.right <= s.right + 1 && r.bottom <= t.top + 1 && t.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth, w: Math.round(r.width) }; });
for (const [w, h] of [[1600, 950], [1366, 768], [1920, 1080], [1024, 768]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(400); const f = await fits(); check(`Live fits ${w}×${h} with a 16:9 map`, f.ok, f); await shot('live-' + w); }
await p.setViewportSize({ width: 1600, height: 950 }); await p.waitForTimeout(1000);
check('resizing the window does not move the preview camera', await p.evaluate(x => JSON.stringify(NS.LiveMap.debug.sync.preview) === x, before));

await p.click('[data-scene="starter:reports"]');
check('a scene loads into the preview', await until(() => { const l = NS.LiveMap.debug.sync.preview.layers; return l.lsr.on && !l.radar.on && !l.warnTor.on; }));
check('… and does not go on air', await p.evaluate(() => { const s = NS.LiveMap.debug.sync; return s.liveVersion === 1 && s.live.layers.radar.on && !s.live.layers.lsr.on; }));
check('the scene is highlighted', await p.getAttribute('[data-scene="starter:reports"]', 'aria-current') === 'true');
await p.click('#lmsTakeLive');
check('TAKE LIVE airs it and marks it ON AIR', await until(() => NS.LiveMap.debug.sync.live.layers.lsr.on && /ON AIR/.test(document.querySelector('[data-scene="starter:reports"]').textContent)));
await p.click('#lmsNextScene');
check('Next moves the preview to the next scene; ON AIR stays put', await until(() => NS.LiveMap.debug.sync.preview.radar.source === 'future' && document.querySelector('[data-scene="starter:future"]').getAttribute('aria-current') && /ON AIR/.test(document.querySelector('[data-scene="starter:reports"]').textContent)));
await p.click('#lmsPrevScene'); check('Previous goes back', await until(() => NS.LiveMap.debug.sync.preview.layers.lsr.on));

await p.click('[data-quick="warnTor"]');
check('the Warnings quick layer turns on all three warning types', await until(() => ['warnTor', 'warnSvr', 'warnFfw'].every(k => NS.LiveMap.debug.sync.preview.layers[k].on)));
check('a changed scene says so', await until(() => /changed/.test(document.querySelector('[data-scene="starter:reports"]').textContent)));
await p.click('[data-view="plains"]'); check('a view chip moves the preview', await until(() => NS.LiveMap.debug.sync.preview.region === 'Great Plains'));
await p.selectOption('#lmsMoreViews', 'florida'); check('More views works', await until(() => NS.LiveMap.debug.sync.preview.region === 'Florida'));

await p.waitForTimeout(3500);
await p.click('#lmsSaveScene'); await p.locator('dialog input').fill('Scene ' + tag); await p.locator('dialog .btn.primary').click();
check('Save view adds a team scene, listed first', await until(t => { const e = document.querySelector('#lmsSceneList .lms-scene'); return [...document.querySelectorAll('.lms-scene')].some(x => x.textContent.includes(t)) && !e.dataset.scene.startsWith('starter:'); }, 'Scene ' + tag));
check('a scene thumbnail is captured from the preview', await until(t => { const e = [...document.querySelectorAll('.lms-scene')].find(x => x.textContent.includes(t)); return e && /data:image/.test(e.querySelector('.th').style.backgroundImage); }, 'Scene ' + tag));
await p.locator('[data-scene="starter:fires"]').dragTo(p.locator('[data-scene="starter:radar"]'));
check('dragging reorders scenes', await until(() => { const l = [...document.querySelectorAll('.lms-scene')].map(x => x.dataset.scene); return l.indexOf('starter:fires') < l.indexOf('starter:radar'); }));

check('colours appear only while drawing', await p.locator('.lms-swatch').count() === 0);
await p.click('button[data-tool="arrow"]'); check('… and show with a tool picked', await p.locator('.lms-swatch').count() === 8); await p.click('button[data-tool="select"]');
await p.click('#lmsMore > summary'); await p.waitForTimeout(2500); check('More stays open across status refreshes', await vis('#lmsEnd')); await p.mouse.click(800, 500); check('… and closes on a click elsewhere', await until(() => !document.querySelector('#lmsMore').open));
await p.click('[data-scene="starter:radar"]'); await until(() => NS.LiveMap.debug.pv.frameShown, null, 20000); await p.waitForTimeout(7000); await shot('live-radar');
await p.click('#lmsPanels'); await p.waitForTimeout(500); const wide = await fits(); check('the panel button gives the map the full width', wide.ok && !(await vis('#lmsScenes')), wide); await p.click('#lmsPanels');
await p.click('[data-mode="build"]'); check('Build brings every control back, with TAKE LIVE', await vis('#lmsLeft') && await vis('#lmsOutputBox') && await vis('#lmsRight #lmsTakeLive'));
check('no script errors', !errs.length, errs.slice(0, 3));
await b.close(); process.exit(summary() ? 1 : 0);
