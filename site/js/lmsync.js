/* Live Map session sync (Phase 4) for signed-in clients (Live Map Studio, Producer Deck).
   The server is the source of truth: broadcast_map_state holds the PREVIEW (preview_state / preview_version) and the
   LIVE map (state / version), lock and automatic-sync flags; broadcast_sessions holds the controller.
   - Updates arrive by Supabase Realtime (postgres_changes, RLS-filtered); polling every few seconds is the fallback and
     the reconnect path, and the whole state is reloaded on every (re)subscribe, so nothing is missed.
   - Edits are versioned: preview saves are debounced (~250 ms) and serialized; a write based on an old version is
     refused by the server (version_conflict) and the client reloads the latest instead of overwriting someone else.
   - Live edits (Deck in Live mode, automatic sync) are throttled and controller-only; the lock blocks them server-side.
   - Heartbeats (15 s) report this client's presence and return the server clock, used for radar timing.
   Only map state goes over the wire, never imagery: every screen fetches radar and data itself. */
(function () {
  const C = () => NS.Cloud, S = () => NS.LiveMap.State;
  const cid = () => { try { let x = sessionStorage.getItem('lm.client'); if (!x) { x = Math.random().toString(36).slice(2, 12); sessionStorage.setItem('lm.client', x); } return x; } catch (e) { return Math.random().toString(36).slice(2, 12); } };

  class SessionSync {
    constructor(id, o) {
      this.id = id; this.o = Object.assign({ kind: 'studio', label: 'Live Map Studio' }, o || {}); this.client = this.o.kind + cid();
      this.session = null; this.live = null; this.liveVersion = 0; this.preview = null; this.previewVersion = 0; this.locked = false; this.liveControl = false; this.updatedAt = null; this.previewBy = null;
      this.hb = null; this.offset = 0; this.rt = 'connecting'; this.lastSync = 0; this.error = null; this.listeners = new Set(); this.presets = [];
      this.pending = null; this.saving = null; this.liveQ = null; this.liveSending = null; this.stopped = false;
    }
    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    emit(what) { this.listeners.forEach(fn => { try { fn(what || 'state', this); } catch (e) { console.error(e); } }); }
    now() { return Date.now() + this.offset; }
    me() { return C().user && C().user.id; }
    isController() { return !!(this.session && this.session.controller_id && this.session.controller_id === this.me()); }
    ended() { return !this.session || ['ended', 'archived'].includes(this.session.status); }
    canPrepare() {
      if (!this.session || this.ended()) return false; if (C().can('admin')) return true; if (!C().can('producer', 'operator')) return false;
      const s = this.session, me = this.me(); return [s.created_by, s.producer_id, s.controller_id].includes(me) || (this.members || []).some(m => m.user_id === me && ['producer', 'operator'].includes(m.session_role));
    }
    differs() { return this.preview && this.live ? S().diff(this.preview, this.live) : this.preview ? ['everything'] : []; }

    async start() {
      await this.load();
      this.chan = C().client.channel('lm-' + this.id + '-' + this.client)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'broadcast_map_state', filter: 'session_id=eq.' + this.id }, p => this.applyRow(p.new))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'broadcast_sessions', filter: 'id=eq.' + this.id }, p => { if (p.new && p.new.id) { this.session = Object.assign({}, this.session, p.new); this.lastSync = Date.now(); this.emit('session'); } })
        .subscribe(st => { if (this.stopped) return; this.rt = st; if (st === 'SUBSCRIBED') this.load().catch(() => {}); this.emit('conn'); });
      this.poll = setInterval(() => { if (Date.now() - this.lastSync > (this.rt === 'SUBSCRIBED' ? 30000 : 4000)) this.load().catch(e => { this.error = C().msg(e); this.emit('conn'); }); else this.emit('tick'); }, 4000);
      this.beat(); this.hb = setInterval(() => this.beat(), 15000);
      this._outChan();
      this._vis = () => { if (!document.hidden) this.load().catch(() => {}); }; document.addEventListener('visibilitychange', this._vis);
      this._online = () => { this.load().catch(() => {}); this.beat(); }; addEventListener('online', this._online);
      this.loadPresets().catch(() => {});
    }
    /* Direct nudge to the OBS outputs (map version only, same payload as the server's realtime.send). The server's
       database broadcast can drop a message after the channel has been idle, which left OBS waiting for its next poll;
       this second path goes straight over this client's websocket. Outputs fetch and version-check the state either
       way, so a duplicate or stray nudge only costs one extra read. */
    _outChan() {
      const key = this.session && this.session.channel_key; if (!key || this.outChan) return;
      this.outChan = C().client.channel('nwtt-out-' + key); this.outChan.subscribe();
    }
    nudgeOutputs(v) {
      this._outChan(); if (!this.outChan || !(v > 0)) return;
      try { this.outChan.send({ type: 'broadcast', event: 'map', payload: { map_version: v } }).catch(() => {}); } catch (e) {}
    }
    stop() { this.stopped = true; clearInterval(this.poll); clearInterval(this.hb); if (this.chan) C().client.removeChannel(this.chan); if (this.outChan) C().client.removeChannel(this.outChan); document.removeEventListener('visibilitychange', this._vis); removeEventListener('online', this._online); }
    async load() {
      const [s, m] = await Promise.all([C().client.from('broadcast_sessions').select('*').eq('id', this.id).maybeSingle(), C().client.from('broadcast_map_state').select('*').eq('session_id', this.id).maybeSingle()]);
      if (s.error) throw s.error; if (m.error) throw m.error;
      if (!s.data) throw new Error('Session not found, or you are not assigned to it.');
      this.session = s.data; await this.loadMembers();
      this.applyRow(m.data, true); this.lastSync = Date.now(); this.error = null; this.emit('session');
    }
    async loadMembers() { const r = await C().client.from('session_members').select('user_id,session_role').eq('session_id', this.id); this.members = r.data || []; }
    applyRow(r, fromLoad) {
      if (!r || r.session_id !== this.id) { if (fromLoad && !r) { this.live = null; this.liveVersion = 0; this.preview = this.preview || null; } return; }
      let changed = false;
      if (r.version > this.liveVersion || (fromLoad && r.version !== this.liveVersion)) { this.liveVersion = r.version; this.live = r.version > 0 ? S().fromWire(r.state) : null; this.updatedAt = r.updated_at; this.lastAction = r.last_action; changed = true; }
      // Remote preview applies unless this client has unsaved edits (they are saved on top, version-checked).
      if ((r.preview_version > this.previewVersion || (fromLoad && r.preview_version !== this.previewVersion)) && !this.pending && !this.saving) { this.previewVersion = r.preview_version; this.preview = r.preview_state ? S().fromWire(r.preview_state) : null; this.previewBy = r.preview_updated_by; changed = true; }
      if (this.locked !== r.locked || this.liveControl !== r.live_control) { this.locked = r.locked; this.liveControl = r.live_control; changed = true; }
      this.lastSync = Date.now();
      if (changed) this.emit('map');
    }
    async beat() {
      if (this.stopped) return;
      const t0 = Date.now(), r = await C().client.rpc('bc_heartbeat', { p_session: this.id, p_client: this.client, p_kind: this.o.kind, p_label: this.o.label });
      if (r.error) { this.error = C().msg(r.error); this.emit('conn'); return; }
      const rtt = Date.now() - t0; this.offset = Date.parse(r.data.server_now) + rtt / 2 - Date.now();
      this.hbData = r.data; this.lastBeat = Date.now();
      if (r.data.map_version > this.liveVersion || r.data.preview_version > this.previewVersion || r.data.locked !== this.locked || r.data.live_control !== this.liveControl) this.load().catch(() => {});
      this.emit('presence');
    }

    /* ---------- preview ---------- */
    /* Local, optimistic: the UI shows it at once; the save follows (debounced, serialized, version-checked). */
    setPreview(st) {
      if (!this.canPrepare()) throw new Error('You are not assigned to prepare this session\'s map.');
      this.preview = S().normalize(st); this.pending = this.preview; this.emit('preview-local');
      clearTimeout(this._deb); this._deb = setTimeout(() => this.flush(), 250);
      if (this.liveControl && this.isController() && !this.locked) this.publishLive(this.preview, 'live').catch(() => {});   // automatic synchronization (errors are emitted)
    }
    async flush() {
      if (this.saving) { await this.saving.catch(() => {}); if (!this.pending) return; }
      const st = this.pending; if (!st) return; this.pending = null;
      this.saving = (async () => {
        const r = await C().client.rpc('bc_map_preview_save', { p_session: this.id, p_state: S().toWire(st), p_expected_version: this.previewVersion });
        if (r.error) {
          if (/version_conflict/.test(r.error.message || '')) { this.emit('conflict'); this.pending = null; await this.load(); throw new Error('Someone else changed the preview at the same time. Their version is now shown.'); }
          throw r.error;
        }
        this.previewVersion = r.data.preview_version; this.previewBy = this.me(); this.lastSync = Date.now(); this.emit('saved');
      })();
      try { await this.saving; } catch (e) { this.error = C().msg(e); this.emit('error', e); } finally { this.saving = null; }
      if (this.pending) return this.flush();
    }
    async settled() { clearTimeout(this._deb); await this.flush(); }

    /* ---------- live ---------- */
    async takeLive() {
      if (!this.isController()) throw new Error('Take control of this session first.');
      if (this.locked) throw new Error('The live map is locked.');
      await this.settled();
      const r = await C().client.rpc('bc_map_take_live', { p_session: this.id, p_expected_preview_version: this.previewVersion, p_expected_live_version: this.liveVersion });
      if (r.error) { if (/version_conflict/.test(r.error.message)) await this.load(); throw r.error; }
      this.applyRow(r.data); this.nudgeOutputs(r.data && r.data.version); return r.data;
    }
    /* Direct live edit (Deck Live mode, automatic sync). Latest-wins queue: while a publish is in flight only the newest
       pending state is kept; at most ~5 publishes per second. */
    publishLive(st, action) {
      if (!this.isController()) return Promise.reject(new Error('Take control of this session first.'));
      if (this.locked) return Promise.reject(new Error('The live map is locked.'));
      this.live = S().normalize(st); this.emit('live-local');
      this.liveQ = { st: this.live, action: action || 'deck' };
      if (!this.liveSending) this.liveSending = this._drainLive().finally(() => { this.liveSending = null; });
      return this.liveSending;
    }
    async _drainLive() {
      while (this.liveQ) {
        const { st, action } = this.liveQ; this.liveQ = null; const t0 = Date.now();
        const r = await C().client.rpc('bc_map_publish', { p_session: this.id, p_state: S().toWire(st), p_expected_version: this.liveVersion, p_action: action });
        if (r.error) { if (/version_conflict/.test(r.error.message)) { await this.load(); if (this.liveQ) continue; } this.error = C().msg(r.error); this.emit('error', r.error); throw r.error; }
        this.liveVersion = r.data.version; this.updatedAt = r.data.updated_at; this.lastSync = Date.now(); this.nudgeOutputs(r.data.version); this.emit('map');
        const wait = 200 - (Date.now() - t0); if (wait > 0 && this.liveQ) await new Promise(res => setTimeout(res, wait));
      }
    }
    async rpc(fn, args) { const r = await C().client.rpc(fn, Object.assign({ p_session: this.id }, args || {})); if (r.error) throw r.error; await this.load(); this.beat(); return r.data; }
    setLock(on) { return this.rpc('bc_map_set_lock', { p_on: !!on }); }
    setAutoSync(on) { return this.rpc('bc_map_set_live_control', { p_on: !!on }); }
    acquire() { return this.rpc('bc_acquire_control'); }
    release() { return this.rpc('bc_release_control'); }
    transfer(to) { return this.rpc('bc_transfer_control', { p_to: to, p_expected_version: this.session.version }); }

    /* ---------- saved presets (organisation-wide; map_presets kind 'view' with state.lm) ---------- */
    async loadPresets() {
      const r = await C().client.from('map_presets').select('id,name,kind,state,created_by,updated_at').eq('kind', 'view').order('name');
      this.presets = (r.data || []).filter(p => p.state && p.state.lm === 1); this.emit('presets'); return this.presets;
    }
    preset(id) { const p = this.presets.find(x => x.id === id); return p ? p.state : null; }
    async savePreset(name, st, id) {
      const row = { name: String(name).slice(0, 120), kind: 'view', state: S().presetFromState(st) };
      const r = id ? await C().client.from('map_presets').update(Object.assign(row, { updated_at: new Date().toISOString() })).eq('id', id).select().single() : await C().client.from('map_presets').insert(row).select().single();
      if (r.error) throw r.error; await this.loadPresets(); return r.data;
    }
    async deletePreset(id) { const r = await C().client.from('map_presets').delete().eq('id', id).select(); if (r.error) throw r.error; if (!r.data.length) throw new Error('You can only delete presets you created.'); await this.loadPresets(); }

    /* Connection summary for status bars. */
    connection() {
      const age = (Date.now() - this.lastSync) / 1000;
      if (!navigator.onLine) return { cls: 'err', text: 'Offline — reconnecting' };
      if (this.rt === 'SUBSCRIBED' && age < 45) return { cls: 'ok', text: 'Connected (realtime)' };
      if (age < 15) return { cls: 'warn', text: 'Connected (polling)' };
      return { cls: 'err', text: 'Reconnecting… last sync ' + Math.round(age) + ' s ago' };
    }
  }
  /* The context every action runs in (lmactions.js): target state, commit, clock, data lookups and side effects.
     hooks: { target(): 'preview'|'live', renderer(): the map showing the target, search(), pickSite(state),
              setTarget(mode), openPage, back, fullscreen, togglePreview, confirm(text) } */
  function actionContext(sync, hooks) {
    const D = () => NS.LiveMap.Data, target = hooks.target ? hooks.target() : 'preview';
    const base = () => target === 'live' ? (sync.live || sync.preview || S().defaultState()) : (sync.preview || sync.live || S().defaultState());
    const stations = () => D().feeds.stations.data || [];
    const warnRe = { tornado: /^Tornado Warning$/, severe: /^Severe Thunderstorm Warning$/, 'flash-flood': /^Flash Flood (Warning|Emergency)$/, any: /Warning$|Emergency$/ };
    const warnings = ev => D().activeAlerts(sync.now()).filter(a => warnRe[ev || 'any'].test(a.event));
    const r = hooks.renderer && hooks.renderer();
    return {
      target, now: () => sync.now(), state: base,
      session: { controller: sync.isController(), locked: sync.locked, liveControl: sync.liveControl, admin: C().can('admin'), hasPreview: !!sync.preview, differs: sync.differs().length > 0, canPrepare: sync.canPrepare() },
      commit: async (st, label) => { if (target === 'live') await sync.publishLive(st, 'deck'); else sync.setPreview(st); },
      frameTimes: () => { const x = r && r.rf; return x && x.frames ? x.frames.map(f => new Date(f.time).toISOString()) : []; },
      nearestSite: st => { const n = NS.Nexrad.nearestStation(stations(), st.camera.center[0], st.camera.center[1], st.radar.product === 'reflectivity' || st.radar.product === 'velocity'); return n && n.id; },
      siteType: st => { const x = stations().find(s => s.id === st.radar.site); return x && x.type; },
      pickSite: hooks.pickSite, search: hooks.search,
      warningCount: ev => D().feeds.alerts.data ? warnings(ev).length : 0,
      newestWarning: async ev => { const list = warnings(ev).slice().sort((a, b) => Date.parse(b.sent || 0) - Date.parse(a.sent || 0)); const a = list[0]; if (!a) return null;
        return { id: a.id, label: a.headline || a.event, event: a.event, expires: a.ends || a.expires, bounds: await D().alertBounds(a), center: null }; },
      nextWarning: async (ev, curId) => { const list = warnings(ev); if (!list.length) return null; const i = list.findIndex(a => a.id === curId), a = list[(i + 1) % list.length];
        return { id: a.id, label: a.headline || a.event, event: a.event, expires: a.ends || a.expires, bounds: await D().alertBounds(a), center: null }; },
      preset: id => sync.preset(id), obs: sync.obs || null,
      layerUnavailable: k => k === 'lightning' && !(NS.config && NS.config.lightningUrl) ? 'Lightning not configured (config.json → lightningUrl)' : null,
      takeLive: () => sync.takeLive(), setLock: on => sync.setLock(on), setAutoSync: on => sync.setAutoSync(on),
      toggleControl: () => sync.isController() ? sync.release() : sync.acquire(),
      setTarget: m => hooks.setTarget && hooks.setTarget(m), openPage: p => hooks.openPage && hooks.openPage(p), back: () => hooks.back && hooks.back(),
      fullscreen: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }, togglePreview: () => hooks.togglePreview && hooks.togglePreview()
    };
  }
  /* Run an action (or macro) with confirmation where the action asks for it. */
  async function run(spec, sync, hooks) {
    const d = NS.LiveMap.Actions.get(spec.action);
    if (d && d.confirm && hooks.confirm && !(await hooks.confirm(d.confirm))) return null;
    return NS.LiveMap.Actions.execute(spec, actionContext(sync, hooks));
  }
  NS.LiveMap = Object.assign(NS.LiveMap || {}, { SessionSync, actionContext, run });

  /* ---------- new-warning alerts for producers (Studio + Deck; never on the OBS output) ----------
     Watches the shared NWS alerts feed. The first load is the baseline (nothing announced); after that every newly issued
     tornado warning, severe thunderstorm warning, flash flood warning or any emergency raises a toast with "Go to it" and,
     if sound is on, a tone (tornado / emergency: three high beeps). Settings are per browser. */
  const WW_KEY = 'lm.warnAlerts.v1';
  const wwSettings = () => { try { return Object.assign({ sound: true, scope: 'severe' }, JSON.parse(localStorage.getItem(WW_KEY) || '{}')); } catch (e) { return { sound: true, scope: 'severe' }; } };
  const WW_RE = { severe: /^(Tornado Warning|Severe Thunderstorm Warning|Flash Flood Warning)$|Emergency$/, tornado: /^Tornado Warning$|Emergency$/ };
  let audioCtx = null;
  function beep(urgent) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audioCtx.currentTime, n = urgent ? 3 : 1, f = urgent ? 1046 : 784;
      for (let i = 0; i < n; i++) { const o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.frequency.value = f; o.type = 'square'; g.gain.setValueAtTime(0.0001, t0 + i * 0.28); g.gain.exponentialRampToValueAtTime(0.18, t0 + i * 0.28 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.28 + 0.22); o.connect(g).connect(audioCtx.destination); o.start(t0 + i * 0.28); o.stop(t0 + i * 0.28 + 0.24); }
    } catch (e) { /* no audio (autoplay policy until the producer clicks once): the toast still shows */ }
  }
  NS.LiveMap.WarnWatch = {
    settings: wwSettings,
    save: x => { try { localStorage.setItem(WW_KEY, JSON.stringify(Object.assign(wwSettings(), x))); } catch (e) {} },
    /** onNew(list of new alerts) is also given the toast container; returns stop(). */
    start(onGo) {
      const D = NS.LiveMap.Data, seen = new Set(); let primed = false;
      const box = document.createElement('div'); box.className = 'lm-toast'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'assertive'); document.body.append(box);
      const W = this; W.last = [];
      const un = D.feeds.alerts.use(f => {
        if (!f.data) return;
        const re = WW_RE[wwSettings().scope] || WW_RE.severe, now = Date.now();
        const cur = D.activeAlerts(now).filter(a => re.test(a.event));
        const fresh = primed ? cur.filter(a => !seen.has(a.id) && now - Date.parse(a.sent || 0) < 30 * 60000) : [];
        cur.forEach(a => seen.add(a.id)); primed = true;
        if (!fresh.length) return;
        W.last = fresh.concat(W.last).slice(0, 20);
        const urgent = fresh.some(a => /^Tornado Warning$|Emergency$/.test(a.event));
        if (wwSettings().sound) beep(urgent);
        fresh.slice(0, 3).forEach(a => {
          const el = document.createElement('div'); if (/Tornado|Emergency/.test(a.event)) el.className = 'tor';
          const b = document.createElement('b'); b.textContent = 'NEW ' + a.event.toUpperCase();
          const sm = document.createElement('small'); sm.textContent = (a.areaDesc || a.headline || '').slice(0, 160);
          const go = document.createElement('button'); go.className = 'btn sm primary'; go.textContent = 'Go to it'; go.onclick = () => { el.remove(); onGo && onGo(a); };
          const x = document.createElement('button'); x.className = 'btn sm'; x.textContent = 'Dismiss'; x.onclick = () => el.remove();
          el.append(b, sm, go, x); box.prepend(el); setTimeout(() => el.remove(), 90000);
        });
        while (box.children.length > 4) box.lastChild.remove();
      });
      return () => { un(); box.remove(); };
    }
  };
})();
