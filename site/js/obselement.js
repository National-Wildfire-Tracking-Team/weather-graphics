/* NWTT OBS elements: text boxes, lower thirds, clocks and images placed with the OBS scene designer.
   One renderer for both places they appear, so the designer preview is exactly what OBS shows:
     - the designer frame (obsscenes.js), scaled to the frame on screen;
     - /broadcast/element.html#e=<spec>, the page OBS loads as a Browser Source (transparent, sized to the box).
   A spec holds the element's settings plus its box size (w, h) in 1920×1080 frame units; render() scales every
   size by `scale` (screen px per frame unit). Text is always set with textContent (never HTML). No network access
   except an image's own https URL, and the NWS alerts API for the live warning bar / new-warning banner (obswarn.js). */
(function (root) {
  const FONTS = [['Oswald', 'Oswald'], ['Barlow Condensed', 'Barlow Condensed'], ['Barlow', 'Barlow'], ['Merriweather', 'Merriweather (serif)'], ['Roboto Mono', 'Roboto Mono']];
  const hexA = (hex, a) => { const v = parseInt(String(hex || '#000000').slice(1), 16); return 'rgba(' + (v >> 16 & 255) + ',' + (v >> 8 & 255) + ',' + (v & 255) + ',' + (a == null ? 1 : a) + ')'; };
  const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; };
  // Default settings per kind (also used by the designer when a source is added).
  const DEFAULTS = {
    text: { text: 'BREAKING NEWS', font: 'Oswald', size: 72, color: '#FFFFFF', bold: true, italic: false, upper: true, align: 'left', valign: 'middle', bg: '', bgAlpha: 0.85, pad: 16, shadow: true },
    lower: { title: 'Reporter name', sub: 'Location · NWTT', accent: '#F2453D' },
    clock: { tz: '', h24: false, secs: false, zone: true, font: 'Roboto Mono', size: 44, color: '#FFFFFF', bold: true, italic: false, upper: true, align: 'center', valign: 'middle', bg: '#0C1119', bgAlpha: 0.85, pad: 10, shadow: false },
    image: { url: 'https://', fit: 'contain' },
    // Newsroom ticker: 'crawl' scrolls the headlines right to left without a break; 'flip' shows one at a time.
    ticker: { items: ['Add your headlines here', 'One headline per line'], mode: 'crawl', speed: 140, hold: 6, tag: 'LATEST', tagColor: '#F2453D',
      font: 'Oswald', size: 40, color: '#FFFFFF', bold: true, upper: true, bg: '#0C1119', bgAlpha: 0.92 },
    // Live NWS warnings (obswarn.js): scope = which warnings (NWTTWarn.SCOPES), states = "IL,OH" or '' for the whole US.
    warnbar: { scope: 'severe', states: '', speed: 160, idle: 'message' },
    warnalert: { scope: 'severe', states: '', hold: 20 }
  };
  function clockText(s, now) {
    const o = { hour: 'numeric', minute: '2-digit', hour12: !s.h24 };
    if (s.secs) o.second = '2-digit';
    if (s.zone) o.timeZoneName = 'short';
    if (s.tz) o.timeZone = s.tz;
    try { return new Intl.DateTimeFormat('en-US', o).format(now || new Date()); }
    catch (e) { delete o.timeZone; return new Intl.DateTimeFormat('en-US', o).format(now || new Date()); }   // unknown zone: this computer's time
  }
  function textBox(s, scale, txt, nowrap) {
    const jc = { left: 'flex-start', center: 'center', right: 'flex-end' }[s.align] || 'flex-start', ai = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[s.valign] || 'center';
    const box = el('div', 'position:absolute;inset:0;display:flex;box-sizing:border-box;overflow:hidden;justify-content:' + jc + ';align-items:' + ai + ';padding:' + (s.pad || 0) * scale + 'px;' +
      (s.bg ? 'background:' + hexA(s.bg, s.bgAlpha) + ';' : ''));
    const t = el('div', 'white-space:' + (nowrap ? 'nowrap' : 'pre-wrap') + ';overflow-wrap:anywhere;line-height:1.12;text-align:' + (s.align || 'left') + ';color:' + (s.color || '#FFFFFF') + ';font-family:"' + (s.font || 'Oswald') + '",sans-serif;font-size:' + (s.size || 48) * scale + 'px;' +
      'font-weight:' + (s.bold ? 700 : 500) + ';font-style:' + (s.italic ? 'italic' : 'normal') + ';' + (s.upper ? 'text-transform:uppercase;letter-spacing:.02em;' : '') +
      (s.shadow ? 'text-shadow:0 ' + 2 * scale + 'px ' + 6 * scale + 'px rgba(0,0,0,.75);' : ''), txt);
    box.append(t); return { box, t };
  }
  /* Ticker: a tag slab ("LATEST") then a lane. Crawl = copies of the headline line side by side, slid left by one copy's
     width and repeated (seamless); speed is frame px per second. Flip = one headline at a time, each held `hold` seconds,
     the next sliding up into place. opts.still draws the first frame only (thumbnails). */
  function ticker(container, s, scale, opts) {
    const H = s.h * scale, items = (Array.isArray(s.items) ? s.items : []).map(x => String(x).trim()).filter(Boolean);
    const font = 'font-family:"' + (s.font || 'Oswald') + '",sans-serif;font-size:' + (s.size || 40) * scale + 'px;line-height:1.1;font-weight:' + (s.bold ? 700 : 500) + ';' + (s.upper ? 'text-transform:uppercase;letter-spacing:.02em;' : '');
    const wrap = el('div', 'position:absolute;inset:0;display:flex;overflow:hidden;' + (s.bg ? 'background:' + hexA(s.bg, s.bgAlpha) + ';' : ''));
    if (s.tag) wrap.append(el('div', 'flex:none;display:flex;align-items:center;padding:0 ' + H * 0.3 + 'px;background:' + (s.tagColor || '#F2453D') + ';color:#fff;white-space:nowrap;' + font, s.tag));
    const lane = el('div', 'position:relative;flex:1;min-width:0;overflow:hidden;color:' + (s.color || '#FFFFFF') + ';' + font);
    wrap.append(lane); container.append(wrap);
    let timer = null, ro = null, anim = null, later = [];
    const stop = () => { clearInterval(timer); later.forEach(clearTimeout); if (ro) ro.disconnect(); if (anim) anim.cancel(); };
    if (!items.length) return stop;
    if (s.mode === 'flip') {
      const line = t => el('div', 'position:absolute;inset:0;display:flex;align-items:center;padding:0 ' + H * 0.3 + 'px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:transform .45s ease,opacity .45s ease', t);
      let i = 0, cur = line(items[0]); lane.append(cur);
      if (!opts.still && items.length > 1) timer = setInterval(() => {
        i = (i + 1) % items.length; const nx = line(items[i]), old = cur; cur = nx;
        nx.style.transform = 'translateY(100%)'; nx.style.opacity = '0'; lane.append(nx);
        requestAnimationFrame(() => requestAnimationFrame(() => { nx.style.transform = 'none'; nx.style.opacity = '1'; old.style.transform = 'translateY(-100%)'; old.style.opacity = '0'; }));
        later.push(setTimeout(() => old.remove(), 600));
      }, Math.min(30, Math.max(2, s.hold || 6)) * 1000);
      return stop;
    }
    const track = el('div', 'position:absolute;top:0;bottom:0;left:0;display:flex;align-items:center;white-space:nowrap;will-change:transform');
    const copy = () => { const c = el('div', 'display:flex;align-items:center;flex:none'); items.forEach(t => c.append(el('span', 'padding:0 ' + H * 0.35 + 'px', t), el('span', 'color:' + (s.tagColor || '#F2453D'), '•'))); return c; };
    const first = copy(); track.append(first, copy()); lane.append(track);
    if (opts.still) return stop;
    const go = () => {
      const w = first.getBoundingClientRect().width, L = lane.getBoundingClientRect().width; if (!w) return;
      while (track.children.length < 12 && (track.children.length - 1) * w < L) track.append(copy());   // always enough copies to fill the lane
      if (anim) anim.cancel();
      anim = track.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(' + -w + 'px)' }], { duration: w / (Math.max(20, s.speed || 140) * scale) * 1000, iterations: Infinity });
    };
    ro = new ResizeObserver(go); ro.observe(first);   // starts once laid out, restarts if the fonts change its width
    return stop;
  }
  /* Draw spec into container (position:relative or absolute, sized w*scale × h*scale). Returns a stop() function. */
  function render(container, spec, scale, opts) {
    const s = Object.assign({}, DEFAULTS[spec.kind] || {}, spec); let timer = null;
    opts = opts || {};
    container.replaceChildren();
    if (s.kind === 'ticker') return ticker(container, s, scale, opts);
    if (s.kind === 'warnbar' || s.kind === 'warnalert') {
      if (!root.NWTTWarn) { container.append(el('div', 'position:absolute;inset:0;color:#F2453D;font:600 14px system-ui', 'Warning elements need obswarn.js')); return () => {}; }
      return root.NWTTWarn[s.kind === 'warnbar' ? 'renderBar' : 'renderAlert'](container, s, scale, opts);
    }
    if (s.kind === 'text') container.append(textBox(s, scale, s.text || '').box);
    else if (s.kind === 'clock') {
      const { box, t } = textBox(s, scale, clockText(s), true); container.append(box);
      if (!opts.still) timer = setInterval(() => { t.textContent = clockText(s); }, 1000);
    } else if (s.kind === 'lower') {
      // NWTT lower third: dark slab with a red accent bar; name over a smaller kicker line. Sizes follow the box height.
      const H = s.h * scale, wrap = el('div', 'position:absolute;inset:0;display:flex;overflow:hidden;background:' + hexA('#0C1119', 0.9) + ';');
      const bar = el('div', 'flex:none;width:' + Math.max(4, H * 0.08) + 'px;background:' + (s.accent || '#F2453D'));
      const txt = el('div', 'flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;padding:0 ' + H * 0.22 + 'px;gap:' + H * 0.03 + 'px');
      txt.append(el('div', 'font:700 ' + H * 0.4 + 'px/1.05 Oswald,sans-serif;color:#fff;text-transform:uppercase;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', s.title || ''));
      if (s.sub) txt.append(el('div', 'font:600 ' + H * 0.22 + 'px/1.1 "Barlow Condensed",sans-serif;color:' + (s.accent || '#F2453D') + ';text-transform:uppercase;letter-spacing:.06em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', s.sub));
      wrap.append(bar, txt); container.append(wrap);
    } else if (s.kind === 'image') {
      if (/^https:\/\/[^\s"<>]+$/i.test(s.url || '')) { const img = el('img', 'position:absolute;inset:0;width:100%;height:100%;object-fit:' + (s.fit === 'cover' ? 'cover' : 'contain')); img.referrerPolicy = 'no-referrer'; img.alt = ''; img.src = s.url; container.append(img); }
    }
    return () => clearInterval(timer);
  }
  // Only the fields an element needs (the server already validated them; this keeps URLs short).
  const KEYS = { text: ['text', 'font', 'size', 'color', 'bold', 'italic', 'upper', 'align', 'valign', 'bg', 'bgAlpha', 'pad', 'shadow'], lower: ['title', 'sub', 'accent'],
    clock: ['tz', 'h24', 'secs', 'zone', 'font', 'size', 'color', 'bold', 'italic', 'upper', 'align', 'valign', 'bg', 'bgAlpha', 'pad', 'shadow'], image: ['url', 'fit'],
    ticker: ['items', 'mode', 'speed', 'hold', 'tag', 'tagColor', 'font', 'size', 'color', 'bold', 'upper', 'bg', 'bgAlpha'],
    warnbar: ['scope', 'states', 'speed', 'idle'], warnalert: ['scope', 'states', 'hold'] };
  function spec(so) { const o = { v: 1, kind: so.kind, w: so.w, h: so.h }; (KEYS[so.kind] || []).forEach(k => { if (so[k] !== undefined) o[k] = so[k]; }); return o; }
  const b64u = str => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = str => decodeURIComponent(escape(atob(str.replace(/-/g, '+').replace(/_/g, '/'))));
  const url = (origin, so) => origin + '/broadcast/element.html#e=' + b64u(JSON.stringify(spec(so)));
  const parse = hash => { const m = /[#&]e=([A-Za-z0-9_-]+)/.exec(hash || ''); return m ? JSON.parse(unb64u(m[1])) : null; };
  const api = { FONTS, DEFAULTS, KINDS: Object.keys(DEFAULTS), render, spec, url, parse, clockText };
  root.NWTTElement = api;
  if (root.NS) root.NS.ObsElement = api;
})(window);
