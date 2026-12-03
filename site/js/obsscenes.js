/* OBS scene designer (#/live/<id>/scenes): lay out OBS scenes on a 16:9 frame (cameras, the live map, live graphics,
   SRT / media feeds, web pages, colour backgrounds), save them as team layouts (obs_layouts) and send them to the
   session's OBS computer. The OBS bridge there shows the scenes, lets the broadcaster pick the real camera for each
   camera slot and adds them only after confirmation (obsbridge.js). Layouts are validated on the server
   (bc_obs_clean_layout) on save and on send; sending needs session control (bc_obs_command 'build', producers only). */
(function () {
  const { h } = NS.ui, C = () => NS.Cloud;
  const toast = (...a) => NS.ui.toast(...a);
  const FW = 1920, FH = 1080, SNAP = 10;
  const KINDS = {
    camera: { label: 'Camera', color: '#2F81F7', add: () => ({ kind: 'camera', label: '', cam: 1, x: 0, y: 0, w: 1920, h: 1080 }) },
    map: { label: 'Live map', color: '#2EA043', add: () => ({ kind: 'map', label: 'Live map', x: 0, y: 0, w: 1920, h: 1080 }) },
    graphics: { label: 'Live graphics', color: '#F2453D', add: () => ({ kind: 'graphics', label: 'Live graphics', x: 0, y: 0, w: 1920, h: 1080 }) },
    media: { label: 'Reporter / SRT feed', color: '#A371F7', add: () => ({ kind: 'media', label: 'Field reporter', url: 'srt://', x: 960, y: 0, w: 960, h: 540 }) },
    browser: { label: 'Web page', color: '#D29922', add: () => ({ kind: 'browser', label: 'Web page', url: 'https://', x: 0, y: 0, w: 960, h: 540 }) },
    color: { label: 'Colour background', color: '#6B7A90', add: () => ({ kind: 'color', label: 'Background', color: '#0C1119', x: 0, y: 0, w: 1920, h: 1080 }) }
  };
  const SPOTS = [['Full screen', 0, 0, 1920, 1080], ['Left half', 0, 0, 960, 1080], ['Right half', 960, 0, 960, 1080], ['Left ⅔', 0, 0, 1280, 1080], ['Right ⅓', 1280, 0, 640, 1080],
    ['Picture-in-picture ↘', 1392, 738, 480, 270], ['Picture-in-picture ↙', 48, 738, 480, 270], ['Picture-in-picture ↗', 1392, 72, 480, 270], ['Side-by-side left', 40, 270, 900, 506], ['Side-by-side right', 980, 270, 900, 506]];
  const name = so => so.label || (so.kind === 'camera' ? 'Camera ' + so.cam : KINDS[so.kind].label);
  const full = (k, extra) => Object.assign(KINDS[k].add(), extra || {});
  const cam = (n, label, extra) => full('camera', Object.assign({ cam: n, label }, extra || {}));
  // The standard NWTT scenes (site/docs/obs-setup-guide.md §5) as a starting point. Live graphics sit on top of every
  // scene: the graphics console / Producer Deck decide what (if anything) shows there.
  const STANDARD = { id: 'builtin:nwtt', builtin: true, name: 'NWTT standard scenes', data: { scenes: [
    { name: '00 — Starting Soon', sources: [full('color', { label: 'Background' }), full('graphics')] },
    { name: '01 — Breaking News', sources: [cam(1, 'Host camera'), full('graphics')] },
    { name: '02 — Wildfire Coverage', sources: [full('map'), full('graphics')] },
    { name: '03 — Severe Weather', sources: [full('map'), full('graphics')] },
    { name: '04 — Hurricane Coverage', sources: [full('map'), full('graphics')] },
    { name: '05 — Full-Screen Map', sources: [full('map'), full('graphics')] },
    { name: '06 — Host + Map', sources: [full('map'), cam(1, 'Host camera', { x: 1392, y: 738, w: 480, h: 270 }), full('graphics')] },
    { name: '07 — Correspondent', sources: [cam(2, 'Correspondent'), full('graphics')] },
    { name: '08 — Official Briefing', sources: [cam(3, 'Briefing feed'), full('graphics')] },
    { name: '09 — Technical Standby', sources: [full('color', { label: 'Background' }), full('graphics')] },
    { name: '10 — Ending Coverage', sources: [full('color', { label: 'Background' }), full('graphics')] }] } };
  const clone = o => JSON.parse(JSON.stringify(o));
  const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter(k => k != null && k !== false));   // replaceChildren would print null as text

  const views = new Set();   // a route can render twice (hash change + sign-in); debug follows the one on screen
  NS.ObsScenes = { STANDARD, KINDS, get debug() { for (const v of views) { if (v.root.isConnected) return v; } return null; } };
  NS.ObsScenes.view = async function (sid) {
    document.getElementById('main').className = 'view lmview';
    const root = h('div', { class: 'lms osd', id: 'obsScenes', style: 'display:flex;flex-direction:column;height:100%' });
    if (!C().signedIn()) { root.append(h('div', { class: 'empty', style: 'margin:24px' }, 'Sign in to design OBS scenes.')); return root; }
    const sr = await C().client.from('broadcast_sessions').select('id,title,status,controller_id,channel_key').eq('id', sid).maybeSingle();
    if (sr.error || !sr.data) { root.append(h('div', { class: 'empty', style: 'margin:24px' }, h('a', { class: 'btn sm', href: '#/live' }, '← Sessions'), ' ', sr.error ? C().msg(sr.error) : 'Session not found.')); return root; }
    const sync = { id: sid, session: sr.data, me: () => C().user && C().user.id, isController() { return !!(this.session.controller_id && this.session.controller_id === this.me()); } };
    const canEdit = C().can('admin', 'producer');
    const obs = new NS.ObsRemote.ObsRemote(sync);
    obs.start().catch(e => toast('OBS remote control: ' + C().msg(e), 'err'));

    // ---------- state ----------
    let layouts = [], cur = null, scene = 0, sel = null, dirty = false, sending = null, disposed = false;
    const lsKey = 'nwtt.obsscenes.layout';
    async function loadLayouts() {
      const r = await C().client.from('obs_layouts').select('id,name,data,updated_at,updated_by').is('deleted_at', null).order('name');
      if (r.error) throw r.error; layouts = [STANDARD, ...r.data];
    }
    function open(l) {
      cur = { id: l.builtin ? null : l.id, builtin: !!l.builtin, name: l.builtin ? 'My NWTT scenes' : l.name, from: l.builtin ? l.name : null, data: clone(l.data) };
      if (!cur.data.scenes.length) cur.data.scenes.push({ name: 'Scene 1', sources: [] });
      scene = 0; sel = null; dirty = false; try { localStorage.setItem(lsKey, l.id); } catch (e) {}
      drawAll();
    }
    const S = () => cur.data.scenes[scene], SO = () => (sel != null ? S().sources[sel] : null);
    const touch = () => { dirty = true; drawHead(); };

    // ---------- layout ----------
    const head = h('div', { class: 'lms-head' }), left = h('div', { class: 'lms-panel left', id: 'osdScenes' }), right = h('div', { class: 'lms-panel right', id: 'osdProps' });
    const frame = h('div', { class: 'osd-frame', id: 'osdFrame' }), stage = h('div', { class: 'osd-stage' }, frame), tools = h('div', { class: 'osd-tools', id: 'osdTools' });
    root.append(head, h('div', { class: 'lms-body' }, left, h('div', { class: 'lms-center osd-center' }, tools, stage), right));
    const scale = () => frame.clientWidth / FW || 0.4;
    new ResizeObserver(() => drawFrame()).observe(stage);

    function drawAll() { drawHead(); drawScenes(); drawTools(); drawFrame(); drawProps(); }
    function drawHead() {
      const b = obs.bridge(), why = obs.reason(), ctl = sync.isController();
      put(head, 
        h('a', { class: 'btn sm', href: '#/live/' + sid }, '← Live Map'), h('h1', {}, 'OBS scenes'), h('b', {}, sync.session.title),
        h('select', { id: 'osdLayout', 'aria-label': 'Layout', onchange: async e => { if (dirty && !(await NS.ui.confirm('Discard changes', 'Open another layout and lose the unsaved changes?', 'Discard', true))) { drawHead(); return; } open(layouts.find(l => l.id === e.target.value)); } },
          layouts.map(l => h('option', { value: l.id, selected: cur && (l.id === cur.id || (cur.builtin && l.builtin && !cur.id && cur.from === l.name)) }, l.builtin ? l.name + ' (built-in)' : l.name))),
        cur ? h('input', { type: 'text', id: 'osdName', value: cur.name, 'aria-label': 'Layout name', disabled: !canEdit, style: 'width:200px', oninput: e => { cur.name = e.target.value; dirty = true; } }) : null,
        dirty ? h('span', { class: 'tag warn' }, 'unsaved') : null,
        canEdit ? h('button', { class: 'btn sm primary', id: 'osdSave', onclick: () => save(false) }, 'Save') : null,
        canEdit && cur && cur.id ? h('button', { class: 'btn sm', id: 'osdSaveAs', onclick: () => save(true) }, 'Save as new') : null,
        canEdit && cur && cur.id ? h('button', { class: 'btn sm danger', id: 'osdDelete', onclick: del }, 'Delete') : null,
        h('span', { class: 'sp' }),
        h('span', { class: 'tag ' + (why ? 'err' : 'ok'), id: 'osdObsStatus' }, why || 'OBS: ' + b.label + ' connected'),
        !ctl && canEdit ? h('button', { class: 'btn sm', id: 'osdControl', onclick: takeControl }, 'Take control') : null,
        canEdit ? h('button', { class: 'btn primary', id: 'osdSend', disabled: !!sending || !!why || !ctl, title: why || (!ctl ? 'Take control of the session to send scenes to OBS.' : ''), onclick: sendDialog }, sending ? 'Waiting for OBS…' : 'Send to OBS…') : null,
        h('button', { class: 'btn sm', onclick: () => NS.ObsRemote.manageDialog(obs) }, 'OBS links…'));
    }
    function drawScenes() {
      const sc = cur.data.scenes;
      put(left, h('h3', {}, 'Scenes'),
        h('div', { class: 'osd-scenes' }, sc.map((x, i) => h('div', { class: 'osd-scene' + (i === scene ? ' on' : ''), 'data-scene': i, onclick: () => { scene = i; sel = null; drawAll(); } },
          h('span', { class: 'n' }, x.name), h('span', { class: 'hint' }, x.sources.length + ' sources')))),
        canEdit ? h('div', { class: 'lms-row' },
          h('button', { class: 'btn sm', id: 'osdAddScene', disabled: sc.length >= 20, onclick: () => { sc.push({ name: uniqueScene('New scene'), sources: [] }); scene = sc.length - 1; sel = null; touch(); drawAll(); } }, '+ Scene'),
          h('button', { class: 'btn sm', id: 'osdDupScene', disabled: sc.length >= 20, onclick: () => { const c = clone(S()); c.name = uniqueScene(c.name); sc.splice(scene + 1, 0, c); scene++; touch(); drawAll(); } }, 'Duplicate'),
          h('button', { class: 'btn sm', title: 'Move up', disabled: scene === 0, onclick: () => { [sc[scene - 1], sc[scene]] = [sc[scene], sc[scene - 1]]; scene--; touch(); drawScenes(); } }, '↑'),
          h('button', { class: 'btn sm', title: 'Move down', disabled: scene === sc.length - 1, onclick: () => { [sc[scene + 1], sc[scene]] = [sc[scene], sc[scene + 1]]; scene++; touch(); drawScenes(); } }, '↓'),
          h('button', { class: 'btn sm danger', id: 'osdDelScene', disabled: sc.length <= 1, onclick: () => { sc.splice(scene, 1); scene = Math.max(0, scene - 1); sel = null; touch(); drawAll(); } }, 'Delete')) : null,
        canEdit ? h('div', {}, h('label', { class: 'hint', for: 'osdSceneName' }, 'Scene name'), h('input', { type: 'text', id: 'osdSceneName', value: S().name, style: 'width:100%', oninput: e => { S().name = e.target.value; touch(); left.querySelector('.osd-scene.on .n').textContent = e.target.value; } })) : null,
        h('p', { class: 'hint' }, 'Sources are listed bottom → top, like OBS: the last one is drawn on top. Camera slots are matched to real cameras on the OBS computer when the scenes are added.'));
    }
    const uniqueScene = n => { const taken = new Set(cur.data.scenes.map(x => x.name)); if (!taken.has(n)) return n; for (let i = 2; ; i++) if (!taken.has(n + ' ' + i)) return n + ' ' + i; };
    function drawTools() {
      put(tools, ...(canEdit ? Object.entries(KINDS).map(([k, d]) => h('button', { class: 'btn sm', 'data-add': k, disabled: S().sources.length >= 24, onclick: () => add(k) }, h('span', { class: 'osd-sw', style: 'background:' + d.color }), '+ ' + d.label)) : [h('span', { class: 'hint' }, 'View only: producers edit and send scenes.')]));
    }
    function add(k) {
      const so = KINDS[k].add();
      if (k === 'camera') { const used = new Set(cur.data.scenes.flatMap(x => x.sources.filter(s => s.kind === 'camera').map(s => s.cam))); so.cam = [1, 2, 3, 4, 5, 6, 7, 8].find(n => !used.has(n)) || 1; if (S().sources.length) Object.assign(so, { x: 1392, y: 738, w: 480, h: 270 }); }
      S().sources.push(so); sel = S().sources.length - 1; touch(); drawAll();
    }

    // ---------- the 16:9 frame: drag to move, corner handle to resize ----------
    function drawFrame() {
      if (!cur) return; const k = scale();
      put(frame, ...S().sources.map((so, i) => {
        const d = KINDS[so.kind], pass = so.kind === 'graphics' && i !== sel;   // live graphics are transparent in OBS: clicks go through (select it in the list)
        const box = h('div', { class: 'osd-box' + (i === sel ? ' sel' : '') + (so.hidden ? ' hidden' : '') + (pass ? ' pass' : ''), 'data-src': i, title: name(so),
          style: 'left:' + so.x * k + 'px;top:' + so.y * k + 'px;width:' + so.w * k + 'px;height:' + so.h * k + 'px;z-index:' + (i + 1) + ';--c:' + (so.kind === 'color' ? so.color : d.color) },
          h('span', { class: 'osd-lbl' }, h('b', {}, name(so)), h('span', {}, d.label + (so.kind === 'camera' ? ' · slot ' + so.cam : '') + ' · ' + so.w + '×' + so.h)),
          canEdit ? h('span', { class: 'osd-handle', 'data-handle': i }) : null);
        if (canEdit) box.addEventListener('pointerdown', e => drag(e, i, e.target.classList.contains('osd-handle')));
        else box.addEventListener('pointerdown', () => { sel = i; drawFrame(); drawProps(); });
        return box;
      }), h('div', { class: 'osd-guide v' }), h('div', { class: 'osd-guide hz' }));
      if (!S().sources.length) frame.append(h('div', { class: 'osd-empty' }, canEdit ? 'Add a camera, the live map, live graphics or a feed above.' : 'No sources in this scene.'));
    }
    function snap(v, size, edges) { const s = Math.round(v / SNAP) * SNAP; for (const e of edges) { if (Math.abs(v - e) < 16) return e; if (Math.abs(v + size - e) < 16) return e - size; } return s; }
    function drag(e, i, resize) {
      e.preventDefault(); e.stopPropagation(); sel = i; const so = S().sources[i], k = scale(), x0 = e.clientX, y0 = e.clientY, o = { x: so.x, y: so.y, w: so.w, h: so.h };
      const el = e.currentTarget; el.setPointerCapture(e.pointerId); drawProps(); frame.querySelectorAll('.osd-box').forEach(b => b.classList.toggle('sel', b === el));
      let moved = false;
      const mv = ev => {
        const dx = (ev.clientX - x0) / k, dy = (ev.clientY - y0) / k; if (Math.abs(dx) + Math.abs(dy) > 2) moved = true; if (!moved) return;
        if (resize) {
          let w = Math.max(40, Math.round((o.w + dx) / SNAP) * SNAP), hh = Math.max(24, Math.round((o.h + dy) / SNAP) * SNAP);
          if (ev.shiftKey || so.kind === 'camera' || so.kind === 'media' || so.kind === 'map' || so.kind === 'graphics') hh = Math.round(w * 9 / 16);   // keep 16:9 (hold Shift for others)
          if (Math.abs(o.x + w - FW) < 16) { w = FW - o.x; if (so.kind !== 'browser' && so.kind !== 'color') hh = Math.round(w * 9 / 16); }
          so.w = Math.min(w, 3840); so.h = Math.min(hh, 2160);
        } else {
          so.x = snap(o.x + dx, so.w, [0, FW]); so.y = snap(o.y + dy, so.h, [0, FH]);
          if (Math.abs(so.x + so.w / 2 - FW / 2) < 12) so.x = Math.round(FW / 2 - so.w / 2);
          if (Math.abs(so.y + so.h / 2 - FH / 2) < 12) so.y = Math.round(FH / 2 - so.h / 2);
          so.x = Math.max(-so.w + 40, Math.min(FW - 40, so.x)); so.y = Math.max(-so.h + 24, Math.min(FH - 24, so.y));
        }
        el.style.left = so.x * k + 'px'; el.style.top = so.y * k + 'px'; el.style.width = so.w * k + 'px'; el.style.height = so.h * k + 'px';
        el.querySelector('.osd-lbl span').textContent = KINDS[so.kind].label + (so.kind === 'camera' ? ' · slot ' + so.cam : '') + ' · ' + so.w + '×' + so.h;
        frame.classList.toggle('gx', Math.abs(so.x + so.w / 2 - FW / 2) < 1); frame.classList.toggle('gy', Math.abs(so.y + so.h / 2 - FH / 2) < 1);
      };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); frame.classList.remove('gx', 'gy'); if (moved) touch(); drawProps(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    }
    frame.addEventListener('pointerdown', e => { if (e.target === frame) { sel = null; drawFrame(); drawProps(); } });

    // ---------- properties ----------
    function drawProps() {
      const so = SO(), ro = !canEdit;
      if (!so) { put(right, h('h3', {}, 'Source'), h('p', { class: 'hint' }, 'Click a source in the frame to edit it, drag to move it, drag its corner to resize. Live graphics let clicks through (they are transparent in OBS): pick them in the list below.'), layerList()); return; }
      const num = (k, lbl) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'number', step: 10, value: so[k], disabled: ro, 'data-prop': k, onchange: e => { so[k] = Math.round(+e.target.value || 0); touch(); drawFrame(); } }));
      const set = (k, v) => { so[k] = v; touch(); drawFrame(); };
      put(right, h('h3', {}, KINDS[so.kind].label),
        h('label', { class: 'hint', for: 'osdLabel' }, 'Name in OBS'), h('input', { type: 'text', id: 'osdLabel', value: so.label, maxlength: 60, disabled: ro, style: 'width:100%', oninput: e => { so.label = e.target.value; dirty = true; }, onchange: () => { touch(); drawFrame(); } }),
        so.kind === 'camera' ? h('div', {}, h('label', { class: 'hint', for: 'osdCam' }, 'Camera slot'), h('select', { id: 'osdCam', disabled: ro, onchange: e => set('cam', +e.target.value) }, [1, 2, 3, 4, 5, 6, 7, 8].map(n => h('option', { value: n, selected: so.cam === n }, 'Camera ' + n))),
          h('p', { class: 'hint' }, 'The same slot in several scenes is the same camera. The broadcaster picks the real camera for each slot on the OBS computer.')) : null,
        so.kind === 'media' || so.kind === 'browser' ? h('div', {}, h('label', { class: 'hint', for: 'osdUrl' }, so.kind === 'media' ? 'Feed address (srt://, rtmp://, rtsp:// or https://)' : 'Page address (https://)'),
          h('input', { type: 'text', id: 'osdUrl', value: so.url, disabled: ro, style: 'width:100%', onchange: e => set('url', e.target.value.trim()) }),
          so.kind === 'media' ? h('p', { class: 'hint' }, 'For a field reporter, the SRT read address from the relay. It is stored in the layout, visible to the team.') : null) : null,
        so.kind === 'color' ? h('div', {}, h('label', { class: 'hint', for: 'osdColor' }, 'Colour'), h('input', { type: 'color', id: 'osdColor', value: so.color, disabled: ro, onchange: e => set('color', e.target.value.toUpperCase()) })) : null,
        so.kind === 'map' ? h('p', { class: 'hint' }, 'The live map OBS output of this session (what Take Live puts on air). A new 72-hour output link is made when the scenes are sent.') : null,
        so.kind === 'graphics' ? h('p', { class: 'hint' }, 'The live graphics OBS output of this session (the graphics console / Producer Deck decide what shows). Transparent where nothing is on air.') : null,
        h('div', { class: 'osd-nums' }, num('x', 'X'), num('y', 'Y'), num('w', 'Width'), num('h', 'Height')),
        h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdHidden', checked: so.hidden, disabled: ro, onchange: e => set('hidden', e.target.checked) }), ' Hidden in OBS at first (show it from the Deck)'),
        ro ? null : h('div', {}, h('label', { class: 'hint' }, 'Place'), h('div', { class: 'osd-spots' }, SPOTS.map(([l, x, y, w, hh]) => h('button', { class: 'btn sm', 'data-spot': l, onclick: () => { Object.assign(so, { x, y, w, h: hh }); touch(); drawFrame(); drawProps(); } }, l)))),
        ro ? null : h('div', { class: 'lms-row' },
          h('button', { class: 'btn sm', title: 'Bring forward', disabled: sel === S().sources.length - 1, onclick: () => move(1) }, 'Forward'),
          h('button', { class: 'btn sm', title: 'Send backward', disabled: sel === 0, onclick: () => move(-1) }, 'Backward'),
          h('button', { class: 'btn sm', onclick: () => { const c = clone(so); c.x += 40; c.y += 40; S().sources.push(c); sel = S().sources.length - 1; touch(); drawAll(); }, disabled: S().sources.length >= 24 }, 'Duplicate'),
          h('button', { class: 'btn sm danger', id: 'osdDelSrc', onclick: () => { S().sources.splice(sel, 1); sel = null; touch(); drawAll(); } }, 'Remove')),
        layerList());
    }
    function move(d) { const a = S().sources, j = sel + d; [a[sel], a[j]] = [a[j], a[sel]]; sel = j; touch(); drawFrame(); drawProps(); }
    function layerList() {
      return h('div', {}, h('h3', {}, 'Sources in this scene (top first)'), h('div', { class: 'osd-layers' }, S().sources.map((so, i) => ({ so, i })).reverse().map(({ so, i }) =>
        h('div', { class: 'osd-layer' + (i === sel ? ' on' : ''), 'data-layer': i, onclick: () => { sel = i; drawFrame(); drawProps(); } }, h('span', { class: 'osd-sw', style: 'background:' + (so.kind === 'color' ? so.color : KINDS[so.kind].color) }), name(so), so.hidden ? h('span', { class: 'hint' }, ' (hidden)') : null))));
    }

    // ---------- save / delete ----------
    async function save(asNew) {
      const nm = (cur.name || '').trim(); if (!nm) { toast('Give the layout a name.', 'err'); return; }
      try {
        const data = { name: nm, scenes: cur.data.scenes };
        const r = cur.id && !asNew ? await C().client.from('obs_layouts').update({ name: nm, data }).eq('id', cur.id).select().single()
          : await C().client.from('obs_layouts').insert({ name: asNew && nm === layouts.find(l => l.id === cur.id)?.name ? nm + ' (copy)' : nm, data }).select().single();
        if (r.error) throw r.error;
        await loadLayouts(); const l = layouts.find(x => x.id === r.data.id); cur.id = l.id; cur.builtin = false; cur.name = l.name; cur.data = clone(l.data); dirty = false;
        try { localStorage.setItem(lsKey, l.id); } catch (e) {}
        toast('Layout saved for the team.', 'ok'); drawAll();
      } catch (e) { toast(C().msg(e), 'err', 8000); }
    }
    async function del() {
      if (!(await NS.ui.confirm('Delete layout', 'Delete "' + cur.name + '" for the whole team? Scenes already in OBS are not affected.', 'Delete', true))) return;
      const r = await C().client.from('obs_layouts').update({ deleted_at: new Date().toISOString() }).eq('id', cur.id).select();
      if (r.error || !r.data.length) { toast(r.error ? C().msg(r.error) : 'Not allowed.', 'err'); return; }
      await loadLayouts(); dirty = false; open(STANDARD); dirty = false; drawHead();
    }
    async function takeControl() {
      const r = await C().client.rpc('bc_acquire_control', { p_session: sid }); if (r.error) { toast(C().msg(r.error), 'err'); return; }
      sync.session = Object.assign(sync.session, { controller_id: r.data.controller_id }); toast('You control this session.', 'ok'); drawHead();
    }

    // ---------- send to OBS ----------
    async function sendDialog() {
      const b = obs.bridge(); if (!b) return;
      const boxes = cur.data.scenes.map((x, i) => h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', checked: true, 'data-send': i }), ' ' + x.name + ' ', h('span', { class: 'hint' }, '(' + x.sources.length + ' sources)')));
      const taken = new Set(obs.scenes().map(x => x.name)), dup = cur.data.scenes.filter(x => taken.has(x.name)).map(x => x.name);
      const ok = await NS.ui.dialog('Send scenes to OBS', h('div', { style: 'width:560px;max-width:88vw' },
        h('p', {}, 'Sends these scenes to ', h('b', {}, b.label), '. The broadcaster sees them in the OBS bridge there, picks the real camera for each camera slot and confirms. Only adds: nothing in OBS is deleted or changed.'),
        h('div', { class: 'osd-sendlist' }, boxes),
        dup.length ? h('p', { class: 'hint' }, 'Already in OBS (will be added with " (2)"): ' + dup.join(', ')) : null,
        cur.data.scenes.some(x => x.sources.some(s => s.kind === 'map' || s.kind === 'graphics')) ? h('p', { class: 'hint' }, 'Live map / live graphics sources get new OBS output links valid for 72 hours (renew them under OBS URL… or the graphics console).') : null),
        [{ label: 'Cancel', value: false }, { label: 'Send to OBS', value: true, primary: true }]);
      if (!ok) return;
      const pick = boxes.map((l, i) => l.querySelector('input').checked ? i : -1).filter(i => i >= 0);
      if (!pick.length) { toast('Pick at least one scene.', 'err'); return; }
      const layout = { name: cur.name, scenes: pick.map(i => cur.data.scenes[i]) };
      sending = 'pending'; drawHead(); status('Sent. Waiting for the OBS computer…', '');
      try {
        const note = await obs.build(layout, st => { if (st === 'sent') status('Waiting for the broadcaster to confirm on the OBS computer…', 'warn'); });
        status(note, 'ok'); toast(note, 'ok', 6000);
      } catch (e) { status(C().msg(e), 'err'); toast(C().msg(e), 'err', 9000); }
      finally { sending = null; if (!disposed) drawHead(); }
    }
    const statusEl = h('div', { class: 'osd-status', id: 'osdSendStatus' });
    function status(t, cls) { statusEl.className = 'osd-status tag ' + (cls || ''); statusEl.textContent = t; }
    tools.after(statusEl);

    // ---------- boot ----------
    try { await loadLayouts(); } catch (e) { put(root, h('div', { class: 'empty', style: 'margin:24px' }, h('a', { class: 'btn sm', href: '#/live/' + sid }, '← Live Map'), ' ', C().msg(e))); return root; }
    let last = null; try { last = localStorage.getItem(lsKey); } catch (e) {}
    open(layouts.find(l => l.id === last) || STANDARD);
    obs.on(() => { if (!disposed) drawHead(); });
    const poll = setInterval(async () => {
      if (!root.isConnected) { disposed = true; clearInterval(poll); obs.stop(); views.delete(me); return; }
      const r = await C().client.from('broadcast_sessions').select('controller_id,status').eq('id', sid).maybeSingle();
      if (r.data && r.data.controller_id !== sync.session.controller_id) { sync.session.controller_id = r.data.controller_id; drawHead(); }
    }, 5000);
    const me = { root, cur: () => cur, scene: () => scene, sel: () => sel, obs };
    views.add(me);
    return root;
  };
})();
