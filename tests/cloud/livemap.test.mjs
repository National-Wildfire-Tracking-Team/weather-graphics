/* Phase 4 backend: Live Map preview state, Take Live, lock, presence / control ownership, map operators and Producer
   Deck profiles (local Supabase stack; see README.md). */
import { users, admin, anonClient, check, summary, errOf, PASSWORD } from './env.mjs';
const tag = 'lm' + Date.now().toString(36);
console.log('Phase 4 backend (Live Map + Producer Deck) — users tagged', tag);
const U = await users(tag);
// One more account: a map operator.
{
  const email = `operator.${tag}@test.nwtt.local`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true }); if (error) throw error;
  const e2 = await admin.from('org_members').upsert({ user_id: data.user.id, email, role: 'operator', display_name: 'operator', active: true }); if (e2.error) throw e2.error;
  const c = anonClient(); const s = await c.auth.signInWithPassword({ email, password: PASSWORD }); if (s.error) throw s.error;
  U.operator = { id: data.user.id, email, c };
}
const anon = anonClient();
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);
const st = (lng = -97, extra = {}) => Object.assign({ v: 1, camera: { center: [lng, 35], zoom: 6, bearing: 0, pitch: 0 }, tab: 'weather', basemap: 'rendered',
  layers: { mrms: true, weatherAlerts: true }, radar: { product: 'reflectivity', playing: false, frameMs: 450, frameId: null, opacity: 0.8 },
  annotations: { type: 'FeatureCollection', features: [] }, gs: { style: 'dark', radar: { source: 'mosaic' } } }, extra);

let r = await rpc('producer', 'bc_create_session', { p_title: 'Live Map ' + tag, p_type: 'severe' });
const S = r.data; check('session created', !r.error, errOf(r));
let sv = S.version;

// ---- roles and assignment
r = await rpc('operator', 'bc_create_session', { p_title: 'nope' }); check('map operators cannot create sessions', !!r.error);
r = await rpc('operator', 'bc_map_preview_save', { p_session: S.id, p_state: st(), p_expected_version: 0 }); check('unassigned operator cannot touch the preview', !!r.error, errOf(r));
r = await rpc('producer', 'bc_add_member', { p_session: S.id, p_user: U.operator.id, p_role: 'operator', p_expected_version: sv }); check('controller assigns a map operator', !r.error, errOf(r)); sv = r.data.version;
r = await rpc('producer', 'bc_add_member', { p_session: S.id, p_user: U.editor.id, p_role: 'operator', p_expected_version: sv }); check('graphics editors cannot be map operators', /Only map operators/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_add_member', { p_session: S.id, p_user: U.producer2.id, p_role: 'producer', p_expected_version: sv }); check('second producer assigned', !r.error, errOf(r)); sv = r.data.version;
r = await U.operator.c.from('broadcast_sessions').select('id').eq('id', S.id); check('assigned operator can see the session', r.data && r.data.length === 1);

// ---- preview state
r = await rpc('operator', 'bc_map_preview_save', { p_session: S.id, p_state: st(-95), p_expected_version: 0 }); check('assigned operator saves the preview (v1)', !r.error && r.data.preview_version === 1, errOf(r));
r = await rpc('producer2', 'bc_map_preview_save', { p_session: S.id, p_state: st(-94), p_expected_version: 0 }); check('stale preview write refused (version_conflict)', /version_conflict/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer2', 'bc_map_preview_save', { p_session: S.id, p_state: st(-94), p_expected_version: 1 }); check('second producer saves the preview (v2)', !r.error && r.data.preview_version === 2, errOf(r));
r = await rpc('editor', 'bc_map_preview_save', { p_session: S.id, p_state: st(), p_expected_version: 2 }); check('graphics editor cannot edit the preview', !!r.error);
r = await rpc('viewer', 'bc_map_preview_save', { p_session: S.id, p_state: st(), p_expected_version: 2 }); check('viewer cannot edit the preview', !!r.error);
r = await rpc(null, 'bc_map_preview_save', { p_session: S.id, p_state: st(), p_expected_version: 2 }); check('anonymous cannot edit the preview', !!r.error);
r = await rpc('producer', 'bc_map_preview_save', { p_session: S.id, p_state: { layers: {} }, p_expected_version: 2 }); check('invalid preview state refused', !!r.error);
r = await U.producer.c.from('broadcast_map_state').select('version,preview_version,preview_state,state').eq('session_id', S.id).single();
check('preview never changes the live map (live version 0)', r.data.version === 0 && r.data.preview_version === 2 && r.data.preview_state.camera.center[0] === -94, r.data && { v: r.data.version, pv: r.data.preview_version });

// ---- map output (Phase 3 token) sees nothing until Take Live
r = await rpc('producer', 'bc_issue_output_token', { p_session: S.id, p_label: 'OBS live map', p_scope: 'map' }); const MT = r.data; check('map OBS output created', !r.error, errOf(r));
r = await rpc(null, 'bc_map_output_state', { p_token: MT.token }); check('output: nothing live before Take Live (preview stays private)', r.data.ok && r.data.version === 0 && r.data.state === null, r.data);

// ---- Take Live
r = await rpc('producer2', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 2, p_expected_live_version: 0 }); check('non-controller cannot take live', /control/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 1, p_expected_live_version: 0 }); check('take live refused when the preview changed since it was seen', /version_conflict/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 2, p_expected_live_version: 0 });
check('controller takes the preview live (live v1 = preview v2)', !r.error && r.data.version === 1 && r.data.state.camera.center[0] === -94 && r.data.last_action === 'take', errOf(r));
r = await rpc(null, 'bc_map_output_state', { p_token: MT.token }); check('output receives the taken state', r.data.ok && r.data.version === 1 && r.data.state.camera.center[0] === -94 && r.data.state.gs.style === 'dark', r.data && r.data.version);
r = await rpc('producer', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 2, p_expected_live_version: 0 }); check('stale live version refused', /version_conflict/.test(errOf(r) || ''));
r = await U.producer.c.from('broadcast_sessions').select('status').eq('id', S.id).single(); check('first Take Live marks the session live', r.data.status === 'live');

