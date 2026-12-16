/* Host links (local Supabase stack): a URL + passcode lets an anonymous sign-in stream its camera to the relay (WHIP) for
   ONE session, join that session's talkback, and appear to that session's OBS computers as a host. Run: node hostlinks.test.mjs
   (needs enable_anonymous_sign_ins = true in supabase/config.toml). */
import { createHash, randomBytes } from 'node:crypto';
import { users, admin, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'hl' + Date.now().toString(36);
console.log('Host links — users tagged', tag);
const U = await users(tag);
const rpc = (u, fn, args) => U[u].c.rpc(fn, args);
const anon = anonClient();
const host = async () => { const c = anonClient(); const r = await c.auth.signInAnonymously(); if (r.error) throw r.error; return { c, id: r.data.user.id }; };
const mtx = k => 'sha256:' + createHash('sha256').update(k).digest('base64');   // MediaMTX's hash format (what the browser sends)
const relay = (user, password, path) => admin.rpc('gs_relay_auth', { p_user: user, p_password: password, p_action: 'publish', p_path: path || user }).then(r => r.data);

await admin.from('relay_config').delete().eq('id', true);
let r = await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: 'https://relay.example.org', p_preview_user: 'preview', p_preview_pass: 'preview-pass-' + tag + '-xyz', p_reporters: [] });
check('relay configured', !r.error, errOf(r));
await admin.from('relay_config').update({ srt_host: 'relay.example.org', srt_port: 8890, srt_passphrase: 'pass-' + tag + '-abcdef' }).eq('id', true);

r = await rpc('producer', 'bc_create_session', { p_title: 'Hosts ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id }); const S = r.data;
r = await rpc('producer', 'bc_create_session', { p_title: 'Other ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id }); const S2 = r.data;
check('sessions created', S && S2, errOf(r));

// ---- making host links
r = await rpc('editor', 'gs_producer_link_create', { p_session: S.id, p_kind: 'host' }); check('an editor cannot make a host link', !!r.error);
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_kind: 'nope' }); check('unknown link kinds refused', !!r.error);
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_kind: 'host', p_max_guests: 2 });
const L = r.data; check('a producer makes a host link (code + passcode, kind host, default label)', !r.error && L.kind === 'host' && /^[0-9a-f]{32}$/.test(L.code) && /^\d{6}$/.test(L.passcode) && L.label === 'Host link', errOf(r) || L);
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id }); const P = r.data;
check('producer links still default to kind producer', !r.error && P.kind === 'producer', errOf(r) || P);

// ---- joining as a host
const H = await host(), KEY = randomBytes(16).toString('hex');
r = await H.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode === '000000' ? '111111' : '000000', p_name: 'Ana', p_key_hash: mtx(KEY) });
check('wrong passcode refused (returned, counted)', !r.error && r.data.ok === false, errOf(r) || r.data);
r = await H.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ana', p_key_hash: 'plain-key' }); check('a malformed key hash is refused', !!r.error);
r = await H.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: ' ', p_key_hash: mtx(KEY) }); check('a name is required', !!r.error);
r = await H.c.rpc('gs_producer_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ana' }); check('a host link does not make a guest producer', /host link/.test(errOf(r) || ''), errOf(r));
r = await H.c.rpc('gs_host_link_redeem', { p_code: P.code, p_passcode: P.passcode, p_name: 'Ana', p_key_hash: mtx(KEY) }); check('a producer link does not make a host', /producer link/.test(errOf(r) || ''), errOf(r));
r = await H.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ana Live', p_key_hash: mtx(KEY) });
const J = r.data; check('right passcode + name + key hash joins: stream name and WHIP base returned', !r.error && J.ok && J.session_id === S.id && /^host-[0-9a-f]{10}$/.test(J.stream) && J.whip_base === 'https://relay.example.org', errOf(r) || J);
r = await admin.from('field_reporters').select('*').eq('stream_name', J.stream).single();
check('stored as an approved host stream with only the key hash', r.data && r.data.kind === 'host' && r.data.status === 'approved' && r.data.key_hash === mtx(KEY) && r.data.session_id === S.id && r.data.user_id === H.id, r.data);
r = await H.c.rpc('gs_me'); check('a host has no team role', r.data && r.data.role === null, r.data);
r = await H.c.from('broadcast_sessions').select('id'); check('…and reads no session data', !r.error && r.data.length === 0);
r = await H.c.rpc('bc_acquire_control', { p_session: S.id }); check('…and cannot take control', !!r.error);
r = await H.c.rpc('gs_relay_preview'); check('…or read the members\' relay preview login', !!r.error);
r = await H.c.rpc('gs_host_status', { p_session: S.id }); check('gs_host_status: ok, my stream, not yet published', !r.error && r.data.ok && r.data.stream === J.stream && !r.data.last_publish, errOf(r) || r.data);
r = await H.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ana Live', p_key_hash: mtx(KEY + 'b') });
check('joining again (new browser key) keeps the same stream name', !r.error && r.data.stream === J.stream, errOf(r) || r.data);
r = await H.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ana Live', p_key_hash: mtx(KEY) });

