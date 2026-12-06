// Edge Function `tts`: speaks a Chinese word with Google Cloud Text-to-Speech, cached in Storage.
//
// - Only signed-in Yici users can call it (their Supabase session token is checked here).
// - The Google API key lives only in the function's secrets (GOOGLE_TTS_API_KEY, a key restricted
//   to the Text-to-Speech API); it never reaches the browser.
// - Cache: each MP3 is stored once in the public bucket `tts-audio` at
//   <VOICE>/<hex of the UTF-8 bytes of the text>.mp3, shared by every user. The app plays cached
//   words straight from the public URL and only calls this function on a cache miss.
//   src/lib/tts.ts builds the same key — keep both in sync.
// - Cost guard: inputs are capped at MAX_CHARS, and every cache miss reserves its characters in a
//   daily budget shared by all users (table `tts_usage`, RPC `tts_consume_chars`; Google only has
//   per-minute quotas for this API). DAILY_CHAR_LIMIT × 31 days stays inside the free tier
//   (1M chars/month); override it with the secret TTS_DAILY_CHAR_LIMIT.
//
// Request:  POST { "text": "你好" }
// Response: 200 application/octet-stream (the MP3 bytes)
// Errors:   400 invalid input · 401 not signed in · 429 daily_limit (our daily budget) or
//           rate_limited (Google's per-minute quota) · 502 Google error

import { createClient } from 'npm:@supabase/supabase-js@2.95.3';

const MAX_CHARS = 30;
const DAILY_CHAR_LIMIT = Number(Deno.env.get('TTS_DAILY_CHAR_LIMIT')) || 30_000;
const BUCKET = 'tts-audio';
const LANGUAGE = 'cmn-CN';
const VOICE = 'cmn-CN-Chirp3-HD-Aoede';
const GOOGLE_URL = 'https://texttospeech.googleapis.com/v1/text:synthesize';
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

// Sent as application/octet-stream (not audio/mpeg): supabase.functions.invoke only hands binary
// bodies back as a Blob for that type (anything unknown is read as text, corrupting the MP3).
function mp3(body: Blob | Uint8Array, origin: string | null) {
  return new Response(body, {
    status: 200,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' },
  });
}

// Storage keys must be ASCII, so the text is stored as the hex of its UTF-8 bytes.
function storageKey(text: string): string {
  const hex = Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${VOICE}/${hex}.mp3`;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin);

  // 1. Signed-in users only (the anon/publishable key alone is not enough).
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'unauthorized' }, 401, origin);
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const auth = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!);
  const { data: user, error: authError } = await auth.auth.getUser(token);
  if (authError || !user.user) return json({ error: 'unauthorized' }, 401, origin);

  // 2. Validate the input (same normalization as the app: trimmed, NFC).
  let payload: { text?: unknown };
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, origin);
  }
  const text = typeof payload.text === 'string' ? payload.text.trim().normalize('NFC') : '';
  if (!text) return json({ error: 'empty_text' }, 400, origin);
  if ([...text].length > MAX_CHARS) return json({ error: 'text_too_long', maxChars: MAX_CHARS }, 400, origin);
  if (!HAN.test(text)) return json({ error: 'not_chinese' }, 400, origin);

  // 3. Already cached (e.g. generated a moment ago by another request)? Serve it.
  // The service role bypasses RLS: it is the only one allowed to write to the bucket and to
  // touch the daily budget.
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const storage = admin.storage.from(BUCKET);
  const key = storageKey(text);
  const cached = await storage.download(key);
  if (cached.data) return mp3(cached.data, origin);

  const apiKey = Deno.env.get('GOOGLE_TTS_API_KEY');
  if (!apiKey) {
    console.error('GOOGLE_TTS_API_KEY secret is not set');
    return json({ error: 'not_configured' }, 500, origin);
  }

  // 4. Reserve the characters in today's budget before paying Google. Fails closed: if the
  // budget can't be checked (e.g. migration not run), nothing is sent to Google. Characters of a
  // request that then fails at Google stay counted (errs on the safe side).
  const { data: reserved, error: budgetError } = await admin.rpc('tts_consume_chars', {
    p_chars: [...text].length,
    p_daily_limit: DAILY_CHAR_LIMIT,
  });
  if (budgetError) {
    console.error('TTS daily budget check failed', budgetError.message);
    return json({ error: 'not_configured' }, 500, origin);
  }
  if (reserved !== true) return json({ error: 'daily_limit' }, 429, origin);

  // 5. Synthesize with Google (key sent in a header, not in the URL).
  const google = await fetch(GOOGLE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: LANGUAGE, name: VOICE },
      audioConfig: { audioEncoding: 'MP3' },
    }),
  });

  if (!google.ok) {
    const details = await google.text();
    console.error('Google Text-to-Speech error', google.status, details);
    // 403/429 with a quota reason = Google's per-minute quota was reached.
    if ((google.status === 403 || google.status === 429) && /limit|quota/i.test(details)) {
      return json({ error: 'rate_limited' }, 429, origin);
    }
    return json({ error: 'tts_failed' }, 502, origin);
  }

  const result = await google.json();
  if (typeof result?.audioContent !== 'string') return json({ error: 'tts_failed' }, 502, origin);
  const audio = base64ToBytes(result.audioContent);

  // 6. Cache it. A failed upload (e.g. two requests racing on the same word) doesn't stop playback.
  const upload = await storage.upload(key, audio, {
    contentType: 'audio/mpeg',
    cacheControl: '31536000', // the file for a given voice + text never changes
    upsert: false,
  });
  if (upload.error) console.warn('TTS cache upload failed', key, upload.error.message);

  return mp3(audio, origin);
});
