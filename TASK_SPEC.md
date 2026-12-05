# TASK_SPEC: Етап 2b — TTS-озвучка героїв (Web Speech Synthesis)

## Мета
Герої на екрані розмови мають говорити голосом: привітання і питання озвучуються
через `window.speechSynthesis` (без бекенду, без нових залежностей).
Дитина чує героя, а не читає.

## Файли
- `src/hooks/useSpeechSynthesis.ts` — НОВИЙ: хук для озвучення.
- `src/app/page.tsx` — додати кнопки озвучення: авто-озвучення реплік героя та ручне «Повторити».

## Контракт хука
```ts
interface UseSpeechSynthesisReturn {
  supported: boolean;       // чи є window.speechSynthesis
  speaking: boolean;        // чи говорить зараз
  voices: SpeechSynthesisVoice[];  // доступні голоси
  speak: (text: string, opts?: { lang?: string; rate?: number; pitch?: number }) => void;
  cancel: () => void;
}
export function useSpeechSynthesis(): UseSpeechSynthesisReturn
```

Вимоги:
- `voices` — через `speechSynthesis.getVoices()`. На Chromium перший виклик повертає []
  → підписатись на подію `voiceschanged` (з cleanup) і оновлювати стан.
- `speak()`: спершу `cancel()` (щоб не чергувалось), потім `SpeechSynthesisUtterance`.
  `lang = opts?.lang ?? 'uk-UA'`. `rate = 0.95`, `pitch = 1.05` за замовчуванням
  (трохи сповільнено і «казково» для дитячого восприйняття).
- `onstart` → speaking=true; `onend`/`onerror` → speaking=false.
- Вибір голосу: шукати voice з `lang === 'uk-UA'` (або `lang.startsWith('uk')`);
  якщо немає — брати перший доступний (не ігнорувати мовчу).
- `cancel()` при unmount (useEffect cleanup).
- SSR-safe (`typeof window`).

## UI у page.tsx
1. У блоці діалогу (simulating step, де `dialogueLog`) — при кожній новій репліці героя
   автоматично озвучувати текст (`useEffect` на `dialogueLog`: озвучувати останній запис).
2. Поруч з іконками Volume2/Video у картці героя — зробити Volume2 клікабельною кнопкою:
   `onClick = () => speech.speak(останній текст героя)`. Стан `speaking` →
   підсвітка кнопки (напр. `text-christmas-gold animate-pulse`).
3. Кнопка «Озвучити бажання героя» НЕ додається — тільки привітання + питання + повтор реплік.
4. Якщо `!supported` — Volume2-кнопка прихована (як мікрофон).

## Обмеження
- Тільки Web Speech Synthesis. Ніяких нових npm-пакетів.
- Не чіпати існуючі стани/тайминги/екрани config та success.
- Мова озвучення завжди 'uk-UA' (репліки українською).

## Перевірки
1. `npx tsc --noEmit` — 0 помилок.
2. `npx vite build` — успіх.
3. Ручна: Chromium на localhost:5173 — дитина чує Санти/Миколая.

## Definition of Done
- Хук існує, типізований, voices через voiceschanged з cleanup.
- Кожна репліка героя озвучується автоматично; Volume2-кнопка повторює.
- tsc + build зелені.
