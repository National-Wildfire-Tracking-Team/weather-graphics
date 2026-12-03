/* OBS remote control backend (local Supabase stack): OBS-control credentials, the bridge sync, the command queue.
   Run: see tests/cloud/README.md. */
import { users, admin, anonClient, PASSWORD, check, summary, errOf } from './env.mjs';
const tag = 'o' + Date.now().toString(36);
console.log('OBS remote control backend — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);

// a map operator (not in the default role list)
{ const email = `operator.${tag}@test.nwtt.local`; const c = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  await admin.from('org_members').upsert({ user_id: c.data.user.id, email, role: 'operator', display_name: 'operator', active: true });
  const cl = anonClient(); await cl.auth.signInWithPassword({ email, password: PASSWORD }); U.operator = { id: c.data.user.id, c: cl }; }

let r = await rpc('producer', 'bc_create_session', { p_title: 'OBS test ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const S = r.data; check('session created', !r.error, errOf(r));

// ---- credentials
r = await rpc('editor', 'bc_issue_output_token', { p_session: S.id, p_label: 'x', p_ttl_hours: 12, p_scope: 'obs' }); check('an editor cannot create an OBS remote control link', !!r.error);
r = await rpc('broadcaster', 'bc_issue_output_token', { p_session: S.id, p_label: 'Studio B OBS', p_ttl_hours: 12, p_scope: 'obs' });
const T = r.data; check('the assigned broadcaster creates an OBS remote control link (scope obs)', !r.error && T.scope === 'obs' && /^[0-9a-f]{64}$/.test(T.token), errOf(r));
r = await rpc('producer', 'bc_issue_output_token', { p_session: S.id, p_label: 'map', p_ttl_hours: 12, p_scope: 'map' }); const MT = r.data;

// ---- scope isolation
r = await rpc(null, 'bc_map_output_state', { p_token: T.token }); check('an OBS-control token cannot read the live map', r.data && r.data.ok === false && r.data.reason === 'invalid', r.data);
r = await rpc(null, 'bc_output_state', { p_token: T.token }); check('an OBS-control token cannot read graphics', r.data && r.data.ok === false, r.data);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: MT.token }); check('a map output token cannot act as an OBS bridge', r.data && r.data.ok === false && r.data.reason === 'invalid', r.data);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: 'nope' }); check('garbage token refused', r.data && r.data.ok === false);

// ---- commands before the bridge is connected
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Cam 1' } });
check('no command while the OBS computer has never connected', /not connected/.test(errOf(r) || ''), errOf(r));

// ---- bridge reports OBS state
const obsState = (over = {}) => Object.assign({ obs_connected: true, obs_version: 'OBS 31 / WS 5.5', paused: false, studio_mode: false, program_scene: 'Cam 1', preview_scene: null, streaming: true, recording: false,
  scenes: [{ name: 'Cam 1', items: [{ id: 1, name: 'Webcam', enabled: true }, { id: 2, name: 'Lower third', enabled: false }] }, { name: 'Map', items: [{ id: 5, name: 'NWTT Live Map', enabled: true }] },
    { name: '<img src=x onerror=alert(1)>', items: [{ id: 'bad', name: 'x' }, { id: 9, name: '' }, { id: 7, name: 'ok', enabled: 'yes' }] }] }, over);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState(), p_user_agent: 'test' });
check('bridge sync accepted; returns its realtime channel and no commands', r.data && r.data.ok && /^nwtt-obs-[0-9a-f]+$/.test(r.data.channel) && r.data.commands.length === 0, r.data);
r = await U.producer.c.from('obs_bridges').select('*').eq('token_id', T.id).single();
check('producer reads the OBS state (scenes, program scene, streaming)', !r.error && r.data.program_scene === 'Cam 1' && r.data.scenes.length === 3 && r.data.streaming === true, errOf(r));
check('scene list is sanitized (bad item ids / empty names dropped, booleans coerced)', r.data && JSON.stringify(r.data.scenes[2].items) === JSON.stringify([{ id: 7, name: 'ok', enabled: false }]), r.data && r.data.scenes[2]);
r = await U.editor2.c.from('obs_bridges').select('token_id').eq('session_id', S.id); check('an unassigned editor cannot read OBS state', !r.error && r.data.length === 0);
r = await anon.from('obs_bridges').select('*'); check('anonymous users cannot read OBS state', !!r.error || r.data.length === 0);
r = await U.producer.c.from('obs_bridges').update({ paused: true }).eq('token_id', T.id).select(); check('nobody writes OBS state directly', !!r.error || r.data.length === 0);

