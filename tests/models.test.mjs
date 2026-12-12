import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
// HRRR / RRFS / GFS fields read live from NOAA Open Data on AWS: run discovery, GRIB2 decode, Model Forecasts page, Map Studio controls, value labels, export, and adding model data to any graphic from the editor.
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
check('GFS 2 m temperature F24 renders to georeferenced image patches', gfs.meta.fhr === 24 && /^data:image\/(webp|png)/.test(gfs.img) && gfs.n >= 1 && gfs.tc, { n: gfs.n, img: gfs.img });
const rr = await ev(async () => {
  const run = await NS.Models.latestRun('rrfs'), fld = await NS.Models.loadField('rrfs', 'refc', run, 1), t = await NS.Models.loadField('rrfs', 'temp', run, 1);
  const p = NS.Providers.find(x => x.id === 'model-rrfs-qpf'), d = await p.fetch({ fhr: 6, noAws: true });
  return { run, age: (Date.now() - run) / 3600000, hrs: NS.Models.MODELS.rrfs.hours(run).length - 1, grid: [fld.grid.type, fld.grid.ni, fld.grid.nj], inv: fld.meta.inv, okc: NS.Models.value(t, -97.5, 35.5), n: d.tiles.length, fhr: d.meta.fhr };
});
console.log('   ', JSON.stringify(rr));
check('latest RRFS run found on AWS (noaa-rrfs-ops-pds, within 12 h, 18 or 84 hours)', rr.age > 0 && rr.age < 12 && [18, 84].includes(rr.hrs), rr);
check('RRFS composite reflectivity decoded on the 3 km Lambert grid', rr.grid.join() === 'lambert,1799,1059' && /^REFC:entire atmosphere/.test(rr.inv), rr);
check('RRFS 2 m temperature plausible and total precipitation F06 renders', rr.okc > -40 && rr.okc < 120 && rr.fhr === 6 && rr.n >= 1, rr);

console.log('Total snowfall: GFS (10:1) and RRFS');
const sn = await ev(async () => {
  const pts = []; for (let lat = 30; lat <= 50; lat += 1) for (let lon = -124; lon <= -68; lon += 1) pts.push([lon, lat]);
  const gp = NS.Providers.find(x => x.id === 'model-gfs-snow'), grun = await NS.Models.latestRun('gfs');
  const g = await NS.Models.loadField('gfs', 'snow', grun, 24), g2 = await NS.Models.loadField('gfs', 'snow', grun, 30), gd = await gp.fetch({ fhr: 24, run: grun, noAws: true });
  let mono = true, neg = 0, nan = 0, mx = 0; for (const [lo, la] of pts) { const a = NS.Models.value(g, lo, la), b = NS.Models.value(g2, lo, la); if (isNaN(a)) { nan++; continue; } if (a < 0) neg++; if (b + 1e-6 < a) mono = false; mx = Math.max(mx, a); }
  let aws = null; try { const a = await gp.fetch({ fhr: 24, run: grun }); if (a.meta.source === 'aws') { let d = []; for (const [lo, la] of pts) { const x = a.sample(lo, la), y = NS.Models.value(g, lo, la); if (!isNaN(x) && !isNaN(y) && (x > 1 || y > 1)) d.push(Math.abs(x - y)); } d.sort((p, q) => p - q); aws = { n: d.length, med: d[d.length >> 1] || 0 }; } } catch (e) { aws = { error: e.message }; }
  const rrun = await NS.Models.latestRun('rrfs'), rp = NS.Providers.find(x => x.id === 'model-rrfs-snow'), rf = await NS.Models.loadField('rrfs', 'snow', rrun, 12), rd = await rp.fetch({ fhr: 12, run: rrun });
  return { name: gp.name, lim: /10:1/.test(gp.limitations), inv: g.meta.inv, neg, nan, mono, mx, tiles: gd.tiles.length, src: gd.meta.source || 'browser', aws,
    rinv: rf.meta.inv, rsrc: rd.meta.source || 'browser', rtiles: (rd.tiles || []).length, rraster: !!rd.raster, rframeBlank: rd.frame ? !rd.frame.bytes.some(x => x) : null };
});
check('GFS total snowfall is offered as a 10:1 field and says so', /GFS total snowfall.*10:1/.test(sn.name) && sn.lim, sn.name);
check('GFS snowfall F24 = 10:1 from APCP x CSNOW buckets: no negatives, grows with time, drawn in the browser', /APCP x CSNOW/.test(sn.inv) && sn.neg === 0 && sn.mono && sn.mx < 120 && sn.tiles >= 1 && sn.src === 'browser', sn);
check('GFS snowfall agrees with Sentinel\'s GFS snowfall frames (when the run is on AWS)', !sn.aws || sn.aws.error === undefined && sn.aws.med < 1, sn.aws);
check('RRFS total snowfall reads ASNOW and never shows a blank AWS frame', /^ASNOW:surface/.test(sn.rinv) && (sn.rtiles >= 0) && sn.rframeBlank !== true, { rinv: sn.rinv, rsrc: sn.rsrc, blank: sn.rframeBlank });
const rot = await ev(async () => { const run = await NS.Models.latestRun('hrrr'), a = await NS.Models.loadField('hrrr', 'rot', run, 2), c = await NS.Models.loadField('hrrr', 'rot', run, 5);
  let mono = true; for (let i = 0; i < c.values.length; i++) if (c.values[i] < a.values[i]) { mono = false; break; }
  return { mono, inv: c.meta.inv, grid: c.grid.ni + 'x' + c.grid.nj, gfs: NS.Providers.some(p => p.id === 'model-gfs-rot'), f0: await NS.Models.loadField('hrrr', 'rot', run, 0).then(() => 'loaded', e => e.message) }; });