// ---- Sentinel compatibility: direct publish still works and is version-checked
r = await rpc('producer', 'bc_map_publish', { p_session: S.id, p_state: st(-93), p_expected_version: 1, p_action: 'take' }); check('Phase 3 direct publish (Sentinel panel) still works', !r.error && r.data.version === 2, errOf(r));
r = await rpc('producer', 'bc_map_publish', { p_session: S.id, p_state: st(-92), p_expected_version: 2, p_action: 'deck' }); check('Producer Deck live action accepted (deck)', !r.error && r.data.version === 3, errOf(r));

// ---- lock
r = await rpc('producer2', 'bc_map_set_lock', { p_session: S.id, p_on: true }); check('non-controller producer cannot lock', !!r.error);
r = await rpc('producer', 'bc_map_set_live_control', { p_session: S.id, p_on: true }); check('controller turns automatic sync on', !r.error && r.data.live_control === true, errOf(r));
r = await rpc('producer', 'bc_map_set_lock', { p_session: S.id, p_on: true }); check('controller locks the live map (sync switched off)', !r.error && r.data.locked === true && r.data.live_control === false, errOf(r));
r = await rpc('producer', 'bc_map_publish', { p_session: S.id, p_state: st(-91), p_expected_version: 3, p_action: 'live' }); check('locked: direct publish refused', /locked/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_map_preview_save', { p_session: S.id, p_state: st(-90), p_expected_version: 2 }); check('locked: the preview can still be prepared', !r.error && r.data.preview_version === 3, errOf(r));
r = await rpc('producer', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 3, p_expected_live_version: 3 }); check('locked: Take Live refused', /locked/.test(errOf(r) || ''), errOf(r));
r = await rpc(null, 'bc_map_output_state', { p_token: MT.token }); check('locked: output unchanged', r.data.version === 3);
r = await rpc('admin', 'bc_map_set_lock', { p_session: S.id, p_on: false }); check('administrator can unlock', !r.error && r.data.locked === false, errOf(r));
r = await rpc('producer', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 3, p_expected_live_version: 3 }); check('unlocked: Take Live works again', !r.error && r.data.version === 4, errOf(r));

