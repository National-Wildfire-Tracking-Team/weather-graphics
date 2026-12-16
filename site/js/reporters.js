/* Field reporters (shared by the graphics console #/live/<id>/graphics and the Producer Deck).
   NS.Reporters.panel(opts) builds the "Field reporters" panel: live WebRTC (WHEP) previews of every approved reporter
   from the SRT relay, plus Reporters… (join link / approval) and Relay settings… for producers / admins.
   opts.extra(rep, tile) → { el, update(state) } adds controls under a reporter's tile (the Deck's "Put on air");
   update is called with the tile's status text ('LIVE', 'offline', …) whenever it changes and on panel.refresh().
   opts.id / opts.compact: element id and a narrower layout for side columns. */
(function () {
  const { h } = NS.ui, C = NS.Cloud;
  const toast = (m, t, ms) => NS.ui.toast(m, t, ms);
  const R = NS.Reporters = {};
  /* Field reporters panel: live previews of NWTT field reporters from the SRT relay (Larix → relay → here), for the
     producer to see who is live and pick the next shot. Not on air: OBS takes reporters from the relay over SRT.
     Each tile plays its reporter over WebRTC (WHEP) from the relay's HTTPS address, with the members-only preview
     login from gs_relay_preview(). An offline reporter is retried every few seconds; the list refreshes every minute.
     Built once per console and kept outside the parts that redraw, so videos don't restart. */
  R.panel = function (opts) {
    opts = opts || {};
    const note = h('p', { class: 'hint', id: 'reportersNote' }, 'Loading field reporters…');
    const grid = h('div', { class: 'reportergrid', id: 'reporterGrid' });
    const box = h('section', { class: 'livecol' + (opts.compact ? ' rp-compact' : ''), id: opts.id || 'liveReporters', style: 'margin-bottom:12px' },
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' },
        h('h3', {}, 'Field reporters ', h('span', { class: 'tag' }, opts.extra ? 'previews · Put on air uses OBS' : 'preview · not on air')),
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
      const extra = opts.extra ? opts.extra(rep) : null;
      const el = h('div', { class: 'reportertile', 'data-reporter': rep.name }, video,
        h('div', { class: 'row', style: 'justify-content:space-between;margin-top:6px' }, h('b', {}, (rep.kind === 'host' ? 'Host · ' : '') + (rep.label || rep.name)), status),
        h('div', { class: 'row', style: 'justify-content:space-between' }, stats, sound), extra ? extra.el : null);
      const t = { rep, el, video, status, stats, extra, pc: null, timer: null, statTimer: null, lastBytes: 0, lastAt: 0 };
      const set = (txt, cls) => { status.textContent = txt; status.className = 'tag ' + (cls || ''); status.dataset.state = txt; if (extra) try { extra.update(txt); } catch (e) {} };
      status.dataset.state = 'offline';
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
      // Hosts (host links) belong to one session: show only this session's, and say they are hosts.
      cfg.reporters = (cfg.reporters || []).filter(x => x.kind !== 'host' || (opts.session && x.session_id === opts.session));
      note.textContent = cfg.reporters.length ? 'Live previews from the field (about a second behind). Unmute to listen. OBS takes reporters from the relay, not from here.' : 'No field reporters yet. ' + (C.can('admin', 'producer') ? 'Open Reporters… and send the join link to a reporter.' : 'A producer adds them (Reporters…).');
      if (C.can('admin', 'producer')) C.client.rpc('gs_reporters_admin').then(a => { const n = a.data ? a.data.reporters.filter(x => x.status === 'pending').length : 0, b = box.querySelector('#reportersManage');
        if (b) { b.textContent = n ? 'Reporters… (' + n + ' waiting)' : 'Reporters…'; b.classList.toggle('primary', !!n); } }).catch(() => {});
      const names = new Set(cfg.reporters.map(x => x.name));
      for (const [n, t] of tiles) if (!names.has(n)) { t.close(); t.el.remove(); tiles.delete(n); }
      for (const rep of cfg.reporters) {
        let t = tiles.get(rep.name);
        if (!t) { t = makeTile(rep); tiles.set(rep.name, t); grid.append(t.el); if (t.extra) try { t.extra.update('offline'); } catch (e) {} t.connect(); }
        else if (changed) t.connect();
      }
    }
    loadList(); listTimer = setInterval(loadList, 60000);
    /* refresh(): re-run every tile's extra.update (e.g. after OBS or session control changed). */
    const refresh = () => tiles.forEach(t => { if (t.extra) try { t.extra.update(t.status.dataset.state || 'offline'); } catch (e) {} });
    return { box, refresh, reporters: () => (cfg ? cfg.reporters : []), dispose: () => { stopped = true; clearInterval(listTimer); tiles.forEach(t => t.close()); } };
  };
})();
