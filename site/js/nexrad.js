/* NEXRAD Level 3 for the Live Map: single-site radar (WSR-88D super-res base reflectivity N0B, base velocity N0G,
   correlation coefficient N0C, differential reflectivity N0X; TDWR TZ0 / TV0), read straight from the public
   Unidata/NOAA Open Data bucket on AWS (unidata-nexrad-level3, open CORS, no key). Station status: api.weather.gov.
   The decoder (bzip2, Level 3 parser, colour scales) is ported verbatim from Project Sentinel
   (src/app/utils/bzip2.js, nexradLevel3.js, radarSweep.js; src/app/api/nexradLevel3.js) so both apps decode and colour
   scans the same way. Graphics Studio adds a CPU rasterizer (scan → Web Mercator image for a Mapbox image source).
   Nothing is invented: a station with no recent scan, or an unsupported product, reports that instead of drawing. */
(function () {
/* ---- ported: bzip2.js ---- */
/**
 * bzip2.js
 * Minimal bzip2 decompressor on Uint8Array, for NEXRAD Level 3 products
 * whose symbology block is bzip2-compressed (e.g. N0B, TZ0). The npm
 * decoders (seek-bzip) depend on Node's Buffer, so this keeps radar decoding
 * dependency-free in the browser. Block CRCs are not verified.
 */

const MAX_GROUPS = 6;
const MAX_ALPHA = 258;
const MAX_CODE_LEN = 20;

class BitReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0; // byte position
    this.bit = 0; // bits consumed in current byte
  }

  read(n) {
    let v = 0;
    while (n > 0) {
      if (this.pos >= this.bytes.length) throw new Error('bzip2: unexpected end of data');
      const avail = 8 - this.bit;
      const take = Math.min(n, avail);
      const byte = this.bytes[this.pos];
      v = (v << take) | ((byte >> (avail - take)) & ((1 << take) - 1));
      this.bit += take;
      if (this.bit === 8) { this.bit = 0; this.pos += 1; }
      n -= take;
    }
    return v >>> 0;
  }
}

/** Canonical Huffman table → { limit, base, perm, minLen } for fast decoding. */
function buildTable(lengths, alphaSize) {
  let minLen = MAX_CODE_LEN;
  let maxLen = 0;
  for (let i = 0; i < alphaSize; i++) {
    if (lengths[i] > maxLen) maxLen = lengths[i];
    if (lengths[i] < minLen) minLen = lengths[i];
  }
  const perm = new Int32Array(MAX_ALPHA);
  let pp = 0;
  for (let len = minLen; len <= maxLen; len++) {
    for (let s = 0; s < alphaSize; s++) if (lengths[s] === len) perm[pp++] = s;
  }
  const count = new Int32Array(MAX_CODE_LEN + 2);
  for (let i = 0; i < alphaSize; i++) count[lengths[i]] += 1;
  const limit = new Int32Array(MAX_CODE_LEN + 2).fill(-1);
  const base = new Int32Array(MAX_CODE_LEN + 2);
  let code = 0;
  let idx = 0;
  for (let len = minLen; len <= maxLen; len++) {
    base[len] = idx - code; // perm index = code + base[len]
    code += count[len];
    idx += count[len];
    limit[len] = code - 1;
    code <<= 1;
  }
  return { limit, base, perm, minLen, maxLen };
}

function decodeSymbol(br, t) {
  let len = t.minLen;
  let code = br.read(len);
  while (len <= t.maxLen) {
    if (code <= t.limit[len]) return t.perm[code + t.base[len]];
    code = (code << 1) | br.read(1);
    len += 1;
  }
  throw new Error('bzip2: bad Huffman code');
}

