/* OBS scene designer, Canva-style editing + newsroom tickers e2e: select / Shift-click / rubber band, 8-way resize,
   smart guides, group move + align, undo/redo, keyboard (nudge, delete, copy/paste, duplicate), right-click menu,
   inline text editing, floating toolbar, layer drag-and-drop, locking; tickers (crawl + flip) saved by the server, sent
   to the (simulated) OBS as NWTT element pages, and animating on that page.
   Needs: local Supabase stack with migration 20261208152556_obs_scene_ticker, static server on :8765 (see README.md).
   Run: node obscanvas.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, URL_, ANON, PASSWORD, check, summary } from './env.mjs';
import { obs, OBS_PW, fakeObs } from './fakeobs.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'ocv' + Date.now().toString(36);
console.log('OBS scene designer canvas e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 20000)) { if (await fn()) return true; await new Promise(r => setTimeout(r, 200)); } return false; };
async function computer(vp) {
  const ctx = await b.newContext({ viewport: vp || { width: 1600, height: 1000 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}

// ---------- session, OBS bridge, producer in the designer ----------
let r = await U.producer.c.rpc('bc_create_session', { p_title: 'Canvas ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;
r = await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: SID, p_label: 'Studio OBS', p_ttl_hours: 4, p_scope: 'obs' });
const O = await computer({ width: 460, height: 1000 });
await O.ctx.routeWebSocket(/^ws:\/\/127\.0\.0\.1:4455/, fakeObs);
await O.page.goto(SITE + 'broadcast/obs-bridge.html#t=' + r.data.token);
await until(O.page, () => window.__nwttObsBridge && window.__nwttObsBridge.server === 'connected');
await O.page.fill('#obsbPw', OBS_PW); await O.page.click('#obsbConnect');
check('bridge connected to the simulated OBS', await until(O.page, () => window.__nwttObsBridge.obs === 'connected' && !!window.__nwttObsBridge.state));

const P = await computer(), pg = P.page;
await pg.goto(SITE + 'index.html#/live');
await until(pg, () => window.NS && NS.Cloud && NS.Cloud.status !== 'loading');
await pg.evaluate(([e, p]) => NS.Cloud.signIn(e, p), [U.producer.email, PASSWORD]);
await pg.evaluate(sid => { location.hash = '#/live/' + sid + '/scenes'; NS.App.render(); }, SID);
check('designer ready to send', await until(pg, () => document.querySelector('#osdSend') && !document.querySelector('#osdSend').disabled, null, 30000));
const src = (kind, o) => Object.assign({ kind, label: '', x: 0, y: 0, w: 1920, h: 1080 }, o || {});
await pg.evaluate(l => NS.ObsScenes.debug.open(l), { id: 'tmp', builtin: true, name: 'Canvas set', data: { scenes: [
  { name: 'Desk', sources: [src('color', { label: 'Background', color: '#0C1119' }), src('text', { text: 'HELLO', x: 100, y: 100, w: 600, h: 120, size: 60, bold: false, font: 'Oswald', color: '#FFFFFF', align: 'left', valign: 'middle', bg: '', bgAlpha: 0.85, pad: 10, upper: true, italic: false, shadow: false }),
    src('lower', { title: 'Jane Doe', sub: 'Storm chaser', accent: '#F2453D', x: 100, y: 800, w: 1000, h: 150 }), src('camera', { cam: 1, x: 1392, y: 738, w: 480, h: 270 })] },
  { name: 'Empty', sources: [] }] } });
await until(pg, () => document.querySelectorAll('#osdFrame .osd-box').length === 4);

const D = () => pg.evaluate(() => JSON.parse(JSON.stringify(NS.ObsScenes.debug.cur().data.scenes[NS.ObsScenes.debug.scene()].sources)));
const picked = () => pg.evaluate(() => NS.ObsScenes.debug.picked());
const k = await pg.evaluate(() => document.querySelector('#osdFrame').clientWidth / 1920);
const fb = await pg.locator('#osdFrame').boundingBox();
const at = (x, y) => [fb.x + x * k, fb.y + y * k];   // frame units → page pixels
async function dragPx([x0, y0], [x1, y1], mods, during) {
  for (const m of mods || []) await pg.keyboard.down(m);
  await pg.mouse.move(x0, y0); await pg.mouse.down(); await pg.mouse.move(x1, y1, { steps: 10 });
  const seen = during ? await pg.evaluate(during) : null;
  await pg.mouse.up(); for (const m of mods || []) await pg.keyboard.up(m);
  return seen;
}
const shot = n => process.env.SHOTS ? pg.screenshot({ path: process.env.SHOTS + '/' + n + '.png' }) : null;
const blur = () => pg.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
const key = async k2 => { await blur(); await pg.keyboard.press(k2); };

// ---------- select + handles ----------
await pg.mouse.click(...at(400, 160));
check('click selects the text box', JSON.stringify(await picked()) === '[1]');
check('a text box has 8 resize handles, a camera 4 (keeps 16:9)', await pg.evaluate(() => document.querySelectorAll('.osd-box[data-src="1"] .osd-handle').length === 8 && document.querySelectorAll('.osd-box[data-src="3"] .osd-handle').length === 4));
await shot('1-select');
check('the floating toolbar appears over the selection with text settings', await pg.evaluate(() => { const f = document.querySelector('#osdFloat'); return f.style.display === 'flex' && !!f.querySelector('[data-float="font"]') && !!f.querySelector('[data-float="size"]'); }));

// ---------- resize from the right edge and from the left edge ----------
let hb = await pg.locator('.osd-box[data-src="1"] .osd-handle[data-h="e"]').boundingBox();
await dragPx([hb.x + hb.width / 2, hb.y + hb.height / 2], [hb.x + hb.width / 2 + 200 * k, hb.y + hb.height / 2 + 50 * k]);
let s = (await D())[1];
check('dragging the right edge widens it only (height kept)', Math.abs(s.w - 800) <= 10 && s.h === 120 && s.x === 100, s);
hb = await pg.locator('.osd-box[data-src="1"] .osd-handle[data-h="w"]').boundingBox();
await dragPx([hb.x + hb.width / 2, hb.y + hb.height / 2], [hb.x + hb.width / 2 + 100 * k, hb.y + hb.height / 2]);
s = (await D())[1];
check('dragging the left edge moves the left side, the right side stays', Math.abs(s.x - 200) <= 10 && Math.abs(s.x + s.w - 900) <= 10, s);
let undoN = await pg.evaluate(() => NS.ObsScenes.debug.undoCount());

// ---------- smart guides: centre on the frame ----------
s = (await D())[1];
const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
const guide = await dragPx(at(cx, cy), at(cx + (960 - cx) + 4, cy + 37), [], () => ({ v: [...document.querySelectorAll('.osd-gl.v')].length, tip: document.querySelector('.osd-tip').textContent }));
s = (await D())[1];
check('a vertical guide shows when the box centre reaches the frame centre', guide.v >= 1, guide);
check('…and the box snaps exactly to the centre', s.x + s.w / 2 === 960, s);
check('the position shows next to the box while dragging', /^X -?\d+ {2}Y -?\d+$/.test(guide.tip), guide.tip);
check('every change goes into the undo history', await pg.evaluate(n => NS.ObsScenes.debug.undoCount() === n + 1, undoN));

// ---------- undo / redo ----------
await key('Control+z');
s = (await D())[1];
check('Ctrl+Z undoes the move', Math.abs(s.x - 200) <= 10 && s.y === 100, s);
await key('Control+Shift+z');
s = (await D())[1];
check('Ctrl+Shift+Z redoes it', s.x + s.w / 2 === 960, s);
await pg.click('#osdUndo'); s = (await D())[1];
check('the Undo button works too', Math.abs(s.x - 200) <= 10);
await pg.click('#osdRedo');

// ---------- multi-select, group move, align ----------
s = (await D())[1];
await pg.mouse.click(...at(s.x + 20, s.y + 20));
await pg.keyboard.down('Shift'); await pg.mouse.click(...at(1600, 850)); await pg.keyboard.up('Shift');
check('Shift-click adds the camera to the selection', JSON.stringify(await picked()) === '[1,3]');
check('the panel shows the group tools', await pg.evaluate(() => /2 sources selected/.test(document.querySelector('#osdProps h3').textContent) && !!document.querySelector('#osdProps [data-align="top"]')));
let before = await D();
await dragPx(at(1600, 850), at(1600 - 200, 850 - 100), ['Alt']);   // Alt: no snapping
let after = await D();
check('dragging one moves the whole selection by the same amount', after[1].x - before[1].x === after[3].x - before[3].x && after[1].y - before[1].y === after[3].y - before[3].y && after[3].x - before[3].x === -200 && after[3].y - before[3].y === -100, [before[3], after[3]]);
await pg.click('#osdProps [data-align="top"]');
after = await D();
check('Align → Top lines them up on the higher one', after[1].y === after[3].y && after[1].y === Math.min(before[1].y - 100, before[3].y - 100), after);
await shot('2-group');
check('the floating toolbar has align buttons for a group', await pg.evaluate(() => [...document.querySelectorAll('#osdFloat .osd-fb')].some(x => /Align tops/.test(x.title))));

// ---------- lock the background, then rubber-band select over it ----------
await pg.click('#osdProps [data-lock="0"]');
check('the background is locked (layer list lock)', (await D())[0].locked === true);
before = await D();
await dragPx(at(30, 30), at(1150, 1000));   // the camera (now top right) stays outside the band
check('dragging on a locked background selects what is inside the band (not the background)', JSON.stringify(await picked()) === '[1,2]', await picked());
check('…and does not move the locked background', JSON.stringify((await D())[0]) === JSON.stringify(before[0]));
await pg.mouse.click(...at(1800, 100));   // click the locked background: selects it
await key('Delete');
check('Delete leaves a locked source alone', (await D()).length === 4);

// ---------- keyboard: nudge, delete, copy/paste, duplicate ----------
await pg.click('#osdProps .osd-layer[data-layer="3"]');   // the camera, picked in the source list
const camSel = await picked();
s = (await D())[camSel[0]];
await key('ArrowRight'); await key('ArrowRight'); await key('Shift+ArrowDown');
let s2 = (await D())[camSel[0]];
check('arrow keys nudge 1 px, Shift+arrow 10 px', s2.x === s.x + 2 && s2.y === s.y + 10, [s, s2]);
undoN = await pg.evaluate(() => NS.ObsScenes.debug.undoCount());
await key('Control+z');
s2 = (await D())[camSel[0]];
check('quick nudges undo together', s2.x === s.x && s2.y === s.y, s2);
await key('Control+c'); await key('Control+v');
let all = await D();
check('Ctrl+C / Ctrl+V pastes a copy 20 px down-right, selected', all.length === 5 && all[4].kind === 'camera' && all[4].x === s.x + 20 && all[4].y === s.y + 20 && JSON.stringify(await picked()) === '[4]');
await key('Control+d');
all = await D();
check('Ctrl+D duplicates 40 px down-right', all.length === 6 && all[5].x === all[4].x + 40);
await key('Delete');
check('Delete removes the selected source (and nothing stays selected)', (await D()).length === 5 && !(await picked()).length);
await pg.click('#osdProps .osd-layer[data-layer="4"]'); await key('Delete');
check('…one more removed from the source list selection', (await D()).length === 4, (await D()).length);
// paste into another scene at the same place
await pg.click('#osdScenes .osd-scene[data-scene="1"]');
await key('Control+v');
all = await D();
check('pasting into another scene keeps the position (of the last paste)', all.length === 1 && all[0].kind === 'camera' && all[0].x === s.x + 20 && all[0].y === s.y + 20, all);
await pg.click('#osdScenes .osd-scene[data-scene="0"]');
check('scene list shows a thumbnail of each scene', await pg.evaluate(() => document.querySelectorAll('#osdScenes .osd-scene .osd-mini').length === 2));

// ---------- right-click menu ----------
all = await D();
const tIdx = all.findIndex(x => x.kind === 'text');
await pg.mouse.click(...at(all[tIdx].x + 20, all[tIdx].y + 20), { button: 'right' });
check('right-click opens the menu', await pg.isVisible('#osdMenu'));
await shot('3-menu');
await pg.click('#osdMenu [data-menu="Bring to front"]');
all = await D();
check('Bring to front puts it on top of the stack', all[all.length - 1].kind === 'text' && !(await pg.isVisible('#osdMenu')));

// ---------- inline text editing ----------
const ti = all.length - 1;
await pg.mouse.dblclick(...at(all[ti].x + 40, all[ti].y + 40));
await pg.waitForTimeout(100); await shot('4-inline');
check('double-click opens an editor right on the text box', await until(pg, () => document.activeElement && document.activeElement.classList.contains('osd-inline')));
await pg.keyboard.press('Control+a'); await pg.keyboard.type('TORNADO WARNING');
check('the panel is not affected while typing (Ctrl+A stays in the text)', (await D()).length === 4);
await pg.keyboard.press('Escape');
check('Esc closes the editor and the frame shows the new text', await until(pg, () => !document.querySelector('.osd-inline') && /TORNADO WARNING/i.test(document.querySelector('#osdFrame').textContent)));
all = await D();
check('…and it is in the layout', all[ti].text === 'TORNADO WARNING');
const lIdx = all.findIndex(x => x.kind === 'lower');
await pg.mouse.dblclick(...at(all[lIdx].x + 300, all[lIdx].y + 40));
check('a lower third opens two fields (name, line under it)', await until(pg, () => document.querySelectorAll('.osd-inline').length === 2));
await pg.keyboard.press('Control+a'); await pg.keyboard.type('Sam Rivera'); await pg.keyboard.press('Enter');
check('…and the name is saved', await until(pg, () => !document.querySelector('.osd-inline')) && (await D())[lIdx].title === 'Sam Rivera');
await key('Control+z');
check('inline edits undo too', (await D())[lIdx].title === 'Jane Doe');

// ---------- floating toolbar ----------
all = await D();
await pg.mouse.click(...at(all[ti].x + 40, all[ti].y + 40));
const sz = all[ti].size;
await pg.locator('#osdFloat .osd-fb', { hasText: 'B' }).first().click();
await pg.locator('#osdFloat .osd-fb[title="Bigger"]').click();
all = await D();
check('toolbar: Bold and a bigger size apply to the text box', all[ti].bold === true && all[ti].size === sz + 4, all[ti]);

// ---------- layer drag-and-drop ----------
const order0 = (await D()).map(x => x.kind).join(), movedKind = (await D())[3].kind;
await pg.locator('#osdProps .osd-layer[data-layer="0"]').scrollIntoViewIfNeeded();
const r3 = await pg.locator('#osdProps .osd-layer[data-layer="3"]').boundingBox(), r1 = await pg.locator('#osdProps .osd-layer[data-layer="1"]').boundingBox();
await pg.mouse.move(r3.x + 30, r3.y + r3.height / 2); await pg.mouse.down();
await pg.mouse.move(r1.x + 30, r1.y + r1.height / 2, { steps: 12 }); await pg.mouse.up();
const order1 = (await D()).map(x => x.kind).join();
check('dragging a row in the source list changes the stacking order', order1 !== order0 && (await D())[1].kind === movedKind, [order0, order1]);

// ---------- ticker ----------
await pg.click('#osdTools [data-add="ticker"]');
all = await D();
const ki = all.length - 1;
check('+ Ticker adds a full-width crawl across the bottom', all[ki].kind === 'ticker' && all[ki].mode === 'crawl' && all[ki].w === 1920 && all[ki].y + all[ki].h === 1080);
await pg.fill('#osdTicker', 'Tornado warning for Tulsa County until 9:45 PM\n\nFlash flood watch for central Oklahoma\nShelters open at Union High School');
await pg.press('#osdTicker', 'Tab');
all = await D();
check('headlines: one per line, blank lines dropped', JSON.stringify(all[ki].items) === JSON.stringify(['Tornado warning for Tulsa County until 9:45 PM', 'Flash flood watch for central Oklahoma', 'Shelters open at Union High School']), all[ki].items);
await pg.fill('#osdTickerTag', 'WEATHER ALERT'); await pg.press('#osdTickerTag', 'Tab');
const moving = await pg.evaluate(async () => {
  const t = () => { const el = [...document.querySelectorAll('#osdFrame .osd-box .osd-el div')].find(d => d.style.willChange === 'transform'); return el ? getComputedStyle(el).transform : null; };
  const a = t(); await new Promise(r => setTimeout(r, 700)); return [a, t()];
});
check('the crawl scrolls in the designer frame', moving[0] && moving[1] && moving[0] !== moving[1], moving);
check('the ticker tag shows', await pg.evaluate(() => /WEATHER ALERT/.test(document.querySelector('#osdFrame').textContent)));
// a second, flip ticker in the top-left
await pg.click('#osdTools [data-add="ticker"]');
await pg.selectOption('#osdProps select[data-prop="mode"]', 'flip');
await shot('5-ticker');
check('Flip mode asks for seconds per headline instead of speed', await until(pg, () => !!document.querySelector('#osdProps [data-prop="hold"]') && !document.querySelector('#osdProps [data-prop="speed"]')));
await pg.fill('#osdProps [data-prop="hold"]', '2'); await pg.press('#osdProps [data-prop="hold"]', 'Tab');
await pg.fill('#osdTicker', 'FIRST HEADLINE\nSECOND HEADLINE'); await pg.press('#osdTicker', 'Tab');
await pg.click('#osdProps [data-spot="Picture-in-picture ↗"]');

// ---------- save: the server keeps tickers and the lock ----------
await pg.fill('#osdName', 'Canvas ' + tag); await pg.dispatchEvent('#osdName', 'input');
await pg.click('#osdSave');
let row = null;
check('saved (server validates tickers)', await waitFor(async () => { row = (await U.producer.c.from('obs_layouts').select('*').eq('name', 'Canvas ' + tag).maybeSingle()).data; return !!row; }));
const desk = row && row.data.scenes[0].sources;
const tk = desk ? desk.filter(x => x.kind === 'ticker') : [];
check('…with both tickers, their headlines, tag, mode and timing', tk.length === 2 && tk[0].tag === 'WEATHER ALERT' && tk[0].items.length === 3 && tk[0].mode === 'crawl' && tk[1].mode === 'flip' && tk[1].hold === 2, tk);
check('…and the locked background stays locked', desk && desk[0].kind === 'color' && desk[0].locked === true && desk.filter(x => x.locked).length === 1);
r = await U.producer.c.from('obs_layouts').insert({ name: 'Bad ' + tag, data: { scenes: [{ name: 'A', sources: [src('ticker', { y: 990, h: 90, items: ['  ', ''] })] }] } });
check('the server refuses a ticker without headlines', !!r.error && /1 to 30 headlines/.test(r.error.message), r.error && r.error.message);
r = await U.producer.c.from('obs_layouts').insert({ name: 'Bad2 ' + tag, data: { scenes: [{ name: 'A', sources: [src('ticker', { y: 990, h: 90, items: ['x'], speed: 5000 })] }] } });
check('…or with a silly speed', !!r.error && /speed/.test(r.error.message));

// ---------- send: tickers reach OBS as NWTT element pages ----------
await pg.click('#osdSend'); await pg.waitForSelector('dialog[open] [data-send]');
for (const cb of await pg.$$('dialog[open] [data-send]')) { if ((await cb.evaluate(x => x.dataset.send)) !== '0') await cb.uncheck(); }
await pg.locator('dialog[open] .dlgfoot button', { hasText: 'Send to OBS' }).click();
check('the dock asks to add the scene', await until(O.page, () => !!document.querySelector('#obsbBuild'), null, 20000));
await O.page.click('#obsbBuildAdd');
check('scene added', await until(pg, () => /tag ok/.test(document.querySelector('#osdSendStatus').className), null, 20000));
const tInputs = obs.inputs.filter(i => /^NWTT Ticker/.test(i.inputName));
check('both tickers are Browser Sources on the NWTT element page', tInputs.length === 2 && tInputs.every(i => i.inputKind === 'browser_source' && /\/broadcast\/element\.html#e=/.test(i.settings.url)), tInputs.map(i => i.inputName));
check('ticker sources are named by their tag', tInputs.some(i => i.inputName === 'NWTT Ticker: WEATHER ALERT'));
const deskItems = obs.scenes.find(x => x.sceneName === 'Desk');
check('the locked background is an ordinary colour source in OBS', !!deskItems && obs.inputs.some(i => i.inputKind === 'color_source_v3'));

// element pages, as OBS loads them
const E = await computer({ width: 1920, height: 90 });
const crawlUrl = tInputs.find(i => /WEATHER ALERT/.test(i.inputName)).settings.url;
await E.page.goto(crawlUrl);
const crawl = await E.page.evaluate(async () => {
  await new Promise(r => setTimeout(r, 800));
  const tr = [...document.querySelectorAll('#el div')].find(d => d.style.willChange === 'transform');
  const a = new DOMMatrix(getComputedStyle(tr).transform).m41; await new Promise(r => setTimeout(r, 600)); const b2 = new DOMMatrix(getComputedStyle(tr).transform).m41;
  return { a, b: b2, text: document.body.textContent, bg: getComputedStyle(document.body).backgroundColor };
});
check('the crawl page scrolls right to left', crawl.b < crawl.a, crawl);
check('…with the tag and every headline', /WEATHER ALERT/.test(crawl.text) && /Tulsa County/.test(crawl.text) && /Union High School/.test(crawl.text));
check('…on a transparent page', crawl.bg === 'rgba(0, 0, 0, 0)');
const flipUrl = tInputs.find(i => !/WEATHER ALERT/.test(i.inputName)).settings.url;
await E.page.setViewportSize({ width: 480, height: 90 });
await E.page.goto(flipUrl);
const flip1 = await E.page.evaluate(() => document.body.textContent);
check('the flip page shows the first headline', /FIRST HEADLINE/.test(flip1) && !/SECOND HEADLINE/.test(flip1));
check('…then flips to the next after the hold time', await until(E.page, () => /SECOND HEADLINE/.test(document.body.textContent), null, 5000));

check('no script errors (designer, bridge, element pages)', !P.errs.length && !O.errs.length && !E.errs.length, [...P.errs, ...O.errs, ...E.errs].slice(0, 5));
await b.close();
summary();
