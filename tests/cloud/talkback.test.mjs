/* Crew talkback: presence, WebRTC signalling and the scanner list (migration 20261211160000_talkback; local Supabase). */
import { users, admin, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'talk' + Date.now().toString(36);
console.log('Talkback — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const rpc = (u, fn, args) => (u ? U[u].c : anon).rpc(fn, args);
const cid = n => (n + tag + 'xxxxxxxx').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
const join = (u, s, c, kind = 'crew', label = null) => rpc(u, 'bc_talk_join', { p_session: s, p_client: c, p_kind: kind, p_label: label });
const sig = (u, s, from, to, kind, payload = { sdp: 'v=0' }) => rpc(u, 'bc_talk_signal', { p_session: s, p_client: from, p_to_client: to, p_kind: kind, p_payload: payload });

let r = await rpc('producer', 'bc_create_session', { p_title: 'Talk ' + tag, p_type: 'wildfire' }); const S = r.data; check('session created', !r.error, errOf(r));
const P = cid('prod'), V = cid('view'), E = cid('edit'), X = cid('scan');

r = await join(null, S.id, cid('anon')); check('anonymous cannot join', !!r.error);
r = await join('outsider', S.id, cid('out')); check('outsider (no membership) cannot join', !!r.error);
r = await join('viewer', S.id, V); check('viewer not assigned to the session cannot join', !!r.error && /not found/i.test(errOf(r)), errOf(r));
r = await join('producer', S.id, P, 'crew', 'Desk'); check('producer joins', !r.error && Array.isArray(r.data.peers) && r.data.peers.length === 0, errOf(r) || r.data);
r = await join('producer', S.id, 'short'); check('bad client id refused', !!r.error);
r = await join('producer', S.id, cid('k'), 'robot'); check('unknown kind refused', !!r.error);

const v = (await admin.from('broadcast_sessions').select('version').eq('id', S.id).single()).data.version;
r = await rpc('producer', 'bc_add_member', { p_session: S.id, p_user: U.viewer.id, p_role: 'viewer', p_expected_version: v }); check('viewer assigned to the session', !r.error, errOf(r));
r = await join('viewer', S.id, V, 'crew', 'Field 2'); check('assigned viewer (field reporter) joins and sees the producer',
  !r.error && r.data.peers.length === 1 && r.data.peers[0].client_id === P && r.data.peers[0].label === 'Desk' && r.data.peers[0].name === 'producer', errOf(r) || r.data);
r = await join('producer', S.id, V); check("another user cannot take over someone's client id", !!r.error, errOf(r));
r = await join('producer', S.id, X, 'scanner', 'Scanner box'); check('a scanner radio joins as kind scanner', !r.error, errOf(r));
r = await join('producer', S.id, P, 'crew', 'Desk'); check('heartbeat lists both others', !r.error && r.data.peers.map(p => p.client_id).sort().join() === [V, X].sort().join() && r.data.peers.find(p => p.client_id === X).kind === 'scanner', r.data);

r = await sig('producer', S.id, P, V, 'offer', { sdp: 'v=0 offer', kind: 'crew' }); check('producer sends an offer to the viewer', !r.error && r.data > 0, errOf(r));
const offerId = r.data;
r = await U.viewer.c.from('talk_signals').select('*').eq('to_client', V); check('viewer reads the offer addressed to them', !r.error && r.data.length === 1 && r.data[0].from_client === P && r.data[0].payload.sdp === 'v=0 offer', r.data);
r = await U.producer.c.from('talk_signals').select('*').eq('id', offerId); check('sender cannot read it back', !r.error && r.data.length === 0, r.data);
r = await U.admin.c.from('talk_signals').select('*').eq('id', offerId); check('even an administrator cannot read signals addressed to others', !r.error && r.data.length === 0, r.data);
r = await sig('viewer', S.id, V, P, 'answer', { sdp: 'v=0 answer' }); check('viewer answers', !r.error, errOf(r));
r = await sig('viewer', S.id, V, P, 'ice', { c: [{ candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host', sdpMid: '0' }] }); check('viewer sends ICE candidates', !r.error, errOf(r));
r = await U.producer.c.from('talk_signals').select('kind').eq('to_client', P).order('id'); check('producer receives answer + ICE', r.data.map(x => x.kind).join() === 'answer,ice', r.data);
r = await sig('editor', S.id, E, P, 'offer'); check('cannot signal without joining', !!r.error && /Join/.test(errOf(r)), errOf(r));
r = await sig('viewer', S.id, P, V, 'offer'); check("cannot send as someone else's client", !!r.error, errOf(r));
r = await sig('producer', S.id, P, cid('nobody'), 'offer'); check('cannot signal someone who is not connected', !!r.error, errOf(r));
r = await sig('producer', S.id, P, V, 'shout'); check('unknown signal kind refused', !!r.error);
r = await sig('producer', S.id, P, V, 'offer', { sdp: 'x'.repeat(20000) }); check('oversized signal refused', !!r.error);
r = await sig('producer', S.id, P, V, 'offer', null); check('empty signal refused', !!r.error);

r = await U.viewer.c.from('talk_peers').select('client_id').eq('session_id', S.id); check('session members see who is on the talkback', !r.error && r.data.length === 3, r.data);
r = await U.editor.c.from('talk_peers').select('client_id').eq('session_id', S.id); check('members not on the session do not', !r.error && r.data.length === 0, r.data);
r = await U.viewer.c.from('talk_peers').insert({ session_id: S.id, client_id: cid('direct'), user_id: U.viewer.id }); check('no direct writes to talk_peers', !!r.error);
r = await U.viewer.c.from('talk_signals').insert({ session_id: S.id, from_user: U.viewer.id, from_client: V, to_user: U.producer.id, to_client: P, kind: 'offer' }); check('no direct writes to talk_signals', !!r.error);

r = await rpc('viewer', 'bc_talk_leave', { p_session: S.id, p_client: V }); check('viewer leaves', !r.error, errOf(r));
r = await join('producer', S.id, P); check('viewer gone from the roster', !r.error && !r.data.peers.some(p => p.client_id === V), r.data);
r = await sig('producer', S.id, P, V, 'offer'); check('signals to someone who left are refused', !!r.error);

// ---- scanner list
r = await U.viewer.c.from('talk_scanners').insert({ name: 'Viewer feed', url: 'https://example.org/a.mp3', created_by: U.viewer.id }); check('viewer cannot add a scanner stream', !!r.error);
r = await U.producer.c.from('talk_scanners').insert({ name: 'Plain http', url: 'http://example.org/a.mp3', created_by: U.producer.id }); check('http stream refused', !!r.error);
r = await U.producer.c.from('talk_scanners').insert({ name: 'County Fire ' + tag, url: 'https://example.org/county.mp3', created_by: U.producer.id }).select().single(); check('producer adds a scanner stream', !r.error, errOf(r));
const SC = r.data;
r = await U.viewer.c.from('talk_scanners').select('*').eq('id', SC.id); check('members see the scanner list', r.data && r.data.length === 1);
r = await anon.from('talk_scanners').select('*'); check('anonymous does not', !r.data || r.data.length === 0);
r = await U.viewer.c.from('talk_scanners').delete().eq('id', SC.id).select(); check('viewer cannot delete it', !r.data || r.data.length === 0);
r = await U.admin.c.from('talk_scanners').update({ name: 'County Fire (main)' }).eq('id', SC.id).select().single(); check('administrator edits it', !r.error && r.data.name === 'County Fire (main)', errOf(r));
r = await U.producer.c.from('talk_scanners').delete().eq('id', SC.id).select(); check('producer deletes it', !r.error && r.data.length === 1, errOf(r));

// ---- ending the session closes the talkback
const v2 = (await admin.from('broadcast_sessions').select('version').eq('id', S.id).single()).data.version;
r = await rpc('producer', 'bc_end_session', { p_session: S.id, p_expected_version: v2 }); check('session ended', !r.error, errOf(r));
r = await join('producer', S.id, P); check('talkback closed after the session ends', !!r.error && /ended/.test(errOf(r)), errOf(r));
r = await admin.from('talk_peers').select('client_id').eq('session_id', S.id); check('everyone removed from the talkback', r.data.length === 0, r.data);

process.exit(summary() ? 1 : 0);
