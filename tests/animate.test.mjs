import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
// Animations: combine an alert still + an HRRR loop (live AWS) into MP4 (ffprobe-checked) and GIF; city values follow each hour.
const OUT = process.env.OUTDIR || '/tmp';
const poly = { type: 'Polygon', coordinates: [[[-90.2, 35.0], [-85.6, 35.0], [-85.6, 36.6], [-90.2, 36.6], [-90.2, 35.0]]] };
const WIND = { id: 'w1', type: 'Feature', geometry: poly, properties: { id: 'w1', event: 'Wind Advisory', severity: 'Minor', senderName: 'NWS Nashville TN', sent: '2026-11-29T12:51:00-06:00', ends: '2026-11-30T18:00:00-06:00', expires: '2026-11-30T18:00:00-06:00', areaDesc: 'Davidson; Williamson', geocode: { UGC: ['TNZ027'] }, affectedZones: [], headline: 'Wind Advisory issued November 29 at 12:51PM CST until November 30 at 6:00PM CST by NWS Nashville TN',
  description: '* WHAT...South winds 20 to 30 mph with gusts up to 45 mph.\n\n* WHERE...Middle Tennessee.\n\n* WHEN...From 9 AM to 6 PM CST Sunday.\n\n* IMPACTS...Gusty winds will blow around unsecured objects.', instruction: 'Use extra caution when driving.' } };
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
await page.route('https://api.weather.gov/alerts/active**', r => r.fulfill({ json: { type: 'FeatureCollection', features: [WIND] }, headers: { 'access-control-allow-origin': '*' } }));
console.log('Making the two graphics');
const ids = await ev(async () => {
  const brand = await NS.getBrand(), d = await NS.NWS.loadActive(), fc = await NS.NWS.build(d.alerts, { events: ['Wind Advisory'] }, null);
  const a = await NS.Templates.alertGraphic(brand, { look: 'regional', title: 'WIND ADVISORY', subtitle: 'Sunday 9 AM – 6 PM', style: 'regional', extent: [[-91, 34.5], [-85, 37]], projection: 'mercator', filter: { events: ['Wind Advisory'] }, data: fc });
  a.name = 'Wind advisory still'; await NS.Store.put('projects', a);
  const p = NS.Providers.find(x => x.id === 'model-hrrr-gust'), run = await NS.Models.latestRun('hrrr'), data = await p.fetch({ run, fhr: 1 });
  const m = await NS.Templates.modelGraphic(brand, { title: 'HRRR WIND GUSTS', subtitle: 'Forecast gusts', layerId: p.id, layerCfg: { run, fhr: 1 }, data, extent: [[-91, 34.5], [-85, 37]], style: 'regional', projection: 'mercator' });
  m.name = 'HRRR gust loop'; const mf = m.objects.find(o => o.type === 'MapFrame');
  // two city value labels, as "Label cities with values" makes them
  const fld = await NS.Models.loadField('hrrr', 'gust', run, 1);
  mf.mapState.features.features.push(...[['Nashville', -86.78, 36.16], ['Memphis', -90.05, 35.15]].map(([n, lon, lat]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { id: NS.uid('f'), kind: 'value', label: String(Math.round(NS.Models.value(fld, lon, lat))), labelSize: 24, labelColor: '#FFFFFF', valueOf: p.id, valueNote: n + ' · x' } })));
  await NS.Store.put('projects', m); return { a: a.id, m: m.id, run };
});
console.log('Per-hour values (NS.Export.modelHour)');
const vals = await ev(async id => { const p = await NS.Store.get('projects', id), src = NS.Export.gifSource(p), out = [];
  for (const h of [1, 4, 7]) { const q = await NS.Export.modelHour(p, src, h), st = q.objects.find(o => o.type === 'MapFrame').mapState, fld = await NS.Models.loadField('hrrr', 'gust', src.meta.run, h);
    out.push({ h, labels: st.features.features.filter(f => f.properties.kind === 'value').map(f => f.properties.label), expect: [[-86.78, 36.16], [-90.05, 35.15]].map(([lo, la]) => String(Math.round(NS.Models.value(fld, lo, la)))), run: q.fields.runLine }); }
  return out; }, ids.m);
