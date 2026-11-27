import { launch, check, summary } from './lib.mjs';
// New Starts tab: satellite detector + radio desk + reporter kit. Every data source is stubbed (county boundaries and map tiles are live).
const now = Date.now(), H = 3600000, D = 24 * H;
const pt = (lat, lon, t, sat, frp, conf) => ({ attributes: { latitude: lat, longitude: lon, acq_time: t, satellite: sat, confidence: conf || 'nominal', frp, daynight: 'D' } });
const MIRROR = { features: [
  pt(33.7500, -116.9500, now - 2 * H, 'N20', 31), pt(33.7510, -116.9490, now - 2 * H, 'N20', 12), pt(33.7505, -116.9512, now - 1.5 * H, 'N21', 18), // A: new, strong, unreported (Riverside Co., CA)
  pt(31.9000, -102.1000, now - 5 * D, 'N20', 9), pt(31.9002, -102.1003, now - H, 'N21', 9),                                                // B: persistent heat (TX) -> not new
  pt(35.2000, -89.8000, now - 3 * H, 'N20', 2),                                                                                               // C: single weak pixel (TN)
  pt(38.5000, -121.0000, now - 3 * H, 'N20', 6), pt(38.5004, -121.0003, now - 3 * H, 'N20', 7),                                              // D: matches a prescribed burn
  pt(40.3110, -121.1210, now - 1.8 * H, 'N21', 22), pt(40.3120, -121.1190, now - 1.8 * H, 'N21', 15),                                        // E: matches the BAILEY wildfire reported 2 h ago
  pt(25.0000, -100.0000, now - 2 * H, 'N20', 40)] };                                                                                          // F: Mexico -> no U.S. county, dropped
const g = new Date(now - 2.5 * H), yd = g.getUTCFullYear() * 1000 + Math.floor((Date.UTC(g.getUTCFullYear(), g.getUTCMonth(), g.getUTCDate()) - Date.UTC(g.getUTCFullYear(), 0, 1)) / D) + 1;
const HMS = { features: [{ attributes: { Lon: -116.952, Lat: 33.752, YearDay: yd, Time: String(g.getUTCHours()).padStart(2, '0') + String(g.getUTCMinutes()).padStart(2, '0'), Satellite: 'GOES-WEST', Method: 'NGFS', FRP: 40 } }] };
const inc = (name, cat, lon, lat, start, state, county, acres) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { IncidentName: name, IncidentTypeCategory: cat, IncidentSize: acres, POOState: 'US-' + state, POOCounty: county, FireDiscoveryDateTime: start, ModifiedOnDateTime_dt: start, UniqueFireIdentifier: '2026-' + name } });
const WFIGS = { type: 'FeatureCollection', features: [inc('BAILEY', 'WF', -121.12, 40.31, now - 2 * H, 'CA', 'Plumas', 250), inc('Pile Burn 3', 'RX', -121.0, 38.5, now - 30 * D, 'CA', 'El Dorado', 20),
  inc('Prairie', 'WF', -97.5, 35.4, now - 30 * 60000, 'OK', 'Oklahoma', 3)] };
const json = (r, body) => r.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });

