/* Today's Risks (Weather data → Today's Risks, #/data/today): every official risk valid today in one place.
   Reads the Day 1 products already in the provider registry (SPC convective + tornado/wind/hail, WPC excessive rainfall,
   SPC fire weather and dry thunderstorms, WPC winter products, NHC storms) plus the NWS warnings in effect right now,
   lists which ones have areas today, and builds one graphic from the ticked risks: one map per risk (panels) or all
   risks on one map. Each risk stays a normal map layer (refreshable in Map Studio, with its own legend).
   Nothing is invented: a product with no areas says so, and a failed source is shown as failed. */
(function () {
  const { h, toast } = NS.ui;
  /* Draw order is bottom -> top for the combined map (broad/winter underneath, warnings on top). */
  const RISKS = [
    { id: 'spc-d1-overview', label: 'Severe thunderstorms', product: 'SPC Day 1 Convective Outlook (categorical)', group: 'Severe weather', noThunder: true },
    { id: 'spc-d1-tornado-lik', label: 'Tornadoes', product: 'SPC Day 1 tornado probability', group: 'Severe weather' },
    { id: 'spc-d1-wind-lik', label: 'Damaging winds', product: 'SPC Day 1 wind probability', group: 'Severe weather' },
    { id: 'spc-d1-hail-lik', label: 'Large hail', product: 'SPC Day 1 hail probability', group: 'Severe weather' },
    { id: 'ero-d1', label: 'Flash flooding', product: 'WPC Excessive Rainfall Outlook, Day 1', group: 'Flooding' },
    { id: 'fire-d1-wind', label: 'Fire weather', product: 'SPC Day 1 Fire Weather Outlook (wind / low humidity)', group: 'Fire weather' },
    { id: 'fire-d1-dryt', label: 'Dry thunderstorms', product: 'SPC Day 1 Fire Weather Outlook (dry lightning)', group: 'Fire weather' },
    { id: 'wssi-overall-d1', label: 'Winter storm impacts', product: 'WPC Winter Storm Severity Index, Day 1', group: 'Winter weather' },
    { id: 'snow-fcst', label: 'Heavy snow (4"+)', product: 'WPC probability of 4"+ snow, Day 1', group: 'Winter weather' },
    { id: 'ice-d1', label: 'Ice (0.25"+)', product: 'WPC probability of 0.25"+ ice, Day 1', group: 'Winter weather' },
    { id: 'nhc-tropical', label: 'Tropical cyclones', product: 'NHC active storms (cone and track)', group: 'Tropical' },
    { id: 'nws-ffw', label: 'Flash flood warnings', product: 'NWS warnings in effect now', group: 'Warnings now', now: true },
    { id: 'nws-svr', label: 'Severe thunderstorm warnings', product: 'NWS warnings in effect now', group: 'Warnings now', now: true },
    { id: 'nws-tornado', label: 'Tornado warnings', product: 'NWS warnings in effect now', group: 'Warnings now', now: true }
  ];
  function rank(id) { return ['wssi-overall-d1', 'snow-fcst', 'ice-d1', 'ero-d1', 'fire-d1-wind', 'fire-d1-dryt', 'spc-d1-overview', 'spc-d1-hail-lik', 'spc-d1-wind-lik', 'spc-d1-tornado-lik', 'nhc-tropical', 'nws-ffw', 'nws-svr', 'nws-tornado'].indexOf(id); }
  const THUNDER = /^(TSTM|THUNDER|GENERAL)/i;
  const today = () => new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();

  function oneLayerState(id, data) { const s = NS.defaultMapState('Lower 48'); s.layers[id] = { on: true, opacity: 0.85 }; s.layerOrder = [id]; s.layerData[id] = { fetchedAt: Date.now(), data }; return s; }
  /* What a product shows today: legend entries (e.g. SLIGHT, 5% TORNADO) and whether there is any real risk area. */
  function describe(r, data) {
    const feats = (data && data.features) || [];
    let entries = []; try { entries = NS.legendEntries(oneLayerState(r.id, data)); } catch (e) {}
    if (r.noThunder) entries = entries.filter(e => !THUNDER.test(e.title));
    const n = r.noThunder ? entries.length : feats.length;
    return { n: feats.length, risk: n > 0, entries };
  }
  function bbox(fcs) {
    let w = 180, s = 90, e = -180, n = -90;
    const walk = c => { if (!Array.isArray(c)) return; if (typeof c[0] === 'number') { if (c[0] < w) w = c[0]; if (c[0] > e) e = c[0]; if (c[1] < s) s = c[1]; if (c[1] > n) n = c[1]; } else c.forEach(walk); };
    fcs.forEach(fc => (fc.features || []).forEach(f => f.geometry && walk(f.geometry.coordinates)));
    if (w > e) return null;
    const pw = Math.max(1.5, (e - w) * 0.08), ph = Math.max(1, (n - s) * 0.08);
    return [[Math.max(-179, w - pw), Math.max(-85, s - ph)], [Math.min(179, e + pw), Math.min(85, n + ph)]];
  }
  const inLower48 = e => e[0][0] > -130 && e[1][0] < -60 && e[0][1] > 22 && e[1][1] < 51;

  NS.TodayRisksView = async function () {
    const items = RISKS.map(r => Object.assign({}, r, { p: NS.Providers.find(p => p.id === r.id), status: 'loading', data: null, info: null, err: '', on: false }));
    const opt = { layout: 'auto', region: 'fit', style: NS.config.style ? 'broadcast' : 'dark', title: "TODAY'S WEATHER RISKS", subtitle: today(), burns: true, look: 'standard' };
    let busy = false, loadedAt = null;
    const root = h('div', {}, h('h1', {}, "Today's Risks"),
      h('p', { class: 'sub' }, 'Every official risk in place for today, from the SPC, WPC and NHC Day 1 products and the NWS warnings in effect right now. Tick the risks to show, then create one graphic: a map per risk, or all of them on one map.'));
    const bar = h('div', { class: 'row', style: 'margin-bottom:10px' }), list = h('div', { id: 'trList' }), form = h('div', { id: 'trForm' }), dock = h('div', { class: 'stickybar', id: 'trDock' });
    root.append(bar, list, form, dock);
    /* Always-visible summary at the bottom of the screen: how many risks are ticked, jump to the options, or create straight away with them. */
    function drawDock() {
      const sel = chosen(), fs = document.getElementById('trCreate');
      dock.innerHTML = '';
      dock.append(h('b', {}, busy ? 'Loading today\'s risks…' : sel.length ? sel.length + ' risk' + (sel.length > 1 ? 's' : '') + ' ticked' : 'Tick at least one risk'),
        h('span', { class: 'sp', style: 'flex:1' }),
        h('button', { class: 'btn sm', onclick: () => form.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, 'Title, layout and region ↓'),
        h('button', { class: 'btn primary', id: 'trDockCreate', disabled: !fs || fs.disabled, onclick: () => { const b = document.getElementById('trCreate'); if (b && !b.disabled) b.click(); } }, 'Create graphic'));
      dock.hidden = !items.length;
    }

    /* SPC tornado/wind/hail likelihood risks also get SPC's conditional-intensity (hatched) areas, e.g. the tornado "EF2+ possible" hatch.
       A failed hatch fetch never blocks the risk: the graphic is made without it and the user is told. */
    async function loadHatch(it) {
      it.hatch = null; const m = /^spc-d1-(tornado|wind|hail)-lik$/.exec(it.id); if (!m) return;
      const hp = NS.Providers.find(p => p.id === 'spc-d1-' + m[1] + '-int'); if (!hp) return;
      try { const d = await hp.fetch({}); if (d && d.features && d.features.length) it.hatch = { id: hp.id, data: d }; }
      catch (e) { toast('SPC ' + m[1] + ' hatched (significant) areas could not be loaded: ' + e.message, 'err', 8000); }
    }
    const addHatch = (ms, it, cfg) => { if (!it.hatch) return; ms.layers[it.hatch.id] = Object.assign({ on: true, opacity: 0.85 }, cfg || {}); ms.layerData[it.hatch.id] = { fetchedAt: Date.now(), data: it.hatch.data }; ms.layerOrder.push(it.hatch.id); };

    async function load() {
      items.forEach(it => { it.status = 'loading'; it.err = ''; }); busy = true; draw();
      await Promise.all(items.map(async it => {
        if (!it.p) { it.status = 'error'; it.err = 'Layer not available in this build.'; return; }
        try { it.data = await it.p.fetch({}); it.info = describe(it, it.data); it.status = it.info.risk ? 'risk' : 'none'; it.on = it.info.risk; await loadHatch(it); }
        catch (e) { it.status = 'error'; it.err = e.message; it.data = null; it.on = false; }
        drawList();
      }));
      busy = false; loadedAt = Date.now(); draw();
    }
    function draw() { drawBar(); drawList(); drawForm(); }
    function drawBar() {
      bar.innerHTML = '';
      const nRisk = items.filter(i => i.status === 'risk').length, nErr = items.filter(i => i.status === 'error').length;
      bar.append(...[h('button', { class: 'btn', id: 'trRefresh', disabled: busy, onclick: load }, busy ? 'Loading…' : 'Refresh'),
        busy ? h('span', { class: 'hint' }, 'Reading today\'s outlooks and warnings…') : h('span', { class: 'tag ' + (nRisk ? 'ok' : ''), id: 'trCount' }, nRisk + ' of ' + items.length + ' products show a risk today'),
        nErr ? h('span', { class: 'tag err' }, nErr + ' source' + (nErr > 1 ? 's' : '') + ' failed') : null,
        loadedAt ? h('span', { class: 'hint' }, 'Loaded ' + new Date(loadedAt).toLocaleTimeString()) : null,
        h('span', { class: 'sp', style: 'flex:1' }),
        h('button', { class: 'btn sm', id: 'trAll', disabled: busy, onclick: () => { items.forEach(i => { i.on = i.status === 'risk'; }); draw(); } }, 'Select all risks'),
        h('button', { class: 'btn sm', id: 'trNone', onclick: () => { items.forEach(i => { i.on = false; }); draw(); } }, 'Clear')].filter(Boolean));
    }
    function drawList() {
      list.innerHTML = ''; let group = '';
      const t = h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['', 'Risk', 'Today', 'Product'].map(x => h('th', {}, x)))));
      const tb = h('tbody', {});
      items.forEach(it => {
        if (it.group !== group) { group = it.group; tb.append(h('tr', {}, h('td', { colspan: 4, style: 'padding-top:10px;font-weight:700;color:var(--ink-muted);text-transform:uppercase;font-size:11px;letter-spacing:.04em' }, group))); }
        const ents = it.info ? it.info.entries : [];
        const today = it.status === 'loading' ? h('span', { class: 'hint' }, 'Loading…')
          : it.status === 'error' ? h('span', { class: 'tag err', style: 'white-space:normal', title: it.err }, 'Failed: ' + it.err.slice(0, 80))
          : it.status === 'none' ? h('span', { class: 'hint' }, it.now ? 'None in effect' : 'No risk areas today')
          : ents.length ? h('span', { class: 'row', style: 'gap:6px' }, ents.slice(0, 5).map(e => h('span', { class: 'row', style: 'gap:4px;flex-wrap:nowrap' }, h('span', { style: 'width:12px;height:12px;border-radius:2px;flex:none;background:' + e.fill }), h('b', {}, e.title))), ents.length > 5 ? h('span', { class: 'hint' }, '+' + (ents.length - 5)) : null)
          : h('b', {}, it.info.n + (it.now ? ' in effect' : ' area' + (it.info.n === 1 ? '' : 's')));
        tb.append(h('tr', { 'data-risk': it.id, class: it.status === 'risk' ? '' : 'dim' },
          h('td', {}, h('input', { type: 'checkbox', 'data-risk-cb': it.id, 'aria-label': it.label, checked: it.on, disabled: it.status !== 'risk', onchange: e => { it.on = e.target.checked; drawForm(); } })),
          h('td', {}, h('b', {}, it.label)), h('td', {}, today), h('td', { class: 'hint' }, it.product)));
      });
      t.append(tb); list.append(t);
    }
    const chosen = () => items.filter(i => i.on && i.status === 'risk' && i.data);
    const layout = () => opt.layout === 'auto' ? (chosen().length > 1 ? 'panels' : 'combined') : opt.layout;
    function drawForm() {
      form.innerHTML = ''; queueMicrotask(drawDock);   // dock mirrors the Create button's state
      const sel = chosen(), f = (l, ctl, hint) => h('div', { class: 'prop', style: 'max-width:640px;grid-template-columns:130px 1fr' }, h('label', {}, l), h('div', {}, ctl, hint ? h('div', { class: 'hint' }, hint) : null));
      const lay = h('select', { id: 'trLayout', 'aria-label': 'Layout', onchange: e => { opt.layout = e.target.value; drawForm(); } },
        [['auto', 'Automatic (panels for 2+ risks)'], ['panels', 'One map per risk (panels, up to 9)'], ['combined', 'All risks on one map']].map(([v, l]) => h('option', { value: v, selected: v === opt.layout }, l)));
      const reg = h('select', { id: 'trRegion', 'aria-label': 'Region', onchange: e => { opt.region = e.target.value; } }, h('option', { value: 'fit', selected: opt.region === 'fit' }, 'Fit to the selected risks'), Object.keys(NS.VIEWS).map(k => h('option', { value: k, selected: opt.region === k }, k)));
      const sty = h('select', { id: 'trStyle', 'aria-label': 'Basemap', onchange: e => { opt.style = e.target.value; } }, Object.entries(NS.STYLES).filter(([k]) => k !== 'custom' && (k !== 'broadcast' || NS.config.style)).map(([k, v]) => h('option', { value: k, selected: opt.style === k }, v.name)));
      const look = h('select', { id: 'trLook', 'aria-label': 'Look', onchange: e => { opt.look = e.target.value; drawForm(); } },
        [['standard', 'Standard (title bar, filled risk areas)'], ['headline', 'Risk headline (banner in the risk color, outlined risks, legend card)']].map(([v, l]) => h('option', { value: v, selected: v === opt.look }, l)));
      const tooMany = opt.look !== 'headline' && layout() === 'panels' && sel.length > 9;
      form.append(h('h2', {}, 'Graphic'), f('Look', look, opt.look === 'headline' ? 'One map with every ticked risk drawn as thick outlines (flash flooding also gets the WPC rainfall forecast, smoothed, underneath), a title banner in the color of the highest risk and a callout with that risk\'s official definition. Make the social sizes with the format tabs in the editor.' : null),
        opt.look === 'headline' ? null : f('Layout', lay, layout() === 'panels' ? 'Each panel is a map with one risk and its own legend, all framed on the same area so they compare at a glance.' : 'All ticked risks are drawn on one map (winter and flooding underneath, severe weather and warnings on top) with one combined legend.'),
        sel.some(i => i.id === 'ero-d1') ? f('Burn scars', h('label', {}, h('input', { type: 'checkbox', id: 'trBurns', checked: opt.burns, onchange: e => { opt.burns = e.target.checked; } }), ' Show 2024 and 2025 burn scars inside the flash-flood risk area'), 'Burned ground floods and produces debris flows in much less rain. Only wildfire perimeters (100+ acres, NIFC) that touch the Excessive Rainfall area are drawn' + (layout() === 'panels' ? ', on the flash-flooding map.' : '.')) : null,
        f('Region', reg), f('Basemap', sty),
        f('Title', h('input', { type: 'text', id: 'trTitle', value: opt.title, oninput: e => { opt.title = e.target.value; } })),
        f('Subtitle', h('input', { type: 'text', id: 'trSub', value: opt.subtitle, style: 'width:100%', oninput: e => { opt.subtitle = e.target.value; } })),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', id: 'trCreate', disabled: busy || !sel.length || tooMany || !NS.config.token, onclick: create }, 'Create graphic'),
          h('span', { class: 'tag ' + (sel.length ? 'ok' : 'warn'), id: 'trSel' }, sel.length ? sel.length + ' risk' + (sel.length > 1 ? 's' : '') + ': ' + sel.map(i => i.label).join(', ') : busy ? 'Waiting for data…' : 'No risks selected'),
          tooMany ? h('span', { class: 'tag err' }, 'Panels hold up to 9 risks; untick some or use one map.') : null, !NS.config.token ? h('span', { class: 'tag err' }, 'No Mapbox token configured') : null),
        h('p', { class: 'hint' }, 'Outlooks are official NOAA products with no SLA; warnings change minute to minute. The graphic keeps the snapshot taken now and shows the "as of" time; refresh layers in Map Studio (⟳) to update. Confirm with SPC, WPC, NHC and the local NWS office before publishing.'));
    }

    async function create() {
      const sel = chosen(); if (!sel.length) return;
      const btn = document.getElementById('trCreate'); if (btn) { btn.disabled = true; btn.textContent = 'Building…'; } const db = document.getElementById('trDockCreate'); if (db) { db.disabled = true; db.textContent = 'Building…'; }
      try {
        let burns = [];
        if (opt.burns && sel.some(i => i.id === 'ero-d1')) burns = await Promise.all([2025, 2024].map(async y => { const id = 'burn-' + y, cfg = { on: true, opacity: 0.85, within: 'ero', minAcres: 100 }; return { id, cfg, data: await NS.Providers.find(p => p.id === id).fetch(cfg) }; }));
        await NS.App.createProject(opt.look === 'headline' ? await buildHeadline(sel, burns) : await build(sel, layout(), burns));
      }
      catch (e) { toast('Could not create the graphic: ' + e.message, 'err', 9000); if (btn) { btn.disabled = false; btn.textContent = 'Create graphic'; } drawDock(); }
    }
    /* Risk headline look: one map, every risk outlined (flash flooding also gets the WPC Day 1 rainfall forecast, smoothed, underneath),
       banner in the color of the highest risk, callout = that risk's level and official definition (legend wording). */
    async function buildHeadline(sel, burns) {
      const brand = await NS.getBrand(); await NS.prepareFonts([brand.fonts.display, brand.fonts.body]);
      const extent = opt.region === 'fit' ? (bbox(sel.map(i => i.data)) || NS.VIEWS['Lower 48']) : NS.VIEWS[opt.region];
      const style = opt.style === 'broadcast' && !NS.config.style ? 'dark' : opt.style, projection = style === 'broadcast' && inLower48(extent) ? 'albers' : 'mercator';
      const ordered = sel.slice().sort((a, b) => rank(a.id) - rank(b.id)), withQpf = sel.some(i => i.id === 'ero-d1');
      const lvl = (id, q) => /^ero/.test(id) ? (+q.dn || 0) / 4 : /overview$/.test(id) ? Math.max(0, (+q.dn - 2) / 6) : 0.3;
      let top = null; ordered.forEach(i => ((i.data && i.data.features) || []).forEach(f => { const q = f.properties || {}, v = lvl(i.id, q), col = q.fill || q.color; if (col && (!top || v > top.v)) top = { v, color: col }; }));
      const attribution = [...new Set(sel.map(i => (i.p.attribution || '').replace(/\s*\(.*\)$/, '')).concat(withQpf ? ['NOAA / WPC'] : []).concat(burns.length ? ['NIFC fire perimeters'] : []))].join('; ');
      const r = NS.Templates.riskHeadline(brand, { w: 1920, h: 1080, title: opt.title || "TODAY'S WEATHER RISKS", subtitle: opt.subtitle, color: top && top.color, style, projection, layers: [], source: attribution });
      const m = r.objects.find(o => o.type === 'MapFrame'), st = m.mapState;
      st.fit = { extent, padding: st.fit && st.fit.padding }; st.extent = extent; st.projection = projection;
      if (withQpf) {
        try { const d = await NS.Providers.find(p => p.id === 'rain-fcst').fetch({}); st.layers['rain-fcst'] = { on: true, opacity: 0.85, smooth: true }; st.layerData['rain-fcst'] = { fetchedAt: Date.now(), data: d }; st.layerOrder.push('rain-fcst'); }
        catch (e) { toast('The WPC rainfall forecast could not be loaded (' + e.message + '); the graphic shows the risk outlines only.', 'err', 8000); }
      }
      ordered.forEach(i => { st.layers[i.id] = { on: true, opacity: 0.85, outline: true }; st.layerData[i.id] = { fetchedAt: Date.now(), data: i.data }; st.layerOrder.push(i.id); });
      ordered.forEach(i => addHatch(st, i));   // hatched SPC intensity areas on top of the outlines
      burns.forEach(b => { st.layers[b.id] = Object.assign({}, b.cfg); st.layerData[b.id] = { fetchedAt: Date.now(), data: b.data }; st.layerOrder.push(b.id); });
      const ent = top && NS.legendEntries(st).find(e => e.line && (e.fill === top.color || e.stroke === top.color));
      const callout = ent ? ent.title.replace(/^\d\/\d\s*/, '') + ' RISK\n' + ent.sub.toUpperCase() : '';
      const p = NS.blankProject(1920, 1080, opt.title || "Today's risks", 'weather');
      Object.assign(p, { canvas: r.canvas, objects: r.objects, fields: Object.assign(r.fields, { callout }), fieldDefs: r.fieldDefs, templateId: 'risk-headline-hd', format: 'broadcast' });
      p.name = (opt.title || "Today's risks") + ' ' + new Date().toISOString().slice(0, 10);
      return p;
    }
    async function build(sel, mode, burns) {
      burns = burns || [];
      const addBurns = ms => burns.forEach(b => { ms.layers[b.id] = Object.assign({}, b.cfg); ms.layerData[b.id] = { fetchedAt: Date.now(), data: b.data }; ms.layerOrder.push(b.id); });
      const extent = opt.region === 'fit' ? (bbox(sel.map(i => i.data)) || NS.VIEWS['Lower 48']) : NS.VIEWS[opt.region];
      const style = opt.style === 'broadcast' && !NS.config.style ? 'dark' : opt.style, brand = await NS.getBrand();
      const attribution = [...new Set(sel.map(i => (i.p.attribution || '').replace(/\s*\(.*\)$/, '')).concat(burns.length ? ['NIFC fire perimeters'] : []))].join('; ');
      const ordered = sel.slice().sort((a, b) => rank(a.id) - rank(b.id));
      const p = await NS.Templates.alertGraphic(brand, { title: opt.title || "TODAY'S WEATHER RISKS", subtitle: opt.subtitle, style, extent, projection: style === 'broadcast' && inLower48(extent) ? 'albers' : 'mercator',
        data: ordered[0].data, layerId: ordered[0].id, layerCfg: {}, category: 'weather', templateId: 'todays-risks', source: attribution, asOf: Date.now() });
      p.name = (opt.title || "Today's risks") + ' ' + new Date().toISOString().slice(0, 10);
      const mi = p.objects.findIndex(o => o.type === 'MapFrame'), base = p.objects[mi], st = base.mapState, firstId = ordered[0].id;
      const others = st.layerOrder.filter(k => k !== firstId);
      if (mode === 'combined' || sel.length === 1) {
        ordered.forEach(i => { st.layers[i.id] = { on: true, opacity: 0.85 }; st.layerData[i.id] = { fetchedAt: Date.now(), data: i.data }; });
        st.layerOrder = others.concat(ordered.map(i => i.id));
        ordered.forEach(i => addHatch(st, i));
        addBurns(st);   // above the rainfall area; only scars touching it are drawn (layer option "within")
        return p;
      }
      // Panels: replace the full-frame map with a grid of maps under the header bar (135 px) and above the footer (40 px).
      const n = sel.length, cols = n <= 2 ? n : n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), W = p.canvas.w, H = p.canvas.h, gap = 10, x0 = 12, y0 = 147, aw = W - 24, ah = H - y0 - 52;
      const pw = Math.floor((aw - gap * (cols - 1)) / cols), ph = Math.floor((ah - gap * (rows - 1)) / rows), fs = Math.round(Math.max(20, Math.min(34, ph / 11)));
      const panels = [], labels = [];
      ordered.forEach((it, k) => {
        const c = k % cols, r = Math.floor(k / cols), x = x0 + c * (pw + gap), y = y0 + r * (ph + gap);
        const m = JSON.parse(JSON.stringify(base)), ms = m.mapState;
        Object.assign(m, { id: NS.uid('o'), left: x, top: y, width: pw, height: ph, scaleX: 1, scaleY: 1, name: 'Map · ' + it.label });
        ms.layers = {}; others.forEach(o => { if (st.layers[o]) ms.layers[o] = st.layers[o]; });
        ms.layers[it.id] = { on: true, opacity: 0.85 }; ms.layerOrder = others.concat(it.id); ms.layerData = { [it.id]: { fetchedAt: Date.now(), data: it.data } };
        addHatch(ms, it);
        if (it.id === 'ero-d1') addBurns(ms);
        ms.size = [pw, ph]; ms.fit = { extent, padding: { top: fs + 24, bottom: 8, left: 8, right: 8 } }; ms.extent = extent;
        panels.push(m);
        const t = new fabric.Textbox(it.label.toUpperCase(), { left: x + 8, top: y + 8, width: Math.min(pw - 16, fs * it.label.length * 0.75 + 30), fontFamily: brand.fonts.display, fontSize: fs, fontWeight: 800, fill: '#FFFFFF', backgroundColor: 'rgba(12,17,25,0.82)', charSpacing: 40, padding: 0 });
        const j = t.toObject(NS.PROPS); j.id = NS.uid('o'); j.name = 'Panel title · ' + it.label; labels.push(j);
      });
      p.objects.splice(mi, 1, ...panels, ...labels);
      return p;
    }

    draw(); load();
    return root;
  };
  NS.TodayRisks = { RISKS };
})();
