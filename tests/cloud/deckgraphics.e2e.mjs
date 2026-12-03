/* Producer Deck → graphics from the shared library → graphics Preview → Take Live / Clear (deckgraphics.js).
   Needs: local Supabase stack, static server on :8765 (see README.md). Run: node deckgraphics.e2e.mjs */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
import { existsSync } from 'node:fs';
import { users, PASSWORD, URL_, ANON, check, summary } from './env.mjs';
const SITE = process.env.SITE || 'http://localhost:8765/';
const CHROME = process.env.CHROME || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const tag = 'dkg' + Date.now().toString(36);
console.log('Deck graphics e2e — users tagged', tag);
const U = await users(tag);
const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const until = async (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 20000 }).then(() => true, () => false);
async function computer() {
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.route('**/config.json', async r => { const res = await r.fetch(); const j = await res.json(); j.supabase = { url: URL_, anonKey: ANON }; r.fulfill({ response: res, json: j }); });
  const page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::ERR|404|rate_limited/.test(m.text())) errs.push(m.text()); });
  return { ctx, page, errs };
}
async function deck(user, sid) {
  const X = await computer();
  await X.page.goto(SITE + 'deck.html?session=' + sid);
  await X.page.waitForSelector('#dkEmail'); await X.page.fill('#dkEmail', user.email); await X.page.fill('#dkPassword', PASSWORD); await X.page.click('#dkSignIn');
  await until(X.page, () => window.__nwttDeck && window.__nwttDeck.gfx() && window.__nwttDeck.gfx().loaded, null, 30000);
  return X;
}

// ---------- shared library: an approved 16:9 graphic, a draft, and a square one ----------
const proj = (name, w, h, color) => ({ name: name + ' ' + tag, category: 'severe', data: { canvas: { w, h, bg: { transparent: false, color } }, fields: {}, settings: { tempUnit: 'F', windUnit: 'mph' },
  objects: [{ type: 'rect', left: 120, top: 120, width: 600, height: 240, fill: '#F2453D' }, { type: 'textbox', text: 'DECK TEST', left: 120, top: 420, width: 900, fontSize: 96, fill: '#FFFFFF', fontFamily: 'Oswald', fontWeight: 700 }] } });
let r = await U.editor.c.from('projects').insert(proj('Tornado watch', 1920, 1080, '#14203A')).select().single();
const A = r.data; r = await U.producer.c.rpc('gs_set_approval', { p_project: A.id, p_approval: 'approved' });
check('library: approved graphic set up', !r.error, r.error);
const B = (await U.editor.c.from('projects').insert(proj('Draft flood map', 1920, 1080, '#202020')).select().single()).data;
const Q = (await U.editor.c.from('projects').insert(proj('Square social', 1080, 1080, '#202020')).select().single()).data;
await U.producer.c.rpc('gs_set_approval', { p_project: Q.id, p_approval: 'approved' });