const { b, page, errs } = await launch();
await page.route('**/proxy/firms/**', r => r.fulfill({ status: 404, body: 'not here' }));
await page.route('**/Satellite_VIIRS_Thermal_Hotspots_and_Fire_Activity/**', r => json(r, /geometry=-125/.test(decodeURIComponent(r.request().url())) ? MIRROR : { features: [] }));
await page.route('**/NOAA_Satellite_Fire_Detections_(v1)/**', r => json(r, HMS));
await page.route('**/WFIGS_Incident_Locations_Current/**', r => json(r, WFIGS));
await page.route('**/proxy/calfire/**', r => r.fulfill({ status: 404, body: 'nope' }));
await page.route('https://incidents.fire.ca.gov/**', r => r.abort());
await page.route('https://api.weather.gov/points/**', r => json(r, { properties: { gridId: 'SGX', fireWeatherZone: 'https://api.weather.gov/zones/fire/CAZ258', relativeLocation: { properties: { city: 'Hemet', state: 'CA', distance: { value: 8100 }, bearing: { value: 270 } } } } }));
await page.route('https://api.weather.gov/alerts/active?point=**', r => json(r, { features: [{ properties: { event: 'Red Flag Warning', headline: 'Red Flag Warning until 6 PM' } }] }));
await page.route('**/DMP_National_Dispatch_Boundaries_Public/**', r => json(r, { features: [{ attributes: { DispName: 'Riverside Emergency Command Center', DispUnitID: 'USCARRCC', DispLocation: 'Perris, CA', ContactPhone: '9515550100', GACCAbbreviation: 'OSCC' } }] }));
await page.route('**/DMP_National_Dispatch_Locations_Public/**', r => json(r, { features: [{ attributes: { DispEmail: 'carrcc@example.gov', DispAddress: '1 Test Way' } }] }));
await page.route('**/DMP_NationalGACCBoundaries_Public/**', r => json(r, { features: [{ attributes: { GACCName: 'Southern California Coordination Center', GACCAbbreviation: 'OSCC', ContactPhone: '8005550199' } }] }));
await page.route('**/DMP_National_IA_Frequency_Zones_Federal_Public/**', r => json(r, { features: [{ attributes: { FrequencyID: 'CA04', State: 'California' } }] }));
await page.route('**/DMP_JurisdictionalUnits_Public/**', r => json(r, { features: [{ attributes: { JurisdictionalUnitName: 'San Bernardino National Forest', JurisdictionalUnitID: 'USCABDF', LandownerCategory: 'USFS' } }] }));
await page.route('https://cameras.alertcalifornia.org/public-camera-data/all_cameras-v3.json', r => json(r, { type: 'FeatureCollection', features: [
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-116.80, 33.70, 900] }, properties: { id: 'test-cam01', name: 'Test Peak 1', az_current: 290, fov: 30, last_frame_ts: Math.floor(now / 1000) } },
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-118.5, 34.5, 900] }, properties: { id: 'far-cam', name: 'Far Away', az_current: 0, fov: 30, last_frame_ts: Math.floor(now / 1000) } }] }));
await page.route('https://cameras.alertcalifornia.org/public-camera-data/*/latest-thumb.jpg', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.alloc(10) }));
await page.route('https://api.bsky.app/xrpc/**', r => json(r, { posts: [{ uri: 'at://did:plc:x/app.bsky.feed.post/1', author: { handle: 'local.bsky.social', displayName: 'Local Watcher' }, record: { text: 'Big smoke column east of Hemet right now', createdAt: new Date(now - 40 * 60000).toISOString() } }] }));
await page.route('https://api.mapbox.com/search/geocode/v6/forward**', r => {
  const q = new URL(r.request().url()).searchParams.get('q').toLowerCase();
  const f = (lon, lat, name, type) => json(r, { features: [{ geometry: { coordinates: [lon, lat] }, properties: { full_address: name, name, feature_type: type } }] });
  if (q.startsWith('hemet')) return f(-116.97, 33.75, 'Hemet, California, United States', 'place');
  if (q.includes('pine canyon')) return f(-116.951, 33.751, '4500 Pine Canyon Road, Hemet, CA', 'address');
  if (q.includes('main street')) return f(-116.97, 33.74, '100 Main Street, Hemet, CA', 'address');
  return json(r, { features: [] });
});

