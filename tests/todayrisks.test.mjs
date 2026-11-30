import { launch, check, summary } from './lib.mjs';
// Today's Risks: live Day 1 outlooks + current warnings; panels and combined graphics. Live sources may have no risk today or fail
// (both are valid states), so stubbed SPC/ERO data guarantees risks to build from, and the rest stays live.
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
const poly = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 4, y], [x + 4, y + 3], [x, y + 3], [x, y]]] });
// Stub two products at the provider level so the test does not depend on today's weather.
await ev(([a, c]) => {
  const fc = fs => ({ type: 'FeatureCollection', features: fs });
  NS.Providers.find(p => p.id === 'spc-d1-overview').fetch = async () => fc([{ type: 'Feature', geometry: a, properties: { dn: 2, label: 'TSTM', fill: '#C1E9C1', stroke: '#55BB55' } }, { type: 'Feature', geometry: c, properties: { dn: 4, label: 'SLGT', fill: '#FFE066', stroke: '#DDAA00' } }]);
  NS.Providers.find(p => p.id === 'ero-d1').fetch = async () => fc([{ type: 'Feature', geometry: c, properties: { dn: 1, outlook: 'Marginal', fill: '#6BE36B', stroke: '#2AA52A' } }]);
}, [poly(-100, 33), poly(-92, 34)]);
console.log("Today's Risks");
await page.click('#nav a[data-r=data]'); await page.waitForSelector('.subtabs a[data-sub=today].on');
check("Today's Risks is the first Weather data sub-tab", (await page.$$eval('.subtabs a', e => e.map(x => x.dataset.sub)))[0] === 'today');
await page.waitForSelector('#trCount', { timeout: 120000 });
const rows = await page.$$eval('#trList tr[data-risk]', e => e.map(r => [r.dataset.risk, r.querySelector('td:nth-child(3)').innerText]));
console.log('   ', JSON.stringify(rows));
check('every product shows a state (risk, none, or failed), never blank', rows.length === 14 && rows.every(([, t]) => t && !/Loading/.test(t)), rows);
const spc = rows.find(r => r[0] === 'spc-d1-overview')[1];
check('SPC categorical lists SLIGHT and ignores general thunder', /SLIGHT/i.test(spc) && !/THUNDER|TSTM/i.test(spc), spc);
check('products with a risk are pre-ticked', await ev(() => document.querySelector('[data-risk-cb="spc-d1-overview"]').checked && document.querySelector('[data-risk-cb="ero-d1"]').checked));
// Only the two stubbed risks, panels
await page.click('#trNone'); await page.check('[data-risk-cb="spc-d1-overview"]'); await page.check('[data-risk-cb="ero-d1"]');
check('selection summary names the risks', /2 risks: Severe thunderstorms, Flash flooding/.test(await page.locator('#trSel').innerText()));
await page.click('#trCreate'); await page.waitForSelector('#workspace canvas', { timeout: 60000 });
await page.waitForFunction(() => NS.App.editor && NS.App.editor.ed.canvas.getObjects().filter(o => o.type === 'MapFrame').every(m => (NS.mapImages.get(m.id) || {}).status === 'ok'), null, { timeout: 120000 });
const g = await ev(() => { const os = NS.App.editor.ed.canvas.getObjects(); return { maps: os.filter(o => o.type === 'MapFrame').map(m => ({ w: Math.round(m.width), layers: m.mapState.layerOrder, leg: NS.legendEntries(m.mapState).map(e => e.title) })), titles: os.filter(o => /^Panel title/.test(o.name)).map(o => o.text), title: (os.find(o => o.name === 'Title') || {}).text }; });
console.log('   ', JSON.stringify(g));
check('two side-by-side panels, one risk each', g.maps.length === 2 && g.maps[0].w < 1000 && g.maps[0].layers.includes('ero-d1') && g.maps[1].layers.includes('spc-d1-overview') && g.maps.every(m => m.layers.length === 1 || !m.layers.some(l => l !== m.layers[m.layers.length - 1] && /^(spc|ero)/.test(l))), g.maps);
check('panel titles and graphic title', g.titles.join('|') === 'FLASH FLOODING|SEVERE THUNDERSTORMS' && /TODAY'S WEATHER RISKS/.test(g.title), g);
check('each panel has its own legend', g.maps.every(m => m.leg.length >= 1), g.maps.map(m => m.leg));
// Combined
await page.click('#backBtn'); await page.evaluate(() => { location.hash = '#/data/today'; }); await page.waitForSelector('#trCount', { timeout: 120000 });
await ev(() => {});
await page.click('#trNone'); await page.check('[data-risk-cb="spc-d1-overview"]'); await page.check('[data-risk-cb="ero-d1"]'); await page.selectOption('#trLayout', 'combined');
await page.click('#trCreate'); await page.waitForSelector('#workspace canvas', { timeout: 60000 });
const c = await ev(() => { const ms = NS.App.editor.ed.canvas.getObjects().filter(o => o.type === 'MapFrame'); return ms.map(m => ({ w: Math.round(m.width), layers: m.mapState.layerOrder })); });
check('combined: one full-frame map with flooding drawn under severe', c.length === 1 && c[0].w === 1920 && c[0].layers.indexOf('ero-d1') < c[0].layers.indexOf('spc-d1-overview'), c);
const bad = errs.filter(x => !/Failed to load resource|net::|HTTP \d+|CORS/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
