-- OBS scene builder: producers design OBS scenes (cameras, the live map, live graphics, SRT / media feeds, web pages,
-- colour backgrounds) on a 16:9 frame in Graphics Studio and send them to the OBS computer, whose OBS bridge creates
-- them after the broadcaster confirms there (and picks the real camera for each camera slot).
--
-- Safety:
--   * Layouts are validated and normalised on the server (bc_obs_clean_layout) on save and on send.
--   * A build only ADDS scenes and sources in OBS; the bridge never deletes, renames or changes anything it did not create,
--     and the broadcaster must confirm each build on the OBS computer. Only producers / admins (not map operators) send.
--   * The live map / live graphics Browser Sources need output credentials: the server issues them for the build and
--     hands them to the bridge exactly once (obs_commands.secret, never readable by clients, cleared when handed out).

-- ---------------------------------------------------------------- layout validation
-- layout = { name, scenes: [{ name, sources: [{ kind, label, x, y, w, h, hidden?, cam?, url?, color? }] }] }
-- Coordinates are in a 1920×1080 frame; the bridge scales them to OBS's canvas. Sources are listed bottom → top.
create function public.bc_obs_clean_layout(p jsonb) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare sc jsonb; so jsonb; scenes jsonb := '[]'::jsonb; srcs jsonb; k text; o jsonb; names text[] := '{}'; nm text; u text; n numeric;
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Scene layout is not valid.'; end if;
  if pg_column_size(p) > 65536 then raise exception 'Scene layout is too large.'; end if;
  if jsonb_typeof(p->'scenes') <> 'array' or jsonb_array_length(p->'scenes') = 0 then raise exception 'A scene layout needs at least one scene.'; end if;
  if jsonb_array_length(p->'scenes') > 20 then raise exception 'At most 20 scenes per layout.'; end if;
  for sc in select x from jsonb_array_elements(p->'scenes') x loop
    nm := btrim(coalesce(sc->>'name', ''));
    if jsonb_typeof(sc) <> 'object' or nm = '' or char_length(nm) > 80 then raise exception 'Every scene needs a name (up to 80 characters).'; end if;
    if nm = any(names) then raise exception 'Two scenes are called "%".', nm; end if;
    names := names || nm;
    if jsonb_typeof(coalesce(sc->'sources', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(sc->'sources', '[]'::jsonb)) > 24 then raise exception 'Scene "%": at most 24 sources.', nm; end if;
    srcs := '[]'::jsonb;
    for so in select x from jsonb_array_elements(coalesce(sc->'sources', '[]'::jsonb)) x loop
      k := so->>'kind';
      if jsonb_typeof(so) <> 'object' or k is null or k not in ('map', 'graphics', 'camera', 'media', 'browser', 'color') then raise exception 'Scene "%": unknown source type.', nm; end if;
      foreach u in array array['x', 'y', 'w', 'h'] loop
        if jsonb_typeof(so->u) <> 'number' then raise exception 'Scene "%": source position must be numbers.', nm; end if;
      end loop;
      if (so->>'w')::numeric not between 8 and 3840 or (so->>'h')::numeric not between 8 and 2160
         or (so->>'x')::numeric not between -1920 and 3840 or (so->>'y')::numeric not between -1080 and 2160 then
        raise exception 'Scene "%": a source is outside the frame.', nm;
      end if;
      o := jsonb_build_object('kind', k, 'label', left(btrim(coalesce(so->>'label', '')), 60),
        'x', round((so->>'x')::numeric), 'y', round((so->>'y')::numeric), 'w', round((so->>'w')::numeric), 'h', round((so->>'h')::numeric),
        'hidden', coalesce(so->'hidden' = 'true'::jsonb, false));
      if k = 'camera' then
        if (so->>'cam') !~ '^[1-8]$' then raise exception 'Scene "%": camera slots are numbered 1 to 8.', nm; end if;
        o := o || jsonb_build_object('cam', (so->>'cam')::int);
      elsif k = 'media' then
        u := btrim(coalesce(so->>'url', ''));
        if u !~* '^(srt|rtmps?|rtsp|https?)://[^\s"<>]+$' or char_length(u) > 500 then raise exception 'Scene "%": a feed needs an srt://, rtmp://, rtsp:// or https:// address.', nm; end if;
        o := o || jsonb_build_object('url', u);
      elsif k = 'browser' then
        u := btrim(coalesce(so->>'url', ''));
        if u !~* '^https://[^\s"<>]+$' or char_length(u) > 500 then raise exception 'Scene "%": a web page source needs an https:// address.', nm; end if;
        o := o || jsonb_build_object('url', u);
      elsif k = 'color' then
        if coalesce(so->>'color', '') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Scene "%": colour must be #RRGGBB.', nm; end if;
        o := o || jsonb_build_object('color', upper(so->>'color'));
      end if;
      srcs := srcs || jsonb_build_array(o);
    end loop;
    scenes := scenes || jsonb_build_array(jsonb_build_object('name', nm, 'sources', srcs));
  end loop;
  return jsonb_build_object('name', left(btrim(coalesce(p->>'name', '')), 80), 'scenes', scenes);
end $$;

-- ---------------------------------------------------------------- saved layouts (shared by the team)
create table public.obs_layouts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 65536),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index obs_layouts_updated_idx on public.obs_layouts (updated_at desc);
create function public.gs_obs_layouts_write() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.name := btrim(new.name);
  new.data := public.bc_obs_clean_layout(new.data) || jsonb_build_object('name', new.name);
  new.updated_at := now(); new.updated_by := auth.uid();
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_at := now(); else new.created_by := old.created_by; new.created_at := old.created_at; end if;
  return new;
