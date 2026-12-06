// Edge Function `tutor`: the AI Mandarin tutor behind the /chat page (Gemini Developer API).
//
// Phase 1 does one thing: the student sends a word from their vocabulary (in Chinese, or its
// English meaning) and the tutor writes an example sentence with it, pitched at the student's
// level (by vocabulary size) and built mostly from words they already know.
//
// - Only signed-in Yici users can call it (their Supabase session token is checked here).
// - The Gemini API key lives only in the function's secrets (GEMINI_API_KEY); the model can be
//   changed with the secret GEMINI_MODEL. The prompt never leaves the server.
// - Messages are saved here (service role, RPC chat_append_exchange) only after the reply is
//   ready: a failed request leaves nothing behind and the app offers "Try again".
// - Cost guard: inputs are capped at MAX_CHARS; words that aren't in the vocabulary get a fixed
//   reply without calling Gemini; every Gemini call counts in a per-user daily cap (table
//   tutor_usage, RPC tutor_consume_request; default DAILY_LIMIT, secret TUTOR_DAILY_LIMIT).
// - The student's text is never logged.
//
// Request:  POST { "text": "朋友" }
// Response: 200 { "messages": [userRow, tutorRow] }   (rows of public.chat_messages)
// Errors:   400 invalid input · 401 not signed in · 429 daily_limit (our cap) or rate_limited
//           (Gemini's quota) · 500 not_configured · 502 tutor_failed

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.95.3';

const MAX_CHARS = 500;
const DAILY_LIMIT = Number(Deno.env.get('TUTOR_DAILY_LIMIT')) || 100;
const MODEL = Deno.env.get('GEMINI_MODEL') || 'gemini-flash-lite-latest';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const GEMINI_TIMEOUT_MS = 20_000;
const MAX_KNOWN_WORDS = 150;
const HAN = /\p{Script=Han}/u;

// Browsers allowed to call the function: production and local development (incl. phones on the LAN).
const ALLOWED_ORIGINS = new Set(['https://yici-55751.web.app', 'https://yici-55751.firebaseapp.com']);
const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}):\d+$/;

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && (ALLOWED_ORIGINS.has(origin) || DEV_ORIGIN.test(origin));
  return {
    ...(allowed ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' },
  });
}

// ---- Vocabulary & level ---------------------------------------------------------------------

interface Word {
  id: string;
  chinese: string;
  pinyin: string;
  english: string;
  score: number;
}

type Level = 'beginner' | 'elementary' | 'intermediate' | 'advanced';

function levelFor(wordCount: number): Level {
  if (wordCount < 50) return 'beginner';
  if (wordCount < 200) return 'elementary';
  if (wordCount < 500) return 'intermediate';
  return 'advanced';
}

const LEVEL_GUIDE: Record<Level, string> = {
  beginner:
    'Absolute beginner (around HSK 1). One very short sentence (4 to 8 characters), simplest subject-verb-object grammar.',
  elementary:
    'Elementary (around HSK 1-2). One short sentence (6 to 12 characters), simple everyday grammar.',
  intermediate:
    'Intermediate (around HSK 3). One sentence of 8 to 18 characters; common structures such as 了, 过, 在, 把, 比 are fine.',
  advanced:
    'Advanced (HSK 4 or above). One natural sentence of up to 25 characters; idiomatic, varied grammar is fine.',
};

// Chinese input: drop spaces and punctuation. English input: lowercase, no surrounding punctuation.
const normalizeChinese = (text: string) => text.normalize('NFC').replace(/[\s\p{P}\p{S}]/gu, '');
const normalizeEnglish = (text: string) =>
  text.normalize('NFC').toLowerCase().trim().replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');

