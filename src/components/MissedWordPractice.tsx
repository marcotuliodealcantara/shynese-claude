import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { storage, type Character } from '@/lib/storage';
import { chineseSentenceError, SENTENCE_MAX_HAN, SENTENCE_MAX_LENGTH } from '@/lib/chinese';

interface MissedWordPracticeProps {
  // One word missed in the session, picked at random by the results screen
  character: Character;
}

// Results-screen practice: write a short Chinese sentence with a missed word (saved in
// public.practice_sentences), or ask the chat tutor for an example sentence instead.
export default function MissedWordPractice({ character }: MissedWordPracticeProps) {
  const navigate = useNavigate();
  const [sentence, setSentence] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const word = character.chinese;
  // "(nǐ hǎo, hello)" — skips whichever part is empty
  const gloss = [character.pinyin, character.english].map((part) => part.trim()).filter(Boolean).join(', ');

  const handleSave = async () => {
    const validationError = chineseSentenceError(sentence, word);
    setError(validationError);
    if (validationError) return;

    const text = sentence.trim();
    setSaving(true);
    try {
      await storage.savePracticeSentence({ characterId: character.id, word, sentence: text });
      setSaved(text);
    } catch (saveError) {
      console.error('Failed to save practice sentence:', saveError);
      toast.error("Couldn't save your sentence. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  // Skip writing: open the chat and have it ask the tutor for an example sentence with the word
  const handleMoreContext = () => navigate('/chat', { state: { sendWord: word } });

  if (saved) {
    return (
      <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-left">
        <p className="flex items-center gap-2 text-base font-medium text-green-700">
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          Sentence saved
        </p>
        <p lang="zh-CN" className="mt-2 break-words text-xl leading-relaxed text-gray-900">
          {saved}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-left">
      <label htmlFor="practice-sentence" className="block text-base leading-relaxed text-gray-700">
        You missed the word{' '}
        <span lang="zh-CN" className="text-xl font-semibold text-gray-900">
          {word}
        </span>
        {gloss && ` (${gloss})`}, write a short sentence to practice this word:
      </label>
      <Textarea
        id="practice-sentence"
        lang="zh-CN"
        value={sentence}
        maxLength={SENTENCE_MAX_LENGTH}
        rows={2}
        placeholder={`Use Chinese only here, max ${SENTENCE_MAX_HAN} characters.`}
        onChange={(event) => {
          setSentence(event.target.value);
          if (error) setError(null);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'practice-sentence-error' : undefined}
        className="mt-3 min-h-[88px] resize-none bg-white text-xl leading-relaxed placeholder:text-base"
      />
      {error && (
        <p id="practice-sentence-error" role="alert" className="mt-2 text-base text-red-600">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Button onClick={handleSave} disabled={saving} className="min-h-[44px] text-base sm:flex-1">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Save
        </Button>
        <Button
          variant="outline"
          onClick={handleMoreContext}
          disabled={saving}
          className="min-h-[44px] text-base sm:flex-1"
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Or get more context only
        </Button>
      </div>
    </div>
  );
}
