-- Producer links (part 1 of 2): a session-scoped 'guest' role for people who join one session with a link and a
-- passcode instead of a team account. A new enum value cannot be used in the transaction that adds it, so the tables
-- and functions that use it are in the next migration (20261216182421_producer_links).
alter type public.gs_role add value if not exists 'guest';
