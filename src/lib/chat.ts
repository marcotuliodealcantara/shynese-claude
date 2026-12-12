import { supabase } from './supabase';
import { parsePartialReply, type PartialReply } from './partial-reply';

// Chat with the AI tutor. Messages are read straight from public.chat_messages (RLS: own rows
// only) and written only by the `tutor` Edge Function (see supabase/functions/tutor).

export const MAX_MESSAGE_CHARS = 500;
export const PAGE_SIZE = 50;

// Structured tutor replies (chat_messages.payload)
export interface ExamplePayload {
  kind: 'example';
  word: { id: string; chinese: string; pinyin: string; english: string };
  zh: string;
  pinyin: string;
  en: string;
}
// Fixed replies of phase 1 (older messages only)
export interface InfoPayload {
  kind: 'info';
}

// Conversation replies (phase 2)
export interface TutorSentence {
  zh: string;
  pinyin: string;
  en: string;
}
export interface Correction {
  original: string;
  corrected: string;
  explanation: string;
}
interface ConversationFields {
  sentences: TutorSentence[];
  note: string;
  // Weak words of the vocabulary the tutor used (highlighted)
  practiced: string[];
  // Words used in the reply that aren't in the vocabulary yet
  newWords: TutorSentence[];
}
export interface ChatPayload extends ConversationFields {
  kind: 'chat';
}
export interface CorrectionPayload extends ConversationFields {
  kind: 'correction';
  correction: Correction;
}
export type ConversationPayload = ChatPayload | CorrectionPayload;

export type MessagePayload = ExamplePayload | InfoPayload | ConversationPayload;

export interface ChatMessage {
  id: number;
  role: 'user' | 'tutor';
  content: string;
  payload: MessagePayload | null;
  createdAt: Date;
}

interface ChatMessageRow {
  id: number;
  role: 'user' | 'tutor';
  content: string;
  payload: MessagePayload | null;
  created_at: string;
}

const mapRow = (row: ChatMessageRow): ChatMessage => ({
  id: row.id,
  role: row.role,
  content: row.content,
  payload: row.payload,
  createdAt: new Date(row.created_at),
});

const byId = (a: ChatMessage, b: ChatMessage) => a.id - b.id;

export type ChatErrorCode = 'daily_limit' | 'rate_limited' | 'unauthorized' | 'too_long' | 'not_configured' | 'failed';

export class ChatError extends Error {
  constructor(public code: ChatErrorCode) {
    super(code);
  }
}

// Error code of the tutor function → ChatErrorCode
function errorCode(code: unknown): ChatErrorCode {
  if (code === 'text_too_long') return 'too_long';
  if (code === 'daily_limit' || code === 'rate_limited' || code === 'unauthorized' || code === 'not_configured') {
    return code;
  }
  return 'failed';
}

export const chat = {
  // Messages oldest → newest. `before` = id of the oldest message already loaded (older page).
  async listMessages(before?: number): Promise<{ messages: ChatMessage[]; hasMore: boolean }> {
    let query = supabase
      .from('chat_messages')
      .select('id, role, content, payload, created_at')
      .order('id', { ascending: false })
      .limit(PAGE_SIZE + 1);
    if (before !== undefined) query = query.lt('id', before);

    const { data, error } = await query;
    if (error) {
      console.error('Error loading chat messages:', error);
      throw new ChatError('failed');
    }
    const rows = data as ChatMessageRow[];
    return {
      messages: rows.slice(0, PAGE_SIZE).map(mapRow).sort(byId),
      hasMore: rows.length > PAGE_SIZE,
    };
  },

  // Sends a message; resolves with the saved user message and the tutor's reply. The reply is
  // streamed (server-sent events): onProgress gets what can already be shown of it, and null when
  // the tutor starts over (an unusable reply is retried once by the function).
  async sendMessage(
    text: string,
    { onProgress }: { onProgress?: (partial: PartialReply | null) => void } = {}
  ): Promise<ChatMessage[]> {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new ChatError('unauthorized');

    let response: Response;
    try {
      response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/tutor`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({ text, stream: true }),
      });
    } catch (error) {
      console.error('Error sending the chat message:', error);
      throw new ChatError('failed');
    }

    // Errors found before the model is called come as a regular JSON error.
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => null);
      throw new ChatError(errorCode(body?.error));
    }

    let raw = '';
    let buffer = '';
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (!event || data === undefined) continue;
          const payload = JSON.parse(data);
          if (event === 'delta') {
            raw += payload.text ?? '';
            onProgress?.(parsePartialReply(raw));
          } else if (event === 'reset') {
            raw = '';
            onProgress?.(null);
          } else if (event === 'error') {
            throw new ChatError(errorCode(payload.error));
          } else if (event === 'done') {
            const rows = payload.messages as ChatMessageRow[] | undefined;
            if (!rows?.length) throw new ChatError('failed');
            return rows.map(mapRow).sort(byId);
          }
        }
      }
    } catch (error) {
      if (error instanceof ChatError) throw error;
      console.error('Error reading the tutor reply:', error);
      throw new ChatError('failed');
    } finally {
      reader.cancel().catch(() => {});
    }
    throw new ChatError('failed'); // the stream ended without the saved messages
  },

  // Deletes the whole conversation (its messages go with it).
  async clearConversation(): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new ChatError('unauthorized');
    const { error } = await supabase.from('chat_conversations').delete().eq('user_id', user.id);
    if (error) {
      console.error('Error clearing the conversation:', error);
      throw new ChatError('failed');
    }
  },

  // Deletes what the tutor learned about the user (public.learner_profiles; rebuilt from the
  // next ~20 messages).
  async resetLearnerProfile(): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new ChatError('unauthorized');
    const { error } = await supabase.from('learner_profiles').delete().eq('user_id', user.id);
    if (error) {
      console.error('Error resetting the learner profile:', error);
      throw new ChatError('failed');
    }
  },
};

export function chatErrorMessage(error: unknown): string {
  const code = error instanceof ChatError ? error.code : 'failed';
  switch (code) {
    case 'daily_limit':
      return "You've reached today's tutor limit. Come back tomorrow!";
    case 'rate_limited':
      return 'The tutor is busy right now. Try again in a minute.';
    case 'unauthorized':
      return 'Your session expired. Sign in again to chat.';
    case 'too_long':
      return `Messages can have up to ${MAX_MESSAGE_CHARS} characters.`;
    case 'not_configured':
      return "The tutor isn't set up yet.";
    default:
      return "The tutor couldn't answer. Try again.";
  }
}
