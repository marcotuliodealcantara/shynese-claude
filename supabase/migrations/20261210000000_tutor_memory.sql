-- Tutor memory (chat phase 2, slice 2): a rolling summary per conversation and a learner profile.
--
-- - chat_conversations.summary: what the conversation has been about so far, rewritten by the
--   `tutor` Edge Function every ~20 new messages. summary_until = id of the last chat_messages row
--   the summary already covers. Clearing the conversation deletes it together with the messages.
-- - learner_profiles: one row per user (interests, goals, recurring mistakes, strengths, observed
--   level) in `profile` jsonb, updated together with the summary and kept when the conversation is
--   cleared. Browsers can read and delete their own row ("Reset what the tutor knows about me");
--   only the Edge Function (service role) writes.
-- - delete_own_account() also removes the profile.
--
-- Run once in the Supabase SQL Editor.

-- 1. Rolling summary -------------------------------------------------------------------------

alter table public.chat_conversations
  add column if not exists summary text check (char_length(summary) <= 4000),
  add column if not exists summary_until bigint;

comment on column public.chat_conversations.summary is
  'Rolling summary of the conversation, rewritten by the tutor Edge Function every ~20 messages.';
comment on column public.chat_conversations.summary_until is
  'Id of the last chat_messages row covered by summary.';

-- 2. Learner profiles ------------------------------------------------------------------------

create table if not exists public.learner_profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  profile     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

comment on table public.learner_profiles is
  'What the AI tutor has learned about the student (interests, goals, mistakes, strengths, level). Written only by the tutor Edge Function.';

alter table public.learner_profiles enable row level security;

create policy "Users can view own learner profile"
  on public.learner_profiles for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can delete own learner profile"
  on public.learner_profiles for delete
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.learner_profiles from anon;
revoke insert, update, truncate on table public.learner_profiles from authenticated;

-- 3. Account deletion also removes the profile -----------------------------------------------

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

  delete from public.practice_sentences where user_id = caller;  -- before characters: no SET NULL updates
  delete from public.characters where user_id = caller;
  delete from public.study_sessions where user_id = caller;      -- also covered by ON DELETE CASCADE
  delete from public.chat_conversations where user_id = caller;  -- cascades to chat_messages
  delete from public.learner_profiles where user_id = caller;
  delete from public.tutor_usage where user_id = caller;
  delete from auth.users where id = caller;
end;
$$;

comment on function public.delete_own_account() is
  'Deletes the calling user''s practice sentences, characters, study sessions, chat, learner profile and auth.users row (Account › Danger Zone).';

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

-- Verification (optional):
-- select id, summary_until, left(summary, 200) from public.chat_conversations;
-- select profile, updated_at from public.learner_profiles;
