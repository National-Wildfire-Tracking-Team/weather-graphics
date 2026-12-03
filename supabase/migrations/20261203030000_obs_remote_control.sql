-- OBS remote control: the Producer Deck switches OBS scenes and shows / hides sources on the broadcast computer,
-- for producers who are NOT on the OBS computer's network.
--
-- How it reaches OBS without a tunnel: an "OBS bridge" page (site/broadcast/obs-bridge.html) runs on the OBS computer
-- (an OBS Custom Browser Dock). It talks to OBS over OBS WebSocket on that computer (127.0.0.1) and connects OUT to
-- this project with an OBS-control credential (output_tokens scope 'obs'). Producers queue commands here; the bridge
-- picks them up (Realtime nudge + polling), runs them against OBS and reports the result and OBS's scene list back.
--
-- Security:
--   * The OBS WebSocket password never leaves the OBS computer (it is typed into the bridge page there).
--   * The 'obs' credential can only: report its OBS state, collect commands queued for itself, and report results.
--     It cannot read graphics or the map, and graphics / map credentials cannot act as a bridge.
--   * Commands: session controller only (not map operators), only the four kinds below, only scenes / sources the
--     bridge itself reported, rate-limited, audited. A command not collected within 15 s expires, so a reconnecting
--     bridge never replays old switches. The bridge enforces the same four OBS requests on its side.

-- ---------------------------------------------------------------- credentials
alter table public.output_tokens drop constraint if exists output_tokens_scope_check;
alter table public.output_tokens add constraint output_tokens_scope_check check (scope in ('graphics', 'map', 'obs'));

-- Same as before (20261118175753) plus the 'obs' scope, which only the producer / controller / admin may create:
-- it switches what goes on air.
create or replace function public.bc_issue_output_token(p_session uuid, p_label text, p_ttl_hours int default 12, p_scope text default 'graphics') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; raw text; t public.output_tokens;
begin
  s := public.bc_lock(p_session, null, false);
  if p_scope not in ('graphics', 'map', 'obs') then raise exception 'Unknown output type.'; end if;
  if not (s.controller_id = auth.uid() or public.gs_has_role('admin')
          or (public.gs_has_role('producer', 'broadcaster') and auth.uid() in (s.producer_id, s.broadcaster_id))
          or exists (select 1 from public.session_members m where m.session_id = p_session and m.user_id = auth.uid() and m.session_role in ('producer', 'broadcaster'))) then
    raise exception 'Only the session''s producer, controller or assigned broadcaster can create OBS outputs.' using errcode = '42501';
  end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended.'; end if;
  if p_ttl_hours not between 1 and 72 then raise exception 'Output access must last between 1 and 72 hours.'; end if;
  if (select count(*) from public.output_tokens where session_id = p_session and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'This session already has 10 active OBS outputs. Revoke one first.';
  end if;
  raw := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.output_tokens (session_id, token_hash, label, created_by, expires_at, scope)
  values (p_session, encode(extensions.digest(raw, 'sha256'), 'hex'),
          left(trim(coalesce(nullif(trim(p_label), ''), case when p_scope = 'obs' then 'OBS remote control' else 'OBS output' end)), 80),
          auth.uid(), now() + make_interval(hours => p_ttl_hours), p_scope)
  returning * into t;
  perform public.gs_audit('output.issue', p_session, jsonb_build_object('output', t.id, 'label', t.label, 'scope', t.scope, 'expires_at', t.expires_at));
  return jsonb_build_object('id', t.id, 'token', raw, 'expires_at', t.expires_at, 'label', t.label, 'scope', t.scope);
end $$;

-- ---------------------------------------------------------------- bridge state (what OBS reported)
create table public.obs_bridges (
  token_id uuid primary key references public.output_tokens (id) on delete cascade,
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  obs_connected boolean not null default false,
  obs_version text check (char_length(obs_version) <= 40),
  paused boolean not null default false,          -- "Remote control off" switch on the OBS computer
  studio_mode boolean not null default false,
  program_scene text check (char_length(program_scene) <= 256),
  preview_scene text check (char_length(preview_scene) <= 256),
  scenes jsonb not null default '[]'::jsonb check (jsonb_typeof(scenes) = 'array' and pg_column_size(scenes) < 65536),
  streaming boolean,
  recording boolean,
  error text check (char_length(error) <= 200),
  updated_at timestamptz not null default now()
);
create index obs_bridges_session_idx on public.obs_bridges (session_id);
alter table public.obs_bridges enable row level security;
create policy obs_bridges_read on public.obs_bridges for select to authenticated
  using (public.gs_session_visible(session_id) and public.gs_has_role('admin', 'producer', 'broadcaster', 'operator'));

-- ---------------------------------------------------------------- command queue
create table public.obs_commands (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  token_id uuid not null references public.output_tokens (id) on delete cascade,
  action text not null check (action in ('scene', 'preview', 'transition', 'source')),
  args jsonb not null default '{}'::jsonb check (jsonb_typeof(args) = 'object' and pg_column_size(args) < 2048),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'sent', 'done', 'failed', 'expired')),
  result text check (char_length(result) <= 200),
  done_at timestamptz
);
create index obs_commands_queue_idx on public.obs_commands (token_id, status, id);
create index obs_commands_session_idx on public.obs_commands (session_id, id desc);
alter table public.obs_commands enable row level security;
create policy obs_commands_read on public.obs_commands for select to authenticated
  using (public.gs_session_visible(session_id) and public.gs_has_role('admin', 'producer', 'broadcaster', 'operator'));

