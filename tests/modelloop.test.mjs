import { launch, check, summary } from './lib.mjs';
// Map Studio ⏵ Play: plays the whole model run (first to last published hour) as a loop; Pause keeps the hour shown. Live AWS data.
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
await page.click('#nav a[data-r=new]'); await page.click('text=Full HD 1920 × 1080'); await page.waitForSelector('#workspace canvas');
await page.click('.ptabs button:has-text("Add")'); await page.click('#addModelData'); await page.waitForSelector('#mdRun option:has-text("Latest complete")', { state: 'attached', timeout: 60000 });
await page.selectOption('#mdField', 'temp'); await page.selectOption('#mdRegion', 'Southeast');
await page.click('dialog[aria-label="Add HRRR / RRFS / GFS data"] .btn.primary'); await page.waitForSelector('dialog[aria-label="Add HRRR / RRFS / GFS data"]', { state: 'detached', timeout: 120000 });
await page.click('#editMapBtn'); await page.waitForSelector('#mapStudio #msMap .mapboxgl-canvas', { timeout: 30000 }); await page.waitForTimeout(3000);
await page.evaluate(() => { const i = document.getElementById('lyrFilter'); if (i) { i.value = 'hrrr temp'; i.dispatchEvent(new Event('input')); } });
await page.waitForSelector('#loopPlay-model-hrrr-temp:not([disabled])', { timeout: 30000 });
check('timeline bar under the map (not in the left panel)', await ev(() => !!document.querySelector('#msMid > #msTimeline:not([hidden]) [data-tl-strip=model-hrrr-temp]') && !document.querySelector('#msLeft #loopPlay-model-hrrr-temp')));
await page.selectOption('[data-loop-every=model-hrrr-temp]', '1');   // hourly steps for this test
// Smooth loading: watch every animation frame while stepping to the next hour; the field must never vanish.
await page.waitForFunction(() => { const sc = NS.MapStudio.current.scene; return sc._imgShown && sc._imgShown['model-hrrr-temp'] != null && sc._imgShown['model-hrrr-temp'] === sc._imgGen['model-hrrr-temp']; }, null, { timeout: 60000 });
await ev(() => { const m = NS.MapStudio.current.map, rec = window.__vis = []; let on = true; window.__stopVis = () => { on = false; };
  // A "generation" is one hour's set of layers: image patches (-g<N>-) or one of Map Studio's two canvas sets (-cv0- / -cv1-); a set counts while it is visible or fading.
  const setOf = id => (/-(g\d+|cv\d)-/.exec(id) || [])[1], vis = l => m.getPaintProperty(l.id, 'raster-opacity') > 0, fading = l => { const tr = m.getPaintProperty(l.id, 'raster-opacity-transition'); return tr && tr.duration > 0; };
  const tick = () => { if (!on) return; const ls = (m.getStyle().layers || []).filter(l => /^ns-ov-model-hrrr-temp-img-/.test(l.id)), live = ls.filter(l => vis(l) || fading(l)), gs = [...new Set(live.map(l => setOf(l.id)))];
    const oldL = live.find(l => !vis(l) && fading(l)); const oldOp = oldL ? { to: m.getPaintProperty(oldL.id, 'raster-opacity'), dur: m.getPaintProperty(oldL.id, 'raster-opacity-transition').duration } : null;
    rec.push({ oldOp, n: ls.length, shown: ls.filter(vis).length, gens: gs.join('|') }); requestAnimationFrame(tick); }; tick(); });
