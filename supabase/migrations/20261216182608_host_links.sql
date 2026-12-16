-- Host links: "open a URL, type a passcode and your name, pick a camera, and you're on."
--
-- A producer or administrator makes a HOST link for one session (the same producer_links table, kind = 'host'):
-- /host#h=<code> plus a passcode. Whoever opens it types the passcode and a name; the page signs in anonymously,
-- makes its own stream key (only the MediaMTX hash, sha256:base64, is sent) and redeems the link. That:
--   * creates an approved field_reporters row of kind 'host' for that person (stream name host-<random>), tied to the
--     link, the session and the anonymous user: the browser publishes its camera to the SRT relay over WebRTC (WHIP)
--     with that key, and the relay (relay-auth → gs_relay_auth) accepts it only while the link is valid and the
--     session has not ended;
--   * lets that person join the session's talkback (and nothing else: a host has no gs_role, sees no session data);
--   * hands the stream to the session's OBS computers: bc_obs_reporters lists the session's hosts (kind 'host'),
--     and the OBS dock adds a hidden "Host · <name>" Media Source for each.
-- Hosts are not field reporters: they never appear in the Reporters… list and stop working when their link does.
-- Revoking the link (or removing the person) turns the key off at once and drops them from talkback.

-- ---------------------------------------------------------------- columns
alter table public.producer_links add column kind text not null default 'producer' check (kind in ('producer', 'host'));

alter table public.field_reporters
  add column kind text not null default 'reporter' check (kind in ('reporter', 'host')),
  add column session_id uuid references public.broadcast_sessions (id) on delete cascade,
  add column link_id uuid references public.producer_links (id) on delete cascade,
  add column user_id uuid references auth.users (id) on delete cascade,
  add constraint field_reporters_host_shape check (kind = 'reporter' or (session_id is not null and link_id is not null and user_id is not null));
create unique index field_reporters_host_user_idx on public.field_reporters (link_id, user_id) where kind = 'host';
create index field_reporters_host_session_idx on public.field_reporters (session_id) where kind = 'host';

-- ---------------------------------------------------------------- helpers
-- May this key stream right now? Reporters: approved. Hosts: approved, link valid, session not ended.
create function public.gs_reporter_live(f public.field_reporters) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select f.status = 'approved' and (f.kind = 'reporter' or exists (
    select 1 from public.producer_links l join public.broadcast_sessions s on s.id = l.session_id
    where l.id = f.link_id and l.revoked_at is null and l.expires_at > now() and s.status not in ('ended', 'archived')))
$$;

