import { useCallback, useEffect, useRef, useState } from 'react';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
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
    fetch('/api/llm/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'system', content: systemPrompt }, ...history],
        temperature: 0.8,
        max_tokens: 150,
      }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((data: any) => {
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content.trim()) {
          setReply(content.trim());
        }
      })
      .catch((err: unknown) => {
        // Abort при новому ask/reset — не вважаємо помилкою.
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // fetch упав або res.ok === false — показуємо помилку.
        setError('LLM недоступна');
      })
      .finally(() => setLoading(false));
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
