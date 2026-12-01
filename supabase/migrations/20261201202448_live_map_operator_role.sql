-- Live Map (Phase 4): a "Map Operator" organisation role. Kept in its own migration because Postgres does not allow a
-- new enum value to be used in the transaction that adds it; 20261201202621_live_map_deck.sql uses it.
--   Map Operator: prepares the live map (preview) of the sessions they are assigned to and can hold map control.
--   They cannot create sessions, run graphics (Take Live of a graphic), add members or end sessions.
alter type public.gs_role add value if not exists 'operator' after 'producer';