-- True only for a live host of exactly this session (never null).
create function public.gs_is_host_of(p_session uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(exists (select 1 from public.field_reporters f
    where f.kind = 'host' and f.user_id = (select auth.uid()) and f.session_id = p_session and public.gs_reporter_live(f)), false)
$$;

-- ---------------------------------------------------------------- relay: hosts stream only while their link is valid
create or replace function public.gs_relay_auth(p_user text, p_password text, p_action text, p_path text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare h text := public.gs_mtx_hash(coalesce(p_password, '')); ok boolean := false;
begin
  if coalesce(p_user, '') = '' or coalesce(p_password, '') = '' then return false; end if;
  if p_action = 'publish' then
    update public.field_reporters f set last_publish = now()
      where f.stream_name = p_user and f.key_hash = h and p_path = p_user and public.gs_reporter_live(f) returning true into ok;
    return coalesce(ok, false);
  elsif p_action in ('read', 'playback') then
    return exists (select 1 from public.relay_readers r left join public.output_tokens t on t.id = r.token_id
                   where r.name = p_user and r.pass_hash = h and (r.token_id is null or (t.id is not null and t.revoked_at is null)))
        or exists (select 1 from public.relay_config where id and preview_user = p_user and public.gs_mtx_hash(preview_pass) = h);
  end if;
  return false;
end $$;

-- OBS computers: field reporters plus THIS session's live hosts (kind tells the dock how to name the source).
do $$
declare def text;
begin
  def := pg_get_functiondef('public.bc_obs_reporters(text,boolean)'::regprocedure);
  def := replace(def,
    $a$reps := coalesce((select jsonb_agg(jsonb_build_object('name', stream_name, 'label', label) order by label) from public.field_reporters where status = 'approved'), '[]'::jsonb);$a$,
    $b$reps := coalesce((select jsonb_agg(jsonb_build_object('name', f.stream_name, 'label', f.label, 'kind', f.kind) order by f.kind desc, f.label) from public.field_reporters f
            where public.gs_reporter_live(f) and (f.kind = 'reporter' or f.session_id = t.session_id)), '[]'::jsonb);$b$);
  if def not like '%gs_reporter_live%' then raise exception 'bc_obs_reporters did not match'; end if;
  execute def;

  -- Members' relay preview list (Field reporters panel / Deck): reporters plus live hosts, with their kind.
  def := pg_get_functiondef('public.gs_relay_preview()'::regprocedure);
  def := replace(def,
    $a$'reporters', coalesce((select jsonb_agg(jsonb_build_object('name', stream_name, 'label', label) order by label) from public.field_reporters where status = 'approved'), '[]'::jsonb));$a$,
    $b$'reporters', coalesce((select jsonb_agg(jsonb_build_object('name', f.stream_name, 'label', f.label, 'kind', f.kind, 'session_id', f.session_id) order by f.kind desc, f.label)
       from public.field_reporters f where public.gs_reporter_live(f)), '[]'::jsonb));$b$);
  if def not like '%gs_reporter_live%' then raise exception 'gs_relay_preview did not match'; end if;
  execute def;

  -- The Reporters… dialog manages field reporters only; hosts are managed from their link.
  def := pg_get_functiondef('public.gs_reporters_admin()'::regprocedure);
  def := replace(def, $a$from public.field_reporters), '[]'::jsonb));$a$, $b$from public.field_reporters where kind = 'reporter'), '[]'::jsonb));$b$);
  if def not like '%kind = ''reporter''%' then raise exception 'gs_reporters_admin did not match'; end if;
  execute def;

  def := pg_get_functiondef('public.gs_reporter_decide(uuid,text,text)'::regprocedure);
  def := replace(def, $a$if not found then raise exception 'That reporter no longer exists.'; end if;$a$,
    $b$if not found then raise exception 'That reporter no longer exists.'; end if;
  if f.kind = 'host' then raise exception 'That is a host. Manage hosts from Producer link….'; end if;$b$);
  if def not like '%Manage hosts%' then raise exception 'gs_reporter_decide did not match'; end if;
  execute def;

  -- A host link cannot make a guest producer.
  def := pg_get_functiondef('public.gs_producer_link_redeem(text,text,text)'::regprocedure);
  def := replace(def, $a$if l.expires_at <= now() then raise exception 'This producer link has expired. Ask the producer for a new one.' using errcode = '42501'; end if;$a$,
    $b$if l.expires_at <= now() then raise exception 'This producer link has expired. Ask the producer for a new one.' using errcode = '42501'; end if;
  if l.kind <> 'producer' then raise exception 'This is a host link. Open it on the host page.' using errcode = '42501'; end if;$b$);
  if def not like '%This is a host link%' then raise exception 'gs_producer_link_redeem did not match'; end if;
  execute def;

  -- Talkback: hosts of the session may send signals.
  def := pg_get_functiondef('public.bc_talk_signal(uuid,text,text,text,jsonb)'::regprocedure);
  def := replace(def, $a$if not public.gs_is_member() then$a$, $b$if not (public.gs_is_member() or public.gs_is_host_of(p_session)) then$b$);
  if def not like '%gs_is_host_of%' then raise exception 'bc_talk_signal did not match'; end if;
  execute def;
end $$;

