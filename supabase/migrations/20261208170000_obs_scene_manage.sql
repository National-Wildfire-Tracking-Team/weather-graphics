-- Reusing OBS scenes from show to show: update scenes in place, remove scenes, reconnect the live map / live graphics
-- sources to the current session, and keep the OBS computer's remote-control link across sessions.
--
--   * 'build' takes an optional args.update: names of layout scenes that already exist in OBS and should be updated in
--     place (the bridge swaps the NWTT sources it made in that scene for the new layout; sources the broadcaster added by
--     hand are kept) instead of being added again with " (2)".
--   * 'remove' (args.scenes): remove whole scenes from OBS. Never the program scene (nor the Studio Mode preview scene).
--   * 'relink': fresh 72-hour output links for this session for the "NWTT Live Map" / "NWTT Live Graphics" Browser
--     Sources already in OBS (only those this bridge made; nothing else changes). Same secret hand-off as 'build'.
--   All three are producer / admin only, need session control, and run only after the broadcaster confirms them on the
--   OBS computer (enforced in the bridge, like builds).
--   * Ending a session no longer revokes its OBS remote-control links (scope 'obs'): they go quiet (the bridge sees
--     "ended" and sends nothing) and a producer can move one to the next session with bc_obs_move_bridge, so the OBS
--     dock never has to be re-pasted. Revoking a link (OBS links… → Revoke) still kills it for good. Graphics / map
--     output links are revoked on end exactly as before.

alter table public.obs_commands drop constraint if exists obs_commands_action_check;
alter table public.obs_commands add constraint obs_commands_action_check check (action in ('scene', 'preview', 'transition', 'source', 'build', 'remove', 'relink'));

