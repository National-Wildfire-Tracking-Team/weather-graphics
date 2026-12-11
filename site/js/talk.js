/* Standalone talkback page (/talk/<session>): sign in, then the talkback panel for that session. For crew and field
   reporters on phones and laptops. See talkback.js. */
(function () {
  const { h } = NS.ui, C = NS.Cloud;
  const el = document.getElementById('talk');
  const put = (...k) => el.replaceChildren(...k.flat(9).filter(x => x != null && x !== false));
  NS.ui.toast = (m, t, ms) => { const box = document.getElementById('toast'), d = h('div', { class: t || '' }, m); box.append(d); setTimeout(() => d.remove(), ms || (t === 'err' ? 6000 : 2500)); };
  const sid = (() => { const q = new URLSearchParams(location.search).get('session'); if (q) return q; const m = /\/talk\/([0-9a-f-]{36})/i.exec(location.pathname); return m ? m[1] : null; })();
  NS.config = NS.config || {};

  async function boot() {
    try {
      const r = await fetch('/config.json', { cache: 'no-store' }); const c = r.ok ? await r.json() : {};
      if (c.supabase && typeof c.supabase === 'object') NS.config.supabase = { url: c.supabase.url, anonKey: c.supabase.anonKey };
      if (c.talkback && Array.isArray(c.talkback.iceServers)) NS.config.talkback = { iceServers: NS.talkIce(c.talkback.iceServers) };
    } catch (e) { /* no config: cloud stays off */ }
    if (!sid) return put(h('div', { class: 'dk-signin' }, h('h1', {}, 'NWTT Talkback'), h('p', {}, 'Open the talkback link a producer sent you (it ends in the session id), or use Talkback in Live Map Studio.')));
    await C.init();
    if (!C.configured) return put(h('div', { class: 'dk-signin' }, h('h1', {}, 'NWTT Talkback'), h('p', {}, 'The shared cloud is not configured on this site, so talkback is unavailable.')));
    if (!C.signedIn()) return signIn();
    start();
  }
  function signIn() {
    const email = h('input', { type: 'email', id: 'tkEmail', autocomplete: 'username' }), pw = h('input', { type: 'password', id: 'tkPassword', autocomplete: 'current-password' }), msg = h('p', { class: 'hint', id: 'tkMsg' });
    put(h('form', { class: 'dk-signin', onsubmit: async e => { e.preventDefault(); msg.textContent = 'Signing in…';
      try { const me = await C.signIn(email.value, pw.value); if (!me || !me.role) { msg.textContent = 'Signed in, but this account is waiting for an administrator to approve it.'; return; } start(); } catch (x) { msg.textContent = C.msg(x); } } },
      h('h1', {}, 'NWTT Talkback'), h('p', { class: 'hint' }, 'Sign in with your Graphics Studio account. Session ' + sid.slice(0, 8) + '…'),
      h('label', {}, 'Email'), email, h('label', {}, 'Password'), pw, h('button', { class: 'btn primary', type: 'submit', id: 'tkSignIn' }, 'Sign in'), msg));
  }
  async function start() {
    const s = await C.client.from('broadcast_sessions').select('id,title,status').eq('id', sid).maybeSingle();
    if (s.error || !s.data) return put(h('div', { class: 'dk-signin' }, h('h1', {}, 'NWTT Talkback'), h('p', {}, s.error ? C.msg(s.error) : 'This session was not found, or your account is not assigned to it. Ask the producer to add you to the session.'),
      h('button', { class: 'btn', onclick: () => C.signOut().then(signIn) }, 'Sign in as someone else')));
    const p = NS.Talkback.panel(sid);
    put(h('header', { class: 'tk-head' }, h('h1', {}, s.data.title), h('span', { class: 'tag' }, String(s.data.status).toUpperCase()), h('span', { class: 'sp' }),
      h('span', { class: 'hint' }, (C.me.display_name || C.me.email)), h('button', { class: 'btn sm', onclick: () => { p.destroy(); C.signOut().then(signIn); } }, 'Sign out')), p.el,
      h('p', { class: 'hint tk-foot' }, 'Keep this page open and the screen on while you are on the talkback. On phones, audio may stop when the screen locks.'));
    window.__nwttTalk = p.talk; window.__nwttTalkShare = p.share;
  }
  boot();
})();
