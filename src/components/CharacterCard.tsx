import { useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import SpeakButton from '@/components/SpeakButton';
import type { Character } from '@/lib/storage';

const STAGES = ['Word', 'Stats', 'Actions'] as const;

interface CharacterCardProps {
  character: Character;
  onEdit: (character: Character) => void;
  onDelete: (id: string) => void;
}

// Manage page card: a 3-stage swipeable carousel (word → study stats → actions).
// Uses native CSS scroll-snap instead of a JS carousel library, so hundreds of cards
// stay light; the dots just follow the scroll position.
export default function CharacterCard({ character, onEdit, onDelete }: CharacterCardProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(0);

  const handleScroll = () => {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const current = Math.round(track.scrollLeft / track.clientWidth);
    setStage((previous) => (previous === current ? previous : current));
  };

  const goToStage = (index: number) => {
    const track = trackRef.current;
    track?.scrollTo({ left: index * track.clientWidth, behavior: 'smooth' });
  };

  const accuracy =
    character.attempts > 0 ? `${Math.round((character.correctCount / character.attempts) * 100)}%` : 'N/A';

  const slides = [
    // 1. Word
    <div key="word" className="flex flex-col items-center gap-2 text-center">
      {/* Word with the pronunciation button (a mirrored spacer keeps the word centered) */}
      <div className="flex items-center justify-center gap-1">
        <span aria-hidden="true" className="w-11 shrink-0" />
        <div className="text-4xl font-bold">{character.chinese}</div>
        <SpeakButton text={character.chinese} />
      </div>
      <div className="flex flex-wrap justify-center gap-x-2 text-lg leading-relaxed">
        <span className="text-blue-600">{character.pinyin}</span>
        <span className="text-gray-500">{character.english}</span>
      </div>
      <Badge variant="outline">{character.category}</Badge>
    </div>,

    // 2. Study stats (same as before)
    <div key="stats" className="w-full space-y-2 text-sm text-gray-600">
      <div className="flex justify-between">
        <span>Score:</span>
        <Badge variant={character.score > 5 ? 'default' : character.score > 0 ? 'secondary' : 'outline'}>
          {character.score}
        </Badge>
      </div>
      <div className="flex justify-between">
        <span>Attempts:</span>
        <span>{character.attempts}</span>
      </div>
      <div className="flex justify-between">
        <span>Correct:</span>
        <span>{character.correctCount}</span>
      </div>
      <div className="flex justify-between">
        <span>Accuracy:</span>
        <span>{accuracy}</span>
      </div>
    </div>,

    // 3. Actions
    <div key="actions" className="flex w-full flex-col gap-3">
      <Button variant="outline" onClick={() => onEdit(character)} className="min-h-[44px] w-full">
        <Pencil className="mr-2" size={16} />
        Edit
      </Button>
      <Button
        variant="outline"
        onClick={() => onDelete(character.id)}
        className="min-h-[44px] w-full border-red-500 !bg-transparent text-red-500 hover:!bg-red-50 hover:text-red-600"
      >
        <Trash2 className="mr-2" size={16} />
        Delete
      </Button>
    </div>,
  ];

  return (
    <Card
      className="overflow-hidden transition-shadow hover:shadow-lg"
      role="group"
      aria-roledescription="carousel"
      aria-label={`${character.chinese} — ${character.english}`}
    >
      {/* Swipeable track: every stage takes the full card width and snaps into place.
          Flex rows stretch, so all stages share the height of the tallest one. */}
      <div
        ref={trackRef}
        onScroll={handleScroll}
        tabIndex={0}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((slide, index) => (
          <div
            key={STAGES[index]}
            role="group"
            aria-roledescription="slide"
            aria-label={`${index + 1} of ${STAGES.length}: ${STAGES[index]}`}
            className="flex w-full shrink-0 snap-center snap-always items-center justify-center px-6 pb-2 pt-6"
          >
            {slide}
          </div>
        ))}
      </div>

      {/* Stage indicator dots (also tappable) */}
      <div className="flex justify-center pb-1">
        {STAGES.map((name, index) => (
          <button
            key={name}
            type="button"
            onClick={() => goToStage(index)}
            aria-label={`Show ${name.toLowerCase()}`}
            aria-current={stage === index ? 'true' : undefined}
            className="group flex h-11 w-11 items-center justify-center focus-visible:outline-none"
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 group-focus-visible:ring-offset-2',
                stage === index ? 'bg-gray-500' : 'bg-gray-300'
              )}
            />
          </button>
        ))}
      </div>
    </Card>
  );
}
