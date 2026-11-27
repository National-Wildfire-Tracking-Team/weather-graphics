-- Radio scanner desk (New Starts tab, site/js/radio.js): transcripts of public-safety radio calls from NWTT-owned receivers
-- (Raspberry Pi + RTL-SDR running rtl_airband or trunk-recorder, transcribed on the Pi by tools/radio-receiver/nwtt_radio.py).
-- Receivers authenticate with a per-receiver token (only its SHA-256 is stored; the plain token is shown once at creation).
-- Receivers can only append calls through gs_radio_ingest(); members read calls; administrators create and revoke receivers.
-- Audio stays on the receiver; only text and metadata are stored, and calls are deleted after 14 days.

create table public.radio_receivers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  area text not null default '' check (char_length(area) <= 120),
  center_lat double precision not null check (center_lat between -90 and 90),
  center_lon double precision not null check (center_lon between -180 and 180),
  radius_km real not null default 60 check (radius_km between 5 and 400),
  token_hash text not null unique,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  last_seen timestamptz,
  last_count bigint not null default 0
);
alter table public.radio_receivers enable row level security;
revoke all on public.radio_receivers from anon, authenticated;          -- no policies: token hashes are reachable only by functions

create table public.radio_calls (
  id bigint generated always as identity primary key,
  receiver_id uuid not null references public.radio_receivers(id) on delete cascade,
  received_at timestamptz not null,
  channel text not null default '' check (char_length(channel) <= 80),
  talkgroup text not null default '' check (char_length(talkgroup) <= 40),
  freq_hz bigint check (freq_hz is null or freq_hz between 1000000 and 3000000000),
  duration_s real check (duration_s is null or duration_s between 0 and 600),
  transcript text not null check (char_length(transcript) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index radio_calls_recent on public.radio_calls (received_at desc);
alter table public.radio_calls enable row level security;
revoke all on public.radio_calls from anon;
create policy radio_calls_read on public.radio_calls for select to authenticated using (public.gs_is_member());

-- Receiver list for the desk (no token hashes).
create function public.gs_radio_receivers() returns setof jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  return query select jsonb_build_object('id', r.id, 'name', r.name, 'area', r.area, 'center_lat', r.center_lat, 'center_lon', r.center_lon, 'radius_km', r.radius_km,
    'active', r.active, 'created_at', r.created_at, 'last_seen', r.last_seen, 'last_count', r.last_count) from public.radio_receivers r order by r.name;
end $$;

-- Administrators register a receiver; the plain token is returned once and never stored.
create function public.gs_radio_receiver_create(p_name text, p_area text, p_lat double precision, p_lon double precision, p_radius_km real) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare raw text := encode(extensions.gen_random_bytes(32), 'hex'); r public.radio_receivers;
begin
  if not public.gs_has_role('admin') then raise exception 'Only administrators can register radio receivers.' using errcode = '42501'; end if;
  insert into public.radio_receivers (name, area, center_lat, center_lon, radius_km, token_hash, created_by)
  values (trim(p_name), left(trim(coalesce(p_area, '')), 120), p_lat, p_lon, coalesce(p_radius_km, 60), encode(extensions.digest(raw, 'sha256'), 'hex'), auth.uid()) returning * into r;
  perform public.gs_audit('radio.receiver.create', null, jsonb_build_object('receiver', r.id, 'name', r.name, 'area', r.area));
  return jsonb_build_object('id', r.id, 'token', 'nwttrx_' || raw);
end $$;

create function public.gs_radio_receiver_set_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.gs_has_role('admin') then raise exception 'Only administrators can change radio receivers.' using errcode = '42501'; end if;
  update public.radio_receivers set active = p_active where id = p_id;
  if not found then raise exception 'Receiver not found.'; end if;
  perform public.gs_audit(case when p_active then 'radio.receiver.enable' else 'radio.receiver.revoke' end, null, jsonb_build_object('receiver', p_id));
end $$;

-- Receivers append calls (anon key + receiver token). Max 50 calls per request, 1200 per receiver per 10 minutes.
create function public.gs_radio_ingest(p_token text, p_calls jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.radio_receivers; n int;
begin
  if p_token is null or p_token !~ '^nwttrx_[0-9a-f]{64}$' then raise exception 'Invalid receiver token.' using errcode = '28000'; end if;
  select * into r from public.radio_receivers where token_hash = encode(extensions.digest(substr(p_token, 8), 'sha256'), 'hex') and active;
  if not found then raise exception 'Invalid or revoked receiver token.' using errcode = '28000'; end if;
  if jsonb_typeof(p_calls) <> 'array' or jsonb_array_length(p_calls) > 50 then raise exception 'Send an array of at most 50 calls.'; end if;
  perform public.gs_rate_limit(r.id::text, 'radio_ingest', 24, 600);   -- 24 requests x 50 calls per 10 minutes
  insert into public.radio_calls (receiver_id, received_at, channel, talkgroup, freq_hz, duration_s, transcript)
  select r.id, least(coalesce((c ->> 'received_at')::timestamptz, now()), now()), left(coalesce(c ->> 'channel', ''), 80), left(coalesce(c ->> 'talkgroup', ''), 40),
         nullif(c ->> 'freq_hz', '')::bigint, nullif(c ->> 'duration_s', '')::real, left(trim(c ->> 'transcript'), 4000)
  from jsonb_array_elements(p_calls) c
  where jsonb_typeof(c) = 'object' and char_length(trim(coalesce(c ->> 'transcript', ''))) > 0
    and coalesce((c ->> 'received_at')::timestamptz, now()) > now() - interval '2 days';
  get diagnostics n = row_count;
  update public.radio_receivers set last_seen = now(), last_count = last_count + n where id = r.id;
  if random() < 0.02 then delete from public.radio_calls where received_at < now() - interval '14 days'; end if;
  return n;
end $$;

revoke all on function public.gs_radio_receivers(), public.gs_radio_receiver_create(text, text, double precision, double precision, real),
  public.gs_radio_receiver_set_active(uuid, boolean), public.gs_radio_ingest(text, jsonb) from public, anon, authenticated;
grant execute on function public.gs_radio_receivers(), public.gs_radio_receiver_create(text, text, double precision, double precision, real),
  public.gs_radio_receiver_set_active(uuid, boolean) to authenticated;
grant execute on function public.gs_radio_ingest(text, jsonb) to anon, authenticated;
alter publication supabase_realtime add table public.radio_calls;
notify pgrst, 'reload schema';
