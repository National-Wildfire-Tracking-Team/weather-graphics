/* Interactive Map Studio: full-screen editor for one map element's state. Everything drawn is stored as editable GeoJSON
   in mapState.features; the graphic re-renders it at export resolution. */
(function () {
  const { h, toast } = NS.ui;
  const DRAW = { marker: 'Marker', label: 'Label', value: 'Model value', line: 'Line', route: 'Route', polygon: 'Polygon', circle: 'Circle', arrow: 'Arrow', track: 'Track points' };
  const PRESET_ROLES = {
    observed: { stroke: '#E8EDF3', lineStyle: 'solid', strokeWidth: 4, fill: '#E8EDF3' },
    forecast: { stroke: '#F2B53D', lineStyle: 'dashed', strokeWidth: 4, fill: '#F2B53D' },
    cone: { stroke: '#E8EDF3', fill: '#E8EDF3', fillOpacity: 0.25, strokeWidth: 1.5, lineStyle: 'solid' }
  };
  const clone = o => JSON.parse(JSON.stringify(o));

  NS.MapStudio = {
    async open(initial, opts) {
      if (document.getElementById('mapStudio')) return;
      opts = opts || {}; const FW = opts.w || 1920, FH = opts.h || 1080;
      let state = clone(initial); state.layers = state.layers || {}; state.layerData = state.layerData || {}; state.layerOrder = state.layerOrder || []; state.toggles = state.toggles || {}; state.features = state.features || { type: 'FeatureCollection', features: [] };
      let map = null, keyH = null, changed = false, scene = null, tool = 'select', selId = null, draft = null, dragging = null, fsOn = false;
      const defaults = { stroke: '#F2453D', fill: '#F2453D', fillOpacity: 0.35, strokeWidth: 4, size: 10, lineStyle: 'solid', labelSize: 18, labelColor: '#FFFFFF' };
      const hist = [JSON.stringify(state.features)]; let hi = 0;

      const root = h('div', { id: 'mapStudio', role: 'dialog', 'aria-label': 'Map Studio' });
      const left = h('div', { id: 'msLeft' }), right = h('div', { id: 'msRight' }), mapEl = h('div', { id: 'msMap' }), frame = h('div', { id: 'msFrame', style: 'width:' + FW + 'px;height:' + FH + 'px' }, mapEl), scaler = h('div', { id: 'msScaler' }, frame), stage = h('div', { id: 'msStage' }, scaler);
      const hud = h('div', { id: 'msHud' }, '—'); stage.append(hud, right);
      const emptyHint = h('div', { id: 'msEmptyHint', role: 'status' }, 'No weather data on this map yet. Turn on a layer under Data layers on the left (try Popular), or draw with the tools above.'); stage.append(emptyHint);   // the properties panel floats over the map's right edge, so opening it never resizes or shifts the map
      const timeline = h('div', { id: 'msTimeline', role: 'group', 'aria-label': 'Model timeline' }); timeline.hidden = true;
      const validPill = h('div', { id: 'msValid', 'aria-live': 'polite', title: 'Valid time of the model step shown (preview only, not exported)' }); validPill.hidden = true; stage.append(validPill);
      const toolbar = h('div', { class: 'row', role: 'toolbar', 'aria-label': 'Map tools', id: 'msTools' });
      const top = h('div', { id: 'topbar' }, h('strong', {}, 'Map Studio'), h('span', { class: 'status' }, (opts.title || '') + ' · frame ' + FW + '×' + FH), h('span', { class: 'sp' }),
        h('button', { class: 'btn', id: 'msKeys', title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts', onclick: () => showKeys() }, '⌨ Shortcuts'),
        h('button', { class: 'btn', id: 'msLeftBtn', title: 'Show or hide the layers panel', onclick: () => panel('left') }, 'Layers'),
        h('button', { class: 'btn', id: 'msRightBtn', title: 'Show or hide the feature properties panel', onclick: () => panel('right') }, 'Properties'),
        h('button', { class: 'btn', id: 'msFs', onclick: () => { fsOn = !fsOn; root.classList.toggle('fs', fsOn); setTimeout(fit, 30); } }, 'Full screen'), h('button', { class: 'btn', id: 'msCancel', onclick: () => close(false) }, 'Cancel'), h('button', { class: 'btn primary', id: 'msApply', onclick: () => close(true) }, 'Apply to graphic'));
      root.append(top, h('div', { id: 'msToolsBar', style: 'padding:6px 8px;background:var(--surface-panel);border-bottom:1px solid var(--border)' }, toolbar), h('div', { id: 'msBody' }, left, h('div', { id: 'msMid' }, stage, timeline)));
      document.body.append(root);
      /* Side panels can be closed (× in the panel, or Layers / Properties in the top bar); the map takes the space. The left panel
         is open by default, the right one opens by itself when a feature is selected or a drawing tool is picked. Remembered per browser. */
      const pget = (k, d) => { try { const v = localStorage.getItem('nsgs.ms.' + k); return v == null ? d : v === '1'; } catch (e) { return d; } };
      const pset = (k, v) => { try { localStorage.setItem('nsgs.ms.' + k, v ? '1' : '0'); } catch (e) {} };
      const pOpen = { left: pget('left', true), right: false };
      function panel(side, open) {
        pOpen[side] = open == null ? !pOpen[side] : open; if (side === 'left') pset('left', pOpen.left);
        root.classList.toggle('noleft', !pOpen.left); root.classList.toggle('noright', !pOpen.right);
        const b = document.getElementById(side === 'left' ? 'msLeftBtn' : 'msRightBtn'); if (b) b.classList.toggle('on', pOpen[side]);
        setTimeout(fit, 30);
      }
      panel('left', pOpen.left); panel('right', false);
      const closeX = side => h('button', { class: 'pclose', 'aria-label': 'Close panel', title: 'Close panel', onclick: () => panel(side, false) }, '×');
      /* Sections collapse on their header; less-used ones start closed. */
      const recentIds = () => { try { return JSON.parse(localStorage.getItem('nsgs.ms.recent') || '[]'); } catch (e) { return []; } };
      const addRecent = id => { try { localStorage.setItem('nsgs.ms.recent', JSON.stringify([id].concat(recentIds().filter(x => x !== id)).slice(0, 12))); } catch (e) {} };
      const SEC_CLOSED = ['Extent (W S E N)', 'Basemap', 'Basemap layers', 'GeoJSON', 'Saved map configurations'];
      function collapsify(el) {
        el.querySelectorAll(':scope > .sec').forEach(sec => {
          const h4 = sec.querySelector(':scope > h4'); if (!h4) return; const t = h4.textContent.trim(), open = pget('sec.' + t, !SEC_CLOSED.includes(t));
          sec.classList.add('fold'); sec.classList.toggle('closed', !open); h4.setAttribute('role', 'button'); h4.tabIndex = 0; h4.setAttribute('aria-expanded', String(open));
          const tog = () => { const o = sec.classList.toggle('closed') === false; h4.setAttribute('aria-expanded', String(o)); pset('sec.' + t, o); };
          h4.addEventListener('click', tog); h4.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tog(); } });
        });
      }

      /* The frame keeps the graphic's real size (so framing and label sizes match the export) and is scaled to fit the screen. The map is
         drawn at the size it is shown: a small panel (e.g. 625×435) scaled up stays sharp instead of stretched and blurry, and a 1920×1080
         frame shown at half size no longer draws 3-4× the pixels on screen (faster Play / scrubbing). Mapbox reads window.devicePixelRatio
         on every resize, so it is set while Map Studio is open and restored on close. Map controls are counter-scaled to normal size. */
      const dprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio'), nativeDpr = window.devicePixelRatio || 1; let dprNow = null;
      function fit() {
        const s = Math.min((stage.clientWidth - 24) / FW, (stage.clientHeight - 24) / FH); scaler.style.width = FW * s + 'px'; scaler.style.height = FH * s + 'px'; frame.style.transform = 'scale(' + s + ')'; frame.dataset.s = s;
        const want = Math.min(3, Math.max(0.5, Math.round(nativeDpr * s * 20) / 20));
        if (dprNow == null || Math.abs(want - dprNow) > 0.04) {
          Object.defineProperty(window, 'devicePixelRatio', { value: want, configurable: true, writable: true }); dprNow = want;
          if (scene && scene.map) { mapEl.style.right = '-1px'; scene.map.resize(); mapEl.style.right = ''; }   // Mapbox only re-reads the ratio when its size changes
        }
        const cc = mapEl.querySelector('.mapboxgl-control-container'); if (cc) Object.assign(cc.style, { transformOrigin: '0 0', transform: 'scale(' + 1 / s + ')', width: 100 * s + '%', height: 100 * s + '%', position: 'absolute', left: '0', top: '0', pointerEvents: 'none' });   // click-through: the buttons inside keep their own pointer events
        if (scene && scene.map) scene.map.resize();
      }
      const restoreDpr = () => { if (dprDesc) Object.defineProperty(window, 'devicePixelRatio', dprDesc); else delete window.devicePixelRatio; };
      window.addEventListener('resize', fit);

      /* ---------- features ---------- */
      const feats = () => state.features.features;
      const byId = id => feats().find(f => f.properties.id === id);
      function push(msg) { changed = true; hist.length = hi + 1; hist.push(JSON.stringify(state.features)); hi = hist.length - 1; scene.setFeatures(state.features); renderRight(); }
      function undo() { if (hi > 0) { hi--; state.features = JSON.parse(hist[hi]); if (!byId(selId)) selId = null; scene.setFeatures(state.features); renderRight(); drawSel(); } }
      function redo() { if (hi < hist.length - 1) { hi++; state.features = JSON.parse(hist[hi]); scene.setFeatures(state.features); renderRight(); drawSel(); } }
      function addFeature(kind, geometry, extra) {
        const p = Object.assign({ id: NS.uid('f'), kind }, defaults, extra); if (kind === 'marker' || kind === 'label') delete p.fillOpacity;
        const f = { type: 'Feature', geometry, properties: p }; feats().push(f); push(); selectFeature(p.id); return f;
      }
      function deleteSel() { if (!selId) return; state.features.features = feats().filter(f => f.properties.id !== selId); selId = null; push(); drawSel(); }
      function selectFeature(id) { selId = id; drawSel(); renderRight(); if (id) panel('right', true); }

      /* ---------- draft + selection layers ---------- */
      function installDraft() {
        if (!map.getSource('ns-draft')) { map.addSource('ns-draft', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          map.addLayer({ id: 'ns-draft-fill', type: 'fill', source: 'ns-draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#4C9BFF', 'fill-opacity': 0.2 } });
          map.addLayer({ id: 'ns-draft-line', type: 'line', source: 'ns-draft', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#4C9BFF', 'line-width': 2, 'line-dasharray': [2, 2] } });
          map.addLayer({ id: 'ns-draft-pt', type: 'circle', source: 'ns-draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#4C9BFF', 'circle-stroke-width': 2 } }); }
        if (!map.getSource('ns-sel')) { map.addSource('ns-sel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          map.addLayer({ id: 'ns-sel-line', type: 'line', source: 'ns-sel', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#4C9BFF', 'line-width': 1.5, 'line-gap-width': 6, 'line-opacity': 0.7 } });
          map.addLayer({ id: 'ns-sel-handle', type: 'circle', source: 'ns-sel', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#4C9BFF', 'circle-stroke-width': 2.5 } }); }
        drawSel();
      }
      function drawDraft(cursor) {
        const src = map.getSource('ns-draft'); if (!src) return; const out = [];
        if (draft) {
          const pts = draft.pts.slice(); if (cursor && draft.kind !== 'circle') pts.push(cursor);
          if (draft.kind === 'circle' && cursor && draft.pts.length) out.push({ type: 'Feature', properties: {}, geometry: NS.geo.circlePolygon(draft.pts[0], NS.geo.distKm(draft.pts[0], cursor)) });
          else if (draft.kind === 'polygon' && pts.length > 2) out.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts.concat([pts[0]])] } });
          else if (pts.length > 1) out.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } });
          draft.pts.forEach(p => out.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }));
        }
        src.setData({ type: 'FeatureCollection', features: out });
      }
      function handlesFor(f) {
        const g = f.geometry, p = f.properties; if (!g) return [];
        if (p.kind === 'circle') { const c = p.center, east = [c[0] + (p.radiusKm / (111.32 * Math.cos(c[1] * Math.PI / 180))), c[1]]; return [{ pt: c, role: 'center' }, { pt: east, role: 'radius' }]; }
        if (g.type === 'Point') return [{ pt: g.coordinates, role: 'point' }];
        if (g.type === 'LineString') return g.coordinates.map((c, i) => ({ pt: c, role: 'v', i }));
        if (g.type === 'Polygon') return g.coordinates[0].slice(0, -1).map((c, i) => ({ pt: c, role: 'v', i }));
        return [];
      }
      function drawSel() {
        const src = map.getSource('ns-sel'); if (!src) return; const f = selId && byId(selId); const out = [];
        if (f) { out.push({ type: 'Feature', properties: {}, geometry: f.geometry }); handlesFor(f).forEach(hd => out.push({ type: 'Feature', properties: { role: hd.role, i: hd.i }, geometry: { type: 'Point', coordinates: hd.pt } })); }
        src.setData({ type: 'FeatureCollection', features: out });
      }

      /* ---------- interaction ---------- */
      const HIT = ['ns-pts', 'ns-line-solid', 'ns-line-dashed', 'ns-line-dotted', 'ns-fill', 'ns-labels'];
      function hit(pt) {
        const box = [[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]], layers = HIT.filter(l => map.getLayer(l));
        const r = map.queryRenderedFeatures(box, { layers }); for (const f of r) { const id = f.properties.id || f.properties.parentId; if (id && byId(id)) return id; } return null;
      }
      function handleAt(pt) { const r = map.queryRenderedFeatures([[pt.x - 8, pt.y - 8], [pt.x + 8, pt.y + 8]], { layers: map.getLayer('ns-sel-handle') ? ['ns-sel-handle'] : [] }); return r.length ? r[0].properties : null; }
      function onDown(e) {
        if (tool !== 'select' || draft) return; const hd = selId && handleAt(e.point);
        if (hd) { dragging = { type: 'handle', role: hd.role, i: hd.i }; map.dragPan.disable(); return; }
        const id = hit(e.point); if (id && id === selId) { dragging = { type: 'move', last: e.lngLat, moved: false }; map.dragPan.disable(); }
      }
      function onUp() { if (dragging) { const d = dragging; dragging = null; map.dragPan.enable(); if (d.moved || d.type === 'handle' && d.moved) push(); } }
      function onMove(e) {
        if (draft) { drawDraft([e.lngLat.lng, e.lngLat.lat]); return; }
        if (!dragging) return; const f = byId(selId); if (!f) return; const p = f.properties, ll = [e.lngLat.lng, e.lngLat.lat];
        if (dragging.type === 'handle') {
          dragging.moved = true;
          if (dragging.role === 'point') f.geometry.coordinates = ll;
          else if (dragging.role === 'v') { if (f.geometry.type === 'LineString') f.geometry.coordinates[dragging.i] = ll; else { const r = f.geometry.coordinates[0]; r[dragging.i] = ll; if (dragging.i === 0) r[r.length - 1] = ll; } }
          else if (dragging.role === 'center') { p.center = ll; f.geometry = NS.geo.circlePolygon(ll, p.radiusKm); }
          else if (dragging.role === 'radius') { p.radiusKm = Math.max(0.05, NS.geo.distKm(p.center, ll)); f.geometry = NS.geo.circlePolygon(p.center, p.radiusKm); }
        } else {
          const dx = e.lngLat.lng - dragging.last.lng, dy = e.lngLat.lat - dragging.last.lat; dragging.last = e.lngLat; dragging.moved = true;
          const mv = c => [c[0] + dx, c[1] + dy], g = f.geometry;
          if (g.type === 'Point') g.coordinates = mv(g.coordinates); else if (g.type === 'LineString') g.coordinates = g.coordinates.map(mv); else g.coordinates = g.coordinates.map(r => r.map(mv));
          if (p.center) p.center = mv(p.center);
        }
        scene.setFeatures(state.features); drawSel();
      }
      function onClick(e) {
        const ll = [e.lngLat.lng, e.lngLat.lat];
        if (tool === 'select') { if (dragging) return; const id = hit(e.point); selectFeature(id); return; }
        if (tool === 'marker') { addFeature('marker', { type: 'Point', coordinates: ll }, { label: '', size: defaults.size }); return; }
        if (tool === 'value') { placeValue(ll); return; }
        if (tool === 'focuspick') { const f = state.focus; if (!f || !NS.Focus.ready()) return; const id = NS.Focus.pick(ll[0], ll[1], f.kind === 'county' ? 'county' : 'state'); if (!id) return;
          f.ids = f.ids.includes(id) ? f.ids.filter(x => x !== id) : f.ids.concat(id); changed = true; scene.installFocus(); scene.installFeatureLayers(); renderLeft(); return; }
        if (tool === 'label') { addFeature('label', { type: 'Point', coordinates: ll }, { label: 'Label', size: 0, labelAnchor: 'center', labelSize: 22 }); return; }
        if (tool === 'circle') { if (!draft) { draft = { kind: 'circle', pts: [ll] }; drawDraft(); } else { const km = NS.geo.distKm(draft.pts[0], ll); if (km < 0.05) return; const c = draft.pts[0]; draft = null; drawDraft(); addFeature('circle', NS.geo.circlePolygon(c, km), { center: c, radiusKm: km }); setTool('select'); } return; }
        if (['line', 'route', 'polygon', 'arrow', 'track'].includes(tool)) { if (!draft) draft = { kind: tool, pts: [] }; draft.pts.push(ll); drawDraft(ll); }
      }
      function onDbl(e) { if (draft && draft.pts.length) { e.preventDefault(); draft.pts.pop(); finishDraft(); } }
      function finishDraft() {
        if (!draft) return; const k = draft.kind, pts = draft.pts; draft = null; drawDraft();
        if (k === 'polygon') { if (pts.length < 3) { toast('A polygon needs at least 3 points.', 'err'); return; } addFeature('polygon', { type: 'Polygon', coordinates: [pts.concat([pts[0]])] }); }
        else { if (pts.length < 2) { toast('A line needs at least 2 points.', 'err'); return; } addFeature(k === 'route' ? 'route' : k, { type: 'LineString', coordinates: pts }, k === 'route' ? { lineStyle: 'dashed' } : k === 'track' ? { size: 7, pointLabels: '' } : {}); }
        setTool('select');
      }
      function setTool(t) { tool = t; draft = null; drawDraft(); mapEl.classList.toggle('draw', t !== 'select'); renderTools(); if (t !== 'select' && t !== 'value' && t !== 'focuspick') panel('right', true); }
      function renderTools() {
        toolbar.innerHTML = ''; toolbar.append(h('button', { class: 'btn sm' + (tool === 'select' ? ' on' : ''), id: 'tool-select', onclick: () => setTool('select'), title: 'Select and edit features' }, 'Select'));
        Object.entries(DRAW).forEach(([k, l]) => toolbar.append(h('button', { class: 'btn sm' + (tool === k ? ' on' : ''), id: 'tool-' + k, onclick: () => setTool(k), title: l + (['line', 'route', 'polygon', 'arrow', 'track'].includes(k) ? ' — click points, double-click or Enter to finish' : k === 'circle' ? ' — click centre then radius' : k === 'value' ? ' — click the map to label the HRRR/GFS amount there (updates with the forecast hour)' : ' — click on the map') }, l)));
        toolbar.append(h('span', { class: 'sep', style: 'width:1px;height:20px;background:var(--border);margin:0 6px' }), h('button', { class: 'btn sm', onclick: undo, title: 'Undo (Ctrl+Z)', id: 'msUndo' }, 'Undo'), h('button', { class: 'btn sm', onclick: redo, title: 'Redo', id: 'msRedo' }, 'Redo'),
          h('span', { class: 'hint', style: 'margin-left:8px' }, tool === 'focuspick' ? 'Show only: click states or counties to add or remove them · Esc when done' : tool === 'select' ? 'Click a feature to edit; drag handles to reshape.' : draft ? 'Enter/double-click to finish · Esc to cancel · Backspace removes last point' : 'Click the map to draw.'));
      }

      /* ---------- left: search, view, style, layers ---------- */
      const q = { text: '', results: [], err: '' };
      const lyrUI = { text: '', onlyOn: false, open: {} };   // data-layer list UI state; survives renderLeft()
      function renderLeft() {
        left.innerHTML = '';
        const input = h('input', { type: 'search', id: 'msSearch', placeholder: 'Search city, county, state, address…', 'aria-label': 'Geographic search', value: q.text, style: 'width:100%', onkeydown: e => { if (e.key === 'Enter') doSearch(e.target.value); }, oninput: e => { q.text = e.target.value; } });
        const res = h('div', { class: 'srlist', id: 'msResults' }, q.err ? h('div', { class: 'tag err', style: 'white-space:normal' }, q.err) : q.results.map(r => h('button', { onclick: () => goto(r) }, r.name, h('small', { class: 'hint', style: 'display:block' }, r.type))));
        left.append(h('div', { class: 'sec' }, h('h4', {}, 'Search'), input, res));
        left.append(h('div', { class: 'sec' }, h('h4', {}, 'Region'), h('div', { class: 'btnrow' }, Object.keys(NS.VIEWS).map(k => h('button', { class: 'btn sm', onclick: () => { scene.fit(NS.VIEWS[k], 10); changed = true; } }, k)))));
        left.append(focusSec());
        const ext = [0, 1, 2, 3].map(() => h('input', { type: 'number', step: 'any', style: 'width:72px' })); const b = map.getBounds(); [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].forEach((v, i) => ext[i].value = v.toFixed(3));
        left.append(h('div', { class: 'sec' }, h('h4', {}, 'Extent (W S E N)'), h('div', { class: 'btnrow' }, ext), h('div', { class: 'btnrow' }, h('button', { class: 'btn sm', id: 'msSetExtent', onclick: () => { const v = ext.map(x => parseFloat(x.value)); if (v.some(isNaN) || v[0] >= v[2] || v[1] >= v[3]) { toast('Enter a valid extent: west < east, south < north.', 'err'); return; } scene.fit([[v[0], v[1]], [v[2], v[3]]], 0); changed = true; } }, 'Fit to extent'), h('button', { class: 'btn sm', onclick: () => { map.easeTo({ bearing: 0, pitch: 0 }); } }, 'Reset north'))));
        // style
        const stSel = h('select', { id: 'msStyle', 'aria-label': 'Basemap style', onchange: async e => { state.style = e.target.value; if (state.style === 'broadcast') state.projection = 'albers'; changed = true; await applyStyle(); } }, Object.entries(NS.STYLES).filter(([k]) => k !== 'broadcast' || NS.config.style).map(([k, v]) => h('option', { value: k, selected: k === state.style }, v.name)));
        const proj = h('select', { id: 'msProj', 'aria-label': 'Projection', onchange: e => { state.projection = e.target.value; changed = true; scene.installAll(); } }, ['mercator', 'albers', 'globe'].map(p => h('option', { value: p, selected: p === state.projection }, p)));
        const cust = state.style === 'custom' ? h('input', { type: 'text', placeholder: 'mapbox://styles/user/id', value: state.customStyle, style: 'width:100%;margin-top:4px', onchange: async e => { state.customStyle = e.target.value.trim(); changed = true; await applyStyle(); } }) : null;
        left.append(h('div', { class: 'sec' }, h('h4', {}, 'Basemap'), h('div', { class: 'prop' }, h('label', {}, 'Style'), stSel), cust, h('div', { class: 'prop' }, h('label', {}, 'Projection'), proj),
          h('div', { class: 'prop' }, h('label', {}, '3D terrain'), h('label', {}, h('input', { type: 'checkbox', id: 'msTerrain', checked: state.terrain3d, disabled: state.projection === 'albers', onchange: e => { state.terrain3d = e.target.checked; changed = true; scene.applyTerrain(); if (state.terrain3d && map.getPitch() < 30) map.easeTo({ pitch: 55 }); } }), ' on (Mercator/globe only)')),
          h('div', { class: 'prop' }, h('label', {}, 'Basemap'), h('label', {}, h('input', { type: 'checkbox', id: 'msBasemap', checked: state.basemap !== false, onchange: e => { state.basemap = e.target.checked; changed = true; scene.applyToggles(); } }), ' visible (off = transparent overlay-only export)')),
          h('div', { class: 'hint' }, (NS.STYLES[state.style] || {}).note || '')));
        // layers
        const styleIds = ((map.getStyle() || {}).layers || []).map(l => l.id), tg = h('div', { class: 'sec' }, h('h4', {}, 'Basemap layers'));
        NS.STYLE_TOGGLES.forEach(t => { const avail = styleIds.some(id => !/^ns-/.test(id) && t.re.test(id)), st = NS.STYLES[state.style] || {}; const on = t.id in state.toggles ? state.toggles[t.id] : !(st.hide && st.hide.test(t.id === 'labels' ? 'label' : t.id));
          tg.append(h('label', { class: 'lyr', style: avail ? '' : 'opacity:.5' }, h('input', { type: 'checkbox', checked: on && avail, disabled: !avail, onchange: e => { state.toggles[t.id] = e.target.checked; changed = true; scene.applyToggles(); } }), h('span', {}, t.name, avail ? '' : h('small', {}, 'not in this style')), h('span'))); });
        left.append(tg);
        const groups = {}; NS.Providers.forEach(p => (groups[p.group] = groups[p.group] || []).push(p));
        const dl = h('div', { class: 'sec' }, h('h4', { title: 'Live layers are only shown when their source returns data. Snapshots are frozen when fetched.' }, 'Data layers'));
        // Filter + collapsible groups. Filtering toggles row visibility in place (no re-render), so the search box keeps focus.
        // Families (SPC Convective/Severe Weather, WPC WSSI, …) hold products (Categorical, Tornado, …), which hold the day layers (WeatherWise order).
        const gEls = [], isOn = p => !!(state.layers[p.id] && state.layers[p.id].on);
        const apply = () => {
          const t = lyrUI.text.trim().toLowerCase(), filtering = !!t || lyrUI.onlyOn;
          gEls.forEach(({ det, g, prods, count }) => {
            let vis = 0, all = 0, on = 0;
            prods.forEach(({ pdet, prod, rows, pcount }) => {
              let pv = 0;
              rows.forEach(({ p, row }) => {
                const hay = (p.name + ' ' + g + ' ' + prod + ' ' + (p.attribution || '')).toLowerCase(), show = (!t || t.split(/\s+/).every(w => hay.includes(w.length > 4 ? w.replace(/s$/, '') : w))) && (!lyrUI.onlyOn || isOn(p));   // every word, any order ("hrrr gust" finds HRRR wind gusts)
                row.style.display = show ? '' : 'none'; if (show) pv++;
              });
              const pon = rows.filter(({ p }) => isOn(p)).length; vis += pv; all += rows.length; on += pon;
              if (pdet) {
                pdet.style.display = pv ? '' : 'none';
                const key = g + '|' + prod; pdet.open = filtering ? pv > 0 : (key in lyrUI.open ? lyrUI.open[key] : pon > 0);
                pcount.textContent = filtering ? pv + ' of ' + rows.length : pon ? pon + ' on' : '';
              }
            });
            det.style.display = vis ? '' : 'none';
            det.open = filtering ? vis > 0 : (g in lyrUI.open ? lyrUI.open[g] : on > 0);
            count.textContent = filtering ? vis + ' of ' + all : all + (on ? ' · ' + on + ' on' : '');
          });
          none.style.display = gEls.some(({ det }) => det.style.display !== 'none') ? 'none' : '';
        };
        const none = h('div', { class: 'hint', style: 'display:none;margin-top:8px' }, 'No layers match.');
        dl.append(h('div', { class: 'row', style: 'gap:6px;margin-top:6px' },
          h('input', { type: 'search', id: 'lyrFilter', placeholder: 'Filter layers…', 'aria-label': 'Filter data layers', value: lyrUI.text, style: 'flex:1;min-width:0', oninput: e => { lyrUI.text = e.target.value; apply(); } }),
          h('label', { class: 'hint', style: 'white-space:nowrap' }, h('input', { type: 'checkbox', id: 'lyrOnlyOn', checked: lyrUI.onlyOn, onchange: e => { lyrUI.onlyOn = e.target.checked; apply(); } }), ' On only')));
        // Quick access: every layer on this map (click to turn off) and the last layers used (click to turn on), so nothing needs digging out of the groups.
        const flip = id => { const c = document.getElementById('lyr-' + id); if (c) c.click(); }, short = n => n.length > 30 ? n.slice(0, 29) + '…' : n;
        const onNow = NS.Providers.filter(isOn), recent = recentIds().map(id => NS.Providers.find(p => p.id === id)).filter(p => p && p.mode !== 'none' && !isOn(p)).slice(0, 6);
        if (onNow.length) dl.append(h('div', { class: 'chips', 'data-on-chips': '' }, h('span', { class: 'hint' }, 'On'), onNow.map(p => h('button', { class: 'chip on', title: 'Turn off ' + p.name, onclick: () => flip(p.id) }, short(p.name), h('span', { 'aria-hidden': 'true' }, ' ×')))));
        if (recent.length) dl.append(h('div', { class: 'chips', 'data-recent-chips': '' }, h('span', { class: 'hint' }, 'Recent'), recent.map(p => h('button', { class: 'chip', title: 'Turn on ' + p.name, onclick: () => flip(p.id) }, h('span', { 'aria-hidden': 'true' }, '+ '), short(p.name)))));
        // Popular: the layers most graphics start from, one click each (hidden once on, or already under Recent).
        const POPULAR = ['spc-d1-overview', 'nws-custom', 'radar-nexrad', 'ero-d1', 'model-hrrr-temp', 'nifc-fire'];
        const POP_LABEL = { 'spc-d1-overview': 'SPC Day 1 outlook', 'nws-custom': 'NWS alerts', 'radar-nexrad': 'Radar', 'ero-d1': 'Excessive rain Day 1', 'model-hrrr-temp': 'HRRR temperature', 'nifc-fire': 'Wildfire perimeters' };
        const popular = POPULAR.map(id => NS.Providers.find(p => p.id === id)).filter(p => p && p.mode !== 'none' && !isOn(p) && !recent.includes(p));
        if (popular.length) dl.append(h('div', { class: 'chips', 'data-popular-chips': '' }, h('span', { class: 'hint' }, 'Popular'), popular.map(p => h('button', { class: 'chip', 'data-popular': p.id, title: 'Turn on ' + p.name, onclick: () => flip(p.id) }, h('span', { 'aria-hidden': 'true' }, '+ '), POP_LABEL[p.id] || short(p.name)))));
        emptyHint.hidden = onNow.length > 0 || (state.features.features || []).length > 0;
        const remember = (det, key) => det.addEventListener('toggle', () => { if (!lyrUI.text.trim() && !lyrUI.onlyOn) lyrUI.open[key] = det.open; });
        Object.entries(groups).forEach(([g, ps]) => {
          const count = h('small', { style: 'display:inline;margin-left:6px;font-weight:400' }), det = h('details', { class: 'lgrp', 'data-group': g }, h('summary', {}, g, count));
          remember(det, g);
          const byProd = new Map(); ps.forEach(p => (byProd.get(p.product) || byProd.set(p.product, []).get(p.product)).push(p));
          // A family with a single product of the same name (e.g. WPC Excessive Rainfall) lists its days directly.
          const flat = byProd.size === 1 && ([...byProd.keys()][0] === '' || ps.length === 1 || g.endsWith([...byProd.keys()][0]));
          const prods = [...byProd.entries()].map(([prod, list]) => {
            const rows = list.map(p => ({ p, row: layerRow(p) }));
            if (flat) { rows.forEach(r => det.append(r.row)); return { prod, rows }; }
            const pcount = h('small', { style: 'display:inline;margin-left:6px;font-weight:400' }), pdet = h('details', { class: 'lprod', 'data-product': prod }, h('summary', {}, prod, pcount));
            remember(pdet, g + '|' + prod); rows.forEach(r => pdet.append(r.row)); det.append(pdet);
            return { pdet, prod, rows, pcount };
          });
          gEls.push({ det, g, prods, count }); dl.append(det);
        });
        dl.append(none); apply();
        left.append(dl);
        left.append(importExportSec(), savedViewsSec());
        collapsify(left); left.prepend(closeX('left'));
        renderTimeline();
      }
      function layerRow(p) {
        const cfg = state.layers[p.id] || {}, st = NS.statusFor(state, p), tagCls = { ok: 'ok', error: 'err', stale: 'warn', loading: '', unavailable: '', idle: '', empty: 'warn', off: '' }[st.state];
        const cb = h('input', { type: 'checkbox', id: 'lyr-' + p.id, checked: !!cfg.on, disabled: p.mode === 'none', 'aria-label': p.name, onchange: async e => { if (e.target.checked) addRecent(p.id); state.layers[p.id] = Object.assign({ opacity: 0.85 }, state.layers[p.id], { on: e.target.checked }); const o = state.layerOrder.indexOf(p.id); if (e.target.checked && o < 0) { if (p.mode === 'image') state.layerOrder.unshift(p.id); else state.layerOrder.push(p.id); } if (!e.target.checked && o >= 0) state.layerOrder.splice(o, 1); changed = true;   // model images go under the vector layers
          if (e.target.checked && (p.mode.startsWith('geojson') || p.mode === 'image') && !state.layerData[p.id]) { await NS.fetchLayer(state, p.id, renderLeft); }
          scene.installOverlays(); renderLeft(); } });
        const row = h('div', { class: 'lyr' }, cb, h('div', {}, p.name, h('small', {}, p.attribution || ''), h('span', { class: 'tag ' + (tagCls || ''), style: 'margin-top:2px' }, st.text)),
          h('div', { class: 'row', style: 'gap:2px' }, cfg.on && (p.mode.startsWith('geojson') || p.mode === 'image') && p.mode !== 'geojson-static' ? h('button', { class: 'btn sm', title: 'Refresh data', onclick: async () => { delete state.layerData[p.id]; await NS.fetchLayer(state, p.id, renderLeft); scene.installOverlays(); renderLeft(); } }, '⟳') : null,
            cfg.on ? [h('button', { class: 'btn sm', title: 'Move up', 'aria-label': 'Move layer up', onclick: () => moveLayer(p.id, 1) }, '↑'), h('button', { class: 'btn sm', title: 'Move down', 'aria-label': 'Move layer down', onclick: () => moveLayer(p.id, -1) }, '↓')] : null));
        if (cfg.on) row.append(h('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: cfg.opacity == null ? 0.85 : cfg.opacity, 'aria-label': p.name + ' opacity', oninput: e => { cfg.opacity = +e.target.value; changed = true; scene.installOverlays(); } }));
        if (cfg.on && p.mode === 'image' && p.model) row.append(modelControls(p, cfg));   // HRRR / RRFS / GFS only (MRMS radar layers have no run / hour)
        if (cfg.on && p.minAcres) row.append(h('label', { class: 'hint', style: 'grid-column:2/4' }, 'Smallest fire shown ', h('select', { 'data-min-acres': p.id, 'aria-label': p.name + ' minimum size', onchange: async e => { cfg.minAcres = +e.target.value; changed = true; delete state.layerData[p.id]; await NS.fetchLayer(state, p.id, renderLeft); scene.installOverlays(); renderLeft(); } },
          [[1000, '1,000 acres'], [500, '500 acres'], [100, '100 acres'], [10, '10 acres'], [0, 'all sizes']].map(([v, l]) => h('option', { value: v, selected: v === (cfg.minAcres == null ? 100 : +cfg.minAcres) }, l)))));
        if (cfg.on && p.within) {
          const vis = state.layerData[p.id] && NS.visibleData(state, p), w = vis && vis.within;
          row.append(h('label', { class: 'hint', style: 'grid-column:2/4' }, 'Show ', h('select', { 'data-within': p.id, 'aria-label': p.name + ' area', onchange: e => { cfg.within = e.target.value || undefined; changed = true; scene.installOverlays(); renderLeft(); } },
            [['', 'all burn scars'], ['ero', 'only inside Excessive Rainfall areas'], ['flood', 'only inside Excessive Rainfall or flood warning areas']].map(([v, l]) => h('option', { value: v, selected: v === (cfg.within || '') }, l))),
            w ? h('span', { class: w.areas ? 'tag ok' : 'tag warn', 'data-within-count': p.id, style: 'margin-left:6px;white-space:normal' }, w.areas ? vis.features.length + ' of ' + w.of + ' inside' : 'Turn on a WPC Excessive Rainfall layer' + (w.mode === 'flood' ? ' or flood warnings' : '') + ' on this map') : null));
        }
        if (cfg.on && p.id === 'evac-zones') row.append(h('label', { class: 'hint', style: 'grid-column:2/4' }, 'Sources ', h('select', { 'data-evac-src': '', 'aria-label': 'Evacuation sources', onchange: async e => { cfg.src = e.target.value; changed = true; delete state.layerData[p.id]; await NS.fetchLayer(state, p.id, renderLeft); scene.installOverlays(); renderLeft(); } },
          [['both', 'Cal OES + FEMA IPAWS'], ['caloes', 'Cal OES only (California zones)'], ['ipaws', 'FEMA IPAWS only']].map(([v, l]) => h('option', { value: v, selected: v === (cfg.src || 'both') }, l))),
          cfg.src === 'caloes' ? null : h('select', { 'data-evac-hours': '', 'aria-label': 'IPAWS alerts sent within', style: 'margin-left:4px', title: 'FEMA IPAWS alerts sent within this time (an alert\'s expiry is only its broadcast window)', onchange: async e => { cfg.hours = +e.target.value; changed = true; delete state.layerData[p.id]; await NS.fetchLayer(state, p.id, renderLeft); scene.installOverlays(); renderLeft(); } },
            [24, 48, 72].map(v => h('option', { value: v, selected: v === (+cfg.hours || 48) }, 'IPAWS: last ' + v + ' h'))),
          (() => { const d = state.layerData[p.id] && state.layerData[p.id].data, fs = (d && d.features) || [], n = s => fs.filter(f => f.properties.src === s).length; return d ? h('span', { class: 'tag ' + (fs.length ? 'ok' : 'warn'), 'data-evac-count': '', style: 'margin-left:6px;white-space:normal' }, fs.length ? [n('Cal OES') ? n('Cal OES') + ' Cal OES zones' : '', n('FEMA IPAWS') ? n('FEMA IPAWS') + ' IPAWS alert areas' : ''].filter(Boolean).join(' · ') : 'No active evacuation zones') : null; })(),
          h('div', { class: 'evac-colors', style: 'display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:4px' }, Object.entries(NS.EVAC_STATUS).map(([k, [t, def]]) => h('label', { class: 'hint', style: 'display:flex;align-items:center;gap:4px' },
            h('input', { type: 'color', 'data-evac-color': k, 'aria-label': t + ' color', value: (cfg.colors && cfg.colors[k]) || def, style: 'width:26px;height:20px;padding:0',
              oninput: e => { cfg.colors = Object.assign({}, cfg.colors, { [k]: e.target.value }); changed = true; const d = state.layerData[p.id]; if (d && d.data) NS.evacColor(d.data, cfg); scene.installOverlays(); } }),
            { order: 'Order', warning: 'Warning', shelter: 'Shelter in place' }[k]))),
          (() => { const d = state.layerData[p.id] && state.layerData[p.id].data; return d && d.stale ? h('div', { class: 'hint', 'data-evac-stale': '' }, d.stale + '.') : null; })()));
        if (cfg.on && p.style && p.style.kind === 'poly' && p.mode === 'geojson') row.append(h('div', { class: 'hint', style: 'grid-column:2/4;display:flex;flex-wrap:wrap;gap:4px 12px' },
          h('label', {}, h('input', { type: 'checkbox', id: p.id === 'nws-custom' ? 'nwsOutline' : 'outline-' + p.id, 'data-outline': p.id, checked: !!cfg.outline, onchange: e => { cfg.outline = e.target.checked; if (cfg.outline) cfg.smooth = false; changed = true; scene.installOverlays(); renderLeft(); } }), ' Outline only', h('span', { class: 'hint' }, ' (thick lines; data underneath stays visible)')),
          p.smoothable ? h('label', {}, h('input', { type: 'checkbox', 'data-smooth': p.id, checked: !!cfg.smooth && !cfg.outline, disabled: !!cfg.outline, onchange: e => { cfg.smooth = e.target.checked; changed = true; scene.installOverlays(); renderLeft(); } }), ' Smooth', h('span', { class: 'hint' }, ' (blend WPC\'s contour bands)')) : null));
        const det = h('details', { style: 'grid-column:2/4' }, h('summary', { class: 'hint' }, 'About this layer'), h('div', { class: 'hint' }, p.supplies, h('br'), 'Updates: ' + p.updateFreq, h('br'), 'Limitations: ' + p.limitations)); row.append(det); return row;
      }
      /* ---------- model timeline: a Pivotal Weather style bar under the map ----------
         For the model layer shown (HRRR/GFS): ⏮ ◀ ⏵ ▶ ⏭, then a strip with one cell per forecast step of the run. Click or drag
         across it to scrub (shaded = loaded, hatched = not published yet), arrow keys step. Play loops the whole run, first published
         step to last; Pause (or grabbing the strip) leaves the map on the step shown, as if it had been picked. Frames read once are
         kept for the run, so going back over them is instant. The bar is outside the frame, so it is never in an export. */
      const loops = {}, frameCache = {}, tlTarget = {}, tlShown = {};
      let tlId = null, scrub = null, closed = false;
      function stopLoop(id, keep) {
        const L = loops[id]; if (!L) return; clearTimeout(L.timer); L.stopped = true; delete loops[id]; if (scene) scene.fadeMs = 220;
        if (keep) { changed = true; renderLeft(); const p = NS.Providers.find(x => x.id === id); if (p) settle(p); } else renderTimeline();
      }
      /* Step in hours; 0.25 = every 15 minutes (HRRR sub-hourly output for gusts, radar, temperature: real model frames). */
      const loopEvery = p => { const q = NS.Models.subhOk(p.model, p.field), v = +(sessionStorage.getItem('nsgs.loopEvery.' + p.model) || (p.model === 'gfs' ? 6 : 1)); return v < 1 && !q ? 1 : v; };   // hourly by default: AWS frames, whole run in seconds; 15 min is one click away
      const stepOf = k => ({ fhr: Math.floor(k + 1e-6), min: Math.round((k - Math.floor(k + 1e-6)) * 60) });
      const curStep = cfg => (cfg.fhr == null ? 1 : +cfg.fhr) + (+cfg.min || 0) / 60;
      const modelLayers = () => NS.Providers.filter(p => p.mode === 'image' && p.model && state.layers[p.id] && state.layers[p.id].on);
      const metaOf = p => { const d = state.layerData[p.id]; return d && d.data && d.data.meta; };
      /* The run's steps at the chosen step size; pub = published on NOAA's bucket (unknown = assumed published). */
      function tlSteps(p, run) {
        const M = NS.Models.MODELS[p.model], F = NS.Models.FIELDS[p.field], every = loopEvery(p), av = NS.Models.availableCached(p.model, run);
        const all = M.hours(run).filter(k => !(F.noF0 && k === 0));
        let ks = all.filter((k, i) => i === all.length - 1 || (k - all[0]) % Math.max(1, every) === 0);
        if (every < 1) ks = all.flatMap((k, i) => i < all.length - 1 && all[i + 1] === k + 1 ? [k, k + 0.25, k + 0.5, k + 0.75] : [k]);   // + the 15, 30, 45 minute steps
        return ks.map(k => ({ k, pub: !av || av.includes(Math.ceil(k - 1e-6)) }));
      }
      function cacheFor(p, run) { const mode = loopEvery(p) < 1 ? 'q' : 'h', c = frameCache[p.id]; return c && c.run === run && c.mode === mode ? c : (frameCache[p.id] = { run, mode, frames: new Map(), pending: new Map() }); }
      function fetchStep(p, C, k) {
        if (C.frames.has(k)) return Promise.resolve(C.frames.get(k));
        if (!C.pending.has(k)) C.pending.set(k, p.fetch(Object.assign({ run: C.run, noAws: C.mode === 'q' }, stepOf(k))).then(d => { C.frames.set(k, d); return d; }).finally(() => C.pending.delete(k)));
        return C.pending.get(k);
      }
      /* Load every published step of the run up front (6 at a time, nearest the step shown first), like WeatherWise: scrubbing and
         Play then only swap frames already in memory. Runs again for a new run / step size (a new frame cache). */
      async function prefetch(p) {
        const meta = metaOf(p); if (!meta) return; const C = cacheFor(p, meta.run); if (C.prefetch) return; C.prefetch = true;
        try { await NS.Models.availableHours(p.model, meta.run); } catch (e) {}
        if (frameCache[p.id] !== C) return;
        const cur = curStep(state.layers[p.id]), ks = tlSteps(p, meta.run).filter(s => s.pub).map(s => s.k).sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur));
        let i = 0; renderTimeline();
        const worker = async () => { while (i < ks.length && frameCache[p.id] === C && !closed) { const k = ks[i++]; if (C.frames.has(k)) continue; try { await fetchStep(p, C, k); } catch (e) { C.failed = (C.failed || 0) + 1; } updateTimeline(p); } };
        await Promise.all(Array.from({ length: C.mode === 'q' ? 2 : 6 }, worker)); C.done = true; updateTimeline(p);   // 15-minute steps are drawn by our Supabase function: gently
      }
      function showFrame(p, k, data) {
        const cfg = state.layers[p.id], st = stepOf(k); cfg.fhr = st.fhr; cfg.min = st.min; tlShown[p.id] = k;
        state.layerData[p.id] = { fetchedAt: Date.now(), data }; scene.installOverlays(p.id); fastValues(p); updateTimeline(p);   // only this layer changed
      }
      /* Value labels follow every frame shown (scrub / Play) from the frame's own values (data.sample); the picked step is then
         re-read from the exact grid by refreshValues (settle). */
      function fastValues(p) {
        const d = state.layerData[p.id] && state.layerData[p.id].data; if (!d || !d.sample) return;
        const vs = feats().filter(f => f.properties.kind === 'value' && f.properties.valueOf === p.id); if (!vs.length) return;
        const desc = p.describe(d);
        vs.forEach(f => { const q = f.properties, [lon, lat] = f.geometry.coordinates; q.label = NS.Models.fmtValue(d.meta.field, d.sample(lon, lat), q.valueUnits); q.valueNote = String(q.valueNote || '').split(' · ')[0] + ' · ' + desc; });
        scene.setFeatures(state.features); changed = true;
      }
      /* Switch the player's layer to another model / field (same run when the model stays, same forecast hour where it exists). */
      async function switchModel(p, model, field) {
        const F = NS.Models.FIELDS[field]; if (!F.models.includes(model)) field = Object.keys(NS.Models.FIELDS).find(k => NS.Models.FIELDS[k].models.includes(model) && k === p.field) || 'temp';
        const id = 'model-' + model + '-' + field, q = NS.Providers.find(x => x.id === id); if (!q || q.id === p.id) return;
        stopLoop(p.id); const old = state.layers[p.id], same = model === p.model, M = NS.Models.MODELS[model];
        let fhr = Math.min(+old.fhr || 1, model === 'hrrr' ? 18 : model === 'rrfs' ? 84 : 384); if (NS.Models.FIELDS[field].noF0 && !fhr) fhr = 1;
        if (model === 'gfs' && fhr > 120 && fhr % 3) fhr -= fhr % 3;
        state.layers[id] = Object.assign({ opacity: 0.85 }, state.layers[id], { on: true, run: same ? old.run : 'latest', fhr, min: 0, opacity: old.opacity == null ? 0.85 : old.opacity, cityValues: old.cityValues });
        old.on = false; const o = state.layerOrder.indexOf(p.id), o2 = state.layerOrder.indexOf(id); if (o2 >= 0) state.layerOrder.splice(o2, 1);
        if (o >= 0) state.layerOrder.splice(state.layerOrder.indexOf(p.id), 1, id); else state.layerOrder.unshift(id);
        feats().forEach(f => { if (f.properties.kind === 'value' && f.properties.valueOf === p.id) f.properties.valueOf = id; });
        tlId = id; changed = true; delete state.layerData[id]; tlTarget[id] = tlShown[id] = undefined;
        renderTimeline(); await NS.fetchLayer(state, id, renderLeft); scene.installOverlays(); renderLeft();
        if (!state.layerData[id]) { const e = NS.layerStatus[id]; toast(M.name + ' ' + NS.Models.FIELDS[field].name + ': ' + ((e && e.error) || 'could not load'), 'err', 7000); return; }
        if (state.layers[id].cityValues) labelCities(q, true, true); else refreshValues(q);
      }
      /* After a step is picked (not while dragging or playing): value labels follow it, the left panel shows it. */
      function settle(p) {
        if (scrub || loops[p.id]) return; renderLeft();
        refreshValues(p);
      }
      async function goTo(p, k) {
        const meta = metaOf(p); if (!meta || tlTarget[p.id] === k && tlShown[p.id] === k) return;
        const cfg = state.layers[p.id], st = stepOf(k); cfg.fhr = st.fhr; cfg.min = st.min; changed = true; tlTarget[p.id] = k;
        const C = cacheFor(p, meta.run); updateTimeline(p);
        let data = C.frames.get(k);
        if (!data) {
          if (scrub) { await new Promise(r => setTimeout(r, 120)); if (tlTarget[p.id] !== k) return; }   // dragging fast: only load where it stops
          try { data = await fetchStep(p, C, k); } catch (e) { if (tlTarget[p.id] === k) { toast(NS.Models.stepLabel(st.fhr, st.min) + ': ' + e.message, 'err', 6000); tlTarget[p.id] = tlShown[p.id]; updateTimeline(p); } return; }
        }
        if (tlTarget[p.id] !== k || loops[p.id]) return;
        showFrame(p, k, data); if (!scrub) settle(p);
      }
      async function playLoop(p) {
        if (loops[p.id]) { stopLoop(p.id, true); return; }
        const meta = metaOf(p), cfg = state.layers[p.id]; if (!meta) return;
        try { await NS.Models.availableHours(p.model, meta.run); } catch (e) {}   // published steps only
        const every = loopEvery(p), list = tlSteps(p, meta.run).filter(s => s.pub).map(s => s.k);
        if (list.length < 2) { toast('Only one step of this run is published so far.', 'err'); return; }
        const C = cacheFor(p, meta.run), cur = curStep(cfg), start = Math.max(0, list.indexOf(cur));
        if (!C.frames.has(cur)) C.frames.set(cur, state.layerData[p.id].data);
        const L = loops[p.id] = { list, i: start, speed: +(sessionStorage.getItem('nsgs.loopSpeed') || 700), stopped: false };
        const frameMs = () => every < 1 ? L.speed / 3 : L.speed;   // 15-minute frames: same pace per hour, ~4x smoother
        renderTimeline();
        const show = () => {
          if (L.stopped || !scene) return;
          scene.fadeMs = Math.min(900, Math.max(120, frameMs() * 0.75));   // each frame flows into the next over most of the frame time
          if (scene.imagesReady && !scene.imagesReady(p.id)) { L.timer = setTimeout(show, 40); return; }   // previous step still fading in: wait, never skip it
          if (L.list.filter(k => C.frames.has(k)).length > 1) {
            L.i = (L.i + 1) % L.list.length; while (!C.frames.has(L.list[L.i])) L.i = (L.i + 1) % L.list.length;
            const k = L.list[L.i]; tlTarget[p.id] = k; showFrame(p, k, C.frames.get(k));
          }
          L.timer = setTimeout(show, L.i === L.list.length - 1 ? L.speed * 2.5 : frameMs());   // hold on the last step
        };
        L.timer = setTimeout(show, L.speed);
        for (const k of list.slice(start).concat(list.slice(0, start))) {   // load from the step shown onward while already playing what is loaded
          if (L.stopped) return; if (C.frames.has(k)) continue;
          try { await fetchStep(p, C, k); updateTimeline(p); }
          catch (e) { L.list = L.list.filter(x => x !== k); if (!L.stopped) toast('Skipped ' + NS.Models.stepLabel(stepOf(k).fhr, stepOf(k).min) + ': ' + e.message, 'err', 5000); }
        }
      }
      function renderTimeline() {
        if (scrub) return;
        const ps = modelLayers(), was = timeline.hidden; timeline.innerHTML = ''; timeline.hidden = !ps.length; if (!ps.length) validPill.hidden = true;
        if (was !== timeline.hidden) setTimeout(fit, 0);
        if (!ps.length) return;
        const p = ps.find(x => x.id === tlId) || ps[0]; tlId = p.id;
        const cfg = state.layers[p.id], meta = metaOf(p), run = meta ? meta.run : null, L = loops[p.id];
        if (run && !NS.Models.availableCached(p.model, run)) NS.Models.availableHours(p.model, run).then(() => renderTimeline()).catch(() => {});   // mark steps not published yet
        const steps = run ? tlSteps(p, run) : [], n = steps.length;
        const idxOf = k => { let j = -1; steps.forEach((s, i) => { if (s.k <= k + 1e-6) j = i; }); return Math.max(0, j); };
        const pubNear = (i, d) => { for (let j = i; j >= 0 && j < n; j += d || -1) if (steps[j].pub) return j; for (let j = i; j >= 0 && j < n; j -= d || -1) if (steps[j].pub) return j; return -1; };
        const go = (i, d) => { if (!n) return; const j = pubNear(Math.max(0, Math.min(n - 1, i)), d); if (j < 0) return; if (loops[p.id]) stopLoop(p.id, false); goTo(p, steps[j].k); };
        const cur = () => idxOf(tlTarget[p.id] != null ? tlTarget[p.id] : curStep(cfg));
        const btn = (txt, label, fn, extra) => h('button', Object.assign({ class: 'btn sm', 'aria-label': label, title: label, disabled: !meta || n < 2, onclick: fn }, extra || {}), txt);
        const strip = h('div', { class: 'tl-strip', role: 'slider', tabindex: 0, 'aria-label': p.name + ' forecast step', 'aria-valuemin': 0, 'aria-valuemax': Math.max(0, n - 1), 'data-tl-strip': p.id },
          steps.map(s => h('div', { class: 'tl-cell' + (s.pub ? '' : ' np') + (Math.abs(s.k - Math.round(s.k)) < 1e-6 ? ' hr' : ''), 'data-k': s.k, title: NS.Models.stepLabel(stepOf(s.k).fhr, stepOf(s.k).min) + ' · ' + NS.Models.fmtValid(run + s.k * 3600000) + (s.pub ? '' : ' · not published yet') })));
        const at = e => { const r = strip.getBoundingClientRect(); return Math.floor((e.clientX - r.left) / r.width * n); };
        strip.addEventListener('pointerdown', e => { if (!meta || !n) return; e.preventDefault(); strip.focus(); strip.setPointerCapture(e.pointerId); if (loops[p.id]) stopLoop(p.id, false); scrub = p.id; scene.fadeMs = 0; go(at(e)); });   // dragging: frames swap instantly (no crossfade), like WeatherWise
        strip.addEventListener('pointermove', e => { if (scrub === p.id) go(at(e)); });
        const up = () => { if (scrub !== p.id) return; scrub = null; scene.fadeMs = 220; if (tlShown[p.id] === tlTarget[p.id]) settle(p); };
        strip.addEventListener('pointerup', up); strip.addEventListener('pointercancel', up); strip.addEventListener('lostpointercapture', up);
        strip.addEventListener('keydown', e => {
          const k = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
          if (k) { e.preventDefault(); go(cur() + k, k); } else if (e.key === 'Home') { e.preventDefault(); go(0, 1); } else if (e.key === 'End') { e.preventDefault(); go(n - 1, -1); } else if (e.key === ' ') { e.preventDefault(); playLoop(p); }
        });
        // hour numbers under the strip, spaced so they never crowd
        const whole = steps.filter(s => Math.abs(s.k - Math.round(s.k)) < 1e-6), span = whole.length ? whole[whole.length - 1].k - whole[0].k : 0;
        const stride = [1, 2, 3, 6, 12, 24, 48].find(x => span / x <= 16) || 48;
        const tickText = k => { const d = new Date(run + k * 3600000), hr = d.getHours(); const day = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase(); return stride >= 24 || hr === 0 ? day : ((hr + 11) % 12 + 1) + (hr < 12 ? 'a' : 'p'); };
        const ticks = h('div', { class: 'tl-ticks', 'aria-hidden': 'true' }, steps.map((s, i) => Math.abs(s.k - Math.round(s.k)) < 1e-6 && Math.round(s.k) % stride === 0 ? h('span', { style: 'left:' + ((i + 0.5) / n * 100) + '%', title: 'F' + String(Math.round(s.k)).padStart(2, '0') }, tickText(Math.round(s.k))) : null));
        const FL = NS.Models.FIELDS, fieldsOf = mid => Object.keys(FL).filter(k => FL[k].models.includes(mid));
        timeline.append(
          ...(ps.length > 1 ? [h('select', { 'aria-label': 'Timeline layer', 'data-tl-layer': '', title: 'Model layer the player drives', onchange: e => { tlId = e.target.value; renderTimeline(); } }, ps.map(x => h('option', { value: x.id, selected: x.id === p.id }, x.name)))] : []),
          h('div', { class: 'tl-pick' },
            h('select', { 'aria-label': 'Model', 'data-tl-model': '', onchange: e => switchModel(p, e.target.value, p.field) }, Object.values(NS.Models.MODELS).map(M => h('option', { value: M.id, selected: M.id === p.model }, M.name))),
            h('select', { 'aria-label': 'Model field', 'data-tl-field': '', onchange: e => switchModel(p, p.model, e.target.value) }, fieldsOf(p.model).map(k => h('option', { value: k, selected: k === p.field }, FL[k].name))),
            h('select', { 'aria-label': 'Model run', 'data-tl-run': '', onchange: e => { cfg.run = e.target.value; const r = cfg.run === 'latest' ? NS.Models.latestRunCached(p.model) : +cfg.run, av = r && NS.Models.availableCached(p.model, r); if (av && av.length && !av.includes(+cfg.fhr)) { cfg.fhr = av[av.length - 1]; cfg.min = 0; } reloadModel(p); } }, NS.Models.runOptions(h, p.model, cfg.run || 'latest')),
            h('label', { class: 'tl-cities', title: 'Model amount under every city label on the map, updated on every frame' }, h('input', { type: 'checkbox', 'data-tl-cities': '', checked: !!cfg.cityValues, disabled: !meta, onchange: e => { cfg.cityValues = e.target.checked; changed = true;
              if (cfg.cityValues) labelCities(p, true, true); else { state.features.features = feats().filter(f => !(f.properties.kind === 'value' && f.properties.valueOf === p.id && !f.properties.pinned)); push(); } } }), 'City values')),
          h('div', { class: 'tl-btns' },
            btn('⏮', 'First forecast step', () => go(0, 1)),
            btn('◀', 'Previous forecast hour', () => go(cur() - 1, -1)),
            btn(L ? '⏸' : '⏵', L ? 'Pause on the step shown' : 'Play the whole model run as a loop', () => playLoop(p), { id: 'loopPlay-' + p.id, class: 'btn sm tl-play' + (L ? ' on' : ' primary') }),
            btn('▶', 'Next forecast hour', () => go(cur() + 1, 1)),
            btn('⏭', 'Last forecast step', () => go(n - 1, -1))),
          h('div', { class: 'tl-wrap' }, strip, ticks),
          h('span', { class: 'tl-label', 'data-loop-label': p.id, 'aria-live': 'polite' }),
          h('select', { 'aria-label': 'Step', 'data-loop-every': p.id, title: 'Forecast steps on the timeline (and in the loop)', onchange: e => { sessionStorage.setItem('nsgs.loopEvery.' + p.model, e.target.value); if (loops[p.id]) stopLoop(p.id, false); renderTimeline(); } },
            (NS.Models.subhOk(p.model, p.field) ? [[0.25, '15 min']] : []).concat([[1, '1 h'], [3, '3 h'], [6, '6 h']]).map(([v, l]) => h('option', { value: v, selected: v === loopEvery(p) }, l))),
          h('select', { 'aria-label': 'Loop speed', 'data-loop-speed': p.id, title: 'Loop speed', onchange: e => { sessionStorage.setItem('nsgs.loopSpeed', e.target.value); if (loops[p.id]) loops[p.id].speed = +e.target.value; } },
            [[1200, 'Slow'], [700, 'Normal'], [350, 'Fast']].map(([v, l]) => h('option', { value: v, selected: v === +(sessionStorage.getItem('nsgs.loopSpeed') || 700) }, l))));
        timeline._steps = steps; updateTimeline(p); if (meta) prefetch(p);
      }
      /* Cheap refresh while playing / scrubbing: shading, the step shown, the label. */
      function updateTimeline(p) {
        if (tlId !== p.id || timeline.hidden) return;
        const meta = metaOf(p), cfg = state.layers[p.id], C = meta && frameCache[p.id] && frameCache[p.id].run === meta.run ? frameCache[p.id] : null, L = loops[p.id];
        const k = tlTarget[p.id] != null && tlTarget[p.id] !== tlShown[p.id] ? tlTarget[p.id] : curStep(cfg), steps = timeline._steps || [];
        let ci = -1; steps.forEach((s, i) => { if (s.k <= k + 1e-6) ci = i; });
        timeline.querySelectorAll('.tl-cell').forEach((c, i) => { c.classList.toggle('ld', !!C && C.frames.has(steps[i].k)); c.classList.toggle('cur', i === ci); });
        const strip = timeline.querySelector('.tl-strip'); if (strip) { strip.setAttribute('aria-valuenow', Math.max(0, ci)); strip.setAttribute('aria-valuetext', NS.Models.stepLabel(stepOf(k).fhr, stepOf(k).min)); }
        const lab = timeline.querySelector('.tl-label'); if (!lab || !meta) return;
        const st = stepOf(k), loading = tlTarget[p.id] != null && tlTarget[p.id] !== tlShown[p.id] && !L, ready = L && C ? L.list.filter(x => C.frames.has(x)).length : 0, pre = !L && C && C.prefetch && !C.done ? steps.filter(s => s.pub && C.frames.has(s.k)).length + '/' + steps.filter(s => s.pub).length : '';
        lab.textContent = NS.Models.stepLabel(st.fhr, st.min) + ' · ' + NS.Models.fmtValid(meta.run + k * 3600000) + (loading ? ' · loading…' : '') + (L && ready < L.list.length ? ' · loading ' + ready + '/' + L.list.length : '') + (pre ? ' · loading run ' + pre : '');
        validPill.hidden = false; validPill.textContent = NS.Models.fmtValidLong(meta.run + k * 3600000, st.fhr, st.min);
      }
      async function reloadModel(p) {
        stopLoop(p.id); delete state.layerData[p.id]; tlTarget[p.id] = tlShown[p.id] = undefined; changed = true; await NS.fetchLayer(state, p.id, renderLeft); scene.installOverlays(); renderLeft();
        // value labels from this layer must match the step shown: redo them, or remove them if the new run failed to load
        if (feats().some(f => f.properties.kind === 'value' && f.properties.valueOf === p.id)) {
          if (state.layerData[p.id]) { if (state.layers[p.id].cityValues) await labelCities(p, true, true); else await refreshValues(p); } else { state.features.features = feats().filter(f => !(f.properties.kind === 'value' && f.properties.valueOf === p.id)); push(); }
        }
      }
      /* Model layers (HRRR/GFS on AWS): run picker and value labels here; forecast steps and Play are on the timeline under the map. */
      function modelControls(p, cfg) {
        const meta = metaOf(p);
        const reload = () => reloadModel(p);
        if (NS.Models.latestRunCached(p.model) == null) NS.Models.latestRun(p.model).then(() => renderLeft()).catch(() => {});
        const runSel = h('select', { 'aria-label': p.name + ' run', 'data-model-run': p.id, onchange: e => { cfg.run = e.target.value; const r = cfg.run === 'latest' ? NS.Models.latestRunCached(p.model) : +cfg.run, av = r && NS.Models.availableCached(p.model, r); if (av && av.length && !av.includes(+cfg.fhr)) { cfg.fhr = av[av.length - 1]; cfg.min = 0; } reload(); } }, NS.Models.runOptions(h, p.model, cfg.run || 'latest'));
        const onTl = tlId === p.id || !modelLayers().some(x => x.id === tlId);
        return h('div', { style: 'grid-column:2/4;display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-top:4px' },   // run, hour and Play are on the player under the map
          onTl ? null : h('button', { class: 'btn sm', onclick: () => { tlId = p.id; renderTimeline(); renderLeft(); } }, 'Show on the player'),
          h('button', { class: 'btn sm', id: 'valLabels-' + p.id, disabled: !meta, title: 'Write the model value above each city label shown on the map', onclick: () => labelCities(p) }, 'Label cities with values'));
      }
      async function labelCities(p, quiet, units) {
        const d = state.layerData[p.id] && state.layerData[p.id].data; if (!d || !d.meta) return;
        let fld; try { fld = d.sample ? { sample: d.sample } : await NS.Models.loadField(d.meta.model, d.meta.field, d.meta.run, d.meta.fhr, d.meta.min); } catch (e) { toast('Could not read the model values: ' + e.message, 'err'); return; }
        const ids = ((map.getStyle() || {}).layers || []).filter(l => l.type === 'symbol' && !/^ns-/.test(l.id) && /(city|settlement|place|town)/.test(l.id) && /label/.test(l.id) && map.getLayoutProperty(l.id, 'visibility') !== 'none').map(l => l.id);
        const seen = new Set(), out = [];
        map.queryRenderedFeatures({ layers: ids }).forEach(f => {
          const nm = f.properties.name_en || f.properties.name; if (!nm || seen.has(nm) || f.geometry.type !== 'Point') return; seen.add(nm);
          const [lon, lat] = f.geometry.coordinates, v = fld.sample ? fld.sample(lon, lat) : NS.Models.value(fld, lon, lat); if (isNaN(v)) return;
          const txt = NS.Models.fmtValue(d.meta.field, v, units);
          out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: Object.assign({}, defaults, { id: NS.uid('f'), kind: 'value', label: txt, labelSize: 24, labelColor: '#FFFFFF', valueOf: p.id, valueUnits: !!units, valueNote: nm + ' · ' + p.describe(d) }) });
        });
        if (!out.length) { toast('No city labels are visible on the map to label. Turn on city labels or zoom in.', 'err'); return; }
        state.features.features = feats().filter(f => !(f.properties.kind === 'value' && f.properties.valueOf === p.id && !f.properties.pinned)).concat(out); push();
        if (fld.sample && !loops[p.id]) refreshValues(p);   // frame values first, then the exact grid
        if (!quiet) toast(out.length + ' value labels added (' + p.describe(d) + '). They are redone automatically when you change the hour or run.', 'ok', 7000);
      }
      /* "Model value" labels: the model amount at a clicked point (kind 'value', pinned, centred on the point). Like city values
         they are redone for every forecast hour (here, after Apply, and per frame in GIF / Animation exports). */
      const valueLayers = () => modelLayers().filter(p => metaOf(p));
      async function placeValue(ll) {
        const ps = valueLayers(), p = ps.find(x => x.id === tlId) || ps[0];
        if (!p) { toast('Turn on an HRRR, RRFS or GFS layer first (Data layers → NOAA Models), then click the map to label its amount.', 'err', 6000); return; }
        const d = metaOf(p); let fld;
        try { fld = await NS.Models.loadField(d.model, d.field, d.run, d.fhr, d.min); } catch (e) { toast('Could not read the model values: ' + e.message, 'err'); return; }
        const v = NS.Models.value(fld, ll[0], ll[1]);
        if (isNaN(v)) { toast('That point is outside the ' + NS.Models.MODELS[d.model].name + ' grid.', 'err'); return; }
        addFeature('value', { type: 'Point', coordinates: ll }, { label: NS.Models.fmtValue(d.field, v, true), valueUnits: true, pinned: true, size: 0, labelSize: 26, labelColor: '#FFFFFF', valueOf: p.id, valueNote: 'Point · ' + p.describe(state.layerData[p.id].data) });
      }
      /* Re-read every value label of a layer (city values and Model value labels) at the step shown, in place. */
      async function refreshValues(p) {
        const vs = feats().filter(f => f.properties.kind === 'value' && f.properties.valueOf === p.id), d = metaOf(p); if (!vs.length || !d) return;
        let fld; try { fld = await NS.Models.loadField(d.model, d.field, d.run, d.fhr, d.min); } catch (e) { toast('Could not read the model values: ' + e.message, 'err'); return; }
        if (metaOf(p) !== d) return;   // a newer step was picked meanwhile
        const desc = p.describe(state.layerData[p.id].data);
        vs.forEach(f => { const q = f.properties, [lon, lat] = f.geometry.coordinates; q.label = NS.Models.fmtValue(d.field, NS.Models.value(fld, lon, lat), q.valueUnits); q.valueNote = String(q.valueNote || '').split(' · ')[0] + ' · ' + desc; });
        push();
      }
      function moveLayer(id, dir) { const o = state.layerOrder, i = o.indexOf(id), j = i + dir; if (i < 0 || j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; changed = true; scene.installOverlays(); }
      async function applyStyle() { try { await scene.setStyle(state); } catch (e) { toast('Could not load that style: ' + e.message, 'err'); } renderLeft(); }
      async function doSearch(t) {
        q.text = t; q.err = ''; q.results = []; if (!t.trim()) return renderLeft();
        try { q.results = await NS.geocode(t, NS.config.token); if (!q.results.length) q.err = 'No results for "' + t + '".'; } catch (e) { q.err = 'Search unavailable: ' + e.message; } renderLeft();
      }
      function goto(r) { if (r.bbox) scene.fit([[r.bbox[0], r.bbox[1]], [r.bbox[2], r.bbox[3]]], 30); else map.flyTo({ center: r.center, zoom: { address: 15, street: 14, place: 10, locality: 11, district: 8, region: 6, country: 4 }[r.type] || 9, duration: 600 }); changed = true; }
      /* Show only: one area of the map (states, counties or a region); outside is hidden or dimmed (NS.Focus, js/focus.js). */
      function focusSec() {
        const f = state.focus = state.focus || { kind: 'off', ids: [], mode: 'hide', outline: true };
        const apply = () => { changed = true; scene.installFocus(); scene.installFeatureLayers(); renderLeft(); };
        const box = h('div', { class: 'sec', id: 'msFocus' }, h('h4', { title: 'Hide or dim everything outside the chosen states, counties or region' }, 'Show only'));
        const kindSel = h('select', { id: 'focusKind', 'aria-label': 'Show only', onchange: e => { f.kind = e.target.value; f.ids = []; if (f.kind === 'region' && !f.region) f.region = 'Southeast'; if (tool === 'focuspick') setTool('select'); apply(); if (f.kind === 'region') zoomFocus(); } },
          [['off', 'Whole map'], ['state', 'Selected states'], ['county', 'Selected counties'], ['region', 'A region']].map(([v, l]) => h('option', { value: v, selected: v === (f.kind || 'off') }, l)));
        box.append(h('div', { class: 'prop' }, h('label', {}, 'Show'), kindSel));
        if (f.kind === 'state' || f.kind === 'county') {
          if (!NS.Focus.ready()) { box.append(h('div', { class: 'hint' }, 'Loading state and county shapes…')); NS.Focus.load().then(renderLeft).catch(e => toast('Could not load state/county shapes: ' + e.message, 'err')); }
          else {
            const list = NS.Focus.items(f.kind), dlId = 'focusList-' + f.kind, inp = h('input', { type: 'search', id: 'focusAdd', list: dlId, placeholder: f.kind === 'county' ? 'Type a county, e.g. Harris, TX' : 'Type a state', 'aria-label': 'Add ' + f.kind, style: 'flex:1;min-width:0',
              onkeydown: e => { if (e.key === 'Enter') add(e.target.value); }, onchange: e => add(e.target.value) });
            const add = v => { const t = String(v || '').trim().toLowerCase(); if (!t) return; const m = list.find(x => x.name.toLowerCase() === t) || list.find(x => x.name.toLowerCase().startsWith(t)); if (!m) { toast('No ' + f.kind + ' named "' + v + '".', 'err'); return; } if (!f.ids.includes(m.id)) f.ids.push(m.id); apply(); if (f.ids.length === 1) zoomFocus(); setTimeout(() => { const x = document.getElementById('focusAdd'); if (x) x.focus(); }, 0); };
            box.append(h('div', { class: 'row', style: 'gap:6px' }, inp, h('datalist', { id: dlId }, list.map(x => h('option', { value: x.name }))),
              h('button', { class: 'btn sm' + (tool === 'focuspick' ? ' on' : ''), id: 'focusPick', title: 'Click states/counties on the map to add or remove them', onclick: () => { setTool(tool === 'focuspick' ? 'select' : 'focuspick'); renderLeft(); } }, tool === 'focuspick' ? 'Done' : 'Pick on map')));
            if (f.ids.length) box.append(h('div', { class: 'chips', 'data-focus-chips': '' }, f.ids.map(id => h('button', { class: 'chip on', title: 'Remove', onclick: () => { f.ids = f.ids.filter(x => x !== id); apply(); } }, NS.Focus.nameOf(f.kind, id), h('span', { 'aria-hidden': 'true' }, ' ×'))),
              h('button', { class: 'chip', onclick: () => { f.ids = []; apply(); } }, 'Clear')));
            else box.append(h('div', { class: 'hint' }, 'Add ' + (f.kind === 'county' ? 'counties' : 'states') + ' by name, or press Pick on map and click them.'));
          }
        }
        if (f.kind === 'region') box.append(h('div', { class: 'prop' }, h('label', {}, 'Region'), h('select', { id: 'focusRegion', 'aria-label': 'Region', onchange: e => { f.region = e.target.value; apply(); zoomFocus(); } }, Object.keys(NS.Focus.REGIONS).map(r => h('option', { value: r, selected: r === f.region }, r)))));
        box.append(h('label', { class: 'hint', style: 'display:block;margin:4px 0' }, h('input', { type: 'checkbox', id: 'clipWater', checked: !!state.clipWater, onchange: e => { state.clipWater = e.target.checked; changed = true; scene.installOverlays(); } }), ' Hide data over oceans and lakes'));
        if (f.kind && f.kind !== 'off') box.append(
          h('div', { class: 'prop' }, h('label', {}, 'Outside'), h('div', { class: 'ctl', style: 'display:flex;gap:6px;align-items:center' },
            h('select', { id: 'focusMode', 'aria-label': 'Outside the area', onchange: e => { f.mode = e.target.value; apply(); } }, [['hide', 'Hide'], ['dim', 'Dim']].map(([v, l]) => h('option', { value: v, selected: v === (f.mode || 'hide') }, l))),
            h('input', { type: 'color', 'aria-label': 'Outside color', value: f.color || '#0C1119', oninput: e => { f.color = e.target.value; changed = true; scene.installFocus(); } }),
            h('label', { class: 'hint' }, h('input', { type: 'checkbox', id: 'focusOutline', checked: f.outline !== false, onchange: e => { f.outline = e.target.checked; apply(); } }), ' Outline'))),
          h('div', { class: 'btnrow' }, h('button', { class: 'btn sm', id: 'focusZoom', disabled: !NS.Focus.active(f), onclick: zoomFocus }, 'Zoom to area')));
        return box;
      }
      async function zoomFocus() { if (!NS.Focus.active(state.focus)) return; await NS.Focus.load(); const b = NS.Focus.bbox(state.focus); if (b) { scene.fit(b, 40); changed = true; } }
      function importExportSec() {
        return h('div', { class: 'sec' }, h('h4', {}, 'GeoJSON'), h('div', { class: 'btnrow' }, h('button', { class: 'btn sm', id: 'msImport', onclick: () => importGeo() }, 'Import file…'), h('button', { class: 'btn sm', onclick: () => { const b = new Blob([JSON.stringify(state.features, null, 1)], { type: 'application/geo+json' }); NS.Export.download(b, 'map-features.geojson'); } }, 'Export features')), h('div', { class: 'hint' }, 'Imported features become editable map features (max 5 MB, 5000 features).'));
      }
      function importGeo() {
        const i = h('input', { type: 'file', accept: '.geojson,.json,application/geo+json,application/json' });
        i.onchange = async () => { const f = i.files[0]; if (!f) return; try { if (f.size > 5e6) throw new Error('File is larger than 5 MB.'); const n = importGeoJSON(JSON.parse(await f.text())); toast('Imported ' + n + ' feature' + (n === 1 ? '' : 's') + '.', 'ok'); } catch (e) { toast('Import failed: ' + e.message, 'err'); } };
        i.click();
      }
      function importGeoJSON(gj) {
        let list; if (gj.type === 'FeatureCollection') list = gj.features; else if (gj.type === 'Feature') list = [gj]; else if (gj.type && gj.coordinates) list = [{ type: 'Feature', properties: {}, geometry: gj }]; else throw new Error('Not valid GeoJSON (expected FeatureCollection, Feature or geometry).');
        if (!Array.isArray(list)) throw new Error('FeatureCollection has no features array.'); if (list.length > 5000) throw new Error('More than 5000 features.');
        const out = [];
        const okc = c => Array.isArray(c) && c.length >= 2 && isFinite(c[0]) && isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
        const check = (c, d) => d === 0 ? okc(c) : Array.isArray(c) && c.every(x => check(x, d - 1));
        list.forEach(f => { if (!f || !f.geometry) return; const g = f.geometry, pr = f.properties || {};
          const parts = g.type === 'MultiPolygon' ? g.coordinates.map(c => ({ type: 'Polygon', coordinates: c })) : g.type === 'MultiLineString' ? g.coordinates.map(c => ({ type: 'LineString', coordinates: c })) : g.type === 'MultiPoint' ? g.coordinates.map(c => ({ type: 'Point', coordinates: c })) : [g];
          parts.forEach(pg => { const depth = { Point: 0, LineString: 1, Polygon: 2 }[pg.type]; if (depth == null) throw new Error('Unsupported geometry type "' + pg.type + '".'); if (!check(pg.coordinates, depth)) throw new Error('Coordinates must be [longitude, latitude] within valid ranges.');
            const kind = pg.type === 'Point' ? 'marker' : pg.type === 'LineString' ? 'line' : 'polygon';
            const p = Object.assign({}, defaults, { id: NS.uid('f'), kind, label: pr.label || pr.title || pr.name || pr.NAME || '' });
            if (pr.stroke) p.stroke = pr.stroke; if (pr['stroke-width']) p.strokeWidth = +pr['stroke-width']; if (pr.fill) p.fill = pr.fill; if (pr['marker-color']) p.fill = pr['marker-color']; if (pr['fill-opacity'] != null) p.fillOpacity = +pr['fill-opacity'];
            if (pr.nhcKind === 'cone') Object.assign(p, PRESET_ROLES.cone, { kind: 'polygon' }); else if (pr.nhcKind === 'forecastTrack') Object.assign(p, PRESET_ROLES.forecast, { kind: 'track' }); else if (pr.nhcKind === 'pastTrack') Object.assign(p, PRESET_ROLES.observed, { kind: 'track' });
            if (p.kind === 'polygon' && !pr.fill) { p.fill = defaults.fill; }
            out.push({ type: 'Feature', geometry: pg, properties: p }); }); });
        if (!out.length) throw new Error('No usable geometries found.');
        state.features.features.push(...out); push(); const b = new mapboxgl.LngLatBounds(); out.forEach(f => (function w(c) { if (typeof c[0] === 'number') b.extend(c); else c.forEach(w); })(f.geometry.coordinates)); if (!b.isEmpty()) map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 400 }); return out.length;
      }
      function savedViewsSec() {
        const box = h('div', { class: 'sec' }, h('h4', {}, 'Saved map configurations'), h('div', { class: 'btnrow' }, h('button', { class: 'btn sm', id: 'msSaveCfg', onclick: async () => { const n = await NS.ui.prompt('Save map configuration', 'My map view'); if (!n) return; const st = clone(state); Object.assign(st, scene.getView()); try { await NS.Store.put('settings', { id: 'mapcfg_' + NS.uid('c'), name: n, saved: Date.now(), state: st }); toast('Map configuration saved.', 'ok'); renderLeft(); } catch (e) { toast('Could not save: ' + e.message, 'err'); } } }, 'Save current…')));
        NS.Store.all('settings').then(all => { all.filter(s => /^mapcfg_/.test(s.id)).forEach(s => box.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-top:4px' }, h('span', {}, s.name), h('span', {}, h('button', { class: 'btn sm', onclick: async () => { state = Object.assign(clone(s.state), { features: state.features.features.length && !s.state.features.features.length ? state.features : s.state.features }); changed = true; await scene.setStyle(state); map.jumpTo({ center: state.center, zoom: state.zoom, bearing: state.bearing, pitch: state.pitch }); scene.refreshFeatures(); renderLeft(); } }, 'Load'), h('button', { class: 'btn sm', 'aria-label': 'Delete configuration', onclick: async () => { if (await NS.ui.confirm('Delete configuration', 'Delete "' + s.name + '"?', 'Delete', true)) { await NS.Store.del('settings', s.id); renderLeft(); } } }, '✕'))))); }).catch(() => {});
        return box;
      }

      /* ---------- right: feature properties ---------- */
      function renderRight() {
        right.innerHTML = ''; right.append(closeX('right')); const f = selId && byId(selId), p = f ? f.properties : defaults;
        const row = (l, ...c) => h('div', { class: 'prop' }, h('label', {}, l), h('div', { class: 'ctl' }, ...c)); const ch = (k, v, live) => { p[k] = v; if (f) { scene.setFeatures(state.features); drawSel(); if (!live) push(); else changed = true; } };
        const col = (k, label) => h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(p[k] || '') ? p[k] : '#ffffff', 'aria-label': label, oninput: e => ch(k, e.target.value, true), onchange: () => f && push() });
        right.append(h('h4', { class: 'hint', style: 'text-transform:uppercase' }, f ? 'Selected: ' + (f.properties.kind) : 'Drawing style (new features)'));
        const kind = f ? f.properties.kind : null, isPoint = kind === 'marker' || kind === 'label', isLine = kind === 'line' || kind === 'route' || kind === 'arrow' || kind === 'track', isPoly = kind === 'polygon' || kind === 'circle';
        if (f && kind === 'value') {
          const ps = valueLayers();
          right.append(row('Model value', h('select', { 'aria-label': 'Model layer for this value', id: 'valueOf', onchange: e => { p.valueOf = e.target.value; const q = NS.Providers.find(x => x.id === p.valueOf); if (q) refreshValues(q); } },
              ps.some(x => x.id === p.valueOf) ? [] : [h('option', { value: p.valueOf, selected: true }, 'Layer turned off')], ps.map(x => h('option', { value: x.id, selected: x.id === p.valueOf }, x.name)))),
            row('Units', h('label', {}, h('input', { type: 'checkbox', id: 'valueUnits', checked: !!p.valueUnits, onchange: e => { p.valueUnits = e.target.checked; const q = NS.Providers.find(x => x.id === p.valueOf); if (q) refreshValues(q); } }), ' show (mph, °, ")')),
            h('div', { class: 'hint', style: 'margin-bottom:6px' }, (p.valueNote || '') + '. The number is redone whenever the forecast hour or run changes; drag the label to move it.'));
        } else if (f) right.append(row('Label', h('input', { type: 'text', id: 'featLabel', value: p.label || '', oninput: e => ch('label', e.target.value, true), onchange: () => push() })));
        if (!f || isLine || isPoly) right.append(row('Stroke', col('stroke', 'Stroke color'), h('input', { type: 'number', min: 0, max: 40, step: 0.5, value: p.strokeWidth, 'aria-label': 'Stroke width', onchange: e => ch('strokeWidth', +e.target.value) })));
        if (!f || isPoint) right.append(row('Marker', col('fill', 'Marker fill'), col('stroke', 'Marker outline'), h('input', { type: 'number', min: 0, max: 60, value: p.size, 'aria-label': 'Marker size', onchange: e => ch('size', +e.target.value) })));
        if (!f || isPoly) right.append(row('Fill', col('fill', 'Fill color')), row('Fill opacity', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: p.fillOpacity == null ? 0.35 : p.fillOpacity, 'aria-label': 'Fill opacity', oninput: e => ch('fillOpacity', +e.target.value, true), onchange: () => f && push() })));
        if (!f || isLine || isPoly) right.append(row('Line style', h('select', { 'aria-label': 'Line style', onchange: e => ch('lineStyle', e.target.value) }, ['solid', 'dashed', 'dotted'].map(s => h('option', { value: s, selected: (p.lineStyle || 'solid') === s }, s)))));
        right.append(row('Label', col('labelColor', 'Label color'), h('input', { type: 'number', min: 8, max: 80, value: p.labelSize, 'aria-label': 'Label size', onchange: e => ch('labelSize', +e.target.value) })));
        if (f && (isLine || kind === 'polygon')) right.append(row('Style as', h('select', { 'aria-label': 'Apply role style', onchange: e => { const r = PRESET_ROLES[e.target.value]; if (r) { Object.assign(p, r); p.role = e.target.value; scene.setFeatures(state.features); push(); } } }, h('option', { value: '' }, 'Role preset…'), h('option', { value: 'observed' }, 'Observed position/track'), h('option', { value: 'forecast' }, 'Forecast track'), h('option', { value: 'cone' }, 'Forecast cone (supplied data only)'))));
        if (f && kind === 'track') right.append(h('div', { class: 'prop', style: 'grid-template-columns:1fr' }, h('label', {}, 'Point labels (one per vertex, e.g. "Thu 8 AM · 75 mph")'), h('textarea', { rows: 5, id: 'trackLabels', oninput: e => { p.pointLabels = e.target.value; scene.setFeatures(state.features); changed = true; }, onchange: () => push() }, p.pointLabels || '')));
        if (kind === 'circle') right.append(row('Radius (km)', h('input', { type: 'number', min: 0.05, step: 0.1, value: +p.radiusKm.toFixed(2), onchange: e => { p.radiusKm = Math.max(0.05, +e.target.value); f.geometry = NS.geo.circlePolygon(p.center, p.radiusKm); scene.setFeatures(state.features); drawSel(); push(); } })));
        if (f) right.append(h('div', { class: 'btnrow' }, h('button', { class: 'btn sm', id: 'featDelete', onclick: deleteSel }, 'Delete'), h('button', { class: 'btn sm', onclick: () => { const c = clone(f); c.properties.id = NS.uid('f'); const mv = x => [x[0] + 0.1, x[1] - 0.1], g = c.geometry; if (g.type === 'Point') g.coordinates = mv(g.coordinates); else if (g.type === 'LineString') g.coordinates = g.coordinates.map(mv); else g.coordinates = g.coordinates.map(r => r.map(mv)); if (c.properties.center) c.properties.center = mv(c.properties.center); feats().push(c); push(); selectFeature(c.properties.id); } }, 'Duplicate')));
        const list = h('div', { class: 'sec', id: 'featList' }, h('h4', {}, 'Features (' + feats().length + ')'));
        feats().forEach(x => list.append(h('div', { class: 'layer' + (x.properties.id === selId ? ' sel' : ''), onclick: () => selectFeature(x.properties.id) }, h('span', { class: 'nm' }, x.properties.kind + (x.properties.label ? ' · ' + x.properties.label : '')))));
        right.append(h('hr', { style: 'border:0;border-top:1px solid var(--border);margin:12px 0' }), list);
        right.append(h('div', { class: 'hint' }, 'Tropical forecast cones must come from supplied data (NHC layer or imported GeoJSON). Drawing a polygon around a track is not a forecast cone.'));
      }

      function refreshAll() { renderTools(); renderLeft(); renderRight(); }
      /* Keyboard: Space play/pause · ← → step · Home/End first/last · / find a layer · L layers panel · P properties · F full screen · ? this list. */
      const KEYS = [['Space', 'Play / pause the model'], ['← →', 'Previous / next forecast step'], ['Home End', 'First / last step'], ['/', 'Find a layer'], ['L', 'Show / hide layers panel'], ['P', 'Show / hide properties panel'], ['F', 'Full screen'], ['+ −', 'Zoom in / out'], ['Esc', 'Deselect / cancel drawing'], ['Del', 'Delete selected feature'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['?', 'This list']];
      function showKeys() { toast(h('div', {}, h('strong', {}, 'Keyboard shortcuts'), h('div', { class: 'keys' }, KEYS.map(([k, d]) => [h('kbd', {}, k), h('span', {}, d)]).flat())), 'ok', 10000); }
      function quickKey(e) {
        const tl = !timeline.hidden, b = sel => { const x = timeline.querySelector(sel); if (x && !x.disabled) { x.click(); return true; } return false; };
        if (e.key === ' ' && tl && !draft) return b('.tl-play');
        if (e.key === 'ArrowLeft' && tl) return b('[aria-label="Previous forecast hour"]');
        if (e.key === 'ArrowRight' && tl) return b('[aria-label="Next forecast hour"]');
        if (e.key === 'Home' && tl) return b('[aria-label="First forecast step"]');
        if (e.key === 'End' && tl) return b('[aria-label="Last forecast step"]');
        if (e.key === '/') { panel('left', true); const sec = document.getElementById('lyrFilter') && document.getElementById('lyrFilter').closest('.sec'); if (sec && sec.classList.contains('closed')) sec.querySelector('h4').click(); const f = document.getElementById('lyrFilter'); if (f) { f.focus(); f.select(); } return true; }
        const k = e.key.toLowerCase();
        if (k === 'l') { panel('left'); return true; } if (k === 'p') { panel('right'); return true; }
        if (k === 'f') { document.getElementById('msFs').click(); return true; } if (e.key === '?') { showKeys(); return true; }
        if (e.key === '+' || e.key === '=') { map.zoomIn(); return true; } if (e.key === '-' || e.key === '_') { map.zoomOut(); return true; }
        return false;
      }
      async function close(apply) {
        if (apply) {
          const v = scene.getView(); state.center = v.center; state.zoom = v.zoom; state.bearing = v.bearing; state.pitch = v.pitch; state.extent = v.extent; state.size = [FW, FH]; delete state.fit;
          for (const p of NS.Providers) { const c = state.layers[p.id]; if (c && c.on && p.mode === 'geojson' && !state.layerData[p.id]) { toast('Layer "' + p.name + '" has no data, so it will be omitted until it loads.', 'err'); } }
          opts.onApply && opts.onApply(state);
        } else if (changed && !(await NS.ui.confirm('Discard map changes?', 'Close Map Studio without applying your changes?', 'Discard', true))) return;
        closed = true; restoreDpr(); Object.keys(loops).forEach(id => stopLoop(id)); window.removeEventListener('resize', fit); window.removeEventListener('mouseup', onUp); window.removeEventListener('keydown', keyH); scene.destroy(); root.remove();
      }
      async function boot() {
      try { scene = new NS.MapScene(mapEl, { interactive: true, onError: m => { hud.title = m; } }); await scene.init(state); } catch (e) { toast(e.message, 'err'); restoreDpr(); root.remove(); window.removeEventListener('resize', fit); return false; }
      map = scene.map; scene.onInstall = () => { installDraft(); renderLeft(); };
      map.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right'); map.addControl(new mapboxgl.ScaleControl({ unit: 'imperial' }), 'bottom-right');
      fit(); map.resize(); if (!state.fit && state.size && state.extent && (state.size[0] !== FW || state.size[1] !== FH)) scene.fit(state.extent, 0);
      installDraft(); refreshAll();
      map.on('mousemove', e => { hud.textContent = e.lngLat.lat.toFixed(4) + ', ' + e.lngLat.lng.toFixed(4) + ' · z' + map.getZoom().toFixed(2) + ' · brg ' + Math.round(map.getBearing()) + '° · pitch ' + Math.round(map.getPitch()) + '°'; onMove(e); });
      let mvT = 0; map.on('moveend', () => { clearTimeout(mvT); mvT = setTimeout(() => { const p = modelLayers().find(x => x.id === tlId); if (p && state.layers[p.id].cityValues && metaOf(p) && !scrub) labelCities(p, true, true); }, 400); });   // City values follow the cities shown
      map.on('click', onClick); map.on('dblclick', onDbl); map.on('mousedown', onDown); window.addEventListener('mouseup', onUp);
      map.keyboard.disable();   // arrow keys step the forecast hour instead of panning (drag to pan); + / − zoom is handled in quickKey
      keyH = e => { if (e.defaultPrevented || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName) || e.target.isContentEditable) return; if (document.querySelector('dialog[open]')) return;   // already handled (timeline strip, section headers)
        const onButton = e.target.closest && e.target.closest('button, a, summary, [role=button], [role=slider]');
        if (!e.ctrlKey && !e.metaKey && !e.altKey && !(onButton && (e.key === ' ' || e.key === 'Enter')) && quickKey(e)) { e.preventDefault(); return; }
        if (e.key === 'Escape') { if (tool === 'focuspick') { setTool('select'); renderLeft(); } else if (draft) { draft = null; drawDraft(); } else selectFeature(null); } else if (e.key === 'Enter' && draft) finishDraft(); else if (e.key === 'Backspace' && draft) { e.preventDefault(); draft.pts.pop(); if (!draft.pts.length) draft = null; drawDraft(); }
        else if ((e.key === 'Delete' || e.key === 'Backspace') && selId) { e.preventDefault(); deleteSel(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); } };
      window.addEventListener('keydown', keyH);
        return true;
      }
      if (!(await boot())) return;
      NS.MapStudio.current = { get state() { return state; }, scene, map, importGeoJSON, setTool, close, get selId() { return selId; } };
    }
  };
})();
