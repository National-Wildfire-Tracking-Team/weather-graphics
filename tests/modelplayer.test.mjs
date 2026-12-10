import { launch, check, summary } from './lib.mjs';
// Map Studio model player (WeatherWise-style): Model / field / run pickers, valid-time pill, valid-time ticks, City values that follow
// every frame (from the AWS frame's own values) and are re-read from the exact grid when a step is picked. Live AWS data.
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
await page.setViewportSize({ width: 1600, height: 900 });
await page.click('#nav a[data-r=new]'); await page.click('text=Full HD 1920 × 1080'); await page.waitForSelector('#workspace canvas');
await page.click('.ptabs button:has-text("Add")'); await page.click('#addModelData'); await page.waitForSelector('#mdRun option:has-text("Latest complete")', { state: 'attached', timeout: 60000 });
await page.selectOption('#mdField', 'qpf'); await page.selectOption('#mdRegion', 'Southeast');
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] .btn.primary'); await page.waitForSelector('dialog[aria-label="Add HRRR / RRFS / GFS data"]', { state: 'detached', timeout: 120000 });
await page.click('#editMapBtn'); await page.waitForSelector('#mapStudio #msMap .mapboxgl-canvas', { timeout: 30000 }); await page.waitForTimeout(3000);
await page.waitForSelector('#loopPlay-model-hrrr-qpf:not([disabled])', { timeout: 60000 });
const pill = await page.locator('#msValid').innerText();
check('valid-time pill on the map: "M/D/YYYY h:mm AM (+Nh)"', /^\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d\d [AP]M \(\+\d+h\)$/.test(pill), pill);
const ticks = await ev(() => [...document.querySelectorAll('#msTimeline .tl-ticks span')].map(s => s.textContent));
check('slider ticks are valid local times (7p, 1a, day names)', ticks.length > 3 && ticks.every(t => /^(\d{1,2}[ap]|[A-Z]{3}|\d{1,2} [A-Z]{3})$/.test(t)), ticks);
check('Model / field / run pickers on the player', await ev(() => ['data-tl-model', 'data-tl-field', 'data-tl-run'].every(a => document.querySelector('#msTimeline [' + a + ']'))));
await page.check('[data-tl-cities]');
await page.waitForFunction(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').length >= 5, null, { timeout: 60000 });
await page.waitForTimeout(4000);   // exact re-read after the frame values
const c1 = await ev(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').map(f => [f.properties.valueNote.split(' · ')[0], f.properties.label]));
console.log('   ', JSON.stringify(c1.slice(0, 8)));
check('City values: every visible city gets the amount with units', c1.length >= 5 && c1.every(([, l]) => /^\d+(\.\d)?"$/.test(l)), c1.length);
const f0 = await ev(() => NS.MapStudio.current.state.layerData['model-hrrr-qpf'].data.meta.fhr);
await page.selectOption('[data-loop-every=model-hrrr-qpf]', '1');
await page.click('button[aria-label="Next forecast hour"]');
await page.waitForFunction(f => NS.MapStudio.current.state.features.features.filter(x => x.properties.kind === 'value').every(x => x.properties.valueNote.includes(' · F' + String(f + 1).padStart(2, '0') + ' · ')), f0, { timeout: 90000 });
check('City values follow the hour', true);
check('each new frame carries its own values (no extra download per frame)', await ev(() => typeof NS.MapStudio.current.state.layerData['model-hrrr-qpf'].data.sample === 'function'));
await page.click('#loopPlay-model-hrrr-qpf'); const seen = new Set(); const t0 = Date.now();
while (Date.now() - t0 < 40000 && seen.size < 4) { seen.add(await ev(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value')[0].properties.valueNote.split(' · ')[2])); await page.waitForTimeout(300); }
await page.click('#loopPlay-model-hrrr-qpf');
check('while playing, the city values change with every frame', seen.size >= 4, [...seen]);
await page.selectOption('[data-tl-field]', 'temp');
await page.waitForFunction(() => { const s = NS.MapStudio.current.state; return s.layers['model-hrrr-temp'] && s.layers['model-hrrr-temp'].on && !s.layers['model-hrrr-qpf'].on && s.layerData['model-hrrr-temp']; }, null, { timeout: 90000 });
await page.waitForFunction(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').every(f => f.properties.valueOf === 'model-hrrr-temp' && /°$/.test(f.properties.label)), null, { timeout: 60000 });
check('field picker swaps the layer (same run and hour); city values switch to °F', true);
const acc = await ev(async () => { const d = NS.MapStudio.current.state.layerData['model-hrrr-temp'].data, m = d.meta, fld = await NS.Models.loadField(m.model, m.field, m.run, m.fhr, m.min); const pts = NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').map(f => f.geometry.coordinates);
  return pts.map(([x, y]) => [d.sample(x, y), NS.Models.value(fld, x, y)]).filter(([a, b]) => !isNaN(a) && !isNaN(b)).map(([a, b]) => Math.abs(a - b)); });
console.log('    frame vs exact grid, max difference (°F):', Math.max(...acc).toFixed(3));
check('frame values match the exact grid closely (≤ 1.5 °F)', acc.length && Math.max(...acc) <= 1.5, acc);

await page.selectOption('[data-tl-model]', 'gfs');
await page.waitForFunction(() => { const s = NS.MapStudio.current.state; return s.layers['model-gfs-temp'] && s.layers['model-gfs-temp'].on && s.layerData['model-gfs-temp'] && !s.layers['model-hrrr-temp'].on; }, null, { timeout: 120000 });
check('model picker switches HRRR → GFS', await ev(() => document.querySelector('[data-tl-model]').value === 'gfs'));
await page.screenshot({ path: process.env.SHOT || '/tmp/player.png' });
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
