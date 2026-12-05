# TASK_SPEC: Етап 2c — LLM-діалоги героїв (динамічні відповіді)

## Мета
Відповіді героя генеруються локальною LLM (`llama-server` на 127.0.0.1:10100,
OpenAI-сумісний `/v1/chat/completions`) замість фіксованих шаблонів у characters.ts.
Дитина питає «що ти хочеш» — і чує живу відповідь персонажа українською.

## Архітектура
- **Бекенд-проксі у Vite** (vite.config.js): `server.proxy['/api/llm'] → 'http://127.0.0.1:10100'`
  з `rewrite`. Це обходить CORS без `--cors-alias` на llama-server.
- **Новий хук** `useLlmDialogue.ts`: `fetch('/api/llm/v1/chat/completions')` з system-промптом
  персонажа, історією діалогу та бажанням дитини.

## Файли
1. `vite.config.js` — додати proxy (див. нижче).
2. `src/hooks/useLlmDialogue.ts` — НОВИЙ хук.
3. `src/app/page.tsx` — блок «Герой говорить» у simulating step.
4. `src/data/characters.ts` — додати поле `systemPrompt` кожному персонажу.

## 1. vite.config.js proxy
```js
server: {
  proxy: {
    '/api/llm': {
      target: 'http://127.0.0.1:10100',
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api\/llm/, '')
    }
  }
}
```

## 2. Контракт хука useLlmDialogue
```ts
interface LlmMessage { role: 'system' | 'user' | 'assistant'; content: string }

interface UseLlmDialogueReturn {
  supported: boolean;        // чи є fetch (завжди true у браузері — але лишити для симетрії)
  loading: boolean;          // чи генерується відповідь зараз
  reply: string;             // остання згенерована відповідь героя
  ask: (systemPrompt: string, history: LlmMessage[]) => void;  // запросити відповідь
  reset: () => void;         // очистити reply
}
export function useLlmDialogue(): UseLlmDialogueReturn
```

Реалізація `ask()`:
- `fetch('/api/llm/v1/chat/completions', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ messages: [system, ...history], temperature: 0.8, max_tokens: 150 }) })`
- `loading=true` до відповіді, `false` після (у finally).
- Парсити `data.choices[0].message.content`.
- AbortController: `reset()` скасовує поточний fetch.
- Помилка fetch → `reply` лишається попереднім, loading=false.

## 3. characters.ts — поле systemPrompt
Додати `systemPrompt: string` до interface `Character` і кожному об'єкту:
- **Санта**: «Ти — Санта-Клаус. Говориш тепло, весело, трохи старанно (ho-ho-ho).
  Допоміжний інструмент: записуєш бажання дитини до золотого блокнота і радий,
  коли дитина чесно каже що хоче.»
- **Святий Миколай**: «Ти — Святий Миколай. Говориш по-батьківськи, ласкаво,
  зворушливо. Згадуєш ангелят і солодкі сюрпризи.»
- **Зимовий Супергерой**: «Ти — Зимовий Супергерой. Говориш як агент штабу:
  чітко, енергійно, з секретними кодами і місіями.»
- **Фея Зірок**: «Ти — Фея Зірок. Говориш ніжно, казково, про зорі та мрії.»
- **Ельф**: «Ти — Головний Ельф Санти. Говориш швидко, бадьоро, з панікою на пошті,
  але весело.»

## 4. UI у page.tsx (simulating step)
У блок де зараз лише `dialogueLog` — додати **інтерактивну частину**:
- Після того як герой задає питання (`simState === 'asking'`), показати:
  - input «Що ти хочеш знайти під ялинкою?» (або те ж simulatedGift, якщо вже заповнено)
  - кнопку «Розкажи герою» → `llm.ask(systemPrompt, [{role:'user', content: simulatedGift}])`
  - блок з `llm.reply` (поки loading — «Герой обдумує...» з анімацією).
- Якщо `llm.reply` з'явилась — озвучити її через `tts.speak(llm.reply)` (useEffect на reply).
- Кнопка «Завершити розмову» — лишається, але тепер також зупиняє LLM (`llm.reset()`).

## Обмеження
- Без нових npm-пакетів.
- LLM опційна: якщо fetch падає (llama-server не запущений) — показувати fallback-шаблон
  (існуючий текст з characters.ts greeting + питання).
- Не ламати існуючий flow: voice input, TTS, success-екран.

## Перевірки
1. `npx tsc --noEmit` — 0 помилок.
2. `npx vite build` — успіх.
3. Ручна: llama-server жива на 10100 → дитина каже бажання → натискає «Розкажи герою» →
   чує живу відповідь Санти.

## Definition of Done
- Хук існує, типізований, з AbortController.
- systemPrompt у всіх 5 персонажів.
- Vite proxy налаштований.
- UI: input + кнопка + reply + озвучення.
- tsc + build зелені.
