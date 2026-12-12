// model-render: shared cache of HRRR / RRFS / GFS model images for Graphics Studio (nwtt-graphics project).
//
// POST {model, field, run, fhr}
//   Returns the hour's manifest {meta, coordinates, tiles: [{path, coordinates}]}; tile PNGs are public objects in the
//   "model-cache" Storage bucket. If the hour is not cached yet it is made once: the hour is split into one request per row
//   of image patches (this function calling itself, each well under the 2 s CPU limit: decode ~0.1 s + draw ~0.3 s), each
//   reads the GRIB2 message from NOAA Open Data on AWS, draws its patches with the same code as the browser
//   (modelcore.js / grib2.js, generated copies of site/js: tests/sync-model-render.sh) and uploads them as PNG.
//   Every browser then loads the same finished tiles instead of decoding NOAA files itself.
// Inputs are validated (model, field, a run of the last 4 days on the model's cycle, a forecast hour of that run), so only
// real NOAA hours can be cached. Old runs are deleted in the background (HRRR and RRFS after 2 days, GFS after 4).
// Deployed with verify_jwt = false (public endpoint, like the public bucket); row requests need an internal token derived
// from the service key, so outsiders cannot call the expensive per-row step directly.
import G from './grib2.js';
import C from './modelcore.js';

const BASE = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || (JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default) || '';
const BUCKET = 'model-cache', SELF = BASE + '/functions/v1/model-render', DAY = 86400000;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (o: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json', ...extra } });
const auth = { Authorization: 'Bearer ' + KEY, apikey: KEY };

let token = '';
async function internalToken() {
  if (!token) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('model-render|' + KEY)); token = btoa(String.fromCharCode(...new Uint8Array(d))); }
  return token;
}
class Bad extends Error { constructor(msg: string, public status = 400) { super(msg); } }

function check(q: any) {
  const M = C.MODELS[q.model], F = C.FIELDS[q.field];
  if (!M || !F || !F.models.includes(q.model)) throw new Bad('Unknown model or field.');
  if (F.track) throw new Bad(F.name + ' combines every hour of the run and is drawn in the browser, not cached here.');
  if (C.derived(q.model, q.field)) throw new Bad(M.name + ' ' + F.name.toLowerCase() + ' is combined from several fields and drawn in the browser, not cached here.');
  const run = +q.run, fhr = +q.fhr, min = +q.min || 0;
  if (!Number.isInteger(run) || run % (M.cycle * C.HOUR) || run > Date.now() || run < Date.now() - 4 * DAY) throw new Bad('Run must be a ' + M.name + ' run time from the last 4 days.');
  if (!M.hours(run).includes(fhr) || (F.noF0 && fhr === 0)) throw new Bad('Forecast hour ' + fhr + ' is not part of that run.');
  if (min && (![15, 30, 45].includes(min) || !C.subhOk(q.model, q.field) || !M.hours(run).includes(fhr + 1))) throw new Bad('15-minute steps are only for HRRR gusts, simulated radar and temperature.');
  return { M, F, run, fhr, min, key: q.model + '/' + q.field + '/' + run + '/' + fhr + (min ? 'm' + min : '') };
}

/* ---------- Storage (REST) ---------- */
const pub = (p: string) => BASE + '/storage/v1/object/public/' + BUCKET + '/' + p;
async function put(path: string, body: BodyInit, type: string) {
  const r = await fetch(BASE + '/storage/v1/object/' + BUCKET + '/' + path, { method: 'POST', headers: { ...auth, 'Content-Type': type, 'x-upsert': 'true', 'cache-control': 'max-age=86400' }, body });
  if (!r.ok) throw new Error('Storage upload failed (' + r.status + '): ' + (await r.text()).slice(0, 200));
}
async function ensureBucket() {
  const r = await fetch(BASE + '/storage/v1/bucket/' + BUCKET, { headers: auth });
  if (r.ok) return;
  await fetch(BASE + '/storage/v1/bucket', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true, file_size_limit: 5 * 1024 * 1024, allowed_mime_types: ['image/png', 'application/json'] }) });
}
async function list(prefix: string) {
  const r = await fetch(BASE + '/storage/v1/object/list/' + BUCKET, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix, limit: 1000, offset: 0 }) });
  return r.ok ? (await r.json()) as { name: string; id: string | null }[] : [];
}
/* Delete one old run of this model/field per call (runs are folders named by their time). */
async function cleanup(model: string, field: string) {
  const keep = model === 'gfs' ? 4 * DAY : 2 * DAY, base = model + '/' + field + '/';
  const old = (await list(base)).filter(e => !e.id && +e.name && +e.name < Date.now() - keep).map(e => e.name);
  if (!old.length) return;
  const run = base + old[0] + '/', paths: string[] = [];
  for (const e of await list(run)) {
    if (e.id) paths.push(run + e.name);
    else for (const t of await list(run + e.name + '/')) if (t.id) paths.push(run + e.name + '/' + t.name);
  }
  for (let i = 0; i < paths.length; i += 500) await fetch(BASE + '/storage/v1/object/' + BUCKET, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths.slice(i, i + 500) }) });
}

