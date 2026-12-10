import { launch, check, summary } from './lib.mjs';
// A model run is published one forecast hour at a time. Simulate the newest HRRR run being in progress (only F00-F01 on AWS):
// "Latest" must be the newest complete run, the in-progress run is offered with its missing hours disabled, and asking for
// a missing hour gives a clear message instead of "not on AWS yet".
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
// Find the real newest HRRR run that has F01, then pretend only F00-F01 of it exist.
const newest = await ev(async () => { const M = NS.Models.MODELS.hrrr, step = 3600000; let t = Math.floor(Date.now() / step) * step; for (let k = 0; k < 6; k++, t -= step) { const r = await fetch(M.bucket + M.file(t, 1) + '.idx', { headers: { Range: 'bytes=0-0' } }); if (r.ok) return t; } return null; });
const hh = new Date(newest).toISOString().slice(11, 13), ymd = new Date(newest).toISOString().slice(0, 10).replace(/-/g, '');
console.log('   pretending HRRR', ymd, hh + 'Z is in progress (F00-F01 only)');
await page.route(new RegExp('hrrr\\.' + ymd + '/conus/hrrr\\.t' + hh + 'z\\.wrfsfcf(\\d\\d)\\.grib2'), (r, req) => { const f = +/wrfsfcf(\d\d)/.exec(req.url())[1]; return f <= 1 ? r.continue() : r.fulfill({ status: 404, body: '', headers: { 'access-control-allow-origin': '*' } }); });
const s = await ev(async n => {
  const latest = await NS.Models.latestRun('hrrr'), av = await NS.Models.availableHours('hrrr', n), last = await NS.Models.availableHours('hrrr', latest);
  let err = ''; try { await NS.Models.loadField('hrrr', 'temp', n, 2); } catch (e) { err = e.message; }
  const p = NS.Providers.find(x => x.id === 'model-hrrr-temp'), d = await p.fetch({ fhr: 5 });
  const opts = NS.Models.runOptions(NS.ui.h, 'hrrr', 'latest').map(o => o.textContent), hrs = NS.Models.hourOptions(NS.ui.h, 'hrrr', n, 1).slice(0, 4).map(o => [o.textContent, o.disabled]);
  return { latest, avN: av, lastMax: last[last.length - 1], lastN: NS.Models.MODELS.hrrr.hours(latest).slice(-1)[0], err, fetched: d.meta.run, partial: NS.Models.partialRuns('hrrr'), opts, hrs };
}, newest);
console.log('   ', JSON.stringify(s));
check('the in-progress run reports F00-F01 published', s.avN.join() === '0,1', s.avN);
check('"Latest" is the newest complete run (all hours out), older than the in-progress one', s.latest < newest && s.lastMax === s.lastN, s);
check('in-progress run offered first, marked, then "Latest complete"', s.partial.includes(newest) && /in progress \(F00–F01 out\)/.test(s.opts[0]) && s.opts.some(o => /^Latest complete/.test(o)), s.opts.slice(0, 5));
check('hours not out yet are disabled and marked in the picker', s.hrs[1][1] === false && s.hrs[2][1] === true && /not out yet/.test(s.hrs[2][0]), s.hrs);
check('asking for F02 of the in-progress run explains what is out', /still being published: F00–F01 are out so far, F02 is not yet/.test(s.err), s.err);
check('"Latest" fetch of F05 works (complete run)', s.fetched === s.latest);
console.log('Add HRRR / RRFS / GFS dialog');
await page.click('#nav a[data-r=new]'); await page.click('text=Full HD 1920 × 1080'); await page.waitForSelector('#workspace canvas');
await page.click('.ptabs button:has-text("Add")'); await page.click('#addModelData'); await page.waitForSelector('#mdRun option:has-text("Latest complete")', { state: 'attached', timeout: 60000 });
await page.selectOption('#mdRun', String(newest)); await page.waitForTimeout(200);
check('picking the in-progress run moves the hour to one that is out, others disabled', await ev(() => { const s = document.getElementById('mdHour'); return +s.value <= 1 && [...s.options].filter(o => o.disabled).length > 10; }));
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] button:has-text("Cancel")');
const bad = errs.filter(x => !/Failed to load resource|net::|404/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
