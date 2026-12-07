import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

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

  // Sends a message; resolves with the saved user message and the tutor's reply.
  async sendMessage(text: string): Promise<ChatMessage[]> {
    const { data, error } = await supabase.functions.invoke<{ messages: ChatMessageRow[] }>('tutor', {
      body: { text },
    });

    if (error) {
      let code: ChatErrorCode = 'failed';
      if (error instanceof FunctionsHttpError) {
        const body = await error.context.json().catch(() => null);
        if (body?.error === 'text_too_long') code = 'too_long';
        else if (['daily_limit', 'rate_limited', 'unauthorized', 'not_configured'].includes(body?.error)) {
          code = body.error;
        }
      }
      throw new ChatError(code);
    }
    if (!data?.messages?.length) throw new ChatError('failed');
    return data.messages.map(mapRow).sort(byId);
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
