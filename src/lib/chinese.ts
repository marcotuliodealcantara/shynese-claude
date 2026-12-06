// Checks that a word is written in Chinese characters only (Simplified or Traditional): no
// Western-language text (English, Portuguese…), pinyin, digits, spaces or punctuation.

const HAN_ONLY = /^\p{Script=Han}+$/u;

// Error message to show, or null when the word is made of Chinese characters only.
export function chineseCharactersError(text: string): string | null {
  const word = text.trim();
  if (!word) return 'Chinese character is required';
  if (!HAN_ONLY.test(word)) {
    return 'Use Chinese characters only (no letters, pinyin, numbers, spaces or punctuation).';
  }
  return null;
}

// Practice sentences: Chinese characters plus full-width Chinese punctuation only (no letters,
// pinyin, digits or spaces). Roughly 15 words ≈ 30 Han characters; punctuation isn't counted.
export const SENTENCE_MAX_HAN = 30;
export const SENTENCE_MAX_LENGTH = 40; // hard cap including punctuation (input maxLength)

const HAN_CHAR = /\p{Script=Han}/gu;
const SENTENCE_ONLY = /^[\p{Script=Han}，。！？、；：“”‘’「」『』《》〈〉（）…—·～]+$/u;

// Error message to show, or null when the sentence is valid and uses `word`.
export function chineseSentenceError(text: string, word: string): string | null {
  const sentence = text.trim();
  if (!sentence) return 'Write a sentence first.';
  if (!SENTENCE_ONLY.test(sentence)) {
    return 'Use Chinese characters and Chinese punctuation only (no letters, pinyin, numbers or spaces).';
  }
  if (!sentence.includes(word)) return `Your sentence must use the word ${word}.`;
  const hanCount = sentence.match(HAN_CHAR)?.length ?? 0;
  if (hanCount <= [...word].length) return 'Write a whole sentence, not just the word.';
  if (hanCount > SENTENCE_MAX_HAN || sentence.length > SENTENCE_MAX_LENGTH) {
    return `Keep it short: at most ${SENTENCE_MAX_HAN} Chinese characters.`;
  }
  return null;
}
