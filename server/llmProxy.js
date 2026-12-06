import { SAFETY_RULES } from './safetyRules.js';

const DEFAULTS = Object.freeze({
  upstreamUrl: 'http://127.0.0.1:10100/v1/chat/completions',
  apiKey: '',
  model: '',
  rateLimitMax: 20,
  rateLimitWindowMs: 10 * 60 * 1000,
  maxConcurrent: 4,
  maxBodyBytes: 32 * 1024,
  maxTokens: 160,
  maxMessages: 20,
  maxMessageChars: 4000,
  maxTotalChars: 8000,
  allowedOrigins: [],
  upstreamTimeoutMs: 90 * 1000,
});

const API_PREFIX = '/api/llm';
const ROLES = new Set(['system', 'user', 'assistant']);

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

function envValue(name) {
  const value = process.env[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function envInt(name) {
  const value = Number.parseInt(envValue(name) ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function envList(name) {
  const value = envValue(name);
  if (!value) return undefined;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

/** Налаштування проксі зі змінних середовища (без VITE_-префікса). */
export function configFromEnv() {
  return {
    upstreamUrl: envValue('LLM_UPSTREAM_URL'),
    apiKey: envValue('LLM_API_KEY'),
    model: envValue('LLM_MODEL'),
    rateLimitMax: envInt('RATE_LIMIT_MAX'),
    rateLimitWindowMs: envInt('RATE_LIMIT_WINDOW_MS'),
    maxConcurrent: envInt('MAX_CONCURRENT'),
    maxBodyBytes: envInt('MAX_BODY_BYTES'),
    maxTokens: envInt('MAX_TOKENS'),
    allowedOrigins: envList('ALLOWED_ORIGINS'),
    upstreamTimeoutMs: envInt('UPSTREAM_TIMEOUT_MS'),
  };
}

function mergeConfig(overrides = {}) {
  const merged = { ...DEFAULTS };
  for (const [key, value] of Object.entries({ ...configFromEnv(), ...overrides })) {
    if (value !== undefined && value !== null && value !== '') merged[key] = value;
  }
  merged.upstreamUrl = String(merged.upstreamUrl);
  merged.apiKey = String(merged.apiKey ?? '');
  merged.model = String(merged.model ?? '');
  merged.allowedOrigins = Array.isArray(merged.allowedOrigins) ? merged.allowedOrigins : [];
  for (const key of ['rateLimitMax', 'rateLimitWindowMs', 'maxConcurrent', 'maxBodyBytes', 'maxTokens', 'upstreamTimeoutMs']) {
    const value = Number(merged[key]);
    merged[key] = Number.isFinite(value) && value > 0 ? value : DEFAULTS[key];
  }
  return merged;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', String(body.length));
  for (const [key, value] of Object.entries(extraHeaders)) res.setHeader(key, value);
  res.end(body);
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  return req.socket?.remoteAddress || 'unknown';
}

function parseOrigin(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isSameOrigin(req, originUrl) {
  if (!originUrl) return false;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return typeof host === 'string' && originUrl.host === host;
}

function resolveCorsOrigin(config, originUrl) {
  if (!originUrl) return null;
  if (config.allowedOrigins.includes('*')) return '*';
  return config.allowedOrigins.includes(originUrl.origin) ? originUrl.origin : null;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let settled = false;
    const chunks = [];
    const fail = (error) => {
      if (settled) return;
      settled = true;
      req.resume?.();
      reject(error);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail(new HttpError(413, 'Запит завеликий.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => fail(error));
  });
}

async function readBody(req, maxBytes) {
  // Vercel/Next інколи вже розбирають тіло запиту.
  const preParsed = req.body;
  if (preParsed !== undefined && preParsed !== null) {
    if (Buffer.isBuffer(preParsed)) {
      if (preParsed.length > maxBytes) throw new HttpError(413, 'Запит завеликий.');
      return preParsed;
    }
    if (typeof preParsed === 'string') {
      if (Buffer.byteLength(preParsed) > maxBytes) throw new HttpError(413, 'Запит завеликий.');
      return Buffer.from(preParsed, 'utf8');
    }
    if (typeof preParsed === 'object') {
      const json = JSON.stringify(preParsed);
      if (Buffer.byteLength(json) > maxBytes) throw new HttpError(413, 'Запит завеликий.');
      return Buffer.from(json, 'utf8');
    }
  }
  return readRawBody(req, maxBytes);
}

function clampNumber(value, min, max, fallback) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function buildPayload(body, config) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Некоректний запит.');
  }
  const rawMessages = body.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new HttpError(400, 'Потрібен непорожній список messages.');
  }
  if (rawMessages.length > config.maxMessages) {
    throw new HttpError(400, 'Забагато повідомлень у розмові.');
  }

  const messages = [];
  let totalChars = 0;
  for (const raw of rawMessages) {
    if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Некоректне повідомлення.');
    if (!ROLES.has(raw.role)) throw new HttpError(400, 'Некоректна роль повідомлення.');
    if (typeof raw.content !== 'string') throw new HttpError(400, 'Текст повідомлення має бути рядком.');
    const content = raw.content.trim();
    if (!content) continue;
    if (content.length > config.maxMessageChars) throw new HttpError(400, 'Повідомлення задовге.');
    totalChars += content.length;
    if (totalChars > config.maxTotalChars) throw new HttpError(400, 'Розмова задовга.');
    messages.push({ role: raw.role, content });
  }

  if (!messages.some((message) => message.role !== 'system')) {
    throw new HttpError(400, 'Потрібне хоча б одне повідомлення дитини.');
  }

  const systemText = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');
  const dialogue = messages.filter((message) => message.role !== 'system');
  const systemContent = [systemText, SAFETY_RULES].filter(Boolean).join('\n\n');

  const payload = {
    messages: [{ role: 'system', content: systemContent }, ...dialogue],
    temperature: clampNumber(body.temperature, 0, 1.2, 0.8),
    max_tokens: Math.round(clampNumber(body.max_tokens, 16, config.maxTokens, 120)),
    stream: true,
  };

  // Модель визначає лише сервер: клієнт не може обрати дорожчу/іншу модель.
  if (config.model) payload.model = config.model;

  return payload;
}

/**
 * Створити HTTP-обробник LLM-проксі.
 * Сумісний і з Node http, і з Vite middleware, і з Vercel Functions.
 */
export function createLlmHandler(overrides = {}) {
  const config = mergeConfig(overrides);
  const buckets = new Map();
  let active = 0;

  function checkRateLimit(ip) {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [key, bucket] of buckets) {
        if (now >= bucket.reset) buckets.delete(key);
      }
    }
    const bucket = buckets.get(ip);
    if (!bucket || now >= bucket.reset) {
      buckets.set(ip, { count: 1, reset: now + config.rateLimitWindowMs });
      return { ok: true };
    }
    if (bucket.count >= config.rateLimitMax) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.reset - now) / 1000)) };
    }
    bucket.count += 1;
    return { ok: true };
  }

  return async function handleLlm(req, res) {
    const started = Date.now();
    const path = (req.url || API_PREFIX).split('?')[0];
    const originUrl = parseOrigin(req.headers.origin);
    const corsOrigin = resolveCorsOrigin(config, originUrl);
    const crossOriginAllowed = Boolean(corsOrigin);
    const sameOrigin = isSameOrigin(req, originUrl);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (crossOriginAllowed && corsOrigin !== '*') res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') {
      if (!crossOriginAllowed) {
        sendJson(res, 403, { error: 'Джерело не дозволене.' });
        return;
      }
      res.statusCode = 204;
      res.setHeader('Access-Control-Allow-Origin', corsOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      sendJson(res, 405, { error: 'Метод не підтримується.' });
      return;
    }

    // Браузерний запит з чужого сайту без явного дозволу — відмова.
    if (originUrl && !sameOrigin && !crossOriginAllowed) {
      sendJson(res, 403, { error: 'Джерело не дозволене.' });
      return;
    }
    if (crossOriginAllowed) res.setHeader('Access-Control-Allow-Origin', corsOrigin);

    const rate = checkRateLimit(getClientIp(req));
    if (!rate.ok) {
      sendJson(res, 429, { error: 'Забагато запитів. Спробуйте трохи пізніше.' }, { 'Retry-After': String(rate.retryAfter) });
      return;
    }

    if (active >= config.maxConcurrent) {
      sendJson(res, 503, { error: 'Герой зараз дуже зайнятий. Спробуйте за хвилину.' }, { 'Retry-After': '5' });
      return;
    }

    active += 1;
    const controller = new AbortController();
    let clientGone = false;
    const onClose = () => {
      if (!res.writableEnded) {
        clientGone = true;
        controller.abort();
      }
    };
    res.on('close', onClose);
    const timeout = setTimeout(() => controller.abort(), config.upstreamTimeoutMs);

    try {
      const rawBody = await readBody(req, config.maxBodyBytes);
      let parsed;
      try {
        parsed = JSON.parse(rawBody.toString('utf8') || '{}');
      } catch {
        throw new HttpError(400, 'Некоректний JSON.');
      }

      const payload = buildPayload(parsed, config);
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'User-Agent': 'fairy-call-llm-proxy/1.0',
      };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

      let upstream;
      try {
        upstream = await fetch(config.upstreamUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (error) {
        if (clientGone) return;
        if (controller.signal.aborted) {
          sendJson(res, 504, { error: 'LLM не встигла відповісти. Спробуйте ще раз.' });
          return;
        }
        console.error('[llm] upstream fetch failed:', error?.message || error);
        sendJson(res, 502, { error: 'LLM тимчасово недоступна.' });
        return;
      }

      if (!upstream.ok) {
        // Тіло помилки upstream може містити промпт дитини — у логи не пишемо.
        if (upstream.body) await upstream.body.cancel().catch(() => {});
        console.error(`[llm] upstream HTTP ${upstream.status}`);
        sendJson(res, 502, { error: 'LLM тимчасово недоступна.' });
        return;
      }
      if (!upstream.body) {
        sendJson(res, 502, { error: 'LLM повернула порожню відповідь.' });
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') res.flushHeaders();

      try {
        for await (const chunk of upstream.body) {
          if (res.writableEnded || res.destroyed) break;
          if (!res.write(chunk)) {
            await new Promise((resolve) => {
              const done = () => {
                res.off('drain', done);
                res.off('close', done);
                resolve();
              };
              res.once('drain', done);
              res.once('close', done);
            });
          }
        }
      } catch (error) {
        if (!clientGone && !controller.signal.aborted) {
          console.error('[llm] stream failed:', error?.message || error);
        }
      } finally {
        if (!res.writableEnded && !res.destroyed) res.end();
      }
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.statusCode, { error: error.message });
      } else if (!clientGone) {
        console.error('[llm] handler error:', error?.message || error);
        if (!res.headersSent && !res.writableEnded) sendJson(res, 500, { error: 'Внутрішня помилка сервера.' });
        else if (!res.writableEnded) res.end();
      }
    } finally {
      clearTimeout(timeout);
      res.off('close', onClose);
      active -= 1;
      const status = clientGone ? 'aborted' : res.statusCode;
      console.log(`[llm] ${req.method} ${path} -> ${status} ${Date.now() - started}ms`);
    }
  };
}
