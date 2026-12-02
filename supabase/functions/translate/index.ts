// Edge Function `translate`: translates a short text with Google Cloud Translation (v2 Basic).
//
// - Only signed-in Yici users can call it (their Supabase session token is checked here).
// - The Google API key lives only in the function's secrets (GOOGLE_TRANSLATE_API_KEY);
//   it never reaches the browser.
// - Cost guard: inputs are capped at MAX_CHARS, and the Google project caps the characters
//   per day (quota), so usage stays inside the free tier.
//
// Request:  POST { "text": "你好", "source": "zh-CN", "target": "en" }   (source optional)
// Response: 200 { "translation": "hello", "detectedSourceLanguage": "zh-CN" }
// Errors:   400 invalid input · 401 not signed in · 429 daily limit reached · 502 Google error

import { createClient } from 'npm:@supabase/supabase-js@2.95.3';

const MAX_CHARS = 100;
const LANGUAGES = new Set(['zh-CN', 'en']);
const GOOGLE_URL = 'https://translation.googleapis.com/language/translate/v2';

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

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin);

  // 1. Signed-in users only (the anon/publishable key alone is not enough).
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'unauthorized' }, 401, origin);
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!);
  const { data: auth, error: authError } = await supabase.auth.getUser(token);
  if (authError || !auth.user) return json({ error: 'unauthorized' }, 401, origin);

  // 2. Validate the input.
  let payload: { text?: unknown; source?: unknown; target?: unknown };
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400, origin);
  }
  const text = typeof payload.text === 'string' ? payload.text.trim() : '';
  const source = payload.source === undefined ? undefined : payload.source;
  const target = payload.target;
  if (!text) return json({ error: 'empty_text' }, 400, origin);
  if ([...text].length > MAX_CHARS) return json({ error: 'text_too_long', maxChars: MAX_CHARS }, 400, origin);
  if (typeof target !== 'string' || !LANGUAGES.has(target)) return json({ error: 'invalid_target' }, 400, origin);
  if (source !== undefined && (typeof source !== 'string' || !LANGUAGES.has(source))) {
    return json({ error: 'invalid_source' }, 400, origin);
  }

  // 3. Translate with Google (key sent in a header, not in the URL).
  const apiKey = Deno.env.get('GOOGLE_TRANSLATE_API_KEY');
  if (!apiKey) {
    console.error('GOOGLE_TRANSLATE_API_KEY secret is not set');
    return json({ error: 'not_configured' }, 500, origin);
  }

  const google = await fetch(GOOGLE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
    body: JSON.stringify({ q: text, target, format: 'text', ...(source ? { source } : {}) }),
  });

  if (!google.ok) {
    const details = await google.text();
    console.error('Google Translate error', google.status, details);
    // 403/429 with a quota reason = our daily cap (or the per-minute limit) was reached.
    if ((google.status === 403 || google.status === 429) && /limit|quota/i.test(details)) {
      return json({ error: 'daily_limit' }, 429, origin);
    }
    return json({ error: 'translate_failed' }, 502, origin);
  }

  const result = await google.json();
  const translation = result?.data?.translations?.[0];
  if (!translation?.translatedText) return json({ error: 'translate_failed' }, 502, origin);

  return json(
    {
      translation: translation.translatedText as string,
      detectedSourceLanguage: (translation.detectedSourceLanguage as string | undefined) ?? source ?? null,
    },
    200,
    origin
  );
});
