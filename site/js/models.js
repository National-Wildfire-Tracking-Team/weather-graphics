/* NOAA model fields (HRRR, GFS) read straight from the NOAA Open Data buckets on AWS (public, CORS-enabled S3; no key, no AWS account).
   For one field the browser reads the run's .idx inventory, fetches only that GRIB2 message with an HTTP Range request (about 0.2-1.3 MB),
   decodes it (js/grib2.js), converts units and colors it into an image aligned to Web Mercator.
   Model output is a forecast, never observations: the run, forecast hour and valid time travel with every snapshot and legend. */
(function () {
  const HOUR = 3600000;
  const pad = (n, k) => String(n).padStart(k, '0');
  const ymd = t => { const d = new Date(t); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1, 2) + pad(d.getUTCDate(), 2); };
  const hh = t => pad(new Date(t).getUTCHours(), 2);

  const MODELS = {
    hrrr: {
      id: 'hrrr', name: 'HRRR', long: 'High-Resolution Rapid Refresh (3 km, CONUS)', bucket: 'https://noaa-hrrr-bdp-pds.s3.amazonaws.com',
      file: (run, f) => '/hrrr.' + ymd(run) + '/conus/hrrr.t' + hh(run) + 'z.wrfsfcf' + pad(f, 2) + '.grib2',
      cycle: 1, lag: 50 * 60000, back: 12, hours: run => { const n = new Date(run).getUTCHours() % 6 === 0 ? 48 : 18; return Array.from({ length: n + 1 }, (_, i) => i); },
      bbox: [-134.2, 21.1, -60.8, 53.0], px: [3200, 1700], attribution: 'NOAA HRRR via AWS Open Data'
    },
    gfs: {
      id: 'gfs', name: 'GFS', long: 'Global Forecast System (0.25°)', bucket: 'https://noaa-gfs-bdp-pds.s3.amazonaws.com',
      file: (run, f) => '/gfs.' + ymd(run) + '/' + hh(run) + '/atmos/gfs.t' + hh(run) + 'z.pgrb2.0p25.f' + pad(f, 3),
      cycle: 6, lag: 3.5 * HOUR, back: 6, hours: () => { const a = []; for (let f = 0; f <= 384; f += f < 120 ? 1 : 3) a.push(f); return a; },
      bbox: [-170, 10, -50, 72], px: [1800, 1500], attribution: 'NOAA GFS via AWS Open Data'
    }
  };

  /* Color scales: [value, color] stops (interpolated unless step), values below `min` transparent (fading over `fade`). */
  const SCALES = {
    gust: { stops: [[20, '#BFEDEB'], [25, '#7FD8D2'], [30, '#3FBFB4'], [35, '#4CB86A'], [40, '#A6CF3A'], [45, '#F2D03D'], [50, '#F5A13A'], [55, '#EC6A35'], [60, '#E0353A'], [70, '#C2185B'], [80, '#8E24AA']], min: 20, fade: 4, ticks: [20, 30, 40, 50, 60, 70, 80] },
    temp: { stops: [[-20, '#F0C8F0'], [-10, '#C58FE0'], [0, '#8C5AD0'], [10, '#4B3FBF'], [20, '#2F6FD8'], [32, '#5FC0EC'], [40, '#3FBF9F'], [50, '#62CC4A'], [60, '#D2E64A'], [70, '#F7C63D'], [80, '#F2703A'], [90, '#D6283F'], [100, '#A8179F'], [110, '#F0B0E8']], ticks: [0, 20, 32, 50, 70, 90, 110] },
    refc: { step: true, fade: 5, stops: [[5, '#04E9E7'], [10, '#019FF4'], [15, '#0300F4'], [20, '#02FD02'], [25, '#01C501'], [30, '#008E00'], [35, '#FDF802'], [40, '#E5BC00'], [45, '#FD9500'], [50, '#FD0000'], [55, '#D40000'], [60, '#BC0000'], [65, '#F800FD'], [70, '#9854C6']], min: 10, ticks: [10, 20, 30, 40, 50, 60, 70] },
    qpf: { stops: [[0.01, '#9ADBF2'], [0.1, '#4FC3E8'], [0.25, '#3FBF7F'], [0.5, '#6FD04A'], [0.75, '#B5E04A'], [1, '#F2E84A'], [1.5, '#F59A3A'], [2, '#E8453D'], [3, '#C2185B'], [4, '#A8179F'], [6, '#6A3FD0']], min: 0.01, ticks: [0.1, 0.5, 1, 2, 3, 4, 6], log: true },
    snow: { stops: [[0.1, '#C6DBEF'], [1, '#9ECAE1'], [2, '#6BAED6'], [4, '#3182BD'], [6, '#08519C'], [8, '#7B4FB3'], [12, '#B04CE0'], [18, '#E04CA8'], [24, '#F2453D'], [36, '#F7C63D']], min: 0.1, ticks: [1, 2, 4, 8, 12, 18, 24, 36], log: true }
  };
  /* Fields: idx = regex on the .idx inventory line; conv = GRIB units -> display units. */
  const FIELDS = {
    gust: { name: 'Wind gusts', title: 'WIND GUSTS (MPH)', units: 'mph', idx: /:GUST:surface:/, conv: v => v * 2.23694, scale: 'gust', models: ['hrrr', 'gfs'] },
    temp: { name: 'Temperature (2 m)', title: 'TEMPERATURE (°F)', units: '°F', idx: /:TMP:2 m above ground:/, conv: v => (v - 273.15) * 9 / 5 + 32, scale: 'temp', models: ['hrrr', 'gfs'] },
    refc: { name: 'Simulated radar (composite reflectivity)', title: 'SIMULATED RADAR (DBZ)', units: 'dBZ', idx: /:REFC:entire atmosphere:/, conv: v => v, scale: 'refc', models: ['hrrr', 'gfs'] },
    qpf: { name: 'Total precipitation (since run start)', title: 'TOTAL PRECIPITATION (IN)', units: 'in', idx: /:APCP:surface:0-\d+ (hour|day) acc/, conv: v => v / 25.4, scale: 'qpf', models: ['hrrr', 'gfs'], noF0: true },
    snow: { name: 'Total snowfall (since run start)', title: 'TOTAL SNOWFALL (IN)', units: 'in', idx: /:ASNOW:surface:0-\d+ (hour|day) acc/, conv: v => v * 39.3701, scale: 'snow', models: ['hrrr'], noF0: true }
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

  async function get(url, range, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 45000);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: range ? { Range: range } : {}, cache: 'no-store' });
      if (r.status === 404 || r.status === 403) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).host);
      return r;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'Timed out reading ' + new URL(url).host : e.message || 'Network error'); }
    finally { clearTimeout(t); }
  }

  /* A run is published one forecast hour at a time (HRRR: about an hour from F00 to F18/F48; GFS: about 1.5 h to F384).
     availableHours = the hours whose .idx exists, found by binary search (files appear in order). Cached for 3 minutes,
     or for good once the run is complete. */
  const availCache = {};
  const hasHour = (M, run, k) => get(M.bucket + M.file(run, k) + '.idx', 'bytes=0-0', 20000).then(r => !!r);
  async function availableHours(mid, run) {
    const M = MODELS[mid], hrs = M.hours(run), key = mid + '|' + run, c = availCache[key];
    if (c && (c.max === hrs[hrs.length - 1] || Date.now() - c.at < 3 * 60000)) return hrs.filter(k => k <= c.max);
    let lo = -1, hi = hrs.length - 1;
    if (await hasHour(M, run, hrs[hi])) lo = hi;
    else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (await hasHour(M, run, hrs[m])) lo = m; else hi = m; }
    const max = lo >= 0 ? hrs[lo] : -1; availCache[key] = { at: Date.now(), max };
    return hrs.filter(k => k <= max);
  }
  const availableCached = (mid, run) => { const c = availCache[mid + '|' + run]; return c ? MODELS[mid].hours(run).filter(k => k <= c.max) : null; };

  const runCache = {};
  /* "Latest" = the newest COMPLETE run (every forecast hour published), so any hour picked from it exists.
     Newer runs still being published are kept in runCache[mid].partial and offered separately ("in progress"). */
  async function latestRun(mid) {
    const M = MODELS[mid], c = runCache[mid]; if (c && Date.now() - c.at < 5 * 60000) return c.run;
    const step = M.cycle * HOUR, start = Math.floor((Date.now() - M.lag * 0.5) / step) * step, partial = [];
    let firstAny = null;
    for (let k = 0; k < M.back + 2; k++) {
      const run = start - k * step, hrs = M.hours(run), av = await availableHours(mid, run);
      if (!av.length) continue;
      if (firstAny == null) firstAny = run;
      if (av[av.length - 1] === hrs[hrs.length - 1]) { runCache[mid] = { run, at: Date.now(), partial }; return run; }
      partial.push(run);
    }
    if (firstAny != null) { runCache[mid] = { run: firstAny, at: Date.now(), partial: partial.filter(r => r !== firstAny) }; return firstAny; }   // nothing complete: newest with any hour
    throw new Error('No recent ' + M.name + ' run found on AWS Open Data.');
  }

  const fieldCache = new Map();   // decoded fields kept in memory (not in projects) for value labels; small LRU
  async function loadField(mid, fid, run, fhr) {
    const M = MODELS[mid], F = FIELDS[fid]; if (!M || !F) throw new Error('Unknown model field.');
    if (!F.models.includes(mid)) throw new Error(F.name + ' is not available from ' + M.name + '.');
    if (F.noF0 && fhr === 0) throw new Error(F.name + ' starts at forecast hour 1.');
    const key = [mid, fid, run, fhr].join('|'); if (fieldCache.has(key)) return fieldCache.get(key);
    const url = M.bucket + M.file(run, fhr), idxR = await get(url + '.idx');
    if (!idxR) {
      delete availCache[mid + '|' + run]; const av = await availableHours(mid, run).catch(() => []);
      if (!av.length) throw new Error(M.name + ' ' + hh(run) + 'Z is not on AWS yet (or no longer kept). Pick another run.');
      throw new Error(M.name + ' ' + hh(run) + 'Z is still being published: F' + pad(av[0], 2) + '–F' + pad(av[av.length - 1], 2) + ' are out so far, F' + pad(fhr, 2) + ' is not yet. Pick F' + pad(av[av.length - 1], 2) + ' or earlier, or the "Latest" run (all hours out).');
    }
    const lines = (await idxR.text()).trim().split('\n'), k = lines.findIndex(l => F.idx.test(l));
    if (k < 0) throw new Error(F.name + ' is not in the ' + M.name + ' F' + pad(fhr, 2) + ' file.');
    const a = +lines[k].split(':')[1], b = k + 1 < lines.length ? +lines[k + 1].split(':')[1] - 1 : '';
    const r = await get(url, 'bytes=' + a + '-' + b, 90000); if (!r) throw new Error('Could not read the ' + M.name + ' file.');
    const fld = NS.Grib2.decode(new Uint8Array(await r.arrayBuffer()));
    fld.meta = { model: mid, field: fid, run, fhr, valid: run + fhr * HOUR, inv: lines[k].split(':').slice(3, 6).join(':') };
    fieldCache.set(key, fld); while (fieldCache.size > 6) fieldCache.delete(fieldCache.keys().next().value);
    return fld;
  }
  const value = (fld, lon, lat) => { const v = NS.Grib2.sample(fld, lon, lat, fld._loc || (fld._loc = NS.Grib2.locator(fld.grid))); return isNaN(v) ? NaN : FIELDS[fld.meta.field].conv(v); };

  /* Display smoothing: a light [1 2 1] blur of the grid before coloring (NaN-aware), so the image has no single-cell speckle.
     HRRR (3 km) gets one pass; GFS (0.25°, already smooth) only for simulated radar. Value labels and city values
     always read the unsmoothed grid (NS.Models.value). */
  function smoothed(fld) {
    const passes = fld.meta.model === 'hrrr' ? 1 : fld.meta.field === 'refc' ? 1 : 0;
    if (!passes) return fld; if (fld._smooth) return fld._smooth;
    const { ni, nj } = fld.grid, wrap = fld.grid.type === 'latlon' && Math.abs(ni * Math.abs(fld.grid.di || 0) - 360) < 1;
    let a = Float32Array.from(fld.values), t = new Float32Array(a.length);
    const pass = (src, dst, horiz) => {
      for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
        const o = j * ni + i, c = src[o]; if (c !== c) { dst[o] = NaN; continue; }
        let s = 2 * c, w = 2;
        const nb = horiz ? [wrap ? (i + ni - 1) % ni : i - 1, wrap ? (i + 1) % ni : i + 1].map(x => x >= 0 && x < ni ? j * ni + x : -1) : [j - 1, j + 1].map(y => y >= 0 && y < nj ? y * ni + i : -1);
        for (const q of nb) { if (q < 0) continue; const v = src[q]; if (v === v) { s += v; w++; } }
        dst[o] = s / w;
      }
    };
    for (let k = 0; k < passes; k++) { pass(a, t, true); pass(t, a, false); }
    fld._smooth = Object.assign({}, fld, { values: a, _loc: fld._loc }); return fld._smooth;
  }

  /* Image aligned to Web Mercator over the model's display box: rows are equally spaced in Mercator y, so Mapbox's image source places it exactly. */
  function render(fld0) {
    const fld = smoothed(fld0), M = MODELS[fld.meta.model], F = FIELDS[fld.meta.field], S = SCALES[F.scale], L = lut(F.scale);
    const [w, s, e, n] = M.bbox, [W, H] = M.px, my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)), y0 = my(n), y1 = my(s);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), px = img.data;
    const loc = fld._loc || (fld._loc = fld0._loc || (fld0._loc = NS.Grib2.locator(fld.grid))), outside = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const lat = (2 * Math.atan(Math.exp(y0 + (y1 - y0) * (y + 0.5) / H)) - Math.PI / 2) * 180 / Math.PI;
      for (let x = 0; x < W; x++) {
        const lon = w + (e - w) * (x + 0.5) / W, raw = NS.Grib2.sample(fld, lon, lat, loc), o = (y * W + x) * 4;
        if (isNaN(raw)) { px[o + 3] = 0; outside[y * W + x] = 1; continue; }
        const v = F.conv(raw);
        if (S.min != null && v < S.min) { const fa = S.fade ? Math.max(0, 1 - (S.min - v) / S.fade) : 0; if (!fa) { px[o + 3] = 0; continue; } const k = L.pos(S.min) * 4; px[o] = L.t[k]; px[o + 1] = L.t[k + 1]; px[o + 2] = L.t[k + 2]; px[o + 3] = 255 * fa; continue; }
        const k = L.pos(v) * 4; px[o] = L.t[k]; px[o + 1] = L.t[k + 1]; px[o + 2] = L.t[k + 2]; px[o + 3] = 255;
      }
    }
    /* Feather the edge of the model domain over ~6 px instead of a hard cut (two-pass chamfer distance to the nearest outside pixel). */
    const FE = 6, dist = new Float32Array(W * H);
    for (let i = 0; i < dist.length; i++) dist[i] = outside[i] ? 0 : FE;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (x) dist[i] = Math.min(dist[i], dist[i - 1] + 1); if (y) dist[i] = Math.min(dist[i], dist[i - W] + 1); }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (x < W - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1); if (y < H - 1) dist[i] = Math.min(dist[i], dist[i + W] + 1); }
    for (let i = 0; i < dist.length; i++) if (dist[i] < FE && px[i * 4 + 3]) px[i * 4 + 3] = px[i * 4 + 3] * dist[i] / FE;
    ctx.putImageData(img, 0, 0);
    /* Cut into patches (~8° x 4°). One image is exact in Web Mercator, but Mapbox draws an image source as a flat quad in the
       map's projection, so in Albers or globe one big image bends away from the true parallels; small patches follow them.
       Patch edges sit on pixel rows/columns, so their corner coordinates are exact. */
    const iy = y => 2 * Math.atan(Math.exp(y0 + (y1 - y0) * y / H)) * 180 / Math.PI - 90, ix = x => w + (e - w) * x / W;
    const nx = Math.max(1, Math.round((e - w) / 8)), ny = Math.max(1, Math.round((n - s) / 4)), tiles = [];
    for (let a = 0; a < ny; a++) for (let b = 0; b < nx; b++) {
      // 1 px overlap with the neighbouring patches, so linear resampling has no seam line between them
      const px0 = Math.max(0, Math.round(W * b / nx) - 1), px1 = Math.min(W, Math.round(W * (b + 1) / nx) + 1), py0 = Math.max(0, Math.round(H * a / ny) - 1), py1 = Math.min(H, Math.round(H * (a + 1) / ny) + 1);
      const pd = ctx.getImageData(px0, py0, px1 - px0, py1 - py0); let any = false; for (let q = 3; q < pd.data.length; q += 4) if (pd.data[q]) { any = true; break; }
      if (!any) continue;   // nothing drawn in this patch (outside the model grid or below the color scale)
      const pc = document.createElement('canvas'); pc.width = px1 - px0; pc.height = py1 - py0; pc.getContext('2d').putImageData(pd, 0, 0);
      let url = pc.toDataURL('image/webp', 0.98); if (!/^data:image\/webp/.test(url)) url = pc.toDataURL('image/png');
      tiles.push({ image: url, coordinates: [[ix(px0), iy(py0)], [ix(px1), iy(py0)], [ix(px1), iy(py1)], [ix(px0), iy(py1)]] });
    }
    return { tiles, coordinates: [[w, n], [e, n], [e, s], [w, s]] };
  }

  const fmtRun = (mid, run) => hh(run) + 'Z ' + MODELS[mid].name;
  const fmtValid = t => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).toUpperCase();

  /* Data-layer providers (one per model + field); the run and forecast hour live in the layer config: {run: 'latest' | ms, fhr}. */
  NS.ModelProviders = [];
  Object.values(MODELS).forEach(M => Object.entries(FIELDS).forEach(([fid, F]) => {
    if (!F.models.includes(M.id)) return;
    NS.ModelProviders.push({
      id: 'model-' + M.id + '-' + fid, name: M.name + ' ' + F.name.toLowerCase(), mode: 'image', model: M.id, field: fid, style: {},
      supplies: M.long + ' forecast ' + F.name.toLowerCase() + ' (' + F.units + '), one forecast hour of one run, read from NOAA Open Data on AWS.',
      attribution: M.attribution, updateFreq: M.id === 'hrrr' ? 'New run every hour (about 50 min after the hour)' : 'New run every 6 hours (about 3.5-5 h after 00/06/12/18Z)', staleAfter: (M.id === 'hrrr' ? 3 : 12) * HOUR,
      limitations: 'Model forecast, not observations: one run, one forecast hour. The run, forecast hour and valid time are stored with the graphic and shown in the legend. The image is frozen when fetched; press Refresh (or pick another hour) to update. Values are interpolated from the model grid.',
      colorbar: () => ({ title: F.title, scale: SCALES[F.scale], scaleId: F.scale }),
      describe: d => d && d.meta ? fmtRun(M.id, d.meta.run) + ' · F' + pad(d.meta.fhr, 2) + ' · valid ' + fmtValid(d.meta.valid) : '',
      async fetch(cfg) {
        cfg = cfg || {}; const fhr = cfg.fhr == null ? 1 : +cfg.fhr;
        let run = cfg.run && cfg.run !== 'latest' ? +cfg.run : await latestRun(M.id);
        if (!cfg.run || cfg.run === 'latest') {   // "Latest": if that hour is not out (e.g. a 48-hour hour on an 18-hour run), use the newest run that has it
          for (const r of NS.Models.runs(M.id, run)) { if ((await availableHours(M.id, r)).includes(fhr)) { run = r; break; } }
        }
        const fld = await loadField(M.id, fid, run, fhr), img = render(fld);
        return Object.assign(img, { meta: fld.meta });
      }
    });
  }));

  NS.Models = { latestRunCached: mid => runCache[mid] && runCache[mid].run, partialRuns: mid => (runCache[mid] && runCache[mid].partial) || [], availableHours, availableCached,
    /* Hour <option>s for a run: hours not published yet are disabled and marked. */
    hourOptions(h, mid, run, selected, F) {
      const av = availableCached(mid, run);
      return MODELS[mid].hours(run).filter(k => !(F && F.noF0 && k === 0)).map(k => { const out = av && !av.includes(k); return h('option', { value: k, selected: k === selected, disabled: out }, 'F' + pad(k, 2) + ' · ' + fmtValid(run + k * HOUR) + (out ? ' · not out yet' : '')); });
    },
    /* Run <option>s: newer in-progress runs first, then "Latest" (newest complete run), then older runs. */
    runOptions(h, mid, selected) {
      const lr = runCache[mid] && runCache[mid].run; if (lr == null) return [h('option', { value: 'latest' }, 'Latest (looking it up…)')];
      const lab = r => fmtRun(mid, r) + ', ' + new Date(r).toISOString().slice(0, 10);
      const part = (runCache[mid].partial || []).map(r => { const av = availableCached(mid, r) || []; return h('option', { value: String(r), selected: String(selected) === String(r) }, lab(r) + ' · in progress' + (av.length ? ' (F00–F' + pad(av[av.length - 1], 2) + ' out)' : '')); });
      return part.concat(h('option', { value: 'latest', selected: !selected || selected === 'latest' }, 'Latest complete (' + lab(lr) + ')'),
        NS.Models.runs(mid, lr).slice(1).map(r => h('option', { value: String(r), selected: String(selected) === String(r) }, lab(r))));
    },
    MODELS, FIELDS, SCALES, latestRun, loadField, value, render, lut, fmtRun, fmtValid,
    runs(mid, latest) { const M = MODELS[mid]; return Array.from({ length: M.back }, (_, k) => latest - k * M.cycle * HOUR); } };
})();
