/* Field reporter sources for OBS bridges (migration 20261213202037_obs_reporter_sources; local Supabase):
   bc_obs_reporters (approved reporters, SRT address, a read login per bridge link, password handed out only when made or
   replaced) and gs_relay_auth (a bridge's read login works until its link is revoked). Run: node obsreporters.test.mjs */
import { users, admin, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'obr' + Date.now().toString(36);
console.log('OBS reporter sources — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const auth = (user, password, action, path) => admin.rpc('gs_relay_auth', { p_user: user, p_password: password, p_action: action, p_path: path }).then(r => r.data);
const reps = (token, again) => anon.rpc('bc_obs_reporters', { p_token: token, p_new_login: !!again });

// relay: preview set up, SRT address NOT set yet; two approved reporters and one waiting
await admin.from('field_reporters').delete().neq('stream_name', '');
await admin.from('relay_config').delete().eq('id', true);
let r = await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: 'https://relay.example.org', p_preview_user: 'preview', p_preview_pass: 'preview-pass-' + tag + '-xyz', p_reporters: [] });
check('admin sets up the relay (no SRT address yet)', !r.error, errOf(r));
await admin.from('field_reporters').insert([{ stream_name: 'jane-doe', label: 'Jane Doe', status: 'approved' }, { stream_name: 'bob-field', label: 'Bob', status: 'approved' }, { stream_name: 'waiting-one', label: 'Waiting', status: 'pending' }]);

const S = (await U.producer.c.rpc('bc_create_session', { p_title: 'OBS reporters ' + tag, p_type: 'wildfire', p_broadcaster: U.broadcaster.id })).data;
r = await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S.id, p_label: 'Studio OBS', p_ttl_hours: 12, p_scope: 'obs' });
check('broadcaster makes an OBS bridge link', !r.error && /^[0-9a-f]{64}$/.test(r.data.token), errOf(r));
const T = r.data;
const G = (await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S.id, p_label: 'graphics', p_ttl_hours: 12 })).data;

r = await reps('nope'); check('an invalid link is refused', !r.error && r.data.ok === false && r.data.reason === 'invalid', r.data);
r = await reps(G.token); check('a graphics output link (not an OBS link) is refused', !r.error && r.data.ok === false && r.data.reason === 'invalid', r.data);
r = await reps(T.token);
check('without an SRT address: the reporters, but no address and no read login', !r.error && r.data.ok && r.data.srt === null && r.data.reader === null && r.data.reporters.length === 2, errOf(r) || r.data);
check('only approved reporters, with their names (kind reporter)', JSON.stringify(r.data.reporters) === JSON.stringify([{ kind: 'reporter', name: 'bob-field', label: 'Bob' }, { kind: 'reporter', name: 'jane-doe', label: 'Jane Doe' }]), r.data.reporters);
check('no read login was made yet', !(await admin.from('relay_readers').select('name').eq('token_id', T.id)).data.length);

await admin.from('relay_config').update({ srt_host: 'relay.example.org', srt_port: 8890, srt_passphrase: null }).eq('id', true);
r = await reps(T.token); check('an SRT address without a passphrase: still no address and no read login (the relay needs both)', !r.error && r.data.ok && r.data.srt === null && r.data.reader === null, errOf(r) || r.data);
r = await U.admin.c.rpc('gs_set_relay_srt', { p_host: 'relay.example.org', p_port: 8890, p_passphrase: 'abcdefghijkl', p_latency_ms: 2500 }); check('admin sets the SRT address', !r.error, errOf(r));
r = await reps(T.token);
check('first call: SRT address + a read login of its own for this bridge, with its password', !r.error && r.data.ok && r.data.srt.host === 'relay.example.org' && r.data.srt.port === 8890 && r.data.srt.latency_ms === 2500 &&
  /^obs-[0-9a-f]{12}$/.test(r.data.reader.user) && /^[0-9a-f]{32}$/.test(r.data.reader.pass), errOf(r) || r.data);
