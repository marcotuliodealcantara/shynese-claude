# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

A Chinese character flashcard app with spaced repetition, built with React, TypeScript, Vite, and Supabase. Users can study Chinese characters, track progress, and manage their character collection.

## Technology Stack

- **Frontend**: React 19 with TypeScript
- **Build Tool**: Vite
- **Styling**: Tailwind CSS + shadcn/ui components
- **Backend**: Supabase (PostgreSQL database)
- **State Management**: Zustand
- **Data Fetching**: TanStack Query
- **Routing**: React Router v6
- **Package Manager**: npm (`package-lock.json`)
- **Node**: 22 (`.nvmrc`; run `nvm use` — the build fails on Node < 20)
- **Hosting**: Firebase Hosting (project `yici-55751`) as an installable PWA (`vite-plugin-pwa`)
- **Edge Functions**: Supabase (`supabase/functions/`, Deno) for server-side calls with secret keys (`translate`, `tts`)

## Development Commands

```bash
# Use the project's Node version
nvm use

# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Lint code
npm run lint

# Build and deploy to Firebase Hosting (https://yici-55751.web.app)
npm run deploy
```

## Architecture

### Core Data Model

The app centers around a `Character` interface with spaced repetition tracking:
- **Storage**: `src/lib/storage.ts` - Supabase integration layer
- **Business Logic**: `src/lib/flashcard-logic.ts` - Study session management
- **Database**: Supabase with `characters` table using RLS (Row Level Security)

Characters have: `chinese`, `pinyin`, `english`, `category`, `score`, `attempts`, `correctCount`, `lastReviewed`

### Study Algorithm

Located in `flashcardLogic.selectStudyCards` (`src/lib/flashcard-logic.ts`). `storage.getStudySession()` returns every character of the category (no ordering/limit); the selection then draws the session size the user chose (5 / 10 / 20 / all, via `SessionSizeDialog`) with a weighted random sample without repeats, and shuffles the deck:
1. Score weight `1 / (1 + score - lowestScoreInCategory)²` - weaker items are favored but don't take every slot
2. Cooldown: items reviewed (`lastReviewed`) in the last 6 hours keep only 15% of their weight, so consecutive rounds bring different items
No migration involved - it uses the existing `score` and `last_reviewed` columns.

When a user answers correctly, `score` increments by 1. Incorrect answers decrement by 1 (minimum 0).

### Routing Structure

- `/` - Main study interface (Index page)
- `/manage` - Character management (CRUD operations)
- `/chat` - Chat with the AI tutor (full-height layout, no floating "+")
- `/*` - 404 page

### Database Integration

Supabase client is initialized in `src/lib/supabase.ts`. All data operations go through the `storage` object in `src/lib/storage.ts`, which provides:
- Character CRUD operations
- Study session generation
- Answer recording with automatic score updates
- Sample data initialization

**Note**: Supabase credentials are currently hardcoded in `src/lib/supabase.ts`. These are public anon keys safe for client-side use.

### Component Structure

- **Pages**: `src/pages/` - Route-level components (Index, ManageCharacters, NotFound)
- **Feature Components**: `src/components/` - FlashCard, CategoryFilter, CharacterForm
- **UI Components**: `src/components/ui/` - shadcn/ui library (pre-installed, do not regenerate)

### Path Aliases

- `@/` points to `src/` directory (configured in `vite.config.ts`)

## Key Implementation Details

### Flashcard Study Flow

1. User selects category on Index page
2. `storage.getStudySession()` fetches characters sorted by learning priority
3. `flashcardLogic.createSession()` creates a session object tracking progress
4. For each answer the session advances immediately and `storage.recordAnswer()` saves it in the background (pending saves are awaited before the home stats refresh)
5. Session completes when all cards are answered, showing the results screen (trophy beside the title; Incorrect / Correct / Accuracy in one row) and the missed-word practice below "Study Again" / "Back to Menu"

### Missed-Word Practice (Session Complete screen)

