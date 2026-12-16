/* Producer links: "with a URL and a password, you can produce one of our broadcasts".
   - Team producers / administrators make a link for ONE session (Producer link… in Live Map Studio, the graphics
     console and the Producer Deck): /live-map/control/<session>#p=<code> + a passcode (6 digits, or their own).
   - The person who opens it types the passcode and their name. The page signs in anonymously and redeems the link
     (gs_producer_link_redeem), which makes them a guest producer of that session only, until the link is revoked,
     expires or the session ends. The Producer Deck is their whole console (map, OBS scenes, graphics, talkback).
   - The code and passcode are shown once; the database keeps only hashes. Server: migration 20261216120100. */
(function () {
  const { h } = NS.ui, C = NS.Cloud;
  const P = NS.ProducerLinks = {};
  const HOURS = [[4, '4 hours'], [12, '12 hours'], [24, '24 hours'], [72, '3 days']];
  P.url = (sid, code) => location.origin + '/live-map/control/' + sid + '#p=' + code;
  // Host links open the host page (camera to the relay, talkback): /host#h=<code>.
  P.hostUrl = code => location.origin + (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '/host.html' : '/host') + '#h=' + code;
  P.codeFromHash = () => { const m = /(?:^#|&)p=([0-9a-f]{32})\b/i.exec(location.hash || ''); return m ? m[1].toLowerCase() : null; };
  const fmt = t => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  const toast = (m, t) => (NS.ui.toast || (() => {}))(m, t);
  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(what + ' copied.', 'ok'); } catch (e) { NS.ui.prompt('Copy ' + what, text); } };
  P.hostMessage = (title, url, pass, hours) => 'Be on camera for "' + title + '" (NWTT)\n' + url + '\nPasscode: ' + pass + '\nOpen the link in Chrome or Edge on a computer with a camera, type the passcode and your name, then pick your camera and microphone. Use headphones. ' + (hours ? 'Works for ' + hours + '.' : '');
  P.message = (title, url, pass, hours) => 'Produce "' + title + '" for NWTT\n' + url + '\nPasscode: ' + pass + '\nOpen the link in Chrome or Edge, type the passcode and your name. ' + (hours ? 'Works for ' + hours + '.' : '');

  /* ---------- the producer's side: make, list, revoke ---------- */
  P.dialog = async function (session) {
    const sid = session.id, title = session.title || 'this broadcast';
    const list = h('div', { id: 'plList' }), made = h('div', { id: 'plMade' });
    const label = h('input', { type: 'text', id: 'plLabel', placeholder: 'Who is it for? e.g. Sam (remote producer)', maxlength: 80, style: 'width:100%' });
    const kind = h('select', { id: 'plKind', 'aria-label': 'Link for', onchange: () => { label.placeholder = kind.value === 'host' ? 'Who is it for? e.g. Dana (co-host)' : 'Who is it for? e.g. Sam (remote producer)'; } },
      h('option', { value: 'producer' }, 'Producer (runs the show)'), h('option', { value: 'host' }, 'Host (on camera)'));
    const hours = h('select', { id: 'plHours', 'aria-label': 'Link lasts' }, HOURS.map(([v, t]) => h('option', { value: v, selected: v === 12 }, t)));
    const max = h('select', { id: 'plMax', 'aria-label': 'People per link' }, [1, 2, 3, 5, 10].map(v => h('option', { value: v, selected: v === 1 }, v + (v === 1 ? ' person' : ' people'))));
    const pass = h('input', { type: 'text', id: 'plPass', placeholder: 'Passcode (blank = 6 random digits)', maxlength: 64, autocomplete: 'off', style: 'width:100%' });
    const draw = async () => {
      const r = await C.client.rpc('gs_producer_links', { p_session: sid });
      if (r.error) { list.replaceChildren(h('p', { class: 'hint err' }, C.msg(r.error))); return; }
      const rows = r.data || [];
      if (!rows.length) { list.replaceChildren(h('p', { class: 'hint' }, 'No links yet.')); return; }
      const seen = (l, g) => l.kind === 'host' ? (g.last_publish ? 'camera seen by the relay ' + fmt(g.last_publish) : 'camera not on yet') : (g.last_seen ? 'seen ' + fmt(g.last_seen) : 'joined ' + fmt(g.joined_at));
      list.replaceChildren(h('table', { class: 'tbl', style: 'width:100%' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Link'), h('th', {}, 'Status'), h('th', {}, 'Who is using it'), h('th', {}, ''))),
        h('tbody', {}, rows.map(l => h('tr', { 'data-link': l.id },
          h('td', {}, h('span', { class: 'tag', style: 'margin-right:6px' }, l.kind === 'host' ? 'HOST' : 'PRODUCER'), h('b', {}, l.label), h('div', { class: 'hint' }, 'by ' + (l.by || 'a producer') + ' · ' + fmt(l.created_at))),
          h('td', {}, l.active ? h('span', { class: 'tag ok' }, 'on until ' + fmt(l.expires_at)) : h('span', { class: 'tag' }, l.revoked_at ? 'turned off' : 'expired'),
            l.failed_attempts ? h('div', { class: 'hint' }, l.failed_attempts + ' wrong passcode' + (l.failed_attempts === 1 ? '' : 's')) : null),
          h('td', {}, l.guests.length ? l.guests.map(g => h('div', { class: 'row', style: 'gap:6px;align-items:center' },
              h('span', {}, g.name + (g.controller ? ' · in control' : '')), h('span', { class: 'hint' }, seen(l, g)),
              l.active ? h('button', { class: 'btn sm', title: 'Take this person off the broadcast', onclick: async () => {
                if (!(await NS.ui.confirm('Remove ' + g.name, g.name + ' loses access to this broadcast right away' + (g.controller ? ' and control is freed' : '') + '. They can rejoin with the passcode while the link is on; turn the link off to stop that.', 'Remove', true))) return;
                const x = await C.client.rpc('gs_producer_link_revoke', { p_link: l.id, p_user: g.user_id }); x.error ? toast(C.msg(x.error), 'err') : toast(g.name + ' removed.', 'ok'); draw(); } }, 'Remove') : null))
            : h('span', { class: 'hint' }, 'nobody yet')),
          h('td', {}, l.active ? h('button', { class: 'btn sm danger', onclick: async () => {
            if (!(await NS.ui.confirm('Turn off "' + l.label + '"', 'The link and passcode stop working and everyone using it loses access right away' + (l.guests.some(g => g.controller) ? '; control is freed' : '') + '. Nothing on air changes.', 'Turn off', true))) return;
            const x = await C.client.rpc('gs_producer_link_revoke', { p_link: l.id }); x.error ? toast(C.msg(x.error), 'err') : toast('Link turned off.', 'ok'); draw(); } }, 'Turn off') : null))))));
    };
    const create = h('button', { class: 'btn primary', id: 'plCreate', onclick: async () => {
      create.disabled = true;
      const k = kind.value;
      const r = await C.client.rpc('gs_producer_link_create', { p_session: sid, p_label: label.value, p_hours: +hours.value, p_passcode: pass.value || null, p_max_guests: +max.value, p_kind: k });
      create.disabled = false;
      if (r.error) { toast(C.msg(r.error), 'err'); return; }
      const url = k === 'host' ? P.hostUrl(r.data.code) : P.url(sid, r.data.code), hrs = hours.selectedOptions[0].textContent;
      const msg = (k === 'host' ? P.hostMessage : P.message)(title, url, r.data.passcode, hrs);
      made.replaceChildren(h('div', { class: 'card', style: 'padding:12px;margin:10px 0;border:1px solid var(--ok,#3c9);border-radius:6px' },
        h('b', {}, 'Send these two things to ' + (r.data.label || (k === 'host' ? 'the host' : 'the producer')) + '. They are shown only now.'),
        k === 'host' ? h('p', { class: 'hint', id: 'plHostNote' }, 'Their camera reaches OBS by itself: the OBS dock adds a hidden "Host · <name>" source (Field reporter sources card) once they are on. Put it in a scene, or use Put on air in the Deck\'s Field reporters panel.') : null,
        h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, h('input', { type: 'text', readonly: true, value: url, id: 'plUrl', style: 'flex:1;font-family:monospace', onclick: e => e.target.select() }), h('button', { class: 'btn sm', onclick: () => copy(url, 'Link') }, 'Copy link')),
        h('div', { class: 'row', style: 'gap:8px;margin-top:6px;align-items:center' }, h('span', {}, 'Passcode:'), h('code', { id: 'plPasscode', style: 'font-size:22px;letter-spacing:2px' }, r.data.passcode), h('button', { class: 'btn sm', onclick: () => copy(r.data.passcode, 'Passcode') }, 'Copy passcode')),
        h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, h('button', { class: 'btn sm primary', id: 'plCopyAll', onclick: () => copy(msg, 'Link and passcode') }, 'Copy both as a message')),
        h('p', { class: 'hint' }, 'Tip: send the passcode another way than the link (e.g. text the link, say the passcode on the phone).')));
      label.value = ''; pass.value = ''; draw();
    } }, 'Make link');
    const body = h('div', { style: 'max-width:760px' },
      h('p', { class: 'hint' }, 'Anyone with the link and passcode can produce "' + title + '" from a browser: take control, run the live map, switch OBS scenes, take graphics from the shared library live and use talkback. No account needed. They cannot end the session, add members, change OBS setups, make links or see the team list. Every action is logged with their name.'),
      h('p', { class: 'hint' }, 'Host links are for the people on camera: they open the link on a computer with a camera, type the passcode and their name, and their camera and microphone go to the relay and into OBS. They also get talkback with the crew. A host cannot control anything.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' }, kind, h('div', { style: 'flex:2;min-width:240px' }, label), h('div', { style: 'flex:1;min-width:200px' }, pass), hours, max, create),
      made, h('h4', {}, 'Links for this session'), list);
    draw();
    await NS.ui.dialog('Producer and host links', body, [{ label: 'Close', value: null }], { width: 'min(820px,96vw)', focus: true });
  };
  P.button = (session, attrs) => C.can && C.can('admin', 'producer') ? h('button', Object.assign({ class: 'btn sm', title: 'Let someone produce this broadcast with a link and a passcode (no account)', onclick: () => P.dialog(session) }, attrs || {}), 'Producer link…') : null;

  /* ---------- the guest's side: passcode + name ---------- */
  P.join = async function (code, passcode, name) {
    if (!C.client) throw new Error('The shared cloud is not configured for this site.');
    if (!C.user) { const r = await C.client.auth.signInAnonymously(); if (r.error) throw /signup|disabled|not allowed/i.test(r.error.message) ? new Error('Producer links are not switched on for this site yet (an administrator must allow anonymous sign-ins in Supabase).') : r.error; C.user = r.data.user; }
    const r = await C.client.rpc('gs_producer_link_redeem', { p_code: code, p_passcode: passcode, p_name: name });
    if (r.error) throw r.error;
    if (!r.data.ok) throw new Error(r.data.error || 'Wrong passcode.');
    await C.refresh();
    return r.data;
  };
  P.joinForm = function (el, sid, code, onJoined, onTeamSignIn) {
    let nm = ''; try { nm = localStorage.getItem('nwtt.guest.name') || ''; } catch (e) {}
    const name = h('input', { type: 'text', id: 'plJoinName', autocomplete: 'name', maxlength: 60, value: nm, placeholder: 'e.g. Sam Rivera' });
    const pass = h('input', { type: 'password', id: 'plJoinPass', autocomplete: 'off', maxlength: 64, inputmode: 'text' });
    const msg = h('p', { class: 'hint', id: 'plJoinMsg', role: 'status', 'aria-live': 'polite' });
    const go = h('button', { class: 'btn primary', type: 'submit', id: 'plJoin' }, 'Join broadcast');
    el.replaceChildren(h('form', { class: 'dk-signin', onsubmit: async e => {
      e.preventDefault(); if (!pass.value) { msg.textContent = 'Type the passcode you were given.'; pass.focus(); return; }
      if (!name.value.trim()) { msg.textContent = 'Type your name so the crew knows who is producing.'; name.focus(); return; }
      go.disabled = true; msg.textContent = 'Joining…';
      try { const r = await P.join(code, pass.value, name.value.trim()); try { localStorage.setItem('nwtt.guest.name', name.value.trim()); } catch (er) {}
        if (r.session_id !== sid) { msg.textContent = 'This link is for a different broadcast.'; go.disabled = false; return; }
        onJoined(r);
      } catch (er) { msg.textContent = C.msg(er); go.disabled = false; pass.select(); }
    } },
      h('h1', {}, 'NWTT Producer Deck'), h('p', { class: 'hint' }, 'You were sent a producer link. Type the passcode that came with it, and your name.'),
      h('label', { for: 'plJoinPass' }, 'Passcode'), pass, h('label', { for: 'plJoinName' }, 'Your name'), name, go, msg,
      onTeamSignIn ? h('p', { class: 'hint' }, h('a', { href: '#', id: 'plTeam', onclick: e => { e.preventDefault(); onTeamSignIn(); } }, 'NWTT team member? Sign in with your account')) : null));
    setTimeout(() => pass.focus(), 0);
  };
})();