function decodeBlock(br, blockSizeMax, out) {
  br.read(32); // block CRC
  if (br.read(1)) throw new Error('bzip2: randomised blocks are not supported');
  const origPtr = br.read(24);

  // Symbol map: which byte values are used
  const used = br.read(16);
  const seqToUnseq = [];
  for (let i = 0; i < 16; i++) {
    if (used & (0x8000 >> i)) {
      const bits = br.read(16);
      for (let j = 0; j < 16; j++) if (bits & (0x8000 >> j)) seqToUnseq.push(i * 16 + j);
    }
  }
  if (!seqToUnseq.length) throw new Error('bzip2: empty symbol map');
  const alphaSize = seqToUnseq.length + 2;

  const nGroups = br.read(3);
  if (nGroups < 2 || nGroups > MAX_GROUPS) throw new Error('bzip2: bad group count');
  const nSelectors = br.read(15);
  if (!nSelectors) throw new Error('bzip2: no selectors');

  // Selectors are MTF-coded unary values
  const mtfGroups = [0, 1, 2, 3, 4, 5].slice(0, nGroups);
  const selectors = new Uint8Array(nSelectors);
  for (let i = 0; i < nSelectors; i++) {
    let j = 0;
    while (br.read(1)) {
      j += 1;
      if (j >= nGroups) throw new Error('bzip2: bad selector');
    }
    const v = mtfGroups[j];
    mtfGroups.splice(j, 1);
    mtfGroups.unshift(v);
    selectors[i] = v;
  }

  // Delta-coded code lengths per group
  const tables = [];
  for (let g = 0; g < nGroups; g++) {
    const lengths = new Uint8Array(MAX_ALPHA);
    let len = br.read(5);
    for (let s = 0; s < alphaSize; s++) {
      for (;;) {
        if (len < 1 || len > MAX_CODE_LEN) throw new Error('bzip2: bad code length');
        if (!br.read(1)) break;
        len += br.read(1) ? -1 : 1;
      }
      lengths[s] = len;
    }
    tables.push(buildTable(lengths, alphaSize));
  }

  // Huffman → MTF/RLE2 → bytes (pre-BWT)
  const mtf = seqToUnseq.slice();
  const tt = new Uint32Array(blockSizeMax);
  const counts = new Int32Array(256);
  const EOB = alphaSize - 1;
  let count = 0;
  let groupIdx = 0;
  let groupPos = 0;
  let table = null;
  let runLen = 0;
  let runBit = 1;

  for (;;) {
    if (groupPos === 0) {
      if (groupIdx >= nSelectors) throw new Error('bzip2: ran out of selectors');
      table = tables[selectors[groupIdx++]];
      groupPos = 50;
    }
    groupPos -= 1;
    const sym = decodeSymbol(br, table);

    if (sym <= 1) { // RUNA / RUNB
      runLen += (sym + 1) * runBit;
      runBit <<= 1;
      continue;
    }
    if (runLen) {
      const b = mtf[0];
      if (count + runLen > blockSizeMax) throw new Error('bzip2: block overflow');
      counts[b] += runLen;
      while (runLen--) tt[count++] = b;
      runLen = 0;
      runBit = 1;
    }
    if (sym === EOB) break;

    const k = sym - 1;
    const b = mtf[k];
    mtf.splice(k, 1);
    mtf.unshift(b);
    if (count >= blockSizeMax) throw new Error('bzip2: block overflow');
    counts[b] += 1;
    tt[count++] = b;
  }
  if (origPtr >= count) throw new Error('bzip2: bad BWT origin');

  // Inverse BWT: tt[] low byte = symbol, high bits = next index
  const cum = new Int32Array(256);
  for (let i = 0, sum = 0; i < 256; i++) { cum[i] = sum; sum += counts[i]; }
  for (let i = 0; i < count; i++) {
    const b = tt[i] & 0xff;
    tt[cum[b]++] |= i << 8;
  }

  // Walk the chain and undo the initial RLE1 (4 equal bytes + repeat count)
  let pos = tt[origPtr] >>> 8;
  let last = -1;
  let run = 0;
  for (let i = 0; i < count; i++) {
    const entry = tt[pos];
    const b = entry & 0xff;
    pos = entry >>> 8;
    if (run === 4) {
      for (let r = 0; r < b; r++) out.push(last);
      run = 0;
      last = -1;
      continue;
    }
    if (b === last) run += 1;
    else { run = 1; last = b; }
    out.push(b);
  }
}

/** Growable byte buffer */
class ByteSink {
  constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.length = 0; }
  push(b) {
    if (this.length === this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.length++] = b;
  }
  bytes() { return this.buf.subarray(0, this.length); }
}

/**
 * Decompress a bzip2 stream (one or more concatenated streams).
 * @param {Uint8Array} input
 * @returns {Uint8Array}
 */
function bunzip2(input) {
  const br = new BitReader(input);
  const out = new ByteSink(input.length * 4);
  for (;;) {
    if (br.read(8) !== 0x42 || br.read(8) !== 0x5a || br.read(8) !== 0x68) throw new Error('bzip2: bad stream header');
    const level = br.read(8) - 0x30;
    if (level < 1 || level > 9) throw new Error('bzip2: bad block size');
    const blockSizeMax = level * 100000;
    for (;;) {
      const hi = br.read(24);
      const lo = br.read(24);
      if (hi === 0x314159 && lo === 0x265359) { decodeBlock(br, blockSizeMax, out); continue; }
      if (hi === 0x177245 && lo === 0x385090) { br.read(32); break; } // end of stream + combined CRC
      throw new Error('bzip2: bad block signature');
    }
    // Byte-align, then look for another concatenated stream
    if (br.bit) { br.bit = 0; br.pos += 1; }
    if (br.pos + 4 > input.length || input[br.pos] !== 0x42 || input[br.pos + 1] !== 0x5a) break;
  }
  return out.bytes();
}

/* ---- ported: nexradLevel3.js (decoder) ---- */
/**
 * nexradLevel3.js
 * Decoder for the NEXRAD Level 3 digital radial products used by the Radar
 * Site layer (NOAA/NWS ICD 2620001). WSR-88D: base reflectivity (N0B, 153),
 * base velocity (N0G, 154), differential reflectivity (N0X, 159) and
 * correlation coefficient (N0C, 161). TDWR: base reflectivity (TZ0, 180)
 * and base velocity (TV0, 182). All carry a bzip2-compressed symbology block
 * holding one Digital Radial Data Array packet (code 16): one byte per range
 * gate per radial.
 *
 * Data levels: 0 = below threshold, 1 = range folded, 2..255 map linearly
 * to the product's value (dBZ, m/s, dB or unitless CC). Reflectivity and
 * velocity give it as (minimum, increment) ×10 threshold halfwords; the
 * dual-pol products as float scale and offset: value = (level − offset) / scale.
 */



/** Range-gate size (km) per supported product code */
const GATE_KM = { 56: 1, 134: 1, 135: 1, 165: 0.25, 153: 0.25, 154: 0.25, 159: 0.25, 161: 0.25, 180: 0.15, 182: 0.15, 170: 0.25, 172: 0.25, 173: 0.25, 176: 0.25 };   // + DPR precipitation rate (176, generic radial)   // Graphics Studio: + digital rainfall DAA (170), DTA (172), DU3 (173)
/** Dual-pol products: threshold halfwords 31–34 hold float scale and offset. */
const SCALE_OFFSET = new Set([159, 161, 170, 172, 173]);

// Offsets from the start of the message header (ICD Figure 3-6)
const MSG_HEADER_BYTES = 18;
const PDB_BYTES = 102;
const OFF = {
  lat: 20, lon: 24, height: 28, productCode: 30, vcp: 34,
  volDate: 40, volTime: 42, elevAngle: 58,
  thresholdMin: 60, thresholdInc: 62, thresholdLevels: 64,
  compression: 100, uncompressedSize: 102, symbologyOffset: 108,
};

