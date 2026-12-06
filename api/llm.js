import { createLlmHandler } from '../server/llmProxy.js';

// Vercel Function має maxDuration 60 с (див. vercel.json). Власний таймаут
// upstream має бути меншим, інакше платформа вб'є функцію без коректного
// завершення SSE. Дозволяємо перевизначити через env, але не вище 55 с.
const configured = Number(process.env.UPSTREAM_TIMEOUT_MS);
const upstreamTimeoutMs = Number.isFinite(configured) && configured > 0
  ? Math.min(configured, 55_000)
  : 55_000;

const handleLlm = createLlmHandler({ upstreamTimeoutMs });

export default function handler(req, res) {
  return handleLlm(req, res);
}
