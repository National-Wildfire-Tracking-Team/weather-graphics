/* "Add HRRR / GFS data" for any graphic (editor → Add → Weather data, or a map's properties).
   Two ways to use a model field in a graphic:
   - Map layer: the colored field goes on a map frame (an existing one, or a new one), with its color bar legend; the run,
     forecast hour and valid time travel with the layer and can be stepped later in Map Studio.
   - Values at places: the model value at each place typed (geocoded with Mapbox) is written as text, e.g. "NASHVILLE  72°F",
     plus an optional source line with model, run, forecast hour and valid time. Text is a frozen snapshot of that run/hour.
   Values only ever come from the decoded model grid; a place outside the model domain is reported, never filled in. */
(function () {
  const { h } = NS.ui;
  const pad2 = n => String(n).padStart(2, '0');

  function fmtValue(fid, v) {
    if (fid === 'temp') return Math.round(v) + '°F';
    if (fid === 'gust') return Math.round(v) + ' MPH';
    if (fid === 'refc') return Math.round(v) + ' dBZ';
    if (fid === 'qpf') return (v < 0.005 ? '0.00' : v.toFixed(2)) + '"';
    if (fid === 'snow') return (v < 0.05 ? '0' : v.toFixed(v < 10 ? 1 : 0)) + '"';
    return String(Math.round(v * 10) / 10);
  }
  const sourceLine = meta => NS.Models.MODELS[meta.model].name + ' ' + NS.Models.FIELDS[meta.field].name.replace(/\s*\(.*\)/, '').toLowerCase() + ' · ' + NS.Models.fmtRun(meta.model, meta.run).replace(/ \w+$/, '') + ' run · F' + pad2(meta.fhr) + ' · valid ' + NS.Models.fmtValid(meta.valid);

  /* Model value at each place: [{place, lon, lat, value, text}]; throws with a clear message if a place can't be found or is outside the grid. */
  async function valuesAt(model, field, run, fhr, places) {
    if (!NS.config.token) throw new Error('Place search needs a Mapbox token (Brand Settings → Map settings).');
    const runMs = run === 'latest' || run == null ? await NS.Models.latestRun(model) : +run;
    const fld = await NS.Models.loadField(model, field, runMs, +fhr), out = [];
    for (const place of places) {
      const res = await NS.geocode(place, NS.config.token, model === 'hrrr' ? { country: 'us' } : {});
      const g = res[0]; if (!g) throw new Error('Could not find "' + place + '".');
      const [lon, lat] = g.center, v = NS.Models.value(fld, lon, lat);
      if (isNaN(v)) throw new Error('"' + place + '" is outside the ' + NS.Models.MODELS[model].name + ' grid.');
      out.push({ place, found: g.name, lon, lat, value: v, text: fmtValue(field, v) });
    }
    return { meta: fld.meta, values: out };
  }

  /* Dialog. ed = NS.Editor; opts = {target: MapFrame to add to (optional), onEditMap(frame)}. */
  async function addDialog(ed, opts) {
    opts = opts || {};
    const maps = () => ed.canvas.getObjects().filter(o => o.type === 'MapFrame');
    const o = { model: 'hrrr', field: 'temp', run: 'latest', fhr: 1, mode: opts.mode || 'layer', map: opts.target ? opts.target.id : (maps()[0] ? maps()[0].id : 'new'), region: 'Lower 48', places: '', style: 'place', source: true };
    const latest = {}; let err = '';
    const body = h('div', { style: 'width:560px;max-width:100%', id: 'mdAdd' }), status = h('div', { class: 'hint', id: 'mdStatus', role: 'status', style: 'min-height:18px;margin-top:8px' });
    const row = (l, ...c) => h('div', { class: 'prop', style: 'grid-template-columns:140px 1fr' }, h('label', {}, l), h('div', { class: 'ctl' }, ...c));
    const M = () => NS.Models.MODELS[o.model];
    function draw() {
      body.innerHTML = '';
      const lr = latest[o.model], runMs = o.run === 'latest' ? lr : +o.run, hours = runMs != null ? M().hours(runMs) : [];
      const F = NS.Models.FIELDS[o.field]; if (F.noF0 && o.fhr === 0) o.fhr = 1;
      const model = h('select', { id: 'mdModel', 'aria-label': 'Model', onchange: e => { o.model = e.target.value; o.run = 'latest'; if (!NS.Models.FIELDS[o.field].models.includes(o.model)) o.field = 'temp'; loadRun(); } },
        Object.values(NS.Models.MODELS).map(m => h('option', { value: m.id, selected: m.id === o.model }, m.name + ' — ' + m.long)));
      const field = h('select', { id: 'mdField', 'aria-label': 'Variable', onchange: e => { o.field = e.target.value; draw(); } },
        Object.entries(NS.Models.FIELDS).filter(([, f]) => f.models.includes(o.model)).map(([k, f]) => h('option', { value: k, selected: k === o.field }, f.name)));
      const run = h('select', { id: 'mdRun', 'aria-label': 'Model run', onchange: e => { o.run = e.target.value; draw(); } },
        h('option', { value: 'latest', selected: o.run === 'latest' }, lr != null ? 'Latest (' + NS.Models.fmtRun(o.model, lr) + ', ' + new Date(lr).toISOString().slice(0, 10) + ')' : err ? 'Latest (unavailable)' : 'Latest (looking it up…)'),
        lr != null ? NS.Models.runs(o.model, lr).slice(1).map(r => h('option', { value: String(r), selected: String(r) === String(o.run) }, NS.Models.fmtRun(o.model, r) + ', ' + new Date(r).toISOString().slice(0, 10))) : null);
      const hr = h('select', { id: 'mdHour', 'aria-label': 'Forecast hour', onchange: e => { o.fhr = +e.target.value; } },
        hours.filter(k => !(F.noF0 && k === 0)).map(k => h('option', { value: k, selected: k === o.fhr }, 'F' + pad2(k) + ' · ' + NS.Models.fmtValid(runMs + k * 3600000))));
      const radio = (v, l) => h('label', { style: 'display:block' }, h('input', { type: 'radio', name: 'mdMode', value: v, checked: o.mode === v, 'data-mode': v, onchange: () => { o.mode = v; draw(); } }), ' ', l);
      body.append(row('Model', model), row('Variable', field), row('Run', run, err ? h('div', { class: 'tag err', style: 'white-space:normal' }, err) : null), row('Forecast hour', hr, h('div', { class: 'hint' }, 'Valid times are in this computer\'s time zone.')),
        row('Add as', h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, radio('layer', 'Color-filled layer on a map (with color bar)'), radio('values', 'Values at places, as text (works on any graphic)'))));
      if (o.mode === 'layer') {
        const ms = maps();
        const mapSel = h('select', { id: 'mdMap', 'aria-label': 'Map', onchange: e => { o.map = e.target.value; draw(); } },
          ms.map((m, i) => h('option', { value: m.id, selected: o.map === m.id }, (m.name || 'Map') + (ms.length > 1 ? ' ' + (i + 1) : ''))), h('option', { value: 'new', selected: o.map === 'new' || !ms.some(m => m.id === o.map) }, 'New map on this graphic'));
        body.append(row('Map', mapSel));
        if (o.map === 'new' || !ms.some(m => m.id === o.map)) {
          o.map = 'new';
          body.append(row('Region', h('select', { id: 'mdRegion', 'aria-label': 'Region', onchange: e => { o.region = e.target.value; } }, Object.keys(NS.VIEWS).filter(k => o.model === 'gfs' || !/Alaska|Hawaii|Atlantic/.test(k)).map(k => h('option', { value: k, selected: k === o.region }, k)))));
          if (!NS.config.token) body.append(h('div', { class: 'tag err' }, 'No Mapbox token configured'));
        }
        body.append(h('p', { class: 'hint' }, 'The field goes under the map\'s county lines and labels, and the color bar shows the run, hour and valid time. Use "Edit map…" to step through hours (◀ ▶) or label cities with values.'));
      } else {
        body.append(row('Places', h('textarea', { id: 'mdPlaces', rows: 4, placeholder: 'One per line, e.g.\nNashville, TN\nMemphis, TN\nKnoxville, TN', 'aria-label': 'Places, one per line', style: 'width:100%', oninput: e => { o.places = e.target.value; } }, o.places)),
          row('Text', h('select', { id: 'mdStyle', 'aria-label': 'Text style', onchange: e => { o.style = e.target.value; } }, [['place', 'Place and value (NASHVILLE  72°F)'], ['value', 'Value only (72°F)']].map(([v, l]) => h('option', { value: v, selected: v === o.style }, l)))),
          row('', h('label', {}, h('input', { type: 'checkbox', id: 'mdSource', checked: o.source, onchange: e => { o.source = e.target.checked; } }), ' Add a source line (model, run, forecast hour, valid time)')));
        body.append(h('p', { class: 'hint' }, 'Each value is read from the model grid at the place\'s location (interpolated). It is a snapshot of this run and hour; add again to update.'));
      }
      body.append(status);
    }
    async function loadRun() {
      err = ''; draw();
      try { latest[o.model] = await NS.Models.latestRun(o.model); } catch (e) { err = e.message; }
      const lr = latest[o.model]; if (lr != null && !M().hours(lr).includes(o.fhr)) o.fhr = 1;
      if (document.getElementById('mdAdd')) draw();
    }
    async function apply(dlg) {
      const btn = dlg.querySelector('.dlgfoot .btn.primary'), label = btn.textContent;
      btn.disabled = true; btn.textContent = 'Reading model data…'; status.className = 'hint'; status.textContent = 'Reading ' + M().name + ' from NOAA Open Data on AWS…';
      try {
        if (o.mode === 'layer') await addLayer(); else await addValues();
        return true;
      } catch (e) { status.className = 'tag err'; status.style.whiteSpace = 'normal'; status.textContent = e.message; btn.disabled = false; btn.textContent = label; return false; }
    }
    async function addLayer() {
      const id = 'model-' + o.model + '-' + o.field, p = NS.Providers.find(x => x.id === id); if (!p) throw new Error('That variable is not available from ' + M().name + '.');
      if (o.map === 'new' && !NS.config.token) throw new Error('No Mapbox token configured (Brand Settings → Map settings).');
      const cfg = { run: o.run, fhr: o.fhr }, data = await p.fetch(cfg);
      let m = maps().find(x => x.id === o.map);
      if (!m) {
        const st = NS.defaultMapState(o.region); st.projection = o.region === 'Lower 48' ? 'albers' : 'mercator';
        m = ed.addMap(st, Math.round(ed.p.canvas.w * .9), Math.round(ed.p.canvas.h * .8));
      }
      const st = m.mapState;
      st.layers[id] = Object.assign({ opacity: 0.85 }, st.layers[id], { on: true }, cfg);
      if (!st.layerOrder.includes(id)) st.layerOrder.unshift(id);   // model images go under the vector layers
      st.layerData[id] = { fetchedAt: Date.now(), data };
      if (NS.syncModelFields && NS.syncModelFields(ed.p, st)) ed.applyFields(true);
      NS.mapImages.delete(m.id); ed.refreshMap(m); ed.canvas.setActiveObject(m); ed.canvas.requestRenderAll(); ed.commit();
      opts.onDone && opts.onDone(m);
      NS.ui.toast(p.name + ' added to the map (' + p.describe(data) + ').', 'ok', 6000);
    }
    async function addValues() {
      const places = o.places.split(/\n|;/).map(s => s.trim()).filter(Boolean);
      if (!places.length) throw new Error('Type at least one place (one per line).');
      if (places.length > 30) throw new Error('At most 30 places at a time.');
      const r = await valuesAt(o.model, o.field, o.run, o.fhr, places), W = ed.p.canvas.w, H = ed.p.canvas.h, b = ed.brand || NS.DEFAULT_BRAND;
      const lines = r.values.map(x => o.style === 'value' ? x.text : x.place.split(',')[0].toUpperCase() + '  ' + x.text);
      const name = M().name + ' ' + NS.Models.FIELDS[o.field].name.replace(/\s*\(.*\)/, '').toLowerCase() + ' values · ' + NS.Models.fmtRun(o.model, r.meta.run) + ' F' + pad2(r.meta.fhr);
      const fs = Math.round(W / 30), t = ed.addText(lines.join('\n'), { fontSize: fs, fontWeight: 700, width: Math.round(W * 0.35), left: Math.round(W * 0.06), top: Math.round(H * 0.3), name });
      if (o.source) {
        ed.addText(sourceLine(r.meta).toUpperCase(), { fontFamily: b.fonts.body, fontSize: Math.round(W / 96), fontWeight: 600, fill: '#AEB8C6', width: Math.round(W * 0.5), left: t.left, top: t.top + t.getScaledHeight() + Math.round(fs * 0.4), name: 'Model source line' });
        ed.canvas.setActiveObject(t);
      }
      ed.canvas.requestRenderAll(); ed.commit();
      NS.ui.toast(r.values.length + ' model value(s) added: ' + r.values.map(x => x.found.split(',')[0] + ' ' + x.text).join(', ') + '.', 'ok', 8000);
    }
    draw(); loadRun();
    return NS.ui.dialog('Add HRRR / GFS data', body, [{ label: 'Cancel', value: null }, { label: 'Add to graphic', primary: true, onclick: apply }], { focus: false });
  }

  NS.ModelData = { addDialog, valuesAt, fmtValue, sourceLine };
})();
