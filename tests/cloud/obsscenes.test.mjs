/* OBS scene builder backend (local Supabase stack): layout validation, team layouts, 'build' commands with one-time
   output credentials. Run: see tests/cloud/README.md. */
import { users, admin, anonClient, PASSWORD, check, summary, errOf } from './env.mjs';
const tag = 'os' + Date.now().toString(36);
console.log('OBS scene builder backend — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);
{ const email = `operator.${tag}@test.nwtt.local`; const c = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  await admin.from('org_members').upsert({ user_id: c.data.user.id, email, role: 'operator', display_name: 'operator', active: true });
  const cl = anonClient(); await cl.auth.signInWithPassword({ email, password: PASSWORD }); U.operator = { id: c.data.user.id, c: cl }; }

const src = (kind, o) => Object.assign({ kind, label: kind, x: 0, y: 0, w: 1920, h: 1080 }, o || {});
const good = { name: 'Test set', scenes: [
  { name: 'Host + Map', sources: [src('map'), src('camera', { cam: 1, x: 1392.4, y: 738, w: 480, h: 270, label: '  Host  ' }), src('graphics', { hidden: true })] },
  { name: 'Reporter', sources: [src('color', { color: '#0c1119' }), src('media', { url: 'srt://relay.example.org:9000?streamid=read:r1', x: 960, w: 960, h: 540 }), src('browser', { url: 'https://example.org/page' })] }] };

// ---- validation
let r = await rpc('producer', 'bc_obs_clean_layout', { p: good });
check('a valid layout is accepted and normalised (rounded, trimmed, colours upper-case)', !r.error && r.data.scenes[0].sources[1].x === 1392 && r.data.scenes[0].sources[1].label === 'Host' && r.data.scenes[1].sources[0].color === '#0C1119' && r.data.scenes[0].sources[2].hidden === true, errOf(r) || r.data);
const bad = async (what, lay, re) => { const x = await rpc('producer', 'bc_obs_clean_layout', { p: lay }); check('refused: ' + what, !!x.error && (!re || re.test(errOf(x))), errOf(x)); };
await bad('no scenes', { scenes: [] }, /at least one scene/);
await bad('unknown source type', { scenes: [{ name: 'a', sources: [src('script')] }] }, /unknown source type/);
await bad('duplicate scene names', { scenes: [{ name: 'a', sources: [] }, { name: 'a', sources: [] }] }, /Two scenes/);
await bad('javascript: web page', { scenes: [{ name: 'a', sources: [src('browser', { url: 'javascript:alert(1)' })] }] }, /https/);
await bad('http (not https) web page', { scenes: [{ name: 'a', sources: [src('browser', { url: 'http://example.org' })] }] }, /https/);
await bad('file:// feed', { scenes: [{ name: 'a', sources: [src('media', { url: 'file:///etc/passwd' })] }] }, /srt/);
await bad('camera slot 9', { scenes: [{ name: 'a', sources: [src('camera', { cam: 9 })] }] }, /1 to 8/);
await bad('bad colour', { scenes: [{ name: 'a', sources: [src('color', { color: 'red' })] }] }, /RRGGBB/);
await bad('source far outside the frame', { scenes: [{ name: 'a', sources: [src('map', { x: 9000 })] }] }, /outside/);
await bad('position as text', { scenes: [{ name: 'a', sources: [src('map', { x: '0' })] }] }, /numbers/);
await bad('21 scenes', { scenes: Array.from({ length: 21 }, (_, i) => ({ name: 's' + i, sources: [] })) }, /20 scenes/);
await bad('25 sources in a scene', { scenes: [{ name: 'a', sources: Array.from({ length: 25 }, () => src('map')) }] }, /24 sources/);
r = await rpc('producer', 'bc_obs_clean_layout', { p: { scenes: [{ name: 'a', sources: [src('map', { evil: '<script>', url: 'https://x' })] }] } });
check('unknown fields are dropped', !r.error && !('evil' in r.data.scenes[0].sources[0]) && !('url' in r.data.scenes[0].sources[0]), r.data);

// text boxes, lower thirds, clocks, images
r = await rpc('producer', 'bc_obs_clean_layout', { p: { scenes: [{ name: 'els', sources: [
  src('text', { text: 'TORNADO WARNING\n<b>Moore</b>', font: 'Oswald', size: 72.4, color: '#ffffff', bold: true, upper: true, align: 'center', valign: 'top', bg: '#0c1119', bgAlpha: 0.856, pad: 16, onclick: 'x' }),
  src('lower', { title: '  Kyle  ', sub: 'Moore, OK', accent: '#f2453d' }),
  src('clock', { tz: 'America/Denver', h24: true, secs: 'yes', zone: true, font: 'Roboto Mono', size: 44 }),
  src('image', { url: 'https://example.org/logo.png', fit: 'cover' })] }] } });
const els = r.data && r.data.scenes[0].sources;
check('text box: text kept as typed (plain), style normalised, unknown fields dropped', !r.error && els[0].text === 'TORNADO WARNING\n<b>Moore</b>' && els[0].size === 72 && els[0].color === '#FFFFFF' && els[0].bg === '#0C1119' && els[0].bgAlpha === 0.86 && els[0].align === 'center' && els[0].valign === 'top' && !('onclick' in els[0]), r.error ? errOf(r) : els && els[0]);
check('lower third, clock (non-boolean "secs" → false) and image are normalised', !r.error && els[1].title === 'Kyle' && els[1].accent === '#F2453D' && els[2].tz === 'America/Denver' && els[2].h24 === true && els[2].secs === false && els[3].fit === 'cover', els);
await bad('empty text box', { scenes: [{ name: 'a', sources: [src('text', { text: '  ' })] }] }, /needs text/);
await bad('501-character text', { scenes: [{ name: 'a', sources: [src('text', { text: 'x'.repeat(501) })] }] }, /500/);
await bad('font not on the list', { scenes: [{ name: 'a', sources: [src('text', { text: 'a', font: 'Comic Sans; color:red' })] }] }, /font/);
await bad('text size 1000', { scenes: [{ name: 'a', sources: [src('text', { text: 'a', size: 1000 })] }] }, /size/);
await bad('box opacity 3', { scenes: [{ name: 'a', sources: [src('text', { text: 'a', bgAlpha: 3 })] }] }, /range/);
await bad('lower third without a name', { scenes: [{ name: 'a', sources: [src('lower', { title: '' })] }] }, /lower third/);
await bad('clock time zone with odd characters', { scenes: [{ name: 'a', sources: [src('clock', { tz: '../../etc' })] }] }, /time zone/);
await bad('http image', { scenes: [{ name: 'a', sources: [src('image', { url: 'http://example.org/a.png' })] }] }, /https/);
await bad('data: image', { scenes: [{ name: 'a', sources: [src('image', { url: 'data:image/svg+xml,<svg onload=alert(1)>' })] }] }, /https/);

// ---- team layouts
r = await U.producer.c.from('obs_layouts').insert({ name: '  Severe set ' + tag, data: good }).select().single();
const LAY = r.data; check('a producer saves a layout (validated on save)', !r.error && LAY.name === 'Severe set ' + tag && LAY.data.scenes[0].sources[1].x === 1392 && LAY.data.name === LAY.name, errOf(r));
r = await U.producer.c.from('obs_layouts').insert({ name: 'bad ' + tag, data: { scenes: [] } }).select(); check('an invalid layout cannot be saved', !!r.error, errOf(r));
r = await U.editor.c.from('obs_layouts').insert({ name: 'ed ' + tag, data: good }).select(); check('an editor cannot save layouts', !!r.error || !r.data.length);
r = await U.operator.c.from('obs_layouts').insert({ name: 'op ' + tag, data: good }).select(); check('a map operator cannot save layouts', !!r.error || !r.data.length);
r = await U.viewer.c.from('obs_layouts').select('id').eq('id', LAY.id); check('any member can read team layouts', !r.error && r.data.length === 1);
r = await U.outsider.c.from('obs_layouts').select('id').eq('id', LAY.id); check('a non-member cannot read layouts', !!r.error || r.data.length === 0);
r = await anon.from('obs_layouts').select('id'); check('anonymous users cannot read layouts', !!r.error || r.data.length === 0);
r = await U.editor.c.from('obs_layouts').update({ name: 'hijack' }).eq('id', LAY.id).select(); check('an editor cannot change a layout', !!r.error || !r.data.length);
r = await U.producer2.c.from('obs_layouts').update({ name: 'Severe set v2 ' + tag, created_by: U.editor.id }).eq('id', LAY.id).select().single();
check('another producer can update it; creator is kept', !r.error && r.data.name === 'Severe set v2 ' + tag && r.data.created_by === U.producer.id && r.data.updated_by === U.producer2.id, errOf(r));
r = await U.producer.c.from('obs_layouts').delete().eq('id', LAY.id).select(); check('layouts are not hard-deleted by clients', !!r.error || !r.data.length);

// ---- build commands
r = await rpc('producer', 'bc_create_session', { p_title: 'OBS scenes ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const S = r.data;
r = await rpc('broadcaster', 'bc_issue_output_token', { p_session: S.id, p_label: 'Studio B OBS', p_ttl_hours: 12, p_scope: 'obs' }); const T = r.data;
const state = (o = {}) => Object.assign({ obs_connected: true, paused: false, studio_mode: false, program_scene: 'Cam', scenes: [{ name: 'Cam', items: [] }] }, o);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: state() });
const ctl = async u => { const s = (await admin.from('broadcast_sessions').select('controller_id').eq('id', S.id).single()).data; if (s.controller_id && s.controller_id !== U[u].id) await admin.from('broadcast_sessions').update({ controller_id: null }).eq('id', S.id); return rpc(u, 'bc_acquire_control', { p_session: S.id }); };
const outs = async () => (await admin.from('output_tokens').select('id,scope,label,expires_at').eq('session_id', S.id).is('revoked_at', null)).data;

await admin.from('broadcast_sessions').update({ controller_id: null }).eq('id', S.id);
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: good } });
check('a producer without control cannot send scenes', /control/.test(errOf(r) || ''), errOf(r));
await ctl('operator');
r = await rpc('producer', 'bc_add_member', { p_session: S.id, p_user: U.operator.id, p_role: 'operator', p_expected_version: (await admin.from('broadcast_sessions').select('version').eq('id', S.id).single()).data.version });
r = await ctl('operator'); r = await rpc('operator', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: good } });
check('a map operator holding control cannot send scenes', !!r.error, errOf(r));
await ctl('producer');
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: { scenes: [{ name: 'x', sources: [src('browser', { url: 'javascript:1' })] }] } } });
check('an invalid layout is refused at send time too', /https/.test(errOf(r) || ''), errOf(r));
const before = (await outs()).length;
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: good } });
const CMD = r.data && r.data.id; check('the controlling producer sends scenes to OBS', !r.error && CMD, errOf(r));
const o = await outs();
check('one live map and one live graphics output link were issued for the build (72 h)', o.length === before + 2 && o.some(x => x.scope === 'map' && /OBS scenes · Studio B OBS · map/.test(x.label)) && o.some(x => x.scope === 'graphics')
  && o.filter(x => /OBS scenes/.test(x.label)).every(x => Date.parse(x.expires_at) - Date.now() > 71 * 3600e3), o);
