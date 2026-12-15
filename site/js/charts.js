/* Chart, legend and scale components. Each is a fabric.Group built from the user's data and keeps its spec in
   `chartSpec` so it can be re-opened and edited. Values are never invented: empty data renders an empty chart. */
(function () {
  const T = (txt, o) => new fabric.Text(String(txt), Object.assign({ fontFamily: 'Barlow', fontSize: 20, fill: '#E8EDF3', originX: 'left', originY: 'top' }, o));
  const nice = max => { if (max <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(max))), n = max / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };
  const fmtV = v => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };
  const validTz = tz => { const map = { EST: 'America/New_York', CST: 'America/Chicago', MST: 'America/Phoenix', PST: 'America/Los_Angeles', AKST: 'America/Anchorage', HST: 'Pacific/Honolulu', AST: 'America/Puerto_Rico' };
    for (const z of [map[String(tz || '').replace(/\d.*$/, '')], tz]) { if (!z) continue; try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch (e) {} } return 'UTC'; };
  const PAL = ['#F2453D', '#4C9BFF', '#F2B53D', '#3FB6C9', '#E8EDF3', '#9AA7B8'];
  const lerp = (a, b, t) => a + (b - a) * t;
  const hex2 = h => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16)); };
  const mix = (c1, c2, t) => { const a = hex2(c1), b = hex2(c2); return '#' + a.map((v, i) => Math.round(lerp(v, b[i], t)).toString(16).padStart(2, '0')).join(''); };

  const C = {
    defaults(type) {
      const d = {
        bar: { type: 'bar', title: 'Chart title', unit: '', labels: ['A', 'B', 'C'], values: [0, 0, 0], color: '#F2453D', w: 720, h: 420, font: 'Barlow', textColor: '#E8EDF3', showValues: true },
        line: { type: 'line', title: 'Chart title', unit: '', labels: ['A', 'B', 'C'], values: [0, 0, 0], color: '#4C9BFF', w: 720, h: 420, font: 'Barlow', textColor: '#E8EDF3', showValues: true },
        pie: { type: 'pie', title: 'Chart title', unit: '', labels: ['A', 'B', 'C'], values: [1, 1, 1], colors: PAL, w: 520, h: 420, font: 'Barlow', textColor: '#E8EDF3', showValues: true },
        table: { type: 'table', title: '', columns: ['Name', 'Value'], rows: [['', ''], ['', '']], w: 640, h: 0, font: 'Barlow', textColor: '#E8EDF3', headerFill: '#F2453D', headerText: '#0C1119', rowH: 44 },
        callout: { type: 'callout', value: '0', label: 'Label', unit: '', color: '#F2453D', w: 320, h: 160, font: 'Barlow Condensed', textColor: '#E8EDF3' },
        legend: { type: 'legend', title: 'Legend', unit: '', stops: [{ v: '0', c: '#3FB6C9' }, { v: '50', c: '#F2B53D' }, { v: '100', c: '#F2453D' }], w: 520, h: 90, font: 'Barlow', textColor: '#E8EDF3', continuous: true },
        scalebar: { type: 'scalebar', km: 100, px: 200, font: 'Barlow', textColor: '#E8EDF3', units: 'mi' }
      };
      return JSON.parse(JSON.stringify(d[type]));
    },
    // preset scale definitions (legends). Values are the standard categories, not data.
    PRESETS: {
      temp: { title: 'Temperature', unit: '°F', stops: [{ v: '0', c: '#6C5CE7' }, { v: '32', c: '#4C9BFF' }, { v: '50', c: '#3FB6C9' }, { v: '70', c: '#F2B53D' }, { v: '90', c: '#F2453D' }, { v: '105', c: '#B1121B' }] },
      rain: { title: 'Rainfall accumulation', unit: 'in', stops: [{ v: '0.1', c: '#8FD3E8' }, { v: '0.5', c: '#4C9BFF' }, { v: '1', c: '#3FB6C9' }, { v: '2', c: '#F2B53D' }, { v: '4', c: '#F2453D' }, { v: '6+', c: '#B1121B' }] },
      wind: { title: 'Wind speed', unit: 'mph', stops: [{ v: '10', c: '#8FD3E8' }, { v: '20', c: '#4C9BFF' }, { v: '30', c: '#F2B53D' }, { v: '45', c: '#F2453D' }, { v: '60+', c: '#B1121B' }] }
    },
    build(spec) {
      const objs = [], f = spec.font, tc = spec.textColor;
      let w = spec.w, h = spec.h;
      const title = spec.title ? T(spec.title, { fontFamily: f, fontWeight: 700, fontSize: 26, fill: tc }) : null;
      const top = title ? 44 : 0; if (title) objs.push(title);
      const unit = spec.unit || '';
      if (spec.type === 'bar' || spec.type === 'line') {
        const vals = (spec.values || []).map(Number).map(v => isNaN(v) ? 0 : v), n = vals.length, max = nice(Math.max(0, ...vals)), padL = 56, padB = 36, ph = h - top - padB - 8, pw = w - padL;
        for (let i = 0; i <= 4; i++) { const y = top + ph - ph * i / 4; objs.push(new fabric.Line([padL, y, w, y], { stroke: 'rgba(232,237,243,.18)', strokeWidth: 1 })); objs.push(T(+(max * i / 4).toFixed(2), { left: 0, top: y - 10, fontFamily: f, fontSize: 16, fill: tc, opacity: .75 })); }
        const step = pw / Math.max(1, n);
        if (spec.type === 'bar') vals.forEach((v, i) => {
          const bh = ph * v / max, x = padL + step * i + step * 0.15, bw = step * 0.7; objs.push(new fabric.Rect({ left: x, top: top + ph - bh, width: bw, height: Math.max(0, bh), fill: spec.color }));
          if (spec.showValues) objs.push(T(v + unit, { left: x + bw / 2, top: top + ph - bh - 24, originX: 'center', fontFamily: f, fontSize: 18, fontWeight: 600, fill: tc }));
        });
        else { const pts = vals.map((v, i) => ({ x: padL + step * (i + .5), y: top + ph - ph * v / max })); if (pts.length > 1) objs.push(new fabric.Polyline(pts, { fill: null, stroke: spec.color, strokeWidth: 4, strokeLineJoin: 'round', strokeLineCap: 'round', objectCaching: false }));
          pts.forEach((p, i) => { objs.push(new fabric.Circle({ left: p.x - 6, top: p.y - 6, radius: 6, fill: spec.color })); if (spec.showValues) objs.push(T(vals[i] + unit, { left: p.x, top: p.y - 30, originX: 'center', fontFamily: f, fontSize: 18, fontWeight: 600, fill: tc })); }); }
        (spec.labels || []).forEach((l, i) => objs.push(T(l, { left: padL + step * (i + .5), top: top + ph + 10, originX: 'center', fontFamily: f, fontSize: 18, fill: tc })));
      } else if (spec.type === 'pie') {
        const vals = (spec.values || []).map(Number).map(v => isNaN(v) || v < 0 ? 0 : v), sum = vals.reduce((a, b) => a + b, 0), r = Math.min(h - top, w * 0.55) / 2, cx = r, cy = top + r;
        let a0 = -Math.PI / 2;
        if (sum > 0) vals.forEach((v, i) => {
          if (!v) return; const a1 = a0 + 2 * Math.PI * v / sum, large = a1 - a0 > Math.PI ? 1 : 0;
          const p = 'M ' + cx + ' ' + cy + ' L ' + (cx + r * Math.cos(a0)) + ' ' + (cy + r * Math.sin(a0)) + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + (cx + r * Math.cos(a1)) + ' ' + (cy + r * Math.sin(a1)) + ' Z';
          if (vals.filter(x => x > 0).length === 1) objs.push(new fabric.Circle({ left: cx - r, top: cy - r, radius: r, fill: spec.colors[i % spec.colors.length] })); else objs.push(new fabric.Path(p, { fill: spec.colors[i % spec.colors.length], stroke: '#0C1119', strokeWidth: 2 }));
          a0 = a1;
        });
        vals.forEach((v, i) => { const y = top + 10 + i * 34, x = r * 2 + 28; objs.push(new fabric.Rect({ left: x, top: y + 3, width: 18, height: 18, fill: spec.colors[i % spec.colors.length] })); objs.push(T((spec.labels[i] || '') + (spec.showValues ? '  ' + (sum ? Math.round(v / sum * 100) + '%' : '') : ''), { left: x + 28, top: y, fontFamily: f, fontSize: 20, fill: tc })); });
        w = r * 2 + 28 + 260;
      } else if (spec.type === 'table') {
        const cols = spec.columns, cw = w / cols.length, rh = spec.rowH;
        objs.push(new fabric.Rect({ left: 0, top: top, width: w, height: rh, fill: spec.headerFill }));
        cols.forEach((c, i) => objs.push(T(c, { left: i * cw + 12, top: top + (rh - 22) / 2, fontFamily: f, fontWeight: 700, fontSize: 22, fill: spec.headerText })));
        spec.rows.forEach((r, ri) => { const y = top + rh * (ri + 1); if (ri % 2) objs.push(new fabric.Rect({ left: 0, top: y, width: w, height: rh, fill: 'rgba(232,237,243,.07)' })); r.forEach((c, i) => objs.push(T(c, { left: i * cw + 12, top: y + (rh - 22) / 2, fontFamily: f, fontSize: 22, fill: tc }))); });
        h = top + rh * (spec.rows.length + 1);
      } else if (spec.type === 'callout') {
        objs.push(new fabric.Rect({ left: 0, top: 0, width: 8, height: h, fill: spec.color }));
        objs.push(T(spec.value + (spec.unit || ''), { left: 28, top: 0, fontFamily: f, fontWeight: 800, fontSize: Math.round(h * 0.62), fill: tc }));
        objs.push(T(spec.label, { left: 30, top: h * 0.72, fontFamily: spec.font === 'Barlow Condensed' ? 'Barlow' : f, fontSize: Math.round(h * 0.16), fill: tc, opacity: .85 }));
      } else if (spec.type === 'legend') {
        const st = spec.stops, bx = 0, by = top + (title ? 4 : 0), bw = w, bh = 22;
        if (spec.continuous) {
          const g = new fabric.Rect({ left: bx, top: by, width: bw, height: bh }); g.set('fill', new fabric.Gradient({ type: 'linear', gradientUnits: 'pixels', coords: { x1: 0, y1: 0, x2: bw, y2: 0 }, colorStops: st.map((s, i) => ({ offset: st.length > 1 ? i / (st.length - 1) : 0, color: s.c })) })); objs.push(g);
        } else st.forEach((s, i) => objs.push(new fabric.Rect({ left: bx + bw / st.length * i, top: by, width: bw / st.length, height: bh, fill: s.c })));
        st.forEach((s, i) => objs.push(T(s.v, { left: bx + (st.length > 1 ? (spec.continuous ? bw * i / (st.length - 1) : bw / st.length * (i + .5)) : 0), top: by + bh + 6, originX: 'center', fontFamily: f, fontSize: 18, fill: tc })));
        if (unit) objs.push(T(unit, { left: bw, top: top + (title ? 4 : 0) - 30, originX: 'right', fontFamily: f, fontSize: 18, fill: tc, opacity: .8 }));
        h = by + bh + 34;
      } else if (spec.type === 'hydro') {   // river hydrograph: observed + official forecast stage over the NWS flood-category bands
        const H2 = C.hydroBuild(spec, top); objs.push(...H2);
      } else if (spec.type === 'scalebar') {
        const L = spec.px, lab = spec.units === 'mi' ? (spec.km * 0.621371).toFixed(spec.km < 20 ? 1 : 0) + ' mi' : spec.km + ' km';
        objs.push(new fabric.Line([0, 10, L, 10], { stroke: spec.textColor, strokeWidth: 3 })); objs.push(new fabric.Line([0, 4, 0, 16], { stroke: spec.textColor, strokeWidth: 3 })); objs.push(new fabric.Line([L, 4, L, 16], { stroke: spec.textColor, strokeWidth: 3 }));
        objs.push(T(lab, { left: L / 2, top: 20, originX: 'center', fontFamily: spec.font, fontSize: 18, fill: spec.textColor }));
      }
      const g = new fabric.Group(objs, { subTargetCheck: false, objectCaching: false });
      g.chartSpec = spec; g.name = ({ hydro: 'Hydrograph', bar: 'Bar chart', line: 'Line chart', pie: 'Pie chart', table: 'Data table', callout: 'Callout', legend: 'Legend', scalebar: 'Scale bar' })[spec.type]; return g;
    },
    /* NWS flood categories, lowest first: [key, label, color] (NWPS hydrograph colours). */
    HYDRO_CATS: [['action', 'ACTION', '#FFFF00'], ['minor', 'MINOR', '#FF9900'], ['moderate', 'MODERATE', '#FF0000'], ['major', 'MAJOR', '#CC33FF']],
    /* Hydrograph objects for spec {obs: [[ms, v]], fcst: [[ms, v]], cats: {action, minor, moderate, major}, units, tz, now, w, h, font, textColor}.
       Values are drawn exactly as given; empty data draws an empty plot with a note. The y range covers the data plus the next
       flood category above it, so viewers see how close the river is to the next threshold. */
    hydroBuild(spec, top) {
      const objs = [], f = spec.font, tc = spec.textColor || '#E8EDF3', w = spec.w, h = spec.h, units = spec.units || 'ft';
      const obs = (spec.obs || []).filter(p => isFinite(p[1])), fc = (spec.fcst || []).filter(p => isFinite(p[1])), all = obs.concat(fc);
      const cats = C.HYDRO_CATS.map(([k, l, c]) => ({ k, l, c, v: spec.cats && isFinite(spec.cats[k]) && spec.cats[k] !== null ? +spec.cats[k] : null })).filter(x => x.v != null).sort((a, b) => a.v - b.v);
      const padL = 84, padR = 150, padB = 58, legH = 34, py0 = top + legH, ph = h - py0 - padB, pw = w - padL - padR;
      if (!all.length) { objs.push(new fabric.Rect({ left: padL, top: py0, width: pw, height: ph, fill: 'rgba(232,237,243,.04)', stroke: 'rgba(232,237,243,.2)' })); objs.push(T('No stage data available for this gauge', { left: padL + pw / 2, top: py0 + ph / 2 - 14, originX: 'center', fontFamily: f, fontSize: 26, fill: tc, opacity: .8 })); return objs; }
      let lo = Math.min(...all.map(p => p[1])), hi = Math.max(...all.map(p => p[1]));
      const next = cats.find(c => c.v > hi); if (next) hi = next.v; cats.forEach(c => { if (c.v <= hi && c.v >= lo - (hi - lo) * 0.25) lo = Math.min(lo, c.v); });
      const span0 = Math.max(hi - lo, 0.5); lo -= span0 * 0.08; hi += span0 * 0.1;
      const step = nice((hi - lo) / 6); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
      const t0 = Math.min(...all.map(p => p[0])), t1 = Math.max(...all.map(p => p[0])), tspan = Math.max(1, t1 - t0);
      const X = t => padL + (t - t0) / tspan * pw, Y = v => py0 + ph - (v - lo) / (hi - lo) * ph, clampY = v => Math.max(py0, Math.min(py0 + ph, Y(v)));
      objs.push(new fabric.Rect({ left: padL, top: py0, width: pw, height: ph, fill: 'rgba(232,237,243,.03)' }));
      // flood-category bands and threshold lines (labels in the right margin)
      cats.forEach((c, i) => {
        if (c.v > hi) return; const yTop = i + 1 < cats.length ? clampY(cats[i + 1].v) : py0, yB = clampY(c.v);
        if (yB - yTop > 0.5) objs.push(new fabric.Rect({ left: padL, top: yTop, width: pw, height: yB - yTop, fill: c.c, opacity: 0.14 }));
        if (c.v >= lo) { objs.push(new fabric.Line([padL, yB, padL + pw, yB], { stroke: c.c, strokeWidth: 2.5, opacity: 0.95 })); objs.push(T(c.l + ' ' + fmtV(c.v), { left: padL + pw + 10, top: yB - 11, fontFamily: f, fontWeight: 700, fontSize: 18, fill: c.c })); }
      });
      // horizontal grid + stage labels
      for (let v = lo; v <= hi + step / 2; v += step) { const y = Y(v); objs.push(new fabric.Line([padL, y, padL + pw, y], { stroke: 'rgba(232,237,243,.13)', strokeWidth: 1 })); objs.push(T(fmtV(v) + ' ' + units, { left: padL - 10, top: y - 10, originX: 'right', fontFamily: f, fontSize: 17, fill: tc, opacity: .75 })); }
      // day ticks at local midnight (gauge time zone), labelled "MON 12/15"
      const tz = validTz(spec.tz), dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'numeric', day: 'numeric' }), hourOf = t => +new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(t) % 24;
      const days = Math.ceil(tspan / 86400000), every = days > 24 ? 7 : days > 12 ? 3 : days > 7 ? 2 : 1;
      let k = 0;
      for (let t = Math.floor(t0 / 3600000) * 3600000; t <= t1; t += 3600000) {
        if (hourOf(t) !== 0) continue; const x = X(t); if (x < padL - 1) continue;
        objs.push(new fabric.Line([x, py0, x, py0 + ph], { stroke: 'rgba(232,237,243,.10)', strokeWidth: 1 }));
        if (k++ % every === 0) objs.push(T(dayFmt.format(t).toUpperCase().replace(',', ''), { left: x, top: py0 + ph + 10, originX: 'center', fontFamily: f, fontSize: 17, fontWeight: 600, fill: tc, opacity: .85 }));
      }
      const thin = (pts, n) => { if (pts.length <= n) return pts; const s = pts.length / n, out = []; for (let i = 0; i < n; i++) out.push(pts[Math.floor(i * s)]); out.push(pts[pts.length - 1]); return out; };
      const oc = spec.obsColor || '#4C9BFF', fcol = spec.fcstColor || '#E8EDF3';
      const now = spec.now || (obs.length ? obs[obs.length - 1][0] : null);
      if (now && now >= t0 && now <= t1) { const x = X(now); objs.push(new fabric.Line([x, py0, x, py0 + ph], { stroke: tc, strokeWidth: 2, strokeDashArray: [6, 6], opacity: .55 })); objs.push(T('LATEST', { left: x + 6, top: py0 + 6, fontFamily: f, fontWeight: 700, fontSize: 14, fill: tc, opacity: .7, charSpacing: 60 })); }
      const line = (pts, col, dash) => { const p = thin(pts, 500).map(q => ({ x: X(q[0]), y: Y(q[1]) })); if (p.length > 1) objs.push(new fabric.Polyline(p, { fill: null, stroke: col, strokeWidth: 4.5, strokeLineJoin: 'round', strokeLineCap: 'round', strokeDashArray: dash || null, objectCaching: false })); else if (p.length) objs.push(new fabric.Circle({ left: p[0].x - 5, top: p[0].y - 5, radius: 5, fill: col })); };
      if (fc.length) line(obs.length ? [obs[obs.length - 1]].concat(fc) : fc, fcol, [12, 8]);
      line(obs, oc);
      if (obs.length) { const l = obs[obs.length - 1]; objs.push(new fabric.Circle({ left: X(l[0]) - 8, top: Y(l[1]) - 8, radius: 8, fill: oc, stroke: '#0C1119', strokeWidth: 3 })); }
      if (fc.length && spec.crest !== null) {   // forecast crest (spec.crest null = forecast steady or falling: no crest)
        const cr = spec.crest || fc.reduce((a, b) => b[1] > a[1] ? b : a), x = X(cr[0]), y = Y(cr[1]), tf = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric' });
        objs.push(new fabric.Circle({ left: x - 8, top: y - 8, radius: 8, fill: fcol, stroke: '#0C1119', strokeWidth: 3 }));
        const lbl = T('CREST ' + fmtV(cr[1]) + ' ' + units + ' · ' + tf.format(cr[0]).toUpperCase(), { left: x, top: y - 36, originX: x > padL + pw * 0.75 ? 'right' : x < padL + pw * 0.2 ? 'left' : 'center', fontFamily: f, fontWeight: 700, fontSize: 18, fill: '#FFFFFF', backgroundColor: 'rgba(12,17,25,.75)' });
        if (lbl.top < py0) lbl.set('top', y + 14); objs.push(lbl);
      }
      // legend row
      let lx = padL; const leg = (col, dash, txt) => { objs.push(new fabric.Line([lx, top + 12, lx + 40, top + 12], { stroke: col, strokeWidth: 4.5, strokeDashArray: dash || null })); const t = T(txt, { left: lx + 50, top: top + 1, fontFamily: f, fontWeight: 600, fontSize: 18, fill: tc }); objs.push(t); lx += 50 + t.width + 34; };
      if (obs.length) leg(oc, null, 'OBSERVED'); if (fc.length) leg(fcol, [12, 8], 'NWS FORECAST' + (spec.issued ? ' (ISSUED ' + new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(spec.issued).toUpperCase() + ')' : ''));
      if (!fc.length && spec.noForecast) leg('rgba(0,0,0,0)', null, spec.noForecast);
      return objs;
    },
    insert(ed, spec) {
      const g = C.build(spec); g.id = NS.uid('o'); ed.center_(g); return ed.add(g);
    },
    rebuild(ed, old, spec) {
      const g = C.build(spec), cv = ed.canvas, idx = cv.getObjects().indexOf(old);
      g.set({ left: old.left, top: old.top, angle: old.angle, id: old.id }); cv.remove(old); cv.insertAt(g, idx); cv.setActiveObject(g); cv.requestRenderAll(); ed.commit(); return g;
    },
    // scale bar length for a map at a latitude/zoom (Web Mercator): metres per CSS px = 156543.03 * cos(lat) / 2^zoom
    scaleBarFor(zoom, lat, px) { const mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom); const km = mpp * px / 1000; const p = Math.pow(10, Math.floor(Math.log10(km))), n = km / p, step = n >= 5 ? 5 : n >= 2 ? 2 : 1; const nk = step * p; return { km: nk, px: nk * 1000 / mpp }; }
  };
  C.validTz = validTz; C.fmtV = fmtV;
  NS.Charts = C;
})();
