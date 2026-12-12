import { useCallback, useEffect, useRef, useState } from 'react';
import { BrainCircuit, Loader2, MoreVertical, Trash2 } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import MessageList from '@/components/chat/MessageList';
import ChatComposer from '@/components/chat/ChatComposer';
import type { OutgoingMessage } from '@/components/chat/MessageBubble';
import { chat, chatErrorMessage, type ChatMessage } from '@/lib/chat';
import type { PartialReply } from '@/lib/partial-reply';
import { storage, type Character } from '@/lib/storage';

const SUGGESTION_COUNT = 3;

const pickRandom = <T,>(items: T[], count: number) =>
  [...items].sort(() => Math.random() - 0.5).slice(0, count);

// Tutor avatar: 师 (shī, "teacher")
const TutorAvatar = ({ className = 'h-10 w-10 text-xl' }: { className?: string }) => (
  <div
    lang="zh-CN"
    aria-hidden
    className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 font-semibold text-white ${className}`}
  >
    师
  </div>
);

// Router state other pages pass to have the chat send a word right away
// (e.g. "Or get more context only" on the Session Complete screen).
export interface ChatLocationState {
  sendWord?: string;
}

export default function Chat() {
  const location = useLocation();
  const navigate = useNavigate();
  // Word to send once the conversation has loaded (taken from the router state on the first render)
  const autoSendRef = useRef<string | null>((location.state as ChatLocationState | null)?.sendWord?.trim() || null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingMessage[]>([]);
  const [partial, setPartial] = useState<PartialReply | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [suggestions, setSuggestions] = useState<Character[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const sending = outgoing.some((message) => message.status === 'sending');
  const oldestIdRef = useRef<number | undefined>(undefined);
  oldestIdRef.current = messages[0]?.id;

  const loadLatest = useCallback(async () => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const page = await chat.listMessages();
      setMessages(page.messages);
      setHasMore(page.hasMore);
    } catch {
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLatest();
  }, [loadLatest]);

  // Words to tap when the conversation is empty.
  const isEmpty = !isLoading && !loadError && messages.length === 0 && outgoing.length === 0;
  useEffect(() => {
    if (!isEmpty || suggestions.length) return;
    storage.getCharacters().then((words) => setSuggestions(pickRandom(words, SUGGESTION_COUNT)));
  }, [isEmpty, suggestions.length]);

  // Drop the router state right away so a reload or going back doesn't send the word again.
  useEffect(() => {
    if ((location.state as ChatLocationState | null)?.sendWord) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, navigate]);

  const loadOlder = useCallback(async () => {
    if (loadingOlder || oldestIdRef.current === undefined) return;
    setLoadingOlder(true);
    try {
      const page = await chat.listMessages(oldestIdRef.current);
      setMessages((current) => [...page.messages, ...current]);
      setHasMore(page.hasMore);
    } catch (error) {
      toast.error(chatErrorMessage(error));
    } finally {
      setLoadingOlder(false);
    }
  }, [loadingOlder]);

  const send = async (text: string, retryOf?: OutgoingMessage) => {
    const localId = retryOf?.localId ?? crypto.randomUUID();
    const pending: OutgoingMessage = { localId, text, status: 'sending', createdAt: new Date() };
    setOutgoing((current) => [...current.filter((m) => m.localId !== localId), pending]);
    setPartial(null);
    try {
      const saved = await chat.sendMessage(text, { onProgress: setPartial });
      setOutgoing((current) => current.filter((m) => m.localId !== localId));
      setMessages((current) => [...current, ...saved]);
    } catch (error) {
      setOutgoing((current) => current.map((m) => (m.localId === localId ? { ...m, status: 'failed' } : m)));
      toast.error(chatErrorMessage(error));
    } finally {
      setPartial(null);
    }
  };

  // Send the word passed in the router state, once, after the latest messages loaded
  // (so the reply lands at the bottom of the history).
  useEffect(() => {
    const word = autoSendRef.current;
    if (!word || isLoading || loadError) return;
    autoSendRef.current = null;
    void send(word);
  }, [isLoading, loadError]); // send is recreated every render; the ref makes this run once per word

  const clearConversation = async () => {
    try {
      await chat.clearConversation();
      setMessages([]);
      setOutgoing([]);
      setHasMore(false);
      setSuggestions([]);
    } catch (error) {
      toast.error(chatErrorMessage(error));
    }
  };

  const resetLearnerProfile = async () => {
    try {
      await chat.resetLearnerProfile();
      toast.success('The tutor forgot what it knew about you.');
    } catch (error) {
      toast.error(chatErrorMessage(error));
    }
  };

  const intro = (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-bl-md bg-white px-4 py-3 shadow-sm">
          <p className="text-base leading-relaxed text-gray-800">
            <span lang="zh-CN" className="text-xl">你好！</span> I'm your Mandarin tutor. Let's chat in Chinese at
            your level, using the words you're learning. Write in Chinese and I'll correct your mistakes, or in
            English if you're stuck. Send a single word from your vocabulary to get an example sentence.
          </p>
        </div>
      </div>
      {isEmpty && suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((word) => (
            <button
              key={word.id}
              type="button"
              onClick={() => send(word.chinese)}
              className="flex min-h-[44px] items-center gap-2 rounded-full border border-indigo-200 bg-white/80 px-4 text-indigo-700 shadow-sm hover:bg-indigo-50"
            >
              <span lang="zh-CN" className="text-xl">{word.chinese}</span>
              <span className="text-sm text-gray-500">{word.english}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Conversation header */}
      <div className="shrink-0 border-b border-gray-200 bg-white/60 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-2">
          <TutorAvatar />
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold leading-tight text-gray-900">Tutor</h1>
            <p className="truncate text-sm text-gray-500">{sending ? 'typing…' : 'Chat in Chinese at your level'}</p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="min-h-[44px] min-w-[44px]" aria-label="Chat options">
                <MoreVertical className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                className="min-h-[44px] text-red-600 focus:text-red-700"
                disabled={messages.length === 0}
                onSelect={() => setConfirmClear(true)}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Clear conversation
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-[44px]" onSelect={() => setConfirmReset(true)}>
                <BrainCircuit className="mr-2 h-4 w-4" />
                Reset what the tutor knows about me
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-indigo-500" aria-label="Loading the conversation" />
        </div>
      ) : loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
          <p className="text-base text-gray-600">Couldn't load the conversation.</p>
          <Button variant="outline" className="min-h-[44px]" onClick={loadLatest}>
            Try again
          </Button>
        </div>
      ) : (
        <MessageList
          messages={messages}
          outgoing={outgoing}
          typing={sending}
          partial={partial}
          hasMore={hasMore}
          loadingOlder={loadingOlder}
          onLoadOlder={loadOlder}
          onRetry={(message) => send(message.text, message)}
          intro={intro}
        />
      )}

      <ChatComposer onSend={(text) => send(text)} disabled={sending || isLoading || loadError} />

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the conversation?</AlertDialogTitle>
            <AlertDialogDescription>
              All messages with the tutor and the summary of the conversation will be deleted. What the tutor
              learned about you (interests, goals, mistakes to work on) is kept. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px] bg-red-600 hover:bg-red-700" onClick={clearConversation}>
              Clear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset what the tutor knows about you?</AlertDialogTitle>
            <AlertDialogDescription>
              The tutor will forget your interests, goals, strengths and the mistakes it was helping you with. Your
              messages stay. It starts learning again as you chat.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-[44px]">Cancel</AlertDialogCancel>
            <AlertDialogAction className="min-h-[44px] bg-red-600 hover:bg-red-700" onClick={resetLearnerProfile}>
              Reset
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