r = await U.producer.c.from('obs_commands').select('secret').eq('id', CMD); check('nobody can read a build\'s output credentials from the queue', !!r.error, errOf(r));
r = await U.producer.c.from('obs_commands').select('id,action,args,status').eq('id', CMD).single(); check('…but the command itself (layout, status) is readable', !r.error && r.data.action === 'build' && r.data.args.layout.scenes.length === 2, errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: good } });
check('a second build is refused while one is waiting', /still waiting/.test(errOf(r) || ''), errOf(r));
const audit = (await admin.from('audit_log').select('action,detail').eq('session_id', S.id).eq('action', 'obs.build')).data;
check('the build is audited without credentials', audit.length === 1 && !/[0-9a-f]{64}/.test(JSON.stringify(audit)) && audit[0].detail.scenes.length === 2, audit);

r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token });
const got = r.data.commands.find(c => c.id === CMD);
check('the bridge receives the build with the output credentials once', got && got.action === 'build' && got.secret && got.secret.session === S.id && /^[0-9a-f]{64}$/.test(got.secret.map) && /^[0-9a-f]{64}$/.test(got.secret.graphics), got);
r = await rpc(null, 'bc_map_output_state', { p_token: got.secret.map }); check('the issued map credential works as a live map output', r.data && r.data.ok === true, r.data);
r = await rpc(null, 'bc_output_state', { p_token: got.secret.graphics }); check('the issued graphics credential works as a graphics output', r.data && r.data.ok !== false, r.data);
r = (await admin.from('obs_commands').select('secret,status').eq('id', CMD).single()).data; check('the credentials are cleared from the queue once handed out', r.secret === null && r.status === 'sent', r);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); check('it is not handed out again', !r.data.commands.some(c => c.id === CMD));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_results: [{ id: CMD, ok: true, note: 'Added 2 scenes (6 sources) to OBS.' }] });
r = (await admin.from('obs_commands').select('status,result').eq('id', CMD).single()).data; check('the bridge reports the result (done + note)', r.status === 'done' && /Added 2 scenes/.test(r.result), r);