check('the relay SRT passphrase is sent to the bridge (OBS cannot read the relay without it)', r.data.srt.passphrase === 'abcdefghijkl', r.data.srt);
const USER = r.data.reader.user, P1 = r.data.reader.pass;
const row = (await admin.from('relay_readers').select('*').eq('name', USER)).data[0];
check('only a hash of the read password is stored', row && row.token_id === T.id && /^sha256:/.test(row.pass_hash) && !row.pass_hash.includes(P1), row);
r = await reps(T.token); check('later calls: same login, password not sent again', !r.error && r.data.reader.user === USER && r.data.reader.pass === null, r.data);

check('the relay accepts the bridge\'s read login for any reporter', await auth(USER, P1, 'read', 'jane-doe') === true && await auth(USER, P1, 'read', 'bob-field') === true);
check('a wrong password is refused', await auth(USER, 'x' + P1.slice(1), 'read', 'jane-doe') === false);
check('the read login cannot publish', await auth(USER, P1, 'publish', USER) === false && await auth(USER, P1, 'publish', 'jane-doe') === false);
check('the preview login still works', await auth('preview', 'preview-pass-' + tag + '-xyz', 'read', 'jane-doe') === true);

r = await reps(T.token, true);
check('replacing the login gives a new password for the same user', !r.error && r.data.reader.user === USER && /^[0-9a-f]{32}$/.test(r.data.reader.pass) && r.data.reader.pass !== P1, r.data);
const P2 = r.data.reader.pass;
check('after replacing, the old password stops working and the new one works', await auth(USER, P1, 'read', 'jane-doe') === false && await auth(USER, P2, 'read', 'jane-doe') === true);
const audit = (await admin.from('audit_log').select('action,detail').eq('session_id', S.id).eq('action', 'obs.reader')).data;
check('making / replacing a read login is audited (no password in the log)', audit.length === 2 && !JSON.stringify(audit).includes(P2), audit);

// a second bridge gets its own login
const T2 = (await U.broadcaster.c.rpc('bc_issue_output_token', { p_session: S.id, p_label: 'Backup OBS', p_ttl_hours: 12, p_scope: 'obs' })).data;
r = await reps(T2.token); check('another OBS bridge gets a different read login', !r.error && r.data.reader.user !== USER && /^[0-9a-f]{32}$/.test(r.data.reader.pass), r.data);
const U2 = r.data.reader.user, P3 = r.data.reader.pass;

// renewing keeps the login; revoking turns it off at the relay
r = await U.broadcaster.c.rpc('bc_output_token_admin', { p_token_id: T.id, p_action: 'extend', p_hours: 24 }); check('renew the first link', !r.error, errOf(r));
check('renewing the link keeps its read login working', await auth(USER, P2, 'read', 'jane-doe') === true);
r = await U.broadcaster.c.rpc('bc_output_token_admin', { p_token_id: T.id, p_action: 'revoke' }); check('revoke the first link', !r.error, errOf(r));
check('revoking the link turns its read login off at the relay', await auth(USER, P2, 'read', 'jane-doe') === false);
check('the other bridge\'s login is unaffected', await auth(U2, P3, 'read', 'jane-doe') === true);
r = await reps(T.token); check('a revoked link gets nothing', !r.error && r.data.ok === false && r.data.reason === 'revoked', r.data);

// ended session
r = await U.producer.c.rpc('bc_end_session', { p_session: S.id, p_expected_version: (await U.producer.c.from('broadcast_sessions').select('version').eq('id', S.id).single()).data.version });
check('end the session', !r.error, errOf(r));
r = await reps(T2.token); check('after the session ends the bridge gets nothing (until the link is moved)', !r.error && r.data.ok === false && r.data.reason === 'ended', r.data);

r = await U.producer.c.from('relay_readers').select('*'); check('signed-in users cannot read relay_readers', !!r.error || !r.data.length);
r = await anon.rpc('gs_relay_auth', { p_user: U2, p_password: P3, p_action: 'read', p_path: 'x' }); check('only the relay (service role) can call gs_relay_auth', !!r.error);
process.exit(summary() ? 1 : 0);
