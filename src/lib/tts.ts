import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

// Text-to-Speech for Chinese words (Google Cloud Text-to-Speech, Chirp 3 HD voice).
//
// Audio is cached once per word in the public Storage bucket `tts-audio`, shared by every user:
// a cached word is fetched straight from its public URL (and kept by the service worker for
// offline use); only a cache miss calls the `tts` Edge Function, which generates and stores it.
// The key below must match supabase/functions/tts/index.ts.
const BUCKET = 'tts-audio';
const VOICE = 'cmn-CN-Chirp3-HD-Aoede';
const MAX_MEMORY_ENTRIES = 200; // decoded words kept in memory for instant replays

export type TtsErrorCode = 'daily_limit' | 'rate_limited' | 'unauthorized' | 'blocked' | 'failed';

export class TtsError extends Error {
  constructor(public code: TtsErrorCode) {
    super(code);
  }
}

const normalize = (text: string) => text.trim().normalize('NFC');

// Storage keys must be ASCII, so the text is stored as the hex of its UTF-8 bytes.
function storageKey(text: string): string {
  const hex = Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${VOICE}/${hex}.mp3`;
}

function cachedAudioUrl(text: string): string {
  return supabase.storage.from(BUCKET).getPublicUrl(storageKey(text)).data.publicUrl;
}

async function generateAudio(text: string): Promise<Blob> {
  const { data, error } = await supabase.functions.invoke<Blob>('tts', { body: { text } });
  if (error) {
    let code: TtsErrorCode = 'failed';
    if (error instanceof FunctionsHttpError) {
      const body = await error.context.json().catch(() => null);
      if (body?.error === 'daily_limit' || body?.error === 'rate_limited' || body?.error === 'unauthorized') {
        code = body.error;
      }
    }
    throw new TtsError(code);
  }
  if (!(data instanceof Blob) || data.size === 0) throw new TtsError('failed');
  return data;
}

async function loadAudio(text: string): Promise<string> {
  let audio: Blob | null = null;
  try {
    const cached = await fetch(cachedAudioUrl(text));
    if (cached.ok) audio = await cached.blob();
  } catch {
    // Offline or network hiccup: fall through to the function (which fails too when offline).
  }
  audio ??= await generateAudio(text);
  return URL.createObjectURL(new Blob([audio], { type: 'audio/mpeg' }));
}

const memory = new Map<string, string>(); // word → object URL
const loading = new Map<string, Promise<string>>();

function remember(text: string, url: string) {
  memory.set(text, url);
  if (memory.size > MAX_MEMORY_ENTRIES) {
    const [oldest, oldestUrl] = memory.entries().next().value!;
    memory.delete(oldest);
    URL.revokeObjectURL(oldestUrl);
  }
}

// One shared <audio> element: a new word stops the previous one, and on iOS an element that was
// played once inside a tap may play again later (after the network wait) without a new tap.
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let player: HTMLAudioElement | null = null;
let playToken = 0;
let finishCurrent: (() => void) | null = null;

/**
 * Speaks a Chinese word. Call it from a tap handler. `onStart` runs once the audio is loaded and
 * starts playing. Resolves when the word finishes playing
 * or is interrupted by another word; rejects with a TtsError if the audio can't be loaded/played.
 */
export async function speakChinese(rawText: string, options: { onStart?: () => void } = {}): Promise<void> {
  const text = normalize(rawText);
  if (!text) return;

  finishCurrent?.();
  const token = ++playToken;
  player ??= new Audio();
  const audio = player;
  audio.pause();

  let url = memory.get(text);
  if (!url) {
    // Unlock the element while still inside the tap (iOS), then load.
    audio.src = SILENT_WAV;
    audio.play().catch(() => {});

    let pending = loading.get(text);
    if (!pending) {
      pending = loadAudio(text).finally(() => loading.delete(text));
      loading.set(text, pending);
    }
    url = await pending;
    if (!memory.has(text)) remember(text, url);
    if (token !== playToken) return; // another word was tapped meanwhile
  }

  audio.src = url;
  options.onStart?.();
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      if (finishCurrent === finish) finishCurrent = null;
      if (audio.onended === finish) audio.onended = null;
      resolve();
    };
    finishCurrent = finish;
    audio.onended = finish;
    audio.play().catch((error: unknown) => {
      finish();
      if (token !== playToken || (error instanceof DOMException && error.name === 'AbortError')) return;
      reject(new TtsError(error instanceof DOMException && error.name === 'NotAllowedError' ? 'blocked' : 'failed'));
    });
  });
}

export function ttsErrorMessage(error: unknown): string {
  const code = error instanceof TtsError ? error.code : 'failed';
  switch (code) {
    case 'daily_limit':
      return "Today's limit for new audio was reached. Words you've already heard still play.";
    case 'rate_limited':
      return 'Too many new words at once. Try again in a minute.';
    case 'unauthorized':
      return 'Your session expired. Sign in again to hear the audio.';
    case 'blocked':
      return 'Audio is ready — tap the speaker again to play it.';
    default:
      return "Couldn't play the audio. Check your connection and try again.";
  }
}
