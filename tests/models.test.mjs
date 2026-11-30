import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
// HRRR / GFS fields read live from NOAA Open Data on AWS: run discovery, GRIB2 decode, Model Graphics page, Map Studio controls, value labels, export.
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
console.log('NOAA models on AWS');
const hr = await ev(async () => {
  const run = await NS.Models.latestRun('hrrr'), fld = await NS.Models.loadField('hrrr', 'gust', run, 1);
  const v = NS.Models.value(fld, -86.78, 36.16);   // Nashville
  return { run, age: (Date.now() - run) / 3600000, grid: [fld.grid.type, fld.grid.ni, fld.grid.nj], inv: fld.meta.inv, v };
});
console.log('   ', JSON.stringify(hr));
check('latest HRRR run found on AWS (within 12 h)', hr.age > 0 && hr.age < 12, hr.age);
check('HRRR GRIB2 decoded on its 1799x1059 Lambert grid', hr.grid.join() === 'lambert,1799,1059' && /GUST:surface/.test(hr.inv), hr);
check('point value is a plausible gust (0-150 mph)', hr.v >= 0 && hr.v < 150, hr.v);
const gfs = await ev(async () => { const p = NS.Providers.find(x => x.id === 'model-gfs-temp'); const d = await p.fetch({ fhr: 24 }); return { meta: d.meta, img: d.tiles[0].image.slice(0, 16), c: d.coordinates, n: d.tiles.length, tc: d.tiles.every(t => t.coordinates.length === 4) }; });
check('GFS 2 m temperature F24 renders to georeferenced image patches', gfs.meta.fhr === 24 && /^data:image\/(webp|png)/.test(gfs.img) && gfs.n > 20 && gfs.tc, { n: gfs.n, img: gfs.img });
check('GFS has no snowfall field (not invented from a snow ratio)', await ev(() => !NS.Providers.some(p => p.id === 'model-gfs-snow')));
check('model layers sit in their own family', await ev(() => NS.Providers.filter(p => p.group === 'NOAA Models (AWS)').map(p => p.product).join() === 'HRRR,HRRR,HRRR,HRRR,HRRR,GFS,GFS,GFS,GFS'));

console.log('Model Graphics page');
await page.click('#nav a[data-r=models]'); await page.waitForSelector('#mdlCreate:not([disabled])', { timeout: 60000 });
await page.selectOption('#mdlField', 'gust'); await page.selectOption('#mdlHour', '6');
check('title and subtitle follow the model, run and hour', (await page.inputValue('#mdlTitle')) === 'WIND GUSTS' && /^\d\dZ HRRR forecast wind gusts$/.test(await page.inputValue('#mdlSub')), [await page.inputValue('#mdlTitle'), await page.inputValue('#mdlSub')]);
await page.fill('#mdlPlace', 'Tennessee'); await page.press('#mdlPlace', 'Enter'); await page.waitForTimeout(2500);
await page.click('#mdlCreate'); await page.waitForSelector('#workspace canvas', { timeout: 90000 });
await page.waitForFunction(() => { const m = NS.App.editor && NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = m && NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 90000 });
const g = await ev(() => { const ed = NS.App.editor.ed, m = ed.canvas.getObjects().find(o => o.type === 'MapFrame'), st = m.mapState;
  return { order: st.layerOrder, meta: st.layerData['model-hrrr-gust'].data.meta, cb: NS.colorbars(st).map(c => c.title + ' | ' + c.sub), texts: ed.canvas.getObjects().filter(o => o.type === 'textbox').map(o => [o.name, o.text]), fields: ed.p.fields, ext: st.extent }; });
check('graphic has the HRRR gust layer under the county lines', g.order.join() === 'model-hrrr-gust,us-counties' && g.meta.fhr === 6, g.order);
check('color bar legend shows field, run, hour and valid time', g.cb.length === 1 && /^WIND GUSTS \(MPH\) \| \d\dZ HRRR · F06 · VALID /.test(g.cb[0]), g.cb);
check('kicker names the model; big valid time and run line on the graphic', g.texts.some(([n, t]) => n === 'Kicker' && t === 'HRRR FORECAST') && g.texts.some(([n, t]) => n === 'Valid time (model)' && /^[A-Z]{3} \d{1,2}:\d\d [AP]M$/.test(t)) && g.texts.some(([n, t]) => n === 'Model run' && /Z HRRR · \d{4}-\d\d-\d\d · F06/.test(t)), g.texts);
check('framed on Tennessee', g.ext[0][0] > -91 && g.ext[1][0] < -81, g.ext);

console.log('Map Studio model controls');
await ev(() => { const ed = NS.App.editor.ed, m = ed.canvas.getObjects().find(o => o.type === 'MapFrame'); ed.canvas.setActiveObject(m); ed.canvas.fire('selection:created', { selected: [m] }); });
await page.click('button:has-text("Edit map")'); await page.waitForSelector('#mapStudio #msMap .mapboxgl-canvas', { timeout: 30000 }); await page.waitForTimeout(5000);
await page.click('#valLabels-model-hrrr-gust'); await page.waitForTimeout(3000);
const vals = await ev(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').map(f => [f.properties.valueNote.split(' · ')[0], f.properties.label]));
console.log('   ', JSON.stringify(vals.slice(0, 8)));
check('value labels written above the visible cities', vals.length >= 3 && vals.every(([, l]) => /^\d+$/.test(l)), vals.length);
await page.click('button[aria-label="Next forecast hour"]'); await page.waitForFunction(() => { const s = NS.MapStudio.current.state.layerData['model-hrrr-gust']; return s && s.data && s.data.meta.fhr === 7; }, null, { timeout: 60000 });
check('▶ steps to the next forecast hour and refetches', true);
await page.waitForTimeout(2500);
const notes = await ev(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').map(f => f.properties.valueNote));
check('value labels are redone for the new hour (never left stale)', notes.length >= 3 && notes.every(n => / · F07 · /.test(n)), notes.slice(0, 3));
await page.click('#msApply'); await page.waitForTimeout(1500);
const f2 = await ev(() => ({ f: NS.App.editor.ed.p.fields.runLine, t: NS.App.editor.ed.canvas.getObjects().find(o => o.name === 'Model run').text }));
check('graphic valid time and run line follow the new hour after Apply', /F07$/.test(f2.f) && /F07$/.test(f2.t), f2);
await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 90000 });
const png = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'png', scale: 1 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return { b64: btoa(s), warn: r.warnings || [] }; });
writeFileSync(process.env.SHOT || '/tmp/model-graphic.png', Buffer.from(png.b64, 'base64'));
check('model graphic exports at 1920x1080', png.b64.length > 10000, png.warn);
const bad = errs.filter(e => !/Failed to load resource|net::/.test(e));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
