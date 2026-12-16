/* Host page (/host#h=<code>): be on camera for one broadcast with a link and a passcode, no app and no account.
   1. Type the passcode and a name. The page signs in anonymously, makes its own stream key (kept in this browser; only
      its MediaMTX hash, sha256:base64, is sent) and redeems the link (gs_host_link_redeem). The server answers with the
      relay's WebRTC address and this host's stream name.
   2. Pick a camera and microphone, check the picture and the level, and press Go on camera: the browser publishes to
      the SRT relay over WebRTC (WHIP, <whip_base>/<stream>/whip, HTTP Basic stream:key). The relay asks Graphics Studio
      (relay-auth → gs_relay_auth), which allows it only while the link is valid and the session has not ended.
   3. The session's OBS computers see the host (bc_obs_reporters, kind host) and the dock adds a hidden "Host · <name>"
      Media Source; producers put it on air. Talkback with the crew is on the same page (NS.Talkback).
   gs_host_status is polled every 15 s: when the producer turns the link off or the show ends, the camera stops.
   No program return video: OBS sends only one output (to the stream), so the host hears the crew on talkback. */
(function () {
  const { h } = NS.ui, C = NS.Cloud;
  const el = document.getElementById('host');
  const put = (...k) => el.replaceChildren(...k.flat(9).filter(x => x != null && x !== false));
  NS.ui.toast = (m, t, ms) => { const box = document.getElementById('toast'), d = h('div', { class: t || '' }, m); box.append(d); setTimeout(() => d.remove(), ms || (t === 'err' ? 6000 : 2500)); };
  NS.config = NS.config || {};
  const code = (() => { const m = /(?:^#|&)h=([0-9a-f]{32})\b/i.exec(location.hash || ''); return m ? m[1].toLowerCase() : null; })();
  const SKEY = code ? 'nwtt.host.' + code.slice(0, 12) : null;
  const saved = () => { try { return JSON.parse(localStorage.getItem(SKEY)) || null; } catch (e) { return null; } };
  const save = v => { try { localStorage.setItem(SKEY, JSON.stringify(v)); } catch (e) {} };
  const PREF = 'nwtt.host.devices';
  const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch (e) { return {}; } };
  const REASON = { removed: 'The producer took you off this broadcast.', revoked: 'The producer turned this host link off.', expired: 'This host link has expired.',
    ended: 'This broadcast has ended. Thank you!', not_joined: 'You are not joined to this broadcast.' };
  const H = NS.Host = { state: 'idle' };   // exposed for tests

  const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  async function mtxHash(key) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
    return 'sha256:' + btoa(String.fromCharCode(...d));
  }
  const message = (title, text, extra) => put(h('div', { class: 'dk-signin' }, h('h1', {}, title), h('p', {}, text), extra));

  async function boot() {
    try {
      const r = await fetch('/config.json', { cache: 'no-store' }); const c = r.ok ? await r.json() : {};
      if (c.supabase && typeof c.supabase === 'object') NS.config.supabase = { url: c.supabase.url, anonKey: c.supabase.anonKey };
      if (c.talkback && Array.isArray(c.talkback.iceServers)) NS.config.talkback = { iceServers: NS.talkIce(c.talkback.iceServers) };
    } catch (e) { /* no config: cloud stays off */ }
    if (!code) return message('NWTT Host', 'Open the host link the producer sent you. It ends in #h= followed by a long code.');
    if (!window.RTCPeerConnection || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return message('NWTT Host', 'This browser cannot send a camera. Use Chrome or Edge on a computer (or Safari on a Mac).');
    await C.init();
    if (!C.configured) return message('NWTT Host', 'The shared cloud is not configured on this site, so host links do not work here.');
    const s = saved();
    if (s && C.user && s.user === C.user.id) {
      const st = await C.client.rpc('gs_host_status', { p_session: s.session_id });
      if (!st.error && st.data && st.data.ok) return studio(s);
      if (!st.error && st.data && st.data.reason && st.data.reason !== 'not_joined') return message('NWTT Host', REASON[st.data.reason] || 'This host link no longer works.');
    }
    joinForm();
  }

  function joinForm() {
    const s = saved() || {};
    let nm = s.name || ''; try { nm = nm || localStorage.getItem('nwtt.guest.name') || ''; } catch (e) {}
    const pass = h('input', { type: 'password', id: 'hsPass', autocomplete: 'off', maxlength: 64 });
    const name = h('input', { type: 'text', id: 'hsName', autocomplete: 'name', maxlength: 60, value: nm, placeholder: 'Your name as the crew should see it' });
    const msg = h('p', { class: 'hint', id: 'hsMsg', role: 'status', 'aria-live': 'polite' });
    const go = h('button', { class: 'btn primary', type: 'submit', id: 'hsJoin' }, 'Join');
    put(h('form', { class: 'dk-signin', onsubmit: async e => {
      e.preventDefault();
      if (!pass.value) { msg.textContent = 'Type the passcode you were given.'; return pass.focus(); }
      if (!name.value.trim()) { msg.textContent = 'Type your name.'; return name.focus(); }
      go.disabled = true; msg.textContent = 'Joining…';
      try { await join(pass.value, name.value.trim()); }
      catch (er) { msg.textContent = C.msg(er); go.disabled = false; pass.select(); }
    } },
      h('h1', {}, 'NWTT Host'), h('p', { class: 'hint' }, 'You were sent a host link. Type the passcode that came with it and your name. Next you pick your camera and microphone.'),
      h('label', { for: 'hsPass' }, 'Passcode'), pass, h('label', { for: 'hsName' }, 'Your name'), name, go, msg));
    setTimeout(() => pass.focus(), 0);
  }

  async function join(passcode, name) {
    if (!C.user) {
      const r = await C.client.auth.signInAnonymously();
      if (r.error) throw /signup|disabled|not allowed/i.test(r.error.message) ? new Error('Host links are not switched on for this site yet (an administrator must allow anonymous sign-ins in Supabase).') : r.error;
      C.user = r.data.user;
    }
    const prev = saved();
    const key = prev && prev.user === C.user.id && prev.key ? prev.key : hex(crypto.getRandomValues(new Uint8Array(16)));
    const r = await C.client.rpc('gs_host_link_redeem', { p_code: code, p_passcode: passcode, p_name: name, p_key_hash: await mtxHash(key) });
    if (r.error) throw r.error;
    if (!r.data.ok) throw new Error(r.data.error || 'Wrong passcode.');
    const s = { user: C.user.id, key, name: r.data.name, session_id: r.data.session_id, title: r.data.title, stream: r.data.stream, whip_base: r.data.whip_base, expires_at: r.data.expires_at };
    save(s); try { localStorage.setItem('nwtt.guest.name', r.data.name); } catch (e) {}
    studio(s);
  }

  /* ---------- the host's studio: camera, microphone, go on camera, talkback ---------- */
  function studio(s) {
    let media = null, pc = null, want = false, retryT = 0, statT = 0, beatT = 0, meterRaf = 0, audioCtx = null, resource = null, lastBytes = 0, lastAt = 0;
    const video = h('video', { id: 'hsPreview', autoplay: true, muted: true, playsinline: true });
    const badge = h('div', { class: 'hs-badge', id: 'hsBadge', 'data-state': 'off' }, 'OFF');
    const meter = h('i'), stats = h('span', { class: 'hint', id: 'hsStats' });
    const status = h('p', { class: 'hint', id: 'hsStatus', role: 'status', 'aria-live': 'polite' }, 'Pick your camera and microphone, check the picture, then press Go on camera.');
    const cam = h('select', { id: 'hsCam', 'aria-label': 'Camera', onchange: () => openMedia() });
    const mic = h('select', { id: 'hsMic', 'aria-label': 'Microphone', onchange: () => openMedia() });
    const quality = h('select', { id: 'hsQuality', 'aria-label': 'Quality', onchange: () => openMedia() },
      h('option', { value: '720' }, '720p (most connections)'), h('option', { value: '1080' }, '1080p (fast upload)'));
    const go = h('button', { class: 'btn primary hs-go', id: 'hsGo', onclick: () => want ? stop(true) : start() }, 'Go on camera');
    const p = prefs(); if (p.quality) quality.value = p.quality;
    const setState = (st, text, kind) => { H.state = st; badge.dataset.state = kind || 'off'; badge.textContent = text; };
    const say = t => { status.textContent = t; };

    const talk = NS.Talkback.panel(s.session_id);
    window.__nwttTalk = talk.talk;
    // Hosts join as crew under their own name (the server refuses scanner mode for hosts).
    { const k = talk.el.querySelector('#tbKind'); if (k) { k.value = 'crew'; (k.closest('label') || k).hidden = true; }
      const lb = talk.el.querySelector('#tbLabel'); if (lb && !lb.value) lb.value = s.name; }
    put(h('header', { class: 'tk-head' }, h('h1', {}, s.title || 'NWTT broadcast'), h('span', { class: 'tag' }, 'HOST'), h('span', { class: 'sp' }),
        h('span', { class: 'hint', id: 'hsWho' }, s.name)),
      h('div', { class: 'hs-grid' },
        h('section', {},
          h('div', { class: 'hs-video' }, video, badge),
          h('div', { class: 'hs-meter', title: 'Microphone level' }, meter),
          h('div', { class: 'hs-controls' }, h('label', {}, 'Camera ', cam), h('label', {}, 'Microphone ', mic), h('label', {}, 'Quality ', quality)),
          h('div', { class: 'hs-controls' }, go, stats), status,
          h('p', { class: 'hint' }, 'Use headphones so the crew\'s voices do not go out on air. Keep this tab open and in front while you are on: some browsers slow down cameras in background tabs. The picture is mirrored here only; viewers see it the right way round.')),
        h('section', {}, h('h3', { style: 'margin:0 0 6px' }, 'Talkback'), talk.el)));

    async function listDevices() {
      const d = await navigator.mediaDevices.enumerateDevices(), pr = prefs();
      const fill = (sel, kind, cur) => { const list = d.filter(x => x.kind === kind);
        sel.replaceChildren(...list.map((x, i) => h('option', { value: x.deviceId, selected: x.deviceId === cur }, x.label || (kind === 'videoinput' ? 'Camera ' : 'Microphone ') + (i + 1)))); };
      fill(cam, 'videoinput', (media && media.getVideoTracks()[0] && media.getVideoTracks()[0].getSettings().deviceId) || pr.cam);
      fill(mic, 'audioinput', (media && media.getAudioTracks()[0] && media.getAudioTracks()[0].getSettings().deviceId) || pr.mic);
    }
    async function openMedia() {
      const hi = quality.value === '1080';
      const c = { video: { width: { ideal: hi ? 1920 : 1280 }, height: { ideal: hi ? 1080 : 720 }, frameRate: { ideal: 30, max: 30 } },
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
      const pr = prefs();
      if (cam.value || pr.cam) c.video.deviceId = { ideal: cam.value || pr.cam };
      if (mic.value || pr.mic) c.audio.deviceId = { ideal: mic.value || pr.mic };
      let next;
      try { next = await navigator.mediaDevices.getUserMedia(c); }
      catch (e) { say(e.name === 'NotAllowedError' ? 'The browser was not allowed to use the camera or microphone. Click the camera icon in the address bar, allow both, then reload.' : 'Could not open the camera or microphone: ' + (e.message || e.name)); return false; }
      const old = media; media = next; video.srcObject = media; H.media = media;
      if (old) old.getTracks().forEach(t => t.stop());
      await listDevices();
      const v = media.getVideoTracks()[0], a = media.getAudioTracks()[0];
      try { localStorage.setItem(PREF, JSON.stringify({ cam: v && v.getSettings().deviceId, mic: a && a.getSettings().deviceId, quality: quality.value })); } catch (e) {}
      if (v && 'contentHint' in v) v.contentHint = 'motion';
      meterOn(); await swapTracks();
      return true;
    }
    function meterOn() {
      cancelAnimationFrame(meterRaf); if (!media || !media.getAudioTracks().length) return;
      try {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        const src = audioCtx.createMediaStreamSource(new MediaStream(media.getAudioTracks())), an = audioCtx.createAnalyser(); an.fftSize = 512; src.connect(an);
        const buf = new Uint8Array(an.fftSize);
        const tick = () => { an.getByteTimeDomainData(buf); let pk = 0; for (const x of buf) pk = Math.max(pk, Math.abs(x - 128)); meter.style.width = Math.min(100, pk / 1.28) + '%'; meterRaf = requestAnimationFrame(tick); };
        tick();
      } catch (e) { /* no meter */ }
    }
    // Changing camera or microphone while on: replace the tracks in the live connection, no reconnect.
    async function swapTracks() {
      if (!pc) return;
      for (const sn of pc.getSenders()) { const t = sn.track && media.getTracks().find(x => x.kind === sn.track.kind); if (t && sn.track !== t) await sn.replaceTrack(t).catch(() => {}); }
    }

    const whipUrl = () => s.whip_base.replace(/\/+$/, '') + '/' + encodeURIComponent(s.stream) + '/whip';
    function iceDone(conn) { return new Promise(res => { if (conn.iceGatheringState === 'complete') return res(); const t = setTimeout(res, 2500);
      conn.addEventListener('icegatheringstatechange', () => { if (conn.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); }); }
    function close() {
      clearInterval(statT); statT = 0; stats.textContent = '';
      if (resource) { fetch(resource, { method: 'DELETE', headers: { Authorization: 'Basic ' + btoa(s.stream + ':' + s.key) } }).catch(() => {}); resource = null; }
      if (pc) { try { pc.close(); } catch (e) {} pc = null; }
    }
    function retry(ms, why) { close(); if (!want) return; setState('retry', 'RECONNECTING', 'warn'); say(why + ' Trying again…'); clearTimeout(retryT); retryT = setTimeout(connect, ms); }
    async function start() {
      if (!s.whip_base) { say('The relay\'s address is not set up yet. Ask the producer (an administrator sets it in Relay settings).'); return; }
      if (!media && !(await openMedia())) return;
      want = true; go.textContent = 'Stop'; go.classList.remove('primary'); go.classList.add('danger');
      connect();
    }
    async function connect() {
      if (!want) return;
      close(); setState('connecting', 'CONNECTING', 'warn'); say('Connecting to the relay…');
      const conn = pc = new RTCPeerConnection({ iceServers: (NS.config.talkback && NS.config.talkback.iceServers) || [] }); H.pc = conn;
      const hi = quality.value === '1080';
      for (const t of media.getTracks()) {
        const tr = conn.addTransceiver(t, { direction: 'sendonly', streams: [media], sendEncodings: t.kind === 'video' ? [{ maxBitrate: hi ? 4500000 : 2500000, maxFramerate: 30 }] : [{ maxBitrate: 128000 }] });
        // OBS reads the stream from the relay as SRT/MPEG-TS: H.264 video travels through untouched.
        if (t.kind === 'video' && tr.setCodecPreferences && window.RTCRtpSender && RTCRtpSender.getCapabilities) {
          const caps = RTCRtpSender.getCapabilities('video').codecs, h264 = caps.filter(c => /h264/i.test(c.mimeType));
          if (h264.length) try { tr.setCodecPreferences([...h264, ...caps.filter(c => !/h264/i.test(c.mimeType))]); } catch (e) {}
        }
      }
      conn.onconnectionstatechange = () => {
        if (pc !== conn) return;
        const st = conn.connectionState;
        if (st === 'connected') { setState('live', 'ON CAMERA', 'on'); say('You are on. The relay is receiving your camera; the producer puts you on air from OBS.'); watch(conn); }
        else if (st === 'failed') retry(3000, 'The connection to the relay failed.');
        else if (st === 'disconnected') { setState('unstable', 'UNSTABLE', 'warn'); setTimeout(() => { if (pc === conn && conn.connectionState === 'disconnected') retry(1000, 'The connection dropped.'); }, 5000); }
      };
      try {
        await conn.setLocalDescription(await conn.createOffer()); await iceDone(conn);
        const res = await fetch(whipUrl(), { method: 'POST', headers: { 'Content-Type': 'application/sdp', Authorization: 'Basic ' + btoa(s.stream + ':' + s.key) }, body: conn.localDescription.sdp });
        if (pc !== conn) return;
        if (res.status === 401 || res.status === 403) {
          const st = await C.client.rpc('gs_host_status', { p_session: s.session_id });
          if (st.data && !st.data.ok) return ended(st.data.reason);
          return retry(15000, 'The relay refused the camera (login).');
        }
        if (!res.ok) return retry(8000, 'The relay answered ' + res.status + '.');
        const loc = res.headers.get('Location'); resource = loc ? new URL(loc, whipUrl()).href : null;
        await conn.setRemoteDescription({ type: 'answer', sdp: await res.text() });
      } catch (e) { if (pc === conn) retry(8000, 'Could not reach the relay.'); }
    }
    function watch(conn) {
      clearInterval(statT); lastBytes = 0; lastAt = 0;
      statT = setInterval(async () => {
        if (pc !== conn) return clearInterval(statT);
        const rep = await conn.getStats(); let v = null; rep.forEach(x => { if (x.type === 'outbound-rtp' && x.kind === 'video') v = x; });
        if (!v) return; const now = performance.now(), kbps = lastAt ? Math.round(((v.bytesSent - lastBytes) * 8) / (now - lastAt)) : 0;
        lastBytes = v.bytesSent; lastAt = now;
        stats.textContent = (v.frameWidth ? v.frameWidth + '×' + v.frameHeight + ' · ' : '') + (v.framesPerSecond ? Math.round(v.framesPerSecond) + ' fps · ' : '') + kbps + ' kbps' +
          (v.qualityLimitationReason && v.qualityLimitationReason !== 'none' ? ' · limited by ' + v.qualityLimitationReason : '');
      }, 2000);
    }
    function stop(byUser) {
      want = false; clearTimeout(retryT); close();
      go.textContent = 'Go on camera'; go.classList.add('primary'); go.classList.remove('danger');
      setState('idle', 'OFF', 'off'); if (byUser) say('You are off camera. The crew can still hear you on talkback while it is on.');
    }
    function ended(reason) {
      stop(false); clearInterval(beatT); cancelAnimationFrame(meterRaf);
      if (media) media.getTracks().forEach(t => t.stop());
      try { talk.destroy(); } catch (e) {}
      setState('ended', 'ENDED', 'off');
      message('NWTT Host', REASON[reason] || 'This host link no longer works.');
    }
    async function beat() {
      const st = await C.client.rpc('gs_host_status', { p_session: s.session_id });
      if (!st.error && st.data && !st.data.ok) ended(st.data.reason);
    }
    beatT = setInterval(beat, 15000);
    window.addEventListener('pagehide', () => close());
    H.start = start; H.stop = stop;
    openMedia();
  }
  boot();
})();
