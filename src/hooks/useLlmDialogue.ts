import { useCallback, useEffect, useRef, useState } from 'react';
import { LLM_BASE_URL } from '../config';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Обрізати текст до останнього повного речення (розділовий знак . ! ?). Немає — лишити як є. */
function truncateToLastSentence(text: string): string {
  const re = /[.!?]/g;
  let lastIdx = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) lastIdx = m.index;
  return lastIdx === -1 ? text : text.slice(0, lastIdx + 1);
}

interface UseLlmDialogueReturn {
  supported: boolean;
  loading: boolean;
  reply: string;
  error: string | null;
  ask: (systemPrompt: string, history: LlmMessage[]) => void;
  reset: () => void;
}

export function useLlmDialogue(): UseLlmDialogueReturn {
  const [loading, setLoading] = useState(false);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback((systemPrompt: string, history: LlmMessage[]) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    // Новий ask — стара відповідь прибирається, стрим наполнюється з нуля.
    setReply('');

    const apiKey = import.meta.env.VITE_LLM_API_KEY;

    const stream = async () => {
      try {
        const res = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            messages: [{ role: 'system', content: systemPrompt }, ...history],
            temperature: 0.8,
            max_tokens: 120,
          }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);

        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        let lengthReached = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // SSE: ділимо за рядками; останній (можливо) неповний — лишаємо в буфері.
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice('data:'.length).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const data = JSON.parse(payload);
              const token = data?.choices?.[0]?.delta?.content;
              if (typeof token === 'string' && token) {
                setReply((prev) => prev + token);
              }
              // finish_reason === 'length' — модель обірвалася: зупиняємо стрим.
              if (data?.choices?.[0]?.finish_reason === 'length') {
                lengthReached = true;
              }
            } catch {
              // Неповний/пошкоджений JSON-рядок — пропускаємо.
            }
          }
          if (lengthReached) break;
        }
        if (lengthReached) {
          // Обрізаємо до останнього повного речення (якщо немає — лишаємо як є).
          setReply((prev) => truncateToLastSentence(prev));
        }
      } catch (err: unknown) {
        // Abort при новому ask/reset/розмонтуванні — не вважаємо помилкою.
        if ((err as Error)?.name === 'AbortError') return;
        // fetch упав або res.ok === false — показуємо помилку.
        setError('LLM недоступна');
      } finally {
        setLoading(false);
      }
    };

    void stream();
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setReply('');
    setError(null);
    setLoading(false);
  }, []);

  // Прибираємо активний fetch при розмонтуванні.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  return {
    supported: typeof fetch !== 'undefined',
    loading,
    reply,
    error,
    ask,
    reset,
  };
}
