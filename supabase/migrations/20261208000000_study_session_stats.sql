-- Home stats computed in the database: current/longest day streak and sessions in the last 7 days.
--
-- The app used to download the start date of EVERY study session and do the math in the browser.
-- The API returns at most 1000 rows per request, so past 1000 sessions the best streak was silently
-- computed from the newest 1000 only, and the payload kept growing. This function returns a
-- single row whatever the history size.
--
-- Days are local calendar days in the user's time zone (p_tz, an IANA name such as
-- 'America/Sao_Paulo' sent by the app; unknown names fall back to UTC), matching the old
-- client-side rules:
-- - current streak: consecutive days with a session ending today, or yesterday if the user hasn't
--   studied yet today;
-- - longest streak: longest run of consecutive days ever;
-- - sessions in the last 7 days: today plus the 6 days before it.
--
-- SECURITY INVOKER (default) + auth.uid() filter: it only ever reads the caller's own rows (RLS
-- applies too). Uses the index study_sessions_user_started_idx.
--
-- Run once in the Supabase SQL Editor.

create or replace function public.study_session_stats(p_tz text default 'UTC')
returns table (current_streak integer, longest_streak integer, sessions_last_7_days integer)
language sql
stable
set search_path = ''
as $$
  with tz as (
    select coalesce(
      (select n.name from pg_catalog.pg_timezone_names n where n.name = p_tz limit 1),
      'UTC'
    ) as name
  ),
  today as (
    select (now() at time zone tz.name)::date as day from tz
  ),
  local_days as (
    select (s.started_at at time zone tz.name)::date as day
    from public.study_sessions s
    cross join tz
    where s.user_id = (select auth.uid())
  ),
  -- Gaps and islands: consecutive days share the same (day - row_number) value.
  islands as (
    select max(d.day) as last_day, count(*)::integer as len
    from (
      select day, day - (row_number() over (order by day))::integer as grp
      from (select distinct day from local_days) distinct_days
    ) d
    group by d.grp
  )
  select
    coalesce((select max(i.len) from islands i, today t where i.last_day >= t.day - 1), 0) as current_streak,
    coalesce((select max(i.len) from islands i), 0) as longest_streak,
    (select count(*)::integer from local_days l, today t where l.day >= t.day - 6) as sessions_last_7_days;
$$;

revoke all on function public.study_session_stats(text) from public, anon;
grant execute on function public.study_session_stats(text) to authenticated;

comment on function public.study_session_stats(text) is
  'Home stats for the caller: current/longest day streak and sessions in the last 7 days (local days in p_tz).';

-- Verification (optional, in the SQL Editor auth.uid() is null so it returns zeros):
-- select * from public.study_session_stats('America/Sao_Paulo');
