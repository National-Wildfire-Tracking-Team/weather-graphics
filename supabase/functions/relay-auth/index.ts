// relay-auth: login check for the NWTT field-reporter SRT relay (MediaMTX, Sentinel infra/aws SentinelSrtRelay).
//
// MediaMTX runs with `authMethod: http` and POSTs every publish / read attempt here as JSON
//   {user, password, token, ip, action, path, protocol, id, query}
// and lets it through only on a 2xx answer. The decision is gs_relay_auth() in the database (migration
// 20261213005828_reporter_signup), called with the service role:
//   publish        → an approved field reporter, to their own stream name only (reporters sign up from /reporter, producers approve)
//   read, playback → an OBS reader (relay_readers) or the browser-preview login (relay_config)
//   anything else  → refused (api/metrics stay local on the relay and are excluded there)
// Passwords are hashed in the database the MediaMTX way (sha256:base64) and never logged. Deployed with verify_jwt = false:
// MediaMTX sends no Supabase token. Fails closed: if the database can't be reached, nobody new gets in (live streams continue).
const BASE = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || (JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default) || '';
const NAME = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

const no = (why: string, status = 401) => new Response(JSON.stringify({ ok: false, error: why }), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return no('POST only', 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return no('bad request', 400); }
  const user = String(b.user ?? ''), password = String(b.password ?? ''), action = String(b.action ?? ''), path = String(b.path ?? '');
  if (!['publish', 'read', 'playback'].includes(action)) return no('action not allowed');
  if (!NAME.test(user) || !password || password.length > 200 || !NAME.test(path)) return no('login required');
  try {
    const r = await fetch(BASE + '/rest/v1/rpc/gs_relay_auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY, apikey: KEY },
      body: JSON.stringify({ p_user: user, p_password: password, p_action: action, p_path: path }),
    });
    if (!r.ok) { console.error('gs_relay_auth failed', r.status); return no('auth unavailable', 503); }
    const ok = await r.json();
    console.log(JSON.stringify({ action, path, user, protocol: b.protocol ?? null, ok: ok === true }));
    return ok === true ? new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }) : no('denied');
  } catch (e) {
    console.error('relay-auth error', (e as Error).message);
    return no('auth unavailable', 503);
  }
});
