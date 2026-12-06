import { useEffect, useRef, useState } from 'react';
import { Loader2, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { speakChinese, ttsErrorMessage } from '@/lib/tts';
import { cn } from '@/lib/utils';

interface SpeakButtonProps {
  text: string;
  className?: string;
}

// Speaker button that plays the Chinese pronunciation of `text` (cached Text-to-Speech audio).
export default function SpeakButton({ text, className }: SpeakButtonProps) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const speak = () => {
    setState('loading');
    speakChinese(text, { onStart: () => aliveRef.current && setState('playing') })
      .catch((error) => toast.error(ttsErrorMessage(error)))
      .finally(() => {
        if (aliveRef.current) setState('idle');
      });
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={speak}
      aria-label={`Play pronunciation of ${text}`}
      aria-busy={state === 'loading'}
      className={cn('h-11 w-11 shrink-0 rounded-full text-blue-600 hover:bg-blue-100 hover:text-blue-700', className)}
    >
      {state === 'loading' ? (
        <Loader2 className="animate-spin" size={20} />
      ) : (
        <Volume2 className={cn(state === 'playing' && 'animate-pulse')} size={20} />
      )}
    </Button>
  );
}
