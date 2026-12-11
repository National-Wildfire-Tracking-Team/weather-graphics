/* Small animated-GIF (GIF89a) encoder, no dependencies.
   - One global 256-color palette for all frames (median cut over sampled pixels); index 255 is reserved for "transparent".
   - Frames after the first only store the rectangle that changed, with unchanged pixels transparent (disposal "leave in place"),
     so a forecast loop where only the map field changes stays small. With a transparent design every frame is stored whole and
     cleared between frames (disposal "restore to background"), so transparency stays correct.
   - Loops forever (NETSCAPE2.0 extension). Delays are in milliseconds (GIF stores hundredths of a second). */
(function () {
  const TR = 255;

  /* Median cut: up to `n` colors from packed 0xRRGGBB samples. */
  function medianCut(samples, n) {
    if (!samples.length) return [0];
    let boxes = [samples];
    const range = (b, sh) => { let lo = 255, hi = 0; for (let i = 0; i < b.length; i++) { const v = (b[i] >> sh) & 255; if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo; };
    while (boxes.length < n) {
      let best = -1, bi = -1, bsh = 0;
      boxes.forEach((b, i) => { if (b.length < 2) return; for (const sh of [16, 8, 0]) { const r = range(b, sh) * Math.sqrt(b.length); if (r > best) { best = r; bi = i; bsh = sh; } } });
      if (bi < 0 || best <= 0) break;
      const b = boxes[bi]; b.sort((x, y) => ((x >> bsh) & 255) - ((y >> bsh) & 255));
      const m = b.length >> 1; boxes.splice(bi, 1, b.slice(0, m), b.slice(m));
    }
    return boxes.map(b => { let r = 0, g = 0, bl = 0; for (let i = 0; i < b.length; i++) { r += (b[i] >> 16) & 255; g += (b[i] >> 8) & 255; bl += b[i] & 255; } const k = b.length; return (Math.round(r / k) << 16) | (Math.round(g / k) << 8) | Math.round(bl / k); });
  }

  function makePalette(frames) {
    const total = frames.reduce((s, f) => s + f.data.length / 4, 0), step = Math.max(1, Math.floor(total / 250000)), samples = [];
    let c = 0;
    for (const f of frames) { const d = f.data; for (let i = 0; i < d.length; i += 4) { if (c++ % step) continue; if (d[i + 3] < 128) continue; samples.push((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); } }
    /* Flat colors (text, header bars, white labels) cover few pixels next to a map field but must stay exact: keep the most frequent
       exact colors plus white and black, and median-cut the rest. */
    const freq = new Map(); for (const v of samples) freq.set(v, (freq.get(v) || 0) + 1);
    const fixed = [0xFFFFFF, 0x000000, ...[...freq.entries()].filter(([, n]) => n >= samples.length / 2000).sort((x, y) => y[1] - x[1]).slice(0, 32).map(([v]) => v)].filter((v, i, a) => a.indexOf(v) === i);
    const pal = fixed.concat(medianCut(Int32Array.from(samples), 255 - fixed.length));
    const rgb = new Uint8Array(256 * 3); pal.forEach((p, i) => { rgb[i * 3] = (p >> 16) & 255; rgb[i * 3 + 1] = (p >> 8) & 255; rgb[i * 3 + 2] = p & 255; });
    const cache = new Int16Array(1 << 18).fill(-1);   // 6 bits per channel -> nearest palette index
    const nearest = (r, g, b) => {
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2); let v = cache[key]; if (v >= 0) return v;
      let bd = Infinity; for (let i = 0; i < pal.length; i++) { const dr = r - rgb[i * 3], dg = g - rgb[i * 3 + 1], db = b - rgb[i * 3 + 2], d = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (d < bd) { bd = d; v = i; } }
      cache[key] = v; return v;
    };
    return { rgb, nearest };
  }

  function lzw(idx, out) {
    const min = 8, clear = 256, eoi = 257; out.push(min);
    let size = min + 1, next = eoi + 1, dict = new Map(), cur = 0, nb = 0, blk = [];
    const flushBlk = () => { if (blk.length) { out.push(blk.length); for (const x of blk) out.push(x); blk = []; } };
    const emit = code => { cur |= code << nb; nb += size; while (nb >= 8) { blk.push(cur & 255); cur >>>= 8; nb -= 8; if (blk.length === 255) flushBlk(); } };
    emit(clear);
    let pre = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i], key = pre * 256 + k, hit = dict.get(key);
      if (hit !== undefined) { pre = hit; continue; }
      emit(pre);
      if (next === 4096) { emit(clear); dict = new Map(); size = min + 1; next = eoi + 1; }
      else { if (next >= (1 << size)) size++; dict.set(key, next++); }
      pre = k;
    }
    emit(pre); emit(eoi);
    if (nb > 0) { blk.push(cur & 255); if (blk.length === 255) flushBlk(); }
    flushBlk(); out.push(0);
  }

  /* frames: [{data: Uint8ClampedArray RGBA, delay: ms}], all w x h. opts.transparent keeps alpha (< 128 -> clear). Returns a Blob. */
  function encode(frames, w, h, opts) {
    opts = opts || {}; const keepAlpha = !!opts.transparent, out = [];
    const u16 = v => { out.push(v & 255, (v >> 8) & 255); };
    const { rgb, nearest } = makePalette(frames);
    for (const ch of 'GIF89a') out.push(ch.charCodeAt(0));
    u16(w); u16(h); out.push(0xF7, 0, 0); for (let i = 0; i < rgb.length; i++) out.push(rgb[i]);   // global color table, 256 entries
    out.push(0x21, 0xFF, 11); for (const ch of 'NETSCAPE2.0') out.push(ch.charCodeAt(0)); out.push(3, 1, 0, 0, 0);   // loop forever
    let prev = null;
    frames.forEach((f, n) => {
      const d = f.data, cur = new Uint8Array(w * h);
      for (let i = 0, p = 0; p < cur.length; i += 4, p++) cur[p] = keepAlpha && d[i + 3] < 128 ? TR : nearest(d[i], d[i + 1], d[i + 2]);
      let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1, diff = !keepAlpha && prev;
      if (diff) {   // only the changed rectangle
        x0 = w; y0 = h; x1 = -1; y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0, p = y * w; x < w; x++, p++) if (cur[p] !== prev[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) { x0 = y0 = 0; x1 = y1 = 0; }   // identical frame: one transparent pixel
      }
      const fw = x1 - x0 + 1, fh = y1 - y0 + 1, sub = new Uint8Array(fw * fh);
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) { const p = (y + y0) * w + x + x0; sub[y * fw + x] = diff && cur[p] === prev[p] ? TR : cur[p]; }
      const delay = Math.max(2, Math.round((f.delay || 500) / 10)), disposal = keepAlpha ? 2 : 1;
      out.push(0x21, 0xF9, 4, (disposal << 2) | 1); u16(delay); out.push(TR, 0);   // graphic control: transparent index 255
      out.push(0x2C); u16(x0); u16(y0); u16(fw); u16(fh); out.push(0);
      lzw(sub, out);
      prev = cur;
      if (opts.onFrame) opts.onFrame(n + 1, frames.length);
    });
    out.push(0x3B);
    return new Blob([new Uint8Array(out)], { type: 'image/gif' });
  }

  /* Read a GIF file's structure back (no pixel decoding): signature, size, loop count, and every frame's rectangle and delay.
     Used to verify an export really is an animated GIF with all its frames, not just what we asked the encoder for. */
  function inspect(bytes) {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), r = { ok: false, frames: [], loop: null, w: 0, h: 0, error: null };
    try {
      const sig = String.fromCharCode(...u.subarray(0, 6)); if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error('not a GIF file (starts with "' + sig.replace(/[^\x20-\x7e]/g, '?') + '")');
      r.version = sig; r.w = u[6] | (u[7] << 8); r.h = u[8] | (u[9] << 8);
      let i = 13; if (u[10] & 0x80) i += 3 * (2 << (u[10] & 7));
      let delay = 0;
      const skip = () => { while (u[i]) { i += u[i] + 1; if (i >= u.length) throw new Error('file is cut off'); } i++; };
      for (;;) {
        if (i >= u.length) throw new Error('file is cut off (no end marker)');
        const t = u[i++];
        if (t === 0x3B) break;
        if (t === 0x21) {
          const label = u[i++];
          if (label === 0xF9) { delay = (u[i + 2] | (u[i + 3] << 8)) * 10; i += u[i] + 1; skip(); }
          else if (label === 0xFF && String.fromCharCode(...u.subarray(i + 1, i + 12)) === 'NETSCAPE2.0') { const j = i + 12; if (u[j] >= 3 && u[j + 1] === 1) r.loop = u[j + 2] | (u[j + 3] << 8); i += u[i] + 1; skip(); }
          else { i += u[i] + 1; skip(); }
        } else if (t === 0x2C) {
          const f = { x: u[i] | (u[i + 1] << 8), y: u[i + 2] | (u[i + 3] << 8), w: u[i + 4] | (u[i + 5] << 8), h: u[i + 6] | (u[i + 7] << 8), delay };
          const flags = u[i + 8]; i += 9; if (flags & 0x80) i += 3 * (2 << (flags & 7));
          i++; skip();   // LZW minimum code size, then the image data sub-blocks
          r.frames.push(f); delay = 0;
        } else throw new Error('unexpected block 0x' + t.toString(16) + ' at byte ' + (i - 1));
      }
      r.ok = r.frames.length > 0 && r.frames.every(f => f.x + f.w <= r.w && f.y + f.h <= r.h);
      if (!r.ok && !r.error) r.error = r.frames.length ? 'a frame lies outside the image' : 'no frames';
    } catch (e) { r.error = e.message; }
    r.duration = r.frames.reduce((a, f) => a + f.delay, 0);
    return r;
  }

  NS.Gif = { encode, inspect };
})();
