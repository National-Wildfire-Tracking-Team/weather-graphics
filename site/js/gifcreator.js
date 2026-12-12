/* Create GIF (editor → Create GIF, or Export → GIF → Open the GIF creator): loop a graphic's HRRR / RRFS / GFS layer through
   its forecast hours, Pivotal-style.
   - Preview of the hour at the handle you last moved (a small real render of that hour, not a guess), with its valid time.
   - Frame range: two handles on the run's published hours, with hour ticks.
   - Advanced settings: speed (time per frame), pause on the last frame, image size, every Nth hour, crossfade.
   - Generate GIF (N frames): progress with Cancel; the finished GIF plays in place, is verified from the file
     (NS.Export.verifyGif) and downloads as .gif.
   Every frame is that hour's real model field (NS.Export.renderGif); nothing is interpolated except the optional crossfade. */
(function () {
  const { h, toast } = NS.ui;
  const SPEEDS = [[150, 'Very fast · 0.15 s per frame'], [250, 'Fast · 0.25 s per frame'], [400, 'Medium · 0.4 s per frame'], [600, 'Slow · 0.6 s per frame'], [1000, 'Very slow · 1 s per frame']];
  const HOLDS = [[0, 'No pause'], [500, '0.5 s'], [1500, '1.5 s'], [3000, '3 s']];
  const SIZES = [[640, 'Small'], [960, 'Medium'], [1280, 'Large'], [1920, 'Full HD']];
  const STEPS = [[1, 'Every frame'], [2, 'Every 2nd frame'], [3, 'Every 3rd frame'], [6, 'Every 6th frame']];
  const PREF = 'nwtt.gifcreator';
  const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch (e) { return {}; } };
  const sel = (id, label, opts, val) => h('select', { id, 'aria-label': label }, opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val) }, l)));

  const G = NS.GifCreator = {};
  G.open = async function (project) {
    const src = NS.Export.gifSource(project);
    if (!src) {
      await NS.ui.dialog('Create GIF', h('div', { style: 'width:460px;max-width:86vw', id: 'gcNoModel' },
        h('p', {}, 'This graphic has no HRRR / RRFS / GFS layer to animate.'),
        h('p', { class: 'hint' }, 'Add one to a map (Add → Weather data → HRRR / RRFS / GFS model data), then Create GIF loops its forecast hours. A graphic without a model layer can still be exported as a one-frame GIF from Export.')), [{ label: 'Close' }]);
      return;
    }
    const M = NS.Models, F = M.FIELDS[src.meta.field], run = src.meta.run, P = Object.assign({ speed: 400, hold: 1500, size: 960, step: 1, tween: 0 }, prefs());
    const body = h('div', { id: 'gifCreator', class: 'gc' });
    const status = h('div', { class: 'hint', id: 'gcStatus' }, 'Looking up the published hours of the ' + M.fmtRun(src.meta.model, run) + ' run…');
    body.append(status);
    let closed = false, ctl = null, objUrl = null, previewMaps = new NS.MapRenderSession(), lastBlob = null, lastResult = null;
    const done = NS.ui.dialog('Create GIF', body, [{ label: 'Close' }], { width: '780px', focus: false });
    done.then(() => { closed = true; if (ctl) ctl.abort(); previewMaps.close(); if (objUrl) URL.revokeObjectURL(objUrl); });

    let av;
    try { av = await M.availableHours(src.meta.model, run); } catch (e) { status.textContent = 'Could not read the run\'s hours: ' + e.message; status.className = 'tag err'; return; }
    const hours = av.filter(k => !(F.noF0 && k === 0));
    if (hours.length < 2) { status.textContent = 'Only ' + hours.length + ' forecast hour of this run is published so far; a GIF needs at least two.'; status.className = 'tag warn'; return; }
    status.remove();

    const valid = k => run + k * 3600000, label = k => 'F' + String(k).padStart(2, '0'), when = k => M.fmtValid(valid(k));
    let a = Math.max(0, hours.indexOf(src.meta.fhr)), b = hours.length - 1, focus = 'a';
    if (a >= b) a = 0;
    { const end = hours.findIndex(k => k > hours[a] + (src.meta.model === 'gfs' ? 72 : 18)); if (end > a + 1) b = end - 1; }

    /* ---- preview ---- */
    const img = h('img', { id: 'gcPreview', alt: 'GIF preview', class: 'gc-img' }), cap = h('div', { class: 'gc-cap', id: 'gcCaption' });
    const busy = h('div', { class: 'gc-busy', id: 'gcPreviewBusy', hidden: true }, 'Rendering ' + '…');
    const stage = h('div', { class: 'gc-stage checker' }, img, busy);
    let pvTok = 0, pvTimer = null;
    const preview = () => {
      clearTimeout(pvTimer); if (lastResult) return;
      pvTimer = setTimeout(async () => {
        const k = hours[focus === 'a' ? a : b], tok = ++pvTok; busy.hidden = false; busy.textContent = 'Rendering ' + label(k) + '…';
        try {
          const p = await NS.Export.modelHour(project, src, k), sc = Math.min(1, 640 / project.canvas.w);
          const r = await NS.Export.render(p, { raw: true, format: 'png', scale: sc, maps: previewMaps });
          if (tok !== pvTok || closed || lastResult) return;
          img.src = r.canvas.toDataURL('image/jpeg', 0.85); cap.textContent = label(k) + ' · valid ' + when(k);
        } catch (e) { if (tok === pvTok) cap.textContent = label(k) + ': ' + e.message; }
        if (tok === pvTok) busy.hidden = true;
      }, 300);
    };

    /* ---- frame range (two handles) ---- */
    const rA = h('input', { type: 'range', id: 'gcFrom', min: '0', max: String(hours.length - 1), step: '1', value: String(a), 'aria-label': 'First forecast hour' });
    const rB = h('input', { type: 'range', id: 'gcTo', min: '0', max: String(hours.length - 1), step: '1', value: String(b), 'aria-label': 'Last forecast hour' });
    const fill = h('div', { class: 'gc-fill' }), ticks = h('div', { class: 'gc-ticks', 'aria-hidden': 'true' });
    const every = [1, 3, 6, 12, 24, 48].find(n => (hours[hours.length - 1] - hours[0]) / n <= 8) || 48;
    hours.forEach((k, i) => { if (k % every === 0 || i === 0 || i === hours.length - 1) ticks.append(h('span', { style: 'left:' + (100 * i / (hours.length - 1)) + '%' }, String(k))); });
    const slider = h('div', { class: 'gc-range' }, h('div', { class: 'gc-track' }), fill, rA, rB, ticks);
    const rangeTxt = h('div', { class: 'hint', id: 'gcRange' });

    /* ---- settings ---- */
    const sSpeed = sel('gcSpeed', 'Frame duration (speed)', SPEEDS, P.speed), sHold = sel('gcHold', 'Pause on the last frame', HOLDS, P.hold);
    const sizeOpts = SIZES.filter(([w]) => w <= project.canvas.w).map(([w, l]) => [w, l + ' · ' + w + '×' + Math.round(project.canvas.h * w / project.canvas.w)]);
    const sSize = sel('gcSize', 'Image size', sizeOpts.length ? sizeOpts : [[project.canvas.w, 'Original · ' + project.canvas.w + '×' + project.canvas.h]], sizeOpts.some(o => o[0] === P.size) ? P.size : (sizeOpts[Math.min(1, sizeOpts.length - 1)] || [project.canvas.w])[0]);
    const sStep = sel('gcStep', 'Which frames', STEPS, P.step), sTween = sel('gcTween', 'Transition', [[0, 'None (cut from hour to hour)'], [2, 'Crossfade between hours']], P.tween);
    const row = (l, c, hint) => h('div', { class: 'gc-row' }, h('label', {}, l), h('div', {}, c, hint ? h('div', { class: 'hint' }, hint) : null));
    const adv = h('details', { class: 'gc-adv', id: 'gcAdvanced', open: true }, h('summary', {}, 'Advanced GIF settings'),
      row('Frame duration (speed)', sSpeed), row('Pause on last frame', sHold), row('Image size', sSize), row('Frames', sStep),
      row('Transition', sTween, 'Crossfade frames blend two real hours; they are not extra model output.'));

    /* ---- generate ---- */
    const go = h('button', { class: 'btn primary gc-go', id: 'gcGenerate' });
    const note = h('div', { class: 'hint', id: 'gcNote' });
    const prog = h('progress', { id: 'gcProgress', max: '1', value: '0', hidden: true, class: 'gc-prog' }), progTxt = h('div', { class: 'hint', id: 'gcProgressText' });
    const cancel = h('button', { class: 'btn sm', id: 'gcCancel', hidden: true, onclick: () => ctl && ctl.abort() }, 'Cancel');
    const result = h('div', { id: 'gcResult' });
    const dl = h('button', { class: 'btn primary', id: 'gcDownload', hidden: true, onclick: () => { if (!lastBlob) return; NS.Export.download(lastBlob.blob, NS.Export.fileName(project, lastBlob, '_' + label(lastBlob.hours[0]) + '-' + label(lastBlob.hours[lastBlob.hours.length - 1]))); NS.Export.record(project, lastBlob).catch(() => {}); toast('Downloaded ' + lastBlob.w + '×' + lastBlob.h + ' GIF', 'ok'); } }, 'Download GIF');
    const reset = () => { if (!lastResult) return; lastResult = null; dl.hidden = again.hidden = true; result.replaceChildren(); progTxt.textContent = ''; };   // any change after a GIF is made starts a new one
    const again = h('button', { class: 'btn', id: 'gcEdit', hidden: true, onclick: () => { reset(); draw(); preview(); } }, 'Change settings');

    const picked = () => { const lo = Math.min(a, b), hi = Math.max(a, b), st = +sStep.value; const out = []; for (let i = lo; i <= hi; i += st) out.push(hours[i]); if (out[out.length - 1] !== hours[hi]) out.push(hours[hi]); return out; };
    const size = () => { const w = +sSize.value, sc = Math.min(1, w / project.canvas.w); return { sc, w: Math.round(project.canvas.w * sc), h: Math.round(project.canvas.h * sc) }; };
    function draw() {
      if (a > b) [a, b] = [b, a];
      rA.value = String(a); rB.value = String(b);
      const n1 = hours.length - 1; fill.style.left = (100 * a / n1) + '%'; fill.style.right = (100 - 100 * b / n1) + '%';
      rangeTxt.textContent = 'Frame range: ' + label(hours[a]) + ' · ' + when(hours[a]) + ' → ' + label(hours[b]) + ' · ' + when(hours[b]);
      const n = picked().length, z = size(), max = NS.Export.gifMaxFrames(z.w, z.h), tw = +sTween.value;
      const loop = picked().length * (+sSpeed.value) + (+sHold.value ? +sHold.value - +sSpeed.value : 0);
      go.textContent = 'Generate GIF (' + n + ' frame' + (n === 1 ? '' : 's') + ')';
      const bad = n < 2 ? 'Pick at least two hours.' : n > max ? n + ' frames is more than the ' + max + ' a GIF can hold at ' + z.w + '×' + z.h + '. Choose a smaller size, fewer hours, or every 2nd / 3rd frame.' : '';
      go.disabled = !!bad || !!ctl || !!lastResult;
      note.className = bad ? 'tag warn' : 'hint'; note.style.whiteSpace = 'normal';
      note.textContent = bad || (z.w + '×' + z.h + ' · about ' + (loop / 1000).toFixed(1) + ' s per loop' + (tw ? ' (crossfades included)' : '') + ' · ' + M.fmtRun(src.meta.model, run) + ' run');
      try { localStorage.setItem(PREF, JSON.stringify({ speed: +sSpeed.value, hold: +sHold.value, size: +sSize.value, step: +sStep.value, tween: +sTween.value })); } catch (e) {}
    }
    rA.oninput = () => { if (ctl) { rA.value = String(a); return; } reset(); a = +rA.value; if (a > b) { b = a; } focus = 'a'; draw(); preview(); };
    rB.oninput = () => { if (ctl) { rB.value = String(b); return; } reset(); b = +rB.value; if (b < a) { a = b; } focus = 'b'; draw(); preview(); };
    [sSpeed, sHold, sSize, sStep, sTween].forEach(s => s.onchange = () => { const had = !!lastResult; reset(); draw(); if (had) preview(); });

    go.onclick = async () => {
      ctl = new AbortController(); draw(); clearTimeout(pvTimer); pvTok++;
      prog.hidden = false; cancel.hidden = false; prog.value = 0; progTxt.textContent = 'Starting…'; result.replaceChildren();
      const hrs = picked(), z = size(), t0 = performance.now();
      try {
        const r = await NS.Export.renderGif(project, { scale: z.sc, hours: hrs, delay: +sSpeed.value, hold: +sHold.value || +sSpeed.value, tween: +sTween.value, signal: ctl.signal,
          onFrame: (i, n) => { prog.value = i / (n + 1); }, onProgress: t => { progTxt.textContent = t; } });
        if (closed) return;
        lastBlob = r; lastResult = r; prog.value = 1;
        if (objUrl) URL.revokeObjectURL(objUrl); objUrl = URL.createObjectURL(r.blob); img.src = objUrl; busy.hidden = true;
        const v = r.info.verified, secs = ((performance.now() - t0) / 1000).toFixed(0);
        cap.textContent = 'Playing the GIF: ' + label(r.hours[0]) + ' → ' + label(r.hours[r.hours.length - 1]) + ' · ' + (v.duration / 1000).toFixed(1) + ' s per loop, loops forever';
        progTxt.textContent = 'Done in ' + secs + ' s.';
        result.replaceChildren(h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          h('span', { class: 'tag ok' }, r.w + ' × ' + r.h + ' px'), h('span', { class: 'tag' }, 'GIF · ' + NS.ui.fmtBytes(r.blob.size)),
          h('span', { class: 'tag ok', id: 'gcVerified' }, 'Verified: ' + v.frames + ' frames' + (v.decoded != null ? ' decoded' : '') + ' · loops forever')),
          ...r.warnings.filter(w => !/255 colors/.test(w)).map(w => h('div', { class: 'tag warn', style: 'display:block;margin-top:4px;white-space:normal' }, w)));
        dl.hidden = again.hidden = false;
      } catch (e) {
        if (!closed) { progTxt.textContent = ''; result.replaceChildren(h('div', { class: 'tag err', id: 'gcError', style: 'display:block;white-space:normal' }, ctl.signal.aborted ? 'Cancelled.' : 'Could not make the GIF: ' + e.message)); }
      } finally { ctl = null; prog.hidden = true; cancel.hidden = true; if (!closed) { draw(); if (!lastResult) preview(); } }
    };

    body.append(stage, cap, rangeTxt, slider, adv, h('div', { class: 'gc-actions' }, go, cancel, dl, again), prog, progTxt, note, result);
    draw(); preview();
    return done;
  };
})();
