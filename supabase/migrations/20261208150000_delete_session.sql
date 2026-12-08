-- Delete a broadcast session (Live Map → Sessions → Delete).
-- Who: administrators, or a producer who created the session or is its assigned producer.
-- When: never while anything from it can be on air. A session that is live / interrupted, or whose live map has been taken
-- live and that has not been ended, is refused ("end it first"), so OBS outputs never lose their map mid-broadcast.
-- What goes: the session and everything that belongs only to it (members, revisions, live events, output tokens and OBS
-- output URLs, live map state, presence, OBS bridge links and commands), through the existing ON DELETE CASCADE keys.
-- What stays: the audit log (no foreign key, so the session's history and this deletion remain), map presets, deck
-- profiles, OBS scene layouts and every Graphics Studio project (none of them belong to a session).
create function public.bc_delete_session(p_session uuid, p_expected_version int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions; map_live boolean;
begin
  s := public.bc_lock(p_session, p_expected_version, false);
  if not (public.gs_has_role('admin') or (public.gs_has_role('producer') and auth.uid() in (s.created_by, s.producer_id))) then
    raise exception 'Only administrators and the session''s producer can delete it.' using errcode = '42501';
  end if;
  select coalesce(m.version, 0) > 0 into map_live from public.broadcast_map_state m where m.session_id = p_session;
  if s.status in ('live', 'interrupted') or (coalesce(map_live, false) and s.status not in ('ended', 'archived')) then
    raise exception 'This session is on air (or its live map has been taken live). End the session first, then delete it.' using errcode = '55006';
  end if;
  perform public.gs_audit('session.delete', p_session, jsonb_build_object('title', s.title, 'status', s.status, 'type', s.broadcast_type, 'created_by', s.created_by));
  delete from public.broadcast_sessions where id = p_session;
end $$;

revoke all on function public.bc_delete_session(uuid, int) from public, anon, authenticated;
grant execute on function public.bc_delete_session(uuid, int) to authenticated;
