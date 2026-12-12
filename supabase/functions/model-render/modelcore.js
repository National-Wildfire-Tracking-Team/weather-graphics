// GENERATED from site/js/modelcore.js by tests/sync-model-render.sh: do not edit here.
const module = { exports: {} };
/* Model definitions and the model-field drawing shared by the browser (js/models.js) and the Supabase Edge Function
   (supabase/functions/model-render, which gets a generated copy: tests/sync-model-render.sh). Pure JS, no DOM:
   MODELS (NOAA buckets, file names, hours), SCALES (color scales), FIELDS (GRIB inventory match, units), lut(),
   smoothed() (display smoothing) and renderRow() (one row of Web-Mercator image patches as RGBA pixels), so the
   server's tiles are pixel for pixel what the browser draws. */
(function (root) {
  const HOUR = 3600000;
  const pad = (n, k) => String(n).padStart(k, '0');
  const ymd = t => { const d = new Date(t); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1, 2) + pad(d.getUTCDate(), 2); };
  const hh = t => pad(new Date(t).getUTCHours(), 2);

  const MODELS = {
    hrrr: {
      id: 'hrrr', name: 'HRRR', long: 'High-Resolution Rapid Refresh (3 km, CONUS)', bucket: 'https://noaa-hrrr-bdp-pds.s3.amazonaws.com',
      file: (run, f) => '/hrrr.' + ymd(run) + '/conus/hrrr.t' + hh(run) + 'z.wrfsfcf' + pad(f, 2) + '.grib2',
      cycle: 1, lag: 50 * 60000, back: 12, hours: run => { const n = new Date(run).getUTCHours() % 6 === 0 ? 48 : 18; return Array.from({ length: n + 1 }, (_, i) => i); },
      bbox: [-134.2, 21.1, -60.8, 53.0], px: [3200, 1700], attribution: 'NOAA HRRR via AWS Open Data',
      updateFreq: 'New run every hour (about 50 min after the hour)', staleAfter: 3 * HOUR
    },
    /* RRFS (operational since late 2026; replaced the NAM): NOAA's FV3-based successor to the HRRR. On AWS (noaa-rrfs-ops-pds) the
       3 km CONUS 2-D field files (2dfld, the same 3 km Lambert grid as the HRRR, same GRIB2 names) come every 3 hours: 00/06/12/18Z
       to F84, 03/09/15/21Z to F18. F00 is out about 75 min after the cycle, F84 about 3 h after. */
    rrfs: {
      id: 'rrfs', name: 'RRFS', long: 'Rapid Refresh Forecast System (3 km, CONUS)', bucket: 'https://noaa-rrfs-ops-pds.s3.amazonaws.com',
      file: (run, f) => '/rrfs.' + ymd(run) + '/' + hh(run) + '/rrfs.t' + hh(run) + 'z.2dfld.3km.f' + pad(f, 3) + '.conus.grib2',
      cycle: 3, lag: 75 * 60000, back: 8, hours: run => { const n = new Date(run).getUTCHours() % 6 === 0 ? 84 : 18; return Array.from({ length: n + 1 }, (_, i) => i); },
      bbox: [-134.2, 21.1, -60.8, 53.0], px: [3200, 1700], attribution: 'NOAA RRFS via AWS Open Data',
      updateFreq: 'New run every 3 hours (00/06/12/18Z to 84 h, 03/09/15/21Z to 18 h; about 1.25-3 h after the cycle)', staleAfter: 6 * HOUR
    },
    gfs: {
      id: 'gfs', name: 'GFS', long: 'Global Forecast System (0.25°)', bucket: 'https://noaa-gfs-bdp-pds.s3.amazonaws.com',
      file: (run, f) => '/gfs.' + ymd(run) + '/' + hh(run) + '/atmos/gfs.t' + hh(run) + 'z.pgrb2.0p25.f' + pad(f, 3),
      cycle: 6, lag: 3.5 * HOUR, back: 6, hours: () => { const a = []; for (let f = 0; f <= 384; f += f < 120 ? 1 : 3) a.push(f); return a; },
      bbox: [-170, 10, -50, 72], px: [1800, 1500], attribution: 'NOAA GFS via AWS Open Data',
      updateFreq: 'New run every 6 hours (about 3.5-5 h after 00/06/12/18Z)', staleAfter: 12 * HOUR
    }
  };

  /* Color scales: [value, color] stops (interpolated unless step), values below `min` transparent (fading over `fade`). */
  const SCALES = {
    gust: { stops: [[20, '#BFEDEB'], [25, '#7FD8D2'], [30, '#3FBFB4'], [35, '#4CB86A'], [40, '#A6CF3A'], [45, '#F2D03D'], [50, '#F5A13A'], [55, '#EC6A35'], [60, '#E0353A'], [70, '#C2185B'], [80, '#8E24AA']], min: 20, fade: 4, ticks: [20, 30, 40, 50, 60, 70, 80] },
    temp: { stops: [[-20, '#F0C8F0'], [-10, '#C58FE0'], [0, '#8C5AD0'], [10, '#4B3FBF'], [20, '#2F6FD8'], [32, '#5FC0EC'], [40, '#3FBF9F'], [50, '#62CC4A'], [60, '#D2E64A'], [70, '#F7C63D'], [80, '#F2703A'], [90, '#D6283F'], [100, '#A8179F'], [110, '#F0B0E8']], ticks: [0, 20, 32, 50, 70, 90, 110] },
    refc: { step: true, fade: 5, stops: [[5, '#04E9E7'], [10, '#019FF4'], [15, '#0300F4'], [20, '#02FD02'], [25, '#01C501'], [30, '#008E00'], [35, '#FDF802'], [40, '#E5BC00'], [45, '#FD9500'], [50, '#FD0000'], [55, '#D40000'], [60, '#BC0000'], [65, '#F800FD'], [70, '#9854C6']], min: 10, ticks: [10, 20, 30, 40, 50, 60, 70] },
    qpf: { stops: [[0.01, '#9ADBF2'], [0.1, '#4FC3E8'], [0.25, '#3FBF7F'], [0.5, '#6FD04A'], [0.75, '#B5E04A'], [1, '#F2E84A'], [1.5, '#F59A3A'], [2, '#E8453D'], [3, '#C2185B'], [4, '#A8179F'], [6, '#6A3FD0']], min: 0.01, ticks: [0.1, 0.5, 1, 2, 3, 4, 6], log: true },
    // updraft helicity (m²/s²): ~25 = weak rotating updraft, 75+ = model supercell, 150+ = strong, long-lived rotation
    uh: { step: true, fade: 8, stops: [[25, '#7FD8D2'], [50, '#3FBF7F'], [75, '#F2E84A'], [100, '#F59A3A'], [150, '#E8453D'], [200, '#C2185B'], [300, '#A8179F'], [400, '#E8B0F0']], min: 25, ticks: [25, 50, 75, 100, 150, 200, 300, 400] },
    snow: { stops: [[0.1, '#C6DBEF'], [1, '#9ECAE1'], [2, '#6BAED6'], [4, '#3182BD'], [6, '#08519C'], [8, '#7B4FB3'], [12, '#B04CE0'], [18, '#E04CA8'], [24, '#F2453D'], [36, '#F7C63D']], min: 0.1, ticks: [1, 2, 4, 8, 12, 18, 24, 36], log: true }
  };
  /* Fields: idx = regex on the .idx inventory line; conv = GRIB units -> display units. */
  const FIELDS = {
    gust: { name: 'Wind gusts', title: 'WIND GUSTS (MPH)', units: 'mph', idx: /:GUST:surface:/, conv: v => v * 2.23694, scale: 'gust', models: ['hrrr', 'rrfs', 'gfs'] },
    temp: { name: 'Temperature (2 m)', title: 'TEMPERATURE (°F)', units: '°F', idx: /:TMP:2 m above ground:/, conv: v => (v - 273.15) * 9 / 5 + 32, scale: 'temp', models: ['hrrr', 'rrfs', 'gfs'] },
    refc: { name: 'Simulated radar (composite reflectivity)', title: 'SIMULATED RADAR (DBZ)', units: 'dBZ', idx: /:REFC:entire atmosphere( \(considered as a single layer\))?:/, conv: v => v, scale: 'refc', models: ['hrrr', 'rrfs', 'gfs'] },
    qpf: { name: 'Total precipitation (since run start)', title: 'TOTAL PRECIPITATION (IN)', units: 'in', idx: /:APCP:surface:0-\d+ (hour|day) acc/, conv: v => v / 25.4, scale: 'qpf', models: ['hrrr', 'rrfs', 'gfs'], noF0: true },
    /* Rotation tracks: HRRR's hourly-maximum 2-5 km updraft helicity (MXUPHL), and at forecast hour N the highest value of
       every hour from F01 to N ("track": swaths of the model's rotating storms, like the UH tracks on model sites). */
    rot: { name: 'Rotation tracks (since run start)', title: 'ROTATION TRACKS · 2–5 KM UPDRAFT HELICITY (M²/S²)', units: 'm²/s²', idx: /:MXUPHL:5000-2000 m above ground:\d+-\d+ hour max/, conv: v => v, scale: 'uh', models: ['hrrr', 'rrfs'], noF0: true, track: true },
    /* Total snowfall: HRRR's and RRFS's own snowfall (ASNOW, m). GFS has no snowfall field, so it is derived (derive.gfs, drawn in
       the browser by js/models.js, like Sentinel's GFS snowfall frames): precipitation that fell while GFS's snow flag was set, at
       10:1 — for each 6-hour precipitation bucket, APCP (mm of water) x the CSNOW average (fraction of the bucket with snow) x 10. */
    snow: { name: 'Total snowfall (since run start)', title: 'TOTAL SNOWFALL (IN)', units: 'in', idx: /:ASNOW:surface:0-\d+ (hour|day) acc/, conv: v => v * 39.3701, scale: 'snow', models: ['hrrr', 'rrfs', 'gfs'], noF0: true,
      derive: { gfs: 'snow10' }, note: { gfs: '10:1 ratio' } }
  };

  const hex2 = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  function lut(scaleId) {   // 1024-entry lookup table across the scale range
    const S = SCALES[scaleId], lo = S.stops[0][0], hi = S.stops[S.stops.length - 1][0], N = 1024, t = new Uint8ClampedArray(N * 4), st = S.stops.map(([v, c]) => [v, hex2(c)]);
    const tf = v => S.log ? Math.log(Math.max(v, 1e-3)) : v, a = tf(lo), b = tf(hi);
    for (let k = 0; k < N; k++) {
      const v = S.log ? Math.exp(a + (b - a) * k / (N - 1)) : a + (b - a) * k / (N - 1);
      let i = 0; while (i < st.length - 2 && v >= st[i + 1][0]) i++;
      const [v0, c0] = st[i], [v1, c1] = st[i + 1], f = S.step ? (v >= v1 ? 1 : 0) : Math.max(0, Math.min(1, (tf(v) - tf(v0)) / (tf(v1) - tf(v0))));
      for (let ch = 0; ch < 3; ch++) t[k * 4 + ch] = c0[ch] + (c1[ch] - c0[ch]) * f; t[k * 4 + 3] = 255;
    }
    return { t, N, pos: v => { const x = S.log ? (Math.log(Math.max(v, 1e-3)) - a) / (b - a) : (v - a) / (b - a); return Math.max(0, Math.min(N - 1, Math.round(x * (N - 1)))); } };
  }

  /* Display smoothing: a light [1 2 1] blur of the grid before coloring (NaN-aware), so the image has no single-cell speckle.
     HRRR and RRFS (3 km) get one pass; GFS (0.25°, already smooth) only for simulated radar. Value labels and city values
     always read the unsmoothed grid (NS.Models.value). */
  function smoothed(fld) {
    const passes = FIELDS[fld.meta.field] && FIELDS[fld.meta.field].track ? 0 : fld.meta.model !== 'gfs' ? 1 : fld.meta.field === 'refc' ? 1 : 0;   // tracks are 1-3 cells wide: no blur (it would lower the peaks)
    if (!passes) return fld; if (fld._smooth) return fld._smooth;
    const { ni, nj } = fld.grid, wrap = fld.grid.type === 'latlon' && Math.abs(ni * Math.abs(fld.grid.di || 0) - 360) < 1;
    let a = Float32Array.from(fld.values), t = new Float32Array(a.length);
    const pass = (src, dst, horiz) => {   // [1 2 1] along one axis; NaN cells stay NaN and are skipped as neighbours
      for (let j = 0; j < nj; j++) {
        const row = j * ni;
        for (let i = 0; i < ni; i++) {
          const o = row + i, c = src[o]; if (c !== c) { dst[o] = NaN; continue; }
          let sum = 2 * c, w = 2, p, q;
          if (horiz) { p = i > 0 ? o - 1 : wrap ? row + ni - 1 : -1; q = i < ni - 1 ? o + 1 : wrap ? row : -1; }
          else { p = j > 0 ? o - ni : -1; q = j < nj - 1 ? o + ni : -1; }
          if (p >= 0) { const v = src[p]; if (v === v) { sum += v; w++; } }
          if (q >= 0) { const v = src[q]; if (v === v) { sum += v; w++; } }
          dst[o] = sum / w;
        }
      }
    };
    for (let k = 0; k < passes; k++) { pass(a, t, true); pass(t, a, false); }
    fld._smooth = Object.assign({}, fld, { values: a, _loc: fld._loc }); return fld._smooth;
  }

  /* Layout of a model's display image: W x H pixels over its box, rows equally spaced in Mercator y (so Mapbox's image
     source places each patch exactly), cut into nx x ny patches (~8° x 4°: in Albers or globe one big image would bend away
     from the true parallels; small patches follow them). */
  function layout(mid) {
    const M = MODELS[mid], [w, s, e, n] = M.bbox, [W, H] = M.px, my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)), y0 = my(n), y1 = my(s);
    return { w, s, e, n, W, H, y0, y1, nx: Math.max(1, Math.round((e - w) / 8)), ny: Math.max(1, Math.round((n - s) / 4)),
      iy: y => 2 * Math.atan(Math.exp(y0 + (y1 - y0) * y / H)) * 180 / Math.PI - 90, ix: x => w + (e - w) * x / W };
  }
  /* Row a of patches: [{b, x0, y0, w, h, rgba, coordinates}] (patches with nothing drawn are left out). Each patch overlaps
     its neighbours by 1 px (no seam lines under linear resampling); the model-domain edge is feathered over FE px. */
  function renderRow(fld0, a, G) {
    const fld = smoothed(fld0), F = FIELDS[fld.meta.field], S = SCALES[F.scale], L = lut(F.scale), Y = layout(fld.meta.model), { W, H, nx, ny } = Y;
    const loc = fld._loc || (fld._loc = fld0._loc || (fld0._loc = G.locator(fld.grid))), FE = 6;
    const py0 = Math.max(0, Math.round(H * a / ny) - 1), py1 = Math.min(H, Math.round(H * (a + 1) / ny) + 1);
    const b0 = Math.max(0, py0 - FE), b1 = Math.min(H, py1 + FE), BH = b1 - b0, px = new Uint8ClampedArray(W * BH * 4), outside = new Uint8Array(W * BH);
    for (let y = b0; y < b1; y++) {
      const lat = (2 * Math.atan(Math.exp(Y.y0 + (Y.y1 - Y.y0) * (y + 0.5) / H)) - Math.PI / 2) * 180 / Math.PI, r = y - b0;
      for (let x = 0; x < W; x++) {
        const lon = Y.w + (Y.e - Y.w) * (x + 0.5) / W, raw = G.sample(fld, lon, lat, loc), o = (r * W + x) * 4;
        if (raw !== raw) { outside[r * W + x] = 1; continue; }
        const v = F.conv(raw);
        if (S.min != null && v < S.min) { const fa = S.fade ? Math.max(0, 1 - (S.min - v) / S.fade) : 0; if (!fa) continue; const k = L.pos(S.min) * 4; px[o] = L.t[k]; px[o + 1] = L.t[k + 1]; px[o + 2] = L.t[k + 2]; px[o + 3] = 255 * fa; continue; }
        const k = L.pos(v) * 4; px[o] = L.t[k]; px[o + 1] = L.t[k + 1]; px[o + 2] = L.t[k + 2]; px[o + 3] = 255;
      }
    }
    // feather: two-pass chamfer distance to the nearest outside pixel, within the band (FE rows of margin keep it exact for the patch rows)
    const dist = new Float32Array(W * BH);
    for (let i = 0; i < dist.length; i++) dist[i] = outside[i] ? 0 : FE;
    for (let y = 0; y < BH; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (x) dist[i] = Math.min(dist[i], dist[i - 1] + 1); if (y) dist[i] = Math.min(dist[i], dist[i - W] + 1); }
    for (let y = BH - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (x < W - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1); if (y < BH - 1) dist[i] = Math.min(dist[i], dist[i + W] + 1); }
    for (let i = 0; i < dist.length; i++) if (dist[i] < FE && px[i * 4 + 3]) px[i * 4 + 3] = px[i * 4 + 3] * dist[i] / FE;
    const out = [];
    for (let b = 0; b < nx; b++) {
      const x0 = Math.max(0, Math.round(W * b / nx) - 1), x1 = Math.min(W, Math.round(W * (b + 1) / nx) + 1), w = x1 - x0, h = py1 - py0, rgba = new Uint8ClampedArray(w * h * 4);
      let any = false;
      for (let y = 0; y < h; y++) { const so = ((y + py0 - b0) * W + x0) * 4; rgba.set(px.subarray(so, so + w * 4), y * w * 4); }
      for (let q = 3; q < rgba.length; q += 4) if (rgba[q]) { any = true; break; }
      if (!any) continue;   // nothing drawn here (outside the model grid or below the color scale)
      out.push({ b, x0, y0: py0, w, h, rgba, coordinates: [[Y.ix(x0), Y.iy(py0)], [Y.ix(x1), Y.iy(py0)], [Y.ix(x1), Y.iy(py1)], [Y.ix(x0), Y.iy(py1)]] });
    }
    return out;
  }
  /* 15-minute steps: HRRR also publishes sub-hourly files (wrfsubhfNN: the 15, 30, 45 and 60 minute steps of hour NN-1 to NN)
     with instantaneous gusts, simulated radar and 2 m temperature: real model output, so loops can move in 15-minute steps.
     (Precipitation/snow there are 15-minute amounts, not run totals, so they stay hourly.) */
  const SUBH = { gust: true, refc: true, temp: true };
  const subhOk = (mid, fid) => mid === 'hrrr' && !!SUBH[fid];
  /* Where one step of a field lives: {file, match(line)} for hour fhr + min minutes (min 0, 15, 30 or 45). */
  function source(mid, fid, run, fhr, min) {
    const M = MODELS[mid], F = FIELDS[fid];
    if (!min) return { file: M.file(run, fhr), match: l => F.idx.test(l) };
    if (!subhOk(mid, fid) || ![15, 30, 45].includes(min)) throw new Error('15-minute steps are only available for HRRR gusts, simulated radar and temperature.');
    const tot = ':' + (fhr * 60 + min) + ' min fcst:';
    return { file: '/hrrr.' + ymd(run) + '/conus/hrrr.t' + hh(run) + 'z.wrfsubhf' + pad(fhr + 1, 2) + '.grib2', match: l => F.idx.test(l) && l.includes(tot) };
  }
  const stepLabel = (fhr, min) => 'F' + pad(fhr, 2) + (min ? ':' + pad(min, 2) : '');
  const derived = (mid, fid) => !!(FIELDS[fid] && FIELDS[fid].derive && FIELDS[fid].derive[mid]);   // combined from several messages: drawn in the browser
  const api = { derived, subhOk, source, stepLabel, HOUR, pad, ymd, hh, MODELS, SCALES, FIELDS, lut, smoothed, layout, renderRow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.NS) root.NS.ModelCore = api;
})(typeof window !== 'undefined' ? window : null);
export default module.exports;
