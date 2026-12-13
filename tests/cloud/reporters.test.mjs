/* Field reporter self sign-up and the relay login check (migration 20261213000000_reporter_signup; local Supabase). */
import { createHash, randomBytes } from 'node:crypto';
import { users, admin, anonClient, check, summary, errOf } from './env.mjs';
const tag = 'rep' + Date.now().toString(36);
console.log('Field reporters — users tagged', tag);
const U = await users(tag);
const anon = anonClient();
const mtx = s => 'sha256:' + createHash('sha256').update(s).digest('base64');
const hex = s => createHash('sha256').update(s).digest('hex');
const phone = () => { const key = randomBytes(18).toString('base64url'), claim = randomBytes(24).toString('base64url'); return { key, claim, kh: mtx(key), ch: hex(claim) }; };
const auth = (user, password, action, path) => admin.rpc('gs_relay_auth', { p_user: user, p_password: password, p_action: action, p_path: path });

// the migration moves the relay's existing reporters over as approved 'legacy' rows; other suites may clear the local
// table, so put kyle-field's moved-over row back (same hash as the migration's seed) before testing it
await admin.from('field_reporters').upsert({ stream_name: 'kyle-field', label: 'Kyle (Northern CA)', status: 'approved', legacy: true,
  key_hash: 'sha256:fMDbfsmiBILXaPuguMjrxLs5UNFz6A8zVTp6OSIt5VQ=' }, { onConflict: 'stream_name' });

// relay set up (admin), join link
let r = await U.admin.c.rpc('gs_set_relay_config', { p_whep_base: 'https://relay.example.org', p_preview_user: 'preview', p_preview_pass: 'preview-pass-' + tag + '-xyz', p_reporters: [] });
check('admin sets up the relay', !r.error, errOf(r));
r = await U.producer.c.rpc('gs_reporter_join_link', { p_rotate: true }); check('producer makes a fresh join link', !r.error && /^[A-Za-z0-9_-]{16,}$/.test(r.data.join_code) && r.data.join_open, errOf(r) || r.data);
const J = r.data.join_code;
r = await U.editor.c.rpc('gs_reporter_join_link', { p_rotate: true }); check('an editor cannot change the join link', !!r.error);
r = await anon.rpc('gs_reporter_join_link', {}); check('anonymous cannot read the join link', !!r.error);
r = await U.viewer.c.rpc('gs_reporters_admin'); check('viewers cannot see the reporter list', !!r.error);

// a reporter's phone (no account) asks to join
const A = phone();
r = await anon.rpc('gs_reporter_request', { p_join: 'wrong-code-wrong-code', p_label: 'Jane Doe', p_contact: null, p_key_hash: A.kh, p_claim_hash: A.ch }); check('wrong join code refused', !!r.error && /not valid/.test(errOf(r)), errOf(r));
r = await anon.rpc('gs_reporter_request', { p_join: J, p_label: 'J', p_contact: null, p_key_hash: A.kh, p_claim_hash: A.ch }); check('a one-letter name is refused', !!r.error);
r = await anon.rpc('gs_reporter_request', { p_join: J, p_label: 'Jane Doe', p_contact: null, p_key_hash: 'plain-key', p_claim_hash: A.ch }); check('a plain key (not a hash) is refused', !!r.error);
r = await anon.rpc('gs_reporter_request', { p_join: J, p_label: 'José Ñúñez ' + tag, p_contact: '555-0100', p_key_hash: A.kh, p_claim_hash: A.ch });
check('a phone with the join link sends a request and gets a stream name from the name', !r.error && r.data.status === 'pending' && /^jose-nunez-rep/.test(r.data.stream_name), errOf(r) || r.data);
const ra = r.data;
const B = phone();
r = await anon.rpc('gs_reporter_request', { p_join: J, p_label: 'José Ñúñez ' + tag, p_contact: null, p_key_hash: B.kh, p_claim_hash: B.ch });
check('the same name again gets its own stream name', !r.error && r.data.stream_name === ra.stream_name + '-2', errOf(r) || r.data);
const rb = r.data;

r = await anon.rpc('gs_reporter_status', { p_id: ra.id, p_claim: 'not-the-token' }); check('status needs the phone\'s own token', !r.error && r.data.status === 'unknown', r.data);
r = await anon.rpc('gs_reporter_status', { p_id: ra.id, p_claim: A.claim }); check('pending: no relay details yet', !r.error && r.data.status === 'pending' && !('srt_passphrase' in r.data), r.data);
r = await auth(ra.stream_name, A.key, 'publish', ra.stream_name); check('relay: a pending reporter cannot publish', !r.error && r.data === false, errOf(r) || r.data);
r = await anon.rpc('gs_relay_auth', { p_user: ra.stream_name, p_password: A.key, p_action: 'publish', p_path: ra.stream_name }); check('only the service role (relay-auth) may ask the relay question', !!r.error);
r = await anon.from('field_reporters').select('*'); check('no table access for anonymous', !!r.error || r.data.length === 0);
r = await U.admin.c.from('field_reporters').select('*'); check('no table access even for an administrator (functions only)', !!r.error || r.data.length === 0);