// a build waiting for the broadcaster is not failed by the 2-minute rule
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: { scenes: [{ name: 'Cam only', sources: [src('camera', { cam: 2 })] }] } } });
const C2 = r.data.id; check('a camera-only build issues no output links', !r.error && (await outs()).length === o.length, errOf(r));
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token });
await admin.from('obs_commands').update({ created_at: new Date(Date.now() - 5 * 60e3).toISOString() }).eq('id', C2);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token });
r = (await admin.from('obs_commands').select('status').eq('id', C2).single()).data; check('a build may wait for the broadcaster for more than 2 minutes', r.status === 'sent', r);
await admin.from('obs_commands').update({ created_at: new Date(Date.now() - 16 * 60e3).toISOString() }).eq('id', C2);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token });
r = (await admin.from('obs_commands').select('status,result').eq('id', C2).single()).data; check('…but fails after 15 minutes', r.status === 'failed', r);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: state({ paused: true }) });
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: good } }); check('no builds while remote control is off on the OBS computer', /switched off/.test(errOf(r) || ''), errOf(r));
// the 10-output limit holds
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: state() });
for (let i = 0; i < 8; i++) await rpc('producer', 'bc_issue_output_token', { p_session: S.id, p_label: 'filler ' + i, p_ttl_hours: 1, p_scope: 'graphics' });
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'build', p_args: { layout: good } }); check('a build that would exceed 10 active outputs is refused', /10 active/.test(errOf(r) || ''), errOf(r));
r = (await admin.from('obs_commands').select('id').eq('token_id', T.id).eq('status', 'pending')); check('…and leaves nothing queued', r.data.length === 0);

process.exit(summary() ? 1 : 0);
