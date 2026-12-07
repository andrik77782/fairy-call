import React, { useCallback, useEffect, useRef, useState, FormEvent } from 'react';
import { CHARACTERS, Character } from '../data/characters';
import { Sparkles, Phone, PhoneCall, ShieldCheck, Gift, Heart, Volume2, Video, Mic, Square, Snowflake } from 'lucide-react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useServerSpeech } from '../hooks/useServerSpeech';
import { useLlmDialogue, LlmMessage } from '../hooks/useLlmDialogue';

const IMG_HEART = 'https://tryjuice.ai/api/photos/906f1740-f3d2-4b14-9c20-7d92946e505e/0.webp';
const IMG_HAT = 'https://tryjuice.ai/api/photos/906f1740-f3d2-4b14-9c20-7d92946e505e/1.webp';
const IMG_PHONE_GIRL = 'https://tryjuice.ai/api/photos/906f1740-f3d2-4b14-9c20-7d92946e505e/2.jpg';
const IMG_PORTRAIT_GIRL = 'https://tryjuice.ai/api/photos/906f1740-f3d2-4b14-9c20-7d92946e505e/3.jpg';
const IMG_HEART_SMALL = 'https://tryjuice.ai/api/photos/906f1740-f3d2-4b14-9c20-7d92946e505e/4.webp';

