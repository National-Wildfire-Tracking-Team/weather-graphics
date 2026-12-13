/* Live Broadcast Control (Phase 2): broadcast sessions, Preview → Take Live / Update Live / Clear, OBS outputs,
   control transfer, history/rollback and audit. Every action is a server function (supabase/migrations) that checks
   role, session control and the expected session version; this UI only reflects what the server allows.
   Draft (editing) never changes the output: only Take Live / Update Live / Roll back / Clear do, after confirmation. */
(function () {
  const { h, toast } = NS.ui, C = NS.Cloud;
  const TYPES = [['general', 'General'], ['wildfire', 'Wildfire'], ['severe', 'Severe weather'], ['tropical', 'Hurricane / tropical'], ['evacuation', 'Evacuation'], ['breaking', 'Breaking news'], ['briefing', 'Official briefing']];
  const STATUS = { draft: ['Draft', ''], ready: ['Ready', 'ok'], live: ['LIVE', 'err'], interrupted: ['Interrupted', 'warn'], ended: ['Ended', ''], archived: ['Archived', ''] };
  // Categories whose graphics carry time-sensitive public-safety information: they get an expiry and a stale limit by default.
  const TIME_SENSITIVE = /safety|severe|tropical|breaking|evac|incident|wildfire/i;
  const L = NS.Live = { TIME_SENSITIVE };
  const fmtT = t => t ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—';
  const ago = t => { if (!t) return 'never'; const s = Math.round((Date.now() - new Date(t)) / 1000); return s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; };
  const b64 = blob => new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
  const hexToUrl = hex => { const s = hex.replace(/^\\x/, ''), u = new Uint8Array(s.length / 2); for (let i = 0; i < u.length; i++) u[i] = parseInt(s.substr(i * 2, 2), 16); return URL.createObjectURL(new Blob([u], { type: 'image/png' })); };
  L.outputUrl = (sessionId, token) => new URL('broadcast/output/' + sessionId, location.href.replace(/#.*$/, '').replace(/[^/]*$/, '')).href + '#t=' + token;
  // Sentinel Broadcast Mode (Phase 3 live map). Override with "sentinelUrl" in config.json (e.g. a deploy preview).
  L.sentinelBase = () => String(NS.config.sentinelUrl || 'https://app.nationalwildfiretrackingteam.org').replace(/\/+$/, '');
  L.sentinelControlUrl = sessionId => L.sentinelBase() + '/broadcast/control/' + encodeURIComponent(sessionId);
  /* End a session when the show is over (bc_end_session). Administrators and the session's producers (creator, assigned
     producer, controller or producer member) can end it without holding control. Returns true when it was ended. */
  L.canEnd = (x, members) => { const C = NS.Cloud; if (!x || ['ended', 'archived'].includes(x.status) || !C.signedIn()) return false;
    return C.can('admin') || (C.can('producer') && ([x.created_by, x.producer_id, x.controller_id].includes(C.user.id) || (members || []).some(m => m.user_id === C.user.id && m.session_role === 'producer'))); };
  L.endSession = async function (x) {
    const C = NS.Cloud, h = NS.ui.h;
    const ok = await NS.ui.dialog('End session', h('div', { style: 'max-width:500px' },
      h('p', {}, 'End "', h('b', {}, x.title), '" now that the broadcast is over?'),
      h('p', { class: 'hint' }, 'The live graphic is cleared, every OBS output for it (graphics and live map) goes blank and its URLs stop working, Producer Deck links stop publishing, and nothing more can be taken live. The remote-control dock on the OBS computer waits: you can move it to your next session (OBS links… → Use an OBS computer from an earlier session). The session stays in the list (read-only) so you can review it, archive it or delete it later.')),
      [{ label: 'Cancel', value: false }, { label: 'End session', value: true, danger: true }]);
    if (!ok) return false;
    const r = await C.client.rpc('bc_end_session', { p_session: x.id, p_expected_version: x.version });
    if (r.error) { NS.ui.toast(C.msg(r.error), 'err', 9000); return false; }
    NS.ui.toast('Session ended. OBS outputs for it have stopped.', 'ok'); return true;
  };
  /* The live map panel: Sentinel's map control, embedded here so this page is the one NWTT control center.
     Sentinel only lets this origin frame /broadcast/control/* (its broadcast-embed-headers edge function). The panel
     signs in with this page's session, passed by postMessage to Sentinel's exact origin only; it never refreshes the
     session itself, so this page sends the new tokens after every refresh. Built once per console and kept outside
     the parts that redraw, because moving an iframe in the page reloads it. */
  /* Field reporters panel: live previews of NWTT field reporters from the SRT relay (Larix → relay → here), for the
     producer to see who is live and pick the next shot. Not on air: OBS takes reporters from the relay over SRT.
     Each tile plays its reporter over WebRTC (WHEP) from the relay's HTTPS address, with the members-only preview
     login from gs_relay_preview(). An offline reporter is retried every few seconds; the list refreshes every minute.
     Built once per console and kept outside the parts that redraw, so videos don't restart. */
  L.reportersPanel = function () {
    const note = h('p', { class: 'hint', id: 'reportersNote' }, 'Loading field reporters…');
    const grid = h('div', { class: 'reportergrid', id: 'reporterGrid' });
    const box = h('section', { class: 'livecol', id: 'liveReporters', style: 'margin-bottom:12px' },
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' },
        h('h3', {}, 'Field reporters ', h('span', { class: 'tag' }, 'preview · not on air')),
        h('div', { class: 'row' }, h('a', { class: 'btn sm', id: 'reportersGuide', href: '#/obs/reporters', title: 'How reporters connect: phone → relay → OBS' }, 'How it works'),
          C.can('admin', 'producer') ? h('button', { class: 'btn sm', id: 'reportersManage', onclick: () => reportersDialog() }, 'Reporters…') : null,
          C.can('admin') ? h('button', { class: 'btn sm', id: 'relaySettings', onclick: () => relayDialog() }, 'Relay settings…') : null)), note, grid);
    const tiles = new Map(); let cfg = null, stopped = false, listTimer = null;
    const iceDone = pc => new Promise(res => { if (pc.iceGatheringState === 'complete') return res(); const t = setTimeout(res, 2500);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
    function makeTile(rep) {
      const video = h('video', { muted: true, autoplay: true, playsInline: true, style: 'width:100%;aspect-ratio:16/9;background:#05080c;border-radius:4px;display:block' });
      video.muted = true;
      const status = h('span', { class: 'tag', 'data-reporter-status': rep.name }, 'offline'), stats = h('span', { class: 'hint' }, '');
      const sound = h('button', { class: 'btn sm', title: 'Listen to this reporter (in this browser only)', onclick: () => { video.muted = !video.muted; sound.textContent = video.muted ? 'Unmute' : 'Mute'; } }, 'Unmute');
      const el = h('div', { class: 'reportertile', 'data-reporter': rep.name }, video,
        h('div', { class: 'row', style: 'justify-content:space-between;margin-top:6px' }, h('b', {}, rep.label || rep.name), status),
        h('div', { class: 'row', style: 'justify-content:space-between' }, stats, sound));
      const t = { rep, el, video, status, stats, pc: null, timer: null, statTimer: null, lastBytes: 0, lastAt: 0 };
      const set = (txt, cls) => { status.textContent = txt; status.className = 'tag ' + (cls || ''); status.dataset.state = txt; };
      const close = () => { clearInterval(t.statTimer); t.statTimer = null; if (t.pc) { try { t.pc.close(); } catch (e) {} } t.pc = null; video.srcObject = null; stats.textContent = ''; };
      const retry = ms => { clearTimeout(t.timer); if (!stopped) t.timer = setTimeout(connect, ms); };
      async function connect() {
        if (stopped || !cfg) return;
        close(); set('connecting…', 'warn');
        const pc = new RTCPeerConnection(); t.pc = pc;
        pc.addTransceiver('video', { direction: 'recvonly' }); pc.addTransceiver('audio', { direction: 'recvonly' });
        pc.ontrack = e => { if (!video.srcObject) video.srcObject = e.streams[0] || new MediaStream(); if (!e.streams[0]) video.srcObject.addTrack(e.track); };
        pc.onconnectionstatechange = () => {
          if (t.pc !== pc) return;
          if (pc.connectionState === 'connected') { set('LIVE', 'ok'); watchStats(pc); }
          if (['failed', 'closed'].includes(pc.connectionState)) { set('signal lost', 'err'); retry(3000); }
          if (pc.connectionState === 'disconnected') { set('unstable', 'warn'); setTimeout(() => { if (t.pc === pc && pc.connectionState === 'disconnected') { set('signal lost', 'err'); retry(1000); } }, 5000); }
        };
        try {
          await pc.setLocalDescription(await pc.createOffer()); await iceDone(pc);
          const res = await fetch(cfg.whep_base + '/' + encodeURIComponent(rep.name) + '/whep', { method: 'POST',
            headers: { 'Content-Type': 'application/sdp', Authorization: 'Basic ' + btoa(cfg.user + ':' + cfg.pass) }, body: pc.localDescription.sdp });
          if (t.pc !== pc) return;
          if (res.status === 404 || res.status === 400) { close(); set('offline'); return retry(6000); }   // not streaming right now
          if (res.status === 401 || res.status === 403) { close(); set('login refused', 'err'); return retry(60000); }
          if (!res.ok) { close(); set('relay error ' + res.status, 'err'); return retry(10000); }
          await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
        } catch (e) { if (t.pc === pc) { close(); set('relay unreachable', 'err'); retry(10000); } }
      }
      function watchStats(pc) {
        clearInterval(t.statTimer);
        t.statTimer = setInterval(async () => {
          if (t.pc !== pc) return clearInterval(t.statTimer);
          const rep2 = await pc.getStats(); let v = null; rep2.forEach(x => { if (x.type === 'inbound-rtp' && x.kind === 'video') v = x; });
          if (!v) return; const now = performance.now(), kbps = t.lastAt ? Math.round(((v.bytesReceived - t.lastBytes) * 8) / (now - t.lastAt)) : 0;
          t.lastBytes = v.bytesReceived; t.lastAt = now;
          stats.textContent = (v.frameWidth ? v.frameWidth + '×' + v.frameHeight + ' · ' : '') + (v.framesPerSecond ? Math.round(v.framesPerSecond) + ' fps · ' : '') + kbps + ' kbps';
          if (t.status.dataset.state === 'LIVE' && kbps < 300 && t.lastAt) set('LIVE · weak signal', 'warn'); else if (t.status.dataset.state === 'LIVE · weak signal' && kbps >= 300) set('LIVE', 'ok');
        }, 2000);
      }
      t.connect = connect; t.close = () => { clearTimeout(t.timer); close(); };
      return t;
    }
    /* Producers / admins: who may stream. Reporters ask to join from the join link (/reporter#j=…) on their phone; approve,
       rename or turn off their key here (gs_reporters_admin / gs_reporter_decide / gs_reporter_join_link). The relay asks
       Graphics Studio about every stream (relay-auth), so a change applies to the next connection at once. */
    async function reportersDialog() {
      const body = h('div', { id: 'reportersDlg' }, h('p', { class: 'hint' }, 'Loading…'));
      const fmt = t => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      const call = async (fn, args) => { const r = await C.client.rpc(fn, args); if (r.error) { toast(C.msg(r.error), 'err'); return null; } return r.data ?? true; };
      async function draw() {
        const d = await call('gs_reporters_admin'); if (!d) return;
        const link = location.origin + '/reporter#j=' + d.join_code, qr = h('div', { class: 'rp-qr', id: 'joinQr' });
        const act = (label, fn, cls, id) => h('button', { class: 'btn sm ' + (cls || ''), id, onclick: async () => { if (await fn() !== null) { draw(); loadList(); } } }, label);
        const items = d.reporters.map(r => h('div', { class: 'rp-item', 'data-status': r.status, 'data-stream': r.stream_name },
          h('div', {}, h('b', {}, r.label), ' ', h('span', { class: 'tag ' + (r.status === 'approved' ? 'ok' : r.status === 'pending' ? 'warn' : 'err') }, r.status === 'pending' ? 'waiting' : r.status === 'approved' ? 'can stream' : 'turned off'),
            h('div', { class: 'hint' }, h('code', {}, r.stream_name), r.contact ? ' · ' + r.contact : '', ' · ', r.legacy ? 'added by the relay admin' : 'asked ' + fmt(r.created_at), r.last_publish ? ' · last live ' + fmt(r.last_publish) : '')),
          h('div', { class: 'row' },
            r.status !== 'approved' ? act(r.status === 'pending' ? 'Approve' : 'Turn on', () => call('gs_reporter_decide', { p_id: r.id, p_status: 'approved' }), 'primary', 'approve-' + r.stream_name) : null,
            r.status === 'approved' ? act('Rename', async () => { const n = prompt('Name shown to producers', r.label); return n && n.trim() ? call('gs_reporter_decide', { p_id: r.id, p_status: 'approved', p_label: n.trim() }) : null; }, '', 'rename-' + r.stream_name) : null,
            r.status === 'approved' ? act('Turn off', () => confirm('Turn off ' + r.label + '\'s stream key? Their phone can no longer go live (a stream already running continues until it drops).') ? call('gs_reporter_decide', { p_id: r.id, p_status: 'revoked' }) : null, 'danger', 'revoke-' + r.stream_name) : null,
            r.status !== 'approved' ? act(r.status === 'pending' ? 'Decline' : 'Delete', () => confirm((r.status === 'pending' ? 'Decline ' : 'Delete ') + r.label + '?') ? call('gs_reporter_decide', { p_id: r.id, p_status: 'deleted' }) : null, '', 'decline-' + r.stream_name) : null)));
        body.replaceChildren(...[
          !d.larix_ready ? h('p', { class: 'hint', id: 'larixNotReady', style: 'color:#F5A13A' }, 'An administrator still needs to enter the relay\'s SRT address and passphrase (Relay settings…). Until then approved phones can\'t set up Larix.') : null,
          h('h4', {}, 'Join link'),
          h('p', { class: 'hint' }, 'Send this to a new reporter (text or email), or let them scan the code. They type their name on their phone and wait for you to approve them here. No account needed.'),
          h('div', { class: 'row', style: 'align-items:flex-start;gap:12px' }, qr, h('div', { style: 'flex:1;min-width:0' },
            h('code', { id: 'joinLink', style: 'word-break:break-all;display:block;margin-bottom:8px' }, link),
            h('div', { class: 'row' },
              h('button', { class: 'btn sm', id: 'joinCopy', onclick: () => navigator.clipboard.writeText(link).then(() => toast('Join link copied.', 'ok')) }, 'Copy link'),
              act(d.join_open ? 'Close sign-ups' : 'Open sign-ups', () => call('gs_reporter_join_link', { p_open: !d.join_open }), '', 'joinToggle'),
              act('New link', () => confirm('Make a new join link? The old link stops working (people already approved keep streaming).') ? call('gs_reporter_join_link', { p_rotate: true }) : null, '', 'joinRotate')),
            h('p', { class: 'hint', id: 'joinState' }, d.join_open ? 'Sign-ups are open.' : 'Sign-ups are closed: the link shows "closed" until you open them.'))),
          h('h4', {}, 'Reporters ', h('span', { class: 'hint' }, d.reporters.filter(r => r.status === 'pending').length + ' waiting')),
          items.length ? h('div', { class: 'rp-list', id: 'reporterList' }, items) : h('p', { class: 'hint' }, 'No reporters yet.')].filter(Boolean));
        if (d.join_open) NS.qr(link, 160).then(img => qr.replaceChildren(img)).catch(() => {});
      }
      NS.ui.dialog('Field reporters', body, [{ label: 'Done', primary: true }], { width: 'min(640px, 94vw)' });
      draw();
    }
    /* Administrators: relay address, preview login (gs_set_relay_config) and what approved phones need for Larix: the relay's SRT
       address and passphrase (gs_set_relay_srt). Empty password / passphrase keeps the current one. */
    async function relayDialog() {
      const cur = (await C.client.rpc('gs_reporters_admin')).data || {};
      const inp = (id, v, ph, type) => h('input', { id, type: type || 'text', value: v || '', placeholder: ph || '', autocomplete: 'off', style: 'width:100%' });
      const base = inp('relayBase', (cfg && cfg.whep_base) || 'https://relay.nationalwildfiretrackingteam.org', 'https://relay.example.org');
      const user = inp('relayUser', cfg && cfg.user, 'preview user');
      const pass = inp('relayPass', '', cfg ? 'leave empty to keep the current password' : 'at least 16 characters', 'password');
      const srtHost = inp('relaySrtHost', cur.srt_host || 'relay.nationalwildfiretrackingteam.org', 'relay.example.org');
      const srtPort = inp('relaySrtPort', String(cur.srt_port || 8890), '8890');
      const srtPass = inp('relaySrtPass', '', cur.has_passphrase ? 'leave empty to keep the current passphrase' : 'the relay\'s SRT passphrase (10-79 characters)', 'password');
      const msg = h('p', { class: 'hint', id: 'relayMsg', role: 'status' }, '');
      const lab = (t, el, hint) => h('label', { style: 'display:block;margin-bottom:10px' }, h('b', {}, t), el, hint ? h('span', { class: 'hint' }, hint) : null);
      NS.ui.dialog('Field reporter relay', h('div', {},
        h('p', { class: 'hint' }, 'The relay logins come from whoever runs the relay server. The preview login lets signed-in team members watch reporters here; phones and OBS use their own logins. ', h('a', { href: '#/obs/reporters' }, 'Field Reporters guide')),
        lab('Relay address', base), lab('Preview user', user), lab('Preview password', pass),
        h('h4', {}, 'For reporters\' phones (Larix)'),
        lab('SRT address', srtHost, 'The relay\'s name or IP, without srt://'), lab('SRT port', srtPort), lab('SRT passphrase', srtPass, 'Encryption passphrase the relay was deployed with. Approved phones get it in their Larix setup.'),
        h('p', { class: 'hint' }, 'Reporters are managed under Reporters… (join link + approval); there is no list to type here any more.'), msg), [
        { label: 'Cancel' },
        { label: 'Save', primary: true, onclick: async () => {
          const host = srtHost.value.trim().toLowerCase().replace(/^srt:\/\//, ''), port = +srtPort.value;
          if (!/^[a-z0-9.-]+$/.test(host)) { msg.textContent = 'SRT address: a host name or IP, like relay.example.org.'; return false; }
          if (!(port >= 1 && port <= 65535)) { msg.textContent = 'SRT port must be a number (usually 8890).'; return false; }
          if (srtPass.value && (srtPass.value.length < 10 || srtPass.value.length > 79 || /[\s'"\\]/.test(srtPass.value))) { msg.textContent = 'SRT passphrase: 10-79 characters, no spaces, quotes or backslashes.'; return false; }
          if (!srtPass.value && !cur.has_passphrase) { msg.textContent = 'Enter the SRT passphrase (phones need it to connect).'; return false; }
          const pw = pass.value || (cfg && cfg.pass) || '';
          if (!/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(base.value.trim().replace(/\/+$/, ''))) { msg.textContent = 'Relay address must look like https://relay.example.org (no path).'; return false; }
          if (!/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(user.value.trim())) { msg.textContent = 'Preview user: 3-32 characters, a-z, 0-9 and dashes.'; return false; }
          if (pw.length < 16 || pw.length > 200) { msg.textContent = 'Preview password must be 16-200 characters.'; return false; }
          msg.textContent = 'Saving…';
          const r = await C.client.rpc('gs_set_relay_config', { p_whep_base: base.value.trim().replace(/\/+$/, ''), p_preview_user: user.value.trim(), p_preview_pass: pw, p_reporters: [] });
          if (r.error) { msg.textContent = C.msg(r.error); return false; }
          const r2 = await C.client.rpc('gs_set_relay_srt', { p_host: host, p_port: port, p_passphrase: srtPass.value, p_latency_ms: cur.srt_latency_ms || 2000 });
          if (r2.error) { msg.textContent = C.msg(r2.error); return false; }
          toast('Relay settings saved.', 'ok'); cfg = null; loadList(); return true;
        } }], { width: 'min(560px, 94vw)' });
    }
    async function loadList() {
      if (stopped) return;
      const r = await C.client.rpc('gs_relay_preview');
      if (stopped) return;
      if (r.error) { note.textContent = /gs_relay_preview|schema cache|function/i.test(r.error.message || '') ? 'Field reporter previews are not set up yet.' : C.msg(r.error); return; }
      if (!r.data) { note.textContent = 'Field reporter relay not configured yet (an administrator sets it after deploying the relay).'; return; }
      const changed = !cfg || cfg.whep_base !== r.data.whep_base || cfg.user !== r.data.user || cfg.pass !== r.data.pass; cfg = r.data;
      note.textContent = cfg.reporters.length ? 'Live previews from the field (about a second behind). Unmute to listen. OBS takes reporters from the relay, not from here.' : 'No field reporters yet. ' + (C.can('admin', 'producer') ? 'Open Reporters… and send the join link to a reporter.' : 'A producer adds them (Reporters…).');
      if (C.can('admin', 'producer')) C.client.rpc('gs_reporters_admin').then(a => { const n = a.data ? a.data.reporters.filter(x => x.status === 'pending').length : 0, b = box.querySelector('#reportersManage');
        if (b) { b.textContent = n ? 'Reporters… (' + n + ' waiting)' : 'Reporters…'; b.classList.toggle('primary', !!n); } }).catch(() => {});
      const names = new Set(cfg.reporters.map(x => x.name));
      for (const [n, t] of tiles) if (!names.has(n)) { t.close(); t.el.remove(); tiles.delete(n); }
      for (const rep of cfg.reporters) {
        let t = tiles.get(rep.name);
        if (!t) { t = makeTile(rep); tiles.set(rep.name, t); grid.append(t.el); t.connect(); }
        else if (changed) t.connect();
      }
    }
    loadList(); listTimer = setInterval(loadList, 60000);
    return { box, dispose: () => { stopped = true; clearInterval(listTimer); tiles.forEach(t => t.close()); } };
  };

  L.mapPanel = function (sessionId) {
    const origin = new URL(L.sentinelBase()).origin;
    const frame = h('iframe', { id: 'liveMapFrame', title: 'Live map control (Sentinel)', src: L.sentinelControlUrl(sessionId) + '?embed=1', allow: 'clipboard-write; fullscreen',
      style: 'width:100%;height:880px;border:0;border-radius:var(--radius-sm);background:#0C1119;display:block' });
    const send = async () => {
      if (!frame.contentWindow) return;
      const { data } = await C.client.auth.getSession();
      const s = data && data.session;
      frame.contentWindow.postMessage(s ? { type: 'nwtt-map:session', access_token: s.access_token, refresh_token: s.refresh_token } : { type: 'nwtt-map:signout' }, origin);
    };
    const onMsg = e => { if (e.origin === origin && e.source === frame.contentWindow && e.data && e.data.type === 'nwtt-map:ready') send(); };
    window.addEventListener('message', onMsg);
    const sub = C.client.auth.onAuthStateChange(ev => { if (['SIGNED_IN', 'TOKEN_REFRESHED', 'SIGNED_OUT', 'USER_UPDATED'].includes(ev)) send(); });
    const box = h('section', { class: 'livecol', id: 'liveMap', style: 'margin-bottom:12px' },
      h('h3', {}, 'Live map ', h('span', { class: 'tag' }, 'Sentinel')),
      h('p', { class: 'hint' }, 'Build the map in its private preview, then Take Live. Map OBS outputs are created in this panel (Browser Source, 1920×1080).'), frame);
    return { box, dispose: () => { window.removeEventListener('message', onMsg); sub && sub.data && sub.data.subscription.unsubscribe(); } };
  };

  /* Render a project with the existing export engine into the exact 1920×1080 PNG that will air. */
  L.renderForLive = async function (p) {
    const overlay = !!p.canvas.bg.transparent;
    if (Math.abs(p.canvas.w / p.canvas.h - 16 / 9) > 0.01) throw new Error('Live graphics must be 16:9 (this one is ' + p.canvas.w + '×' + p.canvas.h + '). Create a 1920×1080 variant first.');
    const r = await NS.Export.render(p, NS.Export.targetOptions(p, overlay ? 'obs' : 'obs-full'));
    if (r.w !== 1920 || r.h !== 1080) throw new Error('Rendered ' + r.w + '×' + r.h + ', expected 1920×1080.');
    return { blob: r.blob, overlay, warnings: r.warnings, info: r.info };
  };
  /* Defaults for expiry / stale limit / source from the project's own fields. */
  L.liveDefaults = function (p) {
    const f = p.fields || {}, sensitive = TIME_SENSITIVE.test((p.category || '') + ' ' + (p.templateId || '')) || !!f.asOf;
    const t = f.asOf || f.validTime || f.advisoryTime || '';
    return { sensitive, expiresMin: sensitive ? 60 : 0, staleAfter: sensitive ? 300 : 0, source: typeof f.source === 'string' && !NS.Export.PLACEHOLDER.test(f.source) ? f.source : '', sourceTime: t ? new Date(t).toISOString() : '' };
  };

  /* Preview dialog: options, readiness confirmation, render, upload. Returns the new revision or null. */
  L.previewDialog = async function (p, session, cloudProject) {
    const d = L.liveDefaults(p), issues = NS.Export.readiness(p);
    const tr = h('select', { 'aria-label': 'Transition', id: 'pvTransition' }, h('option', { value: 'fade' }, 'Fade in / fade out (default)'), h('option', { value: 'cut' }, 'Immediate cut'));
    const ex = h('select', { 'aria-label': 'Expires', id: 'pvExpires' }, [[0, 'Does not expire'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [720, '12 hours'], [1440, '24 hours']].map(([v, l]) => h('option', { value: v, selected: v === d.expiresMin }, l)));
    const st = h('select', { 'aria-label': 'Hide if output loses contact', id: 'pvStale' }, [[0, 'Keep showing (holding cards only)'], [60, 'after 1 minute'], [300, 'after 5 minutes'], [900, 'after 15 minutes']].map(([v, l]) => h('option', { value: v, selected: v === d.staleAfter }, l)));
    const src = h('input', { type: 'text', value: d.source, placeholder: 'e.g. CAL FIRE incident page', 'aria-label': 'Source', id: 'pvSource', style: 'width:100%' });
    const stime = h('input', { type: 'datetime-local', 'aria-label': 'Source time', id: 'pvSourceTime', value: d.sourceTime ? new Date(new Date(d.sourceTime).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' });
    const warn = h('div', {}, issues.length ? h('div', { class: 'tag warn', style: 'display:block;white-space:normal' }, h('b', {}, 'Not ready to air: '), issues.join(' ')) : null,
      d.sensitive ? h('p', { class: 'hint' }, 'Time-sensitive graphic: it should expire, and the OBS output hides it if it loses contact with the studio, so outdated warnings or evacuation information are never shown as current.') : null);
    const row = (l, c) => h('div', { class: 'prop' }, h('label', {}, l), h('div', { class: 'ctl' }, c));
    const ok = await NS.ui.dialog('Send to preview — ' + session.title, h('div', { style: 'width:560px;max-width:86vw' }, h('p', {}, 'Renders "' + p.name + '" at 1920×1080 and puts it in this session\'s ', h('b', {}, 'Preview'), '. Nothing changes on air until a producer clicks Take Live / Update Live.'),
      row('Transition', tr), row('Expires', ex), row('If output loses contact', st), row('Source', src), row('Source time', stime), warn),
      [{ label: 'Cancel', value: false }, { label: issues.length ? 'Preview anyway' : 'Preview', value: true, primary: !issues.length, danger: !!issues.length }]);
    if (!ok) return null;
    toast('Rendering 1920×1080…');
    const out = await L.renderForLive(p);
    const exp = +ex.value ? new Date(Date.now() + ex.value * 60000).toISOString() : null;
    const r = await C.client.rpc('bc_create_preview', { p_session: session.id, p_name: p.name, p_png_base64: await b64(out.blob), p_overlay: out.overlay, p_project: cloudProject ? cloudProject.id : null, p_project_version: cloudProject ? cloudProject.version : null,
      p_category: p.category || null, p_transition: tr.value, p_expires_at: exp, p_stale_after_s: +st.value || null, p_source: src.value || null, p_source_time: stime.value ? new Date(stime.value).toISOString() : null });
    if (r.error) throw r.error;
    toast('In preview. Review it, then Take Live.', 'ok'); return r.data;
  };

  /* From the editor: pick a session and send the open project to its preview. */
  L.sendFromEditor = async function (p) {
    if (!C.signedIn()) { toast('Sign in to the shared cloud to send graphics to a broadcast.', 'err'); return; }
    const r = await C.client.from('broadcast_sessions').select('id,title,status,version').in('status', ['draft', 'ready', 'live', 'interrupted']).order('updated_at', { ascending: false });
    if (r.error || !r.data.length) { toast(r.error ? C.msg(r.error) : 'No open broadcast sessions you are assigned to.', 'err'); return; }
    const sel = h('select', { 'aria-label': 'Session', id: 'sendSession' }, r.data.map(s => h('option', { value: s.id }, s.title + ' · ' + STATUS[s.status][0])));
    const go = await NS.ui.dialog('Send to Live Broadcast Control', h('div', {}, h('p', {}, 'Choose the broadcast session.'), sel, p.cloud ? null : h('p', { class: 'hint' }, 'This project is only in this browser. Producers can preview it; Graphics Editors must share it and get it approved first.')), [{ label: 'Cancel', value: false }, { label: 'Continue', value: true, primary: true }]);
    if (!go) return;
    try { const s = r.data.find(x => x.id === sel.value); const rev = await L.previewDialog(p, s, p.cloud ? { id: p.cloud.id, version: p.cloud.version } : null); if (rev) location.hash = '#/live/' + s.id + '/graphics'; } catch (e) { toast(C.msg(e), 'err', 9000); }
  };

  /* ---------- incident → graphic (verified sources only) ---------- */
  /* Fields for the NWTT Wildfire Fact Panel from an incident cluster. Uses agency records only (NIFC, CAL FIRE, NWS, Cal OES,
     IPAWS archive); social posts are never used. Every value names its source; asOf is the source record's own update time. */
  L.incidentFacts = function (c) {
    const I = NS.Incidents, name = id => (I.srcById(id) || {}).short || id;
    const fires = (c.fires || []).filter(f => f.src === 'wfigs' || f.src === 'calfire');
    const best = fires.find(f => f.src === 'calfire' && f.acres != null) || fires.find(f => f.acres != null) || fires[0] || (c.fires || []).find(f => f.src === 'inciweb');
    const evac = (c.evac || []).filter(e => ['nws-evac', 'caloes', 'ipaws'].includes(e.src));
    const evLine = evac.length ? evac.slice(0, 2).map(e => I.evacVerb(e) + ' (' + name(e.src) + (e.src === 'ipaws' ? ' archive, delayed' : '') + ')').join('; ') : '[Orders / warnings, or "None reported"]';
    const used = [...new Set([best && best.src, ...evac.slice(0, 2).map(e => e.src)].filter(Boolean))].map(name);
    const t = best && (best.updated || best.start);
    return {
      fields: { fireName: (c.name || '[FIRE NAME]').replace(/\s+(fire|complex)$/i, m => m.toUpperCase()), acres: best && best.acres != null ? I.fmt.acres(best.acres) + ' (' + name(best.src) + ')' : '[acres, as reported]',
        containment: best && best.contained != null ? best.contained + '% (' + name(best.src) + ')' : '[% contained, or "Not reported"]',
        location: [c.county && c.county + ' County', c.state].filter(Boolean).join(', ') || '[County, State]', evac: evLine,
        asOf: t ? new Date(t - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '', source: used.join(' / ') || '[AGENCY]' },
      sourceTime: t || null, sources: used, ipaws: evac.some(e => e.src === 'ipaws') };
  };
  L.incidentGraphic = async function (c) {
    const t = NS.Templates.list.find(x => x.id === 'nwtt-wildfire-facts'), brand = await NS.getBrand(), p = await NS.Templates.instantiate(t, brand);
    const f = L.incidentFacts(c); Object.assign(p.fields, f.fields);
    p.name = (c.name || 'Incident') + ' — live facts'; p.incidentRef = { key: c.key, name: c.name, sources: f.sources, sourceTime: f.sourceTime };
    await NS.App.createProject(p);
    toast('Check every value against the agency source before sending it to preview.' + (f.ipaws ? ' IPAWS evacuation messages come from a delayed archive, not a real-time feed.' : ''), 'ok', 9000);
  };
  L.incidentSession = async function (c) {
    if (!C.signedIn() || !C.can('admin', 'producer')) { toast('Only producers can start broadcast sessions (sign in first).', 'err'); return; }
    const r = await C.client.rpc('bc_create_session', { p_title: (c.name || 'Incident') + ' coverage', p_type: 'wildfire', p_incident_name: c.name, p_incident_ref: { key: c.key, name: c.name, state: c.state || null, sources: (c.sources || []).filter(s => s !== 'social') } });
    if (r.error) { toast(C.msg(r.error), 'err'); return; } location.hash = '#/live/' + r.data.id;
  };

  /* ---------- fallback package: holding cards as PNG (no time-sensitive content) ---------- */
  L.fallbackPack = async function () {
    const brand = await NS.getBrand(); let n = 0;
    for (const id of ['nwtt-starting-soon', 'nwtt-technical', 'nwtt-ending']) {
      const p = await NS.Templates.instantiate(NS.Templates.list.find(t => t.id === id), brand); p.fields.subtitle = p.fields.subtitle === '[Coverage title]' ? 'NWTT live coverage' : p.fields.subtitle;
      const r = await NS.Export.render(p, NS.Export.targetOptions(p, 'obs-full')); NS.Export.download(r.blob, NS.Export.fileName(p, r)); n++;
    }
    toast(n + ' fallback holding cards downloaded. In OBS, keep them in scenes 00, 09 and 10.', 'ok');
  };

  /* ---------- views ---------- */
  L.view = async function (arg) {
    if (arg) return sessionView(arg);
    const root = h('div', { class: 'live' }, h('h1', {}, 'Live Map'), h('p', { class: 'sub' }, 'One session per broadcast. Inside a session you set up the map in a private preview, take it live, and OBS shows whatever is live. OBS still does the scene switching and streaming.'),
      h('ol', { class: 'livesteps', id: 'liveSteps' }, [['Create a session', 'Below: give the broadcast a title and pick its type.'], ['Set up the map', 'In the session\'s Live Map: region, radar, warnings. Nothing you do there is on air yet.'], ['Take it live', 'Press TAKE LIVE in the Live Map, or from the Producer Deck on a tablet.'], ['Add it to OBS', 'Make an OBS map output in the session and paste its URL into an OBS Browser Source.']].map(([t, d], i) => h('li', {}, h('b', {}, (i + 1) + '. ' + t), h('span', {}, d)))));
    if (!C.signedIn()) { root.append(h('div', { class: 'empty', id: 'liveSignin' }, C.status === 'off' ? 'The Live Map and Live Broadcast Control need the shared cloud (config.json → supabase). Until then, use Export → OBS Studio (Phase 1 PNG workflow).' : C.status === 'offline' ? 'The shared cloud is unreachable. OBS outputs keep showing the last approved graphic unless it is time-sensitive and goes stale. Use the PNG fallback if needed.' : 'Sign in to run or watch broadcast sessions.', ' ', C.status === 'signedout' ? h('button', { class: 'btn primary', onclick: () => C.signInDialog() }, 'Sign in') : null)); root.append(h('div', { class: 'btnrow' }, h('button', { class: 'btn', onclick: L.fallbackPack }, 'Download fallback holding cards (PNG)'))); return root; }
    const r = await C.client.from('broadcast_sessions').select('*').order('updated_at', { ascending: false }).limit(100);
    if (r.error) { root.append(h('div', { class: 'tag err' }, C.msg(r.error))); return root; }
    root.append(h('div', { class: 'hlcard', id: 'scenesCard', style: 'display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 14px;margin:10px 0 4px' },
      h('a', { class: 'btn primary', href: '#/scenes', id: 'openScenes' }, 'OBS Scene Designer'),
      h('span', { class: 'hint', style: 'flex:1;min-width:240px' }, 'Lay out OBS scenes: cameras, the live map, live graphics, reporter feeds, text boxes, lower thirds, clocks and logos on a 16:9 frame. Then send them to a session\'s OBS computer, where the broadcaster confirms.')));
    if (C.can('admin', 'producer')) {
      const title = h('input', { type: 'text', id: 'newSessionTitle', placeholder: 'e.g. Evening severe weather', style: 'min-width:280px' }), type = h('select', { id: 'newSessionType', 'aria-label': 'Broadcast type' }, TYPES.map(([v, l]) => h('option', { value: v }, l)));
      const inc = h('input', { type: 'text', id: 'newSessionIncident', placeholder: 'Incident name (optional)' }), bc = h('select', { id: 'newSessionBroadcaster', 'aria-label': 'Assigned broadcaster' }, h('option', { value: '' }, '— nobody yet —'), [...NS.CloudProjects.members.values()].filter(m => m.active && ['broadcaster', 'producer', 'admin'].includes(m.role)).map(m => h('option', { value: m.user_id }, (m.display_name || m.email) + ' (' + C.ROLE_LABEL[m.role] + ')')));
      const fld = (l, c) => h('label', { class: 'fld' }, h('span', {}, l), c);
      root.append(h('h2', {}, 'New broadcast session'), h('div', { class: 'row', style: 'align-items:flex-end' }, fld('Title', title), fld('Type (picks the Deck layout)', type), fld('Incident (optional)', inc), fld('Broadcaster (optional)', bc), h('button', { class: 'btn primary', id: 'createSession', onclick: async () => {
        if (!title.value.trim()) return toast('Give the broadcast a title.', 'err');
        const x = await C.client.rpc('bc_create_session', { p_title: title.value, p_type: type.value, p_incident_name: inc.value || null, p_broadcaster: bc.value || null });
        x.error ? toast(C.msg(x.error), 'err') : (location.hash = '#/live/' + x.data.id); } }, 'Create session')));
    }
    /* Delete: administrators, or the producer who created the session / is its producer. The server (bc_delete_session)
       makes the real check and refuses while the session or its live map is on air. */
    const canDelete = x => C.can('admin') || (C.can('producer') && [x.created_by, x.producer_id].includes(C.user.id));
    const deleteBtn = x => {
      const onAir = ['live', 'interrupted'].includes(x.status);
      return h('button', { class: 'btn sm danger', 'data-delete-session': x.id, disabled: onAir, title: onAir ? 'This session is on air. End it first, then delete it.' : 'Delete this session',
        onclick: async () => {
          const ok = await NS.ui.dialog('Delete session', h('div', { style: 'max-width:500px' },
            h('p', {}, 'Delete "', h('b', {}, x.title), '" for everyone? This cannot be undone.'),
            h('p', { class: 'hint' }, 'Its live map, preview, members, graphics history and every OBS output URL and Producer Deck link for it stop working. Graphics Studio projects, map presets, Deck layouts and OBS scene layouts are kept. The deletion is recorded in the activity log.')),
            [{ label: 'Cancel', value: false }, { label: 'Delete session', value: true, danger: true }]);
          if (!ok) return;
          const d = await C.client.rpc('bc_delete_session', { p_session: x.id, p_expected_version: x.version });
          if (d.error) { toast(C.msg(d.error), 'err', 9000); return; }
          toast('Session deleted.', 'ok'); NS.App.render();
        } }, 'Delete');
    };
    root.append(h('h2', {}, 'Sessions'), r.data.length ? h('table', { class: 't', id: 'sessionList' }, h('thead', {}, h('tr', {}, ['Session', 'Type', 'Status', 'Controller', 'On air', 'Updated', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, r.data.map(s => h('tr', {}, h('td', {}, h('b', {}, s.title), s.incident_name ? h('div', { class: 'hint' }, s.incident_name) : null), h('td', {}, (TYPES.find(t => t[0] === s.broadcast_type) || [0, s.broadcast_type])[1]),
        h('td', {}, h('span', { class: 'tag ' + STATUS[s.status][1] }, STATUS[s.status][0])), h('td', {}, NS.CloudProjects.who(s.controller_id)), h('td', {}, s.live_revision_id ? 'graphic live' : '—'), h('td', {}, NS.ui.fmtDate(Date.parse(s.updated_at))),
        h('td', {}, h('a', { class: 'btn sm primary', href: '#/live/' + s.id, 'data-open-map': s.id }, 'Live Map'), ' ', h('a', { class: 'btn sm', href: '#/live/' + s.id + '/graphics', 'data-open-graphics': s.id }, 'Graphics'), ' ', h('a', { class: 'btn sm', href: '#/live/' + s.id + '/scenes', 'data-open-scenes': s.id }, 'OBS scenes'), L.canEnd(s) ? [' ', h('button', { class: 'btn sm danger', 'data-end-session': s.id, title: 'End this broadcast: OBS outputs stop and nothing more can go live', onclick: async () => { if (await L.endSession(s)) NS.App.render(); } }, 'End')] : null, canDelete(s) ? [' ', deleteBtn(s)] : null))))) : h('div', { class: 'empty' }, C.can('admin', 'producer') ? 'No sessions yet. Create one above to start a broadcast.' : 'No sessions yet. A producer creates one for each broadcast; it shows up here.'),
      h('div', { class: 'btnrow', style: 'margin-top:14px' }, h('button', { class: 'btn', onclick: L.fallbackPack }, 'Download fallback holding cards (PNG)')));
    return root;
  };

  async function sessionView(id) {
    const root = h('div', {}), lower = h('div', {}), imgs = new Map(); let S = null, busy = false, lastOk = 0, rtState = 'connecting', disposed = false, chan = null;
    const conn = h('span', { class: 'tag', id: 'liveConn' }, 'connecting…');
    const state = { session: null, revisions: [], events: [], outputs: [], audit: [] };
    const img = async rid => { if (!rid) return null; if (imgs.has(rid)) return imgs.get(rid); const r = await C.client.from('render_images').select('png').eq('revision_id', rid).single(); const u = r.error ? null : hexToUrl(r.data.png); imgs.set(rid, u); return u; };
    let loadSeq = 0;
    /* Overlapping refreshes can finish out of order: only the newest request may apply, and a session row older than
       the one already shown (lower version) is never applied, so the console cannot slip back to a stale state. */
    // Phase 3 adds output_tokens.scope ('graphics' | 'map'); fall back to the Phase 2 columns where it is not there yet.
    const OUT_COLS = 'id,label,created_by,created_at,expires_at,revoked_at,last_seen_at,last_rendered_seq,last_status';
    async function loadOutputs() {
      const q = cols => C.client.from('output_tokens').select(cols).eq('session_id', id).order('created_at', { ascending: false });
      const r = await q(OUT_COLS + ',scope');
      return r.error && /scope/.test(r.error.message || '') ? q(OUT_COLS) : r;
    }
    async function load() {
      const my = ++loadSeq;
      const [s, rv, ev, out, au] = await Promise.all([
        C.client.from('broadcast_sessions').select('*').eq('id', id).maybeSingle(),
        C.client.from('broadcast_revisions').select('*').eq('session_id', id).order('id', { ascending: false }).limit(40),
        C.client.from('live_events').select('*').eq('session_id', id).order('seq', { ascending: false }).limit(40),
        loadOutputs(),
        C.client.from('audit_log').select('*').eq('session_id', id).order('at', { ascending: false }).limit(60)]);
      const err = [s, rv, ev, au].find(x => x.error); if (err) throw err.error;
      if (!s.data) throw new Error('Session not found, or you are not assigned to it.');
      if (my !== loadSeq || (state.session && s.data.version < state.session.version)) return false;
      Object.assign(state, { session: s.data, revisions: rv.data, events: ev.data, outputs: out.error ? [] : out.data, audit: au.data }); S = s.data; lastOk = Date.now();
    }
    let pending = null; const refresh = () => { clearTimeout(pending); pending = setTimeout(async () => { try { await load(); await draw(); } catch (e) { setConn(); } }, 250); };
    const setConn = () => { const age = (Date.now() - lastOk) / 1000; const cls = rtState === 'SUBSCRIBED' && age < 30 ? 'ok' : age < 60 ? 'warn' : 'err';
      conn.className = 'tag ' + cls; conn.textContent = (rtState === 'SUBSCRIBED' ? 'Realtime connected' : rtState === 'connecting' ? 'Connecting…' : 'Reconnecting (polling)') + ' · state ' + (lastOk ? Math.round(age) + ' s old' : 'not loaded'); conn.dataset.state = cls; };
    const isCtl = () => S && S.controller_id === C.user.id, ended = () => S && ['ended', 'archived'].includes(S.status);
    async function act(label, fn, confirm) {
      if (busy) return; if (confirm && !(await NS.ui.dialog(confirm.title, confirm.body, [{ label: 'Cancel', value: false }, { label: confirm.ok, value: true, primary: !confirm.danger, danger: !!confirm.danger }]))) return;
      busy = true; try { const r = await fn(); if (r && r.error) throw r.error; toast(label, 'ok'); } catch (e) { toast(C.msg(e), 'err', 9000); } finally { busy = false; await load().catch(() => {}); await draw(); }
    }
    const rev = rid => state.revisions.find(r => r.id === rid);
    const expiry = r => !r || !r.expires_at ? 'does not expire' : new Date(r.expires_at) <= new Date() ? 'EXPIRED' : 'expires ' + fmtT(r.expires_at) + ' (' + Math.max(0, Math.round((new Date(r.expires_at) - Date.now()) / 60000)) + ' min)';
    const meta = r => h('div', { class: 'hint' }, [r.overlay ? 'Transparent overlay' : 'Full-screen', r.transition === 'cut' ? 'cut' : 'fade', expiry(r), r.stale_after_s ? 'hides after ' + Math.round(r.stale_after_s / 60) + ' min without contact' : null, r.source ? 'Source: ' + r.source + (r.source_time ? ' (' + NS.ui.fmtDate(Date.parse(r.source_time)) + ')' : '') : 'no source line'].filter(Boolean).join(' · '));
    const frame = (url, cls, id) => h('div', { class: 'livepic checker ' + (cls || ''), id }, url ? h('img', { src: url, alt: '' }) : h('div', { class: 'hint', style: 'padding:40px;text-align:center' }, 'Nothing'));

    async function draw() {
      if (disposed) return;
      const s = state.session, live = rev(s.live_revision_id), pv = rev(s.preview_revision_id), canCtl = isCtl() && !ended();
      const liveUrl = await img(s.live_revision_id), pvUrl = await img(s.preview_revision_id);
      const lastEv = state.events[0];
      // header
      const head = h('div', { class: 'livehead' }, h('a', { class: 'btn sm', href: '#/live' }, '← Sessions'), h('a', { class: 'btn sm primary', href: '#/live/' + id, id: 'openLiveMap' }, 'Live Map'), h('a', { class: 'btn sm', href: '#/live/' + id + '/scenes', id: 'openScenesSession' }, 'OBS scenes'), h('h1', { style: 'margin:0' }, s.title + ' — graphics'), h('span', { class: 'tag ' + STATUS[s.status][1], id: 'liveStatus' }, STATUS[s.status][0]), conn,
        h('span', { class: 'hint' }, 'Controller: ', h('b', { id: 'liveController' }, CP().who(s.controller_id)), isCtl() ? ' (you)' : ''), h('span', { class: 'hint', id: 'liveVersion' }, 'v' + s.version + ' · seq ' + s.live_seq));
      if (s.incident_name) head.append(h('span', { class: 'tag' }, 'Incident: ' + s.incident_name));
      // three states
      const draft = h('div', { class: 'livecol' }, h('h3', {}, '1 · Draft'), h('p', { class: 'hint' }, 'Edit graphics in Graphics Studio. Editing never changes what is on air.'));
      if (!ended()) draft.append(await graphicPicker());
      const preview = h('div', { class: 'livecol' }, h('h3', {}, '2 · Preview ', h('span', { class: 'tag' }, 'not public')), frame(pvUrl, '', 'livePreview'), pv ? h('div', {}, h('b', {}, pv.name), meta(pv), h('div', { class: 'hint' }, 'Sent by ' + CP().who(pv.created_by) + ' at ' + fmtT(pv.created_at))) : h('p', { class: 'hint' }, 'Send a graphic to preview first.'),
        h('div', { class: 'btnrow' },
          h('button', { class: 'btn primary', id: 'takeLive', disabled: !canCtl || !pv || !!s.live_revision_id || (pv && pv.expires_at && new Date(pv.expires_at) <= new Date()), title: canCtl ? '' : 'Only the session controller can publish', onclick: () => act('Graphic is live.', () => C.client.rpc('bc_publish', { p_session: id, p_revision: pv.id, p_mode: 'take', p_expected_version: S.version }),
            { title: 'Take Live', ok: 'Take Live', body: h('div', { style: 'max-width:520px' }, h('p', {}, 'Publish "' + pv.name + '" to every OBS output of this session?'), frame(pvUrl, 'small'), meta(pv)) }) }, 'Take Live'),
          h('button', { class: 'btn primary', id: 'updateLive', disabled: !canCtl || !pv || !s.live_revision_id || pv.id === s.live_revision_id, onclick: () => act('Live graphic updated.', () => C.client.rpc('bc_publish', { p_session: id, p_revision: pv.id, p_mode: 'update', p_expected_version: S.version }),
            { title: 'Update Live', ok: 'Update Live', body: h('div', { style: 'max-width:620px' }, h('p', {}, 'Replace the live graphic with the preview?'), h('div', { class: 'row' }, h('div', {}, h('div', { class: 'hint' }, 'Now on air'), frame(liveUrl, 'small')), h('div', {}, h('div', { class: 'hint' }, 'Will go on air'), frame(pvUrl, 'small')))) }) }, 'Update Live')));
      const liveCol = h('div', { class: 'livecol onair' }, h('h3', {}, '3 · Live ', live ? h('span', { class: 'tag err' }, 'ON AIR') : h('span', { class: 'tag' }, 'nothing on air')), frame(liveUrl, '', 'liveNow'),
        live ? h('div', {}, h('b', { id: 'liveName' }, live.name), meta(live)) : null,
        h('div', { class: 'hint', id: 'liveLast' }, lastEv ? 'Last change: ' + lastEv.action + ' by ' + CP().who(lastEv.actor_id) + ' at ' + fmtT(lastEv.at) : 'Never published.'),
        live && live.expires_at && new Date(live.expires_at) <= new Date() ? h('div', { class: 'tag err', style: 'display:block' }, 'EXPIRED: outputs have stopped showing it. Clear it or publish an update.') : null,
        h('div', { class: 'btnrow' }, h('button', { class: 'btn danger', id: 'clearLive', disabled: !canCtl || !s.live_revision_id, onclick: () => act('Graphic cleared.', () => C.client.rpc('bc_clear', { p_session: id, p_expected_version: S.version }), { title: 'Clear Graphic', ok: 'Clear Graphic', danger: true, body: h('p', {}, 'Remove the graphic from every OBS output of this session now?') }) }, 'Clear Graphic')));
      const cols = h('div', { class: 'livegrid' }, draft, preview, liveCol);
      // outputs, control, history, audit
      root.replaceChildren(head, cols);
      lower.replaceChildren(h('div', { class: 'livegrid two' }, outputsBox(), controlBox()), historyBox(), auditBox());
      setConn();
    }
    const CP = () => NS.CloudProjects;
    async function graphicPicker() {
      const box = h('div', {}), cloud = await C.client.from('projects').select('id,name,approval,version,category').is('deleted_at', null).order('updated_at', { ascending: false }).limit(60);
      const local = (await NS.Store.all('projects').catch(() => [])).filter(p => p.canvas.w * 9 === p.canvas.h * 16).sort((a, b) => b.updated - a.updated).slice(0, 40);
      const sel = h('select', { id: 'pickGraphic', 'aria-label': 'Graphic', style: 'max-width:100%' },
        h('optgroup', { label: 'Shared projects' }, (cloud.data || []).map(p => h('option', { value: 'c:' + p.id }, p.name + (p.approval === 'approved' ? ' ✓ approved' : ' (' + p.approval + ')')))),
        C.can('admin', 'producer') ? h('optgroup', { label: 'In this browser' }, local.map(p => h('option', { value: 'l:' + p.id }, p.name + (p.cloud ? ' (linked)' : '')))) : null);
      box.append(sel, h('div', { class: 'btnrow' }, h('button', { class: 'btn', id: 'sendPreview', onclick: async () => {
        const v = sel.value; if (!v) return; try {
          let p, cp = null;
          if (v[0] === 'c') { const r = await C.client.from('projects').select('*').eq('id', v.slice(2)).single(); if (r.error) throw r.error; await CP().pullAssets(r.data.data.assetRefs); p = Object.assign(NS.blankProject(1920, 1080, r.data.name, r.data.category), r.data.data, { name: r.data.name, category: r.data.category }); cp = { id: r.data.id, version: r.data.version }; }
          else { p = await NS.Store.get('projects', v.slice(2)); if (p.cloud) cp = { id: p.cloud.id, version: p.cloud.version }; }
          const rv = await L.previewDialog(p, S, cp); if (rv) { await load(); await draw(); }
        } catch (e) { toast(C.msg(e), 'err', 9000); } } }, 'Preview'), h('a', { class: 'btn', href: '#/projects/shared' }, 'Shared projects')));
      if (!C.can('admin', 'producer')) box.append(h('p', { class: 'hint' }, 'As a Graphics Editor you can preview approved shared graphics; a producer takes them live.'));
      return box;
    }
    function outputsBox() {
      const box = h('div', { class: 'livecol', id: 'liveOutputs' }, h('h3', {}, 'OBS outputs'));
      const canMake = !ended() && (isCtl() || C.can('admin') || (C.can('producer', 'broadcaster') && [S.producer_id, S.broadcaster_id].includes(C.user.id)));
      const active = state.outputs.filter(o => !o.revoked_at && new Date(o.expires_at) > new Date());
      const fresh = active.filter(o => !o.scope || o.scope === 'graphics'), maps = active.filter(o => o.scope === 'map');   // 'obs' = OBS remote control links (Producer Deck)
      box.append(fresh.length ? h('table', { class: 't' }, h('tbody', {}, fresh.map(o => {
        const seen = o.last_seen_at ? (Date.now() - Date.parse(o.last_seen_at)) / 1000 : Infinity, behind = o.last_rendered_seq != null && o.last_rendered_seq < S.live_seq, src = NS.obsSource(o.last_status);
        const health = seen > 60 ? ['not connected', 'err'] : seen > 20 ? ['connection unstable', 'warn'] : behind ? ['updating…', 'warn'] : src.status === 'error' ? ['render error', 'err'] : src.issue ? [src.issue, 'warn'] : ['showing current state', 'ok'];
        return h('tr', { 'data-output': o.id }, h('td', {}, h('b', {}, o.label), h('div', { class: 'hint' }, 'expires ' + NS.ui.fmtDate(Date.parse(o.expires_at)))), h('td', {}, h('span', { class: 'tag ' + health[1], 'data-health': health[1] }, health[0]), h('div', { class: 'hint' }, 'seen ' + ago(o.last_seen_at) + (o.last_rendered_seq != null ? ' · rendered seq ' + o.last_rendered_seq : ''))),
          h('td', {}, h('button', { class: 'btn sm', onclick: () => act('Output renewed for 12 h.', () => C.client.rpc('bc_output_token_admin', { p_token_id: o.id, p_action: 'extend', p_hours: 12 })) }, 'Renew 12 h'),
            h('button', { class: 'btn sm danger', 'data-revoke': o.id, onclick: () => act('Output revoked.', () => C.client.rpc('bc_output_token_admin', { p_token_id: o.id, p_action: 'revoke' }), { title: 'Revoke OBS output', ok: 'Revoke', danger: true, body: h('p', {}, '"' + o.label + '" stops showing graphics within seconds and its URL stops working for good. Create a new output to replace it.') }) }, 'Revoke'))); }))) : h('p', { class: 'hint' }, 'No active outputs.'));
      box.append(h('p', { class: 'hint' }, 'Health comes from the output itself (what it last rendered), not just from publishing.'));
      if (maps.length) box.append(h('p', { class: 'hint', id: 'liveMapOutputs' }, maps.length + ' OBS map output' + (maps.length > 1 ? 's' : '') + ' active (listed in the Live map panel).'));
      if (canMake) { const lbl = h('input', { type: 'text', id: 'outLabel', placeholder: 'e.g. Kyle — OBS laptop', 'aria-label': 'Output label' }), hrs = h('select', { id: 'outHours', 'aria-label': 'Valid for' }, [4, 12, 24, 72].map(x => h('option', { value: x, selected: x === 12 }, x + ' h')));
        box.append(h('div', { class: 'row' }, lbl, hrs, h('button', { class: 'btn', id: 'makeOutput', onclick: async () => {
          const r = await C.client.rpc('bc_issue_output_token', { p_session: id, p_label: lbl.value || 'OBS output', p_ttl_hours: +hrs.value }); if (r.error) return toast(C.msg(r.error), 'err');
          const url = L.outputUrl(id, r.data.token), inp = h('input', { type: 'text', value: url, readonly: true, id: 'outputUrl', style: 'width:100%', onfocus: e => e.target.select() });
          await NS.ui.dialog('OBS Browser Source URL', h('div', { style: 'max-width:640px' }, h('p', {}, 'Add a ', h('b', {}, 'Browser'), ' source in OBS with this URL, width 1920, height 1080. This is the only time the full URL is shown.'), inp,
            h('p', { class: 'hint' }, 'Treat it like a password: it shows this session\'s live graphic until ' + new Date(r.data.expires_at).toLocaleString() + ' (renewable) or until revoked. It cannot change anything.')),
            [{ label: 'Copy URL', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Copied.', 'ok'); } catch (e) { inp.select(); } return false; } }, { label: 'Done', primary: true }]);
          await load(); await draw(); } }, 'Create OBS output')));
      }
      return box;
    }
    function controlBox() {
      const box = h('div', { class: 'livecol', id: 'liveControl' }, h('h3', {}, 'Control and session'));
      box.append(h('p', {}, 'Only the controller can change what is on air. Control moves only by explicit transfer' + (C.can('admin') ? ' (administrators can override; it is audited).' : '.')));
      const producers = [...CP().members.values()].filter(m => m.active && ['producer', 'admin'].includes(m.role) && m.user_id !== S.controller_id);
      if (isCtl() && !ended() && producers.length) { const to = h('select', { id: 'transferTo', 'aria-label': 'Transfer control to' }, producers.map(m => h('option', { value: m.user_id }, m.display_name || m.email)));
        box.append(h('div', { class: 'row' }, to, h('button', { class: 'btn', id: 'transferBtn', onclick: () => act('Control transferred.', () => C.client.rpc('bc_transfer_control', { p_session: id, p_to: to.value, p_expected_version: S.version }), { title: 'Transfer control', ok: 'Transfer', body: h('p', {}, 'Give control of this broadcast to ' + to.selectedOptions[0].textContent + '? You will no longer be able to publish.') }) }, 'Transfer control'))); }
      if (!isCtl() && !ended() && C.can('admin')) box.append(h('button', { class: 'btn danger', id: 'overrideBtn', onclick: () => act('You now control this session.', () => C.client.rpc('bc_transfer_control', { p_session: id, p_to: C.user.id, p_expected_version: S.version }), { title: 'Take control (override)', ok: 'Take control', danger: true, body: h('p', {}, 'Take control away from ' + CP().who(S.controller_id) + '? This is recorded in the audit log.') }) }, 'Take control (administrator override)'));
      const st = (to, label, danger, body) => h('button', { class: 'btn' + (danger ? ' danger' : ''), 'data-status': to, onclick: () => act('Session: ' + STATUS[to][0], () => C.client.rpc('bc_set_status', { p_session: id, p_status: to, p_expected_version: S.version }), { title: label, ok: label, danger, body: h('p', {}, body) }) }, label);
      const btns = { draft: [st('ready', 'Mark ready', false, 'Mark the session ready?')], ready: [], live: [st('interrupted', 'Mark interrupted', false, 'Mark the broadcast as interrupted? Outputs keep their current graphic.')], interrupted: [st('live', 'Resume', false, 'Mark the broadcast live again?')], ended: [st('archived', 'Archive', false, 'Archive this session?')], archived: [] }[S.status] || [];
      const endBtn = L.canEnd(S, state.members) ? h('button', { class: 'btn danger', 'data-status': 'ended', id: 'endSessionBtn', onclick: async () => { if (await L.endSession(S)) NS.App.render(); } }, 'End session') : null;
      if (isCtl() || C.can('admin')) box.append(h('div', { class: 'btnrow' }, btns, endBtn)); else if (endBtn) box.append(h('div', { class: 'btnrow' }, endBtn));
      if (NS.Talkback && !ended()) box.append(h('div', { class: 'btnrow' }, NS.Talkback.button(id, { id: 'consoleTalk' }), h('span', { class: 'hint' }, 'Crew talkback and scanner audio in your headphones (never on air).')));
      box.append(h('p', { class: 'hint' }, 'Started ' + (S.started_at ? NS.ui.fmtDate(Date.parse(S.started_at)) : '—') + (S.ended_at ? ' · ended ' + NS.ui.fmtDate(Date.parse(S.ended_at)) : '') + ' · producer ' + CP().who(S.producer_id) + ' · broadcaster ' + CP().who(S.broadcaster_id)));
      return box;
    }
    function historyBox() {
      return h('div', { class: 'livecol', id: 'liveHistory' }, h('h3', {}, 'On-air history'), state.events.length ? h('table', { class: 't' }, h('tbody', {}, state.events.map(e => { const r = rev(e.revision_id);
        const canRb = isCtl() && !ended() && r && e.revision_id !== S.live_revision_id && !(r.expires_at && new Date(r.expires_at) <= new Date());
        return h('tr', {}, h('td', {}, '#' + e.seq), h('td', {}, fmtT(e.at)), h('td', {}, e.action), h('td', {}, r ? r.name : e.action === 'clear' ? '(cleared)' : '—'), h('td', {}, CP().who(e.actor_id)),
          h('td', {}, canRb ? h('button', { class: 'btn sm', 'data-rollback': r.id, onclick: () => act('Rolled back.', () => C.client.rpc('bc_publish', { p_session: id, p_revision: r.id, p_mode: 'rollback', p_expected_version: S.version }), { title: 'Roll back', ok: 'Put it back on air', body: h('p', {}, 'Put "' + r.name + '" (approved at ' + fmtT(r.approved_at) + ') back on air?') }) }, 'Roll back') : null)); }))) : h('p', { class: 'hint' }, 'Nothing has been on air yet.'));
    }
    function auditBox() {
      return h('details', { class: 'livecol', id: 'liveAudit' }, h('summary', {}, h('b', {}, 'Audit log'), ' (' + state.audit.length + ')'), h('table', { class: 't' }, h('tbody', {}, state.audit.map(a => h('tr', {}, h('td', {}, NS.ui.fmtDate(Date.parse(a.at))), h('td', {}, a.actor_email || '—'), h('td', {}, a.action), h('td', { class: 'hint' }, JSON.stringify(a.detail).slice(0, 160)))))));
    }

    try { if (!CP().members.size) await CP().loadMembers(); await load(); await draw(); }
    catch (e) { root.replaceChildren(h('a', { class: 'btn sm', href: '#/live' }, '← Sessions'), h('div', { class: 'empty' }, C.msg(e))); return h('div', { class: 'live', id: 'liveSession' }, root); }
    const map = NS.config.sentinelUrl && NS.config.sentinelUrl !== 'off' ? L.mapPanel(id) : null;   // Sentinel's embedded map control: only when config.json sets sentinelUrl (the Live Map tab replaces it)
    const field = typeof RTCPeerConnection === 'function' ? L.reportersPanel() : null;
    const page = h('div', { class: 'live', id: 'liveSession' }, root, map ? map.box : null, field ? field.box : null, lower);
    /* Lifecycle. The router can build a view and then discard it (a newer navigation won), so a console only starts
       Realtime and polling once its own root is actually on the page, never touches another console instance, and
       cleans itself up when it leaves the page (or if it is never attached). Realtime is RLS-filtered; polling is the
       fallback, and the full state is reloaded on every (re)subscribe so nothing is missed. */
    let poll = null, waited = 0;
    const dispose = () => { if (disposed) return; disposed = true; clearInterval(poll); clearTimeout(pending); if (chan) C.client.removeChannel(chan); imgs.forEach(u => u && URL.revokeObjectURL(u)); map && map.dispose(); field && field.dispose(); };
    const start = () => {
      chan = C.client.channel('console-' + id + '-' + Math.random().toString(36).slice(2, 8))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'broadcast_sessions', filter: 'id=eq.' + id }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'live_events', filter: 'session_id=eq.' + id }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'output_tokens', filter: 'session_id=eq.' + id }, refresh)
        .subscribe(st => { if (disposed) return; rtState = st; if (st === 'SUBSCRIBED') refresh(); setConn(); });
      poll = setInterval(() => { if (!root.isConnected) return dispose(); if (Date.now() - lastOk > 10000) refresh(); else setConn(); }, 5000);
      L.debug = { state, refresh: () => load().then(draw), alive: () => !disposed };
      refresh();
    };
    (function waitAttached() { if (disposed) return; if (root.isConnected) return start(); if ((waited += 100) > 15000) return dispose(); setTimeout(waitAttached, 100); })();
    return page;
  }
})();
