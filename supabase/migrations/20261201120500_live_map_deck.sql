-- Live Map (Phase 4): Graphics Studio's own live broadcast map, Producer Deck and map OBS output.
-- Builds on Phase 3 (20261118175753_broadcast_map.sql): the same broadcast_map_state row per session, the same
-- map-scoped OBS output tokens (bc_issue_output_token(..., 'map') / bc_map_output_state) and the same controller.
-- Sentinel's Broadcast Mode keeps working against this schema: the live state it reads is unchanged in shape.
--
-- Adds:
--   * a server-side, shared PREVIEW map state per session (prepared by producers / map operators, never on air),
--     version-checked like the live state; Take Live copies exactly the preview version the producer saw;
--   * a live-map LOCK (nothing changes on air while locked);
--   * presence heartbeats, so the console shows who is connected and control can be picked up when the controller
--     disconnects (acquire / release control), plus map operators as session members and control holders;
--   * Producer Deck layouts (deck_profiles), stored per user so they follow the producer across devices.
-- Every write goes through SECURITY DEFINER functions that check role, assignment, control and version; every
-- control action is audited (continuous preview edits and live-control camera moves are not, by design).

-- ---------------------------------------------------------------- roles: map operators
alter table public.session_members drop constraint if exists session_members_session_role_check;
alter table public.session_members add constraint session_members_session_role_check
  check (session_role in ('producer', 'editor', 'broadcaster', 'viewer', 'operator'));

-- Graphics, members and session lifecycle stay with producers: a map operator who holds control can run the map
-- only. bc_lock is the gate for every graphics / session function that needs control.
create or replace function public.bc_lock(p_session uuid, p_expected_version int, p_need_control boolean) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT Graphics Studio member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'control', 60, 60);
  select * into s from public.broadcast_sessions where id = p_session for update;
  if not found or not public.gs_session_visible(p_session) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if p_expected_version is not null and s.version <> p_expected_version then
    raise exception 'version_conflict' using errcode = '40001', detail = s.version::text,
      hint = 'Someone else changed this session. The console has been refreshed; check the current state and try again.';
  end if;
  if p_need_control and s.controller_id is distinct from auth.uid() then
    raise exception 'You are not the controller of this session. Ask the current controller to transfer control.' using errcode = '42501';
  end if;
  if p_need_control and public.gs_role() = 'operator' then
    raise exception 'Map operators run the live map only. A producer runs graphics, members and the session.' using errcode = '42501';
  end if;
  return s;
end $$;

-- May the caller prepare this session's map (edit the preview, hold control)? Administrators always; otherwise a
-- producer or map operator assigned to the session (member, creator, producer, controller).
create function public.bc_map_can_prepare(s public.broadcast_sessions) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select public.gs_has_role('admin') or (public.gs_has_role('producer', 'operator') and (
    auth.uid() in (s.created_by, s.producer_id, s.controller_id)
    or exists (select 1 from public.session_members m where m.session_id = s.id and m.user_id = auth.uid() and m.session_role in ('producer', 'operator'))))
$$;

-- Lock a session for a live-map action. Like bc_lock but with the map's own rate-limit bucket and the map roles.
create function public.bc_map_lock(p_session uuid, p_need_control boolean, p_bucket text default 'map', p_max int default 600) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, p_bucket, p_max, 60);
  select * into s from public.broadcast_sessions where id = p_session for update;
  if not found or not public.gs_session_visible(p_session) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if not public.bc_map_can_prepare(s) then
    raise exception 'You are not assigned to this session as a producer or map operator.' using errcode = '42501';
  end if;
  if p_need_control and s.controller_id is distinct from auth.uid() then
    raise exception 'You do not control this session. Take control first (or ask the controller to transfer it).' using errcode = '42501';
  end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended.'; end if;
  return s;
end $$;

