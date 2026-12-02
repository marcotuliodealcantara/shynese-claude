import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

export type TranslateErrorCode = 'daily_limit' | 'unauthorized' | 'text_too_long' | 'failed';

export class TranslateError extends Error {
  constructor(public code: TranslateErrorCode) {
    super(code);
  }
}

// Translates Chinese → English through the `translate` Edge Function (Google Cloud Translation;
// the API key stays on the server — see supabase/functions/translate).
export async function translateChineseToEnglish(text: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ translation: string }>('translate', {
    body: { text, source: 'zh-CN', target: 'en' },
  });

  if (error) {
    let code: TranslateErrorCode = 'failed';
    if (error instanceof FunctionsHttpError) {
      const body = await error.context.json().catch(() => null);
      if (body?.error === 'daily_limit' || body?.error === 'unauthorized' || body?.error === 'text_too_long') {
        code = body.error;
      }
    }
    throw new TranslateError(code);
  }
  if (!data?.translation) throw new TranslateError('failed');
  return data.translation;
}

export function translateErrorMessage(error: unknown): string {
  const code = error instanceof TranslateError ? error.code : 'failed';
  switch (code) {
    case 'daily_limit':
      return "Today's automatic translation limit was reached. Please type the translation.";
    case 'unauthorized':
      return 'Your session expired. Sign in again to use automatic translation.';
    case 'text_too_long':
      return 'Too long to translate automatically. Please type the translation.';
    default:
      return "Couldn't translate automatically. Please type the translation.";
  }
}

// Pinyin with tone marks, generated offline. The library is loaded on demand so it stays out of
// the main bundle.
export async function toPinyin(text: string): Promise<string> {
  const { pinyin } = await import('pinyin-pro');
  return pinyin(text);
}
