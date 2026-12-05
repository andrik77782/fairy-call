import { useCallback, useEffect, useRef, useState } from 'react';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface UseLlmDialogueReturn {
  supported: boolean;
  loading: boolean;
  reply: string;
  ask: (systemPrompt: string, history: LlmMessage[]) => void;
  reset: () => void;
}

export function useLlmDialogue(): UseLlmDialogueReturn {
  const [loading, setLoading] = useState(false);
  const [reply, setReply] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback((systemPrompt: string, history: LlmMessage[]) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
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
      .then((res) => res.json())
      .then((data: any) => {
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content === 'string' && content.trim()) {
          setReply(content.trim());
        }
      })
      .catch(() => {
        // fetch упав (llama-server не запущений) — reply лишається попереднім.
      })
      .finally(() => setLoading(false));
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setReply('');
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
    ask,
    reset,
  };
}