-- Explicit control transfer, now also to map operators assigned to the session.
create or replace function public.bc_transfer_control(p_session uuid, p_to uuid, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; is_override boolean; to_role public.gs_role;
begin
  s := public.bc_lock(p_session, p_expected_version, false);
  is_override := s.controller_id is distinct from auth.uid();
  if is_override and not public.gs_has_role('admin') then
    if not (s.controller_id is null and public.gs_has_role('producer') and p_to = auth.uid()) then
      raise exception 'Only the current controller can transfer control (administrators can override).' using errcode = '42501';
    end if;
  end if;
  select role into to_role from public.org_members where user_id = p_to and active;
  if to_role is null or to_role not in ('admin', 'producer', 'operator') then
    raise exception 'Control can only be given to an active producer, map operator or administrator.';
  end if;
  if to_role = 'operator' and not exists (select 1 from public.session_members m where m.session_id = p_session and m.user_id = p_to and m.session_role = 'operator') then
    raise exception 'Add that map operator to the session first.';
  end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended.'; end if;
  update public.broadcast_sessions set controller_id = p_to, version = version + 1, updated_at = now() where id = p_session returning * into s;
  if to_role <> 'operator' then
    insert into public.session_members (session_id, user_id, session_role, added_by) values (p_session, p_to, 'producer', auth.uid()) on conflict do nothing;
  end if;
  perform public.gs_audit(case when is_override then 'control.override' else 'control.transfer' end, p_session, jsonb_build_object('to', p_to));
  return s;
end $$;

-- Session members: map operators can be assigned; administrators can assign without holding control.
create or replace function public.bc_add_member(p_session uuid, p_user uuid, p_role text, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; r public.gs_role;
begin
  s := public.bc_lock(p_session, p_expected_version, not public.gs_has_role('admin'));
  select role into r from public.org_members where user_id = p_user and active;
  if r is null then raise exception 'Not an active member.'; end if;
  if p_role not in ('producer', 'editor', 'broadcaster', 'viewer', 'operator') then raise exception 'Invalid session role.'; end if;
  if p_role = 'producer' and r not in ('admin', 'producer') then raise exception 'Only producers and administrators can be session producers.'; end if;
  if p_role = 'operator' and r not in ('admin', 'producer', 'operator') then raise exception 'Only map operators, producers and administrators can operate the map.'; end if;
  insert into public.session_members (session_id, user_id, session_role, added_by) values (p_session, p_user, p_role, auth.uid())
  on conflict (session_id, user_id) do update set session_role = excluded.session_role;
  update public.broadcast_sessions set version = version + 1, updated_at = now(),
    broadcaster_id = case when p_role = 'broadcaster' then p_user else broadcaster_id end where id = p_session returning * into s;
  perform public.gs_audit('session.member', p_session, jsonb_build_object('user', p_user, 'role', p_role));
  return s;
end $$;

create function public.bc_remove_member(p_session uuid, p_user uuid, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  s := public.bc_lock(p_session, p_expected_version, not public.gs_has_role('admin'));
  if p_user = s.controller_id then raise exception 'Transfer control before removing the controller.'; end if;
  if p_user = s.created_by then raise exception 'The session''s creator cannot be removed.'; end if;
  delete from public.session_members where session_id = p_session and user_id = p_user;
  update public.broadcast_sessions set version = version + 1, updated_at = now(),
    broadcaster_id = case when broadcaster_id = p_user then null else broadcaster_id end,
    producer_id = case when producer_id = p_user then created_by else producer_id end
  where id = p_session returning * into s;
  perform public.gs_audit('session.member_removed', p_session, jsonb_build_object('user', p_user));
  return s;
end $$;

create function public.bc_rename_session(p_session uuid, p_title text, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  s := public.bc_lock(p_session, p_expected_version, false);
  if not (public.gs_has_role('admin') or (public.gs_has_role('producer') and public.bc_map_can_prepare(s))) then
    raise exception 'Only the session''s producers and administrators can rename it.' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_title, ''))) not between 1 and 200 then raise exception 'The session name must be 1 to 200 characters.'; end if;
  update public.broadcast_sessions set title = trim(p_title), version = version + 1, updated_at = now() where id = p_session returning * into s;
  perform public.gs_audit('session.rename', p_session, jsonb_build_object('title', s.title));
  return s;
end $$;

-- ---------------------------------------------------------------- preview state, lock
alter table public.broadcast_map_state
  add column preview_state jsonb check (preview_state is null or (jsonb_typeof(preview_state) = 'object' and pg_column_size(preview_state) < 262144)),
  add column preview_version int not null default 0,
  add column preview_updated_at timestamptz,
  add column preview_updated_by uuid,
  add column locked boolean not null default false,
  add column locked_by uuid,
  add column locked_at timestamptz;

-- Save the shared preview. Never changes what is on air. Producers / operators assigned to the session; versioned so
-- two people preparing the same preview can't silently overwrite each other (the loser reloads and reapplies).
create function public.bc_map_preview_save(p_session uuid, p_state jsonb, p_expected_version int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; m public.broadcast_map_state;
begin
  s := public.bc_map_lock(p_session, false, 'map-preview', 900);
  perform public.bc_map_validate(p_state);
  insert into public.broadcast_map_state (session_id) values (p_session) on conflict do nothing;
  select * into m from public.broadcast_map_state where session_id = p_session for update;
  if p_expected_version is distinct from m.preview_version then
    raise exception 'version_conflict' using errcode = '40001', detail = m.preview_version::text,
      hint = 'Someone else changed the preview at the same time. The latest preview has been loaded.';
  end if;
  update public.broadcast_map_state set preview_state = p_state, preview_version = preview_version + 1, preview_updated_at = now(), preview_updated_by = auth.uid()
  where session_id = p_session returning * into m;
  return jsonb_build_object('preview_version', m.preview_version, 'preview_updated_at', m.preview_updated_at);
end $$;

-- Take Live: the exact preview version the producer saw becomes the live map. Controller only, refused while locked.
create function public.bc_map_take_live(p_session uuid, p_expected_preview_version int, p_expected_live_version int) returns public.broadcast_map_state
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; m public.broadcast_map_state;
begin
  s := public.bc_map_lock(p_session, true);
  select * into m from public.broadcast_map_state where session_id = p_session for update;
  if not found or m.preview_state is null then raise exception 'There is no preview to take live yet.'; end if;
  if m.locked then raise exception 'The live map is locked. Unlock it first.' using errcode = '42501'; end if;
  if p_expected_preview_version is distinct from m.preview_version then
    raise exception 'version_conflict' using errcode = '40001', detail = m.preview_version::text,
      hint = 'The preview changed since you looked at it. Check it and take it live again.';
  end if;
  if p_expected_live_version is distinct from m.version then
    raise exception 'version_conflict' using errcode = '40001', detail = m.version::text,
      hint = 'The live map was changed elsewhere. The latest state has been loaded; check it and try again.';
  end if;
  perform public.bc_map_validate(m.preview_state);
  update public.broadcast_map_state set state = m.preview_state, version = version + 1, updated_at = now(), updated_by = auth.uid(), last_action = 'take'
  where session_id = p_session returning * into m;
  if s.status in ('draft', 'ready', 'interrupted') then
    update public.broadcast_sessions set status = 'live', started_at = coalesce(started_at, now()), version = version + 1, updated_at = now() where id = p_session;
  else
    update public.broadcast_sessions set updated_at = now() where id = p_session;
  end if;
  perform public.gs_audit('map.take', p_session, jsonb_build_object('map_version', m.version, 'preview_version', m.preview_version));
  begin perform realtime.send(jsonb_build_object('map_version', m.version), 'map', 'nwtt-out-' || s.channel_key, false); exception when others then null; end;
  return m;
end $$;

-- OBS map outputs: unchanged from Phase 3, except that a row created by a preview save (live version 0, empty state)
-- is "nothing live yet", so outputs keep standing by instead of drawing an empty state.
create or replace function public.bc_map_output_state(p_token text, p_have_version int default null, p_status text default null, p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.output_tokens; s public.broadcast_sessions; m public.broadcast_map_state; h text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  h := encode(extensions.digest(p_token, 'sha256'), 'hex');
  perform public.gs_rate_limit(h, 'map-output', 240, 60);
  select * into t from public.output_tokens where token_hash = h and scope = 'map';
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if t.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  select * into s from public.broadcast_sessions where id = t.session_id;
  if s.status in ('ended', 'archived') then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;
  select * into m from public.broadcast_map_state where session_id = t.session_id;
  update public.output_tokens set last_seen_at = now(), last_rendered_seq = coalesce(p_have_version, last_rendered_seq),
    last_status = coalesce(left(p_status, 80), last_status), user_agent = coalesce(left(p_user_agent, 300), user_agent)
  where id = t.id;
  return jsonb_build_object('ok', true, 'server_now', now(), 'channel', 'nwtt-out-' || s.channel_key, 'token_expires_at', t.expires_at,
    'version', coalesce(m.version, 0), 'updated_at', case when coalesce(m.version, 0) > 0 then m.updated_at end,
    'state', case when coalesce(m.version, 0) > 0 and (p_have_version is null or m.version > p_have_version) then m.state end);
end $$;

-- Direct live publishing (Sentinel's panel, the Producer Deck in Live mode, automatic synchronization): unchanged
-- from Phase 3 apart from the lock and map operators as controllers.
create or replace function public.bc_map_publish(p_session uuid, p_state jsonb, p_expected_version int, p_action text default 'take', p_live_control boolean default null)
returns public.broadcast_map_state
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; m public.broadcast_map_state;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'map', 600, 60);
  select * into s from public.broadcast_sessions where id = p_session for update;
  if not found or not public.gs_session_visible(p_session) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if s.controller_id is distinct from auth.uid() then
    raise exception 'You are not the controller of this session. Ask the current controller to transfer control.' using errcode = '42501';
  end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended. Nothing can be published to it.'; end if;
  if p_action not in ('take', 'live', 'preset', 'incident', 'warning', 'annotations', 'radar', 'fallback', 'clear', 'deck', 'reset') then raise exception 'Unknown map action.'; end if;
  perform public.bc_map_validate(p_state);
  insert into public.broadcast_map_state (session_id) values (p_session) on conflict do nothing;
  select * into m from public.broadcast_map_state where session_id = p_session for update;
  if m.locked then raise exception 'The live map is locked. Unlock it first.' using errcode = '42501'; end if;
  if p_expected_version is distinct from m.version then
    raise exception 'version_conflict' using errcode = '40001', detail = m.version::text,
      hint = 'The live map was changed elsewhere. The latest state has been loaded; check it and try again.';
  end if;
  update public.broadcast_map_state set state = p_state, version = version + 1, updated_at = now(), updated_by = auth.uid(),
    last_action = p_action, live_control = coalesce(p_live_control, live_control)
  where session_id = p_session returning * into m;
  if s.status in ('draft', 'ready') then update public.broadcast_sessions set status = 'live', started_at = coalesce(started_at, now()), version = version + 1, updated_at = now() where id = p_session; end if;
  if p_action <> 'live' then perform public.gs_audit('map.' || p_action, p_session, jsonb_build_object('map_version', m.version, 'live_control', m.live_control)); end if;
  begin perform realtime.send(jsonb_build_object('map_version', m.version), 'map', 'nwtt-out-' || s.channel_key, false); exception when others then null; end;
  return m;
end $$;

-- Automatic synchronization (preview edits stream to air): controller only, operators included.
create or replace function public.bc_map_set_live_control(p_session uuid, p_on boolean) returns public.broadcast_map_state
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; m public.broadcast_map_state;
begin
  s := public.bc_map_lock(p_session, true, 'control', 60);
  insert into public.broadcast_map_state (session_id) values (p_session) on conflict do nothing;
  update public.broadcast_map_state set live_control = p_on, updated_at = now() where session_id = p_session returning * into m;
  perform public.gs_audit(case when p_on then 'map.live_control_on' else 'map.live_control_off' end, p_session, '{}'::jsonb);
  return m;
end $$;

-- Lock / unlock the live map: while locked nothing (Take Live, live control, the Deck in Live mode, Sentinel's
-- panel) can change what is on air. The controller or an administrator.
create function public.bc_map_set_lock(p_session uuid, p_on boolean) returns public.broadcast_map_state
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; m public.broadcast_map_state;
begin
  if public.gs_has_role('admin') then s := public.bc_map_lock(p_session, false, 'control', 60);
  else s := public.bc_map_lock(p_session, true, 'control', 60); end if;
  insert into public.broadcast_map_state (session_id) values (p_session) on conflict do nothing;
  update public.broadcast_map_state set locked = p_on, locked_by = case when p_on then auth.uid() end, locked_at = case when p_on then now() end,
    live_control = case when p_on then false else live_control end
  where session_id = p_session returning * into m;
  perform public.gs_audit(case when p_on then 'map.lock' else 'map.unlock' end, p_session, '{}'::jsonb);
  return m;
end $$;

-- ---------------------------------------------------------------- presence and control ownership
create table public.session_presence (
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id text not null check (client_id ~ '^[A-Za-z0-9_-]{4,64}$'),
  kind text not null check (kind in ('studio', 'deck', 'graphics')),
  label text check (char_length(label) <= 80),
  last_seen timestamptz not null default now(),
  primary key (session_id, user_id, client_id)
);
alter table public.session_presence enable row level security;
create policy presence_read on public.session_presence for select to authenticated using (public.gs_session_visible(session_id));
revoke all on public.session_presence from anon, authenticated;
grant select on public.session_presence to authenticated;

-- How long without a heartbeat before someone counts as disconnected (clients beat every 15 s).
create function public.bc_presence_timeout() returns interval language sql immutable as $$ select interval '60 seconds' $$;

-- Heartbeat from a Live Map Studio / Producer Deck. Returns what the status bar needs, including the server clock
-- (radar loops are timed from it, so every screen shows the same frame at the same moment).
create function public.bc_heartbeat(p_session uuid, p_client text, p_kind text default 'studio', p_label text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; m public.broadcast_map_state; ctl_seen timestamptz; people jsonb; outs jsonb;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'presence', 240, 60);
  select * into s from public.broadcast_sessions where id = p_session;
  if not found or not public.gs_session_visible(p_session) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if p_kind not in ('studio', 'deck', 'graphics') then raise exception 'Unknown client kind.'; end if;
  insert into public.session_presence (session_id, user_id, client_id, kind, label, last_seen) values (p_session, auth.uid(), p_client, p_kind, left(p_label, 80), now())
  on conflict (session_id, user_id, client_id) do update set last_seen = now(), kind = excluded.kind, label = excluded.label;
  delete from public.session_presence where session_id = p_session and last_seen < now() - interval '1 day';
  select max(last_seen) into ctl_seen from public.session_presence where session_id = p_session and user_id = s.controller_id;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'kind', x.kind, 'last_seen', x.last_seen, 'label', x.label) order by x.last_seen desc), '[]'::jsonb) into people
  from public.session_presence x where x.session_id = p_session and x.last_seen > now() - public.bc_presence_timeout();
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'last_seen_at', t.last_seen_at, 'last_rendered_seq', t.last_rendered_seq, 'last_status', t.last_status, 'expires_at', t.expires_at)), '[]'::jsonb) into outs
  from public.output_tokens t where t.session_id = p_session and t.scope = 'map' and t.revoked_at is null and t.expires_at > now();
  select * into m from public.broadcast_map_state where session_id = p_session;
  return jsonb_build_object('server_now', now(), 'controller_id', s.controller_id, 'controller_seen', ctl_seen,
    'controller_online', ctl_seen is not null and ctl_seen > now() - public.bc_presence_timeout(),
    'presence', people, 'map_outputs', outs, 'status', s.status, 'session_version', s.version,
    'map_version', coalesce(m.version, 0), 'preview_version', coalesce(m.preview_version, 0), 'locked', coalesce(m.locked, false), 'live_control', coalesce(m.live_control, false));
