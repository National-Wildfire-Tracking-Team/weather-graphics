/* Reusing OBS scenes across shows (local Supabase stack): 'build' with scenes to update in place, 'remove', 'relink',
   OBS links kept when a session ends and moved to the next session (bc_obs_move_bridge). Run: see README.md. */
import { users, admin, anonClient, PASSWORD, check, summary, errOf } from './env.mjs';
const tag = 'om' + Date.now().toString(36);
console.log('OBS scene management backend — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);
{ const email = `operator.${tag}@test.nwtt.local`; const c = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  await admin.from('org_members').upsert({ user_id: c.data.user.id, email, role: 'operator', display_name: 'operator', active: true });
  const cl = anonClient(); await cl.auth.signInWithPassword({ email, password: PASSWORD }); U.operator = { id: c.data.user.id, c: cl }; }
const src = (kind, o) => Object.assign({ kind, label: kind, x: 0, y: 0, w: 1920, h: 1080 }, o || {});
const layout = { name: 'Show', scenes: [{ name: 'Radar', sources: [src('map'), src('text', { text: 'LIVE', w: 300, h: 100 })] }, { name: 'Host', sources: [src('camera', { cam: 1 }), src('graphics')] }] };
const obsState = (o = {}) => Object.assign({ obs_connected: true, paused: false, studio_mode: false, program_scene: 'Host', scenes: [
  { name: 'Host', items: [{ id: 1, name: 'Logitech', enabled: true }, { id: 2, name: 'NWTT Live Graphics', enabled: true }] },
  { name: 'Radar', items: [{ id: 3, name: 'NWTT Live Map', enabled: true }] }, { name: 'Old', items: [] }] }, o);

let r = await rpc('producer', 'bc_create_session', { p_title: 'Show 1 ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id }); const S1 = r.data;
r = await rpc('broadcaster', 'bc_issue_output_token', { p_session: S1.id, p_label: 'Studio OBS', p_ttl_hours: 4, p_scope: 'obs' }); const T = r.data;
check('OBS link created', !r.error, errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState() }); check('bridge reports OBS', r.data && r.data.ok, r.data);
const cmd = (u, action, args, s = S1) => rpc(u, 'bc_obs_command', { p_session: s.id, p_bridge: T.id, p_action: action, p_args: args });
const finish = async id => { await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_results: [{ id, ok: true, note: 'ok' }] }); };

// ---- build with update
r = await cmd('producer', 'build', { layout, update: ['Radar', 'Nope'] }); check('update list: scene not in the layout refused', /not in this layout/.test(errOf(r) || ''), errOf(r));
r = await cmd('producer', 'build', { layout: { scenes: [...layout.scenes, { name: 'Brand new', sources: [] }] }, update: ['Brand new'] }); check('update list: scene not in OBS refused', /no scene called "Brand new" to update/.test(errOf(r) || ''), errOf(r));
r = await cmd('producer', 'build', { layout, update: 'Radar' }); check('update list must be a list', /must be a list/.test(errOf(r) || ''), errOf(r));
r = await cmd('producer', 'build', { layout, update: ['Radar', 'Radar'] }); const B1 = r.data && r.data.id;
check('build with scenes to update queued', !r.error, errOf(r));
r = await admin.from('obs_commands').select('args').eq('id', B1).single(); check('update list stored (deduplicated)', JSON.stringify(r.data.args.update) === '["Radar"]', r.data.args.update);
r = await cmd('producer', 'remove', { scenes: ['Old'] }); check('a second scene change waits for the first', /still waiting/.test(errOf(r) || ''), errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); const got = r.data.commands.find(c => c.id === B1);
check('bridge receives the update list and one-time links', got && got.args.update[0] === 'Radar' && /^[0-9a-f]{64}$/.test(got.secret.map) && /^[0-9a-f]{64}$/.test(got.secret.graphics), got);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_results: [{ id: B1, ok: true, note: 'Updated 1 scene' }] });