// The word the student sent, if it is in their vocabulary: the Chinese itself, or one of the
// English meanings ("hello; hi" matches "hello" and "hi").
function findWord(text: string, words: Word[]): Word | null {
  const zh = normalizeChinese(text);
  if (zh) {
    const match = words.find((word) => normalizeChinese(word.chinese) === zh);
    if (match) return match;
  }
  const en = normalizeEnglish(text);
  if (!en) return null;
  return (
    words.find((word) =>
      word.english
        .split(/[;,/]/)
        .map(normalizeEnglish)
        .some((meaning) => meaning === en || meaning === `to ${en}`)
    ) ?? null
  );
}

// ---- Gemini ---------------------------------------------------------------------------------

interface Example {
  zh: string;
  pinyin: string;
  en: string;
}

class GeminiError extends Error {
  constructor(public code: 'not_configured' | 'rate_limited' | 'tutor_failed') {
    super(code);
  }
}

function examplePrompt(word: Word, level: Level, known: Word[]) {
  const system = [
    "You are the friendly Mandarin Chinese tutor of Yici, a vocabulary app. The student's base language is English.",
    'Task: write ONE example sentence in Simplified Chinese that uses the target word exactly as written, in a natural, everyday context that makes its meaning clear.',
    `Student level: ${LEVEL_GUIDE[level]}`,
    "Vocabulary: build the sentence mostly from the student's known words. You may add very common basic words needed for a natural sentence (pronouns, 是, 的, 了, 很, 不, 吗, 在, 有, 这, 那, 一, 个, numbers), but avoid other words the student does not know.",
    'Return the sentence (zh), its pinyin with tone marks with words separated by spaces (pinyin), and a natural English translation (en). No explanations.',
  ].join('\n');

  const user = [
    `Target word: ${word.chinese} (${word.pinyin}) = ${word.english}`,
    `Known words: ${known.map((w) => w.chinese).join('、') || '(none yet)'}`,
  ].join('\n');

  return { system, user };
}

async function callGemini(system: string, user: string, apiKey: string): Promise<Example | null> {
  let response: Response;
  try {
    response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.9,
          maxOutputTokens: 512,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              zh: { type: 'STRING' },
              pinyin: { type: 'STRING' },
              en: { type: 'STRING' },
            },
            required: ['zh', 'pinyin', 'en'],
          },
        },
      }),
    });
  } catch (error) {
    console.error('Gemini request failed', error instanceof Error ? error.name : error);
    throw new GeminiError('tutor_failed');
  }

  if (!response.ok) {
    const details = await response.text();
    console.error('Gemini error', response.status, details.slice(0, 500));
    if (response.status === 429) throw new GeminiError('rate_limited');
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw new GeminiError('not_configured'); // bad key, API not enabled, or unknown model
    }
    if (response.status === 400 && /api key/i.test(details)) throw new GeminiError('not_configured');
    throw new GeminiError('tutor_failed');
  }

  const result = await response.json();
  const text = result?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? '').join('');
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed?.zh !== 'string' || typeof parsed?.pinyin !== 'string' || typeof parsed?.en !== 'string') {
      return null;
    }
    return { zh: parsed.zh.trim(), pinyin: parsed.pinyin.trim(), en: parsed.en.trim() };
  } catch {
    return null;
  }
}

// One sentence that really contains the word; one retry when the model answers something else.
async function writeExample(word: Word, level: Level, known: Word[], apiKey: string): Promise<Example> {
  const { system, user } = examplePrompt(word, level, known);
  for (let attempt = 0; attempt < 2; attempt++) {
    const example = await callGemini(system, user, apiKey);
    if (example && example.zh.includes(word.chinese) && example.pinyin && example.en && example.zh.length <= 200) {
      return example;
    }
  }
  throw new GeminiError('tutor_failed');
}

// ---- Persistence ----------------------------------------------------------------------------

async function saveExchange(
  admin: SupabaseClient,
  userId: string,
  userText: string,
  tutorText: string,
  tutorPayload: Record<string, unknown>
) {
  const { data, error } = await admin.rpc('chat_append_exchange', {
    p_user: userId,
    p_user_text: userText,
    p_tutor_text: tutorText,
    p_tutor_payload: tutorPayload,
  });
  if (error) {
    console.error('Saving chat messages failed', error.message);
    return null;
  }
  return data as unknown[];
}

