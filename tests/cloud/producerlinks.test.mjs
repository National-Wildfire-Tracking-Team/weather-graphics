/* Producer links (local Supabase stack): a URL + passcode makes an anonymous sign-in a guest producer of ONE session.
   Run: see tests/cloud/README.md (needs enable_anonymous_sign_ins = true in supabase/config.toml). */
import { users, admin, anonClient, check, summary, errOf, png } from './env.mjs';
const tag = 'pl' + Date.now().toString(36);
console.log('Producer links — users tagged', tag);
const U = await users(tag);
const rpc = (u, fn, args) => U[u].c.rpc(fn, args);
const ver = async id => (await U.producer.c.from('broadcast_sessions').select('version,controller_id').eq('id', id).single()).data;
const guest = async () => { const c = anonClient(); const r = await c.auth.signInAnonymously(); if (r.error) throw r.error; return { c, id: r.data.user.id }; };

let r = await rpc('producer', 'bc_create_session', { p_title: 'Links ' + tag, p_type: 'severe', p_broadcaster: U.broadcaster.id });
const S = r.data; check('session created', !r.error, errOf(r));
r = await rpc('producer', 'bc_create_session', { p_title: 'Other ' + tag, p_type: 'severe' }); const S2 = r.data;

// ---- who may create links
r = await rpc('editor', 'gs_producer_link_create', { p_session: S.id }); check('an editor cannot create a producer link', !!r.error);
r = await rpc('broadcaster', 'gs_producer_link_create', { p_session: S.id }); check('a broadcaster cannot create a producer link', !!r.error);
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_label: 'Remote producer', p_hours: 4, p_max_guests: 1 });
const L = r.data; check('a producer creates a link: 32-hex code + 6-digit passcode, returned once', !r.error && /^[0-9a-f]{32}$/.test(L.code) && /^\d{6}$/.test(L.passcode), errOf(r) || L);
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_passcode: 'abc' }); check('passcodes shorter than 4 characters refused', !!r.error);
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_hours: 100 }); check('links longer than 72 h refused', !!r.error);
r = await admin.from('producer_links').select('code_hash,pass_hash').eq('id', L.id).single();
check('only hashes are stored (sha256 code, bcrypt passcode)', r.data && r.data.code_hash !== L.code && /^\$2[aby]\$/.test(r.data.pass_hash), r.data);
r = await U.producer.c.from('producer_links').select('*'); check('nobody reads the links table directly', !!r.error || r.data.length === 0);

