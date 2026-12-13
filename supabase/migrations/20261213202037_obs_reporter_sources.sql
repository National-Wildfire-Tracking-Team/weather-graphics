-- Field reporter sources for OBS, set up by the OBS bridge (site/js/obsbridge.js).
-- Each time a bridge connects (and every minute after), it asks bc_obs_reporters() which reporters are approved and compares
-- that with OBS. Reporters without an OBS source are listed in the dock; when the broadcaster presses "Add to OBS" there, the
-- bridge adds one hidden Media Source per reporter ("Reporter · <name>", SRT read address), so the Producer Deck's
-- "Put on air" can show it. Nothing changes in OBS without that click on the OBS computer.
--
-- Reading from the relay needs a read login. The team's shared OBS read password is stored only as a hash, so each OBS
-- bridge link gets its OWN read login (relay_readers.token_id): the password is made here, handed to that bridge (only when
-- it is created or replaced) and stored as a hash. It works while the link is not revoked (renewing or moving the link
-- keeps it); revoking the link turns it off at the relay at once (gs_relay_auth below).

alter table public.relay_readers add column token_id uuid unique references public.output_tokens(id) on delete cascade;

-- Read / playback: a reader whose bridge link is not revoked (or a team-wide reader with no link), or the preview login.
create or replace function public.gs_relay_auth(p_user text, p_password text, p_action text, p_path text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare h text := public.gs_mtx_hash(coalesce(p_password, '')); ok boolean := false;
begin
  if coalesce(p_user, '') = '' or coalesce(p_password, '') = '' then return false; end if;
  if p_action = 'publish' then
    update public.field_reporters set last_publish = now()
      where stream_name = p_user and status = 'approved' and key_hash = h and p_path = p_user returning true into ok;
    return coalesce(ok, false);
  elsif p_action in ('read', 'playback') then
    return exists (select 1 from public.relay_readers r left join public.output_tokens t on t.id = r.token_id
                   where r.name = p_user and r.pass_hash = h and (r.token_id is null or (t.id is not null and t.revoked_at is null)))
        or exists (select 1 from public.relay_config where id and preview_user = p_user and public.gs_mtx_hash(preview_pass) = h);
  end if;
  return false;
end $$;

-- For an OBS bridge (its obs-scope link is the credential): the approved reporters, the relay's SRT address and this
-- bridge's read login. The password is returned only when the login is created or replaced (p_new_login), never again.
create function public.bc_obs_reporters(p_token text, p_new_login boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.output_tokens; s public.broadcast_sessions; c public.relay_config; rd public.relay_readers; h text; pw text; nm text;
  reps jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  h := encode(extensions.digest(p_token, 'sha256'), 'hex');
  perform public.gs_rate_limit(h, 'obs-reporters', 30, 60);
  select * into t from public.output_tokens where token_hash = h and scope = 'obs';
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if t.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  select * into s from public.broadcast_sessions where id = t.session_id;
  if s.status in ('ended', 'archived') then return jsonb_build_object('ok', false, 'reason', 'ended'); end if;

  reps := coalesce((select jsonb_agg(jsonb_build_object('name', stream_name, 'label', label) order by label) from public.field_reporters where status = 'approved'), '[]'::jsonb);
  select * into c from public.relay_config where id;
  if not found or c.srt_host is null then
    return jsonb_build_object('ok', true, 'reporters', reps, 'srt', null, 'reader', null);
  end if;

  select * into rd from public.relay_readers where token_id = t.id;
  if not found or coalesce(p_new_login, false) then
    pw := encode(extensions.gen_random_bytes(16), 'hex');
    if rd.name is null then
      nm := 'obs-' || substr(replace(t.id::text, '-', ''), 1, 12);
      insert into public.relay_readers (name, pass_hash, token_id) values (nm, public.gs_mtx_hash(pw), t.id)
        on conflict (name) do update set pass_hash = excluded.pass_hash, token_id = excluded.token_id returning * into rd;
    else
      update public.relay_readers set pass_hash = public.gs_mtx_hash(pw) where name = rd.name returning * into rd;
    end if;
    insert into public.audit_log (actor_id, actor_email, session_id, action, detail)
      values (null, null, t.session_id, 'obs.reader', jsonb_build_object('reader', rd.name, 'bridge', t.label, 'replaced', coalesce(p_new_login, false)));
  end if;
  return jsonb_build_object('ok', true, 'reporters', reps,
    'srt', jsonb_build_object('host', c.srt_host, 'port', c.srt_port, 'latency_ms', c.srt_latency_ms),
    'reader', jsonb_build_object('user', rd.name, 'pass', pw));
end $$;

revoke all on function public.bc_obs_reporters(text, boolean) from public;
grant execute on function public.bc_obs_reporters(text, boolean) to anon, authenticated;
revoke all on function public.gs_relay_auth(text, text, text, text) from public, anon, authenticated;
grant execute on function public.gs_relay_auth(text, text, text, text) to service_role;
notify pgrst, 'reload schema';
