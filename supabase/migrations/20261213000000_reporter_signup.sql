-- Field reporter self sign-up. A reporter opens the team's join link on their phone, types a name and sends a request; the
-- phone makes its own stream key and sends only its hash. A producer or admin approves the request in Graphics Studio, then
-- the phone shows the Larix setup (one tap). The SRT relay (MediaMTX, Sentinel infra/aws SentinelSrtRelay, authMethod: http)
-- asks the Edge Function "relay-auth" about every publish/read, which calls gs_relay_auth() below with the service role.
-- No accounts or emails for reporters; they get nothing but the right to publish to their own stream name.

create table public.field_reporters (
  id uuid primary key default gen_random_uuid(),
  stream_name text not null unique check (stream_name ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$' and stream_name <> 'any'),
  label text not null check (char_length(label) between 1 and 60),
  contact text check (contact is null or char_length(contact) <= 120),
  status text not null default 'pending' check (status in ('pending', 'approved', 'revoked')),
  key_hash text check (key_hash is null or key_hash ~ '^sha256:[A-Za-z0-9+/]{43}=$'),   -- MediaMTX format: base64(sha256(key))
  claim_hash text check (claim_hash is null or claim_hash ~ '^[0-9a-f]{64}$'),            -- sha256 hex of the phone's status token
  legacy boolean not null default false,                                                 -- moved over from the relay's old fixed login list
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  last_publish timestamptz
);
alter table public.field_reporters enable row level security;
revoke all on public.field_reporters from anon, authenticated;   -- no policies: functions only

-- OBS computers and the browser-preview login read every reporter. Hashes only.
create table public.relay_readers (
  name text primary key check (name ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$' and name <> 'any'),
  pass_hash text not null check (pass_hash ~ '^sha256:[A-Za-z0-9+/]{43}=$'),
  created_at timestamptz not null default now()
);
alter table public.relay_readers enable row level security;
revoke all on public.relay_readers from anon, authenticated;

-- What an approved phone needs for Larix, and the join link.
alter table public.relay_config
  add column srt_host text check (srt_host is null or srt_host ~ '^[a-z0-9.-]+$'),
  add column srt_port int not null default 8890 check (srt_port between 1 and 65535),
  add column srt_passphrase text check (srt_passphrase is null or (char_length(srt_passphrase) between 10 and 79 and srt_passphrase !~ '[[:space:]''"\\]')),
  add column srt_latency_ms int not null default 2000 check (srt_latency_ms between 120 and 8000),
  add column join_code text default replace(replace(rtrim(encode(extensions.gen_random_bytes(18), 'base64'), '='), '+', '-'), '/', '_') check (join_code is null or join_code ~ '^[A-Za-z0-9_-]{16,64}$'),
  add column join_open boolean not null default true;

-- The relay's old fixed logins (Sentinel infra/aws/srt-relay/credentials.json, hashes only): the same Larix and OBS settings keep working.
insert into public.field_reporters (stream_name, label, status, key_hash, legacy, decided_at) values
  ('test-reporter', 'Test reporter', 'approved', 'sha256:usNTWqiBbUX++t1/+V55mqki9R/m8KkQZWFOCjq1cks=', true, now()),
  ('kyle-field', 'Kyle (Northern CA)', 'approved', 'sha256:fMDbfsmiBILXaPuguMjrxLs5UNFz6A8zVTp6OSIt5VQ=', true, now())
on conflict (stream_name) do nothing;
insert into public.relay_readers (name, pass_hash) values
  ('obs', 'sha256:LXBJqqlTdjQsAUAHMtnygkfPe9a1JmGo3wTvZ2Om4L0='),
  ('preview', 'sha256:0t1uvH6OUsL9hUYF0uWHN4Rj2GoMlWUyUL+vCCdOa2w=')
on conflict (name) do nothing;
-- Labels the admin typed in Relay settings win over the old list's.
update public.field_reporters f set label = left(r ->> 'label', 60)
  from public.relay_config c, jsonb_array_elements(c.reporters) r
  where f.legacy and r ->> 'name' = f.stream_name and coalesce(r ->> 'label', '') <> '';
update public.relay_config set join_code = replace(replace(rtrim(encode(extensions.gen_random_bytes(18), 'base64'), '='), '+', '-'), '/', '_') where join_code is null;

create function public.gs_mtx_hash(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select 'sha256:' || encode(extensions.digest(p, 'sha256'), 'base64')
$$;

-- ---------------------------------------------------------------- reporter (phone, no account)
-- Request access with the team's join code. Returns the stream name the phone will publish to.
create function public.gs_reporter_request(p_join text, p_label text, p_contact text, p_key_hash text, p_claim_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.relay_config; base text; nm text; n int := 1; rid uuid; lbl text := btrim(coalesce(p_label, ''));
begin
  select * into c from public.relay_config where id;
  if not found or c.join_code is null or p_join is distinct from c.join_code then raise exception 'This join link is not valid. Ask your producer for the current link.' using errcode = '42501'; end if;
  if not c.join_open then raise exception 'Sign-ups are closed right now. Ask your producer to open them.' using errcode = '42501'; end if;
  if char_length(lbl) not between 2 and 60 then raise exception 'Type your name (2-60 characters).'; end if;
  if coalesce(p_key_hash, '') !~ '^sha256:[A-Za-z0-9+/]{43}=$' or coalesce(p_claim_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Bad request from the phone page; reload it.'; end if;
  perform public.gs_rate_limit('reporter-request', 'global', 30, 3600);
  if (select count(*) from public.field_reporters where status = 'pending') >= 50 then raise exception 'Too many requests are waiting. Ask your producer to approve or decline them first.'; end if;
  base := left(btrim(regexp_replace(translate(lower(lbl), 'áàâäãåéèêëíìîïóòôöõúùûüñç', 'aaaaaaeeeeiiiiooooouuuunc'), '[^a-z0-9]+', '-', 'g'), '-'), 26);
  if char_length(base) < 3 then base := 'reporter'; end if;
  nm := base;
  while exists (select 1 from public.field_reporters where stream_name = nm) or exists (select 1 from public.relay_readers where name = nm) or nm = 'any' loop
    n := n + 1; nm := base || '-' || n;
  end loop;
  insert into public.field_reporters (stream_name, label, contact, key_hash, claim_hash)
  values (nm, lbl, nullif(left(btrim(coalesce(p_contact, '')), 120), ''), p_key_hash, p_claim_hash) returning id into rid;
  insert into public.audit_log (actor_id, actor_email, session_id, action, detail) values (null, null, null, 'reporter.request', jsonb_build_object('id', rid, 'stream', nm, 'label', lbl));
  return jsonb_build_object('id', rid, 'stream_name', nm, 'label', lbl, 'status', 'pending');
end $$;

-- The phone polls its request with its token. Once approved it gets the relay address and SRT passphrase for Larix.
create function public.gs_reporter_status(p_id uuid, p_claim text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.field_reporters; c public.relay_config;
begin
  select * into f from public.field_reporters where id = p_id;
  if not found or f.claim_hash is null or f.claim_hash <> encode(extensions.digest(coalesce(p_claim, ''), 'sha256'), 'hex') then
    return jsonb_build_object('status', 'unknown');
  end if;
  if f.status <> 'approved' then return jsonb_build_object('status', f.status, 'stream_name', f.stream_name, 'label', f.label); end if;
  select * into c from public.relay_config where id;
  return jsonb_build_object('status', 'approved', 'stream_name', f.stream_name, 'label', f.label,
    'srt_host', c.srt_host, 'srt_port', c.srt_port, 'srt_passphrase', c.srt_passphrase, 'srt_latency_ms', c.srt_latency_ms);
end $$;

-- ---------------------------------------------------------------- producers / admins
create function public.gs_reporters_admin() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.relay_config;
begin
  if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers and administrators can manage field reporters.' using errcode = '42501'; end if;
  select * into c from public.relay_config where id;
  return jsonb_build_object(
    'join_code', c.join_code, 'join_open', coalesce(c.join_open, false),
    'larix_ready', c.srt_host is not null and c.srt_passphrase is not null,
    'srt_host', c.srt_host, 'srt_port', c.srt_port, 'srt_latency_ms', c.srt_latency_ms, 'has_passphrase', c.srt_passphrase is not null,
    'reporters', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'stream_name', stream_name, 'label', label, 'contact', contact, 'status', status,
        'legacy', legacy, 'created_at', created_at, 'decided_at', decided_at, 'last_publish', last_publish) order by (status = 'pending') desc, label)
      from public.field_reporters), '[]'::jsonb));
end $$;

create function public.gs_reporter_decide(p_id uuid, p_status text, p_label text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.field_reporters;
begin
  if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers and administrators can manage field reporters.' using errcode = '42501'; end if;
  if p_status not in ('approved', 'revoked', 'deleted') then raise exception 'Unknown decision.'; end if;
  select * into f from public.field_reporters where id = p_id for update;
  if not found then raise exception 'That reporter no longer exists.'; end if;
  if p_status = 'deleted' then
    delete from public.field_reporters where id = p_id;
  else
    update public.field_reporters set status = p_status, decided_at = now(), decided_by = auth.uid(),
      label = coalesce(nullif(left(btrim(coalesce(p_label, '')), 60), ''), label) where id = p_id;
  end if;
  perform public.gs_audit('reporter.' || p_status, null, jsonb_build_object('id', p_id, 'stream', f.stream_name));
end $$;

create function public.gs_reporter_join_link(p_rotate boolean default false, p_open boolean default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.relay_config;
begin
  if not public.gs_has_role('admin', 'producer') then raise exception 'Only producers and administrators can manage field reporters.' using errcode = '42501'; end if;
  update public.relay_config set
    join_code = case when p_rotate or join_code is null then replace(replace(rtrim(encode(extensions.gen_random_bytes(18), 'base64'), '='), '+', '-'), '/', '_') else join_code end,
    join_open = coalesce(p_open, join_open)
  where id returning * into c;
  if not found then raise exception 'Set up the relay first (Relay settings).'; end if;
  perform public.gs_audit('reporter.join_link', null, jsonb_build_object('rotated', p_rotate, 'open', c.join_open));
  return jsonb_build_object('join_code', c.join_code, 'join_open', c.join_open);
end $$;

-- Admins: what phones need for Larix (the relay's SRT address and passphrase). Empty passphrase keeps the current one.
create function public.gs_set_relay_srt(p_host text, p_port int, p_passphrase text, p_latency_ms int default 2000) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.gs_has_role('admin') then raise exception 'Only administrators can configure the field reporter relay.' using errcode = '42501'; end if;
  update public.relay_config set srt_host = lower(btrim(p_host)), srt_port = coalesce(p_port, 8890),
    srt_passphrase = coalesce(nullif(p_passphrase, ''), srt_passphrase), srt_latency_ms = coalesce(p_latency_ms, 2000), updated_at = now(), updated_by = auth.uid()
  where id;
  if not found then raise exception 'Set up the relay first (Relay settings).'; end if;
  perform public.gs_audit('relay.srt', null, jsonb_build_object('host', lower(btrim(p_host)), 'port', coalesce(p_port, 8890)));
end $$;

-- Preview tiles: every approved reporter (the old hand-typed list is no longer used).
create or replace function public.gs_relay_preview() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.relay_config;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  select * into c from public.relay_config where id;
  if not found then return null; end if;
  return jsonb_build_object('whep_base', c.whep_base, 'user', c.preview_user, 'pass', c.preview_pass, 'updated_at', c.updated_at,
    'reporters', coalesce((select jsonb_agg(jsonb_build_object('name', stream_name, 'label', label) order by label) from public.field_reporters where status = 'approved'), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- the relay (service role only, via the relay-auth function)
-- MediaMTX authMethod: http. Publish: an approved reporter, to their own stream only. Read / playback: an OBS reader or the preview login.
create function public.gs_relay_auth(p_user text, p_password text, p_action text, p_path text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare h text := public.gs_mtx_hash(coalesce(p_password, '')); ok boolean := false;
begin
  if coalesce(p_user, '') = '' or coalesce(p_password, '') = '' then return false; end if;
  if p_action = 'publish' then
    update public.field_reporters set last_publish = now()
      where stream_name = p_user and status = 'approved' and key_hash = h and p_path = p_user returning true into ok;
    return coalesce(ok, false);
  elsif p_action in ('read', 'playback') then
    return exists (select 1 from public.relay_readers where name = p_user and pass_hash = h)
        or exists (select 1 from public.relay_config where id and preview_user = p_user and public.gs_mtx_hash(preview_pass) = h);
  end if;
  return false;
end $$;

revoke all on function public.gs_mtx_hash(text), public.gs_reporter_request(text, text, text, text, text), public.gs_reporter_status(uuid, text),
  public.gs_reporters_admin(), public.gs_reporter_decide(uuid, text, text), public.gs_reporter_join_link(boolean, boolean),
  public.gs_set_relay_srt(text, int, text, int), public.gs_relay_auth(text, text, text, text) from public, anon, authenticated;
grant execute on function public.gs_reporter_request(text, text, text, text, text), public.gs_reporter_status(uuid, text) to anon, authenticated;
grant execute on function public.gs_reporters_admin(), public.gs_reporter_decide(uuid, text, text), public.gs_reporter_join_link(boolean, boolean),
  public.gs_set_relay_srt(text, int, text, int) to authenticated;
grant execute on function public.gs_relay_auth(text, text, text, text) to service_role;
notify pgrst, 'reload schema';
