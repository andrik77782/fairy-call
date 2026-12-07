# AGENTS.md: правила для агентів (fairy-call)

Мету й принципи проєкту дивись у `PROJECT_GOAL.md`.

## Команди
- `npm run dev`: Vite і проксі `/api/llm` в одному процесі (потрібен `.env`, шаблон у `.env.example`).
- `npm test`: тести проксі (`node --test server/llmProxy.test.mjs`).
- `npm run typecheck`: `tsc --noEmit`.
- `npm run build`: збірка і перевірка `dist/` на ключі (має закінчитися ✅).
- Не запускай `npm run start`, `npm run preview` і `cloudflared` без прямого прохання.

## Структура
- `src/app/page.tsx`: інтерфейс. `src/hooks/`: LLM-діалог, розпізнавання та озвучка.
  `src/data/characters.ts`: дані героїв для UI (без промптів).
- `server/`: проксі. `llmProxy.js`, `characters.js` (промпти героїв), `safetyRules.js`,
  `outputGuard.js`, `moderation.js`. `api/llm.js`: той самий обробник для Vercel.
- Документація: `PROJECT_SPEC.md`, `TASK_SPEC.md`, `FAIRY_CALL_ROADMAP.md`, `SERVER_DEPLOY.md`.

## Жорсткі правила
1. Секрети лише на сервері. Нічого секретного з префіксом `VITE_`.
   Не читай і не змінюй `.env*`, окрім `.env.example`.
2. Промпти героїв і `SAFETY_RULES` живуть лише в `server/`. Клієнт надсилає тільки
   `characterId`, `childName`, `childAge`, `messages`. `role: "system"` від клієнта відхиляється.
3. Зміни в `safetyRules.js`, `outputGuard.js`, `moderation.js`, `llmProxy.js` роби лише
   разом із тестами в `server/llmProxy.test.mjs`.
4. Не логуй тексти розмов, імена й вік дітей.
5. Увесь текст інтерфейсу й реплік героїв українською. Відповіді героїв короткі.
6. Після змін мають проходити `npm test`, `npm run typecheck` і `npm run build`.
7. Не додавай залежності без потреби. `package-lock.json` вручну не редагуй.

## Робота агентів
- Один виклик `task` за хід: локальний сервер працює з одним запитом одночасно.
- Якщо файл, на який посилаються інструкції, відсутній, одразу повідом про це
  й не повторюй читання.
