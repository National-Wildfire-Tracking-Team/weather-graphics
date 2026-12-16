/* River Gauges (Weather data → River Gauges, #/data/gauges): find an NWS river gauge, preview its hydrograph (observed stage +
   official NWS forecast over the flood-category bands) and make a graphic from it: a full-screen hydrograph with a fact panel, or a
   map of gauges coloured by flood category. Data: NOAA NWPS (api.water.noaa.gov, gauge metadata + stage/flow) and the NOAA
   riv_gauges MapServer (gauge search and the map layer `river-gauges` in providers.js). Nothing is invented: missing forecasts,
   categories or records are shown as missing. */
(function () {
  const { h, toast } = NS.ui;
  const MS = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/water/riv_gauges/MapServer/';
  const NWPS = 'https://api.water.noaa.gov/nwps/v1/gauges/';
  const DAY = 86400000;
  /* status -> [label, color, rank]. Flood categories use the NWPS hydrograph colours. */
  const STATUS = {
    major: ['Major flooding', '#CC33FF', 4], moderate: ['Moderate flooding', '#FF0000', 3], minor: ['Minor flooding', '#FF9900', 2], action: ['Action stage', '#FFFF00', 1],
    no_flooding: ['Below flood stage', '#2ECC71', 0], not_defined: ['No flood categories', '#9AA7B8', -1], low_threshold: ['Below low-water threshold', '#B5651D', -1],
    obs_not_current: ['Observation not current', '#6B7A90', -2], out_of_service: ['Out of service', '#6B7A90', -3]
  };
  const FLOODING = ['action', 'minor', 'moderate', 'major'];
  const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
  const st = s => STATUS[s] || [String(s || 'Unknown').replace(/_/g, ' '), '#9AA7B8', -1];

  async function getJSON(url, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 30000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) { let m = ''; try { m = (await r.json()).message || ''; } catch (e) {} throw new Error((m || 'HTTP ' + r.status) + ' (' + new URL(url).host + ')'); }
      const d = await r.json(); if (d && d.error) throw new Error((d.error.message || 'Query failed') + ' (' + new URL(url).host + ')'); return d;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'Timed out contacting ' + new URL(url).host : e.message || 'Network error'); }
    finally { clearTimeout(t); }
  }
  const num = v => { const n = parseFloat(v); return isFinite(n) && n > -900 ? n : null; };
  const sq = s => String(s).replace(/'/g, "''");

  const G = NS.Gauges = {
    STATUS, FLOODING, STATES, status: st,
    /* Gauge list from the riv_gauges MapServer. o = {q, state, flooding, source: 'observed'|'forecast'}. Rows sorted worst first. */
    async search(o) {
      o = o || {}; const fc = o.source === 'forecast', where = [];
      if (o.state) where.push("state='" + sq(o.state) + "'");
      if (o.flooding || (!o.state && !o.q)) where.push("status IN ('" + FLOODING.join("','") + "')");
      if (o.q) { const Q = sq(String(o.q).trim().toUpperCase().replace(/[%_]/g, '')); if (Q) where.push("(gaugelid='" + Q + "' OR UPPER(location) LIKE '%" + Q + "%' OR UPPER(waterbody) LIKE '%" + Q + "%')"); }
      const d = await getJSON(MS + (fc ? 15 : 0) + '/query?' + new URLSearchParams({ where: where.join(' AND '), outFields: 'gaugelid,status,location,waterbody,state,wfo,units,action,flood,moderate,major,latitude,longitude,' + (fc ? 'forecast,fcsttime' : 'observed,obstime'),
        returnGeometry: 'false', resultRecordCount: '2000', f: 'json' }), 45000);
      return (d.features || []).map(f => { const a = f.attributes; return { lid: a.gaugelid, name: a.location, river: a.waterbody, state: a.state, wfo: a.wfo, status: a.status, units: a.units || 'ft',
        value: num(fc ? a.forecast : a.observed), time: fc ? a.fcsttime : a.obstime, lon: +a.longitude, lat: +a.latitude, cats: { action: num(a.action), minor: num(a.flood), moderate: num(a.moderate), major: num(a.major) } }; })
        .filter(r => r.lid && isFinite(r.lon) && isFinite(r.lat))
        .sort((a, b) => st(b.status)[2] - st(a.status)[2] || String(a.name).localeCompare(String(b.name)));
    },
    /* GeoJSON for the `river-gauges` map layer. cfg = {state, source, flooding (default true), labels: 'stage'|'name'|'both'|'none'} */
    async mapData(cfg) {
      const flooding = cfg.flooding !== false;
      if (!flooding && !cfg.state) throw new Error('Choose a state to map gauges below flood stage (there are too many nationwide).');
      const rows = (await G.search({ state: cfg.state, flooding, source: cfg.source })).filter(r => st(r.status)[2] >= (flooding ? 1 : 0));
      const fcst = cfg.source === 'forecast', lab = cfg.labels || 'stage';
      return { type: 'FeatureCollection', meta: { source: fcst ? 'forecast' : 'observed', state: cfg.state || '', count: rows.length },
        features: rows.map(r => { const s = st(r.status), stage = r.value != null ? NS.Charts.fmtV(r.value) + ' ' + (r.units || 'ft') : '';
          return { type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { id: r.lid, name: r.name, river: r.river, st: r.state, status: r.status, value: r.value, units: r.units,
            color: s[1], fill: s[1], stroke: s[1], rank: s[2], size: 7 + Math.max(0, s[2]) * 1.5,
            label: lab === 'none' ? '' : lab === 'name' ? shortName(r.name) : lab === 'both' ? shortName(r.name) + (stage ? ' ' + stage : '') : stage,
            lgTitle: s[0].toUpperCase(), lgSub: fcst ? 'highest category in the NWS forecast' : 'observed now', lgOrder: s[2] } }; }) };
    },
    /* Gauge metadata + stage/flow series from NWPS. */
    async load(lid) {
      lid = String(lid || '').trim().toUpperCase(); if (!/^[A-Z0-9]{3,6}$/.test(lid)) throw new Error('Not a gauge ID: ' + lid);
      const [g, sf] = await Promise.all([getJSON(NWPS + lid), getJSON(NWPS + lid + '/stageflow').catch(e => ({ error: e.message }))]);
      return { gauge: g, stageflow: sf, fetchedAt: Date.now() };
    },
    catOf(v, cats) {
      if (v == null) return null; let out = null;
      FLOODING.forEach(k => { if (cats[k] != null && v >= cats[k]) out = k; });
      return out || (FLOODING.some(k => cats[k] != null) ? 'no_flooding' : 'not_defined');
    },
    /* Everything a graphic needs, from load()'s result. days = observed history kept (default 7). */
    summarize(d, days) {
      days = days || 7; const g = d.gauge, sf = d.stageflow || {}, fl = g.flood || {}, C = fl.categories || {};
      const cats = {}; FLOODING.forEach(k => { cats[k] = num(C[k] && C[k].stage); });
      const ser = s => ((s && s.data) || []).map(p => [Date.parse(p.validTime), num(p.primary)]).filter(p => isFinite(p[0]) && p[1] != null).sort((a, b) => a[0] - b[0]);
      let obs = ser(sf.observed); const last = obs.length ? obs[obs.length - 1][0] : Date.now();
      obs = obs.filter(p => p[0] >= last - days * DAY);
      const fcst = ser(sf.forecast).filter(p => p[0] > last - 3600000);
      const latest = obs.length ? { t: obs[obs.length - 1][0], v: obs[obs.length - 1][1] } : null;
      const cr = fcst.length ? fcst.reduce((a, b) => b[1] > a[1] ? b : a) : null;
      const crest = cr && (!latest || cr[1] > latest.v + 0.05) ? { t: cr[0], v: cr[1] } : null;   // a crest only when the forecast rises; steady/falling has none
      const fEnd = fcst.length ? fcst[fcst.length - 1][0] : null;
      const hist = ((fl.crests && fl.crests.historic) || []).filter(c => num(c.stage) != null).sort((a, b) => b.stage - a.stage), rec = hist[0] ? { v: +hist[0].stage, t: Date.parse(hist[0].occurredTime), prelim: hist[0].preliminary === 'P' } : null;
      const peak = Math.max(latest ? latest.v : -Infinity, crest ? crest.v : -Infinity);
      const imp = (fl.impacts || []).filter(i => num(i.stage) != null && i.stage <= peak).sort((a, b) => b.stage - a.stage)[0] || null;
      const units = fl.stageUnits || (sf.observed && sf.observed.primaryUnits) || 'ft';
      const usable = s => s && s.primaryName && /stage/i.test(s.primaryName);
      return { lid: g.lid, name: g.name, river: (String(g.name || '').match(/^(.*?) (at|near|below|above) /i) || [])[1] || '', place: String(g.name || '').replace(/^.*? (at|near|below|above) /i, ''),
        state: g.state && g.state.abbreviation, county: g.county, wfo: g.wfo && g.wfo.abbreviation, rfc: g.rfc && g.rfc.abbreviation, lat: g.latitude, lon: g.longitude, tz: NS.Charts.validTz(g.timeZone),
        units, cats, obs, fcst, latest, crest, record: rec, impact: imp ? { v: +imp.stage, text: String(imp.statement || '').trim() } : null,
        latestCat: latest ? G.catOf(latest.v, cats) : null, crestCat: crest ? G.catOf(crest.v, cats) : null,
        issued: sf.forecast && sf.forecast.issuedTime ? Date.parse(sf.forecast.issuedTime) : null, stageOk: !sf.observed || usable(sf.observed) || !sf.observed.primaryName,
        error: sf.error || null, fetchedAt: d.fetchedAt, days, fcstEnd: fEnd };
    },
    hydroSpec(s, o) {
      o = o || {};
      return { type: 'hydro', lid: s.lid, days: s.days, title: '', units: s.units, obs: s.obs, fcst: s.fcst, cats: s.cats, tz: s.tz, now: s.latest && s.latest.t, issued: s.fcst.length ? s.issued : null, crest: s.crest ? [s.crest.t, s.crest.v] : null,
        noForecast: s.fcst.length ? '' : 'NO NWS FORECAST ISSUED FOR THIS GAUGE', w: o.w || 1240, h: o.h || 700, font: o.font || 'Barlow', textColor: o.textColor || '#E8EDF3' };
    },
    /* Text for the fact panel (graphic fields g_*). */
    facts(s) {
      const u = (s.units || 'ft').toUpperCase(), v = x => NS.Charts.fmtV(x) + ' ' + u;
      const when = (t, o) => new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: s.tz, weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }, o || {})).format(t).toUpperCase();
      const catTxt = k => k ? st(k)[0].toUpperCase() : '';
      const others = FLOODING.filter(k => k !== 'minor' && s.cats[k] != null).map(k => k.toUpperCase() + ' ' + NS.Charts.fmtV(s.cats[k]));
      return {
        g_latest: s.latest ? v(s.latest.v) : 'NO DATA', g_latestCat: catTxt(s.latestCat), g_latestTime: s.latest ? 'AS OF ' + when(s.latest.t) : '',
        g_crest: s.crest ? v(s.crest.v) : s.fcst.length ? 'NO CREST' : 'NO FORECAST', g_crestCat: s.crest ? catTxt(s.crestCat) : '',
        g_crestTime: s.crest ? when(s.crest.t, { minute: undefined }) : s.fcst.length ? 'STEADY OR FALLING THROUGH ' + when(s.fcstEnd, { minute: undefined, timeZoneName: undefined }) : 'NO NWS FORECAST FOR THIS GAUGE',
        g_flood: s.cats.minor != null ? v(s.cats.minor) : 'NOT SET', g_cats: others.join(' · '),
        g_record: s.record ? v(s.record.v) : 'NO RECORD LISTED', g_recordDate: s.record ? new Date(s.record.t).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase() + (s.record.prelim ? ' (PRELIMINARY)' : '') : '',
        g_impact: s.impact ? clip('AT ' + v(s.impact.v) + ': ' + s.impact.text, 300) : '', g_showImpact: !!s.impact
      };
    },
    catColor: k => k ? st(k)[1] : '#6B7A90',
    /* Text colour that reads on a category colour (yellow/orange/green need dark text). */
    catInk: k => ['action', 'minor', 'no_flooding'].includes(k) ? '#0C1119' : '#FFFFFF',
    /* Graphic text defaults for a gauge. */
    autoText(s) {
      const k = s.crest && st(s.crestCat)[2] > st(s.latestCat)[2] ? s.crestCat : s.latestCat, r = st(k)[2];
      return { kicker: r >= 1 ? (s.crest && k === s.crestCat && s.crestCat !== s.latestCat ? 'RIVER FLOOD FORECAST' : 'RIVER FLOODING') : 'RIVER GAUGE',
        title: s.name || s.lid, subtitle: [s.county ? s.county + ' County' : '', s.state].filter(Boolean).join(', ') + (r >= 1 ? ' · ' + st(k)[0] + (k === s.crestCat && s.crestCat !== s.latestCat ? ' forecast' : '') : '') };
    }
  };
  /* Shorten long NWS impact statements at a word boundary so they fit the fact panel (the full text is in the preview and editable). */
  const clip = (t, n) => t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n - 1)).replace(/[,;:.]$/, '') + '…';
  const shortName = n => String(n || '').replace(/^.*? (at|near|below|above) /i, '');

  /* Draw a hydrograph spec into a <canvas> (preview), scaled to cssW. */
  function preview(spec, cssW) {
    const k = cssW / spec.w, el = h('canvas', { id: 'ggPreview', style: 'width:100%;height:auto;display:block;background:#0C1119;border:1px solid var(--border);border-radius:var(--radius-sm)' });
    const sc = new fabric.StaticCanvas(el, { width: spec.w * k, height: spec.h * k, backgroundColor: '#0C1119', enableRetinaScaling: true });
    const g = NS.Charts.build(spec); g.set({ left: 0, top: 0 }); sc.add(g); sc.setZoom(k); sc.renderAll(); el.__fab = sc; return el;
  }

  NS.GaugesView = async function () {
    const opt = { q: '', state: '', flooding: true, days: 7, title: '', subtitle: '', kicker: '', mapSrc: 'observed', mapLabels: 'stage' };
    let rows = null, err = '', busy = false, sel = null, selErr = '', loading = false, data = null, edited = {}, building = false;
    const root = h('div', {}, h('h1', {}, 'River Gauges'),
      h('p', { class: 'sub' }, 'Find an NWS river gauge, check its hydrograph (observed stage and the official NWS forecast against the flood categories), then make a full-screen hydrograph graphic or a map of gauges coloured by flood category.'));
    const search = h('div', {}), list = h('div', {}), detail = h('div', {}), mapSec = h('div', {});
    root.append(search, list, detail, mapSec);

    async function runSearch() {
      busy = true; err = ''; drawSearch(); drawList();
      try { rows = await G.search({ q: opt.q, state: opt.state, flooding: opt.flooding }); } catch (e) { rows = null; err = 'Could not search the NWS river gauges: ' + e.message; }
      busy = false; drawSearch(); drawList(); drawMapSec();
    }
    function drawSearch() {
      search.innerHTML = '';
      const q = h('input', { type: 'search', id: 'ggQ', value: opt.q, placeholder: 'River, place or gauge ID (e.g. Ohio River, Pittsburgh, PTTP1)', style: 'flex:1;min-width:260px', oninput: e => { opt.q = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') runSearch(); } });
      const s = h('select', { id: 'ggState', 'aria-label': 'State', onchange: e => { opt.state = e.target.value; runSearch(); } }, h('option', { value: '' }, 'All states'), STATES.map(x => h('option', { value: x, selected: x === opt.state }, x)));
      search.append(...[h('div', { class: 'row', style: 'margin-bottom:10px' }, q, s,
        h('label', { class: 'row', style: 'gap:4px' }, h('input', { type: 'checkbox', id: 'ggFlood', checked: opt.flooding, onchange: e => { opt.flooding = e.target.checked; runSearch(); } }), 'Only at or above action stage'),
        h('button', { class: 'btn primary', id: 'ggSearch', disabled: busy, onclick: runSearch }, busy ? 'Searching…' : 'Search')),
        !opt.flooding && !opt.state && !opt.q ? h('p', { class: 'hint' }, 'Type a name or choose a state to list gauges below flood stage.') : null].filter(Boolean));
    }
    function drawList() {
      list.innerHTML = '';
      if (err) { list.append(h('div', { class: 'tag err', style: 'white-space:normal;margin-bottom:12px' }, err)); return; }
      if (!rows) { list.append(h('p', { class: 'hint' }, busy ? 'Contacting NOAA…' : '')); return; }
      const counts = FLOODING.slice().reverse().map(k => [k, rows.filter(r => r.status === k).length]).filter(x => x[1]);
      list.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:6px' }, h('h2', { style: 'margin:0' }, rows.length + ' gauge' + (rows.length === 1 ? '' : 's')),
        h('div', { class: 'row', id: 'ggCounts' }, counts.map(([k, n]) => h('span', { class: 'tag', style: 'border-color:' + st(k)[1] }, h('span', { style: 'display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;background:' + st(k)[1] }), n + ' ' + st(k)[0].toLowerCase())))));
      if (!rows.length) { list.append(h('p', { class: 'hint', id: 'ggEmpty' }, opt.flooding ? 'No gauges at or above action stage match. Untick "Only at or above action stage" to see every gauge.' : 'No gauges match.')); return; }
      const shown = rows.slice(0, 300);
      list.append(h('div', { style: 'max-height:340px;overflow:auto;border:1px solid var(--border);border-radius:var(--radius-sm);margin-bottom:16px' },
        h('table', { id: 'ggList', class: 'tbl', style: 'width:100%;border-collapse:collapse;font-size:13px' },
          h('thead', {}, h('tr', {}, ['', 'Gauge', 'State', 'Stage', 'Flood stage', 'Status'].map(t => h('th', { style: 'text-align:left;padding:6px 8px;position:sticky;top:0;background:var(--panel)' }, t)))),
          h('tbody', {}, shown.map(r => h('tr', { 'data-lid': r.lid, tabindex: 0, style: 'cursor:pointer;border-top:1px solid var(--border);' + (sel === r.lid ? 'background:rgba(76,155,255,.15)' : ''), onclick: () => pick(r.lid), onkeydown: e => { if (e.key === 'Enter') pick(r.lid); } },
            h('td', { style: 'padding:6px 8px;width:14px' }, h('span', { style: 'display:inline-block;width:11px;height:11px;border-radius:50%;background:' + st(r.status)[1] })),
            h('td', { style: 'padding:6px 8px' }, h('b', {}, r.name), h('span', { class: 'hint' }, ' · ' + r.lid)), h('td', { style: 'padding:6px 8px' }, r.state || ''),
            h('td', { style: 'padding:6px 8px' }, r.value != null ? NS.Charts.fmtV(r.value) + ' ' + r.units : '—'), h('td', { style: 'padding:6px 8px' }, r.cats.minor != null ? NS.Charts.fmtV(r.cats.minor) + ' ' + r.units : '—'),
            h('td', { style: 'padding:6px 8px' }, st(r.status)[0])))))),
        ...(rows.length > shown.length ? [h('p', { class: 'hint' }, 'Showing the first 300 (worst first). Narrow the search to see the rest.')] : []));
    }

    async function pick(lid) {
      sel = lid; selErr = ''; data = null; loading = true; edited = {}; drawList(); drawDetail();
      try { data = await G.load(lid); } catch (e) { selErr = 'Could not load gauge ' + lid + ': ' + e.message; }
      loading = false; if (sel !== lid) return; autoText(); drawDetail();
      const d = document.getElementById('ggDetail'); if (d && d.scrollIntoView) d.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    function autoText() {
      if (!data) return; const t = G.autoText(G.summarize(data, opt.days));
      ['kicker', 'title', 'subtitle'].forEach(k => { if (!edited[k]) opt[k] = t[k]; });
    }
    function drawDetail() {
      detail.innerHTML = '';
      if (!sel) return;
      const box = h('div', { id: 'ggDetail', style: 'margin-bottom:18px' }); detail.append(box);
      if (loading) { box.append(h('h2', {}, sel), h('p', { class: 'hint' }, 'Loading the gauge from NOAA NWPS…')); return; }
      if (selErr) { box.append(h('h2', {}, sel), h('div', { class: 'tag err', style: 'white-space:normal' }, selErr)); return; }
      const s = G.summarize(data, opt.days), f = G.facts(s), chip = k => k ? h('span', { class: 'tag', style: 'background:' + G.catColor(k) + ';color:' + G.catInk(k) + ';border-color:' + G.catColor(k) }, st(k)[0]) : null;
      const card = (label, big, sub, k) => h('div', { class: 'tile', style: 'padding:10px;gap:4px;justify-content:flex-start;cursor:default' }, h('span', { class: 'hint', style: 'font-weight:700;letter-spacing:.08em' }, label), h('b', { style: 'font:800 26px/28px var(--font-display)' }, big), sub ? h('span', { class: 'hint' }, sub) : null, chip(k));
      const days = h('select', { id: 'ggDays', 'aria-label': 'Observed history', onchange: e => { opt.days = +e.target.value; drawDetail(); } }, [2, 3, 5, 7, 10, 14, 30].map(n => h('option', { value: n, selected: n === opt.days }, n + ' days of observations')));
      const fld = (label, key, id) => h('div', { class: 'prop', style: 'max-width:720px;grid-template-columns:110px 1fr' }, h('label', {}, label), h('input', { type: 'text', id, value: opt[key], oninput: e => { opt[key] = e.target.value; edited[key] = true; } }));
      const add = (...k) => box.append(...k.filter(x => x != null && x !== false));
      add(h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, s.name + ' (' + s.lid + ')'),
        h('div', { class: 'row' }, h('a', { class: 'btn sm', href: 'https://water.noaa.gov/gauges/' + s.lid.toLowerCase(), target: '_blank', rel: 'noopener' }, 'Open on water.noaa.gov'), h('button', { class: 'btn sm', id: 'ggReload', onclick: () => pick(sel) }, 'Reload'))),
        h('p', { class: 'hint', style: 'margin:2px 0 10px' }, [s.county ? s.county + ' County' : '', s.state, s.wfo ? 'NWS ' + s.wfo : '', s.rfc].filter(Boolean).join(' · ')),
        s.error ? h('div', { class: 'tag warn', style: 'white-space:normal;margin-bottom:8px' }, 'Stage data unavailable: ' + s.error) : null,
        !s.stageOk ? h('div', { class: 'tag warn', style: 'white-space:normal;margin-bottom:8px' }, 'This gauge reports ' + (data.stageflow.observed.primaryName || 'another value') + ' rather than stage; check the axis before publishing.') : null,
        h('div', { id: 'ggFacts', style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px' },
          card('LATEST', f.g_latest, f.g_latestTime, s.latestCat), card('FORECAST CREST', f.g_crest, f.g_crestTime, s.crestCat), card('FLOOD STAGE', f.g_flood, f.g_cats), card('RECORD CREST', f.g_record, f.g_recordDate)),
        h('div', { class: 'row', style: 'margin-bottom:8px' }, days, h('span', { class: 'hint' }, s.obs.length + ' observations · ' + s.fcst.length + ' forecast points' + (s.issued && s.fcst.length ? ' · forecast issued ' + new Date(s.issued).toLocaleString() : ''))));
      const pv = h('div', { style: 'max-width:1100px;margin-bottom:10px' }); box.append(pv);
      try { pv.append(preview(G.hydroSpec(s), Math.min(1100, (root.clientWidth || 1100)))); } catch (e) { pv.append(h('div', { class: 'tag err' }, 'Preview failed: ' + e.message)); }
      if (s.impact) add(h('p', { class: 'hint', id: 'ggImpact', style: 'max-width:1100px' }, h('b', {}, 'NWS impact statement at ' + NS.Charts.fmtV(s.impact.v) + ' ' + s.units + ': '), s.impact.text));
      add(h('h3', {}, 'Hydrograph graphic'), fld('Kicker', 'kicker', 'ggKicker'), fld('Title', 'title', 'ggTitle'), fld('Subtitle', 'subtitle', 'ggSub'),
        h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', id: 'ggCreate', disabled: building || !s.obs.length && !s.fcst.length, onclick: createHydro }, building ? 'Building…' : 'Create hydrograph graphic'),
          !s.obs.length && !s.fcst.length ? h('span', { class: 'tag warn' }, 'No stage data to plot') : null),
        h('p', { class: 'hint' }, 'Observed stages are provisional. The graphic keeps the data loaded now; select the hydrograph in the editor and press "Refresh gauge data" to update it.'));
    }
    async function createHydro() {
      if (building || !data) return; building = true; drawDetail();
      try {
        const s = G.summarize(data, opt.days), brand = await NS.getBrand();
        const p = await NS.Templates.gaugeGraphic(brand, { sum: s, kicker: opt.kicker, title: opt.title, subtitle: opt.subtitle });
        await NS.App.createProject(p);
      } catch (e) { toast('Could not create the graphic: ' + e.message, 'err', 9000); }
      building = false; if (document.getElementById('ggCreate')) drawDetail();
    }

    function drawMapSec() {
      mapSec.innerHTML = '';
      const srcSel = h('select', { id: 'ggMapSrc', 'aria-label': 'Map data', onchange: e => { opt.mapSrc = e.target.value; } }, [['observed', 'Observed now'], ['forecast', 'Highest category in the NWS forecast']].map(([v, l]) => h('option', { value: v, selected: v === opt.mapSrc }, l)));
      const labSel = h('select', { id: 'ggMapLabels', 'aria-label': 'Labels', onchange: e => { opt.mapLabels = e.target.value; } }, [['stage', 'Stage'], ['name', 'Place name'], ['both', 'Place + stage'], ['none', 'No labels']].map(([v, l]) => h('option', { value: v, selected: v === opt.mapLabels }, l)));
      mapSec.append(h('h2', {}, 'Gauge map graphic'),
        h('p', { class: 'hint' }, 'A regional map of the gauges at or above action stage' + (opt.state ? ' in ' + opt.state : ' nationwide') + ', coloured by NWS flood category, with a legend. Uses the state chosen above.'),
        h('div', { class: 'row' }, h('label', {}, 'Data ', srcSel), h('label', {}, 'Labels ', labSel),
          h('button', { class: 'btn primary', id: 'ggMapCreate', disabled: building || !NS.config.token, onclick: createMap }, building ? 'Building…' : 'Create gauge map'),
          !NS.config.token ? h('span', { class: 'tag err' }, 'No Mapbox token configured') : null));
    }
    async function createMap() {
      if (building) return; building = true; drawMapSec();
      try {
        const cfg = { state: opt.state, source: opt.mapSrc, flooding: true, labels: opt.mapLabels }, fc = await G.mapData(cfg);
        if (!fc.features.length) throw new Error('No gauges at or above action stage' + (opt.state ? ' in ' + opt.state : '') + (opt.mapSrc === 'forecast' ? ' in the forecast' : '') + ' right now.');
        const xs = fc.features.map(f => f.geometry.coordinates[0]), ys = fc.features.map(f => f.geometry.coordinates[1]);
        let ext = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
        const pad = Math.max(0.6, (ext[1][0] - ext[0][0]) * 0.12, (ext[1][1] - ext[0][1]) * 0.12); ext = [[ext[0][0] - pad, ext[0][1] - pad], [ext[1][0] + pad, ext[1][1] + pad]];
        const worst = fc.features.reduce((a, f) => Math.max(a, f.properties.rank), 0), brand = await NS.getBrand();
        const p = await NS.Templates.alertGraphic(brand, { look: 'regional', kicker: 'RIVER GAUGES', title: opt.mapSrc === 'forecast' ? 'RIVER FLOOD FORECAST' : 'RIVER FLOODING',
          subtitle: (opt.state ? opt.state + ' · ' : '') + fc.features.length + ' gauge' + (fc.features.length === 1 ? '' : 's') + ' at or above action stage' + (opt.mapSrc === 'forecast' ? ' in the forecast' : '') + (worst >= 2 ? ' · worst: ' + Object.values(STATUS).find(s => s[2] === worst)[0].toLowerCase() : ''),
          extent: ext, projection: 'mercator', data: fc, layerId: 'river-gauges', layerCfg: cfg, category: 'weather', templateId: 'river-gauge-map', asOf: Date.now(), asOfTpl: 'RIVER GAUGES AS OF {v}',
          source: [brand.orgName, 'NOAA / NWS National Water Prediction Service'].filter(Boolean).join(' · ') });
        const m = p.objects.find(o => o.type === 'MapFrame'), lo = m.mapState.layerOrder; lo.splice(lo.indexOf('river-gauges'), 1); lo.push('river-gauges');   // gauges above the county lines
        delete m.mapState.layers['river-gauges'].solid;
        await NS.App.createProject(p);
      } catch (e) { toast('Could not create the map: ' + e.message, 'err', 9000); }
      building = false; if (document.getElementById('ggMapCreate')) drawMapSec();
    }

    drawSearch(); drawList(); drawMapSec(); runSearch();
    return root;
  };
})();
