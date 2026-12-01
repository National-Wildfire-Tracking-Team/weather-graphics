-- Live Map: fixed search_path for bc_presence_timeout (security advisor 0011).
alter function public.bc_presence_timeout() set search_path = public, pg_temp;
