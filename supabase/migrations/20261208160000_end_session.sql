-- End a broadcast session when the show is over (Live Map → Sessions → End, Live Map Studio → End session, graphics
-- console → End session).
-- Who: administrators, or a producer of the session (creator, assigned producer, controller, or producer member). Unlike
-- bc_set_status, the caller does not need to hold control, so the session can still be ended after the controller has
-- left or released control. Map operators cannot end sessions (producers run the session).
-- From: draft, ready, live or interrupted. Ended / archived sessions are refused.
-- Effect (same as bc_set_status → ended): status ended, live graphic cleared, an 'end' live event, every OBS output
-- token (graphics and map outputs, scene-builder links) revoked so those Browser Sources go blank, and the session is
-- read-only afterwards. Pending OBS remote commands are expired and their secrets cleared.
create function public.bc_end_session(p_session uuid, p_expected_version int) returns public.broadcast_sessions
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.broadcast_sessions;
begin
  s := public.bc_lock(p_session, p_expected_version, false);
  if not (public.gs_has_role('admin') or (public.gs_has_role('producer') and (
      auth.uid() in (s.created_by, s.producer_id, s.controller_id)
      or exists (select 1 from public.session_members m where m.session_id = s.id and m.user_id = auth.uid() and m.session_role = 'producer')))) then
    raise exception 'Only administrators and the session''s producers can end it.' using errcode = '42501';
  end if;
  if s.status in ('ended', 'archived') then raise exception 'This session has already ended.'; end if;
  update public.broadcast_sessions set status = 'ended', ended_at = now(), live_revision_id = null, preview_revision_id = null,
    live_seq = live_seq + 1, version = version + 1, updated_at = now(), live_changed_at = now(), live_changed_by = auth.uid()
  where id = p_session returning * into s;
  insert into public.live_events (session_id, seq, action, revision_id, actor_id) values (p_session, s.live_seq, 'end', null, auth.uid());
  update public.output_tokens set revoked_at = now(), revoked_by = auth.uid() where session_id = p_session and revoked_at is null;
  update public.obs_commands set status = 'expired', done_at = now(), secret = null where session_id = p_session and status in ('pending', 'sent');
  perform public.bc_notify(s);
  perform public.gs_audit('session.ended', p_session, '{}'::jsonb);
  return s;
end $$;

revoke all on function public.bc_end_session(uuid, int) from public, anon, authenticated;
grant execute on function public.bc_end_session(uuid, int) to authenticated;