// ---- Handler --------------------------------------------------------------------------------

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin);

  // 1. Signed-in users only (the anon/publishable key alone is not enough).
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'unauthorized' }, 401, origin);
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const auth = createClient(supabaseUrl, anonKey);
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) return json({ error: 'unauthorized' }, 401, origin);
  const userId = authData.user.id;

  // 2. Validate the input.
  let payload: { text?: unknown };
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, origin);
  }
  const text = typeof payload.text === 'string' ? payload.text.trim().normalize('NFC') : '';
  if (!text) return json({ error: 'empty_text' }, 400, origin);
  if ([...text].length > MAX_CHARS) return json({ error: 'text_too_long', maxChars: MAX_CHARS }, 400, origin);

  // 3. The student's vocabulary, read as the student (RLS applies).
  const asUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: rows, error: vocabError } = await asUser
    .from('characters')
    .select('id, chinese, pinyin, english, score');
  if (vocabError) {
    console.error('Reading the vocabulary failed', vocabError.message);
    return json({ error: 'tutor_failed' }, 502, origin);
  }
  const words = (rows ?? []) as Word[];

  // The service role writes the messages and the daily budget (browsers can't).
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const word = findWord(text, words);

  // 4. Not a word of the vocabulary: fixed reply, no Gemini call.
  if (!word) {
    const chars = [...text];
    const quoted = chars.length > 20 ? `${chars.slice(0, 20).join('')}…` : text;
    const reply =
      words.length === 0
        ? "Your vocabulary is empty for now. Add some words first, then send me one and I'll use it in a sentence."
        : HAN.test(text)
          ? `"${quoted}" isn't in your vocabulary yet. Add it first, or send me one of your words (in Chinese or English) and I'll use it in a sentence.`
          : "Send me one word from your vocabulary, in Chinese or in English, and I'll write an example sentence with it.";
    const saved = await saveExchange(admin, userId, text, reply, { kind: 'info' });
    if (!saved) return json({ error: 'tutor_failed' }, 502, origin);
    return json({ messages: saved }, 200, origin);
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) {
    console.error('GEMINI_API_KEY secret is not set');
    return json({ error: 'not_configured' }, 500, origin);
  }

  // 5. Daily budget. Fails closed: if it can't be checked, Gemini isn't called.
  const { data: allowed, error: budgetError } = await admin.rpc('tutor_consume_request', {
    p_user: userId,
    p_daily_limit: DAILY_LIMIT,
  });
  if (budgetError) {
    console.error('Tutor daily budget check failed', budgetError.message);
    return json({ error: 'not_configured' }, 500, origin);
  }
  if (allowed !== true) return json({ error: 'daily_limit' }, 429, origin);

  // 6. Example sentence at the student's level, built from the words they know best.
  const level = levelFor(words.length);
  const known = words
    .filter((w) => w.id !== word.id)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_KNOWN_WORDS);

  let example: Example;
  try {
    example = await writeExample(word, level, known, apiKey);
  } catch (error) {
    const code = error instanceof GeminiError ? error.code : 'tutor_failed';
    const status = code === 'rate_limited' ? 429 : code === 'not_configured' ? 500 : 502;
    return json({ error: code }, status, origin);
  }

  // 7. Save both messages and return them.
  const saved = await saveExchange(admin, userId, text, `${example.zh}\n${example.pinyin}\n${example.en}`, {
    kind: 'example',
    word: { id: word.id, chinese: word.chinese, pinyin: word.pinyin, english: word.english },
    zh: example.zh,
    pinyin: example.pinyin,
    en: example.en,
    level,
    model: MODEL,
  });
  if (!saved) return json({ error: 'tutor_failed' }, 502, origin);
  return json({ messages: saved }, 200, origin);
});
