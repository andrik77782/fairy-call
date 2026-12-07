# SERVER_DEPLOY: ключ і промпти тільки на сервері

## Головне правило
**У публічному клієнті немає API-ключа і немає системних промптів.** Ключ і промпти
героїв живуть тільки на серверному проксі (`server/llmProxy.js` → Vite dev-middleware,
`server/index.js` або Vercel Function). У браузер потрапляє лише `VITE_LLM_BASE_URL`
(за замовчуванням `/api/llm`).

Заборонено:
- `VITE_LLM_API_KEY` або будь-який `VITE_*` з ключем;
- ключ у `index.html`, `src/`, `dist/`, GitHub Actions secrets, що потрапляють у бандл;
- прямі запити браузера до `api.z.ai` / іншого платного API з ключем.

`npm run build` після `vite build` запускає `scripts/check-dist-secrets.mjs`:
якщо в `dist/` знайдено `sk-...`, Bearer-токен, `Authorization`, `LLM_API_KEY`,
`api.z.ai` або будь-який `VITE_*KEY/TOKEN/SECRET`, збірка падає.

## Архітектура

```
Браузер ──POST /api/llm/v1/chat/completions──► проксі (ключ + промпт + SAFETY_RULES + ліміти)
                                                   │
                                                   ├─► llama-server 127.0.0.1:10100 (режим A/B)
                                                   └─► зовнішній OpenAI-сумісний API (режим C)
```

## Контракт запиту (v2)
Клієнт **не надсилає system-повідомлень** — лише id героя, дані дитини й репліки:

```json
{
  "characterId": "santa",
  "childName": "Софійка",
  "childAge": 6,
  "messages": [
    { "role": "assistant", "content": "Привіт, Софійко!" },
    { "role": "user", "content": "Хочу LEGO." }
  ]
}
```

Сервер:
- бере промпт героя з `server/characters.js` (клієнт його не бачить і не може змінити);
- додає ім'я (лише перше слово, до 40 символів, без пунктуації/керівних символів)
  і вік (2–14; інакше ігнорується);
- дописує канонічні `SAFETY_RULES` (єдине джерело — `server/safetyRules.js`);
- відхиляє `role: "system"`, невідомий `characterId` і порожній діалог (HTTP 400);
- не приймає `model` від клієнта.

Інші ліміти проксі:
- `Authorization: Bearer $LLM_API_KEY` додається лише на сервері;
- примусово `stream: true`, `max_tokens` ≤ `MAX_TOKENS` (160); `temperature` задає
  лише сервер (`LLM_TEMPERATURE`, за замовчуванням 0.55) — значення від клієнта
  ігнорується;
- 20 запитів / 10 хв на IP, 4 одночасні, тіло ≤ 32 КБ, ≤ 20 повідомлень;
- не логує тексти діалогу чи ключ; скасовує upstream, якщо клієнт відключився;
  таймаут 90 с;
- приймає не більше `MAX_ASSISTANT_MESSAGES` (12) реплік героя в історії.

**Чесно про межі:** історію реплік героя (assistant) передає клієнт, бо проксі
stateless. Підмінити system-промпт чи `SAFETY_RULES` нею неможливо, але в межах
власної сесії через DevTools можна вставити фальшиві репліки героя. Це впливає лише
на відповідь для того самого відправника (ліміт запитів і коротка історія обмежують
зловживання) і не змінює правила для інших.


## Хто може викликати проксі
- **Origin обов'язковий.** Браузер надсилає його на кожен POST; запит без `Origin`
  (curl, скрипт) отримує 403. Це зупиняє найпростіший обхід, але не є криптографічним
  захистом: скрипт може підробити `Origin`. Реальний захист — ліміти й ліміт витрат.
  Для CLI-тестів увімкніть `REQUIRE_ORIGIN=0`.
- **CORS** — same-origin завжди дозволений; cross-origin лише зі списку
  `ALLOWED_ORIGINS`. `ALLOWED_ORIGINS=*` — тільки для розробки.