// ---- command permissions and validation
r = await rpc('producer2', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('a producer without control cannot switch OBS', !!r.error, errOf(r));
r = await rpc('broadcaster', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('the broadcaster (no control) cannot switch OBS from the Deck', !!r.error);
r = await rpc(null, 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('anonymous users cannot switch OBS', !!r.error);
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Not a scene' } }); check('unknown scene refused', /no scene/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'StartStream', p_args: {} }); check('anything outside the four commands refused (e.g. start stream)', /Unknown OBS command/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'transition', p_args: {} }); check('transition refused outside Studio Mode', /Studio Mode/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'source', p_args: { scene: 'Cam 1', item: 5, on: true } }); check('source not in that scene refused', /not in scene/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: MT.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('a map output id is not an OBS bridge', /not found/.test(errOf(r) || ''), errOf(r));

// ---- map operator holding control may not switch OBS
r = await rpc('producer', 'bc_add_member', { p_session: S.id, p_user: U.operator.id, p_role: 'operator', p_expected_version: S.version });
r = await U.producer.c.from('broadcast_sessions').select('version').eq('id', S.id).single();
r = await rpc('producer', 'bc_transfer_control', { p_session: S.id, p_to: U.operator.id, p_expected_version: r.data.version }); check('control transferred to the map operator', !r.error, errOf(r));
r = await U.operator.c.rpc('bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('a map operator in control still cannot switch OBS', /Map operators/.test(errOf(r) || ''), errOf(r));
r = await U.operator.c.rpc('bc_release_control', { p_session: S.id }); r = await rpc('producer', 'bc_acquire_control', { p_session: S.id }); check('producer takes control back', !r.error, errOf(r));

// ---- the queue: handed out once, results reported, audited
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map', extra: 'ignored' } });
const C1 = r.data; check('controller queues "switch to Map"', !r.error && C1.id > 0, errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'source', p_args: { scene: 'Cam 1', item: 2, on: true } }); const C2 = r.data; check('controller queues "show Lower third"', !r.error, errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token });
const cmds = r.data.commands; check('bridge collects both commands in order, args cleaned, with who sent them', cmds.length === 2 && cmds[0].id === C1.id && cmds[0].action === 'scene' && JSON.stringify(cmds[0].args) === '{"scene":"Map"}' && cmds[1].args.item === 2 && cmds[1].args.on === true && cmds[0].by === 'producer', cmds);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); check('a command is handed out only once', r.data.commands.length === 0, r.data.commands);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ program_scene: 'Map' }), p_results: [{ id: C1.id, ok: true }, { id: C2.id, ok: false, error: 'source is locked' }, { id: 999999999, ok: true }] });
r = await U.producer.c.from('obs_commands').select('id,status,result').in('id', [C1.id, C2.id]).order('id');
check('results recorded: done / failed with OBS\'s reason', r.data[0].status === 'done' && r.data[1].status === 'failed' && r.data[1].result === 'source is locked', r.data);
r = await U.producer.c.from('obs_bridges').select('program_scene').eq('token_id', T.id).single(); check('new program scene reported', r.data.program_scene === 'Map');
r = await admin.from('audit_log').select('action').eq('session_id', S.id).like('action', 'obs.%'); check('commands are audited', r.data.length >= 2 && r.data.some(x => x.action === 'obs.scene') && r.data.some(x => x.action === 'obs.source'), r.data);

// ---- a command nobody collects expires instead of being replayed later
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Cam 1' } }); const C3 = r.data;
await admin.from('obs_commands').update({ created_at: new Date(Date.now() - 20000).toISOString() }).eq('id', C3.id);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); const after = await admin.from('obs_commands').select('status').eq('id', C3.id).single();
check('a command older than 15 s expires and is not handed out', r.data.commands.length === 0 && after.data.status === 'expired', [r.data.commands, after.data]);

// ---- Studio Mode, pause, offline
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ studio_mode: true, preview_scene: 'Cam 1', program_scene: 'Map' }) });
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'preview', p_args: { scene: 'Cam 1' } }); check('Studio Mode: set preview scene', !r.error, errOf(r));
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'transition', p_args: {} }); check('Studio Mode: transition', !r.error, errOf(r));
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ paused: true }) });
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('refused while remote control is switched off on the OBS computer', /switched off/.test(errOf(r) || ''), errOf(r));
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ obs_connected: false, scenes: [] }) });
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('refused while the bridge cannot reach OBS', /cannot reach OBS/.test(errOf(r) || ''), errOf(r));
await admin.from('obs_bridges').update({ updated_at: new Date(Date.now() - 60000).toISOString(), obs_connected: true }).eq('token_id', T.id);
r = await rpc('producer', 'bc_obs_command', { p_session: S.id, p_bridge: T.id, p_action: 'scene', p_args: { scene: 'Map' } }); check('refused when the bridge has not reported for 30 s', /not connected/.test(errOf(r) || ''), errOf(r));

// ---- graphics console does not list OBS-control links as graphics outputs; revoke
r = await rpc('broadcaster', 'bc_output_token_admin', { p_token_id: T.id, p_action: 'revoke' }); check('broadcaster revokes the link', !r.error, errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState() }); check('a revoked link stops working at once', r.data && r.data.ok === false && r.data.reason === 'revoked', r.data);

process.exit(summary() ? 1 : 0);