- The session keeps `missedCharacters` (`flashcard-logic.ts`); when it completes, `Index` picks **one** of them at random (only words written in Han characters). No misses = nothing shown. Component: `src/components/MissedWordPractice.tsx`
- Prompt: "You missed the word 你好 (nǐ hǎo, hello), write a short sentence to practice this word:" (word in `text-xl`, pinyin + English from the character); placeholder "Use Chinese only here, max 30 characters."
- The user writes a short sentence with the word: `chineseSentenceError` (`src/lib/chinese.ts`) accepts Han characters + full-width Chinese punctuation (，。！？、；：“”「」《》（）… etc.), rejects letters/pinyin/digits/spaces, requires the missed word and more than just it, max 30 Han characters (punctuation not counted; input capped at 40 chars)
- **Save** inserts into `public.practice_sentences` (migration `20261209000000_create_practice_sentences.sql`: `character_id` → `characters(id) on delete set null`, `word` text kept, `sentence`, RLS select/insert/delete per user; `delete_own_account()` re-created to delete it too). Without the table the save shows an error toast
- **Or get more context only** navigates to `/chat` with router state `{ sendWord }` (`ChatLocationState`); `Chat.tsx` drops the state at once (no resend on reload/back) and sends the word once, after the history loads
- Future didactic uses chosen by the owner (not built yet): 1. send a saved sentence to the tutor for correction (fits chat phase 2); 2. listen to the sentence with TTS (same speaker button); 3. cloze flashcards: the user's own sentence with the word blanked out

### Flashcard Swipe

`FlashCard` (`src/components/FlashCard.tsx`, remounted per card via `key`) is a Tinder-style card stack built on Pointer Events + Web Animations (no gesture library):
- The card follows the finger 1:1 through direct style writes (no React re-render per frame), tilts (opposite way when grabbed on the bottom half) and fades in a Correct/Incorrect stamp; the next card waits underneath and grows into place
- Release decides: past 30% of the card width, or a flick ≥ 0.5 px/ms; flicking back toward the center cancels. A decision flies the card off at the finger's speed (min 1.6 px/ms) and calls `onAnswer` when it lands; otherwise it springs back (CSS `linear()` spring)
- `touch-action: pan-y` keeps vertical page scrolling; the buttons play the same fly-off; the session page uses `overflow-clip` so a flying card never widens the page

### Study Sessions & Home Stats

