/* OBS scene designer (#/live/<id>/scenes): lay out OBS scenes on a 16:9 frame (cameras, the live map, live graphics,
   SRT / media feeds, web pages, colour backgrounds), save them as team layouts (obs_layouts) and send them to the
   session's OBS computer. The OBS bridge there shows the scenes, lets the broadcaster pick the real camera for each
   camera slot and adds them only after confirmation (obsbridge.js). Layouts are validated on the server
   (bc_obs_clean_layout) on save and on send; sending needs session control (bc_obs_command 'build', producers only).
   Also at #/scenes (no session): design and save layouts, then pick the broadcast session to send to.
   Editing works like a design tool (Canva-style): multi-select, smart guides, 8-way resize, inline text, undo/redo,
   copy/paste, right-click menu, a floating toolbar, layer drag-and-drop and locking.
   Text boxes, lower thirds, clocks, tickers and images are NWTT element pages (obselement.js, /broadcast/element.html) that
   OBS loads as Browser Sources; the frame here draws them with the same renderer. */
(function () {
  const { h } = NS.ui, C = () => NS.Cloud, E = () => NS.ObsElement;
  const toast = (...a) => NS.ui.toast(...a);
  const FW = 1920, FH = 1080, SNAP = 10;
  const KINDS = {
    camera: { label: 'Camera', color: '#2F81F7', add: () => ({ kind: 'camera', label: '', cam: 1, x: 0, y: 0, w: 1920, h: 1080 }) },
    map: { label: 'Live map', color: '#2EA043', add: () => ({ kind: 'map', label: 'Live map', x: 0, y: 0, w: 1920, h: 1080 }) },
    graphics: { label: 'Live graphics', color: '#F2453D', add: () => ({ kind: 'graphics', label: 'Live graphics', x: 0, y: 0, w: 1920, h: 1080 }) },
    media: { label: 'Reporter / SRT feed', color: '#A371F7', add: () => ({ kind: 'media', label: 'Field reporter', url: 'srt://', x: 960, y: 0, w: 960, h: 540 }) },
    browser: { label: 'Web page', color: '#D29922', add: () => ({ kind: 'browser', label: 'Web page', url: 'https://', x: 0, y: 0, w: 960, h: 540 }) },
    color: { label: 'Colour background', color: '#6B7A90', add: () => ({ kind: 'color', label: 'Background', color: '#0C1119', x: 0, y: 0, w: 1920, h: 1080 }) },
    text: { label: 'Text box', color: '#E8EDF3', el: true, add: () => Object.assign({ kind: 'text', label: '', x: 80, y: 80, w: 900, h: 140 }, E().DEFAULTS.text) },
    lower: { label: 'Lower third', color: '#F2453D', el: true, add: () => Object.assign({ kind: 'lower', label: '', x: 80, y: 820, w: 1000, h: 150 }, E().DEFAULTS.lower) },
    clock: { label: 'Clock', color: '#58A6FF', el: true, add: () => Object.assign({ kind: 'clock', label: '', x: 1440, y: 40, w: 440, h: 80 }, E().DEFAULTS.clock) },
    image: { label: 'Image / logo', color: '#3FB950', el: true, add: () => Object.assign({ kind: 'image', label: 'Logo', x: 1640, y: 40, w: 240, h: 135 }, E().DEFAULTS.image) },
    ticker: { label: 'Ticker / crawl', color: '#E3B341', el: true, add: () => Object.assign({ kind: 'ticker', label: '', x: 0, y: 990, w: 1920, h: 90 }, clone(E().DEFAULTS.ticker)) },
    // Live NWS warnings (obswarn.js): a two-row warning bar, and a banner that slides in when a new warning is issued.
    warnbar: { label: 'Warning bar (live NWS)', color: '#FFA500', el: true, add: () => Object.assign({ kind: 'warnbar', label: '', x: 0, y: 930, w: 1920, h: 150 }, clone(E().DEFAULTS.warnbar)) },
    warnalert: { label: 'New-warning banner (live NWS)', color: '#FF0000', el: true, add: () => Object.assign({ kind: 'warnalert', label: '', x: 0, y: 0, w: 1920, h: 150 }, clone(E().DEFAULTS.warnalert)) }
  };
  const VIDEO = ['camera', 'media', 'map', 'graphics'];   // keep 16:9 when resizing
  const TZ = [['', "OBS computer's time"], ['America/Los_Angeles', 'Pacific'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Chicago', 'Central'], ['America/New_York', 'Eastern'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii'], ['UTC', 'UTC']];
  const SPOTS = [['Full screen', 0, 0, 1920, 1080], ['Left half', 0, 0, 960, 1080], ['Right half', 960, 0, 960, 1080], ['Left ⅔', 0, 0, 1280, 1080], ['Right ⅓', 1280, 0, 640, 1080],
    ['Picture-in-picture ↘', 1392, 738, 480, 270], ['Picture-in-picture ↙', 48, 738, 480, 270], ['Picture-in-picture ↗', 1392, 72, 480, 270], ['Side-by-side left', 40, 270, 900, 506], ['Side-by-side right', 980, 270, 900, 506]];
  const name = so => so.label || (so.kind === 'camera' ? 'Camera ' + so.cam : so.kind === 'text' ? (so.text || '').replace(/\s+/g, ' ').slice(0, 40) || 'Text box' : so.kind === 'lower' ? so.title || 'Lower third' : so.kind === 'ticker' ? 'Ticker' + (so.tag ? ': ' + so.tag : '') : so.kind === 'warnbar' ? 'Warning bar' + (so.states ? ': ' + so.states : '') : so.kind === 'warnalert' ? 'New-warning banner' + (so.states ? ': ' + so.states : '') : KINDS[so.kind].label);
  const full = (k, extra) => Object.assign(KINDS[k].add(), extra || {});
  const cam = (n, label, extra) => full('camera', Object.assign({ cam: n, label }, extra || {}));
  /* ---------- built-in templates ----------
     Each opens as an editable copy; Save keeps it as a team layout. Every scene ends with Live graphics on top (the
     graphics console / Producer Deck decide what, if anything, shows there). Camera slots: 1 = host, 2 = reporter /
     chaser / guest, 3 = briefing feed / second guest; the broadcaster maps them to real OBS sources when adding. */
  const NAVY = '#0C1119', RED = '#F2453D';
  const box = (x, y, w, h) => ({ x, y, w, h });
  const PIP_R = box(1392, 738, 480, 270), PIP_L = box(48, 738, 480, 270), SIDE_L = box(40, 200, 900, 506), SIDE_R = box(980, 200, 900, 506);
  const map = (b, o) => full('map', Object.assign({}, b || {}, o || {}));
  const gfx = () => full('graphics');
  const bg = (color) => full('color', { label: 'Background', color: color || NAVY });
  const text = (t, b, o) => Object.assign(KINDS.text.add(), { text: t }, b, o || {});
  const lower = (title, sub, b, o) => Object.assign(KINDS.lower.add(), { title, sub }, b || {}, o || {});
  const clock = (b, o) => Object.assign(KINDS.clock.add(), b || {}, o || {});
  const LT = box(80, 820, 1000, 150), LT_SMALL_L = box(40, 730, 900, 120), LT_SMALL_R = box(980, 730, 900, 120);
  const CLOCK = box(1440, 40, 440, 80);
  const title = (t, y) => text(t, box(160, y || 300, 1600, 300), { size: 120, align: 'center', bg: '', shadow: false });
  const tagline = (t, y) => text(t, box(160, y || 620, 1600, 90), { font: 'Barlow Condensed', size: 44, color: '#9AA7B8', align: 'center', bold: false, bg: '', shadow: false });
  const alert = (t) => text(t, box(60, 50, 1100, 200), { size: 68, bg: RED, bgAlpha: 0.95, pad: 28, valign: 'middle', shadow: false });
  // Live NWS warnings (severe set): the bar along the bottom, the new-warning banner across the top (transparent until a
  // new warning; it covers the clock while it shows). Lower thirds and the host PiP sit higher so the bar never hides them.
  const warnBar = () => full('warnbar'), warnBanner = () => full('warnalert');
  const LT_BAR = box(80, 740, 1000, 150), PIP_R_BAR = box(1392, 640, 480, 270);
  const info = (t) => text(t, box(1320, 200, 560, 700), { font: 'Barlow Condensed', size: 46, upper: false, valign: 'top', bg: NAVY, bgAlpha: 0.9, pad: 28, shadow: false });
  function templates() {
    return [
      { id: 'builtin:nwtt', name: 'NWTT standard scenes', blurb: 'The 00–10 scene set from the OBS setup guide, with titles, lower thirds and clocks filled in.', data: { scenes: [
        { name: '00 — Starting Soon', sources: [bg(), title('NWTT LIVE COVERAGE\nSTARTING SOON'), tagline('National Wildfire Tracking Team'), clock(box(740, 900, 440, 80)), gfx()] },
        { name: '01 — Breaking News', sources: [cam(1, 'Host camera'), lower('Breaking news', 'Edit this line in the scene designer', LT), clock(CLOCK), gfx()] },
        { name: '02 — Wildfire Coverage', sources: [map(), clock(CLOCK), gfx()] },
        { name: '03 — Severe Weather', sources: [map(), clock(CLOCK), gfx()] },
        { name: '04 — Hurricane Coverage', sources: [map(), clock(CLOCK), gfx()] },
        { name: '05 — Full-Screen Map', sources: [map(), gfx()] },
        { name: '06 — Host + Map', sources: [map(), cam(1, 'Host camera', PIP_R), lower('Host name', 'NWTT live coverage', LT), clock(CLOCK), gfx()] },
        { name: '07 — Correspondent', sources: [cam(2, 'Correspondent'), lower('Correspondent name', 'Location', LT), gfx()] },
        { name: '08 — Official Briefing', sources: [cam(3, 'Briefing feed'), lower('Official briefing', 'Agency · Location', LT), gfx()] },
        { name: '09 — Technical Standby', sources: [bg(), title("WE'LL BE RIGHT BACK"), tagline('Technical difficulties: stay with us'), clock(box(740, 900, 440, 80)), gfx()] },
        { name: '10 — Ending Coverage', sources: [bg(), title('THANKS FOR WATCHING'), tagline('National Wildfire Tracking Team'), gfx()] }] } },
      { id: 'builtin:severe', name: 'Severe weather coverage', blurb: 'Radar, live NWS warnings and storm chasers: full radar, host + radar, warning focus, chaser live, chaser + radar, host + chaser. Every scene has the live warning bar and new-warning banner.', data: { scenes: [
        { name: 'SVR — Radar', sources: [map(), clock(CLOCK), warnBar(), warnBanner(), gfx()] },
        { name: 'SVR — Host + Radar', sources: [map(), cam(1, 'Host camera', PIP_R_BAR), lower('Host name', 'Severe weather coverage', LT_BAR), clock(CLOCK), warnBar(), warnBanner(), gfx()] },
        { name: 'SVR — Warning', sources: [map(), clock(CLOCK), warnBar(), warnBanner(), gfx()] },
        { name: 'SVR — Chaser Live', sources: [cam(2, 'Storm chaser'), lower('Chaser name', 'Live near Town, ST', LT_BAR), clock(CLOCK), warnBar(), warnBanner(), gfx()] },
        { name: 'SVR — Chaser + Radar', sources: [bg(), cam(2, 'Storm chaser', SIDE_L), map(SIDE_R), lower('Chaser name', 'Live near Town, ST', LT_SMALL_L), clock(CLOCK), warnBar(), warnBanner(), gfx()] },
        { name: 'SVR — Host + Chaser', sources: [bg(), cam(1, 'Host camera', SIDE_L), cam(2, 'Storm chaser', SIDE_R), lower('Host name', 'NWTT', LT_SMALL_L), lower('Chaser name', 'Town, ST', LT_SMALL_R), warnBar(), warnBanner(), gfx()] }] } },
      { id: 'builtin:wildfire', name: 'Wildfire coverage', blurb: 'Fire map, field reporters, evacuation information and official briefings.', data: { scenes: [
        { name: 'FIRE — Fire Map', sources: [map(), clock(CLOCK), gfx()] },
        { name: 'FIRE — Host + Map', sources: [map(), cam(1, 'Host camera', PIP_R), lower('Host name', 'Wildfire coverage', LT), clock(CLOCK), gfx()] },
        { name: 'FIRE — Field Reporter', sources: [cam(2, 'Field reporter'), lower('Reporter name', 'Fire name · Location', LT), clock(CLOCK), gfx()] },
        { name: 'FIRE — Reporter + Map', sources: [bg(), cam(2, 'Field reporter', SIDE_L), map(SIDE_R), lower('Reporter name', 'Fire name · Location', LT_SMALL_L), gfx()] },
        { name: 'FIRE — Evacuations', sources: [bg(), map(box(40, 200, 1240, 698)), text('EVACUATION ORDERS', box(40, 60, 1240, 110), { size: 64, bg: '', shadow: false }),
          info('Zone A: Evacuation order\nZone B: Evacuation warning\n\nShelter: Name, address\n\nUpdates: agency website'), clock(CLOCK), gfx()] },
        { name: 'FIRE — Official Briefing', sources: [cam(3, 'Briefing feed'), lower('Official briefing', 'Agency · Location', LT), gfx()] }] } },
      { id: 'builtin:hurricane', name: 'Hurricane coverage', blurb: 'Track map, reporter in the storm, landfall banner and shelter information.', data: { scenes: [
        { name: 'TROP — Track Map', sources: [map(), clock(CLOCK), gfx()] },
        { name: 'TROP — Host + Map', sources: [map(), cam(1, 'Host camera', PIP_R), lower('Host name', 'Hurricane coverage', LT), clock(CLOCK), gfx()] },
        { name: 'TROP — Landfall Watch', sources: [map(), alert('HURRICANE NAME\nCategory 0 · Landfall expected 0:00 PM'), clock(CLOCK), gfx()] },
        { name: 'TROP — Reporter Live', sources: [cam(2, 'Reporter'), lower('Reporter name', 'Live from Town, ST', LT), clock(CLOCK), gfx()] },
        { name: 'TROP — Reporter + Map', sources: [bg(), cam(2, 'Reporter', SIDE_L), map(SIDE_R), lower('Reporter name', 'Live from Town, ST', LT_SMALL_L), gfx()] },
        { name: 'TROP — Shelters', sources: [bg(), map(box(40, 200, 1240, 698)), text('SHELTERS & EVACUATIONS', box(40, 60, 1240, 110), { size: 64, bg: '', shadow: false }),
          info('Open shelters:\n• Name, address\n• Name, address\n\nEvacuation zones: A, B\n\nInfo: county website'), clock(CLOCK), gfx()] }] } },
      { id: 'builtin:interview', name: 'Interviews & panels', blurb: 'Host and guests: solo shots, two-shot, three-way panel, and host + guest over the map.', data: { scenes: [
        { name: 'INT — Host', sources: [cam(1, 'Host camera'), lower('Host name', 'NWTT', LT), gfx()] },
        { name: 'INT — Guest', sources: [cam(2, 'Guest'), lower('Guest name', 'Title · Organisation', LT), gfx()] },
        { name: 'INT — Two-Shot', sources: [bg(), cam(1, 'Host camera', SIDE_L), cam(2, 'Guest', SIDE_R), lower('Host name', 'NWTT', LT_SMALL_L), lower('Guest name', 'Title · Organisation', LT_SMALL_R), gfx()] },
        { name: 'INT — Panel of Three', sources: [bg(), cam(1, 'Host camera', box(40, 280, 600, 338)), cam(2, 'Guest 1', box(660, 280, 600, 338)), cam(3, 'Guest 2', box(1280, 280, 600, 338)),
          lower('Host name', 'NWTT', box(40, 640, 600, 100)), lower('Guest name', 'Organisation', box(660, 640, 600, 100)), lower('Guest name', 'Organisation', box(1280, 640, 600, 100)), gfx()] },
        { name: 'INT — Host + Guest + Map', sources: [map(), cam(1, 'Host camera', PIP_L), cam(2, 'Guest', PIP_R), gfx()] }] } }
    ].map(t => Object.assign(t, { builtin: true }));
  }
  let TEMPLATES = null; const tpl = () => (TEMPLATES = TEMPLATES || templates());
  const clone = o => JSON.parse(JSON.stringify(o));
  const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter(k => k != null && k !== false));   // replaceChildren would print null as text

  const views = new Set();   // a route can render twice (hash change + sign-in); debug follows the one on screen
  NS.ObsScenes = { get STANDARD() { return tpl()[0]; }, get TEMPLATES() { return tpl(); }, KINDS, get debug() { for (const v of views) { if (v.root.isConnected) return v; } return null; } };
  NS.ObsScenes.view = async function (sid) {
    sid = sid || null;
    document.getElementById('main').className = 'view lmview';
    const root = h('div', { class: 'lms osd', id: 'obsScenes', style: 'display:flex;flex-direction:column;height:100%' });
    if (!C().signedIn()) { root.append(h('div', { class: 'empty', style: 'margin:24px' }, 'Sign in to design OBS scenes.')); return root; }
    const canEdit = C().can('admin', 'producer');
    // The broadcast session to send to (its OBS computer). Layouts belong to the team, not to a session, so the designer
    // also works without one (#/scenes); switching session keeps the layout being edited.
    let sync = null, obs = null, offObs = null, sessions = [];
    const ssKey = 'nwtt.obsscenes.session', COLS = 'id,title,status,controller_id,channel_key';
    async function loadSessions() {
      const r = await C().client.from('broadcast_sessions').select(COLS).not('status', 'in', '(ended,archived)').order('updated_at', { ascending: false }).limit(50);
      sessions = r.data || [];
    }
    async function setSession(id, quiet) {
      if (obs) { obs.stop(); if (offObs) offObs(); } sync = null; obs = null; offObs = null;
      if (id) {
        const r = await C().client.from('broadcast_sessions').select(COLS).eq('id', id).maybeSingle();
        if (r.error || !r.data) { if (!quiet) toast(r.error ? C().msg(r.error) : 'Session not found.', 'err'); id = null; }
        else {
          sync = { id, session: r.data, me: () => C().user && C().user.id, isController() { return !!(this.session.controller_id && this.session.controller_id === this.me()); } };
          obs = new NS.ObsRemote.ObsRemote(sync);
          obs.start().catch(e => toast('OBS remote control: ' + C().msg(e), 'err'));
          offObs = obs.on(() => { if (!disposed) drawHead(); });
          if (!sessions.some(x => x.id === id)) sessions.unshift(r.data);
        }
      }
      sid = id; if (id) { try { localStorage.setItem(ssKey, id); } catch (e) {} }
      const want = id ? '#/live/' + id + '/scenes' : '#/scenes';
      if (/^#\/(scenes|live\/[^/]+\/scenes)$/.test(location.hash) && location.hash !== want) history.replaceState(null, '', want);   // still on the designer: no re-render, keeps unsaved edits
      if (cur) drawHead();
    }

    // ---------- state ----------
    let layouts = [], cur = null, scene = 0, sel = null, dirty = false, sending = null, disposed = false, stops = [], thumbStops = [];
    let picked = new Set();   // every selected source; sel = the one the properties panel shows
    let clip = null;
    const lsKey = 'nwtt.obsscenes.layout', clipKey = 'nwtt.obsscenes.clip';
    async function loadLayouts() {
      const r = await C().client.from('obs_layouts').select('id,name,data,updated_at,updated_by').is('deleted_at', null).order('name');
      if (r.error) throw r.error; layouts = [...tpl(), ...r.data];
    }
    function open(l) {
      cur = { id: l.builtin ? null : l.id, builtin: !!l.builtin, name: l.name, from: l.builtin ? l.name : null, data: clone(l.data) };
      if (!cur.data.scenes.length) cur.data.scenes.push({ name: 'Scene 1', sources: [] });
      scene = 0; setSel(null); dirty = false; try { localStorage.setItem(lsKey, l.id); } catch (e) {}
      resetHistory(); drawAll();
    }
    const S = () => cur.data.scenes[scene], SO = () => (sel != null ? S().sources[sel] : null);
    function setSel(i, add) {
      if (i == null) { sel = null; picked = new Set(); return; }
      if (!add) { sel = i; picked = new Set([i]); return; }
      if (picked.has(i)) { picked.delete(i); sel = picked.size ? [...picked].pop() : null; } else { picked.add(i); sel = i; }
    }
    const chosen = () => [...picked].filter(i => i < S().sources.length).sort((a, b) => a - b);
    const bbox = ss => { const L = Math.min(...ss.map(s => s.x)), T = Math.min(...ss.map(s => s.y)); return { x: L, y: T, w: Math.max(...ss.map(s => s.x + s.w)) - L, h: Math.max(...ss.map(s => s.y + s.h)) - T }; };
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    // ---------- undo / redo: a snapshot of the layout before every change ----------
    let undo = [], redo = [], snap0 = null, lastTag = null, lastT = 0;
    const snapNow = () => JSON.stringify({ d: cur.data, scene });
    function resetHistory() { undo = []; redo = []; snap0 = snapNow(); lastTag = null; }
    function touch(tag) {   // tag: repeated changes of the same kind within a second (arrow-key nudges) undo as one
      dirty = true;
      const now = snapNow();
      if (now !== snap0) {
        const t = Date.now();
        if (!(tag && tag === lastTag && t - lastT < 1000)) { undo.push(snap0); if (undo.length > 100) undo.shift(); }
        redo = []; snap0 = now; lastTag = tag || null; lastT = t;
      }
      drawHead(); drawUndo();
    }
    function restore(from, to) {
      if (!from.length) return;
      to.push(snapNow()); const s = JSON.parse(from.pop());
      const keep = s.scene === scene ? [...picked] : [];   // undo keeps the selection, like a design tool
      cur.data = s.d; scene = Math.min(s.scene, cur.data.scenes.length - 1); snap0 = snapNow(); lastTag = null;
      picked = new Set(keep.filter(j => j < S().sources.length)); sel = picked.has(sel) ? sel : (picked.size ? Math.max(...picked) : null); dirty = true; drawAll();
    }
    const doUndo = () => restore(undo, redo), doRedo = () => restore(redo, undo);

    // ---------- layout ----------
    const head = h('div', { class: 'lms-head' }), left = h('div', { class: 'lms-panel left', id: 'osdScenes' }), right = h('div', { class: 'lms-panel right', id: 'osdProps' });
    const frame = h('div', { class: 'osd-frame', id: 'osdFrame' }), floatBar = h('div', { class: 'osd-float', id: 'osdFloat' }), stage = h('div', { class: 'osd-stage' }, frame, floatBar), tools = h('div', { class: 'osd-tools', id: 'osdTools' });
    const undoBar = h('span', { class: 'osd-undo' });
    root.append(head, h('div', { class: 'lms-body' }, left, h('div', { class: 'lms-center osd-center' }, tools, stage), right));
    const scale = () => frame.clientWidth / FW || 0.4;
    let lastW = 0, editing = false;   // redraw only when the frame really changes size, and never under an inline text edit
    new ResizeObserver(() => { const w = frame.clientWidth; if (w === lastW || editing) return; lastW = w; drawFrame(); }).observe(stage);

    function drawAll() { drawHead(); drawScenes(); drawTools(); drawFrame(); drawProps(); }
    function drawHead() {
      const b = obs && obs.bridge(), why = obs ? obs.reason() : 'Pick the broadcast session whose OBS computer gets these scenes', ctl = !!sync && sync.isController();
      put(head,
        sid ? h('a', { class: 'btn sm', href: '#/live/' + sid }, '← Live Map') : h('a', { class: 'btn sm', href: '#/live' }, '← Sessions'), h('h1', {}, 'OBS scene designer'),
        h('select', { id: 'osdSession', 'aria-label': 'Broadcast session to send to', title: 'The broadcast session whose OBS computer gets the scenes', onchange: e => setSession(e.target.value || null) },
          h('option', { value: '' }, '— send to which session? —'), sessions.map(x => h('option', { value: x.id, selected: x.id === sid }, x.title + (x.status === 'live' ? ' (LIVE)' : '')))),
        h('select', { id: 'osdLayout', 'aria-label': 'Layout', onchange: async e => { if (dirty && !(await NS.ui.confirm('Discard changes', 'Open another layout and lose the unsaved changes?', 'Discard', true))) { drawHead(); return; } open(layouts.find(l => l.id === e.target.value)); } },
          [['Templates (open as a copy)', layouts.filter(l => l.builtin)], ['Team layouts', layouts.filter(l => !l.builtin)]].filter(([, ls]) => ls.length).map(([g, ls]) => h('optgroup', { label: g },
            ls.map(l => h('option', { value: l.id, selected: cur && (l.id === cur.id || (cur.builtin && l.builtin && !cur.id && cur.from === l.name)) }, l.builtin ? l.name + ' (template)' : l.name))))),
        h('button', { class: 'btn sm', id: 'osdTemplates', onclick: gallery, title: 'Start from a ready-made set of scenes' }, 'Templates…'),
        cur ? h('input', { type: 'text', id: 'osdName', value: cur.name, 'aria-label': 'Layout name', disabled: !canEdit, style: 'width:200px', oninput: e => { cur.name = e.target.value; dirty = true; } }) : null,
        cur && !cur.id ? h('span', { class: 'tag', title: 'Change anything, then Save to keep it as a team layout.' }, 'copy of a template') : null,
        dirty ? h('span', { class: 'tag warn' }, 'unsaved') : null,
        canEdit ? h('button', { class: 'btn sm primary', id: 'osdSave', onclick: () => save(false) }, 'Save') : null,
        canEdit && cur && cur.id ? h('button', { class: 'btn sm', id: 'osdSaveAs', onclick: () => save(true) }, 'Save as new') : null,
        canEdit && cur && cur.id ? h('button', { class: 'btn sm danger', id: 'osdDelete', onclick: del }, 'Delete') : null,
        h('span', { class: 'sp' }),
        h('span', { class: 'tag ' + (why ? 'err' : 'ok'), id: 'osdObsStatus' }, why || 'OBS: ' + b.label + ' connected'),
        sync && !ctl && canEdit ? h('button', { class: 'btn sm', id: 'osdControl', onclick: takeControl }, 'Take control') : null,
        canEdit ? h('button', { class: 'btn primary', id: 'osdSend', disabled: !!sending || !!why || !ctl, title: why || (!ctl ? 'Take control of the session to send scenes to OBS.' : ''), onclick: sendDialog }, sending ? 'Waiting for OBS…' : 'Send to OBS…') : null,
        canEdit && obs && !why ? h('button', { class: 'btn sm', id: 'osdRemove', disabled: !!sending || !ctl, title: !ctl ? 'Take control of the session first.' : 'Remove scenes from OBS (the broadcaster confirms)', onclick: removeDialog }, 'Remove from OBS…') : null,
        canEdit && obs && !why && obs.hasLiveSources() ? h('button', { class: 'btn sm', id: 'osdRelink', disabled: !!sending || !ctl, title: !ctl ? 'Take control of the session first.' : 'Point the NWTT Live Map / Live Graphics sources already in OBS at this session (the broadcaster confirms)', onclick: relink }, 'Reconnect map & graphics') : null,
        obs ? h('button', { class: 'btn sm', onclick: () => NS.ObsRemote.manageDialog(obs) }, 'OBS links…') : null);
    }
    function drawScenes() {
      const sc = cur.data.scenes; thumbStops.forEach(f => f()); thumbStops = [];
      put(left, h('h3', {}, 'Scenes'),
        h('div', { class: 'osd-scenes' }, sc.map((x, i) => { const m = mini(x, 96, true); thumbStops.push(m.stop);
          return h('div', { class: 'osd-scene' + (i === scene ? ' on' : ''), 'data-scene': i, onclick: () => { if (i === scene) return; scene = i; setSel(null); drawAll(); } },
            m.f, h('div', { class: 'osd-scene-t' }, h('span', { class: 'n' }, x.name), h('span', { class: 'hint' }, x.sources.length + ' sources'))); })),
        canEdit ? h('div', { class: 'lms-row' },
          h('button', { class: 'btn sm', id: 'osdAddScene', disabled: sc.length >= 20, onclick: () => { sc.push({ name: uniqueScene('New scene'), sources: [] }); scene = sc.length - 1; setSel(null); touch(); drawAll(); } }, '+ Scene'),
          h('button', { class: 'btn sm', id: 'osdDupScene', disabled: sc.length >= 20, onclick: () => { const c = clone(S()); c.name = uniqueScene(c.name); sc.splice(scene + 1, 0, c); scene++; setSel(null); touch(); drawAll(); } }, 'Duplicate'),
          h('button', { class: 'btn sm', title: 'Move up', disabled: scene === 0, onclick: () => { [sc[scene - 1], sc[scene]] = [sc[scene], sc[scene - 1]]; scene--; touch(); drawScenes(); } }, '↑'),
          h('button', { class: 'btn sm', title: 'Move down', disabled: scene === sc.length - 1, onclick: () => { [sc[scene + 1], sc[scene]] = [sc[scene], sc[scene + 1]]; scene++; touch(); drawScenes(); } }, '↓'),
          h('button', { class: 'btn sm danger', id: 'osdDelScene', disabled: sc.length <= 1, onclick: () => { sc.splice(scene, 1); scene = Math.max(0, scene - 1); setSel(null); touch(); drawAll(); } }, 'Delete')) : null,
        canEdit ? h('div', {}, h('label', { class: 'hint', for: 'osdSceneName' }, 'Scene name'), h('input', { type: 'text', id: 'osdSceneName', value: S().name, style: 'width:100%', oninput: e => { S().name = e.target.value; dirty = true; drawHead(); left.querySelector('.osd-scene.on .n').textContent = e.target.value; }, onchange: () => touch() })) : null,
        h('p', { class: 'hint' }, 'Sources are listed bottom → top, like OBS: the last one is drawn on top. Camera slots are matched to real cameras on the OBS computer when the scenes are added.'));
    }
    const uniqueScene = n => { const taken = new Set(cur.data.scenes.map(x => x.name)); if (!taken.has(n)) return n; for (let i = 2; ; i++) if (!taken.has(n + ' ' + i)) return n + ' ' + i; };
    function drawTools() {
      if (!canEdit) { put(tools, h('span', { class: 'hint' }, 'View only: producers edit and send scenes.')); return; }
      put(tools, ...Object.entries(KINDS).map(([k, d]) => h('button', { class: 'btn sm', 'data-add': k, disabled: S().sources.length >= 24, onclick: () => add(k) }, h('span', { class: 'osd-sw', style: 'background:' + d.color }), '+ ' + d.label)),
        NS.AlertWest ? h('button', { class: 'btn sm', 'data-add': 'awcam', id: 'osdAddAw', title: 'A wildfire / weather camera from AlertWest (alertwest.live), with its credit', disabled: S().sources.length >= 24, onclick: addAw }, h('span', { class: 'osd-sw', style: 'background:#FF7B39' }), '+ AlertWest camera') : null,
        h('span', { class: 'sp' }), undoBar);
      drawUndo();
    }
    function drawUndo() {
      if (!canEdit) return;
      put(undoBar, h('button', { class: 'btn sm', id: 'osdUndo', title: 'Undo (Ctrl+Z)', disabled: !undo.length, onclick: doUndo }, '↶ Undo'),
        h('button', { class: 'btn sm', id: 'osdRedo', title: 'Redo (Ctrl+Shift+Z)', disabled: !redo.length, onclick: doRedo }, '↷ Redo'),
        h('button', { class: 'btn sm', id: 'osdKeys', title: 'How to edit on the frame', onclick: shortcuts }, '⌨ Shortcuts'));
      tools.querySelectorAll('[data-add]').forEach(b => { b.disabled = S().sources.length >= 24; });
    }
    function add(k) {
      const so = KINDS[k].add();
      if (k === 'camera') { const used = new Set(cur.data.scenes.flatMap(x => x.sources.filter(s => s.kind === 'camera').map(s => s.cam))); so.cam = [1, 2, 3, 4, 5, 6, 7, 8].find(n => !used.has(n)) || 1; if (S().sources.length) Object.assign(so, { x: 1392, y: 738, w: 480, h: 270 }); }
      S().sources.push(so); setSel(S().sources.length - 1); touch(); drawAll();
    }
    /* AlertWest camera: a Web page source showing broadcast/awcam.html (latest image + credit, live video when streaming). */
    async function addAw() {
      const c = await NS.AlertWest.pick({ okLabel: 'Add to scene' }); if (!c) return;
      const so = Object.assign(KINDS.browser.add(), { label: ('AlertWest: ' + c.name).slice(0, 60), url: NS.AlertWest.pageUrl(c.id), x: 0, y: 0, w: 1920, h: 1080 });
      if (S().sources.length) Object.assign(so, { x: 1392, y: 738, w: 480, h: 270 });
      S().sources.push(so); setSel(S().sources.length - 1); touch(); drawAll();
    }
    async function changeAw(so) {
      const c = await NS.AlertWest.pick({ okLabel: 'Use this camera' }); if (!c) return;
      const P = new URLSearchParams(so.url.split('#')[1] || ''); P.set('c', c.id);
      so.url = so.url.split('#')[0] + '#' + P; if (!so.label || /^AlertWest: /.test(so.label)) so.label = ('AlertWest: ' + c.name).slice(0, 60);
      touch(); drawFrame(); drawProps();
    }
    const awOpt = (so, key, val) => { const P = new URLSearchParams(so.url.split('#')[1] || ''); if (val == null) P.delete(key); else P.set(key, val); so.url = so.url.split('#')[0] + '#' + P; touch(); drawFrame(); drawProps(); };
    function shortcuts() {
      const rows = [['Click', 'select · Shift/Ctrl-click: add to the selection'], ['Drag on empty frame', 'select everything inside the box'], ['Drag', 'move (snaps to the frame, centre lines and other sources; hold Alt to place freely)'],
        ['Drag a handle', 'resize (cameras, map and feeds keep 16:9; Shift keeps the shape of others)'], ['Double-click', 'edit the text right on the frame'], ['Right-click', 'copy, paste, layer order, lock, hide, delete'],
        ['Arrow keys', 'nudge 1 px (Shift: 10 px)'], ['Ctrl+Z / Ctrl+Shift+Z', 'undo / redo'], ['Ctrl+C / X / V', 'copy, cut, paste (also into another scene or layout)'], ['Ctrl+D', 'duplicate'],
        ['Ctrl+A', 'select all'], ['Delete', 'remove (locked sources stay)'], ['Ctrl+] / Ctrl+[', 'bring forward / send backward (with Shift: to the front / back)'], ['Esc', 'clear the selection']];
      NS.ui.dialog('Editing on the frame', h('table', { class: 'osd-keys' }, rows.map(([a, b]) => h('tr', {}, h('td', {}, h('kbd', {}, a)), h('td', {}, b)))), [{ label: 'Close', value: null }]);
    }

    // ---------- the 16:9 frame (Canva-style): select, multi-select, move, 8-way resize, smart guides, inline text ----------
    const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'], CORNERS = ['nw', 'ne', 'se', 'sw'];
    const guides = h('div', { class: 'osd-guides' }), sizeTip = h('div', { class: 'osd-tip' });
    const isAw = so => so.kind === 'browser' && NS.AlertWest && NS.AlertWest.isPage(so.url);
    const metaText = so => (isAw(so) ? 'AlertWest camera ' + NS.AlertWest.pageId(so.url) : KINDS[so.kind].label) + (so.kind === 'camera' ? ' · slot ' + so.cam : '') + ' · ' + so.w + '×' + so.h;
    const awThumbs = new Map();   // camera id → { url, at } (latest image, re-checked at most once a minute)
    function awThumb(box, so) {
      const id = NS.AlertWest.pageId(so.url), img = h('img', { class: 'osd-aw', alt: '', referrerpolicy: 'no-referrer', style: new URLSearchParams(so.url.split('#')[1] || '').get('fit') === 'contain' ? 'object-fit:contain' : '' });
      box.prepend(img); const c = awThumbs.get(id);
      if (c && Date.now() - c.at < 60000) { if (c.url) img.src = c.url; return; }
      awThumbs.set(id, { url: c && c.url, at: Date.now() });
      NS.AlertWest.latest(id).then(f => { awThumbs.set(id, { url: f.url, at: Date.now() }); img.src = f.url; }).catch(() => {});
    }
    function drawFrame() {
      if (!cur) return; const k = scale(); stops.forEach(f => f()); stops = [];
      put(frame, ...S().sources.map((so, i) => {
        const d = KINDS[so.kind], on = picked.has(i), pass = so.kind === 'graphics' && !on;   // live graphics are transparent in OBS: clicks go through (select it in the list)
        const inner = d.el ? h('div', { class: 'osd-el' }) : null;   // text / lower third / clock / ticker / image: drawn exactly as OBS will show it
        if (inner) stops.push(E().render(inner, so, k, { designer: true }));
        const box = h('div', { class: 'osd-box' + (d.el ? ' el' : '') + (on ? ' sel' : '') + (so.hidden ? ' hidden' : '') + (pass ? ' pass' : '') + (so.locked ? ' locked' : ''), 'data-src': i, title: name(so),
          style: 'left:' + so.x * k + 'px;top:' + so.y * k + 'px;width:' + so.w * k + 'px;height:' + so.h * k + 'px;z-index:' + (i + 1) + ';--c:' + (so.kind === 'color' ? so.color : d.color) },
          inner, h('span', { class: 'osd-lbl' }, h('b', {}, name(so)), h('span', {}, metaText(so))), so.locked ? h('span', { class: 'osd-lock', title: 'Locked' }, '🔒') : null,
          canEdit && !so.locked ? (VIDEO.includes(so.kind) ? CORNERS : HANDLES).map(p => h('span', { class: 'osd-handle h-' + p, 'data-h': p, 'data-handle': i })) : null);
        if (isAw(so)) awThumb(box, so);
        box.addEventListener('pointerdown', e => press(e, i));
        if (canEdit) {
          box.addEventListener('dblclick', e => { e.stopPropagation(); editInline(i); });
          box.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); if (!picked.has(i)) { setSel(i); syncSel(); drawProps(); } menu(e.clientX, e.clientY); });
        }
        return box;
      }), guides, sizeTip);
      frame.classList.toggle('many', picked.size > 1);
      if (!S().sources.length) frame.append(h('div', { class: 'osd-empty' }, canEdit ? 'Add a camera, the live map, live graphics, a feed, text, a ticker or a lower third above.' : 'No sources in this scene.'));
      drawFloat();
    }
    function syncSel() {
      frame.classList.toggle('many', picked.size > 1);
      frame.querySelectorAll('.osd-box').forEach(b => { const j = +b.dataset.src, on = picked.has(j), so = S().sources[j]; b.classList.toggle('sel', on); b.classList.toggle('pass', !!so && so.kind === 'graphics' && !on); });
      drawFloat();
    }
    function press(e, i) {
      if (e.button === 2) return;   // right-click: context menu
      closeMenu();
      if (!canEdit) { setSel(i); syncSel(); drawProps(); return; }
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey || e.ctrlKey || e.metaKey) { setSel(i, true); syncSel(); drawProps(); return; }
      const group = picked.has(i) && picked.size > 1;
      if (!picked.has(i)) setSel(i); else sel = i;
      syncSel(); drawProps();
      const hnd = e.target.dataset && e.target.dataset.h;
      if (S().sources[i].locked && !group) { marquee(e, false, true); return; }   // a locked background: dragging on it selects what's on top
      drag(e, i, hnd || null, group);
    }
    function snapAxis(v, size, lines, tol) {   // the source's start / centre / end against the guide lines
      let best = null;
      for (const [off, at] of [[0, v], [size / 2, v + size / 2], [size, v + size]]) for (const t of lines) { const d = Math.abs(at - t); if (d < tol && (!best || d < best.d)) best = { d, v: t - off, line: t }; }
      return best;
    }
    const near = (v, lines, tol) => { let b = null; for (const t of lines) { const d = Math.abs(v - t); if (d < tol && (b == null || d < Math.abs(v - b))) b = t; } return b; };
    function showGuides(lines, k) { put(guides, lines.map(([d, v]) => h('div', { class: 'osd-gl ' + d, style: (d === 'v' ? 'left:' : 'top:') + v * k + 'px' }))); }
    function tip(text, x, y, k) { sizeTip.textContent = text; sizeTip.style.display = 'block'; sizeTip.style.left = x * k + 'px'; sizeTip.style.top = Math.max(0, y * k - 24) + 'px'; }
    function drag(e, i, hnd, group) {
      const k = scale(), x0 = e.clientX, y0 = e.clientY, el = e.currentTarget, so = S().sources[i];
      const idx = hnd ? [i] : chosen().filter(j => !S().sources[j].locked);
      if (!idx.length) return;
      el.setPointerCapture(e.pointerId);
      const orig = idx.map(j => ({ j, x: S().sources[j].x, y: S().sources[j].y, w: S().sources[j].w, h: S().sources[j].h })), bb = bbox(orig);
      const tx = [0, FW / 2, FW], ty = [0, FH / 2, FH];
      S().sources.forEach((s, j) => { if (!idx.includes(j)) { tx.push(s.x, s.x + s.w / 2, s.x + s.w); ty.push(s.y, s.y + s.h / 2, s.y + s.h); } });
      const tol = 7 / k, els = idx.map(j => frame.querySelector('.osd-box[data-src="' + j + '"]'));
      let moved = false;
      const mv = ev => {
        const dx = (ev.clientX - x0) / k, dy = (ev.clientY - y0) / k;
        if (!moved && Math.abs(dx) + Math.abs(dy) < 3 / k) return;
        if (!moved) { moved = true; frame.classList.add('dragging'); }
        const lines = [], free = ev.altKey;
        if (!hnd) {
          let nx = bb.x + dx, ny = bb.y + dy;
          if (free) { nx = Math.round(nx); ny = Math.round(ny); }
          else {
            const sx = snapAxis(nx, bb.w, tx, tol), sy = snapAxis(ny, bb.h, ty, tol);
            nx = sx ? Math.round(sx.v) : Math.round(nx / SNAP) * SNAP; ny = sy ? Math.round(sy.v) : Math.round(ny / SNAP) * SNAP;
            if (sx) lines.push(['v', sx.line]); if (sy) lines.push(['h', sy.line]);
          }
          nx = clamp(nx, -bb.w + 40, FW - 40); ny = clamp(ny, -bb.h + 24, FH - 24);
          orig.forEach(o => { const s = S().sources[o.j]; s.x = o.x + nx - bb.x; s.y = o.y + ny - bb.y; });
          tip('X ' + nx + '  Y ' + ny, nx, ny, k);
        } else {
          const o = orig[0]; let L = o.x, T = o.y, R = o.x + o.w, B = o.y + o.h;
          if (hnd.includes('w')) L += dx; if (hnd.includes('e')) R += dx; if (hnd.includes('n')) T += dy; if (hnd.includes('s')) B += dy;
          const edge = (v, ls, axis) => { if (free) return Math.round(v); const t = near(v, ls, tol); if (t != null) { lines.push([axis, t]); return t; } return Math.round(v / SNAP) * SNAP; };
          if (hnd.includes('w')) L = edge(L, tx, 'v'); if (hnd.includes('e')) R = edge(R, tx, 'v');
          if (hnd.includes('n')) T = edge(T, ty, 'h'); if (hnd.includes('s')) B = edge(B, ty, 'h');
          if (R - L < 40) { if (hnd.includes('w')) L = R - 40; else R = L + 40; }
          if (B - T < 24) { if (hnd.includes('n')) T = B - 24; else B = T + 24; }
          const keep = VIDEO.includes(so.kind) ? 16 / 9 : (ev.shiftKey && hnd.length === 2 ? o.w / o.h : null);
          if (keep) { const hh = Math.round((R - L) / keep); if (hnd.includes('n')) T = B - hh; else B = T + hh; for (let q = lines.length - 1; q >= 0; q--) if (lines[q][0] === 'h') lines.splice(q, 1); }
          so.x = Math.round(L); so.y = Math.round(T); so.w = clamp(Math.round(R - L), 8, 3840); so.h = clamp(Math.round(B - T), 8, 2160);
          tip(so.w + ' × ' + so.h, so.x, so.y, k);
        }
        idx.forEach((j, q) => { const s = S().sources[j], b = els[q]; if (!b) return; b.style.left = s.x * k + 'px'; b.style.top = s.y * k + 'px'; b.style.width = s.w * k + 'px'; b.style.height = s.h * k + 'px'; const m = b.querySelector('.osd-lbl span'); if (m) m.textContent = metaText(s); });
        showGuides(lines, k);
      };
      const up = () => {
        el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        frame.classList.remove('dragging'); put(guides); sizeTip.style.display = 'none';
        if (moved) { touch(); if (hnd && KINDS[so.kind].el) drawFrame(); else drawFloat(); }
        else if (group) { setSel(i); syncSel(); }   // a plain click on one of several selected: just that one
        drawProps();
      };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    }
    // Rubber-band selection: sources inside the band (a full-frame background that only surrounds it is left out).
    function marquee(e, add, fromLocked) {
      const r = frame.getBoundingClientRect(), k = scale(), x0 = (e.clientX - r.left) / k, y0 = (e.clientY - r.top) / k;
      const base = add ? new Set(picked) : new Set(), first = { sel, picked: new Set(picked) }, band = h('div', { class: 'osd-band' });
      let moved = false; const tgt = e.currentTarget || frame;
      if (!add && !fromLocked) { setSel(null); syncSel(); drawProps(); }
      tgt.setPointerCapture(e.pointerId);
      const mv = ev => {
        const x1 = (ev.clientX - r.left) / k, y1 = (ev.clientY - r.top) / k;
        if (!moved && Math.hypot(x1 - x0, y1 - y0) < 5 / k) return;
        if (!moved) { moved = true; frame.append(band); }
        const L = Math.min(x0, x1), T = Math.min(y0, y1), R = Math.max(x0, x1), B = Math.max(y0, y1);
        band.style.cssText = 'left:' + L * k + 'px;top:' + T * k + 'px;width:' + (R - L) * k + 'px;height:' + (B - T) * k + 'px';
        picked = new Set(base);
        S().sources.forEach((s, j) => { const hit = s.x < R && s.x + s.w > L && s.y < B && s.y + s.h > T, around = s.x <= L && s.y <= T && s.x + s.w >= R && s.y + s.h >= B; if (hit && !around) picked.add(j); });
        sel = picked.size ? Math.max(...picked) : null; syncSel();
      };
      const up = () => {
        tgt.removeEventListener('pointermove', mv); tgt.removeEventListener('pointerup', up); tgt.removeEventListener('pointercancel', up); band.remove();
        if (!moved && fromLocked) { sel = first.sel; picked = first.picked; syncSel(); }
        drawProps();
      };
      tgt.addEventListener('pointermove', mv); tgt.addEventListener('pointerup', up); tgt.addEventListener('pointercancel', up);
    }
    frame.addEventListener('pointerdown', e => {
      if (e.target !== frame || e.button !== 0) return; closeMenu();
      if (!canEdit) { setSel(null); syncSel(); drawProps(); return; }
      e.preventDefault(); marquee(e, e.shiftKey || e.ctrlKey || e.metaKey, false);
    });
    frame.addEventListener('contextmenu', e => { if (e.target !== frame || !canEdit) return; e.preventDefault(); setSel(null); syncSel(); drawProps(); menu(e.clientX, e.clientY); });

    // Double-click: type straight into a text box or lower third on the frame; other kinds jump to their main setting.
    function editInline(i) {
      const so = S().sources[i]; if (!so) return;
      setSel(i); syncSel(); drawProps();
      const focus = q => { const x = right.querySelector(q); if (x) { x.focus(); if (x.select) x.select(); } };
      if (so.locked) { toast('Locked: unlock it first (right-click → Unlock).', 'err'); return; }
      if (so.kind === 'ticker') return focus('#osdTicker');
      if (so.kind === 'clock') return focus('[data-prop="tz"]');
      if (isAw(so)) return changeAw(so);
      if (['image', 'media', 'browser'].includes(so.kind)) return focus('#osdUrl');
      if (so.kind === 'camera') return focus('#osdCam');
      if (so.kind === 'color') return focus('#osdColor');
      if (so.kind !== 'text' && so.kind !== 'lower') return focus('#osdLabel');
      const box = frame.querySelector('.osd-box[data-src="' + i + '"]'), k = scale(); if (!box) return;
      box.classList.add('editing'); editing = true;
      const mk = (val, css, max, multi) => { const t = h(multi ? 'textarea' : 'input', { class: 'osd-inline', maxlength: max, style: css, spellcheck: 'true' }); t.value = val || ''; t.multi = multi; return t; };
      let fields;
      if (so.kind === 'text') {
        const s = Object.assign({}, E().DEFAULTS.text, so);
        fields = [['text', mk(so.text, 'left:0;top:0;width:100%;height:100%;padding:' + (s.pad || 0) * k + 'px;font:' + (s.italic ? 'italic ' : '') + (s.bold ? 700 : 500) + ' ' + s.size * k + 'px/1.12 "' + s.font + '",sans-serif;color:' + s.color + ';text-align:' + s.align + (s.upper ? ';text-transform:uppercase' : ''), 500, true)]];
      } else {
        const H = so.h * k;
        fields = [['title', mk(so.title, 'left:0;right:0;top:0;height:58%;padding:0 ' + H * 0.22 + 'px;font:700 ' + H * 0.36 + 'px Oswald,sans-serif;text-transform:uppercase', 80)],
          ['sub', mk(so.sub, 'left:0;right:0;bottom:0;height:42%;padding:0 ' + H * 0.22 + 'px;font:600 ' + H * 0.2 + 'px "Barlow Condensed",sans-serif;text-transform:uppercase;color:' + (so.accent || '#F2453D'), 120)]];
      }
      let done = false;
      const finish = () => setTimeout(() => {
        if (done || fields.some(([, t]) => t === document.activeElement)) return; done = true; editing = false;
        if (so.kind === 'text' && !so.text.trim()) so.text = 'Text';
        if (so.kind === 'lower' && !so.title.trim()) so.title = 'Name';
        touch(); drawFrame(); drawProps();
      }, 0);
      fields.forEach(([key, t]) => {
        t.addEventListener('input', () => { so[key] = t.value; dirty = true; });
        t.addEventListener('pointerdown', ev => ev.stopPropagation()); t.addEventListener('dblclick', ev => ev.stopPropagation());
        t.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape' || (ev.key === 'Enter' && (!t.multi || ev.ctrlKey || ev.metaKey))) { ev.preventDefault(); t.blur(); } });
        t.addEventListener('blur', finish); box.append(t);
      });
      fields[0][1].focus(); fields[0][1].select();
    }

    // ---------- editing commands (keyboard, right-click menu, floating toolbar, properties) ----------
    function removeSel() {
      const ids = chosen().filter(j => !S().sources[j].locked);
      if (!ids.length) { if (picked.size) toast('Locked: unlock it first (right-click → Unlock).', 'err'); return; }
      ids.reverse().forEach(j => S().sources.splice(j, 1)); setSel(null); touch(); drawAll();
    }
    function copy() {
      const items = chosen().map(j => clone(S().sources[j])); if (!items.length) return; clip = items;
      try { localStorage.setItem(clipKey, JSON.stringify(items)); } catch (e) {}
      toast(items.length === 1 ? 'Copied.' : 'Copied ' + items.length + ' sources.', 'ok', 1500);
    }
    const clipItems = () => { let c = clip; if (!c) { try { c = JSON.parse(localStorage.getItem(clipKey) || 'null'); } catch (e) {} } return Array.isArray(c) ? c.filter(s => s && KINDS[s.kind]) : []; };
    function placeCopies(items, shift) {
      const room = 24 - S().sources.length; if (room <= 0) { toast('A scene holds at most 24 sources.', 'err'); return false; }
      if (items.length > room) toast('Only ' + room + ' more fit in this scene (24 at most).', 'err');
      const n0 = S().sources.length, add = items.slice(0, room).map(s => { const c = clone(s); delete c.locked; if (shift) { c.x += shift; c.y += shift; } return c; });
      S().sources.push(...add); picked = new Set(add.map((_, q) => n0 + q)); sel = S().sources.length - 1; touch(); drawAll(); return add;
    }
    function paste() {
      const items = clipItems(); if (!items.length) return;
      const same = items.every(s => S().sources.some(t => t.kind === s.kind && t.x === s.x && t.y === s.y && t.w === s.w && t.h === s.h));
      const add = placeCopies(items, same ? 20 : 0); if (add && same) clip = add.map(clone);   // pasting again steps further
    }
    function duplicate() { const items = chosen().map(j => S().sources[j]); if (items.length) placeCopies(items, 40); }
    function order(how) {
      const a = S().sources, ids = chosen(); if (!ids.length) return; const items = ids.map(j => a[j]);
      if (how === 'front' || how === 'back') { const rest = a.filter((_, j) => !picked.has(j)); a.splice(0, a.length, ...(how === 'front' ? [...rest, ...items] : [...items, ...rest])); }
      else {
        const d = how === 'up' ? 1 : -1, now = new Set(ids);
        (d > 0 ? [...ids].reverse() : ids).forEach(j => { const t = j + d; if (t < 0 || t >= a.length || now.has(t)) return; [a[j], a[t]] = [a[t], a[j]]; now.delete(j); now.add(t); });
      }
      picked = new Set(items.map(s => a.indexOf(s))); sel = a.indexOf(items[items.length - 1]); touch(); drawFrame(); drawProps();
    }
    function align(how) {
      const ss = chosen().map(j => S().sources[j]).filter(s => !s.locked); if (!ss.length) return;
      const b = ss.length > 1 ? bbox(ss) : { x: 0, y: 0, w: FW, h: FH };   // one source: on the frame; several: to each other
      ss.forEach(s => {
        if (how === 'left') s.x = b.x; else if (how === 'center') s.x = Math.round(b.x + (b.w - s.w) / 2); else if (how === 'right') s.x = b.x + b.w - s.w;
        else if (how === 'top') s.y = b.y; else if (how === 'middle') s.y = Math.round(b.y + (b.h - s.h) / 2); else if (how === 'bottom') s.y = b.y + b.h - s.h;
      });
      touch(); drawFrame(); drawProps();
    }
    function distribute(axis) {   // equal gaps between 3+ sources, the outer two stay put
      const P = axis === 'x' ? ['x', 'w'] : ['y', 'h'], ss = chosen().map(j => S().sources[j]).filter(s => !s.locked).sort((a, b) => a[P[0]] - b[P[0]]); if (ss.length < 3) return;
      const start = ss[0][P[0]], end = Math.max(...ss.map(s => s[P[0]] + s[P[1]])), gap = (end - start - ss.reduce((t, s) => t + s[P[1]], 0)) / (ss.length - 1);
      let at = start; ss.forEach(s => { s[P[0]] = Math.round(at); at += s[P[1]] + gap; });
      touch(); drawFrame(); drawProps();
    }
    function lock(on) { chosen().forEach(j => { if (on) S().sources[j].locked = true; else delete S().sources[j].locked; }); touch(); drawFrame(); drawProps(); }
    function hide(on) { chosen().forEach(j => { S().sources[j].hidden = on; }); touch(); drawFrame(); drawProps(); }

    let menuEl = null;
    function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
    function menu(x, y) {
      closeMenu(); const ids = chosen(), ss = ids.map(j => S().sources[j]), one = ss.length === 1 ? ss[0] : null, anyLocked = ss.some(s => s.locked), allHidden = ss.length && ss.every(s => s.hidden);
      const item = (label, key, fn, dis) => h('button', { class: 'osd-mi', role: 'menuitem', disabled: !!dis, 'data-menu': label, onclick: () => { closeMenu(); fn(); } }, h('span', {}, label), key ? h('kbd', {}, key) : null);
      menuEl = h('div', { class: 'osd-menu', id: 'osdMenu', role: 'menu' }, ids.length ? [
        one && (one.kind === 'text' || one.kind === 'lower') ? item('Edit text', 'Double-click', () => editInline(ids[0]), one.locked) : null,
        item('Copy', 'Ctrl+C', copy), item('Paste', 'Ctrl+V', paste, !clipItems().length), item('Duplicate', 'Ctrl+D', duplicate, S().sources.length >= 24),
        h('hr'), item('Bring to front', 'Ctrl+Shift+]', () => order('front')), item('Bring forward', 'Ctrl+]', () => order('up')), item('Send backward', 'Ctrl+[', () => order('down')), item('Send to back', 'Ctrl+Shift+[', () => order('back')),
        h('hr'), ss.length > 1 ? item('Align left', '', () => align('left'), anyLocked && ss.every(s => s.locked)) : item('Centre on the frame', '', () => { align('center'); align('middle'); }, anyLocked),
        item(anyLocked ? 'Unlock' : 'Lock', '', () => lock(!anyLocked)), item(allHidden ? 'Shown in OBS at first' : 'Hidden in OBS at first', '', () => hide(!allHidden)),
        h('hr'), item('Delete', 'Del', removeSel, ss.every(s => s.locked))
      ] : [item('Paste', 'Ctrl+V', paste, !clipItems().length), item('Select all', 'Ctrl+A', selectAll, !S().sources.length)]);
      document.body.append(menuEl);
      const r = menuEl.getBoundingClientRect(); menuEl.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 8)) + 'px'; menuEl.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 8)) + 'px';
    }
    function selectAll() { picked = new Set(S().sources.map((_, j) => j)); sel = picked.size ? S().sources.length - 1 : null; syncSel(); drawProps(); }

    // Floating toolbar over the selection (text settings for text sources; layer, lock, duplicate, delete for everything).
    function drawFloat() {
      const ids = canEdit && cur ? chosen() : [];
      if (!ids.length || frame.classList.contains('dragging')) { floatBar.style.display = 'none'; return; }
      const k = scale(), ss = ids.map(j => S().sources[j]), b = bbox(ss), so = ss.length === 1 ? ss[0] : null, locked = ss.some(s => s.locked);
      const set = (key, v) => { so[key] = v; touch(); drawFrame(); drawProps(); };
      const ib = (label, title, fn, on, attrs) => h('button', Object.assign({ class: 'osd-fb' + (on ? ' on' : ''), title, onclick: fn }, attrs || {}), label);
      const texty = so && ['text', 'clock', 'ticker'].includes(so.kind) && !so.locked;
      put(floatBar,
        texty ? [
          h('select', { title: 'Font', 'data-float': 'font', onchange: e => set('font', e.target.value) }, E().FONTS.map(([v, l]) => h('option', { value: v, selected: so.font === v }, l))),
          ib('−', 'Smaller', () => set('size', clamp((so.size || 48) - 4, 8, 400))),
          h('input', { type: 'number', title: 'Text size', 'data-float': 'size', min: 8, max: 400, value: so.size, style: 'width:56px', onchange: e => set('size', clamp(Math.round(+e.target.value || 48), 8, 400)) }),
          ib('+', 'Bigger', () => set('size', clamp((so.size || 48) + 4, 8, 400))),
          h('input', { type: 'color', title: 'Text colour', 'data-float': 'color', value: so.color || '#FFFFFF', onchange: e => set('color', e.target.value.toUpperCase()) }),
          ib('B', 'Bold', () => set('bold', !so.bold), so.bold, { style: 'font-weight:700' }),
          so.kind !== 'ticker' ? ib('I', 'Italic', () => set('italic', !so.italic), so.italic, { style: 'font-style:italic' }) : null,
          ib('AA', 'CAPITALS', () => set('upper', !so.upper), so.upper),
          so.kind === 'text' ? ib({ left: '⯇≡', center: '≡', right: '≡⯈' }[so.align || 'left'], 'Alignment: ' + (so.align || 'left') + ' (click to change)', () => set('align', { left: 'center', center: 'right', right: 'left' }[so.align || 'left'])) : null,
          h('span', { class: 'osd-fsep' })] : null,
        so && so.kind === 'lower' && !so.locked ? [h('input', { type: 'color', title: 'Accent colour', 'data-float': 'accent', value: so.accent || '#F2453D', onchange: e => set('accent', e.target.value.toUpperCase()) }), h('span', { class: 'osd-fsep' })] : null,
        so && so.kind === 'color' && !so.locked ? [h('input', { type: 'color', title: 'Colour', 'data-float': 'bgcolor', value: so.color, onchange: e => set('color', e.target.value.toUpperCase()) }), h('span', { class: 'osd-fsep' })] : null,
        ss.length > 1 ? [ib('⇤', 'Align left edges', () => align('left')), ib('↔', 'Align centres', () => align('center')), ib('⇥', 'Align right edges', () => align('right')),
          ib('⤒', 'Align tops', () => align('top')), ib('↕', 'Align middles', () => align('middle')), ib('⤓', 'Align bottoms', () => align('bottom')), h('span', { class: 'osd-fsep' })] : null,
        ib('⬆', 'Bring forward (Ctrl+])', () => order('up')), ib('⬇', 'Send backward (Ctrl+[)', () => order('down')),
        ib(locked ? '🔒' : '🔓', locked ? 'Unlock' : 'Lock (stops it moving)', () => lock(!locked), locked, { 'data-float': 'lock' }),
        ib('⧉', 'Duplicate (Ctrl+D)', duplicate, false, { 'data-float': 'dup' }),
        ib('🗑', 'Delete (Del)', removeSel, false, { 'data-float': 'del', disabled: ss.every(s => s.locked) }),
        ib('⋯', 'More', e => { const r = e.currentTarget.getBoundingClientRect(); menu(r.left, r.bottom + 4); }));
      floatBar.style.display = 'flex';
      const fw = floatBar.offsetWidth, fh = floatBar.offsetHeight, ox = frame.offsetLeft, oy = frame.offsetTop;
      let top = oy + b.y * k - fh - 8; if (top < 0) top = Math.min(oy + (b.y + b.h) * k + 8, stage.clientHeight - fh);
      floatBar.style.top = Math.max(0, top) + 'px'; floatBar.style.left = clamp(ox + (b.x + b.w / 2) * k - fw / 2, 0, Math.max(0, stage.clientWidth - fw)) + 'px';
    }

    const typing = t => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    function onKey(e) {
      if (!root.isConnected) { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDocDown, true); return; }
      if (!canEdit || !cur || document.querySelector('dialog[open]')) return;
      const mod = e.ctrlKey || e.metaKey, key = (e.key || '').toLowerCase();
      if (e.key === 'Escape' && menuEl) { closeMenu(); return; }
      if (typing(e.target)) return;
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
      if (mod && key === 'y') { e.preventDefault(); doRedo(); return; }
      if (mod && key === 'a') { e.preventDefault(); selectAll(); return; }
      if (mod && key === 'v') { e.preventDefault(); paste(); return; }
      if (!picked.size) return;
      if (e.key === 'Escape') { setSel(null); syncSel(); drawProps(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); return; }
      if (mod && key === 'c') { e.preventDefault(); copy(); return; }
      if (mod && key === 'x') { e.preventDefault(); copy(); removeSel(); return; }
      if (mod && key === 'd') { e.preventDefault(); duplicate(); return; }
      if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft')) { e.preventDefault(); order(e.code === 'BracketRight' ? (e.shiftKey ? 'front' : 'up') : (e.shiftKey ? 'back' : 'down')); return; }
      if (e.key === 'Enter' && sel != null) { e.preventDefault(); editInline(sel); return; }
      const ar = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (ar) {
        e.preventDefault(); const st = e.shiftKey ? 10 : 1;
        chosen().forEach(j => { const s = S().sources[j]; if (!s.locked) { s.x = clamp(s.x + ar[0] * st, -s.w + 40, FW - 40); s.y = clamp(s.y + ar[1] * st, -s.h + 24, FH - 24); } });
        touch('nudge'); drawFrame(); drawProps();
      }
    }
    function onDocDown(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
    document.addEventListener('keydown', onKey); document.addEventListener('pointerdown', onDocDown, true);

    // ---------- properties ----------
    // Live NWS warning elements: which warnings, which states, and crawl speed (bar) or time on screen (banner).
    function warnProps(so, ro, set, pick, numK) {
      const W = NS.ObsWarn, bar = so.kind === 'warnbar';
      const norm = v => W.statesOf(v).join(',');
      return h('div', { id: 'osdWarn' },
        h('div', { class: 'osd-nums' }, pick('scope', 'Warnings', Object.entries(W.SCOPES).map(([k, d]) => [k, d.label]))),
        h('label', { class: 'hint', for: 'osdWarnStates' }, 'States (2-letter codes, e.g. IL, OH; empty = the whole US)'),
        h('input', { type: 'text', id: 'osdWarnStates', value: so.states || '', maxlength: 240, placeholder: 'All states', disabled: ro, style: 'width:100%',
          onchange: e => { const v = norm(e.target.value); e.target.value = v; set('states', v); } }),
        bar ? h('div', { class: 'osd-nums' }, numK('speed', 'Crawl speed (px/s)', 10, 20, 600), pick('idle', 'With no warnings', [['message', 'Say so'], ['hide', 'Hide the bar']]))
          : h('div', { class: 'osd-nums' }, numK('hold', 'Seconds on screen', 1, 5, 120)),
        h('p', { class: 'hint' }, bar
          ? 'Goes through every active warning that matches, one crawl pass each, most dangerous first: the expiry countdown and warning type on the left (official NWS colour), the counties over a crawl of the warning\'s own text and details on the right. Updated from the NWS every 30 seconds.'
          : 'Transparent until the NWS issues a new warning that matches, then slides in with the warning type, locations, threats and source, and slides away. Put it over your ticker so it takes over that spot. The frame here shows the latest active warning as a sample; OBS shows only new ones. To check it in OBS, add &test=1 to the end of its address there.'));
    }
    const ALIGNS = [['left', '⇤ Left'], ['center', '↔ Centre'], ['right', 'Right ⇥'], ['top', '⤒ Top'], ['middle', '↕ Middle'], ['bottom', 'Bottom ⤓']];
    const alignRow = many => h('div', {}, h('label', { class: 'hint' }, many ? 'Align to each other' : 'Align on the frame'), h('div', { class: 'osd-align' }, ALIGNS.map(([a, l]) => h('button', { class: 'btn sm', 'data-align': a, onclick: () => align(a) }, l))));
    function drawProps() {
      const so = SO(), ro = !canEdit;
      if (picked.size > 1 && canEdit) {
        const ids = chosen(), anyLocked = ids.some(j => S().sources[j].locked);
        put(right, h('h3', {}, ids.length + ' sources selected'),
          h('p', { class: 'hint' }, 'Drag any of them to move them together. Shift-click a source to add or remove it; Esc clears the selection.'),
          alignRow(true),
          h('div', { class: 'lms-row' }, h('button', { class: 'btn sm', 'data-distribute': 'x', disabled: ids.length < 3, onclick: () => distribute('x') }, 'Space evenly ↔'), h('button', { class: 'btn sm', 'data-distribute': 'y', disabled: ids.length < 3, onclick: () => distribute('y') }, 'Space evenly ↕')),
          h('div', { class: 'lms-row' }, h('button', { class: 'btn sm', onclick: duplicate, disabled: S().sources.length + ids.length > 24 }, 'Duplicate'), h('button', { class: 'btn sm', onclick: () => lock(!anyLocked) }, anyLocked ? 'Unlock' : 'Lock'),
            h('button', { class: 'btn sm danger', id: 'osdDelSrc', onclick: removeSel }, 'Remove')),
          layerList());
        return;
      }
      if (!so) { put(right, h('h3', {}, 'Source'), h('p', { class: 'hint' }, canEdit ? 'Click a source to edit it, or drag on an empty part of the frame to select several. Double-click text to type on the frame; right-click for more. Live graphics let clicks through (they are transparent in OBS): pick them in the list below.' : 'Click a source to see its settings.'), layerList()); return; }
      const num = (k, lbl) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'number', step: 10, value: so[k], disabled: ro || so.locked, 'data-prop': k, onchange: e => { so[k] = Math.round(+e.target.value || 0); touch(); drawFrame(); } }));
      const set = (k, v) => { so[k] = v; touch(); drawFrame(); };
      const chk = (k, lbl) => h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', checked: !!so[k], disabled: ro, 'data-prop': k, onchange: e => set(k, e.target.checked) }), ' ' + lbl);
      const pick = (k, lbl, opts) => h('label', { class: 'osd-num' }, lbl, h('select', { disabled: ro, 'data-prop': k, onchange: e => { set(k, e.target.value); if (k === 'mode') drawProps(); } }, opts.map(([v, l]) => h('option', { value: v, selected: (so[k] || '') === v }, l))));
      const colorIn = (k, lbl) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'color', value: so[k] || '#FFFFFF', disabled: ro, 'data-prop': k, onchange: e => set(k, e.target.value.toUpperCase()) }));
      const numK = (k, lbl, step, min, max) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'number', step, min, max, value: so[k], disabled: ro, 'data-prop': k, onchange: e => { so[k] = Math.max(min, Math.min(max, Math.round(+e.target.value || 0))); touch(); drawFrame(); } }));
      const bgBox = () => [h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdBgOn', checked: !!so.bg, disabled: ro, onchange: e => { so.bg = e.target.checked ? '#0C1119' : ''; touch(); drawFrame(); drawProps(); } }), ' Background box'),
        so.bg ? h('div', { class: 'osd-nums' }, colorIn('bg', 'Box colour'),
          h('label', { class: 'osd-num' }, 'Opacity', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: so.bgAlpha, disabled: ro, 'data-prop': 'bgAlpha', oninput: e => { so.bgAlpha = +e.target.value; dirty = true; drawFrame(); }, onchange: () => touch() })),
          so.kind !== 'ticker' ? numK('pad', 'Padding', 2, 0, 200) : null) : null];
      const style = () => h('div', { class: 'osd-style' },
        h('div', { class: 'osd-nums' }, pick('font', 'Font', E().FONTS), numK('size', 'Size', 2, 8, 400), colorIn('color', 'Colour'),
          pick('align', 'Align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]), pick('valign', 'Vertical', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']])),
        h('div', { class: 'osd-checks' }, chk('bold', 'Bold'), chk('italic', 'Italic'), chk('upper', 'CAPITALS'), chk('shadow', 'Shadow')), bgBox());
      const tickerStyle = () => h('div', { class: 'osd-style' },
        h('div', { class: 'osd-nums' }, pick('font', 'Font', E().FONTS), numK('size', 'Size', 2, 8, 400), colorIn('color', 'Colour')),
        h('div', { class: 'osd-checks' }, chk('bold', 'Bold'), chk('upper', 'CAPITALS')), bgBox());
      const elHint = h('p', { class: 'hint' }, 'OBS shows this through an NWTT page (Browser Source), so it looks the same on every computer. To change it later, edit it here and send the scene again.');
      put(right, h('h3', {}, isAw(so) ? 'AlertWest camera' : KINDS[so.kind].label),
        h('label', { class: 'hint', for: 'osdLabel' }, KINDS[so.kind].el ? 'Name in OBS (optional)' : 'Name in OBS'), h('input', { type: 'text', id: 'osdLabel', value: so.label, maxlength: 60, disabled: ro, style: 'width:100%', oninput: e => { so.label = e.target.value; dirty = true; }, onchange: () => { touch(); drawFrame(); } }),
        so.kind === 'camera' ? h('div', {}, h('label', { class: 'hint', for: 'osdCam' }, 'Camera slot'), h('select', { id: 'osdCam', disabled: ro, onchange: e => set('cam', +e.target.value) }, [1, 2, 3, 4, 5, 6, 7, 8].map(n => h('option', { value: n, selected: so.cam === n }, 'Camera ' + n))),
          h('p', { class: 'hint' }, 'The same slot in several scenes is the same camera. The broadcaster picks the real camera for each slot on the OBS computer.')) : null,
        so.kind === 'text' ? h('div', {}, h('label', { class: 'hint', for: 'osdText' }, 'Text (or double-click the box on the frame)'),
          h('textarea', { id: 'osdText', rows: 3, maxlength: 500, disabled: ro, style: 'width:100%;resize:vertical', oninput: e => { so.text = e.target.value; dirty = true; drawFrame(); }, onchange: () => { touch(); drawProps(); } }, so.text), style(), elHint) : null,
        so.kind === 'lower' ? h('div', {}, h('label', { class: 'hint', for: 'osdLowerTitle' }, 'Name / headline'),
          h('input', { type: 'text', id: 'osdLowerTitle', value: so.title, maxlength: 80, disabled: ro, style: 'width:100%', oninput: e => { so.title = e.target.value; dirty = true; drawFrame(); }, onchange: () => touch() }),
          h('label', { class: 'hint', for: 'osdLowerSub' }, 'Line under it'),
          h('input', { type: 'text', id: 'osdLowerSub', value: so.sub, maxlength: 120, disabled: ro, style: 'width:100%', oninput: e => { so.sub = e.target.value; dirty = true; drawFrame(); }, onchange: () => touch() }),
          h('div', { class: 'osd-nums' }, colorIn('accent', 'Accent colour')), elHint) : null,
        so.kind === 'clock' ? h('div', {}, h('div', { class: 'osd-nums' }, pick('tz', 'Time zone', TZ)),
          h('div', { class: 'osd-checks' }, chk('h24', '24-hour'), chk('secs', 'Seconds'), chk('zone', 'Zone (e.g. MST)')), style(), elHint) : null,
        so.kind === 'ticker' ? h('div', {},
          h('div', { class: 'osd-nums' }, pick('mode', 'Motion', [['crawl', 'Crawl (scrolls left)'], ['flip', 'Flip (one at a time)']]),
            so.mode === 'flip' ? numK('hold', 'Seconds each', 1, 2, 30) : numK('speed', 'Speed (px/s)', 10, 20, 600)),
          h('label', { class: 'hint', for: 'osdTicker' }, 'Headlines: one per line, up to 30'),
          h('textarea', { id: 'osdTicker', rows: 6, disabled: ro, style: 'width:100%;resize:vertical', oninput: e => { so.items = e.target.value.split('\n').slice(0, 30).map(x => x.slice(0, 200)); dirty = true; drawHead(); },
            onchange: () => { so.items = so.items.map(x => x.trim()).filter(Boolean); if (!so.items.length) so.items = ['Headline']; touch(); drawFrame(); drawProps(); } }, (so.items || []).join('\n')),
          h('div', { class: 'osd-nums' }, h('label', { class: 'osd-num' }, 'Tag (left slab)', h('input', { type: 'text', id: 'osdTickerTag', maxlength: 24, value: so.tag || '', disabled: ro, placeholder: 'none', onchange: e => set('tag', e.target.value.trim()) })), colorIn('tagColor', 'Tag colour')),
          tickerStyle(), h('p', { class: 'hint' }, 'A crawl loops without a break; a flip shows each headline for the time set, then slides to the next. To change the headlines on air, edit them here and send (update) the scene again.')) : null,
        so.kind === 'warnbar' || so.kind === 'warnalert' ? warnProps(so, ro, set, pick, numK) : null,
        so.kind === 'image' ? h('div', { class: 'osd-nums' }, pick('fit', 'Fit', [['contain', 'Fit inside'], ['cover', 'Fill (crop)']])) : null,
        isAw(so) ? (() => { const P = new URLSearchParams(so.url.split('#')[1] || ''); return h('div', { id: 'osdAw' },
          h('p', { class: 'hint' }, 'AlertWest camera ', h('b', {}, '#' + NS.AlertWest.pageId(so.url)), ': OBS shows its latest image (new every ~10 s, with the image time), and live video whenever the camera is streaming. The camera network\'s credit is always on screen.'),
          ro ? null : h('button', { class: 'btn sm', id: 'osdAwChange', onclick: () => changeAw(so) }, 'Change camera…'),
          h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdAwName', checked: P.get('name') !== '0', disabled: ro, onchange: e => awOpt(so, 'name', e.target.checked ? null : '0') }), ' Camera name and image time'),
          h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdAwFit', checked: P.get('fit') === 'contain', disabled: ro, onchange: e => awOpt(so, 'fit', e.target.checked ? 'contain' : null) }), ' Show the whole frame (no cropping)'),
          h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdAwLive', checked: P.get('live') !== '0', disabled: ro, onchange: e => awOpt(so, 'live', e.target.checked ? null : '0') }), ' Live video when the camera streams'),
          h('a', { href: so.url, target: '_blank', rel: 'noopener', class: 'hint' }, 'Open the camera page')); })() :
        so.kind === 'media' || so.kind === 'browser' || so.kind === 'image' ? h('div', {}, h('label', { class: 'hint', for: 'osdUrl' }, so.kind === 'media' ? 'Feed address (srt://, rtmp://, rtsp:// or https://)' : so.kind === 'image' ? 'Image address (https://: PNG, JPG, SVG, GIF or WebP; transparent PNG works)' : 'Page address (https://)'),
          h('input', { type: 'text', id: 'osdUrl', value: so.url, disabled: ro, style: 'width:100%', onchange: e => set('url', e.target.value.trim()) }),
          so.kind === 'media' ? h('p', { class: 'hint' }, 'For a field reporter, the SRT read address from the relay. It is stored in the layout, visible to the team.') : null) : null,
        so.kind === 'color' ? h('div', {}, h('label', { class: 'hint', for: 'osdColor' }, 'Colour'), h('input', { type: 'color', id: 'osdColor', value: so.color, disabled: ro, onchange: e => set('color', e.target.value.toUpperCase()) })) : null,
        so.kind === 'map' ? h('p', { class: 'hint' }, 'The live map OBS output of this session (what Take Live puts on air). A new 72-hour output link is made when the scenes are sent.') : null,
        so.kind === 'graphics' ? h('p', { class: 'hint' }, 'The live graphics OBS output of this session (the graphics console / Producer Deck decide what shows). Transparent where nothing is on air.') : null,
        h('div', { class: 'osd-nums' }, num('x', 'X'), num('y', 'Y'), num('w', 'Width'), num('h', 'Height')),
        h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdHidden', checked: so.hidden, disabled: ro, onchange: e => set('hidden', e.target.checked) }), ' Hidden in OBS at first (show it from the Deck)'),
        h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdLocked', checked: !!so.locked, disabled: ro, onchange: e => lock(e.target.checked) }), ' Locked (can\'t be moved or deleted by accident)'),
        ro || so.locked ? null : alignRow(false),
        ro || so.locked ? null : h('div', {}, h('label', { class: 'hint' }, 'Place'), h('div', { class: 'osd-spots' }, SPOTS.map(([l, x, y, w, hh]) => h('button', { class: 'btn sm', 'data-spot': l, onclick: () => { Object.assign(so, { x, y, w, h: hh }); touch(); drawFrame(); drawProps(); } }, l)))),
        ro ? null : h('div', { class: 'lms-row' },
          h('button', { class: 'btn sm', title: 'Bring forward (Ctrl+])', disabled: sel === S().sources.length - 1, onclick: () => order('up') }, 'Forward'),
          h('button', { class: 'btn sm', title: 'Send backward (Ctrl+[)', disabled: sel === 0, onclick: () => order('down') }, 'Backward'),
          h('button', { class: 'btn sm', title: 'Duplicate (Ctrl+D)', onclick: duplicate, disabled: S().sources.length >= 24 }, 'Duplicate'),
          h('button', { class: 'btn sm danger', id: 'osdDelSrc', disabled: !!so.locked, onclick: removeSel }, 'Remove')),
        layerList());
    }
    // Sources, top first: click to select (Shift/Ctrl adds), drag a row to change the layer order, eye = hidden at first, lock.
    function layerList() {
      let dragged = false;   // a row that was just dragged must not also count as a click
      const grab = (e, i) => {   // drag a row up or down (pointer events: mouse, pen and touch)
        if (!canEdit || e.button !== 0 || e.target.closest('.osd-ic')) return;
        const row = e.currentTarget, y0 = e.clientY; let over = null, moving = false;
        row.setPointerCapture(e.pointerId);
        const mv = ev => {
          if (!moving && Math.abs(ev.clientY - y0) < 5) return;
          moving = true; row.classList.add('lift');
          const t = document.elementFromPoint(ev.clientX, ev.clientY), r = t && t.closest('#osdProps .osd-layer');
          if (over && over !== r) over.classList.remove('drop'); over = r && r !== row ? r : null; if (over) over.classList.add('drop');
        };
        const up = () => {
          row.removeEventListener('pointermove', mv); row.removeEventListener('pointerup', up); row.removeEventListener('pointercancel', up);
          row.classList.remove('lift'); if (over) over.classList.remove('drop');
          if (!moving) return; dragged = true;
          if (over) { const to = +over.dataset.layer, a = S().sources, it = a.splice(i, 1)[0]; a.splice(to, 0, it); setSel(to); touch(); drawFrame(); drawProps(); }
        };
        row.addEventListener('pointermove', mv); row.addEventListener('pointerup', up); row.addEventListener('pointercancel', up);
      };
      return h('div', {}, h('h3', {}, 'Sources in this scene (top first)'), canEdit ? h('p', { class: 'hint', style: 'margin:-4px 0 6px' }, 'Drag a row to change what is in front.') : null,
        h('div', { class: 'osd-layers' }, S().sources.map((so, i) => ({ so, i })).reverse().map(({ so, i }) =>
        h('div', { class: 'osd-layer' + (picked.has(i) ? ' on' : ''), 'data-layer': i,
          onclick: e => { if (dragged) { dragged = false; return; } setSel(i, e.shiftKey || e.ctrlKey || e.metaKey); drawFrame(); drawProps(); },
          onpointerdown: e => grab(e, i) },
          h('span', { class: 'osd-sw', style: 'background:' + (so.kind === 'color' ? so.color : KINDS[so.kind].color) }), h('span', { class: 'osd-ln' }, name(so)),
          canEdit ? h('button', { class: 'osd-ic' + (so.hidden ? ' off' : ''), 'data-eye': i, title: so.hidden ? 'Hidden in OBS at first: click to show it' : 'Shown in OBS: click to start it hidden', onclick: e => { e.stopPropagation(); so.hidden = !so.hidden; touch(); drawFrame(); drawProps(); } }, so.hidden ? '◌' : '👁')
            : (so.hidden ? h('span', { class: 'hint' }, ' (hidden)') : null),
          canEdit ? h('button', { class: 'osd-ic' + (so.locked ? ' on' : ' off'), 'data-lock': i, title: so.locked ? 'Unlock' : 'Lock', onclick: e => { e.stopPropagation(); if (so.locked) delete so.locked; else so.locked = true; touch(); drawFrame(); drawProps(); } }, so.locked ? '🔒' : '🔓') : null))));
    }

    // ---------- template gallery ----------
    function mini(sc, w, still) {
      const k = w / FW, f = h('div', { class: 'osd-mini', style: 'width:' + w + 'px;height:' + Math.round(w * 9 / 16) + 'px' }), st = [];
      sc.sources.forEach(so => {
        const d = KINDS[so.kind], b = h('div', { class: 'osd-mini-box' + (d.el ? ' el' : ''), style: 'left:' + so.x * k + 'px;top:' + so.y * k + 'px;width:' + so.w * k + 'px;height:' + so.h * k + 'px;--c:' + (so.kind === 'color' ? so.color : d.color) + (so.kind === 'graphics' ? ';display:none' : '') });
        if (d.el) st.push(E().render(b, so, k, { still })); f.append(b);
      });
      return { f, stop: () => st.forEach(x => x()) };
    }
    async function gallery() {
      const stops = [];
      const cards = tpl().map(t => {
        const shots = t.data.scenes.slice(0, 4).map(sc => { const m = mini(sc, 150, true); stops.push(m.stop); return h('div', { class: 'osd-shot' }, m.f, h('div', { class: 'hint' }, sc.name)); });
        return h('div', { class: 'osd-tpl', 'data-template': t.id },
          h('div', { class: 'osd-tpl-head' }, h('b', {}, t.name), h('span', { class: 'hint' }, t.data.scenes.length + ' scenes'), h('span', { class: 'sp' }),
            h('button', { class: 'btn sm primary', 'data-use': t.id, onclick: e => { use = t.id; e.target.closest('dialog').dispatchEvent(new Event('cancel', { cancelable: true })); } }, 'Use this template')),
          h('p', { class: 'hint', style: 'margin:2px 0 6px' }, t.blurb), h('div', { class: 'osd-shots' }, shots),
          t.data.scenes.length > 4 ? h('p', { class: 'hint', style: 'margin:4px 0 0' }, '+ ' + t.data.scenes.slice(4).map(x => x.name).join(', ')) : null);
      });
      let use = null;
      await NS.ui.dialog('Scene templates', h('div', { style: 'width:720px;max-width:90vw;max-height:70vh;overflow:auto' },
        h('p', {}, 'Ready-made scene sets. A template opens as a copy: change names, text, cameras and positions, then ', h('b', {}, 'Save'), ' to keep it as a team layout everyone can edit.'), cards),
        [{ label: 'Close', value: null }]);
      stops.forEach(f => f());
      if (!use) return;
      if (dirty && !(await NS.ui.confirm('Discard changes', 'Open the template and lose the unsaved changes?', 'Discard', true))) return;
      open(tpl().find(t => t.id === use));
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
      await loadLayouts(); dirty = false; open(tpl()[0]); dirty = false; drawHead();
    }
    async function takeControl() {
      if (!sync) return; const r = await C().client.rpc('bc_acquire_control', { p_session: sid }); if (r.error) { toast(C().msg(r.error), 'err'); return; }
      sync.session = Object.assign(sync.session, { controller_id: r.data.controller_id }); toast('You control this session.', 'ok'); drawHead();
    }

    // ---------- send to OBS ----------
    async function sendDialog() {
      const b = obs && obs.bridge(); if (!b) return;
      const taken = new Set(obs.scenes().map(x => x.name)), dup = cur.data.scenes.filter(x => taken.has(x.name)).map(x => x.name);
      // Scenes OBS already has: update that scene in place (default) or add another copy with " (2)".
      const modes = cur.data.scenes.map(x => taken.has(x.name) ? h('select', { 'aria-label': 'What to do with "' + x.name + '" in OBS', 'data-mode': x.name, class: 'osd-mode' },
        h('option', { value: 'update', selected: true }, 'update the scene in OBS'), h('option', { value: 'add' }, 'add a new copy')) : h('span', { class: 'hint' }, 'new in OBS'));
      const boxes = cur.data.scenes.map((x, i) => h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', checked: true, 'data-send': i }), ' ' + x.name + ' ', h('span', { class: 'hint' }, '(' + x.sources.length + ' sources) '), modes[i]));
      const ok = await NS.ui.dialog('Send scenes to OBS', h('div', { style: 'width:600px;max-width:88vw' },
        h('p', {}, 'Sends these scenes to ', h('b', {}, b.label), '. The broadcaster sees them in the OBS bridge there, picks the real camera for each camera slot and confirms.'),
        h('div', { class: 'osd-sendlist' }, boxes),
        dup.length ? h('p', { class: 'hint' }, 'Already in OBS: ' + dup.join(', ') + '. "Update" gives the existing scene this layout: the NWTT sources in it are replaced, sources the broadcaster added there by hand stay. "Add a new copy" adds it again with " (2)".') : h('p', { class: 'hint' }, 'Only adds: nothing in OBS is deleted or changed.'),
        cur.data.scenes.some(x => x.sources.some(s => s.kind === 'map' || s.kind === 'graphics')) ? h('p', { class: 'hint' }, 'Live map / live graphics sources get new OBS output links valid for 72 hours (renew them under OBS URL… or the graphics console).') : null),
        [{ label: 'Cancel', value: false }, { label: 'Send to OBS', value: true, primary: true }]);
      if (!ok) return;
      const pick = boxes.map((l, i) => l.querySelector('input').checked ? i : -1).filter(i => i >= 0);
      if (!pick.length) { toast('Pick at least one scene.', 'err'); return; }
      const layout = { name: cur.name, scenes: pick.map(i => cur.data.scenes[i]) };
      const update = pick.map(i => modes[i]).filter(m => m.tagName === 'SELECT' && m.value === 'update').map(m => m.dataset.mode);
      sending = 'pending'; drawHead(); status('Sent. Waiting for the OBS computer…', '');
      try {
        const note = await obs.build(layout, st => { if (st === 'sent') status('Waiting for the broadcaster to confirm on the OBS computer…', 'warn'); }, update);
        status(note, 'ok'); toast(note, 'ok', 6000);
      } catch (e) { status(C().msg(e), 'err'); toast(C().msg(e), 'err', 9000); }
      finally { sending = null; if (!disposed) drawHead(); }
    }
    // Remove whole scenes from OBS. The scene on air can't be removed; the broadcaster confirms on the OBS computer.
    async function removeDialog() {
      const b = obs && obs.bridge(); if (!b) return;
      const prog = obs.program(), prev = obs.preview(), all = obs.scenes();
      const boxes = all.map(x => { const air = x.name === prog || x.name === prev;
        return h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', 'data-remove': x.name, disabled: air }), ' ' + x.name + ' ', h('span', { class: 'hint' }, air ? '(on air: switch away first)' : '(' + (x.items || []).length + ' sources)')); });
      const ok = await NS.ui.dialog('Remove scenes from OBS', h('div', { style: 'width:560px;max-width:88vw' },
        h('p', {}, 'Removes the ticked scenes from OBS on ', h('b', {}, b.label), ' after the broadcaster confirms there. This can\'t be undone from here.'),
        h('div', { class: 'osd-sendlist' }, boxes),
        h('p', { class: 'hint' }, 'Sources that are only used in removed scenes are deleted by OBS too. If any of them are the broadcaster\'s own (not made by NWTT), the OBS computer lists them before they confirm. Your team layouts in Graphics Studio are not affected.')),
        [{ label: 'Cancel', value: false }, { label: 'Remove from OBS', value: true, danger: true }]);
      if (!ok) return;
      const names = boxes.map(l => l.querySelector('input')).filter(i => i.checked).map(i => i.dataset.remove);
      if (!names.length) { toast('Tick at least one scene.', 'err'); return; }
      await waitFor(() => obs.remove(names, st => { if (st === 'sent') status('Waiting for the broadcaster to confirm on the OBS computer…', 'warn'); }));
    }
    function relink() { return waitFor(() => obs.relink(st => { if (st === 'sent') status('Waiting for the broadcaster to confirm on the OBS computer…', 'warn'); })); }
    async function waitFor(fn) {
      sending = 'pending'; drawHead(); status('Sent. Waiting for the OBS computer…', '');
      try { const note = await fn(); status(note, 'ok'); toast(note, 'ok', 6000); }
      catch (e) { status(C().msg(e), 'err'); toast(C().msg(e), 'err', 9000); }
      finally { sending = null; if (!disposed) drawHead(); }
    }
    const statusEl = h('div', { class: 'osd-status', id: 'osdSendStatus' });
    function status(t, cls) { statusEl.className = 'osd-status tag ' + (cls || ''); statusEl.textContent = t; }
    tools.after(statusEl);

    // ---------- boot ----------
    try { await loadLayouts(); } catch (e) { put(root, h('div', { class: 'empty', style: 'margin:24px' }, h('a', { class: 'btn sm', href: '#/live/' + sid }, '← Live Map'), ' ', C().msg(e))); return root; }
    let last = null; try { last = localStorage.getItem(lsKey); } catch (e) {}
    let s0 = sid; if (!s0) { try { s0 = localStorage.getItem(ssKey); } catch (e) {} }
    await loadSessions(); if (!sid && s0 && !sessions.some(x => x.id === s0)) s0 = null;
    await setSession(s0, !sid);
    open(layouts.find(l => l.id === last) || tpl()[0]);
    const poll = setInterval(async () => {
      if (!root.isConnected) { disposed = true; clearInterval(poll); if (obs) obs.stop(); stops.forEach(f => f()); thumbStops.forEach(f => f()); closeMenu(); document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDocDown, true); views.delete(me); return; }
      if (!sync) return; const sy = sync;
      const r = await C().client.from('broadcast_sessions').select('controller_id,status').eq('id', sy.id).maybeSingle();
      if (r.data && sy === sync && r.data.controller_id !== sy.session.controller_id) { sy.session.controller_id = r.data.controller_id; drawHead(); }
    }, 5000);
    const me = { root, cur: () => cur, scene: () => scene, sel: () => sel, picked: () => chosen(), undoCount: () => undo.length, obs: () => obs, sid: () => sid, open: l => open(l) };
    views.add(me);
    return root;
  };
})();
