/* Radio scanner desk (part of the New Starts tab): turns transcribed public-safety radio calls into possible incidents on a map.
   Calls come from NWTT receivers (Raspberry Pi + RTL-SDR, transcribed on the Pi by tools/radio-receiver/nwtt_radio.py) through the
   Phase 2 cloud table radio_calls (migration 20261127230000_radio_calls.sql), or from scanner notes a reporter pastes in (this browser only).
   Each call is classified by keywords (wildfire / smoke check, structure, vehicle, evacuation, hazmat), locations spoken in it (addresses,
   intersections, highway + mile marker) are geocoded with Mapbox near the receiver, and calls about the same thing are grouped into incidents.
   Everything here is UNVERIFIED radio traffic: transcription and geocoding both make mistakes, and the original wording is always shown. */
(function () {
  const { h, toast } = NS.ui;
  const HOUR = 3600000, LS_MANUAL = 'nsgs.radio.manual.v1';

  /* ---------- classification ---------- */
  const CATS = {
    wildfire: { label: 'Wildfire / smoke', color: '#F2453D', rank: 0, re: [
      /\b(vegetation|veg|brush|grass|wildland|timber|range|field|hillside|forest|bark) fire\b/, /\bwild ?fire\b/, /\bnew start\b/, /\bsmoke (check|investigation|report|sighting)\b/,
      /\binvestigat\w* (a |the )?(smoke|column)\b/, /\b(column|plume|header) of smoke\b/, /\b(rate of spread|forward (rate|progress))\b/, /\b\d+(\.\d+)? acres?\b/,
      /\bair ?attack\b/, /\b(air ?)?tankers?\b/, /\bvlat\b/, /\bseat \d+/, /\b(heli|helicopter|copter) ?\d*\b.*\b(bucket|drop|water)\b/, /\bdozers?\b/, /\bhand ?crews?\b/,
      /\bwildland (response|assignment|dispatch)\b/, /\bfull (wildland|vegetation|brush) (response|assignment)\b/, /\bspot fires?\b/, /\bslop ?over\b/, /\bhead of the fire\b/, /\b(left|right) flank\b/] },
    evac: { label: 'Evacuation / closure', color: '#F2B53D', rank: 1, re: [/\bevacuat\w*/, /\bshelter in place\b/, /\b(hard|road) closures?\b/, /\bclose (the )?(road|highway|freeway)\b/] },
    structure: { label: 'Structure fire', color: '#FF8A3D', rank: 2, re: [/\b(structure|house|residential|commercial|apartment|garage|barn|building|chimney) fire\b/, /\bfire in (a |the )?(building|structure|house|residence|home)\b/, /\bworking fire\b/, /\bfully involved\b/, /\b(smoke|flames|fire) showing\b/] },
    hazmat: { label: 'Hazmat', color: '#B38CFF', rank: 3, re: [/\bhaz ?mat\b/, /\bgas (leak|odor|smell)\b/, /\bnatural gas\b/, /\bfuel spill\b/, /\bchemical (spill|leak)\b/] },
    vehicle: { label: 'Vehicle fire', color: '#C9A227', rank: 4, re: [/\b(vehicle|car|truck|semi|rv|motorhome|tractor|auto) fire\b/] },
    otherfire: { label: 'Other fire', color: '#9AA7B8', rank: 5, re: [/\b(rubbish|dumpster|trash|garbage|electrical|transformer|pole|outside|illegal burn|debris) fire\b/] }
  };
  const UPGRADES = [[/\bstructures? (threatened|threat|involved)\b|\bstructure threat\b/, 'structures threatened'], [/\b(rapid|dangerous|critical|moderate to rapid) rate( of spread)?\b/, 'rapid spread'],
    [/\b(second|third|2nd|3rd|greater) alarm\b/, 'upgraded alarm'], [/\b(request\w*|need) (an? )?additional\b|\badditional (resources|engines|alarm)\b/, 'more resources requested'],
    [/\b(long[- ]range )?spotting\b/, 'spotting'], [/\bevacuat/, 'evacuations mentioned'], [/\b\d+(\.\d+)? acres?\b/, 'size given']];
  const DOWN = [[/\b(forward progress (has been )?stopped|holding at|knock ?down|knocked down|contained|containment)\b/, 'progress stopped / contained'],
    [/\b(cancel(led)?|false alarm|unfounded|no fire found|nothing found|controlled burn|control burn|permitted burn|pile burn|debris burn)\b/, 'cancelled / permitted burn']];
  function classify(text) {
    const t = ' ' + String(text || '').toLowerCase().replace(/[^\w.'& -]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    let best = null;
    Object.entries(CATS).forEach(([k, c]) => { const hits = c.re.filter(r => r.test(t)).length; if (hits && (!best || hits > best.hits || (hits === best.hits && c.rank < CATS[best.cat].rank))) best = { cat: k, hits }; });
    if (!best) return null;
    const ups = UPGRADES.filter(([r]) => r.test(t)).map(u => u[1]), downs = DOWN.filter(([r]) => r.test(t)).map(d => d[1]);
    const acres = (t.match(/\b(\d+(?:\.\d+)?) acres?\b/) || [])[1];
    return { cat: best.cat, label: CATS[best.cat].label, hits: best.hits, ups, downs, acres: acres ? +acres : null };
  }

  /* ---------- location extraction ---------- */
  const SUF = '(?:street|st|road|rd|avenue|ave|drive|dr|lane|ln|way|boulevard|blvd|court|ct|place|pl|highway|hwy|trail|trl|circle|cir|parkway|pkwy|canyon|grade|loop|terrace|ter)';
  const NAME = "(?:(?:north|south|east|west|n|s|e|w)\\s+)?[a-z0-9][a-z0-9']*(?:\\s+[a-z][a-z']*){0,2}";
  const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const STOP = new Set('a an the at on in of to for and near off fire fires respond responding reported report reports copy cross units unit engine medic battalion working structure vehicle vegetation brush grass smoke check is was be there their we got have has with from by into onto'.split(' '));
  // Drop filler words the street-name pattern swallowed ("fire at elm street" -> "elm street"), keep direction prefixes.
  const clean = s => { const w = s.split(' '); while (w.length > 1 && (STOP.has(w[0]) || (/^\d+$/.test(w[0]) && w.length > 2 && !/^\d/.test(w[1]) && STOP.has(w[1])))) w.shift(); return w.join(' '); };
  function extractLocations(text) {
    const t = String(text || '').toLowerCase().replace(/[,;]/g, ' ').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/g, w => NUMW[w]).replace(/\s+/g, ' ');
    const out = [], add = (q, kind, prec) => { q = q.replace(/\s+/g, ' ').trim(); let o = out.find(o => o.q === q); if (!o && q.length > 4) out.push(o = { q, kind, prec }); return o || {}; };
    let m;
    const reAddr = new RegExp('\\b(\\d{2,6})\\s+(' + NAME + ')\\s+(' + SUF + ')\\b', 'g');
    while ((m = reAddr.exec(t))) { if (!STOP.has(m[2].split(' ')[0])) add(m[1] + ' ' + m[2] + ' ' + m[3], 'address', 1); }
    const reX = new RegExp('\\b(' + NAME + '\\s+' + SUF + ')\\s+(?:and|at|&|near|cross(?:ing)? of)\\s+(' + NAME + '(?:\\s+' + SUF + ')?)\\b', 'g');
    while ((m = reX.exec(t))) { const a = clean(m[1]).replace(/^\d+\s+/, ''), b = clean(m[2]); if (a.split(' ').length > 1 && b && !STOP.has(b.split(' ')[0])) add(a + ' and ' + b, 'intersection', 2); }
    const reHwy = new RegExp("\\b(?:(?:state )?(?:highway|hwy|route|sr|interstate|i|us|freeway))[ -]?(\\d{1,3})\\b(?:.{0,40}?\\b(?:mile ?(?:marker|post)|post ?mile|mm|pm)\\s*(\\d{1,3}(?:\\.\\d)?))?(?:.{0,30}?\\b(?:at|and|near)\\s+(?:the\\s+)?(" + NAME + "(?:\\s+" + SUF + ")?))?", 'g');
    while ((m = reHwy.exec(t))) add(('highway ' + m[1] + (m[3] && !/^(mile|post|the|a)\b/.test(m[3]) ? ' and ' + m[3] : '')), m[2] ? 'highway-mm' : 'highway', m[3] ? 2 : 3).mm = m[2];
    const reNear = /\b(?:in the area of|area of|vicinity of|near|off of|off)\s+((?:the\s+)?[a-z][a-z']+(?:\s+[a-z][a-z']+){0,2}\s+(?:park|school|ranch|estates|canyon|creek|lake|ridge|mountain|peak|reservoir|campground|trailhead|airport|mall|road|rd|street|avenue|drive))\b/g;
    while ((m = reNear.exec(t))) add(m[1].replace(/^the\s+/, ''), 'landmark', 3);
    out.forEach(o => { if (o.mm) o.note = 'mile marker ' + o.mm; });
    return out.sort((a, b) => a.prec - b.prec).slice(0, 4);
  }

  /* ---------- geocoding (Mapbox v6, near the receiver) ---------- */
  const gcache = new Map();
  async function geocode(loc, rx) {
    const token = NS.config && NS.config.token; if (!token) throw new Error('No Mapbox token configured');
    const k = loc.q + '|' + rx.center_lat.toFixed(2) + ',' + rx.center_lon.toFixed(2);
    if (gcache.has(k)) return gcache.get(k);
    const dLat = rx.radius_km / 111, dLon = rx.radius_km / (111 * Math.cos(rx.center_lat * Math.PI / 180));
    const p = (async () => {
      const u = 'https://api.mapbox.com/search/geocode/v6/forward?' + new URLSearchParams({ q: loc.q, limit: '1', country: 'us', proximity: rx.center_lon + ',' + rx.center_lat,
        bbox: [rx.center_lon - dLon, rx.center_lat - dLat, rx.center_lon + dLon, rx.center_lat + dLat].map(v => v.toFixed(4)).join(','),
        types: loc.kind === 'landmark' ? 'poi,street,locality,neighborhood,place' : 'address,street,secondary_address', access_token: token });
      const d = await NS.fetchJSON(u, 12000), f = (d.features || [])[0];
      if (!f) return null;
      const [lon, lat] = f.geometry.coordinates, pr = f.properties || {};
      return { lat, lon, name: pr.full_address || pr.name, type: pr.feature_type, exact: pr.feature_type === 'address' };
    })().catch(e => { gcache.delete(k); throw e; });
    gcache.set(k, p); return p;
  }

  /* ---------- grouping ---------- */
  const km = (a, b, c, d) => NS.FireStarts.km(a, b, c, d);
  const COMPAT = { wildfire: ['wildfire', 'evac', 'otherfire'], evac: ['wildfire', 'evac', 'structure', 'hazmat'], structure: ['structure', 'evac'], hazmat: ['hazmat', 'evac'], vehicle: ['vehicle', 'wildfire'], otherfire: ['otherfire', 'wildfire'] };
  /* calls: [{id, t, rx, channel, talkgroup, transcript, cls, geo}] (newest or oldest first; sorted here).
     Located calls join an incident of a compatible category within 3 km and 90 min of its last call. Unlocated calls on the same receiver
     channel within 15 minutes of a located call are attached as follow-up traffic; the rest stay "unlocated". */
  function group(calls) {
    const inc = [], unloc = [];
    calls.slice().sort((a, b) => a.t - b.t).forEach(c => {
      if (!c.cls) return;
      if (c.geo) {
        const g = inc.find(i => COMPAT[i.cat].includes(c.cls.cat) && c.t - i.last <= 90 * 60000 && km(i.lat, i.lon, c.geo.lat, c.geo.lon) <= 3);
        if (g) { g.calls.push(c); g.last = c.t; if (CATS[c.cls.cat].rank < CATS[g.cat].rank) g.cat = c.cls.cat; if (c.geo.exact && !g.exact) Object.assign(g, { lat: c.geo.lat, lon: c.geo.lon, place: c.geo.name, exact: true }); }
        else inc.push({ id: 'rad:' + c.id, cat: c.cls.cat, lat: c.geo.lat, lon: c.geo.lon, place: c.geo.name, exact: c.geo.exact, first: c.t, last: c.t, rx: c.rx, calls: [c] });
      } else {
        const g = inc.slice().reverse().find(i => i.rx === c.rx && i.calls.some(x => x.channel === c.channel) && c.t - i.last <= 15 * 60000);
        if (g) { g.calls.push(c); g.last = c.t; } else unloc.push(c);
      }
    });
    inc.forEach(i => { const all = i.calls.map(c => c.cls); i.ups = [...new Set(all.flatMap(c => c.ups))]; i.downs = [...new Set(all.flatMap(c => c.downs))];
      i.acres = all.reduce((m, c) => c.acres != null ? c.acres : m, null); i.label = CATS[i.cat].label; i.color = CATS[i.cat].color; });
    return { incidents: inc.sort((a, b) => b.last - a.last), unlocated: unloc.sort((a, b) => b.t - a.t) };
  }

  /* ---------- data: cloud receivers + manual notes ---------- */
  const store = { receivers: [], calls: [], err: '', status: 'idle', chan: null, manual: [] };
  const loadManual = () => { try { const v = JSON.parse(localStorage.getItem(LS_MANUAL)); return Array.isArray(v) ? v.filter(c => Date.now() - c.t < 48 * HOUR) : []; } catch (e) { return []; } };
  const saveManual = a => { try { localStorage.setItem(LS_MANUAL, JSON.stringify(a.slice(-500))); } catch (e) { toast('Could not save notes: ' + e.message, 'err'); } };
  const cloudReady = () => NS.Cloud && NS.Cloud.status === 'ready';
  function rxById(id) { return store.receivers.find(r => r.id === id) || store.manualRx.find(r => r.id === id) || null; }
  store.manualRx = [];
  async function process(raw) {
    // classify + geocode; geocoding runs a few at a time and never blocks the list.
    const out = raw.map(c => Object.assign(c, { cls: c.cls === undefined ? classify(c.transcript) : c.cls }));
    const todo = out.filter(c => c.cls && c.geo === undefined), rx = c => rxById(c.rx);
    let i = 0; const worker = async () => { while (i < todo.length) { const c = todo[i++], r = rx(c); c.geo = null; if (!r) continue;
      for (const loc of extractLocations(c.transcript)) { try { const g = await geocode(loc, r); if (g && km(r.center_lat, r.center_lon, g.lat, g.lon) <= r.radius_km * 1.25) { c.geo = Object.assign({ from: loc.q, kind: loc.kind, note: loc.note }, g); break; } } catch (e) { c.geoErr = e.message; break; } } } };
    await Promise.all([worker(), worker(), worker()]);
    return out;
  }
  async function load(hours, onUpdate) {
    store.manual = loadManual(); store.err = '';
    const manual = store.manual.map(c => Object.assign({}, c));
    store.manualRx = [...new Map(store.manual.map(c => [c.rx, c.rxInfo])).values()].filter(Boolean);
    let cloud = [];
    if (cloudReady()) {
      try {
        const rr = await NS.Cloud.client.rpc('gs_radio_receivers'); if (rr.error) throw rr.error;
        store.receivers = rr.data || [];
        const q = await NS.Cloud.client.from('radio_calls').select('id,receiver_id,received_at,channel,talkgroup,freq_hz,duration_s,transcript').gte('received_at', new Date(Date.now() - hours * HOUR).toISOString()).order('received_at', { ascending: false }).limit(3000);
        if (q.error) throw q.error;
        cloud = (q.data || []).map(r => ({ id: 'c' + r.id, t: Date.parse(r.received_at), rx: r.receiver_id, channel: r.channel || r.talkgroup || '', talkgroup: r.talkgroup, freq: r.freq_hz, dur: r.duration_s, transcript: r.transcript }));
        store.status = 'cloud';
        subscribe(onUpdate);
      } catch (e) { store.err = /gs_radio_receivers|radio_calls|does not exist|schema cache/i.test(e.message || '') ? 'The radio desk is not set up in the cloud yet (migration 20261127230000_radio_calls.sql has not been applied).' : NS.Cloud.msg ? NS.Cloud.msg(e) : e.message; store.status = 'error'; }
    } else store.status = NS.Cloud && NS.Cloud.status !== 'off' ? 'signedout' : 'nocloud';
    store.calls = await process([...cloud, ...manual.filter(c => Date.now() - c.t < hours * HOUR)]);
    return store;
  }
  function subscribe(onUpdate) {
    if (store.chan || !cloudReady()) return;
    store.chan = NS.Cloud.client.channel('radio-calls-' + Math.random().toString(36).slice(2, 8))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'radio_calls' }, async p => {
        const r = p.new; const c = (await process([{ id: 'c' + r.id, t: Date.parse(r.received_at), rx: r.receiver_id, channel: r.channel || r.talkgroup || '', talkgroup: r.talkgroup, freq: r.freq_hz, dur: r.duration_s, transcript: r.transcript }]))[0];
        store.calls.unshift(c); if (onUpdate) onUpdate(c);
      }).subscribe();
  }
  function unsubscribe() { if (store.chan) { try { NS.Cloud.client.removeChannel(store.chan); } catch (e) {} store.chan = null; } }

  // "HH:MM text" lines (or plain lines = now) from a reporter listening to a scanner. Area = a receiver-like circle around a geocoded place.
  function parseNotes(text, rxInfo) {
    const now = new Date(), out = [];
    String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 200).forEach((l, i) => {
      const m = /^(\d{1,2}):(\d{2})\s*(am|pm)?\s*[-–:]?\s*(.+)$/i.exec(l); let t = Date.now(), body = l;
      if (m) { let hh = +m[1] % 12 + (/pm/i.test(m[3] || '') ? 12 : 0); if (!m[3]) hh = +m[1]; const d = new Date(now); d.setHours(hh, +m[2], 0, 0); if (d - now > 5 * 60000) d.setDate(d.getDate() - 1); t = d.getTime(); body = m[4]; }
      out.push({ id: 'm' + Date.now().toString(36) + i, t, rx: rxInfo.id, rxInfo, channel: 'Scanner notes', transcript: body.slice(0, 1000), manual: true });
    });
    return out;
  }

  /* ---------- free official dispatch feeds (data/dispatch-feeds.json) ----------
     Some agencies publish live CAD incidents as open data. Each feed maps its own field names; incidents arrive geocoded, so they skip the
     transcription and geocoding steps. Adapters: socrata (SODA JSON) and arcgis (FeatureServer query). Times without a zone use feed.tz. */
  function zonedToUtc(str, tz) {
    const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?/.exec(String(str || '')); if (!m) return Date.parse(str);
    if (/[zZ]|[+-]\d\d:?\d\d$/.test(str) || !tz) return Date.parse(str);
    const guess = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    const off = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
      return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t; };
    let t = guess - off(guess); t = guess - off(t); return t;
  }
  function localIso(t, tz) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second; }
  const ADAPTERS = {
    async socrata(f, since) {
      const q = new URLSearchParams({ $where: f.time + " > '" + localIso(since, f.tz) + "'", $order: f.time + ' DESC', $limit: '1000' });
      const d = await NS.fetchJSON(f.url + (f.url.includes('?') ? '&' : '?') + q, 25000);
      if (!Array.isArray(d)) throw new Error((d && d.message) || 'Unexpected response');
      return d.map(r => ({ id: r[f.idField], t: zonedToUtc(r[f.time], f.tz), lat: +r[f.lat], lon: +r[f.lon], type: r[f.kind] || '', address: r[f.address] || '' }));
    },
    async arcgis(f, since) {
      const q = new URLSearchParams({ where: f.where || '1=1', outFields: '*', orderByFields: f.time + ' DESC', resultRecordCount: '1000', returnGeometry: 'true', outSR: '4326', f: 'json' });
      const d = await NS.fetchJSON(f.url.replace(/\/?$/, '') + '/query?' + q, 25000);
      if (d.error) throw new Error(d.error.message || 'Query failed');
      return (d.features || []).map(x => { const a = x.attributes || {}, g = x.geometry || {}, tv = a[f.time];
        return { id: a[f.idField], t: typeof tv === 'number' ? tv : zonedToUtc(tv, f.tz), lat: f.lat ? +a[f.lat] : +g.y, lon: f.lon ? +a[f.lon] : +g.x, type: a[f.kind] || '', address: a[f.address] || '' }; })
        .filter(x => x.t >= since);
    }
  };
  let feedsP = null;
  const loadFeedList = () => feedsP || (feedsP = NS.fetchJSON('data/dispatch-feeds.json', 15000).then(d => (d.feeds || []).filter(f => f.enabled !== false && ADAPTERS[f.type]), e => { feedsP = null; throw e; }));
  async function loadFeeds(hours) {
    const out = { incidents: [], status: [] }, since = Date.now() - hours * HOUR;
    let feeds; try { feeds = await loadFeedList(); } catch (e) { out.status.push({ name: 'Dispatch feed list', err: e.message }); return out; }
    await Promise.all(feeds.map(async f => {
      try {
        const rows = (await ADAPTERS[f.type](f, since)).filter(r => isFinite(r.lat) && isFinite(r.lon) && r.lat && r.t >= since);
        let n = 0;
        rows.forEach(r => { const cls = classify(r.type); if (!cls) return; n++;
          out.incidents.push({ id: 'disp:' + f.id + ':' + (r.id || r.t + r.address), kind: 'dispatch', feed: f, cat: cls.cat, label: CATS[cls.cat].label, color: CATS[cls.cat].color, lat: r.lat, lon: r.lon,
            place: r.address, exact: true, first: r.t, last: r.t, t: r.t, type: r.type, ups: [], downs: [], acres: null, calls: [] }); });
        out.status.push({ name: f.name, n: rows.length, kept: n, home: f.home });
      } catch (e) { out.status.push({ name: f.name, err: e.message, home: f.home }); }
    }));
    return out;
  }

  NS.Radio = { CATS, zonedToUtc, loadFeeds, classify, extractLocations, group, geocode, store, load, unsubscribe, parseNotes, loadManual, saveManual, rxById, cloudReady };
})();