/** Find the message header after the WMO/AWIPS text header (starts with the 2-byte product code). */
function findMessageStart(bytes) {
  // WMO header lines end in \r\r\n; the binary message follows the second one.
  let lines = 0;
  for (let i = 0; i < Math.min(bytes.length - 2, 64); i++) {
    if (bytes[i] === 0x0d && bytes[i + 1] === 0x0d && bytes[i + 2] === 0x0a) {
      lines += 1;
      i += 2;
      if (lines === 2) return i + 1;
    }
  }
  return 0; // no text header
}

/** Julian day (1 = 1 Jan 1970) + seconds after midnight → ms since epoch. */
function nexradTime(julianDay, seconds) {
  return Date.UTC(1970, 0, 1) + (julianDay - 1) * 86400000 + seconds * 1000;
}

/**
 * Parse a Level 3 N0B / N0G / N0X / N0C / TZ0 / TV0 product.
 * @param {ArrayBuffer|Uint8Array} input  raw file bytes
 * @returns {{
 *   productCode: number, lat: number, lon: number, heightFt: number, vcp: number,
 *   elevation: number, time: number,
 *   gateKm: number, firstGate: number, gates: number,
 *   radials: { start: number, width: number, data: Uint8Array }[],
 *   valueMin: number, valueInc: number,  value at level 2, value per level
 * }}
 */
function parseLevel3(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const m = findMessageStart(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset + m, bytes.length - m);

  const productCode = view.getInt16(OFF.productCode);
  const gateKm = GATE_KM[productCode];
  if (!gateKm) throw new Error(`Unsupported Level 3 product code ${productCode}`);
  if (view.getInt16(MSG_HEADER_BYTES) !== -1) throw new Error('Level 3: missing product description block');

  const header = {
    productCode,
    lat: view.getInt32(OFF.lat) / 1000,
    lon: view.getInt32(OFF.lon) / 1000,
    heightFt: view.getInt16(OFF.height),
    vcp: view.getInt16(OFF.vcp),
    elevation: view.getInt16(OFF.elevAngle) / 10,
    time: nexradTime(view.getInt16(OFF.volDate), view.getInt32(OFF.volTime)),
    gateKm,
  };
  if (productCode === 56) { header.levelValues = rleLevels(view); header.rleSpecial = {}; for (let i = 0; i < 16; i++) { const hw = view.getUint16(OFF.thresholdMin + i * 2); if (hw & 0x8000) header.rleSpecial[i] = (hw & 0xff) === 3 ? 1 : 0; } }   // SRV: 16 data levels, thresholds in knots
  else if (productCode === 134) header.levelValues = vilLevels(view);
  else if (productCode === 135) { header.valueMin = 0; header.valueInc = 1; header.mask = view.getInt16(OFF.thresholdMin) || 0x7f; }   // EET: kft, top bit = "topped" flag
  else if (productCode === 165) header.categorical = true;
  if (header.levelValues || header.categorical || productCode === 135) { /* scaling set above */ }
  else if (SCALE_OFFSET.has(productCode)) {
    const scale = view.getFloat32(OFF.thresholdMin);
    const offset = view.getFloat32(OFF.thresholdMin + 4);
    header.valueMin = (2 - offset) / scale;
    header.valueInc = 1 / scale;
  } else {
    header.valueMin = view.getInt16(OFF.thresholdMin) / 10;
    header.valueInc = view.getInt16(OFF.thresholdInc) / 10;
  }

  // Symbology block: bzip2-compressed (p8 = 1) or raw, starting right after the PDB.
  const compressed = view.getInt16(OFF.compression) === 1;
  const symStart = m + MSG_HEADER_BYTES + PDB_BYTES;
  let sym;
  if (compressed) {
    sym = bunzip2(bytes.subarray(symStart));
  } else {
    const offHalfwords = view.getInt32(OFF.symbologyOffset);
    if (!offHalfwords) throw new Error('Level 3: no symbology block');
    sym = bytes.subarray(m + offHalfwords * 2);
  }
  const sv = new DataView(sym.buffer, sym.byteOffset, sym.byteLength);

  // Symbology header: divider, block id, length(4), layers, layer divider, layer length(4)
  if (sv.getInt16(0) !== -1 || sv.getInt16(2) !== 1) throw new Error('Level 3: bad symbology block');
  let p = 16;
  // Graphics Studio: rainfall products put text / other packets before the radial packet; skip them (length in bytes at +2).
  // A rainfall product with nothing to show is only a text packet ("No precipitation detected …"): a valid, empty scan.
  while (p + 4 <= sv.byteLength && sv.getUint16(p) !== 16 && sv.getUint16(p) !== 28 && sv.getUint16(p) !== 0xAF1F && sv.getInt16(p) !== -1) p += 4 + sv.getUint16(p + 2);
  if (p + 14 > sv.byteLength || sv.getInt16(p) === -1) {
    if (header.productCode >= 170 && header.productCode <= 173) return { ...header, firstGate: 0, gates: 0, radials: [], noPrecip: true };
    throw new Error('Level 3: no radial data');
  }
  const packetCode = sv.getUint16(p);
  if (packetCode === 28 && header.productCode === 176) return parseGenericRadial(sv, p, header);
  if (packetCode === 0xAF1F) return parseRleRadial(sv, p, header);
  if (packetCode !== 16) throw new Error(`Level 3: unsupported packet code ${packetCode}`);
  const firstGate = sv.getInt16(p + 2);
  const gates = sv.getInt16(p + 4);
  const nRadials = sv.getInt16(p + 12);
  p += 14;

  const radials = new Array(nRadials);
  for (let r = 0; r < nRadials; r++) {
    const len = sv.getInt16(p);
    const start = sv.getInt16(p + 2) / 10;
    const width = sv.getInt16(p + 4) / 10;
    p += 6;
    const raw = sym.subarray(p, p + Math.min(len, gates));
    radials[r] = { start, width, data: header.mask ? raw.map(b => b & header.mask) : raw };
    p += len + (len % 2); // radials are padded to a halfword
  }

  return { ...header, firstGate, gates, radials };
}

