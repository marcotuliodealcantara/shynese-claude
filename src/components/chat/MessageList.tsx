import { Fragment, useEffect, useLayoutEffect, useRef } from 'react';
import { format, isToday, isYesterday } from 'date-fns';
import { Loader2 } from 'lucide-react';
import type { ChatMessage } from '@/lib/chat';
import { hasPartialContent, type PartialReply } from '@/lib/partial-reply';
import { StreamingBubble, TutorBubble, UserBubble, type OutgoingMessage } from './MessageBubble';
import TypingIndicator from './TypingIndicator';

interface MessageListProps {
  messages: ChatMessage[];
  outgoing: OutgoingMessage[];
  typing: boolean;
  // The tutor's reply while it streams in (replaces the typing dots once something arrived)
  partial: PartialReply | null;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry: (message: OutgoingMessage) => void;
  // Shown at the very beginning of the conversation (once there is nothing older to load)
  intro: React.ReactNode;
}

const dayKey = (date: Date) => format(date, 'yyyy-MM-dd');
const dayLabel = (date: Date) =>
  isToday(date) ? 'Today' : isYesterday(date) ? 'Yesterday' : format(date, 'EEE, MMM d, yyyy');

const DaySeparator = ({ date }: { date: Date }) => (
  <div className="flex justify-center py-1">
    <span className="rounded-full bg-white/70 px-3 py-1 text-sm text-gray-500 shadow-sm">{dayLabel(date)}</span>
  </div>
);

// Scrollable conversation. Sticks to the bottom when something new arrives, loads older messages
// when the top comes into view and keeps the reading position while they are prepended.
export default function MessageList({
  messages,
  outgoing,
  typing,
  partial,
  hasMore,
  loadingOlder,
  onLoadOlder,
  onRetry,
  intro,
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const prev = useRef({ firstId: 0, lastKey: '', scrollHeight: 0 });

  const firstId = messages[0]?.id ?? 0;
  const lastKey = `${messages.at(-1)?.id ?? 0}:${outgoing.length}:${outgoing.at(-1)?.status ?? ''}:${typing}`;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const before = prev.current;
    if (before.lastKey === lastKey && before.firstId !== firstId && before.scrollHeight) {
      // Older messages were prepended: keep the same messages under the user's eyes.
      el.scrollTop += el.scrollHeight - before.scrollHeight;
    } else if (before.lastKey !== lastKey) {
      // Something new at the bottom (or the first load): show it.
      el.scrollTo({ top: el.scrollHeight, behavior: before.lastKey ? 'smooth' : 'auto' });
    }
    prev.current = { firstId, lastKey, scrollHeight: el.scrollHeight };
  }, [firstId, lastKey]);

  // While the reply streams in, follow it, unless the user scrolled up to read something else.
  const partialSize = partial ? JSON.stringify(partial).length : 0;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !partialSize) return;
    const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (fromBottom < 160) el.scrollTop = el.scrollHeight;
    prev.current.scrollHeight = el.scrollHeight;
  }, [partialSize]);

  // Load older messages when the top of the list scrolls into view.
  useEffect(() => {
    const sentinel = topRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || !hasMore || loadingOlder) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) onLoadOlder();
      },
      { root, rootMargin: '300px 0px 0px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingOlder, onLoadOlder, firstId]);

  let lastDay = '';
  const separatorFor = (date: Date) => {
    const key = dayKey(date);
    if (key === lastDay) return null;
    lastDay = key;
    return <DaySeparator date={date} />;
  };

  return (
    <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-4">
        <div ref={topRef} />
        {hasMore ? (
          <div className="flex justify-center py-2 text-gray-400">
            {loadingOlder && <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading older messages" />}
          </div>
        ) : (
          intro
        )}

        {messages.map((message) => (
          <Fragment key={message.id}>
            {separatorFor(message.createdAt)}
            {message.role === 'user' ? (
              <UserBubble text={message.content} createdAt={message.createdAt} />
            ) : (
              <TutorBubble message={message} />
            )}
          </Fragment>
        ))}

        {outgoing.map((message) => (
          <Fragment key={message.localId}>
            {separatorFor(message.createdAt)}
            <UserBubble
              text={message.text}
              createdAt={message.createdAt}
              status={message.status}
              onRetry={() => onRetry(message)}
            />
          </Fragment>
        ))}

        {typing && (hasPartialContent(partial) ? <StreamingBubble partial={partial} /> : <TypingIndicator />)}
      </div>
    </div>
  );
}
