// Checks that a word is written in Simplified Chinese characters only.
//
// Traditional characters are detected with OpenCC's Traditional → Simplified dictionary
// (opencc-js, ~50 KB gzipped): if converting the word changes it, it has Traditional characters.
// The dictionary is loaded on demand so it stays out of the main bundle.

const HAN_ONLY = /^\p{Script=Han}+$/u;

let converter: Promise<(text: string) => string> | null = null;

function toSimplified(): Promise<(text: string) => string> {
  converter ??= import('opencc-js/t2cn').then(({ Converter }) => Converter({ from: 'tw', to: 'cn' }));
  return converter;
}

// Error message to show, or null when the word is valid Simplified Chinese.
export async function simplifiedChineseError(text: string): Promise<string | null> {
  const word = text.trim();
  if (!word) return 'Chinese character is required';
  if (!HAN_ONLY.test(word)) {
    return 'Use Chinese characters only (no letters, numbers, spaces or punctuation).';
  }

  try {
    const simplified = (await toSimplified())(word);
    if (simplified !== word) return `This is Traditional Chinese. Use the Simplified form: ${simplified}`;
  } catch (error) {
    // Dictionary failed to load (e.g. offline): don't block the user over it.
    console.warn('Traditional Chinese check unavailable:', error);
  }
  return null;
}
