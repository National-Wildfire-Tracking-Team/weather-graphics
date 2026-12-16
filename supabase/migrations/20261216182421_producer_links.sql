-- Producer links (part 2 of 2): "with a URL and a password, you can produce one of our broadcasts".
--
-- A producer or administrator creates a link for ONE session: /live-map/control/<session>#p=<code> plus a passcode.
-- Whoever opens it types the passcode and a name; the page signs in anonymously (Supabase anonymous sign-in) and
-- redeems the link, which makes that anonymous user a GUEST PRODUCER of that session only:
--   * gs_role() returns 'guest' while the link is valid (not revoked, not expired, session not ended);
--   * the guest sees only that session (gs_session_visible), can take control, prepare and take the live map,
--     switch OBS scenes (scene/preview/transition/source), preview/take/clear graphics from the shared library,
--     and use talkback;
--   * a guest cannot build/remove OBS scenes, issue OBS outputs, manage reporters, create sessions, add members,
--     change projects/templates/presets, see the team list (emails) or read the audit log.
-- Revoking a link (or the link expiring, or the session ending) ends the guest's access at once and frees control.
-- Codes are 128-bit random and stored as sha256; passcodes are bcrypt. 25 wrong passcodes revoke the link.

-- ---------------------------------------------------------------- tables (no direct client access: functions only)
create table public.producer_links (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  code_hash text not null unique,
  pass_hash text not null,
  label text not null check (char_length(label) between 1 and 80),
  max_guests int not null default 3 check (max_guests between 1 and 10),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null,
  failed_attempts int not null default 0,
  last_used_at timestamptz
);
create index producer_links_session_idx on public.producer_links (session_id, created_at desc);

create table public.session_guests (
  user_id uuid primary key references auth.users (id) on delete cascade,
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  link_id uuid not null references public.producer_links (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  joined_at timestamptz not null default now()
);
create index session_guests_link_idx on public.session_guests (link_id);
create index session_guests_session_idx on public.session_guests (session_id);

alter table public.producer_links enable row level security;
alter table public.session_guests enable row level security;
revoke all on public.producer_links, public.session_guests from public, anon, authenticated;

-- ---------------------------------------------------------------- role helpers
-- Team members keep their org role. Otherwise a valid guest gets 'guest'. Everything else (no row) stays null.
create or replace function public.gs_role() returns public.gs_role
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select m.role from public.org_members m where m.user_id = (select auth.uid()) and m.active),
    (select 'guest'::public.gs_role from public.session_guests g
       join public.producer_links l on l.id = g.link_id
       join public.broadcast_sessions s on s.id = g.session_id
      where g.user_id = (select auth.uid()) and l.revoked_at is null and l.expires_at > now()
        and s.status not in ('ended', 'archived')))
$$;

-- The guest's own session (null for team members and invalid guests).
create function public.gs_guest_session() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select g.session_id from public.session_guests g where g.user_id = (select auth.uid()) and public.gs_role() = 'guest'
$$;

-- True only for a valid guest of exactly this session (never null, so it is safe inside "not (...)").
create function public.gs_is_guest_of(p_session uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.gs_guest_session() = p_session, false)
$$;

