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
await page.click('#msApply'); await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 120000 });
const g = await ev(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); return NS.legendEntries(m.mapState).map(e => e.title + ' · ' + e.sub); });
check('graphic legend lists both years', g.some(t => /^2025 BURN SCARS · wildfires 1,000\+ acres/.test(t)) && g.some(t => /^2024 BURN SCARS · wildfires 100\+ acres/.test(t)), g);
const b64 = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'jpeg', scale: 0.5 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
writeFileSync(process.env.SHOT || '/tmp/burnscars.jpg', Buffer.from(b64, 'base64'));
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
