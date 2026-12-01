/* Broadcast and social formats of one graphic (editor format tabs).
   A project can hold several sizes of the same graphic: Broadcast 16:9 and the social shapes. The size being edited is the project's own
   canvas/objects; the others wait in project.formats[key] = {canvas, objects}. A new format is laid out for its shape, not stretched:
   templates with a layout function (e.g. Risk headline) are rebuilt at the new size; anything else is re-laid out object by object
   (full-bleed maps stay full-bleed, bars stay edge to edge, everything else keeps its corner or centre). Linked content: text fields live
   on the project (shared by every format), and when you switch tabs the maps of the other formats take the map you just edited
   (layers, data snapshots, hour, drawings, Show only, style) while keeping their own frame size and framing the same area. */
(function () {
  const LIST = [
    { key: 'broadcast', group: 'Broadcast', name: '16:9', w: 1920, h: 1080, note: 'TV, OBS, YouTube' },
    { key: 'social43', group: 'Social', name: '4:3', w: 1800, h: 1350, note: 'X, Facebook feed' },
    { key: 'portrait', group: 'Social', name: '4:5', w: 1080, h: 1350, note: 'Instagram, Facebook' },
    { key: 'square', group: 'Social', name: '1:1', w: 1080, h: 1080, note: 'Instagram, Threads' },
    { key: 'story', group: 'Social', name: '9:16', w: 1080, h: 1920, note: 'Stories, Reels, TikTok' }
  ];
  const byKey = k => LIST.find(f => f.key === k);
  const clone = o => JSON.parse(JSON.stringify(o));
  /* The format the project is in now: its stored key, or the one matching the canvas size, or 'custom'. */
  const current = p => p.format && (byKey(p.format) || p.format === 'custom') ? p.format : (LIST.find(f => f.w === p.canvas.w && f.h === p.canvas.h) || { key: 'custom' }).key;
  const has = (p, k) => current(p) === k || !!(p.formats && p.formats[k]);
  const maps = objs => objs.filter(o => o.type === 'MapFrame');
  const area = o => o.width * (o.scaleX || 1) * o.height * (o.scaleY || 1);

  /* Copy the map content from one MapFrame to another, keeping the target's size and framing the same area. */
  function syncMap(src, dst) {
    const a = src.mapState, b = dst.mapState; if (!a || !b) return;
    const keep = { size: b.size, legendPos: b.legendPos, legendAccent: b.legendAccent, padding: b.fit && b.fit.padding };
    ['style', 'customStyle', 'projection', 'layers', 'layerOrder', 'layerData', 'features', 'toggles', 'basemap', 'focus', 'clipWater', 'showLegend', 'showAttribution', 'terrain'].forEach(k => { if (a[k] !== undefined) b[k] = clone(a[k]); });
    const ext = a.extent || (a.fit && a.fit.extent);
    if (ext) { b.extent = ext; b.fit = { extent: ext, padding: keep.padding || 0 }; }
    b.size = keep.size; if (keep.legendPos) b.legendPos = keep.legendPos;
  }
  /* Sync every other format's maps from the format just edited: by position when both have the same number of maps, else main to main. */
  function syncAll(p) {
    const src = maps(p.objects); if (!src.length || !p.formats) return;
    const main = src.slice().sort((x, y) => area(y) - area(x))[0];
    Object.values(p.formats).forEach(f => {
      const dst = maps(f.objects); if (!dst.length) return;
      if (dst.length === src.length) dst.forEach((d, i) => syncMap(src[i], d));
      else syncMap(main, dst.slice().sort((x, y) => area(y) - area(x))[0]);
    });
  }

  /* Object-by-object layout for a new size. */
  function relayout(canvas, objects, W, H) {
    const ow = canvas.w, oh = canvas.h, k = Math.min(W / ow, H / oh), out = clone(objects);
    const anchorX = (x, w) => { const c = (x + w / 2) / ow; return c < 0.36 ? x * k : c > 0.64 ? W - (ow - x - w) * k - w * k : (x + w / 2) / ow * W - w * k / 2; };
    const anchorY = (y, h) => { const c = (y + h / 2) / oh; return c < 0.36 ? y * k : c > 0.64 ? H - (oh - y - h) * k - h * k : (y + h / 2) / oh * H - h * k / 2; };
    out.forEach(o => {
      o.id = NS.uid('o');
      const sx = o.scaleX || 1, sy = o.scaleY || 1, w = (o.width || 0) * sx, h = (o.height || 0) * sy, x = o.left || 0, y = o.top || 0;
      if (o.type === 'MapFrame') {
        if (w * h >= ow * oh * 0.85) Object.assign(o, { left: 0, top: 0, width: W, height: H, scaleX: 1, scaleY: 1 });   // full-bleed map stays full-bleed
        else Object.assign(o, { left: x * W / ow, top: y * H / oh, width: w * W / ow, height: h * H / oh, scaleX: 1, scaleY: 1 });   // panels: the same share of the canvas
        if (o.mapState) { const st = o.mapState, ext = st.extent || (st.fit && st.fit.extent); st.size = [Math.round(o.width), Math.round(o.height)]; if (ext) { st.fit = { extent: ext, padding: st.fit && st.fit.padding ? scalePad(st.fit.padding, k) : 0 }; } }
        return;
      }
      if (w >= ow * 0.9) {   // edge-to-edge bars and full-width text stay edge to edge
        o.left = x * W / ow; o.width = w * W / ow; if (o.type === 'textbox') o.fontSize = (o.fontSize || 40) * sy * k; else o.height = h * k; o.top = anchorY(y, h); o.scaleX = 1; o.scaleY = 1; return; }
      if (o.type === 'textbox') { o.width = (o.width || 0) * sx * k; o.fontSize = (o.fontSize || 40) * sy * k; o.scaleX = 1; o.scaleY = 1; }
      else { o.scaleX = sx * k; o.scaleY = sy * k; }
      o.left = anchorX(x, w); o.top = anchorY(y, h);
    });
    return out;
  }
  const scalePad = (pd, k) => typeof pd === 'number' ? pd * k : Object.fromEntries(Object.entries(pd).map(([a, v]) => [a, v * k]));

  /* Build a format that does not exist yet. */
  async function make(p, key, brand) {
    const f = byKey(key), lay = NS.Templates.layoutFor && NS.Templates.layoutFor(p.templateId);
    if (lay) {
      await NS.prepareFonts([brand.fonts.display, brand.fonts.body]);
      const r = lay(brand, f.w, f.h, p.fields);
      return { canvas: r.canvas, objects: r.objects };
    }
    return { canvas: Object.assign(clone(p.canvas), { w: f.w, h: f.h, titleBar: p.canvas.titleBar ? Math.round(p.canvas.titleBar * f.h / p.canvas.h) : 0 }), objects: relayout(p.canvas, p.objects, f.w, f.h) };
  }

  /* Switch the editor to another format (creating it when needed). The project must be synced (ed.syncProject()) first. */
  async function switchTo(p, key, brand) {
    const cur = current(p); if (cur === key) return false;
    p.formats = p.formats || {};
    p.formats[cur] = { canvas: clone(p.canvas), objects: clone(p.objects) };
    syncAll(p);   // the other formats take the map just edited
    const next = p.formats[key] || await make(p, key, brand);
    if (!p.formats[key]) { const srcMaps = maps(p.objects), dst = maps(next.objects); if (srcMaps.length && dst.length) { if (dst.length === srcMaps.length) dst.forEach((d, i) => syncMap(srcMaps[i], d)); else syncMap(srcMaps.slice().sort((x, y) => area(y) - area(x))[0], dst.slice().sort((x, y) => area(y) - area(x))[0]); } }
    delete p.formats[key];
    p.canvas = next.canvas; p.objects = next.objects; p.format = key;
    return true;
  }
  /* A stand-alone project for one format (for export), with the current map content. */
  function projectFor(p, key) {
    const q = clone(p); q.formats = undefined;
    if (current(p) === key) return q;
    const f = p.formats && p.formats[key]; if (!f) return null;
    const tmp = { objects: q.objects, formats: { [key]: clone(f) } }; syncAll(tmp);
    q.canvas = tmp.formats[key].canvas; q.objects = tmp.formats[key].objects; q.format = key; return q;
  }
  /* Every format this project has, rendered and saved as one ZIP (PNG each), named for posting. */
  async function exportAll(p, onProgress) {
    const keys = [current(p)].concat(Object.keys(p.formats || {})), slug = String(p.name || 'graphic').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'graphic';
    if (!window.JSZip) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'; s.onload = res; s.onerror = () => rej(new Error('Could not load the ZIP library.')); document.head.appendChild(s); });
    const zip = new window.JSZip(), names = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i], q = projectFor(p, k); if (!q) continue; const f = byKey(k);
      onProgress && onProgress('Rendering ' + (f ? f.group + ' ' + f.name : q.canvas.w + '×' + q.canvas.h) + ' (' + (i + 1) + '/' + keys.length + ')…');
      const r = await NS.Export.render(q, { format: 'png', scale: 1 });
      const name = slug + '_' + (f ? (f.group + '-' + f.name).toLowerCase().replace(':', 'x') : 'custom') + '_' + q.canvas.w + 'x' + q.canvas.h + '.png';
      zip.file(name, r.blob); names.push(name);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    NS.Export.download(blob, slug + '_all-formats.zip');
    return names;
  }

  NS.Formats = { LIST, byKey, current, has, switchTo, projectFor, exportAll, syncMap, relayout };
})();
