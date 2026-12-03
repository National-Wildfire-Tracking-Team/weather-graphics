/* NWTT Live Map — OBS Browser Source output (Phase 4). Read-only.
   - Credential: the map-scoped output token in the URL fragment (#t=…). It can only read the session's LIVE map
     (bc_map_output_state, shared with Sentinel's output) and report this output's heartbeat. Nothing else.
   - Sync: a Realtime nudge (map version only) triggers an immediate fetch; polling every 4 s is the fallback and the
     reconnect path. Versions only move forward. During an outage the last authorized map stays up (its data layers
     keep refreshing from their public sources and label their own age); a small on-air indicator shows the
     interruption if the producer enabled it. Revoked / expired / ended: the output goes blank and stops.
   - Scaling: the map is laid out at 1920 px wide whatever the source size (1920×1080, 3840×2160, 1280×720 or a custom
     aspect ratio), and rendered at the source's real resolution (device pixel ratio = width / 1920), so every output
     frames the same geography and overlays keep their proportions. Transparent background (basemap "Transparent"). */
(function () {
  const POLL_MS = 4000, stage = document.getElementById('stage');
  const token = (new URLSearchParams(location.hash.slice(1)).get('t') || '');
  const O = window.__nwttLiveMap = { status: 'starting', version: null, state: null, lastContact: 0, offset: 0, errors: 0, realtime: 'off', events: [] };
  const log = e => { O.events.push([Date.now(), e]); if (O.events.length > 60) O.events.shift(); };
  // Render at the source's real resolution while laying out at 1920 px wide.
  const baseDpr = window.devicePixelRatio || 1; let k = 1;
  try { Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => baseDpr * k }); } catch (e) {}
  function fit() { k = (innerWidth || 1920) / 1920; stage.style.height = Math.round(1920 * (innerHeight || 1080) / (innerWidth || 1920)) + 'px'; stage.style.transform = 'scale(' + k + ')'; if (R && R.map) R.map.resize(); }
  // Reported with every heartbeat so the Studio can flag a wrong OBS source size (OBS defaults to 800×600, which
  // renders the map at 800 px and then stretches it) or software WebGL (hardware acceleration off).
  const softGL = (() => { try { const g = document.createElement('canvas').getContext('webgl'), d = g && g.getExtension('WEBGL_debug_renderer_info');
    return !g || /swiftshader|llvmpipe|software|basic render/i.test(d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : ''); } catch (e) { return false; } })();
  const report = st => (st.slice(0, 60) + ' @' + innerWidth + 'x' + innerHeight + (softGL ? ' sw' : ''));
  let R = null, client = null, channel = null, inflight = false, again = false, timer = null, stopped = false;
  addEventListener('resize', fit); fit();

  async function boot() {
    if (!/^[0-9a-f]{64}$/.test(token)) { O.status = 'no-token'; return; }
    NS.configUrl = '/config.json'; await NS.loadConfig();
    const sb = NS.config.supabase; if (!sb || !window.supabase) { O.status = 'not-configured'; return; }
    client = window.supabase.createClient(sb.url, sb.anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    R = new NS.LiveMap.Renderer(stage, { interactive: false, mode: 'output', now: () => Date.now() + O.offset });
    R.ready.catch(e => { O.status = 'map-error'; O.error = e.message; log('map ' + e.message); });
    R.ov.showStandby('STANDING BY');
    tick();
    setInterval(() => { const lost = O.lastContact && Date.now() - O.lastContact > 20000; R.setConnection({ ok: !lost, label: lost ? 'CONNECTION INTERRUPTED — SHOWING THE LAST MAP RECEIVED' : '' }); }, 2000);
  }
  async function tick() {
    if (stopped) return; if (inflight) { again = true; return; } inflight = true; clearTimeout(timer);
    try {
      const r = await client.rpc('bc_map_output_state', { p_token: token, p_have_version: O.version, p_status: report(O.status), p_user_agent: navigator.userAgent.slice(0, 300) });
      if (r.error) throw r.error;
      const d = r.data; O.lastContact = Date.now(); O.errors = 0;
      if (!d.ok) { log('refused ' + d.reason); O.status = d.reason;
        if (['revoked', 'ended', 'invalid'].includes(d.reason)) { stop(); if (R) { R.destroy(); R = null; } stage.innerHTML = ''; }
        else { stage.style.visibility = 'hidden'; schedule(30000); }   // expired: blank until the token is renewed (renewal brings it back)
        return; }
      stage.style.visibility = '';
      O.offset = Date.parse(d.server_now) - Date.now();
      if (!channel && d.channel) subscribe(d.channel);
      if (d.state && (O.version == null || d.version > O.version)) {
        const st = NS.LiveMap.State.fromWire(d.state);
        if (st) { O.version = d.version; O.state = st; await R.setState(st, { instant: O.status !== 'rendered' }); R.ov.showStandby(st.fallback ? st.fallback.reason : null); O.status = 'rendered'; log('rendered v' + d.version); }
      } else if (!d.version) { O.status = 'standby'; }
      else O.status = 'rendered';
      schedule(O.realtime === 'SUBSCRIBED' ? POLL_MS : 1500);   // no realtime nudges: poll faster
    } catch (e) {
      O.errors++; O.status = navigator.onLine ? 'error' : 'offline'; log('error ' + (e.message || e));
      schedule(Math.min(POLL_MS * 2 * O.errors, 30000));   // back off; keep showing the last authorized map
    } finally { inflight = false; if (again) { again = false; setTimeout(tick, 30); } }
  }
  const schedule = ms => { clearTimeout(timer); if (!stopped) timer = setTimeout(tick, ms + Math.random() * 300); };
  function subscribe(name) {
    channel = client.channel(name).on('broadcast', { event: 'map' }, m => { const v = Number(m.payload && m.payload.map_version); log('nudge ' + v); if (!(v <= O.version)) tick(); })
      .subscribe(st => { O.realtime = st; if (st === 'SUBSCRIBED') tick(); });
  }
  function stop() { stopped = true; clearTimeout(timer); if (channel) client.removeChannel(channel); channel = null; }
  addEventListener('online', () => tick());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  O.renderer = () => R; O.tick = tick;
  boot().catch(e => { O.status = 'error'; O.error = e.message; });
})();
