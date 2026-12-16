/* Producer Deck (Phase 4): a standalone, Stream Deck-style remote control for one Live Map session.
   - Runs on its own (another computer, a tablet, a touchscreen); producers sign in with their own Graphics Studio
     account. Closing it never affects the OBS output (outputs read the server, not this page).
   - Every button is a registered action (lmactions.js) or a macro of them; button states are computed from the
     SYNCHRONIZED map state (preview or live, per the mode switch), never from local button state.
   - Preview mode edits the shared preview; Live mode edits the live map directly (controller only, refused while
     locked). Take Live, lock, automatic sync and control are buttons too.
   - Layouts (profiles: grid, pages, folders, buttons, macros, shortcuts) are saved to the account (deck_profiles), so
     they follow the producer across devices; import / export as JSON; five default coverage profiles.
   - Reconnects on its own (Realtime + polling + heartbeats, lmsync.js). */
(function () {
  const { h } = NS.ui, C = NS.Cloud, LM = NS.LiveMap, S = LM.State, A = LM.Actions, D = LM.Data;
  const put = (el, ...k) => el.replaceChildren(...k.flat(9).filter(x => x != null && x !== false));   // replaceChildren would print null as text
  const el = document.getElementById('deck');
  const toast = (m, t, ms) => { const box = document.getElementById('toast'), d = h('div', { class: t || '' }, m); box.append(d); setTimeout(() => d.remove(), ms || (t === 'err' ? 6000 : 2500)); };
  NS.ui.toast = toast;
  const sid = (() => { const q = new URLSearchParams(location.search).get('session'); if (q) return q; const m = /\/control\/([0-9a-f-]{36})/i.exec(location.pathname); return m ? m[1] : null; })();
  const LS = k => 'lm.deck.' + k, lsGet = (k, d) => { try { const v = localStorage.getItem(LS(k)); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, lsSet = (k, v) => { try { localStorage.setItem(LS(k), JSON.stringify(v)); } catch (e) {} };
  const svg = name => { const d = A.ICONS[name] || A.ICONS.clear; const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return s; };
  const names = new Map();
  const who = id => !id ? 'nobody' : id === (C.user && C.user.id) ? 'you' : names.get(id) || 'another producer';

  let sync = null, profile = null, profiles = [], pageId = null, stack = [], editing = false, target = lsGet('target', 'preview'), showPv = lsGet('preview', innerWidth > 900), bigPv = false;
  let pvR = null, liveR = null, side = null, grid = null, statusBar = null, head = null, tabs = null;

  async function boot() {
    NS.configUrl = '/config.json'; await NS.loadConfig();
    if (!sid) { put(el, h('div', { class: 'dk-signin' }, h('h1', {}, 'Producer Deck'), h('p', {}, 'Open the Deck from a session in Graphics Studio → Live Map (Open Producer Deck), or use its Deck URL.'))); return; }
    await C.init();
    const code = NS.ProducerLinks && NS.ProducerLinks.codeFromHash();
    // A producer link (#p=<code>): a team member or this session's guest goes straight in; anyone else types the passcode.
    if (code && !(C.signedIn() && (!C.isGuest() || C.me.guest_session === sid))) return guestJoin(code);
    if (!C.signedIn()) return signIn();
    start();
  }
  function guestJoin(code) {
    if (C.status === 'off') { put(el, h('div', { class: 'dk-signin' }, h('h1', {}, 'Producer Deck'), h('p', {}, 'The shared cloud is not configured for this site.'))); return; }
    NS.ProducerLinks.joinForm(el, sid, code, r => { toast('Welcome, ' + (r.name || 'producer') + '. Take control when you are ready.', 'ok', 5000); start(); }, signIn);
  }
  function signIn() {
    const email = h('input', { type: 'email', id: 'dkEmail', autocomplete: 'username' }), pw = h('input', { type: 'password', id: 'dkPassword', autocomplete: 'current-password' }), msg = h('p', { class: 'hint', id: 'dkMsg' }, C.status === 'off' ? 'The shared cloud is not configured for this site.' : C.status === 'nomember' ? 'This account has no access yet: an administrator must approve it.' : C.status === 'offline' ? 'Cannot reach the shared cloud. Check the connection; this page retries when you sign in.' : '');
    put(el, h('form', { class: 'dk-signin', onsubmit: async e => { e.preventDefault(); msg.textContent = 'Signing in…'; try { const me = await C.signIn(email.value, pw.value); if (!me || !me.role) { msg.textContent = 'Signed in, but this account has no access yet.'; return; } start(); } catch (er) { msg.textContent = C.msg(er); } } },
      h('h1', {}, 'NWTT Producer Deck'), h('p', { class: 'hint' }, 'Sign in with your Graphics Studio account. Session ' + sid.slice(0, 8) + '…'), h('label', {}, 'Email'), email, h('label', {}, 'Password'), pw, h('button', { class: 'btn primary', type: 'submit', id: 'dkSignIn' }, 'Sign in'), msg));
  }

  async function start() {
    const m = await C.client.from('org_members').select('user_id,display_name,email'); (m.data || []).forEach(x => names.set(x.user_id, x.display_name || x.email));
    sync = new LM.SessionSync(sid, { kind: 'deck', label: 'Producer Deck' });
    try { await sync.load(); } catch (e) { put(el, h('div', { class: 'dk-signin' }, h('h1', {}, 'Producer Deck'), h('p', {}, C.msg(e)), h('button', { class: 'btn', onclick: () => C.signOut().then(signIn) }, 'Sign in as someone else'))); return; }
    await loadProfiles();
    sync.obs = NS.ObsRemote ? new NS.ObsRemote.ObsRemote(sync) : null;
    layout();
    sync.gfx = NS.DeckGraphics ? new NS.DeckGraphics.DeckGraphics(sync, toast) : null;
    if (sync.gfx) { sync.gfx.on(() => sync.gfx.draw(gfxBox)); sync.gfx.start().then(() => sync.gfx.draw(gfxBox)).catch(e => toast('Graphics: ' + C.msg(e), 'err')); }
    if (sync.obs) { sync.obs.on(() => { drawObs(); updateStates(); if (reporters) reporters.refresh(); }); sync.obs.start().catch(e => toast('OBS remote control: ' + C.msg(e), 'err')); }
    sync.on(w => { if (w === 'error' && sync.error) toast(sync.error, 'err'); if (w === 'conflict') toast('Someone else changed the preview at the same moment; their version is shown.', 'err'); refresh(w); });
    sync.start().catch(e => toast(C.msg(e), 'err'));
    setInterval(() => refresh('tick'), 1000);
    D.feeds.alerts.use(() => refresh('data')); D.feeds.stations.use(() => {});
    document.addEventListener('keydown', onKey);
    // New-warning alerts: toast + tone on the Deck too; "Go to it" selects the warning on the preview (or live in live mode via the same commit path).
    LM.WarnWatch.start(async a => { const b = await D.alertBounds(a).catch(() => null);
      commitPv(s => { s.selected.warning = { id: a.id, label: a.headline || a.event, event: a.event, expires: a.ends || a.expires, bounds: b, center: null }; s.selected.incident = null;
        if (b) { s.camera = S.fitCamera(b, { padding: 160, top: 220 }); s.camera.zoom = Math.min(s.camera.zoom, 10); s.transition = { type: 'fly', durationMs: 2500 }; } s.region = a.headline || a.event; return s; }); });
    window.__nwttDeck = { obs: () => sync.obs, gfx: () => sync.gfx, sync, press: id => pressById(id), profile: () => profile, state: () => targetState(), target: () => target, pvR: () => pvR, liveR: () => liveR };
  }

  /* ---------- profiles ---------- */
  async function loadProfiles() {
    const defaults = A.defaultProfiles().map((p, i) => ({ id: 'default:' + i, name: p.name, config: p, builtin: true }));
    let mine = [];
    const r = await C.client.from('deck_profiles').select('*').order('updated_at', { ascending: false });
    if (!r.error) mine = r.data.map(x => ({ id: x.id, name: x.name, config: x.config, owner: x.owner_id, shared: x.shared }));
    else toast('Saved deck profiles could not be loaded: ' + C.msg(r.error), 'err');
    profiles = mine.concat(defaults);
    const want = lsGet('profile', null), typeDefault = { severe: 0, wildfire: 1, tropical: 2, evacuation: 1 }[sync.session.broadcast_type];
    profile = clone(profiles.find(p => p.id === want) || mine[0] || defaults[typeDefault || 0]);
    profile.config = A.validateProfile(profile.config).profile;
    pageId = profile.config.pages[0].id; stack = [];
  }
  const clone = x => JSON.parse(JSON.stringify(x));
  let saveT = null;
  function changed() {   // persist edits: built-in profiles become the user's own copy on first change
    clearTimeout(saveT); saveT = setTimeout(save, 800); drawAll();
  }
  async function save(asNew) {
    const pr = profile, own = pr.owner === C.user.id;
    if (!C.can('admin', 'producer', 'operator')) { toast(C.isGuest() ? 'Layout changes stay on this screen: producer-link guests cannot save layouts to the team.' : 'Only producers and map operators can save deck layouts.', 'err'); return; }
    const row = { name: pr.config.name = pr.name, config: pr.config };
    const r = !asNew && own ? await C.client.from('deck_profiles').update(row).eq('id', pr.id).select().single() : await C.client.from('deck_profiles').insert(row).select().single();
    if (r.error) { toast('Layout not saved: ' + C.msg(r.error), 'err'); return; }
    Object.assign(profile, { id: r.data.id, owner: r.data.owner_id, builtin: false, shared: r.data.shared });
    lsSet('profile', profile.id);
    const i = profiles.findIndex(p => p.id === profile.id); if (i >= 0) profiles[i] = clone(profile); else profiles.unshift(clone(profile));
    drawHead();
  }

  /* ---------- layout ---------- */
  function layout() {
    head = h('div', { class: 'dk-head' }); tabs = h('div', { class: 'dk-tabs', role: 'tablist' }); grid = h('div', { class: 'dk-grid', id: 'dkGrid' });
    side = h('div', { class: 'dk-side', id: 'dkSide' }); statusBar = h('div', { class: 'dk-status', id: 'dkStatus' });
    put(el, head, tabs, h('div', { class: 'dk-main' }, h('div', { class: 'dk-gridwrap' }, grid), side), statusBar);
    buildSide(); drawAll();
  }
  function targetState() { return target === 'live' ? (sync.live || sync.preview || S.defaultState()) : (sync.preview || sync.live || S.defaultState()); }
  const hooks = () => ({ target: () => target, renderer: () => target === 'live' ? liveR : pvR, search: searchDialog, pickSite: stationDialog, confirm: t => NS.ui.confirm('Confirm', t, 'OK'),
    setTarget: m => { if (m === 'live' && !sync.isController()) { toast('Take control before switching to Live mode.', 'err'); return; } target = m; lsSet('target', m); drawAll(); },
    openPage: p => { stack.push(pageId); pageId = p; drawAll(); }, back: () => { pageId = stack.pop() || profile.config.pages[0].id; drawAll(); }, togglePreview: () => { showPv = !showPv; lsSet('preview', showPv); placeSide(); } });
  function drawAll() { drawHead(); drawTabs(); drawGrid(); drawStatus(); }
  function drawHead() {
    const s = sync.session, conn = sync.connection(), live = sync.liveVersion > 0 && !sync.ended();
    const psel = h('select', { id: 'dkProfile', 'aria-label': 'Deck profile', onchange: e => { const p = profiles.find(x => x.id === e.target.value); if (!p) return; profile = clone(p); profile.config = A.validateProfile(profile.config).profile; pageId = profile.config.pages[0].id; stack = []; lsSet('profile', p.id); drawAll(); } },
      h('optgroup', { label: 'My layouts' }, profiles.filter(p => p.owner === C.user.id).map(p => h('option', { value: p.id, selected: p.id === profile.id }, p.name))),
      h('optgroup', { label: 'Shared by the team' }, profiles.filter(p => p.owner && p.owner !== C.user.id).map(p => h('option', { value: p.id, selected: p.id === profile.id }, p.name))),
      h('optgroup', { label: 'Default layouts' }, profiles.filter(p => p.builtin).map(p => h('option', { value: p.id, selected: p.id === profile.id }, p.name))));
    el.classList.toggle('live-mode', target === 'live');
    put(head, h('h1', {}, 'Producer Deck'), h('b', { id: 'dkSession' }, s.title),
      live ? h('span', { class: 'tag lms-onair' }, 'LIVE MAP ON AIR') : h('span', { class: 'tag' }, 'nothing live yet'),
      h('span', { class: 'tag ' + conn.cls, id: 'dkConn' }, conn.text),
      h('div', { class: 'dk-mode', role: 'group', 'aria-label': 'Control mode' },
        h('button', { class: 'pv' + (target === 'preview' ? ' on' : ''), id: 'dkModePreview', onclick: () => hooks().setTarget('preview') }, 'PREVIEW'),
        h('button', { class: 'lv' + (target === 'live' ? ' on' : ''), id: 'dkModeLive', onclick: () => hooks().setTarget('live') }, 'LIVE')),
      sync.locked ? h('span', { class: 'tag err' }, 'LOCKED') : null, sync.liveControl ? h('span', { class: 'tag warn' }, 'AUTO SYNC') : null,
      h('span', { class: 'tag' + (sync.isController() ? ' ok' : '') , id: 'dkController' }, 'Control: ' + who(sync.session.controller_id)),
      !sync.ended() ? h('button', { class: 'btn sm' + (sync.isController() ? '' : ' primary'), id: 'dkControl', onclick: () => ctl(() => sync.isController() ? sync.release() : sync.acquire()) }, sync.isController() ? 'Release control' : 'Take control') : null,
      NS.Talkback && !sync.ended() ? NS.Talkback.button(sid, { id: 'dkTalk' }) : null,
      C.isGuest() ? h('span', { class: 'tag', id: 'dkGuest', title: 'You joined with a producer link. It works until the producer turns it off, it expires or the session ends.' }, 'Guest producer: ' + (C.me.display_name || '')) : null,
      h('span', { class: 'sp' }), h('button', { class: 'btn sm dk-morebtn', 'aria-expanded': el.classList.contains('showsec') ? 'true' : 'false', onclick: () => { el.classList.toggle('showsec'); drawHead(); } }, el.classList.contains('showsec') ? 'Less ▴' : 'More ▾'),
      h('span', { class: 'dk-sec' }, psel,
      h('button', { class: 'btn sm' + (editing ? ' on' : ''), id: 'dkEdit', onclick: () => { editing = !editing; el.classList.toggle('editing', editing); drawAll(); } }, editing ? 'Done editing' : 'Edit layout'),
      h('button', { class: 'btn sm', onclick: profileMenu }, 'Profiles…'), C.isGuest() ? null : h('button', { class: 'btn sm', onclick: outputsMenu }, 'OBS URL…'), sync.obs && !C.isGuest() ? h('button', { class: 'btn sm', id: 'dkObsLinks', onclick: () => NS.ObsRemote.manageDialog(sync.obs) }, 'OBS control…') : null,
      NS.ProducerLinks && !sync.ended() ? NS.ProducerLinks.button(sync.session, { id: 'dkProducerLink' }) : null,
      h('button', { class: 'btn sm', id: 'dkPvToggle', onclick: () => hooks().togglePreview() }, showPv ? 'Hide preview' : 'Show preview'),
      h('button', { class: 'btn sm', id: 'dkFullscreen', onclick: () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }, title: 'Full screen' }, '⛶')));
  }
  async function ctl(fn) { try { await fn(); } catch (e) { toast(C.msg(e), 'err'); } }
  function drawTabs() {
    const pgs = profile.config.pages;
    put(tabs, ...pgs.map(p => h('button', { role: 'tab', class: p.id === pageId ? 'on' : '', 'data-page': p.id, onclick: () => { stack = []; pageId = p.id; drawAll(); } }, p.name)),
      editing ? [h('button', { onclick: async () => { const n = await NS.ui.prompt('New page name', 'Page ' + (pgs.length + 1)); if (!n) return; const p = { id: 'p' + Date.now().toString(36), name: n.slice(0, 40), buttons: [] }; pgs.push(p); pageId = p.id; changed(); } }, '+ Page'),
        h('button', { onclick: async () => { const p = page(); const n = await NS.ui.prompt('Rename page', p.name); if (n) { p.name = n.slice(0, 40); changed(); } } }, 'Rename page'),
        h('button', { onclick: async () => { if (pgs.length < 2) return toast('A profile needs at least one page.', 'err'); if (await NS.ui.confirm('Delete page', 'Delete page "' + page().name + '" and its buttons?', 'Delete', true)) { profile.config.pages = pgs.filter(p => p.id !== pageId); pageId = profile.config.pages[0].id; changed(); } } }, 'Delete page'),
        h('button', { onclick: gridDialog }, 'Grid…')] : null);
  }
  const page = () => profile.config.pages.find(p => p.id === pageId) || profile.config.pages[0];

  /* ---------- the grid ---------- */
  const btnEls = new Map();
  function drawGrid() {
    const g = profile.config.grid, pg = page(), n = Math.max(g.cols * g.rows, pg.buttons.length + (editing ? 1 : 0));
    grid.className = 'dk-grid ' + g.size; grid.style.setProperty('--cols', g.cols); btnEls.clear();
    const cells = [];
    if (stack.length) cells.push(button({ id: 'back', action: 'deck.back', params: {} }, -1));
    for (let i = 0; i < n; i++) { const b = pg.buttons[i]; cells.push(b ? button(b, i) : emptyCell(i)); }
    put(grid, ...cells); updateStates();
  }
  function emptyCell(i) {
    return h('button', { class: 'dk-btn empty', 'data-slot': i, disabled: !editing, 'aria-label': editing ? 'Add a button' : 'Empty', onclick: () => editing && editButton(null, i) }, editing ? '+' : '');
  }
  function button(b, i) {
    const d = A.describe(b), e = h('button', { class: 'dk-btn', 'data-btn': b.id, 'data-action': b.action, 'data-slot': i, style: '--c:' + d.color, title: d.label }, svg(d.icon), h('span', {}, d.label), b.key ? h('span', { class: 'dk-key' }, b.key) : null, h('span', { class: 'dk-badge', hidden: true }));
    e.addEventListener('pointerdown', ev => { e.classList.add('pressed'); if (editing && i >= 0) dragStart(ev, i); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => e.addEventListener(t, () => e.classList.remove('pressed')));
    e.addEventListener('click', () => { if (editing && i >= 0) { if (!dragMoved) editButton(b, i); return; } press(b, e); });
    btnEls.set(b.id, [b, e]); return e;
  }
  async function press(b, e) {
    if (e.classList.contains('off')) { toast(A.describe(b).label + ': ' + (e.dataset.why || 'not available right now'), 'warn', 3500); return; }   // a tap on an unavailable button explains why (no hover on touch screens)
    if (e.disabled || e.classList.contains('busy')) return;
    e.classList.add('busy');
    try { await LM.run(b, sync, hooks()); } catch (er) { toast(C.msg(er), 'err'); }
    finally { e.classList.remove('busy'); updateStates(); }
  }
  function pressById(id) { const x = btnEls.get(id); if (x) return press(x[0], x[1]); }
  /* Button appearance from the synchronized state (preview or live) and the session, never from local clicks. */
  function updateStates() {
    if (!sync) return; const st = targetState(), ctx = LM.actionContext(sync, hooks());
    btnEls.forEach(([b, e]) => {
      const x = A.status(b, st, ctx), badge = e.querySelector('.dk-badge');
      e.classList.toggle('active', !!x.active); e.classList.toggle('idle', !x.active);
      const off = !editing && !!x.disabled; e.classList.toggle('off', off); e.setAttribute('aria-disabled', off ? 'true' : 'false'); e.dataset.why = off ? x.disabled : ''; e.title = A.describe(b).label + (x.disabled ? ' — ' + x.disabled : '');
      badge.hidden = !x.badge; if (x.badge) badge.textContent = x.badge;
      let dot = e.querySelector('.dk-dot'); if (x.active && !dot) e.append(h('span', { class: 'dk-dot' })); if (!x.active && dot) dot.remove();
    });
  }
  function refresh(w) {
    if (!sync || !head) return;
    if (w === 'tick') { updateStates(); drawStatus(); return; }
    drawHead(); updateStates(); drawStatus(); updatePreviews(); drawObs(); if (reporters) reporters.refresh();
    if (w === 'data' || w === 'map' || w === 'preview-local' || w === 'session') drawLists();
  }
  function drawStatus() {
    const s = targetState(), hb = sync.hbData || {}, R = (target === 'live' ? liveR : pvR), rf = R && R.rf, outs = hb.map_outputs || [];
    const ok = outs.filter(o => o.last_seen_at && Date.now() - Date.parse(o.last_seen_at) < 30000).length, people = (hb.presence || []).length;
    const fresh = R && R.state ? R.wanted().map(([k, f]) => [f.label, f.status()]).filter(([, st]) => st === 'stale' || st === 'error') : [];
    put(statusBar, 
      h('span', { class: 'tag ' + (target === 'live' ? 'err' : 'warn') }, target === 'live' ? 'LIVE MODE: buttons change the air' : 'PREVIEW MODE: buttons change the preview'),
      h('span', { class: 'tag' }, 'Radar: ' + (s.layers.radar.on ? S.radarTitle(Object.assign({}, s, { radar: Object.assign({}, s.radar, { site: rf && rf.site || s.radar.site }) })) : 'off')),
      rf && rf.frames ? h('span', { class: 'tag' + (rf.stale ? ' warn' : '') }, 'Latest scan ' + LM.fmtT(rf.frames[rf.frames.length - 1].time) + (rf.stale ? ' (delayed)' : '')) : null,
      h('span', { class: 'tag' }, people + ' connected'), h('span', { class: 'tag ' + (outs.length && ok === outs.length ? 'ok' : outs.length ? 'warn' : '') }, 'OBS map outputs ' + ok + '/' + outs.length),
      ...fresh.map(([l, st]) => h('span', { class: 'tag ' + (st === 'error' ? 'err' : 'warn') }, l + ' ' + (st === 'error' ? 'unavailable' : 'delayed'))),
      h('span', { class: 'hint' }, 'Synced ' + (sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString() : '—')),
      h('span', { class: 'hint', title: '"Connected" OBS outputs are not proof the stream is public.' }, 'Closing this Deck never affects the OBS output.'));
  }

  /* ---------- preview panel ---------- */
  let lists = null, obsBox = null, gfxBox = null, reporters = null;
  /* OBS panel: the OBS computer's scenes (program red, preview green) and the sources of the scene on air (or in
     preview in Studio Mode). Clicks queue server-checked commands that the OBS bridge runs (obsremote.js). */
  function drawObs() {
    if (!obsBox || !sync || !sync.obs) return;
    const o = sync.obs, b = o.bridge(), why = o.reason(), ctl = sync.isController(), can = !why && ctl && !sync.ended();
    const go = async (e, fn) => { const x = e.currentTarget; x.classList.add('busy'); try { await fn(); } catch (er) { toast(C.msg(er), 'err'); } finally { x.classList.remove('busy'); } };
    const guest = C.isGuest();   // producer-link guests switch scenes; setting up OBS links and scene designs stays with the team
    const links = guest ? null : h('button', { class: 'btn sm', onclick: () => NS.ObsRemote.manageDialog(o) }, o.bridges.length ? 'Links…' : 'Set up OBS remote control');
    const design = guest ? null : h('a', { class: 'btn sm', id: 'dkObsScenes', href: '/#/live/' + sid + '/scenes', target: '_blank', rel: 'noopener', title: 'OBS scene designer: lay out cameras, the map, graphics, text and lower thirds, then send them to OBS' }, 'Scene designer…');
    if (!o.loaded) { put(obsBox, h('h3', {}, 'OBS'), h('p', { class: 'hint' }, 'Loading…')); return; }
    if (!o.bridges.length) { put(obsBox, h('div', { class: 'lms-row' }, h('h3', { style: 'margin:0;flex:1' }, 'OBS'), links), h('p', { class: 'hint' }, guest ? 'OBS is not connected to this broadcast yet. The team sets that up; the scenes appear here when it is.' : 'Switch OBS scenes and cameras from here: set up a link and open it once on the OBS computer.')); return; }
    const studio = o.studio(), prog = o.program(), pvw = o.preview(), sc = studio && pvw ? pvw : prog;
    put(obsBox,
      h('div', { class: 'lms-row' }, h('h3', { style: 'margin:0;flex:1' }, 'OBS'),
        o.bridges.length > 1 ? h('select', { 'aria-label': 'OBS computer', onchange: e => o.select(e.target.value) }, o.bridges.map(x => h('option', { value: x.id, selected: b && x.id === b.id }, x.label))) : null, design, links),
      h('div', { class: 'lms-row' }, h('span', { class: 'tag ' + (why ? 'err' : 'ok'), id: 'dkObsStatus' }, why || 'OBS connected · ' + b.label),
        !why && b.st.streaming ? h('span', { class: 'tag lms-onair' }, 'STREAMING') : null, !why && b.st.recording ? h('span', { class: 'tag' }, 'REC') : null),
      !why && !ctl ? h('p', { class: 'hint' }, 'Take control of the session to switch OBS.') : null,
      why ? null : h('div', { class: 'dk-obs-scenes', role: 'group', 'aria-label': 'OBS scenes' }, o.scenes().map(s => h('button', {
        class: 'dk-obs-scene' + (s.name === prog ? ' pgm' : '') + (s.name === pvw ? ' pvw' : ''), 'data-obs-scene': s.name, disabled: !can,
        title: s.name === prog ? 'On air' : studio ? 'Click to preview in OBS' : 'Click to put on air', onclick: e => go(e, () => studio ? o.setPreview(s.name) : o.scene(s.name)) }, s.name))),
      !why && studio ? h('div', { class: 'lms-row' }, h('span', { class: 'hint', style: 'flex:1' }, 'OBS is in Studio Mode: pick a scene to preview, then take it.'),
        h('button', { class: 'btn primary', id: 'dkObsTake', disabled: !can, onclick: e => go(e, () => o.transition()) }, 'TAKE')) : null,
      !why && sc ? h('div', {}, h('div', { class: 'hint' }, 'Sources in ' + sc + (studio && pvw ? ' (preview)' : ' (on air)') + ':'),
        h('div', { class: 'dk-obs-items' }, o.items(sc).map(it => h('button', { class: 'dk-obs-item' + (it.enabled ? ' on' : ''), 'data-obs-item': it.name, disabled: !can, 'aria-pressed': it.enabled ? 'true' : 'false',
          onclick: e => go(e, () => o.source(sc, it.name, 'toggle')) }, (it.enabled ? '● ' : '○ ') + it.name)))) : null);
  }
  function buildSide() {
    const pvBox = h('div', { class: 'dk-pv', id: 'dkPreviewMap' }, h('span', { class: 'lms-badge' }, 'PREVIEW')), liveBox = h('div', { class: 'dk-pv live', id: 'dkLiveMap' }, h('span', { class: 'lms-badge' }, 'ON AIR'));
    const q = h('input', { type: 'search', placeholder: 'Search location', id: 'dkSearch', style: 'flex:1', onkeydown: async e => { if (e.key === 'Enter') { const r = await D.search(q.value).catch(er => { toast(er.message, 'err'); return []; }); if (r[0]) commitPv(s => { s.camera = r[0].bbox ? S.fitCamera(r[0].bbox, { padding: 120 }) : { center: r[0].center, zoom: 9, bearing: 0, pitch: 0 }; s.region = String(r[0].name).split(',')[0]; s.transition = { type: 'fly', durationMs: 2500 }; return s; }); } } });
    lists = h('div', {}); obsBox = h('div', { class: 'dk-obs', id: 'dkObs' }); gfxBox = h('div', { class: 'dk-gfx', id: 'dkGfx' });
    // Field reporters: live previews + Put on air through OBS remote control (deckreporters.js). Built once: videos keep playing.
    reporters = NS.DeckReporters ? NS.DeckReporters.mount(sync, toast) : null;
    put(side, liveBox, pvBox, h('div', { class: 'lms-row' }, q, h('button', { class: 'btn sm', onclick: () => { bigPv = !bigPv; side.classList.toggle('big', bigPv); setTimeout(() => { pvR && pvR.map && pvR.map.resize(); liveR && liveR.map && liveR.map.resize(); }, 60); } }, 'Larger'),
      h('button', { class: 'btn sm primary', id: 'dkTake', onclick: () => LM.run({ action: 'bc.takeLive' }, sync, hooks()).catch(e => toast(C.msg(e), 'err')) }, 'Take Live')), gfxBox, obsBox, reporters ? reporters.box : null, lists);
    liveR = new LM.Renderer(liveBox, { interactive: false, mode: 'monitor', now: () => sync.now() });
    pvR = new LM.Renderer(pvBox, { interactive: true, mode: 'preview', now: () => sync.now(), onCamera: cam => commitPv(s => { s.camera = cam; s.transition = { type: 'cut', durationMs: 0 }; return s; }),
      onPick: (f, ll) => { if (!f) return; if (/^lm-(lsr|meso|md-line|trk-pt|riv|hot)$/.test(f.layer)) pvR.showReport(f.props, f.geometry.type === 'Point' ? f.geometry.coordinates : [ll.lng, ll.lat]); if (f.layer === 'lm-sites') pickSite(f.props); if (f.layer === 'lm-awc') pickCam(f.props, f.geometry.coordinates); if (f.layer === 'lm-fires') pickFire(f.props, f.geometry.coordinates); if (f.layer === 'lm-alerts-fill') { const a = D.activeAlerts(sync.now()).find(x => x.id === f.props.id); if (a) pickAlert(a); } } });
    placeSide(); updatePreviews(); drawLists();
  }
  function placeSide() {   // hidden previews keep running off-screen so radar frame lists stay available to the buttons
    side.style.cssText = showPv ? '' : 'position:fixed;left:-10000px;top:0;width:480px;height:600px';
    side.classList.toggle('show', showPv); const b = document.getElementById('dkPvToggle'); if (b) b.textContent = showPv ? 'Hide preview' : 'Show preview';
    setTimeout(() => { pvR && pvR.map && pvR.map.resize(); liveR && liveR.map && liveR.map.resize(); }, 60);
  }
  let lastPv = null, lastLive;
  function updatePreviews() {
    if (sync.preview && sync.preview !== lastPv) { lastPv = sync.preview; pvR.setState(sync.preview); }
    if (sync.live !== lastLive) { lastLive = sync.live; if (sync.live) { liveR.setState(sync.live); liveR.ready.then(() => liveR.ov.showStandby(null)); } else liveR.ready.then(() => liveR.ov.showStandby('NOTHING LIVE YET')); }
  }
  const commitPv = fn => { if (!sync.canPrepare()) { toast('You are not assigned to prepare this map.', 'err'); return; } const s = fn(S.clone(sync.preview || sync.live || S.defaultState())); if (s) try { sync.setPreview(s); } catch (e) { toast(e.message, 'err'); } };
  async function pickAlert(a) { const b = await D.alertBounds(a); commitPv(s => { s.selected.warning = { id: a.id, label: a.headline || a.event, event: a.event, expires: a.ends || a.expires, bounds: b }; s.selected.incident = null; if (b) { s.camera = S.fitCamera(b, { padding: 160, top: 220 }); s.camera.zoom = Math.min(s.camera.zoom, 10); s.transition = { type: 'fly', durationMs: 2500 }; } return s; }); }
  function pickSite(p) {
    const cur = sync.preview || sync.live;   // clicking the station already shown turns its radar off
    if (cur && cur.layers.radar.on && cur.radar.source === 'site' && cur.radar.site === p.id && !cur.radar.autoSite) { commitPv(s => { s.layers.radar.on = false; return s; }); toast('Radar off: ' + p.id + ' (preview)', 'ok'); return; }
    if (+p.down && !confirm(p.id + ' is reported down by the NWS and may have no recent scans. Select it anyway?')) return;
    commitPv(s => { s.layers.radar.on = true; s.radar.source = 'site'; s.radar.site = p.id; s.radar.autoSite = false; s.radar.frameTime = null; if (p.type === 'tdwr' && !['reflectivity', 'velocity'].includes(s.radar.product)) s.radar.product = 'reflectivity'; return s; });
    toast('Radar: ' + p.id + ' ' + p.name + ' (preview — Take Live to air it)', 'ok');
  }
  /* AlertWest camera on the preview map → its latest image; "Show as inset" puts it on the preview (Take Live airs it). */
  function pickCam(p, c) {
    pvR.showCam(p, c, [{ label: 'Show as inset (preview)', id: 'dkCamShow', primary: true, run: () => { pvR.closePopup();
      commitPv(s => { const old = s.cam || {}; s.cam = { id: String(p.awcam), label: p.name, credit: p.credit, pos: old.pos || 'br', size: old.size || 'md' }; return s; });
      toast('Camera inset: ' + p.name + ' (preview). Take Live to put it on air.', 'ok'); } },
      { label: 'Remove inset', run: () => { pvR.closePopup(); commitPv(s => { s.cam = null; return s; }); } }]);
  }
  function pickFire(p, c) { commitPv(s => { s.selected.incident = { id: p.id, label: p.name, center: c, acres: p.acres, contained: p.contained, source: 'NIFC WFIGS' }; s.selected.warning = null; s.camera = { center: c, zoom: 9.5, bearing: 0, pitch: 0 }; s.region = p.name; s.transition = { type: 'fly', durationMs: 2500 }; return s; }); }
  function drawLists() {
    if (!lists) return;
    const warns = D.activeAlerts(sync.now()).filter(a => /Warning$|Emergency$/.test(a.event)).slice(0, 40), fires = D.feeds.fires.data ? D.feeds.fires.data.features.slice().sort((a, b) => (b.properties.acres || 0) - (a.properties.acres || 0)).slice(0, 40) : [];
    if (fires.length === 0 && !D.feeds.fires.subs.size) D.feeds.fires.use(() => drawLists());
    const sel = (sync.preview || S.defaultState()).selected;
    put(lists, h('h3', { style: 'margin:6px 0' }, 'Warnings in effect (' + warns.length + ')'), h('div', { class: 'lms-list', id: 'dkWarnings', style: 'max-height:180px' }, warns.map(a => h('button', { class: sel.warning && sel.warning.id === a.id ? 'on' : '', onclick: () => pickAlert(a) }, h('b', { style: 'color:' + NS.NWS.officialColor(a.event) }, '■ '), a.event, h('small', {}, (a.areaDesc || '').slice(0, 90))))),
      h('h3', { style: 'margin:6px 0' }, 'Largest active fires'), h('div', { class: 'lms-list', id: 'dkFires', style: 'max-height:180px' }, fires.map(f => h('button', { class: sel.incident && sel.incident.id === f.properties.id ? 'on' : '', onclick: () => pickFire(f.properties, f.geometry.coordinates) }, f.properties.name, h('small', {}, [f.properties.state, f.properties.acres != null ? Math.round(f.properties.acres).toLocaleString() + ' ac' : '', f.properties.contained != null ? Math.round(f.properties.contained) + '%' : ''].filter(Boolean).join(' · '))))));
  }

  /* ---------- dialogs ---------- */
  async function searchDialog() {
    const inp = h('input', { type: 'search', style: 'width:320px', placeholder: 'City, address or lat, lon' }), list = h('div', { class: 'lms-list', style: 'margin-top:6px' });
    let pickR = null; const go = async () => { try { const r = await D.search(inp.value); put(list, ...r.map(x => h('button', { onclick: () => { pickR = x; inp.closest('dialog').querySelector('.dlgfoot .btn').click(); } }, x.name))); } catch (e) { put(list, h('div', { class: 'tag err' }, e.message)); } };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    await NS.ui.dialog('Search location', h('div', {}, inp, list), [{ label: 'Close', value: null }]); return pickR;
  }
  async function stationDialog() {
    let st; try { st = D.feeds.stations.data || await NS.Nexrad.loadStations(); } catch (e) { toast(e.message, 'err'); return null; }
    const c = targetState().camera.center, near = st.slice().sort((a, b) => ((a.lat - c[1]) ** 2 + (a.lon - c[0]) ** 2) - ((b.lat - c[1]) ** 2 + (b.lon - c[0]) ** 2));
    let pickS = null; const box = h('div', { class: 'lms-grid2', style: 'max-height:60vh;overflow:auto;width:min(560px,86vw)' }, near.slice(0, 40).map(x => h('button', { class: 'btn', disabled: x.down, style: 'text-align:left;padding:10px', onclick: e => { pickS = x.id; e.target.closest('dialog').querySelector('.dlgfoot .btn').click(); } }, h('b', {}, x.id), ' ' + x.name + (x.type === 'tdwr' ? ' (TDWR)' : '') + (x.down ? ' · DOWN' : ''))));
    await NS.ui.dialog('Radar station (nearest to the map centre first)', box, [{ label: 'Cancel', value: null }]); return pickS;
  }
  function gridDialog() {
    const g = profile.config.grid, cols = h('input', { type: 'number', min: 2, max: 10, value: g.cols }), rows = h('input', { type: 'number', min: 1, max: 8, value: g.rows }), size = h('select', {}, [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([v, l]) => h('option', { value: v, selected: g.size === v }, l)));
    NS.ui.dialog('Grid', h('div', {}, h('div', { class: 'prop' }, h('label', {}, 'Columns'), cols), h('div', { class: 'prop' }, h('label', {}, 'Rows'), rows), h('div', { class: 'prop' }, h('label', {}, 'Button size'), size)),
      [{ label: 'Cancel', value: null }, { label: 'Apply', primary: true, onclick: () => { g.cols = Math.max(2, Math.min(10, +cols.value || 5)); g.rows = Math.max(1, Math.min(8, +rows.value || 4)); g.size = size.value; changed(); } }]);
  }
  /* A text parameter box: full width; the value is kept on every keystroke (so tapping Save straight after typing on a
     touch screen never loses it) and the dialog redraws only on change; not a contact field, so Safari / Chrome don't
     offer AutoFill. */
  const NOFILL = { autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', 'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-form-type': 'other' };
  const textIn = (p, cur, params, onChange, o) => h('input', Object.assign({ type: 'text', value: cur || '', name: 'nwtt-param-' + p.name, style: 'width:100%;box-sizing:border-box',
    oninput: e => { params[p.name] = e.target.value.trim() || undefined; }, onchange: e => { params[p.name] = e.target.value.trim() || undefined; onChange(); } }, NOFILL, o));
  /* Button editor: action + parameters (generated from the action's schema), label, icon, colour, shortcut, macro steps. */
  function paramInputs(actionId, params, onChange) {
    const d = A.get(actionId), box = h('div', {});
    (d.params || []).filter(p => p.type !== 'steps').forEach(p => {
      const cur = params[p.name]; let inp;
      if (p.type === 'enum') { const opts = typeof p.options === 'function' ? p.options() : p.options; inp = h('select', { onchange: e => { params[p.name] = e.target.value || undefined; onChange(); } }, p.optional ? h('option', { value: '' }, '(default)') : null, opts.map(o => h('option', { value: o, selected: o === cur }, String(o)))); if (!p.optional && cur == null) params[p.name] = opts[0]; }
      else if (p.type === 'number') { inp = h('input', { type: 'number', step: 'any', min: p.min, max: p.max, value: cur != null ? cur : '', onchange: e => { params[p.name] = e.target.value === '' ? undefined : +e.target.value; onChange(); } }); if (!p.optional && cur == null) params[p.name] = Math.max(p.min, Math.min(p.max, 1)); }
      else if (p.type === 'bool') { inp = h('input', { type: 'checkbox', checked: !!cur, onchange: e => { params[p.name] = e.target.checked; onChange(); } }); if (cur == null) params[p.name] = false; }
      else if (actionId === 'preset.apply' && p.name === 'preset') { inp = h('select', { onchange: e => { params.preset = e.target.value; params.name = (sync.presets.find(x => x.id === e.target.value) || {}).name; onChange(); } }, sync.presets.map(x => h('option', { value: x.id, selected: x.id === cur }, x.name))); if (!cur && sync.presets[0]) { params.preset = sync.presets[0].id; params.name = sync.presets[0].name; } }
      else if (actionId === 'folder') { inp = h('select', { onchange: e => { params.page = e.target.value; onChange(); } }, profile.config.pages.map(x => h('option', { value: x.id, selected: x.id === cur }, x.name))); if (!cur) params.page = profile.config.pages[0].id; }
      else if (actionId === 'preset.apply') return;
      else if (/^obs\./.test(actionId) && sync.obs) {
        const k = sync.obs.known(), names = p.name === 'scene' ? k.scenes.map(s => s.name) : [...new Set(k.scenes.flatMap(s => (s.items || []).map(i => i.name)))], lid = 'dkObsNames-' + p.name;
        const what = p.name === 'scene' ? 'scene' : 'source', note = k.live ? null : sync.obs.listNote(), when = k.at ? new Date(k.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
        inp = h('span', { style: 'display:block;min-width:0' }, textIn(p, cur, params, onChange, { type: 'search', list: lid, placeholder: names.length ? 'Pick from the list or type the ' + what + ' name' : 'Type the exact OBS ' + what + ' name' }),
          h('datalist', { id: lid }, names.map(n => h('option', { value: n }))),
          k.live ? null : h('div', { class: 'hint', id: 'dkObsListNote', style: 'margin-top:4px' }, (note ? note + ' ' : ''),
            names.length ? 'Suggesting the ' + what + 's OBS last reported' + (k.own ? '' : ' (from another session)') + ', ' + when + '. Check the name matches OBS.' : 'Type the name exactly as it appears in OBS.',
            note ? h('div', { style: 'margin-top:4px' }, h('button', { class: 'btn sm', id: 'dkObsSetup', onclick: async () => { await NS.ObsRemote.manageDialog(sync.obs); await sync.obs.load().catch(() => {}); onChange(); } }, 'Set up OBS for this session…')) : null));
      }
      else inp = textIn(p, cur, params, onChange, {});
      box.append(h('div', { class: 'prop' }, h('label', {}, p.name.charAt(0).toUpperCase() + p.name.slice(1)), inp));
    });
    return box;
  }
  const actionSelect = (cur, onChange, noMacro) => h('select', { onchange: e => onChange(e.target.value) }, Object.entries(A.GROUPS).map(([g, [gl]]) => h('optgroup', { label: gl }, A.list().filter(d => d.group === g && !(noMacro && ['macro', 'folder', 'deck.back'].includes(d.id))).map(d => h('option', { value: d.id, selected: d.id === cur }, d.label)))));
  async function editButton(b, slot) {
    const pg = page(), isNew = !b; b = b ? clone(b) : { id: 'b' + Date.now().toString(36), action: 'layer.toggle', params: { layer: 'radar' } };
    const body = h('div', { style: 'width:min(560px,88vw)' }), err = h('p', { class: 'hint', style: 'color:var(--accent)' });
    const draw = () => {
      const d = A.describe(Object.assign({}, b, { label: null, icon: null, color: null }));
      const steps = b.action === 'macro' ? (b.params.steps = b.params.steps || [{ action: 'layer.toggle', params: { layer: 'radar' } }]) : null;
      put(body, 
        h('div', { class: 'prop' }, h('label', {}, 'Action'), actionSelect(b.action, v => { b.action = v; b.params = v === 'macro' ? { steps: [{ action: 'layer.toggle', params: { layer: 'radar' } }] } : v === 'folder' ? {} : {}; if (v === 'folder') { /* new folder page */ } draw(); })),
        b.action === 'folder' ? h('p', { class: 'hint' }, 'A folder opens another page of this profile (create one with "+ Page"); the page gets a Back button.') : null,
        steps ? h('div', {}, h('h3', {}, 'Macro steps (run in order, saved as one change)'), ...steps.map((st, i) => h('div', { style: 'border:1px solid var(--border);border-radius:4px;padding:6px;margin:4px 0' },
          h('div', { class: 'lms-row' }, h('b', {}, (i + 1) + '.'), actionSelect(st.action, v => { st.action = v; st.params = {}; draw(); }, true),
            h('button', { class: 'btn sm', disabled: i === 0, onclick: () => { steps.splice(i - 1, 0, steps.splice(i, 1)[0]); draw(); } }, '↑'), h('button', { class: 'btn sm danger', onclick: () => { steps.splice(i, 1); draw(); } }, '✕')),
          paramInputs(st.action, st.params, () => {}))), h('button', { class: 'btn sm', disabled: steps.length >= 20, onclick: () => { steps.push({ action: 'layer.set', params: { layer: 'radar', on: true } }); draw(); } }, '+ Step')) : paramInputs(b.action, b.params, draw),
        h('div', { class: 'prop' }, h('label', {}, 'Label'), h('input', Object.assign({ type: 'text', name: 'nwtt-button-label', value: b.label || '', placeholder: d.label, maxlength: 40, style: 'width:100%;box-sizing:border-box', oninput: e => { b.label = e.target.value || undefined; } }, NOFILL))),
        h('div', { class: 'prop' }, h('label', {}, 'Colour'), h('input', { type: 'color', value: b.color || d.color, oninput: e => { b.color = e.target.value; } }), h('button', { class: 'btn sm', onclick: () => { delete b.color; draw(); } }, 'Category colour')),
        h('div', { class: 'prop' }, h('label', {}, 'Shortcut key'), h('input', Object.assign({ type: 'text', name: 'nwtt-button-key', value: b.key || '', maxlength: 3, placeholder: 'e.g. 1, q, F5', style: 'width:80px', oninput: e => { b.key = e.target.value || undefined; } }, NOFILL))),
        h('div', {}, h('label', {}, 'Icon'), h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px;max-height:140px;overflow:auto;margin-top:4px' }, Object.keys(A.ICONS).map(k => { const x = h('button', { class: 'btn sm' + ((b.icon || d.icon) === k ? ' on' : ''), title: k, style: 'width:36px;height:36px;padding:4px', onclick: () => { b.icon = k; draw(); } }, svg(k)); x.querySelector('svg').style.cssText = 'width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:2'; return x; }))), err);
    };
    draw();
    const btns = [{ label: 'Cancel', value: null }];
    if (!isNew) btns.push({ label: 'Duplicate', onclick: () => { const c = clone(b); c.id = 'b' + Date.now().toString(36); pg.buttons.splice(slot + 1, 0, c); changed(); } }, { label: 'Delete', danger: true, onclick: () => { pg.buttons.splice(slot, 1); changed(); } });
    btns.push({ label: 'Save', primary: true, onclick: () => { const e = A.validate(b); if (e.length) { err.textContent = e.map(x => x.replace(/^[\w.]+: "(\w+)" is required$/, (m, n) => 'Fill in ' + n.charAt(0).toUpperCase() + n.slice(1) + '.')).join(' '); return false; } if (b.key && !/^[\w`\-=[\];',./]$|^F([1-9]|1[0-2])$/.test(b.key)) { err.textContent = 'Shortcut: one key (letter, digit, punctuation) or F1–F12.'; return false; } while (pg.buttons.length < slot) pg.buttons.push(null); pg.buttons[slot] = b; changed(); } });
    await NS.ui.dialog(isNew ? 'Add button' : 'Edit button', body, btns);
  }
  /* Drag to rearrange (pointer events, so it works with touch). Drop on another slot swaps the two. */
  let dragMoved = false;
  function dragStart(ev, from) {
    dragMoved = false; const sx = ev.clientX, sy = ev.clientY, src = ev.currentTarget; let over = null;
    const mv = e => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) { dragMoved = true; src.classList.add('drag'); } if (!dragMoved) return; const t = document.elementFromPoint(e.clientX, e.clientY), cell = t && t.closest('[data-slot]'); if (over) over.classList.remove('over'); over = cell && cell !== src ? cell : null; if (over) over.classList.add('over'); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); src.classList.remove('drag');
      if (dragMoved && over) { const to = +over.dataset.slot, bs = page().buttons; while (bs.length <= Math.max(from, to)) bs.push(null); [bs[from], bs[to]] = [bs[to], bs[from]]; while (bs.length && bs[bs.length - 1] === null) bs.pop(); changed(); }
      if (over) over.classList.remove('over'); setTimeout(() => { dragMoved = false; }, 0); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  async function profileMenu() {
    const own = profile.owner === C.user.id;
    const body = h('div', { style: 'width:min(480px,86vw)' }, h('p', {}, h('b', {}, profile.name), profile.builtin ? ' (default layout — edits are saved as your own copy)' : own ? ' (yours' + (profile.shared ? ', shared with the team' : '') + ')' : ' (shared by a teammate — save a copy to change it)'));
    const imp = () => { const i = h('input', { type: 'file', accept: '.json,application/json' }); i.onchange = async () => { try { const j = JSON.parse(await i.files[0].text()); const v = A.validateProfile(j.config || j); if (!v.ok) throw new Error(v.errors[0] || 'Not a deck profile'); profile = { id: 'import', name: v.profile.name, config: v.profile }; pageId = v.profile.pages[0].id; await save(true); toast('Imported' + (v.errors.length ? ' (' + v.errors.length + ' invalid buttons skipped)' : '') + '.', v.errors.length ? 'err' : 'ok'); drawAll(); } catch (e) { toast('Import failed: ' + e.message, 'err'); } }; i.click(); };
    await NS.ui.dialog('Deck profiles', body, [
      { label: 'Save as new…', onclick: async () => { const n = await NS.ui.prompt('Name for the new profile', profile.name + ' (copy)'); if (n) { profile = clone(profile); profile.name = n.slice(0, 80); await save(true); drawAll(); } } },
      own ? { label: 'Rename…', onclick: async () => { const n = await NS.ui.prompt('Profile name', profile.name); if (n) { profile.name = n.slice(0, 80); await save(); } } } : null,
      own ? { label: profile.shared ? 'Stop sharing' : 'Share with team', onclick: async () => { const r = await C.client.from('deck_profiles').update({ shared: !profile.shared }).eq('id', profile.id).select().single(); if (r.error) toast(C.msg(r.error), 'err'); else { profile.shared = r.data.shared; toast(profile.shared ? 'Shared: teammates can load a copy.' : 'No longer shared.', 'ok'); } } } : null,
      { label: 'Export JSON', onclick: () => { const blob = new Blob([JSON.stringify({ format: 'nwtt-producer-deck', version: 1, config: Object.assign({}, profile.config, { name: profile.name }) }, null, 2)], { type: 'application/json' }); const a = h('a', { href: URL.createObjectURL(blob), download: profile.name.replace(/[^\w-]+/g, '_') + '.deck.json' }); document.body.append(a); a.click(); a.remove(); return false; } },
      { label: 'Import JSON…', onclick: imp },
      { label: 'Restore default', onclick: async () => { if (!(await NS.ui.confirm('Restore default layout', 'Replace this profile\'s pages and buttons with the default layout of the same name (or Severe Weather Coverage)?', 'Restore', true))) return false; const d = A.defaultProfiles(); const base = d.find(x => x.name === profile.name.replace(/ \(.*\)$/, '')) || d[0]; profile.config = A.validateProfile(base).profile; pageId = profile.config.pages[0].id; stack = []; if (!profile.builtin) await save(); drawAll(); } },
      own ? { label: 'Delete', danger: true, onclick: async () => { if (!(await NS.ui.confirm('Delete profile', 'Delete "' + profile.name + '"?', 'Delete', true))) return false; const r = await C.client.from('deck_profiles').delete().eq('id', profile.id); if (r.error) return toast(C.msg(r.error), 'err'); lsSet('profile', null); await loadProfiles(); drawAll(); } } : null,
      { label: 'Close', primary: true, value: null }].filter(Boolean));
  }
  async function outputsMenu() {
    const r = await C.client.from('output_tokens').select('id,label,last_seen_at,expires_at').eq('session_id', sid).eq('scope', 'map').is('revoked_at', null);
    const list = (r.data || []).filter(o => Date.parse(o.expires_at) > Date.now()), lbl = h('input', { type: 'text', placeholder: 'e.g. Studio B OBS', id: 'dkOutLabel' });
    const out = h('div', {});
    await NS.ui.dialog('OBS Browser Source', h('div', { style: 'width:min(560px,88vw)' }, h('p', { class: 'hint' }, 'Each OBS map output has its own URL, shown once when created. Width 1920 × 1080 (or 3840 × 2160). It is read-only and revocable.'),
      list.length ? h('div', {}, list.map(o => h('div', { class: 'lms-row' }, h('span', { style: 'flex:1' }, o.label), h('span', { class: 'tag ' + (o.last_seen_at && Date.now() - Date.parse(o.last_seen_at) < 30000 ? 'ok' : 'err') }, o.last_seen_at && Date.now() - Date.parse(o.last_seen_at) < 30000 ? 'connected' : 'not connected'),
        h('button', { class: 'btn sm danger', onclick: async e => { const x = await C.client.rpc('bc_output_token_admin', { p_token_id: o.id, p_action: 'revoke' }); if (x.error) toast(C.msg(x.error), 'err'); else { toast('Revoked.', 'ok'); e.target.closest('.lms-row').remove(); } } }, 'Revoke')))) : h('p', { class: 'hint' }, 'No active map outputs.'),
      h('div', { class: 'lms-row' }, lbl, h('button', { class: 'btn primary', id: 'dkMakeOutput', onclick: async () => {
        const x = await C.client.rpc('bc_issue_output_token', { p_session: sid, p_label: lbl.value || 'OBS live map', p_ttl_hours: 12, p_scope: 'map' }); if (x.error) return toast(C.msg(x.error), 'err');
        const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), url = location.origin + (local ? '/broadcast/live-map.html?session=' + sid : '/broadcast/live-map/' + sid) + '#t=' + x.data.token;
        put(out, h('input', { type: 'text', readonly: true, value: url, class: 'lms-url', id: 'dkOutputUrl', onfocus: e => e.target.select() }), h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('OBS URL copied.', 'ok'); } catch (e) { toast('Select the URL and copy it.', 'err'); } } }, 'Copy OBS URL'), h('button', { class: 'btn sm', onclick: () => window.open(url, '_blank', 'noopener') }, 'Open output')); } }, 'Create OBS URL')), out,
      h('p', { class: 'hint' }, 'Producer Deck URL for another device: ', h('code', {}, location.href.split('#')[0]))), [{ label: 'Close', primary: true }]);
  }
  function onKey(e) {
    if (/INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName) || document.querySelector('dialog[open]') || editing) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const find = pg => pg.buttons.find(b => b && b.key && b.key.toLowerCase() === k);
    const b = find(page()) || profile.config.pages.map(find).find(Boolean); if (!b) return;
    e.preventDefault(); const x = btnEls.get(b.id); press(b, x ? x[1] : h('button'));
  }
  addEventListener('resize', () => { pvR && pvR.map && pvR.map.resize(); liveR && liveR.map && liveR.map.resize(); });
  boot().catch(e => { put(el, h('div', { class: 'dk-signin' }, h('h1', {}, 'Producer Deck'), h('p', {}, e.message))); });
})();
