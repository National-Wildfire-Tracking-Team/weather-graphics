/* Model Forecasts (Weather data → Model Forecasts, #/data/models): HRRR / GFS forecast fields from NOAA Open Data on AWS as a regional map graphic
   (title slab with the model as kicker, color bar, valid-time chip, run line). Data access, decoding and rendering live in js/models.js. */
(function () {
  const { h, toast } = NS.ui;
  NS.ModelsView = async function () {
    const opt = { model: 'hrrr', field: 'gust', run: 'latest', fhr: 1, region: 'Lower 48', bbox: null, place: '', style: 'regional', title: '', subtitle: '' };
    let latest = {}, err = '', busy = false, titleEdited = false, subEdited = false;
    const root = h('div', {}, h('h1', {}, 'Model Graphics'),
      h('p', { class: 'sub' }, 'Forecast maps from the HRRR (3 km, hourly runs) and GFS (0.25°, every 6 hours) models, read directly from NOAA\'s public data on AWS (Open Data, no account needed). Only the one field you pick is downloaded and decoded in the browser. Every graphic shows the run, forecast hour and valid time.'),
      h('p', { class: 'hint' }, 'This page builds a complete forecast graphic. To put HRRR or GFS data on a graphic you already have (any template or blank canvas), open it and use Add → Weather data → HRRR / GFS model data, or "+ HRRR / GFS" on a selected map.'));
    const body = h('div', {}); root.append(body);
    const M = () => NS.Models.MODELS[opt.model];
    const runMs = () => opt.run === 'latest' ? latest[opt.model] : +opt.run;
    const auto = () => {
      const F = NS.Models.FIELDS[opt.field], r = runMs();
      if (!titleEdited) opt.title = F.name.replace(/\s*\(.*\)/, '').toUpperCase();   // the model name is in the kicker line above the title
      // No valid time here: it is shown (and kept in sync with the model layer) in the big time bottom-left.
      if (!subEdited) opt.subtitle = (r != null ? NS.Models.fmtRun(opt.model, r) + ' forecast ' : 'Forecast ') + F.name.replace(/\s*\(.*\)/, '').toLowerCase();
    };
    async function loadRun() {
      err = ''; draw();
      try { latest[opt.model] = await NS.Models.latestRun(opt.model); } catch (e) { err = e.message; }
      const hrs = latest[opt.model] != null ? M().hours(latest[opt.model]) : []; if (hrs.length && !hrs.includes(opt.fhr)) opt.fhr = 1;
      auto(); draw();
    }
    function draw() {
      body.innerHTML = '';
      const f = (l, ctl, hint) => h('div', { class: 'prop', style: 'max-width:680px;grid-template-columns:150px 1fr' }, h('label', {}, l), h('div', {}, ctl, hint ? h('div', { class: 'hint' }, hint) : null));
      const models = h('div', { class: 'row', style: 'gap:4px' }, Object.values(NS.Models.MODELS).map(m => h('button', { class: 'chip' + (opt.model === m.id ? ' on' : ''), 'aria-pressed': opt.model === m.id, 'data-model': m.id,
        onclick: () => { opt.model = m.id; opt.run = 'latest'; if (!NS.Models.FIELDS[opt.field].models.includes(m.id)) opt.field = 'gust'; loadRun(); } }, m.name)));
      const fields = h('select', { id: 'mdlField', 'aria-label': 'Field', onchange: e => { opt.field = e.target.value; auto(); draw(); } },
        Object.entries(NS.Models.FIELDS).filter(([, F]) => F.models.includes(opt.model)).map(([k, F]) => h('option', { value: k, selected: k === opt.field }, F.name)));
      const lr = latest[opt.model], runs = lr != null ? NS.Models.runs(opt.model, lr) : [];
      const runSel = h('select', { id: 'mdlRun', 'aria-label': 'Model run', onchange: e => { opt.run = e.target.value; auto(); draw(); } },
        h('option', { value: 'latest', selected: opt.run === 'latest' }, lr != null ? 'Latest (' + NS.Models.fmtRun(opt.model, lr) + ', ' + new Date(lr).toISOString().slice(0, 10) + ')' : 'Latest'),
        runs.slice(1).map(r => h('option', { value: String(r), selected: String(r) === String(opt.run) }, NS.Models.fmtRun(opt.model, r) + ', ' + new Date(r).toISOString().slice(0, 10))));
      const r = runMs(), hours = r != null ? M().hours(r) : [];
      const hrSel = h('select', { id: 'mdlHour', 'aria-label': 'Forecast hour', onchange: e => { opt.fhr = +e.target.value; auto(); draw(); } },
        hours.map(k => h('option', { value: k, selected: k === opt.fhr }, 'F' + String(k).padStart(2, '0') + ' · ' + NS.Models.fmtValid(r + k * 3600000))));
      const reg = h('select', { id: 'mdlRegion', 'aria-label': 'Region', onchange: e => { opt.region = e.target.value; opt.bbox = null; opt.place = ''; draw(); } },
        Object.keys(NS.VIEWS).filter(k => opt.model === 'gfs' || !/Alaska|Hawaii|Atlantic/.test(k)).map(k => h('option', { value: k, selected: !opt.bbox && opt.region === k }, k)), opt.bbox ? h('option', { value: '', selected: true }, opt.place) : null);
      const place = h('input', { type: 'search', id: 'mdlPlace', placeholder: 'or a state / city, e.g. Tennessee', 'aria-label': 'Center on a place', style: 'width:260px',
        onkeydown: async e => { if (e.key !== 'Enter' || !e.target.value.trim()) return; try { const res = await NS.geocode(e.target.value, NS.config.token, { country: 'us' }); const g = res.find(x => x.bbox) || res[0]; if (!g) throw new Error('No match.');
          opt.bbox = g.bbox ? [[g.bbox[0], g.bbox[1]], [g.bbox[2], g.bbox[3]]] : [[g.center[0] - 2.5, g.center[1] - 1.5], [g.center[0] + 2.5, g.center[1] + 1.5]]; opt.place = g.name; draw(); } catch (x) { toast('Place search failed: ' + x.message, 'err'); } } });
      const sty = h('select', { id: 'mdlStyle', 'aria-label': 'Basemap', onchange: e => { opt.style = e.target.value; } }, Object.entries(NS.STYLES).filter(([k]) => k !== 'custom' && (k !== 'broadcast' || NS.config.style)).map(([k, v]) => h('option', { value: k, selected: k === opt.style }, v.name)));
      const title = h('input', { type: 'text', id: 'mdlTitle', value: opt.title, oninput: e => { opt.title = e.target.value; titleEdited = true; } });
      const sub = h('input', { type: 'text', id: 'mdlSub', value: opt.subtitle, style: 'width:100%', oninput: e => { opt.subtitle = e.target.value; subEdited = true; } });
      body.append(f('Model', models, M().long), f('Field', fields), f('Run', runSel, err ? h('span', { class: 'tag err', style: 'white-space:normal' }, err) : lr == null ? 'Finding the latest run on AWS…' : null),
        f('Forecast hour', hrSel, 'Valid times are in this computer\'s time zone.'), f('Region', h('span', { class: 'row' }, reg, place)), f('Basemap', sty), f('Title', title), f('Subtitle', sub),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', id: 'mdlCreate', disabled: busy || lr == null || !NS.config.token, onclick: create }, busy ? 'Reading model data…' : 'Create graphic'),
          !NS.config.token ? h('span', { class: 'tag err' }, 'No Mapbox token configured') : null),
        h('p', { class: 'hint' }, 'Model output is a forecast, not an observation; label it as such on air. After creating, open the map in Map Studio to step through forecast hours (◀ ▶), add NWS alert outlines, or write the model value above each city ("Label cities with values"). The valid time on the graphic follows the hour chosen there.'));
    }
    async function create() {
      if (busy) return; busy = true; draw();
      try {
        const id = 'model-' + opt.model + '-' + opt.field, p = NS.Providers.find(x => x.id === id), cfg = { run: opt.run, fhr: opt.fhr };
        const data = await p.fetch(cfg);
        const extent = opt.bbox || NS.VIEWS[opt.region], brand = await NS.getBrand();
        const proj = await NS.Templates.modelGraphic(brand, { title: opt.title, subtitle: opt.subtitle, layerId: id, layerCfg: cfg, data, extent, style: opt.style === 'broadcast' && !NS.config.style ? 'dark' : opt.style, projection: 'mercator' });
        await NS.App.createProject(proj);
      } catch (e) { toast('Could not create the model graphic: ' + e.message, 'err', 9000); }
      busy = false; if (document.getElementById('mdlCreate')) draw();
    }
    auto(); draw(); loadRun();
    return root;
  };
})();