-- ---------------------------------------------------------------- talkback for hosts
create or replace function public.bc_talk_join(p_session uuid, p_client text, p_kind text default 'crew', p_label text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; peers jsonb; host boolean := public.gs_is_host_of(p_session);
begin
  if not (public.gs_is_member() or host) then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'talk', 120, 60);
  select * into s from public.broadcast_sessions where id = p_session;
  if not found or not (host or public.gs_session_visible(p_session)) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended; talkback is closed.' using errcode = '42501'; end if;
  if p_kind not in ('crew', 'scanner') then raise exception 'Unknown talkback kind.'; end if;
  if host and p_kind <> 'crew' then raise exception 'Hosts join talkback as crew.' using errcode = '42501'; end if;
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
      'name', coalesce(m.display_name, m.email, g.display_name || ' (guest)',
                       (select f.label || ' (host)' from public.field_reporters f where f.kind = 'host' and f.user_id = p.user_id and f.session_id = p_session limit 1), 'Member'),
      'joined_at', p.joined_at, 'last_seen', p.last_seen) order by p.joined_at), '[]'::jsonb)
    into peers
  from public.talk_peers p left join public.org_members m on m.user_id = p.user_id left join public.session_guests g on g.user_id = p.user_id
  where p.session_id = p_session and p.client_id <> p_client and p.last_seen > now() - interval '30 seconds';
  return jsonb_build_object('server_now', now(), 'peers', peers, 'status', s.status, 'title', s.title);
end $$;

drop policy if exists talk_peers_read on public.talk_peers;
create policy talk_peers_read on public.talk_peers for select to authenticated
  using (public.gs_session_visible(session_id) or public.gs_is_host_of(session_id));

-- ---------------------------------------------------------------- managing links: kind, hosts in the list, revoking hosts
drop function public.gs_producer_link_create(uuid, text, int, text, int);
create function public.gs_producer_link_create(p_session uuid, p_label text default null, p_hours int default 12,
  p_passcode text default null, p_max_guests int default 3, p_kind text default 'producer') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; code text; pass text; l public.producer_links;
begin
  s := public.gs_link_manager(p_session);
  if s.status in ('ended', 'archived') then raise exception 'This session has ended.'; end if;
  if coalesce(p_kind, '') not in ('producer', 'host') then raise exception 'Unknown link kind.'; end if;
  if p_hours is null or p_hours not between 1 and 72 then raise exception 'A link lasts 1 to 72 hours.'; end if;
  if p_max_guests is null or p_max_guests not between 1 and 10 then raise exception 'Allow 1 to 10 people per link.'; end if;
  pass := nullif(btrim(coalesce(p_passcode, '')), '');
  if pass is null then pass := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0'); end if;
  if char_length(pass) not between 4 and 64 then raise exception 'The passcode must be 4 to 64 characters.'; end if;
  if (select count(*) from public.producer_links where session_id = p_session and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'This session already has 10 active links. Turn one off first.';
  end if;
  code := encode(extensions.gen_random_bytes(16), 'hex');
  insert into public.producer_links (session_id, code_hash, pass_hash, label, max_guests, created_by, expires_at, kind)
  values (p_session, encode(extensions.digest(code, 'sha256'), 'hex'), extensions.crypt(pass, extensions.gen_salt('bf', 8)),
          left(coalesce(nullif(btrim(coalesce(p_label, '')), ''), case p_kind when 'host' then 'Host link' else 'Producer link' end), 80),
          p_max_guests, auth.uid(), now() + make_interval(hours => p_hours), p_kind)
  returning * into l;
  perform public.gs_audit(p_kind || '_link.create', p_session, jsonb_build_object('link', l.id, 'label', l.label, 'expires_at', l.expires_at, 'max_guests', l.max_guests));
  return jsonb_build_object('id', l.id, 'kind', l.kind, 'code', code, 'passcode', pass, 'label', l.label, 'expires_at', l.expires_at, 'max_guests', l.max_guests);
end $$;

create or replace function public.gs_producer_links(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.gs_link_manager(p_session);
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'label', l.label, 'created_at', l.created_at, 'expires_at', l.expires_at,
      'revoked_at', l.revoked_at, 'max_guests', l.max_guests, 'failed_attempts', l.failed_attempts, 'last_used_at', l.last_used_at,
      'active', l.revoked_at is null and l.expires_at > now(),
      'by', (select coalesce(m.display_name, m.email) from public.org_members m where m.user_id = l.created_by),
      'guests', case when l.kind = 'host' then
          coalesce((select jsonb_agg(jsonb_build_object('user_id', f.user_id, 'name', f.label, 'joined_at', f.created_at, 'stream', f.stream_name,
              'last_seen', f.last_publish, 'last_publish', f.last_publish) order by f.created_at)
            from public.field_reporters f where f.link_id = l.id and f.kind = 'host' and f.status = 'approved'), '[]'::jsonb)
        else
          coalesce((select jsonb_agg(jsonb_build_object('user_id', g.user_id, 'name', g.display_name, 'joined_at', g.joined_at,
              'last_seen', (select max(p.last_seen) from public.session_presence p where p.session_id = l.session_id and p.user_id = g.user_id),
              'controller', g.user_id = s.controller_id) order by g.joined_at)
            from public.session_guests g where g.link_id = l.id), '[]'::jsonb) end) order by l.created_at desc)
    from public.producer_links l join public.broadcast_sessions s on s.id = l.session_id where l.session_id = p_session), '[]'::jsonb);
