/* Export / preview dialog: renders from the saved project, verifies the decoded file, then offers the download. */
(function () {
  NS.ExportUI = { handles: new Map(), async open(p, previewOnly, brand) {
        const { h: $$ } = NS.ui; const $ = (t, a, ...k) => $$(t, a, ...k);
        const row = (label, ...ctl) => $('div', { class: 'prop' }, $('label', {}, label), $('div', { class: 'ctl' }, ...ctl));
        const sel = (opts, v, fn, label) => $('select', { 'aria-label': label, onchange: e => fn(e.target.value) }, opts.map(o => { const [val, l] = Array.isArray(o) ? o : [o, o]; return $('option', { value: val, selected: String(val) === String(v) }, l); }));
        const range = (v, min, max, step, fn, label) => $('input', { type: 'range', min, max, step, value: v, 'aria-label': label, oninput: e => fn(parseFloat(e.target.value)) });
        const toast = NS.ui.toast; const isTransp = p.canvas.bg.transparent;
        const fmt = sel([['png', 'PNG'], ['jpeg', 'JPEG'], ['svg', 'SVG (vector shapes/text; maps raster)'], ['gif', 'GIF (animated forecast loop)']], (brand||{}).defaultFormat === 'jpeg' ? 'jpeg' : 'png', v => gifUi(v), 'Format'), scale = sel([[1, '1× — ' + p.canvas.w + '×' + p.canvas.h], [2, '2× — ' + p.canvas.w * 2 + '×' + p.canvas.h * 2], [0.5, '0.5× — ' + Math.round(p.canvas.w / 2) + '×' + Math.round(p.canvas.h / 2)], [3, '3× — ' + p.canvas.w * 3 + '×' + p.canvas.h * 3]], (brand||{}).defaultScale || 1, () => {}, 'Scale');
        /* GIF options: forecast hours of the graphic's HRRR/GFS layer (same run), frame speed, hold on the last frame. */
        const gsrc = NS.Export.gifSource(p), gifBox = $('div', { id: 'gifOpts', hidden: true, class: 'sec', style: 'margin:6px 0' });
        const hrOpt = k => $('option', { value: k }, 'F' + String(k).padStart(2, '0') + ' · ' + NS.Models.fmtValid(gsrc.meta.run + k * 3600000));
        const gFrom = gsrc ? $('select', { id: 'gifFrom', 'aria-label': 'First forecast hour' }, gsrc.hours.map(hrOpt)) : null, gTo = gsrc ? $('select', { id: 'gifTo', 'aria-label': 'Last forecast hour' }, gsrc.hours.map(hrOpt)) : null;
        const gStep = sel([[1, 'every hour'], [2, 'every 2 h'], [3, 'every 3 h'], [6, 'every 6 h'], [12, 'every 12 h']], gsrc && gsrc.meta.model === 'gfs' ? 6 : 1, () => {}, 'Hour step');
        const gTween = sel([[0, 'None (cut from hour to hour)'], [2, 'Crossfade (2 blended frames between hours)'], [4, 'Smooth crossfade (4 blended frames)']], 2, () => {}, 'Transition');
        const gDelay = sel([[250, '0.25 s'], [400, '0.4 s'], [500, '0.5 s'], [750, '0.75 s'], [1000, '1 s']], 500, () => {}, 'Frame time'), gHold = sel([[500, '0.5 s'], [1500, '1.5 s'], [2500, '2.5 s'], [4000, '4 s']], 1500, () => {}, 'Hold last frame');
        if (gsrc) { const cur = gsrc.meta.fhr, last = gsrc.hours[gsrc.hours.length - 1], end = gsrc.hours.filter(k => k <= cur + (gsrc.meta.model === 'gfs' ? 72 : 12)).pop() || last; gFrom.value = String(cur); gTo.value = String(end); }
        const gifHours = () => { if (!gsrc) return null; const a = +gFrom.value, b = +gTo.value, st = +gStep.value; return gsrc.hours.filter(k => k >= Math.min(a, b) && k <= Math.max(a, b) && (k - Math.min(a, b)) % st === 0); };
        const gCount = $('div', { class: 'hint', id: 'gifCount' });
        const countGif = () => { if (!gsrc) return; const n = gifHours().length, sc = Math.min(1, +scale.value || 0.5), w = Math.round(p.canvas.w * sc), h = Math.round(p.canvas.h * sc), max = NS.Export.gifMaxFrames(w, h);
          gCount.textContent = n + ' frame' + (n === 1 ? '' : 's') + (n > max ? ', more than the ' + max + ' a GIF can hold at ' + w + '×' + h + ': pick a bigger hour step, fewer hours or a smaller scale.' : ' (up to ' + max + ' at ' + w + '×' + h + ')');
          gCount.className = 'hint' + (n > max ? ' err' : ''); };
        if (gsrc) [gFrom, gTo, gStep].forEach(x => x.addEventListener('change', countGif));
        gifBox.append(...(gsrc ? [$('div', { class: 'hint' }, $('button', { class: 'btn sm', id: 'gifCreatorOpen', onclick: () => NS.GifCreator.open(p) }, 'Open the GIF creator'), ' Preview hours, drag a frame range and pick the speed in one place.'), row('Forecast hours', $('span', { class: 'row' }, gFrom, ' to ', gTo, gStep)), gCount, $('div', { class: 'hint' }, 'Loops ' + gsrc.provider.name + ' from the ' + NS.Models.fmtRun(gsrc.meta.model, gsrc.meta.run) + ' run (the run on the graphic). Each frame is that hour\'s real model field; the color bar, valid time and run line update per frame. One frame is read from AWS and rendered per hour, so long loops take a while.')]
          : [$('div', { class: 'hint' }, 'This graphic has no HRRR / RRFS / GFS layer, so the GIF has one frame. To animate, add a model layer to a map (Add → Weather data → HRRR / RRFS / GFS model data) and the GIF loops its forecast hours.')]),
          ...(gsrc ? [row('Transition', gTween), $('div', { class: 'hint' }, 'Blended frames are a visual crossfade between two real hours, not extra model output; the color bar and valid time also crossfade.')] : []),
          row('Frame time', gDelay), row('Hold last frame', gHold));
        const gifUi = v => { gifBox.hidden = v !== 'gif'; q.disabled = dest.value !== 'custom' || v === 'gif'; if (v === 'gif' && +scale.value >= 1) scale.value = '0.5'; countGif(); };
        scale.addEventListener('change', countGif); countGif();
        const tr = $('input', { type: 'checkbox', checked: isTransp, disabled: !isTransp }), q = range(0.92, 0.5, 1, 0.01, () => {}, 'JPEG quality');
        const T = NS.Export.TARGETS, how = $('div', { class: 'hint', id: 'exportHowto' });
        const dest = sel([['custom', 'Custom (choose format and scale)']].concat(Object.keys(T).map(k => [k, T[k].label])), 'custom', v => {
          [fmt, scale, tr, q].forEach(c => { c.disabled = v !== 'custom' || (c === tr && !isTransp); }); if (v !== 'custom') gifBox.hidden = true; else gifUi(fmt.value);
          how.replaceChildren(T[v] ? T[v].howto + (Math.abs(p.canvas.w / p.canvas.h - 16 / 9) > 0.01 ? ' Note: this design is not 16:9.' : '') : '',
            T[v] && T[v].obs ? $('span', {}, ' File name: ', $('code', {}, NS.Export.fileName(p, { w: T[v].w, h: T[v].h, target: v, ext: 'png' })), '. ', $('a', { href: '#/obs', target: '_blank', rel: 'noopener', id: 'obsGuideLink' }, 'OBS setup guide (new tab)')) : '');
          if (T[v] && T[v].obs) how.append(' ', $('b', {}, T[v].obs === 'overlay' ? (isTransp ? '' : 'This design has an opaque background; use the full-screen option unless it is meant to cover the whole scene.') : (isTransp ? 'This design is transparent; use the overlay option to keep transparency.' : '')));
        }, 'Destination');
        const out = $('div', { style: 'margin-top:10px;min-height:60px' }), prevBg = sel([['checker', 'Checkerboard'], ['dark', 'Dark'], ['light', 'Light']], 'checker', v => setBg(v), 'Preview background');
        const img = $('img', { alt: 'Export preview', style: 'max-width:100%;max-height:46vh;display:block;margin:auto' }), frame = $('div', { class: 'checker', style: 'padding:8px;border:1px solid var(--border);margin-top:8px', hidden: true }, img);
        /* GIF: the preview <img> plays the exported file itself, as viewers will see it; "Frame by frame" steps through every decoded frame. */
        const playNote = $('div', { class: 'hint', id: 'gifPlayNote', style: 'text-align:center;margin-top:6px', hidden: true });
        const fCanvas = $('canvas', { id: 'gifFrameCanvas', style: 'max-width:100%;max-height:40vh;display:block;margin:6px auto 0' });
        const fSlider = $('input', { type: 'range', id: 'gifFrameSlider', min: '0', max: '0', value: '0', step: '1', 'aria-label': 'Frame', style: 'width:100%' }), fLabel = $('span', { id: 'gifFrameLabel' });
        const fBox = $('details', { id: 'gifFrameBox', hidden: true, style: 'margin-top:6px' }, $('summary', {}, 'Frame by frame'), $('div', { class: 'row', style: 'gap:10px;align-items:center' }, fSlider, fLabel), fCanvas);
        let fDec = null;
        const showFrame = async k => { if (!fDec) return; try { const { image } = await fDec.decode({ frameIndex: k }); fCanvas.width = image.displayWidth; fCanvas.height = image.displayHeight; fCanvas.getContext('2d').drawImage(image, 0, 0); image.close();
          const n = fDec.tracks.selectedTrack.frameCount; fLabel.textContent = 'Frame ' + (k + 1) + ' / ' + n; } catch (e) { fLabel.textContent = 'Frame ' + (k + 1) + ': ' + e.message; } };
        fSlider.oninput = () => showFrame(+fSlider.value);
        const setupFrames = async r => {
          if (fDec) { fDec.close(); fDec = null; } fBox.hidden = playNote.hidden = true; if (!r || r.format !== 'gif') return;
          const v = r.info.verified || {}; playNote.hidden = false;
          playNote.textContent = v.frames > 1 ? 'Playing the exported GIF: ' + v.frames + ' frames, ' + (v.duration / 1000).toFixed(1) + ' s per loop, loops forever.' : 'One-frame GIF (no model layer to animate).';
          if (typeof ImageDecoder !== 'function' || v.frames < 2) return;
          fDec = new ImageDecoder({ data: new Uint8Array(await r.blob.arrayBuffer()), type: 'image/gif' }); await fDec.tracks.ready;
          fSlider.max = String(v.frames - 1); fSlider.value = '0'; fBox.hidden = false; showFrame(0);
        };
        frame.append(playNote, fBox);
        const setBg = v => { frame.className = v === 'checker' ? 'checker' : ''; frame.style.background = v === 'dark' ? '#0C1119' : v === 'light' ? '#f3f3f3' : ''; };
        const issues = NS.Export.readiness(p); let last = null, objUrl = null, acked = false;
        const info = $('div', { class: 'hint' });
        /* Ask once per dialog before a file with sample/placeholder content leaves the studio. */
        const ack = async () => { if (acked || !issues.length) return true;
          const ok = await NS.ui.dialog('Graphic not ready to air', $('div', { style: 'max-width:520px' }, $('p', {}, 'This graphic still has content that must be checked before it goes on air:'), $('ul', {}, issues.map(t => $('li', {}, t))), $('p', { class: 'hint' }, 'Only export it anyway for rehearsal or review. Replace sample content with verified information from the official source before broadcast.')),
            [{ label: 'Cancel', value: false }, { label: 'Export anyway', value: true, danger: true }]);
          acked = !!ok; return acked; };
        const tagLine = () => { const t = T[last.target]; return t && t.obs ? (last.warnings.length ? $('span', { class: 'tag warn' }, 'check warnings before using in OBS') : $('span', { class: 'tag ok', id: 'obsReady' }, 'OBS-ready: ' + (t.obs === 'overlay' ? 'transparent overlay' : 'full-screen') + ' ' + last.w + '×' + last.h)) : null; };
        /* Chrome/Edge can write straight into the broadcaster's OBS graphics folder and overwrite the file the Image source uses. */
        const canSave = typeof window.showSaveFilePicker === 'function', handles = NS.ExportUI.handles;
        const saveTo = async (reuse) => {
          if (!last || !(await ack())) return; const name = NS.Export.fileName(p, last), key = p.id + '|' + (last.target || 'custom');
          try {
            let hd = reuse && handles.get(key);
            if (!hd) hd = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: last.format.toUpperCase() + ' image', accept: { [last.blob.type]: ['.' + last.ext] } }] });
            const w = await hd.createWritable(); await w.write(last.blob); await w.close(); handles.set(key, hd);
            await NS.Export.record(p, last); toast('Saved ' + hd.name + (T[last.target] && T[last.target].obs ? '. OBS reloads the Image source automatically.' : '.'), 'ok'); upd.hidden = false; upd.textContent = 'Overwrite ' + hd.name;
          } catch (e) { if (e && e.name !== 'AbortError') toast('Could not save: ' + e.message, 'err'); }
        };
        const save = $('button', { class: 'btn', id: 'exportSaveAs', disabled: true, hidden: !canSave, title: 'Choose a folder and file name; pick the existing file to replace it', onclick: () => saveTo(false) }, 'Save to folder…');
        const upd = $('button', { class: 'btn', id: 'exportOverwrite', disabled: true, hidden: true, onclick: () => saveTo(true) }, 'Overwrite');
        const render = async () => {
          out.textContent = 'Rendering…'; dl.disabled = true; info.textContent = ''; frame.hidden = true; last = null; setupFrames(null);
          try {
            const gif = dest.value === 'custom' && fmt.value === 'gif';
            const r = gif ? await NS.Export.renderGif(p, { scale: Math.min(1, +scale.value), hours: gifHours(), delay: +gDelay.value, hold: +gHold.value, tween: +gTween.value, transparent: tr.checked && isTransp, onProgress: t => { out.textContent = t; } })
              : await NS.Export.render(p, NS.Export.targetOptions(p, dest.value) || { format: fmt.value, scale: +scale.value, transparent: tr.checked && isTransp, quality: +q.value }); last = r;
            if (objUrl) URL.revokeObjectURL(objUrl); objUrl = URL.createObjectURL(r.blob); img.src = objUrl; frame.hidden = false;
            out.replaceChildren($('div', {}, $('span', { class: 'tag ok' }, r.w + ' × ' + r.h + ' px'), ' ', $('span', { class: 'tag' }, r.format.toUpperCase() + ' · ' + NS.ui.fmtBytes(r.blob.size)), ' ', r.format === 'gif' ? $('span', { class: 'tag ok', id: 'gifFrames' }, r.frames + (r.frames === 1 ? ' frame' : ' hours, loops') + (r.gifFrames > r.frames ? ' (' + r.gifFrames + ' frames with crossfades)' : '') + (r.hours ? ' · F' + String(r.hours[0]).padStart(2, '0') + '–F' + String(r.hours[r.hours.length - 1]).padStart(2, '0') : '')) : null, ' ', r.format === 'gif' && r.info.verified ? $('span', { class: 'tag ok', id: 'gifVerified', title: 'Read back from the file: GIF89a, size, loop, every frame and its time' + (r.info.verified.decoded != null ? '; every frame decoded by the browser' : '') },
              'Verified: ' + r.info.verified.frames + ' frame' + (r.info.verified.frames === 1 ? '' : 's') + (r.info.verified.decoded != null ? ' decoded' : '') + (r.info.verified.frames > 1 ? ' · ' + (r.info.verified.duration / 1000).toFixed(1) + ' s loop · loops forever' : '')) : null, ' ', r.format === 'png' ? $('span', { class: 'tag' + (r.info.hasAlpha ? ' ok' : '') }, r.info.hasAlpha ? 'transparent pixels present' : 'opaque') : null, ' ', tagLine()), ...r.warnings.map(w => $('div', { class: 'tag warn', style: 'display:block;margin-top:4px;white-space:normal' }, w)));
            setupFrames(r).catch(() => {});
            dl.disabled = save.disabled = upd.disabled = false; const hd = handles.get(p.id + '|' + (r.target || 'custom')); upd.hidden = !hd; if (hd) upd.textContent = 'Overwrite ' + hd.name;
          } catch (e) { out.replaceChildren($('div', { class: 'tag err', style: 'display:block;white-space:normal' }, 'Export failed: ' + e.message)); dl.disabled = save.disabled = upd.disabled = true; }
        };
        const dl = $('button', { class: 'btn primary', disabled: true, id: 'exportDownload', onclick: async () => { if (!last || !(await ack())) return; NS.Export.download(last.blob, NS.Export.fileName(p, last)); await NS.Export.record(p, last); toast('Exported ' + last.w + '×' + last.h + ' ' + last.format.toUpperCase() + (T[last.target] ? ' for ' + T[last.target].label.split(' (')[0] : ''), 'ok'); } }, 'Download');
        const body = $('div', { style: 'width:720px;max-width:86vw' }, issues.length ? $('div', { class: 'tag warn', id: 'exportIssues', style: 'display:block;white-space:normal;margin-bottom:8px' }, $('b', {}, 'Not ready to air: '), issues.join(' '), ' You will be asked to confirm before exporting.') : null,
          row('Destination', dest), how, row('Format', fmt), gifBox, row('Scale', scale), row('Transparent', $('label', {}, tr, ' ' + (isTransp ? 'Keep transparent background' : 'Design background is opaque'))), row('JPEG quality', q), $('div', { class: 'btnrow' }, $('button', { class: 'btn', id: 'renderPreview', onclick: render }, previewOnly ? 'Render preview' : 'Render and verify'), dl, save, upd), out, row('View on', prevBg), frame, info);
        if (previewOnly) setTimeout(render, 30);
        await NS.ui.dialog(previewOnly ? 'Preview' : 'Export', body, [{ label: 'Close' }], { focus: false });
        if (objUrl) URL.revokeObjectURL(objUrl); if (fDec) fDec.close();
      } };
})();
