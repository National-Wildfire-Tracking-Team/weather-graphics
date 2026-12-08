/* AlertWest cameras (alertwest.live): ~13,500 wildfire, weather and traffic cameras across the West
   (ALERTCalifornia / UC San Diego, HPWREN, ALERTWest, universities, state DOTs, FAA WeatherCams).
   Read straight from AlertWest's public endpoints (they send Access-Control-Allow-Origin: *):
     GET  /api/getCameraDataByLoc        every camera + location (short keys, explained in its own `key` object)
     POST /api/getCameraTimelapse        the latest frames of one camera (cameraIds, lapseLength seconds)
     GET  /api/getCameraInfo?camId=N     name, provider, and a Cloudflare Stream WebRTC (WHEP) link for cameras that stream
     GET  /data/img/<id>/<yyyy/mm/dd>/<image name>   the JPEG frames (yyyy/mm/dd = UTC date of the timestamp in the name)
   Honesty: a frame is always shown with its own time; nothing is called live unless the WebRTC stream is actually
   playing. Every use on air carries the camera network's credit (NS.AlertWest.credit), which can't be turned off.
   Used by the OBS camera page (broadcast/awcam.html), the scene designer (obsscenes.js) and the Live Map (lmdata/lmrender). */
(function () {
  const ROOT = 'https://alertwest.live';
  const AW = {};
  AW.ROOT = ROOT;
  /* Provider code (camProviderName) → on-air credit. Unknown codes are shown as given. */
  AW.PROVIDERS = {
    UCSD: 'ALERTCalifornia / UC San Diego', HPWREN: 'HPWREN / UC San Diego', ALERTWest: 'ALERTWest', UEN: 'Utah Education Network',
    UNR: 'University of Nevada, Reno', UO: 'University of Oregon', CALTRANS: 'Caltrans', FAA: 'FAA WeatherCams', UDOT: 'Utah DOT',
    WSDOT: 'Washington State DOT', ODOT: 'Oregon DOT', ADOT: 'Arizona DOT', NDOT: 'Nevada DOT', ITD: 'Idaho Transportation Dept.'
  };
  /* Wildfire camera networks (the rest are traffic / airport cameras). */
  AW.FIRE_NETWORKS = ['UCSD', 'HPWREN', 'ALERTWest', 'UEN', 'UNR', 'UO'];
  AW.credit = pr => { const n = AW.PROVIDERS[pr] || String(pr || '').trim(); return !n || n === 'ALERTWest' ? 'ALERTWest' : n + ' · via ALERTWest'; };
  AW.prettyName = n => String(n || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  /* Camera id from "2284", "#2284" or any alertwest.live / ALERT<state> link with /cam-console/2284 or cams=2284. */
  AW.parseId = v => { const s = String(v || '').trim(), m = s.match(/cam-console\/(\d{1,7})/) || s.match(/[?&](?:cams|focus|camId)=(\d{1,7})/) || s.match(/^#?(\d{1,7})$/); return m ? m[1] : null; };
  /* Timestamp (s) in a frame name, e.g. Mt_Emma_1_1796743794_4242.jpg or ..._1796743891_7710_s.jpg */
  AW.frameTime = img => { const m = String(img || '').match(/_(\d{10})_\d+(?:_[a-z]+)?\.jpe?g$/i); return m ? +m[1] : null; };
  AW.imageUrl = (id, img, ts) => {
    if (!img) return null; if (/^https?:/.test(img)) return img; if (img.startsWith('/data/')) return ROOT + img;
    ts = ts || AW.frameTime(img); if (!ts) return null;
    return ROOT + '/data/img/' + encodeURIComponent(id) + '/' + new Date(ts * 1000).toISOString().slice(0, 10).replace(/-/g, '/') + '/' + encodeURIComponent(img);
  };
  /* Page for OBS (a transparent-free, full-frame Browser Source): latest frame + credit, live video when streaming. */
  AW.pageUrl = (id, opts) => {
    const o = opts || {}, q = new URLSearchParams({ c: String(id) }); if (o.name === false) q.set('name', '0'); if (o.fit === 'contain') q.set('fit', 'contain'); if (o.live === false) q.set('live', '0');
    return (o.origin || location.origin) + '/broadcast/awcam.html#' + q;
  };
  AW.isPage = url => /\/broadcast\/awcam\.html#/.test(String(url || ''));
  AW.pageId = url => { const m = String(url || '').match(/awcam\.html#(.*)$/); return m ? new URLSearchParams(m[1]).get('c') : null; };

  async function get(url, opts, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 25000);
    try { const r = await fetch(url, Object.assign({ signal: ctl.signal, cache: 'no-cache' }, opts || {})); if (!r.ok) throw new Error('AlertWest answered HTTP ' + r.status); return await r.json(); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'AlertWest did not answer in time' : e.message || 'Could not reach AlertWest'); }
    finally { clearTimeout(t); }
  }
  const ok = j => { if (!j || j.code !== 1) throw new Error((j && (j.err || j.str)) || 'AlertWest returned no data'); return j.data; };

  /* Every camera with its location: [{ id, name, lon, lat, el, st, co, pr, credit, fire, offline, img, time, az, fov, ptz }].
     About 6 MB from AlertWest, so it is fetched once per page and re-used for 10 minutes. */
  let listP = null, listAt = 0;
  AW.list = function (force) {
    if (listP && !force && Date.now() - listAt < 10 * 60000) return listP;
    listAt = Date.now();
    listP = get(ROOT + '/api/getCameraDataByLoc', null, 60000).then(j => {
      const d = ok(j), locs = new Map(((d.locs && d.locs.data) || []).map(l => [String(l.id), l]));
      return ((d.cams && d.cams.data) || []).filter(c => !c.pv).map(c => {
        const l = locs.get(String(c.lid)); if (!l) return null;
        const lon = +l.lon, lat = +l.lat; if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
        return { id: String(c.id), name: AW.prettyName(c.cn), lon, lat, el: +l.el || null, st: c.st || l.st || '', co: AW.prettyName(c.co), pr: c.pr || '', credit: AW.credit(c.pr),
          fire: AW.FIRE_NETWORKS.includes(c.pr), offline: !!+c.off, img: c.img || '', time: AW.frameTime(c.img), az: c.p != null && c.p !== '' ? +c.p : null, fov: +c.fov || null, ptz: !!+c.ptz };
      }).filter(Boolean);
    });
    listP.catch(() => { listP = null; });
    return listP;
  };
  AW.find = async id => (await AW.list()).find(c => c.id === String(id)) || null;
  /* Search by name, county, state or id (wildfire networks first). */
  AW.search = async (q, limit) => {
    const all = await AW.list(), s = String(q || '').trim().toLowerCase(), id = AW.parseId(q);
    if (id) { const c = all.find(x => x.id === id); return c ? [c] : []; }
    const words = s.split(/\s+/).filter(Boolean); if (!words.length) return [];
    return all.filter(c => { const hay = (c.name + ' ' + c.co + ' ' + c.st + ' ' + (AW.PROVIDERS[c.pr] || c.pr)).toLowerCase(); return words.every(w => hay.includes(w)); })
      .sort((a, b) => (b.fire - a.fire) || (a.offline - b.offline) || a.name.localeCompare(b.name)).slice(0, limit || 40);
  };
  /* Cameras near a point (km), nearest first. */
  AW.near = async (lon, lat, km, opts) => {
    const o = opts || {}, R = 6371, rad = Math.PI / 180;
    return (await AW.list()).filter(c => !o.fireOnly || c.fire).map(c => { const dLat = (c.lat - lat) * rad, dLon = (c.lon - lon) * rad, a = Math.sin(dLat / 2) ** 2 + Math.cos(lat * rad) * Math.cos(c.lat * rad) * Math.sin(dLon / 2) ** 2;
      return Object.assign({ km: 2 * R * Math.asin(Math.sqrt(a)) }, c); }).filter(c => c.km <= (km || 50)).sort((a, b) => a.km - b.km);
  };
  /* Camera details (name, provider, WebRTC link). */
  AW.info = async id => { const d = ok(await get(ROOT + '/api/getCameraInfo?camId=' + encodeURIComponent(id)));
    return { id: String(d.camid || id), name: AW.prettyName(d.camname), pr: d.provider || '', credit: AW.credit(d.provider), webrtc: /^https:\/\/[\w.-]+\.cloudflarestream\.com\/\w+\/webRTC\/play$/.test(d.camwebrtcoutput || '') ? d.camwebrtcoutput : null, st: d.camstate || '', co: AW.prettyName(d.camcounty) }; };
  /* Latest frame of one camera: { url, time (ms), name, offline, az } — throws if AlertWest has no recent frame. */
  AW.latest = async id => {
    const body = new URLSearchParams({ cameraIds: String(id), lapseLength: '900' });
    const d = ok(await get(ROOT + '/api/getCameraTimelapse', { method: 'POST', body }));
    const keys = Object.keys(d || {}).sort();
    for (let i = keys.length - 1; i >= 0; i--) {
      const c = d[keys[i]] && d[keys[i]][String(id)]; if (!c || !c.camScreenshot) continue;
      const ts = +c.camScreenshotTimestamp || AW.frameTime(c.camScreenshot);
      return { url: AW.imageUrl(id, c.camScreenshot, ts), time: ts * 1000, name: AW.prettyName(c.camName), offline: !!c.camOffline, az: c.camAzimuth != null ? +c.camAzimuth : null };
    }
    // nothing in the last 15 minutes: fall back to the list's last known frame (shown with its own, older time)
    const c = await AW.find(id);
    if (c && c.img) return { url: AW.imageUrl(id, c.img, c.time), time: c.time * 1000, name: c.name, offline: c.offline, az: c.az, old: true };
    throw new Error('AlertWest has no image from camera ' + id);
  };
  /* Play a camera's WebRTC (WHEP) stream into a <video>. Resolves with a stop() function; rejects with
     { notLive: true } when the camera isn't streaming right now (Cloudflare answers 409). */
  AW.playLive = async (url, video) => {
    const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] });
    pc.addTransceiver('video', { direction: 'recvonly' }); pc.addTransceiver('audio', { direction: 'recvonly' });
    const ms = new MediaStream(); pc.ontrack = e => { ms.addTrack(e.track); video.srcObject = ms; };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise(r => { if (pc.iceGatheringState === 'complete') return r(); pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && r()); setTimeout(r, 2500); });
    let res;
    try { res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/sdp' }, body: pc.localDescription.sdp }); }
    catch (e) { pc.close(); throw Object.assign(new Error('Could not reach the camera stream'), { notLive: true }); }
    if (!res.ok) { pc.close(); throw Object.assign(new Error(res.status === 409 ? 'The camera is not streaming right now' : 'Camera stream answered HTTP ' + res.status), { notLive: res.status === 409 || res.status === 404 }); }
    const loc = res.headers.get('location');
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    const stop = () => { try { pc.close(); } catch (e) {} if (loc) fetch(new URL(loc, url), { method: 'DELETE' }).catch(() => {}); video.srcObject = null; };
    return { pc, stop };
  };

  /* Camera picker (Graphics Studio pages with NS.ui): search by name / place / provider, paste an AlertWest link or
     number, or pick from the cameras nearest a point (opts.near = [lon, lat]). Resolves with a camera or null. */
  AW.pick = function (opts) {
    const o = opts || {}, { h } = NS.ui; let chosen = null, seq = 0;
    const q = h('input', { type: 'search', id: 'awSearch', placeholder: 'Camera name, county, state, or paste an AlertWest link / number', style: 'width:100%', autocomplete: 'off' });
    const fireOnly = h('input', { type: 'checkbox', id: 'awFireOnly', checked: true });
    const list = h('div', { class: 'aw-list', id: 'awList' }, h('p', { class: 'hint' }, 'Loading AlertWest cameras…'));
    const prev = h('div', { class: 'aw-prev', id: 'awPrev' }, h('p', { class: 'hint' }, 'Pick a camera to see its latest image.'));
    const row = c => h('button', { class: 'aw-row' + (c.offline ? ' off' : ''), 'data-aw': c.id, type: 'button', onclick: () => choose(c) },
      h('b', {}, c.name), h('span', {}, [c.co && c.co + ' Co.', c.st, AW.PROVIDERS[c.pr] || c.pr, c.km != null ? c.km.toFixed(1) + ' km' : null, c.offline ? 'OFFLINE' : null].filter(Boolean).join(' · ')));
    async function choose(c) {
      chosen = c; list.querySelectorAll('.aw-row').forEach(b => b.classList.toggle('on', b.dataset.aw === c.id));
      const me = ++seq; prev.replaceChildren(h('p', { class: 'hint' }, 'Loading the latest image…'));
      try { const f = await AW.latest(c.id); if (me !== seq) return;
        prev.replaceChildren(h('img', { src: f.url, alt: c.name, referrerpolicy: 'no-referrer' }), h('div', { class: 'hint' }, h('b', {}, c.name), ' · image from ' + new Date(f.time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) + (f.offline ? ' · camera offline' : '')),
          h('div', { class: 'hint' }, 'On-air credit: ', h('b', {}, c.credit)));
      } catch (e) { if (me === seq) prev.replaceChildren(h('p', { class: 'hint' }, e.message)); }
    }
    async function run() {
      const me = ++seq; let r;
      try {
        if (q.value.trim()) r = await AW.search(q.value, 60);
        else if (o.near) r = (await AW.near(o.near[0], o.near[1], o.km || 60, { fireOnly: fireOnly.checked })).slice(0, 40);
        else { await AW.list(); r = []; }
        if (q.value.trim() && fireOnly.checked && !AW.parseId(q.value)) r = r.filter(c => c.fire);
      } catch (e) { if (me === seq) list.replaceChildren(h('p', { class: 'hint err' }, 'AlertWest: ' + e.message)); return; }
      if (me !== seq) return;
      list.replaceChildren(...(r.length ? r.map(row) : [h('p', { class: 'hint' }, q.value.trim() ? 'No camera matches.' : o.near ? 'No camera within ' + (o.km || 60) + ' km.' : 'Type a camera name, a place (e.g. "Riverside"), or paste a link.')]));
      if (r.length === 1 || (AW.parseId(q.value) && r.length)) choose(r[0]);
    }
    let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 250); }); fireOnly.addEventListener('change', run);
    run();
    const body = h('div', { class: 'aw-pick' }, h('p', { class: 'hint' }, 'AlertWest cameras (alertwest.live): wildfire cameras from ALERTCalifornia, HPWREN, ALERTWest and others, plus DOT and FAA cameras. Shown with the camera network\'s credit on air.'),
      q, h('label', { class: 'hint' }, fireOnly, ' Wildfire camera networks only'), h('div', { class: 'aw-cols' }, list, prev));
    return NS.ui.dialog(o.title || 'AlertWest camera', body, [{ label: 'Cancel', value: null }, { label: o.okLabel || 'Use this camera', primary: true, onclick: () => chosen || false }], { width: 'min(920px, 96vw)' })
      .then(v => v || null);
  };

  (window.NS = window.NS || {}).AlertWest = AW;
})();
