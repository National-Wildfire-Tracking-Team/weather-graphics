/* NOAA MRMS radar from AWS (Graphics Studio's radar source; IEM is no longer used for radar).
   Two paths, both from NOAA's MRMS data on AWS Open Data (s3://noaa-mrms-pds, public, open CORS):
   - FRAMES: reflectivity, precipitation rate and 1-hour rainfall update every 2 minutes, so they come as small 8-bit
     frames already built from the AWS files (config mrmsFrames, manifest + PNG frames; coloured on the GPU).
   - DIRECT: 3-hour, 24-hour and 72-hour rainfall update hourly and are read here straight from the bucket: one
     gzipped GRIB2 message per file (grid template 3.0, 0.01° lat/lon, 7000 × 3500; data template 5.41 = a 16-bit
     greyscale PNG of the packed integers), value = (R + X·2^E) / 10^D in mm; negative = no radar coverage.
     Decoded in the browser, max-pooled to Web Mercator (peaks survive), coloured with the rainfall scale.
   Nothing is invented: a file that fails to load or decode reports an error and is never replaced. */
(function () {
  const BUCKET = 'https://noaa-mrms-pds.s3.amazonaws.com';
  /* Rainfall scale in inches (stepped, the usual broadcast bins). Values under 0.01 in are clear. */
  const RAIN_IN = [[0.01, '#9be59c'], [0.1, '#3cb94a'], [0.25, '#16772a'], [0.5, '#f3f03b'], [0.75, '#f2c02d'], [1, '#f28c28'], [1.5, '#e63d27'],
    [2, '#b0102b'], [3, '#e23fe0'], [4, '#9a3fe6'], [6, '#5b4ae6'], [8, '#c9c8ff'], [10, '#ffffff']];
  const PRODUCTS = {
    reflectivity: { label: 'Composite reflectivity', short: 'REFLECTIVITY', via: 'frames', units: 'dBZ' },
    precipRate: { label: 'Precipitation rate', short: 'RAIN RATE', via: 'frames', units: 'in/h' },
    qpe1h: { label: '1-hour rainfall', short: '1-HR RAIN', via: 'frames', units: 'in' },
    qpe3h: { label: '3-hour rainfall', short: '3-HR RAIN', via: 'direct', dir: 'RadarOnly_QPE_03H_00.00', hours: 3, units: 'in' },
    qpe24h: { label: 'Total rainfall, 24 hours', short: '24-HR TOTAL', via: 'direct', dir: 'RadarOnly_QPE_24H_00.00', hours: 24, units: 'in' },
    qpe72h: { label: 'Storm total rainfall, 72 hours', short: '72-HR TOTAL', via: 'direct', dir: 'RadarOnly_QPE_72H_00.00', hours: 72, units: 'in' }
  };
  const ATTRIBUTION = 'Radar: NOAA MRMS (AWS Open Data)';
  async function get(url, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 30000);
    try { const r = await fetch(url, { signal: ctl.signal, cache: 'no-cache' }); if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).host); return r; }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'Timed out contacting ' + new URL(url).host : (e.message || 'Network error')); }
    finally { clearTimeout(t); }
  }
  const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
  const keyTime = k => { const m = /_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.grib2\.gz$/.exec(k); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null; };
  /* Files of a DIRECT product over the past `hours` (oldest → newest): today's and, if needed, yesterday's prefix. */
  async function listFrames(id, hours) {
    const p = PRODUCTS[id], now = Date.now(), since = now - (hours || 30) * 3600000, out = [];
    for (let k = 0; k < 2; k++) {
      const day = new Date(now - k * 86400000), xml = await (await get(BUCKET + '/?list-type=2&prefix=' + encodeURIComponent('CONUS/' + p.dir + '/' + ymd(day) + '/'), 20000)).text();
      const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1]).filter(x => /\.grib2\.gz$/.test(x));
      out.unshift(...keys.sort());
      if (Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) <= since) break;
    }
    const fr = out.map(key => ({ id: key, time: keyTime(key) })).filter(f => f.time && f.time >= since);
    if (!fr.length) throw new Error('No ' + p.label.toLowerCase() + ' files on AWS in the last ' + (hours || 30) + ' h');
    return fr;
  }

  /* ---- decoding ---- */
  const stream = (u8, fmt) => new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream(fmt))).arrayBuffer().then(b => new Uint8Array(b));
  function parseGrib(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'GRIB' || u8[7] !== 2) throw new Error('Not a GRIB2 file');
    const s32 = o => { const v = dv.getUint32(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; }, s16 = o => { const v = dv.getUint16(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
    const total = Number(dv.getBigUint64(8)); let p = 16, g = null, k = null, png = null;
    while (p < total - 4) {
      const len = dv.getUint32(p), num = u8[p + 4];
      if (num === 3) { if (dv.getUint16(p + 12) !== 0) throw new Error('MRMS: unexpected grid template'); g = { ni: dv.getUint32(p + 30), nj: dv.getUint32(p + 34), la1: s32(p + 46) / 1e6, lo1: s32(p + 50) / 1e6, la2: s32(p + 55) / 1e6, lo2: s32(p + 59) / 1e6, scan: u8[p + 71] }; }
      if (num === 5) { if (dv.getUint16(p + 9) !== 41) throw new Error('MRMS: unexpected packing (template 5.' + dv.getUint16(p + 9) + ')'); k = { R: dv.getFloat32(p + 11), E: s16(p + 15), D: s16(p + 17), nbits: u8[p + 19] }; }
      if (num === 7) png = u8.subarray(p + 5, p + len);
      p += len;
    }
    if (!g || !k || !png) throw new Error('MRMS: incomplete GRIB2 message');
    if (g.scan & 0x40) throw new Error('MRMS: unexpected scan order');
    return { g, k, png };
  }
  const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  /* 16-bit (or 8-bit) greyscale PNG → Uint16Array of packed integers. */
  async function decodePng(png) {
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength); let p = 8, w = 0, h = 0, depth = 0, type = 0; const idat = [];
    while (p < png.length) {
      const len = dv.getUint32(p), t = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
      if (t === 'IHDR') { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); depth = png[p + 16]; type = png[p + 17]; if (png[p + 20]) throw new Error('MRMS: interlaced PNG'); }
      else if (t === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + len));
      else if (t === 'IEND') break;
      p += 12 + len;
    }
    if (type !== 0 || (depth !== 16 && depth !== 8)) throw new Error('MRMS: unexpected PNG format');
    const raw = await stream(new Blob(idat), 'deflate'), bpp = depth / 8, stride = w * bpp, out = new Uint8Array(h * stride);
    for (let y = 0, r = 0; y < h; y++) {
      const f = raw[r++], o = y * stride, prev = o - stride;
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? out[o + x - bpp] : 0, b = y ? out[prev + x] : 0, c = x >= bpp && y ? out[prev + x - bpp] : 0, v = raw[r++];
        out[o + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 255;
      }
    }
    const X = new Uint16Array(w * h);
    if (bpp === 2) for (let i = 0, j = 0; i < X.length; i++, j += 2) X[i] = (out[j] << 8) | out[j + 1]; else X.set(out);
    return { w, h, X };
  }
  /* One file → { canvas (Web Mercator rows, RGBA, coloured), bounds, time }. Block maximum keeps heavy-rain peaks. */
  async function decodeFile(key) {
    const gz = new Uint8Array(await (await get(BUCKET + '/' + key, 60000)).arrayBuffer());
    const { g, k, png } = parseGrib(gz[0] === 0x1f && gz[1] === 0x8b ? await stream(gz, 'gzip') : gz);
    const { w, h, X } = await decodePng(png);
    if (w !== g.ni || h !== g.nj) throw new Error('MRMS: grid size mismatch');
    const lon = v => v > 180 ? v - 360 : v, dLon = (lon(g.lo2) - lon(g.lo1)) / (g.ni - 1), dLat = (g.la1 - g.la2) / (g.nj - 1);
    const west = lon(g.lo1) - dLon / 2, east = lon(g.lo2) + dLon / 2, north = g.la1 + dLat / 2, south = g.la2 - dLat / 2;
    // LUT: packed integer → RGBA (inches); negative physical values = no coverage → transparent.
    const scale = Math.pow(2, k.E) / Math.pow(10, k.D), base = k.R / Math.pow(10, k.D), lut = new Uint32Array(65536), le = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
    const rgba = RAIN_IN.map(([v, hex]) => [v, parseInt(hex.slice(1), 16)]);
    for (let x = 0; x < 65536; x++) {
      const inch = (base + x * scale) / 25.4; let c = -1; for (const [v, n] of rgba) if (inch >= v) c = n; if (c < 0) continue;
      const r = c >> 16 & 255, gg = c >> 8 & 255, b = c & 255, a = 222; lut[x] = le ? (a << 24 | b << 16 | gg << 8 | r) >>> 0 : (r << 24 | gg << 16 | b << 8 | a) >>> 0;
    }
    const OW = 2048, my = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360)), y0 = my(north), y1 = my(south), OH = Math.round(OW * (y0 - y1) / ((east - west) * Math.PI / 180));
    const cv = document.createElement('canvas'); cv.width = OW; cv.height = OH;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(OW, OH), px = new Uint32Array(img.data.buffer);
    const colA = new Int32Array(OW + 1); for (let x = 0; x <= OW; x++) colA[x] = Math.min(w, Math.round(x * w / OW));
    for (let y = 0; y < OH; y++) {
      const la0 = 2 * Math.atan(Math.exp(y0 + (y1 - y0) * y / OH)) * 180 / Math.PI - 90, la1 = 2 * Math.atan(Math.exp(y0 + (y1 - y0) * (y + 1) / OH)) * 180 / Math.PI - 90;
      const j0 = Math.max(0, Math.floor((north - la0) / dLat)), j1 = Math.min(h, Math.max(j0 + 1, Math.ceil((north - la1) / dLat)));
      for (let x = 0; x < OW; x++) {
        let m = 0; const i0 = colA[x], i1 = Math.max(i0 + 1, colA[x + 1]);
        for (let j = j0; j < j1; j++) { const o = j * w; for (let i = i0; i < i1; i++) { const v = X[o + i]; if (v > m) m = v; } }
        px[y * OW + x] = lut[m];
      }
    }
    ctx.putImageData(img, 0, 0);
    return { canvas: cv, bounds: [west, south, east, north], coordinates: [[west, north], [east, north], [east, south], [west, south]], time: keyTime(key) };
  }
  /* Live Map: decoded frames as PNG object URLs, shared and bounded (evicted URLs are revoked). */
  const cache = new Map(), MAX = 30;
  function image(key) {
    if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
    const p = decodeFile(key).then(r => new Promise((res, rej) => r.canvas.toBlob(b => b ? res({ url: URL.createObjectURL(b), coordinates: r.coordinates, time: r.time }) : rej(new Error('Could not encode the rainfall image')), 'image/png')));
    cache.set(key, p); p.catch(() => cache.delete(key));
    while (cache.size > MAX) { const [k0, v0] = cache.entries().next().value; cache.delete(k0); v0.then(x => setTimeout(() => URL.revokeObjectURL(x.url), 30000), () => {}); }
    return p;
  }

  /* ---- graphics editor snapshot (Map Studio image layer): ~8°×4° data-URL pieces, exact enough in Albers ---- */
  function pieces(cv, b) {
    const [w, s, e, n] = b, W = cv.width, H = cv.height, my = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360)), Y0 = my(n), Y1 = my(s);
    const iy = y => 2 * Math.atan(Math.exp(Y0 + (Y1 - Y0) * y / H)) * 180 / Math.PI - 90, ix = x => w + (e - w) * x / W;
    const nx = Math.max(1, Math.round((e - w) / 8)), ny = Math.max(1, Math.round((n - s) / 4)), src = cv.getContext('2d'), out = [], pc = document.createElement('canvas'), x2 = pc.getContext('2d');
    for (let a = 0; a < ny; a++) for (let c = 0; c < nx; c++) {
      const xa = Math.max(0, Math.round(W * c / nx) - 1), xb = Math.min(W, Math.round(W * (c + 1) / nx) + 1), ya = Math.max(0, Math.round(H * a / ny) - 1), yb = Math.min(H, Math.round(H * (a + 1) / ny) + 1);
      const d = src.getImageData(xa, ya, xb - xa, yb - ya); let any = false; for (let i = 3; i < d.data.length; i += 4) if (d.data[i]) { any = true; break; } if (!any) continue;
      pc.width = xb - xa; pc.height = yb - ya; x2.putImageData(d, 0, 0);
      out.push({ image: pc.toDataURL('image/png'), coordinates: [[ix(xa), iy(ya)], [ix(xb), iy(ya)], [ix(xb), iy(yb)], [ix(xa), iy(yb)]] });
    }
    return out;
  }
  const framesBase = () => { const c = NS.config || {}; return typeof c.mrmsFrames === 'string' && c.mrmsFrames !== 'off' ? c.mrmsFrames.replace(/\/+$/, '') : c.modelFrames ? c.modelFrames.replace(/\/weather-models\/?$/, '/mrms') : null; };
  /* Latest frame of a FRAMES product, coloured here (the editor draws plain images): 8-bit value → product palette. */
  async function framesCanvas(id) {
    const base = framesBase(); if (!base) throw new Error('MRMS frames are not configured (config.json → mrmsFrames).');
    const m = await (await get(base + '/v1/manifest.json', 15000)).json(), p = m.products && m.products[id];
    if (!p || p.status !== 'ok' || !(p.frames || []).length) throw new Error((p && p.error) || 'This radar product is unavailable right now');
    const f = p.frames[p.frames.length - 1], bm = await createImageBitmap(await (await get(base + '/v1/' + id + '/' + p.encodingId + '/' + (m.image.levels.hi ? 'hi' : 'lo') + '/' + f.id + '.png', 30000)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas'); cv.width = bm.width; cv.height = bm.height; const ctx = cv.getContext('2d'); ctx.drawImage(bm, 0, 0);
    const img = ctx.getImageData(0, 0, cv.width, cv.height), d = img.data, e = p.encoding, lut = new Uint8ClampedArray(256 * 4);
    for (let b = e.min; b <= e.max; b++) {
      const t = (b - 1) / 254, v = e.transform === 'sqrt' ? e.lo + (t * Math.sqrt(e.hi - e.lo)) ** 2 : e.lo + t * (e.hi - e.lo); let c = null;
      for (const [pv, hex, a] of p.palette) if (v >= pv) c = [hex, a];
      if (c && c[1] > 0) { const n = parseInt(c[0].slice(1), 16); lut.set([n >> 16 & 255, n >> 8 & 255, n & 255, Math.round(c[1] * 255)], b * 4); }
    }
    for (let i = 0; i < d.length; i += 4) { const b = d[i] * 4; d[i] = lut[b]; d[i + 1] = lut[b + 1]; d[i + 2] = lut[b + 2]; d[i + 3] = lut[b + 3]; }
    ctx.putImageData(img, 0, 0);
    const [[w, n], , [e2, s]] = m.image.coordinates;
    return { canvas: cv, bounds: [w, s, e2, n], time: Date.parse(f.time) };
  }
  async function snapshot(id) {
    const p = PRODUCTS[id]; let r;
    if (p.via === 'direct') { const fr = await listFrames(id, 6); r = await decodeFile(fr[fr.length - 1].id); }
    else r = await framesCanvas(id);
    const [w, s, e, n] = r.bounds;
    return { tiles: pieces(r.canvas, r.bounds), coordinates: [[w, n], [e, n], [e, s], [w, s]], meta: { valid: r.time, source: 'aws', product: id } };
  }
  /* Legend rows in display units: precipitation in inches; reflectivity in dBZ. */
  function legend(id, manifestProduct) {
    if (PRODUCTS[id] && PRODUCTS[id].via === 'direct') return { label: PRODUCTS[id].label, unit: 'in', stops: RAIN_IN };
    const p = manifestProduct; if (!p) return null;
    const conv = p.quantity === 'rate' || p.quantity === 'depth' ? v => Math.round(v / 25.4 * 100) / 100 : v => v;
    return { label: PRODUCTS[id] ? PRODUCTS[id].label : p.label, unit: p.quantity === 'rate' ? 'in/h' : p.quantity === 'depth' ? 'in' : p.units, stops: (p.palette || []).filter(x => x[2] > 0).map(x => [conv(x[0]), x[1]]) };
  }
  NS.MRMS = { PRODUCTS, RAIN_IN, ATTRIBUTION, BUCKET, listFrames, decodeFile, image, snapshot, legend, framesBase };
})();
