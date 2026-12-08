/* Deleting live sessions: bc_delete_session (local Supabase stack; see README.md). */
import { users, admin, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'del' + Date.now().toString(36);
console.log('Delete session — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);
const st = (lng = -97) => ({ v: 1, camera: { center: [lng, 35], zoom: 6, bearing: 0, pitch: 0 }, tab: 'weather', basemap: 'rendered',
  layers: { mrms: true }, radar: { product: 'reflectivity', playing: false, frameMs: 450, frameId: null, opacity: 0.8 },
  annotations: { type: 'FeatureCollection', features: [] }, gs: { style: 'dark' } });
const del = (u, s, v) => rpc(u, 'bc_delete_session', { p_session: s, p_expected_version: v });
const ver = async id => (await admin.from('broadcast_sessions').select('version').eq('id', id).single()).data.version;

// ---- a draft session with an output token and a saved preview
let r = await rpc('producer', 'bc_create_session', { p_title: 'Delete me ' + tag, p_type: 'severe' });
const A = r.data; check('session created', !r.error, errOf(r));
r = await rpc('producer', 'bc_issue_output_token', { p_session: A.id, p_label: 'OBS', p_scope: 'map' }); const T = r.data; check('output token issued', !r.error, errOf(r));
r = await rpc('producer', 'bc_map_preview_save', { p_session: A.id, p_state: st(), p_expected_version: 0 }); check('preview saved', !r.error, errOf(r));
let v = await ver(A.id);

for (const who of ['viewer', 'editor', 'broadcaster', 'producer2', 'outsider']) {
  r = await del(who, A.id, v); check(`${who} cannot delete someone else's session`, !!r.error, errOf(r));
}
r = await del(null, A.id, v); check('anonymous cannot delete', !!r.error);
r = await del('producer', A.id, v - 1); check('stale version refused (version_conflict)', /version_conflict/.test(errOf(r) || ''), errOf(r));
r = await admin.from('broadcast_sessions').select('id').eq('id', A.id); check('session still there after refusals', r.data.length === 1);

r = await del('producer', A.id, v); check('creating producer deletes a draft session', !r.error, errOf(r));
r = await admin.from('broadcast_sessions').select('id').eq('id', A.id); check('session row gone', r.data.length === 0);
r = await admin.from('broadcast_map_state').select('session_id').eq('session_id', A.id); check('live map state removed', r.data.length === 0);
r = await admin.from('output_tokens').select('id').eq('session_id', A.id); check('output tokens removed', r.data.length === 0);
r = await rpc(null, 'bc_map_output_state', { p_token: T.token }); check('OBS link stops working', !r.data || r.data.ok === false, r.data);
r = await admin.from('audit_log').select('action, detail').eq('session_id', A.id).eq('action', 'session.delete');
check('deletion is kept in the audit log', r.data && r.data.length === 1 && r.data[0].detail.title === 'Delete me ' + tag, r.data);
r = await del('producer', A.id, 0); check('deleting again fails cleanly', !!r.error);

// ---- live map taken live: refused until the session is ended
r = await rpc('producer', 'bc_create_session', { p_title: 'On air ' + tag, p_type: 'severe' }); const B = r.data;
r = await rpc('producer', 'bc_map_preview_save', { p_session: B.id, p_state: st(-95), p_expected_version: 0 });
r = await rpc('producer', 'bc_map_take_live', { p_session: B.id, p_expected_preview_version: 1, p_expected_live_version: 0 }); check('map taken live', !r.error, errOf(r));
v = await ver(B.id);
r = await del('producer', B.id, v); check('refused while the live map is on air', /End the session first/.test(errOf(r) || ''), errOf(r));
r = await del('admin', B.id, v); check('administrators are refused too while on air', !!r.error);
r = await rpc('producer', 'bc_set_status', { p_session: B.id, p_status: 'ended', p_expected_version: v }); check('session ended', !r.error, errOf(r));
r = await del('producer', B.id, r.data.version); check('ended session can be deleted', !r.error, errOf(r));

// ---- live / interrupted status
r = await rpc('producer', 'bc_create_session', { p_title: 'Live ' + tag, p_type: 'severe' }); const C = r.data;
for (const status of ['live', 'interrupted']) {
  await admin.from('broadcast_sessions').update({ status }).eq('id', C.id);
  r = await del('admin', C.id, await ver(C.id)); check(`${status} session cannot be deleted`, /End the session first/.test(errOf(r) || ''), errOf(r));
}
await admin.from('broadcast_sessions').update({ status: 'ended' }).eq('id', C.id);

// ---- administrators can delete another producer's session; assigned producer can delete too
r = await del('admin', C.id, await ver(C.id)); check("administrator deletes another producer's session", !r.error, errOf(r));
r = await rpc('producer', 'bc_create_session', { p_title: 'Assigned ' + tag, p_type: 'severe' }); const D = r.data;
await admin.from('broadcast_sessions').update({ producer_id: U.producer2.id }).eq('id', D.id);
r = await del('producer2', D.id, await ver(D.id)); check("the session's assigned producer can delete it", !r.error, errOf(r));

process.exit(summary() ? 1 : 0);
