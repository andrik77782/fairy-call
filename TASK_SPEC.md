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
  - `max_tokens` clamp до `MAX_TOKENS` (160), `stream: true` примусово; `temperature`
    задає лише сервер (`LLM_TEMPERATURE`, 0.55), значення клієнта ігнорується.
  - System-повідомлення збирає СЕРВЕР: промпт героя (`server/characters.js`) + ім'я/вік + `SAFETY_RULES`. Клієнт надсилає лише `characterId`, `childName`, `childAge`, `messages`; `role: "system"` відхиляється.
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

## E. Етап 2f — hardening після рев'ю №4
1. **Промпт на сервері.** `server/characters.js`: промпти 5 героїв + `buildSystemPrompt()`.
   `systemPrompt` видалено з `src/data/characters.ts` (клієнт його не бачить).
   Проксі відхиляє `role: "system"` і невідомий `characterId` (400).
   Ім'я дитини санітизується (перше слово, ≤40 символів, без пунктуації/керівних символів),
   вік — ціле 2–14, інакше ігнорується.
2. **Origin обов'язковий.** POST без `Origin` → 403 (`REQUIRE_ORIGIN=0` для CLI).
   У документації чесно: це відсікає curl/скрипт, але не криптографічний захист.
3. **Довірений IP.** За замовчуванням — адреса сокета; `X-Forwarded-For` довіряємо лише
   з `TRUST_PROXY=1`/Vercel або через `TRUSTED_IP_HEADER` (напр. `cf-connecting-ip`).
4. **Спільний ліміт.** `RATE_LIMIT_STORE=upstash` + REST-ключ: атомарний INCR+PEXPIRE
   через Lua; fallback на пам'ять з одним warning. Головний запобіжник витрат —
   білінг-ліміт у провайдера.
5. **Приватність.** `public/privacy.html` — політика українською; узгоджене
   формулювання про звіт («лише на екрані»), згода з посиланням на політику.
6. **Peer-рев'ю:** виправлено таймаут Vercel (55 с), повтор озвучення через TTS-чергу,
   загальний патерн `VITE_*KEY/TOKEN/SECRET` у check-dist-secrets.
7. **Prototype-chain (критичне):** `characterId` перевіряється через `Object.hasOwn`;
   `constructor`/`__proto__`/`toString` більше не потрапляють у system-промпт (тест).
8. **Закритий тунель:** `LLM_UPSTREAM_HEADERS` (JSON) додає серверні заголовки
   до upstream (Cloudflare Access service token). `host`/`content-type`/`authorization`
   підмінити неможливо; значення не логуються; некоректний JSON не ламає проксі.
9. **Reasoning-моделі:** проксі додає `chat_template_kwargs.enable_thinking=false`
   (інакше весь `max_tokens` іде в `reasoning_content`, а `content` порожній);
   `LLM_DISABLE_THINKING=0` для провайдерів без цього поля. Перевірено: без
   параметра 60/60 дельт у reasoning і 0 content, з параметром — 58 дельт content.
10. **Фільтр виходу:** `server/outputGuard.js` перевіряє шматки `delta.content` до
   відправки кожного шматка (таємниці, телефони, e-mail, адреси), обриває стрім і
   замінює **завершення** фрази безпечним. Уже відправлений початок не відкликається —
   це чесно описано в `SERVER_DEPLOY.md`; TTS чекає кінця речення, але гарантії
   «жодного слова» немає. Шаблон вулиць вузький: назва з великої літери + номер
   (тести на «вулиця вкрита снігом»). `LLM_OUTPUT_GUARD=0` вимикає.
   SAFETY_RULES: кризовий протокол (116 111 / 0 800 500 225, без обіцянок таємниці),
   заборона вигаданих адрес і «стеження». Red-team 5×5 — повторно після змін.
11. **Модерація входу (опційно):** `server/moderation.js` викликає OpenAI-сумісний
   `/v1/moderations` для останньої репліки дитини до відправки моделі; без
   `MODERATION_URL` вимкнена. `MODERATION_FAIL_MODE=open|closed` (для комерції —
   closed), категорії налаштовуються й типово включають загальні `self-harm` і
   `violence`. Повідомлення дитині залежить від категорії: self-harm → «ти був чи
   була в безпеці» + 116 111 / 0 800 500 225; violence → дорослий + 116 111.
   Текст не логується, лише категорія. Тести: блокування, пропуск, fail-open,
   fail-closed, номери лінії.
12. **Стабільний тунель:** `tools/setup_named_tunnel.ps1` створює named tunnel,
   DNS-запис і конфіг; Access service token додається через `LLM_UPSTREAM_HEADERS`.
   Quick tunnel — лише для тестів (ефемерний, відкритий, без гарантій SSE).
13. **Дрібні:** `X-Forwarded-Host` лише за довіреним проксі + перевірка схеми;
   Upstash без креденшелів — голосна помилка на старті; `ALLOWED_ORIGINS` нормалізується;
   нецілий вік відкидається; ім'я для greeting санітизується на клієнті; згода
   скидається після «Нового дзвінка»; privacy-політика уточнена (хто обробляє,
   контакт батьків лише в браузері, IP-ключ Upstash).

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
- Публічний клієнт не містить жодного серверного секрету чи системного промпту.
- @reviewer не знаходить критичних багів.
- `npm test` покриває: серверний промпт, відмову `role:"system"`, невідомого героя,
  санітизацію імені, обов'язковий Origin, недовіру до `X-Forwarded-For`,
  довірений IP-заголовок, Upstash-ліміт.
