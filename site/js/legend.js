/* SPC, WPC and CPC outlook legend (convective, excessive rainfall, QPF, snowfall, week-ahead hazards), drawn on the map frame (preview and every export size).
   Entries come from the polygons actually fetched for the enabled SPC/WPC layers: their own labels and colors, nothing invented.
   Only the plain-language descriptions are static text. */
(function () {
  const CATEGORY = {   // dn -> [title, short description]; numbers are SPC's 1-5 scale
    2: ['THUNDER', 'storms possible'], 3: ['1/5 MARGINAL', 'isolated severe storms'], 4: ['2/5 SLIGHT', 'scattered severe storms'],
    5: ['3/5 ENHANCED', 'numerous severe storms'], 6: ['4/5 MODERATE', 'widespread severe storms'], 8: ['5/5 HIGH', 'widespread, intense severe storms']
  };
  const SNOW = { 1: ['SLIGHT SNOW', '10-39% chance of 4+ in'], 2: ['MODERATE SNOW', '40-69% chance of 4+ in'], 3: ['HIGH SNOW', '70-100% chance of 4+ in'] };
  const ERO = { 1: ['1/4 MARGINAL', '5%+ chance of flash flooding rain'], 2: ['2/4 SLIGHT', '15%+ chance of flash flooding rain'],
    3: ['3/4 MODERATE', '40%+ chance of flash flooding rain'], 4: ['4/4 HIGH', '70%+ chance of flash flooding rain'] };
  const outlookLayers = state => NS.Providers.filter(p => (p.legend || p.id === 'nws-custom' || /^(spc|rain-fcst|snow-fcst|ero|hazards-outlook)/.test(p.id)) && state.layers[p.id] && state.layers[p.id].on);
  // NWS alert types: lowest first (statement, advisory, watch, warning), like a broadcast alert legend.
  const alertRank = ev => /Emergency$/.test(ev) ? 5 : /Warning$/.test(ev) ? 4 : /Watch$/.test(ev) ? 3 : /Advisory$/.test(ev) ? 2 : /Statement$|Outlook$/.test(ev) ? 1 : 0;

  /* -> [{title, sub, fill, stroke, order}] for the SPC layers that are on and have data (deduplicated, lowest risk first). */
  NS.legendEntries = function (state) {
    const out = new Map();
    outlookLayers(state).forEach(p => {
      const snap = state.layerData[p.id], vis = snap && snap.data && NS.visibleData ? NS.visibleData(state, p) : snap && snap.data, feats = vis && vis.features || [];
      if (p.id === 'nws-custom' || p.legend) {   // features carry their own legend text (providers.js) or an NWS event name
        const gi = 7 + NS.Providers.indexOf(p);
        feats.forEach(f => {
          const q = f.properties || {}, alert = p.id === 'nws-custom', title = alert ? String(q.event || '').toUpperCase() : q.lgTitle, fill = q.fill || q.color;
          if (!title || !fill) return;
          const key = (alert ? 'nws' : gi) + '|' + title + '|' + fill;
          if (!out.has(key)) out.set(key, { title, sub: alert ? '' : (q.lgSub || ''), fill, stroke: q.stroke || fill, dot: !!(p.style && p.style.kind === 'point'), line: !!state.layers[p.id].outline, order: (alert ? 99000 : gi * 1000) + (alert ? alertRank(q.event) * 10 : +q.lgOrder || 0) });
        });
        return;
      }
      const kind = p.id === 'hazards-outlook' ? 6 : /^ero/.test(p.id) ? 5 : /^rain/.test(p.id) ? 3 : /^snow/.test(p.id) ? 4 : /overview$/.test(p.id) ? 0 : /-int$/.test(p.id) ? 2 : 1;
      feats.forEach(f => {
        const q = f.properties || {};
        let title, sub, fill = q.fill, stroke = q.stroke, ord = q.dn;
        if (kind === 3) { if (state.layers[p.id].smooth || q.qpf == null || !q.color) return; title = (+q.qpf < 0.1 ? '0.01' : (+q.qpf).toString()) + '" +'; sub = 'inches of rain forecast'; fill = q.color; stroke = q.color; ord = +q.qpf; }
        else if (kind === 4) { const c = SNOW[Math.round(q.dn)]; if (!c || !q.color) return; title = c[0]; sub = c[1]; fill = q.color; stroke = q.color; ord = Math.round(q.dn); }
        else if (kind === 6) { if (!q.legend || !fill) return; title = q.legend; sub = (q.src === 'snow' ? q.detail : q.hazard).toLowerCase() + ' · ' + q.srcName; ord = 10 - q.level; }
        else if (kind === 5) { const c = ERO[q.dn]; if (!c || !fill) return; title = c[0]; sub = c[1]; }
        else if (!fill || q.dn == null) return;
        else if (kind === 0) { const c = CATEGORY[q.dn]; if (!c) return; title = c[0]; sub = c[1]; }
        else if (kind === 1) { title = String(q.label2 || '').replace(/\s*Risk$/i, '').replace(/^(\d+%)\s+(.*)$/, '$1 $2').toUpperCase(); sub = 'chance within 25 miles of a point'; }
        // Intensity (hatched): tornado CIG1 = SPC's hatched EF2+ area; other groups keep SPC's own label rather than invented wording.
        else { const torn = /tornado/i.test(q.label2 || '') || /tornado/.test(p.id); title = torn && q.label === 'CIG1' ? 'EF2+ POSSIBLE' : String(q.label2 || 'Significant severe').replace(/\s*Risk$/i, '').toUpperCase(); sub = torn ? 'significant tornadoes possible' : 'significant severe possible'; }
        if (!title) return;
        const key = kind + '|' + title + '|' + fill;
        if (!out.has(key)) out.set(key, { title, sub, fill, stroke: stroke || fill, line: !!state.layers[p.id].outline && !q.hatch, hatch: q.hatch || null, order: kind * 1000 + ord });
      });
    });
    return [...out.values()].sort((a, b) => a.order - b.order);
  };

  /* Draws the legend box inside the rect (x, y, w, h) of ctx. pos: 'br' | 'bl' | 'tr' | 'tl'. */
  /* Color bars for the model layers that are on and have data: {title, sub (run · hour · valid), scaleId}. */
  NS.colorbars = function (state) {
    const on = p => state.layers[p.id] && state.layers[p.id].on && state.layerData[p.id] && state.layerData[p.id].data;
    return NS.Providers.filter(p => p.mode === 'image' && p.colorbar && on(p)).map(p => Object.assign(p.colorbar(), { sub: p.describe(state.layerData[p.id].data).toUpperCase() }))
      .concat(NS.Providers.filter(p => p.stepbar && on(p)).map(p => p.stepbar(state.layerData[p.id].data, state.layers[p.id])).filter(Boolean));
  };
  /* Legend / color bar size for a map of w×h: by area, so 4:5, square and 9:16 social maps get readable boxes that don't swamp the map. */
  const unit = (w, h) => Math.max(0.35, Math.sqrt(w * h) / 1440);
  /* Draws one color bar box (bottom or top corner, `lift` px above earlier boxes); returns the height it used. */
  NS.drawColorbar = function (ctx, cb, x, y, w, h, pos, lift, accent) {
    const k = unit(w, h), pad = 18 * k, bw = Math.min(470 * k, w - 60 * k), barH = 18 * k, margin = 30 * k, S = cb.scale, L = cb.steps ? null : NS.Models.lut(cb.scaleId);
    const bh = pad * 2 + 24 * k + 10 * k + barH + 26 * k + (cb.sub ? 24 * k : 0);
    const bx = /l$/.test(pos) ? x + margin : x + w - margin - bw, by = /^t/.test(pos) ? y + margin + lift : y + h - margin - bh - 26 * k - lift;
    ctx.save();
    ctx.fillStyle = 'rgba(12,17,25,.88)'; ctx.fillRect(bx, by, bw, bh); ctx.fillStyle = accent || '#F2453D'; ctx.fillRect(bx, by, bw, 5 * k);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = '#FFFFFF'; ctx.font = '800 ' + 22 * k + 'px "Barlow Condensed", Oswald, sans-serif';
    ctx.fillText(cb.title, bx + pad, by + pad + 20 * k);
    if (cb.steps) {   // stepped bar (e.g. WPC QPF): equal boxes, values at the boundaries
      const x0 = bx + pad, x1 = bx + bw - pad, yb = by + pad + 34 * k, n = cb.steps.length, sw = (x1 - x0) / n;
      cb.steps.forEach(([v, col], i) => { ctx.fillStyle = col; ctx.fillRect(x0 + i * sw, yb, sw + 0.5, barH); });
      ctx.fillStyle = '#C9D2DE'; ctx.font = '600 ' + 13 * k + 'px Barlow, sans-serif'; ctx.textAlign = 'center';
      cb.steps.forEach(([v], i) => { if (n > 12 && i % 2) return; const tx = x0 + i * sw; ctx.fillRect(tx - 0.5 * k, yb + barH, 1 * k, 4 * k); ctx.fillText(String(v), Math.min(x1 - 8 * k, Math.max(x0 + 8 * k, tx)), yb + barH + 18 * k); });
    } else {
    const x0 = bx + pad, x1 = bx + bw - pad, yb = by + pad + 34 * k, lo = S.stops[0][0], hi = S.stops[S.stops.length - 1][0];
      const tf = v => S.log ? Math.log(Math.max(v, 1e-3)) : v, xf = v => x0 + (x1 - x0) * (tf(v) - tf(lo)) / (tf(hi) - tf(lo));
      for (let px = 0; px < x1 - x0; px++) {
        const f = px / (x1 - x0), v = S.log ? Math.exp(tf(lo) + (tf(hi) - tf(lo)) * f) : lo + (hi - lo) * f, o = L.pos(v) * 4;
        ctx.fillStyle = 'rgb(' + L.t[o] + ',' + L.t[o + 1] + ',' + L.t[o + 2] + ')'; ctx.fillRect(x0 + px, yb, 1.5, barH);
      }
      ctx.fillStyle = '#C9D2DE'; ctx.font = '600 ' + 15 * k + 'px Barlow, sans-serif'; ctx.textAlign = 'center';
      (S.ticks || []).forEach(t => { if (t < lo || t > hi) return; const tx = xf(t); ctx.fillRect(tx - 0.5 * k, yb + barH, 1 * k, 4 * k); ctx.fillText(String(t), Math.min(x1 - 8 * k, Math.max(x0 + 8 * k, tx)), yb + barH + 20 * k); });
    }
    if (cb.sub) { ctx.textAlign = 'left'; ctx.fillStyle = '#9AA7B8'; ctx.font = '600 ' + 15 * k + 'px Barlow, sans-serif'; ctx.fillText(cb.sub, bx + pad, by + bh - pad + 2 * k); }
    ctx.restore();
    return bh + 12 * k;
  };

  NS.drawLegend = function (ctx, entries, x, y, w, h, pos, lift, accent) {
    lift = lift || 0;
    if (!entries.length) return;
    const compact = entries.length > 8 || entries.every(e => !e.sub), k = unit(w, h), pad = 22 * k, sw = (compact ? 26 : 40) * k, gap = 16 * k, rowH = (compact ? 36 : 58) * k, margin = 30 * k;
    const tf = '800 ' + 28 * k + 'px "Barlow Condensed", Oswald, sans-serif', sf = '600 ' + 19 * k + 'px Barlow, sans-serif';
    ctx.save();
    let tw = 0; entries.forEach(e => { ctx.font = tf; const a = ctx.measureText(e.title).width; ctx.font = sf; tw = Math.max(tw, a, compact ? 0 : ctx.measureText(e.sub).width); });
    const bw = pad * 2 + sw + gap + tw, bh = pad * 2 + rowH * entries.length - (rowH - sw);
    const bx = /l$/.test(pos) ? x + margin : x + w - margin - bw, by = /^t/.test(pos) ? y + margin + lift : y + h - margin - bh - 26 * k - lift;
    ctx.fillStyle = 'rgba(12,17,25,.86)'; ctx.fillRect(bx, by, bw, bh);
    if (accent) { ctx.fillStyle = accent; ctx.fillRect(bx, by, bw, 5 * k); } else { ctx.strokeStyle = '#3A4558'; ctx.lineWidth = Math.max(1, 2 * k); ctx.strokeRect(bx, by, bw, bh); }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    entries.forEach((e, i) => {
      const ry = by + pad + i * rowH;
      if (e.line) {   // outline-only layer: a thick line swatch over a dark edge, like the map
        const ly = ry + sw / 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#0C1119'; ctx.lineWidth = 11 * k; ctx.beginPath(); ctx.moveTo(bx + pad + 4 * k, ly); ctx.lineTo(bx + pad + sw - 4 * k, ly); ctx.stroke();
        ctx.strokeStyle = e.stroke || e.fill; ctx.lineWidth = 7 * k; ctx.stroke(); ctx.lineCap = 'butt';
      } else if (e.dot) {   // point layer (river gauges): a round dot with a dark edge, like the map
        const r = sw * 0.36; ctx.beginPath(); ctx.arc(bx + pad + sw / 2, ry + sw / 2, r, 0, Math.PI * 2); ctx.fillStyle = e.fill; ctx.fill(); ctx.strokeStyle = '#0C1119'; ctx.lineWidth = Math.max(1, 3 * k); ctx.stroke();
      } else if (e.hatch) {   // SPC intensity: the same hatch as the map, white lines on the legend's dark box, thin white frame
        const x0 = bx + pad, n = e.hatch === 'spc-hatch-2' ? ['/'] : e.hatch === 'spc-hatch-3' ? ['\\', '/'] : ['\\'], st = sw / 3;
        ctx.save(); ctx.beginPath(); ctx.rect(x0, ry, sw, sw); ctx.clip(); ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = Math.max(1, 2.5 * k);
        n.forEach(d => { for (let o = -sw; o <= sw * 2; o += st) { ctx.beginPath(); if (d === '/') { ctx.moveTo(x0 + o - sw, ry + sw); ctx.lineTo(x0 + o, ry); } else { ctx.moveTo(x0 + o - sw, ry); ctx.lineTo(x0 + o, ry + sw); } ctx.stroke(); } });
        ctx.restore(); ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = Math.max(1, 2 * k); ctx.strokeRect(x0 + ctx.lineWidth / 2, ry + ctx.lineWidth / 2, sw - ctx.lineWidth, sw - ctx.lineWidth);
      } else {
        ctx.fillStyle = e.fill; ctx.fillRect(bx + pad, ry, sw, sw);
        ctx.strokeStyle = e.stroke; ctx.lineWidth = Math.max(1, 3 * k); ctx.strokeRect(bx + pad + ctx.lineWidth / 2, ry + ctx.lineWidth / 2, sw - ctx.lineWidth, sw - ctx.lineWidth);
      }
      ctx.fillStyle = '#FFFFFF'; ctx.font = tf; ctx.fillText(e.title, bx + pad + sw + gap, ry + (compact ? 21 : 20) * k);
      if (!compact) { ctx.fillStyle = '#9AA7B8'; ctx.font = sf; ctx.fillText(e.sub, bx + pad + sw + gap, ry + 39 * k); }
    });
    ctx.restore();
  };
})();