r = await U.producer.c.rpc('bc_create_session', { p_title: 'Deck graphics e2e ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const SID = r.data.id;
// start with nobody in control (the creator may hold it), so the Deck's own "Take control" is what enables Take Live
await U.producer.c.rpc('bc_release_control', { p_session: SID });
const sess = async () => (await U.producer.c.from('broadcast_sessions').select('*').eq('id', SID).single()).data;

// ---------- producer on the Deck ----------
const P = await deck(U.producer, SID);
check('Deck shows a Graphics panel with an empty preview and nothing on air', await until(P.page, () => /Nothing/.test(document.querySelector('#dkGfxPreview').textContent) && /Nothing/.test(document.querySelector('#dkGfxLive').textContent)));
check('Take Live is disabled with no graphics preview', await P.page.isDisabled('#dkGfxTake'));

await P.page.click('#dkGfxAdd');
check('library dialog lists the approved graphic', await until(P.page, n => !!document.querySelector('.dk-gfx-card[data-project="' + n + '"]'), A.id));
check('the draft is hidden while "Approved only" is ticked', !(await P.page.$('.dk-gfx-card[data-project="' + B.id + '"]')));
check('a non-16:9 graphic is listed but cannot be picked', await P.page.isDisabled('.dk-gfx-card[data-project="' + Q.id + '"]'));
await P.page.uncheck('#dkGfxApproved');
check('a producer can untick "Approved only" and see drafts', await until(P.page, n => !!document.querySelector('.dk-gfx-card[data-project="' + n + '"]'), B.id));
await P.page.fill('#dkGfxSearch', 'Tornado watch ' + tag);
check('search narrows the library', await until(P.page, ([a, bb]) => document.querySelector('.dk-gfx-card[data-project="' + a + '"]') && !document.querySelector('.dk-gfx-card[data-project="' + bb + '"]'), [A.id, B.id]));
await P.page.click('.dk-gfx-card[data-project="' + A.id + '"]');
check('picking a graphic loads the render engine and opens the preview options', await until(P.page, () => !!document.querySelector('dialog[open] #pvTransition'), null, 40000));
await P.page.locator('dialog[open] .dlgfoot button', { hasText: /^Preview/ }).click();
check('the graphic lands in the Deck\'s graphics preview', await until(P.page, n => document.querySelector('#dkGfxPreview').textContent.includes(n) && /url\(/.test(document.querySelector('#dkGfxPreview .dk-gfx-img').style.backgroundImage), A.name, 40000));
let s = await sess();
const rev = (await U.producer.c.from('broadcast_revisions').select('*').eq('id', s.preview_revision_id).single()).data;
check('server: preview revision linked to the shared project and its version', rev && rev.project_id === A.id && rev.project_version === A.version + 1, rev);
const img = (await U.producer.c.from('render_images').select('png').eq('revision_id', s.preview_revision_id).single()).data;
const bytes = Buffer.from(String(img.png).replace(/^\\x/, ''), 'hex');
check('server: the preview PNG is exactly 1920×1080', bytes.readUInt32BE(16) === 1920 && bytes.readUInt32BE(20) === 1080);
check('nothing went on air by previewing', !s.live_revision_id);

check('Take Live needs session control', await P.page.isDisabled('#dkGfxTake'));
await P.page.locator('#dkControl', { hasText: 'Take control' }).click();
check('after taking control, Take Live is enabled', await until(P.page, () => !document.querySelector('#dkGfxTake').disabled));
await P.page.click('#dkGfxTake');
check('Take Live asks for confirmation', await until(P.page, () => !!document.querySelector('dialog[open][aria-label="Take Live"]')));
await P.page.locator('dialog[open] .dlgfoot button', { hasText: 'Take Live' }).click();
check('the graphic is on air (Deck)', await until(P.page, n => document.querySelector('#dkGfxLive').textContent.includes(n), A.name));
s = await sess();
check('server: live revision = the previewed one', s.live_revision_id === rev.id);
check('Take Live is disabled while the same graphic is on air', await until(P.page, () => document.querySelector('#dkGfxTake').disabled));

await P.page.click('#dkGfxClear');
await P.page.locator('dialog[open] .dlgfoot button', { hasText: 'Clear Graphic' }).click();
check('Clear takes it off air', await until(P.page, () => /Nothing/.test(document.querySelector('#dkGfxLive').textContent)));
check('server: nothing live', !(await sess()).live_revision_id);
check('producer Deck: no page errors', !P.errs.length, P.errs);

// ---------- a graphics editor on the Deck: approved graphics only, cannot go on air ----------
r = await U.producer.c.rpc('bc_add_member', { p_session: SID, p_user: U.editor.id, p_role: 'editor', p_expected_version: (await sess()).version });
check('editor added to the session', !r.error, r.error);
const E = await deck(U.editor, SID);
check('editor sees the graphics panel', !!(await E.page.$('#dkGfx')));
await E.page.click('#dkGfxAdd');
check('editor: "Approved only" is forced on', await until(E.page, () => document.querySelector('#dkGfxApproved').checked && document.querySelector('#dkGfxApproved').disabled));
check('editor: the approved graphic is listed, the draft is not', await until(E.page, ([a, bb]) => document.querySelector('.dk-gfx-card[data-project="' + a + '"]') && !document.querySelector('.dk-gfx-card[data-project="' + bb + '"]'), [A.id, B.id]));
await E.page.locator('dialog[open] .dlgfoot button', { hasText: 'Cancel' }).click();
check('editor: Take Live and Clear stay disabled', await E.page.isDisabled('#dkGfxTake') && await E.page.isDisabled('#dkGfxClear'));
check('editor Deck: no page errors', !E.errs.length, E.errs);

await b.close();
process.exit(summary() ? 1 : 0);