end $$;
create trigger obs_layouts_write before insert or update on public.obs_layouts for each row execute function public.gs_obs_layouts_write();
alter table public.obs_layouts enable row level security;
create policy obs_layouts_read on public.obs_layouts for select to authenticated using (public.gs_is_member());
create policy obs_layouts_insert on public.obs_layouts for insert to authenticated with check (public.gs_has_role('admin', 'producer'));
create policy obs_layouts_update on public.obs_layouts for update to authenticated using (public.gs_has_role('admin', 'producer')) with check (public.gs_has_role('admin', 'producer'));
revoke all on public.obs_layouts from anon, authenticated;
grant select, insert, update on public.obs_layouts to authenticated;

-- ---------------------------------------------------------------- command queue: 'build'
alter table public.obs_commands drop constraint if exists obs_commands_action_check;
alter table public.obs_commands add constraint obs_commands_action_check check (action in ('scene', 'preview', 'transition', 'source', 'build'));
alter table public.obs_commands drop constraint if exists obs_commands_args_check;
alter table public.obs_commands add constraint obs_commands_args_check check (jsonb_typeof(args) = 'object' and pg_column_size(args) < 70000);
-- Output credentials for a build's Browser Sources. Not readable by any client; handed to the bridge once, then cleared.
alter table public.obs_commands add column secret jsonb;
revoke select on public.obs_commands from authenticated;
grant select (id, session_id, token_id, action, args, created_by, created_at, status, result, done_at) on public.obs_commands to authenticated;

