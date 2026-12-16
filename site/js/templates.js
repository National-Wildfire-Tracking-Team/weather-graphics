/* Built-in template library. Templates are generated from the organisation's brand settings at the moment a project is created,
   so colours, fonts and the logo follow Brand Settings. Sample content is always flagged (SAMPLE chip + `sample` objects). */
(function () {
  const CATS = [['weather', 'Weather'], ['tropical', 'Tropical weather'], ['severe', 'Severe weather'], ['breaking', 'Breaking news'], ['broadcast', 'Broadcast'], ['social', 'Social media'], ['safety', 'Public safety'], ['general', 'General newsroom']];
  NS.TEMPLATE_CATS = CATS;

  function ctx(brand, W, H) {
    const col = (n, fb) => NS.brandColor(brand, n, fb);
    const c = { acc: col('Accent', '#F2453D'), navy: col('Navy', '#0C1119'), land: col('Land', '#1A2230'), ink: col('Ink', '#E8EDF3'), muted: col('Muted', '#9AA7B8'), warn: col('Warning', '#F2B53D'), blue: col('Blue', '#4C9BFF') };
    const objs = []; c.objs = objs; c.W = W; c.H = H; c.s = W / 1920;
    const add = o => { o.id = NS.uid('o'); objs.push(o); return o; };
    c.add = add;
    c.text = (t, x, y, w, o) => { o = o || {}; return add(new fabric.Textbox(t, { left: x, top: y, width: w, fontFamily: o.family || brand.fonts.display, fontSize: o.size || 40, fontWeight: o.weight || 700, fill: o.fill || c.ink, textAlign: o.align || 'left', lineHeight: o.lh || 1.05, charSpacing: o.cs || 0, opacity: o.opacity == null ? 1 : o.opacity, name: o.name || 'Text', fieldKey: o.key, fieldFmt: o.fmt, fieldTpl: o.tpl, showIf: o.showIf, colorRole: o.role, sample: o.sample, textBackgroundColor: o.bg || '' })); };
    c.shadowText = (t, x, y, w, o) => { const tb = c.text(t, x, y, w, o); tb.set('shadow', new fabric.Shadow({ color: 'rgba(0,0,0,0.85)', blur: 8 * c.s, offsetX: 0, offsetY: 2 * c.s })); return tb; };
    c.rect = (x, y, w, h, o) => { o = o || {}; return add(new fabric.Rect({ left: x, top: y, width: w, height: h, fill: o.fill || c.navy, opacity: o.opacity == null ? 1 : o.opacity, rx: o.r || 0, ry: o.r || 0, stroke: o.stroke || null, strokeWidth: o.sw || 0, name: o.name || 'Shape', colorRole: o.role, showIf: o.showIf })); };
    c.grad = (x, y, w, h, c1, c2, o) => { const r = new fabric.Rect({ left: x, top: y, width: w, height: h, name: (o && o.name) || 'Gradient' }); r.set('fill', new fabric.Gradient({ type: 'linear', gradientUnits: 'pixels', coords: { x1: 0, y1: 0, x2: (o && o.horizontal) ? w : 0, y2: (o && o.horizontal) ? 0 : h }, colorStops: [{ offset: 0, color: c1 }, { offset: 1, color: c2 }] })); return add(r); };
    c.sample = (x, y) => { const k = Math.max(c.s, 0.85); const g = c.text('SAMPLE CONTENT — REPLACE BEFORE USE', x == null ? 24 * c.s : x, y == null ? H - 54 * c.s : y, 640 * k, { size: 22 * k, weight: 700, fill: c.navy, bg: c.warn, family: brand.fonts.body, name: 'Sample warning', sample: true, cs: 20 }); return g; };
    c.org = (x, y, w, size, align, fill) => c.text((brand.orgName || '').toUpperCase(), x, y, w, { size, weight: 800, align: align || 'right', fill: fill || c.ink, name: 'Organization name', cs: 40, key: 'org', fmt: 'upper' });
    c.logo = (x, y, h, key) => { const id = brand.logos && (brand.logos[key || 'primary'] || brand.logos.primary); if (id) { const o = new fabric.Rect({ left: x, top: y, width: h * 3, height: h, fill: 'rgba(0,0,0,0)', name: 'Logo', assetLogo: id }); o.assetId = id; o.kind = 'logo'; return add(o); } return null; };
    c.map = (x, y, w, h, o) => {
      o = o || {}; const st = NS.defaultMapState(o.view || 'Southeast'); if (o.style) st.style = o.style; if (o.projection) st.projection = o.projection;
      if (st.style === 'broadcast' && !NS.config.style) st.style = 'dark';
      if (o.padTop != null) st.fit = { extent: st.fit.extent, padding: { top: o.padTop, bottom: o.padBottom || 20, left: 20, right: 20 } };
      if (!o.projection && ['Alaska', 'Hawaii', 'Atlantic basin', 'Gulf of Mexico'].includes(o.view)) st.projection = 'mercator';
      (o.layers || []).forEach((id, i) => { st.layers[id] = { on: true, opacity: 0.85 }; st.layerOrder.push(id); }); if (o.toggles) st.toggles = o.toggles; if (o.pitch) st.pitch = o.pitch;
      st.size = [w, h]; const m = new fabric.MapFrame({ left: x, top: y, width: w, height: h, mapState: st, name: o.name || 'Map', id: NS.uid('o') }); objs.push(m); return m;
    };
    c.chart = (spec, x, y) => { const g = NS.Charts.build(spec); g.set({ left: x, top: y }); return add(g); };
    c.header = (o) => {  // broadcast header bar: ~135px tall at 1080p
      const hh = 135 * c.s; c.rect(0, 0, W, hh, { fill: c.navy, opacity: 0.88, name: 'Header bar' }); c.rect(0, hh - 4 * c.s, W, 4 * c.s, { fill: c.acc, role: 'accent', name: 'Header rule' });
      c.text(o.title, 48 * c.s, 14 * c.s, W * 0.62, { size: 74 * c.s, weight: 800, fill: c.acc, role: 'accent', key: 'title', fmt: 'upper', name: 'Title', cs: 10 });
      c.text(o.subtitle || '', 52 * c.s, 92 * c.s, W * 0.62, { size: 30 * c.s, weight: 600, fill: c.ink, key: 'subtitle', name: 'Subtitle', family: brand.fonts.body });
      c.org(W * 0.68, 22 * c.s, W * 0.3, 30 * c.s, 'right', c.ink); c.logo(W - 300 * c.s, 14 * c.s, 80 * c.s);
      if (o.validKey) c.text('', W * 0.62, 78 * c.s, W * 0.36, { size: 26 * c.s, weight: 600, fill: c.muted, align: 'right', key: o.validKey, tpl: o.validTpl || 'VALID {v}', fmt: 'datetime', name: 'Valid time', family: brand.fonts.body });
    };
    c.footer = (o) => {
      const fh = 40 * c.s; c.rect(0, H - fh, W, fh, { fill: c.navy, opacity: 0.85, name: 'Footer bar' });
      c.text('', 24 * c.s, H - fh + 8 * c.s, W * 0.7, { size: 20 * c.s, weight: 500, fill: c.muted, key: 'source', tpl: 'SOURCE: {v}', name: 'Source', family: brand.fonts.body, showIf: 'attribution' });
    };
    return c;
  }
  const finish = (c, extra) => {
    const objects = c.objs.map(o => { const j = o.toObject(NS.PROPS); if (o.assetLogo) j.assetId = o.assetLogo; return j; });
    return Object.assign({ objects }, extra);
  };
  const baseFields = (c, o) => Object.assign({ org: c.org ? undefined : undefined }, o);

  /* ---------- field definitions reused by weather graphics ---------- */
  const F = {
    title: { key: 'title', label: 'Title', type: 'text' }, subtitle: { key: 'subtitle', label: 'Subtitle', type: 'text' },
    forecastTime: { key: 'forecastTime', label: 'Forecast issued', type: 'datetime' }, validTime: { key: 'validTime', label: 'Valid time', type: 'datetime' },
    source: { key: 'source', label: 'Source attribution', type: 'text' }, attribution: { key: 'attribution', label: 'Show source line', type: 'checkbox' },
    legend: { key: 'legend', label: 'Show legend', type: 'checkbox' }, accent: { key: 'accent', label: 'Accent color', type: 'color' },
    tempUnit: { key: 'tempUnit', label: 'Temperature units', type: 'setting', options: [['F', '°F'], ['C', '°C']] }, windUnit: { key: 'windUnit', label: 'Wind units', type: 'setting', options: [['mph', 'mph'], ['kt', 'knots'], ['kmh', 'km/h']] }
  };
  const localIso = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  const isoNow = () => { const d = new Date(); d.setMinutes(0, 0, 0); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':00'; };

  /* ---------- layout builders ---------- */
  function mapGraphic(cfg) {
    return (brand) => {
      const c = ctx(brand, 1920, 1080);
      c.map(0, 0, 1920, 1080, { view: cfg.view, style: cfg.style || 'broadcast', layers: cfg.layers, toggles: cfg.toggles, padTop: 150, padBottom: 60 });
      c.header({ title: cfg.title, subtitle: cfg.subtitle, validKey: 'validTime', validTpl: cfg.validTpl });
      if (cfg.legend) { const sp = NS.Charts.defaults('legend'); Object.assign(sp, NS.Charts.PRESETS[cfg.legend], { w: 520, textColor: c.ink, font: brand.fonts.body }); c.rect(24, 1080 - 40 - 24 - 118, 568, 118, { fill: c.navy, opacity: 0.85, name: 'Legend panel', showIf: 'legend' }).showIf = 'legend'; const g = c.chart(sp, 48, 1080 - 40 - 24 - 108); g.showIf = 'legend'; }
      if (cfg.panel) { cfg.panel(c); }
      c.footer({});
      if (cfg.sample !== false) c.sample(24, 160);
      const fields = { title: cfg.title, subtitle: cfg.subtitle, forecastTime: isoNow(), validTime: isoNow(), source: cfg.source || (brand.attribution || ''), attribution: true, legend: true, accent: cfg.accent || c.acc, org: brand.orgName, alertType: cfg.alertType };
      const defs = [F.title, F.subtitle, F.forecastTime, F.validTime, F.source, F.attribution]; if (cfg.legend) defs.push(F.legend);
      defs.push(F.accent, F.tempUnit, F.windUnit); if (cfg.defs) defs.push(...cfg.defs); if (cfg.fields) Object.assign(fields, cfg.fields);
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: c.land }, titleBar: 140 }, fields, fieldDefs: defs });
    };
  }
  /* Regional map (zoomed-in, county detail), NWTT look: full-bleed map on the slate "regional" basemap with navy county lines over the fills;
     top-left title slab (accent stripe, small kicker line, title) with the subtitle in a strip attached below it; the alert/outlook legend
     and model color bar bottom-right (drawn by the map frame, accent header bar); bottom-left an "as of" / credit strip, and for model
     frames a valid-time chip above it. */
  function regionalGraphic(cfg) {
    return (brand) => {
      const c = ctx(brand, 1920, 1080), S = c.s, H = 1080 * S, title = String(cfg.title || 'ALERT').toUpperCase(), kicker = String(cfg.kicker || 'NWS ALERT').toUpperCase();
      const m = c.map(0, 0, 1920, 1080, { view: cfg.view, style: cfg.style || 'regional', projection: cfg.projection || 'mercator', layers: ['us-counties'].concat(cfg.layers || []), padTop: 260, padBottom: 40 });
      Object.assign(m.mapState.layers['us-counties'], { color: '#0C1119', lineOpacity: 0.75, lineWidth: 1 });
      m.mapState.legendAccent = c.acc;
      // county lines above every data layer
      const lo = m.mapState.layerOrder; lo.splice(lo.indexOf('us-counties'), 1); lo.push('us-counties');
      // title slab sized to the longer of kicker / title; subtitle strip sized to the subtitle (both editable afterwards)
      const mc = document.createElement('canvas').getContext('2d'), meas = (f, t) => { mc.font = f; return mc.measureText(t).width; };
      const logoId = brand.logos && brand.logos.primary, tx = (logoId ? 176 : 62) * S;
      const bw = Math.min(1400 * S, tx + Math.max(meas('800 ' + 74 * S + 'px "' + brand.fonts.display + '"', title) * 1.08, meas('700 ' + 24 * S + 'px "' + brand.fonts.body + '"', kicker) * 1.3) + 40 * S);
      c.rect(32 * S, 28 * S, bw, 132 * S, { fill: c.navy, opacity: 0.92, name: 'Title slab' });
      c.rect(32 * S, 28 * S, 10 * S, 132 * S, { fill: c.acc, role: 'accent', name: 'Title accent stripe' });
      if (logoId) c.logo(58 * S, 44 * S, 100 * S);
      c.text(kicker, tx, 40 * S, bw - tx, { size: 24 * S, weight: 700, fill: c.acc, role: 'accent', key: 'kicker', fmt: 'upper', name: 'Kicker', cs: 160, family: brand.fonts.body });
      c.text(title, tx, 70 * S, bw - tx, { size: 74 * S, weight: 800, fill: '#FFFFFF', key: 'title', fmt: 'upper', name: 'Title', cs: 10 });
      const sub = cfg.subtitle || '', sw = Math.min(1500 * S, Math.max(bw, meas('600 ' + 30 * S + 'px "' + brand.fonts.body + '"', sub) + 70 * S));
      c.rect(32 * S, 160 * S, sw, 56 * S, { fill: c.navy, opacity: 0.72, name: 'Subtitle strip' });
      c.text('', 62 * S, 172 * S, sw - 50 * S, { size: 30 * S, weight: 600, fill: c.ink, key: 'subtitle', name: 'Subtitle', family: brand.fonts.body });
      // bottom-left: as-of / credit strip
      c.rect(32 * S, H - 96 * S, 760 * S, 66 * S, { fill: c.navy, opacity: 0.8, name: 'Source strip' });
      c.text('', 48 * S, H - 88 * S, 730 * S, { size: 20 * S, weight: 700, fill: '#FFFFFF', key: 'validTime', fmt: 'datetime', tpl: cfg.asOfTpl || 'DATA AS OF {v}', name: 'As-of time', family: brand.fonts.body, cs: 40 });
      c.text('', 48 * S, H - 62 * S, 730 * S, { size: 18 * S, weight: 600, fill: c.muted, key: 'source', fmt: 'upper', name: 'Credit / source', family: brand.fonts.body, showIf: 'attribution', cs: 40 });
      if (cfg.modelTime) {   // model frames: valid-time chip; the as-of line becomes the run line (both kept in sync with the model layer, see NS.syncModelFields)
        c.objs.filter(o => o.fieldKey === 'validTime').forEach(o => { o.set({ fieldKey: 'runLine', fieldFmt: 'upper', fieldTpl: '{v}', name: 'Model run' }); });
        c.rect(32 * S, H - 196 * S, 470 * S, 88 * S, { fill: c.navy, opacity: 0.92, name: 'Valid time chip' });
        c.rect(32 * S, H - 196 * S, 10 * S, 88 * S, { fill: c.acc, role: 'accent', name: 'Valid time accent' });
        c.text('', 62 * S, H - 186 * S, 430 * S, { size: 62 * S, weight: 800, fill: '#FFFFFF', key: 'validTime', fmt: 'daytime', name: 'Valid time (model)' });
      }
      if (cfg.sample !== false) c.sample(32 * S, 236 * S);
      const fields = { kicker, title, subtitle: sub, validTime: isoNow(), forecastTime: isoNow(), source: cfg.source || [brand.orgName, brand.attribution].filter(Boolean).join(' · '), attribution: true, accent: c.acc, org: brand.orgName, alertType: cfg.alertType || title };
      if (cfg.fields) Object.assign(fields, cfg.fields);
      const defs = [{ key: 'kicker', label: 'Kicker (small line above the title)', type: 'text' }, F.title, F.subtitle, Object.assign({}, F.validTime, { label: cfg.modelTime ? 'Valid time (from the model layer)' : 'Data as of' }), ...(cfg.modelTime ? [{ key: 'runLine', label: 'Model run line', type: 'text' }] : []), Object.assign({}, F.source, { label: 'Credit / source line' }), F.attribution, F.accent, F.windUnit, F.tempUnit];
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: '#4B5668' }, titleBar: 230 }, fields, fieldDefs: defs });
    };
  }
  /* Risk headline: full-bleed map with the risk areas as thick outlines over the data (e.g. WPC QPF, smoothed), a logo square and a
     title banner in the risk color across the top, a shadowed subtitle, an on-map callout in the risk color, and the map's legend card
     bottom-right (line swatches for the outlined risks, color bar for model data). Lays itself out for any size, so the same graphic
     can be made at 16:9 broadcast, 4:3 social, 4:5, square and 9:16 (js/formats.js). o = {w, h, title, subtitle, callout, color,
     source, view, style, projection, layers: [[id, cfg]], sample}. */
  function riskHeadline(brand, o) {
    const W = o.w || 1800, H = o.h || 1350, c = ctx(brand, W, H), u = Math.min(W / 1800, H / 1350, 1.2) * (W < H ? 1.25 : 1), pad = Math.round(24 * u);
    const accent = o.color || c.acc, title = String(o.title || 'TODAY\'S WEATHER RISKS').toUpperCase();
    // banner first (its height sets the map's top padding)
    const bh0 = Math.round(128 * u), bx = pad + bh0, avail = W - bx - pad, fs = Math.round(58 * u), inner = Math.round(30 * u);
    const mc = document.createElement('canvas').getContext('2d'); mc.font = '800 ' + fs + 'px "' + brand.fonts.display + '"';
    const txt = '\u25B6  ' + title, oneLine = (mc.measureText(txt).width + txt.length * fs * 0.02) * 1.06 + inner * 2, bw = Math.min(avail, Math.max(oneLine, avail * 0.5));   // + letter spacing; full width when it has to wrap
    const probe = new fabric.Textbox(txt, { width: bw - inner * 2, fontFamily: brand.fonts.display, fontSize: fs, fontWeight: 800, charSpacing: 20, lineHeight: 1.05 });
    const bh = Math.max(bh0, Math.round(probe.height + inner * 1.2));   // the banner grows to hold a wrapped title
    const m = c.map(0, 0, W, H, { view: o.view || 'Lower 48', style: o.style || 'broadcast', projection: o.projection, layers: (o.layers || []).map(l => l[0]), padTop: pad + bh + Math.round(90 * u), padBottom: Math.round(40 * u) });
    (o.layers || []).forEach(([id, cfg]) => Object.assign(m.mapState.layers[id], cfg || {}));
    Object.assign(m.mapState, { clipWater: true, legendPos: 'br' });
    c.rect(pad, pad, bh, bh, { fill: c.navy, opacity: 0.96, name: 'Logo square' });
    const lg = c.logo(pad + 14 * u, pad + 14 * u, bh - 28 * u); if (lg) lg.set({ width: bh - 28 * u });
    else c.text(((brand.orgName || '').match(/\b\w/g) || ['']).join('').slice(0, 4).toUpperCase(), pad, pad + bh / 2 - 26 * u, bh, { size: 44 * u, weight: 800, align: 'center', fill: '#FFFFFF', name: 'Logo initials' });
    c.rect(bx, pad, bw, bh, { fill: accent, role: 'accent', name: 'Title banner' });
    c.text('\u25B6  ' + title, bx + inner, pad + (bh - probe.height) / 2, bw - inner * 2, { size: fs, weight: 800, fill: '#FFFFFF', key: 'title', fmt: 'upper', tpl: '\u25B6  {v}', name: 'Title', cs: 20 });
    c.shadowText(String(o.subtitle || '').toUpperCase(), pad, pad + bh + 26 * u, W - pad * 2, { size: 36 * u, weight: 800, fill: '#FFFFFF', align: 'center', key: 'subtitle', fmt: 'upper', name: 'Subtitle', cs: 10 });
    const cw = Math.min(W * (W / H < 1.4 ? 0.5 : 0.42), 760 * u * 1.4), cy = W / H < 1.4 ? H * 0.56 : H * 0.68;   // tall shapes: narrower and higher, clear of the legend card
    c.shadowText(String(o.callout || '').toUpperCase(), pad * 3, cy, cw, { size: 50 * u, weight: 800, fill: accent, role: 'accent', key: 'callout', fmt: 'upper', name: 'Callout', lh: 1.0, cs: 10 });
    c.shadowText('', pad * 3, H - 46 * u, W * 0.5, { size: 18 * u, weight: 700, fill: '#E8EDF3', key: 'source', fmt: 'upper', tpl: 'SOURCE: {v}', name: 'Source', showIf: 'attribution', family: brand.fonts.body, cs: 30 });
    if (o.sample) c.sample(pad, pad + bh + 90 * u);
    const fields = { title, subtitle: o.subtitle || '', callout: o.callout || '', accent, source: o.source || [brand.orgName, 'NOAA / NWS'].filter(Boolean).join(' · '), attribution: true, org: brand.orgName, validTime: isoNow() };
    const defs = [F.title, F.subtitle, { key: 'callout', label: 'Callout on the map', type: 'textarea' }, Object.assign({}, F.accent, { label: 'Banner / callout color' }), F.source, F.attribution];
    return finish(c, { canvas: { w: W, h: H, bg: { transparent: false, color: c.land } }, fields, fieldDefs: defs });
  }
  const RISK_SAMPLE = { title: 'FLASH FLOODING RISK TODAY', subtitle: 'WPC EXCESSIVE RAINFALL OUTLOOK OVER THE WPC RAINFALL FORECAST', callout: '', color: '#E040A0', view: 'Lower 48', sample: true,
    layers: [['rain-fcst', { smooth: true }], ['ero-d1', { outline: true }]], source: 'NOAA / WPC' };
  const stormPanel = c => {
    const x = 1920 - 520, y = 160; c.rect(x, y, 496, 400, { fill: c.navy, opacity: 0.88, name: 'Storm info panel' });
    c.text('', x + 20, y + 14, 456, { size: 46, weight: 800, fill: c.acc, role: 'accent', key: 'stormName', fmt: 'upper', name: 'Storm name' });
    const rows = [['ADVISORY', 'advisory', ''], ['AS OF', 'advisoryTime', 'datetime'], ['LOCATION', 'stormLocation', ''], ['MAX WINDS', 'maxWind', 'wind'], ['PRESSURE', 'pressure', ''], ['MOVEMENT', 'movement', '']];
    rows.forEach((r, i) => { c.text(r[0], x + 20, y + 80 + i * 49, 150, { size: 20, weight: 600, fill: c.muted, family: 'Barlow', name: r[0] + ' label' }); c.text('', x + 170, y + 74 + i * 49, 310, { size: 30, weight: 600, fill: c.ink, key: r[1], fmt: r[2] || undefined, name: r[0], family: 'Barlow' }); });
    c.rect(x + 20, y + 372, 14, 14, { fill: '#E8EDF3', name: 'Observed swatch' }); c.text('OBSERVED', x + 42, y + 366, 150, { size: 18, weight: 600, family: 'Barlow', name: 'Observed key' });
    c.rect(x + 220, y + 372, 14, 14, { fill: '#F2B53D', name: 'Forecast swatch' }); c.text('FORECAST', x + 242, y + 366, 150, { size: 18, weight: 600, family: 'Barlow', name: 'Forecast key' });
  };
  const stormFields = { stormName: 'Storm name', advisory: 'Advisory #', advisoryTime: isoNow(), stormLocation: '—', maxWind: '', pressure: '—', movement: '—' };
  const stormDefs = [{ key: 'stormName', label: 'Storm name', type: 'text' }, { key: 'advisory', label: 'Advisory', type: 'text' }, { key: 'advisoryTime', label: 'Advisory time', type: 'datetime' }, { key: 'stormLocation', label: 'Location', type: 'text' }, { key: 'maxWind', label: 'Max winds (mph)', type: 'number' }, { key: 'pressure', label: 'Pressure', type: 'text' }, { key: 'movement', label: 'Movement', type: 'text' }];

  function cardsGraphic(cfg) {   // forecast panels: header + grid of cards
    return (brand) => {
      const c = ctx(brand, 1920, 1080), n = cfg.items.length, cols = cfg.cols || n, rows = Math.ceil(n / cols), gx = 24, top = 170, bot = 70;
      c.rect(0, 0, 1920, 1080, { fill: c.land, name: 'Background' });
      c.header({ title: cfg.title, subtitle: cfg.subtitle, validKey: 'validTime' });
      const cw = (1920 - 96 - gx * (cols - 1)) / cols, ch = (1080 - top - bot - gx * (rows - 1)) / rows, fields = {}, defs = [F.title, F.subtitle, F.validTime, F.tempUnit, F.windUnit];
      cfg.items.forEach((it, i) => {
        const x = 48 + (i % cols) * (cw + gx), y = top + Math.floor(i / cols) * (ch + gx), k = 'i' + i;
        c.rect(x, y, cw, ch, { fill: c.navy, opacity: 0.9, name: 'Card ' + (i + 1) }); c.rect(x, y, cw, 6, { fill: c.acc, role: 'accent', name: 'Card rule' });
        const big = Math.min(ch * 0.34, cw * 0.3, 120);
        c.text('', x + 16, y + 20, cw - 32, { size: Math.min(34, cw * 0.1), weight: 700, fill: c.ink, key: k + 'l', fmt: 'upper', name: 'Label', align: cfg.center ? 'center' : 'left' });
        const ifmt = it[3] || cfg.fmt || 'temp';
        c.text('', x + 16, y + ch * 0.28, cw - 32, { size: big, weight: 800, fill: c.ink, key: k + 'v', fmt: ifmt === 'text' ? undefined : ifmt, name: 'Value', align: cfg.center ? 'center' : 'left' });
        c.text('', x + 16, y + ch * (cfg.fmt === 'none' ? 0.28 : 0.62), cw - 32, { size: Math.min(26, cw * 0.09), weight: 500, fill: c.muted, key: k + 's', name: 'Detail', family: brand.fonts.body, align: cfg.center ? 'center' : 'left' });
        fields[k + 'l'] = it[0]; fields[k + 'v'] = it[1]; fields[k + 's'] = it[2] || '';
        defs.push({ key: k + 'l', label: 'Card ' + (i + 1) + ' label', type: 'text' }, { key: k + 'v', label: 'Card ' + (i + 1) + (ifmt === 'wind' ? ' wind (mph)' : ifmt === 'text' ? ' value' : ' value (°F)'), type: ifmt === 'text' ? 'text' : 'number' }, { key: k + 's', label: 'Card ' + (i + 1) + ' detail', type: 'text' });
      });
      c.sample(48, 1080 - 56);
      Object.assign(fields, { title: cfg.title, subtitle: cfg.subtitle, validTime: isoNow(), accent: c.acc, org: brand.orgName });
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: c.land }, titleBar: 140 }, fields, fieldDefs: defs.concat([F.accent]) });
    };
  }

  function newsScreen(cfg) {    // full-screen headline graphic, any size
    return (brand) => {
      const W = cfg.w || 1920, H = cfg.h || 1080, c = ctx(brand, W, H), s = c.s, port = H > W;
      c.rect(0, 0, W, H, { fill: cfg.bg || c.navy, name: 'Background' }); if (cfg.photo !== false) c.grad(0, H * 0.35, W, H * 0.65, 'rgba(12,17,25,0)', 'rgba(12,17,25,0.95)', { name: 'Gradient' });
      const kh = (port ? 90 : 78) * s * (W > 1500 ? 1 : 1.2), pad = (port ? 64 : 96) * (W / 1920) * (port ? 1.4 : 1);
      c.rect(pad, H * (port ? 0.30 : 0.28), 420 * s * (port ? 1.8 : 1.2) + (cfg.kicker.length * 14 * s), kh, { fill: cfg.kickerFill || c.acc, role: cfg.kickerFill ? undefined : 'accent', name: 'Kicker plate' });
      c.text(cfg.kicker, pad + 24 * s, H * (port ? 0.30 : 0.28) + kh * 0.14, W - pad * 2, { size: kh * 0.66, weight: 800, fill: c.navy, key: 'kicker', fmt: 'upper', name: 'Kicker', cs: 30 });
      c.text(cfg.headline, pad, H * (port ? 0.30 : 0.28) + kh + 26 * s, W - pad * 2, { size: (port ? 112 : 124) * (W / 1920) * (port ? 1.1 : 1), weight: 800, fill: c.ink, key: 'headline', fmt: 'upper', name: 'Headline', lh: 0.98 });
      c.text(cfg.sub, pad, H * 0.78, W - pad * 2, { size: (port ? 44 : 40) * (W / 1920) * (port ? 1.25 : 1), weight: 500, fill: c.muted, key: 'deck', name: 'Deck', family: brand.fonts.body, lh: 1.2 });
      c.text('', pad, H - (port ? 120 : 84) * s * (port ? 1.3 : 1), W * 0.6, { size: 28 * (W / 1920) * (port ? 1.3 : 1), weight: 600, fill: c.muted, key: 'location', tpl: '{v}', name: 'Location', family: brand.fonts.body, fmt: 'upper' });
      c.org(W * 0.5, H - (port ? 120 : 84) * s * (port ? 1.3 : 1), W * 0.5 - pad, 30 * (W / 1920) * (port ? 1.3 : 1), 'right', c.ink); c.logo(W - pad - 240 * s, pad * 0.4, 70 * s);
      if (cfg.sampleChip !== false) c.sample(pad, 28 * s);
      const fields = { kicker: cfg.kicker, headline: cfg.headline, deck: cfg.sub, location: cfg.location || '', org: brand.orgName };
      return finish(c, { canvas: { w: W, h: H, bg: { transparent: false, color: cfg.bg || c.navy } }, fields, fieldDefs: [{ key: 'kicker', label: 'Kicker', type: 'text' }, { key: 'headline', label: 'Headline', type: 'textarea' }, { key: 'deck', label: 'Subhead', type: 'textarea' }, { key: 'location', label: 'Location', type: 'text' }] });
    };
  }

  function lowerThird(cfg) {    // transparent broadcast overlays
    return (brand) => {
      const c = ctx(brand, 1920, 1080), x = 96, y = cfg.y || 820, h = cfg.h || 120;
      if (cfg.style === 'bar') { c.rect(x, y, 1100, h, { fill: c.navy, opacity: 0.94, name: 'Plate' }); c.rect(x, y, 14, h, { fill: c.acc, role: 'accent', name: 'Accent bar' });
        c.text(cfg.name, x + 44, y + 10, 1020, { size: 58, weight: 800, fill: c.ink, key: 'name', fmt: 'upper', name: 'Name' }); c.text(cfg.title, x + 46, y + 72, 1020, { size: 34, weight: 500, fill: c.muted, key: 'role', name: 'Title', family: brand.fonts.body, fmt: 'upper' }); }
      else if (cfg.style === 'strap') { c.rect(0, y, 1920, h, { fill: c.navy, opacity: 0.94, name: 'Strap' }); c.rect(0, y, 330, h, { fill: c.acc, role: 'accent', name: 'Tag plate' });
        c.text(cfg.tag, 20, y + h * 0.18, 290, { size: h * 0.56, weight: 800, fill: c.navy, align: 'center', key: 'tag', fmt: 'upper', name: 'Tag' }); c.text(cfg.name, 370, y + h * 0.14, 1480, { size: h * 0.5, weight: 800, fill: c.ink, key: 'name', fmt: 'upper', name: 'Headline' }); }
      else { c.rect(x, y, 760, h, { fill: c.acc, role: 'accent', name: 'Plate' }); c.rect(x + 760, y, 440, h, { fill: c.navy, opacity: 0.94, name: 'Plate 2' });
        c.text(cfg.name, x + 28, y + 12, 710, { size: 62, weight: 800, fill: c.navy, key: 'name', fmt: 'upper', name: 'Name' }); c.text(cfg.title, x + 28, y + 76, 710, { size: 32, weight: 600, fill: c.navy, key: 'role', name: 'Title', family: brand.fonts.body, fmt: 'upper' });
        c.text(cfg.right || '', x + 780, y + 34, 400, { size: 44, weight: 700, fill: c.ink, key: 'right', fmt: 'upper', name: 'Location', align: 'center' }); }
      c.sample(96, y - 50);
      const fields = { name: cfg.name, role: cfg.title, tag: cfg.tag, right: cfg.right, org: brand.orgName };
      const defs = [{ key: 'name', label: cfg.style === 'strap' ? 'Headline' : 'Name', type: 'text' }]; if (cfg.style !== 'strap') defs.push({ key: 'role', label: 'Title / role', type: 'text' }); if (cfg.style === 'strap') defs.push({ key: 'tag', label: 'Tag', type: 'text' }); if (!cfg.style) defs.push({ key: 'right', label: 'Location', type: 'text' });
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields, fieldDefs: defs });
    };
  }
  const bug = (cfg) => (brand) => {
    const c = ctx(brand, 1920, 1080);
    if (cfg.kind === 'live') { c.rect(1920 - 330, 54, 270, 84, { fill: c.acc, role: 'accent', r: 6, name: 'LIVE plate' }); c.rect(1920 - 310, 86, 20, 20, { fill: c.navy, r: 10, name: 'Dot' }); c.text('LIVE', 1920 - 270, 60, 200, { size: 66, weight: 800, fill: c.navy, key: 'tag', name: 'LIVE', cs: 60 }); c.text('', 1920 - 700, 150, 640, { size: 34, weight: 700, fill: c.ink, align: 'right', key: 'location', fmt: 'upper', name: 'Location', bg: 'rgba(12,17,25,0.85)' }); }
    else { c.rect(1920 - 250, 50, 200, 200, { fill: c.navy, opacity: 0.9, r: 8, name: 'Bug plate' }); c.text((brand.orgName || '').slice(0, 12).toUpperCase(), 1920 - 250, 128, 200, { size: 44, weight: 800, fill: c.ink, align: 'center', name: 'Wordmark', key: 'org', fmt: 'upper' }); c.logo(1920 - 240, 60, 80, 'mark'); }
    const fields = { tag: 'LIVE', location: 'CITY, STATE', org: brand.orgName };
    return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields, fieldDefs: cfg.kind === 'live' ? [{ key: 'tag', label: 'Tag', type: 'text' }, { key: 'location', label: 'Location', type: 'text' }] : [] });
  };
  function titleCard(cfg) {
    return (brand) => {
      const c = ctx(brand, 1920, 1080); c.rect(0, 0, 1920, 1080, { fill: cfg.bg || c.navy, name: 'Background' });
      if (cfg.stripe) { c.rect(0, 0, 40, 1080, { fill: c.acc, role: 'accent', name: 'Stripe' }); }
      c.rect(160, 460, 220, 8, { fill: c.acc, role: 'accent', name: 'Rule' });
      c.text(cfg.title, 160, 500, 1500, { size: cfg.size || 140, weight: 800, fill: c.ink, key: 'title', fmt: 'upper', name: 'Title', lh: 0.95 });
      c.text(cfg.sub, 164, 790, 1400, { size: 46, weight: 500, fill: c.muted, key: 'subtitle', name: 'Subtitle', family: brand.fonts.body });
      c.org(160, 120, 800, 40, 'left', c.ink); c.logo(1920 - 460, 90, 120); if (cfg.sample !== false) c.sample(160, 1000);
      const fields = { title: cfg.title, subtitle: cfg.sub, org: brand.orgName }, defs = [F.title, F.subtitle];
      if (cfg.tagline && brand.tagline) c.text(brand.tagline.toUpperCase(), 160, 172, 1200, { size: 26, weight: 600, fill: c.muted, name: 'Tagline', family: brand.fonts.body, cs: 60 });
      if (cfg.note != null) { c.text(cfg.note, 164, 930, 1500, { size: 30, weight: 600, fill: c.ink, key: 'note', name: 'Note', family: brand.fonts.body }); fields.note = cfg.note; defs.push({ key: 'note', label: 'Bottom line', type: 'text' }); }
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: cfg.bg || c.navy } }, fields, fieldDefs: defs });
    };
  }
  function quoteCard(cfg) {
    return (brand) => {
      const W = cfg.w || 1080, H = cfg.h || 1080, c = ctx(brand, W, H), p = W * 0.08;
      c.rect(0, 0, W, H, { fill: c.navy, name: 'Background' }); c.rect(p, p, 12, H * 0.12, { fill: c.acc, role: 'accent', name: 'Mark' });
      c.text('“', p, H * 0.12, 200, { size: W * 0.28, weight: 800, fill: c.acc, role: 'accent', name: 'Quote mark', family: brand.fonts.display });
      c.text('Replace with the quote text.', p, H * 0.3, W - p * 2, { size: W * 0.065, weight: 600, fill: c.ink, key: 'quote', name: 'Quote', family: brand.fonts.body, lh: 1.15 });
      c.text('SPEAKER NAME', p, H * 0.78, W - p * 2, { size: W * 0.05, weight: 800, fill: c.ink, key: 'speaker', fmt: 'upper', name: 'Speaker' });
      c.text('Title, organization', p, H * 0.78 + W * 0.065, W - p * 2, { size: W * 0.032, weight: 500, fill: c.muted, key: 'role', name: 'Role', family: brand.fonts.body });
      c.org(p, H - p - 30, W - p * 2, W * 0.026, 'right', c.muted); c.sample(p, H - p - 4 - 22);
      return finish(c, { canvas: { w: W, h: H, bg: { transparent: false, color: c.navy } }, fields: { quote: 'Replace with the quote text.', speaker: 'Speaker name', role: 'Title, organization', org: brand.orgName }, fieldDefs: [{ key: 'quote', label: 'Quote', type: 'textarea' }, { key: 'speaker', label: 'Speaker', type: 'text' }, { key: 'role', label: 'Title / organization', type: 'text' }] });
    };
  }
  function chartCard(cfg) {
    return (brand) => {
      const c = ctx(brand, 1920, 1080); c.rect(0, 0, 1920, 1080, { fill: c.navy, name: 'Background' });
      c.text(cfg.title, 96, 70, 1700, { size: 84, weight: 800, fill: c.ink, key: 'title', fmt: 'upper', name: 'Headline' }); c.text(cfg.sub, 98, 170, 1700, { size: 34, weight: 500, fill: c.muted, key: 'subtitle', name: 'Subhead', family: brand.fonts.body });
      const sp = NS.Charts.defaults(cfg.chart); Object.assign(sp, cfg.spec, { w: 1500, h: 640, title: '', color: c.acc, font: brand.fonts.body, textColor: c.ink }); c.chart(sp, 96, 260);
      c.text('', 96, 1000, 1500, { size: 24, weight: 500, fill: c.muted, key: 'source', tpl: 'SOURCE: {v}', name: 'Source', family: brand.fonts.body }); c.org(1100, 1000, 724, 28, 'right', c.muted);
      c.sample(96, 940);
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: c.navy } }, fields: { title: cfg.title, subtitle: cfg.sub, source: 'Enter source', org: brand.orgName }, fieldDefs: [F.title, F.subtitle, F.source] });
    };
  }
  function listGraphic(cfg) {   // closures / road closures / evacuation list
    return (brand) => {
      const c = ctx(brand, 1920, 1080); c.rect(0, 0, 1920, 1080, { fill: c.land, name: 'Background' });
      c.header({ title: cfg.title, subtitle: cfg.sub, validKey: 'validTime', validTpl: cfg.validTpl });
      const fields = { title: cfg.title, subtitle: cfg.sub, validTime: cfg.blankTime ? '' : isoNow(), accent: c.acc, org: brand.orgName }, defs = [F.title, F.subtitle, cfg.validTpl ? { key: 'validTime', label: 'As of (official time)', type: 'datetime' } : F.validTime];
      for (let i = 0; i < cfg.rows; i++) { const y = 170 + i * 118; c.rect(48, y, 1824, 100, { fill: c.navy, opacity: 0.92, name: 'Row ' + (i + 1) }); c.rect(48, y, 10, 100, { fill: c.acc, role: 'accent', name: 'Row rule' });
        c.text('', 84, y + 14, 1000, { size: 50, weight: 800, fill: c.ink, key: 'r' + i + 'a', fmt: 'upper', name: 'Name' }); c.text('', 84, y + 64, 1000, { size: 28, weight: 500, fill: c.muted, key: 'r' + i + 'b', name: 'Detail', family: brand.fonts.body });
        c.text('', 1200, y + 26, 640, { size: 46, weight: 700, fill: c.warn, align: 'right', key: 'r' + i + 'c', fmt: 'upper', name: 'Status' });
        fields['r' + i + 'a'] = cfg.sampleRows ? cfg.sampleRows[0] + ' ' + (i + 1) : ''; fields['r' + i + 'b'] = cfg.sampleRows ? cfg.sampleRows[1] : ''; fields['r' + i + 'c'] = cfg.sampleRows ? cfg.sampleRows[2] : '';
        if (i === 0 && cfg.firstRow) [fields.r0a, fields.r0b, fields.r0c] = cfg.firstRow;
        defs.push({ key: 'r' + i + 'a', label: 'Row ' + (i + 1) + ' name', type: 'text' }, { key: 'r' + i + 'b', label: 'Row ' + (i + 1) + ' detail', type: 'text' }, { key: 'r' + i + 'c', label: 'Row ' + (i + 1) + ' status', type: 'text' }); }
      if (cfg.source != null) { c.footer({}); fields.source = cfg.source; fields.attribution = true; defs.push(F.source, F.attribution); }
      if (cfg.sample !== false) c.sample(48, 1080 - 56);
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: c.land }, titleBar: 140 }, fields, fieldDefs: defs.concat([F.accent]) });
    };
  }
  function overlay(cfg) {   // transparent safe-area frame / presenter strip
    return (brand) => {
      const c = ctx(brand, 1920, 1080);
      if (cfg.kind === 'presenter') {
        c.rect(0, 0, 1920, 135, { fill: c.navy, opacity: 0.9, name: 'Header bar' }); c.rect(0, 131, 1920, 4, { fill: c.acc, role: 'accent', name: 'Header rule' });
        c.text('YOUR FORECAST', 48, 16, 1100, { size: 74, weight: 800, fill: c.acc, role: 'accent', key: 'title', fmt: 'upper', name: 'Title' }); c.text('Today', 52, 92, 900, { size: 30, weight: 600, key: 'subtitle', name: 'Subtitle', family: brand.fonts.body });
        for (let i = 0; i < 5; i++) { const x = 1100 + i * 154; c.rect(x, 940, 140, 120, { fill: c.navy, opacity: 0.9, name: 'Day card' }); c.text('DAY', x, 948, 140, { size: 28, weight: 700, align: 'center', key: 'd' + i + 'l', name: 'Day' }); c.text('', x, 984, 140, { size: 54, weight: 800, align: 'center', key: 'd' + i + 'v', fmt: 'temp', name: 'Temp' }); }
        c.sample(48, 1010);
        const fields = { title: 'Your forecast', subtitle: 'Today', org: brand.orgName }; const defs = [F.title, F.subtitle, F.tempUnit]; for (let i = 0; i < 5; i++) { fields['d' + i + 'l'] = ['MON', 'TUE', 'WED', 'THU', 'FRI'][i]; fields['d' + i + 'v'] = ''; defs.push({ key: 'd' + i + 'l', label: 'Day ' + (i + 1), type: 'text' }, { key: 'd' + i + 'v', label: 'Day ' + (i + 1) + ' high (°F)', type: 'number' }); }
        return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields, fieldDefs: defs });
      }
      const m = 96; const mk = (x, y, w, h) => c.rect(x, y, w, h, { fill: c.acc, role: 'accent', name: 'Corner mark' });
      [[m, m, 120, 6], [m, m, 6, 120], [1920 - m - 120, m, 120, 6], [1920 - m - 6, m, 6, 120], [m, 1080 - m - 6, 120, 6], [m, 1080 - m - 120, 6, 120], [1920 - m - 120, 1080 - m - 6, 120, 6], [1920 - m - 6, 1080 - m - 120, 6, 120]].forEach(a => mk(...a));
      c.text(cfg.text || 'TRANSPARENT OVERLAY', 0, 1000, 1920, { size: 30, weight: 600, fill: c.ink, align: 'center', key: 'title', name: 'Caption', cs: 120, opacity: 0.9 });
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields: { title: cfg.text || 'TRANSPARENT OVERLAY', org: brand.orgName }, fieldDefs: [F.title] });
    };
  }
  function socialCard(cfg) {
    return (brand) => {
      const W = cfg.w, H = cfg.h, c = ctx(brand, W, H), s = Math.min(W, H) / 1080, p = Math.min(W, H) * 0.07;
      c.rect(0, 0, W, H, { fill: c.land, name: 'Photo placeholder' }); c.text('PHOTO / MAP AREA — replace with an image', 0, H * 0.22, W, { size: 30 * s, weight: 600, fill: c.muted, align: 'center', family: brand.fonts.body, name: 'Photo note', opacity: 0.8 });
      c.grad(0, H * 0.3, W, H * 0.7, 'rgba(12,17,25,0)', 'rgba(12,17,25,0.96)', { name: 'Gradient' });
      c.rect(p, H * 0.46, 260 * s + cfg.kicker.length * 12 * s, 64 * s, { fill: c.acc, role: 'accent', name: 'Kicker plate' }); c.text(cfg.kicker, p + 18 * s, H * 0.46 + 9 * s, W - 2 * p, { size: 44 * s, weight: 800, fill: c.navy, key: 'kicker', fmt: 'upper', name: 'Kicker', cs: 30 });
      c.text(cfg.headline, p, H * 0.46 + 84 * s, W - 2 * p, { size: (cfg.big || 100) * s, weight: 800, fill: c.ink, key: 'headline', fmt: 'upper', name: 'Headline', lh: 0.98 });
      c.org(p, H - p - 34 * s, W - 2 * p, 30 * s, 'left', c.muted); c.sample(p, H - p - 4 * s - 60 * s);
      return finish(c, { canvas: { w: W, h: H, bg: { transparent: false, color: c.land } }, fields: { kicker: cfg.kicker, headline: cfg.headline, org: brand.orgName }, fieldDefs: [{ key: 'kicker', label: 'Kicker', type: 'text' }, { key: 'headline', label: 'Headline', type: 'textarea' }] });
    };
  }
  const incidentMap = (cfg) => mapGraphic(Object.assign({ view: 'Lower 48', style: 'broadcast', legend: null, sample: true, panel: c => { c.rect(1920 - 520, 160, 496, 150, { fill: c.navy, opacity: 0.9, name: 'Info panel' }); c.text('', 1920 - 500, 174, 456, { size: 40, weight: 800, fill: c.acc, role: 'accent', key: 'location', fmt: 'upper', name: 'Location' }); c.text('', 1920 - 500, 226, 456, { size: 26, weight: 500, fill: c.ink, key: 'detail', name: 'Detail', family: 'Barlow' }); }, fields: { location: 'Location', detail: 'Describe the incident' }, defs: [{ key: 'location', label: 'Location', type: 'text' }, { key: 'detail', label: 'Detail', type: 'textarea' }] }, cfg));

  /* ---------- NWTT live-production overlays (transparent, 1920×1080, kept inside the 5% action-safe area) ----------
     No sample data: every value the broadcaster must supply is a [bracketed] placeholder or an empty time field, and export
     asks for confirmation while any remain (NS.Export.readiness). */
  const asOfDef = { key: 'asOf', label: 'As of (time of the official information)', type: 'datetime' }, srcDef = { key: 'source', label: 'Source (agency / product)', type: 'text' };
  function incidentUpdate() {   // full-width lower band: UPDATE tag, incident, update line, as-of + source
    return (brand) => {
      const c = ctx(brand, 1920, 1080), y = 834, h = 150;
      c.rect(0, y, 1920, h, { fill: c.navy, opacity: 0.94, name: 'Band' }); c.rect(0, y, 1920, 5, { fill: c.acc, role: 'accent', name: 'Band rule' });
      c.rect(96, y + 24, 250, 56, { fill: c.acc, role: 'accent', name: 'Tag plate' }); c.text('', 96, y + 30, 250, { size: 40, weight: 800, fill: c.navy, align: 'center', key: 'tag', fmt: 'upper', name: 'Tag', cs: 40 });
      c.text('', 372, y + 20, 1000, { size: 56, weight: 800, fill: c.ink, key: 'incident', fmt: 'upper', name: 'Incident' });
      c.text('', 96, y + 92, 1300, { size: 32, weight: 500, fill: c.ink, key: 'update', name: 'Update line', family: brand.fonts.body });
      c.text('', 1400, y + 30, 424, { size: 28, weight: 700, fill: c.warn, align: 'right', key: 'asOf', fmt: 'datetime', tpl: 'AS OF {v}', name: 'As of', family: brand.fonts.body });
      c.text('', 1400, y + 98, 424, { size: 24, weight: 500, fill: c.muted, align: 'right', key: 'source', tpl: 'SOURCE: {v}', name: 'Source', family: brand.fonts.body });
      const fields = { tag: 'UPDATE', incident: '[INCIDENT NAME]', update: '[Latest official update, in one line]', asOf: '', source: '[AGENCY]', org: brand.orgName };
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields, fieldDefs: [{ key: 'tag', label: 'Tag', type: 'text' }, { key: 'incident', label: 'Incident name', type: 'text' }, { key: 'update', label: 'Update line', type: 'textarea' }, asOfDef, srcDef] });
    };
  }
  function fireFacts() {        // right-side fact panel for wildfire coverage over a map
    return (brand) => {
      const c = ctx(brand, 1920, 1080), x = 1392, y = 96, w = 432;
      c.rect(x, y, w, 530, { fill: c.navy, opacity: 0.92, name: 'Fact panel' }); c.rect(x, y, w, 6, { fill: c.acc, role: 'accent', name: 'Panel rule' });
      c.text('', x + 24, y + 22, w - 48, { size: 48, weight: 800, fill: c.acc, role: 'accent', key: 'fireName', fmt: 'upper', name: 'Fire name', lh: 1 });
      const rows = [['SIZE', 'acres'], ['CONTAINMENT', 'containment'], ['LOCATION', 'location'], ['EVACUATIONS', 'evac']];
      rows.forEach((r, i) => { const yy = y + 104 + i * 70; c.text(r[0], x + 24, yy, w - 48, { size: 20, weight: 600, fill: c.muted, family: brand.fonts.body, name: r[0] + ' label', cs: 40 }); c.text('', x + 24, yy + 24, w - 48, { size: 32, weight: 700, fill: c.ink, key: r[1], name: r[0] }); });
      c.text('', x + 24, y + 446, w - 48, { size: 24, weight: 700, fill: c.warn, key: 'asOf', fmt: 'datetime', tpl: 'AS OF {v}', name: 'As of', family: brand.fonts.body });
      c.text('', x + 24, y + 482, w - 48, { size: 20, weight: 500, fill: c.muted, key: 'source', tpl: 'SOURCE: {v}', name: 'Source', family: brand.fonts.body });
      const fields = { fireName: '[FIRE NAME]', acres: '[acres, as reported]', containment: '[% contained, or "Not reported"]', location: '[County, State]', evac: '[Orders / warnings, or "None reported"]', asOf: '', source: '[AGENCY, e.g. CAL FIRE / NIFC]', org: brand.orgName };
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields, fieldDefs: [{ key: 'fireName', label: 'Fire name', type: 'text' }, { key: 'acres', label: 'Size (as reported)', type: 'text' }, { key: 'containment', label: 'Containment', type: 'text' }, { key: 'location', label: 'Location', type: 'text' }, { key: 'evac', label: 'Evacuations', type: 'text' }, asOfDef, srcDef] });
    };
  }
  function sourceLine() {       // small bottom-right attribution chip, below the lower-third zone
    return (brand) => {
      const c = ctx(brand, 1920, 1080), w = 760, x = 1920 - 96 - w, y = 982;
      c.rect(x, y, w, 42, { fill: c.navy, opacity: 0.9, name: 'Source plate' }); c.rect(x, y, 6, 42, { fill: c.acc, role: 'accent', name: 'Source rule' });
      c.text('', x + 20, y + 8, w - 34, { size: 24, weight: 600, fill: c.ink, align: 'right', key: 'source', tpl: 'SOURCE: {v}', name: 'Source', family: brand.fonts.body });
      c.text('', x + 20, y - 34, w - 34, { size: 22, weight: 700, fill: c.warn, align: 'right', key: 'asOf', fmt: 'datetime', tpl: 'AS OF {v}', name: 'As of', family: brand.fonts.body, bg: 'rgba(12,17,25,0.85)', showIf: 'showTime' });
      const fields = { source: '[AGENCY / PRODUCT]', asOf: '', showTime: true, org: brand.orgName };
      return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: true, color: '#00000000' } }, fields, fieldDefs: [srcDef, asOfDef, { key: 'showTime', label: 'Show "as of" time', type: 'checkbox' }] });
    };
  }

  /* ---------- the library ---------- */
  const T = [];
  const def = (id, name, cat, w, h, desc, build, tags) => T.push({ id, name, category: cat, w, h, desc, build, tags: tags || [] });

  // Weather — map graphics
  const WX = [
    ['wx-temp-map', 'Temperature map', 'weather', 'TEMPERATURES', 'Forecast highs', 'Lower 48', 'temp', [], 'Add temperature points with Map Studio markers; no live temperature layer is configured.'],
    ['wx-rain', 'Rainfall forecast', 'weather', 'RAINFALL FORECAST', 'Expected accumulation', 'Southeast', 'rain', [], 'Draw outlook polygons in Map Studio or import GeoJSON from your forecast source.'],
    ['wx-snow', 'Snowfall forecast', 'weather', 'SNOWFALL FORECAST', 'Expected accumulation', 'Northeast', 'rain', [], 'Draw or import snowfall polygons; edit legend values to match.'],
    ['wx-wind', 'Wind forecast', 'weather', 'WIND FORECAST', 'Peak gusts', 'Plains', 'wind', [], 'Add wind labels with Map Studio markers.'],
    ['wx-heat', 'Heat alert', 'weather', 'HEAT ALERT', 'Dangerous heat expected', 'Southeast', 'temp', [], 'Outline the alert area with a polygon.', '#F2B53D'],
    ['wx-cold', 'Cold alert', 'weather', 'COLD ALERT', 'Dangerously cold conditions', 'Midwest', 'temp', [], 'Outline the alert area with a polygon.', '#4C9BFF'],
    ['wx-regional', 'Regional forecast', 'weather', 'REGIONAL FORECAST', 'Today', 'Southeast', null, [], 'Add city markers with temperatures.'],
    ['wx-national', 'National forecast', 'weather', 'NATIONAL FORECAST', 'Today', 'Lower 48', null, [], 'Add city markers with temperatures.'],
    ['wx-radar', 'Radar presentation', 'weather', 'RADAR', 'Current conditions', 'Southeast', null, ['radar-nexrad'], 'NOAA MRMS reflectivity from AWS, snapshot at creation (Refresh to update).'],
    ['wx-satellite', 'Satellite presentation', 'weather', 'SATELLITE', 'Satellite imagery basemap', 'Lower 48', null, [], 'Satellite basemap imagery (not a live weather-satellite feed).', null, 'satellite-labels'],
    ['sv-outlook', 'Severe weather outlook', 'severe', 'SEVERE WEATHER OUTLOOK', 'Risk areas', 'Plains', null, [], 'Draw each risk area as a polygon from your outlook source.'],
    ['sv-tornado', 'Tornado warning', 'severe', 'TORNADO WARNING', 'Active tornado warnings', 'Southeast', null, ['nws-tornado'], 'NWS tornado warning polygons, frozen when fetched.', '#F2453D'],
    ['sv-svr', 'Severe thunderstorm warning', 'severe', 'SEVERE THUNDERSTORM WARNING', 'Active warnings', 'Southeast', null, ['nws-svr'], 'NWS severe thunderstorm warning polygons.', '#F2B53D'],
    ['sv-ffw', 'Flash flood warning', 'severe', 'FLASH FLOOD WARNING', 'Active warnings', 'Southeast', null, ['nws-ffw'], 'NWS flash flood warning polygons.', '#4C9BFF'],
    ['sv-damage', 'Storm damage', 'severe', 'STORM DAMAGE', 'Reported damage', 'Southeast', null, [], 'Add incident markers for reported damage.', null, 'satellite-labels'],
    ['sv-flooding', 'Flooding', 'severe', 'FLOODING', 'Flood warnings', 'Southeast', null, ['nws-flood'], 'NWS flood warning polygons.', '#3FB6C9'],
    ['sf-wildfire', 'Wildfire incident', 'safety', 'WILDFIRE', 'Current fire perimeters', 'West', null, ['nifc-fire'], 'NIFC current perimeters (simplified).', '#F2B53D', 'outdoors'],
    ['sf-evac', 'Evacuation notice', 'safety', 'EVACUATION NOTICE', 'Affected area', 'Southeast', null, [], 'Outline the evacuation area with a polygon from official sources.', '#F2453D', 'streets']
  ];
  WX.forEach(([id, name, cat, title, sub, view, legend, layers, desc, accent, style]) =>
    def(id, name, cat, 1920, 1080, desc, mapGraphic({ title, subtitle: sub, view, legend, layers, accent, style: style || 'broadcast', alertType: title }), ['map', 'weather']));
  // Tropical
  def('tr-track', 'Hurricane tracking', 'tropical', 1920, 1080, 'NHC active-storm layer (cone, track, points) plus storm info panel.', mapGraphic({ title: 'HURRICANE TRACKER', subtitle: 'Forecast track', view: 'Atlantic basin', layers: ['nhc-tropical'], panel: stormPanel, fields: stormFields, defs: stormDefs, accent: '#F2453D' }), ['map', 'tropical']);
  def('tr-update', 'Tropical storm update', 'tropical', 1920, 1080, 'Gulf-focused tropical update with advisory panel.', mapGraphic({ title: 'TROPICAL STORM UPDATE', subtitle: 'Latest advisory', view: 'Gulf of Mexico', layers: ['nhc-tropical'], panel: stormPanel, fields: stormFields, defs: stormDefs, accent: '#F2B53D' }), ['map', 'tropical']);
  def('tr-manual', 'Storm track (manual data)', 'tropical', 1920, 1080, 'No live layer: draw observed positions and forecast points from the advisory, or import NHC GeoJSON.', mapGraphic({ title: 'STORM TRACK', subtitle: 'From advisory data', view: 'Atlantic basin', layers: [], panel: stormPanel, fields: stormFields, defs: stormDefs }), ['map', 'tropical']);
  // Forecast panels
  const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  def('wx-current', 'Current conditions', 'weather', 1920, 1080, 'Temperature, feels-like, wind, humidity, pressure, visibility.', cardsGraphic({ title: 'CURRENT CONDITIONS', subtitle: 'City, State', cols: 3, items: [['TEMPERATURE', 72, 'Sunny'], ['FEELS LIKE', 74, ''], ['WIND', 8, 'From the SW', 'wind'], ['HUMIDITY', '55%', '', 'text'], ['PRESSURE', '30.01 in', '', 'text'], ['VISIBILITY', '10 mi', '', 'text']], fmt: 'temp' }), ['panel', 'weather']);
  def('wx-daily', 'Daily forecast', 'weather', 1920, 1080, 'Morning / afternoon / evening / overnight.', cardsGraphic({ title: 'TODAY\'S FORECAST', subtitle: 'City, State', cols: 4, items: [['MORNING', 62, ''], ['AFTERNOON', 78, ''], ['EVENING', 71, ''], ['OVERNIGHT', 58, '']], center: true }), ['panel', 'weather']);
  def('wx-7day', 'Seven-day forecast', 'weather', 1920, 1080, 'Seven day cards with highs.', cardsGraphic({ title: '7-DAY FORECAST', subtitle: 'City, State', cols: 7, items: days.map((d, i) => [d, 70 + i, 'Condition']), center: true }), ['panel', 'weather']);
  def('wx-hourly', 'Hourly forecast', 'weather', 1920, 1080, 'Eight hourly cards.', cardsGraphic({ title: 'HOURLY FORECAST', subtitle: 'City, State', cols: 4, items: [['8 AM', 60, ''], ['9 AM', 62, ''], ['10 AM', 65, ''], ['11 AM', 68, ''], ['NOON', 70, ''], ['1 PM', 72, ''], ['2 PM', 73, ''], ['3 PM', 73, '']], center: true }), ['panel', 'weather']);
  def('wx-hilo', 'High and low temperatures', 'weather', 1920, 1080, 'Cities with high / low.', cardsGraphic({ title: 'HIGHS AND LOWS', subtitle: 'Today', cols: 3, items: [['CITY 1', 80, 'Low: --'], ['CITY 2', 78, 'Low: --'], ['CITY 3', 76, 'Low: --'], ['CITY 4', 74, 'Low: --'], ['CITY 5', 72, 'Low: --'], ['CITY 6', 70, 'Low: --']] }), ['panel', 'weather']);
  def('wx-regional-cities', 'Regional forecast (city list)', 'weather', 1920, 1080, 'Six cities with highs.', cardsGraphic({ title: 'REGIONAL FORECAST', subtitle: 'Today\'s highs', cols: 3, items: [['CITY 1', 82, ''], ['CITY 2', 80, ''], ['CITY 3', 78, ''], ['CITY 4', 76, ''], ['CITY 5', 74, ''], ['CITY 6', 72, '']] }), ['panel', 'weather']);
  def('wx-closures', 'School and business closures', 'safety', 1920, 1080, 'Eight-row closure list.', listGraphic({ title: 'CLOSURES AND DELAYS', sub: 'Updated list', rows: 7, sampleRows: ['School district', 'Details', 'CLOSED'] }), ['list', 'public safety']);
  def('bn-roads', 'Road closures', 'safety', 1920, 1080, 'Road closure list.', listGraphic({ title: 'ROAD CLOSURES', sub: 'Current closures', rows: 7, sampleRows: ['Highway / road', 'Between X and Y', 'CLOSED'] }), ['list', 'public safety']);
  // Breaking
  [['bn-breaking', 'Breaking news', 'BREAKING NEWS', 'HEADLINE GOES HERE', 'Supporting detail goes here.', null], ['bn-developing', 'Developing story', 'DEVELOPING', 'HEADLINE GOES HERE', 'Supporting detail goes here.', '#F2B53D'], ['bn-live', 'Live coverage', 'LIVE COVERAGE', 'WHAT WE ARE COVERING', 'Join us live.', null], ['bn-emergency', 'Emergency alert', 'EMERGENCY ALERT', 'ALERT HEADLINE', 'What people should do.', null], ['bn-presser', 'Press conference', 'PRESS CONFERENCE', 'WHO IS SPEAKING', 'Topic and time.', '#4C9BFF'], ['bn-psa', 'Public safety announcement', 'PUBLIC SAFETY', 'SAFETY MESSAGE', 'What to know.', '#4C9BFF'], ['bn-headline', 'Headline card', 'TOP STORY', 'HEADLINE GOES HERE', 'Deck / summary line.', null], ['bn-explainer', 'News explainer', 'EXPLAINER', 'WHAT YOU NEED TO KNOW', 'Three key points go here.', '#3FB6C9']].forEach(([id, name, k, h, sub, kf]) =>
    def(id, name, id === 'bn-emergency' || id === 'bn-psa' ? 'safety' : 'breaking', 1920, 1080, 'Full-screen ' + name.toLowerCase() + ' with kicker, headline, subhead and location.', newsScreen({ kicker: k, headline: h, sub, kickerFill: kf, location: 'City, State' }), ['news']));
  def('bn-incident', 'Incident location', 'breaking', 1920, 1080, 'Map with pin, location and detail panel.', incidentMap({ title: 'INCIDENT', subtitle: 'Location' }), ['map']);
  def('bn-reporter-loc', 'Reporter location', 'breaking', 1920, 1080, 'Map with reporter location panel.', incidentMap({ title: 'ON LOCATION', subtitle: 'Reporter location', fields: { location: 'Reporter location', detail: 'Reporter name' } }), ['map']);
  def('bn-stats', 'Statistics (bar chart)', 'general', 1920, 1080, 'Bar chart from your own data.', chartCard({ title: 'HEADLINE ABOUT THE NUMBERS', sub: 'Chart subtitle and units', chart: 'bar', spec: { labels: ['One', 'Two', 'Three', 'Four'], values: [10, 20, 15, 25] } }), ['chart']);
  def('bn-stats-line', 'Statistics (line chart)', 'general', 1920, 1080, 'Line chart from your own data.', chartCard({ title: 'TREND HEADLINE', sub: 'Chart subtitle and units', chart: 'line', spec: { labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May'], values: [5, 9, 7, 14, 12] } }), ['chart']);
  def('bn-quote', 'Quote card', 'breaking', 1080, 1080, 'Square quote card.', quoteCard({ w: 1080, h: 1080 }), ['quote']);
  // Broadcast
  def('bc-lower3', 'Lower third', 'broadcast', 1920, 1080, 'Name, title and location on transparent background.', lowerThird({ name: 'NAME GOES HERE', title: 'Title or location', right: 'CITY' }), ['transparent']);
  def('bc-nameplate', 'Anchor nameplate', 'broadcast', 1920, 1080, 'Navy plate with accent bar.', lowerThird({ style: 'bar', name: 'ANCHOR NAME', title: 'Anchor' }), ['transparent']);
  def('bc-reporter', 'Reporter ID banner', 'broadcast', 1920, 1080, 'Reporter name and title.', lowerThird({ style: 'bar', name: 'REPORTER NAME', title: 'Reporter · Location', y: 800 }), ['transparent']);
  def('bc-interview', 'Interview identification', 'broadcast', 1920, 1080, 'Guest name and title.', lowerThird({ style: 'bar', name: 'GUEST NAME', title: 'Title, organization' }), ['transparent']);
  def('bc-strap', 'Breaking news strap', 'broadcast', 1920, 1080, 'Full-width strap with BREAKING tag.', lowerThird({ style: 'strap', tag: 'BREAKING', name: 'HEADLINE TEXT GOES HERE', y: 860, h: 120 }), ['transparent']);
  def('bc-live', 'LIVE indicator', 'broadcast', 1920, 1080, 'LIVE bug with location tag.', bug({ kind: 'live' }), ['transparent']);
  def('bc-bug', 'Logo bug', 'broadcast', 1920, 1080, 'Corner logo bug.', bug({ kind: 'bug' }), ['transparent']);
  def('bc-title', 'Full-screen title card', 'broadcast', 1920, 1080, 'Opaque title card.', titleCard({ title: 'SHOW OR SEGMENT TITLE', sub: 'Subtitle', stripe: true }), ['full screen']);
  def('bc-transition', 'Segment transition', 'broadcast', 1920, 1080, 'Segment title card (static frame).', titleCard({ title: 'NEXT SEGMENT', sub: 'Up next', bg: '#1A2230' }), ['full screen']);
  def('bc-closing', 'Closing card', 'broadcast', 1920, 1080, 'Closing card.', titleCard({ title: 'THANKS FOR WATCHING', sub: 'Website and social handles', size: 120 }), ['full screen']);
  def('bc-videobg', 'Video background', 'broadcast', 1920, 1080, 'Gradient background for video segments.', (brand) => { const c = ctx(brand, 1920, 1080); c.grad(0, 0, 1920, 1080, c.navy, c.land, { name: 'Background gradient' }); c.rect(0, 1000, 1920, 8, { fill: c.acc, role: 'accent', name: 'Accent rule' }); return finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: c.navy } }, fields: {}, fieldDefs: [] }); }, ['full screen']);
  def('bc-overlay', 'Transparent safe-area overlay', 'broadcast', 1920, 1080, 'Corner marks and caption on transparent background.', overlay({}), ['transparent']);
  def('bc-presenter', 'Weather presenter graphic', 'broadcast', 1920, 1080, 'Header and five-day strip on a transparent background for use over a presenter.', overlay({ kind: 'presenter' }), ['transparent', 'weather']);
  // Social
  [['so-fb', 'Facebook post', 1200, 630, 'TOP STORY', 'HEADLINE GOES HERE', 84], ['so-ig', 'Instagram post', 1080, 1350, 'BREAKING', 'HEADLINE GOES HERE', 110], ['so-story', 'Instagram story', 1080, 1920, 'BREAKING', 'HEADLINE GOES HERE', 130], ['so-yt', 'YouTube thumbnail', 1280, 720, 'WATCH', 'BIG TEXT HERE', 120], ['so-ytc', 'YouTube community post', 1080, 1080, 'UPDATE', 'HEADLINE GOES HERE', 110], ['so-short', 'Vertical short-form video', 1080, 1920, 'LIVE', 'HEADLINE GOES HERE', 130], ['so-x', 'X post', 1200, 675, 'BREAKING', 'HEADLINE GOES HERE', 90], ['so-web', 'Website thumbnail', 1200, 675, 'NEWS', 'HEADLINE GOES HERE', 90], ['so-article', 'Digital news article', 1200, 675, 'TOP STORY', 'HEADLINE GOES HERE', 90]].forEach(([id, name, w, h, k, hl, big]) =>
    def(id, name, 'social', w, h, name + ' (' + w + '×' + h + ').', socialCard({ w, h, kicker: k, headline: hl, big }), ['social']));
  // Public safety / general
  def('gn-lowerthird-web', 'Digital news thumbnail', 'general', 1200, 675, 'Landscape digital thumbnail.', socialCard({ w: 1200, h: 675, kicker: 'NEWS', headline: 'HEADLINE GOES HERE', big: 90 }), ['thumbnail']);
  def('gn-quote-wide', 'Quote card (wide)', 'general', 1920, 1080, 'Landscape quote card.', quoteCard({ w: 1920, h: 1080 }), ['quote']);
  // NWTT broadcast kit (see NS.Broadcast.KIT in broadcast.js for which template goes in which OBS scene)
  def('nwtt-starting-soon', 'NWTT Starting Soon', 'broadcast', 1920, 1080, 'Full-screen holding card before the stream starts. Export: OBS full-screen.', titleCard({ title: 'STARTING SOON', sub: '[Coverage title]', stripe: true, sample: false, tagline: true, note: 'Live coverage from the National Wildfire Tracking Team' }), ['full screen', 'nwtt', 'obs']);
  def('nwtt-technical', 'NWTT Technical Difficulties', 'broadcast', 1920, 1080, 'Full-screen standby card for technical problems. Export: OBS full-screen.', titleCard({ title: 'WE\'LL BE RIGHT BACK', sub: 'We are working on a technical issue. Please stand by.', stripe: true, sample: false, tagline: true, size: 130, note: 'For emergency instructions, follow your local officials and official alerts.' }), ['full screen', 'nwtt', 'obs']);
  def('nwtt-ending', 'NWTT Broadcast Ending', 'broadcast', 1920, 1080, 'End-of-coverage card with an official-sources reminder. Export: OBS full-screen.', titleCard({ title: 'END OF COVERAGE', sub: 'Thank you for watching.', stripe: true, sample: false, tagline: true, size: 130, note: 'Conditions can change quickly. Follow your local officials and official emergency alerts.' }), ['full screen', 'nwtt', 'obs']);
  def('nwtt-incident-update', 'NWTT Live Incident Update', 'broadcast', 1920, 1080, 'Transparent lower band: incident, one-line official update, "as of" time and source. Export: OBS overlay.', incidentUpdate(), ['transparent', 'nwtt', 'obs', 'incident']);
  def('nwtt-wildfire-facts', 'NWTT Wildfire Fact Panel', 'safety', 1920, 1080, 'Transparent side panel for wildfire coverage over a map: size, containment, location, evacuations, as-of time, source. Export: OBS overlay.', fireFacts(), ['transparent', 'nwtt', 'obs', 'wildfire']);
  def('nwtt-source', 'NWTT Source Attribution', 'broadcast', 1920, 1080, 'Transparent source line (and optional "as of" time) for the bottom-right corner. Export: OBS overlay.', sourceLine(), ['transparent', 'nwtt', 'obs', 'attribution']);
  def('nwtt-evac-list', 'NWTT Evacuation Orders and Warnings', 'safety', 1920, 1080, 'Full-screen list of evacuation zones and their status, with official as-of time and source. Export: OBS full-screen.', listGraphic({ title: 'EVACUATION ORDERS AND WARNINGS', sub: '[County, State] — from official sources', rows: 7, validTpl: 'AS OF {v}', blankTime: true, source: '[ISSUING AGENCY]', sample: false, firstRow: ['[ZONE / AREA NAME]', '[Boundaries as written in the official order]', '[ORDER / WARNING]'] }), ['list', 'nwtt', 'obs', 'evacuation']);
  // Regional (zoomed-in, county detail) alert maps with the NWTT title slab. Live alert versions: NWS Alert Graphics → Look: Regional.
  def('wx-regional-alert', 'Regional alert map', 'severe', 1920, 1080, 'Zoomed-in county map on the slate regional basemap with the title slab, subtitle strip, legend and as-of line. For live alerts use NWS Alert Graphics with Look: Regional.', regionalGraphic({ title: 'WIND ADVISORY', kicker: 'NWS ALERT', subtitle: 'Sunday 9 AM - 6 PM · gusts up to 40-45 mph', view: 'Southeast', asOfTpl: 'NWS ALERTS AS OF {v}' }), ['map', 'severe', 'regional', 'county']);
  def('wx-regional-outlook', 'Regional outlook map', 'weather', 1920, 1080, 'Regional map (title slab) with the SPC Day 1 categorical outlook under black county lines; switch to any outlook family in Map Studio.', regionalGraphic({ title: 'SEVERE WEATHER OUTLOOK', kicker: 'SPC OUTLOOK', subtitle: 'SPC Day 1 categorical outlook', view: 'Southeast', layers: ['spc-d1-overview'], asOfTpl: 'SPC OUTLOOK AS OF {v}', source: 'NOAA / NWS Storm Prediction Center' }), ['map', 'severe', 'regional', 'outlook']);
  def('gn-blank-map', 'Blank map graphic', 'general', 1920, 1080, 'A full-frame map with header bar; start here for custom map graphics.', mapGraphic({ title: 'MAP TITLE', subtitle: 'Subtitle', view: 'Lower 48', layers: [], sample: false }), ['map']);

  // Map graphic for a user-selected NWS alert filter (see alerts.js). `o` = {title, subtitle, accent, style, extent, projection, filter, color, data}.
  // Other live-selection views (hazards.js) reuse it with {layerId, layerCfg, category, templateId, source}.
  async function alertGraphic(brand, o) {
    await NS.prepareFonts([brand.fonts.display, brand.fonts.body, brand.fonts.mono]);
    const regional = o.look === 'regional', asOf = o.asOf || (regional ? Date.now() : null);
    const r = regional
      ? regionalGraphic({ title: o.title, kicker: o.kicker || 'NWS ALERT', subtitle: o.subtitle, style: o.style, projection: o.projection, sample: false, alertType: o.title, asOfTpl: o.asOfTpl || 'NWS ALERTS AS OF {v}', source: o.source || ((brand.orgName ? brand.orgName + ' · ' : '') + 'NOAA / National Weather Service'), fields: { validTime: localIso(asOf) } })(brand)
      : mapGraphic({ title: o.title, subtitle: o.subtitle, view: 'Lower 48', layers: [], style: o.style, accent: o.accent, sample: false, alertType: o.title, source: o.source || 'NOAA / National Weather Service', projection: o.projection, validTpl: o.asOf ? 'DATA AS OF {v}' : undefined, fields: o.asOf ? { validTime: localIso(o.asOf) } : undefined })(brand);
    const m = r.objects.find(x => x.type === 'MapFrame'), st = m.mapState, id = o.layerId || 'nws-custom'; st.projection = o.projection;
    st.fit = { extent: o.extent, padding: regional ? { top: 230, bottom: 40, left: 30, right: 30 } : { top: 150, bottom: 60, left: 40, right: 40 } }; st.extent = o.extent;
    st.layers[id] = Object.assign({ on: true, opacity: 0.85 }, o.layerCfg || { filter: o.filter, color: o.color || null }, regional ? { solid: true } : {});
    st.layerOrder.splice(regional ? st.layerOrder.length - 1 : st.layerOrder.length, 0, id);   // regional: under the county lines
    st.layerData[id] = { fetchedAt: Date.now(), data: o.data };
    const p = NS.blankProject(r.canvas.w, r.canvas.h, o.title, o.category || 'severe');
    Object.assign(p, { canvas: r.canvas, objects: r.objects, fields: r.fields || {}, fieldDefs: r.fieldDefs || [], templateId: o.templateId || 'nws-alert' });
    if (o.alertText && NS.AlertText) {   // alert's own text in a panel on the left; the map is framed to the right of it
      const top = regional ? 236 : 155, bottom = regional ? 1080 - 116 : 1080 - 56, col = (n, fb) => NS.brandColor(brand, n, fb);
      const pn = NS.AlertText.panel(brand, o.alertText.sections, { x: regional ? 32 : 24, y: top, w: 600, maxH: bottom - top, accent: o.accent || p.fields.accent || col('Accent', '#F2453D'), navy: col('Navy', '#0C1119'), ink: col('Ink', '#E8EDF3'), muted: col('Muted', '#9AA7B8'), source: o.alertText.source });
      p.objects.push(...pn.objects); Object.assign(p.fields, pn.fields); p.fieldDefs = p.fieldDefs.concat(pn.defs);
      st.fit.padding.left = (regional ? 32 : 24) + pn.width + 30;
      p.alertTextShortened = pn.shortened;
    }
    return p;
  }

  /* River gauge hydrograph (gauges.js): kicker + title + subtitle, the hydrograph (observed + NWS forecast over the flood-category
     bands) and a fact panel (latest stage, forecast crest, flood stage, record crest, the NWS impact statement for the peak stage).
     `o` = {sum (NS.Gauges.summarize), kicker, title, subtitle}. Every value is a field (g_*), refreshed by "Refresh gauge data". */
  async function gaugeGraphic(brand, o) {
    await NS.prepareFonts([brand.fonts.display, brand.fonts.body, brand.fonts.mono]);
    const s = o.sum, G = NS.Gauges, f = G.facts(s), c = ctx(brand, 1920, 1080), body = brand.fonts.body;
    c.grad(0, 0, 1920, 1080, '#111A27', c.navy, { name: 'Background' });
    c.rect(48, 40, 10, 150, { fill: c.acc, role: 'accent', name: 'Title accent stripe' });
    c.text(o.kicker || 'RIVER GAUGE', 80, 40, 1250, { size: 26, weight: 700, fill: c.acc, role: 'accent', key: 'kicker', fmt: 'upper', name: 'Kicker', cs: 160, family: body });
    c.text(o.title || s.name, 78, 72, 1300, { size: 76, weight: 800, fill: '#FFFFFF', key: 'title', fmt: 'upper', name: 'Title', cs: 10 });
    c.text(o.subtitle || '', 80, 156, 1250, { size: 32, weight: 600, fill: c.ink, key: 'subtitle', name: 'Subtitle', family: body });
    c.org(1380, 48, 492, 30, 'right', c.ink); c.logo(1572, 90, 90);
    const spec = G.hydroSpec(s, { w: 1260, h: 760, font: body, textColor: c.ink }); c.chart(spec, 40, 236).set({ name: 'Hydrograph' });
    // fact panel
    const X = 1350, W = 530, card = (y, hh, name) => { c.rect(X, y, W, hh, { fill: '#0C1119', opacity: 0.82, name: name + ' card', r: 6 }); c.rect(X, y, 6, hh, { fill: c.acc, role: 'accent', name: name + ' accent' }); };
    const label = (t, y) => c.text(t, X + 26, y, W - 40, { size: 20, weight: 700, fill: c.muted, name: 'Label: ' + t, cs: 120, family: body });
    const big = (key, y, name) => c.text(f[key], X + 24, y, W - 40, { size: 64, weight: 800, fill: '#FFFFFF', key, name });
    const small = (key, y, name, o2) => c.text(f[key], X + 26, y, W - 44, Object.assign({ size: 22, weight: 600, fill: c.ink, key, name, family: body }, o2 || {}));
    const chip = (key, y, cat, name) => c.text(f[key], X + 26, y, W - 44, { size: 22, weight: 800, fill: G.catInk(cat), bg: G.catColor(cat), key, name, family: body, cs: 60 });
    card(236, 180, 'Latest'); label('LATEST STAGE', 250); big('g_latest', 274, 'Latest stage'); chip('g_latestCat', 350, s.latestCat, 'Latest category'); small('g_latestTime', 384, 'Latest time', { size: 19, fill: c.muted });
    card(428, 180, 'Crest'); label('NWS FORECAST CREST', 442); big('g_crest', 466, 'Forecast crest'); chip('g_crestCat', 542, s.crestCat, 'Crest category'); small('g_crestTime', 576, 'Crest time', { size: 19, fill: c.muted });
    card(620, 108, 'Flood stage'); label('FLOOD STAGE', 634); c.text(f.g_flood, X + 24, 656, W - 40, { size: 40, weight: 800, fill: '#FFFFFF', key: 'g_flood', name: 'Flood stage' }); small('g_cats', 700, 'Other categories', { size: 18, fill: c.muted });
    card(740, 92, 'Record'); label('RECORD CREST', 754); c.text(f.g_record, X + 24, 778, 250, { size: s.record ? 38 : 26, weight: 800, fill: '#FFFFFF', key: 'g_record', name: 'Record crest' });
    c.text(f.g_recordDate, X + 280, 790, W - 300, { size: 20, weight: 600, fill: c.ink, key: 'g_recordDate', name: 'Record date', family: body });
    c.rect(X, 844, W, 152, { fill: '#0C1119', opacity: 0.82, name: 'Impact card', r: 6, showIf: 'g_showImpact' });
    c.text(f.g_impact, X + 18, 854, W - 34, { size: 18, weight: 500, fill: c.ink, key: 'g_impact', name: 'Impact statement', family: body, lh: 1.1, showIf: 'g_showImpact' });
    // bottom strip: as-of + source
    c.rect(0, 1080 - 64, 1920, 64, { fill: '#0C1119', opacity: 0.9, name: 'Source strip' });
    c.text('', 48, 1080 - 50, 900, { size: 20, weight: 700, fill: '#FFFFFF', key: 'validTime', fmt: 'datetime', tpl: 'GAUGE DATA AS OF {v}', name: 'As-of time', family: body, cs: 40 });
    c.text('', 900, 1080 - 50, 972, { size: 20, weight: 600, fill: c.muted, key: 'source', fmt: 'upper', align: 'right', name: 'Credit / source', family: body, showIf: 'attribution', cs: 40 });
    const fields = Object.assign({ kicker: o.kicker || 'RIVER GAUGE', title: o.title || s.name, subtitle: o.subtitle || '', validTime: localIso(s.latest ? s.latest.t : Date.now()), source: [brand.orgName, 'NOAA / NWS National Water Prediction Service · gauge ' + s.lid].filter(Boolean).join(' · '),
      attribution: true, accent: c.acc, org: brand.orgName, gaugeLid: s.lid }, f);
    const defs = [{ key: 'kicker', label: 'Kicker (small line above the title)', type: 'text' }, F.title, F.subtitle, Object.assign({}, F.validTime, { label: 'Gauge data as of' }),
      { key: 'g_latest', label: 'Latest stage', type: 'text' }, { key: 'g_latestCat', label: 'Latest category', type: 'text' }, { key: 'g_latestTime', label: 'Latest time', type: 'text' },
      { key: 'g_crest', label: 'Forecast crest', type: 'text' }, { key: 'g_crestCat', label: 'Crest category', type: 'text' }, { key: 'g_crestTime', label: 'Crest time', type: 'text' },
      { key: 'g_flood', label: 'Flood stage', type: 'text' }, { key: 'g_cats', label: 'Other flood categories', type: 'text' }, { key: 'g_record', label: 'Record crest', type: 'text' }, { key: 'g_recordDate', label: 'Record date', type: 'text' },
      { key: 'g_impact', label: 'NWS impact statement', type: 'textarea' }, { key: 'g_showImpact', label: 'Show impact statement', type: 'checkbox' }, Object.assign({}, F.source, { label: 'Credit / source line' }), F.attribution, F.accent];
    const r = finish(c, { canvas: { w: 1920, h: 1080, bg: { transparent: false, color: c.navy } }, fields, fieldDefs: defs });
    const p = NS.blankProject(1920, 1080, (s.name || s.lid) + ' hydrograph', 'weather');
    Object.assign(p, { canvas: r.canvas, objects: r.objects, fields: r.fields, fieldDefs: r.fieldDefs, templateId: 'river-gauge-hydrograph' });
    return p;
  }
  /* "Refresh gauge data" (editor): reload the gauge from NWPS, rebuild the hydrograph and rewrite the g_* fields. Returns the new summary. */
  NS.refreshGauge = async function (ed, chart) {
    const sp = chart.chartSpec, d = await NS.Gauges.load(sp.lid), s = NS.Gauges.summarize(d, sp.days || 7), G = NS.Gauges;
    NS.Charts.rebuild(ed, chart, Object.assign(G.hydroSpec(s, { w: sp.w, h: sp.h, font: sp.font, textColor: sp.textColor }), { obsColor: sp.obsColor, fcstColor: sp.fcstColor }));
    const f = ed.p.fields || (ed.p.fields = {});
    if (f.gaugeLid === sp.lid) {
      Object.assign(f, G.facts(s)); if (s.latest) f.validTime = localIso(s.latest.t);
      ed.canvas.getObjects().forEach(o => { const k = o.name === 'Latest category' ? s.latestCat : o.name === 'Crest category' ? s.crestCat : undefined; if (k !== undefined) o.set({ fill: G.catInk(k), textBackgroundColor: G.catColor(k) }); });
      ed.applyFields();
    }
    return s;
  };

  /* Regional model graphic (HRRR/GFS field from AWS), NWTT regional look: title slab (model as kicker), subtitle strip, color bar, valid-time chip, run + credit strip.
     `o` = {title, subtitle, layerId, layerCfg, data (snapshot from the provider), extent, style, projection}. */
  async function modelGraphic(brand, o) {
    await NS.prepareFonts([brand.fonts.display, brand.fonts.body, brand.fonts.mono]);
    const meta = o.data.meta, M = NS.Models.MODELS[meta.model];
    const r = regionalGraphic({ title: o.title, kicker: M.name + ' forecast', subtitle: o.subtitle, style: o.style, projection: o.projection, sample: false, alertType: o.title, modelTime: true,
      source: [brand.orgName, M.name + ' via NOAA Open Data on AWS'].filter(Boolean).join(' · '),
      fields: { validTime: localIso(meta.valid), runLine: NS.Models.fmtRun(meta.model, meta.run) + ' · ' + new Date(meta.run).toISOString().slice(0, 10) + ' · ' + NS.Models.stepLabel(meta.fhr, meta.min), modelSync: true } })(brand);
    const m = r.objects.find(x => x.type === 'MapFrame'), st = m.mapState;
    st.projection = o.projection || 'mercator'; st.fit = { extent: o.extent, padding: { top: 230, bottom: 40, left: 30, right: 30 } }; st.extent = o.extent;
    st.layers[o.layerId] = Object.assign({ on: true, opacity: 0.85 }, o.layerCfg); st.layerOrder.unshift(o.layerId); st.layerData[o.layerId] = { fetchedAt: Date.now(), data: o.data };
    const p = NS.blankProject(r.canvas.w, r.canvas.h, o.title, 'weather');
    Object.assign(p, { canvas: r.canvas, objects: r.objects, fields: r.fields || {}, fieldDefs: r.fieldDefs || [], templateId: 'model-graphic' });
    return p;
  }
  /* After Map Studio: if the graphic tracks a model layer, rewrite its valid-time and run fields from that layer. Returns true if changed. */
  NS.syncModelFields = function (project, state) {
    const f = project.fields; if (!f || !f.modelSync) return false;
    const id = (state.layerOrder || []).find(k => state.layers[k] && state.layers[k].on && state.layerData[k] && state.layerData[k].data && state.layerData[k].data.meta); if (!id) return false;
    const meta = state.layerData[id].data.meta;
    f.validTime = localIso(meta.valid); f.runLine = NS.Models.fmtRun(meta.model, meta.run) + ' · ' + new Date(meta.run).toISOString().slice(0, 10) + ' · ' + NS.Models.stepLabel(meta.fhr, meta.min);
    return true;
  };

  [['risk-headline', 'Risk headline (4:3 social)', 'social', 1800, 1350], ['risk-headline-hd', 'Risk headline (16:9 broadcast)', 'broadcast', 1920, 1080]].forEach(([id, name, cat, w, h]) => {
    def(id, name, cat, w, h, 'Rainfall forecast with the excessive rainfall risk outlined on top, title banner in the risk color, callout and legend card. Live WPC data; the title and callout are sample text until you edit them. Make the other sizes with the format tabs in the editor.',
      brand => riskHeadline(brand, Object.assign({}, RISK_SAMPLE, { w, h })), ['risk', 'flood', 'rain', 'social', 'broadcast', 'headline']);
    T[T.length - 1].layout = (brand, W, H, f) => riskHeadline(brand, Object.assign({}, RISK_SAMPLE, { w: W, h: H, sample: false }, f ? { title: f.title, subtitle: f.subtitle, callout: f.callout, color: f.accent, source: f.source } : {}));
  });
  NS.Templates = {
    alertGraphic, modelGraphic, riskHeadline, gaugeGraphic,
    /* A template's layout for another canvas size (format tabs), if it has one. */
    layoutFor: id => { const t = T.find(x => x.id === id) || (id === 'todays-risks-headline' ? T.find(x => x.id === 'risk-headline') : null); return t && t.layout; },
    list: T,
    async instantiate(t, brand) {
      await NS.prepareFonts([brand.fonts.display, brand.fonts.body, brand.fonts.mono]);
      const r = t.build(brand), p = NS.blankProject(r.canvas.w, r.canvas.h, t.name, t.category);
      Object.assign(p, { canvas: r.canvas, objects: r.objects, fields: r.fields || {}, fieldDefs: r.fieldDefs || [], templateId: t.id });
      return p;
    }
  };
})();
