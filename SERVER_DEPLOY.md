# SERVER_DEPLOY: ключ тільки на сервері

## Головне правило
**У публічному клієнті немає API-ключа.** Ключ живе тільки на серверному проксі
(`server/llmProxy.js` → Vite dev-middleware, `server/index.js` або Vercel Function).
У браузер потрапляє лише `VITE_LLM_BASE_URL` (за замовчуванням `/api/llm`).

Заборонено:
- `VITE_LLM_API_KEY` або будь-який `VITE_*` з ключем;
- ключ у `index.html`, `src/`, `dist/`, GitHub Actions secrets, що потрапляють у бандл;
- прямі запити браузера до `api.z.ai` / іншого платного API з ключем.

`npm run build` після `vite build` запускає `scripts/check-dist-secrets.mjs`:
якщо в `dist/` знайдено `sk-...`, Bearer-токен, `LLM_API_KEY`, `VITE_LLM_API_KEY`
або `api.z.ai`, збірка падає.

## Архітектура

```
Браузер ──POST /api/llm/v1/chat/completions──► проксі (ключ + SAFETY_RULES + ліміти)
                                                   │
                                                   ├─► llama-server 127.0.0.1:10100 (режим A/B)
                                                   └─► зовнішній OpenAI-сумісний API (режим C)
```

Проксі:
- додає `Authorization: Bearer $LLM_API_KEY` (лише якщо ключ задано);
- додає канонічні `SAFETY_RULES` до system-повідомлення (клієнт їх не контролює);
- примусово `stream: true`, `max_tokens` ≤ `MAX_TOKENS` (160), temperature 0..1.2;
- лімітує: 20 запитів / 10 хв на IP, 4 одночасні, тіло ≤ 32 КБ, ≤ 20 повідомлень;
- не логує тексти діалогу чи ключ;
- скасовує upstream, якщо клієнт відключився; таймаут 90 с.

## Режим A — локальна розробка
```
npm install
npm run dev
```
Vite піднімає middleware `/api/llm` з тим самим кодом проксі. Upstream за замовчуванням
`http://127.0.0.1:10100/v1/chat/completions` (llama-server). Ключ не потрібен.
Перевірка: `npm test` (мок upstream, без GPU).

## Режим B — власний сервер (рекомендовано для дитячих даних)
Один Node-процес віддає `dist/` і проксі:
```
npm run build
LLM_UPSTREAM_URL=http://127.0.0.1:10100/v1/chat/completions npm start
# http://127.0.0.1:8787
```
Для публічного доступу — reverse proxy (Caddy/Nginx) з HTTPS перед `127.0.0.1:8787`.
Якщо llama-server на іншій машині — тунель (cloudflared) як upstream; ключ усе одно
лишається на нашому проксі. Дані дітей не йдуть у сторонній API.

## Режим C — зовнішній OpenAI-сумісний API
```
LLM_UPSTREAM_URL=https://api.z.ai/api/paas/v4/chat/completions
LLM_API_KEY=...        # ТІЛЬКИ серверна змінна
LLM_MODEL=glm-5.3-flash
npm start
```
Усі запити йдуть через наш проксі; браузер ключа не бачить.

### ⛔ z.ai — BLOCKED для дитячих даних
Перевірено 06.12.2026:
- безкоштовного тарифу немає: тестовий ключ → «Insufficient balance or no resource
  package. Please recharge.»;
- `glm-4.5-flash` зник з каталогу (заміна: `glm-5.3-flash` / `flashx`);
- **умови обробки дитячих даних у privacy-policy не прочитані й не підтверджені.**
До окремого висновку юриста/DPA **не надсилати** ім'я, вік і бажання дитини в z.ai.
Для перших тестів з дітьми — режим B (власна GPU) або провайдер з договором про
обробку даних в EU/UA.

## Vercel
- `api/llm.js` — той самий `createLlmHandler()` як Vercel Function; `vercel.json` переписує
  `/api/llm/:path*` на `/api/llm`.
- У Project Settings → Environment Variables додати **без префікса VITE_**:
  `LLM_UPSTREAM_URL`, `LLM_API_KEY`, `LLM_MODEL`, за потреби `RATE_LIMIT_MAX`,
  `MAX_CONCURRENT`, `ALLOWED_ORIGINS`.
- Функція стрімить SSE; `maxDuration` 60 с у `vercel.json`. Тому `api/llm.js`
  ставить власний таймаут upstream 55 с (можна зменшити через `UPSTREAM_TIMEOUT_MS`)
  — інакше платформа вбиває функцію раніше, ніж проксі коректно закриє стрім.
- In-memory rate limit у serverless діє на інстанс, не глобально; для суворого ліміту
  потрібен Redis/Upstash. Для демо достатньо.

## Відкритий CORS — лише для розробки
`ALLOWED_ORIGINS=*` дозволяє будь-який сайт викликати ваш проксі (і палити ваші
ліміти/ключ). У публічному проді задавайте конкретні джерела через кому,
наприклад `ALLOWED_ORIGINS=https://andrik77782.github.io`.

## GitHub Pages + окремий проксі
GitHub Pages — лише статика. Варіант:
1. Проксі на VPS/Vercel: `https://proxy.example.com/api/llm`.
2. У GitHub Actions: `VITE_LLM_BASE_URL=https://proxy.example.com/api/llm` (це публічний URL, не ключ).
3. На проксі: `ALLOWED_ORIGINS=https://andrik77782.github.io`.
Ключ і `SAFETY_RULES` лишаються на проксі.

**Важливо:** для проєктної сторінки `https://andrik77782.github.io/fairy-call/`
збирайте `npm run build:pages` (Vite base=`/fairy-call/`). Стара збірка `gh-pages`
посилалася на `/assets/...` від кореня й отримувала 404 — її треба перезібрати.

## Аудит витоку ключа (06.12.2026)
Перевірено:
- `dist/` — ключів немає;
- гілка `gh-pages` (`assets/index-*.js`) — ключів немає (лише рядок `Bearer` у коді,
  значення ключа не вбудоване);
- історія git — єдине згадування `sk-` це placeholder `.env.example`
  (`sk-your-key-here`), справжніх ключів немає;
- `opencode.json` прибрано з git-індексу (локальний конфіг, не для публічного репо).

Надалі: `npm run build` блокує витік; ключ додавайте лише в серверні env.

## Чому не власний VPS з GPU зараз
Vercel/Netlify не дають CUDA. VPS з GPU ~$100+/міс — виправдано після перших платних
дзвінків (Етап 4). До того — режим B на нашій RTX 5070 Ti або режим C після перевірки
умов провайдера.
