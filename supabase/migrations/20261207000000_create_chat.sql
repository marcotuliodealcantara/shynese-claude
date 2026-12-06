-- Chat with the AI tutor (/chat page, Edge Function `tutor`).
--
-- - chat_conversations: one conversation per user for now (created by the function on the first
--   message). Kept as its own table so later phases can hold several conversations, each with
--   its own summary/memory, without a data migration.
-- - chat_messages: every message, the user's and the tutor's. `user_id` is repeated on each row
--   so RLS and the "my latest messages" read need no join. `payload` holds the tutor's structured
--   reply (e.g. {kind:'example', word, zh, pinyin, en}); `content` is always a plain-text version.
--   Pagination is by cursor on the identity `id` (newest first), never by offset.
-- - Writes happen only in the Edge Function (service role) through chat_append_exchange(), so a
--   browser can't forge tutor messages. Users can read and delete their own rows.
-- - tutor_usage + tutor_consume_request(): per-user daily cap on Gemini calls (same idea as
--   tts_usage). Service role only.
-- - delete_own_account() also removes the chat data (ON DELETE CASCADE covers it too).
--
-- Run once in the Supabase SQL Editor.

-- 1. Conversations ---------------------------------------------------------------------------

create table if not exists public.chat_conversations (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  created_at       timestamptz not null default now(),
  last_message_at  timestamptz not null default now()
);

comment on table public.chat_conversations is
  'Chat conversations with the AI tutor (one per user for now). Written only by the tutor Edge Function.';

create index if not exists chat_conversations_user_last_idx
  on public.chat_conversations (user_id, last_message_at desc);

-- 2. Messages --------------------------------------------------------------------------------

create table if not exists public.chat_messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.chat_conversations (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  role             text not null check (role in ('user', 'tutor')),
  content          text not null check (char_length(content) between 1 and 4000),
  payload          jsonb,
  created_at       timestamptz not null default now()
);

comment on table public.chat_messages is
  'Messages of the AI tutor chat. Written only by the tutor Edge Function; users read/delete their own.';

-- "My latest messages" (cursor pagination) + the auth.users cascade.
create index if not exists chat_messages_user_id_idx
  on public.chat_messages (user_id, id desc);
-- Per-conversation reads (later phases) + the chat_conversations cascade.
create index if not exists chat_messages_conversation_id_idx
  on public.chat_messages (conversation_id, id desc);

-- 3. Row Level Security: read and delete your own rows; no insert/update from browsers ---------

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;

create policy "Users can view own conversations"
  on public.chat_conversations for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can delete own conversations"
  on public.chat_conversations for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can view own messages"
  on public.chat_messages for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can delete own messages"
  on public.chat_messages for delete
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.chat_conversations, public.chat_messages from anon;
revoke insert, update, truncate on table public.chat_conversations, public.chat_messages from authenticated;

-- 4. Append a user message + the tutor's reply in one transaction ----------------------------
-- Finds (or creates) the user's conversation, inserts both messages and bumps last_message_at.
-- The advisory lock keeps two simultaneous first messages from creating two conversations.

create or replace function public.chat_append_exchange(
  p_user uuid,
  p_user_text text,
  p_tutor_text text,
  p_tutor_payload jsonb
)
returns setof public.chat_messages
language plpgsql
set search_path = ''
as $$
declare
  conv uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat:' || p_user::text, 0));

  select c.id into conv
  from public.chat_conversations c
  where c.user_id = p_user
  order by c.last_message_at desc
  limit 1;

  if conv is null then
    insert into public.chat_conversations (user_id) values (p_user) returning id into conv;
  else
    update public.chat_conversations set last_message_at = now() where id = conv;
  end if;

  return query
    insert into public.chat_messages (conversation_id, user_id, role, content, payload)
    values (conv, p_user, 'user', p_user_text, null),
           (conv, p_user, 'tutor', p_tutor_text, p_tutor_payload)
    returning *;
end;
$$;

revoke all on function public.chat_append_exchange(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.chat_append_exchange(uuid, text, text, jsonb) to service_role;

comment on function public.chat_append_exchange(uuid, text, text, jsonb) is
  'Saves a user message and the tutor reply in the user''s conversation (tutor Edge Function only).';

-- 5. Daily cap on Gemini calls, per user (Brasília day) --------------------------------------

create table if not exists public.tutor_usage (
  day       date not null,
  user_id   uuid not null references auth.users (id) on delete cascade,
  requests  integer not null default 0 check (requests >= 0),
  primary key (day, user_id)
);

create index if not exists tutor_usage_user_id_idx on public.tutor_usage (user_id);

alter table public.tutor_usage enable row level security;  -- no policies: service role only

comment on table public.tutor_usage is
  'Gemini calls per user per day (Brasília time), for the tutor Edge Function daily cap.';

create or replace function public.tutor_consume_request(p_user uuid, p_daily_limit integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  total integer;
begin
  if p_daily_limit <= 0 then
    return false;
  end if;

  insert into public.tutor_usage as u (day, user_id, requests)
  values (today, p_user, 1)
  on conflict (day, user_id) do update
    set requests = u.requests + 1
    where u.requests + 1 <= p_daily_limit
  returning u.requests into total;

  return total is not null; -- null: the update was skipped because the cap would be passed
end;
$$;

revoke all on function public.tutor_consume_request(uuid, integer) from public, anon, authenticated;
grant execute on function public.tutor_consume_request(uuid, integer) to service_role;

comment on function public.tutor_consume_request(uuid, integer) is
  'Counts one Gemini call in the user''s daily tutor budget; false when the daily cap would be passed.';

-- 6. Account deletion also removes the chat --------------------------------------------------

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
  delete from public.study_sessions where user_id = caller;      -- also covered by ON DELETE CASCADE
  delete from public.chat_conversations where user_id = caller;  -- cascades to chat_messages
  delete from public.tutor_usage where user_id = caller;
  delete from auth.users where id = caller;
end;
$$;

comment on function public.delete_own_account() is
  'Deletes the calling user''s characters, study sessions, chat and auth.users row (Account › Danger Zone).';

revoke all on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;

-- Verification (optional):
-- select policyname, tablename, cmd from pg_policies where tablename like 'chat_%';
-- select count(*) from public.chat_messages;
