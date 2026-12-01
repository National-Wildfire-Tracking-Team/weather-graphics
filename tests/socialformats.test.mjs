import { launch, check, summary } from './lib.mjs';
// Broadcast / social format tabs + Risk headline look (Today's Risks) + outline-only risks, smooth WPC QPF, data hidden over water. Live data.
const { b, page, errs } = await launch();
await page.setViewportSize({ width: 1600, height: 950 });
const ev = (fn, a) => page.evaluate(fn, a);
const ready = () => page.waitForFunction(() => NS.App.editor.ed.canvas.getObjects().filter(o => o.type === 'MapFrame').every(m => ['ok', 'error'].includes((NS.mapImages.get(m.id) || {}).status)), null, { timeout: 150000 });
await page.click('#nav a[data-r=data]'); await page.waitForSelector('#trCount', { timeout: 120000 });
const hasEro = await ev(() => { const c = document.querySelector('[data-risk-cb="ero-d1"]'); return !!c && !c.disabled; });
await page.click('#trNone');
const pick = hasEro ? 'ero-d1' : await ev(() => { const c = [...document.querySelectorAll('[data-risk-cb]')].find(x => !x.disabled); return c && c.dataset.riskCb; });
if (!pick) { console.log('    no risk today: skipping'); await b.close(); process.exit(0); }
await page.check('[data-risk-cb="' + pick + '"]'); await page.selectOption('#trLook', 'headline');
await page.click('#trCreate'); await page.waitForSelector('#fmtBar [data-format=broadcast]', { timeout: 120000 }); await ready();
const g = await ev(() => { const p = NS.App.editor.ed.p, m = p.objects.find(o => o.type === 'MapFrame'), st = m.mapState; return { fmt: NS.Formats.current(p), tpl: p.templateId, clip: st.clipWater, layers: st.layerOrder.map(k => [k, !!st.layers[k].outline, !!st.layers[k].smooth]), callout: p.fields.callout, accent: p.fields.accent, banner: p.objects.some(o => o.name === 'Title banner'), cbs: NS.colorbars(st).map(c => c.title), leg: NS.legendEntries(st).filter(e => e.line).map(e => e.title) }; });
console.log('   ', JSON.stringify(g));
check('Risk headline look: 16:9 broadcast, title banner, data hidden over water', g.fmt === 'broadcast' && g.tpl === 'risk-headline-hd' && g.banner && g.clip === true, g);
check('risks drawn as outlines, legend shows line swatches', g.layers.filter(l => l[0] === pick)[0][1] && g.leg.length >= 1, g.leg);
if (hasEro) {
  check('flash flooding: WPC rainfall forecast underneath, smoothed, shown as a color bar', g.layers[0][0] === 'rain-fcst' && g.layers[0][2] && g.cbs.some(t => /^WPC .*RAIN \(IN\)$/.test(t)), g);
  check('callout = highest risk level + official definition', /RISK\n.*CHANCE OF FLASH FLOODING RAIN$/.test(g.callout), g.callout);
}
check('format tabs: Broadcast 16:9 and Social 4:3 / 4:5 / 1:1 / 9:16', (await ev(() => [...document.querySelectorAll('#fmtBar [data-format]')].map(x => x.dataset.format).join())) === 'broadcast,social43,portrait,square,story');
await page.click('[data-format=social43]'); await page.waitForTimeout(1500); await ready();
const s = await ev(() => { const p = NS.App.editor.ed.p, m = p.objects.find(o => o.type === 'MapFrame'); return { w: p.canvas.w, h: p.canvas.h, mw: m.width, mh: m.height, layers: m.mapState.layerOrder.join(), banner: p.objects.find(o => o.name === 'Title banner'), title: p.objects.find(o => o.fieldKey === 'title').text }; });
check('4:3 made from the template layout (1800×1350, full-bleed map, banner, same title)', s.w === 1800 && s.h === 1350 && s.mw === 1800 && s.mh === 1350 && !!s.banner && /▶/.test(s.title), s);
check('4:3 map has the same layers as the broadcast map', s.layers === g.layers.map(l => l[0]).join(), s.layers);
// linked: edit the 4:3 map (turn a layer off) and the title field, then go back to broadcast
await ev(() => { const ed = NS.App.editor.ed, m = ed.canvas.getObjects().find(o => o.type === 'MapFrame'); m.mapState.layers[m.mapState.layerOrder[m.mapState.layerOrder.length - 1]].on = false; ed.p.fields.title = 'LINKED TITLE TEST'; ed.commit(); });
await page.click('[data-format=broadcast]'); await page.waitForTimeout(1500);
const back = await ev(() => { const p = NS.App.editor.ed.p, m = p.objects.find(o => o.type === 'MapFrame'), last = m.mapState.layerOrder[m.mapState.layerOrder.length - 1]; return { w: p.canvas.w, lastOn: m.mapState.layers[last].on, title: p.fields.title, kept: Object.keys(p.formats || {}).join() }; });
check('back on broadcast: the map change made on 4:3 carried over, title field shared, 4:3 kept', back.w === 1920 && back.lastOn === false && back.title === 'LINKED TITLE TEST' && back.kept === 'social43', back);
check('Export all formats button enabled with 2+ formats', await ev(() => !document.getElementById('exportAllFmts').disabled));
const bad = errs.filter(x => !/Failed to load resource|net::|HTTP \d+|CORS/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