-- ---------------------------------------------------------------- ending keeps OBS remote-control links
create or replace function public.bc_set_status(p_session uuid, p_status public.gs_session_status, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; ok boolean;
begin
  s := public.bc_lock(p_session, p_expected_version, not public.gs_has_role('admin'));
  ok := case s.status
    when 'draft' then p_status in ('ready', 'ended')
    when 'ready' then p_status in ('draft', 'ended')
    when 'live' then p_status in ('interrupted', 'ended')
    when 'interrupted' then p_status in ('live', 'ended')
    when 'ended' then p_status = 'archived'
    else false end;
  if not ok then raise exception 'Cannot change a % session to %.', s.status, p_status; end if;
  if p_status = 'ended' then
    update public.broadcast_sessions set status = 'ended', ended_at = now(), live_revision_id = null, preview_revision_id = null,
      live_seq = live_seq + 1, version = version + 1, updated_at = now(), live_changed_at = now(), live_changed_by = auth.uid()
    where id = p_session returning * into s;
    insert into public.live_events (session_id, seq, action, revision_id, actor_id) values (p_session, s.live_seq, 'end', null, auth.uid());
    update public.output_tokens set revoked_at = now(), revoked_by = auth.uid() where session_id = p_session and revoked_at is null and scope <> 'obs';
    update public.obs_commands set status = 'expired', done_at = now(), secret = null where session_id = p_session and status in ('pending', 'sent');
    perform public.bc_notify(s);
  else
    update public.broadcast_sessions set status = p_status, version = version + 1, updated_at = now() where id = p_session returning * into s;
  end if;
  perform public.gs_audit('session.' || p_status, p_session, '{}'::jsonb);
  return s;
end $$;

create or replace function public.bc_end_session(p_session uuid, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  s := public.bc_lock(p_session, p_expected_version, false);
  if not (public.gs_has_role('admin') or (public.gs_has_role('producer') and (
      auth.uid() in (s.created_by, s.producer_id, s.controller_id)
      or exists (select 1 from public.session_members m where m.session_id = s.id and m.user_id = auth.uid() and m.session_role = 'producer')))) then
    raise exception 'Only administrators and the session''s producers can end it.' using errcode = '42501';
  end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has already ended.'; end if;
  update public.broadcast_sessions set status = 'ended', ended_at = now(), live_revision_id = null, preview_revision_id = null,
    live_seq = live_seq + 1, version = version + 1, updated_at = now(), live_changed_at = now(), live_changed_by = auth.uid()
  where id = p_session returning * into s;
  insert into public.live_events (session_id, seq, action, revision_id, actor_id) values (p_session, s.live_seq, 'end', null, auth.uid());
  update public.output_tokens set revoked_at = now(), revoked_by = auth.uid() where session_id = p_session and revoked_at is null and scope <> 'obs';
  update public.obs_commands set status = 'expired', done_at = now(), secret = null where session_id = p_session and status in ('pending', 'sent');
  perform public.bc_notify(s);
  perform public.gs_audit('session.ended', p_session, '{}'::jsonb);
  return s;
end $$;

-- ---------------------------------------------------------------- producer side: + build update list, 'remove', 'relink'
create or replace function public.bc_obs_command(p_session uuid, p_bridge uuid, p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; t public.output_tokens; b public.obs_bridges; a jsonb := '{}'::jsonb; c public.obs_commands; sc jsonb; sec jsonb := null; lay jsonb;
  upd jsonb := '[]'::jsonb; nm text; names jsonb; has_map boolean; has_gfx boolean;
begin
  s := public.bc_map_lock(p_session, true, 'obs', 120);
  if public.gs_role() = 'operator' then raise exception 'Map operators run the live map only. A producer switches OBS.' using errcode = '42501'; end if;
  select * into t from public.output_tokens where id = p_bridge and session_id = p_session and scope = 'obs';
  if not found then raise exception 'OBS remote control not found for this session.' using errcode = 'P0002'; end if;
  if t.revoked_at is not null or t.expires_at <= now() then raise exception 'That OBS remote control link has expired or was revoked. Create a new one.'; end if;
  select * into b from public.obs_bridges where token_id = p_bridge;
  if not found or b.updated_at < now() - interval '30 seconds' then raise exception 'The OBS computer is not connected (its OBS bridge has not reported in the last 30 s).'; end if;
  if not b.obs_connected then raise exception 'The OBS bridge is running but cannot reach OBS on that computer.'; end if;
  if b.paused then raise exception 'Remote control is switched off on the OBS computer.'; end if;
  p_args := coalesce(p_args, '{}'::jsonb);
  if p_action in ('build', 'remove', 'relink') then
    -- These change the broadcaster's OBS set-up: producers / admins only (the controller check above already ran).
    if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers can change scenes in OBS.' using errcode = '42501'; end if;
    if exists (select 1 from public.obs_commands where token_id = p_bridge and action in ('build', 'remove', 'relink') and status in ('pending', 'sent') and created_at > now() - interval '15 minutes') then
      raise exception 'An earlier scene change is still waiting for the OBS computer to confirm. Ask the broadcaster to accept or decline it first.';
    end if;
  end if;
  if p_action in ('scene', 'preview') then
    if not exists (select 1 from jsonb_array_elements(b.scenes) x where x->>'name' = p_args->>'scene') then raise exception 'OBS has no scene called "%".', left(coalesce(p_args->>'scene', ''), 80); end if;
    if p_action = 'preview' and not b.studio_mode then raise exception 'OBS is not in Studio Mode, so there is no preview scene to set.'; end if;
    a := jsonb_build_object('scene', p_args->>'scene');
  elsif p_action = 'transition' then
    if not b.studio_mode then raise exception 'OBS is not in Studio Mode: switch scenes directly instead.'; end if;
  elsif p_action = 'source' then
    select x into sc from jsonb_array_elements(b.scenes) x where x->>'name' = p_args->>'scene';
    if sc is null then raise exception 'OBS has no scene called "%".', left(coalesce(p_args->>'scene', ''), 80); end if;
    if (p_args->>'item') !~ '^[0-9]{1,9}$' or not exists (select 1 from jsonb_array_elements(sc->'items') i where (i->>'id')::int = (p_args->>'item')::int) then
      raise exception 'That source is not in scene "%".', left(p_args->>'scene', 80);
    end if;
    if jsonb_typeof(p_args->'on') <> 'boolean' then raise exception 'Say whether to show or hide the source.'; end if;
    a := jsonb_build_object('scene', p_args->>'scene', 'item', (p_args->>'item')::int, 'on', (p_args->>'on')::boolean);
  elsif p_action = 'build' then
    lay := public.bc_obs_clean_layout(p_args->'layout');
    -- Scenes to update in place: must be in this layout and already in OBS (as last reported by the bridge).
    if p_args ? 'update' then
      if jsonb_typeof(p_args->'update') <> 'array' or jsonb_array_length(p_args->'update') > 20 then raise exception 'Scenes to update must be a list.'; end if;
      for nm in select jsonb_array_elements_text(p_args->'update') loop
        if not exists (select 1 from jsonb_array_elements(lay->'scenes') x where x->>'name' = nm) then raise exception 'Scene "%" is not in this layout.', left(nm, 80); end if;
        if not exists (select 1 from jsonb_array_elements(b.scenes) x where x->>'name' = nm) then raise exception 'OBS has no scene called "%" to update.', left(nm, 80); end if;
        if not upd ? nm then upd := upd || to_jsonb(nm); end if;
      end loop;
    end if;
    a := jsonb_build_object('layout', lay, 'update', upd);
    sec := jsonb_build_object('session', p_session);
    if exists (select 1 from jsonb_array_elements(lay->'scenes') x, jsonb_array_elements(x->'sources') y where y->>'kind' = 'map') then
      sec := sec || jsonb_build_object('map', public.bc_obs_issue_output(p_session, 'map', 'OBS scenes · ' || t.label || ' · map'));
    end if;
    if exists (select 1 from jsonb_array_elements(lay->'scenes') x, jsonb_array_elements(x->'sources') y where y->>'kind' = 'graphics') then
      sec := sec || jsonb_build_object('graphics', public.bc_obs_issue_output(p_session, 'graphics', 'OBS scenes · ' || t.label || ' · graphics'));
    end if;
  elsif p_action = 'remove' then
    names := p_args->'scenes';
    if jsonb_typeof(names) <> 'array' or jsonb_array_length(names) = 0 or jsonb_array_length(names) > 20 then raise exception 'Pick 1 to 20 scenes to remove.'; end if;
    for nm in select jsonb_array_elements_text(names) loop
      if not exists (select 1 from jsonb_array_elements(b.scenes) x where x->>'name' = nm) then raise exception 'OBS has no scene called "%".', left(nm, 80); end if;
      if nm = b.program_scene then raise exception 'Scene "%" is on air in OBS. Switch to another scene first.', left(nm, 80); end if;
      if b.studio_mode and nm = b.preview_scene then raise exception 'Scene "%" is the preview scene in OBS. Set another preview scene first.', left(nm, 80); end if;
    end loop;
    if (select count(*) from jsonb_array_elements(b.scenes)) <= (select count(distinct x) from jsonb_array_elements_text(names) x) then
      raise exception 'OBS needs at least one scene: keep at least one.';
    end if;
    a := jsonb_build_object('scenes', (select jsonb_agg(distinct x) from jsonb_array_elements_text(names) x));
  elsif p_action = 'relink' then
    select bool_or(i->>'name' ~ '^NWTT Live Map( \([0-9]+\))?$'), bool_or(i->>'name' ~ '^NWTT Live Graphics( \([0-9]+\))?$')
      into has_map, has_gfx from jsonb_array_elements(b.scenes) x, jsonb_array_elements(x->'items') i;
    if not coalesce(has_map, false) and not coalesce(has_gfx, false) then
      raise exception 'OBS has no NWTT Live Map or NWTT Live Graphics source to reconnect. Send scenes with the live map or live graphics first.';
    end if;
    sec := jsonb_build_object('session', p_session);
    if has_map then sec := sec || jsonb_build_object('map', public.bc_obs_issue_output(p_session, 'map', 'OBS scenes · ' || t.label || ' · map')); end if;
    if has_gfx then sec := sec || jsonb_build_object('graphics', public.bc_obs_issue_output(p_session, 'graphics', 'OBS scenes · ' || t.label || ' · graphics')); end if;
    a := jsonb_build_object('session_title', s.title, 'map', coalesce(has_map, false), 'graphics', coalesce(has_gfx, false));
  else
    raise exception 'Unknown OBS command.';
  end if;
  insert into public.obs_commands (session_id, token_id, action, args, created_by, secret) values (p_session, p_bridge, p_action, a, auth.uid(), sec) returning * into c;
  perform public.gs_audit('obs.' || p_action, p_session, jsonb_build_object('bridge', p_bridge, 'command', c.id) ||
    case when p_action = 'build' then jsonb_build_object('layout', a->'layout'->>'name', 'scenes', (select jsonb_agg(x->>'name') from jsonb_array_elements(a->'layout'->'scenes') x), 'update', a->'update')
         when p_action = 'relink' then jsonb_build_object('map', a->'map', 'graphics', a->'graphics')
         else a end);
  begin perform realtime.send(jsonb_build_object('cmd', c.id), 'cmd', 'nwtt-obs-' || s.channel_key, false); exception when others then null; end;
  return jsonb_build_object('id', c.id, 'created_at', c.created_at);
end $$;

-- ---------------------------------------------------------------- bridge side: scene changes wait for the broadcaster
-- Same as before, but 'remove' / 'relink' (like 'build') may wait up to 15 minutes for the broadcaster to confirm.
create or replace function public.bc_obs_bridge_sync(p_token text, p_state jsonb default null, p_results jsonb default null, p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.output_tokens; s public.broadcast_sessions; h text; r jsonb; cmds jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  h := encode(extensions.digest(p_token, 'sha256'), 'hex');
  perform public.gs_rate_limit(h, 'obs-bridge', 400, 60);
  select * into t from public.output_tokens where token_hash = h and scope = 'obs';
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if t.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired', 'label', t.label); end if;
  select * into s from public.broadcast_sessions where id = t.session_id;
  if s.status in ('ended', 'archived') then
    update public.output_tokens set last_seen_at = now() where id = t.id;
    return jsonb_build_object('ok', false, 'reason', 'ended', 'label', t.label, 'session_title', s.title);
  end if;

  if jsonb_typeof(p_results) = 'array' then
    for r in select x from jsonb_array_elements(p_results) x limit 50 loop
      if (r->>'id') ~ '^[0-9]{1,18}$' then
        update public.obs_commands set status = case when coalesce(r->'ok' = 'true'::jsonb, false) then 'done' else 'failed' end,
          result = left(coalesce(r->>'error', r->>'note'), 200), done_at = now()
        where id = (r->>'id')::bigint and token_id = t.id and status = 'sent';
      end if;
    end loop;
  end if;

  if jsonb_typeof(p_state) = 'object' then
    if pg_column_size(p_state) > 131072 then raise exception 'OBS state too large.'; end if;
    insert into public.obs_bridges (token_id, session_id, obs_connected, obs_version, paused, studio_mode, program_scene, preview_scene, scenes, streaming, recording, error, updated_at)
    values (t.id, t.session_id, coalesce(p_state->'obs_connected' = 'true'::jsonb, false), left(p_state->>'obs_version', 40), coalesce(p_state->'paused' = 'true'::jsonb, false),
            coalesce(p_state->'studio_mode' = 'true'::jsonb, false), left(p_state->>'program_scene', 256), left(p_state->>'preview_scene', 256),
            public.bc_obs_clean_scenes(p_state->'scenes'), case jsonb_typeof(p_state->'streaming') when 'boolean' then p_state->'streaming' = 'true'::jsonb end,
            case jsonb_typeof(p_state->'recording') when 'boolean' then p_state->'recording' = 'true'::jsonb end, left(p_state->>'error', 200), now())
    on conflict (token_id) do update set session_id = excluded.session_id, obs_connected = excluded.obs_connected, obs_version = excluded.obs_version, paused = excluded.paused,
      studio_mode = excluded.studio_mode, program_scene = excluded.program_scene, preview_scene = excluded.preview_scene, scenes = excluded.scenes,
      streaming = excluded.streaming, recording = excluded.recording, error = excluded.error, updated_at = now();
  else
    update public.obs_bridges set updated_at = now() where token_id = t.id;
  end if;
  update public.output_tokens set last_seen_at = now(), last_status = case when jsonb_typeof(p_state) = 'object' then
      left(case when coalesce(p_state->'obs_connected' = 'true'::jsonb, false) then 'obs connected' else 'obs not connected' end, 80) else last_status end,
    user_agent = coalesce(left(p_user_agent, 300), user_agent) where id = t.id;

  update public.obs_commands set status = 'expired', done_at = now(), secret = null where token_id = t.id and status = 'pending' and created_at < now() - interval '15 seconds';
  update public.obs_commands set status = 'failed', result = 'No result from the OBS computer.', done_at = now(), secret = null
    where token_id = t.id and status = 'sent' and created_at < now() - case when action in ('build', 'remove', 'relink') then interval '15 minutes' else interval '2 minutes' end;
  with pick as (
    select c.id, c.secret from public.obs_commands c where c.token_id = t.id and c.session_id = t.session_id and c.status = 'pending' order by c.id for update
  ), upd as (
    update public.obs_commands c set status = 'sent', secret = null from pick where c.id = pick.id
    returning c.id, c.action, c.args, c.created_at, c.created_by, pick.secret
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'action', u.action, 'args', u.args, 'created_at', u.created_at,
    'by', coalesce((select coalesce(m.display_name, m.email) from public.org_members m where m.user_id = u.created_by), 'a producer'))
    || case when u.secret is not null then jsonb_build_object('secret', u.secret) else '{}'::jsonb end order by u.id), '[]'::jsonb)
  into cmds from upd u;
  return jsonb_build_object('ok', true, 'server_now', now(), 'channel', 'nwtt-obs-' || s.channel_key, 'label', t.label, 'session_title', s.title,
    'session_id', s.id, 'token_expires_at', t.expires_at, 'commands', cmds);
end $$;

-- ---------------------------------------------------------------- move an OBS link to another session
-- The OBS computer keeps its dock (same link) from show to show: a producer moves the link of an ENDED session to the
-- session they now control. Who: administrators, or a producer of the old session (creator, assigned producer,
-- controller or producer member); they must hold control of the new one. The link is renewed to at least 24 hours.
-- Only links that were never revoked move; a link revoked by hand never comes back.
create function public.bc_obs_move_bridge(p_bridge uuid, p_session uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; o public.broadcast_sessions; t public.output_tokens;
begin
  s := public.bc_map_lock(p_session, true, 'obs', 120);
  if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers can move OBS remote control links.' using errcode = '42501'; end if;
  select * into t from public.output_tokens where id = p_bridge and scope = 'obs' for update;
  if not found or not public.gs_session_visible(t.session_id) then raise exception 'OBS remote control link not found.' using errcode = 'P0002'; end if;
  if t.revoked_at is not null then raise exception 'That OBS link was revoked. Create a new one instead.'; end if;
  if t.session_id = p_session then raise exception 'That OBS link already belongs to this session.'; end if;
  select * into o from public.broadcast_sessions where id = t.session_id;
  if o.status not in ('ended', 'archived') then raise exception 'That OBS computer is still linked to "%", which has not ended. End that session first.', left(o.title, 80); end if;
  if not (public.gs_has_role('admin') or (public.gs_has_role('producer') and (auth.uid() in (o.created_by, o.producer_id, o.controller_id)
      or exists (select 1 from public.session_members m where m.session_id = o.id and m.user_id = auth.uid() and m.session_role = 'producer')))) then
    raise exception 'Only administrators and producers of "%" can move its OBS link.', left(o.title, 80) using errcode = '42501';
  end if;
  if (select count(*) from public.output_tokens where session_id = p_session and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'This session already has 10 active OBS outputs and links. Revoke one first.';
  end if;
  update public.obs_commands set status = 'expired', done_at = now(), secret = null where token_id = t.id and status in ('pending', 'sent');
  update public.output_tokens set session_id = p_session, expires_at = greatest(expires_at, now() + interval '24 hours') where id = t.id returning * into t;
  update public.obs_bridges set session_id = p_session where token_id = t.id;
  perform public.gs_audit('obs.move', p_session, jsonb_build_object('bridge', t.id, 'label', t.label, 'from', o.id, 'from_title', o.title));
  perform public.gs_audit('obs.move_out', o.id, jsonb_build_object('bridge', t.id, 'label', t.label, 'to', p_session, 'to_title', s.title));
  return jsonb_build_object('id', t.id, 'label', t.label, 'expires_at', t.expires_at);
end $$;
revoke all on function public.bc_obs_move_bridge(uuid, uuid) from public, anon, authenticated;
grant execute on function public.bc_obs_move_bridge(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
