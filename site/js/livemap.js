/* Live Map Studio (Phase 4) — the "Live Map" tab, #/live/<session>.
   One broadcast session's live map workspace: a large interactive PREVIEW (shared, server-side, never on air) and an
   ON AIR monitor (exactly what the OBS output shows), Take Live, automatic sync, lock, layers / radar / overlays,
   presets, warnings and incidents, annotations, OBS map outputs, the Producer Deck links, control and members.
   Two modes (header switch, per session and computer; switching never changes the preview or what is on air):
   Build = every control; Live = only what a show needs: scenes (team presets + starter scenes) with Previous / Next,
   views, quick layers, drawing, playback, the on-air monitor and TAKE LIVE. A scene always loads into the PREVIEW.
   The session list (#/live) and the graphics console (#/live/<session>/graphics) stay in live.js. */
(function () {
  const { h, toast } = NS.ui, C = NS.Cloud;
  const put = (el, ...k) => el.replaceChildren(...k.flat(9).filter(x => x != null && x !== false));   // replaceChildren would print null as text
  const LM = () => NS.LiveMap, S = () => NS.LiveMap.State, D = () => NS.LiveMap.Data;
  const local = () => /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  /* Producer Deck and OBS output URLs. On Netlify the pretty routes are rewrites (_redirects); a local static server
     has no rewrites, so the plain file with ?session= is used there. */
  LM().deckUrl = id => location.origin + (local() ? '/deck.html?session=' + encodeURIComponent(id) : '/studio/live-map/control/' + encodeURIComponent(id));
  LM().outputUrl = (id, token) => location.origin + (local() ? '/broadcast/live-map.html?session=' + encodeURIComponent(id) : '/broadcast/live-map/' + encodeURIComponent(id)) + '#t=' + token;
  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast((what || 'Copied') + ' to the clipboard.', 'ok'); } catch (e) { await NS.ui.dialog(what || 'Copy', h('input', { type: 'text', value: text, readonly: true, class: 'lms-url', onfocus: e2 => e2.target.select() })); } };
  const who = id => id ? NS.CloudProjects.who(id) : 'nobody';
  const fmtT = t => t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—';
  const ago = t => LM().ago(typeof t === 'string' ? Date.parse(t) : t) + ' ago';
  const opt = (v, l, sel) => h('option', { value: v, selected: v === sel }, l);
  const ICONS = { select: 'M5 3l14 8-6 2-3 6z', freehand: 'M4 20l4-1L20 7l-3-3L5 16zM14 7l3 3', arrow: 'M5 19L19 5M10 5h9v9', circle: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', line: 'M5 19L19 5', area: 'M12 3l9 7-4 10H7L3 10z', label: 'M5 6V4h14v2M12 4v16M9 20h6',
    measure: 'M3 15L15 3l6 6L9 21zM7 11l2 2M10 8l3 3M13 5l2 2', marker: 'M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11zM12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3', full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', play: 'M7 4l12 8-12 8z', pause: 'M8 5v14M16 5v14', latest: 'M6 5l8 7-8 7zM18 5v14', panel: 'M4 5h16v14H4zM10 5v14' };
  const ico = k => { const e = h('span', { class: 'lms-ico', 'aria-hidden': 'true' }); e.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + ICONS[k] + '"/></svg>'; return e; };

  /* Live mode: one-tap layer groups, and starter scenes. A starter scene keeps the current view and changes what is drawn on it. */
  const QUICK = [['Radar', ['radar']], ['Warnings', ['warnTor', 'warnSvr', 'warnFfw']], ['Watches', ['watches']], ['SPC outlook', ['spc']], ['Lightning', ['lightning']], ['Storm reports', ['lsr']], ['Storm tracks', ['stormTracks']], ['Satellite', ['satellite']], ['Wildfires', ['fires', 'perimeters']], ['Counties', ['counties']], ['Roads', ['roads']]];
  const VIEWS = ['conus', 'plains', 'midwest', 'southeast', 'northeast', 'gulf', 'california', 'pnw'];
  const WARN = ['warnTor', 'warnSvr', 'warnFfw'];
  const only = (s, keys) => { S().LAYERS.forEach(l => { if (l.group !== 'Map') s.layers[l.key].on = keys.includes(l.key); }); return s; };
  const radar = (s, source, product) => { s.radar.source = source; s.radar.product = product; s.radar.frameTime = null; return s; };
  const STARTERS = [
    ['radar', 'Radar and warnings', s => radar(only(s, ['radar', ...WARN]), 'mosaic', 'reflectivity')],
    ['warnings', 'Warnings and watches', s => only(s, [...WARN, 'watches'])],
    ['velocity', 'Velocity (nearest radar)', (s, near) => { radar(only(s, ['radar', ...WARN]), 'site', 'velocity'); s.radar.autoSite = true; s.radar.site = near(s) || s.radar.site; return s; }],
    ['satellite', 'Satellite', s => { only(s, ['satellite']); s.satellite.product = 'geocolor'; return s; }],
    ['reports', 'Storm reports', s => only(s, ['lsr'])],
    ['future', 'Future radar (model)', s => radar(only(s, ['radar']), 'future', 'reflectivity')],
    ['spc', 'SPC outlook, Day 1', s => { only(s, ['spc']); s.spc = { day: 1, type: 'cat' }; return s; }],
    ['fires', 'Wildfires', s => only(s, ['fires', 'perimeters', 'hotspots'])]
  ];
  const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } } };
  const ROLE_OK = () => C.can('admin', 'producer', 'operator');

  LM().studioView = async function (id) {
    document.getElementById('main').className = 'view lmview';
    const root = h('div', { class: 'lms', id: 'liveMapStudio', style: 'display:flex;flex-direction:column;height:100%' });
    if (!C.signedIn()) { root.append(h('div', { class: 'empty', style: 'margin:24px' }, C.status === 'off' ? 'The Live Map needs the shared cloud (config.json → supabase).' : 'Sign in to open this Live Map session.', ' ', C.status === 'signedout' ? h('button', { class: 'btn primary', onclick: () => C.signInDialog() }, 'Sign in') : null)); return root; }
    if (!NS.config.token) { root.append(h('div', { class: 'empty', style: 'margin:24px' }, 'No Mapbox token is configured (config.json → token).')); return root; }
    if (!NS.CloudProjects.members.size) await NS.CloudProjects.loadMembers().catch(() => {});
    const sync = new (LM().SessionSync)(id, { kind: 'studio', label: 'Live Map Studio' });
    try { await sync.load(); } catch (e) { root.append(h('div', { class: 'empty', style: 'margin:24px' }, h('a', { class: 'btn sm', href: '#/live' }, '← Sessions'), ' ', C.msg(e))); return root; }

    // ---------- skeleton ----------
    const head = h('div', { class: 'lms-head' }), left = h('div', { class: 'lms-panel left', id: 'lmsLeft' }), right = h('div', { class: 'lms-panel right', id: 'lmsRight' });
    const tools = h('div', { class: 'lms-tools' }), stage = h('div', { class: 'lms-stage' }), frame = h('div', { class: 'lms-frame pv', id: 'lmsPreview' }, h('div', { class: 'lms-badge' }, 'PREVIEW — NOT ON AIR'));
    stage.append(frame);
    const quick = h('div', { class: 'lms-quick', id: 'lmsQuick' }), transport = h('div', { class: 'lms-transport', id: 'lmsTransport', role: 'group', 'aria-label': 'Radar playback' });
    const sceneBox = h('div', { class: 'lms-scenes' }), rail = h('div', { class: 'lms-panel rail', id: 'lmsScenes' }, sceneBox);
    const body = h('div', { class: 'lms-body' }, left, rail, h('div', { class: 'lms-center' }, tools, quick, stage, transport), right);
    const modeKey = 'lm.studio.mode.' + id;
    let mode = store.get(modeKey, sync.liveVersion > 0 && !sync.ended() ? 'live' : 'build');
    root.append(head, body);
    const ro = !sync.canPrepare();   // viewers, broadcasters, editors and unassigned producers watch only
    let disposed = false;

    // ---------- renderers ----------
    const pv = new (LM().Renderer)(frame, { interactive: true, mode: 'preview', now: () => sync.now(), follow: true,
      onCamera: cam => { if (ro || drawing()) return; edit(s => { s.camera = cam; s.transition = { type: 'cut', durationMs: 0 }; if (s.radar.source === 'site' && s.radar.autoSite) { const n = nearest(s); if (n) s.radar.site = n; } return s; }, { camera: true }); },
      onPick: (f, ll) => pick(f, ll) });
    const liveBox = h('div', { class: 'lms-mini', id: 'lmsOnAir' }, h('div', { class: 'lms-badge', style: 'position:absolute;left:6px;top:6px;z-index:5;background:#C8322B;color:#fff;font:700 12px/18px var(--font-display);letter-spacing:.1em;padding:0 8px;border-radius:3px' }, 'ON AIR'));
    const live = new (LM().Renderer)(liveBox, { interactive: false, mode: 'monitor', now: () => sync.now() });
    pv.ready.catch(e => { stage.prepend(h('div', { class: 'tag err' }, 'Map: ' + e.message)); });
    const draw = new (LM().Draw)(pv, f => edit(s => { s.annotations.features.push(f); return s; }, { ann: true }));
    draw.askText = label => NS.ui.prompt(label, '');
    const drawing = () => draw.tool && draw.tool !== 'select';
    const nearest = s => { const st = D().feeds.stations.data || []; const n = NS.Nexrad.nearestStation(st, s.camera.center[0], s.camera.center[1], ['reflectivity', 'velocity'].includes(s.radar.product)); return n && n.id; };

    // ---------- editing the preview ----------
    const undo = [], redo = [];
    const cur = () => sync.preview || sync.live || S().defaultState();
    function edit(fn, o) {
      if (ro) { toast('You can watch this session but not change its map.', 'err'); return; }
      o = o || {}; const before = cur(), s = fn(S().clone(before)); if (!s) return;
      if (o.ann) { undo.push(before.annotations); if (undo.length > 100) undo.shift(); redo.length = 0; }
      try { sync.setPreview(s); } catch (e) { toast(e.message, 'err'); }
    }
    const hooks = { target: () => 'preview', renderer: () => pv, search: () => searchDialog(), pickSite: () => stationDialog(), confirm: t => NS.ui.confirm('Confirm', t, 'OK') };
    const act = async (spec, el) => { if (el) el.disabled = true; try { await LM().run(spec, sync, hooks); } catch (e) { toast(C.msg(e), 'err', 7000); } finally { if (el) el.disabled = false; } };

    // ---------- header ----------
    function drawHead() {
      const s = sync.session, conn = sync.connection(), hb = sync.hbData || {}, people = hb.presence || [], outs = hb.map_outputs || [];
      const healthy = outs.filter(o => o.last_seen_at && Date.now() - Date.parse(o.last_seen_at) < 30000).length;
      const isLive = sync.liveVersion > 0 && !sync.ended();
      const modeBtn = (m, l, t) => h('button', { class: mode === m ? 'on' : '', 'data-mode': m, 'aria-pressed': String(mode === m), title: t + ' Switching changes nothing on air.', onclick: () => setMode(m) }, l);
      const more = h('details', { class: 'lms-more', id: 'lmsMore', open: moreOpen }, h('summary', { class: 'btn sm' }, 'More'),
        h('div', { class: 'lms-menu' },
          h('div', { class: 'lms-facts' }, h('span', {}, 'Session: ' + s.status), h('span', { id: 'lmsPeople', title: people.map(p => who(p.user_id) + ' (' + p.kind + ')').join(', ') }, people.length + ' connected'), h('span', { id: 'lmsSync' }, 'synced ' + (sync.lastSync ? fmtT(sync.lastSync) : '—'))),
          C.can('admin', 'producer') && !sync.ended() ? h('button', { class: 'btn sm', onclick: async () => { const t = await NS.ui.prompt('Session name', s.title); if (t) try { await sync.rpc('bc_rename_session', { p_title: t, p_expected_version: sync.session.version }); } catch (e) { toast(C.msg(e), 'err'); } } }, 'Rename session') : null,
          h('button', { class: 'btn sm', id: 'lmsCopyDeck', onclick: () => copy(LM().deckUrl(id), 'Producer Deck URL') }, 'Copy Deck URL'),
          NS.ProducerLinks && !sync.ended() ? NS.ProducerLinks.button(s, { id: 'lmsProducerLink' }) : null,
          NS.Live && NS.Live.canEnd(s, sync.members) ? h('button', { class: 'btn sm danger', id: 'lmsEnd', title: 'The broadcast is over: stop every OBS output for this session', onclick: async () => { if (await NS.Live.endSession(s)) await sync.load().catch(e => toast(C.msg(e), 'err')); } }, 'End session') : null));
      more.addEventListener('toggle', () => { if (more.isConnected) moreOpen = more.open; });
      put(head, h('a', { class: 'btn sm', href: '#/live', 'aria-label': 'Back to sessions', title: 'Back to sessions' }, ico('prev')), h('h1', { id: 'lmsTitle', title: s.title }, s.title),
        h('div', { class: 'lms-mode', id: 'lmsMode', role: 'group', 'aria-label': 'Mode' }, modeBtn('build', 'Build', 'Every layer, source and setting.'), modeBtn('live', 'Live', 'Only what you need during the show.')),
        sync.ended() ? h('span', { class: 'tag' }, 'ENDED') : null,
        isLive ? h('span', { class: 'tag lms-onair', id: 'lmsOnAirTag', title: 'A live map has been taken live in this session (version ' + sync.liveVersion + '). This is the map OBS outputs show — not proof that a stream is public.' }, 'ON AIR') : h('span', { class: 'tag', id: 'lmsOnAirTag' }, 'nothing taken live yet'),
        h('span', { class: 'lms-dot ' + conn.cls, id: 'lmsConn', title: conn.text }, conn.cls === 'ok' ? h('span', { class: 'sr' }, conn.text) : conn.text),
        sync.locked ? h('span', { class: 'tag err', id: 'lmsLocked' }, 'LIVE MAP LOCKED') : null,
        sync.liveControl ? h('span', { class: 'tag warn', id: 'lmsAuto' }, 'AUTO SYNC: preview edits go straight to air') : null,
        h('span', { class: 'sp' }),
        h('span', { class: 'lms-stat ' + (outs.length ? healthy === outs.length ? 'ok' : 'warn' : ''), id: 'lmsOutputs', title: 'OBS map outputs that reported in the last 30 s. A connected output is not the same as a public stream.' }, 'OBS ' + healthy + '/' + outs.length + ' connected'),
        h('span', { class: 'lms-stat' + (sync.isController() ? ' ok' : ''), id: 'lmsController', title: hb.controller_online === false && s.controller_id ? 'The controller has not been seen for over a minute' : '' }, 'Control: ' + who(s.controller_id) + (sync.isController() ? ' (you)' : '') + (s.controller_id && hb.controller_online === false ? ' · disconnected' : '')),
        ROLE_OK() && !sync.ended() ? (sync.isController() ? h('button', { class: 'btn sm', id: 'lmsRelease', onclick: () => ctl(() => sync.release(), 'Control released.') }, 'Release control') : h('button', { class: 'btn sm primary', id: 'lmsAcquire', onclick: () => ctl(() => sync.acquire(), 'You control the map.') }, 'Take control')) : null,
        NS.Talkback && !sync.ended() ? NS.Talkback.button(id, { id: 'lmsTalk' }) : null,
        h('a', { class: 'btn sm', href: '#/live/' + id + '/graphics', id: 'lmsGraphics' }, 'Graphics & OBS'),
        h('button', { class: 'btn sm', id: 'lmsOpenDeck', title: 'Open the Producer Deck in its own window', onclick: () => window.open(LM().deckUrl(id), 'nwtt-deck-' + id, 'width=1280,height=860') }, 'Deck'),
        more,
        h('button', { class: 'btn sm', id: 'lmsPanels', title: 'Show / hide side panels', 'aria-label': 'Show or hide side panels', onclick: () => body.classList.toggle('nopanels') }, ico('panel')));
    }
    let moreOpen = false;
    const closeMore = e => { if (moreOpen && !(e.target.closest && e.target.closest('#lmsMore'))) { moreOpen = false; const m = document.getElementById('lmsMore'); if (m) m.open = false; } };
    document.addEventListener('pointerdown', closeMore);
    /* Build / Live. The on-air monitor and TAKE LIVE are one element that moves between the two layouts. */
    function setMode(m, silent) {
      mode = m === 'live' ? 'live' : 'build'; if (!silent) store.set(modeKey, mode);
      root.dataset.mode = mode; (mode === 'live' ? rail : right).insertBefore(airBox, mode === 'live' ? null : rightRest);
      if (mode === 'live' && ['area', 'marker'].includes(draw.tool)) draw.setTool(null);
      drawHead(); drawTools(); drawQuick(); drawScenes();
    }
    const ctl = async (fn, ok) => { try { await fn(); toast(ok, 'ok'); } catch (e) { toast(C.msg(e), 'err', 8000); } };

    // ---------- tools (search, draw) ----------
    const results = h('div', { class: 'lms-list', style: 'position:absolute;z-index:30;top:44px;left:8px;width:360px;max-height:300px;background:var(--surface-panel)', hidden: true });
    const sq = h('input', { type: 'search', id: 'lmsSearch', placeholder: 'Search city or lat, lon', 'aria-label': 'Search location', title: 'City, address or lat, lon. Press Enter to search.', onkeydown: async e => { if (e.key !== 'Enter') return; await doSearch(sq.value); } });
    async function doSearch(q) {
      if (!q.trim()) return; results.hidden = false; put(results, h('div', { class: 'hint', style: 'padding:6px' }, 'Searching…'));
      try { const r = await D().search(q); put(results, ...(r.length ? r.map(x => h('button', { onclick: () => { results.hidden = true; goTo(x); } }, x.name, h('small', {}, x.type || ''))) : [h('div', { class: 'hint', style: 'padding:6px' }, 'Nothing found.')])); }
      catch (e) { put(results, h('div', { class: 'tag err' }, e.message)); }
    }
    const goTo = x => edit(s => { s.camera = x.bbox ? S().fitCamera(x.bbox, { padding: 120 }) : { center: x.center, zoom: 9, bearing: 0, pitch: 0 }; s.camera.zoom = Math.min(s.camera.zoom, 12); s.region = String(x.name).split(',')[0]; s.transition = { type: 'fly', durationMs: 2500 }; if (s.radar.source === 'site' && s.radar.autoSite) s.radar.site = nearest(s) || s.radar.site; return s; });
    async function searchDialog() {
      const inp = h('input', { type: 'search', style: 'width:340px', placeholder: 'City, address or lat, lon' }), list = h('div', { class: 'lms-list', style: 'margin-top:6px;max-height:280px' });
      return new Promise(res => {
        const go = async () => { try { const r = await D().search(inp.value); put(list, ...r.map(x => h('button', { onclick: () => { res(x); inp.closest('dialog').querySelector('.btn').click(); } }, x.name))); } catch (e) { put(list, h('div', { class: 'tag err' }, e.message)); } };
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
        NS.ui.dialog('Search location', h('div', {}, inp, list), [{ label: 'Close', value: null }]).then(() => res(null));
      });
    }
    async function stationDialog() {
      let st; try { st = await D().feeds.stations.refresh().then(() => D().feeds.stations.data) || await NS.Nexrad.loadStations(); } catch (e) { toast(e.message, 'err'); return null; }
      const sel = h('select', { size: 12, style: 'width:360px' }, st.map(x => h('option', { value: x.id, disabled: false }, x.id + ' — ' + x.name + (x.type === 'tdwr' ? ' (TDWR)' : '') + (x.down ? ' · DOWN' : ''))));
      return NS.ui.dialog('Select radar station', h('div', {}, h('p', { class: 'hint' }, 'NEXRAD WSR-88D and TDWR stations from api.weather.gov. Stations marked DOWN are not reporting.'), sel), [{ label: 'Cancel', value: null }, { label: 'Select', primary: true, onclick: () => sel.value || null }]);
    }
    const TOOLS = [['select', 'Select'], ['freehand', 'Pen'], ['arrow', 'Arrow'], ['circle', 'Circle'], ['line', 'Line'], ['area', 'Polygon'], ['label', 'Text'], ['measure', 'Distance'], ['marker', 'Marker']];
    function drawTools() {
      const s = cur();
      put(tools, sq, results,
        ...TOOLS.filter(([t]) => mode !== 'live' || !['area', 'marker'].includes(t)).map(([t, l]) => h('button', { class: 'btn sm' + ((draw.tool || 'select') === t ? ' on' : ''), 'data-tool': t, disabled: ro && t !== 'select', title: t === 'line' || t === 'area' || t === 'measure' ? 'Click points, double-click to finish' : t === 'freehand' || t === 'circle' || t === 'arrow' ? 'Drag on the map' : 'Click on the map', onclick: () => { draw.setTool(t === 'select' ? null : t); drawTools(); } }, ico(t), l)),
        // colour and thickness only matter while a drawing tool is picked
        drawing() && S().COLORS.map(c => h('button', { class: 'lms-swatch' + (draw.style.color === c ? ' on' : ''), style: 'background:' + c, title: c, 'aria-label': 'Color ' + c, onclick: () => { draw.style.color = c; drawTools(); } })),
        drawing() && h('select', { 'aria-label': 'Line thickness', onchange: e => { draw.style.width = +e.target.value; } }, [2, 3, 4, 6, 8, 12].map(w => opt(w, w + ' px', draw.style.width))),
        h('button', { class: 'btn sm', id: 'lmsUndo', title: 'Undo', 'aria-label': 'Undo', disabled: ro || !undo.length, onclick: () => { const fc = undo.pop(); redo.push(cur().annotations); edit(s2 => { s2.annotations = fc; return s2; }); drawTools(); } }, ico('undo')),
        h('button', { class: 'btn sm', id: 'lmsRedo', title: 'Redo', 'aria-label': 'Redo', disabled: ro || !redo.length, onclick: () => { const fc = redo.pop(); undo.push(cur().annotations); edit(s2 => { s2.annotations = fc; return s2; }); drawTools(); } }, ico('redo')),
        h('button', { class: 'btn sm danger', id: 'lmsClearAnn', disabled: ro || !s.annotations.features.length, onclick: async () => { if (await NS.ui.confirm('Clear annotations', 'Remove all ' + s.annotations.features.length + ' annotations from the preview?', 'Clear', true)) edit(s2 => { s2.annotations = { type: 'FeatureCollection', features: [] }; return s2; }, { ann: true }); } }, s.annotations.features.length ? 'Clear (' + s.annotations.features.length + ')' : 'Clear'),
        h('span', { class: 'sp', style: 'flex:1' }),
        h('button', { class: 'btn sm', title: 'Fullscreen map', 'aria-label': 'Fullscreen map', onclick: () => frame.requestFullscreen && frame.requestFullscreen().catch(() => {}) }, ico('full')));
    }
    /* Click on the map: in Select mode, an annotation is offered for removal; a warning or fire becomes the selection. */
    async function pick(f, ll) {
      if (drawing() || !f) return;
      if (/^lm-ann/.test(f.layer) && !ro) { if (await NS.ui.confirm('Remove annotation', 'Remove this ' + (f.props.kind || 'annotation') + ' from the preview?', 'Remove', true)) edit(s => { s.annotations.features = s.annotations.features.filter(x => x.properties.id !== f.props.id); return s; }, { ann: true }); return; }
      if (f.layer === 'lm-alerts-fill') { const a = D().activeAlerts(sync.now()).find(x => x.id === f.props.id); if (a) selectAlert(a, false); }
      if (f.layer === 'lm-fires') selectFire(f.props, f.geometry.coordinates, false);
      if (/^lm-(lsr|meso|md-line|trk-pt|riv|hot)$/.test(f.layer)) pv.showReport(f.props, f.geometry.type === 'Point' ? f.geometry.coordinates : [ll.lng, ll.lat]);
      if (f.layer === 'lm-sites') selectSite(f.props);
      if (f.layer === 'lm-awc') showCam(f.props, f.geometry.coordinates);
    }
    /* Clicked AlertWest camera → its latest image; put it on the preview as the on-air camera inset. */
    function showCam(p, ll) {
      const AW = NS.AlertWest, acts = [];
      if (!ro) acts.push({ label: 'Show as inset (preview)', id: 'lmsCamShow', primary: true, run: () => { pv.closePopup(); setCam(p); } });
      acts.push({ label: 'Copy OBS link', run: async () => { try { await navigator.clipboard.writeText(AW.pageUrl(p.awcam)); toast('Camera page link copied: add it to OBS as a Browser Source (1920×1080).', 'ok'); } catch (e) { toast(AW.pageUrl(p.awcam), '', 12000); } } });
      pv.showCam(p, ll, acts);
    }
    function setCam(c) {
      edit(s => { const old = s.cam || {}; s.cam = { id: String(c.awcam || c.id), label: c.name || c.label, credit: c.credit || NS.AlertWest.credit(c.pr), pos: old.pos || 'br', size: old.size || 'md' }; return s; });
      toast('Camera inset: ' + (c.name || c.label) + ' (preview). Take Live to put it on air.', 'ok');
    }
    /* Clicked radar site → single-site radar from that station (a TDWR has no CC / ZDR: falls back to reflectivity). */
    function selectSite(p) {
      if (ro) return;
      // Clicking the station already shown turns its radar off (WeatherWise-style toggle); clicking it again turns it back on.
      const cur = sync.preview && sync.preview.radar;
      if (cur && sync.preview.layers.radar.on && cur.source === 'site' && cur.site === p.id && !cur.autoSite) { edit(s => { s.layers.radar.on = false; return s; }); toast('Radar off: ' + p.id + ' (preview)', 'ok'); return; }
      if (+p.down && !confirm(p.id + ' is reported down by the NWS and may have no recent scans. Select it anyway?')) return;
      edit(s => { s.layers.radar.on = true; s.radar.source = 'site'; s.radar.site = p.id; s.radar.autoSite = false; s.radar.frameTime = null;
        if (p.type === 'tdwr' && !['reflectivity', 'velocity'].includes(s.radar.product)) s.radar.product = 'reflectivity'; return s; });
      toast('Radar: ' + p.id + ' ' + p.name + ' (preview)', 'ok');
    }
    async function selectAlert(a, frameIt) {
      const b = await D().alertBounds(a);
      edit(s => { s.selected.warning = { id: a.id, label: a.headline || a.event, event: a.event, expires: a.ends || a.expires, bounds: b, center: null }; s.selected.incident = null; if (frameIt && b) { s.camera = S().fitCamera(b, { padding: 160, top: 220 }); s.camera.zoom = Math.min(s.camera.zoom, 10); s.region = a.areaDesc ? a.areaDesc.split(';')[0] : s.region; s.transition = { type: 'fly', durationMs: 2500 }; } return s; });
    }
    function selectFire(p, c, frameIt) {
      edit(s => { s.selected.incident = { id: p.id, label: p.name, center: c, bounds: null, acres: p.acres, contained: p.contained, source: 'NIFC WFIGS' }; s.selected.warning = null; if (frameIt) { s.camera = { center: c, zoom: (+p.acres || 0) > 20000 ? 8.5 : 9.5, bearing: 0, pitch: 0 }; s.region = p.name; s.transition = { type: 'fly', durationMs: 2500 }; } return s; });
    }

    // ---------- left panel: basemap, layers, radar, satellite, overlays ----------
    function drawLeft() {
      const s = cur(), dis = ro;
      const lyr = l => { const x = s.layers[l.key], un = l.key === 'lightning' && !NS.config.lightningUrl ? 'Not configured (config.json → lightningUrl)' : null;
        return h('div', { class: 'lms-row' }, h('label', { title: un || l.label }, h('input', { type: 'checkbox', checked: x.on, disabled: dis || !!un, 'data-layer': l.key, onchange: e => edit(s2 => { s2.layers[l.key].on = e.target.checked; return s2; }) }), ' ', l.label, un ? h('small', { class: 'hint' }, ' — not configured') : null),
          l.opacity ? h('input', { type: 'range', min: 5, max: 100, value: Math.round(x.opacity * 100), disabled: dis, 'aria-label': l.label + ' opacity', onchange: e => edit(s2 => { s2.layers[l.key].opacity = e.target.value / 100; return s2; }) }) : null); };
      const groups = [...new Set(S().LAYERS.map(l => l.group))];
      const r = s.radar, prods = r.source === 'mosaic' ? S().MOSAIC_PRODUCTS : r.source === 'future' ? S().FUTURE_PRODUCTS : S().SITE_PRODUCTS, st = D().feeds.stations.data || [];
      put(left, 
        h('h3', {}, 'Basemap'), h('select', { id: 'lmsStyle', disabled: dis, style: 'width:100%', onchange: e => edit(s2 => { s2.style = e.target.value; return s2; }) }, S().STYLES.filter(([k]) => k !== 'broadcast' || NS.config.style).map(([k, l]) => opt(k, l, s.style))),
        h('h3', {}, 'Radar source'),
        h('div', { class: 'lms-row' }, h('label', {}, h('input', { type: 'radio', name: 'lmsSrc', checked: r.source === 'mosaic', disabled: dis, id: 'lmsSrcMosaic', onchange: () => edit(s2 => { s2.radar.source = 'mosaic'; s2.radar.product = 'reflectivity'; s2.layers.radar.on = true; s2.radar.frameTime = null; return s2; }) }), ' Mosaic: all radars in view (NEXRAD Level 3)')),
        h('div', { class: 'lms-row' }, h('label', {}, h('input', { type: 'radio', name: 'lmsSrc', checked: r.source === 'site', disabled: dis, id: 'lmsSrcSite', onchange: () => edit(s2 => { s2.radar.source = 'site'; s2.radar.product = 'reflectivity'; s2.layers.radar.on = true; s2.radar.frameTime = null; if (!s2.radar.site) { s2.radar.autoSite = true; s2.radar.site = nearest(s2); } s2.layers.radarSites.on = true; return s2; }) }), ' Single NEXRAD station')),
        h('div', { class: 'lms-row' }, h('label', { title: 'HRRR or RRFS simulated reflectivity, hourly from now: a model forecast, labelled on air as not observed radar' }, h('input', { type: 'radio', name: 'lmsSrc', checked: r.source === 'future', disabled: dis, id: 'lmsSrcFuture', onchange: () => edit(s2 => { s2.radar.source = 'future'; s2.radar.product = 'reflectivity'; s2.layers.radar.on = true; s2.radar.frameTime = null; return s2; }) }), ' Future radar (HRRR / RRFS model)')),
        r.source === 'future'
          ? h('div', { class: 'lms-row', title: 'HRRR: hourly runs to 18 h (48 h at 00/06/12/18Z). RRFS: NOAA\'s newer model, runs every 3 h to 84 h (18 h at 03/09/15/21Z). Both: Sentinel\'s AWS model frames, newest complete run.' },
            h('select', { id: 'lmsFutureModel', 'aria-label': 'Future radar model', disabled: dis, style: 'flex:1', onchange: e => edit(s2 => { s2.radar.model = e.target.value; s2.radar.frameTime = null; return s2; }) }, S().FUTURE_MODELS.map(([k, l]) => opt(k, l + ' simulated reflectivity', r.model))))
          : h('div', { class: 'lms-row' }, h('select', { id: 'lmsProduct', disabled: dis, style: 'flex:1', onchange: e => edit(s2 => { s2.radar.product = e.target.value; s2.radar.frameTime = null; return s2; }) }, prods.map(p => opt(p[0], p[1], r.product)))),
        r.source === 'site' ? h('div', { class: 'lms-row wrap' }, h('select', { id: 'lmsSite', disabled: dis || r.autoSite, style: 'flex:1 1 100%;min-width:0', title: 'Or turn on Radar sites and click a station on the map', onchange: e => edit(s2 => { s2.radar.site = e.target.value; s2.radar.autoSite = false; s2.radar.frameTime = null; return s2; }) },
          opt('', st.length ? '— station —' : 'Loading stations…', r.site || ''), st.map(x => opt(x.id, x.id + ' ' + x.name + (x.type === 'tdwr' ? ' (TDWR)' : '') + (x.down ? ' · DOWN' : ''), r.site))),
          S().TILT_PRODUCTS.includes(r.product) ? h('select', { id: 'lmsTilt', 'aria-label': 'Tilt', title: 'Elevation angle (Level 3 N0-N3)', disabled: dis, onchange: e => edit(s2 => { s2.radar.tilt = +e.target.value; s2.radar.frameTime = null; return s2; }) }, S().TILTS.map(([v, l]) => opt(v, l, r.tilt))) : null,
          h('label', { class: 'fixed', title: 'Pick the nearest operating station to the map centre' }, h('input', { type: 'checkbox', checked: r.autoSite, disabled: dis, id: 'lmsAutoSite', onchange: e => edit(s2 => { s2.radar.autoSite = e.target.checked; if (e.target.checked) s2.radar.site = nearest(s2) || s2.radar.site; return s2; }) }), ' Auto')) : null,
        h('div', { class: 'lms-row', title: 'Reflectivity gate filter: radar returns outside this range are not drawn (reflectivity at any tilt, the mosaic and future radar). Shown in the on-air legend while active.' },
          h('label', {}, 'Gate filter'),
          h('input', { type: 'number', id: 'lmsGateMin', min: -30, max: 90, step: 5, value: r.gate.min, disabled: dis, style: 'width:64px', 'aria-label': 'Minimum dBZ', onchange: e => edit(s2 => { const v = Math.max(-30, Math.min(90, Math.round(+e.target.value || -30))); s2.radar.gate = { min: Math.min(v, s2.radar.gate.max), max: s2.radar.gate.max }; return s2; }) }),
          h('span', {}, '–'),
          h('input', { type: 'number', id: 'lmsGateMax', min: -30, max: 90, step: 5, value: r.gate.max, disabled: dis, style: 'width:64px', 'aria-label': 'Maximum dBZ', onchange: e => edit(s2 => { const v = Math.max(-30, Math.min(90, Math.round(+e.target.value || 90))); s2.radar.gate = { min: Math.min(s2.radar.gate.min, v), max: v }; return s2; }) }),
          h('span', {}, 'dBZ'),
          S().gateActive(r) ? h('button', { class: 'btn sm', disabled: dis, onclick: () => edit(s2 => { s2.radar.gate = { min: -30, max: 90 }; return s2; }) }, 'Reset') : null),
        h('h3', {}, 'SPC outlook'),
        h('div', { class: 'lms-row' }, h('select', { id: 'lmsSpcDay', 'aria-label': 'SPC day', disabled: dis, onchange: e => edit(s2 => { s2.spc = { day: +e.target.value, type: +e.target.value > 2 ? 'cat' : s2.spc.type }; s2.layers.spc.on = true; return s2; }) }, S().SPC_DAYS.map(d => opt(d, 'Day ' + d, s.spc.day))),
          h('select', { id: 'lmsSpcType', 'aria-label': 'SPC outlook type', disabled: dis || s.spc.day > 2, style: 'flex:1', onchange: e => edit(s2 => { s2.spc = { day: s2.spc.day, type: e.target.value }; s2.layers.spc.on = true; return s2; }) }, S().SPC_TYPES.map(([v, l]) => opt(v, l + (v === 'cat' ? '' : ' probability'), s.spc.type)))),
        h('h3', {}, 'NHC wind probability'),
        h('div', { class: 'lms-row' }, h('select', { id: 'lmsWindProb', 'aria-label': 'NHC wind speed probability threshold', disabled: dis, style: 'flex:1', onchange: e => edit(s2 => { s2.windProb = { kt: +e.target.value }; s2.layers.windProb.on = true; return s2; }) }, S().WIND_PROB.map(([v, l]) => opt(v, l, s.windProb.kt)))),
        h('h3', {}, 'New warning alerts'),
        h('div', { class: 'lms-row wrap' }, h('label', { class: 'fixed', title: 'A tone when a new warning is issued (on this computer only; never on air)' }, h('input', { type: 'checkbox', id: 'lmsWarnSound', checked: LM().WarnWatch.settings().sound, onchange: e => LM().WarnWatch.save({ sound: e.target.checked }) }), ' Sound'),
          h('select', { id: 'lmsWarnScope', style: 'flex:1;min-width:0', 'aria-label': 'Which new warnings to announce', onchange: e => LM().WarnWatch.save({ scope: e.target.value }) }, [['severe', 'Tornado, severe, flash flood + emergencies'], ['tornado', 'Tornado + emergencies only']].map(([v, l]) => opt(v, l, LM().WarnWatch.settings().scope)))),
        h('h3', {}, 'Satellite'), h('select', { disabled: dis, style: 'width:100%', onchange: e => edit(s2 => { s2.satellite.product = e.target.value; s2.layers.satellite.on = true; return s2; }) }, S().SATELLITE_PRODUCTS.map(p => opt(p[0], p[1], s.satellite.product))),
        ...groups.map(g => h('div', {}, h('h3', {}, g === 'Radar' ? 'Radar extras' : g), ...S().LAYERS.filter(l => l.group === g).map(lyr))),
        NS.AlertWest ? h('div', { id: 'lmsCam' }, h('h3', {}, 'Camera inset'),
          s.cam ? h('div', {}, h('div', { class: 'lms-row' }, h('b', { style: 'flex:1' }, s.cam.label), h('button', { class: 'btn sm danger', id: 'lmsCamOff', disabled: dis, onclick: () => edit(s2 => { s2.cam = null; return s2; }) }, 'Remove')),
            h('div', { class: 'lms-row' }, h('select', { id: 'lmsCamPos', 'aria-label': 'Camera inset position', disabled: dis, onchange: e => edit(s2 => { s2.cam.pos = e.target.value; return s2; }) }, S().CAM_POSITIONS.map(([v, l]) => opt(v, l, s.cam.pos))),
              h('select', { id: 'lmsCamSize', 'aria-label': 'Camera inset size', disabled: dis, onchange: e => edit(s2 => { s2.cam.size = e.target.value; return s2; }) }, S().CAM_SIZES.map(([v, l]) => opt(v, l, s.cam.size)))),
            h('p', { class: 'hint' }, 'Credit on air: ' + s.cam.credit)) : h('p', { class: 'hint' }, 'Turn on Wildfire → AlertWest cameras and click a camera, or pick one here.'),
          h('button', { class: 'btn sm', id: 'lmsCamPick', disabled: dis, onclick: async () => { const c = sync.preview && sync.preview.camera; const x = await NS.AlertWest.pick({ near: c && c.center, km: 80, okLabel: 'Show as inset (preview)' }); if (x) setCam(x); } }, s.cam ? 'Change camera…' : 'Pick a camera…')) : null,
        h('h3', {}, 'On-air overlays'),
        ...S().OVERLAYS.map(o => h('div', { class: 'lms-row' }, h('label', {}, h('input', { type: 'checkbox', checked: s.overlays[o.key].on, disabled: dis, 'data-overlay': o.key, onchange: e => edit(s2 => { s2.overlays[o.key].on = e.target.checked; return s2; }) }), ' ', o.label),
          h('select', { 'aria-label': o.label + ' position', disabled: dis, onchange: e => edit(s2 => { s2.overlays[o.key].pos = e.target.value; return s2; }) }, S().POSITIONS.map(p => opt(p, { tl: 'Top left', tc: 'Top centre', tr: 'Top right', bl: 'Bottom left', bc: 'Bottom centre', br: 'Bottom right' }[p], s.overlays[o.key].pos))))),
        h('div', { class: 'lms-row' }, h('label', {}, 'Overlay size'), h('input', { type: 'range', min: 60, max: 180, value: Math.round(s.overlayScale * 100), disabled: dis, onchange: e => edit(s2 => { s2.overlayScale = e.target.value / 100; return s2; }) })),
        h('h3', {}, 'Transitions'),
        h('div', { class: 'lms-row' }, h('select', { disabled: dis, onchange: e => edit(s2 => { s2.transition.type = e.target.value; return s2; }) }, [['fly', 'Fly (smooth arc)'], ['ease', 'Ease'], ['cut', 'Cut']].map(([v, l]) => opt(v, l, s.transition.type))),
          h('select', { disabled: dis, onchange: e => edit(s2 => { s2.transition.durationMs = +e.target.value; return s2; }) }, [800, 1500, 2500, 4000, 6000].map(v => opt(v, v / 1000 + ' s', s.transition.durationMs)))),
        h('p', { class: 'hint' }, 'Camera zoom is stored for a 1920 px wide output, so the preview, the Deck and every OBS output frame the same area.'));
      foldLeft();
    }
    /* Each heading in the left panel becomes a collapsible section (the everyday ones open by default); what a producer folds away stays folded on this computer. */
    const OPEN_FOLDS = ['Basemap', 'Radar source', 'NWS alerts'];
    function foldLeft() {
      const key = t => 'lm.studio.fold.' + t, kids = [...left.children], out = []; let cur = null;
      const start = (title, first) => { const v = localStorage.getItem(key(title)), open = v == null ? OPEN_FOLDS.includes(title) : v !== '0'; cur = h('details', { class: 'lms-fold', open }, h('summary', {}, title)); cur.addEventListener('toggle', () => { try { localStorage.setItem(key(title), cur2.open ? '1' : '0'); } catch (e) {} }); const cur2 = cur; out.push(cur); if (first) cur.append(first); };
      kids.forEach(k => {
        if (k.tagName === 'H3') { start(k.textContent); return; }
        if (k.tagName === 'DIV' && k.firstElementChild && k.firstElementChild.tagName === 'H3') { const t = k.firstElementChild.textContent; k.firstElementChild.remove(); start(t, k); return; }
        if (cur && k.tagName !== 'P') cur.append(k); else out.push(k);
      });
      left.replaceChildren(...out);
    }

    // ---------- playback bar (both modes) ----------
    const frameInfo = h('span', { class: 'lms-frameinfo', id: 'lmsFrameInfo' });
    function drawTransport() {
      const r = cur().radar, dis = ro || !cur().layers.radar.on;
      put(transport, ...[['radar.prev', 'prev', 'Previous frame'], ['radar.playToggle', r.playing ? 'pause' : 'play', r.playing ? 'Pause' : 'Play'], ['radar.next', 'next', 'Next frame'], ['radar.latest', 'latest', 'Latest frame']].map(([a, i, l]) => h('button', { class: 'btn sm', disabled: dis, 'data-act': a, title: l, 'aria-label': l, onclick: e => act({ action: a }, e.currentTarget) }, ico(i))),
        h('select', { 'aria-label': 'Playback speed', disabled: dis, id: 'lmsSpeed', onchange: e => edit(s2 => { s2.radar.frameMs = +e.target.value; if (s2.radar.playing) s2.radar.playEpoch = sync.now(); return s2; }) }, S().SPEEDS.map(v => opt(v, +(1000 / v).toFixed(1) + '/s', r.frameMs))),
        h('select', { 'aria-label': 'Loop length', disabled: dis, onchange: e => edit(s2 => { s2.radar.frames = +e.target.value; return s2; }) }, S().LOOP_LENGTHS.map(v => opt(v, v + ' frames', r.frames))),
        h('span', { class: 'sp' }), frameInfo);
      drawFrameInfo();
    }
    function drawFrameInfo() {
      const on = cur().layers.radar.on, R = pv.rf, f = pv.frameShown, fs = R && R.frames, i = fs && f ? fs.findIndex(x => +new Date(x.time) === +new Date(f.time)) : -1;
      const t = !on ? 'Radar off' : R && R.error ? 'Radar: ' + R.error : !f ? 'Loading radar…' : (i >= 0 ? i + 1 + '/' + fs.length + ' · ' : '') + (cur().radar.source === 'future' ? 'Forecast valid ' : '') + new Date(f.time).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
      if (frameInfo.textContent !== t) frameInfo.textContent = t;
    }

    // ---------- Live mode: views and quick layers ----------
    function drawQuick() {
      if (mode !== 'live') { quick.replaceChildren(); return; }
      const s = cur(), R = S().REGIONS, go = region => act({ action: 'region.go', params: { region } });
      const rest = R.filter(r => !VIEWS.includes(r.id)), sel = rest.find(r => r.name === s.region);
      put(quick, h('div', { class: 'lms-chips', role: 'group', 'aria-label': 'Views' }, h('span', { class: 'hint' }, 'Views'),
          VIEWS.map(v => { const r = R.find(x => x.id === v); return h('button', { class: 'lms-chip' + (s.region === r.name ? ' on' : ''), disabled: ro, 'data-view': v, onclick: () => go(v) }, r.name); }),
          h('select', { class: 'lms-chip', id: 'lmsMoreViews', 'aria-label': 'More views', disabled: ro, onchange: e => e.target.value && go(e.target.value) }, opt('', 'More views…', sel ? sel.id : ''), rest.map(r => opt(r.id, r.name, sel && sel.id)))),
        h('div', { class: 'lms-chips', role: 'group', 'aria-label': 'Quick layers' }, h('span', { class: 'hint' }, 'Quick layers'),
          QUICK.filter(([, k]) => k[0] !== 'lightning' || NS.config.lightningUrl).map(([l, keys]) => { const on = keys.every(k => s.layers[k].on); return h('button', { class: 'lms-chip sq' + (on ? ' on' : ''), 'aria-pressed': String(on), disabled: ro, 'data-quick': keys[0], onclick: () => edit(s2 => { keys.forEach(k => { s2.layers[k].on = !on; }); return s2; }) }, l); })));
    }

    // ---------- Live mode: scenes ----------
    /* Team presets, then the starter scenes; the order is this computer's (drag to change). Thumbnails are small
       captures of this computer's own preview, taken a few seconds after a scene is shown. */
    const ORDER = 'lm.scenes.order', THUMBS = 'lm.scenes.thumbs';
    let scene = null, thumbs = store.get(THUMBS, {}), thumbT = null, dragId = null;
    function scenes() {
      const all = [...sync.presets.map(p => ({ id: p.id, name: p.name, apply: s => S().applyPreset(s, p.state) })), ...STARTERS.map(([k, name, fn]) => ({ id: 'starter:' + k, name, starter: true, apply: s => fn(S().clone(s), nearest) }))];
      const order = store.get(ORDER, []), pos = x => { const i = order.indexOf(x.id); return i < 0 ? 1e6 : i; };
      return all.map((x, i) => [x, i]).sort((a, b) => pos(a[0]) - pos(b[0]) || a[1] - b[1]).map(x => x[0]);
    }
    /* Is this state showing that scene? Playback position and speed don't count. */
    const shows = (sc, st) => { if (!st) return false; const a = S().normalize(sc.apply(st)), b = S().normalize(st); ['playing', 'frameTime', 'playEpoch', 'frameMs', 'frames'].forEach(k => { a.radar[k] = b.radar[k]; }); return !S().diff(a, b).length; };
    const find = (list, st) => list.find(x => x.id === scene && shows(x, st)) || list.find(x => shows(x, st));
    function goScene(sc) {
      if (ro) return; scene = sc.id; edit(s => sc.apply(s)); drawScenes();
      clearTimeout(thumbT); thumbT = setTimeout(() => snap(sc), 6000);
    }
    function snap(sc) {
      if (disposed || !pv.map || scene !== sc.id || !shows(sc, cur())) return;
      pv.map.once('render', () => { try { const c = document.createElement('canvas'); c.width = 128; c.height = 72; c.getContext('2d').drawImage(pv.map.getCanvas(), 0, 0, 128, 72);
        const ids = new Set(scenes().map(x => x.id)); thumbs = Object.fromEntries(Object.entries(Object.assign({}, thumbs, { [sc.id]: c.toDataURL('image/jpeg', 0.7) })).filter(([k]) => ids.has(k))); store.set(THUMBS, thumbs); drawScenes(); } catch (e) { /* a thumbnail is optional */ } });
      pv.map.triggerRepaint();
    }
    function step(d) { const list = scenes(), i = list.findIndex(x => x.id === scene); const n = i < 0 ? (d > 0 ? 0 : list.length - 1) : i + d; if (list[n]) { goScene(list[n]); const el = sceneBox.querySelector('.lms-scene.on'); if (el) el.scrollIntoView({ block: 'nearest' }); } }
    function drawScenes() {
      if (mode !== 'live') return;
      const list = scenes(), here = find(list, cur()), air = sync.liveVersion ? find(list, sync.live) : null;
      if (here) scene = here.id;
      const i = list.findIndex(x => x.id === scene), top = sceneBox.querySelector('ol') ? sceneBox.querySelector('ol').scrollTop : 0;
      const ol = h('ol', { id: 'lmsSceneList' }, list.map((x, n) => h('li', { draggable: 'true', ondragstart: e => { dragId = x.id; e.dataTransfer.effectAllowed = 'move'; }, ondragover: e => { if (dragId) e.preventDefault(); },
          ondrop: e => { e.preventDefault(); if (!dragId || dragId === x.id) return; const ids = list.map(y => y.id), from = ids.indexOf(dragId); ids.splice(from, 1); ids.splice(n, 0, dragId); dragId = null; store.set(ORDER, ids); drawScenes(); }, ondragend: () => { dragId = null; } },
        h('button', { class: 'lms-scene' + (x.id === scene ? ' on' : ''), 'aria-current': x.id === scene ? 'true' : null, 'data-scene': x.id, disabled: ro, title: 'Show in the preview', onclick: () => goScene(x) },
          h('span', { class: 'n' }, n + 1), h('span', { class: 'th', style: thumbs[x.id] ? 'background-image:url(' + thumbs[x.id] + ')' : '' }), h('span', { class: 'nm' }, x.name, x.id === scene && !here ? h('small', {}, 'changed') : null), air && air.id === x.id ? h('span', { class: 'air' }, 'ON AIR') : null))));
      put(sceneBox, h('div', { class: 'lms-scenehead' }, h('b', {}, 'Scenes'), C.can('admin', 'producer', 'editor') ? h('button', { class: 'btn sm', id: 'lmsSaveScene', title: 'Save the preview (view, radar, layers) as a scene for the whole team. It is the same list as Saved presets in Build.', onclick: savePreset }, 'Save view') : null),
        ol, h('div', { class: 'lms-step' }, h('button', { class: 'btn', id: 'lmsPrevScene', disabled: ro || i === 0, onclick: () => step(-1) }, ico('prev'), 'Previous'), h('button', { class: 'btn', id: 'lmsNextScene', disabled: ro || i === list.length - 1, onclick: () => step(1) }, 'Next', ico('next'))));
      ol.scrollTop = top;
    }
    const savePreset = async () => { const n = await NS.ui.prompt('Save the preview as a scene (view, zoom, radar, layers, basemap, overlays)', cur().region || 'My scene'); if (n) try { const p = await sync.savePreset(n, cur()); scene = p.id; drawScenes(); snap({ id: p.id, apply: s => S().applyPreset(s, p.state) }); toast('Saved for the team.', 'ok'); } catch (e) { toast(C.msg(e), 'err'); } };

    // ---------- right panel ----------
    const rightTop = h('div', {}), rightRest = h('div', {}), airBox = h('div', { class: 'lms-air' }, h('h3', {}, 'On air'), liveBox, rightTop);
    right.append(airBox, rightRest);
    function drawRightTop() {
      const diff = sync.differs(), canTake = sync.isController() && !sync.locked && !!sync.preview && !sync.ended();
      const outs = (sync.hbData && sync.hbData.map_outputs) || [];
      /* Going-live checklist until the map is on air and OBS has an output: each step ticks itself off from the session state. */
      const steps = [[sync.isController(), 'Take control of the map', !sync.isController() && ROLE_OK() && !sync.ended() ? h('button', { class: 'btn sm', onclick: () => ctl(() => sync.acquire(), 'You control the map.') }, 'Take control') : null],
        [sync.liveVersion > 0, 'Set up the preview: region, radar, warnings', null],
        [sync.liveVersion > 0, 'Press TAKE LIVE', null],
        [outs.length > 0, 'Give OBS the map: make an OBS map output', h('button', { class: 'btn sm', onclick: () => { const b = document.getElementById('lmsOutputBox'); if (b) { b.open = true; b.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } }, 'Show me')]];
      const guide = (sync.liveVersion > 0 && outs.length) || sync.ended() || ro ? null : h('div', { class: 'lms-guide', id: 'lmsGuide' }, h('b', {}, 'Going live'),
        h('ol', {}, steps.map(([done, t, b]) => h('li', { class: done ? 'done' : '' }, h('span', { class: 'ck' }, done ? '✓' : ''), h('span', {}, t), b))));
      put(rightTop, guide,
        sync.liveVersion ? h('div', { class: 'hint', id: 'lmsLiveInfo' }, 'Live v' + sync.liveVersion + ' · ' + (sync.lastAction || '') + ' · ' + fmtT(sync.updatedAt)) : h('div', { class: 'hint' }, 'Nothing has been taken live yet: OBS map outputs show the standby card.'),
        h('div', { class: 'lms-diff', id: 'lmsDiff' }, !sync.preview ? '' : diff.length ? 'Preview differs from air: ' + diff.join(', ') : 'Preview matches what is on air.'),
        h('button', { class: 'btn lms-take', id: 'lmsTakeLive', disabled: !canTake, title: !sync.isController() ? 'Take control first' : sync.locked ? 'Unlock the live map first' : '', onclick: async e => { e.target.disabled = true; try { await sync.takeLive(); toast('Preview is on air.', 'ok'); } catch (er) { toast(C.msg(er), 'err', 8000); } finally { drawRightTop(); } } }, 'TAKE LIVE'),
        h('div', { class: 'lms-row' },
          h('label', { title: 'Every preview change goes straight to air (camera moves included). Switch off after the segment.' }, h('input', { type: 'checkbox', id: 'lmsAutoSync', checked: sync.liveControl, disabled: !sync.isController() || sync.locked, onchange: async e => { const on = e.target.checked; if (on && !(await NS.ui.confirm('Automatic sync', 'Send every preview change straight to air until you switch this off?', 'Turn on'))) { e.target.checked = false; return; } ctl(() => sync.setAutoSync(on), on ? 'Automatic sync on.' : 'Automatic sync off.'); } }), ' Automatic sync'),
          h('label', { title: 'While locked nothing can change what is on air (Take Live, Deck in Live mode, automatic sync, Sentinel).' }, h('input', { type: 'checkbox', id: 'lmsLock', checked: sync.locked, disabled: !(sync.isController() || C.can('admin')), onchange: e => ctl(() => sync.setLock(e.target.checked), e.target.checked ? 'Live map locked.' : 'Live map unlocked.') }), ' Lock live map')),
        h('div', { class: 'lms-row lms-prep' }, h('button', { class: 'btn sm', disabled: ro || !sync.live, onclick: () => edit(() => S().clone(sync.live)) }, 'Copy on-air map to preview'),
          h('button', { class: 'btn sm', disabled: ro, onclick: async () => { if (await NS.ui.confirm('Reset preview', 'Reset the preview to the default national map? What is on air does not change.', 'Reset')) edit(s => Object.assign(S().defaultState(), { style: s.style })); } }, 'Reset preview')));
    }
    let incQ = '', warnFilter = 'warning'; const openState = {};
    function drawRest() {
      const s = cur();
      const regions = h('div', { class: 'lms-grid2' }, S().REGIONS.map(r => h('button', { class: 'btn sm' + (s.region === r.name ? ' on' : ''), disabled: ro, 'data-region': r.id, onclick: e => act({ action: 'region.go', params: { region: r.id } }, e.target) }, r.name)));
      const presets = h('div', {}, sync.presets.length ? h('div', { class: 'lms-list', id: 'lmsPresets' }, sync.presets.map(p => h('div', { class: 'lms-row', style: 'padding:2px 6px' }, h('button', { class: 'btn sm', disabled: ro, style: 'flex:1;text-align:left', onclick: () => edit(st => S().applyPreset(st, p.state)) }, p.name),
        p.created_by === C.user.id || C.can('admin') ? [h('button', { class: 'btn sm', title: 'Replace with the current preview', disabled: ro, onclick: async () => { if (await NS.ui.confirm('Update preset', 'Replace "' + p.name + '" with the current preview view, layers and radar settings?', 'Update')) try { await sync.savePreset(p.name, cur(), p.id); toast('Preset updated.', 'ok'); } catch (e) { toast(C.msg(e), 'err'); } } }, '↻'),
          h('button', { class: 'btn sm', title: 'Rename', onclick: async () => { const n = await NS.ui.prompt('Preset name', p.name); if (n) try { const r = await C.client.from('map_presets').update({ name: n }).eq('id', p.id).select(); if (r.error) throw r.error; await sync.loadPresets(); } catch (e) { toast(C.msg(e), 'err'); } } }, '✎'),
          h('button', { class: 'btn sm danger', title: 'Delete', onclick: async () => { if (await NS.ui.confirm('Delete preset', 'Delete "' + p.name + '" for everyone?', 'Delete', true)) try { await sync.deletePreset(p.id); } catch (e) { toast(C.msg(e), 'err'); } } }, '✕')] : null))) : h('p', { class: 'hint' }, 'No saved presets yet.'),
        C.can('admin', 'producer', 'editor') ? h('button', { class: 'btn sm', id: 'lmsSavePreset', onclick: savePreset }, 'Save preview as preset') : null);
      // warnings
      const alerts = D().activeAlerts(sync.now()).filter(a => warnFilter === 'all' ? true : warnFilter === 'watch' ? /Watch$/.test(a.event) : /Warning$|Emergency$/.test(a.event)).slice(0, 150);
      const af = D().feeds.alerts, sel = s.selected;
      const warn = h('div', {}, h('div', { class: 'lms-row' }, h('select', { 'aria-label': 'Alert filter', onchange: e => { warnFilter = e.target.value; drawRest(); } }, opt('warning', 'Warnings', warnFilter), opt('watch', 'Watches', warnFilter), opt('all', 'All alerts', warnFilter)),
          h('span', { class: 'hint' }, af.data ? alerts.length + ' in effect · ' + ago(af.fetchedAt) : af.error ? 'Error: ' + af.error : 'Loading…')),
        h('div', { class: 'lms-list', id: 'lmsWarnings' }, alerts.length ? alerts.map(a => h('button', { class: sel.warning && sel.warning.id === a.id ? 'on' : '', disabled: ro, onclick: () => selectAlert(a, true) }, h('b', { style: 'color:' + NS.NWS.officialColor(a.event) }, '■ '), a.event, h('small', {}, (a.areaDesc || '').slice(0, 110) + ' · until ' + fmtT(a.ends || a.expires)))) : [h('div', { class: 'hint', style: 'padding:6px' }, af.data ? 'None in effect.' : '…')]),
        h('div', { class: 'lms-row' }, h('button', { class: 'btn sm', disabled: ro || !sel.warning, onclick: e => act({ action: 'nav.gotoWarning' }, e.target) }, 'Go to selected'), h('button', { class: 'btn sm', disabled: ro || !(sel.warning || sel.incident), onclick: e => act({ action: 'select.clear' }, e.target) }, 'Clear selection')));
      // incidents
      const ff = D().feeds.fires, fires = ff.data ? ff.data.features.filter(f => !incQ || (f.properties.name + ' ' + f.properties.state).toLowerCase().includes(incQ.toLowerCase())).sort((a, b) => (b.properties.acres || 0) - (a.properties.acres || 0)).slice(0, 120) : [];
      const inc = h('div', {}, h('div', { class: 'lms-row' }, h('input', { type: 'search', placeholder: 'Filter fires', value: incQ, oninput: e => { incQ = e.target.value; clearTimeout(drawRest._t); drawRest._t = setTimeout(drawRest, 250); } }), h('span', { class: 'hint' }, ff.data ? ff.data.features.length + ' active · ' + ago(ff.fetchedAt) : ff.error ? 'Error: ' + ff.error : 'Loading…')),
        h('div', { class: 'lms-list', id: 'lmsIncidents' }, fires.map(f => { const p = f.properties; return h('button', { class: sel.incident && sel.incident.id === p.id ? 'on' : '', disabled: ro, onclick: () => selectFire(p, f.geometry.coordinates, true) }, p.name, h('small', {}, [p.state, p.acres != null ? Math.round(p.acres).toLocaleString() + ' ac' : null, p.contained != null ? Math.round(p.contained) + '% contained' : null].filter(Boolean).join(' · '))); })),
        h('div', { class: 'lms-row' }, h('label', {}, h('input', { type: 'checkbox', checked: sel.follow, disabled: ro || !sel.incident, onchange: () => act({ action: 'nav.follow' }) }), ' Follow selected incident (re-centres when its reported position moves)')));
      rightRest.querySelectorAll('details').forEach(d => { openState[d.querySelector('summary').textContent.replace(/\s*\(.*$/, '')] = d.open; });
      put(rightRest, 
        h('details', { open: true }, h('summary', {}, 'Regions and presets'), regions, h('h3', {}, 'Saved presets'), presets),
        h('details', { open: true }, h('summary', {}, 'NWS warnings'), warn),
        h('details', {}, h('summary', {}, 'Wildfire incidents'), inc),
        outputsBox(), deckBox(), sessionBox(), feedsBox());
      rightRest.querySelectorAll('details').forEach(d => { const k = d.querySelector('summary').textContent.replace(/\s*\(.*$/, ''); if (k in openState) d.open = openState[k]; });
    }
    // OBS map outputs
    let outputs = [];
    async function loadOutputs() { const r = await C.client.from('output_tokens').select('id,label,created_at,expires_at,revoked_at,last_seen_at,last_rendered_seq,last_status,user_agent').eq('session_id', id).eq('scope', 'map').is('revoked_at', null).order('created_at', { ascending: false }); outputs = r.error ? [] : r.data.filter(o => Date.parse(o.expires_at) > Date.now()); }
    const outBox = h('details', { open: true, id: 'lmsOutputBox' });
    function outputsBox() {
      const canMake = !sync.ended() && (sync.isController() || C.can('admin') || (C.can('producer', 'broadcaster') && [sync.session.producer_id, sync.session.broadcaster_id].includes(C.user.id)) || (sync.members || []).some(m => m.user_id === C.user.id && ['producer', 'broadcaster'].includes(m.session_role)));
      const health = o => { const seen = o.last_seen_at ? (Date.now() - Date.parse(o.last_seen_at)) / 1000 : Infinity, src = NS.obsSource(o.last_status);
        return seen > 60 ? ['not connected', 'err'] : seen > 20 ? ['connection unstable', 'warn'] : o.last_rendered_seq != null && o.last_rendered_seq < sync.liveVersion ? ['updating…', 'warn'] : /error|offline/.test(src.status) ? [src.status, 'err'] : src.issue ? [src.issue, 'warn'] : [sync.liveVersion ? 'showing live map v' + o.last_rendered_seq : 'standing by', 'ok']; };
      const issue = async (label, hours) => { const r = await C.client.rpc('bc_issue_output_token', { p_session: id, p_label: label, p_ttl_hours: hours, p_scope: 'map' }); if (r.error) throw r.error; return r.data; };
      const showUrl = async t => { const url = LM().outputUrl(id, t.token), inp = h('input', { type: 'text', value: url, readonly: true, id: 'lmsOutputUrl', class: 'lms-url', onfocus: e => e.target.select() });
        await NS.ui.dialog('OBS Browser Source URL', h('div', { style: 'max-width:680px' }, h('p', {}, 'In OBS: Sources → + → ', h('b', {}, 'Browser'), '. Paste this URL. Width 1920 × height 1080 (or 3840 × 2160 for 4K; other sizes and aspect ratios scale automatically). Leave "Shutdown source when not visible" off. This is the only time the full URL is shown.'), inp,
          h('p', { class: 'hint' }, 'Treat it like a password: it shows this session\'s live map until ' + new Date(t.expires_at).toLocaleString() + ' (renewable) or until revoked. It cannot change anything. Use the Transparent basemap to layer the map over other OBS sources.')),
          [{ label: 'Copy OBS URL', onclick: async () => { await copy(url, 'OBS Browser Source URL'); return false; } }, { label: 'Open output', onclick: () => { window.open(url, '_blank', 'noopener'); return false; } }, { label: 'Done', primary: true }]); };
      const lbl = h('input', { type: 'text', id: 'lmsOutLabel', placeholder: 'e.g. Studio B OBS', 'aria-label': 'Output label', style: 'flex:1' }), hrs = h('select', { 'aria-label': 'Valid for' }, [4, 12, 24, 72].map(x => opt(x, x + ' h', 12)));
      put(outBox, h('summary', {}, 'OBS map outputs (' + outputs.length + ')'),
        h('p', { class: 'hint' }, 'Health comes from each output itself. A connected output means OBS has the map loaded — not that the stream is public; check Restream / YouTube / X for that.'),
        ...outputs.map(o => { const [t, c] = health(o); return h('div', { class: 'lms-row', 'data-output': o.id, style: 'flex-wrap:wrap;border-bottom:1px solid var(--border);padding-bottom:4px' }, h('b', { style: 'flex:1' }, o.label), h('span', { class: 'tag ' + c, 'data-health': c }, t),
          h('small', { class: 'hint', style: 'width:100%' }, 'seen ' + (o.last_seen_at ? ago(o.last_seen_at) : 'never') + ' · expires ' + NS.ui.fmtDate(Date.parse(o.expires_at))),
          canMake ? [h('button', { class: 'btn sm', onclick: () => ctl(async () => { const r = await C.client.rpc('bc_output_token_admin', { p_token_id: o.id, p_action: 'extend', p_hours: 12 }); if (r.error) throw r.error; await loadOutputs(); drawRest(); }, 'Renewed for 12 h.') }, 'Renew 12 h'),
            h('button', { class: 'btn sm', title: 'Revoke this URL and create a new one with the same label', onclick: async () => { if (!(await NS.ui.confirm('Regenerate output URL', '"' + o.label + '" stops working at once; a new URL replaces it. Update OBS with the new URL.', 'Regenerate', true))) return;
              try { const r = await C.client.rpc('bc_output_token_admin', { p_token_id: o.id, p_action: 'revoke' }); if (r.error) throw r.error; const t2 = await issue(o.label, 12); await loadOutputs(); drawRest(); await showUrl(t2); } catch (e) { toast(C.msg(e), 'err'); } } }, 'Regenerate'),
            h('button', { class: 'btn sm danger', 'data-revoke': o.id, onclick: async () => { if (!(await NS.ui.confirm('Revoke OBS output', '"' + o.label + '" goes blank within seconds and its URL stops working for good.', 'Revoke', true))) return; ctl(async () => { const r = await C.client.rpc('bc_output_token_admin', { p_token_id: o.id, p_action: 'revoke' }); if (r.error) throw r.error; await loadOutputs(); drawRest(); }, 'Output revoked.'); } }, 'Revoke')] : null); }),
        canMake ? h('div', { class: 'lms-row' }, lbl, hrs, h('button', { class: 'btn sm primary', id: 'lmsMakeOutput', onclick: async () => { try { const t = await issue(lbl.value || 'OBS live map', +hrs.value); await loadOutputs(); drawRest(); await showUrl(t); } catch (e) { toast(C.msg(e), 'err'); } } }, 'Create OBS URL')) : h('p', { class: 'hint' }, 'The session\'s producer, controller or broadcaster creates OBS outputs.'));
      return outBox;
    }
    function deckBox() {
      return h('details', {}, h('summary', {}, 'Producer Deck'), h('p', { class: 'hint' }, 'A Stream Deck-style control panel for this session that runs on its own (another computer, a tablet or a touchscreen). Producers sign in there with their own account.'),
        h('div', { class: 'lms-row' }, h('button', { class: 'btn sm primary', onclick: () => window.open(LM().deckUrl(id), 'nwtt-deck-' + id, 'width=1280,height=860') }, 'Open Producer Deck'), h('button', { class: 'btn sm', onclick: () => copy(LM().deckUrl(id), 'Producer Deck URL') }, 'Copy Deck URL')),
        h('input', { type: 'text', readonly: true, value: LM().deckUrl(id), class: 'lms-url', onfocus: e => e.target.select() }),
        h('p', { class: 'hint' }, 'OBS remote control: producers switch OBS scenes and show / hide cameras and sources from the Deck, from anywhere. The broadcaster opens a bridge link once on the OBS computer.'),
        h('button', { class: 'btn sm', id: 'lmsObsRemote', onclick: async () => { try { if (!obsR) { obsR = new NS.ObsRemote.ObsRemote(sync); await obsR.start(); } await NS.ObsRemote.manageDialog(obsR); } catch (e) { toast(C.msg(e), 'err'); } } }, 'OBS remote control…'),
        h('a', { class: 'btn sm', id: 'lmsObsScenes', href: '#/live/' + id + '/scenes' }, 'OBS scenes…'));
    }
    let obsR = null;
    let audit = [];
    async function loadAudit() { const r = await C.client.from('audit_log').select('at,actor_email,action,detail').eq('session_id', id).order('at', { ascending: false }).limit(60); audit = r.data || []; }
    function sessionBox() {
      const s = sync.session, CP = NS.CloudProjects, isProd = C.can('admin') || (C.can('producer') && sync.isController());
      const members = (sync.members || []).map(m => h('div', { class: 'lms-row' }, h('span', { style: 'flex:1' }, who(m.user_id)), h('span', { class: 'tag' }, m.session_role),
        isProd && m.user_id !== s.controller_id && m.user_id !== s.created_by ? h('button', { class: 'btn sm', title: 'Remove from session', onclick: () => ctl(() => sync.rpc('bc_remove_member', { p_user: m.user_id, p_expected_version: sync.session.version }), 'Removed.') }, '✕') : null));
      const eligible = [...CP.members.values()].filter(m => m.active && ['admin', 'producer', 'operator'].includes(m.role));
      const add = isProd ? (() => { const u = h('select', { 'aria-label': 'Member' }, eligible.map(m => opt(m.user_id, (m.display_name || m.email) + ' (' + C.ROLE_LABEL[m.role] + ')'))), r = h('select', { 'aria-label': 'Session role' }, opt('producer', 'Producer'), opt('operator', 'Map operator'), opt('broadcaster', 'Broadcaster'), opt('viewer', 'Viewer'));
        return h('div', { class: 'lms-row' }, u, r, h('button', { class: 'btn sm', id: 'lmsAddMember', onclick: () => ctl(() => sync.rpc('bc_add_member', { p_user: u.value, p_role: r.value, p_expected_version: sync.session.version }), 'Member assigned.') }, 'Assign')); })() : null;
      const others = (sync.members || []).filter(m => m.user_id !== s.controller_id && ['producer', 'operator'].includes(m.session_role));
      const transfer = sync.isController() && others.length ? (() => { const t = h('select', { 'aria-label': 'Transfer control to', id: 'lmsTransferTo' }, others.map(m => opt(m.user_id, who(m.user_id))));
        return h('div', { class: 'lms-row' }, t, h('button', { class: 'btn sm', id: 'lmsTransfer', onclick: async () => { if (await NS.ui.confirm('Transfer control', 'Give control of this map to ' + t.selectedOptions[0].textContent + '?', 'Transfer')) ctl(() => sync.transfer(t.value), 'Control transferred.'); } }, 'Transfer control')); })()
        : C.can('admin') && s.controller_id && !sync.isController() ? h('button', { class: 'btn sm danger', onclick: async () => { if (await NS.ui.confirm('Take control (override)', 'Take control away from ' + who(s.controller_id) + '? This is audited.', 'Take control', true)) ctl(() => sync.transfer(C.user.id), 'You control the map.'); } }, 'Take control (administrator override)') : null;
      const people = ((sync.hbData || {}).presence || []);
      return h('details', { id: 'lmsSession' }, h('summary', {}, 'Session, people and control'),
        h('p', { class: 'hint' }, 'Created ' + NS.ui.fmtDate(Date.parse(s.created_at)) + ' · last activity ' + NS.ui.fmtDate(Date.parse(s.updated_at)) + ' · session id ' + s.id),
        h('h3', {}, 'Connected now'), people.length ? h('div', {}, people.map(p => h('div', { class: 'hint' }, who(p.user_id) + ' · ' + p.kind + ' · seen ' + ago(p.last_seen)))) : h('p', { class: 'hint' }, 'Nobody else.'),
        h('h3', {}, 'Members'), ...members, add, h('h3', {}, 'Control'), h('p', { class: 'hint' }, 'One controller at a time takes the map live. If the controller disconnects for over a minute, another assigned producer or map operator can take control; the live map keeps its last state meanwhile.'), transfer,
        h('h3', {}, 'Activity'), h('div', { class: 'lms-list', id: 'lmsAudit' }, audit.map(a => h('div', { class: 'hint', style: 'padding:2px 6px;border-bottom:1px solid var(--border)' }, fmtT(a.at) + ' · ' + (a.actor_email || '—') + ' · ' + a.action + (a.detail && a.detail.reason ? ' (' + a.detail.reason + ')' : '')))),
        h('button', { class: 'btn sm', onclick: async () => { await loadAudit(); drawRest(); } }, 'Refresh activity'));
    }
    function feedsBox() {
      const rows = [['NEXRAD stations', D().feeds.stations], ['NWS alerts', D().feeds.alerts], ['Wildfire incidents', D().feeds.fires], ['Wildfire perimeters', D().feeds.perimeters], ['Storm reports', D().feeds.lsr], ['Lightning', D().feeds.lightning], ['Observations', D().feeds.obs], ['Tropical', D().feeds.tropical]];
      const R = pv.rf;
      return h('details', { id: 'lmsFeeds' }, h('summary', {}, 'Data sources and freshness'),
        h('table', { class: 'lms-feeds' }, h('tbody', {}, rows.map(([n, f]) => { const st = f.status(); return h('tr', {}, h('td', {}, n), h('td', {}, h('span', { class: 'tag ' + ({ ok: 'ok', stale: 'warn', error: 'err', off: '' }[st] || '') }, st === 'loading' && !f.subs.size ? 'not in use' : st)), h('td', { class: 'hint' }, f.dataTime ? ago(f.dataTime) : ''), h('td', { class: 'hint' }, f.error || f.note || '')); }))),
        R && R.frames ? h('p', { class: 'hint' }, 'Radar: ' + (R.sites ? R.sites.length + ' Level 3 radars' + (R.capped ? ' (nearest 30 to the centre)' : '') + ' · ' : '') + R.frames.length + ' frames, newest ' + fmtT(R.frames[R.frames.length - 1].time) + (pv.frameShown ? ' · showing ' + fmtT(pv.frameShown.time) : '')) : R && R.error ? h('p', { class: 'tag err' }, 'Radar: ' + R.error) : null,
        h('p', { class: 'hint' }, 'Failing sources are labelled on air (if the freshness overlay is on) and never replaced with sample data. The last good data stays up, marked delayed.'));
    }

    // ---------- wiring ----------
    let lastPv = null, lastLive;
    function render(what) {
      if (disposed) return;
      drawHead();
      if (what === 'presence' || what === 'conn' || what === 'tick') { if (what !== 'tick') drawRightTop(); return; }
      if (sync.preview !== lastPv) { lastPv = sync.preview; if (sync.preview) pv.setState(sync.preview); drawLeft(); drawTools(); drawTransport(); drawQuick(); drawScenes(); }
      if (sync.live !== lastLive) { lastLive = sync.live; if (sync.live) { live.setState(sync.live); if (live.ov) live.ov.showStandby(null); } else live.ready.then(() => live.ov && live.ov.showStandby('NOTHING LIVE YET')); drawScenes(); }
      drawRightTop();
      if (['session', 'presets', 'map', 'saved'].includes(what)) { drawRest(); drawScenes(); }
    }
    sync.on(w => { if (w === 'conflict') toast('Someone else changed the preview at the same moment — their version is shown. Re-apply your change if needed.', 'err', 8000); else if (w === 'error' && sync.error) toast(sync.error, 'err', 6000); render(w); });
    if (!sync.preview && !ro) sync.setPreview(sync.live ? S().clone(sync.live) : S().defaultState({ style: NS.config.style ? 'broadcast' : 'dark' }));
    if (!sync.live) live.setState(sync.preview || S().defaultState());
    await Promise.all([loadOutputs(), loadAudit()]);
    D().feeds.stations.use(() => { if (!disposed) drawLeft(); });
    const unA = D().feeds.alerts.use(() => { if (!disposed) drawRest(); }), unF = D().feeds.fires.use(() => { if (!disposed) drawRest(); });
    setMode(mode, true); render('session'); drawLeft(); drawTools(); drawTransport(); drawRest();
    const frameT = setInterval(drawFrameInfo, 500);
    const keys = e => { if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement && document.activeElement.tagName) || !root.isConnected) return;
      if (e.key === 'Escape') { draw.setTool(null); drawTools(); } if (e.key === 'Enter' && draw.tool) draw.finishPending();
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); document.getElementById('lmsUndo') && document.getElementById('lmsUndo').click(); } };
    document.addEventListener('keydown', keys);
    let slow = null;
    // New-warning alerts (producer screens only): "Go to it" selects the warning on the preview and frames it.
    const goWarn = async a => { const b = await D().alertBounds(a).catch(() => null);
      edit(s2 => { s2.selected.warning = { id: a.id, label: a.headline || a.event, event: a.event, expires: a.ends || a.expires, bounds: b, center: null }; s2.selected.incident = null;
        if (b) { s2.camera = S().fitCamera(b, { padding: 160, top: 220 }); s2.camera.zoom = Math.min(s2.camera.zoom, 10); s2.transition = { type: 'fly', durationMs: 2500 }; } s2.region = a.headline || a.event; return s2; }); };
    const unWarn = ro ? () => {} : LM().WarnWatch.start(goWarn);
    const dispose = () => { if (disposed) return; disposed = true; unWarn(); sync.stop(); if (obsR) obsR.stop(); pv.destroy(); live.destroy(); unA(); unF(); clearInterval(slow); clearInterval(frameT); clearTimeout(thumbT); document.removeEventListener('keydown', keys); document.removeEventListener('pointerdown', closeMore); };
    (function wait(n) { if (root.isConnected) { sync.start().catch(e => toast(C.msg(e), 'err')); slow = setInterval(async () => { if (!root.isConnected) return dispose(); await loadOutputs(); if (!document.querySelector('#lmsRight details[open] input:focus')) drawRest(); }, 15000); LM().debug = { sync, pv, live, draw, edit, dispose }; return; } if (n > 150) return dispose(); setTimeout(() => wait(n + 1), 100); })(0);
    return root;
  };
})();
