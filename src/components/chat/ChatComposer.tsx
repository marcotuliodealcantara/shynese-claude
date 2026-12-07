import { useLayoutEffect, useRef, useState } from 'react';
import { SendHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { MAX_MESSAGE_CHARS } from '@/lib/chat';

interface ChatComposerProps {
  onSend: (text: string) => void;
  disabled?: boolean;
}

const MAX_HEIGHT_PX = 128; // about 5 lines, then the box scrolls

// Message box pinned to the bottom of the chat. On a keyboard Enter sends (Shift+Enter = new
// line); on touch screens Enter is a new line and the button sends.
export default function ChatComposer({ onSend, disabled = false }: ChatComposerProps) {
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const length = [...text].length;
  const tooLong = length > MAX_MESSAGE_CHARS;
  const canSend = !disabled && text.trim().length > 0 && !tooLong;

  // Grow with the content up to MAX_HEIGHT_PX. scrollHeight leaves out the borders, which the
  // border-box height includes: without adding them the box overflows by 2px and Android draws a
  // permanent scrollbar. The scrollbar is only enabled once the box stops growing.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const borders = el.offsetHeight - el.clientHeight;
    const contentHeight = el.scrollHeight + borders;
    el.style.height = `${Math.min(contentHeight, MAX_HEIGHT_PX)}px`;
    el.style.overflowY = contentHeight > MAX_HEIGHT_PX ? 'auto' : 'hidden';
  }, [text]);

  const send = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText('');
    textareaRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // isComposing: Enter confirms a Chinese IME candidate, it must not send.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    if (window.matchMedia('(pointer: coarse)').matches) return;
    event.preventDefault();
    send();
  };

  return (
    <div className="shrink-0 border-t border-gray-200 bg-white/90 backdrop-blur-sm px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      <form
        className="mx-auto flex w-full max-w-2xl items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <div className="flex-1 min-w-0">
          {length > MAX_MESSAGE_CHARS - 100 && (
            <p className={cn('px-4 pb-1 text-sm', tooLong ? 'text-red-600' : 'text-gray-400')}>
              {length}/{MAX_MESSAGE_CHARS}
            </p>
          )}
          <Textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder="Write in Chinese or English…"
            aria-label="Message"
            enterKeyHint="send"
            className={cn(
              'min-h-[44px] resize-none rounded-3xl bg-white px-4 py-2.5 text-base leading-6',
              tooLong && 'border-red-400 focus-visible:ring-red-400'
            )}
          />
        </div>
        <Button
          type="submit"
          size="icon"
          disabled={!canSend}
          aria-label="Send"
          className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white hover:from-blue-700 hover:to-indigo-700"
        >
          <SendHorizontal className="h-5 w-5" />
        </Button>
      </form>
    </div>
  );
}
