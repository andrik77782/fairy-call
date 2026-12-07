import { useCallback, useEffect, useRef, useState } from 'react';
import { LLM_BASE_URL } from '../config';

/** Ролі, які має право надсилати клієнт. Системний промпт будує лише сервер. */
export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmAskInput {
  /** id героя; його промпт живе на сервері. */
  characterId: string;
  childName?: string;
  childAge?: number | string;
  messages: LlmMessage[];
}

/** Обрізати текст до останнього повного речення (розділовий знак . ! ?). Немає — лишити як є. */
function truncateToLastSentence(text: string): string {
  const re = /[.!?]/g;
  let lastIdx = -1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) lastIdx = match.index;
  return lastIdx === -1 ? text : text.slice(0, lastIdx + 1);
}

interface UseLlmDialogueReturn {
  supported: boolean;
  loading: boolean;
  reply: string;
  error: string | null;
  ask: (input: LlmAskInput) => void;
  reset: () => void;
}

export function useLlmDialogue(): UseLlmDialogueReturn {
  const [loading, setLoading] = useState(false);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const ask = useCallback((input: LlmAskInput) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const isCurrent = () => abortRef.current === controller;

    setLoading(true);
    setError(null);
    // Новий ask — стара відповідь прибирається, стрим наповнюється з нуля.
    setReply('');

    const stream = async () => {
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let readerClosed = false;

      try {
        const res = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            characterId: input.characterId,
            childName: input.childName,
            childAge: input.childAge,
            messages: input.messages,
            temperature: 0.8,
            max_tokens: 120,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          let message = `LLM недоступна (HTTP ${res.status})`;
          try {
            const data = await res.json();
            if (data && typeof data.error === 'string' && data.error.trim()) message = data.error.trim();
          } catch {
            // Тіло помилки не JSON — лишаємо HTTP-код.
          }
          throw new Error(message);
        }
        if (!res.body) throw new Error('LLM повернула порожню відповідь');

        reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let lengthReached = false;
        let stop = false;

        const handleLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) return;
          const payload = trimmed.slice('data:'.length).trim();
          if (!payload) return;
          if (payload === '[DONE]') {
            stop = true;
            return;
          }
          try {
            const data = JSON.parse(payload);
            const choice = data?.choices?.[0];
            const token = choice?.delta?.content;
            if (typeof token === 'string' && token && isCurrent()) {
              setReply((prev) => prev + token);
            }
            // finish_reason === 'length' — модель обірвалася: зупиняємо стрим.
            if (choice?.finish_reason === 'length') lengthReached = true;
          } catch {
            // Неповний/пошкоджений JSON-рядок — пропускаємо.
          }
        };

        while (!stop) {
          const { done, value } = await reader.read();
          if (done) {
            // Декодуємо залишок і обробляємо останній рядок без \n.
            buffer += decoder.decode();
            for (const line of buffer.split('\n')) handleLine(line);
            readerClosed = true;
            break;
          }
          if (!isCurrent()) {
            // Цей ask уже скасовано новішим — не чіпаємо стан.
            break;
          }
          buffer += decoder.decode(value, { stream: true });

          // SSE: ділимо за рядками; останній (можливо) неповний — лишаємо в буфері.
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            handleLine(line);
            if (stop) break;
          }
          if (lengthReached) break;
        }

        // Обрізали відповідь або побачили [DONE] — закриваємо потік,
        // інакше браузер тримає з'єднання й reader до кінця.
        if (reader && !readerClosed) {
          await reader.cancel().catch(() => {});
          readerClosed = true;
        }

        if (lengthReached && isCurrent()) {
          // Обрізаємо до останнього повного речення (якщо немає — лишаємо як є).
          setReply((prev) => truncateToLastSentence(prev));
        }
      } catch (err: unknown) {
        // Abort при новому ask/reset/розмонтуванні — не вважаємо помилкою.
        if ((err as Error)?.name === 'AbortError') return;
        if (isCurrent()) {
          setError(err instanceof Error && err.message ? err.message : 'LLM недоступна');
        }
      } finally {
        if (reader && !readerClosed) {
          await reader.cancel().catch(() => {});
        }
        if (isCurrent()) setLoading(false);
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