end $$;

-- Take control: when nobody holds it, when the controller has disconnected (no heartbeat for 60 s), or as an
-- administrator override. Audited with the reason. The live map keeps its last state throughout.
create function public.bc_acquire_control(p_session uuid) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; ctl_seen timestamptz; reason text; prev uuid;
begin
  s := public.bc_map_lock(p_session, false, 'control', 60);
  if not public.gs_has_role('admin', 'producer', 'operator') then raise exception 'Only producers, map operators and administrators can control the map.' using errcode = '42501'; end if;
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
  -- A new controller starts with automatic synchronization off, so nothing streams to air by surprise.
  update public.broadcast_map_state set live_control = false where session_id = p_session;
  perform public.gs_audit('control.acquire', p_session, jsonb_build_object('reason', reason, 'previous', prev));
  return s;
end $$;

create function public.bc_release_control(p_session uuid) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  s := public.bc_map_lock(p_session, true, 'control', 60);
  update public.broadcast_sessions set controller_id = null, version = version + 1, updated_at = now() where id = p_session returning * into s;
  update public.broadcast_map_state set live_control = false where session_id = p_session;
  perform public.gs_audit('control.release', p_session, '{}'::jsonb);
  return s;
end $$;

-- ---------------------------------------------------------------- Producer Deck layouts
create table public.deck_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  config jsonb not null check (jsonb_typeof(config) = 'object' and pg_column_size(config) < 262144),
  shared boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index deck_profiles_owner_idx on public.deck_profiles (owner_id, updated_at desc);
