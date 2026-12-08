/* Ending a session when the broadcast is over: bc_end_session (local Supabase stack; see README.md). */
import { users, admin, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'end' + Date.now().toString(36);
console.log('End session — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);
const st = (lng = -97) => ({ v: 1, camera: { center: [lng, 35], zoom: 6, bearing: 0, pitch: 0 }, tab: 'weather', basemap: 'rendered',
  layers: { mrms: true }, radar: { product: 'reflectivity', playing: false, frameMs: 450, frameId: null, opacity: 0.8 },
  annotations: { type: 'FeatureCollection', features: [] }, gs: { style: 'dark' } });
const end = (u, s, v) => rpc(u, 'bc_end_session', { p_session: s, p_expected_version: v });
const get = async id => (await admin.from('broadcast_sessions').select('*').eq('id', id).single()).data;

// ---- a session on air: map taken live, OBS map + graphics outputs, a second producer assigned
let r = await rpc('producer', 'bc_create_session', { p_title: 'Evening show ' + tag, p_type: 'severe' });
const A = r.data; check('session created', !r.error, errOf(r));
r = await rpc('producer', 'bc_issue_output_token', { p_session: A.id, p_label: 'OBS map', p_scope: 'map' }); const MT = r.data; check('map output issued', !r.error, errOf(r));
r = await rpc('producer', 'bc_issue_output_token', { p_session: A.id, p_label: 'OBS graphics' }); const GT = r.data; check('graphics output issued', !r.error, errOf(r));
r = await rpc('producer', 'bc_map_preview_save', { p_session: A.id, p_state: st(), p_expected_version: 0 });
r = await rpc('producer', 'bc_map_take_live', { p_session: A.id, p_expected_preview_version: 1, p_expected_live_version: 0 }); check('map taken live', !r.error, errOf(r));
r = await rpc(null, 'bc_map_output_state', { p_token: MT.token }); check('OBS map output shows the live map', r.data.ok && r.data.version === 1, r.data);
await admin.from('broadcast_sessions').update({ status: 'live' }).eq('id', A.id);
let v = (await get(A.id)).version;

for (const who of ['viewer', 'editor', 'broadcaster', 'outsider', 'producer2']) {
  r = await end(who, A.id, v); check(`${who} (not this session's producer) cannot end it`, !!r.error, errOf(r));
}
r = await end(null, A.id, v); check('anonymous cannot end', !!r.error);
check('still live after refusals', (await get(A.id)).status === 'live');

r = await rpc('producer', 'bc_add_member', { p_session: A.id, p_user: U.producer2.id, p_role: 'producer', p_expected_version: v }); check('second producer assigned', !r.error, errOf(r));
v = r.data.version;
r = await end('producer2', A.id, v - 1); check('stale version refused (version_conflict)', /version_conflict/.test(errOf(r) || ''), errOf(r));
r = await end('producer2', A.id, v); check('assigned producer ends the session without holding control', !r.error && r.data.status === 'ended', errOf(r));
const E = await get(A.id);
check('session ended, with an end time and no live graphic', E.status === 'ended' && !!E.ended_at && E.live_revision_id === null);
r = await rpc(null, 'bc_map_output_state', { p_token: MT.token }); check('OBS map output stops', r.data.ok === false && ['revoked', 'ended'].includes(r.data.reason), r.data);
r = await admin.from('output_tokens').select('revoked_at').eq('session_id', A.id); check('every output token revoked', r.data.length === 2 && r.data.every(t => t.revoked_at), r.data);
r = await admin.from('live_events').select('action').eq('session_id', A.id).eq('action', 'end'); check("an 'end' live event is recorded", r.data.length === 1);
r = await admin.from('audit_log').select('action, actor_id').eq('session_id', A.id).eq('action', 'session.ended'); check('ending is in the audit log', r.data.length === 1, r.data);
r = await end('producer', A.id, E.version); check('ending again is refused', /already ended/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'bc_map_take_live', { p_session: A.id, p_expected_preview_version: 1, p_expected_live_version: 1 }); check('nothing can be taken live after ending', !!r.error);
r = await rpc('producer', 'bc_delete_session', { p_session: A.id, p_expected_version: E.version }); check('an ended session can then be deleted', !r.error, errOf(r));

// ---- creator ends after releasing control; draft sessions can be ended
r = await rpc('producer', 'bc_create_session', { p_title: 'Released ' + tag, p_type: 'severe' }); const B = r.data;
r = await rpc('producer', 'bc_release_control', { p_session: B.id }); check('creator released control', !r.error && !(await get(B.id)).controller_id, errOf(r));
r = await end('producer', B.id, (await get(B.id)).version); check('creator ends a draft session with nobody in control', !r.error && r.data.status === 'ended', errOf(r));

// ---- administrators end anyone's session
r = await rpc('producer', 'bc_create_session', { p_title: 'Admin ' + tag, p_type: 'severe' }); const D = r.data;
r = await end('admin', D.id, (await get(D.id)).version); check("administrator ends another producer's session", !r.error && r.data.status === 'ended', errOf(r));

process.exit(summary() ? 1 : 0);