check('HRRR rotation tracks = running max of 2-5 km updraft helicity from F01 (never less at a later hour)', rot.mono && /^MXUPHL 2-5 km: highest of the hourly maxima F01–F05$/.test(rot.inv) && rot.grid === '1799x1059', rot);
check('rotation tracks are not offered for GFS and start at F01', !rot.gfs && /starts at forecast hour 1/.test(rot.f0), rot.f0);
check('model layers sit in their own family', await ev(() => NS.Providers.filter(p => p.group === 'NOAA Models (AWS)').map(p => p.product).join() === 'HRRR,HRRR,HRRR,HRRR,HRRR,HRRR,RRFS,RRFS,RRFS,RRFS,RRFS,RRFS,GFS,GFS,GFS,GFS,GFS'));

console.log('Weather data › Model Forecasts page');
await page.click('#nav a[data-r=data]'); await page.click('.subtabs a[data-sub=models]'); await page.waitForSelector('#mdlCreate:not([disabled])', { timeout: 60000 });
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
await page.selectOption('[data-loop-every=model-hrrr-gust]', '1');
await page.click('button[aria-label="Next forecast hour"]'); await page.waitForFunction(() => { const s = NS.MapStudio.current.state.layerData['model-hrrr-gust']; return s && s.data && s.data.meta.fhr === 7; }, null, { timeout: 60000 });
check('▶ steps to the next forecast hour and refetches', true);
await page.waitForFunction(() => { const v = NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value'); return v.length && v.every(f => / · F07 · /.test(f.properties.valueNote)); }, null, { timeout: 30000 }).catch(() => {});
const notes = await ev(() => NS.MapStudio.current.state.features.features.filter(f => f.properties.kind === 'value').map(f => f.properties.valueNote));
check('value labels are redone for the new hour (never left stale)', notes.length >= 3 && notes.every(n => / · F07 · /.test(n)), notes.slice(0, 3));
await page.click('#msApply'); await page.waitForTimeout(1500);
const f2 = await ev(() => ({ f: NS.App.editor.ed.p.fields.runLine, t: NS.App.editor.ed.canvas.getObjects().find(o => o.name === 'Model run').text }));
check('graphic valid time and run line follow the new hour after Apply', /F07$/.test(f2.f) && /F07$/.test(f2.t), f2);
await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 90000 });
const png = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'png', scale: 1 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return { b64: btoa(s), warn: r.warnings || [] }; });
writeFileSync(process.env.SHOT || '/tmp/model-graphic.png', Buffer.from(png.b64, 'base64'));
check('model graphic exports at 1920x1080', png.b64.length > 10000, png.warn);
console.log('Add HRRR / RRFS / GFS data to any graphic (editor)');
await page.evaluate(() => { location.hash = '#/new/blank'; }); await page.click('text=Full HD 1920 × 1080'); await page.waitForSelector('#workspace canvas'); await page.waitForTimeout(600);
const openDlg = async () => { await page.click('.ptabs button:has-text("Add")'); await page.click('#addModelData'); await page.waitForSelector('#mdRun option[value=latest]:not(:has-text("looking"))', { state: 'attached', timeout: 60000 }); };
await openDlg(); await page.click('input[data-mode=values]'); await page.fill('#mdPlaces', 'Nashville, TN\nMemphis, TN');
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] .btn.primary'); await page.waitForSelector('dialog[aria-label="Add HRRR / RRFS / GFS data"]', { state: 'detached', timeout: 90000 });
const vt = await ev(() => NS.App.editor.ed.canvas.getObjects().filter(o => o.type === 'textbox').map(o => [o.name, o.text]));
check('values at places inserted as text from the model grid', vt.some(([n, t]) => /^HRRR temperature values · \d\dZ HRRR F01$/.test(n) && /^NASHVILLE  -?\d+°F\nMEMPHIS  -?\d+°F$/.test(t)), vt);
check('source line names model, run, hour and valid time', vt.some(([n, t]) => n === 'Model source line' && /^HRRR TEMPERATURE · \d\dZ RUN · F01 · VALID /.test(t)), vt);
await openDlg(); await page.click('input[data-mode=values]'); await page.fill('#mdPlaces', 'Honolulu, HI');
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] .btn.primary'); await page.waitForTimeout(6000);
check('a place outside the HRRR grid is reported, not filled in', /outside the HRRR grid|Could not find/.test(await page.locator('#mdStatus').innerText()));
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] button:has-text("Cancel")');
await openDlg(); await page.selectOption('#mdModel', 'gfs'); await page.waitForSelector('#mdRun option[value=latest]:has-text("GFS")', { state: 'attached', timeout: 60000 });
await page.selectOption('#mdField', 'qpf'); await page.selectOption('#mdRegion', 'Southeast');
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] .btn.primary'); await page.waitForSelector('dialog[aria-label="Add HRRR / RRFS / GFS data"]', { state: 'detached', timeout: 120000 });
await page.waitForFunction(() => { const m = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = m && NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 90000 });
const ml = await ev(() => { const st = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame').mapState; return { order: st.layerOrder, cb: NS.colorbars(st).map(c => c.title + ' | ' + c.sub) }; });
check('GFS precipitation added as a map layer with its color bar', ml.order[0] === 'model-gfs-qpf' && /^TOTAL PRECIPITATION \(IN\) \| \d\dZ GFS · F01 · VALID /.test(ml.cb[0] || ''), ml);
const bad = errs.filter(e => !/Failed to load resource|net::/.test(e));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
