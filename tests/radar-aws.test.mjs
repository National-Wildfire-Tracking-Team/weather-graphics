/* Radar from AWS (no IEM): MRMS 3-hour / 24-hour / 72-hour rainfall decoded in the browser straight from s3://noaa-mrms-pds,
   MRMS 2-minute frames (reflectivity, rate, 1-hour) for the editor's radar layers, and NEXRAD Level 3 station rainfall
   (DAA / DU3 / DTA) from the Unidata bucket. Real data; needs network. */
import { launch, check, summary } from './lib.mjs';
const { b, page, errs } = await launch();
const ev = (fn, arg) => page.evaluate(fn, arg);

for (const id of ['qpe3h', 'qpe24h', 'qpe72h']) {
  const r = await ev(async id => { const t0 = performance.now(); const fr = await NS.MRMS.listFrames(id, 6); const d = await NS.MRMS.decodeFile(fr[fr.length - 1].id);
    const px = d.canvas.getContext('2d').getImageData(0, 0, d.canvas.width, d.canvas.height).data; let wet = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) wet++;
    return { frames: fr.length, w: d.canvas.width, h: d.canvas.height, bounds: d.bounds.map(x => +x.toFixed(2)), ageMin: Math.round((Date.now() - d.time) / 60000), wet, ms: Math.round(performance.now() - t0) }; }, id).catch(e => ({ error: e.message }));
  console.log('   ', id, JSON.stringify(r));
  check(id + ': newest hourly file on AWS decoded (CONUS grid, Web Mercator image, recent)', !r.error && r.w === 2048 && r.h > 900 && r.bounds[0] < -129 && r.bounds[2] > -61 && r.ageMin < 150, r);
}
const sn = await ev(async () => { const s = await NS.MRMS.snapshot('qpe1h'); return { pieces: s.tiles.length, ok: s.tiles.every(t => /^data:image\/png/.test(t.image) && t.coordinates.length === 4), ageMin: Math.round((Date.now() - s.meta.valid) / 60000) }; }).catch(e => ({ error: e.message }));
check('editor snapshot of a 2-minute MRMS product (data-URL pieces, ≤ 15 min old)', !sn.error && sn.ok && sn.ageMin <= 15, sn);
check('editor radar layers are all AWS MRMS (no IEM)', await ev(() => NS.Providers.filter(p => p.group === 'NOAA Models (AWS)' ? false : /^radar-/.test(p.id)).every(p => p.mode === 'image' && p.mrms && !/iastate/.test(JSON.stringify(p.tiles || '')))));
check('Live Map mosaic (NEXRAD Level 3) offers reflectivity, rate, 1-h, 3-h and storm total rainfall', await ev(() => ['reflectivity', 'rate', 'rain1h', 'rain3h', 'rainTotal'].every(k => NS.LiveMap.State.MOSAIC_PRODUCTS.some(p => p[0] === k))));
check('single-station radar offers 1-h, 3-h and storm total rainfall', await ev(() => ['rain1h', 'rain3h', 'rainTotal'].every(k => NS.LiveMap.State.SITE_PRODUCTS.some(p => p[0] === k)) && NS.Nexrad.SITE_PRODUCTS.wsr88d.rain1h.code === 'DAA'));

// Station rainfall: decode DAA / DU3 / DTA for a few stations (a dry station returns a valid "no precipitation" scan).
const st = await ev(async () => {
  const all = await NS.Nexrad.loadStations(), out = [];
  for (const id of ['KTBW', 'KMLB', 'KAMX', 'KLIX', 'KHGX', 'KTLX']) {
    const site = all.find(s => s.id === id); if (!site || site.down) continue;
    for (const kind of ['rain1h', 'rain3h', 'rainTotal']) {
      try { const sc = await NS.Nexrad.listScans(site, kind, Date.now() - 3 * 3600000); const img = await NS.Nexrad.loadScan(sc[sc.length - 1].key); out.push({ id, kind, ok: true, noPrecip: !!img.noPrecip, code: img.productCode }); }
      catch (e) { out.push({ id, kind, ok: false, err: e.message }); }
    }
    if (out.filter(x => x.id === id && x.ok).length === 3) break;
  }
  return out;
});
console.log('   ', JSON.stringify(st));
const good = st.filter(x => x.ok);
check('station 1-h, 3-h and storm-total rainfall decode (codes 170 / 173 / 172)', ['rain1h', 'rain3h', 'rainTotal'].every(k => good.some(x => x.kind === k)) && good.every(x => [170, 172, 173].includes(x.code)), st);
check('no page errors', !errs.length, errs.slice(0, 3));
await b.close(); process.exit(summary() ? 1 : 0);
