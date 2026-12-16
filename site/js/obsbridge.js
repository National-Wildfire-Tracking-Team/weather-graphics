/* NWTT OBS bridge (runs on the OBS computer; site/broadcast/obs-bridge.html).
   - OBS side: OBS WebSocket v5 (built into OBS 28+) at ws://127.0.0.1:4455 by default. The password is typed here and
     kept only in this computer's browser storage (if "remember" is ticked). It is never sent to Graphics Studio.
   - Server side: an OBS-control credential (#t=…, scope 'obs') used with bc_obs_bridge_sync: report OBS's scenes,
     sources and program / preview scene; collect commands producers queued from the Producer Deck; report results.
     Commands arrive via a Realtime nudge (command id only) or the 2 s poll; each is handed out by the server once.
   - Allowlist (enforced HERE as well as on the server): switch program scene, set preview scene, Studio Mode
     transition, show / hide a source in a scene. Nothing else: no streaming / recording control, no settings,
     no stream key, no filters. A local "Remote control" switch pauses all remote commands at once.
   - Scene changes (OBS scene designer in Graphics Studio) never run on arrival: the broadcaster sees them here and
     confirms (or declines).
     * build: new scenes (an existing name gets " (2)"), or, for scenes the producer chose to UPDATE, the existing scene
       of that name gets the new layout: the NWTT sources this bridge made in it are swapped for the new ones, sources
       the broadcaster added by hand stay. The broadcaster picks the real camera for each camera slot.
     * remove: removes whole scenes (never the one on air). Sources only used there go too: the card names any of the
       broadcaster's own sources that OBS would delete with them.
     * relink: points the NWTT Live Map / NWTT Live Graphics Browser Sources at this session's new output links.
     Settings are only changed on inputs this bridge created itself (OWNED, kept in this browser), apart from relink,
     which also offers NWTT Live Map / Live Graphics Browser Sources made from another browser on this computer.
   - Field reporters: each time the bridge connects (and every minute) it asks Graphics Studio which reporters are approved
     (bc_obs_reporters) and checks that OBS has a source named after each one. Missing ones are listed here; "Add to OBS"
     (clicked by the broadcaster, never remotely) adds a hidden Media Source per reporter, "Reporter · <name>", reading
     their SRT feed with this bridge's own relay read login, which the Producer Deck's "Put on air" then shows.
   - When the session ends the bridge keeps checking quietly: a producer can move this link to the next session
     (OBS links… → Use an OBS computer from an earlier session) and the dock picks it up without being re-pasted. */
