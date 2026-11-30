import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
// 2024 / 2025 burn scars: NIFC WFIGS Interagency Fire Perimeters, live.
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
console.log('Burn scar layers');
const r = await ev(async () => {
  const out = {};
  for (const y of [2025, 2024]) {
    const p = NS.Providers.find(x => x.id === 'burn-' + y), d = await p.fetch({}), big = await p.fetch({ minAcres: 1000 });
    const ps = d.features.map(f => f.properties);
    out[y] = { group: p.group, n: d.features.length, nBig: big.features.length, minAc: Math.min(...ps.map(q => q.poly_GISAcres)), top: ps.slice(0, 3).map(q => q.poly_IncidentName + ' ' + Math.round(q.poly_GISAcres)), lg: [...new Set(ps.map(q => q.lgTitle + '|' + q.lgSub))] };
  }
  out.groups = NS.Providers.filter(p => /^burn-/.test(p.id)).map(p => p.group + '/' + p.product);
  return out;
});
console.log('   ', JSON.stringify(r));
for (const y of [2025, 2024]) {
  check(y + ': hundreds of wildfire perimeters of 100+ acres', r[y].n > 300 && r[y].minAc >= 100, r[y].n);
  check(y + ': 1,000-acre minimum returns fewer, larger fires', r[y].nBig > 50 && r[y].nBig < r[y].n, r[y].nBig);
  check(y + ': one legend entry naming the year', r[y].lg.length === 1 && r[y].lg[0].startsWith(y + ' BURN SCARS|wildfires 100+ acres'), r[y].lg);
}
check('listed under Fire incidents → Burn scars', r.groups.join() === 'Fire incidents/Burn scars,Fire incidents/Burn scars', r.groups);
console.log('Map Studio');
await page.click('#nav a[data-r=new]'); await page.click('.subtabs a[data-sub=map]'); await page.waitForSelector('#createMap');
await page.selectOption('#mapRegion', 'West'); await page.click('#createMap'); await page.waitForSelector('#mapStudio #msMap .mapboxgl-canvas', { timeout: 30000 }); await page.waitForTimeout(3000);
await page.evaluate(() => { const i = document.getElementById('lyrFilter'); if (i) { i.value = 'burn'; i.dispatchEvent(new Event('input')); } });
await page.waitForTimeout(400);
for (const y of [2025, 2024]) { await page.check('#lyr-burn-' + y); await page.waitForFunction(id => NS.MapStudio.current.state.layerData[id], 'burn-' + y, { timeout: 90000 }); }
check('min-size control shown', await page.locator('[data-min-acres=burn-2025]').count() === 1);
await page.selectOption('[data-min-acres=burn-2025]', '1000'); await page.waitForFunction(() => { const d = NS.MapStudio.current.state.layerData['burn-2025']; return d && d.data.features.every(f => f.properties.poly_GISAcres >= 1000); }, null, { timeout: 90000 });
check('changing the minimum re-fetches and is stored with the layer', await ev(() => NS.MapStudio.current.state.layers['burn-2025'].minAcres === 1000));
await page.selectOption('[data-within=burn-2024]', 'ero'); await page.waitForSelector('[data-within-count=burn-2024]');
check('Map Studio "only inside Excessive Rainfall areas" asks for a rainfall layer when none is on', /Turn on a WPC Excessive Rainfall layer/.test(await page.locator('[data-within-count=burn-2024]').innerText()));
await page.selectOption('[data-within=burn-2024]', ''); await page.waitForTimeout(300);
await page.click('#msApply'); await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 120000 });
const g = await ev(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); return NS.legendEntries(m.mapState).map(e => e.title + ' · ' + e.sub); });
check('graphic legend lists both years', g.some(t => /^2025 BURN SCARS · wildfires 1,000\+ acres/.test(t)) && g.some(t => /^2024 BURN SCARS · wildfires 100\+ acres/.test(t)), g);
const b64 = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'jpeg', scale: 0.5 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
writeFileSync(process.env.SHOT || '/tmp/burnscars.jpg', Buffer.from(b64, 'base64'));
console.log('Only inside excessive rainfall areas');
const box = (w, s2, e, n) => ({ type: 'Polygon', coordinates: [[[w, s2], [e, s2], [e, n], [w, n], [w, s2]]] });
const u = await ev(async b => {
  const st = NS.defaultMapState('West'), d = await NS.Providers.find(p => p.id === 'burn-2025').fetch({}), p = NS.Providers.find(x => x.id === 'burn-2025');
  st.layers['burn-2025'] = { on: true, within: 'ero' }; st.layerData['burn-2025'] = { fetchedAt: 1, data: d }; st.layerOrder = ['burn-2025'];
  const none = NS.visibleData(st, p);
  st.layers['ero-d1'] = { on: true }; st.layerData['ero-d1'] = { fetchedAt: 2, data: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: b, properties: { dn: 2 } }] } }; st.layerOrder.unshift('ero-d1');
  const v = NS.visibleData(st, p), names = v.features.map(f => f.properties.poly_IncidentName.toUpperCase());
  const outside = v.features.filter(f => { let ok = false; (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).forEach(P => P[0].forEach(([x, y]) => { if (x >= b.coordinates[0][0][0] && x <= b.coordinates[0][1][0] && y >= b.coordinates[0][0][1] && y <= b.coordinates[0][2][1]) ok = true; })); return !ok; }).length;
  st.layers['burn-2025'].within = undefined;
  return { none: none.features.length, n: v.features.length, of: d.features.length, names, outside, lg: NS.legendEntries(Object.assign(st, { layers: Object.assign(st.layers, { 'burn-2025': { on: true, within: 'ero' } }) })).map(e => e.title + ' · ' + e.sub), all: NS.visibleData(Object.assign({}, st, { layers: Object.assign({}, st.layers, { 'burn-2025': { on: true } }) }), p).features.length };
}, box(-119.2, 33.6, -117.6, 34.6));
console.log('   ', JSON.stringify({ ...u, names: u.names.slice(0, 8) }));
check('no rainfall area on the map → no burn scars shown', u.none === 0);
check('SoCal rainfall box keeps only scars touching it (incl. Palisades and Eaton)', u.n > 0 && u.n < 60 && u.names.some(n => /PALISADES/.test(n)) && u.names.some(n => /EATON/.test(n)) && u.outside === 0, u.names);
check('legend says the scars are limited to excessive rainfall areas', u.lg.some(t => /^2025 BURN SCARS · .*inside excessive rainfall areas$/.test(t)), u.lg);
check('turning the option off shows every scar again', u.all === u.of);
console.log("Today's Risks: burn scars on the flash-flooding map");
await page.route('**/hazards/wpc_precip_hazards/MapServer/0/query**', r => r.fulfill({ json: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: box(-119.2, 33.6, -117.6, 34.6), properties: { dn: 2, outlook: 'Slight' } }] }, headers: { 'access-control-allow-origin': '*' } }));
await page.evaluate(() => { location.hash = '#/data/today'; }); await page.waitForSelector('#trCount', { timeout: 120000 });
await page.click('#trNone'); await page.check('[data-risk-cb="ero-d1"]');
check('burn scar option offered when flash flooding is selected, on by default', await page.locator('#trBurns').isChecked());
await page.click('#trCreate'); await page.waitForSelector('#workspace canvas', { timeout: 90000 });
await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 120000 });
const t = await ev(() => { const st = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame').mapState; return { order: st.layerOrder, within: ['burn-2025', 'burn-2024'].map(id => st.layers[id] && st.layers[id].within), shown: ['burn-2025', 'burn-2024'].map(id => NS.visibleData(st, NS.Providers.find(p => p.id === id)).features.length), lg: NS.legendEntries(st).map(e => e.title) }; });
console.log('   ', JSON.stringify(t));
check('flash-flooding map has both burn layers above the rainfall area, limited to it', t.order.indexOf('ero-d1') < t.order.indexOf('burn-2025') && t.within.join() === 'ero,ero' && t.shown[0] > 0, t);
check('legend: rainfall risk plus burn scars', t.lg.some(x => /SLIGHT/.test(x)) && t.lg.some(x => /2025 BURN SCARS/.test(x)), t.lg);
await page.unroute('**/hazards/wpc_precip_hazards/MapServer/0/query**');
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
