import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLlmHandler } from './llmProxy.js';

// .env читаємо лише на сервері; VITE_-змінні сюди не потрібні.
try {
  process.loadEnvFile?.();
} catch (error) {
  if (error?.code !== 'ENOENT') console.warn('[env] не вдалося прочитати .env:', error?.message || error);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const anonymizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || '0.0.0.0';
const handleLlm = createLlmHandler();

const MIME = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}));

function sendText(res, statusCode, text) {
  const body = Buffer.from(text, 'utf8');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Length', String(body.length));
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

async function sendFile(req, res, filePath, cacheControl) {
  const info = await stat(filePath);
  if (!info.isFile()) {
    const error = new Error('Not a file');
    error.code = 'ENOENT';
    throw error;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME.get(path.extname(filePath).toLowerCase()) || 'application/octet-stream');
  res.setHeader('Content-Length', String(info.size));
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await new Promise((resolve) => {
    const stream = createReadStream(filePath);
    stream.on('error', () => resolve());
    res.on('close', resolve);
    stream.pipe(res);
    stream.on('end', resolve);
  });
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  if (url.pathname === '/healthz') {
    const body = Buffer.from(JSON.stringify({ ok: true, uptime: Math.round(process.uptime()) }), 'utf8');
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(body.length));
    res.end(body);
    return;
  }

  if (url.pathname === '/api/llm' || url.pathname.startsWith('/api/llm/')) {
    await handleLlm(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendText(res, 405, 'Method Not Allowed');
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  const relative = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  const filePath = path.join(root, relative);
  if (filePath !== root && !filePath.startsWith(anonymizedRoot)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  const isAsset = relative.startsWith('assets/');
  const cacheControl = isAsset ? 'public, max-age=31536000, immutable' : 'no-cache';

  try {
    await sendFile(req, res, filePath === root ? path.join(root, 'index.html') : filePath, cacheControl);
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
      console.error('[static]', error?.message || error);
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
      else res.end();
      return;
    }
    // SPA fallback: будь-який маршрут без крапки в останньому сегменті → index.html.
    const lastSegment = relative.split('/').pop() || '';
    if (lastSegment.includes('.')) {
      sendText(res, 404, 'Not Found');
      return;
    }
    try {
      await sendFile(req, res, path.join(root, 'index.html'), 'no-cache');
    } catch {
      sendText(res, 404, 'Not Found');
    }
  }
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 65_000;

server.listen(port, host, () => {
  console.log(`[fairy-call] http://${host}:${port} (dist: ${root})`);
  console.log('[fairy-call] LLM проксі: /api/llm → ' + (process.env.LLM_UPSTREAM_URL || 'http://127.0.0.1:10100/v1/chat/completions'));
  if (!process.env.LLM_API_KEY) console.log('[fairy-call] LLM_API_KEY не задано (локальний llama-server без ключа).');

  const trustProxy = ['1', 'true', 'yes', 'on'].includes(String(process.env.TRUST_PROXY ?? '').toLowerCase());
  const trustedHeader = process.env.TRUSTED_IP_HEADER;
  if (trustedHeader) {
    console.log('[fairy-call] IP для ліміту: заголовок ' + trustedHeader + ', Origin: довіряємо проксі.');
  } else if (trustProxy) {
    console.log('[fairy-call] IP для ліміту: X-Forwarded-For (TRUST_PROXY).');
  } else {
    console.log(
      '[fairy-call] IP/Origin: сокет напряму. Якщо попереду TLS-проксі (Caddy/Nginx/Cloudflare), ' +
        'задайте TRUST_PROXY=1 або TRUSTED_IP_HEADER, інакше same-origin POST з https отримає 403.'
    );
  }
});

function shutdown(signal) {
  console.log(`[fairy-call] ${signal}: завершую роботу...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