alter table public.deck_profiles enable row level security;
create policy deck_read on public.deck_profiles for select to authenticated using (owner_id = auth.uid() or (shared and public.gs_is_member()));
create policy deck_insert on public.deck_profiles for insert to authenticated
  with check (owner_id = auth.uid() and public.gs_has_role('admin', 'producer', 'operator'));
create policy deck_update on public.deck_profiles for update to authenticated
  using (owner_id = auth.uid() and public.gs_has_role('admin', 'producer', 'operator')) with check (owner_id = auth.uid());
create policy deck_delete on public.deck_profiles for delete to authenticated using (owner_id = auth.uid() or (shared and public.gs_has_role('admin')));
revoke all on public.deck_profiles from anon, authenticated;
grant select, insert, update, delete on public.deck_profiles to authenticated;

create function public.gs_deck_profiles_write() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' and (select count(*) from public.deck_profiles where owner_id = new.owner_id) >= 50 then
    raise exception 'You already have 50 deck profiles. Delete one first.';
  end if;
  if tg_op = 'UPDATE' then new.owner_id := old.owner_id; new.created_at := old.created_at; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger deck_profiles_write before insert or update on public.deck_profiles for each row execute function public.gs_deck_profiles_write();

-- Map operators see the map OBS outputs' health in the console (they can't read the token, only its status).
drop policy if exists output_tokens_read on public.output_tokens;
create policy output_tokens_read on public.output_tokens for select to authenticated
  using (public.gs_session_visible(session_id) and public.gs_has_role('admin', 'producer', 'broadcaster', 'operator'));