// ---- relay: the browser publishes with its key while the link is valid
check('the relay accepts the host\'s key for its own stream', await relay(J.stream, KEY) === true);
check('…not a wrong key', await relay(J.stream, KEY + 'x') === false);
check('…not on another path', await relay(J.stream, KEY, 'host-other') === false);
r = await H.c.rpc('gs_host_status', { p_session: S.id }); check('the host page sees the relay received its stream', r.data && !!r.data.last_publish, r.data);

// ---- talkback
r = await H.c.rpc('bc_talk_join', { p_session: S.id, p_client: 'hostclient1', p_kind: 'crew' }); check('the host joins its session\'s talkback', !r.error, errOf(r));
r = await H.c.rpc('bc_talk_join', { p_session: S2.id, p_client: 'hostclient2', p_kind: 'crew' }); check('…not another session\'s', !!r.error);
r = await H.c.rpc('bc_talk_join', { p_session: S.id, p_client: 'hostclient3', p_kind: 'scanner' }); check('…and not as a scanner', !!r.error);
r = await rpc('producer', 'bc_talk_join', { p_session: S.id, p_client: 'prodclient1', p_kind: 'crew' });
check('the crew sees "Ana Live (host)"', !r.error && r.data.peers.some(p => p.name === 'Ana Live (host)'), r.data && r.data.peers);
r = await H.c.rpc('bc_talk_join', { p_session: S.id, p_client: 'hostclient1', p_kind: 'crew' });
check('the host sees the producer in talkback', !r.error && r.data.peers.some(p => p.client_id === 'prodclient1'), r.data);
r = await H.c.rpc('bc_talk_signal', { p_session: S.id, p_client: 'hostclient1', p_to_client: 'prodclient1', p_kind: 'offer', p_payload: { sdp: 'x' } });
check('the host can signal the producer', !r.error, errOf(r));
r = await H.c.from('talk_peers').select('client_id').eq('session_id', S.id); check('the host reads its session\'s talkback peers (Realtime)', !r.error && r.data.length >= 2, errOf(r) || r.data);

// ---- OBS: the session's OBS computers get the host; other sessions' do not
const T = (await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S.id, p_label: 'Studio OBS', p_ttl_hours: 12, p_scope: 'obs' })).data;
const T2 = (await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S2.id, p_label: 'Other OBS', p_ttl_hours: 12, p_scope: 'obs' })).data;
r = await anon.rpc('bc_obs_reporters', { p_token: T.token, p_new_login: false });
check('bc_obs_reporters lists the host for its session with kind host', !r.error && r.data.ok && r.data.reporters.some(x => x.name === J.stream && x.kind === 'host' && x.label === 'Ana Live'), errOf(r) || r.data);
r = await anon.rpc('bc_obs_reporters', { p_token: T2.token, p_new_login: false });
check('…but not to another session\'s OBS', !r.error && r.data.ok && !r.data.reporters.some(x => x.name === J.stream), errOf(r) || r.data);
r = await rpc('producer', 'gs_relay_preview'); check('members\' preview list includes the host, marked as host', !r.error && r.data.reporters.some(x => x.name === J.stream && x.kind === 'host'), errOf(r));
r = await rpc('producer', 'gs_reporters_admin'); check('the Reporters… dialog does not list hosts', !r.error && !r.data.reporters.some(x => x.stream_name === J.stream), errOf(r));
const rowId = (await admin.from('field_reporters').select('id').eq('stream_name', J.stream).single()).data.id;
r = await rpc('producer', 'gs_reporter_decide', { p_id: rowId, p_status: 'revoked' }); check('…and cannot turn a host off from there', /host/.test(errOf(r) || ''), errOf(r));

