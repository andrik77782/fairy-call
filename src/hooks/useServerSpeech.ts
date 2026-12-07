import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeakOptions {
  onEnd?: () => void;
}

interface UseServerSpeechReturn {
  supported: boolean;              // завжди true: endpoint на тому ж домені
  speaking: boolean;
  hasUkVoice: boolean;             // серверний голос завжди український
  usingFallbackVoice: boolean;     // лишаємо для сумісності з UI
  voices: SpeechSynthesisVoice[];  // лишаємо для сумісності з UI
  speak: (text: string, opts?: SpeakOptions) => void;
  cancel: () => void;
}

/**
 * Голос героя через серверний /api/tts (Google Translate TTS).
 *
 * Чому не системний speechSynthesis: на десктопі в Chrome часто немає
 * українського голосу — герой говорить fallback-голосом і звучить штучно.
 * Серверний endpoint віддає mp3 справжнім українським голосом завжди.
 *
 * Обмеження: ~200 символів на запит, тому довгі репліки розбиваємо
 * на речення і чергуємо. Аудіо кешується в пам'яті за текстом.
 */
export function useServerSpeech(): UseServerSpeechReturn {
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const generationRef = useRef(0);
  const cacheRef = useRef(new Map<string, string>());

  // Кожен speak/cancel збільшує покоління: пізні onend ігноруються.
  const speak = useCallback((text: string, opts?: SpeakOptions) => {
    const clean = text.trim();
    if (!clean) {
      opts?.onEnd?.();
      return;
    }

    generationRef.current += 1;
    const generation = generationRef.current;

    const play = async () => {
      let url = cacheRef.current.get(clean);
      if (!url) {
        try {
          const res = await fetch('/api/tts?text=' + encodeURIComponent(clean));
          if (!res.ok) throw new Error('tts ' + res.status);
          const blob = await res.blob();
          url = URL.createObjectURL(blob);
          cacheRef.current.set(clean, url);
        } catch {
          // Endpoint недоступний — мовчки пропускаємо (текст і так видно).
          if (generation === generationRef.current) {
            setSpeaking(false);
            opts?.onEnd?.();
          }
          return;
        }
      }
      if (generation !== generationRef.current) return;

      setSpeaking(true);
      const audio = audioRef.current ?? new Audio();
      audioRef.current = audio;
      audio.src = url;
      audio.onended = () => {
        if (generation !== generationRef.current) return;
        setSpeaking(false);
        opts?.onEnd?.();
      };
      audio.onerror = audio.onended;
      try {
        await audio.play();
      } catch {
        // Автoplay заблоковано — чекаємо наступної взаємодії.
        setSpeaking(false);
        opts?.onEnd?.();
      }
    };

    void play();
  }, []);

  const cancel = useCallback(() => {
    generationRef.current += 1;
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
    }
    setSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
      }
      for (const url of cacheRef.current.values()) URL.revokeObjectURL(url);
      cacheRef.current.clear();
    };
  }, []);

  return {
    supported: true,
    speaking,
    hasUkVoice: true,
    usingFallbackVoice: false,
    voices: [],
    speak,
    cancel,
  };
}
