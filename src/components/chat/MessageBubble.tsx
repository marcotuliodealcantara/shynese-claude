import { format } from 'date-fns';
import { AlertCircle, RotateCcw } from 'lucide-react';
import SpeakButton from '@/components/SpeakButton';
import { cn } from '@/lib/utils';
import type { ChatMessage, ExamplePayload } from '@/lib/chat';

const HAN = /\p{Script=Han}/u;
// The `tts` function speaks up to 30 characters, so only short sentences get a speaker button.
const MAX_SPOKEN_CHARS = 30;

// A message the user sent that isn't saved yet (sending, or failed with "Try again").
export interface OutgoingMessage {
  localId: string;
  text: string;
  status: 'sending' | 'failed';
  createdAt: Date;
}

const Time = ({ date, className }: { date: Date; className?: string }) => (
  <time dateTime={date.toISOString()} className={cn('block text-right text-sm leading-none', className)}>
    {format(date, 'HH:mm')}
  </time>
);

// The sentence with every occurrence of the target word highlighted.
function HighlightedSentence({ sentence, word }: { sentence: string; word: string }) {
  const parts = word ? sentence.split(word) : [sentence];
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && (
            <mark className="rounded bg-amber-100 px-0.5 text-indigo-700">{word}</mark>
          )}
        </span>
      ))}
    </>
  );
}

function ExampleReply({ payload }: { payload: ExamplePayload }) {
  const canSpeak = [...payload.zh].length <= MAX_SPOKEN_CHARS;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm font-medium text-indigo-500">
        Example with <span className="text-base">{payload.word.chinese}</span> · {payload.word.english}
      </p>
      <div className="flex items-start gap-1">
        <p lang="zh-CN" className="flex-1 text-2xl leading-relaxed text-gray-900 break-words">
          <HighlightedSentence sentence={payload.zh} word={payload.word.chinese} />
        </p>
        {canSpeak && <SpeakButton text={payload.zh} className="-mr-2 -mt-1" />}
      </div>
      <p className="text-base leading-relaxed text-indigo-600 break-words">{payload.pinyin}</p>
      <p className="text-base leading-relaxed text-gray-600 break-words">{payload.en}</p>
    </div>
  );
}

export function TutorBubble({ message }: { message: ChatMessage }) {
  const example = message.payload?.kind === 'example' ? message.payload : null;
  return (
    <div className="flex justify-start">
      <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-bl-md bg-white px-4 pt-3 pb-2 shadow-sm">
        {example ? (
          <ExampleReply payload={example} />
        ) : (
          <p className="text-base leading-relaxed text-gray-800 whitespace-pre-wrap break-words">{message.content}</p>
        )}
        <Time date={message.createdAt} className="mt-1 text-gray-400" />
      </div>
    </div>
  );
}

interface UserBubbleProps {
  text: string;
  createdAt: Date;
  status?: OutgoingMessage['status'];
  onRetry?: () => void;
}

export function UserBubble({ text, createdAt, status, onRetry }: UserBubbleProps) {
  return (
    <div className="flex flex-col items-end gap-1">
      <div
        className={cn(
          'max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-br-md bg-gradient-to-br from-blue-600 to-indigo-600 px-4 pt-2.5 pb-2 text-white shadow-sm',
          status === 'sending' && 'opacity-70',
          status === 'failed' && 'opacity-60'
        )}
      >
        <p className={cn('leading-relaxed whitespace-pre-wrap break-words', HAN.test(text) ? 'text-xl' : 'text-base')}>
          {text}
        </p>
        {status === 'sending' ? (
          <span className="block text-right text-sm leading-none text-blue-100">Sending…</span>
        ) : (
          <Time date={createdAt} className="mt-1 text-blue-100" />
        )}
      </div>
      {status === 'failed' && (
        <button
          type="button"
          onClick={onRetry}
          className="flex min-h-[44px] items-center gap-1.5 px-2 text-sm font-medium text-red-600 hover:text-red-700"
        >
          <AlertCircle className="h-4 w-4" />
          Not sent
          <RotateCcw className="ml-1 h-4 w-4" />
          Try again
        </button>
      )}
    </div>
  );
}
