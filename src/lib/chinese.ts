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