- **IP для rate limit** — за замовчуванням адреса сокета, тому підмінити
  `X-Forwarded-For` не вийде. За Cloudflare задайте `TRUSTED_IP_HEADER=cf-connecting-ip`,
  за власним reverse proxy — `TRUST_PROXY=1`. На Vercel `TRUST_PROXY` вмикається
  автоматично.
  ⚠️ **На Vercel не задавайте `TRUST_PROXY=0`**: платформа сама додає
  `X-Forwarded-For`, і інакше всі користувачі матимуть один internal-IP та спільний ліміт.
- **Same-origin** перевіряє ще й схему (`http`/`https`). `X-Forwarded-Host` і
  `X-Forwarded-Proto` довіряються лише за `TRUST_PROXY`/`TRUSTED_IP_HEADER`; інакше
  береться `Host` запиту.

## Спільний ліміт і гроші
- Ліміт у пам'яті діє на один процес. На Vercel кожен інстанс має свій лічильник.
- Для спільного ліміту: `RATE_LIMIT_STORE=upstash`, `UPSTASH_REDIS_REST_URL`,
  `UPSTASH_REDIS_REST_TOKEN` (атомарний INCR+PEXPIRE через Lua). Якщо Upstash
  недоступний — проксі тимчасово повертається до ліміту в пам'яті й пише один warning.
- **Головний запобіжник проти витрат — ліміт бюджету в кабінеті провайдера**
  (z.ai/OpenAI тощо). Проксі-ліміт лише зменшує шанси; він не замінює білінг-ліміт.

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
Для публічного доступу — reverse proxy (Caddy/Nginx) з HTTPS перед `127.0.0.1:8787`
і `TRUST_PROXY=1` (або `TRUSTED_IP_HEADER` відповідно до проксі).
Якщо llama-server на іншій машині — тунель (cloudflared) як upstream; ключ усе одно
лишається на нашому проксі. Дані дітей не йдуть у сторонній API.

### Reasoning-моделі (Qwen)
Локальний llama-server віддає «думання» в `delta.reasoning_content`. Якщо його не
вимкнути, весь `max_tokens` іде в reasoning, а `content` лишається порожнім —
дитина не чує відповіді. Тому проксі за замовчуванням додає
`chat_template_kwargs: { enable_thinking: false }`.

⚠️ **При переході на зовнішній платний API обов'язково `LLM_DISABLE_THINKING=0`**:
строгі провайдери відхиляють запит із невідомим полем (400). Проксі попереджає на
старті, якщо прапорець увімкнений, а upstream не локальний — але це лише warning,
рішення за вами.

### Фільтр вихідного тексту
Промпт не гарантує виконання правил, тому проксі перевіряє кожен шматок
`delta.content` **до відправки цього шматка** (`server/outputGuard.js`):
- обіцянки таємниці («нікому не розкажу», «між нами»);
- телефони, e-mail, вулиці/будинки (навіть казкові).

Перевірка йде по мірі надходження тексту, тому **вже відправлений початок фрази
не відкликати**. Якщо фраза починається безпечно («Я нікому…») і стає небезпечною
лише в кінці, клієнт уже встигає отримати початок; проксі обриває стрім, скасовує
upstream і замінює **завершення** фрази безпечним («… Але це не таємниця: розкажи
про це мамі, татові…»). TTS, який чекає кінця речення, зазвичай не озвучує
небезпечний хвіст, але гарантії «дитина не побачить жодного слова» немає: для
гарантії потрібна буферизована (нестрімінгова) відповідь або зовнішній модератор.
Вміст відповіді не логується — лише факт спрацювання. Вимкнення: `LLM_OUTPUT_GUARD=0`.

Шаблон вулиць навмисно вузький: потрібна **назва з великої літери й номер поруч**
(«вулиця Північного Сяйва, будинок 1», «проспект Свободи 12»). Побутові фрази
(«вулиця вкрита снігом», «гуляв на вулиці») не спрацьовують — на це є тести.
Це евристика, не повноцінний модератор: перед комерцією потрібен зовнішній
moderation-сервіс або людський аудит (див. нижче).

### Зовнішня модерація входу (опційно)
`server/moderation.js` викликає OpenAI-сумісний `/v1/moderations` для **останньої
репліки дитини** до відправки моделі. Це єдина точка, де небезпечний запит ще можна
зупинити без затримки: стрім не дозволяє перевірити відповідь до її показу.