console.log('   ', JSON.stringify(vals));
check('city values are re-read for each hour (match that hour\'s grid)', vals.every(v => v.labels.join() === v.expect.join()) && vals.every(v => new RegExp('F0' + v.h + '$').test(v.run)), vals);
console.log('Animations page');
await page.click('#nav a[data-r=animate]'); await page.click('#seqNew'); await page.waitForSelector('#seqEditor');
await page.fill('#seqName', 'Windy Sunday'); await page.press('#seqName', 'Tab');
for (const id of [ids.a, ids.m]) { await page.click('#seqAdd'); await page.click('[data-pick="' + id + '"]'); await page.click('dialog[aria-label="Add graphics"] .btn.primary'); await page.waitForSelector('[data-scene="' + (id === ids.a ? 0 : 1) + '"]'); }
const sc = await page.$$eval('[data-scene]', e => e.map(x => x.innerText.split('\n').slice(0, 2).join(' ')));
console.log('   ', JSON.stringify(sc));
check('alert graphic is a still, model graphic a model loop', /Still/.test(sc[0]) && /Model loop/.test(sc[1]), sc);
await page.selectOption('[data-to="1"]', '6'); await page.waitForTimeout(500);
await page.fill('#seqHold0', '2'); await page.press('#seqHold0', 'Tab'); await page.waitForTimeout(500);
check('length estimate shown', /Length about \d+\.\d s/.test(await page.locator('#seqTotal').innerText()), await page.locator('#seqTotal').innerText());
console.log('MP4');
await page.selectOption('#seqSize', '1280x720'); await page.click('#seqExport');
await page.waitForSelector('#seqResult, #seqOut .tag.err', { timeout: 400000 });
const res = await page.locator('#seqOut').innerText(); console.log('   ', res.split('\n').slice(0, 3).join(' | '));
const mp4 = await ev(async () => { const v = document.querySelector('#seqOut video'); const u8 = new Uint8Array(await (await fetch(v.src)).arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
writeFileSync(OUT + '/anim.mp4', Buffer.from(mp4, 'base64'));
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,width,height,nb_read_frames,avg_frame_rate:format=duration', '-of', 'json', OUT + '/anim.mp4']).toString());
const st = probe.streams[0], dur = +probe.format.duration; console.log('    ffprobe:', JSON.stringify({ ...st, dur }));
// expected: 2 s still + 0.5 s fade + 6 hours (5 x 0.6 s, last hour's 0.36 s blend, 1.5 s hold) = 7.37 s
check('MP4 is H.264, 1280x720, 30 fps', st.codec_name === 'h264' && st.width === 1280 && st.height === 720 && st.avg_frame_rate === '30/1', st);
check('length matches the scenes (~7.37 s)', Math.abs(dur - 7.37) < 0.15, dur);
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', OUT + '/anim.mp4', '-vf', 'select=eq(n\\,15)+eq(n\\,80)+eq(n\\,170),scale=640:-1,tile=3x1', '-frames:v', '1', OUT + '/anim-sheet.jpg']);
const means = execFileSync('python3', ['-I', '-c', `
import sys
from PIL import Image, ImageStat
im = Image.open(sys.argv[1]).convert('RGB'); w = im.width // 3
print(' '.join(str(round(sum(ImageStat.Stat(im.crop((i*w, 0, (i+1)*w, im.height))).mean)/3)) for i in range(3)))`, OUT + '/anim-sheet.jpg']).toString().trim().split(' ').map(Number);
check('frames from the still and the loop differ (scenes really change)', new Set(means).size >= 2, means);
check('download offered', await page.locator('#seqDownload').count() === 1);
console.log('GIF');
await page.selectOption('#seqFormat', 'gif'); await page.selectOption('#seqSize', '640x360'); await page.click('#seqExport');
await page.waitForSelector('#seqOut img, #seqOut .tag.err', { timeout: 400000 });   // the preview image sits below the result row
check('Animations GIF is verified from the file (every frame decoded, loops forever)', /^Verified: \d+ frames decoded · loops forever/.test(await page.locator('#seqVerified').innerText().catch(() => '')), await page.locator('#seqOut').innerText());
const gif = await ev(async () => { const v = document.querySelector('#seqOut img'); const u8 = new Uint8Array(await (await fetch(v.src)).arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
writeFileSync(OUT + '/anim.gif', Buffer.from(gif, 'base64'));
const g = JSON.parse(execFileSync('python3', ['-I', '-c', `
import sys, json
from PIL import Image, ImageSequence
im = Image.open(sys.argv[1]); d = [f.info.get('duration') for f in ImageSequence.Iterator(im)]
print(json.dumps({"size": im.size, "n": im.n_frames, "total": sum(d)}))`, OUT + '/anim.gif']).toString());
console.log('   ', JSON.stringify(g));
check('GIF 640x360 with still, fade and hour frames, ~7 s long', g.size.join() === '640,360' && g.n > 10 && Math.abs(g.total - 7370) < 400, g);
console.log('Editor "Animate" button');
await page.evaluate(id => { location.hash = '#/edit/' + id; }, ids.m); await page.waitForSelector('#animateBtn');
await page.click('#animateBtn'); await page.waitForSelector('#seqPick'); await page.click('dialog[aria-label="Add to an animation"] .btn.primary');
await page.waitForSelector('#seqEditor [data-scene="0"]', { timeout: 30000 });
check('"Animate" adds the open graphic to a new animation', /HRRR gust loop/.test(await page.locator('[data-scene="0"]').innerText()));
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