// producer approves
r = await U.producer.c.rpc('gs_reporters_admin'); check('producer sees the waiting requests first', !r.error && r.data.reporters[0].status === 'pending' && r.data.reporters.some(x => x.id === ra.id && x.contact === '555-0100') && !JSON.stringify(r.data).includes(A.kh), errOf(r));
r = await U.editor.c.rpc('gs_reporter_decide', { p_id: ra.id, p_status: 'approved' }); check('an editor cannot approve', !!r.error);
r = await U.producer.c.rpc('gs_reporter_decide', { p_id: ra.id, p_status: 'approved', p_label: 'José (Field 1)' }); check('producer approves (and renames)', !r.error, errOf(r));
r = await U.admin.c.rpc('gs_set_relay_srt', { p_host: 'relay.example.org', p_port: 8890, p_passphrase: 'pass phrase', p_latency_ms: 2000 }); check('a passphrase with a space is refused', !!r.error);
r = await U.producer.c.rpc('gs_set_relay_srt', { p_host: 'relay.example.org', p_port: 8890, p_passphrase: 'abcdefghijkl', p_latency_ms: 2000 }); check('only admins set the SRT passphrase', !!r.error);
r = await U.admin.c.rpc('gs_set_relay_srt', { p_host: 'Relay.Example.org', p_port: 8890, p_passphrase: 'srt-pass-' + tag, p_latency_ms: 2500 }); check('admin sets the SRT address and passphrase', !r.error, errOf(r));
r = await anon.rpc('gs_reporter_status', { p_id: ra.id, p_claim: A.claim });
check('approved phone gets the Larix details', !r.error && r.data.status === 'approved' && r.data.label === 'José (Field 1)' && r.data.srt_host === 'relay.example.org' && r.data.srt_port === 8890 && r.data.srt_passphrase === 'srt-pass-' + tag && r.data.srt_latency_ms === 2500, r.data);
r = await anon.rpc('gs_reporter_status', { p_id: rb.id, p_claim: B.claim }); check('the other (still pending) phone does not', r.data.status === 'pending' && !r.data.srt_passphrase, r.data);

// relay login check
r = await auth(ra.stream_name, A.key, 'publish', ra.stream_name); check('relay: approved reporter publishes to their own stream', r.data === true, errOf(r) || r.data);
r = await auth(ra.stream_name, A.key, 'publish', rb.stream_name); check("relay: …but not to someone else's", r.data === false);
r = await auth(ra.stream_name, B.key, 'publish', ra.stream_name); check('relay: wrong key refused', r.data === false);
r = await auth(ra.stream_name, A.key, 'read', ra.stream_name); check('relay: a reporter key cannot read', r.data === false);
r = await auth(ra.stream_name, A.key, 'api', ra.stream_name); check('relay: other actions refused', r.data === false);
r = await auth('preview', 'preview-pass-' + tag + '-xyz', 'read', ra.stream_name); check('relay: the preview login reads', r.data === true);
r = await auth('preview', 'preview-pass-' + tag + '-xyz', 'publish', 'preview'); check('relay: the preview login cannot publish', r.data === false);
r = await auth('preview', 'wrong', 'read', ra.stream_name); check('relay: wrong preview password refused', r.data === false);
r = await auth('kyle-field', 'wrong', 'publish', 'kyle-field'); check('relay: moved-over reporter needs its real key', r.data === false);
r = await admin.from('field_reporters').select('last_publish').eq('id', ra.id).single(); check('last publish time recorded', !!r.data.last_publish, r.data);
r = await U.viewer.c.rpc('gs_relay_preview'); check('preview tiles list approved reporters only (incl. the moved-over ones)', !r.error && r.data.reporters.some(x => x.name === ra.stream_name && x.label === 'José (Field 1)') && !r.data.reporters.some(x => x.name === rb.stream_name) && r.data.reporters.some(x => x.name === 'kyle-field'), errOf(r) || r.data.reporters);

// revoke, delete, join link off / rotated
r = await U.producer.c.rpc('gs_reporter_decide', { p_id: ra.id, p_status: 'revoked' }); check('producer revokes (lost phone)', !r.error, errOf(r));
r = await auth(ra.stream_name, A.key, 'publish', ra.stream_name); check('relay: revoked key refused at once', r.data === false);
r = await anon.rpc('gs_reporter_status', { p_id: ra.id, p_claim: A.claim }); check('revoked phone is told and loses the details', r.data.status === 'revoked' && !r.data.srt_passphrase, r.data);
r = await U.producer.c.rpc('gs_reporter_decide', { p_id: rb.id, p_status: 'deleted' }); check('producer declines (deletes) a request', !r.error, errOf(r));
r = await anon.rpc('gs_reporter_status', { p_id: rb.id, p_claim: B.claim }); check('declined phone is told', r.data.status === 'unknown');
r = await U.producer.c.rpc('gs_reporter_join_link', { p_open: false }); check('producer closes sign-ups', !r.error && r.data.join_open === false && r.data.join_code === J, errOf(r) || r.data);
const C2 = phone();
r = await anon.rpc('gs_reporter_request', { p_join: J, p_label: 'Late ' + tag, p_contact: null, p_key_hash: C2.kh, p_claim_hash: C2.ch }); check('closed: requests refused', !!r.error && /closed/.test(errOf(r)), errOf(r));
r = await U.producer.c.rpc('gs_reporter_join_link', { p_rotate: true, p_open: true }); check('new link', !r.error && r.data.join_code !== J);
r = await anon.rpc('gs_reporter_request', { p_join: J, p_label: 'Late ' + tag, p_contact: null, p_key_hash: C2.kh, p_claim_hash: C2.ch }); check('the old link stops working after a new one is made', !!r.error && /not valid/.test(errOf(r)));
r = await admin.from('audit_log').select('action').in('action', ['reporter.request', 'reporter.approved', 'reporter.revoked', 'reporter.deleted']).gte('at', new Date(Date.now() - 600000).toISOString());
check('requests and decisions are audited', ['reporter.request', 'reporter.approved', 'reporter.revoked', 'reporter.deleted'].every(a => r.data.some(x => x.action === a)), r.data && r.data.map(x => x.action));
await admin.from('field_reporters').delete().like('label', '%' + tag + '%');
await admin.from('field_reporters').delete().eq('label', 'José (Field 1)');
summary();