const f0 = await ev(() => NS.MapStudio.current.state.layerData['model-hrrr-temp'].data.meta.fhr);
await page.click('button[aria-label="Next forecast hour"]');
await page.waitForFunction(f => { const d = NS.MapStudio.current.state.layerData['model-hrrr-temp']; return d && d.data.meta.fhr === f + 1; }, f0, { timeout: 90000 });
await page.waitForFunction(() => NS.MapStudio.current.scene.imagesReady('model-hrrr-temp'), null, { timeout: 60000 });
await page.waitForTimeout(700);   // let the crossfade finish
const vis = await ev(() => { window.__stopVis(); return window.__vis; });
const gens = [...new Set(vis.map(v => v.gens))];
console.log('    frames watched:', vis.length, '· generations seen:', gens.join(' → '), '· min patches visible:', Math.min(...vis.map(v => v.shown)));
check('stepping an hour: the field stays on screen the whole time (no blank frame)', vis.length > 20 && vis.every(v => v.shown > 0), vis.filter(v => !v.shown).length + ' blank frames');
const fadeTrail = vis.filter(v => v.gens.includes('|') && v.oldOp).map(v => v.oldOp);
check('old hour fades out over time (opacity → 0 with a transition) instead of being cut', fadeTrail.some(o => o.to === 0 && o.dur > 0), fadeTrail.slice(-3));
check('new hour fades in as one image (old and new overlap, then only the new one remains)', gens.some(g => g.includes('|')) && !vis[vis.length - 1].gens.includes('|'), gens);
// Scrub: click the first cell of the strip, then drag to the third
const box = await page.locator('[data-tl-strip=model-hrrr-temp]').boundingBox(), nCells = await ev(() => document.querySelectorAll('[data-tl-strip=model-hrrr-temp] .tl-cell').length);
const firstK = await ev(() => +document.querySelector('[data-tl-strip=model-hrrr-temp] .tl-cell').dataset.k), cx = i => box.x + (i + 0.5) * box.width / nCells;
await page.mouse.move(cx(0), box.y + box.height / 2); await page.mouse.down();
await page.waitForFunction(k => { const d = NS.MapStudio.current.state.layerData['model-hrrr-temp']; return d && d.data.meta.fhr === k; }, firstK, { timeout: 90000 });
await page.mouse.move(cx(2), box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
await page.waitForFunction(k => { const d = NS.MapStudio.current.state.layerData['model-hrrr-temp']; return d && d.data.meta.fhr === k + 2; }, firstK, { timeout: 90000 });
check('clicking and dragging the timeline strip scrubs through the hours', await ev(() => document.querySelector('[data-tl-strip=model-hrrr-temp] .tl-cell.cur').dataset.k) == firstK + 2);
await page.locator('[data-tl-strip=model-hrrr-temp]').focus(); await page.keyboard.press('ArrowLeft');
await page.waitForFunction(k => { const d = NS.MapStudio.current.state.layerData['model-hrrr-temp']; return d && d.data.meta.fhr === k + 1; }, firstK, { timeout: 30000 });
check('arrow keys step the timeline (frame already loaded: instant)', true);
check('Play button on the timeline', /⏵/.test(await page.locator('#loopPlay-model-hrrr-temp').innerText()));
await page.selectOption('[data-loop-speed=model-hrrr-temp]', '350');
await page.click('#loopPlay-model-hrrr-temp');
await page.waitForSelector('[data-loop-label=model-hrrr-temp]', { timeout: 30000 });
const run = await ev(() => NS.MapStudio.current.state.layerData['model-hrrr-temp'].data.meta.run);
const all = await ev(r => NS.Models.availableHours('hrrr', r), run);
const pub = await ev(() => [...document.querySelectorAll('[data-tl-strip=model-hrrr-temp] .tl-cell:not(.np)')].map(c => +c.dataset.k));
console.log('    published steps on the timeline:', pub[0] + '–' + pub[pub.length - 1], '(' + pub.length + ')');
check('timeline covers the whole run, first to last published hour', pub[pub.length - 1] === all[all.length - 1] && pub.length === all.length - (pub[0] > all[0] ? 1 : 0), { pub, all });
const seen = new Set(); const t0 = Date.now();
while (Date.now() - t0 < 60000 && seen.size < 5) { seen.add(await ev(() => NS.MapStudio.current.state.layers['model-hrrr-temp'].fhr)); await page.waitForTimeout(250); }
console.log('    hours shown while playing:', [...seen].join(','));
check('map steps through several hours on its own while playing', seen.size >= 5, [...seen]);
const lab = await page.locator('[data-loop-label=model-hrrr-temp]').innerText();
check('during Play the crossfade lasts most of each frame (75% of the speed)', await ev(() => NS.MapStudio.current.scene.fadeMs) === 262.5, await ev(() => NS.MapStudio.current.scene.fadeMs));
check('label shows the hour and valid time being played', /^F\d\d · [A-Z]{3} /.test(lab), lab);
await page.click('#loopPlay-model-hrrr-temp'); await page.waitForTimeout(800);
const after = await ev(() => { const s = NS.MapStudio.current.state; return { fhr: s.layers['model-hrrr-temp'].fhr, meta: s.layerData['model-hrrr-temp'].data.meta.fhr }; });
await page.waitForTimeout(1200);
const later = await ev(() => NS.MapStudio.current.state.layers['model-hrrr-temp'].fhr);
check('Pause stops on the hour shown (layer data matches it)', after.fhr === after.meta && later === after.fhr && /⏵/.test(await page.locator('#loopPlay-model-hrrr-temp').innerText()), { after, later });
await page.click('#msApply'); await page.waitForTimeout(1500);
check('Apply keeps the paused hour on the graphic', await ev(h => NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame').mapState.layerData['model-hrrr-temp'].data.meta.fhr === h, after.fhr));
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
