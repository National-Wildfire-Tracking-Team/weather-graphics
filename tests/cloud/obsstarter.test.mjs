/* One-step OBS setup (local Supabase stack): scenes attached to an OBS link are queued as a build the first time
   that OBS computer's bridge reports OBS connected. Run: see tests/cloud/README.md. */
import { users, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'st' + Date.now().toString(36);
console.log('OBS starter scenes — users tagged', tag);
const U = await users(tag);
const rpc = (u, fn, args) => U[u].c.rpc(fn, args);
const src = (kind, o) => Object.assign({ kind, label: kind, x: 0, y: 0, w: 1920, h: 1080 }, o || {});
const LAYOUT = { name: 'NWTT standard scenes', scenes: [
  { name: '05 — Full-Screen Map', sources: [src('map'), src('graphics')] },
  { name: '01 — Breaking News', sources: [src('camera', { cam: 1 }), src('lower', { title: 'Breaking news' }), src('graphics')] },
  { name: '09 — Technical Standby', sources: [src('color', { color: '#0C1119' }), src('text', { text: "WE'LL BE RIGHT BACK" })] }] };

let r = await rpc('producer', 'bc_create_session', { p_title: 'Starter ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const S = r.data;
r = await rpc('producer', 'bc_issue_output_token', { p_session: S.id, p_label: 'Kyle OBS', p_ttl_hours: 12, p_scope: 'obs' }); const T = r.data;

r = await rpc('editor', 'bc_obs_set_starter', { p_token: T.id, p_layout: LAYOUT }); check('an editor cannot attach scenes', !!r.error);
r = await rpc('broadcaster', 'bc_obs_set_starter', { p_token: T.id, p_layout: LAYOUT }); check('a broadcaster cannot attach scenes', !!r.error);
r = await rpc('producer', 'bc_obs_set_starter', { p_token: T.id, p_layout: { name: 'bad', scenes: [{ name: 'x', sources: [src('browser', { url: 'javascript:alert(1)' })] }] } }); check('an invalid layout is refused', !!r.error);
r = await rpc('producer', 'bc_obs_set_starter', { p_token: T.id, p_layout: LAYOUT }); check('a producer attaches the standard scenes to the OBS link', !r.error && r.data.starter === 'NWTT standard scenes', errOf(r));
r = await rpc('producer', 'bc_obs_starters', { p_session: S.id }); check('the producer sees it waiting', !r.error && r.data[T.id] && !r.data[T.id].used_at, r.data);

const bridge = anonClient();
const state = (o) => Object.assign({ obs_connected: true, obs_version: 'OBS 31 / WS 5.5', paused: false, studio_mode: false, program_scene: 'Scene', preview_scene: null, streaming: false, recording: false,
  scenes: [{ name: 'Scene', items: [] }, { name: '05 — Full-Screen Map', items: [{ id: 3, name: 'My own map', enabled: true }] }] }, o || {});
r = await bridge.rpc('bc_obs_bridge_sync', { p_token: T.token, p_state: state({ obs_connected: false }) });
check('nothing is queued while the bridge cannot reach OBS', r.data && r.data.ok && r.data.commands.length === 0, r.data);
r = await bridge.rpc('bc_obs_bridge_sync', { p_token: T.token, p_state: state({ paused: true }) });
check('nothing is queued while remote control is off in the dock', r.data && r.data.ok && r.data.commands.length === 0, r.data);
r = await bridge.rpc('bc_obs_bridge_sync', { p_token: T.token, p_state: state() });
const cmd = r.data && r.data.commands[0];
check('the first sync with OBS connected delivers the build in the same call', cmd && cmd.action === 'build' && cmd.args.starter === true && cmd.args.layout.scenes.length === 3, r.data);
check('…with fresh map + graphics output links for the new sources', cmd && cmd.secret && /^[0-9a-f]{64}$/.test(cmd.secret.map) && /^[0-9a-f]{64}$/.test(cmd.secret.graphics) && cmd.secret.session === S.id, cmd && Object.keys(cmd.secret || {}));
check('…scenes OBS already has are updated, not duplicated', cmd && JSON.stringify(cmd.args.update) === JSON.stringify(['05 — Full-Screen Map']), cmd && cmd.args.update);
check('…credited to the producer who attached it', cmd && cmd.by === 'producer', cmd && cmd.by);
r = await bridge.rpc('bc_obs_bridge_sync', { p_token: T.token, p_state: state(), p_results: [{ id: cmd.id, ok: true, what: 'Added scenes' }] });
check('it fires only once', r.data && r.data.commands.length === 0, r.data);
r = await rpc('producer', 'bc_obs_starters', { p_session: S.id }); check('the producer sees it used', !r.error && r.data[T.id] && !!r.data[T.id].used_at, r.data);
r = await U.producer.c.from('audit_log').select('action,detail').eq('session_id', S.id).eq('action', 'obs.build');
check('the build is audited as a starter', !r.error && r.data.some(x => x.detail.starter === true), errOf(r));
r = await rpc('producer2', 'bc_obs_starters', { p_session: S.id }); check('another producer can see starters too (team producers see all sessions)', !r.error);
r = await rpc('editor', 'bc_obs_starters', { p_session: S.id }); check('an editor sees none', !r.error && Object.keys(r.data).length === 0, r.data);

process.exit(summary() ? 1 : 0);
