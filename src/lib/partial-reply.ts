import type { Correction, TutorSentence } from './chat';

// What can already be shown of a tutor reply that is still streaming in. The model writes JSON
// in a fixed order (has_mistake, correction, sentences, note, …); this reads the fields that have
// started to arrive from the truncated text, without waiting for the JSON to be complete.
export interface PartialReply {
  correction?: Partial<Correction>;
  sentences: Partial<TutorSentence>[];
  note?: string;
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };

// The string value of `"key": "…"` in a (possibly truncated) JSON text: the whole value, the part
// received so far, or undefined when the key hasn't arrived yet.
function readString(text: string, key: string): string | undefined {
  const match = new RegExp(`"${key}"\\s*:\\s*"`).exec(text);
  if (!match) return undefined;
  let out = '';
  for (let i = match.index + match[0].length; i < text.length; ) {
    const char = text[i];
    if (char === '"') return out;
    if (char !== '\\') {
      out += char;
      i++;
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) return out; // escape cut in half
    if (next === 'u') {
      const hex = text.slice(i + 2, i + 6);
      if (hex.length < 4) return out;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 6;
      continue;
    }
    out += ESCAPES[next] ?? next;
    i += 2;
  }
  return out;
}

// The text from `"key":` up to the next of the given keys (or the end).
function section(text: string, key: string, nextKeys: string[]): string | undefined {
  const start = new RegExp(`"${key}"\\s*:`).exec(text);
  if (!start) return undefined;
  const rest = text.slice(start.index + start[0].length);
  const ends = nextKeys
    .map((next) => new RegExp(`"${next}"\\s*:`).exec(rest)?.index)
    .filter((index): index is number => index !== undefined);
  return ends.length ? rest.slice(0, Math.min(...ends)) : rest;
}

export function parsePartialReply(raw: string): PartialReply {
  const reply: PartialReply = { sentences: [] };

  const correction = section(raw, 'correction', ['sentences', 'note', 'practiced_words', 'new_words']);
  if (correction) {
    const original = readString(correction, 'original');
    if (original) {
      reply.correction = {
        original,
        corrected: readString(correction, 'corrected'),
        explanation: readString(correction, 'explanation'),
      };
    }
  }

  const sentences = section(raw, 'sentences', ['note', 'practiced_words', 'new_words']);
  if (sentences) {
    reply.sentences = sentences
      .split(/(?="zh"\s*:)/)
      .filter((part) => part.startsWith('"zh"'))
      .map((part) => ({
        zh: readString(part, 'zh'),
        pinyin: readString(part, 'pinyin'),
        en: readString(part, 'en'),
      }))
      .filter((sentence) => sentence.zh);
  }

  const note = section(raw, 'note', ['practiced_words', 'new_words']);
  if (note) reply.note = readString(`"note":${note}`, 'note');

  return reply;
}

export const hasPartialContent = (reply: PartialReply | null): reply is PartialReply =>
  !!reply && (!!reply.correction || reply.sentences.length > 0 || !!reply.note);
