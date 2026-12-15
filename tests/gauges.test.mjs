import { launch, check, summary } from './lib.mjs';
// River Gauges: search, hydrograph preview, hydrograph graphic, refresh, gauge map. NOAA NWPS and the riv_gauges MapServer are stubbed.
const H = 3600000, T = Date.UTC(2026, 11, 15, 18), iso = t => new Date(t).toISOString().replace('.000', '');
const obs = Array.from({ length: 72 }, (_, i) => ({ validTime: iso(T - (71 - i) * H), primary: 18 + i * 0.08 }));       // rising 18 → 23.7 ft
const fcst = [6, 12, 18, 24, 36, 48].map((k, i) => ({ validTime: iso(T + k * H), primary: [24.5, 25.6, 26.2, 25.9, 24.8, 23.1][i] }));
const gauge = { lid: 'TSTG1', name: 'Test River at Testville', state: { abbreviation: 'GA' }, county: 'Fulton', timeZone: 'EST5EDT', latitude: 33.7, longitude: -84.4, wfo: { abbreviation: 'FFC' }, rfc: { abbreviation: 'SERFC' },
  flood: { stageUnits: 'ft', categories: { action: { stage: 20 }, minor: { stage: 22 }, moderate: { stage: 25 }, major: { stage: 28 } },
    crests: { historic: [{ occurredTime: '1990-03-17T00:00:00Z', stage: 31.2, preliminary: 'O' }, { occurredTime: '2009-09-21T00:00:00Z', stage: 29.8, preliminary: 'O' }] },
    impacts: [{ stage: 27, statement: 'Homes on River Road flood.' }, { stage: 25, statement: 'Riverside Park floods and Mill Street closes.' }, { stage: 21, statement: 'Boat ramps flood.' }] } };
