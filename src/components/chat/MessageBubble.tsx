import { format } from 'date-fns';
import { AlertCircle, ArrowDown, RotateCcw } from 'lucide-react';
import SpeakButton from '@/components/SpeakButton';
import { cn } from '@/lib/utils';
import type { ChatMessage, ConversationPayload, Correction, ExamplePayload, TutorSentence } from '@/lib/chat';
import type { PartialReply } from '@/lib/partial-reply';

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

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The sentence with every occurrence of the given words highlighted (longest words first, so
// 朋友们 wins over 朋友).
function HighlightedSentence({ sentence, words }: { sentence: string; words: string[] }) {
  const targets = [...new Set(words.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!targets.length) return <>{sentence}</>;
  const parts = sentence.split(new RegExp(`(${targets.map(escapeRegExp).join('|')})`));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-amber-100 px-0.5 text-indigo-700">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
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
          <HighlightedSentence sentence={payload.zh} words={[payload.word.chinese]} />
        </p>
        {canSpeak && <SpeakButton text={payload.zh} className="-mr-2 -mt-1" />}
      </div>
      <p className="text-base leading-relaxed text-indigo-600 break-words">{payload.pinyin}</p>
      <p className="text-base leading-relaxed text-gray-600 break-words">{payload.en}</p>
    </div>
  );
}

// What the student wrote → the corrected version → why. While streaming, fields may be partial
// or missing and there is no speaker button yet.
function CorrectionCard({ correction, streaming }: { correction: Partial<Correction>; streaming?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
      <p className="text-sm font-medium text-amber-700">Correction</p>
      <p lang="zh-CN" className="text-xl leading-relaxed text-gray-500 line-through decoration-red-400 break-words">
        {correction.original}
      </p>
      {correction.corrected && (
        <>
          <ArrowDown className="h-4 w-4 text-amber-600" aria-hidden />
          <div className="flex items-start gap-1">
            <p lang="zh-CN" className="flex-1 text-xl leading-relaxed font-medium text-emerald-700 break-words">
              {correction.corrected}
            </p>
            {!streaming && [...correction.corrected].length <= MAX_SPOKEN_CHARS && (
              <SpeakButton text={correction.corrected} className="-mr-2 -mt-1" />
            )}
          </div>
        </>
      )}
      {correction.explanation && (
        <p className="text-base leading-relaxed text-gray-700 break-words">{correction.explanation}</p>
      )}
    </div>
  );
}

interface SentenceBlockProps {
  sentence: Partial<TutorSentence>;
  highlight?: string[];
  streaming?: boolean;
}

function SentenceBlock({ sentence, highlight = [], streaming }: SentenceBlockProps) {
  const zh = sentence.zh ?? '';
  const canSpeak = !streaming && !!zh && [...zh].length <= MAX_SPOKEN_CHARS;
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-1">
        <p lang="zh-CN" className="flex-1 text-2xl leading-relaxed text-gray-900 break-words">
          <HighlightedSentence sentence={zh} words={highlight} />
        </p>
        {canSpeak && <SpeakButton text={zh} className="-mr-2 -mt-1" />}
      </div>
      {sentence.pinyin && <p className="text-base leading-relaxed text-indigo-600 break-words">{sentence.pinyin}</p>}
      {sentence.en && <p className="text-base leading-relaxed text-gray-600 break-words">{sentence.en}</p>}
    </div>
  );
}

function ConversationReply({ payload }: { payload: ConversationPayload }) {
  return (
    <div className="flex flex-col gap-3">
      {payload.kind === 'correction' && <CorrectionCard correction={payload.correction} />}
      {payload.sentences.map((sentence, i) => (
        <SentenceBlock key={i} sentence={sentence} highlight={payload.practiced ?? []} />
      ))}
      {payload.note && (
        <p className="rounded-xl bg-indigo-50 px-3 py-2 text-base leading-relaxed text-gray-700 break-words">
          {payload.note}
        </p>
      )}
      {payload.newWords?.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-gray-500">New words</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {payload.newWords.map((word) => (
              <li key={word.zh} className="text-base text-gray-600">
                <span lang="zh-CN" className="text-xl text-gray-900">
                  {word.zh}
                </span>{' '}
                {word.pinyin} · {word.en}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TutorContent({ message }: { message: ChatMessage }) {
  const payload = message.payload;
  if (payload?.kind === 'example') return <ExampleReply payload={payload} />;
  if ((payload?.kind === 'chat' || payload?.kind === 'correction') && payload.sentences?.length) {
    return <ConversationReply payload={payload} />;
  }
  return <p className="text-base leading-relaxed text-gray-800 whitespace-pre-wrap break-words">{message.content}</p>;
}

// The reply while it is still being written (server-sent events): what arrived so far, no
// speaker buttons or highlights yet, and a pulsing dot where the text keeps coming.
export function StreamingBubble({ partial }: { partial: PartialReply }) {
  return (
    <div className="flex justify-start" role="status" aria-live="polite" aria-busy="true">
      <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-bl-md bg-white px-4 pt-3 pb-3 shadow-sm">
        <div className="flex flex-col gap-3">
          {partial.correction && <CorrectionCard correction={partial.correction} streaming />}
          {partial.sentences.map((sentence, i) => (
            <SentenceBlock key={i} sentence={sentence} streaming />
          ))}
          {partial.note && (
            <p className="rounded-xl bg-indigo-50 px-3 py-2 text-base leading-relaxed text-gray-700 break-words">
              {partial.note}
            </p>
          )}
        </div>
        <span className="mt-2 block h-2 w-2 rounded-full bg-indigo-400 animate-pulse" aria-hidden />
      </div>
    </div>
  );
}

export function TutorBubble({ message }: { message: ChatMessage }) {
  return (
    <div className="flex justify-start">
      <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-bl-md bg-white px-4 pt-3 pb-2 shadow-sm">
        <TutorContent message={message} />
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