function safeChildName(value: string): string {
  const firstWord = value
    .replace(/[^\p{L}\p{M}'’\- ]/gu, ' ')
    .trim()
    .split(/\s+/)[0];
  return (firstWord ?? '').slice(0, 40);
}

/** Scroll-reveal: додає .is-visible, коли секція з'являється на екрані. */
function useReveal() {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      el.classList.add('is-visible');
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.18 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}

export default function Home() {
  const [selectedChar, setSelectedChar] = useState<Character>(CHARACTERS[0]);
  const [childName, setChildName] = useState('');
  const [childAge, setChildAge] = useState('7');
  const [parentContact, setParentContact] = useState('');
  const [contactType, setContactType] = useState<'telegram' | 'email'>('telegram');
  const [consent, setConsent] = useState(false);
  const [step, setStep] = useState<'config' | 'simulating' | 'success'>('config');
  const [simState, setSimState] = useState<'ringing' | 'connected' | 'asking'>('ringing');
  const [dialogueLog, setDialogueLog] = useState<{ sender: string; text: string }[]>([]);
  const [simulatedGift, setSimulatedGift] = useState('');

  // Форма зворотного зв'язку / пропозицій
  const [fbKind, setFbKind] = useState<'feedback' | 'idea'>('feedback');
  const [fbName, setFbName] = useState('');
  const [fbContact, setFbContact] = useState('');
  const [fbMessage, setFbMessage] = useState('');
  const [fbState, setFbState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const handleFeedbackSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!fbMessage.trim()) return;
    setFbState('sending');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          kind: fbKind,
          name: fbName.trim(),
          contact: fbContact.trim(),
          message: fbMessage.trim(),
        }).toString(),
      });
      setFbState(res.ok ? 'sent' : 'error');
      if (res.ok) {
        setFbName('');
        setFbContact('');
        setFbMessage('');
      }
    } catch {
      setFbState('error');
    }
  };

  const speech = useSpeechRecognition((transcript) => setSimulatedGift(transcript));
  const tts = useServerSpeech();
  const llm = useLlmDialogue();
  const timersRef = useRef<(ReturnType<typeof setTimeout>)[]>([]);

  const showcaseRef = useReveal();
  const bannerRef = useReveal();

  const queueRef = useRef<string[]>([]);
  const speakingRef = useRef(false);
  const spokenRef = useRef('');
  const fallbackSpokenRef = useRef(false);

  const speakRef = useRef(tts.speak);
  const cancelRef = useRef(tts.cancel);
  useEffect(() => {
    speakRef.current = tts.speak;
    cancelRef.current = tts.cancel;
  }, [tts.speak, tts.cancel]);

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

  const enqueueSentences = useCallback((text: string) => {
    const spoken = spokenRef.current;
    let rest: string;
    if (text.startsWith(spoken)) {
      rest = text.slice(spoken.length);
    } else if (spoken.startsWith(text)) {
      spokenRef.current = text;
      return;
    } else {
      spokenRef.current = '';
      rest = text;
    }
    const matches = rest.match(/[^.!?]*[.!?]+(?:\s|$)/g) ?? [];
    for (const sentence of matches) {
      // Серверний TTS приймає ~200 символів за раз: довгі речення ділимо.
      const parts = sentence.match(/[\s\S]{1,180}(?:\s|$)|[\s\S]{1,180}/g) ?? [sentence];
      for (const part of parts) {
        queueRef.current.push(part);
        spokenRef.current += part;
      }
    }
  }, []);

  const resetSpeechQueue = useCallback(() => {
    queueRef.current = [];
    speakingRef.current = false;
    spokenRef.current = '';
    fallbackSpokenRef.current = false;
    cancelRef.current();
  }, []);

  useEffect(() => {
    if (dialogueLog.length === 0) return;
    const last = dialogueLog[dialogueLog.length - 1];
    enqueueSentences(last.text);
    pumpQueue();
  }, [dialogueLog, enqueueSentences, pumpQueue]);

  useEffect(() => {
    if (!llm.reply) return;
    const spoken = spokenRef.current;
    if (!llm.reply.startsWith(spoken) && !spoken.startsWith(llm.reply)) {
      resetSpeechQueue();
    }
    enqueueSentences(llm.reply);
    pumpQueue();
  }, [llm.reply, enqueueSentences, pumpQueue, resetSpeechQueue]);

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
        { sender: selectedChar.name, text: selectedChar.greeting.replaceAll('{name}', safeChildName(childName) || 'друже') },
      ]);
    }, 3000));

    timersRef.current.push(setTimeout(() => {
      setSimState('asking');
      setDialogueLog((prev) => [
        ...prev,
        { sender: selectedChar.name, text: `Скажи мені по секрету, ${safeChildName(childName) || 'друже'}, який подарунок ти найбільше хочеш знайти під ялинкою у цьому році?` },
      ]);
    }, 7000));
  };

  const clearTimers = () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
  };

  const handleFinishSimulation = () => {
    if (speech.listening) speech.stop();
    clearTimers();
    tts.cancel();
    resetSpeechQueue();
    llm.reset();
    if (!simulatedGift.trim()) setSimulatedGift('Бажання не записано');
    setStep('success');
  };

  const replayLast = () => {
    const last = dialogueLog[dialogueLog.length - 1];
    if (!last) return;
    resetSpeechQueue();
    queueRef.current.push(last.text);
    spokenRef.current = last.text;
    pumpQueue();
  };

  return (
    <div className="relative min-h-screen bg-page text-cream font-sans">
      {/* Snow cap */}
      <div className="snow-cap-wrap" aria-hidden="true">
        <svg className="snow-cap-svg" viewBox="0 0 1440 210" preserveAspectRatio="none" fill="none">
          <path
            d="M0 0H1440V210C1320 210 1230 145 1040 145C880 145 810 150 720 150C630 150 560 145 400 145C210 145 120 210 0 210V0Z"
            fill="#f6efed"
          />
        </svg>
      </div>

      {/* Header */}
      <header className="relative z-10 mx-auto flex h-20 max-w-[1206px] items-center justify-between px-4 md:h-24">
        <a href="#" className="inline-flex items-center gap-2 text-xl font-bold tracking-tight text-page md:gap-2.5 md:text-[26px]">
          <Snowflake className="h-5 w-5 text-accent md:h-7 md:w-7" aria-hidden="true" />
          <span>КАЗКОВИЙ ДЗВІНОК</span>
        </a>
        <nav className="flex items-center" aria-label="Головна навігація">
          <ul className="hidden items-center gap-8 md:flex">
            <li>
              <a href="#how" className="text-base text-[#5c2430] hover:text-page transition-colors">
                Як це працює
              </a>
            </li>
            <li>
              <a href="#heroes" className="text-base text-[#5c2430] hover:text-page transition-colors">
                Герої
              </a>
            </li>
          </ul>
          <a
            href="#order"
            className="ml-6 inline-flex h-12 items-center justify-center rounded-full border border-page/40 px-6 text-base text-page transition-colors hover:bg-page hover:text-cream"
          >
            Замовити
          </a>
        </nav>
      </header>

      <main className="relative z-5">
        {/* Hero */}
        <section className="relative mx-auto max-w-[1206px] px-4 pt-24 text-center md:pt-3">
          <img
            src={IMG_HEART}
            alt="Глянцеве 3D-серце червоного кольору"
            className="cutout-settle-heart pointer-events-none absolute -top-6 -right-6 z-8 w-[130px] rotate-[12deg] object-contain md:-top-10 md:-right-9 md:w-[240px]"
          />
          <img
            src={IMG_HAT}
            alt="3D-шапка Санти з білим обідком"
            className="cutout-settle-hat pointer-events-none absolute top-2 -left-5 z-8 w-[120px] -rotate-[14deg] object-contain md:top-4 md:-left-8 md:w-[220px]"
          />

          <h1 className="mx-auto max-w-[760px] text-[clamp(36px,8vw,96px)] font-medium leading-[1.05] tracking-tight text-cream">
            <span className="hero-line-mask">
              <span className="hero-line-inner">Казка, яка</span>
            </span>
            <span className="hero-line-mask">
              <span className="hero-line-inner">чує дитину</span>
            </span>
          </h1>

          <p className="mx-auto mt-7 max-w-[560px] animate-fade-in-soft text-[clamp(18px,3vw,26px)] leading-relaxed text-cream">
            Дзвінок від казкового героя, який залишить слід у серці вашої дитини
          </p>

          <div className="mt-10 animate-fade-in-soft">
            <a
              href="#order"
              className="inline-flex h-12 items-center justify-center rounded-full bg-accent px-6 text-base text-white transition-colors hover:bg-accent-hover"
            >
              Замовити дзвінок
            </a>
          </div>
        </section>

        {/* Showcase photo + order card */}
        <section ref={showcaseRef as React.RefObject<HTMLElement>} className="reveal relative mx-auto mt-20 max-w-[1206px] px-4 pb-56 md:mt-24 md:pb-40">
          <div className="relative h-[420px] w-full overflow-hidden rounded-3xl md:h-[700px]">
            <img
              src={IMG_PHONE_GIRL}
              alt="Усміхнена дівчинка з телефоном біля ялинки"
              className="h-full w-full object-cover"
            />
            <div className="absolute top-4 left-4 max-w-[190px] rounded-2xl bg-[#f4f3f0] px-5 py-3 text-center text-base text-page md:top-[110px] md:left-[490px] md:max-w-[240px] md:px-6 md:py-4 md:text-lg">
              Привіт, це Санта!
            </div>
            <div className="absolute top-4 right-4 flex h-14 w-14 items-center justify-center gap-1 rounded-2xl bg-[#f5f4f1] text-[#340812] md:right-[110px] md:top-[260px] md:h-24 md:w-24">
              <Phone className="h-7 w-7 fill-current md:h-10 md:w-10" aria-hidden="true" />
              <span className="text-3xl font-bold md:text-5xl">✦</span>
            </div>
          </div>

          <div className="absolute bottom-0 left-0 z-4 w-full max-w-[742px] rounded-[28px] border border-[#180309] bg-accent p-6 shadow-[0_8px_24px_#1c040b] md:-left-[77px] md:p-8">
            <div className="grid gap-8 md:grid-cols-2">
              <h2 className="text-[26px] font-medium leading-tight text-cream">
                Замовте передбачувану непередбачуваність
              </h2>
              <div className="flex flex-col gap-6 text-base text-cream">
                <p>
                  Кожна розмова — унікальна. ШІ-герой{' '}
                  <strong className="font-bold">створює особисті відповіді</strong>, спираючись
                  на ім'я та вік дитини.
                </p>
                <p>
                  Від жартів до мрій — це не просто дзвінок, це магія, яка залишає слід.
                </p>
                <a
                  href="#order"
                  className="inline-flex h-12 w-fit items-center justify-center rounded-full border border-white px-6 text-base text-white transition-colors hover:bg-white hover:text-page"
                >
                  Замовити дзвінок
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="mx-auto grid max-w-[1206px] gap-16 px-4 pt-8 md:grid-cols-2">
          <h2 className="text-[clamp(28px,5vw,64px)] font-medium tracking-tight text-cream">
            <span className="text-accent">Як</span> це працює
          </h2>
          <div>
            <h3 className="text-[clamp(28px,5vw,64px)] font-medium tracking-tight text-cream">
              Оберіть <span className="text-accent">героя</span> дитини
            </h3>
            <p className="mt-7 text-xl leading-relaxed text-cream">
              Дитина чує голос героя, розповідає, що хоче знайти під ялинкою, а ШІ відповіає
              їй — коротко, тепло й з жартом. Бажання залишається лише на екрані: зробіть
              звіт на фото й запам'ятайте його.
            </p>
            <div className="mt-11">
              <a
                href="#heroes"
                className="inline-flex h-12 items-center justify-center rounded-full bg-accent px-6 text-base text-white transition-colors hover:bg-accent-hover"
              >
                Обрати героя
              </a>
            </div>
          </div>
        </section>

        {/* Heroes */}
        <section id="heroes" className="mx-auto max-w-[1206px] px-4 pt-28">
          <h2 className="text-center text-[clamp(32px,4.5vw,64px)] font-medium tracking-tight text-cream">
            Персоналізована <span className="text-accent">магія</span>
            <br />
            для кожної дитини
          </h2>

          <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {CHARACTERS.map((char) => {
              const isSelected = selectedChar.id === char.id;
              return (
                <button
                  key={char.id}
                  type="button"
                  onClick={() => setSelectedChar(char)}
                  className={`rounded-3xl border p-6 text-left transition-all duration-300 ${
                    isSelected
                      ? 'border-accent bg-review shadow-[0_8px_24px_#4e1522]'
                      : 'border-field-border bg-[#3a0a16] hover:border-accent-soft'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-4xl" aria-hidden="true">{char.avatar}</span>
                    <span className="rounded-full bg-page/60 px-3 py-1 text-xs font-semibold text-accent-soft">
                      {char.badge}
                    </span>
                  </div>
                  <h3 className="mt-4 text-2xl font-bold text-cream">{char.name}</h3>
                  <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-accent-soft">
                    {char.templateName}
                  </p>
                  <p className="mt-3 text-sm leading-relaxed text-cream/80">{char.description}</p>
                  <div className="mt-5 border-t border-white/10 pt-3 text-sm">
                    <span className={isSelected ? 'font-bold text-accent-soft' : 'text-cream/60'}>
                      {isSelected ? 'Обрано ✓' : 'Обрати'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Safety */}
        <section className="mx-auto grid max-w-[1206px] items-start gap-14 px-4 pt-28 md:grid-cols-2">
          <h2 className="text-[clamp(28px,5vw,64px)] font-medium tracking-tight text-cream">
            Ваша дитина —<br />у <span className="text-accent">безпеці</span>
          </h2>
          <div>
            <p className="text-[26px] font-medium leading-relaxed text-cream">
              Дані дитини ніколи не використовуються для тренування ШІ та не зберігаються
              у нас. Ви можете перервати дзвінок у будь-який момент, а звіт існує лише на
              цьому екрані.
            </p>
            <div className="mt-11">
              <a
                href="#order"
                className="inline-flex h-12 items-center justify-center rounded-full bg-accent px-6 text-base text-white transition-colors hover:bg-accent-hover"
              >
                Замовити дзвінок
              </a>
            </div>
          </div>
        </section>

        {/* Festive banner + order form / call screens */}
        <section ref={bannerRef as React.RefObject<HTMLElement>} className="reveal mx-auto mt-28 mb-24 w-full max-w-[1366px] px-4">
          <div className="relative rounded-[26px] bg-accent px-6 pb-14 pt-16 text-center shadow-[0_12px_32px_#20040c] md:px-16">
            <img
              src={IMG_HEART_SMALL}
              alt="Маленьке глянцеве 3D-серце"
              className="pointer-events-none absolute top-4 -right-4 z-3 w-[64px] rotate-[10deg] object-contain md:top-6 md:w-[86px]"
            />

            {step === 'config' && (
              <>
                <div className="font-display text-[clamp(28px,7.5vw,150px)] font-black leading-none tracking-[0.04em] text-cream">
                  КАЗКОВИЙ ДЗВІНОК
                </div>
                <p className="mt-6 text-[clamp(18px,3vw,26px)] text-cream">
                  Замовте дзвінок від казкового героя<br />вже сьогодні!
                </p>

                <form onSubmit={handleStartCall} className="mx-auto mt-9 grid max-w-[910px] gap-4 text-left md:grid-cols-2">
                  <div className="flex flex-col">
                    <label htmlFor="childName" className="mb-2.5 text-base text-white">Ім'я дитини</label>
                    <input
                      id="childName"
                      type="text"
                      value={childName}
                      onChange={(e) => setChildName(e.target.value)}
                      maxLength={40}
                      placeholder="Напишіть ім'я..."
                      className="h-14 w-full rounded-full border border-field-border bg-field px-6 text-base text-white placeholder-[#a76673] outline-none transition-colors focus:border-cream"
                      required
                    />
                  </div>
                  <div className="flex flex-col">
                    <label htmlFor="childAge" className="mb-2.5 text-base text-white">Вік дитини</label>
                    <select
                      id="childAge"
                      value={childAge}
                      onChange={(e) => setChildAge(e.target.value)}
                      className="h-14 w-full appearance-none rounded-full border border-field-border bg-field px-6 text-base text-white outline-none transition-colors focus:border-cream"
                    >
                      {[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((age) => (
                        <option key={age} value={age}>{age} років</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col md:col-span-2">
                    <div className="mb-2.5 flex items-center justify-between">
                      <label htmlFor="parentContact" className="text-base text-white">
                        Куди надіслати результат (що замовила дитина)
                      </label>
                      <div className="flex gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setContactType('telegram')}
                          className={`rounded-lg px-3 py-1 transition ${
                            contactType === 'telegram' ? 'bg-white font-bold text-page' : 'bg-page/50 text-cream/80'
                          }`}
                        >
                          Telegram
                        </button>
                        <button
                          type="button"
                          onClick={() => setContactType('email')}
                          className={`rounded-lg px-3 py-1 transition ${
                            contactType === 'email' ? 'bg-white font-bold text-page' : 'bg-page/50 text-cream/80'
                          }`}
                        >
                          Email
                        </button>
                      </div>
                    </div>
                    <input
                      id="parentContact"
                      type={contactType === 'email' ? 'email' : 'text'}
                      placeholder={contactType === 'telegram' ? '@username або телефон' : 'parent@gmail.com'}
                      value={parentContact}
                      onChange={(e) => setParentContact(e.target.value)}
                      className="h-14 w-full rounded-full border border-field-border bg-field px-6 text-base text-white placeholder-[#a76673] outline-none transition-colors focus:border-cream"
                      required
                    />
                  </div>
                  <div className="flex items-center gap-3 rounded-2xl bg-page/30 p-4 text-xs text-cream md:col-span-2">
                    <Gift className="h-5 w-5 shrink-0 text-white" aria-hidden="true" />
                    <span>
                      Звіт формується лише на цьому екрані: ми його не надсилаємо і не зберігаємо.
                    </span>
                  </div>
                  <label className="flex cursor-pointer items-start gap-3 text-sm text-cream md:col-span-2">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-white"
                    />
                    <span>
                      Згоден(-на), що: розпізнавання мовлення виконує браузерний сервіс
                      (у Chrome — сервери Google) і передає аудіо назовні; ім'я, вік і текст
                      бажання дитини надсилаються на LLM-сервер, щоб герой відповів; звіт
                      формується лише на цьому екрані. Деталі —{' '}
                      <a
                        href="./privacy.html"
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-dotted underline-offset-2 hover:opacity-80"
                      >
                        політика конфіденційності
                      </a>
                      .
                    </span>
                  </label>
                  <div className="flex justify-center md:col-span-2">
                    <button
                      type="submit"
                      className="flex h-12 w-[240px] items-center justify-center gap-2 rounded-full bg-white text-base font-bold text-page transition-opacity hover:opacity-90"
                    >
                      <PhoneCall className="h-5 w-5" aria-hidden="true" />
                      Дзвонимо: {selectedChar.name}
                    </button>
                  </div>
                </form>
              </>
            )}

            {step === 'simulating' && (
              <div className="mx-auto max-w-2xl text-left">
                <div className="flex items-center justify-between border-b border-white/20 pb-3 text-xs uppercase tracking-widest text-cream/80">
                  <span>Дзвінок героєві</span>
                  <span>{selectedChar.name}</span>
                </div>

                {simState === 'ringing' ? (
                  <div className="space-y-6 py-12 text-center">
                    <div className="relative mx-auto flex h-32 w-32 items-center justify-center">
                      <div className="absolute inset-0 animate-ping rounded-full bg-white/20" />
                      <div className="relative z-10 flex h-28 w-28 items-center justify-center rounded-full bg-page text-5xl shadow-2xl">
                        {selectedChar.avatar}
                      </div>
                    </div>
                    <div>
                      <h3 className="text-2xl font-bold text-cream">З'єднання з резиденцією героя...</h3>
                      <p className="mt-2 text-sm text-cream/70">
                        Передаємо магічний виклик для {childName} ({childAge} років)
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-6 pt-8">
                    <div className="flex items-center justify-between rounded-2xl bg-page/40 p-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-page text-3xl">
                          {selectedChar.avatar}
                        </div>
                        <div>
                          <h4 className="text-lg font-bold text-cream">{selectedChar.name}</h4>
                          <p className="flex items-center gap-1 text-xs text-cream/70">
                            <span className="h-2 w-2 animate-pulse rounded-full bg-accent-soft" />
                            Розмова наживо
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {tts.supported && (
                          <button
                            type="button"
                            onClick={replayLast}
                            title="Повторити"
                            className={`rounded-xl p-2 transition cursor-pointer ${
                              tts.speaking ? 'animate-pulse text-accent-soft' : 'text-cream/70 hover:text-cream'
                            }`}
                          >
                            <Volume2 className="h-5 w-5" />
                          </button>
                        )}
                        <span className="rounded-xl bg-page/50 p-2 text-cream/70">
                          <Video className="h-5 w-5" />
                        </span>
                      </div>
                    </div>

                    <div className="h-64 space-y-3 overflow-y-auto rounded-2xl border border-white/10 bg-page/30 p-4">
                      {dialogueLog.map((log, idx) => (
                        <div key={idx} className="space-y-1 rounded-xl border border-white/10 bg-page/50 p-3 text-sm">
                          <span className="text-xs font-bold text-accent-soft">{log.sender}:</span>
                          <p className="text-cream">{log.text}</p>
                        </div>
                      ))}
                      {simState === 'asking' && (
                        <div className="animate-pulse rounded-xl border border-white/20 bg-page/50 p-3 text-xs text-cream/80">
                          ⏳ Герой слухає відповідь дитини...
                        </div>
                      )}
                    </div>

                    {tts.supported && (!tts.hasUkVoice || tts.usingFallbackVoice) && (
                      <div className="space-y-2 rounded-xl border border-white/20 bg-page/30 p-3 text-left text-xs text-cream/80">
                        <p>
                          <strong>Немає українського голосу в цьому браузері.</strong>{' '}
                          {tts.usingFallbackVoice
                            ? 'Герой говорить резервним голосом — можлива інша вимова.'
                            : 'Герой може мовчати, але весь текст завжди видно на екрані.'}
                        </p>
                        <button
                          type="button"
                          onClick={replayLast}
                          className="cursor-pointer rounded-lg bg-white/15 px-3 py-1.5 font-semibold text-cream hover:bg-white/25"
                        >
                          Спробувати озвучити ще раз
                        </button>
                      </div>
                    )}

                    <div className="space-y-3 rounded-2xl border border-white/10 bg-page/30 p-4">
                      <label htmlFor="childReply" className="text-xs font-semibold uppercase tracking-wider text-accent-soft">
                        Що каже дитина у відповідь герою:
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          id="childReply"
                          type="text"
                          placeholder="Наприклад: Хочу робота-трансформера та набір LEGO"
                          value={simulatedGift}
                          onChange={(e) => setSimulatedGift(e.target.value)}
                          className="flex-1 rounded-xl border border-field-border bg-field px-4 py-3 text-sm text-white outline-none focus:border-cream"
                        />
                        {speech.supported && (
                          <button
                            type="button"
                            onClick={speech.listening ? speech.stop : speech.start}
                            title={speech.listening ? 'Зупинити запис' : 'Сказати бажання вголос'}
                            className={`flex shrink-0 items-center justify-center rounded-xl px-4 transition cursor-pointer ${
                              speech.listening ? 'animate-pulse bg-white text-page' : 'bg-page text-cream hover:bg-page/70'
                            }`}
                          >
                            {speech.listening ? <Square className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={llm.loading}
                          onClick={() => {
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
                              ? 'flex shrink-0 items-center justify-center gap-2 rounded-xl bg-page/60 px-4 text-gray-400 cursor-pointer'
                              : 'flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-4 font-bold text-page hover:opacity-90 cursor-pointer'
                          }
                        >
                          <Sparkles className="h-5 w-5" />
                          <span>Розкажи герою</span>
                        </button>
                      </div>
                      <p className="text-[10px] text-cream/60">
                        Мову розпізнає Chrome; аудіо надходить на сервери Google.
                      </p>
                      {(llm.loading || llm.reply || llm.error) && (
                        <div className="rounded-xl border border-white/20 bg-page/40 p-3">
                          {llm.loading ? (
                            <p className="animate-pulse text-sm text-cream">Герой обдумує...</p>
                          ) : (
                            <>
                              {llm.reply && (
                                <div>
                                  <span className="text-xs font-bold text-accent-soft">{selectedChar.name} відповідає:</span>
                                  <p className="mt-1 text-sm text-cream">{llm.reply}</p>
                                </div>
                              )}
                              {llm.error && (
                                <p className="mt-1 text-xs text-cream/70">
                                  {llm.error} — лишаємо шаблонну відповідь героя вище.
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={handleFinishSimulation}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-base font-bold text-page transition-opacity hover:opacity-90 cursor-pointer"
                      >
                        Завершити розмову та передати бажання батькам
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {step === 'success' && (
              <div className="mx-auto max-w-2xl space-y-6 py-10 text-center">
                <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border-2 border-white text-4xl text-white">
                  ✓
                </div>
                <div className="space-y-2">
                  <h3 className="text-3xl font-black text-cream">Місія виконана!</h3>
                  <p className="text-cream/90">
                    Дзвінок від <span className="font-bold text-white">{selectedChar.name}</span> для{' '}
                    <span className="font-bold text-white">{childName}</span> успішно завершено!
                  </p>
                </div>
                <div className="space-y-4 rounded-2xl bg-page/40 p-6 text-left">
                  <h4 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-accent-soft">
                    <Gift className="h-4 w-4" aria-hidden="true" />
                    Таємний звіт для батьків ({parentContact}):
                  </h4>
                  <div className="space-y-2 rounded-xl border border-white/10 bg-page p-4">
                    <div className="flex justify-between text-sm">
                      <span className="text-cream/60">Дитина:</span>
                      <span className="font-bold text-cream">{childName} ({childAge} р.)</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-cream/60">Персонаж:</span>
                      <span className="font-bold text-cream">{selectedChar.name}</span>
                    </div>
                    <div className="border-t border-white/10 pt-2">
                      <span className="mb-1 block text-xs text-accent-soft">Що дитина загадала у розмові:</span>
                      <p className="rounded-lg border border-white/20 bg-page p-3 text-lg font-extrabold text-cream">
                        "{simulatedGift}"
                      </p>
                    </div>
                  </div>
                  <p className="text-center text-xs text-cream/70">
                    Запам'ятайте це бажання або зробіть скриншот 🎁
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    clearTimers();
                    tts.cancel();
                    resetSpeechQueue();
                    setStep('config');
                    setSimulatedGift('');
                    setChildName('');
                    setDialogueLog([]);
                    setConsent(false);
                  }}
                  className="cursor-pointer rounded-full border border-white px-8 py-3 font-bold text-white transition-colors hover:bg-white hover:text-page"
                >
                  Створити новий дзвінок
                </button>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Зворотний зв'язок і пропозиції */}
      <section className="mx-auto max-w-[1206px] px-4 pb-24 pt-4">
        <h2 className="text-center text-[clamp(28px,5vw,64px)] font-medium tracking-tight text-cream">
          Маєте <span className="text-accent">відгук</span> чи ідею?
        </h2>
        <p className="mx-auto mt-5 max-w-[560px] text-center text-lg text-cream/80">
          Розкажіть, що сподобалось, а що можна покращити. Або запропонуйте нового героя —
          ми все читаємо.
        </p>

        {fbState === 'sent' ? (
          <div className="mx-auto mt-12 max-w-[560px] rounded-3xl border border-white/15 bg-[#3a0a16] p-8 text-center">
            <span className="text-4xl" aria-hidden="true">💌</span>
            <h3 className="mt-4 text-2xl font-bold text-cream">Дякуємо!</h3>
            <p className="mt-2 text-cream/80">Ваше повідомлення надіслано. Відповімо найближчим часом.</p>
            <button
              type="button"
              onClick={() => setFbState('idle')}
              className="mt-6 cursor-pointer rounded-full border border-white px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-white hover:text-page"
            >
              Написати ще
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleFeedbackSubmit}
            className="mx-auto mt-12 grid max-w-[720px] gap-5 rounded-3xl border border-white/10 bg-[#3a0a16] p-6 text-left md:p-10"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setFbKind('feedback')}
                className={
                  fbKind === 'feedback'
                    ? 'cursor-pointer rounded-2xl border border-accent bg-accent px-5 py-3 text-base font-bold text-white'
                    : 'cursor-pointer rounded-2xl border border-field-border bg-field px-5 py-3 text-base text-cream transition-colors hover:border-accent-soft'
                }
              >
                💬 Зворотний звʼязок
              </button>
              <button
                type="button"
                onClick={() => setFbKind('idea')}
                className={
                  fbKind === 'idea'
                    ? 'cursor-pointer rounded-2xl border border-accent bg-accent px-5 py-3 text-base font-bold text-white'
                    : 'cursor-pointer rounded-2xl border border-field-border bg-field px-5 py-3 text-base text-cream transition-colors hover:border-accent-soft'
                }
              >
                💡 Пропозиція / ідея
              </button>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              <div className="flex flex-col">
                <label htmlFor="fbName" className="mb-2 text-sm text-cream/80">Ваше ім'я (необов'язково)</label>
                <input
                  id="fbName"
                  type="text"
                  value={fbName}
                  onChange={(e) => setFbName(e.target.value)}
                  maxLength={60}
                  placeholder="Як вас звати?"
                  className="h-13 w-full rounded-full border border-field-border bg-field px-6 text-base text-white placeholder-[#a76673] outline-none transition-colors focus:border-cream"
                />
              </div>
              <div className="flex flex-col">
                <label htmlFor="fbContact" className="mb-2 text-sm text-cream/80">Контакт для відповіді</label>
                <input
                  id="fbContact"
                  type="text"
                  value={fbContact}
                  onChange={(e) => setFbContact(e.target.value)}
                  maxLength={120}
                  placeholder="@telegram або email"
                  className="h-13 w-full rounded-full border border-field-border bg-field px-6 text-base text-white placeholder-[#a76673] outline-none transition-colors focus:border-cream"
                />
              </div>
            </div>

            <div className="flex flex-col">
              <label htmlFor="fbMessage" className="mb-2 text-sm text-cream/80">
                {fbKind === 'idea' ? 'Ваша ідея' : 'Ваш відгук'}
              </label>
              <textarea
                id="fbMessage"
                value={fbMessage}
                onChange={(e) => setFbMessage(e.target.value)}
                maxLength={2000}
                rows={5}
                placeholder={fbKind === 'idea'
                  ? 'Наприклад: додати героя- єдинорога або мову жестів…'
                  : 'Наприклад: дитині сподобався дзвінок, але хочеться ще героя…'}
                className="w-full resize-y rounded-3xl border border-field-border bg-field px-6 py-4 text-base text-white placeholder-[#a76673] outline-none transition-colors focus:border-cream"
                required
              />
            </div>

            {fbState === 'error' && (
              <p className="text-sm text-accent-soft">
                Не вдалося надіслати. Спробуйте ще раз або напишіть нам пізніше.
              </p>
            )}

            <div className="flex justify-center">
              <button
                type="submit"
                disabled={fbState === 'sending'}
                className={
                  fbState === 'sending'
                    ? 'inline-flex h-13 w-[220px] animate-pulse cursor-pointer items-center justify-center rounded-full bg-white/60 text-base font-bold text-page'
                    : 'inline-flex h-13 w-[220px] cursor-pointer items-center justify-center rounded-full bg-white text-base font-bold text-page transition-opacity hover:opacity-90'
                }
              >
                {fbState === 'sending' ? 'Надсилаємо…' : 'Надіслати'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Footer */}
      <footer className="mx-auto max-w-[1206px] px-4 pb-10">
        <div className="border-t border-[#420b18] pt-6">
          <div className="flex flex-col items-center justify-between gap-4 md:flex-row">
            <p className="flex items-center gap-2 text-sm text-cream/80">
              <Heart className="h-4 w-4 fill-accent text-accent" aria-hidden="true" />
              © 2026 Казковий Дзвінок. Усі права захищені.
            </p>
            <div className="flex items-center gap-6 text-sm text-cream/80">
              <a href="./privacy.html" className="hover:text-cream transition-colors">
                Політика конфіденційності
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
