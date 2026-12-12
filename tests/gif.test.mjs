import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
// Animated GIF export: encoder round-trip (decoded by Pillow), single-frame GIF of a plain graphic, and an HRRR forecast-hour loop (live AWS data).
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
const OUT = process.env.GIFDIR || '/tmp';
const save = async (name, blobExpr) => { const b64 = await ev(blobExpr); writeFileSync(OUT + '/' + name, Buffer.from(b64, 'base64')); return OUT + '/' + name; };
const toB64 = 'async blob => { const u8 = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); }';
// Pillow reads every frame back: frame count, size, durations, and the RGB of a few pixels per frame.
const pil = f => JSON.parse(execFileSync('python3', ['-I', '-c', `
import sys, json
from PIL import Image, ImageSequence
im = Image.open(sys.argv[1]); out = {"size": im.size, "n": im.n_frames, "loop": im.info.get("loop"), "frames": []}
for fr in ImageSequence.Iterator(im):
    c = fr.convert("RGBA"); out["frames"].append({"d": fr.info.get("duration"), "px": [c.getpixel((x, y)) for (x, y) in [(5, 5), (c.width // 2, c.height // 2), (c.width - 6, c.height - 6)]]})
print(json.dumps(out))`, f]).toString());

console.log('GIF encoder');
const p1 = await save('enc.gif', `(async () => { const w = 64, h = 40, mk = (r, g, bl, sq) => { const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const x = i % w, y = (i / w) | 0, s = sq && x > 20 && x < 40 && y > 10 && y < 30; d.set(s ? [255, 255, 255, 255] : [r, g, bl, 255], i * 4); } return d; };
  const blob = NS.Gif.encode([{ data: mk(200, 30, 30, false), delay: 300 }, { data: mk(200, 30, 30, true), delay: 300 }, { data: mk(20, 60, 200, true), delay: 1000 }], w, h); return (${toB64})(blob); })()`);
const e = pil(p1);
check('3 frames, 64x40, loops forever', e.n === 3 && e.size.join() === '64,40' && e.loop === 0, e);
check('frame durations kept (300, 300, 1000 ms)', e.frames.map(f => f.d).join() === '300,300,1000', e.frames.map(f => f.d));
const I = await ev(() => ({ bad: NS.Gif.inspect(new TextEncoder().encode('PNG....')).error }));
check('the GIF reader rejects a file that is not a GIF', /not a GIF/.test(I.bad), I);
const near = (a, c) => a.slice(0, 3).every((v, i) => Math.abs(v - c[i]) <= 8);
check('pixels decode to the right colors in every frame (incl. changed-rectangle frames)', near(e.frames[0].px[1], [200, 30, 30]) && near(e.frames[1].px[1], [255, 255, 255]) && near(e.frames[1].px[0], [200, 30, 30]) && near(e.frames[2].px[0], [20, 60, 200]) && near(e.frames[2].px[1], [255, 255, 255]), e.frames.map(f => f.px));

console.log('Single-frame GIF from the export dialog');
await page.click('#nav a[data-r=new]'); await page.click('text=Full HD 1920 × 1080'); await page.waitForSelector('#workspace canvas'); await page.waitForTimeout(600);
await ev(() => { NS.App.editor.ed.addText('GIF TEST'); NS.App.editor.ed.commit(); });
await page.click('#exportBtn'); await page.selectOption('select[aria-label=Format]', 'gif');
check('GIF options explain that a graphic without a model layer gives one frame', /has no HRRR \/ RRFS \/ GFS layer/.test(await page.locator('#gifOpts').innerText()));
await page.click('#renderPreview'); await page.waitForSelector('#gifFrames', { timeout: 60000 });
check('one-frame GIF is verified from the file itself', /^Verified: 1 frame decoded/.test(await page.locator('#gifVerified').innerText()), await page.locator('#gifVerified').innerText());
check('one-frame GIF at 960x540 (0.5x)', /^1 frame/.test(await page.locator('#gifFrames').innerText()) && /960 × 540/.test(await page.locator('dialog[aria-label=Export]').innerText()));
const dl = page.waitForEvent('download'); await page.click('#exportDownload'); const d = await dl;
check('downloads as .gif', /\.gif$/.test(d.suggestedFilename()), d.suggestedFilename());
await page.keyboard.press('Escape');

