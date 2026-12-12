/* Animations (sidebar → Animations, #/animate, #/animate/<id>): combine saved graphics into one video or GIF, e.g. an alert
   graphic, then an HRRR loop through the alert window. A scene is either
     - a still graphic shown for N seconds, or
     - a model loop: a graphic with an HRRR/GFS map layer played through forecast hours of the layer's run (every frame is
       that hour's real model field; city value labels and the valid-time/run fields are redone per hour, see
       NS.Export.modelHour), optionally blended from hour to hour (a visual crossfade, not model output).
   Scenes can cut or fade into each other. Export: MP4 (H.264 via WebCodecs + mp4-muxer, the format X/YouTube/OBS take) or GIF.
   Sequences are stored in this browser (IndexedDB "settings" store, ids "seq_…"), like local projects. */
(function () {
  const { h, toast } = NS.ui;
  const MUXER = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.js';
  const SIZES = { '1920x1080': [1920, 1080], '1280x720': [1280, 720] }, GIF_SIZES = { '960x540': [960, 540], '640x360': [640, 360] };
  const S = NS.Sequence = {};

  /* ---------- storage ---------- */
  S.all = async () => (await NS.Store.all('settings').catch(() => [])).filter(x => /^seq_/.test(x.id)).sort((a, b) => b.updated - a.updated);
  S.get = id => NS.Store.get('settings', id);
  S.save = seq => { seq.updated = Date.now(); return NS.Store.put('settings', JSON.parse(JSON.stringify(seq))); };
  S.create = name => ({ id: 'seq_' + NS.uid('a'), name: name || 'Untitled animation', size: '1920x1080', format: 'mp4', gifSize: '960x540', scenes: [], created: Date.now(), updated: Date.now() });
  /* A new scene for a project: a model loop when it has an HRRR/GFS layer, otherwise a still. */
  S.sceneFor = p => {
    const src = NS.Export.gifSource(p);
    if (!src) return { projectId: p.id, kind: 'still', hold: 3, transition: 'fade' };
    const step = src.meta.model === 'gfs' ? 3 : 1, last = src.hours[src.hours.length - 1];
    return { projectId: p.id, kind: 'loop', from: src.meta.fhr, to: Math.min(last, src.meta.fhr + (src.meta.model === 'gfs' ? 48 : 12)), step, frame: 0.6, holdLast: 1.5, blend: true, transition: 'fade', quarter: NS.Models.subhOk(src.meta.model, src.meta.field) };
  };

  /* ---------- timeline ---------- */
  async function loadProject(id) { const p = await NS.Store.get('projects', id); if (!p) throw new Error('A graphic used in this animation was deleted. Remove that scene.'); return p; }
  /* Render a project into a W x H canvas (letterboxed on black if its shape differs). */
  async function frameOf(p, W, H, maps) {
    const k = Math.min(W / p.canvas.w, H / p.canvas.h), r = await NS.Export.render(p, { raw: true, format: 'png', scale: k, maps });
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H); x.drawImage(r.canvas, Math.round((W - r.w) / 2), Math.round((H - r.h) / 2)); return { canvas: c, warnings: r.warnings };
  }
  async function loopHours(p, sc) {
    const src = NS.Export.gifSource(p); if (!src) return { src: null, hours: [] };
    const av = await NS.Models.availableHours(src.meta.model, src.meta.run), F = NS.Models.FIELDS[src.meta.field], a = Math.min(sc.from, sc.to), b = Math.max(sc.from, sc.to);
    const hours = av.filter(k => !(F.noF0 && k === 0) && k >= a && k <= b && (k - a) % (sc.step || 1) === 0);
    // 15-minute steps (HRRR sub-hourly, real model output): k:00, k:15, k:30, k:45 between consecutive hours of step 1
    const quarter = sc.quarter !== false && (sc.step || 1) === 1 && NS.Models.subhOk(src.meta.model, src.meta.field);
    const steps = []; hours.forEach((k, i) => { steps.push({ fhr: k, min: 0 }); if (quarter && i < hours.length - 1 && hours[i + 1] === k + 1) [15, 30, 45].forEach(m => steps.push({ fhr: k, min: m })); });
    return { src, hours, steps, quarter, cut: src.hours.filter(k => k >= a && k <= b && (k - a) % (sc.step || 1) === 0 && !av.includes(k)) };
  }
  /* Walks the scenes and feeds the sink: sink.fade(from, to, ms) then sink.hold(canvas, ms) for every key frame. */
  async function run(seq, W, H, sink, say) {
    if (!seq.scenes.length) throw new Error('Add at least one graphic.');
    let prev = null; const warnings = [], maps = new NS.MapRenderSession();   // a loop's frames reuse one off-screen map
    try {
    for (let i = 0; i < seq.scenes.length; i++) {
      const sc = seq.scenes[i], p = await loadProject(sc.projectId), sceneFade = i && sc.transition === 'fade' ? 500 : 0;
      if (sc.kind === 'loop') {
        const { src, hours, steps, quarter, cut } = await loopHours(p, sc);
        if (!src) throw new Error('"' + p.name + '" no longer has an HRRR / RRFS / GFS layer; make it a still scene.');
        if (!hours.length) throw new Error('"' + p.name + '": none of the chosen forecast hours are published for the ' + NS.Models.fmtRun(src.meta.model, src.meta.run) + ' run.');
        if (cut.length) warnings.push('"' + p.name + '": ' + cut.length + ' hour(s) not published yet were left out.');
        for (let j = 0; j < steps.length; j++) {
          const s0 = steps[j];
          say('Scene ' + (i + 1) + ' · ' + src.provider.name + ' ' + NS.Models.stepLabel(s0.fhr, s0.min) + ' (' + (j + 1) + '/' + steps.length + ')…');
          const f = await frameOf(await NS.Export.modelHour(p, src, s0.fhr, s0.min, { quarter }), W, H, maps); if (!j && !i) warnings.push(...f.warnings);
          const T = sc.frame * 1000 / (quarter ? 4 : 1), fade = j ? (sc.blend ? Math.round(T * 0.6) : 0) : sceneFade;   // same time per hour either way
          if (prev && fade) await sink.fade(prev, f.canvas, fade);
          await sink.hold(f.canvas, j === steps.length - 1 ? sc.holdLast * 1000 : Math.max(40, T - (j && sc.blend ? fade : 0)));
          prev = f.canvas;
        }
      } else {
        say('Scene ' + (i + 1) + ' · rendering "' + p.name + '"…');
        const f = await frameOf(p, W, H); if (!i) warnings.push(...f.warnings);
        if (prev && sceneFade) await sink.fade(prev, f.canvas, sceneFade);
        await sink.hold(f.canvas, sc.hold * 1000); prev = f.canvas;
      }
    }
    } finally { maps.close(); }
    return warnings;
  }
  const blend = (W, H) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); return (a, b, w) => { x.globalAlpha = 1; x.drawImage(a, 0, 0); x.globalAlpha = w; x.drawImage(b, 0, 0); x.globalAlpha = 1; return c; }; };

  let muxerP = null;
  const loadMuxer = () => muxerP || (muxerP = new Promise((res, rej) => { if (window.Mp4Muxer) return res(window.Mp4Muxer); const sc = document.createElement('script'); sc.src = MUXER; sc.onload = () => window.Mp4Muxer ? res(window.Mp4Muxer) : rej(new Error('MP4 library did not load.')); sc.onerror = () => { muxerP = null; rej(new Error('Could not load the MP4 library (cdn.jsdelivr.net).')); }; document.head.append(sc); }));
  S.mp4Supported = async (W, H) => {
    if (!window.VideoEncoder || !window.VideoFrame) return null;
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42E01F']) { try { const r = await VideoEncoder.isConfigSupported({ codec, width: W, height: H, bitrate: 8e6, framerate: 30 }); if (r.supported) return codec; } catch (e) {} }
    return null;
  };
  /* MP4: 30 fps H.264, a key frame every 2 s, encoded as the frames are made (no whole video in memory). */
  S.exportMp4 = async (seq, W, H, say) => {
    const codec = await S.mp4Supported(W, H); if (!codec) throw new Error('This browser cannot encode MP4 video (needs Chrome or Edge with WebCodecs). Export a GIF instead.');
    const M = await loadMuxer(), fps = 30, mux = new M.Muxer({ target: new M.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: fps }, fastStart: 'in-memory' });
    let err = null, n = 0; const enc = new VideoEncoder({ output: (chunk, meta) => mux.addVideoChunk(chunk, meta), error: e => { err = e; } });
    enc.configure({ codec, width: W, height: H, bitrate: W >= 1920 ? 12e6 : 6e6, framerate: fps, avc: { format: 'avc' } });
    const mix = blend(W, H);
    const emit = async c => { if (err) throw err; const fr = new VideoFrame(c, { timestamp: Math.round(n * 1e6 / fps), duration: Math.round(1e6 / fps) }); enc.encode(fr, { keyFrame: n % (fps * 2) === 0 }); fr.close(); n++; if (enc.encodeQueueSize > 8) await new Promise(r => enc.addEventListener('dequeue', r, { once: true })); };
    const sink = { async hold(c, ms) { const k = Math.max(1, Math.round(ms / 1000 * fps)); for (let i = 0; i < k; i++) await emit(c); },
      async fade(a, b, ms) { const k = Math.max(1, Math.round(ms / 1000 * fps)); for (let i = 1; i <= k; i++) await emit(mix(a, b, i / (k + 1))); } };
    const warnings = await run(seq, W, H, sink, say);
    say('Finishing the MP4…'); await enc.flush(); if (err) throw err; enc.close(); mux.finalize();
    return { blob: new Blob([mux.target.buffer], { type: 'video/mp4' }), w: W, h: H, format: 'mp4', ext: 'mp4', seconds: n / fps, frames: n, warnings };
  };
  /* GIF: one frame per key frame (its own delay) plus a few blended frames per fade. */
  S.exportGif = async (seq, W, H, say) => {
    const frames = [], mix = blend(W, H), data = c => c.getContext('2d').getImageData(0, 0, W, H).data; let ms = 0;
    const sink = { async hold(c, t) { frames.push({ data: data(c), delay: t }); ms += t; },
      async fade(a, b, t) { const k = Math.max(1, Math.min(5, Math.round(t / 90))); for (let i = 1; i <= k; i++) { const m = mix(a, b, i / (k + 1)); frames.push({ data: new Uint8ClampedArray(m.getContext('2d').getImageData(0, 0, W, H).data), delay: Math.max(40, t / k) }); } ms += t; } };
    const warnings = await run(seq, W, H, sink, say);
    if (frames.length > 400) throw new Error('This animation would be ' + frames.length + ' GIF frames; export MP4, or use fewer hours.');
    say('Encoding GIF (' + frames.length + ' frames)…'); await new Promise(r => setTimeout(r, 0));
    const blob = NS.Gif.encode(frames, W, H, {});
    say('Verifying GIF…');
    const verified = await NS.Export.verifyGif(blob, { w: W, h: H, frames: frames.length, delays: frames.map(f => f.delay) });
    if (!verified.ok) throw new Error('The GIF did not verify: ' + verified.problems.join(' '));
    if (blob.size > 15e6) warnings.push('GIF is ' + NS.ui.fmtBytes(blob.size) + '; X limits GIFs to 15 MB. Export MP4 instead.');
    return { blob, w: W, h: H, format: 'gif', ext: 'gif', seconds: ms / 1000, frames: frames.length, warnings, verified };
  };
  S.duration = async seq => {
    let t = 0;
    for (const [i, sc] of seq.scenes.entries()) {
      const fade = i && sc.transition === 'fade' ? 0.5 : 0;
      if (sc.kind === 'loop') { const p = await NS.Store.get('projects', sc.projectId).catch(() => null); const n = p ? (await loopHours(p, sc).catch(() => ({ hours: [] }))).hours.length : 0; t += fade + Math.max(0, n - 1) * sc.frame + (n > 1 && sc.blend ? sc.frame * 0.6 : 0) + (n ? sc.holdLast : 0); }
      else t += fade + sc.hold;
    }
    return t;
  };

  /* ---------- views ---------- */
  S.view = async arg => arg ? editor(arg) : list();
  async function list() {
    const root = h('div', {}, h('h1', {}, 'Animations'), h('p', { class: 'sub' }, 'Combine graphics into one video or GIF: for example the alert graphic, then an HRRR loop through the alert window. Export MP4 for X, YouTube or OBS, or a GIF. Animations are saved in this browser.'));
    root.append(h('div', { class: 'bar' }, h('button', { class: 'btn primary', id: 'seqNew', onclick: async () => { const s = S.create(); await S.save(s); location.hash = '#/animate/' + s.id; } }, 'New animation')));
    const all = await S.all();
    root.append(all.length ? h('div', { class: 'grid', id: 'seqGrid' }, await Promise.all(all.map(async s => {
      const first = s.scenes[0] && await NS.Store.get('projects', s.scenes[0].projectId).catch(() => null);
      return h('div', { class: 'tile' }, h('a', { href: '#/animate/' + s.id, style: 'display:block;text-decoration:none;color:inherit' }, h('div', { class: 'thumb', style: first && first.thumb ? 'background-image:url(' + first.thumb + ')' : '' }, first ? '' : 'No scenes yet'),
        h('div', { class: 'meta' }, h('b', {}, s.name), h('span', {}, s.scenes.length + ' scene' + (s.scenes.length === 1 ? '' : 's') + ' · edited ' + NS.ui.fmtDate(s.updated)))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => location.hash = '#/animate/' + s.id }, 'Open'),
          h('button', { class: 'btn sm danger', onclick: async () => { if (await NS.ui.confirm('Delete animation', 'Delete "' + s.name + '"? The graphics it uses are not deleted.', 'Delete', true)) { await NS.Store.del('settings', s.id); NS.App.render(); } } }, 'Delete')));
    }))) : h('div', { class: 'empty', id: 'seqEmpty' }, h('b', {}, 'No animations yet.'), h('ol', { style: 'margin:8px 0 0;padding-left:20px;line-height:1.7' },
      h('li', {}, 'Make the graphics you want to play: e.g. an ', h('a', { href: '#/data/alerts' }, 'NWS alert graphic'), ' and an ', h('a', { href: '#/data/models' }, 'HRRR / RRFS / GFS forecast map'), ' (a forecast map plays as a loop through its hours).'),
      h('li', {}, 'Press New animation and add them as scenes, or press Animate in a graphic\'s top bar.'),
      h('li', {}, 'Render an MP4 (X, YouTube, OBS) or a GIF and download it.'))));
    return root;
  }

  async function editor(id) {
    const seq = await S.get(id); if (!seq) { location.hash = '#/animate'; return h('div'); }
    const projects = (await NS.Store.all('projects').catch(() => [])).sort((a, b) => b.updated - a.updated), byId = new Map(projects.map(p => [p.id, p]));
    const root = h('div', { id: 'seqEditor' }), body = h('div', {}), out = h('div', { id: 'seqOut', style: 'margin-top:12px' });
    let busy = false, objUrl = null, last = null, dragFrom = null;
    const save = async () => { try { await S.save(seq); } catch (e) { toast('Could not save: ' + e.message, 'err'); } };
    const num = (v, min, max, step, fn, label, id) => h('input', { type: 'number', value: v, min, max, step, 'aria-label': label, id, style: 'width:70px', onchange: e => { const x = +e.target.value; if (x >= min && x <= max) { fn(x); save(); drawTotal(); } } });
    const total = h('span', { class: 'tag', id: 'seqTotal' }), drawTotal = async () => { total.textContent = 'Length about ' + (await S.duration(seq)).toFixed(1) + ' s'; };
    root.append(h('div', { class: 'row', style: 'margin-bottom:6px' }, h('a', { href: '#/animate', class: 'btn sm' }, '← Animations'),
      h('input', { type: 'text', id: 'seqName', value: seq.name, 'aria-label': 'Animation name', style: 'font:700 22px var(--font-display);min-width:320px', onchange: e => { seq.name = e.target.value.trim() || 'Untitled animation'; save(); } })),
      h('p', { class: 'hint' }, 'Scenes play top to bottom (drag a scene to move it). A graphic with an HRRR / RRFS / GFS map layer becomes a model loop: it plays the chosen forecast hours of its run, and city values, valid time and the color bar update every hour. To show alert outlines over the model field, add the NWS alert layer with "Outline only" in that graphic\'s Map Studio.'),
      body, out);

    async function draw() {
      body.innerHTML = '';
      const list = h('div', { id: 'seqScenes', style: 'display:flex;flex-direction:column;gap:8px;max-width:980px' });
      for (const [i, sc] of seq.scenes.entries()) {
        const p = byId.get(sc.projectId), card = h('div', { class: 'tile', 'data-scene': i, style: 'flex-direction:row;gap:12px;padding:10px;align-items:flex-start' });
        card.append(h('div', { class: 'thumb', style: 'width:200px;height:112px;flex:none;' + (p && p.thumb ? 'background-image:url(' + p.thumb + ')' : '') }, p ? '' : 'Graphic deleted'));
        const info = h('div', { style: 'flex:1;display:flex;flex-direction:column;gap:6px' });
        info.append(h('div', { class: 'row' }, h('b', {}, (i + 1) + '. ' + (p ? p.name : 'Missing graphic')), h('span', { class: 'tag' + (sc.kind === 'loop' ? ' ok' : '') }, sc.kind === 'loop' ? 'Model loop' : 'Still'),
          p ? h('a', { href: '#/edit/' + p.id, class: 'hint' }, 'Edit graphic') : null));
        if (sc.kind === 'loop' && p) {
          const lh = await loopHours(p, sc).catch(() => ({ src: null, hours: [] })), src = lh.src;
          if (src) {
            const opts = sel => src.hours.map(k => h('option', { value: k, selected: k === sel }, 'F' + String(k).padStart(2, '0') + ' · ' + NS.Models.fmtValid(src.meta.run + k * 3600000)));
            info.append(h('div', { class: 'row hint' }, NS.Models.fmtRun(src.meta.model, src.meta.run) + ' · ' + src.provider.name + ' · hours ',
              h('select', { 'aria-label': 'First hour', 'data-from': i, onchange: e => { sc.from = +e.target.value; save(); draw(); } }, opts(sc.from)), ' to ',
              h('select', { 'aria-label': 'Last hour', 'data-to': i, onchange: e => { sc.to = +e.target.value; save(); draw(); } }, opts(sc.to)),
              h('select', { 'aria-label': 'Hour step', onchange: e => { sc.step = +e.target.value; save(); draw(); } }, [1, 2, 3, 6].map(v => h('option', { value: v, selected: v === sc.step }, 'every ' + v + ' h'))),
              h('span', { class: 'tag' + (lh.hours.length ? '' : ' err') }, lh.hours.length + ' hours' + (lh.cut && lh.cut.length ? ' (' + lh.cut.length + ' not out yet)' : ''))));
            const canQ = NS.Models.subhOk(src.meta.model, src.meta.field);
            info.append(h('div', { class: 'row hint' }, 'Steps ', h('select', { 'aria-label': 'Steps', 'data-quarter': i, disabled: !canQ || (sc.step || 1) !== 1, title: canQ ? 'HRRR also publishes real 15-minute output for this field' : 'Only HRRR gusts, simulated radar and temperature have 15-minute output', onchange: e => { sc.quarter = e.target.value === '15'; save(); draw(); } },
              [['60', 'every hour'], ['15', 'every 15 minutes (smoother)']].map(([v, l]) => h('option', { value: v, selected: (sc.quarter !== false && canQ && (sc.step || 1) === 1) ? v === '15' : v === '60' }, l))),
              lh.quarter ? h('span', { class: 'tag ok' }, lh.steps.length + ' frames, real 15-minute HRRR output') : null));
            info.append(h('div', { class: 'row hint' }, 'Each hour ', num(sc.frame, 0.15, 5, 0.05, v => sc.frame = v, 'Seconds per hour'), ' s · hold last ', num(sc.holdLast, 0, 15, 0.5, v => sc.holdLast = v, 'Hold last hour'), ' s · ',
              h('label', {}, h('input', { type: 'checkbox', checked: sc.blend, onchange: e => { sc.blend = e.target.checked; save(); drawTotal(); } }), ' blend hours (crossfade)')));
          } else info.append(h('div', { class: 'tag err' }, 'This graphic no longer has an HRRR / RRFS / GFS layer.'));
        } else if (p) info.append(h('div', { class: 'row hint' }, 'Show for ', num(sc.hold, 0.5, 60, 0.5, v => sc.hold = v, 'Seconds on screen', 'seqHold' + i), ' s'));
        if (i) info.append(h('div', { class: 'row hint' }, 'Into this scene: ', h('select', { 'aria-label': 'Transition', onchange: e => { sc.transition = e.target.value; save(); drawTotal(); } }, [['fade', 'Fade (0.5 s)'], ['cut', 'Cut']].map(([v, l]) => h('option', { value: v, selected: v === sc.transition }, l)))));
        const move = d => { const j = i + d; if (j < 0 || j >= seq.scenes.length) return; [seq.scenes[i], seq.scenes[j]] = [seq.scenes[j], seq.scenes[i]]; save(); draw(); };
        card.append(info, h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, h('button', { class: 'btn sm', 'aria-label': 'Move up', disabled: !i, onclick: () => move(-1) }, '↑'), h('button', { class: 'btn sm', 'aria-label': 'Move down', disabled: i === seq.scenes.length - 1, onclick: () => move(1) }, '↓'),
          h('button', { class: 'btn sm danger', 'aria-label': 'Remove scene', onclick: () => { seq.scenes.splice(i, 1); save(); draw(); } }, '✕')));
        card.draggable = true; card.title = 'Drag to change the order';
        card.addEventListener('dragstart', e => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; card.style.opacity = '.5'; });
        card.addEventListener('dragend', () => { card.style.opacity = ''; list.querySelectorAll('[data-scene]').forEach(c => c.classList.remove('dropto')); });
        card.addEventListener('dragover', e => { if (dragFrom == null) return; e.preventDefault(); list.querySelectorAll('[data-scene]').forEach(c => c.classList.toggle('dropto', c === card)); });
        card.addEventListener('drop', e => { e.preventDefault(); if (dragFrom == null || dragFrom === i) return; const [m] = seq.scenes.splice(dragFrom, 1); seq.scenes.splice(i, 0, m); dragFrom = null; save(); draw(); });
        list.append(card);
      }
      if (!seq.scenes.length) list.append(h('div', { class: 'empty' }, 'No scenes yet. Press "+ Add graphics" below to pick saved graphics: an alert graphic, an HRRR / RRFS / GFS forecast map (plays as a loop), a title card…', projects.length ? null : makeFirst()));
      body.append(list, h('div', { class: 'row', style: 'margin:10px 0' }, h('button', { class: 'btn' + (seq.scenes.length ? '' : ' primary'), id: 'seqAdd', onclick: addDialog }, '+ Add graphics'), total));
      const fmt = h('select', { id: 'seqFormat', 'aria-label': 'Format', onchange: e => { seq.format = e.target.value; save(); draw(); } }, [['mp4', 'MP4 video (X, YouTube, OBS)'], ['gif', 'GIF']].map(([v, l]) => h('option', { value: v, selected: v === seq.format }, l)));
      const size = seq.format === 'gif' ? h('select', { id: 'seqSize', 'aria-label': 'Size', onchange: e => { seq.gifSize = e.target.value; save(); } }, Object.keys(GIF_SIZES).map(k => h('option', { value: k, selected: k === seq.gifSize }, k.replace('x', ' × '))))
        : h('select', { id: 'seqSize', 'aria-label': 'Size', onchange: e => { seq.size = e.target.value; save(); } }, Object.keys(SIZES).map(k => h('option', { value: k, selected: k === seq.size }, k.replace('x', ' × '))));
      body.append(h('h2', {}, 'Export'), h('div', { class: 'row' }, fmt, size,
        h('button', { class: 'btn', id: 'seqPreview', disabled: busy || !seq.scenes.length, onclick: () => go(true) }, 'Quick preview'),
        h('button', { class: 'btn primary', id: 'seqExport', disabled: busy || !seq.scenes.length, onclick: () => go(false) }, busy ? 'Working…' : 'Render ' + (seq.format === 'gif' ? 'GIF' : 'MP4'))),
        h('p', { class: 'hint' }, 'Rendering happens in this browser: one image per still scene and one per forecast hour, read from NOAA on AWS. Model hours from the same run as each graphic are used. MP4 needs Chrome or Edge.'));
      drawTotal();
    }
    const makeFirst = () => h('div', { class: 'row', style: 'margin-top:6px' }, h('span', { class: 'hint' }, 'Make one:'),
      [['HRRR / RRFS / GFS forecast map (loop)', '#/data/models'], ['NWS alert graphic', '#/data/alerts'], ["Today's risk map", '#/data/today'], ['From a template', '#/templates/all']].map(([l, href]) => h('a', { class: 'btn sm', href }, l)));
    async function addDialog() {
      if (!projects.length) { await NS.ui.dialog('Add a graphic', h('div', { style: 'max-width:520px' }, h('p', {}, 'Scenes are graphics you have saved, and there are none in this browser yet. Make one, then come back here (this animation is saved).'), makeFirst())); return; }
      /* Pick one or several (click to tick, in the order they should play); double-click adds just that one. */
      const picks = []; let dlgEl = null;
      const mark = () => { grid.querySelectorAll('.tile').forEach(t => { const n = picks.findIndex(p => p.id === t.dataset.pick); t.style.outline = n >= 0 ? '2px solid var(--accent)' : ''; t.querySelector('.picknum').textContent = n >= 0 ? n + 1 : ''; t.querySelector('.picknum').hidden = n < 0; });
        const b = dlgEl && [...dlgEl.querySelectorAll('.dlgfoot .btn.primary')].pop(); if (b) { b.textContent = picks.length > 1 ? 'Add ' + picks.length + ' graphics' : 'Add'; b.disabled = !picks.length; } };
      const grid = h('div', { class: 'grid', style: 'max-height:56vh;overflow:auto;grid-template-columns:repeat(auto-fill,minmax(180px,1fr))' }, projects.map(p => {
        const src = NS.Export.gifSource(p);
        return h('button', { class: 'tile', 'data-pick': p.id, 'data-name': p.name.toLowerCase(), style: 'cursor:pointer;text-align:left;position:relative',
          onclick: () => { const n = picks.findIndex(x => x.id === p.id); n >= 0 ? picks.splice(n, 1) : picks.push(p); mark(); },
          ondblclick: () => { picks.length = 0; picks.push(p); mark(); const b = dlgEl && [...dlgEl.querySelectorAll('.dlgfoot .btn.primary')].pop(); if (b) b.click(); } },
          h('span', { class: 'picknum', hidden: true }), h('div', { class: 'thumb', style: p.thumb ? 'background-image:url(' + p.thumb + ')' : '' }), h('div', { class: 'meta' }, h('b', {}, p.name), h('span', {}, src ? 'Model loop · ' + src.provider.name : 'Still')));
      }));
      const find = h('input', { type: 'search', id: 'seqPickFind', placeholder: 'Find a graphic…', style: 'width:100%;margin-bottom:8px', oninput: e => { const t = e.target.value.trim().toLowerCase(); grid.querySelectorAll('.tile').forEach(x => { x.style.display = !t || x.dataset.name.includes(t) ? '' : 'none'; }); } });
      const r = await NS.ui.dialog('Add graphics', h('div', { style: 'width:760px;max-width:86vw' }, h('p', { class: 'hint', style: 'margin-top:0' }, 'Click to pick one or more, in playing order. Double-click to add one straight away.'), find, grid),
        [{ label: 'Cancel', value: null }, { label: 'Add', primary: true, disabled: true, onclick: () => picks.length ? 'ok' : false }], { onOpen: d => { dlgEl = d; mark(); } });
      if (r !== 'ok' || !picks.length) return;
      for (const pk of picks) { const sc = S.sceneFor(pk); if (!seq.scenes.length) sc.transition = 'cut'; seq.scenes.push(sc); }
      await save(); draw();
    }
    async function go(preview) {
      if (busy) return;
      const issues = []; for (const sc of seq.scenes) { const p = byId.get(sc.projectId); if (p) NS.Export.readiness(p).forEach(t => issues.push('"' + p.name + '": ' + t)); }
      if (!preview && issues.length && !(await NS.ui.dialog('Graphic not ready to air', h('div', { style: 'max-width:540px' }, h('p', {}, 'Some graphics still have content to check before air:'), h('ul', {}, issues.slice(0, 10).map(t => h('li', {}, t)))), [{ label: 'Cancel', value: false }, { label: 'Render anyway', value: true, danger: true }]))) return;
      busy = true; draw(); const say = t => { out.replaceChildren(h('div', { class: 'hint', id: 'seqProgress' }, t)); };
      try {
        const gif = seq.format === 'gif', [W, H] = preview ? (gif ? [480, 270] : [640, 360]) : gif ? GIF_SIZES[seq.gifSize] : SIZES[seq.size];
        const r = gif ? await S.exportGif(seq, W, H, say) : await S.exportMp4(seq, W, H, say); last = r;
        if (objUrl) URL.revokeObjectURL(objUrl); objUrl = URL.createObjectURL(r.blob);
        const media = gif ? h('img', { src: objUrl, alt: 'Animation preview', style: 'max-width:100%;max-height:60vh;display:block' }) : h('video', { src: objUrl, controls: true, autoplay: true, loop: true, muted: true, playsinline: true, style: 'max-width:100%;max-height:60vh;display:block;background:#000' });
        out.replaceChildren(h('div', { class: 'row', id: 'seqResult' }, h('span', { class: 'tag ok' }, r.w + ' × ' + r.h), h('span', { class: 'tag' }, r.format.toUpperCase() + ' · ' + r.seconds.toFixed(1) + ' s · ' + NS.ui.fmtBytes(r.blob.size)), r.verified ? h('span', { class: 'tag ok', id: 'seqVerified' }, 'Verified: ' + r.verified.frames + ' frames' + (r.verified.decoded != null ? ' decoded' : '') + ' · loops forever') : null, preview ? h('span', { class: 'tag' }, 'Preview size') : null,
          !preview ? h('button', { class: 'btn primary', id: 'seqDownload', onclick: () => NS.Export.download(r.blob, (seq.name || 'animation').replace(/[^\w-]+/g, '_') + '_' + r.w + 'x' + r.h + '.' + r.ext) }, 'Download') : null),
          ...r.warnings.map(w => h('div', { class: 'tag warn', style: 'display:block;margin-top:4px;white-space:normal' }, w)), h('div', { style: 'margin-top:8px' }, media));
      } catch (e) { out.replaceChildren(h('div', { class: 'tag err', style: 'display:block;white-space:normal' }, 'Could not render: ' + e.message)); }
      busy = false; draw();
    }
    window.addEventListener('hashchange', function off() { if (objUrl) URL.revokeObjectURL(objUrl); window.removeEventListener('hashchange', off); });
    await draw();
    return root;
  }

  /* Editor → "Animate": add this graphic to an animation (existing or new). */
  S.addProject = async p => {
    const all = await S.all(), sel = h('select', { id: 'seqPick', 'aria-label': 'Animation' }, h('option', { value: '' }, '+ New animation'), all.map(s => h('option', { value: s.id }, s.name + ' (' + s.scenes.length + ' scenes)')));
    const r = await NS.ui.dialog('Add to an animation', h('div', { style: 'width:420px' }, h('p', { class: 'hint' }, 'Adds "' + p.name + '" as a scene' + (NS.Export.gifSource(p) ? ' (model loop: it has an HRRR / RRFS / GFS layer)' : ' (still)') + '.'), sel), [{ label: 'Cancel', value: null }, { label: 'Add and open', primary: true, value: 'ok' }]);
    if (r !== 'ok') return;
    const seq = sel.value ? await S.get(sel.value) : S.create(p.name + ' animation'), sc = S.sceneFor(p); if (!seq.scenes.length) sc.transition = 'cut';
    seq.scenes.push(sc); await S.save(seq); location.hash = '#/animate/' + seq.id;
  };
})();