// ---- limits and the producer's list
const H2 = await host(), H3 = await host();
r = await H2.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ben', p_key_hash: mtx('k2' + KEY) }); const J2 = r.data;
check('a second host joins (limit 2)', !r.error && J2.ok && J2.stream !== J.stream, errOf(r));
r = await H3.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Cy', p_key_hash: mtx('k3' + KEY) }); check('a third is refused (over the limit)', /limit/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'gs_producer_links', { p_session: S.id });
const row = r.data && r.data.find(x => x.id === L.id);
check('the producer\'s list shows the host link with its hosts and streams', !r.error && row && row.kind === 'host' && row.guests.length === 2 && row.guests.some(g => g.name === 'Ana Live' && g.stream === J.stream && g.last_publish), errOf(r) || row);

// ---- removing one host, then revoking the link
r = await rpc('producer', 'gs_producer_link_revoke', { p_link: L.id, p_user: H2.id }); check('the producer removes one host', !r.error && r.data.removed === 1, errOf(r));
check('…whose key stops working at once', await relay(J2.stream, 'k2' + KEY) === false);
r = await H2.c.rpc('gs_host_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Ben', p_key_hash: mtx('k2' + KEY) }); check('…and who cannot simply join again', /removed you/.test(errOf(r) || ''), errOf(r));
r = await H2.c.rpc('gs_host_status', { p_session: S.id }); check('…and whose page says removed', r.data && r.data.ok === false && r.data.reason === 'removed', r.data);
check('the other host still streams', await relay(J.stream, KEY) === true);
r = await rpc('producer', 'gs_producer_link_revoke', { p_link: L.id }); check('the producer turns the link off', !r.error, errOf(r));
check('the host\'s key stops working', await relay(J.stream, KEY) === false);
r = await H.c.rpc('bc_talk_join', { p_session: S.id, p_client: 'hostclient1', p_kind: 'crew' }); check('…and talkback refuses the host', !!r.error);
r = await H.c.from('talk_peers').select('client_id').eq('session_id', S.id); check('…who no longer reads the peer list', !r.error && r.data.length === 0, errOf(r) || r.data);
r = await anon.rpc('bc_obs_reporters', { p_token: T.token, p_new_login: false }); check('…and OBS no longer lists the host', !r.error && !r.data.reporters.some(x => x.name === J.stream), r.data);
r = await H.c.rpc('gs_host_status', { p_session: S.id }); check('the host page says the link was turned off', r.data && r.data.ok === false && r.data.reason === 'removed', r.data);

// ---- a session ending ends hosting
r = await rpc('producer', 'gs_producer_link_create', { p_session: S2.id, p_kind: 'host' }); const L2 = r.data;
const H4 = await host();
r = await H4.c.rpc('gs_host_link_redeem', { p_code: L2.code, p_passcode: L2.passcode, p_name: 'Dee', p_key_hash: mtx('k4' + KEY) }); const J4 = r.data;
check('a host joins the other session', !r.error && J4.ok, errOf(r));
check('…and streams', await relay(J4.stream, 'k4' + KEY) === true);
await admin.from('broadcast_sessions').update({ status: 'ended' }).eq('id', S2.id);
check('when the session ends the host\'s key stops working', await relay(J4.stream, 'k4' + KEY) === false);
r = await H4.c.rpc('gs_host_status', { p_session: S2.id }); check('…and the host page says ended', r.data && r.data.ok === false && r.data.reason === 'ended', r.data);

// ---- field reporters are unaffected
await admin.from('field_reporters').insert({ stream_name: 'rep-' + tag, label: 'Field ' + tag, status: 'approved', key_hash: mtx('rk' + tag) });
check('an approved field reporter still streams', await relay('rep-' + tag, 'rk' + tag) === true);
r = await anon.rpc('bc_obs_reporters', { p_token: T.token, p_new_login: false });
check('…and is listed to OBS as kind reporter', !r.error && r.data.reporters.some(x => x.name === 'rep-' + tag && x.kind === 'reporter'), r.data);
await admin.from('field_reporters').delete().eq('stream_name', 'rep-' + tag);

process.exit(summary() ? 1 : 0);
