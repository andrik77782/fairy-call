import { loadEnv } from 'vite';

/**
 * GitHub Pages віддає лише статику: /api/llm там не існує.
 * Тому для Pages збірка без абсолютного VITE_LLM_BASE_URL — це гарантовано
 * неробочий сайт. Краще впасти зараз, ніж деплоїти 404.
 *
 * Локальний перегляд Pages-збірки: ALLOW_RELATIVE_LLM=1 npm run build:pages
 */
const env = loadEnv('production', process.cwd(), '');
const base = String(process.env.VITE_LLM_BASE_URL ?? env.VITE_LLM_BASE_URL ?? '').trim();

if (process.env.ALLOW_RELATIVE_LLM === '1') {
  console.log('⚠️  ALLOW_RELATIVE_LLM=1: збірка для перегляду, /api/llm на Pages не працюватиме.');
  process.exit(0);
}

if (!/^https?:\/\//i.test(base)) {
  console.error(
    '❌ Для GitHub Pages потрібен абсолютний VITE_LLM_BASE_URL (адреса вашого проксі).\n' +
      '   Приклад: VITE_LLM_BASE_URL=https://proxy.example.com/api/llm npm run build:pages\n' +
      '   Лише для локального перегляду: ALLOW_RELATIVE_LLM=1 npm run build:pages'
  );
  process.exit(1);
}

if (!/^https:\/\//i.test(base)) {
  console.warn('⚠️  VITE_LLM_BASE_URL без HTTPS — браузер заблокує запити з HTTPS-сторінки Pages.');
}

console.log('✅ Pages-збірка вказуватиме на проксі: ' + base);
