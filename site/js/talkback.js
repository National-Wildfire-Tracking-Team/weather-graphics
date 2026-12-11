/* Crew talkback (intercom) + scanner audio for one broadcast session. OFF AIR ONLY.
   - Audio goes browser to browser (WebRTC, Opus), a full mesh of everyone connected to the session's talkback. The
     server (migration 20261211013616_talkback) only keeps who is connected (bc_talk_join heartbeats every 10 s) and
     passes the WebRTC handshake (bc_talk_signal → talk_signals, read over Realtime with polling as the fallback).
   - Push-to-talk: hold the Talk button (or the push-to-talk key), or lock it on. Talk to everyone or to one person:
     each connection has its own copy of the mic track, and only the copies to the people addressed are switched on.
   - Scanner audio, in the same earpiece: (a) stream scanners, the team's list of https audio streams (talk_scanners),
     played locally by each listener; (b) radio scanners: a computer with a scanner radio plugged into its line-in
     joins as kind 'scanner' and sends that input to everyone, always on, with voice processing off.
     Scanner volume is separate, and scanner audio dips while someone talks to you (can be turned off).
   - Nothing here is loaded by the OBS output pages, so talkback never reaches the stream unless OBS itself captures
     this computer's sound. Use headphones and pick an output device OBS does not capture.
   - Engine: NS.Talkback.Talk. UI: NS.Talkback.panel(sessionId) (used by talk.html) and NS.Talkback.dock(sessionId)
     (a floating panel in Live Map Studio, the graphics console and the Producer Deck). */
