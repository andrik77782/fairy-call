# TASK_SPEC: Етап 2a — Голос у браузері (Voice Input)

## Мета
Дати дитині змогу сказати бажання вголос замість ручного набору тексту на екрані
«Режим тестування (що каже дитина у відповідь герою)».
Розпізнавання — **Web Speech API (SpeechRecognition)** прямо в браузері, без бекенду.

## Файли
- `src/hooks/useSpeechRecognition.ts` — НОВИЙ: хук для Web Speech API.
- `src/app/page.tsx` — редагувати блок вводу бажання в `simulating` step.

## Контракт хука
```ts
interface UseSpeechRecognitionReturn {
  supported: boolean;      // чи є window.SpeechRecognition || webkitSpeechRecognition
  listening: boolean;      // чи слухає зараз
  start: () => void;
  stop: () => void;
}
export function useSpeechRecognition(
  onResult: (transcript: string) => void,
  lang?: string            // default 'uk-UA'
): UseSpeechRecognitionReturn
```

Вимоги до хука:
- Інстанс створюється ЛЕНІВО в `start()` (не під час рендеру), lang = 'uk-UA'.
- `continuous = false, interimResults = true, maxAlternatives = 1`.
- `onresult`: при interimResults показувати проміжний текст у `onResult` (останній result);
  при `isFinal` — фінальний текст.
- `onerror`/'end': скидати `listening` у false.
- `useEffect` cleanup: `abort()` при unmount.
- Не падати, якщо SpeechRecognition немає (supported=false, start/stop — no-op).

## UI у page.tsx (блок «Режим тестування»)
1. Поруч з input додати кнопку мікрофона:
   - `supported === false` → кнопка прихована (або disabled з title «Браузер не підтримує голос»).
   - звичайний стан: `<Mic>` (lucide), `onClick={start}`, зелена підсвітка.
   - `listening === true`: червона пульсація (`animate-pulse` + `bg-red-500`) і іконка `Square`/`MicOff`, `onClick={stop}`.
2. Транскрипт пише в той самий стан `simulatedGift` (той же input, дитина бачить текст і може виправити).
3. Якщо під час `listening` дитина тисне «Завершити розмову» — спершу `stop()`.
4. Ніяких інших змін у сторінці: стани, тайминги діалогів, success-екран — не чіпати.

## Обмеження
- Тільки Web Speech API. Жодних запитів на бекенд, жодних нових залежностей в package.json.
- TypeScript strict-friendly (strict зараз false, але не ламати).
- Стилі — наявні Tailwind-класи проєкту (emerald/red/gold).

## Перевірки
1. `npx tsc --noEmit` — 0 помилок.
2. `npx vite build` — успішний білд.
3. `npx vite preview` + ручна перевірка (architect).

## Definition of Done
- Хук існує, типізований, з cleanup.
- Кнопка мікрофона працює в Chromium (uk-UA), транскрипт з'являється в input.
- Білд і tsc зелені.
