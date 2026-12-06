# TASK_SPEC: Серверний LLM-проксі + виправлення рев'ю №3

## Мета
Публічний сайт не повинен містити API-ключ. Ключ живе лише на серверному проксі.
Проксі також додає SAFETY_RULES, обмежує запити й не пропускає зайві поля.

## A. Серверний проксі (ключ + SAFETY_RULES + ліміти)
Файли:
- `server/safetyRules.js` — канонічні українські правила безпеки (єдине джерело).
- `server/llmProxy.js` — `createLlmHandler(overrides?)`, `configFromEnv()`.
  - POST-only + OPTIONS; same-origin завжди дозволений, cross-origin — лише з `ALLOWED_ORIGINS`.
  - Rate limit per IP: `RATE_LIMIT_MAX` (20) / `RATE_LIMIT_WINDOW_MS` (600000).
  - Глобальний `MAX_CONCURRENT` (4).
  - `MAX_BODY_BYTES` (32768), `maxMessages` 20, `maxMessageChars` 4000, `maxTotalChars` 8000.
  - `max_tokens` clamp до `MAX_TOKENS` (160), temperature 0..1.2, `stream: true` примусово.
  - Додає `SAFETY_RULES` до єдиного system-повідомлення; клієнтські system-и зливаються.
  - `Authorization: Bearer <LLM_API_KEY>` додається ТІЛЬКИ на сервері.
  - Стрімить SSE без буферизації, скасовує upstream при відключенні клієнта, таймаут 90 с.
  - Не логує тексти діалогу/ключі; назовні — лише загальні помилки.
- `server/index.js` — статичний сервер `dist/` + `/api/llm` + `/healthz`, SPA fallback, захист від path traversal.
- `api/llm.js` + `vercel.json` (rewrite `/api/llm/:path*` → `/api/llm`) — той самий обробник для Vercel Functions.
- `vite.config.js` — у dev монтує той самий обробник у Vite middleware (без окремого процесу).

## B. Клієнт більше не бачить ключ
- Прибрати `VITE_LLM_API_KEY` з `useLlmDialogue.ts`, `vite-env.d.ts`, `.env.example`.
- `LLM_BASE_URL` за замовчуванням `/api/llm`; ключ у браузері відсутній.
- `scripts/check-dist-secrets.mjs` + `npm run build` перевіряють `dist/` на `sk-`, Bearer-токени, `LLM_API_KEY`, `api.z.ai`.
- Прибрати `opencode.json` з git-індексу (файл лишається локально, `.gitignore` уже містить його).

## C. Рев'ю-фікси клієнта
1. `useLlmDialogue`: `reader.cancel()` після `finish_reason=length` / `[DONE]` / у `finally`; захист від гонки старих ask через `abortRef.current === controller`; показ тексту помилки проксі (429 тощо).
2. TTS-черга: `speak`/`cancel` викликаються через ref, `pumpQueue`/`resetSpeechQueue` мають `[]` залежностей; захист від повторного запуску при зміні ідентичності функцій.
3. Немає uk-голосу: `speak` більше не мовчить — резервний голос (default/first), стан `usingFallbackVoice`, помітний банер із кнопкою повтору; текст завжди на екрані.
4. Обрізана відповідь (short prefix) не переозвучує вже сказане.
5. Текст згоди чесно вказує: аудіо → Google, ім'я/вік/бажання → LLM-сервер (тунель або зовнішній API), звіт лише на екрані.

## D. Документація
- `SERVER_DEPLOY.md`: режими A/B/C, серверні env, Vercel, GitHub Pages + окремий проксі, ліміти, аудит витоку, z.ai BLOCKED (немає free tier + умови дитячих даних не перевірені).
- `FAIRY_CALL_ROADMAP.md`: Етап 2e — проксі; z.ai як заблокований варіант.
- `README.md`: короткі команди запуску.

## Перевірки
1. `npx tsc --noEmit` — 0 помилок.
2. `npm run build` — успіх + check-dist-secrets зелений.
3. `npm test` — тести проксі (ключ, SAFETY_RULES, clamp, rate limit, 405/400/413).
4. Ручний прогін: `npm run dev` → запит до `/api/llm/v1/chat/completions` стрімить відповідь.

## Definition of Done
- У `dist/`, `gh-pages` та історії git немає ключів.
- Публічний клієнт не містить жодного серверного секрету.
- @reviewer не знаходить критичних багів.
