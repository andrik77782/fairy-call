# TASK_SPEC: Лендінг у стилі «Santa's Call» (редизайн)

## Мета
Переробити головну сторінку `src/app/page.tsx` у повноцінний лендінг
у стилі макета `13225292495587329-juice-1.html` (бордовий фон, червоні акценти,
Nunito/Manrope), але під РЕАЛЬНИЙ контент Fairy Call: 5 героїв, голосовий
дзвінок, звіт лише на екрані, Telegram/email-контакт, згода батьків.

## Обмеження
- Стиль НЕ змінюємо: бордо `#320712`, акцент `#e03131`, cream `#f6e5e1`.
- Tailwind (v4, `@import "tailwindcss"`) + CSS-змінні в `src/app/globals.css`.
  Шрифти Manrope 400/500/700 і Nunito 900 — через Google Fonts у `index.html`.
- Логіка дзвінка (hooks, стани config/simulating/success, TTS-черга, LLM) — НЕ чіпати,
  лише переупакувати в нову візуальну оболонку.
- Секретів і `VITE_*` ключів не додавати. Текст — українською.
- Нових залежностей не додавати.

## Секції лендінгу (зверху вниз)
1. **Snow cap** — біла SVG-хвиля зверху (як у макеті).
2. **Header** — brand «КАЗКОВИЙ ДЗВІНОК» + сніжинка-логотип; навігація:
   `#how` «Як це працює», `#order` «Замовити дзвінок» (btn-outline).
3. **Hero** — 3D-вирізи (серце праворуч, шапка Санти ліворуч) + великий заголовок
   з line-mask анімацією; підзаголовок про дзвінок казкового героя; CTA-ред-пілюля
   `#order`.
4. **Showcase** — фото дівчини з телефоном (700px, rounded), speech-bubble
   «Привіт, це Санта!», бейдж «телефон + зірка», червона order-картка з текстом
   «Замовте передбачувану непередбачуваність». Scroll-reveal через IntersectionObserver.
5. **How it works** — два стовпці: заголовок з акцентом + копія «як це працює»
   (батьки вводять ім'я -> дитина говорить -> герой озвучує/слухає LLM -> звіт на екрані)
   + CTA.
6. **Heroes («Оберіть героя»)** — секція з 5 героями замість benefits-бейджів:
   кожен герой — картка вибору (емодзі-аватар, name, badge, description,
   стан «Обрано»). Працює з існуючим `selectedChar`.
7. **Ticker** — великий Nunito-900 рух «ДЗВІНОК ✦ МАГІЯ» scroll-tied, як у макеті.
8. **Reviews** — 6 карток відгуків (взяти з макета).
9. **Safety** — «Ваша дитина — у безпеці» + гарантії (дані не для тренування ШІ,
   перервати дзвінок можна, звіт лише на екрані) + CTA.
10. **Festive banner + форма замовлення** `#order` — великий wordmark
    «КАЗКОВИЙ ДЗВІНОК», форма: ім'я дитини, вік дитини (select 3–12),
    контакт батьків (Telegram/email — перемикач як зараз), згода (checkbox з
    посиланням на /privacy.html), submit-біла пілюля. Стани simulating/success —
    у тому ж банері або простим блоком під ним (екран дзвінка: «Дзвонимо…»,
    репліки героя, кнопка «Завершити дзвінок»; success — бажання дитини).
11. **Footer** — © 2026 Казковий Дзвінок; Privacy Policy -> /privacy.html.

## Файли
- `src/app/page.tsx` — повний редизайн (усі секції).
- `src/app/globals.css` — кольори/шрифти макета у `@theme`, keyframes
  (snowCapGrow, uncoverLine, fadeInSoft, settleHeart/settleHat), selection-кольори.
- `index.html` — `<html lang="uk">`, title «Казковий Дзвінок — дзвінок від
  казкового героя», Google Fonts (Manrope + Nunito 900).
- `src/hooks/*`, `src/data/characters.ts`, `server/*` — без змін логіки.

## Анімації (за макетом)
Snow-cap grow, line-mask hero, scroll-reveal для showcase та банера
(`is-visible` через IntersectionObserver), ticker scroll-tied, hover-стани кнопок.
`prefers-reduced-motion` — вимикати.

## Фото
Зображення з макета (tryjuice.ai URLs): cutout-heart, cutout-hat,
photo-frame girl, portrait girl, small heart — захардкодити URL з макета
(потім можна замінити на локальні у public/).

## Перевірки
1. `npx tsc --noEmit` — 0 помилок.
2. `npm run build` — успіх + check-dist-secrets зелений.
3. `npm test` — без змін, зелені.
4. Ручний прогін `npm run dev` — усі секції й три стани дзвінка працюють.

## Definition of Done
- Візуально сторінка повторює стиль макета (бордо/червоний/cream, Nunito wordmark).
- Контент — про реальний продукт (5 героїв, голосовий дзвінок, звіт на екрані).
- Typecheck/build/test зелені.