- Table `public.study_sessions` (migration in `supabase/migrations/`, RLS per user): one row per session, created on the first answer by `createSessionTracker` (`src/lib/session-tracker.ts`) and updated after each answer (`cards_answered`, `correct_count`, `completed`). If the table is missing, studying still works and the session simply isn't counted
- Home stats (`src/components/HomeStats.tsx`, math in `src/lib/stats.ts`, local calendar days): current/best day streak and sessions in the last 7 days (computed in the database by the RPC `study_session_stats(p_tz)` — one row whatever the history size, local days in the browser's time zone; migration `20261208000000_study_session_stats.sql`. Never download every `study_sessions` row: the API caps responses at 1000 rows. While the function is missing, `storage.getStudySessionStats` falls back to the browser-side math in `stats.ts`), words reviewed in the last 7 days with `attempts >= 2`, and a minimal cumulative vocabulary-growth area chart (by `created_at`; title only, no axis or total, details on hover; lazy-loaded so Recharts stays out of the main bundle) — hidden entirely when no word was added in the last 30 days
- New migrations go in `supabase/migrations/<timestamp>_<name>.sql` and are run in the Supabase SQL Editor
- Account deletion (Account › Danger Zone) calls the `public.delete_own_account()` RPC: a SECURITY DEFINER function that deletes the caller's practice sentences, characters, study sessions, chat (conversations, messages, learner profile, tutor usage) and `auth.users` row in one transaction; the client then clears only its local session

### Home Category Mosaic

The home page shows categories as a 2-column Pinterest-style mosaic (`src/components/CategoryMosaic.tsx`):
- Tile size by ranking of character count (`src/lib/category-mosaic.ts`): top third tall (3:4), middle square (1:1), bottom short (4:3); tiles in alphabetical order, each placed in the shorter column
- Background images: `src/assets/categories/<slug>.jpg`, slug = lowercase, `&` removed, spaces → `-` (e.g. `numbers-dates.jpg`), loaded automatically via `import.meta.glob` (`src/lib/category-images.ts`); categories without an image get a gradient fallback
- After adding/replacing an image run `npm run optimize-images` (center-crops to ≤4:3, 1024×768, JPEG q72)
- Use arbitrary aspect classes (`aspect-[1/1]`): the `@tailwindcss/aspect-ratio` plugin disables named ones like `aspect-square`

### Manage Characters Page

- Each character is a `CharacterCard` (`src/components/CharacterCard.tsx`): a 3-stage swipeable carousel (1. word: chinese, pinyin + translation, category · 2. study stats · 3. Edit/Delete) built with native CSS scroll-snap (no JS carousel library, so hundreds of cards stay light) and 3 tappable stage dots
- The list renders 60 cards at a time and loads the next batch when the end of the list scrolls into view (IntersectionObserver, with a "Show more" button fallback); search/filter reset it to the first batch
- No back arrow or "+" next to the title: adding is done with the floating + button (`FloatingAddCharacterButton`)

### Add Character: Auto-fill (Translate)

- `CharacterForm` adds a word in two steps: type the Chinese and tap **Continue** → pinyin (offline, `pinyin-pro`, lazy-loaded chunk) and English (Google Cloud Translation) are filled in for review, then category + Add. Editing shows every field; changing the Chinese brings Continue back. Auto-fill never overwrites a pinyin/English the user typed (unless empty)
- The Chinese must be **Chinese characters only**, Simplified or Traditional (`src/lib/chinese.ts`, `\p{Script=Han}`; checked on Continue and on save; when editing, only if the Chinese changed so older entries stay editable): English/Portuguese, pinyin, digits, spaces and punctuation are rejected. The Add/Update button shows a spinner while saving
- Translation goes through the Supabase Edge Function `supabase/functions/translate` (client: `src/lib/translate.ts`, `supabase.functions.invoke`). The function only serves signed-in users, caps input at 100 chars, and keeps the Google API key in the secret `GOOGLE_TRANSLATE_API_KEY` (key restricted to the Cloud Translation API, in GCP project `yici-55751`)
- Cost guard: the Google project's quota "characters per day" is capped at 15,000 (stays inside the 500K/month free tier; over it the function returns `daily_limit`) plus a US$1 budget alert (alerts only notify)
- Deploy the function with the Supabase CLI (project `wdqnetlyvkdbktvocvpy`): `supabase functions deploy translate --no-verify-jwt` (the function checks the session itself); secrets are set in the dashboard (Edge Functions › Secrets)

### Pronunciation (Text-to-Speech)

- A speaker button (`SpeakButton`) plays the Chinese word on the flashcard back (next to the pinyin) and on the Manage card's first stage. Client: `src/lib/tts.ts` (`speakChinese`, one shared `<audio>` element; a new word stops the previous one)
- Voice: Google Cloud Text-to-Speech **Chirp 3 HD** `cmn-CN-Chirp3-HD-Aoede`. Audio is generated on demand (no backfill) by the Supabase Edge Function `supabase/functions/tts` (signed-in users only, max 30 chars, must contain Han characters; secret `GOOGLE_TTS_API_KEY`, a key restricted to the Text-to-Speech API in GCP project `yici-55751`)
- Cache: public Storage bucket `tts-audio` (migration `20261205000000_create_tts_audio_bucket.sql`; no write policies, only the function's service role writes), shared by all users, key `<voice>/<hex of the UTF-8 bytes of the word>.mp3` — built identically in the function and in `src/lib/tts.ts`. The app fetches the public URL first and calls the function only on a miss; the service worker caches the files (`CacheFirst`, `tts-audio`) so heard words play offline. Changing the voice means changing `VOICE` in both places (old files simply stop being used)
- The function returns the MP3 as `application/octet-stream`, because `supabase.functions.invoke` only returns a Blob for that type
- Cost guard: Google only has per-minute quotas for Text-to-Speech, so the function enforces a **daily character budget** shared by all users: before each cache miss it calls the RPC `tts_consume_chars` (table `public.tts_usage`, one row per day in Brasília time; migration `20261206000000_tts_daily_limit.sql`; service role only). Default 30,000 chars/day (× 31 stays inside the 1M/month free tier), overridable with the secret `TTS_DAILY_CHAR_LIMIT`. Over the budget it returns `daily_limit`; Google's per-minute quota returns `rate_limited`. If the budget can't be checked it fails closed (nothing is sent to Google)
- Deploy: `supabase functions deploy tts --no-verify-jwt`

### Chat Tutor (phase 2: conversation)

- Header: chat button on the left (`/chat`, signed-in only), logo centered, menu on the right. `/chat` uses `RootLayout fullHeight` (`h-[100dvh]` column, page scrolls inside itself, no FAB); `index.html` sets `interactive-widget=resizes-content` so the Android keyboard shrinks the page instead of covering the message box
- UI: `src/pages/Chat.tsx` + `src/components/chat/` (`MessageList` sticks to the bottom, loads older pages when the top scrolls into view and keeps the reading position; `MessageBubble`; `ChatComposer`: Enter sends on keyboards (never while an IME is composing), Enter = new line on touch, max 500 chars; `TypingIndicator`). Sends are optimistic: a failed message stays with "Try again"
- Behavior (`supabase/functions/tutor/index.ts`): a message that is exactly one word of the vocabulary (Chinese, or one of its English meanings) still gets a phase-1 `example` sentence (zh + pinyin + en, word highlighted). Anything else is a **conversation** turn: the tutor replies in Chinese at the student's level (a list of sentences, each zh + pinyin + en, plus an optional English `note`), and when the student's Chinese has a real mistake the reply is a `correction` (original → corrected → one-line explanation, then the answer). Payload: `{kind: 'chat' | 'correction', correction?, sentences, note, practiced, newWords}`; `content` is the plain-text version (also what the model sees as history). Old `info` messages (phase-1 fixed replies) still render as plain text
- Context per call stays bounded: the last 20 messages of the conversation (read with the service role) as Gemini user/model turns, plus a vocabulary sample of ≤150 words = weak words to practice (weighted draw like `flashcard-logic.ts`: low score, not reviewed for long; recently reviewed keep 15%) + the strongest of the rest. The tutor uses 1–2 practice words per reply (`practiced`, highlighted) and lists words outside the vocabulary in `newWords` (checked server-side against the full vocabulary). Level by vocabulary size: <50 beginner, <200 elementary, <500 intermediate, else advanced
- Streaming (SSE): the app sends `{text, stream: true}` with a plain `fetch` to `/functions/v1/tutor` (`supabase.functions.invoke` can't read streams; session token + anon key in the headers) and gets `text/event-stream`: `delta` (next chunk of the model's JSON, from Gemini `streamGenerateContent?alt=sse`), `reset` (unusable reply, retried once: drop what was shown), `done` (the two saved rows — still saved only when the reply is complete) or `error` (same codes as the JSON errors). Errors found before the model is called (auth, input, daily cap) stay regular JSON errors. `src/lib/partial-reply.ts` reads correction / sentences / note from the truncated JSON (the schema's `propertyOrdering` puts them first) and `StreamingBubble` shows them as they arrive (no speaker/highlight until `done`); `MessageList` follows the stream unless the user scrolled up. Without `stream` the function still answers plain JSON (older cached PWA versions). Example replies (one vocabulary word) aren't streamed: typing dots, then `done`
- Memory (migration `20261210000000_tutor_memory.sql`): `chat_conversations.summary` (rolling summary) + `summary_until` (last message id it covers), and `learner_profiles` (user_id pk, `profile` jsonb: `interests`, `goals`, `recurring_mistakes`, `strengths`, `observed_level`; RLS select/delete own, writes only by the function). Both go into the conversation prompt. When ≥ 20 messages piled up after `summary_until`, the function rewrites summary + profile with one extra Gemini call **after** the reply is sent (`EdgeRuntime.waitUntil`; counts in the daily cap; failures ignored, retried on the next message; at most the last 60 new messages per refresh). Clearing the conversation deletes its summary; the profile stays (chat menu › "Reset what the tutor knows about me" deletes it). Works without the migration (no memory, just as before)
- Prompt-injection hygiene: the system instruction holds only our rules; the student's messages, vocabulary, summary and profile go as user content, marked as data. Speaker buttons on sentences ≤ 30 chars (the `tts` limit)
- Data (migration `20261207000000_create_chat.sql`): `chat_conversations` (one per user for now, created on the first message) and `chat_messages` (`role` user/tutor, plain `content`, structured tutor reply in `payload` jsonb with a `kind`: `example` / `info`). Browsers can only **select/delete** their own rows (RLS); all writes go through the RPC `chat_append_exchange` (service role), which saves the user message and the reply together, only after the reply is ready. Client reads in `src/lib/chat.ts`, cursor pagination on `id` (50 per page)
- Edge Function `supabase/functions/tutor`: Gemini Developer API (free tier) via REST with structured JSON output; secrets `GEMINI_API_KEY` (from Google AI Studio), optional `GEMINI_MODEL` (default `gemini-flash-lite-latest`) and `TUTOR_DAILY_LIMIT` (default 100 requests per user per Brasília day — every message counts, a retry inside one request doesn't; table `tutor_usage`, RPC `tutor_consume_request`, fails closed). The student's text is never logged
- Privacy note: on the free tier Google may use prompts to improve its products — fine while it's a single-user prototype; phase 3 moves to a paid key, app-level encryption and retention rules
- Deploy: `supabase functions deploy tutor --no-verify-jwt`

### Category Filtering

Categories are derived dynamically from existing characters, not stored separately. Both Index and ManageCharacters pages compute categories using:
```typescript
const categories = [...new Set(characters.map(char => char.category))].sort();
```

### State Management

- Local React state for UI interactions
- TanStack Query wraps the app (QueryClientProvider in App.tsx) for potential server state caching
- Supabase handles persistence

## Important Notes

- The project is "Yici" (一词, "one word") — a Chinese vocabulary-building app (formerly "Shynese")
- All shadcn/ui components are pre-downloaded and should not be regenerated
- Use existing components from `@/components/ui` rather than installing new ones
- Database schema should match the interfaces in `src/lib/storage.ts`
- The app initializes sample data on first load if database is empty

## Skills

- .claude/skills/mobile-first/SKILL.md — Always follow for any UI work
