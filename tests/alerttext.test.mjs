import { launch, check, summary } from './lib.mjs';
import { writeFileSync } from 'node:fs';
// Alert text on NWS alert graphics: parsing the NWS wording (long-fused "* WHAT..." bullets and short-fused HAZARD/IMPACTS),
// the panel on the graphic (both looks), editing via fields, and turning it off. NWS alerts are stubbed in the real API format.
const poly = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 1.6, y], [x + 1.6, y + 1.2], [x, y + 1.2], [x, y]]] });
const WSW = { id: 'wsw1', type: 'Feature', geometry: poly(-90.9, 38.2), properties: { id: 'wsw1', event: 'Winter Storm Watch', severity: 'Moderate', senderName: 'NWS St Louis MO', sent: '2026-11-24T12:38:00-06:00', onset: '2026-11-25T12:00:00-06:00', ends: '2026-11-27T06:00:00-06:00', expires: '2026-11-25T04:00:00-06:00',
  areaDesc: 'St. Louis; St. Louis City; St. Charles; Jefferson; Madison; St. Clair', geocode: { UGC: ['MOZ063', 'MOZ064', 'ILZ059'] }, affectedZones: [], headline: 'Winter Storm Watch issued November 24 at 12:38PM CST until November 27 at 6:00AM CST by NWS St Louis MO',
  description: '* WHAT...Heavy wet snow possible. Total snow accumulations of 3 to 6\ninches, locally higher.\n\n* WHERE...Portions of east central Missouri and southwest Illinois,\nincluding the St. Louis metro area.\n\n* WHEN...From Wednesday afternoon through Thursday morning.\n\n* IMPACTS...Travel could be very difficult. The hazardous conditions\ncould impact the Wednesday evening and Thursday morning commutes.',
  instruction: 'Monitor the latest forecasts for updates on this situation.\n\nCheck road conditions before traveling.' } };
const SVR = { id: 'svr1', type: 'Feature', geometry: poly(-92.6, 38.6), properties: { id: 'svr1', event: 'Severe Thunderstorm Warning', severity: 'Severe', senderName: 'NWS St Louis MO', sent: '2026-11-24T15:15:00-06:00', ends: '2026-11-24T16:00:00-06:00', expires: '2026-11-24T16:00:00-06:00',
  areaDesc: 'Boone, MO; Callaway, MO', geocode: { UGC: ['MOC019', 'MOC027'] }, affectedZones: [], headline: 'Severe Thunderstorm Warning issued November 24 at 3:15PM CST until November 24 at 4:00PM CST by NWS St Louis MO',
  description: 'SVRLSX\n\nThe National Weather Service in St. Louis has issued a\n\n* Severe Thunderstorm Warning for...\nBoone County in central Missouri...\n\n* Until 400 PM CST.\n\n* At 315 PM CST, a severe thunderstorm was located near Columbia, moving\neast at 40 mph.\n\nHAZARD...60 mph wind gusts and quarter size hail.\n\nSOURCE...Radar indicated.\n\nIMPACT...Hail damage to vehicles is expected. Expect wind damage to\nroofs, siding, and trees.',
  instruction: 'For your protection move to an interior room on the lowest floor of a building.' } };
