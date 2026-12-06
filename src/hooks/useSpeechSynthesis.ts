import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeakOptions {
  lang?: string;
  rate?: number;
  pitch?: number;
  onEnd?: () => void;
}

interface UseSpeechSynthesisReturn {
  supported: boolean;                    // чи є window.speechSynthesis
  speaking: boolean;                     // чи говорить зараз
  hasUkVoice: boolean;                   // чи є в системі український голос
  usingFallbackVoice: boolean;           // чи довелося взяти голос іншої мови
  voices: SpeechSynthesisVoice[];        // доступні голоси
  speak: (text: string, opts?: SpeakOptions) => void;
  cancel: () => void;
}

/** Вибрати український голос: точний uk-UA → будь-який uk*. */
function pickUkVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  return (
    voices.find((voice) => voice.lang === 'uk-UA') ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith('uk'))
  );
}

/** Резервний голос, якщо українського немає: системний default → перший доступний. */
function pickFallbackVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  return voices.find((voice) => voice.default) ?? voices[0];
}

export function useSpeechSynthesis(): UseSpeechSynthesisReturn {
  const [supported] = useState<boolean>(() => typeof window !== 'undefined' && 'speechSynthesis' in window);
  const supportedRef = useRef(supported);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [usingFallbackVoice, setUsingFallbackVoice] = useState(false);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  // Кожен speak/cancel збільшує покоління: пізні onend/onerror старої репліки ігноруються.
  const generationRef = useRef(0);

  // Чи є в системі український голос (для UI-попередження).
  const hasUkVoice = voices.some((voice) => voice.lang.toLowerCase().startsWith('uk'));

  useEffect(() => {
    supportedRef.current = supported;
  }, [supported]);

  // Якщо український голос з'явився пізніше — знімаємо позначку fallback.
  useEffect(() => {
    if (hasUkVoice) setUsingFallbackVoice(false);
  }, [hasUkVoice]);

  useEffect(() => {
    if (!supported) return;

    const updateVoices = () => {
      const list = window.speechSynthesis.getVoices();
      voicesRef.current = list;
      setVoices(list);
    };

    // Chromium повертає [] на першому виклику → слухати voiceschanged.
    updateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', updateVoices);

    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      generationRef.current += 1;
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  const speak = useCallback((text: string, opts?: SpeakOptions) => {
    if (!supportedRef.current) {
      opts?.onEnd?.();
      return;
    }
    const clean = text.trim();
    if (!clean) {
      opts?.onEnd?.();
      return;
    }

    const synth = window.speechSynthesis;

    // На мобільних голоси часто з'являються лише після першої взаємодії.
    if (voicesRef.current.length === 0) {
      const list = synth.getVoices();
      if (list.length > 0) {
        voicesRef.current = list;
        setVoices(list);
      }
    }

    let voice = pickUkVoice(voicesRef.current);
    let fallback = false;
    if (!voice) {
      voice = pickFallbackVoice(voicesRef.current);
      fallback = Boolean(voice);
    }

    generationRef.current += 1;
    const generation = generationRef.current;

    // Не чергувати репліки: попередня скасовується, її onend ігнорується.
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = opts?.lang ?? 'uk-UA';
    utterance.rate = opts?.rate ?? 0.95;
    utterance.pitch = opts?.pitch ?? 1.05;
    if (voice) utterance.voice = voice;

    let finished = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (watchdog) clearTimeout(watchdog);
      if (generation !== generationRef.current) return;
      setSpeaking(false);
      opts?.onEnd?.();
    };

    utterance.onstart = () => {
      if (generation !== generationRef.current) return;
      setSpeaking(true);
      if (fallback) setUsingFallbackVoice(true);
    };
    utterance.onend = finish;
    utterance.onerror = finish;

    // Якщо браузер загубив onend (буває на мобільних) — не тримаємо чергу вічно.
    const watchdogMs = Math.min(60_000, Math.max(15_000, clean.length * 180));
    watchdog = setTimeout(finish, watchdogMs);

    try {
      synth.speak(utterance);
    } catch {
      // Деякі браузери кидають синхронно — не залишаємо чергу заблокованою.
      finish();
    }
  }, []);

  const cancel = useCallback(() => {
    generationRef.current += 1;
    if (supportedRef.current) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  return { supported, speaking, hasUkVoice, usingFallbackVoice, voices, speak, cancel };
}