revoke all on public.obs_bridges, public.obs_commands from anon, authenticated;
grant select on public.obs_bridges, public.obs_commands to authenticated;

-- Clean a scene list reported by a bridge: [{ name, items: [{ id, name, enabled }] }], at most 100 scenes / 100 items.
create function public.bc_obs_clean_scenes(p jsonb) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', left(sc->>'name', 256),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', (it->>'id')::int, 'name', left(it->>'name', 256), 'enabled', coalesce(it->'enabled' = 'true'::jsonb, false)))
                       from (select it from jsonb_array_elements(case when jsonb_typeof(sc->'items') = 'array' then sc->'items' else '[]'::jsonb end) with ordinality as x(it, n)
                             where jsonb_typeof(it) = 'object' and (it->>'id') ~ '^[0-9]{1,9}$' and coalesce(it->>'name', '') <> '' order by n limit 100) q), '[]'::jsonb))), '[]'::jsonb)
  from (select sc from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) with ordinality as y(sc, n)
        where jsonb_typeof(sc) = 'object' and coalesce(sc->>'name', '') <> '' order by n limit 100) s
$$;

-- ---------------------------------------------------------------- producer side: queue a command
create function public.bc_obs_command(p_session uuid, p_bridge uuid, p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; t public.output_tokens; b public.obs_bridges; a jsonb := '{}'::jsonb; c public.obs_commands; sc jsonb;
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
  else
    raise exception 'Unknown OBS command.';
  end if;
  insert into public.obs_commands (session_id, token_id, action, args, created_by) values (p_session, p_bridge, p_action, a, auth.uid()) returning * into c;
  perform public.gs_audit('obs.' || p_action, p_session, jsonb_build_object('bridge', p_bridge, 'command', c.id) || a);
  begin perform realtime.send(jsonb_build_object('cmd', c.id), 'cmd', 'nwtt-obs-' || s.channel_key, false); exception when others then null; end;
  return jsonb_build_object('id', c.id, 'created_at', c.created_at);
end $$;

-- ---------------------------------------------------------------- bridge side: report state, collect commands, report results
create function public.bc_obs_bridge_sync(p_token text, p_state jsonb default null, p_results jsonb default null, p_user_agent text default null) returns jsonb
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

  -- results of commands this bridge collected
  if jsonb_typeof(p_results) = 'array' then
    for r in select x from jsonb_array_elements(p_results) x limit 50 loop
      if (r->>'id') ~ '^[0-9]{1,18}$' then
        update public.obs_commands set status = case when coalesce(r->'ok' = 'true'::jsonb, false) then 'done' else 'failed' end,
          result = left(r->>'error', 200), done_at = now()
        where id = (r->>'id')::bigint and token_id = t.id and status = 'sent';
      end if;
    end loop;
  end if;

  -- state (sent when it changed, and as a heartbeat)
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

  -- commands: expire stale ones, hand out pending ones exactly once
  update public.obs_commands set status = 'expired', done_at = now() where token_id = t.id and status = 'pending' and created_at < now() - interval '15 seconds';
  update public.obs_commands set status = 'failed', result = 'No result from the OBS computer.', done_at = now() where token_id = t.id and status = 'sent' and created_at < now() - interval '2 minutes';
  with picked as (
    update public.obs_commands c set status = 'sent' where c.token_id = t.id and c.status = 'pending' returning c.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'action', p.action, 'args', p.args, 'created_at', p.created_at,
    'by', coalesce((select coalesce(m.display_name, m.email) from public.org_members m where m.user_id = p.created_by), 'a producer')) order by p.id), '[]'::jsonb)
  into cmds from picked p;
  return jsonb_build_object('ok', true, 'server_now', now(), 'channel', 'nwtt-obs-' || s.channel_key, 'label', t.label, 'session_title', s.title,
    'token_expires_at', t.expires_at, 'commands', cmds);
end $$;

-- ---------------------------------------------------------------- grants and realtime
revoke all on function public.bc_obs_clean_scenes(jsonb), public.bc_obs_command(uuid, uuid, text, jsonb), public.bc_obs_bridge_sync(text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.bc_obs_command(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.bc_obs_bridge_sync(text, jsonb, jsonb, text) to anon, authenticated;
-- bc_obs_clean_scenes stays private (called only from bc_obs_bridge_sync).

alter publication supabase_realtime add table public.obs_bridges, public.obs_commands;
notify pgrst, 'reload schema';