end $$;

create or replace function public.gs_producer_link_revoke(p_link uuid, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.producer_links; gone uuid[]; hosts uuid[];
begin
  select * into l from public.producer_links where id = p_link;
  if not found then raise exception 'Link not found.'; end if;
  perform public.gs_link_manager(l.session_id);
  if p_user is null then
    update public.producer_links set revoked_at = coalesce(revoked_at, now()), revoked_by = coalesce(revoked_by, auth.uid()) where id = p_link;
    with d as (delete from public.session_guests where link_id = p_link returning user_id) select array_agg(user_id) into gone from d;
  else
    with d as (delete from public.session_guests where link_id = p_link and user_id = p_user returning user_id) select array_agg(user_id) into gone from d;
  end if;
  -- Hosts: turn their stream keys off (kept as 'revoked' so the same person cannot simply redeem again).
  with u as (update public.field_reporters set status = 'revoked', decided_at = now(), decided_by = auth.uid()
             where link_id = p_link and kind = 'host' and status = 'approved' and (p_user is null or user_id = p_user) returning user_id)
    select array_agg(user_id) into hosts from u;
  gone := coalesce(gone, '{}') || coalesce(hosts, '{}');
  if exists (select 1 from public.broadcast_sessions where id = l.session_id and controller_id = any (gone)) then
    update public.broadcast_sessions set controller_id = null, version = version + 1, updated_at = now() where id = l.session_id;
    update public.broadcast_map_state set live_control = false where session_id = l.session_id;
  end if;
  delete from public.talk_peers where session_id = l.session_id and user_id = any (gone);
  perform public.gs_audit(l.kind || case when p_user is null then '_link.revoke' else '_link.remove_guest' end, l.session_id,
    jsonb_build_object('link', l.id, 'label', l.label, 'removed', to_jsonb(gone)));
  return jsonb_build_object('removed', cardinality(gone));
end $$;

-- ---------------------------------------------------------------- joining as a host (the person with the link)
-- p_key_hash: the browser's own stream key as MediaMTX stores it (sha256:base64). The key itself never leaves the browser.
create function public.gs_host_link_redeem(p_code text, p_passcode text, p_name text, p_key_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare h text; l public.producer_links; s public.broadcast_sessions; nm text; n int; f public.field_reporters; c public.relay_config; sn text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'link-join', 10, 60);
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' then raise exception 'This host link is not valid.' using errcode = '42501'; end if;
  h := encode(extensions.digest(p_code, 'sha256'), 'hex');
  perform public.gs_rate_limit(h, 'link-join', 20, 600);
  select * into l from public.producer_links where code_hash = h for update;
  if not found then raise exception 'This host link is not valid.' using errcode = '42501'; end if;
  if l.kind <> 'host' then raise exception 'This is a producer link. Open it on the Producer Deck.' using errcode = '42501'; end if;
  if l.revoked_at is not null then raise exception 'This host link was turned off. Ask the producer for a new one.' using errcode = '42501'; end if;
  if l.expires_at <= now() then raise exception 'This host link has expired. Ask the producer for a new one.' using errcode = '42501'; end if;
  select * into s from public.broadcast_sessions where id = l.session_id;
  if s.status in ('ended', 'archived') then raise exception 'This broadcast has ended.' using errcode = '42501'; end if;
  if p_passcode is null or l.pass_hash <> extensions.crypt(p_passcode, l.pass_hash) then
    update public.producer_links set failed_attempts = failed_attempts + 1,
      revoked_at = case when failed_attempts + 1 >= 25 then now() else revoked_at end where id = l.id;
    return jsonb_build_object('ok', false, 'error', 'Wrong passcode.');   -- returned, not raised, so the count is kept
  end if;
  nm := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 60);
  if nm = '' then raise exception 'Type your name so the crew knows who you are.'; end if;
  if p_key_hash is null or p_key_hash !~ '^sha256:[A-Za-z0-9+/]{43}=$' then raise exception 'Bad stream key.'; end if;
  select * into f from public.field_reporters where link_id = l.id and user_id = auth.uid() and kind = 'host' for update;
  if found and f.status = 'revoked' then raise exception 'The producer removed you from this link. Ask them for a new one.' using errcode = '42501'; end if;
  if not found then
    select count(*) into n from public.field_reporters where link_id = l.id and kind = 'host' and status = 'approved';
    if n >= l.max_guests then raise exception 'This link is already in use by % people (its limit). Ask the producer to remove someone or make another link.', n using errcode = '42501'; end if;
    loop
      sn := 'host-' || encode(extensions.gen_random_bytes(5), 'hex');
      exit when not exists (select 1 from public.field_reporters where stream_name = sn) and not exists (select 1 from public.relay_readers where name = sn);
    end loop;
    insert into public.field_reporters (stream_name, label, status, key_hash, kind, session_id, link_id, user_id, decided_at, decided_by)
    values (sn, nm, 'approved', p_key_hash, 'host', l.session_id, l.id, auth.uid(), now(), l.created_by) returning * into f;
  else
    update public.field_reporters set label = nm, key_hash = p_key_hash where id = f.id returning * into f;
  end if;
  update public.producer_links set last_used_at = now() where id = l.id;
  insert into public.audit_log (actor_id, actor_email, session_id, action, detail)
    values (auth.uid(), 'host: ' || nm, l.session_id, 'host_link.join', jsonb_build_object('link', l.id, 'label', l.label, 'name', nm, 'stream', f.stream_name));
  select * into c from public.relay_config where id;
  return jsonb_build_object('ok', true, 'session_id', l.session_id, 'title', s.title, 'name', nm, 'expires_at', l.expires_at,
    'stream', f.stream_name, 'whip_base', c.whep_base);