/* Graphics Studio: DPR (176) Digital Precipitation Rate is a "generic radial" product (packet 28, XDR-encoded): per radial,
   azimuth / elevation / width (float), bin count, an attributes string ("type = ushort; Unit = inches/hour"), then the bins
   as 32-bit values in thousandths of an inch per hour. Converted to the same 8-bit radial form as the other products:
   level 0 = no rain, level 2 + n = n × 0.02 in/h (capped at 5 in/h). Layout checked against live KTBW files. */
const RATE_STEP = 0.02;
function parseGenericRadial(sv, p, header) {
  const str = o => { const n = sv.getInt32(o); return o + 4 + ((n + 3) & ~3); };
  // Find the radial component by its signature (more robust than walking every header field): bin size (m), range of
  // the first bin (m), parameter count 0, then the radial count twice (count + XDR array length).
  let o = -1;
  for (let q = p + 8; q + 20 <= sv.byteLength && q < p + 4096; q += 4) {
    const bin = sv.getFloat32(q), first = sv.getFloat32(q + 4), n1 = sv.getInt32(q + 12);
    if (bin >= 50 && bin <= 2000 && first >= 0 && first <= bin && sv.getInt32(q + 8) === 0 && n1 >= 100 && n1 <= 1000 && sv.getInt32(q + 16) === n1) { o = q; break; }
  }
  if (o < 0) throw new Error('Level 3 DPR: radial component not found');
  const binKm = sv.getFloat32(o) / 1000, firstKm = sv.getFloat32(o + 4) / 1000; o += 12;
  const nRad = sv.getInt32(o); o += 8;         // radial count (twice: count + XDR array length)
  const radials = new Array(nRad); let gates = 0;
  for (let r = 0; r < nRad; r++) {
    const az = sv.getFloat32(o), width = sv.getFloat32(o + 8); o += 12;
    const nb = sv.getInt32(o); o += 4; o = str(o);
    const n = sv.getInt32(o); o += 4; gates = Math.max(gates, n);
    const data = new Uint8Array(n);
    for (let k = 0; k < n; k++) { const v = sv.getInt32(o + k * 4); data[k] = v <= 0 ? 0 : Math.min(255, 2 + Math.round(v / 1000 / RATE_STEP)); }
    o += n * 4; radials[r] = { start: az, width: width || 1, data };
    if (nb !== n) throw new Error('Level 3 DPR: bin count mismatch');
  }
  return { ...header, gateKm: binKm || 0.25, firstGate: Math.round((firstKm - binKm / 2) / (binKm || 0.25)), gates, radials, valueMin: 0, valueInc: RATE_STEP };
}

/* Graphics Studio: older 16-level products (N0S storm-relative velocity) use the run-length radial packet (0xAF1F):
   per radial a halfword count, start angle and width (tenths of a degree), then bytes of (run << 4 | colour level).
   Levels map through the 16 threshold halfwords: 0x8000 flag = special (2 no data, 3 range folded), else the low byte is
   the value with 0x0100 = negative (knots for SRV). Converted to the 8-bit radial form: level 0 no data, 1 range folded,
   2 + i the i-th threshold (value in m/s in levelValues). Layout checked against live KTLX N0S files. */
function rleLevels(view) {
  const vals = new Float64Array(256).fill(NaN);
  for (let i = 0; i < 16; i++) {
    const hw = view.getUint16(OFF.thresholdMin + i * 2);
    if (hw & 0x8000) continue;
    const kt = (hw & 0xff) * (hw & 0x0100 ? -1 : 1);
    vals[2 + i] = kt / 1.94384;
  }
  return vals;
}
function parseRleRadial(sv, p, header) {
  const firstGate = sv.getInt16(p + 2), gates = sv.getInt16(p + 4), nRadials = sv.getInt16(p + 12);
  // special levels: which colour index is "no data" / "range folded"
  const special = header.rleSpecial || {};
  let o = p + 14; const radials = new Array(nRadials);
  for (let r = 0; r < nRadials; r++) {
    const nHalf = sv.getInt16(o), start = sv.getInt16(o + 2) / 10, width = sv.getInt16(o + 4) / 10; o += 6;
    const data = new Uint8Array(gates); let g = 0;
    for (let k = 0; k < nHalf * 2 && g < gates; k++) {
      const b = sv.getUint8(o + k), run = b >> 4, c = b & 15;
      const lvl = special[c] != null ? special[c] : Number.isFinite(header.levelValues[2 + c]) ? 2 + c : 0;
      for (let q = 0; q < run && g < gates; q++) data[g++] = lvl;
    }
    o += nHalf * 2; radials[r] = { start, width, data };
  }
  return { ...header, firstGate, gates, radials };
}
/* DVL (134) digital VIL: linear below a log start level, logarithmic above; scale / offset as NEXRAD 16-bit floats in the
   threshold halfwords (linear scale, linear offset, log start, log scale, log offset). kg/m². */
function f16(hw) { const sgn = hw & 0x8000 ? -1 : 1, e = (hw >> 10) & 31, f = hw & 1023; return e === 0 ? sgn * 2 * (f / 1024) : sgn * Math.pow(2, e - 16) * (1 + f / 1024); }
function vilLevels(view) {
  const T = i => view.getUint16(OFF.thresholdMin + i * 2);
  const linS = f16(T(0)), linO = f16(T(1)), logStart = T(2), logS = f16(T(3)), logO = f16(T(4));
  const vals = new Float64Array(256).fill(NaN);
  for (let l = 2; l < 255; l++) vals[l] = l < logStart ? (l - linO) / linS : Math.exp((l - logO) / logS);
  return vals;
}