const { b, page, errs } = await launch();
const ev = (fn, a) => page.evaluate(fn, a);
await page.route('https://api.weather.gov/alerts/active**', r => r.fulfill({ json: { type: 'FeatureCollection', features: [WSW, SVR] }, headers: { 'access-control-allow-origin': '*' } }));
console.log('Parsing the NWS wording');
const p = await ev(() => NS.NWS.loadActive().then(d => d.alerts.map(a => NS.AlertText.sections(a))));
console.log('   ', JSON.stringify(p));
check('long-fused: WHAT / WHERE / WHEN / IMPACTS from the * bullets, joined across line breaks', p[0].what === 'Heavy wet snow possible. Total snow accumulations of 3 to 6 inches, locally higher.' && /^Portions of east central Missouri/.test(p[0].where) && p[0].when === 'From Wednesday afternoon through Thursday morning.' && /^Travel could be very difficult/.test(p[0].impacts), p[0]);
check('WHAT TO DO = first paragraph of the instruction', p[0].todo === 'Monitor the latest forecasts for updates on this situation.');
check('short-fused: HAZARD → WHAT, IMPACT → IMPACTS, area list → WHERE, end time → WHEN', p[1].what === '60 mph wind gusts and quarter size hail.' && /^Hail damage to vehicles/.test(p[1].impacts) && p[1].where === 'Boone, MO and Callaway, MO.' && /^Until /.test(p[1].when) && /interior room/.test(p[1].todo), p[1]);
console.log('NWS Alert Graphics');
await page.click('#nav a[data-r=data]'); await page.click('.subtabs a[data-sub=alerts]'); await page.waitForSelector('#nwsEvents input');
await page.check('input[data-event="Winter Storm Watch"]');
check('alert text on by default, with a preview of the NWS wording', await page.locator('#nwsText').isChecked() && /Heavy wet snow possible/.test(await page.locator('#nwsTextPreview').innerText()) && /NWS ST LOUIS MO · ISSUED/.test(await page.locator('#nwsTextPreview').innerText()));
const make = async (look, name) => {
  await page.selectOption('#nwsLook', look); await page.click('#nwsCreate'); await page.waitForSelector('#workspace canvas', { timeout: 90000 });
  await page.waitForFunction(() => { const m = NS.App.editor && NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame'); const e = m && NS.mapImages.get(m.id); return e && e.status === 'ok'; }, null, { timeout: 120000 });
  const g = await ev(() => { const ed = NS.App.editor.ed, os = ed.canvas.getObjects(), m = os.find(o => o.type === 'MapFrame'), panel = os.find(o => o.name === 'Alert text panel');
    const texts = os.filter(o => /^Alert /.test(o.name) && o.type === 'textbox').map(o => ({ n: o.name, t: o.text, bottom: o.top + o.height, l: o.left }));
    return { panel: panel && { l: panel.left, t: panel.top, w: panel.width, h: panel.height }, texts, padLeft: m.mapState.fit && m.mapState.fit.padding.left, defs: ed.p.fieldDefs.filter(d => /^alert/.test(d.key)).map(d => d.key) }; });
  const b64 = await ev(async () => { const r = await NS.Export.render(NS.App.editor.ed.syncProject(), { format: 'jpeg', scale: 0.5 }); const u8 = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); });
  writeFileSync((process.env.SHOTDIR || '/tmp') + '/' + name + '.jpg', Buffer.from(b64, 'base64'));
  return g;
};
const g = await make('regional', 'alerttext-regional');
console.log('   ', JSON.stringify({ panel: g.panel, padLeft: g.padLeft, n: g.texts.length }));
check('panel on the left with WHAT/WHERE/WHEN/IMPACTS/WHAT TO DO + source line', g.panel && g.panel.l < 60 && g.texts.filter(t => !/label|source/.test(t.n)).map(t => t.n.replace('Alert ', '')).join() === 'what,where,when,impacts,what to do' && g.texts.some(t => /source/.test(t.n) && /NWS ST LOUIS MO/.test(t.t)), g.texts.map(t => t.n));
check('every line of text stays inside the panel', g.texts.every(t => t.bottom <= g.panel.t + g.panel.h + 1), g.texts.map(t => [t.n, Math.round(t.bottom)]));
check('map framed to the right of the panel', g.padLeft >= g.panel.l + g.panel.w, g.padLeft);
check('each section is an editable field (plus show/hide)', ['alertText', 'alert_what', 'alert_where', 'alert_when', 'alert_impacts', 'alert_todo', 'alertSource'].every(k => g.defs.includes(k)), g.defs);
await ev(() => { const ed = NS.App.editor.ed; ed.p.fields.alert_what = 'Edited text.'; ed.applyFields(true); });
check('editing a field changes the text on the graphic', await ev(() => NS.App.editor.ed.canvas.getObjects().find(o => o.name === 'Alert what').text === 'Edited text.'));
await ev(() => { const ed = NS.App.editor.ed; ed.p.fields.alertText = false; ed.applyFields(true); });
check('turning "Show alert text panel" off hides the whole panel', await ev(() => NS.App.editor.ed.canvas.getObjects().filter(o => /^Alert /.test(o.name)).every(o => !o.visible)));
await page.click('#backBtn'); await page.evaluate(() => { location.hash = '#/data/alerts'; }); await page.waitForSelector('#nwsEvents input');
await page.check('input[data-event="Severe Thunderstorm Warning"]'); await page.check('input[data-event="Winter Storm Watch"]');
check('two alerts: "Text from" picks which alert, warnings first', (await page.$$eval('#nwsTextFrom option', o => o.map(x => x.textContent.split(' · ')[0]))).join() === 'Severe Thunderstorm Warning,Winter Storm Watch');
await page.uncheck('input[data-event="Winter Storm Watch"]');
const g2 = await make('broadcast', 'alerttext-broadcast');
check('broadcast look: panel below the header bar, short-fused warning text', g2.panel && g2.panel.t >= 150 && g2.texts.some(t => t.n === 'Alert what' && /60 mph wind gusts/.test(t.t)), g2.panel);
await page.click('#backBtn'); await page.evaluate(() => { location.hash = '#/data/alerts'; }); await page.waitForSelector('#nwsEvents input');
await page.check('input[data-event="Winter Storm Watch"]'); await page.uncheck('#nwsText'); await page.selectOption('#nwsLook', 'regional'); await page.click('#nwsCreate'); await page.waitForSelector('#workspace canvas', { timeout: 90000 });
check('alert text off: no panel, map framed as before', await ev(() => { const os = NS.App.editor.ed.canvas.getObjects(); return !os.some(o => /^Alert /.test(o.name)) && os.find(o => o.type === 'MapFrame').mapState.fit.padding.left === 30; }));
const bad = errs.filter(x => !/Failed to load resource|net::/.test(x));
check('no unexpected page errors', !bad.length, bad);
await b.close(); process.exit(summary() ? 1 : 0);