end $$;

-- The host page's heartbeat: is my link still good, has the relay seen my stream, has the show ended?
create function public.gs_host_status(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare f public.field_reporters; s public.broadcast_sessions; l public.producer_links;
begin
  select * into f from public.field_reporters where kind = 'host' and user_id = auth.uid() and session_id = p_session order by created_at desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_joined'); end if;
  select * into s from public.broadcast_sessions where id = p_session;
  select * into l from public.producer_links where id = f.link_id;
  return jsonb_build_object('ok', public.gs_reporter_live(f),
    'reason', case when f.status = 'revoked' then 'removed' when l.revoked_at is not null then 'revoked' when l.expires_at <= now() then 'expired'
                   when s.status in ('ended', 'archived') then 'ended' end,
    'status', s.status, 'title', s.title, 'name', f.label, 'stream', f.stream_name, 'last_publish', f.last_publish, 'expires_at', l.expires_at,
    'server_now', now());
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.gs_reporter_live(public.field_reporters), public.gs_is_host_of(uuid),
  public.gs_producer_link_create(uuid, text, int, text, int, text), public.gs_host_link_redeem(text, text, text, text),
  public.gs_host_status(uuid) from public, anon, authenticated;
grant execute on function public.gs_producer_link_create(uuid, text, int, text, int, text), public.gs_host_link_redeem(text, text, text, text),
  public.gs_host_status(uuid), public.gs_is_host_of(uuid) to authenticated;

notify pgrst, 'reload schema';
