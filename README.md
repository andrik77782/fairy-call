# Вебсайт «Казковий Дзвінок»

Український інтерактивний сервіс для батьків, який допомагає дізнатися заповітне бажання
дитини через симуляцію дзвінка з казковим героєм.

## Швидкий старт
```bash
npm install
npm run dev
```
Vite піднімає SPA і серверний проксі `/api/llm` (той самий код, що в проді).
Upstream за замовчуванням — `http://127.0.0.1:10100/v1/chat/completions` (llama-server).

## Перевірки
```bash
npm run typecheck     # tsc --noEmit
npm test              # тести проксі на мок-upstream
npm run build         # vite build + перевірка dist на витік ключів
npm run build:pages   # base=/fairy-call/; вимагає абсолютний VITE_LLM_BASE_URL

```

## Прод
```bash
npm run build
LLM_UPSTREAM_URL=http://127.0.0.1:10100/v1/chat/completions npm start
```
Статика `dist/` + `/api/llm` на одному Node-сервері. Деталі, Vercel і заборона
`VITE_LLM_API_KEY` — у [SERVER_DEPLOY.md](./SERVER_DEPLOY.md).

Публічний демо-стенд: <https://fairy-call.vercel.app> — сайт і проксі на одному
домені, upstream — власна GPU через cloudflared-тунель.

## Безпека
- API-ключ ніколи не потрапляє в браузер: лише серверні `LLM_API_KEY`.
- Клієнт надсилає тільки `characterId`, ім'я, вік і репліки дитини. Промпт героя
  і `SAFETY_RULES` збирає сервер (`server/characters.js`), тому підмінити роль
  через `system`-повідомлення неможливо.
- POST без `Origin` відхиляється; IP для ліміту не береться з `X-Forwarded-For`,
  якщо це не налаштовано явно. За TLS-проксі (Caddy/Nginx/Cloudflare/тунель)
  обов'язково задайте `TRUST_PROXY=1` або `TRUSTED_IP_HEADER`, інакше same-origin
  POST з `https` отримає 403 — сервер попереджає про це на старті.
- Ліміти запитів, розміру тіла й токенів — у проксі; для Vercel — Upstash-ліміт.
- `npm run build` падає, якщо в `dist/` знайдено ключ.

## Приватність
Політика конфіденційності — `public/privacy.html` (доступна як `/privacy.html`
і копіюється в `dist/` при збірці).
