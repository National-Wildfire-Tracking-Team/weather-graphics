// GENERATED from site/js/grib2.js by tests/sync-model-render.sh: do not edit here.
const module = { exports: {} };
/* Minimal GRIB2 decoder for one message (one field), enough for the NOAA HRRR and GFS files on AWS Open Data.
   Supports: grid templates 3.0 (regular lat/lon) and 3.30 (Lambert conformal); data templates 5.0 (simple packing),
   5.2 (complex packing) and 5.3 (complex packing with spatial differencing); bitmap section 6 (indicator 0 or 255).
   Anything else throws, so an unsupported file shows an error instead of wrong data.
   Spec: WMO Manual on Codes, GRIB2 (FM 92), section/template octet numbers are 1-based in the comments below. */
(function (root) {
  const D2R = Math.PI / 180;

  class Bits {
    constructor(u8, byteOff) { this.u8 = u8; this.pos = byteOff * 8; }
    read(n) {
      if (n === 0) return 0;
      let v = 0, p = this.pos, u8 = this.u8;
      for (let k = 0; k < n; k++, p++) v = v * 2 + ((u8[p >> 3] >> (7 - (p & 7))) & 1);
      this.pos = p; return v;
    }
    align() { this.pos = Math.ceil(this.pos / 8) * 8; }
  }

  function decode(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'GRIB' || u8[7] !== 2) throw new Error('Not a GRIB2 message.');
    const total = Number(dv.getBigUint64(8)); if (total > u8.length) throw new Error('Truncated GRIB2 message (' + u8.length + ' of ' + total + ' bytes).');
    const u32 = o => dv.getUint32(o), u16 = o => dv.getUint16(o);
    const s32 = o => { const v = dv.getUint32(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };   // sign-magnitude
    const s16 = o => { const v = dv.getUint16(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
    let p = 16, grid = null, pack = null, bitmap = null, data = null, refTime = null, disc = u8[6];
    while (p < total - 4) {
      const len = u32(p), num = u8[p + 4], s = p;   // s = offset of octet 1 of the section
      if (num === 1) refTime = Date.UTC(u16(s + 12), u8[s + 14] - 1, u8[s + 15], u8[s + 16], u8[s + 17], u8[s + 18]);
      else if (num === 3) {
        const npts = u32(s + 6), tpl = u16(s + 12), shape = u8[s + 14];
        const radius = shape === 6 ? 6371229 : shape === 0 ? 6367470 : shape === 1 ? u32(s + 16) / Math.pow(10, u8[s + 15]) : 6371229;
        if (tpl === 0) {
          const ni = u32(s + 30), nj = u32(s + 34), sc = 1e-6;
          grid = { type: 'latlon', ni, nj, npts, la1: s32(s + 46) * sc, lo1: s32(s + 50) * sc, la2: s32(s + 55) * sc, lo2: s32(s + 59) * sc, di: s32(s + 63) * sc, dj: s32(s + 67) * sc, scan: u8[s + 71] };
        } else if (tpl === 30) {
          const sc = 1e-6;
          grid = { type: 'lambert', ni: u32(s + 30), nj: u32(s + 34), npts, la1: s32(s + 38) * sc, lo1: s32(s + 42) * sc, lad: s32(s + 47) * sc, lov: s32(s + 51) * sc,
            dx: u32(s + 55) / 1000, dy: u32(s + 59) / 1000, scan: u8[s + 64], latin1: s32(s + 65) * sc, latin2: s32(s + 69) * sc, radius };
        } else throw new Error('Unsupported GRIB2 grid template 3.' + tpl);
      } else if (num === 5) {
        const tpl = u16(s + 9);
        pack = { n: u32(s + 5), tpl, R: dv.getFloat32(s + 11), E: s16(s + 15), D: s16(s + 17), nbits: u8[s + 19] };
        if (tpl === 2 || tpl === 3) Object.assign(pack, {
          split: u8[s + 21], miss: u8[s + 22], NG: u32(s + 31), refW: u8[s + 35], bitsW: u8[s + 36], refL: u32(s + 37), incL: u8[s + 41], lastL: u32(s + 42), bitsL: u8[s + 46],
          order: tpl === 3 ? u8[s + 47] : 0, extra: tpl === 3 ? u8[s + 48] : 0 });
        else if (tpl !== 0) throw new Error('Unsupported GRIB2 packing template 5.' + tpl);
      } else if (num === 6) {
        if (u8[s + 5] === 0) bitmap = { off: s + 6 }; else if (u8[s + 5] !== 255) throw new Error('Unsupported GRIB2 bitmap indicator ' + u8[s + 5]);
      } else if (num === 7) data = { off: s + 5, len: len - 5 };
      p += len;
    }
    if (!grid || !pack || !data) throw new Error('GRIB2 message is missing its grid, packing or data section.');
    const X = unpack(u8, data.off, pack);   // packed integers, one per value present
    const bscale = Math.pow(2, pack.E), dscale = Math.pow(10, -pack.D), out = new Float32Array(grid.npts);
    if (bitmap) {
      let k = 0;
      for (let i = 0; i < grid.npts; i++) out[i] = (u8[bitmap.off + (i >> 3)] >> (7 - (i & 7))) & 1 ? (pack.R + X[k++] * bscale) * dscale : NaN;
    } else for (let i = 0; i < grid.npts; i++) out[i] = isNaN(X[i]) ? NaN : (pack.R + X[i] * bscale) * dscale;
    return { grid, values: out, refTime, discipline: disc };
  }

  function unpack(u8, off, pk) {
    const n = pk.n, X = new Float64Array(n);
    if (pk.tpl === 0) { const b = new Bits(u8, off); for (let i = 0; i < n; i++) X[i] = b.read(pk.nbits); return X; }
    if (pk.split !== 1) throw new Error('Unsupported GRIB2 group splitting method ' + pk.split);
    const b = new Bits(u8, off);
    let ival1 = 0, ival2 = 0, minsd = 0;
    if (pk.order > 0) {
      const nb = pk.extra * 8, sgn = v => { const top = Math.pow(2, nb - 1); return v >= top ? -(v - top) : v; };
      ival1 = sgn(b.read(nb)); if (pk.order === 2) ival2 = sgn(b.read(nb)); minsd = sgn(b.read(nb));
    }
    const NG = pk.NG, ref = new Float64Array(NG), wid = new Uint8Array(NG), glen = new Uint32Array(NG);
    for (let g = 0; g < NG; g++) ref[g] = b.read(pk.nbits); b.align();
    for (let g = 0; g < NG; g++) wid[g] = b.read(pk.bitsW) + pk.refW; b.align();
    for (let g = 0; g < NG; g++) glen[g] = pk.refL + b.read(pk.bitsL) * pk.incL; glen[NG - 1] = pk.lastL; b.align();
    const miss1 = pk.miss >= 1, miss2 = pk.miss === 2;
    let k = 0;
    for (let g = 0; g < NG; g++) {
      const w = wid[g], L = glen[g], r = ref[g];
      if (w === 0) {
        const allOnes = Math.pow(2, pk.nbits) - 1, isM = miss1 && r === allOnes || miss2 && r === allOnes - 1;
        for (let i = 0; i < L; i++) X[k++] = isM ? NaN : r;
      } else {
        const m1 = Math.pow(2, w) - 1, m2 = m1 - 1;
        for (let i = 0; i < L; i++) { const v = b.read(w); X[k++] = miss1 && v === m1 || miss2 && v === m2 ? NaN : r + v; }
      }
    }
    if (k !== n) throw new Error('GRIB2 group lengths do not add up (' + k + ' of ' + n + ').');
    if (pk.order === 1) {
      X[0] = ival1; let prev = ival1;
      for (let i = 1; i < n; i++) { if (isNaN(X[i])) continue; X[i] = X[i] + minsd + prev; prev = X[i]; }
    } else if (pk.order === 2) {
      X[0] = ival1; X[1] = ival2; let p1 = ival2, p2 = ival1;
      for (let i = 2; i < n; i++) { if (isNaN(X[i])) continue; const v = X[i] + minsd + 2 * p1 - p2; p2 = p1; p1 = v; X[i] = v; }
    }
    return X;
  }

  /* Returns f(lon, lat) -> [i, j] fractional grid indices (i along a row, j row number in storage order), or null if outside. */
  function locator(g) {
    if (g.type === 'latlon') {
      const north = g.la1 > g.la2, dj = Math.abs(g.dj), di = Math.abs(g.di);
      return (lon, lat) => {
        let x = lon - g.lo1; x = ((x % 360) + 360) % 360; const i = x / di;
        const j = north ? (g.la1 - lat) / dj : (lat - g.la1) / dj;
        return i < 0 || i > g.ni - 1 + 0.999 || j < 0 || j > g.nj - 1 ? null : [i, j];
      };
    }
    // Lambert conformal conic, spherical earth.
    const R = g.radius, p1 = g.latin1 * D2R, p2 = g.latin2 * D2R, l0 = g.lov * D2R;
    const n = Math.abs(p1 - p2) < 1e-9 ? Math.sin(p1) : Math.log(Math.cos(p1) / Math.cos(p2)) / Math.log(Math.tan(Math.PI / 4 + p2 / 2) / Math.tan(Math.PI / 4 + p1 / 2));
    const F = Math.cos(p1) * Math.pow(Math.tan(Math.PI / 4 + p1 / 2), n) / n;
    const xy = (lon, lat) => {
      const rho = R * F / Math.pow(Math.tan(Math.PI / 4 + lat * D2R / 2), n);
      let d = lon * D2R - l0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      return [rho * Math.sin(n * d), -rho * Math.cos(n * d)];
    };
    const o = xy(g.lo1 > 180 ? g.lo1 - 360 : g.lo1, g.la1), up = (g.scan & 0x40) !== 0;
    return (lon, lat) => {
      const q = xy(lon, lat), i = (q[0] - o[0]) / g.dx, j = up ? (q[1] - o[1]) / g.dy : (o[1] - q[1]) / g.dy;
      return i < 0 || i > g.ni - 1 || j < 0 || j > g.nj - 1 ? null : [i, j];
    };
  }

  /* Value at lon/lat (bilinear; NaN outside the grid or next to missing values). */
  function sample(field, lon, lat, loc) {
    const g = field.grid, v = field.values, ij = (loc || locator(g))(lon, lat); if (!ij) return NaN;
    const i0 = Math.floor(ij[0]), j0 = Math.floor(ij[1]), fi = ij[0] - i0, fj = ij[1] - j0;
    const i1 = g.type === 'latlon' ? (i0 + 1) % g.ni : Math.min(i0 + 1, g.ni - 1), j1 = Math.min(j0 + 1, g.nj - 1), at = (i, j) => v[j * g.ni + i];
    return (at(i0, j0) * (1 - fi) + at(i1, j0) * fi) * (1 - fj) + (at(i0, j1) * (1 - fi) + at(i1, j1) * fi) * fj;
  }

  const api = { decode, locator, sample };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.NS) root.NS.Grib2 = api;
})(typeof window !== 'undefined' ? window : null);
export default module.exports;