console.log('New Starts');
await page.evaluate(() => { localStorage.removeItem('nsgs.firestarts.v1'); localStorage.removeItem('nsgs.radio.manual.v1'); localStorage.removeItem('nsgs.firestarts.sources.v1'); });
check('New Starts tab sits between Incident Detection and Live Broadcast Control', (await page.$$eval('#tabs [role=tab]', e => e.map(x => x.textContent))).join('|') === 'Graphics Studio|WX Headlines|Incident Detection|New Starts|Live Broadcast Control');
await page.click('#tab-starts');
await page.waitForSelector('#fsRefresh'); await page.waitForFunction(() => !document.getElementById('fsRefresh').disabled && document.querySelector('#fsList ul, #fsEmpty'), null, { timeout: 60000 });
const src = await page.$$eval('#fsSources .incsrcitem', e => Object.fromEntries(e.map(x => [x.dataset.src, x.textContent])));
check('FIRMS falls back to the Esri mirror when the proxy is missing', /11 detections/.test(src.firms) && /mirror/.test(src.firms), src.firms);
check('GOES and NIFC sources loaded; CAL FIRE error shown', /1 detections/.test(src.hms) && /3 incidents/.test(src.wfigs) && /error/.test(src.calfire), src);
const rows = await page.$$eval('#fsList li', e => e.map(x => x.className + ' :: ' + x.textContent));
check('default list: new unreported start, confirmed BAILEY, Prairie agency report', rows.length === 3, rows);
check('unreported start is first-class "Possible new start" in Riverside Co.', rows.some(t => /st-new/.test(t) && /Possible new start/.test(t) && /Riverside Co\., CA/.test(t) && /strong/.test(t)), rows);
check('GOES + VIIRS detections merged into one cluster (4 detections, 3 satellites)', rows.some(t => /4 detections, .*GOES-West/.test(t)), rows);
check('hotspot at a reported wildfire is labeled agency-reported', rows.some(t => /st-confirmed/.test(t) && /BAILEY/.test(t)));
check('agency report without heat is listed', rows.some(t => /st-report/.test(t) && /Prairie/.test(t)));
check('persistent heat, Mexico point, weak pixel and Rx burn are not listed by default', !rows.some(t => /Texas|TX|Rx:|TN/.test(t)));
await page.check('#fsRx'); await page.selectOption('#fsSignal', 'weak');
const rows2 = await page.$$eval('#fsList li', e => e.map(x => x.textContent));
check('toggles reveal the prescribed burn and the single weak pixel', rows2.length === 5 && rows2.some(t => /Rx: Pile Burn 3/.test(t)) && rows2.some(t => /weak/.test(t) && /TN/.test(t)), rows2);
check('persistent heat never counts as new', !rows2.some(t => /, TX/.test(t)));
await page.uncheck('#fsRx'); await page.selectOption('#fsSignal', 'moderate');

