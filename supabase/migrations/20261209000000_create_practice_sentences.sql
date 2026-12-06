-- Practice sentences: one row per sentence the user writes, on the "Session Complete" screen,
-- with a word they missed in that session. Kept for future didactic uses (tutor correction,
-- listening to it with TTS, cloze flashcards).
-- - character_id is set to null when the word is deleted: the sentence stays in the history and
--   `word` keeps the word's text.
-- - delete_own_account() also removes these rows (ON DELETE CASCADE covers it too).
--
-- Run once in the Supabase SQL Editor.

-- 1. Table -----------------------------------------------------------------------------------

create table if not exists public.practice_sentences (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  character_id  uuid references public.characters (id) on delete set null,
  word          text not null check (char_length(word) between 1 and 100),
  sentence      text not null check (char_length(sentence) between 1 and 60),
  created_at    timestamptz not null default now()
);

comment on table public.practice_sentences is
  'Sentences the user wrote with a word missed in a flashcard session (Session Complete screen).';

-- "My sentences, newest first" + the auth.users cascade.
create index if not exists practice_sentences_user_created_idx
  on public.practice_sentences (user_id, created_at desc);
-- Fast ON DELETE SET NULL when a character is deleted (and future per-word reads).
create index if not exists practice_sentences_character_id_idx
  on public.practice_sentences (character_id)
  where character_id is not null;

-- 2. Row Level Security: each user only sees and changes their own sentences ----------------

alter table public.practice_sentences enable row level security;

create policy "Users can view own practice sentences"
  on public.practice_sentences for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert own practice sentences"
  on public.practice_sentences for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own practice sentences"
  on public.practice_sentences for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Signed-out (anon) clients never need this table.
revoke all on table public.practice_sentences from anon;

-- 3. Account deletion also removes the practice sentences -----------------------------------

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
  delete from public.tutor_usage where user_id = caller;
  delete from auth.users where id = caller;
end;
$$;

comment on function public.delete_own_account() is
  'Deletes the calling user''s practice sentences, characters, study sessions, chat and auth.users row (Account › Danger Zone).';

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

-- Verification (optional):
-- select count(*) from public.practice_sentences;   -- 0 right after the migration
-- select policyname, cmd from pg_policies where tablename = 'practice_sentences';