(function () {
  const app = document.getElementById('app');
  const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
  const STORE = 'nwtt.obsbridge.v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } };
  const save = o => { try { localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) {} };
  const OWNED_KEY = 'nwtt.obsbridge.owned.v1';
  const owned = new Set((() => { try { return JSON.parse(localStorage.getItem(OWNED_KEY)) || []; } catch (e) { return []; } })());
  const own = n => { owned.add(n); try { localStorage.setItem(OWNED_KEY, JSON.stringify([...owned].slice(-200))); } catch (e) {} };
  const cfg = Object.assign({ host: '127.0.0.1', port: 4455, password: '', remember: true, paused: false }, load());
  const B = window.__nwttObsBridge = { status: 'starting', server: 'connecting', obs: 'disconnected', state: null, log: [], label: '', session: '', errors: 0, realtime: 'off' };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- OBS WebSocket v5 ---------------- */
  const b64sha = async s => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))));
  // General(1) | Config(2) | Scenes(4) | Outputs(64) | SceneItems(128) | Ui(1024)
  const EVENTS = 1 | 2 | 4 | 64 | 128 | 1024;
  let ws = null, reqId = 0, pending = new Map(), obsRetry = null;
  function obsConnect() {
    clearTimeout(obsRetry);
    if (ws) { try { ws.onclose = null; ws.close(); } catch (e) {} ws = null; }
    pending.forEach(p => p.reject(new Error('OBS connection closed'))); pending.clear();
    B.obs = 'connecting'; B.obsError = ''; draw();
    let sock;
    try { sock = new WebSocket('ws://' + cfg.host + ':' + (+cfg.port || 4455), 'obswebsocket.json'); }
    catch (e) { B.obs = 'error'; B.obsError = e.message; draw(); return; }
    ws = sock;
    sock.onmessage = async m => {
      let msg; try { msg = JSON.parse(m.data); } catch (e) { return; }
      if (msg.op === 0) {                                   // Hello
        const d = msg.d || {}, ident = { rpcVersion: 1, eventSubscriptions: EVENTS };
        if (d.authentication) {
          if (!cfg.password) { B.obs = 'error'; B.obsError = 'OBS asks for a password: enter the OBS WebSocket password below.'; draw(); sock.close(); return; }
          const secret = await b64sha(cfg.password + d.authentication.salt);
          ident.authentication = await b64sha(secret + d.authentication.challenge);
        }
        B.obsVersion = d.obsWebSocketVersion || '';
        sock.send(JSON.stringify({ op: 1, d: ident }));
      } else if (msg.op === 2) {                            // Identified
        B.obs = 'connected'; B.obsError = ''; B.rep.at = 0; draw();   // B.rep.at = 0: check field reporter sources on the next sync
        try { const v = await req('GetVersion'); B.obsVersion = 'OBS ' + v.obsVersion + ' / WS ' + v.obsWebSocketVersion; } catch (e) {}
        refreshObs();
      } else if (msg.op === 7) {                            // RequestResponse
        const p = pending.get(msg.d.requestId); if (!p) return; pending.delete(msg.d.requestId);
        const st = msg.d.requestStatus || {};
        if (st.result) p.resolve(msg.d.responseData || {}); else p.reject(new Error((st.comment || 'OBS refused the request') + (st.code ? ' (code ' + st.code + ')' : '')));
      } else if (msg.op === 5) {                            // Event
        const t = msg.d && msg.d.eventType;
        if (t === 'ExitStarted') { B.obsError = 'OBS is closing.'; return; }
        if (/Scene|StudioMode|StreamState|RecordState|SceneItem|CurrentPreview|CurrentProgram|Profile|SceneCollection/.test(t || '')) refreshObs();
      }
    };
    sock.onclose = e => {
      if (ws !== sock) return; ws = null;
      pending.forEach(p => p.reject(new Error('OBS connection closed'))); pending.clear();
      const auth = e.code === 4009, ver = e.code === 4010;
      B.obs = 'disconnected';
      B.obsError = auth ? 'Wrong OBS WebSocket password.' : ver ? 'This OBS WebSocket version is not supported (needs OBS 28 or newer).' : B.obsError || 'Cannot reach OBS WebSocket at ' + cfg.host + ':' + cfg.port + '. In OBS: Tools → WebSocket Server Settings → Enable WebSocket server.';
      B.state = null; pushSoon(); draw();
      if (!auth) obsRetry = setTimeout(obsConnect, 5000);
    };
    sock.onerror = () => {};
  }
  function req(requestType, requestData) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== 1 || B.obs !== 'connected') return reject(new Error('OBS is not connected on the OBS computer.'));
      const requestId = 'r' + (++reqId); pending.set(requestId, { resolve, reject });
      ws.send(JSON.stringify({ op: 6, d: { requestType, requestId, requestData: requestData || {} } }));
      setTimeout(() => { if (pending.has(requestId)) { pending.delete(requestId); reject(new Error('OBS did not answer in time.')); } }, 8000);
    });
  }
  // Read OBS's scenes (top of the OBS list first), their sources, the program / preview scene and Studio Mode.
  let refreshT = null, refreshing = false, again = false;
  function refreshObs() { clearTimeout(refreshT); refreshT = setTimeout(doRefresh, 200); }
  async function doRefresh() {
    if (refreshing) { again = true; return; } refreshing = true;
    try {
      const list = await req('GetSceneList');
      const names = (list.scenes || []).slice().sort((a, b) => b.sceneIndex - a.sceneIndex).map(s => s.sceneName).slice(0, 100);
      const scenes = [];
      for (const name of names) {
        let items = [];
        try { items = ((await req('GetSceneItemList', { sceneName: name })).sceneItems || []).slice().sort((a, b) => b.sceneItemIndex - a.sceneItemIndex)
          .slice(0, 100).map(i => ({ id: i.sceneItemId, name: i.sourceName, enabled: !!i.sceneItemEnabled })); } catch (e) {}
        scenes.push({ name, items });
      }
      let studio = false, streaming = null, recording = null;
      try { studio = !!(await req('GetStudioModeEnabled')).studioModeEnabled; } catch (e) {}
      try { streaming = !!(await req('GetStreamStatus')).outputActive; } catch (e) {}
      try { recording = !!(await req('GetRecordStatus')).outputActive; } catch (e) {}
      B.state = { scenes, program_scene: list.currentProgramSceneName || null, preview_scene: studio ? (list.currentPreviewSceneName || null) : null, studio_mode: studio, streaming, recording };
      pushSoon(); draw();
    } catch (e) { B.obsError = e.message; draw(); }
    finally { refreshing = false; if (again) { again = false; refreshObs(); } }
  }

  /* ---------------- allowlisted commands ---------------- */
  const DESCRIBE = {
    scene: a => 'Program scene → ' + a.scene,
    preview: a => 'Preview scene → ' + a.scene,
    transition: () => 'Transition (preview → program)',
    source: a => (a.on ? 'Show ' : 'Hide ') + sourceName(a.scene, a.item) + ' in ' + a.scene,
    build: a => { const u = new Set(a.update || []), sc = ((a.layout && a.layout.scenes) || []).map(x => x.name), add = sc.filter(n => !u.has(n)), up = sc.filter(n => u.has(n));
      return [add.length ? 'Add scenes: ' + add.join(', ') : '', up.length ? 'Update scenes: ' + up.join(', ') : ''].filter(Boolean).join(' · '); },
    remove: a => 'Remove scenes: ' + (a.scenes || []).join(', '),
    relink: a => 'Reconnect live map / graphics to "' + (a.session_title || 'this session') + '"'
  };
  const CHANGES = ['build', 'remove', 'relink'];
  const sourceName = (scene, id) => { const sc = B.state && B.state.scenes.find(s => s.name === scene), it = sc && sc.items.find(i => i.id === id); return it ? it.name : 'source #' + id; };
  async function execute(c) {
    const a = c.args || {};
    if (cfg.paused) throw new Error('Remote control is switched off on the OBS computer.');
    if (c.action === 'scene') return req('SetCurrentProgramScene', { sceneName: String(a.scene) });
    if (c.action === 'preview') return req('SetCurrentPreviewScene', { sceneName: String(a.scene) });
    if (c.action === 'transition') return req('TriggerStudioModeTransition');
    if (c.action === 'source') return req('SetSceneItemEnabled', { sceneName: String(a.scene), sceneItemId: Math.floor(+a.item), sceneItemEnabled: !!a.on });
    throw new Error('Not allowed from remote control.');
  }

  /* ---------------- scene builds (confirmed here) ---------------- */
  const CAM_KINDS = [['dshow_input', 'video_device_id'], ['av_capture_input_v2', 'device'], ['av_capture_input', 'device'], ['macos-avcapture', 'device'], ['v4l2_input', 'device_id']];
  B.build = null; B.newCams = [];
  async function queueBuild(c, entry) {
    entry.ok = null; entry.what += ' — waiting for you';
    const L = c.args && c.args.layout;
    if (cfg.paused || B.build || !L || !Array.isArray(L.scenes)) {
      entry.ok = false; entry.error = cfg.paused ? 'remote control is off' : B.build ? 'another scene change is waiting' : 'invalid layout';
      results.push({ id: c.id, ok: false, error: 'Not added: ' + entry.error + ' on the OBS computer.' }); return;
    }
    const update = new Set((Array.isArray(c.args.update) ? c.args.update : []).filter(n => B.state && B.state.scenes.some(x => x.name === n)));
    const cams = [...new Set(L.scenes.flatMap(sc => sc.sources.filter(x => x.kind === 'camera').map(x => x.cam)))].sort();
    let inputs = [];
    try { inputs = ((await req('GetInputList')).inputs || []).map(i => ({ name: i.inputName, kind: i.inputKind || i.unversionedInputKind || '' })); } catch (e) {}
    const isCam = i => CAM_KINDS.some(([k]) => i.kind.startsWith(k.replace(/_v2$/, ''))) || /camera|cam\b|webcam|capture|ndi|elgato|decklink/i.test(i.name + ' ' + i.kind);
    const choice = {};
    cams.forEach(n => { const named = inputs.find(i => i.name === 'NWTT Camera ' + n); const guess = named || inputs.filter(isCam)[n - 1]; choice[n] = guess ? 'in:' + guess.name : 'new'; });
    B.build = { type: 'build', c, entry, layout: L, update, cams, inputs, choice, busy: false };
    draw();
  }
  // Which inputs each scene uses (fresh from OBS): name -> Set of scene names.
  async function sceneRefs() {
    const refs = new Map(), list = ((await req('GetSceneList')).scenes || []).map(x => x.sceneName);
    for (const sc of list) for (const it of ((await req('GetSceneItemList', { sceneName: sc })).sceneItems || [])) {
      if (!refs.has(it.sourceName)) refs.set(it.sourceName, new Set()); refs.get(it.sourceName).add(sc);
    }
    return { refs, list };
  }
  async function queueRemove(c, entry) {
    entry.ok = null; entry.what += ' — waiting for you';
    const names = Array.isArray(c.args && c.args.scenes) ? c.args.scenes.map(String) : [];
    if (cfg.paused || B.build || !names.length) {
      entry.ok = false; entry.error = cfg.paused ? 'remote control is off' : B.build ? 'another scene change is waiting' : 'no scenes';
      results.push({ id: c.id, ok: false, error: 'Not removed: ' + entry.error + ' on the OBS computer.' }); return;
    }
    // The broadcaster's own sources (not made by this bridge) that only these scenes use: OBS deletes them with the scenes.
    let lost = [];
    try { const { refs } = await sceneRefs(), gone = new Set(names); lost = [...refs].filter(([n, sc]) => !owned.has(n) && [...sc].every(x => gone.has(x))).map(([n]) => n); } catch (e) {}
    B.build = { type: 'remove', c, entry, scenes: names, lost, busy: false };
    draw();
  }
  const LIVE_RE = /^NWTT Live (Map|Graphics)( \(\d+\))?$/;
  async function queueRelink(c, entry) {
    entry.ok = null; entry.what += ' — waiting for you';
    if (cfg.paused || B.build) {
      entry.ok = false; entry.error = cfg.paused ? 'remote control is off' : 'another scene change is waiting';
      results.push({ id: c.id, ok: false, error: 'Not reconnected: ' + entry.error + ' on the OBS computer.' }); return;
    }
    let inputs = [];
    try { inputs = ((await req('GetInputList')).inputs || []).map(i => ({ name: i.inputName, kind: i.inputKind || i.unversionedInputKind || '' })); } catch (e) {}
    const sec = c.secret || {};
    const targets = inputs.filter(i => LIVE_RE.test(i.name) && (owned.has(i.name) || /^browser_source/.test(i.kind)))
      .map(i => ({ name: i.name, kind: /Map/.test(i.name) ? 'map' : 'graphics' })).filter(t => sec[t.kind]);
    if (!targets.length) { entry.ok = false; entry.error = 'no NWTT live map / graphics source in OBS'; results.push({ id: c.id, ok: false, error: 'OBS has no NWTT Live Map or Live Graphics source to reconnect.' }); return; }
    B.build = { type: 'relink', c, entry, targets, title: (c.args && c.args.session_title) || '', busy: false };
    draw();
  }
  function confirmChange() { const b = B.build; if (!b) return; if (b.type === 'remove') runRemove(); else if (b.type === 'relink') runRelink(); else runBuild(); }
  async function runRemove() {
    const b = B.build; if (!b || b.busy) return;
    if (cfg.paused) { declineBuild(); return; }
    b.busy = true; draw();
    const done = [], skipped = [];
    try {
      const list = await req('GetSceneList'), have = new Set((list.scenes || []).map(x => x.sceneName));
      let left = have.size;
      for (const n of b.scenes) {
        if (!have.has(n)) { skipped.push(n + ' (not in OBS)'); continue; }
        if (n === list.currentProgramSceneName || n === list.currentPreviewSceneName) { skipped.push(n + ' (on air)'); continue; }
        if (left <= 1) { skipped.push(n + ' (last scene)'); continue; }
        await req('RemoveScene', { sceneName: n }); done.push(n); left--;
      }
      const note = 'Removed ' + done.length + ' scene' + (done.length === 1 ? '' : 's') + ' from OBS' + (skipped.length ? '; kept ' + skipped.join(', ') : '') + '.';
      b.entry.ok = done.length > 0 || !skipped.length; b.entry.what = 'Removed scenes: ' + (done.join(', ') || 'none');
      results.push(done.length || !skipped.length ? { id: b.c.id, ok: true, note: note.slice(0, 200) } : { id: b.c.id, ok: false, error: note.slice(0, 200) });
    } catch (e) {
      b.entry.ok = false; b.entry.error = e.message;
      results.push({ id: b.c.id, ok: false, error: ('Removed ' + done.length + ' of ' + b.scenes.length + ' scenes: ' + e.message).slice(0, 200) });
    }
    B.build = null; pushSoon(); refreshObs(); draw();
  }
  async function runRelink() {
    const b = B.build; if (!b || b.busy) return;
    if (cfg.paused) { declineBuild(); return; }
    b.busy = true; draw();
    const sec = b.c.secret || {}, done = [];
    try {
      for (const t of b.targets) { await req('SetInputSettings', { inputName: t.name, inputSettings: { url: outUrl(t.kind, sec) }, overlay: true }); done.push(t.name); }
      const note = 'Reconnected ' + done.join(' and ') + (b.title ? ' to "' + b.title + '"' : '') + '.';
      b.entry.ok = true; b.entry.what = note; results.push({ id: b.c.id, ok: true, note: note.slice(0, 200) });
    } catch (e) { b.entry.ok = false; b.entry.error = e.message; results.push({ id: b.c.id, ok: false, error: e.message.slice(0, 200) }); }
    B.build = null; pushSoon(); refreshObs(); draw();
  }
  function declineBuild() {
    const b = B.build; if (!b) return; B.build = null;
    b.entry.ok = false; b.entry.error = 'declined here'; results.push({ id: b.c.id, ok: false, error: 'Declined on the OBS computer.' }); pushSoon(); draw();
  }
  const uniq = (name, taken) => { if (!taken.has(name)) return name; for (let i = 2; ; i++) { const n = name + ' (' + i + ')'; if (!taken.has(n)) return n; } };
  const abgr = hex => { const v = parseInt(hex.slice(1), 16); return (0xFF000000 + ((v & 0xFF) << 16) + (v & 0xFF00) + ((v >> 16) & 0xFF)) >>> 0; };
  function outUrl(kind, sec) {
    const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), sid = sec.session;
    if (kind === 'map') return location.origin + (local ? '/broadcast/live-map.html?session=' + sid : '/broadcast/live-map/' + sid) + '#t=' + sec.map;
    return location.origin + (local ? '/broadcast/output.html?session=' + sid : '/broadcast/output/' + sid) + '#t=' + sec.graphics;
  }
  async function runBuild() {
    const b = B.build; if (!b || b.busy) return;
    if (cfg.paused) { declineBuild(); return; }
    b.busy = true; draw();
    const L = b.layout, sec = b.c.secret || {}, made = [];
    let scenesDone = 0, items = 0, updated = 0, kept = 0;
    try {
      const vs = await req('GetVideoSettings'), sx = (vs.baseWidth || 1920) / 1920, sy = (vs.baseHeight || 1080) / 1080;
      const sceneNames = new Set(((await req('GetSceneList')).scenes || []).map(x => x.sceneName));
      const inputNames = new Set(((await req('GetInputList')).inputs || []).map(i => i.inputName));
      const kinds = (await req('GetInputKindList', { unversioned: false })).inputKinds || [];
      const camKind = CAM_KINDS.find(([k]) => kinds.includes(k));
      const shared = new Map();   // key -> input name already in OBS for this build
      // Updating scenes: which scenes use each input, so an NWTT input only that scene uses can be reused in place.
      const refs = b.update.size ? (await sceneRefs()).refs : new Map();
      let upScene = null;   // the scene being updated (null = adding a new one)
      let lastInput = null; // the OBS input the last source() call put in the scene
      const onlyHere = n => !refs.has(n) || [...refs.get(n)].every(x => x === upScene);
      // Inputs reused across scenes: the live map / live graphics Browser Sources and each camera slot.
      async function source(sceneName, so) {
        const W = Math.round(so.w * sx), H = Math.round(so.h * sy);
        let key = null, name = null, kind = null, settings = null;
        if (so.kind === 'map' || so.kind === 'graphics') {
          if (!sec[so.kind]) throw new Error('no ' + so.kind + ' output link was issued for this build');
          key = so.kind; name = so.kind === 'map' ? 'NWTT Live Map' : 'NWTT Live Graphics'; kind = 'browser_source';
          settings = { url: outUrl(so.kind, sec), width: Math.round(1920 * sx), height: Math.round(1080 * sy), shutdown: false, restart_when_active: false };
        } else if (so.kind === 'camera') {
          const ch = b.choice[so.cam] || 'new';
          if (ch === 'none') return null;
          if (ch.startsWith('in:')) { key = 'cam' + so.cam; name = ch.slice(3); if (!inputNames.has(name)) throw new Error('OBS source "' + name + '" no longer exists'); }
          else { if (!camKind) throw new Error('this OBS has no video capture source type'); key = 'cam' + so.cam; name = 'NWTT Camera ' + so.cam; kind = camKind[0]; settings = {}; }
        } else if (so.kind === 'media') {
          key = 'media|' + so.url; name = 'NWTT Feed: ' + (so.label || so.url.replace(/^\w+:\/\//, '').slice(0, 40)); kind = 'ffmpeg_source';
          settings = { is_local_file: false, input: so.url, restart_on_activate: true, hw_decode: true, buffering_mb: 2, reconnect_delay_sec: 5 };
        } else if (so.kind === 'browser') {
          key = 'web|' + so.url + '|' + W + 'x' + H; name = 'NWTT Web: ' + (so.label || so.url.replace(/^https:\/\//, '').slice(0, 40)); kind = 'browser_source';
          settings = { url: so.url, width: W, height: H };
        } else if (so.kind === 'color') {
          key = 'color|' + so.color + '|' + W + 'x' + H; name = 'NWTT Colour ' + so.color; kind = 'color_source_v3';
          settings = { color: abgr(so.color), width: W, height: H };
        } else if (window.NWTTElement && NWTTElement.KINDS.includes(so.kind)) {
          // text box / lower third / clock / image: an NWTT element page sized to the box (renders the same as the designer)
          const u = NWTTElement.url(location.origin, so), what = so.kind === 'text' ? 'Text' : so.kind === 'lower' ? 'Lower third' : so.kind === 'clock' ? 'Clock' : so.kind === 'ticker' ? 'Ticker' : so.kind === 'warnbar' ? 'Warning bar' : so.kind === 'warnalert' ? 'Warning banner' : 'Image';
          key = 'el|' + u + '|' + W + 'x' + H; kind = 'browser_source';
          name = 'NWTT ' + what + ': ' + (so.label || (so.kind === 'text' ? so.text : so.kind === 'lower' ? so.title : so.kind === 'clock' ? (so.tz || 'local time') : so.kind === 'ticker' ? (so.tag || (so.items || [])[0] || 'ticker') : so.kind === 'warnbar' || so.kind === 'warnalert' ? (so.states || 'US') + ' ' + so.scope : so.url.replace(/^https:\/\//, ''))).replace(/\s+/g, ' ').slice(0, 40);
          settings = { url: u, width: W, height: H, shutdown: false, restart_when_active: false };
        } else throw new Error('unknown source type (refresh this OBS bridge: right-click the dock → Refresh)');
        let id;
        if (shared.has(key)) id = (await req('CreateSceneItem', { sceneName, sourceName: shared.get(key) })).sceneItemId;
        else if (inputNames.has(name) && !kind) id = (await req('CreateSceneItem', { sceneName, sourceName: name })).sceneItemId;   // a camera the broadcaster picked
        else if (inputNames.has(name) && owned.has(name) && ['map', 'graphics', 'camera'].includes(so.kind) && ![...shared.values()].includes(name)) {
          // the live map / graphics / a camera this bridge made earlier: refresh its settings (a new output link) and reuse it.
          // Other kinds always get their own source (two colour slabs or text boxes with one name must not overwrite each other).
          await req('SetInputSettings', { inputName: name, inputSettings: settings, overlay: true });
          id = (await req('CreateSceneItem', { sceneName, sourceName: name })).sceneItemId;
        } else if (upScene && inputNames.has(name) && owned.has(name) && onlyHere(name) && ![...shared.values()].includes(name)) {
          // updating a scene: an NWTT source this bridge made that only this scene uses gets the new settings and is reused
          await req('SetInputSettings', { inputName: name, inputSettings: settings, overlay: true });
          id = (await req('CreateSceneItem', { sceneName, sourceName: name })).sceneItemId;
        } else {
          name = uniq(name, inputNames);
          id = (await req('CreateInput', { sceneName, inputName: name, inputKind: kind, inputSettings: settings, sceneItemEnabled: true })).sceneItemId;
          inputNames.add(name); own(name); made.push(name);
          if (so.kind === 'camera') B.newCams.push({ name, prop: camKind[1] });
        }
        shared.set(key, name); lastInput = name;
        const fit = so.kind === 'camera' || so.kind === 'media' ? 'OBS_BOUNDS_SCALE_INNER' : 'OBS_BOUNDS_STRETCH';
        await req('SetSceneItemTransform', { sceneName, sceneItemId: id, sceneItemTransform: { positionX: so.x * sx, positionY: so.y * sy, alignment: 5, boundsType: fit, boundsAlignment: 0, boundsWidth: W, boundsHeight: H, rotation: 0 } });
        if (so.hidden) await req('SetSceneItemEnabled', { sceneName, sceneItemId: id, sceneItemEnabled: false });
        items++; return id;
      }
      for (const sc of L.scenes) {
        if (b.update.has(sc.name) && sceneNames.has(sc.name)) {
          // Update in place: add the new layout on top, then take out the old NWTT items (and old items of the broadcaster's
          // sources the new layout uses again, e.g. a picked camera). Other items the broadcaster added stay, underneath.
          const sceneName = upScene = sc.name;
          const old = ((await req('GetSceneItemList', { sceneName })).sceneItems || []).map(i => ({ id: i.sceneItemId, name: i.sourceName }));
          const usedHere = new Set();
          for (const so of sc.sources) { lastInput = null; await source(sceneName, so); if (lastInput) usedHere.add(lastInput); }
          for (const it of old) {
            if (owned.has(it.name) || usedHere.has(it.name)) await req('RemoveSceneItem', { sceneName, sceneItemId: it.id });
            else kept++;
          }
          upScene = null; updated++; scenesDone++;
          continue;
        }
        const sceneName = uniq(sc.name, sceneNames);
        await req('CreateScene', { sceneName }); sceneNames.add(sceneName);
        for (const so of sc.sources) await source(sceneName, so);   // bottom → top: each new item lands on top
        scenesDone++;
      }
      const added = scenesDone - updated;
      const note = [added ? 'Added ' + added + ' scene' + (added === 1 ? '' : 's') : '', updated ? 'updated ' + updated + ' scene' + (updated === 1 ? '' : 's') : ''].filter(Boolean).join(', ').replace(/^u/, 'U') +
        ' (' + items + ' sources) ' + (updated ? 'in' : 'to') + ' OBS.' + (kept ? ' Kept ' + kept + ' source' + (kept === 1 ? '' : 's') + ' you added there yourself.' : '');
      b.entry.ok = true; b.entry.what = DESCRIBE.build(b.c.args || {}).replace(/^Add scenes/, 'Added scenes').replace(/Update scenes/, 'Updated scenes');
      results.push({ id: b.c.id, ok: true, note });
    } catch (e) {
      b.entry.ok = false; b.entry.error = e.message;
      results.push({ id: b.c.id, ok: false, error: ('Stopped after ' + scenesDone + ' of ' + L.scenes.length + ' scenes: ' + e.message).slice(0, 200) });
    }
    B.build = null; B.newCams = B.newCams.slice(-8); pushSoon(); refreshObs(); draw();
    loadCamDevices();
  }
  // New cameras made by a build: offer their devices here (only for inputs this bridge created).
  async function loadCamDevices() {
    for (const c of B.newCams) {
      if (c.devices) continue;
      try { c.devices = ((await req('GetInputPropertiesListPropertyItems', { inputName: c.name, propertyName: c.prop })).propertyItems || []).filter(i => i.itemEnabled !== false).map(i => ({ name: i.itemName, value: i.itemValue })); }
      catch (e) { c.devices = []; c.error = e.message; }
      try { c.value = ((await req('GetInputSettings', { inputName: c.name })).inputSettings || {})[c.prop] || ''; } catch (e) {}
    }
    draw();
  }
  async function setCamDevice(name, value) {
    const c = B.newCams.find(x => x.name === name); if (!c || !owned.has(name)) return;
    try { await req('SetInputSettings', { inputName: name, inputSettings: { [c.prop]: value }, overlay: true }); c.value = value; c.error = ''; }
    catch (e) { c.error = e.message; }
    draw();
  }

  /* ---------------- field reporter sources ---------------- */
  // B.rep: { reporters: [{name,label}], srt: {host,port,latency_ms} | null, user, at, busy, error, note, dismissed }
  const READER_KEY = 'nwtt.obsbridge.reader.v1';
  const readers = () => { try { return JSON.parse(localStorage.getItem(READER_KEY)) || {}; } catch (e) { return {}; } };
  const keepReader = (user, pass) => { const r = readers(); r[user] = pass; try { localStorage.setItem(READER_KEY, JSON.stringify(r)); } catch (e) {} };
  const rnorm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  // The same match as the Producer Deck (deckreporters.js): a source whose name contains the stream name or display name.
  const repMatch = (rep, scenes) => { const keys = [rnorm(rep.name), rnorm(rep.label)].filter(k => k.length >= 3);
    for (const sc of scenes || []) for (const it of sc.items || []) if (keys.some(k => rnorm(it.name).includes(k))) return { scene: sc.name, source: it.name }; return null; };
  const repSourceName = rep => (rep.kind === 'host' ? 'Host · ' : 'Reporter · ') + rep.label + (rnorm(rep.label).length < 3 ? ' (' + rep.name + ')' : '');
  // The relay refuses reads without its SRT passphrase (MediaMTX srtReadPassphrase); ffmpeg URL-decodes passphrase and streamid.
  const srtUrl = (rep, srt, user, pass) => 'srt://' + srt.host + ':' + srt.port + '?streamid=read:' + rep.name + ':' + user + ':' + pass +
    '&passphrase=' + encodeURIComponent(srt.passphrase || '') + '&latency=' + (srt.latency_ms || 2000) * 1000 + '&mode=caller';
  B.rep = { reporters: [], srt: null, user: null, at: 0, busy: false, error: '', note: '', dismissed: '', stale: [] };
  function repMissing() { const st = B.state; return st ? B.rep.reporters.filter(r => !repMatch(r, st.scenes)) : []; }
  // Where new reporter sources go: the scene that already has reporter sources, else a correspondent / reporter scene, else a new one.
  // Hosts (host links, kind 'host') get their own scene the same way: one with host sources, else a "host" scene, else NWTT Hosts.
  function repScene(kind) {
    const host = kind === 'host', sc = (B.state && B.state.scenes) || [];
    const has = B.rep.reporters.filter(r => (r.kind === 'host') === host).map(r => repMatch(r, sc)).filter(Boolean);
    if (has.length) return { name: has[0].scene, create: false };
    const c = sc.find(x => host ? /\bhosts?\b/i.test(x.name) : /correspondent|field reporter/i.test(x.name)); if (c) return { name: c.name, create: false };
    const nm = host ? 'NWTT Hosts' : 'NWTT Field Reporters';
    return { name: nm, create: !sc.some(x => x.name === nm) };
  }
  async function checkReporters(newLogin) {
    if (!client || B.server !== 'connected') return null;
    const r = await client.rpc('bc_obs_reporters', { p_token: token, p_new_login: !!newLogin });
    if (r.error) { B.rep.error = r.error.message; draw(); return null; }
    const d = r.data; B.rep.at = Date.now();
    if (!d.ok) return null;
    B.rep.reporters = d.reporters || []; B.rep.srt = d.srt; B.rep.error = '';
    if (d.reader) { B.rep.user = d.reader.user; if (d.reader.pass) keepReader(d.reader.user, d.reader.pass); }
    try { B.rep.stale = (await repOwned()).filter(x => x.want && x.cur !== x.want).map(x => x.input); } catch (e) {}
    draw(); return d;
  }
  // The 'Reporter · …' inputs this bridge made with this link's read login: their address now vs. what it should be
  // (want = null when this OBS computer has no copy of the read password, or the reporter is no longer approved).
  async function repOwned() {
    const R = B.rep, out = []; if (B.obs !== 'connected' || !R.srt || !R.user) return out;
    const pass = readers()[R.user];
    for (const i of ((await req('GetInputList')).inputs || [])) {
      if (!owned.has(i.inputName) || !/^(Reporter|Host) · /.test(i.inputName)) continue;
      const cur = ((await req('GetInputSettings', { inputName: i.inputName })).inputSettings || {}).input || '';
      const m = /streamid=read:([a-z0-9-]+):([a-z0-9-]+):/.exec(cur); if (!m || m[2] !== R.user) continue;
      const rp = R.reporters.find(x => x.name === m[1]);
      out.push({ input: i.inputName, cur, want: rp && pass ? srtUrl(rp, R.srt, R.user, pass) : null });
    }
    return out;
  }
  async function addReporters() {
    const R = B.rep; if (R.busy || B.obs !== 'connected') return;
    R.busy = true; R.error = ''; draw();
    const entry = { t: Date.now(), by: 'you', what: 'Add field reporter sources', ok: null }; B.log.unshift(entry);
    try {
      let d = await checkReporters(false); if (!d || !d.ok) throw new Error('Graphics Studio did not answer. Try again.');
      if (!R.srt) throw new Error('The relay\'s SRT address is not set yet (an administrator sets it in Relay settings).');
      let pass = readers()[R.user], fixed = 0;
      if (!pass) {
        // This OBS computer has no copy of this link's read password (another browser made it): replace it.
        d = await checkReporters(true); pass = d && d.reader && d.reader.pass; if (!pass) throw new Error('Could not get a relay read login.');
      }
      // Point the reporter sources this bridge made at the current address (new read password, relay passphrase, …).
      for (const x of await repOwned()) if (x.want && x.cur !== x.want) { await req('SetInputSettings', { inputName: x.input, inputSettings: { input: x.want }, overlay: true }); fixed++; }
      R.stale = [];
      const missing = repMissing();
      if (!missing.length) { entry.ok = true; entry.what = fixed ? 'Updated ' + fixed + ' field reporter source' + (fixed === 1 ? '' : 's') + ' in OBS' : 'Field reporter sources already in OBS'; R.note = fixed ? entry.what : R.note; return; }
      const vs = await req('GetVideoSettings'), W = vs.baseWidth || 1920, H = vs.baseHeight || 1080;
      const inputNames = new Set(((await req('GetInputList')).inputs || []).map(i => i.inputName));
      const targets = {}, added = [];
      for (const rp of missing) {
        const k = rp.kind === 'host' ? 'host' : 'reporter';
        if (!targets[k]) { targets[k] = repScene(k); if (targets[k].create) await req('CreateScene', { sceneName: targets[k].name }); }
        const target = targets[k];
        const name = uniq(repSourceName(rp), inputNames);
        const id = (await req('CreateInput', { sceneName: target.name, inputName: name, inputKind: 'ffmpeg_source', sceneItemEnabled: false,
          inputSettings: { is_local_file: false, input: srtUrl(rp, R.srt, R.user, pass), restart_on_activate: true, hw_decode: true, buffering_mb: 2, reconnect_delay_sec: 5 } })).sceneItemId;
        inputNames.add(name); own(name); added.push(name);
        await req('SetSceneItemTransform', { sceneName: target.name, sceneItemId: id, sceneItemTransform: { positionX: 0, positionY: 0, alignment: 5, boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsAlignment: 0, boundsWidth: W, boundsHeight: H, rotation: 0 } });
      }
      entry.ok = true; entry.what = 'Added ' + added.length + ' source' + (added.length === 1 ? '' : 's') + ' to "' + Object.values(targets).map(t => t.name).join('" and "') + '" (hidden): ' + added.join(', ') + (fixed ? '; updated ' + fixed + ' existing' : '');
      R.note = entry.what;
    } catch (e) { entry.ok = false; entry.error = e.message; R.error = e.message; }
    finally { R.busy = false; refreshObs(); pushSoon(); draw(); }
  }
  function reportersCard() {
    const R = B.rep; if (B.server !== 'connected' || B.obs !== 'connected' || !B.state || !R.at || !R.reporters.length) return R.error ? '<div class="card" id="obsbReporters"><span class="sub">Field reporters: ' + esc(R.error) + '</span></div>' : '';
    const miss = repMissing(), stale = R.stale || [], key = miss.map(r => r.name).concat(stale).sort().join(',');
    if (!miss.length && stale.length && R.srt) {
      if (R.dismissed === key && !R.busy) return '<div class="card" id="obsbReporters"><span class="sub" id="obsbRepState" data-state="dismissed">Field reporters: ' + stale.length + ' source' + (stale.length === 1 ? '' : 's') + ' to update. <button id="obsbRepShow">Show</button></span></div>';
      return '<div class="card build" id="obsbReporters"><b id="obsbRepState" data-state="stale">' + stale.length + ' field reporter source' + (stale.length === 1 ? ' needs' : 's need') + ' updating</b>' +
        '<ul class="scenes">' + stale.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' +
        '<p class="hint">The relay address or login these sources use has changed (for example the relay\'s passphrase), so OBS can\'t read them. Updates only these sources\' address; nothing else in OBS changes.</p>' +
        (R.error ? '<p class="hint" style="color:#ffb4a8">' + esc(R.error) + '</p>' : '') +
        '<div class="row"><button id="obsbRepAdd" class="primary"' + (R.busy ? ' disabled' : '') + '>' + (R.busy ? 'Updating…' : 'Update in OBS') + '</button><button id="obsbRepLater"' + (R.busy ? ' disabled' : '') + '>Not now</button></div></div>';
    }
    if (!miss.length) return '<div class="card" id="obsbReporters"><span class="sub" id="obsbRepState" data-state="ok">Field reporters: all ' + R.reporters.length + ' have a source in OBS ✓' + (R.note ? ' · ' + esc(R.note) : '') + '</span></div>';
    if (!R.srt) return '<div class="card" id="obsbReporters"><b>' + miss.length + ' field reporter' + (miss.length === 1 ? ' has' : 's have') + ' no source in OBS</b><span class="sub" id="obsbRepState" data-state="no-srt">' + miss.map(r => esc(r.label)).join(', ') + '. They can\'t be added here until an administrator sets the relay\'s SRT address and passphrase (Graphics Studio → Relay settings…).</span></div>';
    if (R.dismissed === key && !R.busy) return '<div class="card" id="obsbReporters"><span class="sub" id="obsbRepState" data-state="dismissed">Field reporters: ' + miss.length + ' without an OBS source. <button id="obsbRepShow">Show</button></span></div>';
    const tgt = { name: [...new Set(miss.map(r => repScene(r.kind).name))].join('" / "'), create: miss.some(r => repScene(r.kind).create) };
    return '<div class="card build" id="obsbReporters"><b id="obsbRepState" data-state="missing">' + miss.length + ' field reporter' + (miss.length === 1 ? ' needs' : 's need') + ' a source in OBS</b>' +
      '<ul class="scenes">' + miss.map(r => '<li>' + (r.kind === 'host' ? 'Host: ' : '') + esc(r.label) + ' <span class="sub">→ "' + esc(repSourceName(r)) + '"</span></li>').join('') + '</ul>' +
      (stale.length ? '<p class="hint">Also updates ' + stale.length + ' existing reporter source' + (stale.length === 1 ? '' : 's') + ' whose relay address changed.</p>' : '') +
      '<p class="hint">Adds one hidden Media Source per reporter to "' + esc(tgt.name) + '"' + (tgt.create ? ' (a new scene)' : '') + ', reading their feed from the relay with this OBS computer\'s own read login. Producers then put a reporter on air from the Producer Deck. Nothing else in OBS changes.</p>' +
      (R.error ? '<p class="hint" style="color:#ffb4a8">' + esc(R.error) + '</p>' : '') +
      '<div class="row"><button id="obsbRepAdd" class="primary"' + (R.busy ? ' disabled' : '') + '>' + (R.busy ? 'Adding…' : 'Add to OBS') + '</button><button id="obsbRepLater"' + (R.busy ? ' disabled' : '') + '>Not now</button></div></div>';
  }

  /* ---------------- server sync ---------------- */
  let client = null, channel = null, results = [], lastSent = '', lastPush = 0, timer = null, inflight = false, againSync = false, stopped = false;
  const stateFor = () => Object.assign({ obs_connected: B.obs === 'connected', obs_version: (B.obsVersion || '').slice(0, 40), paused: !!cfg.paused, error: B.obs === 'connected' ? null : (B.obsError || '').slice(0, 200) },
    B.state || { scenes: [], program_scene: null, preview_scene: null, studio_mode: false, streaming: null, recording: null });
  function pushSoon() { clearTimeout(timer); timer = setTimeout(sync, 50); }
  async function sync() {
    if (stopped || !client) return; if (inflight) { againSync = true; return; } inflight = true; clearTimeout(timer);
    try {
      const st = stateFor(), key = JSON.stringify(st), sendState = key !== lastSent || Date.now() - lastPush > 10000;
      const res = results.splice(0);
      const r = await client.rpc('bc_obs_bridge_sync', { p_token: token, p_state: sendState ? st : null, p_results: res.length ? res : null, p_user_agent: navigator.userAgent.slice(0, 300) });
      if (r.error) { results.unshift(...res); throw r.error; }
      const d = r.data;
      if (!d.ok) {
        B.server = d.reason; B.status = d.reason; if (d.label) B.label = d.label; if (d.session_title) B.session = d.session_title;
        if (B.build && d.reason === 'ended') declineBuild();
        // ended / expired: keep checking quietly; a producer can move or renew this link and the dock carries on by itself
        if (['revoked', 'invalid'].includes(d.reason)) stop(); else { if (channel) { client.removeChannel(channel); channel = null; chanName = null; } schedule(d.reason === 'ended' ? 10000 : 30000); }
        draw(); return;
      }
      if (sendState) { lastSent = key; lastPush = Date.now(); }
      B.server = 'connected'; B.errors = 0; B.label = d.label; B.session = d.session_title; B.expires = d.token_expires_at; B.lastContact = Date.now();
      if (d.channel && d.channel !== chanName) { if (channel) client.removeChannel(channel); channel = null; subscribe(d.channel); }
      for (const c of d.commands || []) await runCommand(c);
      if (B.obs === 'connected' && Date.now() - B.rep.at > 60000) checkReporters(false).catch(() => {});
      if (results.length) againSync = true;
      schedule(channel && B.realtime === 'SUBSCRIBED' ? 2000 : 1000);
    } catch (e) {
      B.errors++; B.server = navigator.onLine ? 'error' : 'offline'; B.serverError = e.message || String(e);
      schedule(Math.min(2000 * B.errors, 15000));
    } finally { inflight = false; draw(); if (againSync) { againSync = false; setTimeout(sync, 20); } }
  }
  async function runCommand(c) {
    const entry = { t: Date.now(), by: c.by, what: (DESCRIBE[c.action] || (() => c.action))(c.args || {}), ok: null };
    B.log.unshift(entry); B.log.length = Math.min(B.log.length, 30);
    if (c.action === 'build') return queueBuild(c, entry);
    if (c.action === 'remove') return queueRemove(c, entry);
    if (c.action === 'relink') return queueRelink(c, entry);
    try { if (!DESCRIBE[c.action]) throw new Error('Not allowed from remote control.'); await execute(c); entry.ok = true; results.push({ id: c.id, ok: true }); }
    catch (e) { entry.ok = false; entry.error = e.message; results.push({ id: c.id, ok: false, error: String(e.message || e).slice(0, 200) }); }
    refreshObs();
  }
  const schedule = ms => { clearTimeout(timer); if (!stopped) timer = setTimeout(sync, ms); };
  let chanName = null;
  function subscribe(name) {
    chanName = name;
    channel = client.channel(name).on('broadcast', { event: 'cmd' }, () => sync())
      .subscribe(st => { B.realtime = st; if (st === 'SUBSCRIBED') sync(); });
  }
  function stop() { stopped = true; clearTimeout(timer); if (channel) client.removeChannel(channel); channel = null; chanName = null; }

  /* ---------------- UI ---------------- */
  const dot = s => '<span class="dot ' + s + '"></span>';
  function draw() {
    if (!/^[0-9a-f]{64}$/.test(token)) { app.innerHTML = '<h1>NWTT OBS bridge</h1><p class="big-msg">This link is incomplete.</p><p class="hint">Copy the full OBS remote control link from the Producer Deck or Live Map Studio (OBS remote control → Create link), including everything after <code>#t=</code>.</p>'; return; }
    const sv = B.server, ob = B.obs, st = B.state;
    const svText = sv === 'connected' ? 'Connected to Graphics Studio' : sv === 'revoked' ? 'This link was revoked. Create a new one in the Producer Deck.' : sv === 'expired' ? 'This link has expired. Renew it (or create a new one) in the Producer Deck.' : sv === 'ended' ? 'The broadcast session has ended. Keep this dock: when a producer moves this OBS link to the next session (OBS links… → Use an OBS computer from an earlier session), it reconnects by itself.' : sv === 'invalid' ? 'This link is not valid.' : sv === 'offline' ? 'No internet connection. Retrying…' : sv === 'error' ? 'Cannot reach Graphics Studio (' + esc(B.serverError) + '). Retrying…' : 'Connecting to Graphics Studio…';
    const obText = ob === 'connected' ? 'Connected to OBS' + (B.obsVersion ? ' (' + esc(B.obsVersion) + ')' : '') : ob === 'connecting' ? 'Connecting to OBS…' : esc(B.obsError || 'Not connected to OBS');
    app.innerHTML =
      '<div><h1>NWTT OBS BRIDGE</h1><div class="sub">' + esc(B.session || '') + (B.label ? ' · ' + esc(B.label) : '') + '</div></div>' +
      '<div class="card">' +
        '<div class="row">' + dot(sv === 'connected' ? 'ok' : sv === 'connecting' ? 'warn' : 'err') + '<span id="obsbServer">' + svText + '</span></div>' +
        '<div class="row">' + dot(ob === 'connected' ? 'ok' : ob === 'connecting' ? 'warn' : 'err') + '<span id="obsbObs">' + obText + '</span></div>' +
        '<div class="row"><button id="obsbPause" class="big ' + (cfg.paused ? 'off' : 'on') + '">' + (cfg.paused ? 'REMOTE CONTROL OFF' : 'REMOTE CONTROL ON') + '</button>' +
        '<span class="hint">' + (cfg.paused ? 'Producers cannot switch anything. Click to allow.' : 'Producers can switch scenes and show / hide sources. Click to stop them at once.') + '</span></div>' +
      '</div>' +
      buildCard() + reportersCard() + camsCard() +
      (st ? '<div class="card"><div class="row"><b>Program:</b> <span id="obsbProgram">' + esc(st.program_scene || '—') + '</span>' +
        (st.studio_mode ? ' · <b>Preview:</b> <span>' + esc(st.preview_scene || '—') + '</span>' : '') + '</div>' +
        '<div class="row sub">' + st.scenes.length + ' scenes · Studio Mode ' + (st.studio_mode ? 'on' : 'off') + (st.streaming != null ? ' · ' + (st.streaming ? 'STREAMING' : 'not streaming') : '') + (st.recording ? ' · recording' : '') + '</div></div>' : '') +
      '<details class="card"' + (ob !== 'connected' ? ' open' : '') + '><summary>OBS connection</summary>' +
        '<div class="row"><label for="obsbHost">Host</label><input id="obsbHost" type="text" value="' + esc(cfg.host) + '" style="width:120px"><label for="obsbPort">Port</label><input id="obsbPort" type="number" value="' + esc(cfg.port) + '" style="width:80px"></div>' +
        '<div class="row"><label for="obsbPw">OBS WebSocket password</label><input id="obsbPw" type="password" autocomplete="off" value="' + esc(cfg.password) + '" style="flex:1"></div>' +
        '<div class="row"><label><input id="obsbRemember" type="checkbox"' + (cfg.remember ? ' checked' : '') + '> Remember on this computer</label><button id="obsbConnect" class="primary">Connect to OBS</button></div>' +
        '<p class="hint">In OBS: <b>Tools → WebSocket Server Settings</b> → Enable WebSocket server → <b>Show Connect Info</b> for the port and password. The password stays on this computer; producers never see it.</p>' +
      '</details>' +
      '<div class="card"><b>Remote commands</b><ul class="log" id="obsbLog">' + (B.log.length ? B.log.map(l => '<li' + (l.ok === false ? ' class="bad"' : '') + '>' + new Date(l.t).toLocaleTimeString() + ' · ' + esc(l.by) + ': ' + esc(l.what) + (l.ok === false ? ' — failed: ' + esc(l.error) : l.ok ? ' ✓' : '') + '</li>').join('') : '<li class="sub">None yet.</li>') + '</ul></div>' +
      '<p class="hint">Keep this open while you are on air (as an OBS dock it stays open with OBS). Closing it only stops remote control; your stream is not affected.</p>';
    const bb = document.getElementById('obsbBuildAdd'); if (bb) bb.onclick = () => confirmChange();
    const bd = document.getElementById('obsbBuildDecline'); if (bd) bd.onclick = () => declineBuild();
    app.querySelectorAll('[data-cam-slot]').forEach(sel => { sel.onchange = () => { if (B.build) B.build.choice[sel.dataset.camSlot] = sel.value; }; });
    app.querySelectorAll('[data-cam-device]').forEach(sel => { sel.onchange = () => setCamDevice(sel.dataset.camDevice, sel.value); });
    const ra = document.getElementById('obsbRepAdd'); if (ra) ra.onclick = () => addReporters();
    const rl = document.getElementById('obsbRepLater'); if (rl) rl.onclick = () => { B.rep.dismissed = repMissing().map(r => r.name).concat(B.rep.stale || []).sort().join(','); draw(); };
    const rs = document.getElementById('obsbRepShow'); if (rs) rs.onclick = () => { B.rep.dismissed = ''; draw(); };
    const cd = document.getElementById('obsbCamsDone'); if (cd) cd.onclick = () => { B.newCams = []; draw(); };
    document.getElementById('obsbPause').onclick = () => { cfg.paused = !cfg.paused; persist(); pushSoon(); draw(); };
    document.getElementById('obsbConnect').onclick = () => {
      cfg.host = document.getElementById('obsbHost').value.trim() || '127.0.0.1'; cfg.port = +document.getElementById('obsbPort').value || 4455;
      cfg.password = document.getElementById('obsbPw').value.trim();   // a pasted password often carries a trailing space or newline
      cfg.remember = document.getElementById('obsbRemember').checked; persist(); obsConnect();
    };
  }
  function buildCard() {
    const b = B.build; if (!b) return '';
    const btns = (yes) => '<div class="row"><button id="obsbBuildAdd" class="primary"' + (b.busy ? ' disabled' : '') + '>' + (b.busy ? 'Working…' : yes) + '</button><button id="obsbBuildDecline"' + (b.busy ? ' disabled' : '') + '>Decline</button></div></div>';
    if (b.type === 'remove') return '<div class="card build" id="obsbBuild"><b>' + esc(b.c.by) + ' wants to remove ' + b.scenes.length + ' scene' + (b.scenes.length === 1 ? '' : 's') + ' from OBS</b>' +
      '<ul class="scenes">' + b.scenes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' +
      (b.lost.length ? '<p class="hint" style="color:#ffb4a8"><b>OBS will also delete these sources of yours, used only in these scenes:</b> ' + b.lost.map(esc).join(', ') + '. Decline if you want to keep them.</p>' : '<p class="hint">Sources used in other scenes are not affected. The scene on air is never removed.</p>') +
      btns('Remove from OBS');
    if (b.type === 'relink') return '<div class="card build" id="obsbBuild"><b>' + esc(b.c.by) + ' wants to reconnect the live sources to ' + (b.title ? '"' + esc(b.title) + '"' : 'this session') + '</b>' +
      '<ul class="scenes">' + b.targets.map(t => '<li>' + esc(t.name) + '</li>').join('') + '</ul>' +
      '<p class="hint">Only the address of these Browser Sources changes (new 72-hour output links); every scene keeps its layout.</p>' + btns('Reconnect');
    const taken = new Set(B.state ? B.state.scenes.map(x => x.name) : []);
    const scenes = b.layout.scenes.map(sc => '<li>' + esc(sc.name) + (b.update.has(sc.name) ? ' <span class="sub">(update the existing scene)</span>' : taken.has(sc.name) ? ' <span class="sub">(exists: added as "' + esc(uniq(sc.name, taken)) + '")</span>' : '') +
      ' <span class="sub">· ' + sc.sources.length + ' source' + (sc.sources.length === 1 ? '' : 's') + '</span></li>').join('');
    const camSel = n => '<select data-cam-slot="' + n + '" id="obsbCam' + n + '"' + (b.busy ? ' disabled' : '') + '>' +
      '<option value="new"' + (b.choice[n] === 'new' ? ' selected' : '') + '>New camera source (pick the device after adding)</option>' +
      b.inputs.map(i => '<option value="in:' + esc(i.name) + '"' + (b.choice[n] === 'in:' + i.name ? ' selected' : '') + '>Use existing: ' + esc(i.name) + '</option>').join('') +
      '<option value="none"' + (b.choice[n] === 'none' ? ' selected' : '') + '>Leave out</option></select>';
    const nUp = b.layout.scenes.filter(x => b.update.has(x.name)).length, nAdd = b.layout.scenes.length - nUp;
    return '<div class="card build" id="obsbBuild"><b>' + (b.c.args && b.c.args.starter ? 'First-time setup from ' + esc(b.c.by) + ': ' : esc(b.c.by) + ' wants to ') + [nAdd ? 'add ' + nAdd + ' scene' + (nAdd === 1 ? '' : 's') : '', nUp ? 'update ' + nUp + ' scene' + (nUp === 1 ? '' : 's') : ''].filter(Boolean).join(' and ') + ' in OBS' + (b.layout.name ? ' (' + esc(b.layout.name) + ')' : '') + '</b>' +
      '<ul class="scenes">' + scenes + '</ul>' +
      (b.cams.length ? b.cams.map(n => '<div class="row"><label for="obsbCam' + n + '">Camera ' + n + '</label>' + camSel(n) + '</div>').join('') : '') +
      '<p class="hint">' + (nUp ? 'Updated scenes get the new layout: the NWTT sources in them are replaced; sources you added there yourself stay. ' : 'Only adds: nothing in OBS is deleted or changed. ') + 'Live map / live graphics sources use new 72-hour output links (renew them in the Producer Deck).</p>' +
      btns(nUp && !nAdd ? 'Update in OBS' : nUp ? 'Add and update in OBS' : 'Add to OBS');
  }
  function camsCard() {
    if (!B.newCams.length) return '';
    return '<div class="card" id="obsbCams"><b>Choose the camera for each new camera source</b>' + B.newCams.map(c => '<div class="row"><label>' + esc(c.name) + '</label>' +
      (c.devices ? (c.devices.length ? '<select data-cam-device="' + esc(c.name) + '"><option value="">— choose a device —</option>' + c.devices.map(d => '<option value="' + esc(d.value) + '"' + (d.value === c.value ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('') + '</select>'
        : '<span class="sub">No devices found' + (c.error ? ' (' + esc(c.error) + ')' : '') + '. Set it in OBS: double-click the source.</span>') : '<span class="sub">Loading devices…</span>') + '</div>').join('') +
      '<div class="row"><button id="obsbCamsDone">Done</button></div></div>';
  }
  // Only the connection settings and the pause switch are stored, and the password only if "remember" is ticked.
  const persist = () => save(Object.assign({}, cfg, { password: cfg.remember ? cfg.password : '' }));
  // Redraw only when nothing is being typed into the settings (the dock redraws on every status change).
  const draw0 = draw; let drawT = null;
  function drawSafe() { const a = document.activeElement; if (a && /INPUT|SELECT/.test(a.tagName) && app.contains(a)) { clearTimeout(drawT); drawT = setTimeout(drawSafe, 1000); return; } draw0(); }
  draw = drawSafe; // eslint-disable-line no-func-assign

  async function boot() {
    draw();
    if (!/^[0-9a-f]{64}$/.test(token)) { B.status = 'no-token'; return; }
    try {
      const conf = await (await fetch('/config.json', { cache: 'no-store' })).json(), sb = conf.supabase || {};
      if (!sb.url || !sb.anonKey || !window.supabase) throw new Error('Graphics Studio cloud is not configured.');
      client = window.supabase.createClient(sb.url, sb.anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    } catch (e) { B.server = 'error'; B.serverError = e.message; draw(); setTimeout(boot, 15000); return; }
    obsConnect(); sync();
  }
  addEventListener('online', () => sync());
  boot();
})();