// ---- remove
for (const who of ['editor', 'viewer', 'broadcaster']) { r = await cmd(who, 'remove', { scenes: ['Old'] }); check(`${who} cannot remove scenes`, !!r.error, errOf(r)); }
r = await cmd(null, 'remove', { scenes: ['Old'] }); check('anonymous cannot remove scenes', !!r.error);
r = await cmd('producer', 'remove', { scenes: [] }); check('empty remove refused', /1 to 20/.test(errOf(r) || ''), errOf(r));
r = await cmd('producer', 'remove', { scenes: ['Ghost'] }); check('unknown scene refused', /no scene called "Ghost"/.test(errOf(r) || ''), errOf(r));
r = await cmd('producer', 'remove', { scenes: ['Host'] }); check('the program scene cannot be removed', /on air in OBS/.test(errOf(r) || ''), errOf(r));
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ studio_mode: true, preview_scene: 'Radar' }) });
r = await cmd('producer', 'remove', { scenes: ['Radar'] }); check('the Studio Mode preview scene cannot be removed', /preview scene/.test(errOf(r) || ''), errOf(r));
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ program_scene: 'Old', scenes: [{ name: 'Old', items: [] }, { name: 'Radar', items: [] }] }) });
r = await cmd('producer', 'remove', { scenes: ['Old', 'Radar'] }); check('removing every scene refused (program first, then last-scene rule)', !!r.error, errOf(r));
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState() });
r = await cmd('producer', 'remove', { scenes: ['Old', 'Radar', 'Old'] }); const R1 = r.data && r.data.id; check('producer queues a scene removal', !r.error, errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); const rm = r.data.commands.find(c => c.id === R1);
check('bridge receives the scenes (deduplicated) and no secret', rm && rm.args.scenes.length === 2 && !rm.secret, rm);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_results: [{ id: R1, ok: true, note: 'Removed 2 scenes' }] });
r = await admin.from('audit_log').select('action').eq('session_id', S1.id).eq('action', 'obs.remove'); check('removal audited', r.data.length === 1);

// ---- relink
const outsBefore = (await admin.from('output_tokens').select('id').eq('session_id', S1.id).is('revoked_at', null)).data.length;
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ scenes: [{ name: 'Host', items: [{ id: 2, name: 'NWTT Live Graphics', enabled: true }] }] }) });
r = await cmd('producer', 'relink', {}); const L1 = r.data && r.data.id; check('relink queued', !r.error, errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); const rl = r.data.commands.find(c => c.id === L1);
check('relink: only a graphics link is issued (OBS has no NWTT Live Map)', rl && /^[0-9a-f]{64}$/.test(rl.secret.graphics) && !rl.secret.map && rl.args.graphics === true && rl.args.map === false && rl.args.session_title === S1.title, rl);
check('relink: exactly one new output link', (await admin.from('output_tokens').select('id').eq('session_id', S1.id).is('revoked_at', null)).data.length === outsBefore + 1);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_results: [{ id: L1, ok: true }] });
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState({ scenes: [{ name: 'Host', items: [{ id: 1, name: 'Logitech', enabled: true }] }] }) });
r = await cmd('producer', 'relink', {}); check('relink refused when OBS has no NWTT live sources', /no NWTT Live Map or NWTT Live Graphics/.test(errOf(r) || ''), errOf(r));
r = await cmd('operator', 'relink', {}); check('map operators cannot relink', !!r.error);

// ---- end keeps the OBS link (quiet), graphics / map outputs revoked
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState() });
r = await rpc('producer', 'bc_end_session', { p_session: S1.id, p_expected_version: (await admin.from('broadcast_sessions').select('version').eq('id', S1.id).single()).data.version });
check('session 1 ended', !r.error, errOf(r));
r = await admin.from('output_tokens').select('scope,revoked_at').eq('session_id', S1.id);
check('ending revokes graphics / map outputs but keeps the OBS link', r.data.filter(x => x.scope !== 'obs').every(x => x.revoked_at) && r.data.filter(x => x.scope === 'obs').every(x => !x.revoked_at), r.data);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState() });
check('bridge of an ended session gets "ended" with the session title, and no commands', r.data.ok === false && r.data.reason === 'ended' && r.data.session_title === S1.title, r.data);
r = await cmd('producer', 'scene', { scene: 'Radar' }); check('no commands to an ended session', !!r.error);

