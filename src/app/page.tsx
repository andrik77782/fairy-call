'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CHARACTERS, Character } from '../data/characters';
import { Sparkles, Phone, PhoneCall, ShieldCheck, Gift, Heart, Send, CheckCircle2, Volume2, Video, Mic, Square } from 'lucide-react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useSpeechSynthesis } from '../hooks/useSpeechSynthesis';
import { useLlmDialogue, LlmMessage } from '../hooks/useLlmDialogue';

/**
 * Ім'я дитини потрапляє в greeting героя (і далі — в історію як assistant).
 * Тому на клієнті робимо те саме, що сервер: перше слово, без пунктуації.
 */
function safeChildName(value: string): string {
  const firstWord = value
    .replace(/[^\p{L}\p{M}'’\- ]/gu, ' ')
    .trim()
    .split(/\s+/)[0];
  return (firstWord ?? '').slice(0, 40);
}

export default function Home() {
  const [selectedChar, setSelectedChar] = useState<Character>(CHARACTERS[0]);
  const [childName, setChildName] = useState('');
  const [childAge, setChildAge] = useState('7');
  const [parentContact, setParentContact] = useState('');
  const [contactType, setContactType] = useState<'telegram' | 'email'>('telegram');
  const [consent, setConsent] = useState(false);
  const [step, setStep] = useState<'config' | 'simulating' | 'success'>('config');
  const [simState, setSimState] = useState<'ringing' | 'connected' | 'asking' | 'done'>('ringing');
  const [dialogueLog, setDialogueLog] = useState<{ sender: string; text: string }[]>([]);
  const [simulatedGift, setSimulatedGift] = useState('');

  const speech = useSpeechRecognition((transcript) => setSimulatedGift(transcript));
  const tts = useSpeechSynthesis();
  const llm = useLlmDialogue();
  const timersRef = useRef<(ReturnType<typeof setTimeout>)[]>([]);

  // TTS-черга: репліки героя не обривають одна одну, а чергуються.
  const queueRef = useRef<string[]>([]);
  const speakingRef = useRef(false);
  // Текст, що вже пішов у чергу/прозвучав — щоб не ставити речення двічі.
  const spokenRef = useRef('');
  // Fallback-репліка озвучується лише один раз за один ask.
  const fallbackSpokenRef = useRef(false);

  // TTS-функції тримаємо в ref: ідентичність speak/cancel не має бути
  // умовою запуску черги (інакше ефект може запустити її вдруге).
  const speakRef = useRef(tts.speak);
  const cancelRef = useRef(tts.cancel);
  useEffect(() => {
    speakRef.current = tts.speak;
    cancelRef.current = tts.cancel;
  }, [tts.speak, tts.cancel]);

  // Взяти наступне речення з черги й говорити; після onend — наступне.
  const pumpQueue = useCallback(function pump(): void {
    if (speakingRef.current) return;
    const next = queueRef.current.shift();
    if (next === undefined) return;
    speakingRef.current = true;
    speakRef.current(next, {
      onEnd: () => {
        speakingRef.current = false;
        pump();
      },
    });
  }, []);

  // Розбити текст на речення й додати в чергу тільки нові.
  const enqueueSentences = useCallback((text: string) => {
    const spoken = spokenRef.current;
    let rest: string;
    if (text.startsWith(spoken)) {
      rest = text.slice(spoken.length);
    } else if (spoken.startsWith(text)) {
      // Відповідь обрізали (finish_reason=length) — нічого нового немає.
      spokenRef.current = text;
      return;
    } else {
      // Розбіжність (новий ask) — починаємо з нуля.
      spokenRef.current = '';
      rest = text;
    }
    const matches = rest.match(/[^.!?]*[.!?]+(?:\s|$)/g) ?? [];
    for (const sentence of matches) {
      queueRef.current.push(sentence);
      spokenRef.current += sentence;
    }
  }, []);

  // Скинути чергу і вже озвучене (новий ask — reply починається з нуля).
  const resetSpeechQueue = useCallback(() => {
    queueRef.current = [];
    speakingRef.current = false;
    spokenRef.current = '';
    fallbackSpokenRef.current = false;
    cancelRef.current();
  }, []);

  // Баг D: нова репліка героя (привітання/питання) — лише додає в чергу,
  // тож привітання договорить, а питання зачекає у черзі.
  useEffect(() => {
    if (dialogueLog.length === 0) return;
    const last = dialogueLog[dialogueLog.length - 1];
    enqueueSentences(last.text);
    pumpQueue();
  }, [dialogueLog, enqueueSentences, pumpQueue]);

  // Авто-озвучення живої LLM-відповіді: завершені речення — у чергу.
  useEffect(() => {
    if (!llm.reply) return;
    const spoken = spokenRef.current;
    // Новий ask (розбіжність) — скидаємо чергу. Обрізання відповіді
    // (spoken.startsWith(reply)) скидання не потребує.
    if (!llm.reply.startsWith(spoken) && !spoken.startsWith(llm.reply)) {
      resetSpeechQueue();
    }
    enqueueSentences(llm.reply);
    pumpQueue();
  }, [llm.reply, enqueueSentences, pumpQueue, resetSpeechQueue]);

  // Хвіст без розділового знака: коли LLM добігла кінця — домовляємо остаток.
  const wasLoadingRef = useRef(false);
  useEffect(() => {
    if (llm.loading) {
      wasLoadingRef.current = true;
      return;
    }
    if (!wasLoadingRef.current) return;
    wasLoadingRef.current = false;
    if (!llm.reply) return;
    const spoken = spokenRef.current;
    let rest = '';
    if (llm.reply.startsWith(spoken)) rest = llm.reply.slice(spoken.length).trim();
    else if (!spoken.startsWith(llm.reply)) rest = llm.reply.trim();
    if (!rest) return;
    queueRef.current.push(rest);
    spokenRef.current = llm.reply;
    pumpQueue();
  }, [llm.loading, llm.reply, pumpQueue]);

  // Баг C: LLM недоступна — озвучити шаблонну репліку героя (один раз за ask).
  useEffect(() => {
    if (!llm.error || llm.reply) return;
    if (fallbackSpokenRef.current) return;
    if (speakingRef.current || queueRef.current.length > 0) return;
    const last = dialogueLog[dialogueLog.length - 1];
    if (!last) return;
    if (spokenRef.current.includes(last.text)) return;
    fallbackSpokenRef.current = true;
    queueRef.current.push(last.text);
    pumpQueue();
  }, [llm.error, llm.reply, dialogueLog, pumpQueue]);

  const handleStartCall = (e: React.FormEvent) => {
    e.preventDefault();
    if (!childName.trim() || !parentContact.trim()) {
      alert('Будь ласка, заповніть ім\'я дитини та контакти батьків!');
      return;
    }
    if (!consent) {
      alert('Підтвердіть згоду батьків, щоб почати дзвінок.');
      return;
    }
    setStep('simulating');
    setSimState('ringing');

    timersRef.current.push(setTimeout(() => {
      setSimState('connected');
      setDialogueLog([
        { sender: selectedChar.name, text: selectedChar.greeting.replaceAll('{name}', safeChildName(childName) || 'друже') }
      ]);
    }, 3000));

    timersRef.current.push(setTimeout(() => {
      setSimState('asking');
      setDialogueLog(prev => [
        ...prev,
        { sender: selectedChar.name, text: `Скажи мені по секрету, ${safeChildName(childName) || 'друже'}, який подарунок ти найбільше хочеш знайти під ялинкою у цьому році?` }
      ]);
    }, 7000));
  };

  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  const handleFinishSimulation = () => {
    if (speech.listening) {
      speech.stop();
    }
    clearTimers();
    tts.cancel();
    resetSpeechQueue();
    llm.reset();
    if (!simulatedGift.trim()) {
      setSimulatedGift('Бажання не записано');
    }
    setStep('success');
  };

  return (
    <main className="min-h-screen bg-linear-to-b from-christmas-dark via-[#112240] to-[#1E3A8A] text-white font-sans selection:bg-christmas-gold selection:text-christmas-dark">
      <header className="border-b border-blue-900/50 bg-[#0A192F]/80 backdrop-blur sticky top-0 z-50 px-4 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-3xl animate-bounce">🎄</span>
            <h1 className="text-2xl font-black bg-gradient-to-r from-christmas-gold via-white to-christmas-gold bg-clip-text text-transparent">
              Казковий Дзвінок
            </h1>
          </div>
          <div className="hidden md:flex items-center space-x-6 text-sm text-christmas-frost">
            <span className="flex items-center gap-1"><Sparkles className="w-4 h-4 text-christmas-gold" /> Магія Нового Року</span>
            <span className="flex items-center gap-1"><ShieldCheck className="w-4 h-4 text-emerald-400" /> Безпечно для дітей</span>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 py-8">
        {step === 'config' && (
          <div className="space-y-8 animate-fade-in">
            <div className="text-center space-y-3">
              <div className="inline-block bg-christmas-gold/10 border border-christmas-gold/30 rounded-full px-4 py-1 text-christmas-gold text-sm font-semibold">
                ✨ Дізнайся заповітне бажання дитини без зайвих запитань
              </div>
              <h2 className="text-4xl md:text-5xl font-extrabold tracking-tight">
                Замовте дзвінок казкового героя
              </h2>
              <p className="text-gray-300 max-w-2xl mx-auto text-lg">
                Оберіть улюбленого героя, налаштуйте персональне запрошення та отримайте звіт про те, що дитина загадала під ялинку!
              </p>
            </div>

            <div className="space-y-4">
              <h3 className="text-xl font-bold text-christmas-gold flex items-center gap-2">
                <span>1.</span> Оберіть персонажа для дзвінка:
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {CHARACTERS.map((char) => (
                  <div
                    key={char.id}
                    onClick={() => setSelectedChar(char)}
                    className={`cursor-pointer rounded-2xl p-5 transition-all duration-300 border-2 relative overflow-hidden flex flex-col justify-between ${
                      selectedChar.id === char.id
                        ? 'border-christmas-gold bg-gradient-to-br ' + char.color + ' shadow-2xl scale-[1.02]'
                        : 'border-blue-900/60 bg-blue-950/40 hover:border-blue-700 hover:bg-blue-900/30'
                    }`}
                  >
                    <div className="absolute top-3 right-3 text-xs px-2.5 py-1 rounded-full bg-black/30 backdrop-blur text-christmas-gold font-medium">
                      {char.badge}
                    </div>
                    <div>
                      <div className="text-4xl mb-3">{char.avatar}</div>
                      <h4 className="text-xl font-bold">{char.name}</h4>
                      <p className="text-xs text-christmas-gold font-semibold uppercase tracking-wider mb-2">{char.templateName}</p>
                      <p className="text-sm text-gray-200/90">{char.description}</p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-xs">
                      <span className="text-gray-300">Шаблон розмови</span>
                      <span className="font-bold underline">{selectedChar.id === char.id ? 'Обрано ✓' : 'Обрати'}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-blue-950/60 border border-blue-900/60 rounded-3xl p-6 md:p-8 backdrop-blur space-y-6 shadow-xl">
              <h3 className="text-xl font-bold text-christmas-gold flex items-center gap-2">
                <span>2.</span> Дані для персоналізації дзвінка:
              </h3>

              <form onSubmit={handleStartCall} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-200">Ім'я дитини:</label>
                    <input
                      type="text"
                      placeholder="Наприклад: Софійка або Максимко"
                      value={childName}
                      onChange={(e) => setChildName(e.target.value)}
                      maxLength={40}
                      className="w-full bg-blue-900/40 border border-blue-700/50 rounded-xl px-4 py-3 text-white placeholder-gray-400 focus:outline-none focus:border-christmas-gold transition"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-gray-200">Вік дитини:</label>
                    <select
                      value={childAge}
                      onChange={(e) => setChildAge(e.target.value)}
                      className="w-full bg-blue-900/40 border border-blue-700/50 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-christmas-gold transition"
                    >
                      {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(age => (
                        <option key={age} value={age} className="bg-blue-950 text-white">{age} років</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <div className="flex justify-between items-center">
                      <label className="text-sm font-medium text-gray-200">Куди надіслати результат (що замовила дитина):</label>
                      <div className="flex gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setContactType('telegram')}
                          className={`px-3 py-1 rounded-lg transition ${contactType === 'telegram' ? 'bg-christmas-gold text-christmas-dark font-bold' : 'bg-blue-900/50 text-gray-300'}`}
                        >
                          Telegram
                        </button>
                        <button
                          type="button"
                          onClick={() => setContactType('email')}
                          className={`px-3 py-1 rounded-lg transition ${contactType === 'email' ? 'bg-christmas-gold text-christmas-dark font-bold' : 'bg-blue-900/50 text-gray-300'}`}
                        >
                          Email
                        </button>
                      </div>
                    </div>
                    <input
                      type={contactType === 'email' ? 'email' : 'text'}
                      placeholder={contactType === 'telegram' ? '@username або телефон' : 'parent@gmail.com'}
                      value={parentContact}
                      onChange={(e) => setParentContact(e.target.value)}
                      className="w-full bg-blue-900/40 border border-blue-700/50 rounded-xl px-4 py-3 text-white placeholder-gray-400 focus:outline-none focus:border-christmas-gold transition"
                      required
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <div className="p-3 bg-blue-900/30 rounded-xl border border-blue-800/40 text-xs text-gray-300 flex items-center gap-2">
                      <Gift className="w-5 h-5 text-christmas-gold shrink-0" />
                      <span>Звіт формується лише на цьому екрані: ми його не надсилаємо і не зберігаємо.</span>
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-3 text-sm text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 w-4 h-4 shrink-0 accent-christmas-gold"
                  />
                  <span>
                    Згоден(-на), що: розпізнавання мовлення виконує браузерний сервіс
                    (у Chrome — сервери Google, в інших браузерах — їхні постачальники)
                    і передає аудіо назовні; ім’я, вік і текст бажання дитини надсилаються
                    на LLM-сервер (наш тунель або зовнішній API), щоб герой відповів, і ми
                    не зберігаємо їх у себе — зовнішній провайдер обробляє текст за своїми
                    правилами; звіт формується лише на цьому екрані й нікуди не надсилається.
                    Деталі —{' '}
                    <a
                      href="./privacy.html"
                      target="_blank"
                      rel="noreferrer"
                      className="text-christmas-gold underline decoration-dotted underline-offset-2 hover:opacity-80"
                    >
                      політика конфіденційності
                    </a>
                    .
                  </span>
                </label>

                <button
                  type="submit"
                  className="w-full py-4 bg-gradient-to-r from-red-600 via-christmas-gold to-amber-500 text-christmas-dark font-extrabold text-lg rounded-2xl shadow-xl hover:opacity-95 transition transform hover:scale-[1.01] flex items-center justify-center gap-3 cursor-pointer"
                >
                  <PhoneCall className="w-6 h-6 animate-pulse" />
                  <span>Почати інтерактивний дзвінок з героєм ({selectedChar.name})</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {step === 'simulating' && (
          <div className="max-w-2xl mx-auto bg-blue-950/90 border border-blue-800 rounded-3xl p-6 md:p-10 shadow-2xl text-center space-y-8 animate-fade-in">
            <div className="flex justify-between items-center text-xs text-christmas-gold uppercase tracking-widest border-b border-blue-900 pb-3">
              <span>Симуляція дзвінка</span>
              <span>Герой: {selectedChar.name}</span>
            </div>

            {simState === 'ringing' && (
              <div className="py-12 space-y-6">
                <div className="relative w-32 h-32 mx-auto flex items-center justify-center">
                  <div className="absolute inset-0 rounded-full bg-christmas-gold/20 animate-ping"></div>
                  <div className="absolute -inset-4 rounded-full bg-red-600/10 animate-pulse"></div>
                  <div className="w-28 h-28 rounded-full bg-gradient-to-br from-red-600 to-christmas-gold flex items-center justify-center text-5xl shadow-2xl relative z-10">
                    {selectedChar.avatar}
                  </div>
                </div>
                <div className="space-y-2">
                  <h3 className="text-2xl font-bold">З'єднання з резиденцією героя...</h3>
                  <p className="text-gray-300 text-sm">Передаємо магічний виклик для {childName} ({childAge} років)</p>
                </div>
              </div>
            )}

            {(simState === 'connected' || simState === 'asking') && (
              <div className="space-y-6">
                <div className="flex items-center justify-between bg-blue-900/40 p-4 rounded-2xl border border-blue-800">
                  <div className="flex items-center gap-3">
                    <div className="w-14 h-14 rounded-full bg-christmas-gold/20 flex items-center justify-center text-3xl">
                      {selectedChar.avatar}
                    </div>
                    <div className="text-left">
                      <h4 className="font-bold text-lg">{selectedChar.name}</h4>
                      <p className="text-xs text-emerald-400 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> Розмова наживо (HD Звук)
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {tts.supported && (
                      <div className="flex flex-col items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const last = dialogueLog[dialogueLog.length - 1];
                            if (!last) return;
                            resetSpeechQueue();
                            queueRef.current.push(last.text);
                            spokenRef.current = last.text;
                            pumpQueue();
                          }}
                          title="Повторити"
                          className={`p-2 bg-blue-900 rounded-xl transition cursor-pointer ${
                            tts.speaking ? 'text-christmas-gold animate-pulse' : 'text-christmas-gold/70 hover:text-christmas-gold'
                          }`}
                        >
                          <Volume2 className="w-5 h-5" />
                        </button>

                      </div>
                    )}
                    <span className="p-2 bg-blue-900 rounded-xl text-christmas-gold"><Video className="w-5 h-5" /></span>
                  </div>
                </div>

                <div className="bg-blue-900/20 rounded-2xl p-4 h-64 overflow-y-auto space-y-3 text-left border border-blue-900/50">
                  {dialogueLog.map((log, idx) => (
                    <div key={idx} className="p-3 rounded-xl bg-blue-900/40 border border-blue-800/40 text-sm space-y-1">
                      <span className="text-xs font-bold text-christmas-gold">{log.sender}:</span>
                      <p className="text-gray-100">{log.text}</p>
                    </div>
                  ))}
                  {simState === 'asking' && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 animate-pulse">
                      ⏳ Герой слухає відповідь дитини...
                    </div>
                  )}
                </div>

                {tts.supported && (!tts.hasUkVoice || tts.usingFallbackVoice) && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-xs text-amber-200 space-y-2 text-left">
                    <p>
                      <strong>Немає українського голосу в цьому браузері.</strong>{' '}
                      {tts.usingFallbackVoice
                        ? 'Герой говорить резервним голосом — можливо, з іншою вимовою.'
                        : 'Герой може мовчати, але весь текст відповіді завжди видно на екрані.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const last = dialogueLog[dialogueLog.length - 1];
                        if (!last) return;
                        // Через ту саму чергу, щоб speakingRef не розсинхронізувався.
                        resetSpeechQueue();
                        queueRef.current.push(last.text);
                        spokenRef.current = last.text;
                        pumpQueue();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-semibold cursor-pointer"
                    >
                      Спробувати озвучити ще раз
                    </button>
                  </div>
                )}

                {(simState === 'connected' || simState === 'asking') && (
                  <div className="p-4 bg-blue-900/30 rounded-2xl border border-blue-800/60 space-y-3 text-left">
                    <label className="text-xs font-semibold text-christmas-gold uppercase tracking-wider">
                      Що каже дитина у відповідь герою:
                    </label>
                    <div className="flex gap-2 items-stretch">
                      <input
                        type="text"
                        placeholder="Наприклад: Хочу робота-трансформера та набір LEGO"
                        value={simulatedGift}
                        onChange={(e) => setSimulatedGift(e.target.value)}
                        className="flex-1 bg-blue-950 border border-blue-700 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-christmas-gold"
                      />
                      {speech.supported && (
                        <button
                          type="button"
                          onClick={speech.listening ? speech.stop : speech.start}
                          title={speech.listening ? "Зупинити запис" : "Сказати бажання вголос"}
                          className={`shrink-0 px-4 rounded-xl flex items-center justify-center transition cursor-pointer ${
                            speech.listening
                              ? "bg-red-500 animate-pulse text-white shadow-lg"
                              : "bg-emerald-600 hover:bg-emerald-500 text-white"
                          }`}
                        >
                          {speech.listening ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={llm.loading}
                        onClick={() => {
                          // Історія розмови: репліки героя → assistant, бажання дитини → user.
                          // Клієнт передає лише id героя, ім'я, вік і репліки.
                          // Системний промпт і SAFETY_RULES будує сервер.
                          const history: LlmMessage[] = [
                            ...dialogueLog.map((log) => ({ role: 'assistant' as const, content: log.text })),
                            { role: 'user', content: simulatedGift.trim() || '(мовчить)' },
                          ];
                          resetSpeechQueue();
                          llm.ask({
                            characterId: selectedChar.id,
                            childName: safeChildName(childName),
                            childAge,
                            messages: history,
                          });
                        }}
                        className={
                          llm.loading
                            ? 'shrink-0 px-4 rounded-xl flex items-center justify-center gap-2 bg-blue-900 text-gray-400 cursor-pointer'
                            : 'shrink-0 px-4 rounded-xl flex items-center justify-center gap-2 bg-christmas-gold hover:opacity-90 text-christmas-dark font-bold cursor-pointer'
                        }
                      >
                        <Sparkles className="w-5 h-5" />
                        <span>Розкажи герою</span>
                      </button>
                    </div>
                    <p className="text-[10px] text-gray-400">
                      Мову розпізнає Chrome; аудіо надходить на сервери Google.
                    </p>
                    {(llm.loading || llm.reply || llm.error) && (
                      <div className="p-3 rounded-xl bg-christmas-gold/10 border border-christmas-gold/30">
                        {llm.loading ? (
                          <p className="text-sm text-christmas-gold animate-pulse">Герой обдумує...</p>
                        ) : (
                          <>
                            {llm.reply && (
                              <div>
                                <span className="text-xs font-bold text-christmas-gold">{selectedChar.name} відповідає:</span>
                                <p className="text-sm text-gray-100 mt-1">{llm.reply}</p>
                              </div>
                            )}
                            {llm.error && (
                              <p className="text-xs text-gray-400 mt-1">
                                {llm.error} — лишаємо шаблонну відповідь героя вище.
                              </p>
                            )}
                          </>
                        )}
                      </div>
                    )}
                    <button
                      onClick={handleFinishSimulation}
                      className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl transition shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CheckCircle2 className="w-5 h-5" />
                      <span>Завершити розмову та передати бажання батькам</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {step === 'success' && (
          <div className="max-w-2xl mx-auto bg-blue-950/90 border border-blue-800 rounded-3xl p-8 md:p-12 shadow-2xl text-center space-y-6 animate-fade-in">
            <div className="w-20 h-20 bg-emerald-500/20 border-2 border-emerald-400 rounded-full flex items-center justify-center mx-auto text-emerald-400 text-4xl shadow-xl">
              ✓
            </div>
            <div className="space-y-2">
              <h3 className="text-3xl font-black text-christmas-gold">Місія виконана!</h3>
              <p className="text-gray-300">
                Дзвінок від <span className="text-white font-bold">{selectedChar.name}</span> для <span className="text-white font-bold">{childName}</span> успішно завершено!
              </p>
            </div>

            <div className="bg-blue-900/40 border border-blue-800 rounded-2xl p-6 text-left space-y-4">
              <h4 className="text-sm font-bold text-christmas-gold uppercase tracking-wider flex items-center gap-2">
                <Gift className="w-4 h-4" /> Таємний звіт для батьків ({parentContact}):
              </h4>
              <div className="bg-blue-950 p-4 rounded-xl border border-blue-900 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-400">Дитина:</span>
                  <span className="font-bold">{childName} ({childAge} р.)</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-400">Персонаж:</span>
                  <span className="font-bold">{selectedChar.name}</span>
                </div>
                <div className="pt-2 border-t border-blue-900">
                  <span className="text-xs text-christmas-gold block mb-1">Що дитина загадала у розмові:</span>
                  <p className="text-lg font-extrabold text-emerald-300 bg-emerald-950/40 p-3 rounded-lg border border-emerald-800/50">
                    "{simulatedGift}"
                  </p>
                </div>
              </div>
              <p className="text-xs text-gray-400 text-center">
                Запам'ятайте це бажання або зробіть скриншот 🎁
              </p>
            </div>

            <button
              onClick={() => { clearTimers(); tts.cancel(); resetSpeechQueue(); setStep('config'); setSimulatedGift(''); setChildName(''); setDialogueLog([]); setConsent(false); }}
              className="px-8 py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl transition shadow-lg cursor-pointer"
            >
              Створити новий дзвінок
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
