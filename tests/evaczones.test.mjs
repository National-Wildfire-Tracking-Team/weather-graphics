import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
// Evacuation zones layer: Cal OES California Active Evacuation Zones + FEMA IPAWS evacuation alerts (alert polygons). Live data.
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
console.log('Evacuation zones provider');
const r = await ev(async () => {
  const p = NS.Providers.find(x => x.id === 'evac-zones');
  const both = await p.fetch({}), ca = await p.fetch({ src: 'caloes' }), ip = await p.fetch({ src: 'ipaws' });
  const raw = await (await fetch('https://services.arcgis.com/BLN4oKB0N1YSgvY8/arcgis/rest/services/CA_EVACUATIONS_CalOESHosted_view/FeatureServer/0/query?where=STATUS%20IS%20NOT%20NULL&outFields=EDIT_DATE,EditDate&returnGeometry=false&f=json')).json(), count = { count: raw.features.filter(f => { const t = f.attributes.EDIT_DATE || f.attributes.EditDate; return !t || t >= Date.now() - 30 * 86400000; }).length, stale: raw.features.length };
  const props = both.features.map(f => f.properties);
  return { mode: p.mode, staleNote: both.stale || '', staleN: count.stale - count.count, unconf: !!p.unconfigured, group: p.group + '/' + p.product, n: both.features.length, ca: ca.features.length, ip: ip.features.length, arc: count.count,
    srcs: [...new Set(props.map(q => q.src))], lg: [...new Set(props.map(q => q.lgTitle + '|' + q.color))], caOnly: ca.features.every(f => f.properties.src === 'Cal OES'), ipOnly: ip.features.every(f => f.properties.src === 'FEMA IPAWS'),
    ipExp: ip.features.every(f => Date.parse(f.properties.sent) > Date.now() - 48 * 3600000 && f.properties.lgSub === 'FEMA IPAWS alerts, last 48 h'), sample: ip.features.slice(0, 3).map(f => f.properties.sender + ' · ' + f.properties.headline), geom: both.features.every(f => /Polygon/.test(f.geometry.type)) };
});
console.log('   ', JSON.stringify(r));
check('configured (no longer "Not configured"), under Fire incidents → Evacuations', r.mode === 'geojson' && !r.unconf && r.group === 'Fire incidents/Evacuations', r.group);
check('Cal OES: every zone updated in the last 30 days is mapped', r.ca === r.arc && r.caOnly, { ca: r.ca, arcgis: r.arc });
check('never-cleared zones (30+ days old) are left out and counted', r.staleN === 0 ? !r.staleNote : new RegExp('^' + r.staleN + ' Cal OES zones? not updated in 30\\+ days left out').test(r.staleNote), r.staleNote);
check('FEMA IPAWS: evacuation alert areas (own polygons) sent in the last 48 h (default)', r.ipOnly && r.ipExp, r.sample);
check('both sources together', r.n === r.ca + r.ip && r.geom);
check('colors by status: order red, warning yellow, shelter purple', r.lg.every(x => ['EVACUATION ORDER|#E8202A', 'EVACUATION WARNING|#FFC21A', 'SHELTER IN PLACE|#B565F0'].includes(x)), r.lg);
console.log('Map Studio');
await page.click('#nav a[data-r=new]'); await page.click('.subtabs a[data-sub=map]'); await page.waitForSelector('#createMap');
await page.selectOption('#mapRegion', 'West'); await page.click('#createMap'); await page.waitForSelector('#mapStudio #msMap .mapboxgl-canvas', { timeout: 30000 }); await page.waitForTimeout(3000);
for (let k = 0; k < 20 && !(await page.locator('#lyr-evac-zones').isVisible()); k++) { await page.evaluate(() => { const i = document.getElementById('lyrFilter'); if (i) { i.value = 'evac'; i.dispatchEvent(new Event('input')); } }); await page.waitForTimeout(500); }
await page.check('#lyr-evac-zones'); await page.waitForFunction(() => NS.MapStudio.current.state.layerData['evac-zones'], null, { timeout: 90000 });
await page.waitForSelector('[data-evac-count]');
const tag = await page.locator('[data-evac-count]').innerText(); console.log('   ', tag);
check('layer row shows how many zones / alert areas', /Cal OES zones|IPAWS alert areas|No active evacuation zones/.test(tag), tag);
await page.selectOption('[data-evac-src]', 'caloes'); await page.waitForFunction(() => { const d = NS.MapStudio.current.state.layerData['evac-zones']; return d && d.data.features.every(f => f.properties.src === 'Cal OES') && NS.MapStudio.current.state.layers['evac-zones'].src === 'caloes'; }, null, { timeout: 90000 });
check('Sources picker re-fetches and is stored with the layer', true);
check('color pickers for order / warning / shelter (defaults red / yellow / purple)', await ev(() => ['order', 'warning', 'shelter'].map(k => document.querySelector('[data-evac-color=' + k + ']').value).join()) === '#e8202a,#ffc21a,#b565f0');
await page.locator('[data-evac-color=warning]').evaluate(e => { e.value = '#ff7a00'; e.dispatchEvent(new Event('input', { bubbles: true })); });
const rc = await ev(() => { const s = NS.MapStudio.current.state, fs = s.layerData['evac-zones'].data.features; return { cfg: s.layers['evac-zones'].colors, warn: [...new Set(fs.filter(f => f.properties.evac === 'warning').map(f => f.properties.fill))], order: [...new Set(fs.filter(f => f.properties.evac === 'order').map(f => f.properties.fill))] }; });
check('changing the warning color recolors warnings only and is stored with the layer', rc.cfg.warning === '#ff7a00' && rc.warn.every(c => c === '#ff7a00') && rc.order.every(c => c === '#E8202A'), rc);
await page.click('#msApply'); await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 120000 });
const g = await ev(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); return NS.legendEntries(m.mapState).map(e => e.title + ' · ' + e.sub); });
check('graphic legend lists the statuses on the map', r.ca === 0 || g.some(t => /^EVACUATION (ORDER|WARNING) · Cal OES zones/.test(t)), g);
const b64 = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'jpeg', scale: 0.5 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
writeFileSync(process.env.SHOT || '/tmp/evac.jpg', Buffer.from(b64, 'base64'));
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
