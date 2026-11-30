/* "Show only": keep one area of a map (states, counties or a region) and hide or dim everything outside it.
   Shapes come from the public us-atlas TopoJSON (Census 1:10m, the same file as the county layer). The selected shapes are merged
   along their shared borders (TopoJSON arcs used once are kept and stitched into rings), so the area is one clean outline; the mask
   is one polygon covering the rest of the world with that outline cut out, so there are no seams between neighbours.
   state.focus = { kind: 'state' | 'county' | 'region', ids: [FIPS], region: name, mode: 'hide' | 'dim', color, outline: bool }. */
(function () {
  const URL = 'https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/counties-10m.json';
  const ST = { '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY', '60': 'AS', '66': 'GU', '69': 'MP', '72': 'PR', '78': 'VI' };
  const byAbbr = a => a.split(' ').map(x => Object.keys(ST).find(k => ST[k] === x));
  const REGIONS = {
    'Northeast': byAbbr('CT ME MA NH RI VT NY NJ PA'),
    'Mid-Atlantic': byAbbr('NY NJ PA DE MD DC VA WV'),
    'Southeast': byAbbr('AL FL GA KY MS NC SC TN'),
    'Gulf Coast': byAbbr('TX LA MS AL FL'),
    'Midwest': byAbbr('IL IN IA KS MI MN MO NE ND OH SD WI'),
    'Great Lakes': byAbbr('IL IN MI MN NY OH PA WI'),
    'Northern Plains': byAbbr('ND SD NE MT WY'),
    'Southern Plains': byAbbr('TX OK KS'),
    'Southwest': byAbbr('AZ NM NV UT CO'),
    'West Coast': byAbbr('WA OR CA'),
    'Pacific Northwest': byAbbr('WA OR ID'),
    'Rockies': byAbbr('MT ID WY CO UT'),
    'West': byAbbr('WA OR CA NV ID MT WY UT CO AZ NM'),
    'Lower 48': Object.keys(ST).filter(k => !['02', '15', '60', '66', '69', '72', '78'].includes(k))
  };
  let T = null, P = null;   // decoded topology: arcs (lon/lat), states, counties, nation

  function load() {
    if (T) return Promise.resolve(T);
    if (!P) P = (NS.fetchJSON ? NS.fetchJSON(URL, 45000) : fetch(URL).then(r => r.json())).then(t => {
      const sc = t.transform.scale, tr = t.transform.translate;
      const arcs = t.arcs.map(a => { let x = 0, y = 0; return a.map(p => { x += p[0]; y += p[1]; return [x * sc[0] + tr[0], y * sc[1] + tr[1]]; }); });
      const polys = g => g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
      const feat = (g, name) => { const rings = polys(g).flat().map(idx => ringOf(arcs, idx)); return { id: String(g.id), name, arcs: polys(g), rings, bbox: bboxOf(rings) }; };
      const states = t.objects.states.geometries.filter(g => g.arcs).map(g => feat(g, g.properties.name));
      const sName = Object.fromEntries(states.map(s => [s.id, s.name]));
      const counties = t.objects.counties.geometries.filter(g => g.arcs).map(g => { const id = String(g.id).padStart(5, '0'), f = feat(Object.assign({}, g, { id }), g.properties.name); f.state = id.slice(0, 2); f.label = g.properties.name + ', ' + (ST[f.state] || sName[f.state] || ''); return f; });
      T = { arcs, states, counties, nation: t.objects.nation.geometries[0] };
      return T;
    }).catch(e => { P = null; throw e; });
    return P;
  }
  const arcPts = (arcs, i) => i < 0 ? arcs[~i].slice().reverse() : arcs[i];
  function ringOf(arcs, idx) { const out = []; idx.forEach((i, k) => { const a = arcPts(arcs, i); out.push(...(k ? a.slice(1) : a)); }); return out; }
  function bboxOf(rings) { let w = 180, s = 90, e = -180, n = -90; rings.forEach(r => r.forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; })); return [w, s, e, n]; }
  const area = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a / 2; };

  /* Merge polygons (lists of rings of arc indexes) along shared borders: an arc used by two selected shapes is interior and dropped;
     the rest are stitched end to end into closed rings. */
  function merge(polyList) {
    const use = new Map();
    polyList.forEach(rings => rings.forEach(idx => idx.forEach(i => { const k = i < 0 ? ~i : i; use.set(k, (use.get(k) || 0) + 1); })));
    const frags = [];
    polyList.forEach(rings => rings.forEach(idx => idx.forEach(i => { if (use.get(i < 0 ? ~i : i) === 1) frags.push(arcPts(T.arcs, i)); })));
    const key = p => p[0].toFixed(6) + ',' + p[1].toFixed(6), byStart = new Map();
    frags.forEach((f, n) => { const k = key(f[0]); (byStart.get(k) || byStart.set(k, []).get(k)).push(n); });
    const used = new Uint8Array(frags.length), rings = [];
    for (let n = 0; n < frags.length; n++) {
      if (used[n]) continue; used[n] = 1; let ring = frags[n].slice(), guard = 0;
      while (key(ring[ring.length - 1]) !== key(ring[0]) && guard++ < 100000) {
        const next = (byStart.get(key(ring[ring.length - 1])) || []).find(m => !used[m]); if (next == null) break;
        used[next] = 1; ring.push(...frags[next].slice(1));
      }
      if (ring.length > 3 && Math.abs(area(ring)) > 1e-5) rings.push(ring);   // drop zero-area slivers where shared borders meet (they break polygon filling at tile edges)
    }
    return rings;
  }

  const active = f => !!(f && (f.kind === 'region' ? REGIONS[f.region] : f.kind === 'state' || f.kind === 'county') && (f.kind === 'region' || (f.ids || []).length));
  const selected = f => { if (!T || !active(f)) return []; const ids = new Set(f.kind === 'region' ? REGIONS[f.region] : f.ids); return (f.kind === 'county' ? T.counties : T.states).filter(x => ids.has(x.id)); };

  /* Mask (an image of "outside" around the area + plain rectangles beyond it) + area outline + bbox. Needs load() first. */
  function build(f, opts) {
    const sel = selected(f); if (!sel.length) return null;
    const rings = merge(sel.map(x => x.arcs).flat()), outer = [], inner = [];
    const big = rings.reduce((a, r) => Math.abs(area(r)) > Math.abs(area(a)) ? r : a, rings[0]), sx = Math.sign(area(big));   // the largest ring is an exterior: same winding = exterior, opposite = hole in the area (e.g. an unselected county inside)
    rings.forEach(r => (Math.sign(area(r)) === sx ? outer : inner).push(r));
    const ext = outer;
    const areaFC = { type: 'FeatureCollection', features: rings.map(r => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r } })) };
    const b = bboxOf(ext), box = paint(ext, inner, b);
    // Outside the painted box: four plain rectangles (no holes), edges every 2° so they curve with the projection.
    const rect = (w, s, e, n) => { const r = []; for (let x = w; x < e; x += 2) r.push([x, s]); for (let y = s; y < n; y += 2) r.push([e, y]); for (let x = e; x > w; x -= 2) r.push([x, n]); for (let y = n; y > s; y -= 2) r.push([w, y]); r.push([w, s]); return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [r] } }; };
    const [W, S, E, N] = box.box;
    const o = 0.05;   // the rectangles tuck a little under the image box (where the image is mask too), so no hairline shows between them
    const mask = { type: 'FeatureCollection', features: [rect(-180, N - o, 180, 85), rect(-180, -85, 180, S + o), rect(-180, S, W + o, N), rect(E - o, S, 180, N)] };
    return { mask, images: pieces(box, opts && opts.split), area: areaFC, bbox: [[b[0], b[1]], [b[2], b[3]]], names: sel.map(x => x.label || x.name) };
  }
  /* Paint "outside the area" into an image (red = mask, black = area) over the area's box plus a margin, in Web Mercator rows so it
     sits correctly in every projection (one huge vector polygon with a hole is drawn wrong in Albers). Up to 2560 px a side. */
  function paint(ext, inner, b) {
    const my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI;
    const dx = Math.min(6, Math.max(2, (b[2] - b[0]) * 0.4)), dy = Math.min(4, Math.max(2, (b[3] - b[1]) * 0.4));   // a margin, capped so big regions stay a few pieces
    const w = Math.max(-180, b[0] - dx), e = Math.min(180, b[2] + dx), s = Math.max(-84, b[1] - dy), n = Math.min(84, b[3] + dy), Y0 = my(n), Y1 = my(s);
    const ar = (e - w) / (Y0 - Y1); let Wp = 2560, Hp = Math.round(Wp / ar); if (Hp > 2560) { Hp = 2560; Wp = Math.max(1, Math.round(Hp * ar)); }
    const cv = document.createElement('canvas'); cv.width = Wp; cv.height = Hp; const x = cv.getContext('2d');
    const px = ([lon, lat]) => [(lon - w) / (e - w) * Wp, (Y0 - my(lat)) / (Y0 - Y1) * Hp];
    const path = r => { r.forEach((p, k) => { const [X, Y] = px(p); k ? x.lineTo(X, Y) : x.moveTo(X, Y); }); x.closePath(); };
    x.fillStyle = '#000'; x.fillRect(0, 0, Wp, Hp);
    x.fillStyle = '#F00'; x.beginPath(); x.rect(0, 0, Wp, Hp); ext.forEach(path); x.fill('evenodd');   // everything but the area
    if (inner.length) { x.beginPath(); inner.forEach(path); x.fill(); }   // holes in the area (an unselected county inside) are outside too
    return { cv, Y0, Y1, coordinates: [[w, n], [e, n], [e, s], [w, s]], box: [w, s, e, n] };
  }
  /* The painted image as one piece (Mercator: exact) or ~8°×4° pieces (Albers / globe stretch an image linearly between its corners). */
  function pieces(box, split) {
    const [w, s, e, n] = box.box, cv = box.cv, Wp = cv.width, Hp = cv.height, nx = split ? Math.max(1, Math.round((e - w) / 8)) : 1, ny = split ? Math.max(1, Math.round((n - s) / 4)) : 1;
    if (nx * ny === 1) return [{ url: cv.toDataURL('image/png'), coordinates: box.coordinates }];
    const lat = y => Math.atan(Math.exp((box.Y0 + (box.Y1 - box.Y0) * y / Hp) * Math.PI / 180)) * 360 / Math.PI - 90, lon = x => w + (e - w) * x / Wp, out = [], pc = document.createElement('canvas'), px = pc.getContext('2d');
    for (let a = 0; a < ny; a++) for (let b = 0; b < nx; b++) {
      const x0 = Math.max(0, Math.round(Wp * b / nx) - 1), x1 = Math.min(Wp, Math.round(Wp * (b + 1) / nx) + 1), y0 = Math.max(0, Math.round(Hp * a / ny) - 1), y1 = Math.min(Hp, Math.round(Hp * (a + 1) / ny) + 1);   // 1 px overlap: no seams
      pc.width = x1 - x0; pc.height = y1 - y0; px.drawImage(cv, x0, y0, pc.width, pc.height, 0, 0, pc.width, pc.height);
      out.push({ url: pc.toDataURL('image/png'), coordinates: [[lon(x0), lat(y0)], [lon(x1), lat(y0)], [lon(x1), lat(y1)], [lon(x0), lat(y1)]] });
    }
    return out;
  }
  function inRing(x, y, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
  /* The state or county under a point (even-odd over all rings, so holes count). */
  function pick(lon, lat, kind) {
    if (!T) return null; const list = kind === 'county' ? T.counties : T.states;
    const f = list.find(x => lon >= x.bbox[0] && lon <= x.bbox[2] && lat >= x.bbox[1] && lat <= x.bbox[3] && x.rings.reduce((c, r) => inRing(lon, lat, r) ? !c : c, false));
    return f ? f.id : null;
  }
  const items = kind => !T ? [] : kind === 'county' ? T.counties.map(c => ({ id: c.id, name: c.label })) : T.states.filter(s => ST[s.id]).map(s => ({ id: s.id, name: s.name }));
  const nameOf = (kind, id) => { if (!T) return id; const x = (kind === 'county' ? T.counties : T.states).find(y => y.id === id); return x ? (x.label || x.name) : id; };

  /* Just the area's box (for Zoom to area): no merging or painting. */
  function bbox(f) { const sel = selected(f); if (!sel.length) return null; const b = sel.reduce((a, x) => [Math.min(a[0], x.bbox[0]), Math.min(a[1], x.bbox[1]), Math.max(a[2], x.bbox[2]), Math.max(a[3], x.bbox[3])], [180, 90, -180, -90]); return [[b[0], b[1]], [b[2], b[3]]]; }
  NS.Focus = { load, ready: () => !!T, active, build, bbox, pick, items, nameOf, REGIONS };
})();
