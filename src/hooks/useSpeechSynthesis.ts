import { useCallback, useEffect, useRef, useState } from 'react';

interface UseSpeechSynthesisReturn {
  supported: boolean;                    // чи є window.speechSynthesis
  speaking: boolean;                     // чи говорить зараз
  hasUkVoice: boolean;                   // чи є в системі український голос
  voices: SpeechSynthesisVoice[];        // доступні голоси
  speak: (text: string, opts?: { lang?: string; rate?: number; pitch?: number; onEnd?: () => void }) => void;
  cancel: () => void;
}

/** Вибрати голос: точний uk-UA → будь-який uk* → undefined (без fallback на іншомовний). */
function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  return (
    voices.find((v) => v.lang === 'uk-UA') ??
    voices.find((v) => v.lang.startsWith('uk'))
  );
}

export function useSpeechSynthesis(): UseSpeechSynthesisReturn {
  const [supported] = useState<boolean>(() => typeof window !== 'undefined' && 'speechSynthesis' in window);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);

  // Чи є в системі український голос (для UI-нотатки).
  const hasUkVoice = voices.some((v) => v.lang.toLowerCase().startsWith('uk'));

  // Тримати свіжий список голосів для speak().
  useEffect(() => {
    voicesRef.current = voices;
  }, [voices]);

  useEffect(() => {
    if (!supported) return;

    const updateVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      voicesRef.current = list;
    };

    // Chromium повертає [] на першому виклику → слухати voiceschanged.
    updateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', updateVoices);

    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  const speak = useCallback(
    (text: string, opts?: { lang?: string; rate?: number; pitch?: number; onEnd?: () => void }) => {
      if (!supported) { opts?.onEnd?.(); return; }
      if (!text.trim()) { opts?.onEnd?.(); return; }

      // Немає українського голосу — мовчимо, а не озвучуємо іншою мовою.
      const voice = pickVoice(voicesRef.current);
      if (!voice) { opts?.onEnd?.(); return; }

      const synth = window.speechSynthesis;
      synth.cancel(); // не чергувати репліки

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = opts?.lang ?? 'uk-UA';
      utterance.rate = opts?.rate ?? 0.95;
      utterance.pitch = opts?.pitch ?? 1.05;
      utterance.voice = voice;

      utterance.onstart = () => setSpeaking(true);
      const finish = () => {
        setSpeaking(false);
        opts?.onEnd?.();
      };
      utterance.onend = finish;
      utterance.onerror = finish;

      synth.speak(utterance);
    },
    [supported]
  );

  const cancel = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [supported]);

  return { supported, speaking, hasUkVoice, voices, speak, cancel };
}
