import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
// Regional alert look (title slab, slate county basemap, NWS official colors) and the WeatherWise-style outlook products.
// The alert feed is stubbed (Middle/West Tennessee wind headlines) so the graphic is deterministic; outlook layers are fetched live.
const box = (x, y, w, h) => ({ type: 'Polygon', coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]] });
const Z = id => 'https://api.weather.gov/zones/forecast/' + id;
const alert = (id, event, ugc) => ({ id, type: 'Feature', geometry: null, properties: { id, event, severity: 'Moderate', headline: event, areaDesc: 'Test', sent: '2026-11-28T18:00:00Z', expires: '2026-11-29T23:00:00Z', senderName: 'NWS Nashville TN', geocode: { UGC: ugc }, affectedZones: ugc.map(Z) } });
const FEED = { features: [alert('w1', 'Wind Advisory', ['TNZ001', 'TNZ002']), alert('w2', 'High Wind Warning', ['TNZ003'])] };
const SHAPES = { TNZ001: box(-90, 35, 3, 1.6), TNZ002: box(-87, 35, 2.6, 1.6), TNZ003: box(-84.2, 35.6, 1.2, 0.5) };
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
await page.route('https://api.weather.gov/alerts/active**', r => r.fulfill({ json: FEED, headers: { 'access-control-allow-origin': '*' } }));
await page.route('https://api.weather.gov/zones/**', r => { const id = r.request().url().split('/').pop(); r.fulfill({ json: { type: 'Feature', geometry: SHAPES[id], properties: { id } }, headers: { 'access-control-allow-origin': '*' } }); });
console.log('Outlook products (live)');
const ids = await ev(() => NS.Providers.filter(p => /^(spc-tstm|fire-|wssi-|snow8-|snow12-|ice-|cpc-|nhc-two7|rain-6h-)/.test(p.id)).map(p => p.id));
check('new outlook products registered', ids.length === 2 + 16 + 20 + 9 + 4 + 1 + 12, ids.length);
const live = await ev(async ids => Promise.all(ids.map(async id => { try { const fc = await NS.Providers.find(p => p.id === id).fetch(); return { id, n: fc.features.length, ok: fc.features.every(f => !NS.Providers.find(p => p.id === id).legend || (f.properties.lgTitle && /^#[0-9a-f]{6}$/i.test(f.properties.fill))) }; } catch (e) { return { id, err: e.message }; } })), ids);
// SPC refuses headless browsers (403 -> reported as a CORS failure), so the Thunderstorm Outlook may only show its error here; it must never be invented.
const tsSkip = r => /^spc-tstm/.test(r.id) && /Could not load the SPC Thunderstorm Outlook/.test(r.err || '');
const errsL = live.filter(r => r.err && !tsSkip(r));
console.log('    with data:', live.filter(r => r.n).map(r => r.id + ':' + r.n).join(' ') || 'none');
check('every new outlook layer fetches without error', !errsL.length, errsL);
const ts = live.find(r => r.id === 'spc-tstm'); console.log('    SPC thunderstorm outlook (current period):', ts.err ? 'refused to this headless browser (reported as an error)' : ts.n + ' areas');
check('outlook features carry their own legend title and color', live.every(r => r.ok !== false), live.filter(r => r.ok === false));

console.log('Regional alert look');
await page.click('#nav a[data-r=data]'); await page.click('.subtabs a[data-sub=alerts]'); await page.waitForSelector('#nwsEvents input');
await page.check('#nwsEvents input[data-event="Wind Advisory"]'); await page.check('#nwsEvents input[data-event="High Wind Warning"]');
await page.selectOption('#nwsLook', 'regional');
check('regional look switches to NWS official colors and the regional basemap', (await page.inputValue('#nwsScheme')) === 'official' && (await page.inputValue('#nwsStyle')) === 'regional');
await page.fill('#nwsTitle', 'WIND ADVISORY'); await page.fill('#nwsSub', 'Sunday 9 AM - 6 PM CST - south winds gusting up to 40-45 mph');
await page.click('#nwsCreate'); await page.waitForSelector('#workspace canvas', { timeout: 30000 }); await page.waitForTimeout(1500);
const st = await ev(() => NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame').mapState);
const D = st.layerData['nws-custom'].data.features;
check('alerts drawn in official NWS colors (Wind Advisory tan, High Wind Warning goldenrod)', D.some(f => f.properties.event === 'Wind Advisory' && f.properties.color === '#D2B48C') && D.some(f => f.properties.event === 'High Wind Warning' && f.properties.color === '#DAA520'), D.map(f => f.properties.color));
check('warnings drawn on top of advisories', D[D.length - 1].properties.event === 'High Wind Warning');
check('solid fills on the regional basemap, navy county lines above them', st.style === 'regional' && st.layers['nws-custom'].solid && st.layerOrder.join() === 'nws-custom,us-counties' && st.layers['us-counties'].color === '#0C1119', { o: st.layerOrder, s: st.style });
const leg = await ev(() => NS.legendEntries(NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame').mapState).map(e => e.title));
check('legend lists the alert types, advisory first', leg.join('|') === 'WIND ADVISORY|HIGH WIND WARNING', leg);
const texts = await ev(() => NS.App.editor.ed.canvas.getObjects().filter(o => o.type === 'textbox').map(o => [o.name, o.text]));
check('title slab with kicker, subtitle strip and as-of line', texts.some(([n, t]) => n === 'Title' && t === 'WIND ADVISORY') && texts.some(([n, t]) => n === 'Kicker' && t === 'NWS ALERT') && texts.some(([n, t]) => n === 'Subtitle' && /^Sunday 9 AM/.test(t)) && texts.some(([n, t]) => n === 'As-of time' && /^NWS ALERTS AS OF /.test(t)), texts);
await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 60000 });
check('regional basemap renders', true);
const png = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'png', scale: 1 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
writeFileSync(process.env.SHOT || '/tmp/regional-alert.png', Buffer.from(png, 'base64'));
check('regional graphic exports', png.length > 10000);
const bad = errs.filter(e => !/Failed to load resource|net::/.test(e) && !/www\.spc\.noaa\.gov\/products\/exper\/enhtstm/.test(e));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