-- Issue an output credential inside a build (same hashing and limits as bc_issue_output_token).
create function public.bc_obs_issue_output(p_session uuid, p_scope text, p_label text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare raw text; t public.output_tokens;
begin
  if (select count(*) from public.output_tokens where session_id = p_session and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'This session already has 10 active OBS outputs and links. Revoke one first (Producer Deck → OBS URL… / OBS control…).';
  end if;
  raw := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.output_tokens (session_id, token_hash, label, created_by, expires_at, scope)
  values (p_session, encode(extensions.digest(raw, 'sha256'), 'hex'), left(p_label, 80), auth.uid(), now() + interval '72 hours', p_scope) returning * into t;
  perform public.gs_audit('output.issue', p_session, jsonb_build_object('output', t.id, 'label', t.label, 'scope', t.scope, 'expires_at', t.expires_at, 'via', 'obs.build'));
  return raw;
end $$;
revoke all on function public.bc_obs_issue_output(uuid, text, text), public.bc_obs_clean_layout(jsonb) from public, anon, authenticated;
grant execute on function public.bc_obs_clean_layout(jsonb) to authenticated;   -- lets the designer check a layout before saving

-- ---------------------------------------------------------------- producer side: + 'build'
create or replace function public.bc_obs_command(p_session uuid, p_bridge uuid, p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; t public.output_tokens; b public.obs_bridges; a jsonb := '{}'::jsonb; c public.obs_commands; sc jsonb; sec jsonb := null; lay jsonb;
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
    -- Adding scenes changes the broadcaster's OBS set-up: producers / admins only (the controller check above already ran).
    if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers can send scenes to OBS.' using errcode = '42501'; end if;
    if exists (select 1 from public.obs_commands where token_id = p_bridge and action = 'build' and status in ('pending', 'sent') and created_at > now() - interval '15 minutes') then
      raise exception 'Scenes sent earlier are still waiting for the OBS computer to confirm. Ask the broadcaster to add or decline them first.';
    end if;
    lay := public.bc_obs_clean_layout(p_args->'layout');
    a := jsonb_build_object('layout', lay);
    sec := jsonb_build_object('session', p_session);
    if exists (select 1 from jsonb_array_elements(lay->'scenes') x, jsonb_array_elements(x->'sources') y where y->>'kind' = 'map') then
      sec := sec || jsonb_build_object('map', public.bc_obs_issue_output(p_session, 'map', 'OBS scenes · ' || t.label || ' · map'));
    end if;
    if exists (select 1 from jsonb_array_elements(lay->'scenes') x, jsonb_array_elements(x->'sources') y where y->>'kind' = 'graphics') then
      sec := sec || jsonb_build_object('graphics', public.bc_obs_issue_output(p_session, 'graphics', 'OBS scenes · ' || t.label || ' · graphics'));
    end if;
  else
    raise exception 'Unknown OBS command.';
  end if;
  insert into public.obs_commands (session_id, token_id, action, args, created_by, secret) values (p_session, p_bridge, p_action, a, auth.uid(), sec) returning * into c;
  perform public.gs_audit('obs.' || p_action, p_session, jsonb_build_object('bridge', p_bridge, 'command', c.id) ||
    case when p_action = 'build' then jsonb_build_object('layout', a->'layout'->>'name', 'scenes', (select jsonb_agg(x->>'name') from jsonb_array_elements(a->'layout'->'scenes') x)) else a end);
  begin perform realtime.send(jsonb_build_object('cmd', c.id), 'cmd', 'nwtt-obs-' || s.channel_key, false); exception when others then null; end;
  return jsonb_build_object('id', c.id, 'created_at', c.created_at);
end $$;

-- ---------------------------------------------------------------- bridge side: builds may wait for the broadcaster; secrets handed out once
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
  if t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  select * into s from public.broadcast_sessions where id = t.session_id;
  if s.status in ('ended', 'archived') then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;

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
    on conflict (token_id) do update set obs_connected = excluded.obs_connected, obs_version = excluded.obs_version, paused = excluded.paused,
      studio_mode = excluded.studio_mode, program_scene = excluded.program_scene, preview_scene = excluded.preview_scene, scenes = excluded.scenes,
      streaming = excluded.streaming, recording = excluded.recording, error = excluded.error, updated_at = now();
  else
    update public.obs_bridges set updated_at = now() where token_id = t.id;
  end if;
  update public.output_tokens set last_seen_at = now(), last_status = case when jsonb_typeof(p_state) = 'object' then
      left(case when coalesce(p_state->'obs_connected' = 'true'::jsonb, false) then 'obs connected' else 'obs not connected' end, 80) else last_status end,
    user_agent = coalesce(left(p_user_agent, 300), user_agent) where id = t.id;

  -- expire stale commands; a build may wait up to 15 minutes for the broadcaster to confirm on the OBS computer
  update public.obs_commands set status = 'expired', done_at = now(), secret = null where token_id = t.id and status = 'pending' and created_at < now() - interval '15 seconds';
  update public.obs_commands set status = 'failed', result = 'No result from the OBS computer.', done_at = now(), secret = null
    where token_id = t.id and status = 'sent' and created_at < now() - case when action = 'build' then interval '15 minutes' else interval '2 minutes' end;
  with pick as (
    select c.id, c.secret from public.obs_commands c where c.token_id = t.id and c.status = 'pending' order by c.id for update
  ), upd as (
    update public.obs_commands c set status = 'sent', secret = null from pick where c.id = pick.id
    returning c.id, c.action, c.args, c.created_at, c.created_by, pick.secret
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'action', u.action, 'args', u.args, 'created_at', u.created_at,
    'by', coalesce((select coalesce(m.display_name, m.email) from public.org_members m where m.user_id = u.created_by), 'a producer'))
    || case when u.secret is not null then jsonb_build_object('secret', u.secret) else '{}'::jsonb end order by u.id), '[]'::jsonb)
  into cmds from upd u;
  return jsonb_build_object('ok', true, 'server_now', now(), 'channel', 'nwtt-obs-' || s.channel_key, 'label', t.label, 'session_title', s.title,
    'token_expires_at', t.expires_at, 'commands', cmds);
end $$;

alter publication supabase_realtime add table public.obs_layouts;
notify pgrst, 'reload schema';
