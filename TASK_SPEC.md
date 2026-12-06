# TASK_SPEC: Етап 2d — Стримінг LLM-відповідей + конфіг сервера

## Чому
llama-server на локальній GPU генерує відповідь 3-15 с. Зараз дитина чекає тишу до кінця.
Стримінг показує токени одразу — очікування зникає візуально. Плюс TTS стартує після першого
завершеного речення, а не після всієї відповіді.

## Частина 1: стримінг у useLlmDialogue
Замінити `.then(res => res.json())` на читання потоку:
- `fetch(...)` → `res.ok` перевірка → `res.body!.getReader()` + `TextDecoder`.
- Парсити SSE-рядки: кожна строка `data: {...}` → `JSON.parse` → `data.choices[0].delta.content`.
- Кожний токен: `setReply(prev => prev + token)` (або рахувати в ref і flush через requestAnimationFrame — на вибір кодера).
- У стримі `finish_reason: 'stop'` або кінець потоку → готово.
- `max_tokens` зменшити до 120 (короткі дитячі відповіді).
- Обов'язково: AbortController лишається; AbortError у catch ігнорувати.

## Частина 2: TTS після першого речення
У page.tsx useEffect на `llm.reply` замінити логіку:
- Відстежувати вже озвучену частину через ref (`spokenUpToRef`).
- Коли у reply з'являється нове завершене речення (розділники `.`, `!`, `?` + пробіл/кінець)
і попереднє ще не озвучене — мовити ТІЛЬКИ нове речення через tts.speak(sentence).
- Простіше: озвучувати речення одне за одним, поки воно з'являється; решта — після завершення.
- Якщо reply змінився з початку (новий ask) — скидати spokenUpTo.

## Частина 3: конфіг LLM URL (сервер)
- НОВИЙ файл `src/config.ts`: `export const LLM_BASE_URL = import.meta.env.VITE_LLM_BASE_URL ?? '/api/llm';`
- У useLlmDialogue використовувати `` `${LLM_BASE_URL}/v1/chat/completions` ``.
- `.env.example`: `VITE_LLM_BASE_URL=http://127.0.0.1:10100` (коментар: для прод — тунель чи зовнішній API).
- `.gitignore`: додати `.env.example` НЕ треба (він у git); переконатись що `.env` уже прикритий.

## Перевірки
1. `npx tsc --noEmit` — 0 помилок.
2. `npx vite build` — успіх.
3. Ручна: llama-server живий → текст з'являється частинами, TTS починає з першого речення.

## Definition of Done
- Стримінг працює, abort коректний, TTS по реченнях.
- LLM_BASE_URL конфігурується без перебудови логіки.
- Не комітити.