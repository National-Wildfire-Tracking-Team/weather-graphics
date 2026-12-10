/* Live NWS warning elements for OBS (site/js/obswarn.js): the parser and selection rules on real NWS warnings
   (tests/fixtures/nws-warnings.json), then both elements drawn in Chromium on the OBS element page with the NWS API
   answered from the fixture (no live weather needed). Needs the site served on :8765 for the browser part. */
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;
let pass = 0, fail = 0;
const check = (n, c, x) => { if (c) { pass++; console.log('  ✓', n); } else { fail++; console.log('  ✗', n, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } };

const src = fs.readFileSync(root + 'site/js/obswarn.js', 'utf8');
const ctx = { window: {}, console }; vm.runInNewContext(src, ctx); const W = ctx.window.NWTTWarn;
const fx = JSON.parse(fs.readFileSync(root + 'tests/fixtures/nws-warnings.json', 'utf8'));
// Move the real warnings to "now": issued 2 minutes ago, ending in 18 minutes.
const NOW = Date.now(), iso = t => new Date(t).toISOString();
const live = () => JSON.parse(JSON.stringify(fx.features)).map(f => Object.assign(f, { properties: Object.assign(f.properties, { sent: iso(NOW - 120000), ends: iso(NOW + 18 * 60000), expires: iso(NOW + 18 * 60000) }) }));

// ---- colours stay the Studio's
const block = s => (/const NWS_COLORS = (\{[\s\S]*?\});/.exec(s) || [])[1].replace(/\s+/g, ' ');
check('NWS colours match providers.js NS.NWS.NWS_COLORS', block(src) === block(fs.readFileSync(root + 'site/js/providers.js', 'utf8')));

// ---- parsing real warnings
const [svrF, torF] = ['Severe Thunderstorm Warning', 'Tornado Warning'].map(e => live().find(f => f.properties.event === e));
const svr = W.parse(svrF, NOW), tor = W.parse(torF, NOW);
check('SVR: hazard, source, impact lines', svr.hazard === '60 mph wind gusts' && svr.source === 'Radar indicated' && svr.impact === 'Expect damage to roofs, siding, and trees', svr);
check('SVR: "At 203 PM EST, …" paragraph and locations', /^At 203 PM EST, a severe thunderstorm was located over Fort Caroline/.test(svr.at) && /^Jacksonville, Arlington/.test(svr.locations), [svr.at, svr.locations]);
check('SVR: max wind, no hail when 0.00, storm motion as a direction + mph (268° from → east, 27 kt → 31 mph)', svr.wind === '60 MPH' && svr.hail === '' && svr.motion === 'EAST at 31 mph', [svr.wind, svr.hail, svr.motion]);
check('SVR: VTEC NEW = new warning, key and expiry from the headline', svr.isNew && svr.action === 'NEW' && svr.vkey === 'KJAX.SV.W.0269' && svr.endsText === '2:30 PM EST', svr);
check('SVR: official NWS orange', svr.color === '#FFA500' && W.textOn(svr.color) === '#FFFFFF');
check('TOR: tornado detection + hazard', tor.tornado === 'RADAR INDICATED' && tor.hazard === 'Tornado' && tor.source === 'Radar indicated rotation' && tor.color === '#FF0000', tor);
const items = W.crawlItems(svr);
check('crawl: text first, then the details, then the expiry', items[0].startsWith('At 203 PM EST') && items.includes('Hazard: 60 mph wind gusts') && items.includes('Max wind: 60 MPH') && items[items.length - 1] === 'Until 2:30 PM EST', items);
check('countdown wording', W.countdown(NOW + 18 * 60000 - 1, NOW) === 'Expires in 18 min' && W.countdown(NOW + 125 * 60000, NOW) === 'Expires in 2 hr 5 min' && W.countdown(NOW - 1, NOW) === 'Expiring');

// ---- selection
const all = live();
let sel = W.select(all, { scope: 'severe', states: '' }, NOW);
check('severe: tornado first, then severe thunderstorm', sel.map(w => w.event).join() === 'Tornado Warning,Severe Thunderstorm Warning', sel.map(w => w.event));
check('tornado scope', W.select(all, { scope: 'tornado' }, NOW).map(w => w.event).join() === 'Tornado Warning');
check('states filter (GA only)', W.select(all, { scope: 'severe', states: 'GA' }, NOW).map(w => w.event).join() === 'Tornado Warning');
const exp = JSON.parse(JSON.stringify(svrF)); Object.assign(exp.properties, { id: 'urn:exp', messageType: 'Update', sent: iso(NOW - 30000), parameters: Object.assign({}, exp.properties.parameters, { VTEC: ['/O.EXP.KJAX.SV.W.0269.000000T0000Z-261207T1930Z/'] }) });
check('a newer EXP/CAN message ends the warning', W.select(all.concat(exp), { scope: 'severe' }, NOW).map(w => w.event).join() === 'Tornado Warning');
const con = JSON.parse(JSON.stringify(svrF)); Object.assign(con.properties, { id: 'urn:con', messageType: 'Update', sent: iso(NOW - 30000), parameters: Object.assign({}, con.properties.parameters, { VTEC: ['/O.CON.KJAX.SV.W.0269.000000T0000Z-261207T1930Z/'] }) });
sel = W.select(all.concat(con), { scope: 'severe' }, NOW);
check('a CON update replaces the original (one entry, newest message, not "new")', sel.length === 2 && sel[1].id === 'urn:con' && !sel[1].isNew, sel.map(w => w.id));
const old = JSON.parse(JSON.stringify(svrF)); old.properties.ends = old.properties.expires = iso(NOW - 1000);
check('expired warnings are left out', W.select([old], { scope: 'severe' }, NOW).length === 0);
const pds = JSON.parse(JSON.stringify(torF)); pds.properties.parameters.tornadoDamageThreat = ['CATASTROPHIC'];
const emer = W.parse(pds, NOW);
check('Tornado Emergency label from CATASTROPHIC damage threat', emer.label === 'Tornado Emergency' && emer.items === undefined);
const gale = { properties: { id: 'g', event: 'Gale Warning', messageType: 'Alert', status: 'Actual', sent: iso(NOW), ends: iso(NOW + 3600000), areaDesc: 'Lake Michigan', geocode: { UGC: ['LMZ080'] }, parameters: {} } };
check('"every land warning" leaves marine warnings out', W.select(all.concat(gale), { scope: 'warnings' }, NOW).every(w => w.event !== 'Gale Warning'));
check('feed URL: event list + states', W.feedUrl({ scope: 'tornado', states: 'il, oh' }) === 'https://api.weather.gov/alerts/active?status=actual&message_type=alert,update&event=Tornado%20Warning&area=IL,OH');

// ---- in the browser: the OBS element pages, NWS answered from the fixture
const BASE = process.env.BASE || 'http://localhost:8765';
let chromium; try { ({ chromium } = require('playwright')); } catch (e) {}
if (chromium) {
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  let feed = { type: 'FeatureCollection', features: live() }, calls = 0;
  await page.route('https://api.weather.gov/**', r => { calls++; r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(feed) }); });
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  const url = so => page.evaluate(so => NWTTElement.url(location.origin, so), so);
  const go = async u => { await page.goto('about:blank'); await page.goto(u); };
  await page.goto(BASE + '/broadcast/element.html');
  // warning bar 1920×150
  await page.setViewportSize({ width: 1920, height: 150 });
  await go(await url({ kind: 'warnbar', w: 1920, h: 150, scope: 'severe', states: '', speed: 600, idle: 'message' }));
  await page.waitForFunction(() => /Tornado Warning/i.test(document.body.innerText), null, { timeout: 15000 });
  let txt = await page.evaluate(() => document.body.innerText);
  check('bar: shows the tornado warning first with countdown, counter and counties', /Tornado Warning/i.test(txt) && /Expires in 18 min/i.test(txt) && /1\/2/.test(txt) && /Atkinson, GA/i.test(txt), txt);
  await page.waitForTimeout(600);   // colours fade in over 0.3 s
  const bg = await page.evaluate(() => [...document.querySelectorAll('#el div')].map(d => getComputedStyle(d).backgroundColor).includes('rgb(255, 0, 0)'));
  check('bar: tornado red slab', bg);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/warnbar-tor.png' });
  await page.waitForFunction(() => /Severe Thunderstorm Warning/i.test(document.body.innerText), null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  txt = await page.evaluate(() => document.body.innerText);
  check('bar: then goes on to the severe thunderstorm warning (orange)', /2\/2/.test(txt) && /Duval, FL/i.test(txt), txt);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/warnbar-svr.png' });
  // no warnings → says so (never made-up data)
  feed = { type: 'FeatureCollection', features: [] };
  await go(await url({ kind: 'warnbar', w: 1920, h: 150, scope: 'tornado', states: 'OK', speed: 160, idle: 'message' }) + '&x=2');
  await page.waitForFunction(() => /No active warnings/i.test(document.body.innerText), null, { timeout: 15000 });
  check('bar: with no warnings it says so, with the scope', /Tornado only · OK/i.test(await page.evaluate(() => document.body.innerText)));
  // NWS down → says so
  await page.unroute('https://api.weather.gov/**'); await page.route('https://api.weather.gov/**', r => r.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'down' }));
  await go(await url({ kind: 'warnbar', w: 1920, h: 150, scope: 'severe', states: '', speed: 160, idle: 'message' }) + '&x=3');
  await page.waitForFunction(() => /unavailable/i.test(document.body.innerText), null, { timeout: 15000 });
  check('bar: NWS errors are shown, not hidden', true);
  await page.unroute('https://api.weather.gov/**');
  await page.route('https://api.weather.gov/**', r => r.fulfill({ status: 200, contentType: 'application/geo+json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(feed) }));

  // new-warning banner: nothing at first, then slides in when a NEW warning appears
  feed = { type: 'FeatureCollection', features: [] };
  await page.evaluate(() => localStorage.clear());
  await go(await url({ kind: 'warnalert', w: 1920, h: 150, scope: 'severe', states: '', hold: 6 }) + '&x=4');
  await page.waitForTimeout(1500);
  const offscreen = () => page.evaluate(() => { const p = document.querySelector('#el > div > div'); return p && getComputedStyle(p).transform !== 'none'; });
  check('banner: hidden while no new warnings', await offscreen());
  feed = { type: 'FeatureCollection', features: live().filter(f => f.properties.event === 'Severe Thunderstorm Warning') };
  await page.evaluate(() => { for (const f of NWTTWarn._feeds.values()) clearInterval(f.timer); });
  // force the next poll now (the element polls every 30 s)
  await page.evaluate(() => { for (const [u, f] of NWTTWarn._feeds) fetch(u).then(r => r.json()).then(j => { f.data = j.features; f.at = Date.now(); f.subs.forEach(fn => fn(f)); }); });
  await page.waitForFunction(() => { const p = document.querySelector('#el > div > div'); return p && getComputedStyle(p).transform === 'none'; }, null, { timeout: 10000 });
  await page.waitForTimeout(700);
  txt = await page.evaluate(() => document.body.innerText);
  check('banner: slides in with type, locations, threats, source', /New warning/i.test(txt) && /Severe Thunderstorm Warning/i.test(txt) && /Duval, FL/i.test(txt) && /60 mph wind gusts/i.test(txt) && /Radar indicated/i.test(txt), txt);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/warnalert-svr.png' });
  await page.waitForFunction(() => { const p = document.querySelector('#el > div > div'); return p && getComputedStyle(p).transform !== 'none'; }, null, { timeout: 12000 });
  check('banner: slides away after its hold time', true);
  // reload (OBS refreshing the source): the same warning does not come back
  await page.reload(); await page.waitForTimeout(2500);
  check('banner: a warning already shown is not shown again after a reload', await offscreen());
  // #test=1 shows the latest once
  await go(page.url() + '&test=1');
  await page.waitForFunction(() => { const p = document.querySelector('#el > div > div'); return p && getComputedStyle(p).transform === 'none'; }, null, { timeout: 10000 });
  check('banner: &test=1 shows the latest active warning', true);
  // designer frame: the banner shows the latest active warning as a labelled sample (never invented), or says what it does
  feed = { type: 'FeatureCollection', features: live() };
  await go(BASE + '/broadcast/element.html');
  txt = await page.evaluate(() => new Promise(res => { const d = document.createElement('div'); d.style.cssText = 'position:relative;width:960px;height:75px'; document.body.append(d);
    NWTTElement.render(d, { kind: 'warnalert', w: 1920, h: 150, scope: 'severe', states: '', hold: 20 }, 0.5, { designer: true }); setTimeout(() => res(d.innerText), 2500); }));
  check('designer preview: latest active warning, labelled as a preview', /Preview · latest active/i.test(txt) && /Tornado Warning/i.test(txt), txt);
  feed = { type: 'FeatureCollection', features: [] };
  await go(BASE + '/broadcast/element.html');
  txt = await page.evaluate(() => new Promise(res => { const d = document.createElement('div'); d.style.cssText = 'position:relative;width:960px;height:75px'; document.body.append(d);
    NWTTElement.render(d, { kind: 'warnalert', w: 1920, h: 150, scope: 'fire', states: 'CA', hold: 20 }, 0.5, { designer: true }); setTimeout(() => res(d.innerText), 2500); }));
  check('designer preview with none active: explains it, no sample data', /None active right now/i.test(txt) && /Fire .* · CA/i.test(txt), txt);
  check('NWS polled and no page errors', calls > 0 && !errs.length, errs);
  await b.close();
} else console.log('  (playwright not found: browser part skipped)');
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
