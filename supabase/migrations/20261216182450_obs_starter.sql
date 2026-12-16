-- One-step OBS setup: a producer creating an OBS remote-control link can attach a starter scene layout (e.g. the
-- standard NWTT scenes). The first time that OBS computer's bridge reports OBS connected, the server queues the
-- layout as an ordinary 'build' command (same secrets hand-off and same confirm card in the dock as a build sent from
-- the scene designer), so the broadcaster pastes one link into OBS, connects, and confirms once.
--   * Scenes of the layout that OBS already has are UPDATED in place (the bridge swaps only NWTT sources it made).
--   * It fires once per link; a paused bridge or one with a scene change already waiting does not fire it.
--   * Producers and administrators set it (bc_obs_set_starter); the layout is cleaned by bc_obs_clean_layout.

create table public.obs_starters (
  token_id uuid primary key references public.output_tokens (id) on delete cascade,
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  layout jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  command_id bigint
);
alter table public.obs_starters enable row level security;
revoke all on public.obs_starters from public, anon, authenticated;

create function public.bc_obs_set_starter(p_token uuid, p_layout jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.output_tokens; lay jsonb;
begin
  if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers can set up scenes in OBS.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'obs', 120, 60);
  select * into t from public.output_tokens where id = p_token and scope = 'obs';
  if not found or not public.gs_session_visible(t.session_id) then raise exception 'OBS remote control link not found.' using errcode = 'P0002'; end if;
  if t.revoked_at is not null or t.expires_at <= now() then raise exception 'That OBS remote control link has expired or was revoked.'; end if;
  if p_layout is null then
    delete from public.obs_starters where token_id = p_token and used_at is null;
    return jsonb_build_object('ok', true, 'starter', null);
  end if;
  lay := public.bc_obs_clean_layout(p_layout);
  insert into public.obs_starters (token_id, session_id, layout, created_by) values (p_token, t.session_id, lay, auth.uid())
  on conflict (token_id) do update set layout = excluded.layout, created_by = excluded.created_by, created_at = now(), used_at = null, command_id = null;
  perform public.gs_audit('obs.starter', t.session_id, jsonb_build_object('bridge', p_token, 'layout', lay->>'name',
    'scenes', (select jsonb_agg(x->>'name') from jsonb_array_elements(lay->'scenes') x)));
  return jsonb_build_object('ok', true, 'starter', lay->>'name');
end $$;

-- Fires inside bc_obs_bridge_sync (the bridge's upsert of its OBS state), before that call picks up pending commands,
-- so the build reaches the dock in the same sync.
-- Like bc_obs_issue_output, for the trigger (no signed-in user there): the links belong to the producer who attached the scenes.
create function public.bc_obs_starter_output(p_session uuid, p_scope text, p_label text, p_owner uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare raw text; t public.output_tokens;
begin
  if (select count(*) from public.output_tokens where session_id = p_session and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'This session already has 10 active OBS outputs and links.';
  end if;
  raw := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.output_tokens (session_id, token_hash, label, created_by, expires_at, scope)
  values (p_session, encode(extensions.digest(raw, 'sha256'), 'hex'), left(p_label, 80), p_owner, now() + interval '72 hours', p_scope) returning * into t;
  insert into public.audit_log (actor_id, actor_email, session_id, action, detail)
  values (p_owner, (select email from public.org_members where user_id = p_owner), p_session, 'output.issue',
          jsonb_build_object('output', t.id, 'label', t.label, 'scope', t.scope, 'expires_at', t.expires_at, 'via', 'obs.starter'));
  return raw;
end $$;

create function public.bc_obs_starter_fire() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare st public.obs_starters; t public.output_tokens; s public.broadcast_sessions; sec jsonb; upd jsonb; c public.obs_commands;
begin
  if not new.obs_connected or new.paused then return new; end if;
  select * into st from public.obs_starters where token_id = new.token_id and used_at is null for update skip locked;
  if not found or st.created_by is null then return new; end if;
  select * into t from public.output_tokens where id = new.token_id;
  select * into s from public.broadcast_sessions where id = st.session_id;
  if t.revoked_at is not null or t.expires_at <= now() or s.status in ('ended', 'archived') then return new; end if;
  if exists (select 1 from public.obs_commands where token_id = new.token_id and action in ('build', 'remove', 'relink') and status in ('pending', 'sent')
             and created_at > now() - interval '15 minutes') then return new; end if;
  upd := coalesce((select jsonb_agg(x->>'name') from jsonb_array_elements(st.layout->'scenes') x
                   where exists (select 1 from jsonb_array_elements(coalesce(new.scenes, '[]'::jsonb)) y where y->>'name' = x->>'name')), '[]'::jsonb);
  begin
    sec := jsonb_build_object('session', st.session_id);
    if exists (select 1 from jsonb_array_elements(st.layout->'scenes') x, jsonb_array_elements(x->'sources') y where y->>'kind' = 'map') then
      sec := sec || jsonb_build_object('map', public.bc_obs_starter_output(st.session_id, 'map', 'OBS scenes · ' || t.label || ' · map', st.created_by));
    end if;
    if exists (select 1 from jsonb_array_elements(st.layout->'scenes') x, jsonb_array_elements(x->'sources') y where y->>'kind' = 'graphics') then
      sec := sec || jsonb_build_object('graphics', public.bc_obs_starter_output(st.session_id, 'graphics', 'OBS scenes · ' || t.label || ' · graphics', st.created_by));
    end if;
  exception when others then
    -- e.g. the session already has 10 active outputs: leave the starter for a later sync and do not break the bridge.
    raise warning 'OBS starter scenes not queued yet: %', sqlerrm;
    return new;
  end;
  insert into public.obs_commands (session_id, token_id, action, args, created_by, secret)
  values (st.session_id, new.token_id, 'build', jsonb_build_object('layout', st.layout, 'update', upd, 'starter', true), st.created_by, sec)
  returning * into c;
  update public.obs_starters set used_at = now(), command_id = c.id where token_id = st.token_id;
  insert into public.audit_log (actor_id, actor_email, session_id, action, detail)
  values (st.created_by, (select email from public.org_members where user_id = st.created_by), st.session_id, 'obs.build',
          jsonb_build_object('bridge', new.token_id, 'command', c.id, 'layout', st.layout->>'name', 'starter', true, 'update', upd,
                             'scenes', (select jsonb_agg(x->>'name') from jsonb_array_elements(st.layout->'scenes') x)));
  return new;
end $$;
create trigger obs_bridges_starter after insert or update of obs_connected, paused, updated_at on public.obs_bridges
  for each row execute function public.bc_obs_starter_fire();

-- Producers see whether a link still has its starter waiting (Deck / Studio "OBS control…" dialog).
create function public.bc_obs_starters(p_session uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when public.gs_has_role('admin', 'producer') and public.gs_session_visible(p_session) then
    coalesce((select jsonb_object_agg(token_id, jsonb_build_object('layout', layout->>'name', 'used_at', used_at)) from public.obs_starters where session_id = p_session), '{}'::jsonb)
  else '{}'::jsonb end
$$;

revoke all on function public.bc_obs_set_starter(uuid, jsonb), public.bc_obs_starter_fire(), public.bc_obs_starter_output(uuid, text, text, uuid), public.bc_obs_starters(uuid) from public, anon, authenticated;
grant execute on function public.bc_obs_set_starter(uuid, jsonb), public.bc_obs_starters(uuid) to authenticated;

notify pgrst, 'reload schema';
