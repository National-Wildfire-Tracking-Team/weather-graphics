-- Database load reduction (2026-12-13, after a "high CPU usage" warning on nwtt-graphics).
--
-- 1. public.rate_limits becomes UNLOGGED. Every rate-limited RPC (heartbeats, output polls, OBS bridge sync, …)
--    upserts a row here, so the table was the project's biggest source of write-ahead log; Realtime's
--    postgres_changes poller has to decode all of that WAL on every poll even though the table is not published.
--    The counters are short-lived (one window each), so losing them in a crash only resets a window.
--    Unlogged tables are skipped by physical backups/replicas, which is fine for this data.
--
-- 2. RLS policies that called auth.uid() per row now call it once per statement: (select auth.uid())
--    (Supabase performance lint 0003_auth_rls_initplan). Same predicates, same roles, same commands; ALTER POLICY
--    keeps each policy's name, command and roles.

alter table public.rate_limits set unlogged;

-- assets
alter policy assets_delete on public.assets
  using (public.gs_has_role('admin') or created_by = (select auth.uid()));
alter policy assets_insert on public.assets
  with check (public.gs_has_role('admin', 'producer', 'editor') and created_by = (select auth.uid())
              and storage_path like ((select auth.uid())::text || '/%'));

-- deck_profiles
alter policy deck_delete on public.deck_profiles
  using (owner_id = (select auth.uid()) or (shared and public.gs_has_role('admin')));
alter policy deck_insert on public.deck_profiles
  with check (owner_id = (select auth.uid()) and public.gs_has_role('admin', 'producer', 'operator'));
alter policy deck_read on public.deck_profiles
  using (owner_id = (select auth.uid()) or (shared and public.gs_is_member()));
alter policy deck_update on public.deck_profiles
  using (owner_id = (select auth.uid()) and public.gs_has_role('admin', 'producer', 'operator'))
  with check (owner_id = (select auth.uid()));

-- map_presets
alter policy map_presets_delete on public.map_presets
  using (public.gs_has_role('admin') or (created_by = (select auth.uid()) and public.gs_has_role('producer', 'editor')));
alter policy map_presets_insert on public.map_presets
  with check (public.gs_has_role('admin', 'producer', 'editor') and created_by = (select auth.uid()));
alter policy map_presets_update on public.map_presets
  using (public.gs_has_role('admin') or (created_by = (select auth.uid()) and public.gs_has_role('producer', 'editor')))
  with check (public.gs_has_role('admin') or created_by = (select auth.uid()));

-- org_members
alter policy org_members_read on public.org_members
  using (public.gs_is_member() or user_id = (select auth.uid()));

-- projects
alter policy projects_delete on public.projects
  using (public.gs_has_role('admin') or (owner_id = (select auth.uid()) and public.gs_has_role('producer', 'editor')));
alter policy projects_insert on public.projects
  with check (public.gs_has_role('admin', 'producer', 'editor') and owner_id = (select auth.uid()));
alter policy projects_update on public.projects
  using (public.gs_has_role('admin') or (public.gs_has_role('producer', 'editor') and (owner_id = (select auth.uid()) or team_can_edit)))
  with check (public.gs_has_role('admin') or (public.gs_has_role('producer', 'editor') and (owner_id = (select auth.uid()) or team_can_edit)));

-- talk_scanners / talk_signals
alter policy talk_scanners_insert on public.talk_scanners
  with check (public.gs_has_role('admin', 'producer') and created_by = (select auth.uid()));
alter policy talk_signals_read on public.talk_signals
  using (to_user = (select auth.uid()));

-- templates
alter policy templates_delete on public.templates
  using (public.gs_has_role('admin') or (created_by = (select auth.uid()) and public.gs_has_role('producer', 'editor')));
alter policy templates_insert on public.templates
  with check (public.gs_has_role('admin', 'producer', 'editor') and created_by = (select auth.uid()));
alter policy templates_update on public.templates
  using (public.gs_has_role('admin') or (created_by = (select auth.uid()) and public.gs_has_role('producer', 'editor')))
  with check (public.gs_has_role('admin') or created_by = (select auth.uid()));
