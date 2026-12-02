/* Storm tracks: every storm cell each WSR-88D is tracking, from its Storm Tracking Information product (NEXRAD Level 3
   NST, product 58) in the public Unidata bucket on AWS: current position, past track and 15/30/45/60-minute forecast
   track with cross ticks. Ported from Project Sentinel (src/app/api/stormTracks.js); station list from NS.Nexrad. */
(function () {

const BUCKET = 'https://unidata-nexrad-level3.s3.amazonaws.com';
/** Tracks older than this aren't shown (the site has stopped sending them). */
const STALE_MS = 30 * 60000;
/** A site's tracks are reused this long before looking for a newer volume (one comes every ~5 min). */
const CACHE_MS = 2 * 60000;
/** Most sites looked up per load, nearest the centre of the view first. */
const MAX_SITES = 30;
const CONCURRENCY = 6;
/** Half the length of the cross ticks at each forecast point, km. */
const TICK_KM = 3;
const KM_PER_DEG = 111.32;

const pad = (n) => String(n).padStart(2, '0');

/** Newest NST key for a site, in the current UTC hour or the one before. */
async function latestKey(site, now, prod = 'NST') {
  for (let h = 0; h <= 1; h++) {
    const d = new Date(now - h * 3600000);
    const prefix = `${site.id.slice(1)}_${prod}_${d.getUTCFullYear()}_${pad(d.getUTCMonth() + 1)}_${pad(d.getUTCDate())}_${pad(d.getUTCHours())}_`;
    const res = await fetch(`${BUCKET}/?list-type=2&prefix=${encodeURIComponent(prefix)}`);
    if (!res.ok) throw new Error(`Radar archive HTTP ${res.status}`);
    const keys = [...(await res.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]).sort();
    if (keys.length) return keys[keys.length - 1];
  }
  return null;
}

/** `KKK_NST_YYYY_MM_DD_HH_MM_SS` → ms since epoch. */
function keyTime(key) {
  const m = key.match(/_(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

/** Where the binary message starts, after the WMO/AWIPS text header (two lines ending \r\r\n). */
function messageStart(bytes) {
  let lines = 0;
  for (let i = 0; i < Math.min(bytes.length - 2, 64); i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0d && bytes[i + 2] === 0x0a) {
      lines += 1;
      i += 2;
      if (lines === 2) return i + 1;
    }
  }
  return 0;
}

// "  U3     280/ 38   211/ 25 …" or "  Q4     299/133     NEW …" (after the line's length halfword, read as "P").
const ROW = /^P?\s+([A-Z]\d)\s+\d{3}\/\s*\d+\s+(?:(\d{3})\/\s*(\d+)|NEW)/;

/** Each cell's movement from the tabular block, by ID. */
function parseMovements(bytes, from) {
  let text = '';
  for (let i = from; i < bytes.length; i++) {
    const c = bytes[i];
    text += c >= 32 && c < 127 ? String.fromCharCode(c) : '\n';
  }
  const out = new Map();
  for (const line of text.split('\n')) {
    const r = line.match(ROW);
    if (r) out.set(r[1], r[2] ? { dir: Number(r[2]) % 360, speedKt: Number(r[3]) } : null);
  }
  return out;
}

/** The linked vector (packet 6) inside a packet 23/24 body, as km east/north points. */
function linkedVector(view, start, length) {
  let o = start;
  const end = start + length;
  while (o + 4 <= end) {
    const code = view.getUint16(o);
    const len = view.getUint16(o + 2);
    if (code === 6) {
      const pts = [];
      for (let p = o + 4; p + 4 <= o + 4 + len; p += 4) pts.push([view.getInt16(p) / 4, view.getInt16(p + 2) / 4]);
      return pts;
    }
    o += 4 + len;
  }
  return [];
}

/**
 * Decode an NST product: the radar's location and every tracked cell.
 * Each cell: { id, current: [kmEast, kmNorth], past: [...], forecast: [...], movement: { dir, speedKt } | null }.
 * @param {Uint8Array} bytes
 */
function parseStormTracks(bytes) {
  const m = messageStart(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset + m, bytes.length - m);
  const lat = view.getInt32(20) / 1000;
  const lon = view.getInt32(24) / 1000;
  const symOffset = view.getInt32(108) * 2;
  const movements = parseMovements(bytes, m);
  const cells = [];
  if (symOffset > 0 && symOffset + 10 <= view.byteLength && view.getInt16(symOffset) === -1) {
    const blockEnd = Math.min(view.byteLength, symOffset + view.getInt32(symOffset + 4));
    let o = symOffset + 10;
    let cell = null;
    while (o + 6 <= blockEnd && view.getInt16(o) === -1) {
      const layerEnd = Math.min(blockEnd, o + 6 + view.getInt32(o + 2));
      o += 6;
      while (o + 4 <= layerEnd) {
        const code = view.getUint16(o);
        const len = view.getUint16(o + 2);
        const body = o + 4;
        if (code === 15) {
          const id = String.fromCharCode(view.getUint8(body + 4), view.getUint8(body + 5)).trim();
          cell = { id, current: [view.getInt16(body) / 4, view.getInt16(body + 2) / 4], past: [], forecast: [], movement: movements.get(id) || null };
          cells.push(cell);
        } else if (cell && (code === 23 || code === 24)) {
          // The vector starts at the current position.
          const pts = linkedVector(view, body, len).slice(1);
          if (code === 23) cell.past = pts;
          else cell.forecast = pts;
        }
        o = body + len;
      }
    }
  }
  return { lat, lon, cells };
}

const cache = new Map();

async function siteTracks(site, now) {
  const hit = cache.get(site.id);
  if (hit && now - hit.at < CACHE_MS) return hit.product;
  let product = null;
  try {
    const key = await latestKey(site, now);
    const time = key ? keyTime(key) : NaN;
    if (key && now - time < STALE_MS) {
      const res = await fetch(`${BUCKET}/${encodeURI(key)}`);
      if (!res.ok) throw new Error(`Storm tracks HTTP ${res.status}`);
      product = { ...parseStormTracks(new Uint8Array(await res.arrayBuffer())), time };
    }
  } catch {
    product = hit && hit.product && now - hit.product.time < STALE_MS ? hit.product : null;
  }
  cache.set(site.id, { at: now, product });
  return product;
}

/** km east/north of a radar → [lon, lat]. Accurate to well under a km within the radar's 230 km. */
function toLngLat(lat0, lon0, [x, y]) {
  return [lon0 + x / (KM_PER_DEG * Math.cos((lat0 * Math.PI) / 180)), lat0 + y / KM_PER_DEG];
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The tracks of every storm cell near the view, as map features: `kind` is 'forecast' and 'past'
 * (lines), 'tick' (cross marks at each forecast step), 'pastPoint' and 'cell' (the current position,
 * which carries the detail shown on click).
 * @param {{ bounds: [number, number, number, number], center: [number, number] }} view  bounds: [west, south, east, north]
 */
async function fetchStormTracks(view) {
  const RADAR_SITES = await NS.Nexrad.loadStations();
  const now = Date.now();
  const [w, s, e, n] = view.bounds;
  const [cx, cy] = view.center;
  // A radar's cells reach ~2° from it, so look a little past the edges of the view.
  const near = (site) =>
    site.lat >= s - 2 && site.lat <= n + 2 && (w <= e ? site.lon >= w - 2.5 && site.lon <= e + 2.5 : true);
  // view.site: one selected station only (its own tracks, inside its coverage ring of view.rangeKm)
  const sites = view.site ? RADAR_SITES.filter((x) => x.id === view.site && x.type === 'wsr88d') : RADAR_SITES.filter((site) => site.type === 'wsr88d' && near(site))
    .sort((a, b) => (a.lon - cx) ** 2 + (a.lat - cy) ** 2 - ((b.lon - cx) ** 2 + (b.lat - cy) ** 2))
    .slice(0, MAX_SITES);
  const products = await mapLimit(sites, CONCURRENCY, (site) => siteTracks(site, now));
  const loaded = sites.map((site, i) => ({ site, product: products[i] })).filter((r) => r.product != null);

  const features = [];
  for (const { site, product } of loaded) {
    const { lat, lon, cells, time } = product;
    for (const cell of cells) {
      if (view.site && view.rangeKm && Math.hypot(cell.current[0], cell.current[1]) > view.rangeKm) continue;   // outside the selected radar's ring
      const here = toLngLat(lat, lon, cell.current);
      // Seen by a nearer radar too: that one draws it.
      const dist = (r) => (r.site.lon - here[0]) ** 2 + (r.site.lat - here[1]) ** 2;
      if (loaded.some((r) => r.site !== site && dist(r) < dist({ site }))) continue;
      const props = { siteId: site.id, cellId: cell.id };
      const past = cell.past.map((p) => toLngLat(lat, lon, p));
      const forecast = cell.forecast.map((p) => toLngLat(lat, lon, p));
      if (past.length) {
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [here, ...past] }, properties: { ...props, kind: 'past' } });
        for (const p of past) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { ...props, kind: 'pastPoint' } });
      }
      if (forecast.length) {
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [here, ...forecast] }, properties: { ...props, kind: 'forecast' } });
        // A cross tick at each forecast step, square to the track.
        let prev = cell.current;
        cell.forecast.forEach((p, i) => {
          const dx = p[0] - prev[0];
          const dy = p[1] - prev[1];
          const len = Math.hypot(dx, dy) || 1;
          // The track ends in a wider cross, as on the web's radar apps.
          const half = i === cell.forecast.length - 1 ? TICK_KM * 1.6 : TICK_KM;
          const nx = (-dy / len) * half;
          const ny = (dx / len) * half;
          features.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [toLngLat(lat, lon, [p[0] - nx, p[1] - ny]), toLngLat(lat, lon, [p[0] + nx, p[1] + ny])] },
            properties: { ...props, kind: 'tick', minutes: (i + 1) * 15 },
          });
          prev = p;
        });
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: here },
        properties: {
          ...props,
          kind: 'cell',
          place: site.name,
          
          time,
          moveDir: cell.movement ? cell.movement.dir : null,
          speedKt: cell.movement ? cell.movement.speedKt : null,
          forecastSteps: cell.forecast.length,
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/* ---------- Mesocyclones: NEXRAD Mesocyclone Detection Algorithm (Level 3 NMD, product 141) ----------
   Each detection is a point feature packet (20): I, J (¼ km east / north of the radar), feature type, radius (¼ km),
   followed by a text packet (8) with its circulation ID. Types 5 / 9: strength rank 5+ with a low base (≤ 1 km or below
   the lowest beam), 6 / 10: rank 5+ elevated, 7 / 11: weaker circulations (rank < 5; not shown), 1-4 legacy meso / shear.
   The radar only sends (and the bucket only keeps) NMD files while it detects something. Checked against live KLCH files. */
const MESO_TYPES = { 1: 'mid', 3: 'mid', 5: 'low', 9: 'low', 6: 'mid', 10: 'mid' };
function parseMesos(bytes) {
  const m = messageStart(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset + m, bytes.length - m);
  const lat = view.getInt32(20) / 1000, lon = view.getInt32(24) / 1000, symOffset = view.getInt32(108) * 2;
  const out = [];
  if (!(symOffset > 0 && symOffset + 10 <= view.byteLength && view.getInt16(symOffset) === -1)) return { lat, lon, mesos: out };
  const blockEnd = Math.min(view.byteLength, symOffset + view.getInt32(symOffset + 4));
  let o = symOffset + 10, last = null;
  while (o + 6 <= blockEnd && view.getInt16(o) === -1) {
    const layerEnd = Math.min(blockEnd, o + 6 + view.getInt32(o + 2)); o += 6;
    while (o + 4 <= layerEnd) {
      const code = view.getUint16(o), len = view.getUint16(o + 2), body = o + 4;
      if (code === 20) for (let q = body; q + 8 <= body + len; q += 8) {
        const type = view.getInt16(q + 4), level = MESO_TYPES[type];
        last = level ? { x: view.getInt16(q) / 4, y: view.getInt16(q + 2) / 4, type, level, radiusKm: view.getInt16(q + 6) / 4, id: '' } : null;
        if (last) out.push(last);
      } else if (code === 8 && last && !last.id) {
        let t = ''; for (let q = body + 6; q < body + len; q++) { const c = view.getUint8(q); if (c >= 32 && c < 127) t += String.fromCharCode(c); }
        last.id = t.trim();
      }
      o = body + len;
    }
  }
  // Strength rank, peak rotational velocity and TVS flag from the tabular block ("P 768  119/ 18 10L A0  71 …  77  N …").
  let text = ''; for (let i = m; i < bytes.length; i++) { const c = bytes[i]; text += c >= 32 && c < 127 ? String.fromCharCode(c) : '\n'; }
  const tab = new Map();
  for (const line of text.split('\n')) {
    const r = /^P\s*(\d+)\s+\d{3}\/\s*\d+\s+(\d+)([LM]?)\s+\S+\s+(\d+)\s+\d+\s+[<>]?\s*\d+\s+[<>]?\s*\d+\s+\d+\s+\d+\s+(\d+)\s+([YN])/.exec(line);
    if (r) tab.set(r[1], { rank: +r[2], llrv: +r[4], maxRv: +r[5], tvs: r[6] === 'Y' });
  }
  out.forEach(ms => Object.assign(ms, tab.get(ms.id) || {}));
  return { lat, lon, mesos: out };
}
const mesoCache = new Map();
async function siteMesos(site, now) {
  const hit = mesoCache.get(site.id); if (hit && now - hit.at < CACHE_MS) return hit.product;
  let product = null;
  try {
    const key = await latestKey(site, now, 'NMD'), time = key ? keyTime(key) : NaN;
    // NMD files exist only while something is detected: an old newest file means nothing is detected now.
    if (key && now - time < 12 * 60000) { const res = await fetch(`${BUCKET}/${encodeURI(key)}`); if (!res.ok) throw new Error(`Mesocyclones HTTP ${res.status}`); product = { ...parseMesos(new Uint8Array(await res.arrayBuffer())), time }; }
  } catch { product = hit && hit.product && now - hit.product.time < 12 * 60000 ? hit.product : null; }
  mesoCache.set(site.id, { at: now, product }); return product;
}
/** Mesocyclones near the view: points with { level: 'low' | 'mid', id, radiusKm, siteId, time }. Nearer radar wins duplicates. */
async function fetchMesos(view) {
  const RADAR_SITES = await NS.Nexrad.loadStations(), now = Date.now();
  const [w, s, e, n] = view.bounds, [cx, cy] = view.center;
  const sites = view.site ? RADAR_SITES.filter(x => x.id === view.site && x.type === 'wsr88d') : RADAR_SITES.filter(x => x.type === 'wsr88d' && !x.down && x.lat >= s - 2 && x.lat <= n + 2 && (w <= e ? x.lon >= w - 2.5 && x.lon <= e + 2.5 : true))
    .sort((a, b) => (a.lon - cx) ** 2 + (a.lat - cy) ** 2 - ((b.lon - cx) ** 2 + (b.lat - cy) ** 2)).slice(0, MAX_SITES);
  const products = await mapLimit(sites, CONCURRENCY, x => siteMesos(x, now));
  const features = [];
  sites.forEach((site, i) => { const pr = products[i]; if (!pr) return;
    pr.mesos.forEach(ms => { if (view.site && view.rangeKm && Math.hypot(ms.x, ms.y) > view.rangeKm) return; const here = toLngLat(pr.lat, pr.lon, [ms.x, ms.y]);
      // the same circulation seen by a nearer radar: keep that one
      if (features.some(f => Math.hypot((f.geometry.coordinates[0] - here[0]) * 85, (f.geometry.coordinates[1] - here[1]) * 111) < 8)) return;
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: here }, properties: { kind: 'meso', level: ms.level, id: ms.id, radiusKm: ms.radiusKm, rank: ms.rank || null, maxRv: ms.maxRv || null, tvs: !!ms.tvs, siteId: site.id, time: pr.time } }); }); });
  return { type: 'FeatureCollection', features };
}

window.NS = window.NS || {};
NS.StormTracks = { fetch: fetchStormTracks, parse: parseStormTracks, fetchMesos, parseMesos };
})();
