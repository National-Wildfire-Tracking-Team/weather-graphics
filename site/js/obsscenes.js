/* OBS scene designer (#/live/<id>/scenes): lay out OBS scenes on a 16:9 frame (cameras, the live map, live graphics,
   SRT / media feeds, web pages, colour backgrounds), save them as team layouts (obs_layouts) and send them to the
   session's OBS computer. The OBS bridge there shows the scenes, lets the broadcaster pick the real camera for each
   camera slot and adds them only after confirmation (obsbridge.js). Layouts are validated on the server
   (bc_obs_clean_layout) on save and on send; sending needs session control (bc_obs_command 'build', producers only).
   Also at #/scenes (no session): design and save layouts, then pick the broadcast session to send to.
   Text boxes, lower thirds, clocks and images are NWTT element pages (obselement.js, /broadcast/element.html) that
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
    image: { label: 'Image / logo', color: '#3FB950', el: true, add: () => Object.assign({ kind: 'image', label: 'Logo', x: 1640, y: 40, w: 240, h: 135 }, E().DEFAULTS.image) }
  };
  const VIDEO = ['camera', 'media', 'map', 'graphics'];   // keep 16:9 when resizing
  const TZ = [['', "OBS computer's time"], ['America/Los_Angeles', 'Pacific'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Chicago', 'Central'], ['America/New_York', 'Eastern'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii'], ['UTC', 'UTC']];
  const SPOTS = [['Full screen', 0, 0, 1920, 1080], ['Left half', 0, 0, 960, 1080], ['Right half', 960, 0, 960, 1080], ['Left ⅔', 0, 0, 1280, 1080], ['Right ⅓', 1280, 0, 640, 1080],
    ['Picture-in-picture ↘', 1392, 738, 480, 270], ['Picture-in-picture ↙', 48, 738, 480, 270], ['Picture-in-picture ↗', 1392, 72, 480, 270], ['Side-by-side left', 40, 270, 900, 506], ['Side-by-side right', 980, 270, 900, 506]];
  const name = so => so.label || (so.kind === 'camera' ? 'Camera ' + so.cam : so.kind === 'text' ? (so.text || '').replace(/\s+/g, ' ').slice(0, 40) || 'Text box' : so.kind === 'lower' ? so.title || 'Lower third' : KINDS[so.kind].label);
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
      { id: 'builtin:severe', name: 'Severe weather coverage', blurb: 'Radar, warnings and storm chasers: full radar, host + radar, warning banner, chaser live, chaser + radar, host + chaser.', data: { scenes: [
        { name: 'SVR — Radar', sources: [map(), clock(CLOCK), gfx()] },
        { name: 'SVR — Host + Radar', sources: [map(), cam(1, 'Host camera', PIP_R), lower('Host name', 'Severe weather coverage', LT), clock(CLOCK), gfx()] },
        { name: 'SVR — Warning', sources: [map(), alert('TORNADO WARNING\nCounty, ST until 0:00 PM'), clock(CLOCK), gfx()] },
        { name: 'SVR — Chaser Live', sources: [cam(2, 'Storm chaser'), lower('Chaser name', 'Live near Town, ST', LT), clock(CLOCK), gfx()] },
        { name: 'SVR — Chaser + Radar', sources: [bg(), cam(2, 'Storm chaser', SIDE_L), map(SIDE_R), lower('Chaser name', 'Live near Town, ST', LT_SMALL_L), clock(CLOCK), gfx()] },
        { name: 'SVR — Host + Chaser', sources: [bg(), cam(1, 'Host camera', SIDE_L), cam(2, 'Storm chaser', SIDE_R), lower('Host name', 'NWTT', LT_SMALL_L), lower('Chaser name', 'Town, ST', LT_SMALL_R), gfx()] }] } },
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
    let layouts = [], cur = null, scene = 0, sel = null, dirty = false, sending = null, disposed = false, stops = [];
    const lsKey = 'nwtt.obsscenes.layout';
    async function loadLayouts() {
      const r = await C().client.from('obs_layouts').select('id,name,data,updated_at,updated_by').is('deleted_at', null).order('name');
      if (r.error) throw r.error; layouts = [...tpl(), ...r.data];
    }
    function open(l) {
      cur = { id: l.builtin ? null : l.id, builtin: !!l.builtin, name: l.name, from: l.builtin ? l.name : null, data: clone(l.data) };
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
      if (!cur) return; const k = scale(); stops.forEach(f => f()); stops = [];
      put(frame, ...S().sources.map((so, i) => {
        const d = KINDS[so.kind], pass = so.kind === 'graphics' && i !== sel;   // live graphics are transparent in OBS: clicks go through (select it in the list)
        const inner = d.el ? h('div', { class: 'osd-el' }) : null;   // text / lower third / clock / image: drawn exactly as OBS will show it
        if (inner) stops.push(E().render(inner, so, k));
        const box = h('div', { class: 'osd-box' + (d.el ? ' el' : '') + (i === sel ? ' sel' : '') + (so.hidden ? ' hidden' : '') + (pass ? ' pass' : ''), 'data-src': i, title: name(so),
          style: 'left:' + so.x * k + 'px;top:' + so.y * k + 'px;width:' + so.w * k + 'px;height:' + so.h * k + 'px;z-index:' + (i + 1) + ';--c:' + (so.kind === 'color' ? so.color : d.color) },
          inner, h('span', { class: 'osd-lbl' }, h('b', {}, name(so)), h('span', {}, d.label + (so.kind === 'camera' ? ' · slot ' + so.cam : '') + ' · ' + so.w + '×' + so.h)),
          canEdit ? h('span', { class: 'osd-handle', 'data-handle': i }) : null);
        if (canEdit) box.addEventListener('pointerdown', e => drag(e, i, e.target.classList.contains('osd-handle')));
        else box.addEventListener('pointerdown', () => { sel = i; drawFrame(); drawProps(); });
        return box;
      }), h('div', { class: 'osd-guide v' }), h('div', { class: 'osd-guide hz' }));
      if (!S().sources.length) frame.append(h('div', { class: 'osd-empty' }, canEdit ? 'Add a camera, the live map, live graphics, a feed, text or a lower third above.' : 'No sources in this scene.'));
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
          if (ev.shiftKey || VIDEO.includes(so.kind)) hh = Math.round(w * 9 / 16);   // keep 16:9 (hold Shift for others)
          if (Math.abs(o.x + w - FW) < 16) { w = FW - o.x; if (VIDEO.includes(so.kind)) hh = Math.round(w * 9 / 16); }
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
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); frame.classList.remove('gx', 'gy'); if (moved) touch(); if (moved && resize && KINDS[so.kind].el) drawFrame(); drawProps(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    }
    frame.addEventListener('pointerdown', e => { if (e.target === frame) { sel = null; drawFrame(); drawProps(); } });

    // ---------- properties ----------
    function drawProps() {
      const so = SO(), ro = !canEdit;
      if (!so) { put(right, h('h3', {}, 'Source'), h('p', { class: 'hint' }, 'Click a source in the frame to edit it, drag to move it, drag its corner to resize. Live graphics let clicks through (they are transparent in OBS): pick them in the list below.'), layerList()); return; }
      const num = (k, lbl) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'number', step: 10, value: so[k], disabled: ro, 'data-prop': k, onchange: e => { so[k] = Math.round(+e.target.value || 0); touch(); drawFrame(); } }));
      const set = (k, v) => { so[k] = v; touch(); drawFrame(); };
      const chk = (k, lbl) => h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', checked: !!so[k], disabled: ro, 'data-prop': k, onchange: e => set(k, e.target.checked) }), ' ' + lbl);
      const pick = (k, lbl, opts) => h('label', { class: 'osd-num' }, lbl, h('select', { disabled: ro, 'data-prop': k, onchange: e => set(k, e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: (so[k] || '') === v }, l))));
      const colorIn = (k, lbl) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'color', value: so[k] || '#FFFFFF', disabled: ro, 'data-prop': k, onchange: e => set(k, e.target.value.toUpperCase()) }));
      const numK = (k, lbl, step, min, max) => h('label', { class: 'osd-num' }, lbl, h('input', { type: 'number', step, min, max, value: so[k], disabled: ro, 'data-prop': k, onchange: e => { so[k] = Math.max(min, Math.min(max, Math.round(+e.target.value || 0))); touch(); drawFrame(); } }));
      const style = () => h('div', { class: 'osd-style' },
        h('div', { class: 'osd-nums' }, pick('font', 'Font', E().FONTS), numK('size', 'Size', 2, 8, 400), colorIn('color', 'Colour'),
          pick('align', 'Align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]), pick('valign', 'Vertical', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']])),
        h('div', { class: 'osd-checks' }, chk('bold', 'Bold'), chk('italic', 'Italic'), chk('upper', 'CAPITALS'), chk('shadow', 'Shadow')),
        h('label', { class: 'osd-check' }, h('input', { type: 'checkbox', id: 'osdBgOn', checked: !!so.bg, disabled: ro, onchange: e => { so.bg = e.target.checked ? '#0C1119' : ''; touch(); drawFrame(); drawProps(); } }), ' Background box'),
        so.bg ? h('div', { class: 'osd-nums' }, colorIn('bg', 'Box colour'),
          h('label', { class: 'osd-num' }, 'Opacity', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: so.bgAlpha, disabled: ro, 'data-prop': 'bgAlpha', oninput: e => { so.bgAlpha = +e.target.value; dirty = true; drawFrame(); }, onchange: () => touch() })),
          numK('pad', 'Padding', 2, 0, 200)) : null);
      const elHint = h('p', { class: 'hint' }, 'OBS shows this through an NWTT page (Browser Source), so it looks the same on every computer. To change it later, edit it here and send the scene again.');
      put(right, h('h3', {}, KINDS[so.kind].label),
        h('label', { class: 'hint', for: 'osdLabel' }, KINDS[so.kind].el ? 'Name in OBS (optional)' : 'Name in OBS'), h('input', { type: 'text', id: 'osdLabel', value: so.label, maxlength: 60, disabled: ro, style: 'width:100%', oninput: e => { so.label = e.target.value; dirty = true; }, onchange: () => { touch(); drawFrame(); } }),
        so.kind === 'camera' ? h('div', {}, h('label', { class: 'hint', for: 'osdCam' }, 'Camera slot'), h('select', { id: 'osdCam', disabled: ro, onchange: e => set('cam', +e.target.value) }, [1, 2, 3, 4, 5, 6, 7, 8].map(n => h('option', { value: n, selected: so.cam === n }, 'Camera ' + n))),
          h('p', { class: 'hint' }, 'The same slot in several scenes is the same camera. The broadcaster picks the real camera for each slot on the OBS computer.')) : null,
        so.kind === 'text' ? h('div', {}, h('label', { class: 'hint', for: 'osdText' }, 'Text'),
          h('textarea', { id: 'osdText', rows: 3, maxlength: 500, disabled: ro, style: 'width:100%;resize:vertical', oninput: e => { so.text = e.target.value; dirty = true; drawFrame(); }, onchange: () => { touch(); drawProps(); } }, so.text), style(), elHint) : null,
        so.kind === 'lower' ? h('div', {}, h('label', { class: 'hint', for: 'osdLowerTitle' }, 'Name / headline'),
          h('input', { type: 'text', id: 'osdLowerTitle', value: so.title, maxlength: 80, disabled: ro, style: 'width:100%', oninput: e => { so.title = e.target.value; dirty = true; drawFrame(); }, onchange: () => touch() }),
          h('label', { class: 'hint', for: 'osdLowerSub' }, 'Line under it'),
          h('input', { type: 'text', id: 'osdLowerSub', value: so.sub, maxlength: 120, disabled: ro, style: 'width:100%', oninput: e => { so.sub = e.target.value; dirty = true; drawFrame(); }, onchange: () => touch() }),
          h('div', { class: 'osd-nums' }, colorIn('accent', 'Accent colour')), elHint) : null,
        so.kind === 'clock' ? h('div', {}, h('div', { class: 'osd-nums' }, pick('tz', 'Time zone', TZ)),
          h('div', { class: 'osd-checks' }, chk('h24', '24-hour'), chk('secs', 'Seconds'), chk('zone', 'Zone (e.g. MST)')), style(), elHint) : null,
        so.kind === 'image' ? h('div', { class: 'osd-nums' }, pick('fit', 'Fit', [['contain', 'Fit inside'], ['cover', 'Fill (crop)']])) : null,
        so.kind === 'media' || so.kind === 'browser' || so.kind === 'image' ? h('div', {}, h('label', { class: 'hint', for: 'osdUrl' }, so.kind === 'media' ? 'Feed address (srt://, rtmp://, rtsp:// or https://)' : so.kind === 'image' ? 'Image address (https://: PNG, JPG, SVG, GIF or WebP; transparent PNG works)' : 'Page address (https://)'),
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

    // ---------- template gallery ----------
    function mini(sc, w) {
      const k = w / FW, f = h('div', { class: 'osd-mini', style: 'width:' + w + 'px;height:' + Math.round(w * 9 / 16) + 'px' }), st = [];
      sc.sources.forEach(so => {
        const d = KINDS[so.kind], b = h('div', { class: 'osd-mini-box' + (d.el ? ' el' : ''), style: 'left:' + so.x * k + 'px;top:' + so.y * k + 'px;width:' + so.w * k + 'px;height:' + so.h * k + 'px;--c:' + (so.kind === 'color' ? so.color : d.color) + (so.kind === 'graphics' ? ';display:none' : '') });
        if (d.el) st.push(E().render(b, so, k)); f.append(b);
      });
      return { f, stop: () => st.forEach(x => x()) };
    }
    async function gallery() {
      const stops = [];
      const cards = tpl().map(t => {
        const shots = t.data.scenes.slice(0, 4).map(sc => { const m = mini(sc, 150); stops.push(m.stop); return h('div', { class: 'osd-shot' }, m.f, h('div', { class: 'hint' }, sc.name)); });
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
      if (!root.isConnected) { disposed = true; clearInterval(poll); if (obs) obs.stop(); stops.forEach(f => f()); views.delete(me); return; }
      if (!sync) return; const sy = sync;
      const r = await C().client.from('broadcast_sessions').select('controller_id,status').eq('id', sy.id).maybeSingle();
      if (r.data && sy === sync && r.data.controller_id !== sy.session.controller_id) { sy.session.controller_id = r.data.controller_id; drawHead(); }
    }, 5000);
    const me = { root, cur: () => cur, scene: () => scene, sel: () => sel, obs: () => obs, sid: () => sid, open: l => open(l) };
    views.add(me);
    return root;
  };
})();