const stageflow = { observed: { primaryName: 'Stage', primaryUnits: 'ft', data: obs }, forecast: { primaryName: 'Stage', primaryUnits: 'ft', issuedTime: iso(T - 2 * H), data: fcst } };
const attrs = (lid, name, st, status, v, lon, lat) => ({ attributes: { gaugelid: lid, location: name, waterbody: name.split(' at ')[0], state: st, wfo: 'FFC', status, units: 'ft', action: '20', flood: '22', moderate: '25', major: '28', observed: String(v), forecast: String(v + 2), latitude: lat, longitude: lon } });
const ROWS = [attrs('TSTG1', 'Test River at Testville', 'GA', 'minor', 23.7, -84.4, 33.7), attrs('OTHG1', 'Other Creek at Elsewhere', 'GA', 'action', 20.4, -83.6, 32.8), attrs('MAJG1', 'Big River at Bigtown', 'GA', 'major', 29.1, -85.0, 31.6)];
const { b, page, errs } = await launch();
let wheres = [], paths = [];
await page.route('https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/**', r => {
  const u = new URL(r.request().url()), w = u.searchParams.get('where') || ''; wheres.push(w); paths.push(u.pathname + '?' + w);
  const rows = ROWS.filter(x => !/TSTG1'/.test(w) || x.attributes.gaugelid === 'TSTG1');
  r.fulfill({ json: { features: rows }, headers: { 'access-control-allow-origin': '*' } });
});
let gaugeLoads = 0;
await page.route('https://api.water.noaa.gov/nwps/v1/gauges/**', r => {
  const p = new URL(r.request().url()).pathname; if (/TSTG1$/.test(p)) gaugeLoads++;
  if (/TSTG1\/stageflow$/.test(p)) return r.fulfill({ json: stageflow, headers: { 'access-control-allow-origin': '*' } });
  if (/TSTG1$/.test(p)) return r.fulfill({ json: gauge, headers: { 'access-control-allow-origin': '*' } });
  r.fulfill({ status: 404, json: { code: 5, message: 'could not find gauge ID' }, headers: { 'access-control-allow-origin': '*' } });
});
console.log('River Gauges');
await page.click('#nav a[data-r=data]'); await page.click('.subtabs a[data-sub=gauges]');
await page.waitForSelector('#ggList tr[data-lid]', { timeout: 30000 });
check('opens with gauges at or above action stage, worst first', (await page.$$eval('#ggList tr[data-lid]', e => e.map(x => x.dataset.lid))).join() === 'MAJG1,TSTG1,OTHG1' && /status IN \('action','minor','moderate','major'\)/.test(wheres[0]), wheres[0]);
check('category counts shown', /1 major flooding/.test(await page.textContent('#ggCounts')));
await page.fill('#ggQ', 'tstg1'); await page.click('#ggSearch'); await page.waitForTimeout(400);
check('search by gauge ID queries the ID, place and river', /gaugelid='TSTG1' OR UPPER\(location\) LIKE '%TSTG1%'/.test(wheres[wheres.length - 1]), wheres[wheres.length - 1]);
await page.click('#ggList tr[data-lid=TSTG1]'); await page.waitForSelector('#ggPreview', { timeout: 30000 });
const facts = await page.textContent('#ggFacts');
check('latest stage and category from the data', /LATEST23\.7 FT/.test(facts) && /Minor flooding/.test(facts), facts);
check('forecast crest 26.2 ft (moderate)', /FORECAST CREST26\.2 FT/.test(facts) && /Moderate flooding/.test(facts), facts);
check('flood stage and record crest', /FLOOD STAGE22 FT/.test(facts) && /RECORD CREST31\.2 FT/.test(facts) && /MAR 17, 1990/.test(facts), facts);
check('impact statement for the peak stage (25 ft, not 27)', /Riverside Park/.test(await page.textContent('#ggImpact')));
check('title defaults to the gauge, kicker to a flood forecast', (await page.inputValue('#ggTitle')) === 'Test River at Testville' && (await page.inputValue('#ggKicker')) === 'RIVER FLOOD FORECAST' && /Moderate flooding forecast/.test(await page.inputValue('#ggSub')));
await page.selectOption('#ggDays', '2'); await page.waitForSelector('#ggPreview');
check('observation window follows the days setting', /49 observations/.test(await page.textContent('#ggDetail')), await page.textContent('#ggDetail .hint:nth-of-type(2)').catch(() => ''));
await page.click('#ggCreate'); await page.waitForSelector('#workspace canvas', { timeout: 30000 }); await page.waitForTimeout(1500);
const g = await page.evaluate(() => { const ed = NS.App.editor.ed, c = ed.canvas.getObjects().find(o => o.chartSpec && o.chartSpec.type === 'hydro'); return { lid: c && c.chartSpec.lid, obs: c && c.chartSpec.obs.length, fc: c && c.chartSpec.fcst.length, crest: c && c.chartSpec.crest, f: ed.p.fields, tpl: ed.p.templateId }; });
check('hydrograph graphic stores the gauge series', g.lid === 'TSTG1' && g.obs === 49 && g.fc === 6 && g.crest && g.crest[1] === 26.2 && g.tpl === 'river-gauge-hydrograph', g);
check('fact fields filled from NWPS', g.f.g_latest === '23.7 FT' && g.f.g_crest === '26.2 FT' && g.f.g_crestCat === 'MODERATE FLOODING' && g.f.g_flood === '22 FT' && g.f.g_showImpact === true, g.f);
check('crest time in the gauge time zone (EST)', /EST/.test(g.f.g_crestTime), g.f.g_crestTime);
check('canvas text shows the crest', await page.evaluate(() => NS.App.editor.ed.canvas.getObjects().some(o => o.fieldKey === 'g_crest' && o.text === '26.2 FT')));
// refresh: the river has fallen and the forecast now only falls
obs.push({ validTime: iso(T + H), primary: 24 }); stageflow.forecast.data = [{ validTime: iso(T + 6 * H), primary: 23.4 }, { validTime: iso(T + 12 * H), primary: 22.5 }];
await page.evaluate(() => { const ed = NS.App.editor.ed, c = ed.canvas.getObjects().find(o => o.chartSpec && o.chartSpec.type === 'hydro'); ed.canvas.setActiveObject(c); ed.canvas.fire('selection:created', { selected: [c] }); });
await page.waitForSelector('#gaugeRefresh', { timeout: 5000 }); const before = gaugeLoads; await page.click('#gaugeRefresh'); await page.waitForTimeout(1500);
const r2 = await page.evaluate(() => { const ed = NS.App.editor.ed, c = ed.canvas.getObjects().find(o => o.chartSpec && o.chartSpec.type === 'hydro'); return { f: ed.p.fields, crest: c.chartSpec.crest, n: ed.canvas.getObjects().filter(o => o.chartSpec && o.chartSpec.type === 'hydro').length }; });
check('Refresh gauge data reloads NWPS and rebuilds one hydrograph', gaugeLoads > before && r2.n === 1);
check('falling forecast: no crest is claimed', r2.crest === null && r2.f.g_crest === 'NO CREST' && /STEADY OR FALLING/.test(r2.f.g_crestTime) && r2.f.g_latest === '24 FT', r2.f);
// gauge map
await page.evaluate(() => { location.hash = '#/data/gauges'; }); await page.waitForSelector('#ggMapCreate', { timeout: 15000 });
await page.selectOption('#ggState', 'GA'); await page.waitForTimeout(500);
await page.selectOption('#ggMapSrc', 'forecast'); await page.selectOption('#ggMapLabels', 'both');
await page.click('#ggMapCreate'); await page.waitForSelector('#workspace canvas', { timeout: 30000 }); await page.waitForTimeout(2000);
const m = await page.evaluate(() => { const st = NS.App.editor.ed.canvas.getObjects().find(o => o.type === 'MapFrame').mapState; return { cfg: st.layers['river-gauges'], d: st.layerData['river-gauges'].data, top: st.layerOrder[st.layerOrder.length - 1], leg: NS.legendEntries(st).map(e => e.title + '|' + !!e.dot) }; });
check('map stores the gauge layer config', m.cfg && m.cfg.on && m.cfg.state === 'GA' && m.cfg.source === 'forecast' && m.top === 'river-gauges', m.cfg);
check('forecast map queries the full-forecast layer (15) for GA', paths.some(p => /MapServer\/15\/query\?state='GA'/.test(p)), paths.slice(-2));
check('three gauge points, coloured by category, labelled place + stage', m.d.features.length === 3 && m.d.features.find(f => f.properties.id === 'MAJG1').properties.color === '#CC33FF' && m.d.features.find(f => f.properties.id === 'TSTG1').properties.label === 'Testville 25.7 ft', m.d.features.map(f => f.properties.label));
check('legend lists the categories worst last with dot swatches', m.leg.join() === 'ACTION STAGE|true,MINOR FLOODING|true,MAJOR FLOODING|true', m.leg);
check('map title is the flood forecast', await page.evaluate(() => NS.App.editor.ed.canvas.getObjects().some(o => o.fieldKey === 'title' && /RIVER FLOOD FORECAST/.test(o.text))));
const bad = errs.filter(e => !/Failed to load resource|net::|404/.test(e));
console.log('page errors:', bad); check('no unexpected page errors', bad.length === 0);
await b.close(); process.exit(summary() ? 1 : 0);
