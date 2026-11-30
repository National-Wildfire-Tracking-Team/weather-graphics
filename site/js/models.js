/* NOAA model fields (HRRR, GFS) read straight from the NOAA Open Data buckets on AWS (public, CORS-enabled S3; no key, no AWS account).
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
  async function loadField(mid, fid, run, fhr, min) {
    min = +min || 0;
    const M = MODELS[mid], F = FIELDS[fid]; if (!M || !F) throw new Error('Unknown model field.');
    if (!F.models.includes(mid)) throw new Error(F.name + ' is not available from ' + M.name + '.');
    if (F.noF0 && fhr === 0) throw new Error(F.name + ' starts at forecast hour 1.');
    const key = [mid, fid, run, fhr, min].join('|'); if (fieldCache.has(key)) return fieldCache.get(key);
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
    const base = cacheBase(); if (!base) return null;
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
      id: 'model-' + M.id + '-' + fid, name: M.name + ' ' + F.name.toLowerCase(), mode: 'image', model: M.id, field: fid, style: {},
      supplies: M.long + ' forecast ' + F.name.toLowerCase() + ' (' + F.units + '), one forecast hour of one run, read from NOAA Open Data on AWS.',
      attribution: M.attribution, updateFreq: M.id === 'hrrr' ? 'New run every hour (about 50 min after the hour)' : 'New run every 6 hours (about 3.5-5 h after 00/06/12/18Z)', staleAfter: (M.id === 'hrrr' ? 3 : 12) * HOUR,
      limitations: 'Model forecast, not observations: one run, one forecast hour. The run, forecast hour and valid time are stored with the graphic and shown in the legend. The image is frozen when fetched; press Refresh (or pick another hour) to update. Values are interpolated from the model grid.',
      colorbar: () => ({ title: F.title, scale: SCALES[F.scale], scaleId: F.scale }),
      describe: d => d && d.meta ? fmtRun(M.id, d.meta.run) + ' · ' + C.stepLabel(d.meta.fhr, d.meta.min) + ' · valid ' + fmtValid(d.meta.valid) : '',
      async fetch(cfg) {
        cfg = cfg || {}; const fhr = cfg.fhr == null ? 1 : +cfg.fhr, min = C.subhOk(M.id, fid) ? +cfg.min || 0 : 0;   // min: 15-minute step within the hour (HRRR sub-hourly)
        let run = cfg.run && cfg.run !== 'latest' ? +cfg.run : await latestRun(M.id);
        if (!cfg.run || cfg.run === 'latest') {   // "Latest": if that hour is not out (e.g. a 48-hour hour on an 18-hour run), use the newest run that has it
          for (const r of NS.Models.runs(M.id, run)) { if ((await availableHours(M.id, r)).includes(min ? fhr + 1 : fhr)) { run = r; break; } }
        }
        try { const c = await fromCache(M.id, fid, run, fhr, min); if (c) return c; }
        catch (e) { console.warn('Model cache (Supabase) unavailable, drawing in the browser:', e.message); }
        const fld = await loadField(M.id, fid, run, fhr, min), img = render(fld);
        return Object.assign(img, { meta: fld.meta });
      }
    });
  }));

  NS.Models = { subhOk: C.subhOk, stepLabel: C.stepLabel, latestRunCached: mid => runCache[mid] && runCache[mid].run, partialRuns: mid => (runCache[mid] && runCache[mid].partial) || [], availableHours, availableCached,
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
