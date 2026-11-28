-- Lets a signed-in user permanently delete their own account: their characters, their study
-- sessions and their row in auth.users — all in one transaction (all or nothing).
--
-- Browser clients (anon key) can't delete from auth.users, so this runs as SECURITY DEFINER
-- (with the privileges of its owner). It only ever touches the caller's own data: every
-- statement is filtered by auth.uid(), so nobody can delete another user's account.
--
-- Run once in the Supabase SQL Editor.

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  delete from public.characters where user_id = caller;
  delete from public.study_sessions where user_id = caller;  -- also covered by ON DELETE CASCADE
  delete from auth.users where id = caller;
end;
$$;

comment on function public.delete_own_account() is
  'Deletes the calling user''s characters, study sessions and auth.users row (Account › Danger Zone).';

-- Only signed-in users may call it (functions are executable by PUBLIC by default).
revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

-- Verification (optional):
-- select proname, prosecdef from pg_proc where proname = 'delete_own_account';  -- prosecdef = true
