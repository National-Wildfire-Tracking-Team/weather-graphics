/* NWTT live NWS warning elements for OBS (placed with the OBS scene designer, drawn by obselement.js):
     - 'warnbar'   = warning bar: two rows along the bottom. Left: expiry countdown over the warning type (in its official NWS
                     colour). Right: the counties over a crawl of the warning's own text and details (hazard, impact, tornado,
                     max wind / hail, storm motion, expiry). Goes through every active warning in turn, one crawl pass each.
     - 'warnalert' = new-warning banner: transparent until the NWS issues a new warning that matches, then slides in with the
                     type, locations, threats and source, holds `hold` seconds and slides away (queued, most dangerous first).
   Data: api.weather.gov active alerts (CORS), polled every 30 s and shared by every element on the page. Nothing is made up:
   while loading, on errors and with no warnings the elements say so. Self-contained (no NS), so the OBS element page
   (/broadcast/element.html) loads it next to obselement.js. Text is always set with textContent. */
(function (root) {
  const POLL = 30000, NAVY = '#0C1119';
  /* Official NWS hazard-map colours (copy of NS.NWS.NWS_COLORS in providers.js; tests/obswarn.test.mjs keeps them equal). */
  const NWS_COLORS = {
    'Tornado Warning': '#FF0000', 'Tornado Watch': '#FFFF00', 'Extreme Wind Warning': '#FF8C00', 'Severe Thunderstorm Warning': '#FFA500', 'Severe Thunderstorm Watch': '#DB7093', 'Special Weather Statement': '#FFE4B5',
    'Flash Flood Warning': '#8B0000', 'Flash Flood Emergency': '#8B0000', 'Flash Flood Watch': '#2E8B57', 'Flood Warning': '#00FF00', 'Flood Watch': '#2E8B57', 'Flood Advisory': '#00FF7F', 'Flood Statement': '#00FF00', 'Hydrologic Outlook': '#90EE90',
    'Coastal Flood Warning': '#228B22', 'Coastal Flood Watch': '#66CDAA', 'Coastal Flood Advisory': '#7CFC00', 'Coastal Flood Statement': '#6B8E23', 'Lakeshore Flood Warning': '#228B22', 'Lakeshore Flood Advisory': '#7CFC00',
    'Winter Storm Warning': '#FF69B4', 'Winter Storm Watch': '#4682B4', 'Winter Weather Advisory': '#7B68EE', 'Blizzard Warning': '#FF4500', 'Ice Storm Warning': '#8B008B', 'Snow Squall Warning': '#C71585',
    'Lake Effect Snow Warning': '#008B8B', 'Lake Effect Snow Watch': '#87CEFA', 'Lake Effect Snow Advisory': '#48D1CC', 'Freezing Fog Advisory': '#008080', 'Freezing Spray Advisory': '#00BFFF', 'Heavy Freezing Spray Warning': '#00BFFF',
    'Extreme Cold Warning': '#0000FF', 'Extreme Cold Watch': '#5F9EA0', 'Cold Weather Advisory': '#AFEEEE', 'Wind Chill Warning': '#B0C4DE', 'Wind Chill Watch': '#5F9EA0', 'Wind Chill Advisory': '#AFEEEE',
    'Freeze Warning': '#483D8B', 'Freeze Watch': '#00FFFF', 'Frost Advisory': '#6495ED', 'Hard Freeze Warning': '#9400D3', 'Hard Freeze Watch': '#4169E1',
    'Extreme Heat Warning': '#C71585', 'Extreme Heat Watch': '#800000', 'Excessive Heat Warning': '#C71585', 'Excessive Heat Watch': '#800000', 'Heat Advisory': '#FF7F50',
    'High Wind Warning': '#DAA520', 'High Wind Watch': '#B8860B', 'Wind Advisory': '#D2B48C', 'Lake Wind Advisory': '#D2B48C', 'Brisk Wind Advisory': '#D8BFD8',
    'Red Flag Warning': '#FF1493', 'Fire Weather Watch': '#FFDEAD', 'Fire Warning': '#A0522D', 'Dense Fog Advisory': '#708090', 'Dense Smoke Advisory': '#F0E68C', 'Air Quality Alert': '#808080', 'Air Stagnation Advisory': '#808080',
    'Dust Storm Warning': '#FFE4C4', 'Blowing Dust Advisory': '#BDB76B', 'Blowing Dust Warning': '#FFE4C4', 'Ashfall Advisory': '#696969', 'Avalanche Warning': '#1E90FF', 'Avalanche Watch': '#F4A460',
    'Hurricane Warning': '#DC143C', 'Hurricane Watch': '#FF00FF', 'Tropical Storm Warning': '#B22222', 'Tropical Storm Watch': '#F08080', 'Storm Surge Warning': '#B524F7', 'Storm Surge Watch': '#DB7FF7',
    'Hurricane Force Wind Warning': '#CD5C5C', 'Storm Warning': '#9400D3', 'Gale Warning': '#DDA0DD', 'Small Craft Advisory': '#D8BFD8', 'Special Marine Warning': '#FFA500', 'Hazardous Seas Warning': '#D8BFD8',
    'High Surf Warning': '#228B22', 'High Surf Advisory': '#BA55D3', 'Rip Current Statement': '#40E0D0', 'Beach Hazards Statement': '#40E0D0', 'Tsunami Warning': '#FD6347', 'Tsunami Advisory': '#D2691E', 'Tsunami Watch': '#FF00FF',
    'Low Water Advisory': '#A52A2A', 'Civil Emergency Message': '#FFB6C1', 'Evacuation Immediate': '#7FFF00', 'Shelter In Place Warning': '#FA8072', 'Hazardous Weather Outlook': '#EEE8AA'
  };
  // Which warnings each element follows. `events` = sent to the NWS API (smaller download); null = every warning (land only).
  const SCOPES = {
    severe: { label: 'Tornado, severe thunderstorm & flash flood', events: ['Tornado Warning', 'Severe Thunderstorm Warning', 'Flash Flood Warning', 'Extreme Wind Warning'] },
    tornado: { label: 'Tornado only', events: ['Tornado Warning'] },
    flood: { label: 'Flash flood & flood', events: ['Flash Flood Warning', 'Flood Warning'] },
    winter: { label: 'Winter (blizzard, ice, winter storm, snow squall)', events: ['Blizzard Warning', 'Ice Storm Warning', 'Winter Storm Warning', 'Snow Squall Warning'] },
    fire: { label: 'Fire (red flag, fire warning, evacuation)', events: ['Fire Warning', 'Red Flag Warning', 'Evacuation Immediate'] },
    warnings: { label: 'Every land warning', events: null }
  };
  // Most dangerous first (used for the bar's order and the banner's queue).
  const PRI = ['Tornado Warning', 'Extreme Wind Warning', 'Flash Flood Warning', 'Severe Thunderstorm Warning', 'Snow Squall Warning', 'Evacuation Immediate', 'Fire Warning', 'Blizzard Warning',
    'Ice Storm Warning', 'Hurricane Warning', 'Storm Surge Warning', 'Tropical Storm Warning', 'Red Flag Warning', 'Winter Storm Warning', 'Dust Storm Warning', 'High Wind Warning', 'Flood Warning'];
  const MARINE = /^(AM|AN|GM|LC|LE|LH|LM|LO|LS|PH|PK|PM|PS|PZ|SL)Z/;   // marine zone UGCs (Gale Warnings etc. are left out of "every land warning")
  const DIRS = ['NORTH', 'NORTHEAST', 'EAST', 'SOUTHEAST', 'SOUTH', 'SOUTHWEST', 'WEST', 'NORTHWEST'];

  const clean = s => String(s || '').replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const noDot = s => clean(s).replace(/\.+$/, '');
  const statesOf = s => String(s || '').toUpperCase().split(/[\s,;]+/).filter(x => /^[A-Z]{2}$/.test(x)).slice(0, 60);
  const rgb = hex => { const v = parseInt(String(hex || '#000000').slice(1), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
  const mix = (hex, to, t) => { const a = rgb(hex), b = rgb(to); return '#' + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const lum = hex => { const c = rgb(hex).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const colorOf = ev => NWS_COLORS[ev] || (/Warning$|Emergency$/.test(ev) ? '#F2453D' : '#9AA7B8');
  const textOn = hex => lum(hex) > 0.6 ? NAVY : '#FFFFFF';
  const onNavy = hex => lum(hex) < 0.12 ? mix(hex, '#FFFFFF', 0.5) : hex;   // accents that must read on the navy lanes

  /* One NWS alert (GeoJSON feature or its properties) → a warning object, or null. */
  function parse(f, now) {
    const p = f && (f.properties || f); if (!p || !p.event) return null;
    const P = p.parameters || {}, one = k => (P[k] || [])[0] || '', d = String(p.description || '').replace(/\r/g, '').replace(/^[A-Z0-9]{4,6}\s*\n/, '');
    const line = k => { const m = new RegExp('(?:^|\\n)\\s*' + k + '\\.\\.\\.([\\s\\S]*?)(?=\\n\\s*\\n|\\n\\s*\\*|$)').exec(d); return m ? noDot(m[1]) : ''; };
    const bullet = k => { const m = new RegExp('\\*\\s*' + k + '\\.\\.\\.([\\s\\S]*?)(?=\\n\\s*\\*|\\n\\s*\\n|$)').exec(d); return m ? noDot(m[1]) : ''; };
    const at = (/(?:^|\n)\*?\s*(At \d{1,4} [AP]M [A-Z]{2,4},[\s\S]*?)(?=\n\s*\n|$)/.exec(d) || [])[1];
    const loc = (/Locations impacted include\.\.\.\s*([\s\S]*?)(?=\n\s*\n|$)/i.exec(d) || [])[1];
    const vt = /\/[OTEX]\.([A-Z]{3})\.([A-Z]{4})\.([A-Z]{2})\.([A-Z])\.(\d{4})\./.exec(one('VTEC'));
    const tdmg = one('tornadoDamageThreat'), fdmg = one('flashFloodDamageThreat'), sdmg = one('thunderstormDamageThreat');
    let label = p.event;
    if (p.event === 'Tornado Warning' && /CATASTROPHIC/i.test(tdmg)) label = 'Tornado Emergency';
    else if (p.event === 'Flash Flood Warning' && /CATASTROPHIC/i.test(fdmg)) label = 'Flash Flood Emergency';
    else if (p.event === 'Tornado Warning' && /CONSIDERABLE/i.test(tdmg)) label = 'PDS Tornado Warning';
    const sent = Date.parse(p.sent) || 0, ends = Date.parse(p.ends || p.expires) || 0;
    const um = /until (?:(\w+ \d+) at )?(\d{1,2}:\d\d)([AP]M) ([A-Z]{2,4})/.exec(p.headline || '');
    const endsText = um ? ((um[1] && ends - sent > 12 * 3600000 ? um[1] + ' ' : '') + um[2] + ' ' + um[3] + ' ' + um[4]) : '';
    const mv = /(\d{1,3})DEG\.\.\.(\d{1,3})KT/.exec(one('eventMotionDescription'));
    let motion = '';
    if (mv) { const kt = +mv[2]; motion = kt < 3 ? 'Nearly stationary' : DIRS[Math.round(((+mv[1] + 180) % 360) / 45) % 8] + ' at ' + Math.round(kt * 1.15078) + ' mph'; }
    const hail = parseFloat(one('maxHailSize')), wind = one('maxWindGust');
    const ugc = ((p.geocode || {}).UGC || []);
    const color = colorOf(/Emergency$/.test(label) ? label : p.event);
    return {
      id: p.id || f.id || '', event: p.event, label, color, messageType: p.messageType || '', status: p.status || '',
      action: vt ? vt[1] : '', vkey: vt ? [vt[2], vt[3], vt[4], vt[5]].join('.') : '', refs: (p.references || []).map(r => r.identifier).filter(Boolean),
      sent, ends, endsText, areas: String(p.areaDesc || '').split(/;\s*/).map(x => x.trim()).filter(Boolean), marine: ugc.length > 0 && ugc.every(u => MARINE.test(u)),
      hazard: line('HAZARD'), source: line('SOURCE'), impact: line('IMPACTS?'), at: at ? noDot(at) : '', locations: loc ? noDot(loc) : '',
      what: bullet('WHAT'), when: bullet('WHEN'), impacts: bullet('IMPACTS'), headline: noDot(one('NWSheadline')),
      tornado: one('tornadoDetection'), damage: tdmg || fdmg || sdmg, wind: wind && !/^0+\s/.test(wind) ? wind : '', hail: hail > 0 ? hail.toFixed(2) + ' in' : '', motion,
      flood: one('flashFloodDetection'),
      // A new warning (for the banner): VTEC NEW, or an Alert-type message with no VTEC (e.g. Evacuation Immediate).
      isNew: vt ? vt[1] === 'NEW' : p.messageType === 'Alert'
    };
  }
  const rank = w => { const i = PRI.indexOf(w.event); return (/Emergency$/.test(w.label) ? -2 : /^PDS/.test(w.label) ? -1 : 0) + (i < 0 ? PRI.length : i); };
  /* Active warnings for spec s: one per warning (newest message wins; cancelled / expired / upgraded dropped), most dangerous first. */
  function select(features, s, now) {
    now = now || Date.now();
    const sc = SCOPES[s.scope] || SCOPES.severe, st = statesOf(s.states);
    const all = (features || []).map(f => parse(f, now)).filter(w => w && (!w.status || w.status === 'Actual') && /^(Alert|Update)$/.test(w.messageType || 'Alert'));
    const groups = new Map();
    all.forEach(w => { const k = w.vkey || w.id, o = groups.get(k); if (!o || w.sent > o.sent) groups.set(k, w); });
    const refd = new Set(); all.forEach(w => w.refs.forEach(r => refd.add(r)));
    return [...groups.values()].filter(w => !['CAN', 'EXP', 'UPG'].includes(w.action) && !(w.vkey === '' && refd.has(w.id)) && w.ends > now && !w.marine &&
      (sc.events ? sc.events.includes(w.event) : /Warning$|Emergency$|^Evacuation Immediate$/.test(w.event)) &&
      (!st.length || w.areas.some(a => st.includes((/,\s*([A-Z]{2})$/.exec(a) || [])[1])) || !w.areas.some(a => /,\s*[A-Z]{2}$/.test(a))))
      .sort((a, b) => rank(a) - rank(b) || b.sent - a.sent);
  }
  /* Crawl pieces for the bar, in reading order. */
  function crawlItems(w) {
    const out = [];
    if (w.at) out.push(w.at);
    if (w.hazard) out.push('Hazard: ' + w.hazard);
    if (w.impact) out.push(w.impact);
    if (!w.at && !w.hazard) { if (w.what) out.push(w.what); else if (w.headline) out.push(w.headline); if (w.impacts) out.push(w.impacts); }
    if (w.tornado) out.push('Tornado: ' + w.tornado);
    if (w.flood) out.push('Flash flooding: ' + w.flood);
    if (w.damage) out.push('Damage threat: ' + w.damage);
    if (w.wind) out.push('Max wind: ' + w.wind);
    if (w.hail) out.push('Max hail: ' + w.hail);
    if (w.motion) out.push('Storm motion: ' + w.motion);
    if (w.locations) out.push('Including ' + w.locations);
    if (w.endsText) out.push('Until ' + w.endsText);
    return out.map(x => x.length > 320 ? x.slice(0, x.lastIndexOf(' ', 318)) + ' …' : x);
  }
  function countdown(ends, now) {
    const m = Math.ceil((ends - (now || Date.now())) / 60000);
    if (m <= 0) return 'Expiring';
    if (m < 60) return 'Expires in ' + m + ' min';
    const hr = Math.floor(m / 60); return hr >= 48 ? 'Expires in ' + Math.round(m / 1440) + ' days' : 'Expires in ' + hr + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  function feedUrl(s) {
    const sc = SCOPES[s.scope] || SCOPES.severe, st = statesOf(s.states);
    return 'https://api.weather.gov/alerts/active?status=actual&message_type=alert,update' + (sc.events ? '&event=' + encodeURIComponent(sc.events.join(',')) : '') + (st.length ? '&area=' + st.join(',') : '');
  }
  /* Shared poll per URL: subscribe(cb) → cb({data, at, err}) on every poll; returns unsubscribe. Data older than 10 min
     with failing polls is dropped (the elements then say the feed is unavailable rather than show stale warnings). */
  const feeds = new Map();
  function subscribe(s, cb) {
    const u = feedUrl(s); let f = feeds.get(u);
    if (!f) {
      f = { subs: new Set(), data: null, at: 0, err: null, timer: null }; feeds.set(u, f);
      const tick = async () => {
        try {
          const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 20000);
          const r = await fetch(u, { headers: { Accept: 'application/geo+json' }, cache: 'no-store', signal: ctl.signal }); clearTimeout(to);
          if (!r.ok) throw new Error('NWS alerts HTTP ' + r.status);
          const j = await r.json(); f.data = j.features || []; f.at = Date.now(); f.err = null;
        } catch (e) { f.err = String(e && e.message || e); if (f.at && Date.now() - f.at > 600000) f.data = null; }
        f.subs.forEach(fn => { try { fn(f); } catch (e) { console.error(e); } });
      };
      tick(); f.timer = setInterval(tick, POLL);
    }
    f.subs.add(cb); if (f.data || f.err) setTimeout(() => f.subs.has(cb) && cb(f), 0);
    return () => { f.subs.delete(cb); if (!f.subs.size) { clearInterval(f.timer); feeds.delete(u); } };
  }

  const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; };
  const COND = 'font-family:"Barlow Condensed",sans-serif;font-weight:700;line-height:1.15;text-transform:uppercase;letter-spacing:.02em;white-space:nowrap;';
  const OSW = 'font-family:Oswald,sans-serif;font-weight:700;line-height:1.15;text-transform:uppercase;letter-spacing:.02em;white-space:nowrap;';
  /* Shrink a single-line box's font until it fits (down to 55%). */
  function fit(box, px) { let s = px; box.style.fontSize = s + 'px'; while (box.scrollWidth > box.clientWidth + 1 && s > px * 0.55) { s *= 0.93; box.style.fontSize = s + 'px'; } }
  /* Fill a one-line row with as many places as fit, then "+N more". */
  function fillList(box, items, sep) {
    box.textContent = items.join(sep); if (box.scrollWidth <= box.clientWidth + 1 || items.length < 2) return;
    for (let n = items.length - 1; n >= 1; n--) { box.textContent = items.slice(0, n).join(sep) + sep + '+' + (items.length - n) + ' more'; if (box.scrollWidth <= box.clientWidth + 1) return; }
  }
  const scopeLine = s => { const st = statesOf(s.states); return (SCOPES[s.scope] || SCOPES.severe).label + (st.length ? ' · ' + st.join(', ') : ' · United States'); };

  /* ---------- warning bar ---------- */
  function renderBar(container, s, scale, opts) {
    opts = opts || {};
    const W = s.w * scale, H = s.h * scale, topH = Math.round(H * 0.38), botH = H - topH, leftW = Math.max(H * 2, W * 0.28), pad = H * 0.1;
    const wrap = el('div', 'position:absolute;inset:0;display:flex;overflow:hidden;background:' + NAVY + ';transition:opacity .3s');
    const left = el('div', 'flex:none;display:flex;flex-direction:column;width:' + leftW + 'px');
    const cdRow = el('div', 'flex:none;height:' + topH + 'px;display:flex;align-items:center;justify-content:space-between;gap:' + pad + 'px;padding:0 ' + pad + 'px;box-sizing:border-box;background:#FFFFFF;color:' + NAVY + ';' + OSW + 'font-size:' + topH * 0.6 + 'px');
    const cd = el('span', 'overflow:hidden;text-overflow:ellipsis'), count = el('span', 'flex:none;opacity:.65;font-size:.8em');
    cdRow.append(cd, count);
    const evRow = el('div', 'flex:1;display:flex;align-items:center;padding:0 ' + pad + 'px;box-sizing:border-box;' + OSW);
    const ev = el('div', 'flex:1;min-width:0;overflow:hidden'); evRow.append(ev); left.append(cdRow, evRow);
    const right = el('div', 'flex:1;min-width:0;display:flex;flex-direction:column');
    const arRow = el('div', 'flex:none;height:' + topH + 'px;display:flex;align-items:center;gap:' + pad * 0.6 + 'px;padding:0 ' + pad + 'px;box-sizing:border-box;color:#FFFFFF;' + COND + 'font-size:' + topH * 0.62 + 'px');
    const arLbl = el('span', 'flex:none;opacity:.8'), ar = el('span', 'flex:1;min-width:0;overflow:hidden');
    arRow.append(arLbl, ar);
    const lane = el('div', 'position:relative;flex:1;overflow:hidden;color:#FFFFFF;' + COND + 'font-size:' + botH * 0.56 + 'px');
    right.append(arRow, lane); wrap.append(left, right); container.append(wrap);

    let list = [], cur = null, anim = null, feed = null, stopped = false, idle = false;
    const tick = setInterval(() => { if (cur) cd.textContent = countdown(cur.ends); }, 1000);
    function setTrack(parts, color) {
      lane.replaceChildren(); if (anim) { anim.onfinish = null; anim.cancel(); anim = null; }
      const track = el('div', 'position:absolute;top:0;bottom:0;left:0;display:flex;align-items:center;white-space:nowrap;will-change:transform');
      parts.forEach((t, i) => { if (i) track.append(el('span', 'padding:0 ' + botH * 0.22 + 'px;color:' + color, '|')); track.append(el('span', '', t)); });
      lane.append(track); return track;
    }
    function crawl(track, done) {
      const L = lane.clientWidth, tw = track.scrollWidth;
      if (opts.still || !L) { track.style.transform = 'translateX(' + pad + 'px)'; return; }
      anim = track.animate([{ transform: 'translateX(' + L + 'px)' }, { transform: 'translateX(' + -tw + 'px)' }], { duration: (L + tw) / (Math.max(20, s.speed || 160) * scale) * 1000, easing: 'linear' });
      anim.onfinish = done;
    }
    function showIdle(msg) {
      cur = null; idle = true;
      wrap.style.opacity = s.idle === 'hide' && !opts.designer && !opts.still ? '0' : '1';
      cd.textContent = feed && feed.at ? 'Updated ' + new Date(feed.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'NWS warnings'; count.textContent = '';
      evRow.style.background = '#2A3445'; evRow.style.color = '#FFFFFF'; ev.textContent = 'NWS warnings'; fit(ev, botH * 0.62);
      arRow.style.background = '#1A2230'; arLbl.textContent = ''; ar.textContent = scopeLine(s);
      setTrack([msg], '#6B7A90').style.transform = 'translateX(' + pad + 'px)';
    }
    function show(w) {
      cur = w; idle = false; wrap.style.opacity = '1';
      const n = list.indexOf(w); count.textContent = list.length > 1 ? (n + 1) + '/' + list.length : '';
      cd.textContent = countdown(w.ends);
      evRow.style.background = w.color; evRow.style.color = textOn(w.color); evRow.style.textShadow = textOn(w.color) === '#FFFFFF' ? '0 1px 3px rgba(0,0,0,.45)' : 'none';
      ev.textContent = w.label; fit(ev, botH * 0.62);
      arRow.style.background = mix(w.color, NAVY, 0.55); arLbl.textContent = 'Counties / zones:'; fillList(ar, w.areas, '  |  ');
      crawl(setTrack(crawlItems(w), onNavy(w.color)), next);
    }
    function next() {
      if (stopped) return;
      if (!list.length) return showIdle(feed && feed.err && !feed.data ? 'NWS alerts unavailable · retrying' : 'No active warnings right now');
      const i = cur ? list.findIndex(x => (x.vkey || x.id) === (cur.vkey || cur.id)) : -1;
      show(list[(i + 1) % list.length]);
    }
    showIdle('Loading NWS warnings…');
    const unsub = subscribe(s, f => {
      feed = f; list = f.data ? select(f.data, s) : [];
      if (!f.data) return showIdle(f.err ? 'NWS alerts unavailable · retrying' : 'Loading NWS warnings…');
      if (idle) next();   // a warning showing finishes its pass first; the next pass uses the new list
      else if (cur) { const fresh = list.find(x => (x.vkey || x.id) === (cur.vkey || cur.id)); if (fresh) { cur = fresh; count.textContent = list.length > 1 ? (list.indexOf(fresh) + 1) + '/' + list.length : ''; } }
    });
    return () => { stopped = true; unsub(); clearInterval(tick); if (anim) { anim.onfinish = null; anim.cancel(); } };
  }

  /* ---------- new-warning banner ---------- */
  const SEEN = 'nwtt.warnalert.seen';
  const seenLoad = () => { try { const o = JSON.parse(localStorage.getItem(SEEN) || '{}'), cut = Date.now() - 12 * 3600000; Object.keys(o).forEach(k => { if (o[k] < cut) delete o[k]; }); return o; } catch (e) { return {}; } };
  const seenSave = o => { try { localStorage.setItem(SEEN, JSON.stringify(o)); } catch (e) {} };
  function renderAlert(container, s, scale, opts) {
    opts = opts || {};
    const W = s.w * scale, H = s.h * scale, pad = H * 0.12, preview = !!(opts.designer || opts.still);
    const wrap = el('div', 'position:absolute;inset:0;overflow:hidden');
    const panel = el('div', 'position:absolute;inset:0;display:flex;transform:translateY(-110%);transition:transform .55s cubic-bezier(.2,.8,.2,1)');
    const slab = el('div', 'flex:none;width:' + Math.max(H * 2.2, W * 0.36) + 'px;display:flex;flex-direction:column;justify-content:center;gap:' + H * 0.05 + 'px;padding:0 ' + pad * 1.4 + 'px;box-sizing:border-box');
    const kick = el('div', 'align-self:flex-start;padding:' + H * 0.02 + 'px ' + H * 0.08 + 'px;background:' + NAVY + ';color:#FFFFFF;' + COND + 'font-size:' + H * 0.15 + 'px;letter-spacing:.12em');
    const ev = el('div', 'overflow:hidden;' + OSW);
    slab.append(kick, ev);
    const info = el('div', 'flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:' + H * 0.07 + 'px;padding:0 ' + pad * 1.4 + 'px;box-sizing:border-box;background:' + NAVY + ';color:#FFFFFF;' + COND);
    const r1 = el('div', 'display:flex;align-items:baseline;gap:' + pad * 0.6 + 'px;font-size:' + H * 0.25 + 'px;min-width:0');
    const r1l = el('span', 'flex:none'), r1v = el('span', 'flex:1;min-width:0;overflow:hidden'); r1.append(r1l, r1v);
    const r2 = el('div', 'display:flex;align-items:center;gap:' + pad * 0.6 + 'px;font-size:' + H * 0.19 + 'px;min-width:0;overflow:hidden');
    info.append(r1, r2);
    const strip = el('div', 'position:absolute;left:0;right:0;bottom:0;height:' + Math.max(3, H * 0.04) + 'px');
    panel.append(slab, info, strip); wrap.append(panel); container.append(wrap);
    const chip = (k, v, c) => { const b = el('span', 'flex:none;max-width:60%;overflow:hidden;text-overflow:ellipsis;padding:' + H * 0.025 + 'px ' + H * 0.07 + 'px;background:' + mix(c, NAVY, 0.35) + ';color:' + textOn(mix(c, NAVY, 0.35))); b.append(el('span', 'opacity:.75', k + ' '), document.createTextNode(v)); return b; };
    function fill(w, kicker) {
      const c = w.color;
      slab.style.background = c; slab.style.color = textOn(c); slab.style.textShadow = textOn(c) === '#FFFFFF' ? '0 1px 3px rgba(0,0,0,.45)' : 'none';
      strip.style.background = c; kick.textContent = kicker;
      ev.textContent = w.label; fit(ev, H * 0.4);
      r1l.textContent = 'Locations:'; r1l.style.color = onNavy(c); fillList(r1v, w.areas, ' • ');
      const threat = w.hazard || w.what || w.headline || w.event;
      r2.replaceChildren(chip('Threats:', threat.length > 120 ? threat.slice(0, threat.lastIndexOf(' ', 118)) + ' …' : threat, c));
      if (w.source) r2.append(chip('Source:', w.source, c));
      if (w.endsText) r2.append(chip('Until', w.endsText, c));
    }
    let stopped = false, showing = false, queue = [], first = true, later = [];
    const seen = preview ? {} : seenLoad(), key = w => (w.vkey || w.id) + '|' + w.label;
    function pump() {
      if (stopped || showing || !queue.length) return;
      queue.sort((a, b) => rank(a) - rank(b)); const w = queue.shift();
      fill(w, w.label !== w.event && w.action !== 'NEW' ? 'Upgraded' : 'New warning'); showing = true;
      requestAnimationFrame(() => { panel.style.transform = 'none'; });
      later.push(setTimeout(() => { panel.style.transform = 'translateY(-110%)'; later.push(setTimeout(() => { showing = false; pump(); }, 700)); }, Math.min(120, Math.max(5, s.hold || 20)) * 1000));
    }
    function placeholder(msg) {
      slab.style.background = '#2A3445'; slab.style.color = '#FFFFFF'; slab.style.textShadow = 'none'; strip.style.background = '#6B7A90';
      kick.textContent = 'Preview'; ev.textContent = 'New-warning banner'; fit(ev, H * 0.4);
      r1l.textContent = ''; r1v.textContent = msg; r2.replaceChildren(el('span', 'opacity:.7', scopeLine(s)));
      panel.style.transform = 'none';
    }
    if (preview) placeholder('Loading NWS warnings…');
    const unsub = subscribe(s, f => {
      if (stopped) return;
      const list = f.data ? select(f.data, s) : [], now = Date.now();
      if (preview) {   // designer: the latest active warning as a sample of the look (OBS shows only new ones), never made-up data
        if (list.length) { fill(list[0], 'Preview · latest active'); panel.style.transform = 'none'; }
        else placeholder(f.data ? 'Slides in for ' + (s.hold || 20) + ' s when the NWS issues a new warning. None active right now.' : 'NWS alerts unavailable · retrying');
        return;
      }
      if (!f.data) return;
      if (opts.test && first && list.length) queue.push(list[0]);   // element page with #…&test=1: show the latest once (OBS check)
      list.filter(w => w.isNew || /Emergency$|^PDS/.test(w.label)).forEach(w => {
        const k = key(w); if (seen[k]) return; seen[k] = now;
        const age = now - w.sent;
        if ((first && age > (Math.min(120, s.hold || 20) + 90) * 1000) || age > 15 * 60000) return;   // already out when OBS opened the page, or old
        if (!queue.some(q => key(q) === k)) queue.push(w);
      });
      first = false; seenSave(seen); pump();
    });
    return () => { stopped = true; unsub(); later.forEach(clearTimeout); };
  }

  const api = { NWS_COLORS, SCOPES, PRI, parse, select, crawlItems, countdown, feedUrl, subscribe, renderBar, renderAlert, statesOf, textOn, _feeds: feeds };
  root.NWTTWarn = api;
  if (root.NS) root.NS.ObsWarn = api;
})(window);
