import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { createLlmHandler } from './server/llmProxy.js';
import { handleFeedback } from './server/feedback.js';
import { handleTts } from './server/tts.js';

const num = (value) => (value === undefined || value === '' ? undefined : Number(value));
// Той самий строгий парсер, що envBool() у server/llmProxy.js:
// true лише для 1/true/yes/on, false — для 0/false/no/off, решта — не задано.
const bool = (value) => {
  if (value === undefined || value === '') return undefined;
  const normalized = String(value).toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  console.warn(`[fairy-call] невідоме значення прапорця "${value}" — ігнорую`);
  return undefined;
};

/**
 * У dev-режимі /api/llm обробляє ТОЙ САМИЙ проксі, що і в проді.
 * Передаємо всі серверні змінні явно: loadEnv читає .env-файли, а не process.env,
 * тому без цього dev поводився б інакше за прод (IP, Upstash, REQUIRE_ORIGIN).
 */
function llmProxyPlugin(mode) {
  return {
    name: 'fairy-call-llm-proxy',
    apply: 'serve',
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), '');
      const handler = createLlmHandler({
        upstreamUrl: env.LLM_UPSTREAM_URL,
        apiKey: env.LLM_API_KEY,
        model: env.LLM_MODEL,
        rateLimitMax: num(env.RATE_LIMIT_MAX),
        rateLimitWindowMs: num(env.RATE_LIMIT_WINDOW_MS),
        maxConcurrent: num(env.MAX_CONCURRENT),
        maxBodyBytes: num(env.MAX_BODY_BYTES),
        maxTokens: num(env.MAX_TOKENS),
        temperature: num(env.LLM_TEMPERATURE),
        maxAssistantMessages: num(env.MAX_ASSISTANT_MESSAGES),
        disableThinking: bool(env.LLM_DISABLE_THINKING),
        outputGuard: bool(env.LLM_OUTPUT_GUARD),
        moderationUrl: env.MODERATION_URL || undefined,
        moderationApiKey: env.MODERATION_API_KEY || undefined,
        moderationModel: env.MODERATION_MODEL || undefined,
        moderationTimeoutMs: num(env.MODERATION_TIMEOUT_MS),
        moderationFailMode: env.MODERATION_FAIL_MODE || undefined,
        moderationCategories: env.MODERATION_CATEGORIES
          ? env.MODERATION_CATEGORIES.split(',').map((item) => item.trim()).filter(Boolean)
          : undefined,
        allowedOrigins: env.ALLOWED_ORIGINS
          ? env.ALLOWED_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean)
          : undefined,
        upstreamTimeoutMs: num(env.UPSTREAM_TIMEOUT_MS),
        upstreamHeaders: env.LLM_UPSTREAM_HEADERS || undefined,
        requireOrigin: bool(env.REQUIRE_ORIGIN),
        trustedIpHeader: env.TRUSTED_IP_HEADER || undefined,
        trustProxy: bool(env.TRUST_PROXY),
        rateLimitStore: env.RATE_LIMIT_STORE || undefined,
        upstashUrl: env.UPSTASH_REDIS_REST_URL || undefined,
        upstashToken: env.UPSTASH_REDIS_REST_TOKEN || undefined,
      });

      server.middlewares.use((req, res, next) => {
        if (!req.url || !(req.url === '/api/llm' || req.url.startsWith('/api/llm/'))) {
          next();
          return;
        }
        handler(req, res).catch(next);
      });

      // Форма зворотного зв'язку — той самий обробник, що і Vercel-функція.
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/feedback')) {
          next();
          return;
        }
        handleFeedback(req, res).catch(next);
      });

      // Серверний TTS — той самий обробник, що і Vercel-функція.
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/tts')) {
          next();
          return;
        }
        handleTts(req, res).catch(next);
      });

      server.config.logger.info(
        '[fairy-call] LLM-проксі: /api/llm → ' +
          (env.LLM_UPSTREAM_URL || 'http://127.0.0.1:10100/v1/chat/completions')
      );
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), llmProxyPlugin(mode)],
}));
