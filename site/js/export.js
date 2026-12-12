/* Export engine. Renders from the saved project JSON into an off-screen StaticCanvas at the project's real size x scale,
   never from the editor viewport. Maps are re-rendered natively at the target pixel ratio. */
(function () {
  const MAX_SIDE = 8192, MAX_PIXELS = 64e6;
  async function loadInto(sc, project) {
    const data = { version: fabric.version, objects: JSON.parse(JSON.stringify(project.objects || [])) }, warnings = [];
    const resolve = o => { if (o.type === 'image' && String(o.src).startsWith('asset:')) { const d = NS.assetCache.get(o.assetId); if (!d) { warnings.push('Missing image asset "' + (o.name || o.assetId) + '" — skipped.'); o.src = ''; } else o.src = d; } (o.objects || []).forEach(resolve); };
    data.objects.forEach(resolve); data.objects = data.objects.filter(o => !(o.type === 'image' && !o.src));
    const fams = new Set(); (function w(a) { (a || []).forEach(o => { if (o.fontFamily) fams.add(o.fontFamily + '|' + (o.fontWeight || 400)); w(o.objects); }); })(data.objects);
    await Promise.all([...fams].map(k => { const [f, wgt] = k.split('|'); return document.fonts.load(wgt + ' 24px "' + f + '"').catch(() => {}); }));
    if (fabric.util.clearFabricFontCache) fabric.util.clearFabricFontCache();
    fams.forEach(k => { const [f, wgt] = k.split('|'); if (document.fonts && !document.fonts.check(wgt + ' 24px "' + f + '"')) warnings.push('Font "' + f + '" is not available in this browser; a fallback font was used.'); });
    await new Promise(res => sc.loadFromJSON(data, res));
    NS.applyFields(sc.getObjects(), project.fields || {}, project.settings || {});
    return warnings;
  }
  function boundsWarnings(sc, W, H) {
    let n = 0; sc.getObjects().forEach(o => { if (!o.visible) return; const b = o.getBoundingRect(true, true); if (b.left < -1 || b.top < -1 || b.left + b.width > W + 1 || b.top + b.height > H + 1) n++; });
    return n ? [n + ' object' + (n > 1 ? 's extend' : ' extends') + ' beyond the canvas edge and will be clipped in the export.'] : [];
  }
  /* Live-production destinations. OBS's default canvas is 1920×1080 and its Image source keeps PNG alpha.
     OBS has two standard uses: an overlay (transparent PNG at the top of a scene) and a full-screen graphic or map (opaque PNG at the bottom).
     Filenames carry no timestamp, so re-exporting replaces the file in place and OBS reloads the Image source automatically.
     StreamYard's published spec for overlays/backgrounds is 1280×720, JPG/PNG/GIF, under 20 MB; overlays need transparency. */
  const TARGETS = {
    obs: { label: 'OBS Studio — Overlay (1920×1080 transparent PNG)', w: 1920, h: 1080, format: 'png', alpha: 'keep', needsAlpha: true, maxCover: 0.45, suffix: '_obs-overlay', obs: 'overlay',
      howto: 'OBS overlay: Sources → + → Image → pick this file, and keep it at the TOP of the scene\'s source list so cameras, maps and full-screen graphics show through the transparent areas. It fills a 1920×1080 canvas exactly. To update it on air, export again with the same name into the same folder: OBS reloads the image automatically.' },
    'obs-full': { label: 'OBS Studio — Full-screen graphic or map (1920×1080 opaque PNG)', w: 1920, h: 1080, format: 'png', alpha: 'off', suffix: '_obs-full', obs: 'full',
      howto: 'OBS full-screen: Sources → + → Image → pick this file, and keep it at the BOTTOM of the scene\'s source list; overlays (lower thirds, source line, LIVE bug) go above it. It fills a 1920×1080 canvas exactly. To update it on air, export again with the same name into the same folder: OBS reloads the image automatically.' },
    'sy-overlay': { label: 'StreamYard — Overlay (1280×720 transparent PNG)', w: 1280, h: 720, format: 'png', alpha: 'keep', maxBytes: 20e6, needsAlpha: true, suffix: '_streamyard-overlay',
      howto: 'In StreamYard: Brand → Overlays → + → upload this file, then click it in the studio to show it over the cameras.' },
    'sy-background': { label: 'StreamYard — Background (1280×720 PNG)', w: 1280, h: 720, format: 'png', alpha: 'off', maxBytes: 20e6, suffix: '_streamyard-bg',
      howto: 'In StreamYard: Brand → Backgrounds → + → upload this file. Cameras and screen shares sit on top of it.' }
  };
  const E = NS.Export = {
    TARGETS,
    /* Export options for a destination: output fits the destination frame (exact for 16:9 canvases). */
    targetOptions(project, id) {
      const t = TARGETS[id]; if (!t) return null;
      const W = project.canvas.w, H = project.canvas.h, scale = Math.min(t.w / W, t.h / H);
      return { format: t.format, scale, transparent: t.alpha === 'keep' && !!project.canvas.bg.transparent, target: id };
    },
    /* Checks the verified file against the destination's requirements. */
    targetWarnings(project, r, id) {
      const t = TARGETS[id]; if (!t) return []; const w = [];
      if (r.w !== t.w || r.h !== t.h) w.push('This design is ' + project.canvas.w + '×' + project.canvas.h + ', not 16:9, so the file is ' + r.w + '×' + r.h + ' instead of ' + t.w + '×' + t.h + '. ' + (id === 'obs' ? 'OBS will show it unscaled; resize it in the scene if needed.' : 'StreamYard stretches overlays and backgrounds to fill the frame, so it will look distorted. Use a 1920×1080 or 1280×720 canvas.'));
      if (t.maxBytes && r.blob.size > t.maxBytes) w.push('File is ' + NS.ui.fmtBytes(r.blob.size) + '; StreamYard rejects files over 20 MB.');
      if (t.needsAlpha && !r.info.hasAlpha) w.push(t.obs ? 'This file has no transparent pixels, so as an OBS overlay it will hide everything below it in the scene (cameras, maps). Use a transparent template (e.g. Broadcast → Lower third) or choose "OBS Studio — Full-screen graphic or map" instead.'
        : 'This file has no transparent pixels, so as an overlay it will cover the cameras. Use a transparent template (e.g. Broadcast → Lower third) or export as a StreamYard background instead.');
      else if (t.maxCover && r.info.coverFraction > t.maxCover) w.push('This overlay covers ' + Math.round(r.info.coverFraction * 100) + '% of the frame, so it will hide most of the map or camera under it. Keep overlays to the edges of the frame (header, lower third, source line), or use a full-screen export.');
      return w;
    },
    sampleCount(project) { let n = 0; (function w(a) { (a || []).forEach(o => { if (o.sample) n++; w(o.objects); }); })(project.objects); return n; },
    /* Things that make a graphic unfit to air as-is: sample objects, placeholder text ("[ZONE NAME]", "HEADLINE GOES HERE"…)
       and empty date/time fields shown on the graphic. Export asks for confirmation while any remain. */
    PLACEHOLDER: /\[[^\]\n]{1,60}\]|GOES HERE|REPLACE (WITH|BEFORE)|^Enter source$|^Describe the incident$/i,
    readiness(project) {
      const out = [], f = project.fields || {}, used = new Set(), hidden = o => o.showIf && !f[o.showIf];
      const n = E.sampleCount(project); if (n) out.push(n + ' sample-content object' + (n > 1 ? 's' : '') + ' (e.g. the SAMPLE badge) still on the graphic.');
      const texts = []; (function w(a) { (a || []).forEach(o => { if (!o.sample && !hidden(o)) { if (o.fieldKey) used.add(o.fieldKey); else if (typeof o.text === 'string') texts.push(o.text); } w(o.objects); }); })(project.objects);
      const defs = project.fieldDefs || [], label = k => ((defs.find(d => d.key === k) || {}).label || k);
      const ph = [...used].filter(k => typeof f[k] === 'string' && E.PLACEHOLDER.test(f[k].trim())).map(label).concat(texts.filter(t => E.PLACEHOLDER.test(t.trim())).map(t => '"' + t.slice(0, 40) + '"'));
      if (ph.length) out.push('Placeholder text not replaced: ' + ph.slice(0, 6).join(', ') + (ph.length > 6 ? '…' : '') + '.');
      const times = defs.filter(d => d.type === 'datetime' && used.has(d.key) && !f[d.key]).map(d => d.label);
      if (times.length) out.push('Empty time field' + (times.length > 1 ? 's' : '') + ': ' + times.join(', ') + '. Incident and warning graphics need an "as of" time.');
      return out;
    },
    async render(project, o) {
      o = Object.assign({ format: 'png', scale: 1, transparent: false, quality: 0.92 }, o);
      const W = project.canvas.w, H = project.canvas.h, scale = o.scale, outW = Math.round(W * scale), outH = Math.round(H * scale);
      if (outW > MAX_SIDE || outH > MAX_SIDE || outW * outH > MAX_PIXELS) throw new Error('Output ' + outW + '×' + outH + ' exceeds this browser tool\'s limit (' + MAX_SIDE + ' px per side). Reduce the scale.');
      const sc = new fabric.StaticCanvas(null, { width: W, height: H, enableRetinaScaling: false, renderOnAddRemove: false });
      sc.__exportImages = {};
      let warnings = await loadInto(sc, project);
      warnings = warnings.concat(boundsWarnings(sc, W, H));
      for (const m of sc.getObjects().filter(x => x.type === 'MapFrame')) {
        const mw = Math.round(m.width * (m.scaleX || 1)), mh = Math.round(m.height * (m.scaleY || 1));
        // o.maps: a NS.MapRenderSession kept across frames (GIF / animation export)
        const r = o.maps ? await o.maps.render(m.id, m.mapState, mw, mh, scale) : await NS.renderMapCanvas(m.mapState, mw, mh, scale); sc.__exportImages[m.id] = r.canvas; warnings.push(...r.warnings);
      }
      const bg = project.canvas.bg, wantAlpha = !!(o.transparent && bg.transparent && o.format !== 'jpeg');
      const fill = /^#[0-9a-f]{6}$/i.test(bg.color) ? bg.color : '#0C1119';
      let blob;
      if (o.format === 'svg') {
        let svg = sc.toSVG({ width: outW + 'px', height: outH + 'px', viewBox: { x: 0, y: 0, width: W, height: H } });
        if (!(o.transparent && bg.transparent)) svg = svg.replace(/(<svg[^>]*>)/, '$1<rect width="100%" height="100%" fill="' + (bg.transparent ? '#ffffff' : fill) + '"/>');
        blob = new Blob([svg], { type: 'image/svg+xml' });
        warnings.push('SVG: text keeps its font-family names (fonts are not embedded) and each map is embedded as a raster image.');
      } else {
        const art = sc.toCanvasElement(scale), out = document.createElement('canvas'); out.width = outW; out.height = outH; const ctx = out.getContext('2d');
        if (art.width !== outW || art.height !== outH) warnings.push('Rendered ' + art.width + '×' + art.height + ', expected ' + outW + '×' + outH + '.');
        if (!wantAlpha) {
          ctx.fillStyle = bg.transparent ? (o.format === 'jpeg' ? '#ffffff' : fill) : fill; ctx.fillRect(0, 0, outW, outH);
          if (bg.transparent) warnings.push(o.format === 'jpeg' ? 'JPEG cannot be transparent; transparent areas were filled white.' : 'This design has a transparent background but "Transparent" was off: background filled with ' + fill + '.');
        }
        ctx.drawImage(art, 0, 0);
        if (o.raw) { sc.dispose(); return { canvas: out, w: outW, h: outH, warnings }; }   // frames for the GIF encoder
        blob = await new Promise(r => out.toBlob(r, o.format === 'jpeg' ? 'image/jpeg' : 'image/png', o.quality));
      }
      sc.dispose();
      if (!blob) throw new Error('The browser could not encode the image.');
      const info = await E.verify(blob, o.format, outW, outH);
      if (wantAlpha && !info.hasAlpha) warnings.push('Transparent PNG requested but no transparent pixels were found.');
      if (info.mismatch) warnings.push('Decoded size ' + info.w + '×' + info.h + ' does not match the expected ' + outW + '×' + outH + '.');
      const r = { blob, w: info.w || outW, h: info.h || outH, format: o.format, warnings, info, ext: o.format === 'jpeg' ? 'jpg' : o.format, target: o.target || null };
      warnings.push(...E.targetWarnings(project, r, o.target));
      return r;
    },
    /* Model layer the GIF can animate: the first map frame with an HRRR/GFS layer that has data. */
    gifSource(project) {
      for (const o of project.objects || []) {
        if (o.type !== 'MapFrame' || !o.mapState) continue; const st = o.mapState;
        const id = (st.layerOrder || []).find(k => st.layers[k] && st.layers[k].on && /^model-/.test(k) && st.layerData[k] && st.layerData[k].data && st.layerData[k].data.meta);
        if (id) { const meta = st.layerData[id].data.meta, M = NS.Models.MODELS[meta.model], F = NS.Models.FIELDS[meta.field]; return { id, meta, hours: (NS.Models.availableCached(meta.model, meta.run) || M.hours(meta.run)).filter(k => !(F.noF0 && k === 0)), provider: NS.Providers.find(p => p.id === id) }; }
      }
      return null;
    },
    /* A copy of the project showing another forecast hour of its model layer (same run): every map frame with that layer gets the
       hour's data, the graphic's valid-time/run fields follow (NS.syncModelFields), and city value labels ("Label cities with
       values") are re-read from that hour's grid, so numbers never stay frozen at the first hour. */
    async modelHour(project, src, fhr, min, opts) {
      min = +min || 0; const data = await src.provider.fetch({ run: src.meta.run, fhr, min, noAws: !!(opts && opts.quarter) });   // 15-minute loops: one source for every frame (no sharpness change on the hour)
      const hasValues = (project.objects || []).some(m => m.type === 'MapFrame' && m.mapState && ((m.mapState.features && m.mapState.features.features) || []).some(f => f.properties && f.properties.kind === 'value' && f.properties.valueOf === src.id));
      const fld = hasValues ? await NS.Models.loadField(src.meta.model, src.meta.field, src.meta.run, fhr, min) : null, F = NS.Models.FIELDS[src.meta.field];   // raw grid only when city values need it
      const p = JSON.parse(JSON.stringify(project));
      p.objects.forEach(m => {
        if (m.type !== 'MapFrame' || !m.mapState || !m.mapState.layerData[src.id]) return; const st = m.mapState;
        st.layers[src.id] = Object.assign({}, st.layers[src.id], { run: src.meta.run, fhr, min }); st.layerData[src.id] = { fetchedAt: Date.now(), data };
        ((st.features && st.features.features) || []).forEach(f => {
          const q = f.properties || {}; if (q.kind !== 'value' || q.valueOf !== src.id || !f.geometry) return;
          const [lon, lat] = f.geometry.coordinates, v = NS.Models.value(fld, lon, lat);
          q.label = NS.Models.fmtValue(src.meta.field, v, q.valueUnits);
          q.valueNote = String(q.valueNote || '').split(' · ')[0] + ' · ' + src.provider.describe(data);
        });
        NS.syncModelFields && NS.syncModelFields(p, st);
      });
      return p;
    },
    /* Animated GIF. With an HRRR/GFS layer: one frame per forecast hour in o.hours (same run; every map frame showing that layer
       is updated, and the graphic's valid-time/run fields follow when it tracks the model). Without one: a single frame.
       o = {scale, hours, delay (ms), hold (ms on the last frame), transparent, onProgress(text)}. Every frame is real model data;
       an hour that cannot be read stops the export with that error rather than being skipped or repeated. */
    /* How many GIF frames fit at this frame size: every frame is kept in memory as RGBA until it is encoded, so the limit is a
       pixel budget (~150 megapixels ≈ 600 MB), capped at 240 frames. 960×540 → 240 frames, 1920×1080 → 72. */
    gifMaxFrames(w, h) { return Math.max(2, Math.min(240, Math.floor(150e6 / Math.max(1, w * h)))); },
    async renderGif(project, o) {
      o = Object.assign({ scale: 0.5, delay: 500, hold: 1500 }, o); const say = o.onProgress || (() => {}); const warnings = [];
      const W = Math.round(project.canvas.w * o.scale), H = Math.round(project.canvas.h * o.scale);
      if (W * H > 4e6) throw new Error('GIF frames are limited to about 4 megapixels (' + W + '×' + H + ' requested). Use a smaller scale.');
      const src = E.gifSource(project); let hours = src && o.hours && o.hours.length ? o.hours : null;
      if (hours) {   // only hours that are published for this run (a run still being published has the first hours only)
        const av = await NS.Models.availableHours(src.meta.model, src.meta.run), cut = hours.filter(k => !av.includes(k));
        hours = hours.filter(k => av.includes(k));
        if (!hours.length) throw new Error('None of those forecast hours are published yet for the ' + NS.Models.fmtRun(src.meta.model, src.meta.run) + ' run (F' + String(av[0]).padStart(2, '0') + '–F' + String(av[av.length - 1]).padStart(2, '0') + ' are out).');
        if (cut.length) warnings.push(cut.length + ' hour(s) after F' + String(av[av.length - 1]).padStart(2, '0') + ' are not published yet for this run and were left out.');
      }
      const maxF = E.gifMaxFrames(W, H);
      if (hours && hours.length > maxF) throw new Error('This loop is ' + hours.length + ' frames, but at ' + W + '×' + H + ' a GIF can hold up to ' + maxF + '. Pick a bigger hour step, fewer hours or a smaller scale.');
      const transparent = !!(o.transparent && project.canvas.bg.transparent), frames = [];
      const steps = hours || [null], maps = new NS.MapRenderSession();   // one off-screen map for every frame: only the model field changes
      const ahead = new Map(), want = k => { if (hours && k < steps.length && !ahead.has(k)) { const pr = E.modelHour(project, src, steps[k]); pr.catch(() => {}); ahead.set(k, pr); } return ahead.get(k); };   // read the next hours while this one renders
      try {
      for (let i = 0; i < steps.length; i++) {
        if (o.signal && o.signal.aborted) throw new Error('Cancelled.');
        let p = project;
        if (hours) {
          say('Reading ' + src.provider.name + ' F' + String(steps[i]).padStart(2, '0') + ' (' + (i + 1) + '/' + steps.length + ')…');
          p = await want(i); ahead.delete(i); want(i + 1); want(i + 2);
        }
        say('Rendering frame ' + (i + 1) + ' of ' + steps.length + '…');
        if (o.onFrame) o.onFrame(i, steps.length);
        const r = await E.render(p, { raw: true, format: 'png', scale: o.scale, transparent, maps });
        if (i === 0) warnings.push(...r.warnings);
        frames.push({ data: r.canvas.getContext('2d').getImageData(0, 0, r.w, r.h).data, delay: i === steps.length - 1 && steps.length > 1 ? o.hold : o.delay });
      }
      } finally { maps.close(); ahead.forEach(pr => pr.catch(() => {})); }
      /* Transition: o.tween blended in-between frames between consecutive hours (a visual crossfade; every key frame is a real
         model hour, the in-between frames are mixes of the two hours around them, not model output). */
      let out = frames, nT = Math.max(0, Math.min(6, +o.tween || 0));
      if (hours && nT && frames.length > 1) {
        const fit = Math.max(0, Math.floor(maxF / frames.length) - 1);
        if (nT > fit) { warnings.push(fit ? 'Fewer blended frames between hours (' + fit + ' instead of ' + nT + ') so the GIF fits in memory.' : 'No crossfade: with ' + frames.length + ' hours there is no room for blended frames at this size. Use a bigger hour step or a smaller scale for a crossfade.'); nT = fit; }
        out = []; const tweenMs = Math.max(40, Math.round(o.delay * 0.6 / nT));
        frames.forEach((f, i) => {
          if (i === frames.length - 1) { out.push(f); return; }
          out.push({ data: f.data, delay: Math.max(40, o.delay - tweenMs * nT) });
          const a = f.data, b2 = frames[i + 1].data;
          for (let t = 1; t <= nT; t++) { const w = t / (nT + 1), d = new Uint8ClampedArray(a.length); for (let k = 0; k < a.length; k++) d[k] = a[k] + (b2[k] - a[k]) * w; out.push({ data: d, delay: tweenMs }); }
        });
      }
      say('Encoding GIF…'); await new Promise(r => setTimeout(r, 0));
      const blob = NS.Gif.encode(out, W, H, { transparent });
      say('Verifying GIF…');
      const v = await E.verifyGif(blob, { w: W, h: H, frames: out.length, delays: out.map(f => f.delay) });
      const info = { w: v.w, h: v.h, hasAlpha: transparent, bytes: blob.size, mismatch: v.w !== W || v.h !== H, frames: frames.length, verified: v };
      if (!v.ok) throw new Error('The GIF did not verify: ' + v.problems.join(' '));
      warnings.push('GIF uses 255 colors, so smooth gradients and photos are slightly banded.');
      if (blob.size > 15e6) warnings.push('GIF is ' + NS.ui.fmtBytes(blob.size) + '; X/Twitter limits GIFs to 15 MB. Use fewer hours or a smaller scale.');
      return { blob, w: W, h: H, format: 'gif', ext: 'gif', warnings, info, target: null, frames: frames.length, gifFrames: out.length, hours };
    },
    /* Check a produced GIF end to end: read its structure back (GIF89a, size, loops forever, one frame per frame rendered, each
       frame's time), then let the browser decode every frame (ImageDecoder, where available) so a frame that would not play shows
       up here instead of on air. */
    async verifyGif(blob, want) {
      const bytes = new Uint8Array(await blob.arrayBuffer()), g = NS.Gif.inspect(bytes), problems = [];
      if (g.error) problems.push('File structure: ' + g.error + '.');
      if (blob.type !== 'image/gif') problems.push('File type is ' + (blob.type || 'unknown') + ', not image/gif.');
      if (g.w !== want.w || g.h !== want.h) problems.push('It is ' + g.w + '×' + g.h + ', expected ' + want.w + '×' + want.h + '.');
      if (g.frames.length !== want.frames) problems.push('It has ' + g.frames.length + ' frames, expected ' + want.frames + '.');
      if (want.frames > 1 && g.loop !== 0) problems.push('It does not loop forever.');
      const off = (want.delays || []).findIndex((d, k) => g.frames[k] && Math.abs(g.frames[k].delay - Math.round(d / 10) * 10) > 10);
      if (off >= 0) problems.push('Frame ' + (off + 1) + ' lasts ' + g.frames[off].delay + ' ms, expected ' + want.delays[off] + ' ms.');
      let decoded = null;
      if (typeof ImageDecoder === 'function' && !problems.length) {
        let dec;
        try {
          dec = new ImageDecoder({ data: bytes, type: 'image/gif' }); await dec.tracks.ready; await dec.completed;
          const n = dec.tracks.selectedTrack.frameCount; decoded = 0;
          for (let k = 0; k < n; k++) { const { image } = await dec.decode({ frameIndex: k }); if (image.displayWidth !== want.w || image.displayHeight !== want.h) problems.push('Frame ' + (k + 1) + ' decodes at ' + image.displayWidth + '×' + image.displayHeight + '.'); image.close(); decoded++; }
          if (n !== want.frames) problems.push('The browser decodes ' + n + ' frames, expected ' + want.frames + '.');
        } catch (e) { problems.push('The browser could not decode frame ' + ((decoded || 0) + 1) + ': ' + e.message); }
        finally { if (dec) dec.close(); }
      }
      return { ok: !problems.length, problems, w: g.w, h: g.h, frames: g.frames.length, loop: g.loop, duration: g.duration, decoded, version: g.version };
    },
    /* Decode the produced file and check its real dimensions / transparency (not just what we asked for). */
    async verify(blob, format, w, h) {
      if (format === 'svg') return { w, h, hasAlpha: true, bytes: blob.size, mismatch: false };
      const bmp = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = Math.min(bmp.width, 512); c.height = Math.min(bmp.height, 512);
      const ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0, c.width, c.height); const d = ctx.getImageData(0, 0, c.width, c.height).data; let clear = 0, cover = 0;
      for (let i = 3; i < d.length; i += 4) { if (d[i] < 250) clear++; if (d[i] >= 128) cover++; }
      const out = { w: bmp.width, h: bmp.height, hasAlpha: clear > 0, clearFraction: clear / (d.length / 4), coverFraction: cover / (d.length / 4), bytes: blob.size, mismatch: bmp.width !== w || bmp.height !== h }; bmp.close && bmp.close(); return out;
    },
    fileName(project, r, suffix) { return (project.name || 'graphic').replace(/[^\w\-]+/g, '_') + '_' + r.w + 'x' + r.h + (TARGETS[r.target] ? TARGETS[r.target].suffix : '') + (suffix || '') + '.' + r.ext; },
    download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); },
    async record(project, r) { try { await NS.Store.put('exports', { id: NS.uid('exp'), projectId: project.id, projectName: project.name, format: r.format, w: r.w, h: r.h, bytes: r.blob.size, at: Date.now(), transparent: !!r.info.hasAlpha && r.format === 'png', target: r.target, warnings: r.warnings }); } catch (e) {} },
    /* Editable project file: project JSON + the image assets it references. */
    async projectFile(project) {
      const ids = new Set(); (function w(a) { (a || []).forEach(o => { if (o.assetId) ids.add(o.assetId); w(o.objects); }); })(project.objects);
      const assets = []; for (const id of ids) { const a = await NS.Store.get('assets', id); if (a) assets.push(a); }
      return new Blob([JSON.stringify({ format: 'newsroom-graphics-studio-project', version: 1, project, assets }, null, 1)], { type: 'application/json' });
    }
  };
})();
/* Thumbnails for project cards: re-uses cached map bitmaps (no map re-render). */
NS.Export.thumbnail = async function (project, width) {
  const W = project.canvas.w, H = project.canvas.h, sc = new fabric.StaticCanvas(null, { width: W, height: H, enableRetinaScaling: false, renderOnAddRemove: false });
  sc.__exportImages = {};
  try {
    const ls = {}; await (async () => { const data = { version: fabric.version, objects: JSON.parse(JSON.stringify(project.objects || [])) };
      const resolve = o => { if (o.type === 'image' && String(o.src).startsWith('asset:')) o.src = NS.assetCache.get(o.assetId) || ''; (o.objects || []).forEach(resolve); }; data.objects.forEach(resolve); data.objects = data.objects.filter(o => !(o.type === 'image' && !o.src));
      await new Promise(res => sc.loadFromJSON(data, res)); })();
    NS.applyFields(sc.getObjects(), project.fields || {}, project.settings || {});
    sc.getObjects().forEach(o => { if (o.type === 'MapFrame') { const e = NS.mapImages.get(o.id); if (e && e.canvas) sc.__exportImages[o.id] = e.canvas; } });
    const k = (width || 360) / W, art = sc.toCanvasElement(k), out = document.createElement('canvas'); out.width = Math.round(W * k); out.height = Math.round(H * k);
    const ctx = out.getContext('2d'), bg = project.canvas.bg;
    if (bg.transparent) { ctx.fillStyle = '#2a3140'; ctx.fillRect(0, 0, out.width, out.height); ctx.fillStyle = '#1c222c'; for (let y = 0; y < out.height; y += 16) for (let x = (y / 16) % 2 ? 0 : 16; x < out.width; x += 32) ctx.fillRect(x, y, 16, 16); } else { ctx.fillStyle = bg.color; ctx.fillRect(0, 0, out.width, out.height); }
    ctx.drawImage(art, 0, 0); return out.toDataURL('image/jpeg', 0.7);
  } catch (e) { return null; } finally { sc.dispose(); }
};