/* ---------- PNG (RGBA, Sub filter, zlib via CompressionStream) ---------- */
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(a: Uint8Array) { let c = 0xFFFFFFFF; for (let i = 0; i < a.length; i++) c = CRC[(c ^ a[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function png(w: number, h: number, rgba: Uint8ClampedArray) {
  const stride = w * 4 + 1, raw = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) { const o = y * stride, s = y * w * 4; raw[o] = 1; for (let i = 0; i < w * 4; i++) raw[o + 1 + i] = rgba[s + i] - (i >= 4 ? rgba[s + i - 4] : 0); }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const chunk = (type: string, data: Uint8Array) => { const b = new Uint8Array(12 + data.length), v = new DataView(b.buffer); v.setUint32(0, data.length); for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i); b.set(data, 8); v.setUint32(8 + data.length, crc32(b.subarray(4, 8 + data.length))); return b; };
  const ih = new Uint8Array(13), iv = new DataView(ih.buffer); iv.setUint32(0, w); iv.setUint32(4, h); ih[8] = 8; ih[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}

/* ---------- model data ---------- */
async function decode(q: any, c: ReturnType<typeof check>) {
  const src = C.source(q.model, q.field, c.run, c.fhr, c.min), url = c.M.bucket + src.file, idx = await fetch(url + '.idx');
  if (!idx.ok) throw new Bad(c.M.name + ' ' + C.hh(c.run) + 'Z ' + C.stepLabel(c.fhr, c.min) + ' is not published on AWS (yet).', 404);
  const lines = (await idx.text()).trim().split('\n'), k = lines.findIndex(src.match);
  if (k < 0) throw new Bad(c.F.name + ' is not in that file.', 404);
  const a = +lines[k].split(':')[1], b = k + 1 < lines.length ? +lines[k + 1].split(':')[1] - 1 : '';
  const r = await fetch(url, { headers: { Range: 'bytes=' + a + '-' + b } }); if (!r.ok) throw new Error('NOAA read failed (' + r.status + ').');
  const fld = G.decode(new Uint8Array(await r.arrayBuffer()));
  fld.meta = { model: q.model, field: q.field, run: c.run, fhr: c.fhr, min: c.min, valid: c.run + c.fhr * C.HOUR + c.min * 60000, inv: lines[k].split(':').slice(3, 6).join(':') };
  return fld;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    if (req.method !== 'POST') throw new Bad('POST {model, field, run, fhr}.', 405);
    const q = await req.json(), c = check(q);
    if (q.row != null) {   // one row of patches (internal)
      if (req.headers.get('x-mr-internal') !== await internalToken()) throw new Bad('Not allowed.', 403);
      const a = +q.row, Y = C.layout(q.model); if (!(a >= 0 && a < Y.ny)) throw new Bad('Bad row.');
      const fld = await decode(q, c), tiles = C.renderRow(fld, a, G);
      const out = await Promise.all(tiles.map(async (t: any) => { const path = c.key + '/' + a + '-' + t.b + '.png'; await put(path, await png(t.w, t.h, t.rgba), 'image/png'); return { path, coordinates: t.coordinates }; }));
      return json({ meta: fld.meta, tiles: out });
    }
    const hit = await fetch(pub(c.key + '.json'));
    if (hit.ok) return json(await hit.json(), 200, { 'x-cache': 'hit' });
    await ensureBucket();
    const Y = C.layout(q.model), tok = await internalToken(), body = { model: q.model, field: q.field, run: c.run, fhr: c.fhr, min: c.min };
    // Rows 3 at a time: concurrent requests can share one worker, and each row holds ~40 MB while it decodes (256 MB limit).
    // A row that fails for lack of resources is retried once.
    const row = async (a: number, tries = 2): Promise<any> => {
      const r = await fetch(SELF, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-mr-internal': tok }, body: JSON.stringify({ ...body, row: a }) }), t = await r.text();
      if (r.ok) return JSON.parse(t);
      if (tries > 1 && r.status >= 500) return row(a, tries - 1);
      throw new Bad('Row ' + a + ': ' + t.slice(0, 300), r.status === 404 ? 404 : 502);
    };
    const rows: any[] = [], queue = Array.from({ length: Y.ny }, (_, a) => a);
    await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) { const a = queue.shift()!; rows[a] = await row(a); } }));
    const manifest = { v: 1, ...body, meta: rows[0].meta, coordinates: [[Y.w, Y.n], [Y.e, Y.n], [Y.e, Y.s], [Y.w, Y.s]], tiles: rows.flatMap((r: any) => r.tiles), created: Date.now() };
    await put(c.key + '.json', JSON.stringify(manifest), 'application/json');
    // @ts-ignore EdgeRuntime is provided by Supabase
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(cleanup(q.model, q.field).catch(() => {}));
    return json(manifest, 200, { 'x-cache': 'miss' });
  } catch (e) {
    const status = e instanceof Bad ? e.status : 500;
    return json({ error: e instanceof Error ? e.message : String(e) }, status);
  }
});