-- ---------------------------------------------------------------- grants
revoke all on function public.bc_map_can_prepare(public.broadcast_sessions), public.bc_map_lock(uuid, boolean, text, int),
  public.bc_remove_member(uuid, uuid, int), public.bc_rename_session(uuid, text, int),
  public.bc_map_preview_save(uuid, jsonb, int), public.bc_map_take_live(uuid, int, int), public.bc_map_set_lock(uuid, boolean),
  public.bc_presence_timeout(), public.bc_heartbeat(uuid, text, text, text), public.bc_acquire_control(uuid), public.bc_release_control(uuid),
  public.gs_deck_profiles_write() from public, anon, authenticated;
grant execute on function public.bc_remove_member(uuid, uuid, int), public.bc_rename_session(uuid, text, int),
  public.bc_map_preview_save(uuid, jsonb, int), public.bc_map_take_live(uuid, int, int), public.bc_map_set_lock(uuid, boolean),
  public.bc_heartbeat(uuid, text, text, text), public.bc_acquire_control(uuid), public.bc_release_control(uuid) to authenticated;
-- bc_lock, bc_map_can_prepare, bc_map_lock, bc_presence_timeout stay private (called only from the functions above).
-- Re-created functions keep their earlier grants (create or replace keeps privileges).

notify pgrst, 'reload schema';
