/* Field reporter page (/reporter): sign up with the team's join link, wait for approval, then set up Larix Broadcaster in one tap.
   No account: the phone makes a random stream key (never sent; only its SHA-256, in MediaMTX's "sha256:base64" form) and a
   status token, sends the request (gs_reporter_request) and polls gs_reporter_status. Once a producer approves it, the page
   gets the relay's SRT address and passphrase and builds a Larix Grove link (larix://set/v1?conn[][...]) that adds the
   connection to Larix. The relay checks every publish with Graphics Studio (relay-auth), so revoking works at once. */
(function () {
  const { h } = NS.ui, C = NS.Cloud;
  const el = document.getElementById('rep');
  const KEY = 'nwtt.reporter.v1';
  const put = (...k) => el.replaceChildren(h('div', { class: 'dk-signin rp-card' }, ...k.flat(9).filter(x => x != null && x !== false)));
  NS.ui.toast = (m, t, ms) => { const box = document.getElementById('toast'), d = h('div', { class: t || '' }, m); box.append(d); setTimeout(() => d.remove(), ms || (t === 'err' ? 6000 : 2500)); };
  NS.config = NS.config || {};
  const b64url = a => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const mtxHash = async s => 'sha256:' + btoa(String.fromCharCode(...await sha(s)));
  const hexHash = async s => [...await sha(s)].map(x => x.toString(16).padStart(2, '0')).join('');
  const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } };
  const save = v => v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY);
  const join = (() => { const m = /[#&?]j=([A-Za-z0-9_-]{16,64})/.exec(location.hash + location.search); return m ? m[1] : null; })();
  const title = h('h1', {}, 'NWTT Field Reporter');
  let poll = null;

  /* Larix Grove link: adds (or replaces, same name) one SRT caller connection. Stream ID = publish:<path>:<user>:<key> (MediaMTX). */
  const streamId = (s) => 'publish:' + s.stream_name + ':' + s.stream_name + ':' + s.key;
  const srtUrl = (d) => 'srt://' + d.srt_host + ':' + d.srt_port;
  function larixUrl(s, d) {
    const e = encodeURIComponent, p = [['url', srtUrl(d)], ['name', 'NWTT ' + s.label], ['srtmode', 'c'], ['srtstreamid', streamId(s)], ['srtpass', d.srt_passphrase],
      ['srtlatency', String(d.srt_latency_ms || 2000)], ['overwrite', 'on'], ['active', 'on']];
    return 'larix://set/v1?' + p.map(([k, v]) => 'conn[][' + k + ']=' + e(v)).join('&');
  }

  async function boot() {
    try {
      const r = await fetch('/config.json', { cache: 'no-store' }); const c = r.ok ? await r.json() : {};
      if (c.supabase && typeof c.supabase === 'object') NS.config.supabase = { url: c.supabase.url, anonKey: c.supabase.anonKey };
    } catch (e) { /* no config */ }
    await C.init();
    if (!C.configured) return put(title, h('p', {}, 'Field reporter sign-up is not available on this site.'));
    const s = saved();
    if (s && s.id) return status(s);
    if (!join) return put(title, h('p', {}, 'Open the join link your producer sent you. It looks like ', h('code', {}, location.origin + '/reporter#j=…'), '.'));
    form();
  }

  function form() {
    const name = h('input', { id: 'rpName', autocomplete: 'name', maxlength: 60, placeholder: 'e.g. Jane Doe (Sonoma)' });
    const contact = h('input', { id: 'rpContact', autocomplete: 'tel', maxlength: 120, placeholder: 'phone or email (optional)' });
    const msg = h('p', { class: 'hint', id: 'rpMsg', role: 'status' });
    const btn = h('button', { class: 'btn primary', type: 'submit', id: 'rpSend' }, 'Ask to join');
    el.replaceChildren(h('form', { class: 'dk-signin rp-card', onsubmit: async e => {
      e.preventDefault(); const label = name.value.trim();
      if (label.length < 2) { msg.textContent = 'Type your name (so your producer knows who you are).'; return; }
      btn.disabled = true; msg.textContent = 'Sending…';
      try {
        const key = rand(18), claim = rand(24);
        const r = await C.client.rpc('gs_reporter_request', { p_join: join, p_label: label, p_contact: contact.value.trim() || null, p_key_hash: await mtxHash(key), p_claim_hash: await hexHash(claim) });
        if (r.error) throw new Error(C.msg(r.error));
        const s = { id: r.data.id, claim, key, stream_name: r.data.stream_name, label: r.data.label, at: Date.now() };
        save(s); history.replaceState(null, '', location.pathname); status(s);
      } catch (x) { msg.textContent = x.message; btn.disabled = false; }
    } }, title,
      h('p', {}, 'Stream live video from your phone to the NWTT team. Type your name and send; a producer approves you, then this page sets up Larix Broadcaster for you.'),
      h('label', { for: 'rpName' }, 'Your name (shown to producers)'), name,
      h('label', { for: 'rpContact' }, 'How the producer can reach you'), contact, btn, msg,
      h('p', { class: 'hint' }, 'No account needed. Your stream key is made on this phone and stays here; keep this page in the same browser.')));
    name.focus();
  }

  async function status(s) {
    clearTimeout(poll);
    let r; try { r = await C.client.rpc('gs_reporter_status', { p_id: s.id, p_claim: s.claim }); } catch (e) { r = { error: e }; }
    if (r.error) { put(title, h('p', {}, 'Can\'t reach NWTT right now: ' + C.msg(r.error)), h('p', { class: 'hint' }, 'Trying again…')); poll = setTimeout(() => status(s), 10000); return; }
    const d = r.data || {};
    const again = h('button', { class: 'btn', id: 'rpRestart', onclick: () => { if (confirm('Start over with a new request? Your current stream key on this phone will be forgotten.')) { save(null); clearTimeout(poll); join ? form() : boot(); } } }, 'Start over');
    if (d.status === 'unknown') { save(null); return put(title, h('p', { id: 'rpState', 'data-state': 'unknown' }, 'Your request was declined or removed.'), h('p', { class: 'hint' }, 'Ask your producer for the join link to try again.'), join ? h('button', { class: 'btn primary', onclick: form }, 'Ask again') : null); }
    if (d.status === 'revoked') { return put(title, h('p', { id: 'rpState', 'data-state': 'revoked' }, h('b', {}, s.label), ': your streaming access was turned off by a producer.'), h('p', { class: 'hint' }, 'If this is a mistake, ask your producer to turn it back on. This page checks again by itself.'), again, (poll = setTimeout(() => status(s), 15000), null)); }
    if (d.status === 'pending') {
      put(title, h('p', { id: 'rpState', 'data-state': 'pending' }, 'Waiting for a producer to approve ', h('b', {}, s.label), '…'),
        h('p', { class: 'hint' }, 'Your stream name: ', h('code', {}, s.stream_name), '. Leave this page open, or come back later in this browser. It updates by itself.'),
        h('p', { class: 'hint' }, 'Meanwhile, install Larix Broadcaster: ', h('a', { href: 'https://apps.apple.com/app/id1042474385', target: '_blank', rel: 'noopener' }, 'iPhone'), ' · ',
          h('a', { href: 'https://play.google.com/store/apps/details?id=com.wmspanel.larix_broadcaster', target: '_blank', rel: 'noopener' }, 'Android'), '.'), again);
      poll = setTimeout(() => status(s), 8000); return;
    }
    // approved
    if (s.label !== d.label) { s.label = d.label; save(s); }
    if (!d.srt_host || !d.srt_passphrase) {
      put(title, h('p', { id: 'rpState', 'data-state': 'approved-waiting' }, 'You\'re approved, ', h('b', {}, d.label), '! The relay details aren\'t set up yet; ask your producer.'), again);
      poll = setTimeout(() => status(s), 15000); return;
    }
    const link = larixUrl(s, d), qrBox = h('div', { id: 'rpQr', class: 'rp-qr' });
    const row = (k, v, id) => h('div', { class: 'rp-row' }, h('span', { class: 'hint' }, k), h('code', { id }, v), h('button', { class: 'btn sm', type: 'button', onclick: () => navigator.clipboard.writeText(v).then(() => NS.ui.toast('Copied', 'ok')) }, 'Copy'));
    put(title,
      h('p', { id: 'rpState', 'data-state': 'approved' }, 'You\'re approved, ', h('b', {}, d.label), '. Set up Larix once, then press its record button to go live.'),
      h('a', { class: 'btn primary rp-big', id: 'rpLarix', href: link }, 'Set up Larix'),
      h('p', { class: 'hint' }, 'Opens Larix Broadcaster and adds the "NWTT ' + d.label + '" connection (Larix asks you to confirm). Install Larix first: ',
        h('a', { href: 'https://apps.apple.com/app/id1042474385', target: '_blank', rel: 'noopener' }, 'iPhone'), ' · ',
        h('a', { href: 'https://play.google.com/store/apps/details?id=com.wmspanel.larix_broadcaster', target: '_blank', rel: 'noopener' }, 'Android'), '.'),
      h('details', { id: 'rpManual' }, h('summary', {}, 'Other ways: QR code or typing it in'),
        h('p', { class: 'hint' }, 'Setting up a different phone? Scan this with its camera:'), qrBox,
        h('p', { class: 'hint' }, 'Or in Larix → Settings → Connections → New connection:'),
        row('URL', srtUrl(d), 'rpUrl'), row('Mode', 'Caller'), row('Stream ID', streamId(s), 'rpStreamId'), row('Passphrase', d.srt_passphrase, 'rpPass'), row('Latency', String(d.srt_latency_ms) + ' ms'),
        h('p', { class: 'hint' }, 'Keep these private: anyone with them can stream as you. Lost your phone? Tell your producer; they can turn this key off at once.')),
      again);
    NS.qr(link, 240).then(img => qrBox.replaceChildren(img)).catch(e => qrBox.replaceChildren(h('p', { class: 'hint' }, e.message)));
    poll = setTimeout(() => status(s), 60000);   // notice a revoke
  }
  NS.Reporter = { larixUrl, streamId };
  boot();
})();
