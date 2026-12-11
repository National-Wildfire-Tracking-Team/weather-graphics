-- Crew talkback (intercom) and scanner audio for a broadcast session. Off air only: nothing here reaches an OBS output.
-- Audio goes browser to browser over WebRTC (talkback.js). The server only does three things:
--   1. talk_peers: who is connected to a session's talkback right now (heartbeat every 10 s via bc_talk_join).
--   2. talk_signals: the WebRTC handshake (offer / answer / ICE candidates / bye) between two connected browsers,
--      written only through bc_talk_signal and readable only by the user it is addressed to. Rows are deleted after
--      5 minutes. No audio is ever stored.
--   3. talk_scanners: the team's list of scanner audio streams (an https stream address and a name), so everyone hears
--      the same feeds. Members read it; producers and administrators edit it. A scanner radio plugged into a computer
--      joins as a peer of kind 'scanner' instead (always on, no push-to-talk).
-- Who may connect: anyone who can see the session (gs_session_visible), until the session ends.

create table public.talk_peers (
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  client_id text not null check (client_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null default 'crew' check (kind in ('crew', 'scanner')),
  label text check (char_length(label) <= 60),
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (session_id, client_id)
);
alter table public.talk_peers enable row level security;
create policy talk_peers_read on public.talk_peers for select to authenticated using (public.gs_session_visible(session_id));
revoke all on public.talk_peers from anon, authenticated;
grant select on public.talk_peers to authenticated;

create table public.talk_signals (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.broadcast_sessions (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  from_client text not null,
  to_user uuid not null references auth.users (id) on delete cascade,
  to_client text not null,
  kind text not null check (kind in ('offer', 'answer', 'ice', 'bye')),
  payload jsonb not null default '{}'::jsonb check (pg_column_size(payload) < 16384),
  created_at timestamptz not null default now()
);
create index talk_signals_to on public.talk_signals (to_client, id);
alter table public.talk_signals enable row level security;
create policy talk_signals_read on public.talk_signals for select to authenticated using (to_user = auth.uid());
revoke all on public.talk_signals from anon, authenticated;
grant select on public.talk_signals to authenticated;

create table public.talk_scanners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  url text not null check (char_length(url) <= 500 and url ~ '^https://[^\s"<>]{4,}$'),
  note text check (char_length(note) <= 200),
  created_by uuid not null default auth.uid() references auth.users (id),
  updated_at timestamptz not null default now()
);
alter table public.talk_scanners enable row level security;
create policy talk_scanners_read on public.talk_scanners for select to authenticated using (public.gs_is_member());
create policy talk_scanners_insert on public.talk_scanners for insert to authenticated
  with check (public.gs_has_role('admin', 'producer') and created_by = auth.uid());
create policy talk_scanners_update on public.talk_scanners for update to authenticated
  using (public.gs_has_role('admin', 'producer')) with check (public.gs_has_role('admin', 'producer'));
create policy talk_scanners_delete on public.talk_scanners for delete to authenticated using (public.gs_has_role('admin', 'producer'));
revoke all on public.talk_scanners from anon, authenticated;
grant select, insert, update, delete on public.talk_scanners to authenticated;

-- Join (or keep alive) one browser's talkback for a session. Returns everyone else connected in the last 30 s, with
-- display names, and the server clock.
create function public.bc_talk_join(p_session uuid, p_client text, p_kind text default 'crew', p_label text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; peers jsonb;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'talk', 120, 60);
  select * into s from public.broadcast_sessions where id = p_session;
  if not found or not public.gs_session_visible(p_session) then raise exception 'Broadcast session not found.' using errcode = 'P0002'; end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has ended; talkback is closed.' using errcode = '42501'; end if;
  if p_kind not in ('crew', 'scanner') then raise exception 'Unknown talkback kind.'; end if;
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
      'name', coalesce(m.display_name, m.email, 'Member'), 'joined_at', p.joined_at, 'last_seen', p.last_seen) order by p.joined_at), '[]'::jsonb)
    into peers
  from public.talk_peers p left join public.org_members m on m.user_id = p.user_id
  where p.session_id = p_session and p.client_id <> p_client and p.last_seen > now() - interval '30 seconds';
  return jsonb_build_object('server_now', now(), 'peers', peers, 'status', s.status, 'title', s.title);
end $$;

create function public.bc_talk_leave(p_session uuid, p_client text) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from public.talk_peers where session_id = p_session and client_id = p_client and user_id = auth.uid();
$$;

-- One handshake message from the caller's browser to another browser connected to the same session's talkback.
create function public.bc_talk_signal(p_session uuid, p_client text, p_to_client text, p_kind text, p_payload jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare target uuid; nid bigint;
begin
  if not public.gs_is_member() then raise exception 'Not signed in as an NWTT member.' using errcode = '42501'; end if;
  perform public.gs_rate_limit(auth.uid()::text, 'talksig', 900, 60);
  if p_kind not in ('offer', 'answer', 'ice', 'bye') then raise exception 'Unknown signal.'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) >= 16384 then raise exception 'Signal too large.'; end if;
  if not exists (select 1 from public.talk_peers where session_id = p_session and client_id = p_client and user_id = auth.uid()
                 and last_seen > now() - interval '60 seconds') then
    raise exception 'Join the talkback first.' using errcode = '42501';
  end if;
  select user_id into target from public.talk_peers where session_id = p_session and client_id = p_to_client and last_seen > now() - interval '60 seconds';
  if target is null then raise exception 'That person has left the talkback.' using errcode = 'P0002'; end if;
  insert into public.talk_signals (session_id, from_user, from_client, to_user, to_client, kind, payload)
  values (p_session, auth.uid(), p_client, target, p_to_client, p_kind, p_payload) returning id into nid;
  return nid;
end $$;

-- Ending a session closes its talkback: everyone is removed and pending handshakes are deleted.
create function public.bc_talk_close() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.talk_peers where session_id = new.id;
  delete from public.talk_signals where session_id = new.id;
  return null;
end $$;
create trigger broadcast_sessions_talk_close after update of status on public.broadcast_sessions
  for each row when (new.status in ('ended', 'archived') and old.status is distinct from new.status) execute function public.bc_talk_close();
revoke all on function public.bc_talk_close() from public, anon, authenticated;

revoke all on function public.bc_talk_join(uuid, text, text, text), public.bc_talk_leave(uuid, text),
  public.bc_talk_signal(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.bc_talk_join(uuid, text, text, text), public.bc_talk_leave(uuid, text),
  public.bc_talk_signal(uuid, text, text, text, jsonb) to authenticated;

alter publication supabase_realtime add table public.talk_signals, public.talk_peers;

notify pgrst, 'reload schema';
