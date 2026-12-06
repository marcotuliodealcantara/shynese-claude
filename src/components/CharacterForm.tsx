import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CATEGORIES } from '@/lib/categories';
import { Character, type CharacterInput } from '@/lib/storage';
import { toPinyin, translateChineseToEnglish, translateErrorMessage } from '@/lib/translate';
import { simplifiedChineseError } from '@/lib/chinese';

interface CharacterFormProps {
  character?: Character;
  onSave: (character: CharacterInput) => void | Promise<void>;
  onCancel: () => void;
}

type Field = 'chinese' | 'pinyin' | 'english' | 'category';

// Two steps when adding: type the Chinese word and tap Continue → pinyin (generated offline) and
// the English translation (Google, via the `translate` Edge Function) are filled in for review,
// together with the category. Editing shows every field; changing the Chinese brings Continue back.
// Auto-fill never overwrites a pinyin/English the user typed themselves (unless it is empty).
// The Chinese must be Simplified Chinese characters only (checked on Continue and on save; when
// editing, only if the Chinese was changed, so older entries stay editable).
export default function CharacterForm({ character, onSave, onCancel }: CharacterFormProps) {
  const [formData, setFormData] = useState({
    chinese: character?.chinese || '',
    pinyin: character?.pinyin || '',
    english: character?.english || '',
    category: character?.category || ''
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The Chinese text the pinyin/English currently belong to (null = not filled in yet).
  const [filledFor, setFilledFor] = useState<string | null>(character ? character.chinese : null);
  // Fields the user typed into (auto-fill leaves them alone).
  const [edited, setEdited] = useState({ pinyin: false, english: false });
  const [isFilling, setIsFilling] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [translateNotice, setTranslateNotice] = useState('');

  const chinese = formData.chinese.trim();
  const showDetails = filledFor !== null;
  const needsContinue = chinese !== '' && chinese !== filledFor;

  const validateForm = () => {
    const newErrors: Record<string, string> = {};

    if (!formData.chinese.trim()) {
      newErrors.chinese = 'Chinese character is required';
    }

    if (!formData.pinyin.trim()) {
      newErrors.pinyin = 'Pinyin is required';
    }

    if (!formData.english.trim()) {
      newErrors.english = 'English translation is required';
    }

    if (!formData.category.trim()) {
      newErrors.category = 'Category is required';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Error for the Chinese field, or null. Unchanged words of an existing character are accepted.
  const checkChinese = async (): Promise<string | null> => {
    if (character && chinese === character.chinese.trim()) return null;
    return simplifiedChineseError(chinese);
  };

  const handleContinue = async () => {
    setIsFilling(true);
    const chineseError = await checkChinese();
    if (chineseError) {
      setErrors({ chinese: chineseError });
      setIsFilling(false);
      return;
    }

    setTranslateNotice('');
    const [pinyinResult, englishResult] = await Promise.allSettled([
      toPinyin(chinese),
      translateChineseToEnglish(chinese),
    ]);

    setFormData((prev) => ({
      ...prev,
      pinyin:
        pinyinResult.status === 'fulfilled' && (!edited.pinyin || !prev.pinyin.trim())
          ? pinyinResult.value
          : prev.pinyin,
      english:
        englishResult.status === 'fulfilled' && (!edited.english || !prev.english.trim())
          ? englishResult.value
          : prev.english,
    }));
    if (englishResult.status === 'rejected') {
      console.error('Translation failed:', englishResult.reason);
      setTranslateNotice(translateErrorMessage(englishResult.reason));
    }
    setErrors({});
    setFilledFor(chinese);
    setIsFilling(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isFilling || isSaving) return;

    // Enter on the Chinese field (or the button) continues first.
    if (needsContinue || !showDetails) {
      void handleContinue();
      return;
    }

    if (!validateForm()) return;
    setIsSaving(true);
    const chineseError = await checkChinese();
    if (chineseError) {
      setErrors((prev) => ({ ...prev, chinese: chineseError }));
      setIsSaving(false);
      return;
    }
    try {
      await onSave({
        chinese: formData.chinese.trim(),
        pinyin: formData.pinyin.trim(),
        english: formData.english.trim(),
        category: formData.category.trim()
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleInputChange = (field: Field, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    if (field === 'pinyin' || field === 'english') {
      setEdited((prev) => ({ ...prev, [field]: true }));
    }
    if (field === 'english') setTranslateNotice('');
    // Clear error when user starts typing
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: '' }));
    }
  };

  return (
    <Card className="w-full max-w-md mx-auto">
      <CardHeader>
        <CardTitle>{character ? 'Edit Character' : 'Add New Character'}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="chinese">{character ? 'Chinese Character' : 'Input your new chinese character'}</Label>
            <Input
              id="chinese"
              lang="zh-CN"
              autoFocus={!character}
              autoComplete="off"
              value={formData.chinese}
              onChange={(e) => handleInputChange('chinese', e.target.value)}
              placeholder="你好"
              className={`min-h-[44px] text-base${errors.chinese ? ' border-red-500' : ''}`}
            />
            {errors.chinese && (
              <p className="text-sm text-red-500">{errors.chinese}</p>
            )}
          </div>

          {showDetails && (
            <>
              <div className="space-y-2">
                <Label htmlFor="pinyin">Pinyin</Label>
                <Input
                  id="pinyin"
                  autoComplete="off"
                  value={formData.pinyin}
                  onChange={(e) => handleInputChange('pinyin', e.target.value)}
                  placeholder="nǐ hǎo"
                  className={`min-h-[44px] text-base${errors.pinyin ? ' border-red-500' : ''}`}
                />
                {errors.pinyin && (
                  <p className="text-sm text-red-500">{errors.pinyin}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="english">English Translation</Label>
                <Input
                  id="english"
                  autoComplete="off"
                  value={formData.english}
                  onChange={(e) => handleInputChange('english', e.target.value)}
                  placeholder="hello"
                  className={`min-h-[44px] text-base${errors.english ? ' border-red-500' : ''}`}
                />
                {errors.english && (
                  <p className="text-sm text-red-500">{errors.english}</p>
                )}
                {translateNotice && (
                  <p className="text-sm leading-relaxed text-amber-700">{translateNotice}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="category">Category</Label>
                <Select
                  value={formData.category}
                  onValueChange={(value) => handleInputChange('category', value)}
                >
                  <SelectTrigger
                    id="category"
                    className={`w-full min-h-[44px]${errors.category ? ' border-red-500' : ''}`}
                  >
                    <SelectValue placeholder="Select a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((cat) => (
                      <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.category && (
                  <p className="text-sm text-red-500">{errors.category}</p>
                )}
              </div>
            </>
          )}

          <div className="flex gap-2 pt-4">
            <Button type="submit" disabled={isFilling || isSaving} className="min-h-[44px] flex-1">
              {isFilling ? (
                <>
                  <Loader2 className="animate-spin" size={16} />
                  Filling in…
                </>
              ) : isSaving ? (
                <>
                  <Loader2 className="animate-spin" size={16} />
                  {character ? 'Updating…' : 'Adding…'}
                </>
              ) : needsContinue || !showDetails ? (
                'Continue'
              ) : (
                `${character ? 'Update' : 'Add'} Character`
              )}
            </Button>
            <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving} className="min-h-[44px] flex-1">
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}