/** Product value (dBZ, m/s, dB, CC) for a data level (null for below-threshold / range-folded). */
function levelToValue(level, scan) {
  if (scan.levelValues) { const v = scan.levelValues[level]; return Number.isFinite(v) ? v : null; }
  if (level < 2) return null;
  return scan.valueMin + (level - 2) * scan.valueInc;
}

/* ---- ported: radarSweep.js (colour scales, sweep) ---- */
/**
 * radarSweep.js
 * Packs one decoded Level 3 radial scan (nexradLevel3.js) into the compact
 * GPU form drawn by radarSweepLayer.js: one byte per gate per radial, an
 * azimuth → radial lookup, and a data level → colour palette (picked by the
 * scan's product: reflectivity, velocity, correlation coefficient or ZDR). The GPU then
 * resolves each map pixel to (azimuth, ground range) from the radar, so every
 * gate draws as a true polar cell — an arc segment of a ring around the
 * station, its sides along the beam — rather than a north-up pixel.
 */



/** NWS base reflectivity scale: [dBZ, hex]; each colour holds until the next step. */
const REFLECTIVITY_SCALE = [
  [5, '#04e9e7'],
  [10, '#019ff4'],
  [15, '#0300f4'],
  [20, '#02fd02'],
  [25, '#01c501'],
  [30, '#008e00'],
  [35, '#fdf802'],
  [40, '#e5bc00'],
  [45, '#fd9500'],
  [50, '#fd0000'],
  [55, '#d40000'],
  [60, '#bc0000'],
  [65, '#f800fd'],
  [70, '#9854c6'],
  [75, '#fdfdfd'],
];

/** "Reflectivity Gates" L/H handles: 0 … 70 (70 reads "70+"), move by 1 and snap to the nearest 10 within SNAP_DBZ. */
const DBZ_MAX = 70;
const SNAP_DBZ = 2;
function snapDbz(value) {
  const v = Math.min(DBZ_MAX, Math.max(0, Math.round(Number(value) || 0)));
  const ten = Math.round(v / 10) * 10;
  return Math.abs(v - ten) <= SNAP_DBZ ? ten : v;
}

const EARTH_KM = 6371.0088;
const DEG = Math.PI / 180;
const AZ_STEPS = 3600; // 0.1° azimuth lookup

/** Base velocity, m/s (negative = toward the radar): greens inbound, reds outbound, gray near zero. Blended between stops. */
const VELOCITY_SCALE = [
  [-40, '#b4ffb4'],
  [-30, '#00ff00'],
  [-18, '#00bb00'],
  [-8, '#006e00'],
  [-1, '#3c4d3c'],
  [1, '#4d3c3c'],
  [8, '#6e0000'],
  [18, '#bb0000'],
  [30, '#ff0000'],
  [40, '#ffb4b4'],
];
const RANGE_FOLDED = '#7d2fbf';

/** Correlation coefficient (unitless): low (debris, non-weather) cool, ~1 (pure rain/snow) warm. Blended between stops. */
const CC_SCALE = [
  [0.2, '#0c0c4a'],
  [0.45, '#1e2ad2'],
  [0.65, '#2f9ed6'],
  [0.75, '#2bc46a'],
  [0.85, '#c8d200'],
  [0.9, '#ffa000'],
  [0.95, '#ff2a00'],
  [0.98, '#b40000'],
  [1.0, '#ff8cf0'],
  [1.05, '#ffffff'],
];

/** Differential reflectivity, dB. Blended between stops. */
const ZDR_SCALE = [
  [-4, '#303030'],
  [-1, '#8c8c8c'],
  [0, '#d2d2d2'],
  [0.5, '#2828a8'],
  [1, '#3c8cff'],
  [1.5, '#00c8c8'],
  [2, '#00c000'],
  [2.5, '#f0f000'],
  [3, '#ff9600'],
  [4, '#ff0000'],
  [5, '#b40050'],
  [6, '#ff9cff'],
  [8, '#ffffff'],
];

/** Product code → how its values are coloured. */
/** Graphics Studio: rainfall bins in hundredths of an inch (DAA / DU3 / DTA), same colours as the MRMS rainfall scale (js/mrms.js). */
const RAIN_SCALE = [[1, '#9be59c'], [10, '#3cb94a'], [25, '#16772a'], [50, '#f3f03b'], [75, '#f2c02d'], [100, '#f28c28'], [150, '#e63d27'],
  [200, '#b0102b'], [300, '#e23fe0'], [400, '#9a3fe6'], [600, '#5b4ae6'], [800, '#c9c8ff'], [1000, '#ffffff']];