(function () {
  const C = () => NS.Cloud, h = (...a) => NS.ui.h(...a);
  const T = NS.Talkback = {};
  /* Optional STUN/TURN servers from config.json → talkback.iceServers (only stun:/turn:/turns: addresses). Anything in
     config.json is public, so a TURN server there must use short-lived or restricted credentials. */
  NS.talkIce = list => (list || []).filter(x => x && x.urls).map(x => ({ urls: [].concat(x.urls).filter(u => typeof u === 'string' && /^(stun|turns?):[\w.:-]+(\?transport=(udp|tcp))?$/.test(u)),
    username: typeof x.username === 'string' ? x.username : undefined, credential: typeof x.credential === 'string' ? x.credential : undefined })).filter(x => x.urls.length).slice(0, 6);
  const BEAT_MS = 10000, ALIVE_S = 30;
  const PKEY = 'nwtt.talk.prefs';
  const DEFAULT_PREFS = { crewVol: 1, scanVol: 0.6, duck: true, key: 'Backquote', mic: '', out: '', streams: {}, mute: {}, label: '', kind: 'crew' };
  const SHARE_KEY = 'nwtt.talk.scanshare';   // settings of the "Share a scanner input" sender, kept apart from this browser's own talkback
  T.prefs = key => { try { return Object.assign({}, DEFAULT_PREFS, JSON.parse(localStorage.getItem(key || PKEY) || '{}')); } catch (e) { return Object.assign({}, DEFAULT_PREFS); } };
  T.savePrefs = (p, key) => { try { localStorage.setItem(key || PKEY, JSON.stringify(p)); } catch (e) {} };
  // the part of a device label that names the device ("Default - BlackHole 2ch (Virtual)" -> "blackhole 2ch")
  const core = l => String(l || '').replace(/^(default|communications)\s*-\s*/i, '').replace(/\s*\((virtual|built-in|[0-9a-f]{4}:[0-9a-f]{4})\)\s*$/i, '').trim().toLowerCase();
  T.shareProblem = function (input, micId, outId, list) {
    list = list || [];
    if (!input) return 'Pick the input that carries the scanner (for example BlackHole 2ch).';
    if (input === (micId || 'default')) return 'That is your talkback microphone. Pick the scanner input (for example BlackHole 2ch), or change your microphone under Devices.';
    const inp = list.find(d => d.kind === 'audioinput' && d.deviceId === input);
    const out = list.find(d => d.kind === 'audiooutput' && d.deviceId === (outId || 'default'));
    const mic = list.find(d => d.kind === 'audioinput' && d.deviceId === (micId || 'default'));
    if (inp && mic && core(inp.label) && core(inp.label) === core(mic.label))
      return 'Your talkback microphone is ' + mic.label.replace(/^default\s*-\s*/i, '') + ', the input you are sharing. Under Devices and push-to-talk key, set Microphone to your real microphone first.';
    if (inp && out && core(inp.label) && core(inp.label) === core(out.label))
      return 'Your earpiece plays into ' + out.label.replace(/^default\s*-\s*/i, '') + ', the input you are sharing, so the crew would hear themselves. Under Devices and push-to-talk key, set Earpiece (output) to your headphones first.';
    return '';
  };
  T.url = sid => location.origin + (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '/talk.html?session=' + encodeURIComponent(sid) : '/talk/' + encodeURIComponent(sid));
  T.keyName = code => !code ? '—' : code === 'Backquote' ? '`' : code === 'Space' ? 'Space' : code.replace(/^Key|^Digit/, '').replace(/^(Control|Shift|Alt|Meta)(Left|Right)$/, '$2 $1');
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
  const msg = e => (C() && C().msg) ? C().msg(e) : (e && e.message) || String(e);

  /* Which of my outgoing mic copies are switched on. Pure; exported for tests. */
  T.gate = function (me, peer) {
    if (!peer || peer.kind === 'scanner') return false;                // scanner computers only send
    if (me.kind === 'scanner') return true;                            // a scanner radio is always on, to everyone
    return !!me.talking && (me.target === 'all' || me.target === peer.client_id);
  };
  /* A scanner address that is a web player page (Broadcastify's listen/popout pages, OpenMHz, any .php/.html page), not
     an audio stream: it opens in its own window instead of playing in the talkback mixer. Pure; exported for tests. */
  T.isPlayerPage = function (url) {
    let u; try { u = new URL(url); } catch (e) { return false; }
    if (/(^|\.)(broadcastify|openmhz)\.com$/i.test(u.hostname) && !/(^|\.)cdnstream\d*\./i.test(u.hostname)) return true;
    return /\.(php|html?|aspx?)$/i.test(u.pathname);
  };
  T.players = new Map();   // scanner id → its player window (only whether it is still open can be read)
  T.openPlayer = s => { const w = window.open(s.url, 'nwtt-scanner-' + s.id, 'popup,width=460,height=720'); if (w) T.players.set(s.id, { w, since: Date.now() }); return w; };
  T.playerOpen = id => { const p = T.players.get(id); if (p && p.w && !p.w.closed) return p; T.players.delete(id); return null; };
  const ago = t => { const m = Math.floor((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; };
  /* Connection label for one scanner source. Pure; exported for tests. */
  T.streamStatus = function (st, on) {
    if (!on) return { cls: '', text: 'Off' };
    if (!st) return { cls: 'warn', text: 'Connecting…' };
    return ({ loading: { cls: 'warn', text: 'Connecting…' }, buffering: { cls: 'warn', text: 'Buffering…' }, reconnecting: { cls: 'warn', text: 'Reconnecting…' },
      error: { cls: 'err', text: 'No audio, retrying' }, playing: { cls: 'ok', text: 'Connected · ' + ago(st.since || Date.now()) } })[st.state] || { cls: 'warn', text: st.state };
  };
  /* Volume for one remote source. Pure; exported for tests. */
  T.volume = function (prefs, src, ducked) {
    if (prefs.mute[src.muteKey]) return 0;
    const v = src.scanner ? prefs.scanVol * (ducked && prefs.duck ? 0.2 : 1) : prefs.crewVol;
    return Math.max(0, Math.min(1, v));
  };

  class Talk {
    constructor(sid, o) {
      this.sid = sid; this.o = Object.assign({ iceServers: null, prefsKey: PKEY }, o || {});
      this.client = rid(); this.prefs = T.prefs(this.o.prefsKey); this.kind = this.o.kind || (this.prefs.kind === 'scanner' ? 'scanner' : 'crew');
      this.peers = new Map(); this.streams = new Map(); this.scanners = [];
      this.status = 'off'; this.error = null; this.title = ''; this.talking = false; this.target = 'all'; this.latched = false;
      this.mic = null; this.micStream = null; this.level = 0; this.subs = new Set(); this.seen = new Set(); this.lastId = 0; this.rt = 'off';
      this.chain = Promise.resolve();
    }
    on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
    save() { T.savePrefs(this.prefs, this.o.prefsKey); }
    emit(w) { this.subs.forEach(f => { try { f(w); } catch (e) { console.error(e); } }); }
    get joined() { return this.status === 'on' || this.status === 'connecting'; }
    ice() {
      const cfg = (NS.config && NS.config.talkback) || {};
      return this.o.iceServers || cfg.iceServers || [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
    }

    /* ---------- join / leave ---------- */
    async join(kind, label) {
      if (this.joined) return;
      if (kind && !this.o.kind) this.kind = kind === 'scanner' ? 'scanner' : 'crew';
      if (label != null) this.prefs.label = String(label).slice(0, 60);
      this.prefs.kind = this.kind; this.save();
      this.status = 'connecting'; this.error = null; this.emit('status');
      try {
        await this.openMic();
        await this.beat(true);
      } catch (e) { this.error = msg(e); await this.leave(true); this.status = 'error'; this.emit('status'); throw e; }
      this.subscribe();
      this.beatT = setInterval(() => this.beat().catch(() => {}), BEAT_MS);
      this.pollT = setInterval(() => this.poll().catch(() => {}), 3000);
      this.unload = () => { this.leave(true); };
      addEventListener('pagehide', this.unload);
      if (navigator.wakeLock && matchMedia('(pointer:coarse)').matches) navigator.wakeLock.request('screen').then(l => { this.wake = l; }).catch(() => {});
      this.status = 'on'; this.emit('status');
    }
    async leave(quiet) {
      clearInterval(this.beatT); clearInterval(this.pollT); this.beatT = this.pollT = null;
      if (this.unload) removeEventListener('pagehide', this.unload);
      if (this.chan) { try { C().client.removeChannel(this.chan); } catch (e) {} this.chan = null; }
      const byes = [];
      for (const p of this.peers.values()) { if (p.pc && this.status !== 'off') byes.push(this.send(p.id, 'bye', {}).catch(() => {})); this.drop(p); }
      this.peers.clear();
      if (this.micStream) this.micStream.getTracks().forEach(t => t.stop());
      this.mic = this.micStream = null; this.talking = false; this.latched = false;
      if (this.meterT) { clearInterval(this.meterT); this.meterT = null; } if (this.actx) { this.actx.close().catch(() => {}); this.actx = null; }
      if (this.wake) { this.wake.release().catch(() => {}); this.wake = null; }
      if (C() && C().client && this.status !== 'off') Promise.allSettled(byes).then(() => C().client.rpc('bc_talk_leave', { p_session: this.sid, p_client: this.client })).then(() => {}, () => {});
      if (!quiet || this.status !== 'error') { this.status = 'off'; this.emit('status'); }
    }

    /* ---------- microphone / line-in ---------- */
    async openMic() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser cannot use a microphone here (it needs HTTPS and a current browser).');
      const voice = this.kind !== 'scanner';   // a scanner radio is not a voice: no echo cancelling, noise removal or auto gain
      const audio = { echoCancellation: voice, noiseSuppression: voice, autoGainControl: voice, channelCount: 1 };
      if (this.prefs.mic) audio.deviceId = { exact: this.prefs.mic };
      let s;
      try { s = await navigator.mediaDevices.getUserMedia({ audio }); }
      catch (e) {
        if (this.prefs.mic && /NotFound|Overconstrained/.test(e.name)) { delete audio.deviceId; s = await navigator.mediaDevices.getUserMedia({ audio }); }
        else throw new Error(e.name === 'NotAllowedError' ? 'Microphone permission was refused. Allow the microphone for this site in the browser, then join again.' : 'Microphone: ' + (e.message || e.name));
      }
      if (this.micStream) this.micStream.getTracks().forEach(t => t.stop());
      this.micStream = s; this.mic = s.getAudioTracks()[0];
      for (const p of this.peers.values()) if (p.sender) { const c = this.mic.clone(); if (p.track) p.track.stop(); p.track = c; p.sender.replaceTrack(c).catch(() => {}); }
      this.gateAll(); this.meter();
    }
    async setMic(deviceId) { this.prefs.mic = deviceId || ''; this.save(); if (this.joined) await this.openMic(); this.emit('devices'); }
    meter() {
      try {
        if (this.actx) this.actx.close().catch(() => {});
        const ac = this.actx = new (window.AudioContext || window.webkitAudioContext)(), an = ac.createAnalyser(); an.fftSize = 512;
        ac.createMediaStreamSource(new MediaStream([this.mic])).connect(an);
        const buf = new Float32Array(an.fftSize);
        clearInterval(this.meterT);
        this.meterT = setInterval(() => { an.getFloatTimeDomainData(buf); let m = 0; for (const x of buf) m = Math.max(m, Math.abs(x)); this.level = m; this.emit('level'); }, 120);
      } catch (e) { /* no meter */ }
    }

    /* ---------- push-to-talk ---------- */
    setTalk(on, target) {
      if (target) this.target = target;
      if (this.kind === 'scanner') return;
      on = !!on && this.joined;
      if (on === this.talking && !target) return;
      this.talking = on; this.gateAll();
      this.peers.forEach(p => this.tell(p));
      this.emit('talk');
    }
    setTarget(t) { this.target = t || 'all'; if (this.talking) { this.gateAll(); this.peers.forEach(p => this.tell(p)); } this.emit('talk'); }
    gateAll() { const me = { kind: this.kind, talking: this.talking, target: this.target }; this.peers.forEach(p => { if (p.track) p.track.enabled = T.gate(me, { kind: p.kind, client_id: p.id }); }); }
    tell(p) { if (p.dc && p.dc.readyState === 'open') try { p.dc.send(JSON.stringify({ t: 'talk', on: this.kind === 'scanner' ? true : this.talking, to: this.target, kind: this.kind, name: this.name() })); } catch (e) {} }
    name() { return this.prefs.label || (C() && C().me && (C().me.display_name || C().me.email)) || 'Member'; }

    /* ---------- presence ---------- */
    async beat(first) {
      const r = await C().client.rpc('bc_talk_join', { p_session: this.sid, p_client: this.client, p_kind: this.kind, p_label: this.prefs.label || null });
      if (r.error) {
        if (/ended|not found/i.test(r.error.message) && !first) { this.error = msg(r.error); this.leave(true); this.status = 'error'; this.emit('status'); return; }
        if (first) throw r.error; this.error = msg(r.error); this.emit('status'); return;
      }
      this.error = null; this.title = r.data.title || '';
      const live = new Map(r.data.peers.map(x => [x.client_id, x]));
      for (const [id, info] of live) {
        let p = this.peers.get(id);
        if (!p) { p = this.peer(id, info); }
        Object.assign(p, { user_id: info.user_id, kind: info.kind, label: info.label, uname: info.name, seen: Date.now() });
        if (this.client > id && (!p.pc || p.pc.connectionState === 'closed' || p.pc.connectionState === 'failed') && !p.connecting) this.connect(p);
      }
      for (const p of [...this.peers.values()]) if (!live.has(p.id) && Date.now() - p.created > 15000) { this.drop(p); this.peers.delete(p.id); }
      this.emit('peers');
    }
    peer(id, info) {
      const p = { id, kind: (info && info.kind) || 'crew', user_id: info && info.user_id, label: info && info.label, uname: info && info.name, created: Date.now(), seen: Date.now(),
        pc: null, dc: null, track: null, sender: null, audio: null, remote: { on: false, to: 'all' }, state: 'new', cands: [], pending: [] };
      this.peers.set(id, p); return p;
    }
    displayName(p) { return p.label || p.uname || 'Member'; }

    /* ---------- signalling ---------- */
    subscribe() {
      this.chan = C().client.channel('talk-' + this.client)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'talk_signals', filter: 'to_client=eq.' + this.client }, m => this.take([m.new]))
        .subscribe(st => { this.rt = st; if (st === 'SUBSCRIBED') this.poll().catch(() => {}); });
    }
    async poll() {
      const r = await C().client.from('talk_signals').select('id,from_client,from_user,kind,payload').eq('to_client', this.client).gt('id', this.lastId).order('id').limit(200);
      if (!r.error) this.take(r.data);
    }
    take(rows) {
      rows.filter(x => x && !this.seen.has(x.id)).sort((a, b) => a.id - b.id).forEach(x => {
        this.seen.add(x.id); this.lastId = Math.max(this.lastId, x.id);
        this.chain = this.chain.then(() => this.onSignal(x)).catch(e => console.warn('talkback signal', e));
      });
    }
    send(to, kind, payload) {
      return C().client.rpc('bc_talk_signal', { p_session: this.sid, p_client: this.client, p_to_client: to, p_kind: kind, p_payload: payload })
        .then(r => { if (r.error) throw r.error; return r.data; });
    }
    async onSignal(x) {
      if (!this.joined) return;
      let p = this.peers.get(x.from_client);
      if (x.kind === 'bye') { if (p) { this.drop(p); this.peers.delete(p.id); this.emit('peers'); } return; }
      if (x.kind === 'offer') {
        if (!p) p = this.peer(x.from_client, { kind: x.payload.kind, user_id: x.from_user, label: x.payload.label, name: x.payload.name });
        if (x.payload.kind) p.kind = x.payload.kind;
        this.drop(p); this.makePc(p, false);
        await p.pc.setRemoteDescription({ type: 'offer', sdp: x.payload.sdp });
        await this.flushCands(p);
        p.sender = p.pc.addTrack(p.track, new MediaStream([p.track]));
        const a = await p.pc.createAnswer(); await p.pc.setLocalDescription(a);
        await this.send(p.id, 'answer', { sdp: p.pc.localDescription.sdp });
        this.emit('peers'); return;
      }
      if (!p || !p.pc) return;
      if (x.kind === 'answer') { if (p.pc.signalingState === 'have-local-offer') { await p.pc.setRemoteDescription({ type: 'answer', sdp: x.payload.sdp }); await this.flushCands(p); } return; }
      if (x.kind === 'ice') {
        const list = x.payload.c || [];
        if (!p.pc.remoteDescription) { p.pending.push(...list); return; }
        for (const c of list) await p.pc.addIceCandidate(c).catch(() => {});
      }
    }
    async flushCands(p) { const l = p.pending.splice(0); for (const c of l) await p.pc.addIceCandidate(c).catch(() => {}); }

    /* ---------- one connection per remote browser ---------- */
    makePc(p, offerer) {
      const pc = p.pc = new RTCPeerConnection({ iceServers: this.ice() });
      p.track = this.mic.clone(); p.state = 'connecting'; p.offerer = offerer;
      this.gateAll();
      pc.onicecandidate = e => {
        if (!e.candidate) return;
        p.cands.push(e.candidate.toJSON());
        clearTimeout(p.candT); p.candT = setTimeout(() => { const c = p.cands.splice(0); if (c.length && p.pc === pc) this.send(p.id, 'ice', { c }).catch(() => {}); }, 120);
      };
      pc.ontrack = e => {
        if (this.kind === 'scanner') return;   // the scanner computer only sends
        const s = e.streams[0] || new MediaStream([e.track]);
        if (!p.audio) { p.audio = new Audio(); p.audio.autoplay = true; p.audio.setAttribute('data-talk-peer', p.id); }
        p.audio.srcObject = s; this.sink(p.audio); p.audio.play().catch(() => { this.needsTap = true; this.emit('status'); });
        this.mix();
      };
      pc.ondatachannel = e => this.wireDc(p, e.channel);
      pc.onconnectionstatechange = () => {
        if (p.pc !== pc) return;
        const s = pc.connectionState; p.state = s;
        clearTimeout(p.discT);
        if (s === 'connected') { p.connecting = false; p.since = Date.now(); }
        if (s === 'failed') { p.connecting = false; this.drop(p, true); }
        if (s === 'disconnected') p.discT = setTimeout(() => { if (p.pc === pc && pc.connectionState === 'disconnected') this.drop(p, true); }, 8000);
        this.emit('peers');
      };
      return pc;
    }
    async connect(p) {
      p.connecting = true;
      try {
        this.drop(p); const pc = this.makePc(p, true);
        p.sender = pc.addTrack(p.track, new MediaStream([p.track]));
        this.wireDc(p, pc.createDataChannel('talk'));
        const o = await pc.createOffer(); await pc.setLocalDescription(o);
        await this.send(p.id, 'offer', { sdp: pc.localDescription.sdp, kind: this.kind, label: this.prefs.label || null, name: this.name() });
        setTimeout(() => { if (p.pc === pc && pc.connectionState !== 'connected') { p.connecting = false; this.drop(p, true); } }, 20000);
      } catch (e) { p.connecting = false; p.state = 'failed'; this.emit('peers'); }
    }
    wireDc(p, dc) {
      p.dc = dc;
      dc.onopen = () => this.tell(p);
      dc.onmessage = e => { try { const m = JSON.parse(e.data); if (m.t === 'talk') { p.remote = { on: !!m.on, to: m.to || 'all' }; if (m.kind) p.kind = m.kind; if (m.name && !p.uname) p.uname = m.name; this.mix(); this.emit('peers'); } } catch (x) {} };
    }
    drop(p, keep) {
      clearTimeout(p.discT); clearTimeout(p.candT);
      if (p.pc) { try { p.pc.close(); } catch (e) {} } p.pc = null; p.dc = null; p.sender = null;
      if (p.track) { p.track.stop(); p.track = null; }
      if (p.audio) { p.audio.srcObject = null; p.audio = null; }
      p.remote = { on: false, to: 'all' }; p.state = keep ? 'retrying' : 'closed'; p.cands = []; p.pending = [];
      if (keep) this.emit('peers');
    }

    /* ---------- what I hear ---------- */
    talkingToMe(p) { return p.remote.on && (p.remote.to === 'all' || p.remote.to === this.client); }
    ducked() { for (const p of this.peers.values()) if (p.kind !== 'scanner' && p.state === 'connected' && this.talkingToMe(p)) return true; return false; }
    mix() {
      const d = this.ducked();
      this.peers.forEach(p => { if (p.audio) p.audio.volume = T.volume(this.prefs, { scanner: p.kind === 'scanner', muteKey: 'p:' + p.user_id + ':' + p.kind }, d); });
      this.streams.forEach((s, id) => { s.el.volume = T.volume(this.prefs, { scanner: true, muteKey: 's:' + id }, d) * (s.gain || 1); });
    }
    setPref(k, v) { this.prefs[k] = v; this.save(); this.mix(); this.emit('prefs'); }
    toggleMute(key) { this.prefs.mute[key] = !this.prefs.mute[key]; if (!this.prefs.mute[key]) delete this.prefs.mute[key]; this.save(); this.mix(); this.emit('peers'); }
    sink(el) { if (this.prefs.out && el.setSinkId) el.setSinkId(this.prefs.out).catch(() => {}); }
    async setOut(id) { this.prefs.out = id || ''; this.save(); const all = [...[...this.peers.values()].map(p => p.audio), ...[...this.streams.values()].map(s => s.el)].filter(Boolean);
      for (const el of all) if (el.setSinkId) await el.setSinkId(this.prefs.out).catch(() => {}); this.emit('devices'); }
    resume() { this.needsTap = false; [...this.peers.values()].forEach(p => p.audio && p.audio.play().catch(() => {})); this.streams.forEach(s => s.el.play().catch(() => {})); this.emit('status'); }

    /* ---------- stream scanners (team list) ---------- */
    async loadScanners() {
      const r = await C().client.from('talk_scanners').select('*').order('name');
      if (r.error) throw r.error; this.scanners = r.data;
      for (const id of [...this.streams.keys()]) if (!this.scanners.some(s => s.id === id)) this.stopStream(id);
      this.scanners.forEach(s => { if (this.prefs.streams[s.id] && !this.streams.has(s.id) && !T.isPlayerPage(s.url)) this.playStream(s); });
      this.emit('scanners');
    }
    setStream(id, on) {
      if (on) this.prefs.streams[id] = true; else delete this.prefs.streams[id]; this.save();
      const s = this.scanners.find(x => x.id === id);
      if (on && s && !T.isPlayerPage(s.url)) this.playStream(s); else this.stopStream(id);
      this.emit('scanners');
    }
    playStream(s) {
      this.stopStream(s.id);
      const el = new Audio(); el.preload = 'none'; el.setAttribute('data-talk-stream', s.id);
      const st = { el, state: 'loading', url: s.url, since: 0, progress: Date.now() };
      const set = v => { if (st.state !== v) { st.state = v; this.emit('scanners'); } };
      const retry = (ms, v) => { set(v); clearTimeout(st.retry); st.retry = setTimeout(() => { if (this.streams.get(s.id) === st) { st.progress = Date.now(); el.src = s.url; el.play().catch(() => {}); } }, ms); };
      el.onplaying = () => { if (st.state !== 'playing') st.since = Date.now(); st.progress = Date.now(); set('playing'); };
      el.ontimeupdate = () => { st.progress = Date.now(); if (st.state === 'buffering') { st.since = st.since || Date.now(); set('playing'); } };
      el.onwaiting = el.onstalled = () => { if (st.state === 'playing') set('buffering'); };
      el.onended = () => retry(3000, 'reconnecting');   // a live stream that "ends" has dropped: reconnect
      el.onerror = () => retry(15000, 'error');
      // watchdog: no audio progress for 20 s while it says connected → reconnect
      st.dog = setInterval(() => { if (this.streams.get(s.id) !== st) return clearInterval(st.dog);
        if ((st.state === 'playing' || st.state === 'buffering') && Date.now() - st.progress > 20000) retry(500, 'reconnecting'); }, 5000);
      this.streams.set(s.id, st); this.sink(el); el.src = s.url; this.mix();
      el.play().catch(e => { if (e.name === 'NotAllowedError') { this.needsTap = true; this.emit('status'); } });
    }
    stopStream(id) { const st = this.streams.get(id); if (!st) return; clearTimeout(st.retry); clearInterval(st.dog); st.el.pause(); st.el.removeAttribute('src'); st.el.load(); this.streams.delete(id); }
    stopStreams() { [...this.streams.keys()].forEach(id => this.stopStream(id)); }
    async saveScanner(s) {
      const row = { name: String(s.name || '').trim().slice(0, 60), url: String(s.url || '').trim(), note: s.note ? String(s.note).slice(0, 200) : null };
      if (!row.name) throw new Error('Give the scanner a name.');
      if (!/^https:\/\/\S{4,500}$/.test(row.url)) throw new Error('The stream address must start with https:// (a browser cannot play http streams on this site).');
      const r = s.id ? await C().client.from('talk_scanners').update(Object.assign(row, { updated_at: new Date().toISOString() })).eq('id', s.id) : await C().client.from('talk_scanners').insert(row);
      if (r.error) throw r.error; await this.loadScanners();
    }
    async removeScanner(id) { const r = await C().client.from('talk_scanners').delete().eq('id', id); if (r.error) throw r.error; this.setStream(id, false); await this.loadScanners(); }
    destroy() { this.leave(true); this.stopStreams(); this.subs.clear(); }
  }
  T.Talk = Talk;

  /* ================= UI ================= */
  const editable = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  T.panel = function (sid, opts) {
    opts = opts || {};
    const tb = new Talk(sid), put = (el, ...k) => el.replaceChildren(...k.flat(9).filter(x => x != null && x !== false));
    const toast = (m, t) => (NS.ui.toast ? NS.ui.toast(m, t) : console.log(m));
    const statusTag = h('span', { class: 'tag', id: 'tbStatus' }), err = h('p', { class: 'tb-err', id: 'tbError', hidden: true });
    const joinBtn = h('button', { class: 'btn sm primary', id: 'tbJoin' }), tap = h('button', { class: 'btn sm warn', id: 'tbTap', hidden: true, onclick: () => tb.resume() }, 'Tap to hear audio');
    const copyBtn = h('button', { class: 'btn sm', id: 'tbCopy', title: 'Link for crew and field reporters: they sign in with their own Graphics Studio account', onclick: () => navigator.clipboard.writeText(T.url(sid)).then(() => toast('Talkback link copied.', 'ok'), () => NS.ui.prompt('Talkback link', T.url(sid))) }, 'Copy crew link');
    const head = h('div', { class: 'tb-head' }, h('b', {}, 'Talkback'), statusTag, h('span', { class: 'sp' }), tap, opts.compact ? null : copyBtn, joinBtn, opts.onClose ? h('button', { class: 'btn sm', id: 'tbClose', title: 'Close the panel (also leaves the talkback)', onclick: opts.onClose }, '×') : null);

    // before joining: what this device is
    const kindSel = h('select', { id: 'tbKind', 'aria-label': 'This device is' }, h('option', { value: 'crew' }, 'My microphone (crew talkback)'), h('option', { value: 'scanner' }, 'A scanner radio plugged into this computer'));
    const labelIn = h('input', { type: 'text', id: 'tbLabel', maxlength: '60', placeholder: 'Name on the talkback (optional, e.g. Field 2)', 'aria-label': 'Name on the talkback' });
    const pre = h('div', { class: 'tb-pre', id: 'tbPre' }, h('label', {}, 'This device: ', kindSel), labelIn,
      h('p', { class: 'hint' }, 'Wear headphones. Talkback is never sent to the OBS outputs, but if OBS captures this computer\'s sound, choose an earpiece below that OBS does not capture.'));

    // push-to-talk
    const targetSel = h('select', { id: 'tbTarget', 'aria-label': 'Talk to', onchange: () => tb.setTarget(targetSel.value) });
    const talkBtn = h('button', { class: 'tb-talk', id: 'tbTalk', type: 'button' }, 'Hold to talk');
    const latch = h('input', { type: 'checkbox', id: 'tbLatch', onchange: () => { tb.latched = latch.checked; tb.setTalk(latch.checked); } });
    const meter = h('div', { class: 'tb-meter' }, h('i', {}));
    const keyHint = h('span', { class: 'hint', id: 'tbKeyHint' });
    const ptt = h('div', { class: 'tb-ptt', id: 'tbPtt', hidden: true }, talkBtn, h('div', { class: 'tb-pttside' }, h('label', {}, 'To ', targetSel), h('label', {}, latch, ' Lock talk on'), meter, keyHint));
    const scanNote = h('p', { class: 'tb-scannote', id: 'tbScanNote', hidden: true }, 'Sending this computer\'s scanner input to the crew (always on). Keep this tab open.', meter.cloneNode(true));
    const down = e => { if (e.button > 0) return; e.preventDefault(); try { talkBtn.setPointerCapture(e.pointerId); } catch (x) {} tb.setTalk(true); };
    const up = () => { if (!tb.latched) tb.setTalk(false); };
    talkBtn.addEventListener('pointerdown', down); talkBtn.addEventListener('pointerup', up); talkBtn.addEventListener('pointercancel', up); talkBtn.addEventListener('lostpointercapture', up);
    talkBtn.addEventListener('contextmenu', e => e.preventDefault());

    const crew = h('div', { class: 'tb-list', id: 'tbCrew' });
    const scanVol = h('input', { type: 'range', min: '0', max: '1', step: '0.05', id: 'tbScanVol', 'aria-label': 'Scanner volume', oninput: () => tb.setPref('scanVol', +scanVol.value) });
    const duck = h('input', { type: 'checkbox', id: 'tbDuck', onchange: () => tb.setPref('duck', duck.checked) });
    const scanList = h('div', { class: 'tb-list', id: 'tbScanners' });
    const scanLive = h('span', { class: 'tag', id: 'tbScanLive' });
    const scanBox = h('div', { class: 'tb-sec', id: 'tbScanBox' }, h('h4', {}, 'Scanner audio', scanLive), h('div', { class: 'tb-row' }, h('label', {}, 'Volume ', scanVol), h('label', {}, duck, ' Dip while crew talks to me')), scanList);
    const crewVol = h('input', { type: 'range', min: '0', max: '1', step: '0.05', id: 'tbCrewVol', 'aria-label': 'Crew volume', oninput: () => tb.setPref('crewVol', +crewVol.value) });
    const crewBox = h('div', { class: 'tb-sec' }, h('h4', {}, 'Crew ', h('label', { class: 'hint' }, 'volume ', crewVol)), crew);

    const micSel = h('select', { id: 'tbMic', 'aria-label': 'Microphone', onchange: () => tb.setMic(micSel.value).catch(e => toast(msg(e), 'err')) });
    const outSel = h('select', { id: 'tbOut', 'aria-label': 'Earpiece', onchange: () => tb.setOut(outSel.value) });
    const keyBtn = h('button', { class: 'btn sm', id: 'tbKey', onclick: () => { keyBtn.textContent = 'Press a key…'; capture = true; } });
    let capture = false;
    const settings = h('details', { class: 'tb-sec', id: 'tbSettings' }, h('summary', {}, 'Devices and push-to-talk key'),
      h('label', {}, 'Microphone / line-in ', micSel), h('label', {}, 'Earpiece (output) ', outSel),
      h('p', { class: 'hint', id: 'tbOutHint' }), h('label', {}, 'Push-to-talk key (hold) ', keyBtn));
    /* Share a scanner input (e.g. BlackHole 2ch) from this computer while you talk as crew: a second, send-only
       connection of kind 'scanner' with its own settings, so one computer can be both crew and the scanner. */
    const share = new Talk(sid, { iceServers: tb.o.iceServers, prefsKey: SHARE_KEY, kind: 'scanner' });
    const shareDev = h('select', { id: 'tbShareDev', 'aria-label': 'Scanner input to share' });
    const shareName = h('input', { id: 'tbShareName', maxlength: '60', placeholder: 'Scanner – fire dispatch', 'aria-label': 'Scanner name' });
    const shareBtn = h('button', { class: 'btn sm primary', id: 'tbShareBtn' }, 'Start sharing');
    const shareStatus = h('span', { class: 'tag', id: 'tbShareStatus' });
    const shareErr = h('p', { class: 'tb-err', id: 'tbShareError', hidden: true });
    const shareBox = h('details', { class: 'tb-sec', id: 'tbShare' }, h('summary', {}, 'Share a scanner input from this computer ', shareStatus),
      h('p', { class: 'hint' }, 'Send a scanner app or player to the crew from this computer, e.g. through BlackHole (Mac) or VB-Cable (Windows). Always on, to everyone.'),
      h('label', {}, 'Input ', shareDev), h('label', {}, 'Name ', shareName),
      h('div', { class: 'tb-row' }, shareBtn), shareErr);
    const el = h('div', { class: 'tb' + (opts.compact ? ' compact' : ''), id: 'talkback' }, head, err, pre, ptt, scanNote, crewBox, scanBox, shareBox, settings);
    let devs = [];
    shareBtn.onclick = async () => {
      if (share.joined) { await share.leave(); drawShare(); return; }
      const problem = T.shareProblem(shareDev.value, tb.prefs.mic, tb.prefs.out, devs);
      if (problem) { shareErr.hidden = false; shareErr.textContent = problem; return; }
      shareBtn.disabled = true;
      try {
        share.prefs.mic = shareDev.value;
        await share.join('scanner', shareName.value.trim() || 'Scanner – ' + ((tb.prefs.label || '').trim() || 'shared'));
      } catch (e) { shareErr.hidden = false; shareErr.textContent = msg(e); }
      shareBtn.disabled = false; drawShare();
    };
    function drawShare() {
      shareBox.hidden = !(tb.joined && tb.kind === 'crew');
      if (shareBox.hidden && share.joined) share.leave();
      const n = [...share.peers.values()].filter(p => p.state === 'connected').length;
      const st = share.joined ? (share.status === 'on' ? ['Sharing · ' + n + ' linked', 'ok'] : ['Starting…', 'warn']) : share.status === 'error' ? ['Error', 'err'] : ['Off', ''];
      shareStatus.className = 'tag ' + st[1]; shareStatus.textContent = st[0];
      shareBtn.textContent = share.joined ? 'Stop sharing' : 'Start sharing'; shareBtn.className = 'btn sm ' + (share.joined ? '' : 'primary');
      shareDev.disabled = shareName.disabled = share.joined;
      if (share.joined) shareErr.hidden = true;
      else if (share.error) { shareErr.hidden = false; shareErr.textContent = share.error; }
      if (!shareName.value) shareName.value = share.prefs.label || '';
    }
    const offShare = share.on(w => { if (w !== 'level') drawShare(); });

    joinBtn.onclick = async () => {
      if (tb.joined) { await tb.leave(); return; }
      joinBtn.disabled = true;
      try { await tb.join(kindSel.value, labelIn.value.trim()); } catch (e) { toast(msg(e), 'err'); }
      joinBtn.disabled = false; devices();
    };

    async function devices() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      const d = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const ins = d.filter(x => x.kind === 'audioinput'), outs = d.filter(x => x.kind === 'audiooutput'); devs = d;
      const want = shareDev.value || share.prefs.mic;
      put(shareDev, h('option', { value: '' }, 'Choose…'), ins.filter(x => x.deviceId && x.deviceId !== 'default').map((x, i) => h('option', { value: x.deviceId, selected: x.deviceId === want }, x.label || 'Input ' + (i + 1))));
      put(micSel, h('option', { value: '' }, 'Default'), ins.filter(x => x.deviceId && x.deviceId !== 'default').map((x, i) => h('option', { value: x.deviceId, selected: x.deviceId === tb.prefs.mic }, x.label || 'Input ' + (i + 1))));
      const canOut = 'setSinkId' in HTMLMediaElement.prototype;
      put(outSel, h('option', { value: '' }, 'Default'), canOut ? outs.filter(x => x.deviceId && x.deviceId !== 'default').map((x, i) => h('option', { value: x.deviceId, selected: x.deviceId === tb.prefs.out }, x.label || 'Output ' + (i + 1))) : null);
      outSel.disabled = !canOut;
      settings.querySelector('#tbOutHint').textContent = canOut ? 'Pick your headphones so talkback stays out of anything OBS captures.' : 'This browser always plays through the system output; set headphones as the system output.';
    }
    navigator.mediaDevices && navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener('devicechange', devices);

    function drawStatus() {
      const st = { off: ['Not connected', ''], connecting: ['Connecting…', 'warn'], on: ['Connected', 'ok'], error: ['Error', 'err'] }[tb.status];
      const n = [...tb.peers.values()].filter(p => p.state === 'connected').length;
      statusTag.className = 'tag ' + st[1]; statusTag.textContent = st[0] + (tb.status === 'on' ? ' · ' + n + ' linked' + (tb.kind === 'scanner' ? ' · scanner radio' : '') : '');
      joinBtn.textContent = tb.joined ? 'Leave' : 'Join talkback'; joinBtn.className = 'btn sm ' + (tb.joined ? '' : 'primary');
      err.hidden = !tb.error; err.textContent = tb.error || '';
      tap.hidden = !tb.needsTap;
      pre.hidden = tb.joined; ptt.hidden = !tb.joined || tb.kind === 'scanner'; scanNote.hidden = !(tb.joined && tb.kind === 'scanner');
      crewBox.hidden = scanBox.hidden = tb.kind === 'scanner' && tb.joined;
      drawShare();
      kindSel.value = tb.kind; if (!labelIn.value) labelIn.value = tb.prefs.label || '';
      keyBtn.textContent = T.keyName(tb.prefs.key); keyHint.textContent = 'or hold ' + T.keyName(tb.prefs.key);
    }
    function drawTalk() {
      talkBtn.classList.toggle('on', tb.talking); talkBtn.textContent = tb.talking ? (tb.target === 'all' ? 'TALKING TO EVERYONE' : 'TALKING TO ' + (tb.peers.get(tb.target) ? tb.displayName(tb.peers.get(tb.target)).toUpperCase() : '…')) : 'Hold to talk';
      latch.checked = tb.latched;
    }
    function drawPeers() {
      const crewP = [...tb.peers.values()].filter(p => p.kind !== 'scanner'), radios = [...tb.peers.values()].filter(p => p.kind === 'scanner');
      const cur = targetSel.value || tb.target;
      put(targetSel, h('option', { value: 'all' }, 'Everyone'), crewP.map(p => h('option', { value: p.id, selected: p.id === cur }, tb.displayName(p))));
      if (![...targetSel.options].some(o => o.value === tb.target)) { tb.setTarget('all'); }
      targetSel.value = tb.target;
      const STATE = { connected: '', connecting: 'connecting…', new: 'connecting…', retrying: 'reconnecting…', failed: 'could not connect', disconnected: 'reconnecting…', closed: '' };
      const stateTxt = p => p.state in STATE ? STATE[p.state] : p.state;
      put(crew, !tb.joined ? h('p', { class: 'hint' }, 'Join to talk with the crew on this session.') : !crewP.length ? h('p', { class: 'hint' }, 'Nobody else is on the talkback yet.') : crewP.map(p => {
        const key = 'p:' + p.user_id + ':' + p.kind, muted = !!tb.prefs.mute[key], talking = p.state === 'connected' && p.remote.on;
        return h('div', { class: 'tb-item' + (talking ? ' talking' : ''), 'data-peer': p.id },
          h('span', { class: 'tb-dot ' + (p.state === 'connected' ? 'ok' : 'warn') }), h('span', { class: 'tb-name' }, tb.displayName(p)),
          talking ? h('span', { class: 'tag ' + (tb.talkingToMe(p) ? 'ok' : '') }, tb.talkingToMe(p) ? (p.remote.to === 'all' ? 'talking' : 'talking to you') : 'talking to someone else') : h('span', { class: 'hint' }, stateTxt(p)),
          h('span', { class: 'sp' }), h('button', { class: 'btn sm' + (muted ? ' warn' : ''), 'data-mute': key, title: muted ? 'Unmute' : 'Mute (only for you)', onclick: () => tb.toggleMute(key) }, muted ? 'Muted' : 'Mute'));
      }));
      drawScanners(radios);
      drawStatus();
    }
    function drawScanners(radios) {
      radios = radios || [...tb.peers.values()].filter(p => p.kind === 'scanner');
      const canEdit = C().can && C().can('admin', 'producer');
      const rows = [];
      let live = 0;
      radios.forEach(p => { const key = 'p:' + p.user_id + ':scanner', muted = !!tb.prefs.mute[key], ok = p.state === 'connected';
        if (ok && !muted) live++;
        rows.push(h('div', { class: 'tb-item', 'data-radio': p.id }, h('span', { class: 'tb-dot ' + (ok ? 'ok' : 'warn') }), h('span', { class: 'tb-name' }, tb.displayName(p)), h('span', { class: 'tag' }, 'radio'),
          h('span', { class: 'tag ' + (ok ? 'ok' : 'warn'), 'data-stream-status': '' }, ok ? 'Connected · ' + ago(p.since || Date.now()) : 'Connecting…'),
          h('span', { class: 'sp' }), h('button', { class: 'btn sm' + (muted ? ' warn' : ''), onclick: () => tb.toggleMute(key) }, muted ? 'Off' : 'On'))); });
      tb.scanners.forEach(s => { const st = tb.streams.get(s.id), on = !!tb.prefs.streams[s.id];
        if (T.isPlayerPage(s.url)) {   // a provider's web player: its own window, outside the talkback mixer
          const pl = T.playerOpen(s.id); if (pl) live++;
          rows.push(h('div', { class: 'tb-item', 'data-stream': s.id, 'data-player': '' }, h('span', { class: 'tb-dot' + (pl ? ' ok' : '') }),
            h('span', { class: 'tb-name', title: s.note || s.url }, s.name),
            h('span', { class: 'tag' + (pl ? ' ok' : ''), 'data-stream-status': '', title: pl ? 'The player window is open. Whether it is playing is shown in that window.' : '' }, pl ? 'Player open · ' + ago(pl.since) : 'Player closed'),
            h('span', { class: 'hint', title: 'Plays in its own window through this computer\'s default output: talkback volume, dipping and earpiece choice do not apply.' }, 'web player'),
            h('span', { class: 'sp' }), h('button', { class: 'btn sm', 'data-player-open': s.id, onclick: () => { if (!T.openPlayer(s)) toast('The browser blocked the player window; allow pop-ups for this site.', 'err'); } }, 'Open player'),
            canEdit ? h('button', { class: 'btn sm', title: 'Edit', onclick: () => editScanner(s) }, '✎') : null));
          return;
        }
        const ss = T.streamStatus(st, on); if (on && st && st.state === 'playing') live++;
        rows.push(h('div', { class: 'tb-item', 'data-stream': s.id }, h('span', { class: 'tb-dot ' + ss.cls }),
          h('span', { class: 'tb-name', title: s.note || s.url }, s.name),
          on ? h('span', { class: 'tag ' + ss.cls, 'data-stream-status': '', title: st && st.state === 'error' ? 'Nothing playable at this address. If it is a web page rather than an audio stream, use the provider\'s player page instead.' : '' }, ss.text) : null,
          h('span', { class: 'sp' }), h('button', { class: 'btn sm' + (on ? ' primary' : ''), 'data-stream-toggle': s.id, onclick: () => tb.setStream(s.id, !on) }, on ? 'On' : 'Off'),
          canEdit ? h('button', { class: 'btn sm', title: 'Edit', onclick: () => editScanner(s) }, '✎') : null)); });
      scanLive.textContent = live ? live + ' connected' : 'none connected'; scanLive.className = 'tag ' + (live ? 'ok' : '');
      put(scanList, rows.length ? rows : h('p', { class: 'hint' }, 'No scanner feeds yet.' + (canEdit ? ' Add a stream below, or join a computer with a scanner radio as "A scanner radio".' : ' A producer can add stream feeds; a computer with a scanner radio can join as "A scanner radio".')),
        canEdit ? h('button', { class: 'btn sm', id: 'tbAddScanner', onclick: () => editScanner({}) }, '+ Add scanner stream') : null);
    }
    async function editScanner(s) {
      const name = h('input', { type: 'text', value: s.name || '', maxlength: '60', id: 'tbScName', placeholder: 'e.g. Sonoma County Fire' });
      const url = h('input', { type: 'url', value: s.url || '', id: 'tbScUrl', placeholder: 'https://…', style: 'width:100%' });
      const note = h('input', { type: 'text', value: s.note || '', maxlength: '200', id: 'tbScNote', placeholder: 'optional note' });
      const m = h('p', { class: 'hint' });
      const body = h('div', { class: 'tb-form' }, h('label', {}, 'Name'), name, h('label', {}, 'Address (https): an audio stream, or a web player page'), url, h('label', {}, 'Note'), note,
        h('p', { class: 'hint' }, 'An audio stream a browser can play (MP3/AAC, e.g. your own Icecast, rdio-scanner or SDRTrunk stream) plays in the talkback mixer, with scanner volume and dipping. A web player page (e.g. a Broadcastify feed\'s listen or pop-out page) opens in its own window instead and plays through the computer\'s default output. Only add feeds NWTT is allowed to listen to under the provider\'s terms. Everyone on the team sees this list; it is never put on air.'), m);
      const btns = [{ label: 'Cancel', value: null }];
      if (s.id) btns.push({ label: 'Remove', danger: true, onclick: async () => { try { await tb.removeScanner(s.id); return true; } catch (e) { m.textContent = msg(e); return false; } } });
      btns.push({ label: 'Save', primary: true, onclick: async () => { try { await tb.saveScanner({ id: s.id, name: name.value, url: url.value, note: note.value }); return true; } catch (e) { m.textContent = msg(e); return false; } } });
      await NS.ui.dialog(s.id ? 'Edit scanner stream' : 'Add scanner stream', body, btns, { width: '520px' });
    }

    const onKey = e => {
      if (capture && e.type === 'keydown') { e.preventDefault(); capture = false; if (e.code !== 'Escape') tb.setPref('key', e.code); drawStatus(); return; }
      if (e.code !== tb.prefs.key || e.repeat || editable(e.target) || !tb.joined || tb.kind === 'scanner') return;
      e.preventDefault(); e.stopPropagation();
      if (e.type === 'keydown') tb.setTalk(true); else if (!tb.latched) tb.setTalk(false);
    };
    const onBlur = () => { if (!tb.latched) tb.setTalk(false); };
    addEventListener('keydown', onKey, true); addEventListener('keyup', onKey, true); addEventListener('blur', onBlur);
    const off = tb.on(w => {
      if (w === 'level') { const bars = el.querySelectorAll('.tb-meter i'); const on = tb.talking || tb.kind === 'scanner'; bars.forEach(b => { b.style.width = Math.min(100, Math.round(tb.level * 160)) + '%'; b.style.opacity = on ? 1 : 0.35; }); return; }
      if (w === 'talk') { drawTalk(); drawPeers(); return; }
      if (w === 'scanners') { drawScanners(); return; }
      drawPeers(); drawTalk();
    });
    scanVol.value = tb.prefs.scanVol; crewVol.value = tb.prefs.crewVol; duck.checked = tb.prefs.duck;
    drawPeers(); drawTalk(); devices();
    tb.loadScanners().catch(e => put(scanList, h('p', { class: 'tb-err' }, 'Scanner list: ' + msg(e))));
    // keep the connection labels current (player windows closed, "Connected · 5 min"), redrawing only on a change
    const sig = () => [Math.floor(Date.now() / 60000), ...tb.scanners.map(x => (T.playerOpen(x.id) ? 'o' : '') + ((tb.streams.get(x.id) || {}).state || ''))].join('|');
    let lastSig = sig();
    const tick = setInterval(() => { const g = sig(); if (g !== lastSig) { lastSig = g; drawScanners(); } }, 2000);
    const destroy = () => { clearInterval(tick); removeEventListener('keydown', onKey, true); removeEventListener('keyup', onKey, true); removeEventListener('blur', onBlur);
      navigator.mediaDevices && navigator.mediaDevices.removeEventListener && navigator.mediaDevices.removeEventListener('devicechange', devices); off(); offShare(); share.destroy(); tb.destroy(); el.remove(); };
    return { el, talk: tb, share, destroy };
  };

  /* Floating talkback panel (one per page). Toggling it again closes it and leaves the talkback. */
  T.dock = function (sid) {
    if (T.current && T.current.sid === sid) { T.closeDock(); return null; }
    T.closeDock();
    const box = h('div', { class: 'tb-dock', id: 'talkDock', role: 'region', 'aria-label': 'Talkback' });
    const p = T.panel(sid, { onClose: () => T.closeDock() });
    box.append(p.el); document.body.append(box);
    T.current = { sid, panel: p, box };
    const stop = () => { if (T.current && T.current.box === box && !location.hash.includes(sid)) T.closeDock(); };
    addEventListener('hashchange', stop); T.current.unhook = () => removeEventListener('hashchange', stop);
    return p;
  };
  T.closeDock = function () { const c = T.current; if (!c) return; T.current = null; c.unhook && c.unhook(); c.panel.destroy(); c.box.remove(); };
  T.button = (sid, extra) => h('button', Object.assign({ class: 'btn sm', title: 'Crew talkback and scanner audio, in your headphones (never on air)', onclick: () => T.dock(sid) }, extra || {}), 'Talkback');
})();
