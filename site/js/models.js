/* NOAA model fields (HRRR, RRFS, GFS) read straight from the NOAA Open Data buckets on AWS (public, CORS-enabled S3; no key, no AWS account).
   For one field the browser reads the run's .idx inventory, fetches only that GRIB2 message with an HTTP Range request (about 0.2-1.3 MB),
   decodes it (js/grib2.js), converts units and colors it into an image aligned to Web Mercator.
   Model output is a forecast, never observations: the run, forecast hour and valid time travel with every snapshot and legend. */
(function () {
  const HOUR = 3600000;
  const pad = (n, k) => String(n).padStart(k, '0');
  const ymd = t => { const d = new Date(t); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1, 2) + pad(d.getUTCDate(), 2); };
  const hh = t => pad(new Date(t).getUTCHours(), 2);

  const C = NS.ModelCore, { MODELS, SCALES, FIELDS, lut, smoothed } = C;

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

  /* ---------- AWS: Sentinel's weather-models field builder (Lambda, us-west-2) ----------
     Like Sentinel's Models tab: the builder makes every model run into 8-bit grayscale PNG frames on S3 (one per variable and
     forecast hour), CloudFront serves them (config "modelFrames", e.g. https://<distribution>/weather-models; CORS open), and
     the browser only colours them on the GPU (Mapbox raster-color). Here the colours come from our own scales (SCALES), so the
     look is unchanged. Frames are cut into the same ~8x4 degree patches as before so they also sit right in Albers / globe.
     Byte 0 = no data, 1..255 = the variable's range (linear or sqrt), units SI (°C, m/s, dBZ, mm). Frames exist for the runs the
     builder made (its "current" run in the manifest, older ones kept 3 days); anything else falls back to the Supabase cache,
     then to drawing in the browser. */
  const AWS_VAR = { temp: 'temperature', gust: 'windGust', refc: 'compositeReflectivity', qpf: 'precipitationTotal', snow: 'snowfall' };
  /* AWS frame units (SI: °C, m/s, dBZ, mm) -> the GRIB units our FIELDS[].conv expects (K for temperature, m for snowfall). */
  const NATIVE = { temp: x => x + 273.15, snow: x => x / 1000 }, native = fid => NATIVE[fid] || (x => x);
  const awsBase = () => { const u = NS.config && NS.config.modelFrames; return u ? String(u).replace(/\/+$/, '') + '/fields/v1' : null; };
  let awsMan = null;
  function awsManifest() {
    const base = awsBase(); if (!base) return Promise.resolve(null);
    if (awsMan && awsMan.base === base && Date.now() - awsMan.at < 60000) return awsMan.p;
    const p = fetch(base + '/manifest.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    awsMan = { base, at: Date.now(), p }; return p;
  }
  const runId = run => ymd(run) + 'T' + hh(run) + 'Z';
  async function awsCurrent(mid) { const m = await awsManifest(), c = m && m.models && m.models[mid] && m.models[mid].current; return c && c.complete !== false ? Date.parse(c.runTime) : null; }
  /* Our colour scale as a Mapbox raster-color for an 8-bit frame: byte -> SI value -> display units -> LUT colour (with clear-below / fade). */
  function rasterColor(fid, enc) {
    const F = FIELDS[fid], S = SCALES[F.scale], L = lut(F.scale), nat = native(fid);
    const out = ['interpolate', ['linear'], ['raster-value'], 0, 'rgba(0,0,0,0)', 0.5, 'rgba(0,0,0,0)'];
    for (let b = 1; b <= 255; b++) {
      const t = (b - 1) / 254, si = enc.transform === 'sqrt' ? enc.lo + (t * Math.sqrt(enc.hi - enc.lo)) ** 2 : enc.lo + t * (enc.hi - enc.lo), v = F.conv(nat(si));
      let a = 1, k; if (S.min != null && v < S.min) { a = S.fade ? Math.max(0, 1 - (S.min - v) / S.fade) : 0; k = L.pos(S.min) * 4; } else k = L.pos(v) * 4;
      out.push(b, 'rgba(' + L.t[k] + ',' + L.t[k + 1] + ',' + L.t[k + 2] + ',' + a.toFixed(3) + ')');
    }
    return out;
  }
  async function fromAws(mid, fid, run, fhr) {
    const base = awsBase(), m = base && await awsManifest(), md = m && m.models && m.models[mid], v = AWS_VAR[fid];
    if (!md || !v || !(md.variables || []).includes(v) || !m.variables[v]) return null;
    const img = md.image, lvl = img.levels && img.levels.hi ? 'hi' : 'lo', url = base + '/' + mid + '/' + runId(run) + '/' + v + '/' + lvl + '/' + pad(fhr, 3) + '.png';
    const r = await fetch(url).catch(() => null); if (!r || !r.ok) return null;   // that run/hour was not built on AWS: next source
    const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const [w, s, e, n] = img.bounds, W = bm.width, H = bm.height, my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)), y0 = my(n), y1 = my(s);
    const iy = y => 2 * Math.atan(Math.exp(y0 + (y1 - y0) * y / H)) * 180 / Math.PI - 90, ix = x => w + (e - w) * x / W;
    const full = document.createElement('canvas'); full.width = W; full.height = H; const fx = full.getContext('2d', { willReadFrequently: true }); fx.drawImage(bm, 0, 0); bm.close && bm.close();
    // Values straight from the frame (8-bit, so ~1/255 of the range: fine for labels that change every frame while playing;
    // a picked hour is re-read from the exact GRIB2 grid). Kept off the JSON (non-enumerable), so projects stay small.
    const all = fx.getImageData(0, 0, W, H).data, bytes = new Uint8Array(W * H); for (let i = 0; i < bytes.length; i++) bytes[i] = all[i * 4];
    // A snowfall frame with no data at all is a builder fault, not "no snow" (no-snow cells are byte 1): seen for every RRFS hour
    // on 2026-12-12 while NOAA's RRFS files had up to 18.8" by F60. Skip it and read the field from NOAA instead.
    if (fid === 'snow' && !bytes.some(x => x)) return null;
    const enc = m.variables[v].encoding, F = FIELDS[fid], nat = native(fid);
    const val = b => { const t = (b - 1) / 254, si = enc.transform === 'sqrt' ? enc.lo + (t * Math.sqrt(enc.hi - enc.lo)) ** 2 : enc.lo + t * (enc.hi - enc.lo); return F.conv(nat(si)); };
    const out = { coordinates: [[w, n], [e, n], [e, s], [w, s]], raster: rasterColor(fid, enc), meta: { model: mid, field: fid, run, fhr, min: 0, valid: run + fhr * HOUR, inv: 'AWS frame ' + v + ' (' + lvl + ')', source: 'aws' } };
    Object.defineProperty(out, 'frame', { value: { bytes, W, H }, enumerable: false, configurable: true });   // raw values for the map's instant frame swap (mapscene canvas path)
    /* Image patches (~8°×4°: an image source is stretched linearly between its corners, exact in Mercator but only close enough in Albers /
       globe for small pieces). Only exports and saved graphics need them (Map Studio draws data.frame on canvases), so they are encoded on
       first use: an enumerable getter, so JSON / structured clone / export still get them, but prefetching a run encodes nothing. */
    let tiles = null;
    Object.defineProperty(out, 'tiles', { enumerable: true, configurable: true, set(v) { tiles = v; }, get() {
      if (tiles) return tiles; tiles = [];
      const pc = document.createElement('canvas'), px = pc.getContext('2d'), nx = Math.max(1, Math.round((e - w) / 8)), ny = Math.max(1, Math.round((n - s) / 4));
      for (let a = 0; a < ny; a++) for (let b = 0; b < nx; b++) {
        const x0 = Math.max(0, Math.round(W * b / nx) - 1), x1 = Math.min(W, Math.round(W * (b + 1) / nx) + 1), y0p = Math.max(0, Math.round(H * a / ny) - 1), y1p = Math.min(H, Math.round(H * (a + 1) / ny) + 1);
        const pw = x1 - x0, ph = y1p - y0p, d = new ImageData(pw, ph); let any = false;
        for (let y = 0, j = 0; y < ph; y++) { const o = (y0p + y) * W + x0; for (let x = 0; x < pw; x++, j += 4) { const v = bytes[o + x]; if (v) any = true; d.data[j] = d.data[j + 1] = d.data[j + 2] = v; d.data[j + 3] = 255; } }
        if (!any) continue;
        pc.width = pw; pc.height = ph; px.putImageData(d, 0, 0);
        tiles.push({ image: pc.toDataURL('image/png'), coordinates: [[ix(x0), iy(y0p)], [ix(x1), iy(y0p)], [ix(x1), iy(y1p)], [ix(x0), iy(y1p)]] });
      }
      return tiles;
    } });
    return withSample(out, (lon, lat) => {
      const x = (lon - w) / (e - w) * W - 0.5, y = (my(lat) - y0) / (y1 - y0) * H - 0.5, i0 = Math.floor(x), j0 = Math.floor(y), fx_ = x - i0, fy = y - j0;
      let sum = 0, wt = 0;
      [[0, 0, (1 - fx_) * (1 - fy)], [1, 0, fx_ * (1 - fy)], [0, 1, (1 - fx_) * fy], [1, 1, fx_ * fy]].forEach(([di, dj, k]) => { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= W || j >= H || !k) return; const b = bytes[j * W + i]; if (b) { sum += val(b) * k; wt += k; } });
      return wt > 0.5 ? sum / wt : NaN;
    });
  }
  /* Attach a fast value lookup (lon, lat) -> display units to a layer's data, without putting it in saved projects. */
  const withSample = (d, fn) => Object.defineProperty(d, 'sample', { value: fn, enumerable: false, configurable: true });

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
      if (av[av.length - 1] === hrs[hrs.length - 1]) {
        const aws = await awsCurrent(mid).catch(() => null);
        if (aws && aws < run && run - aws <= M.back * step) {   // "Latest" = the run built on AWS (what Sentinel shows); newer NOAA runs stay pickable
          const newer = []; for (let t = start; t > aws; t -= step) { if ((await availableHours(mid, t)).length) newer.push(t); }
          runCache[mid] = { run: aws, at: Date.now(), partial: newer, aws: true }; return aws;
        }
        runCache[mid] = { run, at: Date.now(), partial, aws: !!aws && aws === run }; return run;
      }
      partial.push(run);
    }
    if (firstAny != null) { runCache[mid] = { run: firstAny, at: Date.now(), partial: partial.filter(r => r !== firstAny) }; return firstAny; }   // nothing complete: newest with any hour
    throw new Error('No recent ' + M.name + ' run found on AWS Open Data.');
  }

  const fieldCache = new Map();   // decoded fields kept in memory (not in projects) for value labels; small LRU
  async function loadField(mid, fid, run, fhr, min) {
    min = +min || 0;
    const M = MODELS[mid], F = FIELDS[fid]; if (!M || !F) throw new Error('Unknown model field.');
    if (!F.models.includes(mid)) throw new Error(F.name + ' is not available from ' + M.name + '.');
    if (F.noF0 && fhr === 0) throw new Error(F.name + ' starts at forecast hour 1.');
    if (F.track) return loadTrack(mid, fid, run, fhr);
    if (C.derived(mid, fid)) return loadSnow10(mid, fid, run, fhr);
    const key = [mid, fid, run, fhr, min].join('|'); if (fieldCache.has(key)) return fieldCache.get(key);
    const fld = await readMessage(mid, fid, run, fhr, min);
    fieldCache.set(key, fld); while (fieldCache.size > 6) fieldCache.delete(fieldCache.keys().next().value);
    return fld;
  }
  /* One GRIB2 message (one field, one step) from NOAA: .idx lookup + HTTP Range read + decode. */
  async function readMessage(mid, fid, run, fhr, min) {
    const M = MODELS[mid], F = FIELDS[fid];
    const src = C.source(mid, fid, run, fhr, min), url = M.bucket + src.file, idxR = await get(url + '.idx');
    if (!idxR) {
      delete availCache[mid + '|' + run]; const av = await availableHours(mid, run).catch(() => []);
      if (!av.length) throw new Error(M.name + ' ' + hh(run) + 'Z is not on AWS yet (or no longer kept). Pick another run.');
      throw new Error(M.name + ' ' + hh(run) + 'Z is still being published: F' + pad(av[0], 2) + '–F' + pad(av[av.length - 1], 2) + ' are out so far, ' + C.stepLabel(fhr, min) + ' is not yet. Pick F' + pad(av[av.length - 1], 2) + ' or earlier, or the "Latest" run (all hours out).');
    }
    const lines = (await idxR.text()).trim().split('\n'), k = lines.findIndex(src.match);
    if (k < 0) throw new Error(F.name + ' is not in the ' + M.name + ' ' + C.stepLabel(fhr, min) + ' file.');
    const a = +lines[k].split(':')[1], b = k + 1 < lines.length ? +lines[k + 1].split(':')[1] - 1 : '';
    const r = await get(url, 'bytes=' + a + '-' + b, 90000); if (!r) throw new Error('Could not read the ' + M.name + ' file.');
    const fld = NS.Grib2.decode(new Uint8Array(await r.arrayBuffer()));
    fld.meta = { model: mid, field: fid, run, fhr, min, valid: run + fhr * HOUR + min * 60000, inv: lines[k].split(':').slice(3, 6).join(':') };
    return fld;
  }
  /* Track fields (rotation tracks): at hour N, the highest value of each grid cell over the hourly maxima F01..N.
     Each hour is read once per run and kept sparse (only cells above 1: helicity is zero almost everywhere, so about 1 MB an
     hour instead of 7.6 MB), shared by every request; Map Studio's prefetch, the timeline, loops and GIF/MP4 then rebuild any
     hour from memory. At most 6 hours are read from NOAA at a time. */
  const tracks = new Map();   // mid|fid|run -> {hours: Map(k -> Promise<{idx, val}>), base: grid template (set by the first hour read), out: Map(fhr -> field)}
  let reading = 0; const waiting = [];
  const slot = async fn => { while (reading >= 6) await new Promise(r => waiting.push(r)); reading++; try { return await fn(); } finally { reading--; const w = waiting.shift(); if (w) w(); } };
  function trackRun(mid, fid, run) {
    const rk = [mid, fid, run].join('|'); let T = tracks.get(rk);
    if (!T) { T = { hours: new Map(), base: null, out: new Map() }; tracks.set(rk, T); while (tracks.size > 2) tracks.delete(tracks.keys().next().value); }
    return T;
  }
  function trackHour(T, mid, fid, run, k) {
    if (!T.hours.has(k)) {
      const p = slot(() => readMessage(mid, fid, run, k, 0)).then(f => {
        if (!T.base) T.base = { grid: f.grid, refTime: f.refTime, discipline: f.discipline, n: f.values.length, nan: (() => { const a = []; f.values.forEach((x, i) => { if (x !== x) a.push(i); }); return Uint32Array.from(a); })() };
        const v = f.values, idx = []; for (let i = 0; i < v.length; i++) if (v[i] > 1) idx.push(i);
        return { idx: Uint32Array.from(idx), val: Float32Array.from(idx, i => v[i]), n: v.length };
      });
      p.catch(() => T.hours.delete(k)); T.hours.set(k, p);   // a failed hour (not published yet) is tried again next time
    }
    return T.hours.get(k);
  }
  async function loadTrack(mid, fid, run, fhr) {
    const T = trackRun(mid, fid, run); if (T.out.has(fhr)) return T.out.get(fhr);
    const hours = []; for (let k = 1; k <= fhr; k++) hours.push(trackHour(T, mid, fid, run, k));
    const got = await Promise.all(hours), B = T.base, acc = new Float32Array(B.n);
    for (const i of B.nan) acc[i] = NaN;
    for (const g of got) { if (g.n !== B.n) throw new Error(MODELS[mid].name + ' grid changed between hours.'); for (let j = 0; j < g.idx.length; j++) { const i = g.idx[j]; if (g.val[j] > acc[i]) acc[i] = g.val[j]; } }
    const fld = { grid: B.grid, values: acc, refTime: B.refTime, discipline: B.discipline,
      meta: { model: mid, field: fid, run, fhr, min: 0, valid: run + fhr * HOUR, inv: 'MXUPHL 2-5 km: highest of the hourly maxima F01–F' + pad(fhr, 2), track: true } };
    T.out.set(fhr, fld); while (T.out.size > 3) T.out.delete(T.out.keys().next().value);
    return fld;
  }
  /* GFS total snowfall (FIELDS.snow.derive.gfs), the way Sentinel builds its GFS snowfall frames: precipitation that fell while
     GFS's snow flag was set, at 10:1. GFS precipitation comes in 6-hour buckets (APCP "b-e hour acc", e = b+1..b+6) with a
     matching CSNOW "b-e hour ave" (the fraction of that time with snow), so hour N = the full buckets 0-6, 6-12, ... up to N plus
     the bucket in progress: at most N/6 + 1 files (F72 = 12, F120 = 20). Complete buckets are read once per run and shared by
     every hour, loop and GIF. Values in m of snow (mm of water x 10 / 1000), so FIELDS.snow.conv applies unchanged. */
  const snowRuns = new Map();   // mid|run -> Map(bucket 'b-e' -> Promise<Float32Array of snow in m>), base grid
  function snowBucket(mid, run, b, e) {
    const rk = mid + '|' + run; let R = snowRuns.get(rk);
    if (!R) { R = { buckets: new Map(), base: null }; snowRuns.set(rk, R); while (snowRuns.size > 2) snowRuns.delete(snowRuns.keys().next().value); }
    const k = b + '-' + e;
    if (!R.buckets.has(k)) {
      const M = MODELS[mid], url = M.bucket + M.file(run, e);
      const p = slot(async () => {
        const idxR = await get(url + '.idx');
        if (!idxR) throw new Error(M.name + ' ' + hh(run) + 'Z F' + pad(e, 3) + ' is not on AWS yet. Pick an earlier hour or the "Latest" run.');
        const lines = (await idxR.text()).trim().split('\n');
        const msg = async (re, what) => {
          const i = lines.findIndex(l => re.test(l)); if (i < 0) throw new Error('GFS ' + what + ' ' + k + ' h is not in the F' + pad(e, 3) + ' file.');
          const a = +lines[i].split(':')[1], z = i + 1 < lines.length ? +lines[i + 1].split(':')[1] - 1 : '';
          const r = await get(url, 'bytes=' + a + '-' + z, 90000); if (!r) throw new Error('Could not read the GFS file.');
          return NS.Grib2.decode(new Uint8Array(await r.arrayBuffer()));
        };
        const [ap, cs] = await Promise.all([msg(new RegExp(':APCP:surface:' + b + '-' + e + ' hour acc'), 'precipitation'), msg(new RegExp(':CSNOW:surface:' + b + '-' + e + ' hour ave'), 'snow flag')]);
        if (ap.values.length !== cs.values.length) throw new Error('GFS precipitation and snow-flag grids differ.');
        if (!R.base) R.base = { grid: ap.grid, refTime: ap.refTime, discipline: ap.discipline, n: ap.values.length };
        const out = new Float32Array(ap.values.length);
        for (let i = 0; i < out.length; i++) { const w = ap.values[i], f = cs.values[i]; out[i] = w !== w ? NaN : w > 0 && f > 0 ? w * Math.min(1, f) * 10 / 1000 : 0; }
        return out;
      });
      p.catch(() => R.buckets.delete(k)); R.buckets.set(k, p);   // a failed bucket (hour not out yet) is tried again next time
    }
    return { R, p: R.buckets.get(k) };
  }
  async function loadSnow10(mid, fid, run, fhr) {
    const key = [mid, fid, run, fhr, 0].join('|'); if (fieldCache.has(key)) return fieldCache.get(key);
    const parts = []; let R = null;
    for (let b = 0; b < fhr; b += 6) { const s = snowBucket(mid, run, b, Math.min(b + 6, fhr)); R = s.R; parts.push(s.p); }
    const got = await Promise.all(parts), B = R.base, acc = new Float32Array(B.n);
    for (const g of got) { if (g.length !== B.n) throw new Error('GFS grid changed between hours.'); for (let i = 0; i < acc.length; i++) acc[i] += g[i]; }
    const fld = { grid: B.grid, values: acc, refTime: B.refTime, discipline: B.discipline,
      meta: { model: mid, field: fid, run, fhr, min: 0, valid: run + fhr * HOUR, inv: 'Snowfall 10:1: APCP x CSNOW (6-hour buckets) F00–F' + pad(fhr, 2), derived: 'snow10' } };
    fieldCache.set(key, fld); while (fieldCache.size > 6) fieldCache.delete(fieldCache.keys().next().value);
    return fld;
  }
  const value = (fld, lon, lat) => { const v = NS.Grib2.sample(fld, lon, lat, fld._loc || (fld._loc = NS.Grib2.locator(fld.grid))); return isNaN(v) ? NaN : FIELDS[fld.meta.field].conv(v); };

  /* Shared cache (Supabase, function "model-render" + public bucket "model-cache"): each hour is drawn once on the server with
     the same code (js/modelcore.js) and every browser loads the finished tiles. The PNG tiles are converted to WebP data URLs
     so a project keeps its own snapshot (exports and offline work don't depend on the cache, which drops runs after 2-4 days).
     Returns null when no Supabase project is configured or config "modelCache" is false; errors fall back to the browser. */
  const cacheBase = () => { const sb = NS.config && NS.config.supabase; return sb && sb.url && NS.config.modelCache !== false ? sb.url.replace(/\/$/, '') : null; };
  async function fromCache(mid, fid, run, fhr, min) {
    const base = cacheBase(); if (!base || FIELDS[fid].track || C.derived(mid, fid)) return null;   // tracks and derived fields combine many messages: drawn in the browser
    const key = mid + '/' + fid + '/' + run + '/' + fhr + (min ? 'm' + min : ''), pub = p => base + '/storage/v1/object/public/model-cache/' + p, sb = NS.config.supabase;
    // a missing object answers 400 or 404 (Storage versions differ): either way, ask the function to make the hour
    let man = null; try { const r = await fetch(pub(key + '.json'), { cache: 'no-store' }); if (r.ok) man = await r.json(); } catch (e) {}
    if (!man) {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 120000);
      try {
        const f = await fetch(base + '/functions/v1/model-render', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', apikey: sb.anonKey || '', Authorization: 'Bearer ' + (sb.anonKey || '') }, body: JSON.stringify({ model: mid, field: fid, run, fhr, min: min || 0 }) });
        const j = await f.json().catch(() => ({})); if (!f.ok) throw new Error(j.error || 'HTTP ' + f.status); man = j;
      } finally { clearTimeout(t); }
    }
    const pc = document.createElement('canvas'), x = pc.getContext('2d');
    const tiles = await Promise.all(man.tiles.map(async t => {
      const res = await get(pub(t.path), null, 30000); if (!res) throw new Error('Tile missing in the cache: ' + t.path);
      return { bm: await createImageBitmap(await res.blob()), coordinates: t.coordinates };
    }));
    const out = tiles.map(t => { pc.width = t.bm.width; pc.height = t.bm.height; x.clearRect(0, 0, pc.width, pc.height); x.drawImage(t.bm, 0, 0); t.bm.close && t.bm.close();
      let url = pc.toDataURL('image/webp', 0.98); if (!/^data:image\/webp/.test(url)) url = pc.toDataURL('image/png'); return { image: url, coordinates: t.coordinates }; });
    return { tiles: out, coordinates: man.coordinates, meta: Object.assign({}, man.meta, { source: 'cache' }) };
  }

  /* The field as Web-Mercator image patches (drawing in js/modelcore.js, shared with the Supabase function), WebP 0.98. */
  function render(fld) {
    const Y = C.layout(fld.meta.model), tiles = [], pc = document.createElement('canvas'), x = pc.getContext('2d');
    for (let a = 0; a < Y.ny; a++) C.renderRow(fld, a, NS.Grib2).forEach(t => {
      pc.width = t.w; pc.height = t.h; x.putImageData(new ImageData(t.rgba, t.w, t.h), 0, 0);
      let url = pc.toDataURL('image/webp', 0.98); if (!/^data:image\/webp/.test(url)) url = pc.toDataURL('image/png');
      tiles.push({ image: url, coordinates: t.coordinates });
    });
    return { tiles, coordinates: [[Y.w, Y.n], [Y.e, Y.n], [Y.e, Y.s], [Y.w, Y.s]] };
  }

  const fmtRun = (mid, run) => hh(run) + 'Z ' + MODELS[mid].name;
  const fmtValid = t => new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).toUpperCase();

  /* Data-layer providers (one per model + field); the run and forecast hour live in the layer config: {run: 'latest' | ms, fhr}. */
  NS.ModelProviders = [];
  Object.values(MODELS).forEach(M => Object.entries(FIELDS).forEach(([fid, F]) => {
    if (!F.models.includes(M.id)) return;
    NS.ModelProviders.push({
      id: 'model-' + M.id + '-' + fid, name: M.name + ' ' + F.name.toLowerCase() + (F.note && F.note[M.id] ? ' (' + F.note[M.id] + ')' : ''), mode: 'image', model: M.id, field: fid, style: {},
      supplies: M.long + ' forecast ' + F.name.toLowerCase() + ' (' + F.units + '), one forecast hour of one run, read from NOAA Open Data on AWS.',
      attribution: M.attribution, updateFreq: M.updateFreq, staleAfter: M.staleAfter,
      limitations: (C.derived(M.id, fid) ? 'GFS has no snowfall field: this is precipitation that fell while GFS\'s snow flag was set, at a 10:1 snow-to-liquid ratio (real ratios vary, often 8-20:1). ' : '') + 'Model forecast, not observations: one run, one forecast hour. The run, forecast hour and valid time are stored with the graphic and shown in the legend. The image is frozen when fetched; press Refresh (or pick another hour) to update. Values are interpolated from the model grid.',
      colorbar: () => ({ title: F.title, scale: SCALES[F.scale], scaleId: F.scale }),
      describe: d => d && d.meta ? fmtRun(M.id, d.meta.run) + ' · ' + C.stepLabel(d.meta.fhr, d.meta.min) + ' · valid ' + fmtValid(d.meta.valid) : '',
      async fetch(cfg) {
        cfg = cfg || {}; const fhr = cfg.fhr == null ? 1 : +cfg.fhr, min = C.subhOk(M.id, fid) ? +cfg.min || 0 : 0;   // min: 15-minute step within the hour (HRRR sub-hourly)
        let run = cfg.run && cfg.run !== 'latest' ? +cfg.run : await latestRun(M.id);
        if (!cfg.run || cfg.run === 'latest') {   // "Latest": if that hour is not out (e.g. a 48-hour hour on an 18-hour run), use the newest run that has it
          for (const r of NS.Models.runs(M.id, run)) { if ((await availableHours(M.id, r)).includes(min ? fhr + 1 : fhr)) { run = r; break; } }
        }
        if (!min && !cfg.noAws) { try { const c = await fromAws(M.id, fid, run, fhr); if (c) return c; } catch (e) { console.warn('AWS model frames unavailable:', e.message); } }
        try { const c = await fromCache(M.id, fid, run, fhr, min); if (c) return c; }
        catch (e) { console.warn('Model cache (Supabase) unavailable, drawing in the browser:', e.message); }
        const fld = await loadField(M.id, fid, run, fhr, min), img = render(fld);
        return withSample(Object.assign(img, { meta: fld.meta }), (lon, lat) => value(fld, lon, lat));
      }
    });
  }));

  NS.Models = { awsManifest, rasterColor, subhOk: C.subhOk, stepLabel: C.stepLabel, latestRunCached: mid => runCache[mid] && runCache[mid].run, partialRuns: mid => (runCache[mid] && runCache[mid].partial) || [], availableHours, availableCached,
    /* Hour <option>s for a run: hours not published yet are disabled and marked. */
    hourOptions(h, mid, run, selected, F) {
      const av = availableCached(mid, run);
      return MODELS[mid].hours(run).filter(k => !(F && F.noF0 && k === 0)).map(k => { const out = av && !av.includes(k); return h('option', { value: k, selected: k === selected, disabled: out }, 'F' + pad(k, 2) + ' · ' + fmtValid(run + k * HOUR) + (out ? ' · not out yet' : '')); });
    },
    /* Run <option>s: newer in-progress runs first, then "Latest" (newest complete run), then older runs. */
    runOptions(h, mid, selected) {
      const lr = runCache[mid] && runCache[mid].run; if (lr == null) return [h('option', { value: 'latest' }, 'Latest (looking it up…)')];
      const lab = r => fmtRun(mid, r) + ', ' + new Date(r).toISOString().slice(0, 10);
      const part = (runCache[mid].partial || []).map(r => { const av = availableCached(mid, r) || [], hrs = MODELS[mid].hours(r), done = av.length && av[av.length - 1] === hrs[hrs.length - 1];
        return h('option', { value: String(r), selected: String(selected) === String(r) }, lab(r) + (done ? ' · newer than the AWS run (drawn on demand)' : ' · in progress' + (av.length ? ' (F00–F' + pad(av[av.length - 1], 2) + ' out)' : ''))); });
      return part.concat(h('option', { value: 'latest', selected: !selected || selected === 'latest' }, 'Latest complete (' + lab(lr) + (runCache[mid].aws ? ', on AWS' : '') + ')'),
        NS.Models.runs(mid, lr).slice(1).map(r => h('option', { value: String(r), selected: String(selected) === String(r) }, lab(r))));
    },
    MODELS, FIELDS, SCALES, latestRun, loadField, value, render, lut, fmtRun, fmtValid,
    /* Valid time for the player: "12/2/2026 7:00 AM (+48h)" (local time; +h:mm for 15-minute steps). */
    fmtValidLong: (t, fhr, min) => new Date(t).toLocaleString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(',', '') + ' (+' + fhr + 'h' + (min ? String(min).padStart(2, '0') + 'm' : '') + ')',
    /* Text of a model value label (city values and "Model value" labels): whole numbers, inches to 0.1; units optional. */
    fmtValue: (fid, v, units) => { if (isNaN(v)) return ''; const F = FIELDS[fid], t = F.units === 'in' ? (v < 0.05 ? '0' : v.toFixed(v < 10 ? 1 : 0)) : String(Math.round(v)); return units ? t + (F.units === '°F' ? '°' : F.units === 'in' ? '"' : ' ' + F.units) : t; },
    runs(mid, latest) { const M = MODELS[mid]; return Array.from({ length: M.back }, (_, k) => latest - k * M.cycle * HOUR); } };
})();