// ---- presence and control ownership
r = await rpc('producer', 'bc_heartbeat', { p_session: S.id, p_client: 'studioA1', p_kind: 'studio', p_label: 'Studio' });
check('heartbeat returns server time, controller and versions', !r.error && r.data.server_now && r.data.controller_id === U.producer.id && r.data.controller_online === true && r.data.map_version === 4 && r.data.preview_version === 3, errOf(r) || r.data);
r = await rpc('operator', 'bc_heartbeat', { p_session: S.id, p_client: 'deckB01', p_kind: 'deck' }); check('operator heartbeat from a Producer Deck', !r.error && r.data.presence.length === 2 && r.data.map_outputs.length === 1, errOf(r) || r.data.presence);
r = await rpc('producer', 'bc_heartbeat', { p_session: S.id, p_client: 'bad id!', p_kind: 'studio' }); check('invalid client id refused', !!r.error);
r = await rpc('outsider', 'bc_heartbeat', { p_session: S.id, p_client: 'xxxx1', p_kind: 'studio' }); check('non-members cannot send heartbeats', !!r.error);
r = await U.editor2.c.from('session_presence').select('*').eq('session_id', S.id); check('unassigned members cannot see who is connected', !r.error && r.data.length === 0);
r = await rpc('producer2', 'bc_acquire_control', { p_session: S.id }); check('cannot take control from a connected controller', /connected/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_release_control', { p_session: S.id }); check('controller releases control', !r.error && r.data.controller_id === null, errOf(r));
r = await rpc('producer', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 3, p_expected_live_version: 4 }); check('after release nobody can publish', !!r.error);
r = await rpc('operator', 'bc_acquire_control', { p_session: S.id }); check('map operator picks up free control', !r.error && r.data.controller_id === U.operator.id, errOf(r));
r = await rpc('operator', 'bc_map_preview_save', { p_session: S.id, p_state: st(-89), p_expected_version: 3 }); check('operator prepares the preview', !r.error);
r = await rpc('operator', 'bc_map_take_live', { p_session: S.id, p_expected_preview_version: 4, p_expected_live_version: 4 }); check('operator in control takes the map live', !r.error && r.data.version === 5, errOf(r));
r = await rpc('operator', 'bc_clear', { p_session: S.id, p_expected_version: null }); check('operator in control cannot run graphics (bc_clear)', /Map operators/.test(errOf(r) || ''), errOf(r));
r = await rpc('operator', 'bc_add_member', { p_session: S.id, p_user: U.viewer.id, p_role: 'viewer', p_expected_version: null }); check('operator cannot add members', !!r.error);
r = await rpc('operator', 'bc_set_status', { p_session: S.id, p_status: 'ended', p_expected_version: null }); check('operator cannot end the session', !!r.error);
// the operator "disconnects": their last heartbeat is old
await admin.from('session_presence').update({ last_seen: new Date(Date.now() - 5 * 60000).toISOString() }).eq('session_id', S.id).eq('user_id', U.operator.id);
r = await rpc('producer2', 'bc_heartbeat', { p_session: S.id, p_client: 'studioC1', p_kind: 'studio' }); check('controller shown as disconnected', !r.error && r.data.controller_online === false, r.data && r.data.controller_online);
r = await rpc('producer2', 'bc_acquire_control', { p_session: S.id }); check('producer takes control from a disconnected controller', !r.error && r.data.controller_id === U.producer2.id, errOf(r));
r = await rpc('producer2', 'bc_heartbeat', { p_session: S.id, p_client: 'studioC1', p_kind: 'studio' });
r = await rpc('admin', 'bc_acquire_control', { p_session: S.id }); check('administrator override is allowed (connected controller)', !r.error && r.data.controller_id === U.admin.id, errOf(r));
r = await rpc('admin', 'bc_transfer_control', { p_session: S.id, p_to: U.operator.id, p_expected_version: r.data.version }); check('control can be transferred to an assigned map operator', !r.error && r.data.controller_id === U.operator.id, errOf(r));
r = await rpc('operator', 'bc_transfer_control', { p_session: S.id, p_to: U.producer.id, p_expected_version: r.data.version }); check('operator hands control back to the producer', !r.error && r.data.controller_id === U.producer.id, errOf(r)); sv = r.data.version;
r = await U.producer.c.from('audit_log').select('action,detail').eq('session_id', S.id).order('at');
const acts = r.data.map(a => a.action), reasons = r.data.filter(a => a.action === 'control.acquire').map(a => a.detail.reason);
check('audit: take, lock, unlock, release, acquire (free / disconnected / override), transfer', ['map.take', 'map.lock', 'map.unlock', 'control.release', 'control.acquire', 'control.transfer'].every(a => acts.includes(a)) && ['free', 'disconnected', 'override'].every(x => reasons.includes(x)), { acts, reasons });
check('audit: preview edits are not audited individually', !acts.some(a => /preview/.test(a)));