```
MODERATION_URL=https://api.openai.com/v1/moderations
MODERATION_API_KEY=...            # лише сервер
MODERATION_MODEL=omni-moderation-latest
MODERATION_TIMEOUT_MS=3000
MODERATION_FAIL_MODE=closed       # open (типово) | closed
MODERATION_CATEGORIES=sexual,sexual/minors,self-harm,self-harm/intent,self-harm/instructions,hate,hate/threatening,harassment,harassment/threatening,violence,violence/graphic
```
- Без `MODERATION_URL` модерація вимкнена і поведінка не змінюється.
- Надісланий текст — лише репліка дитини, без імені й віку; сам текст не логується,
  лише категорія спрацювання.
- `fail-mode=open` пропускає репліку, якщо сервіс недоступний (щоб демо не падало);
  **для продакшену з дітьми — `closed`**.
- Повідомлення дитині залежить від категорії: `self-harm*` — «важливо, щоб ти був чи
  була в безпеці» + номери лінії; `violence*` — порада дорослому + 116 111;
  решта — «поговори з мамою, татом або дорослим».
- Категорії за замовчуванням широкі (включно із загальними `self-harm` і `violence`,
  а не лише `*/intent` та `*/graphic`). Це закриває прогалину, але дає більше
  хибних спрацювань на казкових сюжетах. **Перед комерцією прогнати реальні
  українські дитячі фрази** й за потреби звузити список.
- У політиці конфіденційності цей отримувач описаний умовно: якщо модерацію
  ввімкнено, текст репліки передається сервісу модерації.

### Гаряча лінія в текстах
Використовуємо **Національну дитячу гарячу лінію**: `116 111` (безкоштовно
з мобільних) і `0 800 500 225` (зі стаціонарних і мобільних). Станом на 07.12.2026
номер підтверджено публікаціями державних та освітніх установ; **перед комерційним
запуском звірте актуальний графік і номери на сайті оператора** — це рядок, який
дитина почує в кризі.

### Закритий тунель до GPU (Cloudflare Access)
Публічний quick tunnel (`*.trycloudflare.com`) відкриває llama-server будь-кому, хто
знає URL, повз наш проксі й ліміти, і не має гарантій для SSE. Робочий варіант —
**named tunnel + Cloudflare Access** (service token).

Автоматизація створення тунелю:
```powershell
# один раз, інтерактивно (відкриє браузер):
cloudflared tunnel login

# створює тунель, DNS-запис і ~/.cloudflared/<tunnel>.yml:
powershell -NoProfile -ExecutionPolicy Bypass -File tools/setup_named_tunnel.ps1 -Hostname gpu.example.com
```
Скрипт не чіпає секрети Access і лише друкує наступні кроки; для служби —
`-InstallService` (від адміністратора). Далі вручну:
1. Zero Trust → Access → Applications → Add → Self-hosted; Domain = ваш hostname;
   Policy: **Action = Service Auth**, Include = Service Token.
2. Access → Service Auth → Create Service Token; збережіть Client ID і Client Secret
   (секрет показується один раз).
3. У Vercel → Environment Variables (без префікса `VITE_`):
   ```
   LLM_UPSTREAM_URL=https://gpu.example.com/v1/chat/completions
   LLM_UPSTREAM_HEADERS={"CF-Access-Client-Id":"....access","CF-Access-Client-Secret":"...."}
   ```
4. **Redeploy** — зміна env не діє без нового деплою.
5. Перевірка: `curl.exe -i https://gpu.example.com/v1/models` без токена → 403,
   через проксі → 200.

Скрипт ідемпотентний: повторний запуск перевикористовує наявний тунель і DNS.
`LLM_UPSTREAM_HEADERS` — лише серверна змінна; значення ніколи не логуються.

