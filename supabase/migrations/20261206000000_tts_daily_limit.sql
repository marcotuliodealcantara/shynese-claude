-- Daily character cap for the `tts` Edge Function (Google Cloud Text-to-Speech).
--
-- Google only offers per-minute quotas for Text-to-Speech, so the daily cap lives here:
-- the function reserves the characters of every word it is about to synthesize (cache misses
-- only) and stops calling Google once the day's total would pass the limit. The day follows
-- Brasília time (resets at midnight there). The total is shared by every user.
--
-- - tts_usage: one row per day with the characters sent to Google.
-- - tts_consume_chars(chars, limit): adds `chars` to today's total only if it stays within
--   `limit`, in one atomic statement (concurrent requests can't overshoot); returns true when
--   the characters were reserved.
-- - Only the Edge Function (service role) can use either: RLS without policies on the table,
--   and EXECUTE revoked from browser roles.
--
-- Run once in the Supabase SQL Editor.

create table if not exists public.tts_usage (
  day date primary key,
  chars integer not null default 0 check (chars >= 0)
);

alter table public.tts_usage enable row level security;

comment on table public.tts_usage is
  'Characters sent to Google Text-to-Speech per day (Brasília time), for the tts Edge Function daily cap.';

create or replace function public.tts_consume_chars(p_chars integer, p_daily_limit integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  total integer;
begin
  if p_chars <= 0 or p_chars > p_daily_limit then
    return false;
  end if;

  insert into public.tts_usage as u (day, chars)
  values (today, p_chars)
  on conflict (day) do update
    set chars = u.chars + excluded.chars
    where u.chars + excluded.chars <= p_daily_limit
  returning u.chars into total;

  return total is not null; -- null: the update was skipped because the cap would be passed
end;
$$;

revoke all on function public.tts_consume_chars(integer, integer) from public, anon, authenticated;
grant execute on function public.tts_consume_chars(integer, integer) to service_role;

comment on function public.tts_consume_chars(integer, integer) is
  'Reserves characters in today''s Text-to-Speech budget; false when the daily cap would be passed.';
