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
npm run build:pages   # те саме, але з base=/fairy-call/ для GitHub Pages
```

## Прод
```bash
npm run build
LLM_UPSTREAM_URL=http://127.0.0.1:10100/v1/chat/completions npm start
```
Статика `dist/` + `/api/llm` на одному Node-сервері. Деталі, Vercel і заборона
`VITE_LLM_API_KEY` — у [SERVER_DEPLOY.md](./SERVER_DEPLOY.md).

## Безпека
- API-ключ ніколи не потрапляє в браузер: лише серверні `LLM_API_KEY`.
- `SAFETY_RULES` додає проксі, клієнт їх не контролює.
- Ліміти запитів, розміру тіла й токенів — у проксі.
- `npm run build` падає, якщо в `dist/` знайдено ключ.
