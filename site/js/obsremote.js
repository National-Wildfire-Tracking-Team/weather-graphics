/* OBS remote control, producer side (Producer Deck + Live Map Studio).
   OBS runs on the broadcaster's computer; an OBS bridge page there (broadcast/obs-bridge.html, obsbridge.js) reports
   OBS's scenes / sources and runs commands. This module:
   - lists the session's OBS bridges (output_tokens scope 'obs' + obs_bridges state; Realtime + 5 s polling),
   - queues commands (bc_obs_command: controller only, validated and audited on the server) and nudges the bridge
     directly over Realtime as well as via the server, then reports the command's result (done / failed / expired),
   - creates, renews and revokes OBS remote control links (manageDialog).
   The producer never sees or needs the OBS WebSocket password: it stays on the OBS computer. */
(function () {
  const C = () => NS.Cloud;
  const STALE_MS = 30000;
  const bridgeUrl = token => location.origin + '/broadcast/obs-bridge.html#t=' + token;

  class ObsRemote {
    constructor(sync) {
      this.sync = sync; this.id = sync.id; this.bridges = []; this.subs = new Set(); this.lastCmd = null;
      try { this.sel = localStorage.getItem('nwtt.obs.bridge.' + this.id) || null; } catch (e) { this.sel = null; }
    }
    on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
    emit() { this.subs.forEach(f => { try { f(); } catch (e) {} }); }
    async start() {
      await this.load();
      this.chan = C().client.channel('obs-' + this.id + '-' + Math.random().toString(36).slice(2, 8))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'obs_bridges', filter: 'session_id=eq.' + this.id }, p => { this._merge(p.new); })
        .subscribe();
      const key = this.sync.session && this.sync.session.channel_key;
      if (key) { this.out = C().client.channel('nwtt-obs-' + key); this.out.subscribe(); }
      this.poll = setInterval(() => this.load().catch(() => {}), 5000);
      return this;
    }
    stop() { clearInterval(this.poll); if (this.chan) C().client.removeChannel(this.chan); if (this.out) C().client.removeChannel(this.out); }
    async load() {
      const [t, b] = await Promise.all([
        C().client.from('output_tokens').select('id,label,created_at,expires_at,revoked_at,last_seen_at,last_status').eq('session_id', this.id).eq('scope', 'obs').is('revoked_at', null).order('created_at', { ascending: true }),
        C().client.from('obs_bridges').select('*').eq('session_id', this.id)]);
      if (t.error) throw t.error;
      const st = new Map((b.data || []).map(x => [x.token_id, x]));
      this.bridges = t.data.filter(x => Date.parse(x.expires_at) > Date.now()).map(x => Object.assign({ id: x.id, label: x.label, expires_at: x.expires_at, last_seen_at: x.last_seen_at }, { st: st.get(x.id) || null }));
      // No scene list from this session's bridges: also keep the newest list OBS reported for any session this user can see
      // (obs_bridges RLS), so the button editor can still suggest names while OBS is offline or set up for another session.
      if (!this.bridges.some(x => x.st && (x.st.scenes || []).length) && (!this._fbAt || Date.now() - this._fbAt > 60000)) {
        this._fbAt = Date.now();
        const f = await C().client.from('obs_bridges').select('scenes,updated_at').order('updated_at', { ascending: false }).limit(5);
        this.fallback = ((f && f.data) || []).find(x => (x.scenes || []).length) || null;
      }
      this.loaded = true; this.emit();
    }
    /* Scene list for suggestions: OBS's live list, else the newest one OBS reported (this session's bridges first). */
    known() {
      const live = this.reason() ? [] : this.scenes(); if (live.length) return { scenes: live, live: true };
      const own = this.bridges.map(x => x.st).filter(x => x && (x.scenes || []).length).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
      const k = own || this.fallback; return k ? { scenes: k.scenes, live: false, at: k.updated_at, own: !!own } : { scenes: [], live: false };
    }
    /* Why there is no live scene list, in plain words (null = there is one). */
    listNote() {
      const b = this.bridge();
      if (!b) return 'This session has no OBS link yet (or its link expired), so OBS can\'t send its scene list.';
      if (!this.online(b)) return 'The OBS bridge for this session isn\'t open on the OBS computer right now.';
      if (!b.st.obs_connected) return 'The OBS bridge is open but can\'t reach OBS on that computer.';
      return null;
    }
    _merge(row) { if (!row || !row.token_id) return; const b = this.bridges.find(x => x.id === row.token_id); if (b) { b.st = row; this.emit(); } else this.load().catch(() => {}); }

    /* ---------- the selected bridge ---------- */
    bridge() {
      const live = this.bridges.filter(b => this.online(b));
      return this.bridges.find(b => b.id === this.sel) || live[0] || this.bridges[0] || null;
    }
    select(id) { this.sel = id; try { localStorage.setItem('nwtt.obs.bridge.' + this.id, id); } catch (e) {} this.emit(); }
    online(b) { return !!(b && b.st && Date.now() - Date.parse(b.st.updated_at) < STALE_MS); }
    /* Why OBS can't be switched right now (null = it can). */
    reason() {
      const b = this.bridge();
      if (!b) return 'OBS remote control is not set up for this session';
      if (!this.online(b)) return 'The OBS computer is not connected (open its OBS bridge)';
      if (!b.st.obs_connected) return 'The OBS bridge cannot reach OBS on that computer';
      if (b.st.paused) return 'Remote control is switched off on the OBS computer';
      return null;
    }
    st() { const b = this.bridge(); return b && b.st; }
    program() { const s = this.st(); return s && s.program_scene; }
    preview() { const s = this.st(); return s && s.studio_mode ? s.preview_scene : null; }
    studio() { const s = this.st(); return !!(s && s.studio_mode); }
    scenes() { const s = this.st(); return (s && s.scenes) || []; }
    hasScene(n) { return this.scenes().some(s => s.name === n); }
    items(scene) { const sc = this.scenes().find(s => s.name === scene); return sc ? sc.items : []; }
    item(scene, source) { return this.items(scene).find(i => i.name === source) || null; }

    /* ---------- commands ---------- */
    async send(action, args, opts) {
      const b = this.bridge(), why = this.reason(); if (why) throw new Error(why);
      if (!this.sync.isController()) throw new Error('Take control of this session to switch OBS.');
      const r = await C().client.rpc('bc_obs_command', { p_session: this.id, p_bridge: b.id, p_action: action, p_args: args || {} });
      if (r.error) throw r.error;
      const id = r.data.id; this.lastCmd = { id, action, args, status: 'pending', at: Date.now() }; this.emit();
      try { if (this.out) this.out.send({ type: 'broadcast', event: 'cmd', payload: { cmd: id } }).catch(() => {}); } catch (e) {}
      return opts && opts.noWait ? id : this._result(id);
    }
    /* Send a scene layout to the OBS computer. The broadcaster confirms there, so this resolves only when they
       added (→ the bridge's note) or declined it, or after 15 minutes. onStatus(status) reports progress. */
    async build(layout, onStatus, update) { return this.confirmed('build', { layout, update: update || [] }, onStatus, 'Added to OBS.'); }
    /* Remove whole scenes from OBS (never the one on air); the broadcaster confirms on the OBS computer. */
    remove(scenes, onStatus) { return this.confirmed('remove', { scenes }, onStatus, 'Removed from OBS.'); }
    /* Point the NWTT Live Map / Live Graphics sources already in OBS at this session (new output links). */
    relink(onStatus) { return this.confirmed('relink', {}, onStatus, 'Reconnected.'); }
    /* Does OBS already have NWTT live map / graphics sources that relink could reconnect? */
    hasLiveSources() { return this.scenes().some(sc => (sc.items || []).some(i => /^NWTT Live (Map|Graphics)( \(\d+\))?$/.test(i.name))); }
    async confirmed(action, args, onStatus, okText) {
      const id = await this.send(action, args, { noWait: true }); const t0 = Date.now();
      onStatus && onStatus('pending');
      while (Date.now() - t0 < 15.5 * 60000) {
        await new Promise(r => setTimeout(r, 1500));
        const r = await C().client.from('obs_commands').select('status,result').eq('id', id).maybeSingle();
        const st = r.data && r.data.status; if (!st) continue;
        if (st === 'sent' || st === 'pending') { onStatus && onStatus(st); continue; }
        this.lastCmd.status = st; this.emit();
        if (st === 'done') return r.data.result || okText;
        throw new Error(st === 'expired' ? 'The OBS computer did not pick up the change. Is its OBS bridge open?' : (r.data.result || 'OBS: failed'));
      }
      throw new Error('No answer from the OBS computer within 15 minutes.');
    }
    // Wait (up to 8 s) for the bridge's answer. Resolves on success, throws with OBS's reason otherwise.
    async _result(id) {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        await new Promise(r => setTimeout(r, Date.now() - t0 < 1500 ? 150 : 400));
        const r = await C().client.from('obs_commands').select('status,result').eq('id', id).maybeSingle();
        const s = r.data && r.data.status;
        if (s === 'done') { this.lastCmd.status = 'done'; this.emit(); return true; }
        if (s === 'failed' || s === 'expired') { this.lastCmd.status = s; this.emit(); throw new Error(s === 'expired' ? 'The OBS computer did not pick up the command.' : 'OBS: ' + (r.data.result || 'failed')); }
      }
      this.lastCmd.status = 'unknown'; this.emit();
      throw new Error('No answer from the OBS computer yet. Check OBS.');
    }
    scene(name) { return this.send('scene', { scene: name }); }
    setPreview(name) { return this.send('preview', { scene: name }); }
    transition() { return this.send('transition', {}); }
    source(scene, source, mode) {
      const it = this.item(scene, source); if (!it) throw new Error('"' + source + '" is not in OBS scene "' + scene + '"');
      const on = mode === 'show' ? true : mode === 'hide' ? false : !it.enabled;
      return this.send('source', { scene, item: it.id, on });
    }
  }

  /* ---------- links: create / renew / revoke (Deck and Studio) ---------- */
  async function issue(sessionId, label, hours) {
    const r = await C().client.rpc('bc_issue_output_token', { p_session: sessionId, p_label: label || 'OBS remote control', p_ttl_hours: hours || 12, p_scope: 'obs' });
    if (r.error) throw r.error; return Object.assign({ url: bridgeUrl(r.data.token) }, r.data);
  }
  /* OBS links of ENDED sessions this user can see, which can be moved to this session (bc_obs_move_bridge): the OBS
     computer keeps its dock and scenes from show to show. */
  async function earlierBridges(sessionId) {
    const t = await C().client.from('output_tokens').select('id,label,session_id,expires_at,last_seen_at').eq('scope', 'obs').is('revoked_at', null).neq('session_id', sessionId).order('last_seen_at', { ascending: false, nullsFirst: false }).limit(30);
    if (t.error || !t.data.length) return [];
    const s = await C().client.from('broadcast_sessions').select('id,title,status,ended_at').in('id', [...new Set(t.data.map(x => x.session_id))]);
    const ses = new Map(((s && s.data) || []).map(x => [x.id, x]));
    return t.data.map(x => Object.assign(x, { session: ses.get(x.session_id) })).filter(x => x.session && ['ended', 'archived'].includes(x.session.status)).slice(0, 8);
  }
  async function moveBridge(obs, id) {
    const r = await C().client.rpc('bc_obs_move_bridge', { p_bridge: id, p_session: obs.id });
    if (r.error) throw r.error; obs.select(id); await obs.load(); return r.data;
  }
  async function relinkFlow(obs) {
    if (!obs.sync.isController()) throw new Error('Take control of this session first.');
    NS.ui.toast('Sent. The broadcaster confirms on the OBS computer…', '', 6000);
    const note = await obs.relink(); NS.ui.toast(note, 'ok', 7000); return note;
  }
  async function manageDialog(obs) {
    const { h } = NS.ui, box = h('div', { style: 'max-width:680px' });
    const fmt = t => t ? new Date(t).toLocaleString() : '—';
    let earlier = [], lastShown = null;
    const draw = (shown) => {
      if (shown) lastShown = shown; shown = lastShown;
      const list = obs.bridges;
      box.replaceChildren(...[
        h('p', {}, 'Lets producers switch OBS scenes and show / hide sources (cameras, reporters, the map) from the Producer Deck, from anywhere. ',
          'The broadcaster opens the link once ', h('b', {}, 'on the OBS computer'), ', as an OBS dock: OBS → ', h('b', {}, 'View → Docks → Custom Browser Docks'), ' → name "NWTT Remote", paste the link → Apply. ',
          'The dock connects to OBS by itself; if OBS asks for its WebSocket password, the dock asks once and remembers it on that computer. Pick scenes below and the dock offers to build them as soon as OBS connects.'),
        list.length ? h('table', { class: 't' }, h('tbody', {}, list.map(b => h('tr', { 'data-bridge': b.id },
          h('td', {}, h('b', {}, b.label), h('div', { class: 'hint' }, 'expires ' + fmt(b.expires_at))),
          h('td', {}, h('span', { class: 'tag ' + (obs.online(b) && b.st.obs_connected ? 'ok' : obs.online(b) ? 'warn' : 'err') }, !b.st ? 'never connected' : !obs.online(b) ? 'OBS computer offline' : !b.st.obs_connected ? 'bridge running, OBS not reachable' : b.st.paused ? 'connected · remote control OFF' : 'connected · ' + (b.st.program_scene || ''))),
          h('td', {}, obs.online(b) && b.st && b.st.obs_connected && obs.bridge() === b && obs.hasLiveSources() ? h('button', { class: 'btn sm primary', 'data-relink': b.id, title: 'Point the NWTT Live Map / Live Graphics sources already in OBS at this session. The broadcaster confirms on the OBS computer.', onclick: async () => { try { await relinkFlow(obs); } catch (e) { NS.ui.toast(C().msg(e), 'err', 9000); } } }, 'Reconnect map & graphics') : null,
            h('button', { class: 'btn sm', onclick: () => act(() => C().client.rpc('bc_output_token_admin', { p_token_id: b.id, p_action: 'extend', p_hours: 12 }), 'Renewed for 12 h.') }, 'Renew 12 h'),
            h('button', { class: 'btn sm danger', onclick: async () => { if (await NS.ui.confirm('Revoke OBS remote control', '"' + b.label + '" stops accepting commands within seconds and its link stops working for good.', 'Revoke', true)) act(() => C().client.rpc('bc_output_token_admin', { p_token_id: b.id, p_action: 'revoke' }), 'Revoked.'); } }, 'Revoke')))))) : h('p', { class: 'hint' }, 'No OBS remote control link yet.'),
        earlier.length ? h('div', { id: 'obsEarlier' }, h('h4', {}, 'Use an OBS computer from an earlier session'),
          h('p', { class: 'hint' }, 'Moves its link to this session: the dock on that OBS computer reconnects by itself within seconds (no new link to paste) and its scenes stay. Then press Reconnect map & graphics so the live map and graphics sources show this session.'),
          h('table', { class: 't' }, h('tbody', {}, earlier.map(x => h('tr', { 'data-earlier': x.id },
            h('td', {}, h('b', {}, x.label), h('div', { class: 'hint' }, 'from "' + x.session.title + '" (ended)' + (x.last_seen_at ? ' · last seen ' + fmt(x.last_seen_at) : ''))),
            h('td', {}, h('button', { class: 'btn sm primary', 'data-move': x.id, onclick: () => act(() => moveBridge(obs, x.id), 'Moved to this session. The OBS dock reconnects within ~10 s.') }, 'Use for this session'))))))) : null,
        h('div', { class: 'lms-row' }, lbl, hrs, starter, h('button', { class: 'btn primary', id: 'obsCreate', onclick: async () => { try { const t = await issue(obs.id, lbl.value.trim() || 'OBS remote control', +hrs.value);
          const lay = layouts.find(x => x.id === starter.value);   // one-step setup: these scenes are built (after one confirm in the dock) when that OBS connects
          if (lay) { const r = await C().client.rpc('bc_obs_set_starter', { p_token: t.id, p_layout: { name: lay.name, scenes: lay.data.scenes } }); if (r.error) NS.ui.toast('Link made, but the scenes were not attached: ' + C().msg(r.error), 'err', 9000); else starterNote = lay.name; }
          else starterNote = null;
          await obs.load(); draw(t.url); } catch (e) { NS.ui.toast(C().msg(e), 'err'); } } }, 'Create link')),
        shown ? h('div', {}, h('p', {}, h('b', {}, 'Bridge link (shown once; treat it like a password):')),
          starterNote ? h('p', { class: 'hint', id: 'obsStarterNote' }, 'When OBS connects through this link, the dock offers to set up "' + starterNote + '" (one click on the OBS computer). Scenes OBS already has with the same names are updated, not duplicated.') : null,
          h('input', { type: 'text', readonly: true, value: shown, class: 'lms-url', id: 'obsBridgeUrl', onfocus: e => e.target.select() }),
          h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(shown); NS.ui.toast('Bridge link copied.', 'ok'); } catch (e) { NS.ui.toast('Select the link and copy it.', 'err'); } } }, 'Copy link')) : null,
        h('p', { class: 'hint' }, 'Anyone with the link can report a fake OBS state and receive commands, but cannot change anything in Graphics Studio and never gets an OBS password. Revoke it if it leaks.')].filter(Boolean));
    };
    const lbl = h('input', { type: 'text', id: 'obsLabel', placeholder: 'e.g. Kyle — OBS laptop', 'aria-label': 'Label', style: 'flex:1' });
    const hrs = h('select', { 'aria-label': 'Valid for' }, [4, 12, 24, 72].map(x => h('option', { value: x, selected: x === 24 }, x + ' h')));
    // One-step OBS setup: pick scenes to build when this OBS first connects (built-in templates + the team's saved layouts).
    let layouts = [], starterNote = null;
    const starter = h('select', { id: 'obsStarter', 'aria-label': 'Set up scenes in OBS', title: 'Scenes the dock offers to build the first time OBS connects through this link' }, h('option', { value: '' }, 'No scenes'));
    if (C().can('admin', 'producer')) (async () => {
      const load = src => new Promise(res => { const sc = document.createElement('script'); sc.src = src; sc.onload = res; sc.onerror = res; document.head.append(sc); });
      if (!NS.ObsElement) await load('/js/obselement.js');   // the templates use the element renderer's defaults
      if (!NS.ObsScenes) await load('/js/obsscenes.js');
      let built = []; try { built = NS.ObsScenes ? NS.ObsScenes.TEMPLATES.map(t => ({ id: t.id, name: t.name, data: t.data })) : []; } catch (e) { console.warn('OBS scene templates unavailable', e); }
      const team = await C().client.from('obs_layouts').select('id,name,data').is('deleted_at', null).order('name').then(r => r.data || [], () => []);
      layouts = built.concat(team);
      starter.replaceChildren(h('option', { value: '' }, 'No scenes'),
        built.length ? h('optgroup', { label: 'Set up in OBS on connect' }, built.map(t => h('option', { value: t.id, selected: t.id === 'builtin:nwtt' }, t.name))) : null,
        team.length ? h('optgroup', { label: 'Team layouts' }, team.map(t => h('option', { value: t.id }, t.name))) : null);
    })(); else starter.hidden = true;
    const act = async (fn, ok) => { try { const r = await fn(); if (r && r.error) throw r.error; NS.ui.toast(ok, 'ok'); await obs.load(); earlier = await earlierBridges(obs.id).catch(() => []); draw(); } catch (e) { NS.ui.toast(C().msg(e), 'err', 9000); } };
    draw();
    if (C().can('admin', 'producer')) earlierBridges(obs.id).then(x => { earlier = x; if (box.isConnected) draw(); }).catch(() => {});
    const un = obs.on(() => { if (box.isConnected && !box.contains(document.activeElement)) draw(); });
    await NS.ui.dialog('OBS remote control', box, [{ label: 'Done', primary: true }]);
    un();
  }

  NS.ObsRemote = { ObsRemote, issue, manageDialog, bridgeUrl, earlierBridges, moveBridge, relinkFlow };
})();