create or replace function public.gs_session_visible(p_session uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.gs_has_role('admin', 'producer') or public.gs_is_guest_of(p_session) or exists (
    select 1 from public.broadcast_sessions s where s.id = p_session and public.gs_is_member() and public.gs_role() <> 'guest'
      and (auth.uid() in (s.created_by, s.producer_id, s.broadcaster_id, s.controller_id)
           or exists (select 1 from public.session_members m where m.session_id = s.id and m.user_id = auth.uid())))
$$;

create or replace function public.gs_me() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('user_id', auth.uid(),
    'email', case when g.user_id is null or m.user_id is not null then coalesce(m.email, (select email from auth.users where id = auth.uid())) end,
    'role', public.gs_role(), 'display_name', coalesce(m.display_name, g.display_name),
    'active', public.gs_role() is not null, 'guest_session', public.gs_guest_session())
  from (select 1) x left join public.org_members m on m.user_id = auth.uid() left join public.session_guests g on g.user_id = auth.uid()
$$;

create or replace function public.gs_audit(p_action text, p_session uuid, p_detail jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.audit_log (actor_id, actor_email, session_id, action, detail)
  values (auth.uid(), coalesce((select email from public.org_members where user_id = auth.uid()),
                               (select 'guest: ' || display_name from public.session_guests where user_id = auth.uid())),
          p_session, p_action, coalesce(p_detail, '{}'::jsonb))
$$;

-- Anonymous sign-ins are not accounts waiting for approval.
create or replace function public.gs_pending_accounts()
returns table (user_id uuid, email text, created_at timestamptz, email_confirmed boolean, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.gs_has_role('admin') then
    raise exception 'Only an administrator can see accounts waiting for approval.' using errcode = '42501';
  end if;
  return query
    select u.id, u.email::text, u.created_at, u.email_confirmed_at is not null, u.last_sign_in_at
    from auth.users u
    where not exists (select 1 from public.org_members m where m.user_id = u.id) and not coalesce(u.is_anonymous, false)
    order by u.created_at desc
    limit 500;
end $$;

-- ---------------------------------------------------------------- guests cannot read team emails or the audit log
drop policy if exists org_members_read on public.org_members;
create policy org_members_read on public.org_members for select to authenticated
  using (user_id = (select auth.uid()) or (public.gs_is_member() and public.gs_role() <> 'guest'));
drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated
  using (public.gs_has_role('admin', 'producer') or (session_id is not null and public.gs_role() <> 'guest' and public.gs_session_visible(session_id)));

-- The guest sees its session's OBS computers and command results (to switch scenes from the Deck).
drop policy if exists obs_bridges_read on public.obs_bridges;
create policy obs_bridges_read on public.obs_bridges for select to authenticated
  using (public.gs_session_visible(session_id) and public.gs_has_role('admin', 'producer', 'broadcaster', 'operator', 'guest'));
drop policy if exists obs_commands_read on public.obs_commands;
create policy obs_commands_read on public.obs_commands for select to authenticated
  using (public.gs_session_visible(session_id) and public.gs_has_role('admin', 'producer', 'broadcaster', 'operator', 'guest'));

-- …and which OBS computers (remote-control links, scope obs) belong to its session; not map/graphics outputs.
create policy output_tokens_guest_read on public.output_tokens for select to authenticated
  using (scope = 'obs' and public.gs_is_guest_of(session_id));

-- ---------------------------------------------------------------- what a guest producer may do
create or replace function public.bc_map_can_prepare(s public.broadcast_sessions) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.gs_has_role('admin') or public.gs_is_guest_of(s.id) or (public.gs_has_role('producer', 'operator') and (
    auth.uid() in (s.created_by, s.producer_id, s.controller_id)
    or exists (select 1 from public.session_members m where m.session_id = s.id and m.user_id = auth.uid() and m.session_role in ('producer', 'operator'))))
$$;

create or replace function public.bc_acquire_control(p_session uuid) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; ctl_seen timestamptz; reason text; prev uuid;
begin
  s := public.bc_map_lock(p_session, false, 'control', 60);
  if not (public.gs_has_role('admin', 'producer', 'operator') or public.gs_is_guest_of(p_session)) then
    raise exception 'Only producers, map operators and administrators can control the map.' using errcode = '42501';
  end if;
  if s.controller_id = auth.uid() then return s; end if;
  prev := s.controller_id;
  select max(last_seen) into ctl_seen from public.session_presence where session_id = p_session and user_id = s.controller_id;
  if s.controller_id is null then reason := 'free';
  elsif ctl_seen is null or ctl_seen < now() - public.bc_presence_timeout() then reason := 'disconnected';
  elsif public.gs_has_role('admin') then reason := 'override';
  else
    raise exception 'Someone else controls this session and is connected. Ask them to release or transfer control.' using errcode = '42501';
  end if;
  update public.broadcast_sessions set controller_id = auth.uid(), version = version + 1, updated_at = now() where id = p_session returning * into s;
  update public.broadcast_map_state set live_control = false where session_id = p_session;
  perform public.gs_audit('control.acquire', p_session, jsonb_build_object('reason', reason, 'previous', prev));
  return s;
end $$;

-- Graphics preview: guests may preview graphics from the shared library (a project), never raw uploads.
create or replace function public.bc_create_preview(p_session uuid, p_name text, p_png_base64 text, p_overlay boolean,
  p_project uuid default null, p_project_version int default null, p_category text default null,
  p_transition text default 'fade', p_expires_at timestamptz default null, p_stale_after_s int default null,
  p_source text default null, p_source_time timestamptz default null) returns public.broadcast_revisions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; r public.broadcast_revisions; png bytea; pw int; ph int; p public.projects; guest boolean;
begin
  s := public.bc_lock(p_session, null, false);
  if s.status in ('ended', 'archived') then raise exception 'This session has ended; previews are closed.'; end if;
  guest := public.gs_is_guest_of(p_session);
  if not (public.gs_has_role('admin', 'producer') or guest or (public.gs_has_role('editor')
          and exists (select 1 from public.session_members m where m.session_id = p_session and m.user_id = auth.uid() and m.session_role in ('editor', 'producer')))) then
    raise exception 'You are not allowed to send graphics to this session''s preview.' using errcode = '42501';
  end if;
  if p_project is null and not public.gs_has_role('admin', 'producer') then
    raise exception '%', case when guest then 'Only graphics from the shared library can be previewed with a producer link.'
      else 'Graphics editors can only preview approved shared projects.' end using errcode = '42501';
  end if;
  if p_project is not null then
    select * into p from public.projects where id = p_project;
    if not found then raise exception 'Project not found.'; end if;
    if public.gs_has_role('editor') and p.approval <> 'approved' then
      raise exception 'Graphics editors can only preview approved graphics. Submit it for approval first.' using errcode = '42501';
    end if;
  end if;
  if p_transition not in ('fade', 'cut') then raise exception 'Invalid transition.'; end if;
  if p_expires_at is not null and (p_expires_at <= now() or p_expires_at > now() + interval '24 hours') then
    raise exception 'Expiry must be in the future and within 24 hours.';
  end if;
  begin png := decode(p_png_base64, 'base64'); exception when others then raise exception 'Image is not valid base64.'; end;
  if octet_length(png) > 8000000 then raise exception 'Rendered graphic is larger than 8 MB.'; end if;
  if substring(png from 1 for 8) <> '\x89504e470d0a1a0a'::bytea then raise exception 'Rendered graphic must be a PNG.'; end if;
  pw := (get_byte(png, 16) << 24) | (get_byte(png, 17) << 16) | (get_byte(png, 18) << 8) | get_byte(png, 19);
  ph := (get_byte(png, 20) << 24) | (get_byte(png, 21) << 16) | (get_byte(png, 22) << 8) | get_byte(png, 23);
  if pw <> 1920 or ph <> 1080 then raise exception 'Live graphics must be exactly 1920×1080 (got %×%).', pw, ph; end if;
  insert into public.broadcast_revisions (session_id, project_id, project_version, name, category, overlay, w, h, transition, expires_at, stale_after_s, source, source_time, created_by)
  values (p_session, p_project, p_project_version, left(trim(p_name), 200), p_category, p_overlay, pw, ph, p_transition, p_expires_at, p_stale_after_s,
          nullif(left(trim(coalesce(p_source, '')), 300), ''), p_source_time, auth.uid())
  returning * into r;
  insert into public.render_images (revision_id, png, sha256) values (r.id, png, encode(extensions.digest(png, 'sha256'), 'hex'));
  update public.broadcast_sessions set preview_revision_id = r.id, updated_at = now(), version = version + 1 where id = p_session;
  perform public.gs_audit('graphic.preview', p_session, jsonb_build_object('revision', r.id, 'name', r.name, 'project', p_project, 'expires_at', p_expires_at));
  return r;
end $$;

-- Session membership and lifecycle stay with the team: a guest controller cannot add members or end/archive the session.
create or replace function public.gs_not_guest() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public.gs_role() = 'guest' then
    raise exception 'Producer-link guests cannot do this. Ask a team producer.' using errcode = '42501';
  end if;
end $$;

do $$
declare f text;
begin
  -- Prepend the guest check to these functions without re-stating their bodies.
  foreach f in array array['bc_add_member(uuid,uuid,text,integer)', 'bc_set_status(uuid,gs_session_status,integer)',
                           'bc_transfer_control(uuid,uuid,integer)', 'bc_issue_output_token(uuid,text,integer,text)'] loop
    execute (select regexp_replace(pg_get_functiondef(('public.' || f)::regprocedure),
                                   '\mbegin\M', 'begin' || chr(10) || '  perform public.gs_not_guest();', ''));
  end loop;
end $$;

-- 'guest' is never a team role: it comes only from a producer link.
do $$
begin
  execute (select regexp_replace(pg_get_functiondef('public.gs_set_member(text,gs_role,text,boolean)'::regprocedure),
    '\mbegin\M', 'begin' || chr(10) || '  if p_role = ''guest'' then raise exception ''Guest access comes only from a producer link.''; end if;', ''));
end $$;

-- Talkback names: guests show as "<name> (guest)".
create or replace function public.bc_talk_join(p_session uuid, p_client text, p_kind text default 'crew', p_label text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; peers jsonb;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'talk', 120, 60);
  select * into s from public.broadcast_sessions where id = p_session;
  if not found or not public.gs_session_visible(p_session) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended; talkback is closed.' using errcode = '42501'; end if;
  if p_kind not in ('crew', 'scanner') then raise exception 'Unknown talkback kind.'; end if;
  if p_client !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'Bad client id.'; end if;
  if exists (select 1 from public.talk_peers where session_id = p_session and client_id = p_client and user_id <> auth.uid()) then
    raise exception 'Bad client id.' using errcode = '42501';
  end if;
  insert into public.talk_peers (session_id, client_id, user_id, kind, label, last_seen)
  values (p_session, p_client, auth.uid(), p_kind, nullif(left(btrim(coalesce(p_label, '')), 60), ''), now())
  on conflict (session_id, client_id) do update set last_seen = now(), kind = excluded.kind, label = excluded.label;
  delete from public.talk_peers where session_id = p_session and last_seen < now() - interval '10 minutes';
  delete from public.talk_signals where created_at < now() - interval '5 minutes';
  select coalesce(jsonb_agg(jsonb_build_object('client_id', p.client_id, 'user_id', p.user_id, 'kind', p.kind, 'label', p.label,
      'name', coalesce(m.display_name, m.email, g.display_name || ' (guest)', 'Member'), 'joined_at', p.joined_at, 'last_seen', p.last_seen) order by p.joined_at), '[]'::jsonb)
    into peers
  from public.talk_peers p left join public.org_members m on m.user_id = p.user_id left join public.session_guests g on g.user_id = p.user_id
  where p.session_id = p_session and p.client_id <> p_client and p.last_seen > now() - interval '30 seconds';
  return jsonb_build_object('server_now', now(), 'peers', peers, 'status', s.status, 'title', s.title);
end $$;

-- ---------------------------------------------------------------- managing links (team producers and administrators)
create function public.gs_link_manager(p_session uuid) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  if not public.gs_has_role('admin', 'producer') then
    raise exception 'Only producers and administrators can manage producer links.' using errcode = '42501';
  end if;
  perform public.gs_rate_limit(auth.uid()::text, 'links', 60, 60);
  select * into s from public.broadcast_sessions where id = p_session;
  if not found then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  return s;
end $$;

-- Returns the code and passcode ONCE; only hashes are stored.
create function public.gs_producer_link_create(p_session uuid, p_label text default null, p_hours int default 12,
  p_passcode text default null, p_max_guests int default 3) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; code text; pass text; l public.producer_links;
begin
  s := public.gs_link_manager(p_session);
  if s.status in ('ended', 'archived') then raise exception 'This session has ended.'; end if;
  if p_hours is null or p_hours not between 1 and 72 then raise exception 'A producer link lasts 1 to 72 hours.'; end if;
  if p_max_guests is null or p_max_guests not between 1 and 10 then raise exception 'Allow 1 to 10 people per link.'; end if;
  pass := nullif(btrim(coalesce(p_passcode, '')), '');
  if pass is null then pass := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0'); end if;
  if char_length(pass) not between 4 and 64 then raise exception 'The passcode must be 4 to 64 characters.'; end if;
  if (select count(*) from public.producer_links where session_id = p_session and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'This session already has 10 active producer links. Revoke one first.';
  end if;
  code := encode(extensions.gen_random_bytes(16), 'hex');
  insert into public.producer_links (session_id, code_hash, pass_hash, label, max_guests, created_by, expires_at)
  values (p_session, encode(extensions.digest(code, 'sha256'), 'hex'), extensions.crypt(pass, extensions.gen_salt('bf', 8)),
          left(coalesce(nullif(btrim(coalesce(p_label, '')), ''), 'Producer link'), 80), p_max_guests, auth.uid(), now() + make_interval(hours => p_hours))
  returning * into l;
  perform public.gs_audit('producer_link.create', p_session, jsonb_build_object('link', l.id, 'label', l.label, 'expires_at', l.expires_at, 'max_guests', l.max_guests));
  return jsonb_build_object('id', l.id, 'code', code, 'passcode', pass, 'label', l.label, 'expires_at', l.expires_at, 'max_guests', l.max_guests);
end $$;

create function public.gs_producer_links(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gs_link_manager(p_session);
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'label', l.label, 'created_at', l.created_at, 'expires_at', l.expires_at,
      'revoked_at', l.revoked_at, 'max_guests', l.max_guests, 'failed_attempts', l.failed_attempts, 'last_used_at', l.last_used_at,
      'active', l.revoked_at is null and l.expires_at > now(),
      'by', (select coalesce(m.display_name, m.email) from public.org_members m where m.user_id = l.created_by),
      'guests', coalesce((select jsonb_agg(jsonb_build_object('user_id', g.user_id, 'name', g.display_name, 'joined_at', g.joined_at,
          'last_seen', (select max(p.last_seen) from public.session_presence p where p.session_id = l.session_id and p.user_id = g.user_id),
          'controller', g.user_id = s.controller_id) order by g.joined_at)
        from public.session_guests g where g.link_id = l.id), '[]'::jsonb)) order by l.created_at desc)
    from public.producer_links l join public.broadcast_sessions s on s.id = l.session_id where l.session_id = p_session), '[]'::jsonb);
end $$;

-- Revoke a whole link, or remove one person (p_user) from it. Frees control if a removed guest had it.
create function public.gs_producer_link_revoke(p_link uuid, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.producer_links; gone uuid[];
begin
  select * into l from public.producer_links where id = p_link;
  if not found then raise exception 'Producer link not found.'; end if;
  perform public.gs_link_manager(l.session_id);
  if p_user is null then
    update public.producer_links set revoked_at = coalesce(revoked_at, now()), revoked_by = coalesce(revoked_by, auth.uid()) where id = p_link;
    with d as (delete from public.session_guests where link_id = p_link returning user_id) select array_agg(user_id) into gone from d;
  else
    with d as (delete from public.session_guests where link_id = p_link and user_id = p_user returning user_id) select array_agg(user_id) into gone from d;
  end if;
  gone := coalesce(gone, '{}');
  if exists (select 1 from public.broadcast_sessions where id = l.session_id and controller_id = any (gone)) then
    update public.broadcast_sessions set controller_id = null, version = version + 1, updated_at = now() where id = l.session_id;
    update public.broadcast_map_state set live_control = false where session_id = l.session_id;
  end if;
  delete from public.talk_peers where session_id = l.session_id and user_id = any (gone);
  perform public.gs_audit(case when p_user is null then 'producer_link.revoke' else 'producer_link.remove_guest' end, l.session_id,
    jsonb_build_object('link', l.id, 'label', l.label, 'removed', to_jsonb(gone)));
  return jsonb_build_object('removed', cardinality(gone));
end $$;

-- ---------------------------------------------------------------- joining (the person with the link)
create function public.gs_producer_link_redeem(p_code text, p_passcode text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare h text; l public.producer_links; s public.broadcast_sessions; nm text; n int;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'link-join', 10, 60);
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' then raise exception 'This producer link is not valid.' using errcode = '42501'; end if;
  h := encode(extensions.digest(p_code, 'sha256'), 'hex');
  perform public.gs_rate_limit(h, 'link-join', 20, 600);
  select * into l from public.producer_links where code_hash = h for update;
  if not found then raise exception 'This producer link is not valid.' using errcode = '42501'; end if;
  if l.revoked_at is not null then raise exception 'This producer link was turned off. Ask the producer for a new one.' using errcode = '42501'; end if;
  if l.expires_at <= now() then raise exception 'This producer link has expired. Ask the producer for a new one.' using errcode = '42501'; end if;
  select * into s from public.broadcast_sessions where id = l.session_id;
  if s.status in ('ended', 'archived') then raise exception 'This broadcast has ended.' using errcode = '42501'; end if;
  -- Team members never need a link: they already have their own role.
  if exists (select 1 from public.org_members m where m.user_id = auth.uid() and m.active) then
    return jsonb_build_object('ok', true, 'session_id', l.session_id, 'member', true, 'title', s.title);
  end if;
  if p_passcode is null or l.pass_hash <> extensions.crypt(p_passcode, l.pass_hash) then
    update public.producer_links set failed_attempts = failed_attempts + 1,
      revoked_at = case when failed_attempts + 1 >= 25 then now() else revoked_at end where id = l.id;
    -- Returned, not raised: raising would roll back the failed-attempt count.
    return jsonb_build_object('ok', false, 'error', 'Wrong passcode.');
  end if;
  nm := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 60);
  if nm = '' then raise exception 'Type your name so the crew knows who is producing.'; end if;
  select count(*) into n from public.session_guests where link_id = l.id and user_id <> auth.uid();
  if n >= l.max_guests then raise exception 'This link is already in use by % people (its limit). Ask the producer to remove someone or make another link.', n using errcode = '42501'; end if;
  insert into public.session_guests (user_id, session_id, link_id, display_name) values (auth.uid(), l.session_id, l.id, nm)
  on conflict (user_id) do update set session_id = excluded.session_id, link_id = excluded.link_id, display_name = excluded.display_name, joined_at = now();
  update public.producer_links set last_used_at = now() where id = l.id;
  perform public.gs_audit('producer_link.join', l.session_id, jsonb_build_object('link', l.id, 'label', l.label, 'name', nm));
  return jsonb_build_object('ok', true, 'session_id', l.session_id, 'member', false, 'title', s.title, 'name', nm, 'expires_at', l.expires_at);
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.gs_guest_session(), public.gs_is_guest_of(uuid), public.gs_not_guest(), public.gs_link_manager(uuid),
  public.gs_producer_link_create(uuid, text, int, text, int), public.gs_producer_links(uuid), public.gs_producer_link_revoke(uuid, uuid),
  public.gs_producer_link_redeem(text, text, text) from public, anon, authenticated;
grant execute on function public.gs_producer_link_create(uuid, text, int, text, int), public.gs_producer_links(uuid),
  public.gs_producer_link_revoke(uuid, uuid), public.gs_producer_link_redeem(text, text, text), public.gs_guest_session(), public.gs_is_guest_of(uuid) to authenticated;

notify pgrst, 'reload schema';