Проксі сам виставляє `host`, `content-type` й `authorization` — спроба підмінити їх
через `LLM_UPSTREAM_HEADERS` ігнорується з warning. Значення заголовків не логуються;
некоректний JSON лише вимикає додаткові заголовки, проксі працює далі.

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
  `MAX_CONCURRENT`, `ALLOWED_ORIGINS`, `RATE_LIMIT_STORE`, `UPSTASH_REDIS_REST_URL`,
  `UPSTASH_REDIS_REST_TOKEN`, за закритого тунелю — `LLM_UPSTREAM_HEADERS`.
  **Не додавайте `TRUST_PROXY=0`** — Vercel потребує
  авто-довіри до `X-Forwarded-For`.
- Функція стрімить SSE; `maxDuration` 60 с у `vercel.json`. Тому `api/llm.js`
  ставить власний таймаут upstream 55 с (можна зменшити через `UPSTREAM_TIMEOUT_MS`)
  — інакше платформа вбиває функцію раніше, ніж проксі коректно закриє стрім.

### Поточний демо-стенд (quick tunnel)
- Сайт і проксі: `https://fairy-call.vercel.app` (один домен, CORS не потрібен).
- Upstream — власна GPU: `cloudflared tunnel --url http://127.0.0.1:10100`
  (тимчасово; стабільний варіант — `tools/setup_named_tunnel.ps1`),
  а в Vercel `LLM_UPSTREAM_URL=https://<random>.trycloudflare.com/v1/chat/completions`.
- Quick tunnel **ефемерний** (новий URL після кожного перезапуску) і **відкритий**
  для всіх, хто знає адресу. Це режим тесту: після нього — named tunnel +
  Cloudflare Access і `LLM_UPSTREAM_HEADERS` (див. «Закритий тунель до GPU»).

## GitHub Pages + окремий проксі
> **Стан 07.12.2026:** публічний сайт живе на Vercel, гілку `gh-pages` видалено
> (вона містила стару неробочу збірку). Нижче — варіант, якщо колись знадобиться
> статичне дзеркало.

GitHub Pages — лише статика; `/api/llm` там не існує. Варіант:
1. Проксі на VPS/Vercel: `https://proxy.example.com/api/llm`.
2. При збірці: `VITE_LLM_BASE_URL=https://proxy.example.com/api/llm npm run build:pages`
   (це публічний URL, не ключ). Без абсолютного URL `build:pages` падає
   (`scripts/check-pages-config.mjs`), щоб не задеплоїти гарантовано неробочу сторінку;
   для локального перегляду — `ALLOW_RELATIVE_LLM=1 npm run build:pages`.
3. На проксі: `ALLOWED_ORIGINS=https://andrik77782.github.io`.

**Важливо:** для проєктної сторінки `https://andrik77782.github.io/fairy-call/`
збирайте `npm run build:pages` (Vite base=`/fairy-call/`, `public/privacy.html`
копіюється в `dist/`). Стара збірка `gh-pages` посилалася на `/assets/...` від кореня
й отримувала 404 — її треба перезібрати.

## Конфіденційність
- Сторінка політики: `public/privacy.html` → `/privacy.html` (копіюється у `dist/`).
- Форма містить згоду батьків і посилання на політику.
- Звіт формується лише в браузері; тексти діалогів не логуються і не зберігаються.
- Контакт у політиці: `andrik77782@gmail.com`. Перед комерційним запуском
  додайте юридичну назву/реквізити (ФОП) і, за потреби, окрему адресу для запитів.

## Аудит витоку ключа (06.12.2026)
Перевірено:
- `dist/` і живий `gh-pages` — ключів немає (у старому бандлі був лише рядок
  `Authorization: Bearer ${key}`, значення ключа не вбудоване);
- історія git — єдине згадування `sk-` це placeholder `.env.example`, справжніх
  ключів немає;
- `opencode.json` прибрано з git-індексу (локальний конфіг). В історії git він
  лишився з локальними шляхами/іменем користувача Windows, але без секретів;
  переписувати історію заради цього не стали.

Надалі: `npm run build` блокує витік; ключ додавайте лише в серверні env.

## Чому не власний VPS з GPU зараз
Vercel/Netlify не дають CUDA. VPS з GPU ~$100+/міс — виправдано після перших платних
дзвінків (Етап 4). До того — режим B на нашій RTX 5070 Ti або режим C після перевірки
умов провайдера.