console.log('HRRR forecast loop');
await page.click('.ptabs button:has-text("Add")'); await page.click('#addModelData'); await page.waitForSelector('#mdRun option[value=latest]:not(:has-text("looking"))', { state: 'attached', timeout: 60000 });
await page.selectOption('#mdField', 'temp'); await page.selectOption('#mdRegion', 'Southeast');
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] .btn.primary'); await page.waitForSelector('dialog[aria-label="Add HRRR / RRFS / GFS data"]', { state: 'detached', timeout: 120000 });
await page.click('#exportBtn'); await page.selectOption('select[aria-label=Format]', 'gif');
await page.selectOption('#gifFrom', '1'); await page.selectOption('#gifTo', '3'); await page.selectOption('select[aria-label="Frame time"]', '750'); await page.selectOption('select[aria-label=Transition]', '0');
check('frame count shown before rendering (3 frames, up to 240 at 960×540)', /^3 frames \(up to 240 at 960×540\)/.test(await page.locator('#gifCount').innerText()), await page.locator('#gifCount').innerText());
check('frame limit follows the size (960×540 → 240, 1920×1080 → 72, no fixed 60 cap)', await page.evaluate(() => NS.Export.gifMaxFrames(960, 540) === 240 && NS.Export.gifMaxFrames(1920, 1080) === 72 && NS.Export.gifMaxFrames(1280, 720) === 162));
await page.click('#renderPreview'); await page.waitForSelector('#gifFrames', { timeout: 300000 });
check('3 hours F01–F03', /^3 hours, loops · F01–F03/.test(await page.locator('#gifFrames').innerText()), await page.locator('#gifFrames').innerText());
check('verified from the file: 3 frames decoded, 3.0 s loop, loops forever', /^Verified: 3 frames decoded · 3\.0 s loop · loops forever/.test(await page.locator('#gifVerified').innerText()), await page.locator('#gifVerified').innerText());
check('preview says it plays the exported GIF', /Playing the exported GIF: 3 frames, 3\.0 s per loop, loops forever/.test(await page.locator('#gifPlayNote').innerText()));
check('preview shows the file itself (a GIF blob, not a still)', await ev(async () => { const im = document.querySelector('dialog[aria-label=Export] img'); const bl = await (await fetch(im.src)).blob(); const u = new Uint8Array(await bl.arrayBuffer()); return bl.type === 'image/gif' && String.fromCharCode(...u.slice(0, 6)) === 'GIF89a'; }));
{ const hs = new Set(); const pim = page.locator('dialog[aria-label=Export] img'); for (let i = 0; i < 10; i++) { const buf = await pim.screenshot(); let x = 0; for (let k = 0; k < buf.length; k += 61) x = (x * 31 + buf[k]) >>> 0; hs.add(x); await page.waitForTimeout(350); }
  check('the preview plays the whole loop on screen (3 different frames seen)', hs.size >= 3, hs.size); }
