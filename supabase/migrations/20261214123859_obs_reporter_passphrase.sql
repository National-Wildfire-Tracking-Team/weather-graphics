-- OBS bridge reporter sources need the relay's SRT passphrase: the relay (MediaMTX srtReadPassphrase) refuses reads without it,
-- so the 'Reporter · …' Media Sources added by 20261213202037_obs_reporter_sources could not connect. bc_obs_reporters now
-- returns it in srt.passphrase (the same team passphrase phones get for Larix via gs_reporter_status; the obs-scope link is the
-- credential), and srt stays null until both the SRT address and the passphrase are set. Nothing else changes.

create or replace function public.bc_obs_reporters(p_token text, p_new_login boolean default false) returns jsonb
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
  if not found or c.srt_host is null or c.srt_passphrase is null then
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
    'srt', jsonb_build_object('host', c.srt_host, 'port', c.srt_port, 'latency_ms', c.srt_latency_ms, 'passphrase', c.srt_passphrase),
    'reader', jsonb_build_object('user', rd.name, 'pass', pw));
end $$;

notify pgrst, 'reload schema';
