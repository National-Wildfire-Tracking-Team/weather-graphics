/* NWTT OBS bridge (runs on the OBS computer; site/broadcast/obs-bridge.html).
   - OBS side: OBS WebSocket v5 (built into OBS 28+) at ws://127.0.0.1:4455 by default. The password is typed here and
     kept only in this computer's browser storage (if "remember" is ticked). It is never sent to Graphics Studio.
   - Server side: an OBS-control credential (#t=…, scope 'obs') used with bc_obs_bridge_sync: report OBS's scenes,
     sources and program / preview scene; collect commands producers queued from the Producer Deck; report results.
     Commands arrive via a Realtime nudge (command id only) or the 2 s poll; each is handed out by the server once.
   - Allowlist (enforced HERE as well as on the server): switch program scene, set preview scene, Studio Mode
     transition, show / hide a source in a scene. Nothing else: no streaming / recording control, no settings,
     no stream key, no filters, no inputs. A local "Remote control" switch pauses all remote commands at once. */
(function () {
  const app = document.getElementById('app');
  const token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
  const STORE = 'nwtt.obsbridge.v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } };
  const save = o => { try { localStorage.setItem(STORE, JSON.stringify(o)); } catch (e) {} };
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
        B.obs = 'connected'; B.obsError = ''; draw();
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
    source: a => (a.on ? 'Show ' : 'Hide ') + sourceName(a.scene, a.item) + ' in ' + a.scene
  };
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
      if (!d.ok) { B.server = d.reason; B.status = d.reason; if (['revoked', 'invalid', 'ended'].includes(d.reason)) { stop(); } else schedule(30000); draw(); return; }
      if (sendState) { lastSent = key; lastPush = Date.now(); }
      B.server = 'connected'; B.errors = 0; B.label = d.label; B.session = d.session_title; B.expires = d.token_expires_at; B.lastContact = Date.now();
      if (!channel && d.channel) subscribe(d.channel);
      for (const c of d.commands || []) await runCommand(c);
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
    try { if (!DESCRIBE[c.action]) throw new Error('Not allowed from remote control.'); await execute(c); entry.ok = true; results.push({ id: c.id, ok: true }); }
    catch (e) { entry.ok = false; entry.error = e.message; results.push({ id: c.id, ok: false, error: String(e.message || e).slice(0, 200) }); }
    refreshObs();
  }
  const schedule = ms => { clearTimeout(timer); if (!stopped) timer = setTimeout(sync, ms); };
  function subscribe(name) {
    channel = client.channel(name).on('broadcast', { event: 'cmd' }, () => sync())
      .subscribe(st => { B.realtime = st; if (st === 'SUBSCRIBED') sync(); });
  }
  function stop() { stopped = true; clearTimeout(timer); if (channel) client.removeChannel(channel); channel = null; }

  /* ---------------- UI ---------------- */
  const dot = s => '<span class="dot ' + s + '"></span>';
  function draw() {
    if (!/^[0-9a-f]{64}$/.test(token)) { app.innerHTML = '<h1>NWTT OBS bridge</h1><p class="big-msg">This link is incomplete.</p><p class="hint">Copy the full OBS remote control link from the Producer Deck or Live Map Studio (OBS remote control → Create link), including everything after <code>#t=</code>.</p>'; return; }
    const sv = B.server, ob = B.obs, st = B.state;
    const svText = sv === 'connected' ? 'Connected to Graphics Studio' : sv === 'revoked' ? 'This link was revoked. Create a new one in the Producer Deck.' : sv === 'expired' ? 'This link has expired. Renew it (or create a new one) in the Producer Deck.' : sv === 'ended' ? 'The broadcast session has ended.' : sv === 'invalid' ? 'This link is not valid.' : sv === 'offline' ? 'No internet connection. Retrying…' : sv === 'error' ? 'Cannot reach Graphics Studio (' + esc(B.serverError) + '). Retrying…' : 'Connecting to Graphics Studio…';
    const obText = ob === 'connected' ? 'Connected to OBS' + (B.obsVersion ? ' (' + esc(B.obsVersion) + ')' : '') : ob === 'connecting' ? 'Connecting to OBS…' : esc(B.obsError || 'Not connected to OBS');
    app.innerHTML =
      '<div><h1>NWTT OBS BRIDGE</h1><div class="sub">' + esc(B.session || '') + (B.label ? ' · ' + esc(B.label) : '') + '</div></div>' +
      '<div class="card">' +
        '<div class="row">' + dot(sv === 'connected' ? 'ok' : sv === 'connecting' ? 'warn' : 'err') + '<span id="obsbServer">' + svText + '</span></div>' +
        '<div class="row">' + dot(ob === 'connected' ? 'ok' : ob === 'connecting' ? 'warn' : 'err') + '<span id="obsbObs">' + obText + '</span></div>' +
        '<div class="row"><button id="obsbPause" class="big ' + (cfg.paused ? 'off' : 'on') + '">' + (cfg.paused ? 'REMOTE CONTROL OFF' : 'REMOTE CONTROL ON') + '</button>' +
        '<span class="hint">' + (cfg.paused ? 'Producers cannot switch anything. Click to allow.' : 'Producers can switch scenes and show / hide sources. Click to stop them at once.') + '</span></div>' +
      '</div>' +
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
    document.getElementById('obsbPause').onclick = () => { cfg.paused = !cfg.paused; persist(); pushSoon(); draw(); };
    document.getElementById('obsbConnect').onclick = () => {
      cfg.host = document.getElementById('obsbHost').value.trim() || '127.0.0.1'; cfg.port = +document.getElementById('obsbPort').value || 4455;
      cfg.password = document.getElementById('obsbPw').value.trim();   // a pasted password often carries a trailing space or newline
      cfg.remember = document.getElementById('obsbRemember').checked; persist(); obsConnect();
    };
  }
  // Only the connection settings and the pause switch are stored, and the password only if "remember" is ticked.
  const persist = () => save(Object.assign({}, cfg, { password: cfg.remember ? cfg.password : '' }));
  // Redraw only when nothing is being typed into the settings (the dock redraws on every status change).
  const draw0 = draw; let drawT = null;
  function drawSafe() { const a = document.activeElement; if (a && /INPUT/.test(a.tagName) && app.contains(a)) { clearTimeout(drawT); drawT = setTimeout(drawSafe, 1000); return; } draw0(); }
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