const RATE_SCALE = [[0.01, '#9be59c'], [0.05, '#3cb94a'], [0.1, '#16772a'], [0.25, '#f3f03b'], [0.5, '#f2c02d'], [0.75, '#f28c28'], [1, '#e63d27'], [1.5, '#b0102b'], [2, '#e23fe0'], [3, '#9a3fe6'], [4, '#ffffff']];
/* Echo tops (kft), VIL (kg/m²) and hydrometeor classes (Level 3 N0H codes 10-150). */
const TOPS_SCALE = [[5, '#7a7a7a'], [10, '#04e9e7'], [15, '#019ff4'], [20, '#0300f4'], [25, '#02fd02'], [30, '#01c501'], [35, '#008e00'], [40, '#fdf802'], [45, '#e5bc00'], [50, '#fd9500'], [55, '#fd0000'], [60, '#bc0000'], [65, '#f800fd'], [70, '#ffffff']];
const VIL_SCALE = [[0.5, '#5f5f5f'], [2, '#04e9e7'], [5, '#019ff4'], [10, '#02fd02'], [15, '#008e00'], [20, '#fdf802'], [30, '#fd9500'], [40, '#fd0000'], [50, '#bc0000'], [60, '#f800fd'], [70, '#ffffff']];
const HC_CLASSES = [[10, '#9c9c9c', 'Biological'], [20, '#5e5e5e', 'Ground clutter'], [30, '#9fe6ff', 'Ice crystals'], [40, '#5a8cff', 'Dry snow'], [50, '#2f3bd1', 'Wet snow'],
  [60, '#7fd87f', 'Rain'], [70, '#118a2c', 'Heavy rain'], [80, '#f3f03b', 'Big drops'], [90, '#f2a12d', 'Graupel'], [100, '#e63d27', 'Hail and rain'], [110, '#b0102b', 'Large hail'], [120, '#e23fe0', 'Giant hail'], [140, '#6b4a8f', 'Unknown'], [150, RANGE_FOLDED, 'Range folded']];
const PRODUCT_COLORS = {
  56: { scale: VELOCITY_SCALE, rangeFolded: RANGE_FOLDED },
  134: { scale: VIL_SCALE, stepped: true },
  135: { scale: TOPS_SCALE, stepped: true },
  165: { categories: HC_CLASSES },
  176: { scale: RATE_SCALE, stepped: true },
  170: { scale: RAIN_SCALE, stepped: true },
  172: { scale: RAIN_SCALE, stepped: true },
  173: { scale: RAIN_SCALE, stepped: true },
  153: { scale: REFLECTIVITY_SCALE, stepped: true },
  180: { scale: REFLECTIVITY_SCALE, stepped: true },
  154: { scale: VELOCITY_SCALE, rangeFolded: RANGE_FOLDED },
  182: { scale: VELOCITY_SCALE, rangeFolded: RANGE_FOLDED },
  161: { scale: CC_SCALE },
  159: { scale: ZDR_SCALE },
};

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Colour of a value: stepped (each colour holds until the next stop; none below the first) or blended (clamped at the ends). */
function colorAt(stops, value, stepped) {
  if (stepped) {
    let c = null;
    for (const [threshold, color] of stops) if (value >= threshold) c = color;
    return c;
  }
  if (value <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [v1, c1] = stops[i];
    if (value <= v1) {
      const [v0, c0] = stops[i - 1];
      const t = (value - v0) / (v1 - v0);
      return c0.map((x, k) => Math.round(x + (c1[k] - x) * t));
    }
  }
  return stops[stops.length - 1][1];
}

/** 256 × RGBA bytes: data level → colour (transparent for no data, and below 5 dBZ on reflectivity). */
function levelPalette(scan) {
  const out = new Uint8Array(256 * 4);
  const spec = PRODUCT_COLORS[scan.productCode] ?? PRODUCT_COLORS[153];
  if (spec.categories) { spec.categories.forEach(([lv, hex]) => out.set([...hexToRgb(hex), 255], lv * 4)); return out; }
  const rgb = spec.scale.map(([v, hex]) => [v, hexToRgb(hex)]);
  if (spec.rangeFolded) out.set([...hexToRgb(spec.rangeFolded), 255], 4);
  for (let level = 2; level < 256; level++) {
    const c = colorAt(rgb, levelToValue(level, scan), spec.stepped);
    if (c) out.set([c[0], c[1], c[2], 255], level * 4);
  }
  return out;
}

/** Azimuth bucket (0.1°) → radial index + 1 (0 where no radial covers it). */
function azimuthIndex(radials) {
  const idx = new Uint16Array(AZ_STEPS);
  radials.forEach((r, i) => {
    const from = Math.round(r.start * 10);
    const steps = Math.max(1, Math.round(r.width * 10));
    for (let k = 0; k < steps; k++) idx[(((from + k) % AZ_STEPS) + AZ_STEPS) % AZ_STEPS] = i + 1;
  });
  return idx;
}

/**
 * Bounding box (degrees) of the scan's coverage circle on the sphere.
 * @returns {{ west: number, east: number, north: number, south: number }}
 */
function scanBounds(scan) {
  const d = ((scan.firstGate + scan.gates) * scan.gateKm) / EARTH_KM; // angular range
  const lat0 = scan.lat * DEG;
  const dLat = d / DEG;
  // Widest longitude reached by a circle of angular radius d around lat0
  const s = Math.sin(d) / Math.cos(lat0);
  const dLon = (s >= 1 ? Math.PI : Math.asin(s)) / DEG;
  return { west: scan.lon - dLon, east: scan.lon + dLon, north: scan.lat + dLat, south: scan.lat - dLat };
}

/**
 * Scan → GPU sweep.
 * @param {ReturnType<typeof parseLevel3>} scan
 * @returns {{ lat: number, lon: number, gateKm: number, firstGate: number, gates: number,
 *   radialCount: number, data: Uint8Array, azIndex: Uint16Array, palette: Uint8Array,
 *   valueMin: number, valueInc: number, bounds: ReturnType<typeof scanBounds> }}
 */
function buildSweep(scan) {
  const { radials, gates } = scan;
  const data = new Uint8Array(radials.length * gates);
  radials.forEach((r, i) => data.set(r.data.subarray(0, gates), i * gates));
  return {
    lat: scan.lat,
    lon: scan.lon,
    gateKm: scan.gateKm,
    firstGate: scan.firstGate,
    gates,
    radialCount: radials.length,
    data,
    azIndex: azimuthIndex(radials),
    palette: levelPalette(scan),
    valueMin: scan.valueMin, // level → value, for the "Reflectivity Gates" filter
    valueInc: scan.valueInc,
    bounds: scanBounds(scan),
  };
}