// ---- move to the next session
r = await rpc('producer', 'bc_create_session', { p_title: 'Show 2 ' + tag, p_type: 'severe' }); const S2 = r.data;
r = await rpc('producer', 'bc_create_session', { p_title: 'Show 3 ' + tag, p_type: 'severe' }); const S3 = r.data;
const move = (u, s) => rpc(u, 'bc_obs_move_bridge', { p_bridge: T.id, p_session: s.id });
r = await move('producer2', S2); check('a producer without control of the new session cannot move it', !!r.error, errOf(r));
await admin.from('broadcast_sessions').update({ controller_id: U.producer2.id }).eq('id', S3.id);
r = await move('producer2', S3); check("a producer who isn't on the old session cannot move its link", /producers of/.test(errOf(r) || ''), errOf(r));
r = await move('editor', S2); check('editors cannot move OBS links', !!r.error);
r = await rpc(null, 'bc_obs_move_bridge', { p_bridge: T.id, p_session: S2.id }); check('anonymous cannot move OBS links', !!r.error);
r = await move('producer', S2); check('producer of the old session moves the link to a session they control', !r.error && r.data.id === T.id, errOf(r));
check('the link is renewed to at least 24 h', r.data && Date.parse(r.data.expires_at) - Date.now() > 23.5 * 3600e3, r.data);
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_state: obsState() });
check('the same dock link now works for session 2', r.data.ok === true && r.data.session_id === S2.id && r.data.session_title === S2.title, r.data);
r = await admin.from('obs_bridges').select('session_id').eq('token_id', T.id).single(); check('OBS state follows the link', r.data.session_id === S2.id);
r = await rpc('producer', 'bc_obs_command', { p_session: S2.id, p_bridge: T.id, p_action: 'relink', p_args: {} });
check('relink for session 2 works on the moved link', !r.error, errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); const rl2 = r.data.commands[0];
check('relink links belong to session 2', rl2 && rl2.secret.session === S2.id, rl2);
await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token, p_results: [{ id: rl2.id, ok: true }] });
await admin.from('broadcast_sessions').update({ controller_id: U.producer.id }).eq('id', S3.id);
r = await move('producer', S3); check('cannot move a link away from a session that has not ended', /has not ended/.test(errOf(r) || ''), errOf(r));
r = await admin.from('audit_log').select('action').in('session_id', [S1.id, S2.id]).in('action', ['obs.move', 'obs.move_out']); check('move audited on both sessions', r.data.length === 2);

// ---- revoked links never move; the old graphics console end path (bc_set_status) also keeps OBS links
r = await rpc('producer', 'bc_set_status', { p_session: S2.id, p_status: 'ended', p_expected_version: (await admin.from('broadcast_sessions').select('version').eq('id', S2.id).single()).data.version });
check('session 2 ended through bc_set_status', !r.error, errOf(r));
r = await admin.from('output_tokens').select('revoked_at').eq('id', T.id).single(); check('bc_set_status keeps the OBS link too', !r.data.revoked_at);
await rpc('producer', 'bc_output_token_admin', { p_token_id: T.id, p_action: 'revoke' });
await admin.from('broadcast_sessions').update({ controller_id: U.producer.id }).eq('id', S3.id);
r = await move('producer', S3); check('a revoked link never comes back', /revoked/.test(errOf(r) || ''), errOf(r));
r = await rpc(null, 'bc_obs_bridge_sync', { p_token: T.token }); check('revoked dock stops', r.data.reason === 'revoked');

process.exit(summary() ? 1 : 0);
