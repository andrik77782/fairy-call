import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { createLlmHandler } from './server/llmProxy.js';

/**
 * У dev-режимі /api/llm обробляє ТОЙ САМИЙ проксі, що і в проді:
 * ключ, SAFETY_RULES і ліміти перевіряються однаково.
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
        rateLimitMax: env.RATE_LIMIT_MAX ? Number(env.RATE_LIMIT_MAX) : undefined,
        rateLimitWindowMs: env.RATE_LIMIT_WINDOW_MS ? Number(env.RATE_LIMIT_WINDOW_MS) : undefined,
        maxConcurrent: env.MAX_CONCURRENT ? Number(env.MAX_CONCURRENT) : undefined,
        maxBodyBytes: env.MAX_BODY_BYTES ? Number(env.MAX_BODY_BYTES) : undefined,
        maxTokens: env.MAX_TOKENS ? Number(env.MAX_TOKENS) : undefined,
        allowedOrigins: env.ALLOWED_ORIGINS
          ? env.ALLOWED_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean)
          : undefined,
        upstreamTimeoutMs: env.UPSTREAM_TIMEOUT_MS ? Number(env.UPSTREAM_TIMEOUT_MS) : undefined,
      });

      server.middlewares.use((req, res, next) => {
        if (!req.url || !(req.url === '/api/llm' || req.url.startsWith('/api/llm/'))) {
          next();
          return;
        }
        handler(req, res).catch(next);
      });

      server.config.logger.info('[fairy-call] LLM-проксі: /api/llm → ' + (env.LLM_UPSTREAM_URL || 'http://127.0.0.1:10100/v1/chat/completions'));
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), llmProxyPlugin(mode)],
}));