/**
 * Level 3 bytes → scan header fields + GPU sweep.
 * @returns {{ scan: object, sweep: ReturnType<typeof buildSweep> }}
 */
function decodeSweep(buffer) {
  const scan = parseLevel3(buffer);
  const sweep = buildSweep(scan);
  // Radials stay behind: only header fields cross back to the page.
  const { radials, ...meta } = scan;
  return { scan: { ...meta, radialCount: radials.length }, sweep };
}

/* ---------------------------------------------------------------- Graphics Studio additions */
const BUCKET = 'https://unidata-nexrad-level3.s3.amazonaws.com';
const NWS_RADAR_STATIONS = 'https://api.weather.gov/radar/stations?stationType=WSR-88D,TDWR';
const LEVEL2_SILENT_MS = 30 * 60 * 1000;
/** Level 3 product per radar type and kind (Sentinel's SITE_PRODUCTS). TDWRs aren't dual-polarization: no CC or ZDR. */
const SITE_PRODUCTS = {
  wsr88d: { srv: { code: 'N0S', label: 'Storm Relative Velocity' }, hhc: { code: 'N0H', label: 'Hydrometeor Classification' }, echoTops: { code: 'EET', label: 'Enhanced Echo Tops' }, vil: { code: 'DVL', label: 'Digital VIL' }, rate: { code: 'DPR', label: 'Digital Precipitation Rate' }, rain1h: { code: 'DAA', label: 'One-Hour Accumulation' }, rain3h: { code: 'DU3', label: 'Three-Hour Accumulation' }, rainTotal: { code: 'DTA', label: 'Storm Total Accumulation' }, reflectivity: { code: 'N0B', label: 'Base Reflectivity' }, velocity: { code: 'N0G', label: 'Base Velocity' }, cc: { code: 'N0C', label: 'Correlation Coefficient' }, zdr: { code: 'N0X', label: 'Differential Reflectivity' } },
  tdwr: { reflectivity: { code: 'TZ0', label: 'TDWR Reflectivity' }, velocity: { code: 'TV0', label: 'TDWR Velocity' } }
};
/* tilt 1-3: the same product from the 2nd-4th elevation angle (N1x / N2x / N3x), WSR-88D N0x products only. */
const siteProduct = (site, kind, tilt) => { const p = (SITE_PRODUCTS[site && site.type] || {})[kind || 'reflectivity'] || null; return p && tilt > 0 && /^N0/.test(p.code) ? { ...p, code: 'N' + tilt + p.code.slice(2) } : p; };
const pad = n => String(n).padStart(2, '0');
const hourPrefix = (site, product, d) => `${site.id.slice(1)}_${product}_${d.getUTCFullYear()}_${pad(d.getUTCMonth() + 1)}_${pad(d.getUTCDate())}_${pad(d.getUTCHours())}_`;
function keyTime(key) { const m = /_(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})$/.exec(key); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null; }
async function getWithTimeout(url, ms, opts) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 20000);
  try { const r = await fetch(url, Object.assign({ signal: ctl.signal }, opts || {})); if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + new URL(url).host); return r; }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'Timed out contacting ' + new URL(url).host : (e.message || 'Network error')); }
  finally { clearTimeout(t); }
}

let stationsP = null, stationsAt = 0;
/** Every WSR-88D and TDWR with its position and whether NWS reports it down. Cached for 10 minutes. */
async function loadStations(force) {
  if (stationsP && !force && Date.now() - stationsAt < 10 * 60000) return stationsP;
  stationsAt = Date.now();
  stationsP = getWithTimeout(NWS_RADAR_STATIONS, 30000, { headers: { Accept: 'application/geo+json' } }).then(r => r.json()).then(fc => {
    const now = Date.now();
    return (fc.features || []).filter(f => f.properties && f.geometry).map(f => {
      const p = f.properties, rda = p.rda && p.rda.properties, last = Date.parse((p.latency && p.latency.levelTwoLastReceivedTime) || '');
      const inoperable = rda && (/inoperable/i.test(rda.operabilityStatus || '') || (rda.status && rda.status !== 'Operate'));
      const silent = rda && p.stationType === 'WSR-88D' && (!Number.isFinite(last) || now - last > LEVEL2_SILENT_MS);
      return { id: p.id, name: p.name, type: p.stationType === 'TDWR' ? 'tdwr' : 'wsr88d', lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], down: !!(inoperable || silent) };
    }).sort((a, b) => a.id.localeCompare(b.id));
  });
  stationsP.catch(() => { stationsP = null; });
  return stationsP;
}
/** Nearest operational WSR-88D to a point (TDWRs only if allowTdwr). */
function nearestStation(stations, lng, lat, allowTdwr) {
  let best = null, bd = Infinity;
  for (const s of stations) {
    if (s.down || (!allowTdwr && s.type !== 'wsr88d')) continue;
    const d = (s.lat - lat) ** 2 + ((s.lon - lng) * Math.cos(lat * Math.PI / 180)) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
/** Scan keys (oldest → newest) for a site's product since sinceMs (searches back hour by hour, at most 4 hours). */
async function listScans(site, kind, sinceMs, now, tilt) {
  const prod = siteProduct(site, kind, tilt); if (!prod) throw new Error(site.id + ' (' + site.type.toUpperCase() + ') does not measure ' + kind);
  now = now || Date.now(); const out = [];
  for (let h = 0; h <= 4; h++) {
    const d = new Date(now - h * 3600000);
    const xml = await (await getWithTimeout(`${BUCKET}/?list-type=2&prefix=${encodeURIComponent(hourPrefix(site, prod.code, d))}`, 20000)).text();
    const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1]);
    out.unshift(...keys.sort());
    const first = out.length ? keyTime(out[0]) : null;
    if (first && first <= sinceMs) break;
    if (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours()) <= sinceMs) break;
  }
  return out.map(k => ({ key: k, time: keyTime(k) })).filter(x => x.time && x.time >= sinceMs - 60000);
}