// ---- joining
const G = await guest();
r = await G.c.rpc('gs_me'); check('a fresh anonymous sign-in has no role', r.data && r.data.role === null, r.data);
r = await G.c.from('broadcast_sessions').select('id'); check('…and sees no sessions', !r.error && r.data.length === 0);
r = await G.c.rpc('gs_producer_link_redeem', { p_code: L.code, p_passcode: '000000' === L.passcode ? '111111' : '000000', p_name: 'Sam' }); check('wrong passcode refused', !r.error && r.data.ok === false && /Wrong passcode/.test(r.data.error), errOf(r) || r.data);
r = await G.c.rpc('gs_producer_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: '   ' }); check('a name is required', !!r.error);
r = await G.c.rpc('gs_producer_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Sam Remote' });
check('right passcode + name joins the session', !r.error && r.data.session_id === S.id && r.data.member === false, errOf(r));
r = await G.c.rpc('gs_me'); check('gs_me: role guest, name, guest_session, no email', r.data && r.data.role === 'guest' && r.data.display_name === 'Sam Remote' && r.data.guest_session === S.id && !r.data.email, r.data);
r = await G.c.from('broadcast_sessions').select('id'); check('the guest sees only that session', !r.error && r.data.length === 1 && r.data[0].id === S.id, r.data);
r = await G.c.from('org_members').select('email'); check('the guest cannot read the team list (emails)', !r.error && r.data.length === 0, r.data);
r = await G.c.from('audit_log').select('id'); check('the guest cannot read the audit log', !r.error && r.data.length === 0);
const G2 = await guest();
r = await G2.c.rpc('gs_producer_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Second' }); check('the link refuses people over its limit (max 1)', /limit/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer2', 'gs_producer_link_redeem', { p_code: L.code, p_passcode: 'x', p_name: 'x' }); check('a team member opening a link just goes to the session (no guest row)', !r.error && r.data.member === true, errOf(r));

// ---- what the guest can do
r = await G.c.rpc('bc_acquire_control', { p_session: S.id }); check('the guest takes control of its session', !r.error && r.data.controller_id === G.id, errOf(r));
r = await G.c.rpc('bc_acquire_control', { p_session: S2.id }); check('…but not of another session', !!r.error);
r = await G.c.rpc('bc_heartbeat', { p_session: S.id, p_kind: 'deck', p_label: 'Deck', p_client: 'guest-deck-1' }); check('heartbeats work', !r.error, errOf(r));
r = await G.c.rpc('bc_map_preview_save', { p_session: S.id, p_state: { camera: { center: [-90, 35], zoom: 5 } }, p_expected_version: null });
check('the guest edits the shared map preview', !r.error || /version|valid/.test(errOf(r)), errOf(r));
r = await G.c.rpc('bc_create_preview', { p_session: S.id, p_name: 'Raw upload', p_png_base64: png(), p_overlay: true }); check('the guest cannot preview a raw upload (library only)', !!r.error);
const proj = await U.producer.c.from('projects').insert({ owner_id: U.producer.id, name: 'Lib ' + tag, data: {} }).select().single();
if (proj.error) console.log('  (project insert:', errOf(proj), ')');
if (proj.data) {
  r = await G.c.rpc('bc_create_preview', { p_session: S.id, p_name: 'Lib graphic', p_png_base64: png(), p_overlay: true, p_project: proj.data.id, p_project_version: 1 });
  check('the guest previews a shared-library graphic', !r.error, errOf(r));
  const v = await ver(S.id);
  r = await G.c.rpc('bc_publish', { p_session: S.id, p_revision: r.data.id, p_mode: 'take', p_expected_version: v.version }); check('…and takes it live (in control)', !r.error, errOf(r));
  r = await G.c.rpc('bc_clear', { p_session: S.id, p_expected_version: r.data.version }); check('…and clears it', !r.error, errOf(r));
}
r = await G.c.rpc('bc_talk_join', { p_session: S.id, p_client: 'guestclient1', p_kind: 'crew' }); check('the guest joins talkback', !r.error, errOf(r));
r = await rpc('producer', 'bc_talk_join', { p_session: S.id, p_client: 'prodclient1', p_kind: 'crew' });
check('the crew sees the guest as "Sam Remote (guest)"', !r.error && r.data.peers.some(p => p.name === 'Sam Remote (guest)'), r.data && r.data.peers);

// ---- what the guest cannot do
let v = await ver(S.id);
r = await G.c.rpc('bc_add_member', { p_session: S.id, p_user: U.editor.id, p_role: 'editor', p_expected_version: v.version }); check('the guest cannot add members', /guests cannot/.test(errOf(r) || ''), errOf(r));
r = await G.c.rpc('bc_set_status', { p_session: S.id, p_status: 'ended', p_expected_version: v.version }); check('the guest cannot end the session', /guests cannot/.test(errOf(r) || ''), errOf(r));
r = await G.c.rpc('bc_transfer_control', { p_session: S.id, p_to: U.producer2.id, p_expected_version: v.version }); check('the guest cannot hand control to someone else', !!r.error);
r = await G.c.rpc('bc_issue_output_token', { p_session: S.id, p_label: 'x', p_ttl_hours: 1, p_scope: 'map' }); check('the guest cannot issue OBS outputs', !!r.error);
r = await G.c.rpc('bc_create_session', { p_title: 'nope', p_type: 'severe' }); check('the guest cannot create sessions', !!r.error);
r = await G.c.rpc('gs_producer_link_create', { p_session: S.id }); check('the guest cannot make more links', !!r.error);
r = await G.c.rpc('gs_pending_accounts'); check('the guest is not an administrator', !!r.error);
r = await rpc('admin', 'gs_pending_accounts'); check('anonymous sign-ins are not listed as accounts awaiting approval', !r.error && !r.data.some(u => u.user_id === G.id || u.user_id === G2.id), errOf(r));

// ---- listing and revoking
r = await rpc('producer', 'gs_producer_links', { p_session: S.id });
check('the producer lists links with who is using them and who controls', !r.error && r.data[0].guests.length === 1 && r.data[0].guests[0].name === 'Sam Remote' && r.data[0].guests[0].controller === true && r.data[0].failed_attempts === 1, errOf(r) || r.data);
r = await rpc('editor', 'gs_producer_links', { p_session: S.id }); check('an editor cannot list links', !!r.error);
r = await rpc('producer', 'gs_producer_link_revoke', { p_link: L.id }); check('the producer revokes the link', !r.error && r.data.removed === 1, errOf(r));
v = await ver(S.id); check('revoking frees control the guest held', v.controller_id === null, v);
r = await G.c.rpc('gs_me'); check('the guest has no role any more', r.data && r.data.role === null, r.data);
r = await G.c.from('broadcast_sessions').select('id'); check('…and sees nothing', !r.error && r.data.length === 0);
r = await G.c.rpc('bc_acquire_control', { p_session: S.id }); check('…and cannot take control', !!r.error);
r = await G2.c.rpc('gs_producer_link_redeem', { p_code: L.code, p_passcode: L.passcode, p_name: 'Late' }); check('a revoked link cannot be used', /turned off/.test(errOf(r) || ''), errOf(r));

// ---- brute force: 25 wrong passcodes turn the link off; ended sessions end guest access
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_passcode: 'correct horse' }); const L2 = r.data;
await admin.from('producer_links').update({ failed_attempts: 24 }).eq('id', L2.id);
const G3 = await guest();
r = await G3.c.rpc('gs_producer_link_redeem', { p_code: L2.code, p_passcode: 'wrong', p_name: 'x' }); check('wrong passcodes are counted', r.data && r.data.ok === false, errOf(r) || r.data);
r = await G3.c.rpc('gs_producer_link_redeem', { p_code: L2.code, p_passcode: 'correct horse', p_name: 'x' }); check('25 wrong passcodes turn the link off', /turned off/.test(errOf(r) || ''), errOf(r));
r = await rpc('producer', 'gs_producer_link_create', { p_session: S.id, p_passcode: 'correct horse' }); const L3 = r.data;
const G4 = await guest();
r = await G4.c.rpc('gs_producer_link_redeem', { p_code: L3.code, p_passcode: 'correct horse', p_name: 'Pat' }); check('a chosen passcode works', !r.error, errOf(r));
r = await rpc('producer', 'gs_producer_link_revoke', { p_link: L3.id, p_user: G4.id }); check('the producer can remove one person', !r.error && r.data.removed === 1, errOf(r));
r = await G4.c.rpc('gs_me'); check('…who loses access', r.data && r.data.role === null);
r = await G4.c.rpc('gs_producer_link_redeem', { p_code: L3.code, p_passcode: 'correct horse', p_name: 'Pat' }); check('…and can rejoin while the link is on', !r.error, errOf(r));
await rpc('producer', 'bc_acquire_control', { p_session: S.id }); v = await ver(S.id);
r = await rpc('producer', 'bc_set_status', { p_session: S.id, p_status: 'ended', p_expected_version: v.version }); check('producer ends the session', !r.error, errOf(r));
r = await G4.c.rpc('gs_me'); check('ending the session ends guest access', r.data && r.data.role === null, r.data);
r = await G4.c.rpc('gs_producer_link_redeem', { p_code: L3.code, p_passcode: 'correct horse', p_name: 'Pat' }); check('links of an ended session cannot be used', /ended/.test(errOf(r) || ''), errOf(r));

process.exit(summary() ? 1 : 0);