// ---- session settings
r = await rpc('producer2', 'bc_rename_session', { p_session: S.id, p_title: 'Renamed ' + tag, p_expected_version: sv }); check('assigned producer renames the session', !r.error && r.data.title === 'Renamed ' + tag, errOf(r)); sv = r.data.version;
r = await rpc('operator', 'bc_rename_session', { p_session: S.id, p_title: 'x', p_expected_version: sv }); check('operator cannot rename the session', !!r.error);
r = await rpc('producer', 'bc_remove_member', { p_session: S.id, p_user: U.producer2.id, p_expected_version: sv }); check('controller removes a member', !r.error, errOf(r)); sv = r.data.version;
r = await rpc('producer2', 'bc_map_preview_save', { p_session: S.id, p_state: st(), p_expected_version: 4 }); check('removed producer can no longer prepare this map', !!r.error);

// ---- Producer Deck profiles
const cfg = { v: 1, grid: { cols: 5, rows: 3 }, pages: [{ id: 'p1', name: 'Main', buttons: [{ id: 'b1', action: 'radar.product', params: { product: 'velocity' }, label: 'VEL' }] }] };
r = await U.producer.c.from('deck_profiles').insert({ name: 'Severe ' + tag, config: cfg }).select().single(); check('producer saves a deck profile', !r.error && r.data.owner_id === U.producer.id, errOf(r));
const D = r.data;
r = await U.operator.c.from('deck_profiles').insert({ name: 'Op deck', config: cfg }).select().single(); check('operator saves a deck profile', !r.error, errOf(r));
r = await U.viewer.c.from('deck_profiles').insert({ name: 'v', config: cfg }); check('viewer cannot save deck profiles', !!r.error);
r = await U.producer.c.from('deck_profiles').insert({ name: 'x', config: cfg, owner_id: U.producer2.id }); check('cannot save a profile as someone else', !!r.error);
r = await U.producer2.c.from('deck_profiles').select('id').eq('id', D.id); check('private profiles are not visible to others', !r.error && r.data.length === 0);
r = await U.producer2.c.from('deck_profiles').update({ name: 'hijack' }).eq('id', D.id).select(); check('others cannot change a profile', !r.error && r.data.length === 0);
r = await U.producer.c.from('deck_profiles').update({ shared: true, config: Object.assign({}, cfg, { grid: { cols: 6, rows: 4 } }) }).eq('id', D.id).select().single(); check('owner updates and shares the profile', !r.error && r.data.config.grid.cols === 6 && r.data.shared, errOf(r));
r = await U.producer2.c.from('deck_profiles').select('id,name').eq('id', D.id); check('shared profiles are readable by members (to copy)', !r.error && r.data.length === 1);
r = await U.producer.c.from('deck_profiles').update({ config: 'nope' }).eq('id', D.id); check('profile config must be an object', !!r.error);
r = await U.producer.c.from('deck_profiles').delete().eq('id', D.id).select(); check('owner deletes the profile', !r.error && r.data.length === 1);

// ---- end
r = await rpc('producer', 'bc_set_status', { p_session: S.id, p_status: 'ended', p_expected_version: sv }); check('session ended', !r.error, errOf(r));
r = await rpc(null, 'bc_map_output_state', { p_token: MT.token }); check('ending stops the map output', r.data.ok === false && ['revoked', 'ended'].includes(r.data.reason), r.data);
r = await rpc('producer', 'bc_map_preview_save', { p_session: S.id, p_state: st(), p_expected_version: 4 }); check('no preview edits after the end', /ended/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_heartbeat', { p_session: S.id, p_client: 'studioA1' }); check('heartbeat still answers for an ended session (status shown)', !r.error && r.data.status === 'ended', errOf(r));

process.exit(summary() ? 1 : 0);