/* Scan → image in Web Mercator rows over the scan's coverage box: every pixel is resolved to (azimuth, ground range)
   from the radar and coloured with the product's palette (Sentinel's levelPalette). Returns a PNG object URL. */
const SIZE = 1400;
function rasterize(sweep) {
  const b = sweep.bounds, W = SIZE, H = SIZE, D2R = Math.PI / 180;
  const my = lat => Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2)), y0 = my(b.north), y1 = my(b.south);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), px = img.data;
  const la0 = sweep.lat * D2R, sin0 = Math.sin(la0), cos0 = Math.cos(la0), pal = sweep.palette, g0 = sweep.firstGate, gk = sweep.gateKm, G = sweep.gates;
  const cosDl = new Float64Array(W), sinDl = new Float64Array(W);
  for (let x = 0; x < W; x++) { const lon = b.west + (b.east - b.west) * (x + 0.5) / W, dl = (lon - sweep.lon) * D2R; cosDl[x] = Math.cos(dl); sinDl[x] = Math.sin(dl); }
  for (let y = 0; y < H; y++) {
    const lat = (2 * Math.atan(Math.exp(y0 + (y1 - y0) * (y + 0.5) / H)) - Math.PI / 2), sl = Math.sin(lat), cl = Math.cos(lat);
    for (let x = 0; x < W; x++) {
      const cosc = sin0 * sl + cos0 * cl * cosDl[x], km = Math.acos(Math.max(-1, Math.min(1, cosc))) * EARTH_KM, gate = Math.floor(km / gk) - g0;
      if (gate < 0 || gate >= G) continue;
      let az = Math.atan2(sinDl[x] * cl, cos0 * sl - sin0 * cl * cosDl[x]) / D2R; if (az < 0) az += 360;
      const r = sweep.azIndex[Math.floor(az * 10) % AZ_STEPS]; if (!r) continue;
      const lvl = sweep.data[(r - 1) * G + gate], o = lvl * 4; if (!pal[o + 3]) continue;
      const j = (y * W + x) * 4; px[j] = pal[o]; px[j + 1] = pal[o + 1]; px[j + 2] = pal[o + 2]; px[j + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return new Promise((res, rej) => cv.toBlob(bl => bl ? res(URL.createObjectURL(bl)) : rej(new Error('Could not encode the radar image')), 'image/png'));
}
/** Download, decode and rasterize one scan. → { url, coordinates, time, elevation, vcp, productCode } */
const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
async function loadScan(key) {
  const buf = await (await getWithTimeout(`${BUCKET}/${encodeURI(key)}`, 30000)).arrayBuffer();
  const { scan, sweep } = decodeSweep(buf);
  if (scan.noPrecip) {   // "No precipitation detected": nothing to draw, but a valid, current product
    const d = 0.01; return { url: BLANK_PNG, coordinates: [[scan.lon - d, scan.lat + d], [scan.lon + d, scan.lat + d], [scan.lon + d, scan.lat - d], [scan.lon - d, scan.lat - d]], time: scan.time, elevation: scan.elevation, vcp: scan.vcp, productCode: scan.productCode, site: { lat: scan.lat, lon: scan.lon }, noPrecip: true, sweep: null };
  }
  // Drawn as true polar gates on the GPU (js/radarsweep.js); rasterize() remains for anything that needs a plain image.
  const b = sweep.bounds;
  return { sweep, url: null, coordinates: [[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south]], time: scan.time, elevation: scan.elevation, vcp: scan.vcp, productCode: scan.productCode, site: { lat: scan.lat, lon: scan.lon } };
}
/** Legend rows for a site product kind: [[value, colour], …] and unit. */
const LEGENDS = {
  reflectivity: { unit: 'dBZ', stops: REFLECTIVITY_SCALE, stepped: true },
  velocity: { unit: 'kt', stops: VELOCITY_SCALE.map(([v, c]) => [Math.round(v * 1.94384), c]) },   // m/s → kt for the legend labels only
  cc: { unit: 'CC', stops: CC_SCALE },
  zdr: { unit: 'dB', stops: ZDR_SCALE },
  rate: { unit: 'in/h', stops: RATE_SCALE, stepped: true },
  srv: { unit: 'kt', stops: VELOCITY_SCALE.map(([v, c]) => [Math.round(v * 1.94384), c]) },
  echoTops: { unit: 'kft', stops: TOPS_SCALE, stepped: true },
  vil: { unit: 'kg/m²', stops: VIL_SCALE, stepped: true },
  hhc: { unit: '', categories: HC_CLASSES.filter(c => c[0] >= 30 && c[0] <= 120).map(([, c, l]) => [l, c]) },
  rain1h: { unit: 'in', stops: RAIN_SCALE.map(([v, c]) => [v / 100, c]), stepped: true },
  rain3h: { unit: 'in', stops: RAIN_SCALE.map(([v, c]) => [v / 100, c]), stepped: true },
  rainTotal: { unit: 'in', stops: RAIN_SCALE.map(([v, c]) => [v / 100, c]), stepped: true }
};

window.NS = window.NS || {};
NS.Nexrad = { rasterize, SITE_PRODUCTS, siteProduct, loadStations, nearestStation, listScans, loadScan, keyTime, parseLevel3, decodeSweep, bunzip2, LEGENDS,
  REFLECTIVITY_SCALE, VELOCITY_SCALE, CC_SCALE, ZDR_SCALE, ATTRIBUTION: 'Radar: NOAA NEXRAD Level 3 (Unidata / NOAA Open Data on AWS)' };
})();