await page.click('#gifFrameBox summary'); await page.waitForFunction(() => /Frame 1 \/ 3/.test(document.getElementById('gifFrameLabel').textContent), null, { timeout: 10000 });
const fr0 = await page.locator('#gifFrameCanvas').screenshot(); await page.fill('#gifFrameSlider', '2'); await page.waitForFunction(() => /Frame 3 \/ 3/.test(document.getElementById('gifFrameLabel').textContent), null, { timeout: 10000 });
check('Frame by frame steps through every frame (1 / 3 → 3 / 3, different image)', !fr0.equals(await page.locator('#gifFrameCanvas').screenshot()));
const f2 = await save('loop.gif', `(async () => { const src = document.querySelector('dialog[aria-label=Export] img').src; return (${toB64})(await (await fetch(src)).blob()); })()`);
const L = pil(f2);
check('Pillow reads 3 frames at 960x540 with 750/750/1500 ms', L.n === 3 && L.size.join() === '960,540' && L.frames.map(f => f.d).join() === '750,750,1500', { n: L.n, size: L.size, d: L.frames.map(f => f.d) });
const cmp = execFileSync('python3', ['-I', '-c', `
import sys
from PIL import Image, ImageSequence, ImageChops
fr = [f.convert("RGB") for f in ImageSequence.Iterator(Image.open(sys.argv[1]))]
print(ImageChops.difference(fr[0], fr[2]).getbbox() is not None)`, f2]).toString().trim();
check('first and last frames are different images', cmp === 'True', cmp);
const mapDiff = +execFileSync('python3', ['-I', '-c', `
import sys
from PIL import Image, ImageSequence, ImageChops, ImageStat
fr = [f.convert("RGB") for f in ImageSequence.Iterator(Image.open(sys.argv[1]))]
box = (fr[0].width // 8, fr[0].height // 6, fr[0].width // 2, fr[0].height * 2 // 3)   # inside the map, away from the legend and captions
print(round(sum(ImageStat.Stat(ImageChops.difference(fr[0].crop(box), fr[2].crop(box))).mean), 2))`, f2]).toString().trim();
check('the map itself changes from hour to hour (each frame renders its own hour, not a cached map)', mapDiff > 1, mapDiff);
console.log('Crossfade between hours');
await page.selectOption('select[aria-label=Transition]', '2'); await page.click('#renderPreview'); await page.waitForSelector('#gifFrames:has-text("crossfades")', { timeout: 300000 });
check('crossfade adds 2 blended frames between hours (3 hours → 7 frames)', /^3 hours, loops \(7 frames with crossfades\)/.test(await page.locator('#gifFrames').innerText()), await page.locator('#gifFrames').innerText());
const f3 = await save('loopx.gif', `(async () => { const src = document.querySelector('dialog[aria-label=Export] img').src; return (${toB64})(await (await fetch(src)).blob()); })()`);
const X = pil(f3);
check('timing: hour 300 ms, blends 225 ms each, last hour held 1.5 s (same 0.75 s per hour)', X.n === 7 && X.frames.map(f => f.d).join() === '300,230,230,300,230,230,1500' || X.frames.map(f => f.d).join() === '300,220,220,300,220,220,1500', X.frames.map(f => f.d));
const mid = execFileSync('python3', ['-I', '-c', `
import sys
from PIL import Image, ImageSequence, ImageChops, ImageStat
fr = [f.convert("RGB") for f in ImageSequence.Iterator(Image.open(sys.argv[1]))]
d = lambda a, b: sum(ImageStat.Stat(ImageChops.difference(a, b)).mean)
print(round(d(fr[0], fr[3]), 2), round(d(fr[0], fr[1]), 2), round(d(fr[1], fr[3]), 2))`, f3]).toString().trim().split(' ').map(Number);
check('in-between frame sits between the two hours (closer to each than they are to each other)', mid[1] < mid[0] && mid[2] < mid[0], mid);
console.log('Create GIF dialog');
await page.keyboard.press('Escape'); await page.waitForSelector('dialog[aria-label=Export]', { state: 'detached' });
await page.click('#gifBtn'); await page.waitForSelector('#gcFrom', { timeout: 30000 });
await page.waitForFunction(() => /^F\d\d · valid /.test(document.getElementById('gcCaption').textContent), null, { timeout: 60000 });
check('opens with a real preview of the first hour and its valid time', /^F01 · valid /.test(await page.textContent('#gcCaption')) && /^data:image\/jpeg/.test(await page.getAttribute('#gcPreview', 'src')), await page.textContent('#gcCaption'));
check('frame range shows both ends with valid times', /^Frame range: F01 · .+ → F\d\d · /.test(await page.textContent('#gcRange')), await page.textContent('#gcRange'));
const hrIdx = await ev(() => { const r = document.getElementById('gcFrom'); return +r.value; });
await page.fill('#gcTo', String(hrIdx + 2)); await page.dispatchEvent('#gcTo', 'input');
check('dragging the end handle updates the count (Generate GIF (3 frames))', (await page.textContent('#gcGenerate')) === 'Generate GIF (3 frames)', await page.textContent('#gcGenerate'));
check('preview follows the handle you moved (F03)', await page.waitForFunction(() => /^F03 · valid /.test(document.getElementById('gcCaption').textContent), null, { timeout: 60000 }).then(() => true, () => false));
await page.selectOption('#gcSpeed', '250'); await page.selectOption('#gcHold', '0'); await page.selectOption('#gcSize', '640');
check('speed, pause and size are reflected before rendering (640×360, about 0.8 s per loop)', /^640×360 · about 0\.8 s per loop/.test(await page.textContent('#gcNote')), await page.textContent('#gcNote'));
await page.selectOption('#gcStep', '2');
check('every 2nd frame keeps both ends (F01, F03 → 2 frames)', (await page.textContent('#gcGenerate')) === 'Generate GIF (2 frames)', await page.textContent('#gcGenerate'));
await page.selectOption('#gcStep', '1');
await page.click('#gcGenerate'); await page.waitForSelector('#gcVerified, #gcError', { timeout: 300000 });
check('generates and verifies the GIF from the file (3 frames decoded, loops forever)', /^Verified: 3 frames decoded · loops forever/.test(await page.textContent('#gcVerified').catch(() => '')), await page.locator('#gcResult').innerText());
check('the preview now plays the GIF itself', /^blob:/.test(await page.getAttribute('#gcPreview', 'src')) && /^Playing the GIF: F01 → F03/.test(await page.textContent('#gcCaption')));
const f4 = await save('creator.gif', `(async () => (${toB64})(await (await fetch(document.getElementById('gcPreview').src)).blob()))()`);
const C4 = pil(f4);
check('Pillow: 640x360, 3 frames at the chosen speed (250/250/250 ms, no pause), loops forever', C4.n === 3 && C4.size.join() === '640,360' && C4.frames.map(f => f.d).join() === '250,250,250' && C4.loop === 0, { n: C4.n, size: C4.size, d: C4.frames.map(f => f.d), loop: C4.loop });
const dl4 = page.waitForEvent('download'); await page.click('#gcDownload'); const d4 = await dl4;
check('downloads as a .gif named with the hours', /_F01-F03\.gif$/.test(d4.suggestedFilename()), d4.suggestedFilename());
await page.click('#gcEdit'); await page.fill('#gcTo', String(hrIdx + 8)); await page.dispatchEvent('#gcTo', 'input');
await page.click('#gcGenerate'); await page.waitForSelector('#gcCancel:not([hidden])'); await page.click('#gcCancel');
check('Cancel stops a GIF being made', await page.waitForSelector('#gcError', { timeout: 120000 }).then(async () => /Cancelled/.test(await page.textContent('#gcError')), () => false));
check('settings are remembered for next time', await ev(() => JSON.parse(localStorage.getItem('nwtt.gifcreator')).speed === 250));
await page.keyboard.press('Escape');
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