/* reporter kit */
await page.click('#fsList li.st-new');
await page.waitForFunction(() => /Riverside Emergency Command Center/.test(document.getElementById('fsDispatch')?.textContent || '') && /Hemet/.test(document.getElementById('fsWx')?.textContent || ''), null, { timeout: 20000 });
check('kit route holds the coordinates', /#\/starts\/@33\.75\d*,-116\.95\d*/.test(await page.evaluate(() => location.hash)), await page.evaluate(() => location.hash));
const dispatch = await page.textContent('#fsDispatch');
check('dispatch center with phone and email', /USCARRCC/.test(dispatch) && /\(951\) 555-0100/.test(dispatch) && /carrcc@example\.gov/.test(dispatch), dispatch);
check('GACC and land jurisdiction', /Southern California Coordination Center/.test(dispatch) && /San Bernardino National Forest/.test(dispatch));
const wx = await page.textContent('#fsWx');
check('NWS office, nearest town and Red Flag alert', /SGX/.test(wx) && /5 mi E of Hemet, CA/.test(wx) && /Red Flag Warning/.test(wx), wx);
const radio = await page.textContent('#fsRadio');
check('radio section: IA frequency zone and Broadcastify state link', /CA04/.test(radio) && await page.$('#fsRadio a[href="https://www.broadcastify.com/listen/stid/6"]') !== null, radio);
await page.waitForSelector('#fsCams .fscam', { timeout: 15000 });
const cams = await page.$$eval('#fsCams .fscam', e => e.map(x => x.textContent));
check('nearest camera listed (far one excluded) and pointed at the spot', cams.length === 1 && /Test Peak 1/.test(cams[0]) && /pointed at it now/.test(cams[0]), cams);
await page.waitForFunction(() => /Local Watcher/.test(document.getElementById('fsSocial')?.textContent || ''), null, { timeout: 15000 });
check('social: search links plus unverified Bluesky posts', await page.$('#fsSocial a[href^="https://x.com/search"]') !== null && /UNVERIFIED/.test(await page.textContent('#fsSocial')));
await page.waitForFunction(() => /Air Guard/.test(document.getElementById('fsTeam')?.textContent || ''), null, { timeout: 15000 });
const team = await page.textContent('#fsTeam');
check('team sources: national frequencies and California entries', /168\.6250/.test(team) && /CAL FIRE incidents/.test(team), team);
check('unreported start carries the unconfirmed warning', /Not in NIFC or CAL FIRE yet/.test(await page.textContent('#fsDet')));

/* radio desk: pasted scanner notes */
check('radio panel explains cloud receivers are not available without sign-in/cloud', /Pasted scanner notes still work/.test(await page.textContent('#fsScanner')));
await page.click('#fsNotesBox summary');
await page.fill('#fsNotesArea', 'Hemet, CA');
const hhmm = new Date(now - 10 * 60000); const tm = String(hhmm.getHours()).padStart(2, '0') + ':' + String(hhmm.getMinutes()).padStart(2, '0');
await page.fill('#fsNotes', tm + ' Engine 31 respond to a vegetation fire 4500 Pine Canyon Road\nEngine 31 on scene 2 acres moderate rate of spread structures threatened\nMedic 5 respond 100 Main Street for a fall');
await page.click('#fsNotesAdd');
await page.waitForSelector('#fsScanner li.st-radio', { timeout: 20000 });
const rad = await page.$$eval('#fsScanner li.st-radio', e => e.map(x => x.textContent));
check('one radio incident from the two fire calls (medical call ignored)', rad.length === 1 && /2 calls/.test(rad[0]), rad);
check('radio incident is geocoded, escalation flagged, satellite heat cross-linked', /4500 Pine Canyon Road/.test(rad[0]) && /structures threatened/.test(rad[0]) && /satellite heat/.test(rad[0]), rad[0]);
check('satellite row shows radio traffic nearby', /radio traffic/.test(await page.textContent('#fsList li.st-new')));
await page.click('#fsScanner li.st-radio');
await page.waitForFunction(() => /Radio: Wildfire/.test(document.getElementById('fsKit')?.textContent || ''), null, { timeout: 10000 });
const det = await page.textContent('#fsDet');
check('radio kit shows transcripts, size, escalation and the nearby satellite hotspot', /vegetation fire 4500 Pine Canyon Road/.test(det) && /2 acres/.test(det) && /structures threatened/.test(det) && /Hotspot .* km away/.test(det), det);
check('radio kit warns about machine transcription', /Machine-transcribed/.test(det));

/* map */
await page.waitForFunction(() => document.querySelector('#fsMap canvas'), null, { timeout: 20000 }).catch(() => {});
check('map rendered', await page.$('#fsMap canvas') !== null);

/* pure detector checks */
const unit = await page.evaluate(() => {
  const F = NS.FireStarts, t = Date.now(), H = 3600000;
  const c = F.cluster([{ lat: 40, lon: -110, t, kind: 'viirs', sat: 'NOAA-20', frp: 1 }, { lat: 40.012, lon: -110, t, kind: 'viirs', sat: 'NOAA-20', frp: 1 }, { lat: 40.03, lon: -110, t, kind: 'goes', sat: 'GOES-West', frp: 1 }, { lat: 40.2, lon: -110, t, kind: 'viirs', sat: 'NOAA-20', frp: 1 }]);
  const R = NS.Radio;
  return { clusters: c.map(x => x.n).sort().join(','), cls: R.classify('smoke check reported, possible new start').cat, none: R.classify('Medic 5 respond for a fall'),
    loc: R.extractLocations('working structure fire at elm street and 5th avenue').map(x => x.q).join('|'), down: R.classify('vegetation fire, forward progress stopped').downs.join() };
});
check('clustering: 2 km VIIRS links, GOES links up to 5 km, distant point separate', unit.clusters === '1,3', unit);
check('classifier: smoke check -> wildfire; medical -> nothing; stopped flagged', unit.cls === 'wildfire' && unit.none === null && /stopped/.test(unit.down), unit);
check('location extraction strips filler words', unit.loc === 'elm street and 5th avenue', unit);
check('no page errors (the CAL FIRE stub aborts on purpose)', errs.filter(e => !/ERR_FAILED/.test(e)).length === 0, errs);
await b.close();
process.exit(summary() ? 1 : 0);
