import { StringDecoder } from 'node:string_decoder';
import { buildSystemPrompt } from './characters.js';
import { findUnsafePhrase, OUTPUT_FALLBACKS } from './outputGuard.js';
import { createReplyLimiter } from './replyLimit.js';
import { isModerationEnabled, moderateText, moderationReply } from './moderation.js';

const DEFAULTS = Object.freeze({
  upstreamUrl: 'http://127.0.0.1:10100/v1/chat/completions',
  // Додаткові заголовки до upstream (Cloudflare Access тощо). Лише на сервері.
  upstreamHeaders: null,
  apiKey: '',
  model: '',
  rateLimitMax: 20,
  rateLimitWindowMs: 10 * 60 * 1000,
  maxConcurrent: 4,
  maxBodyBytes: 32 * 1024,
  // Це і стеля, і значення за замовчуванням: клієнт довжину не задає.
  // Українська токенізується погано (~3,4 токена на слово): 90 токенів ≈ 25–27 слів.
  maxTokens: 90,
  // Жорсткий ліміт довжини репліки: стрім обривається наприкінці речення.
  maxSentences: 3,
  maxWords: 30,
  // Температуру задає сервер: клієнт не може зробити модель хаотичнішою.
  temperature: 0.55,
  maxMessages: 20,
  maxAssistantMessages: 12,
  // Локальні reasoning-моделі (Qwen) інакше витрачають весь max_tokens на
  // reasoning_content, і клієнт отримує порожній content. Вимикаємо «думання».
  disableThinking: true,
  // Перевірка згенерованого тексту: таємниці, телефони, адреси, e-mail.
  outputGuard: true,
  // Зовнішня модерація вхідної репліки (OpenAI-сумісний /v1/moderations).
  // Вимкнена, поки не задано MODERATION_URL.
  moderationUrl: '',
  moderationApiKey: '',
  moderationModel: '',
  moderationTimeoutMs: 3000,
  // open — пропустити репліку, якщо сервіс недоступний; closed — відмовити.
  moderationFailMode: 'open',
  moderationCategories: null,
  maxMessageChars: 4000,
  maxTotalChars: 8000,
  allowedOrigins: [],
  upstreamTimeoutMs: 90 * 1000,
  // Вимагати заголовок Origin на POST (браузери його надсилають завжди).
  requireOrigin: true,
  // Довіряти лише цьому заголовку з IP (наприклад cf-connecting-ip за Cloudflare).
  trustedIpHeader: '',
  // Довіряти X-Forwarded-For / X-Real-IP (увімкнено авто на Vercel).
  trustProxy: false,
  // memory | upstash
  rateLimitStore: 'memory',
  upstashUrl: '',
  upstashToken: '',
});

const API_PREFIX = '/api/llm';
const CLIENT_ROLES = new Set(['user', 'assistant']);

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

function envFloat(name) {
  const value = Number.parseFloat(envValue(name) ?? '');
  return Number.isFinite(value) ? value : undefined;
}

function envBool(name) {
  const value = envValue(name);
  if (value === undefined) return undefined;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function envList(name) {
  const value = envValue(name);
  if (!value) return undefined;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

/** Налаштування проксі зі змінних середовища (без VITE_-префікса). */
export function configFromEnv() {
  const onVercel = Boolean(process.env.VERCEL);
  return {
    upstreamUrl: envValue('LLM_UPSTREAM_URL'),
    apiKey: envValue('LLM_API_KEY'),
    model: envValue('LLM_MODEL'),
    rateLimitMax: envInt('RATE_LIMIT_MAX'),
    rateLimitWindowMs: envInt('RATE_LIMIT_WINDOW_MS'),
    maxConcurrent: envInt('MAX_CONCURRENT'),
    maxBodyBytes: envInt('MAX_BODY_BYTES'),
    maxTokens: envInt('MAX_TOKENS'),
    maxSentences: envInt('LLM_MAX_SENTENCES'),
    maxWords: envInt('LLM_MAX_WORDS'),
    temperature: envFloat('LLM_TEMPERATURE'),
    maxAssistantMessages: envInt('MAX_ASSISTANT_MESSAGES'),
    disableThinking: envBool('LLM_DISABLE_THINKING'),
    outputGuard: envBool('LLM_OUTPUT_GUARD'),
    moderationUrl: envValue('MODERATION_URL'),
    moderationApiKey: envValue('MODERATION_API_KEY'),
    moderationModel: envValue('MODERATION_MODEL'),
    moderationTimeoutMs: envInt('MODERATION_TIMEOUT_MS'),
    moderationFailMode: envValue('MODERATION_FAIL_MODE'),
    moderationCategories: envList('MODERATION_CATEGORIES'),
    allowedOrigins: envList('ALLOWED_ORIGINS'),
    upstreamTimeoutMs: envInt('UPSTREAM_TIMEOUT_MS'),
    upstreamHeaders: envValue('LLM_UPSTREAM_HEADERS'),
    requireOrigin: envBool('REQUIRE_ORIGIN'),
    trustedIpHeader: envValue('TRUSTED_IP_HEADER'),
    // На Vercel платформа сама ставить X-Forwarded-For, тому довіряємо їй.
    trustProxy: envBool('TRUST_PROXY') ?? (onVercel ? true : undefined),
    rateLimitStore: envValue('RATE_LIMIT_STORE'),
    upstashUrl: envValue('UPSTASH_REDIS_REST_URL'),
    upstashToken: envValue('UPSTASH_REDIS_REST_TOKEN'),
  };
}

function normalizeOriginEntry(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (text === '*') return '*';
  try {
    return new URL(text).origin;
  } catch {
    console.warn('[llm] ALLOWED_ORIGINS: пропускаю некоректне значення "' + text + '" (потрібна схема, напр. https://site)');
    return '';
  }
}

const BLOCKED_UPSTREAM_HEADERS = new Set([
  'host',
  'content-length',
  'content-type',
  'authorization',
  'connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
]);

/**
 * LLM_UPSTREAM_HEADERS — JSON-об'єкт із додатковими заголовками до upstream.
 * Потрібен для Cloudflare Access (CF-Access-Client-Id/Secret), коли llama-server
 * стоїть за закритим тунелем. Значення ніколи не логуються.
 */
function parseUpstreamHeaders(value) {
  if (value === undefined || value === null || value === '') return {};
  let raw = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      console.warn('[llm] LLM_UPSTREAM_HEADERS: некоректний JSON — додаткові заголовки вимкнено.');
      return {};
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    console.warn('[llm] LLM_UPSTREAM_HEADERS: очікується JSON-обʼєкт — додаткові заголовки вимкнено.');
    return {};
  }
  const result = {};
  for (const [name, headerValue] of Object.entries(raw)) {
    const key = String(name).trim().toLowerCase();
    const text = String(headerValue ?? '').trim();
    if (!/^[a-z0-9_-]+$/.test(key) || BLOCKED_UPSTREAM_HEADERS.has(key)) {
      console.warn('[llm] LLM_UPSTREAM_HEADERS: пропускаю заголовок "' + key + '" (заборонений або некоректний).');
      continue;
    }
    if (!text || text.length > 2048 || /[\r\n\0]/.test(text)) {
      console.warn('[llm] LLM_UPSTREAM_HEADERS: пропускаю заголовок "' + key + '" (некоректне значення).');
      continue;
    }
    result[key] = text;
  }
  return result;
}

function mergeConfig(overrides = {}) {
  const merged = { ...DEFAULTS };
  for (const [key, value] of Object.entries({ ...configFromEnv(), ...overrides })) {
    if (value !== undefined && value !== null && value !== '') merged[key] = value;
  }
  merged.upstreamUrl = String(merged.upstreamUrl);
  merged.upstreamHeaders = parseUpstreamHeaders(merged.upstreamHeaders);
  merged.apiKey = String(merged.apiKey ?? '');
  merged.model = String(merged.model ?? '');
  merged.allowedOrigins = Array.isArray(merged.allowedOrigins)
    ? merged.allowedOrigins.map(normalizeOriginEntry).filter(Boolean)
    : [];
  merged.requireOrigin = !(merged.requireOrigin === false || merged.requireOrigin === '0' || merged.requireOrigin === 'false');
  merged.disableThinking = !(merged.disableThinking === false || merged.disableThinking === '0' || merged.disableThinking === 'false');
  merged.outputGuard = !(merged.outputGuard === false || merged.outputGuard === '0' || merged.outputGuard === 'false');
  merged.trustProxy = merged.trustProxy === true || merged.trustProxy === '1' || merged.trustProxy === 'true';
  merged.trustedIpHeader = String(merged.trustedIpHeader ?? '').trim().toLowerCase();
  merged.rateLimitStore = String(merged.rateLimitStore ?? 'memory').trim().toLowerCase();
  merged.upstashUrl = String(merged.upstashUrl ?? '').trim();
  merged.upstashToken = String(merged.upstashToken ?? '').trim();
  const temperature = Number(merged.temperature);
  merged.temperature = Number.isFinite(temperature) ? clampNumber(temperature, 0, 1, DEFAULTS.temperature) : DEFAULTS.temperature;
  merged.moderationUrl = String(merged.moderationUrl ?? '').trim();
  merged.moderationApiKey = String(merged.moderationApiKey ?? '').trim();
  merged.moderationModel = String(merged.moderationModel ?? '').trim();
  merged.moderationFailMode = String(merged.moderationFailMode ?? 'open').trim().toLowerCase() === 'closed' ? 'closed' : 'open';
  merged.moderationCategories = Array.isArray(merged.moderationCategories)
    ? merged.moderationCategories.map((item) => String(item).trim()).filter(Boolean)
    : null;
  for (const key of ['rateLimitMax', 'rateLimitWindowMs', 'maxConcurrent', 'maxBodyBytes', 'maxTokens', 'maxSentences', 'maxWords', 'maxAssistantMessages', 'upstreamTimeoutMs', 'moderationTimeoutMs']) {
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

function firstHeaderValue(value) {
  if (Array.isArray(value)) value = value[0];
  if (typeof value !== 'string') return '';
  return value.split(',')[0].trim();
}

function normalizeIp(value) {
  let ip = String(value ?? '').trim();
  if (!ip || ip.length > 64) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice('::ffff:'.length);
  if (ip.startsWith('[') && ip.includes(']')) {
    ip = ip.slice(1, ip.indexOf(']'));
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    // IPv4 з портом (деякі проксі так віддають).
    ip = ip.slice(0, ip.lastIndexOf(':'));
  }
  return ip;
}

/**
 * IP клієнта для rate limit.
 * За замовчуванням — лише сокет: підробити X-Forwarded-For неможливо.
 * Довіряємо заголовку тільки якщо це явно налаштовано (CF-Connecting-IP
 * або TRUST_PROXY на Vercel/власному reverse proxy).
 */
function getClientIp(config, req) {
  if (config.trustedIpHeader) {
    const value = normalizeIp(firstHeaderValue(req.headers[config.trustedIpHeader]));
    if (value) return value;
  }
  if (config.trustProxy) {
    const forwarded = normalizeIp(firstHeaderValue(req.headers['x-forwarded-for']));
    if (forwarded) return forwarded;
    const realIp = normalizeIp(firstHeaderValue(req.headers['x-real-ip']));
    if (realIp) return realIp;
  }
  return normalizeIp(req.socket?.remoteAddress) || 'unknown';
}

function parseOrigin(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isSameOrigin(req, originUrl, config) {
  if (!originUrl) return false;
  const trustForwarded = config.trustProxy || Boolean(config.trustedIpHeader);
  const forwardedHost = trustForwarded ? firstHeaderValue(req.headers['x-forwarded-host']) : '';
  const host = forwardedHost || req.headers.host;
  if (typeof host !== 'string' || originUrl.host !== host) return false;

  // Схема: за довіреним проксі беремо X-Forwarded-Proto, інакше — сокет.
  const forwardedProto = trustForwarded ? firstHeaderValue(req.headers['x-forwarded-proto']) : '';
  const protocol = forwardedProto
    ? (forwardedProto === 'https' ? 'https:' : 'http:')
    : (req.socket && req.socket.encrypted ? 'https:' : 'http:');
  return originUrl.protocol === protocol;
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

/**
 * Новий контракт запиту:
 *   { characterId, childName?, childAge?, messages: [{ role: 'user'|'assistant', content }] }
 * Системний промпт будує сервер; role: 'system' від клієнта заборонена.
 */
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

  const systemContent = buildSystemPrompt({
    characterId: body.characterId,
    childName: body.childName,
    childAge: body.childAge,
  });
  if (!systemContent) {
    throw new HttpError(400, 'Невідомий герой.');
  }

  const dialogue = [];
  let totalChars = 0;
  let assistantCount = 0;
  let hasUserMessage = false;
  for (const raw of rawMessages) {
    if (!raw || typeof raw !== 'object') throw new HttpError(400, 'Некоректне повідомлення.');
    if (raw.role === 'system') {
      throw new HttpError(400, 'Системний промпт задає лише сервер.');
    }
    if (!CLIENT_ROLES.has(raw.role)) throw new HttpError(400, 'Некоректна роль повідомлення.');
    if (typeof raw.content !== 'string') throw new HttpError(400, 'Текст повідомлення має бути рядком.');
    const content = raw.content.trim();
    if (!content) continue;
    if (content.length > config.maxMessageChars) throw new HttpError(400, 'Повідомлення задовге.');
    totalChars += content.length;
    if (totalChars > config.maxTotalChars) throw new HttpError(400, 'Розмова задовга.');
    if (raw.role === 'user') hasUserMessage = true;
    if (raw.role === 'assistant') {
      assistantCount += 1;
      if (assistantCount > config.maxAssistantMessages) {
        throw new HttpError(400, 'Забагато реплік героя в історії.');
      }
    }
    dialogue.push({ role: raw.role, content });
  }

  if (!hasUserMessage) {
    throw new HttpError(400, 'Потрібна хоча б одна репліка дитини.');
  }

  const payload = {
    messages: [{ role: 'system', content: systemContent }, ...dialogue],
    // Ігноруємо body.temperature: її задає лише сервер (LLM_TEMPERATURE).
    temperature: config.temperature,
    max_tokens: Math.round(clampNumber(body.max_tokens, 16, config.maxTokens, config.maxTokens)),
    stream: true,
  };

  // Модель визначає лише сервер: клієнт не може обрати дорожчу/іншу модель.
  if (config.model) payload.model = config.model;

  // Llama.cpp/Qwen: без цього весь бюджет іде в reasoning_content, а content порожній.
  // Для провайдерів, що не знають цього поля, вимкніть через LLM_DISABLE_THINKING=0.
  if (config.disableThinking) {
    payload.chat_template_kwargs = { enable_thinking: false };
  }

  return payload;
}

/** Ліміт у пам'яті процесу (працює локально й на одному інстансі). */
function createMemoryLimiter(config) {
  const buckets = new Map();
  return function check(ip) {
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
  };
}

/**
 * Спільний ліміт для кількох інстансів (Vercel) через Upstash REST.
 * Схема: INCR + PEXPIRE у Lua, щоб вікно встановлювалося атомарно.
 */
function createUpstashLimiter(config) {
  const url = config.upstashUrl.replace(/\/+$/, '');
  const script =
    "local c = redis.call('INCR', KEYS[1]) " +
    "if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end " +
    'return {c, redis.call(\'PTTL\', KEYS[1])}';

  return async function check(ip) {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout
      ? AbortSignal.timeout(2500)
      : undefined;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + config.upstashToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['EVAL', script, '1', 'fairy:rl:' + ip, String(config.rateLimitWindowMs)]),
      signal,
    });
    if (!response.ok) throw new Error('upstash HTTP ' + response.status);
    const data = await response.json();
    const result = data && data.result;
    const count = Number(Array.isArray(result) ? result[0] : result);
    if (!Number.isFinite(count)) throw new Error('upstash: некоректна відповідь');
    if (count > config.rateLimitMax) {
      const ttl = Number(Array.isArray(result) ? result[1] : NaN);
      const retryAfter = Number.isFinite(ttl) && ttl > 0
        ? Math.max(1, Math.ceil(ttl / 1000))
        : Math.max(1, Math.ceil(config.rateLimitWindowMs / 1000));
      return { ok: false, retryAfter };
    }
    return { ok: true };
  };
}

/**
 * Створити HTTP-обробник LLM-проксі.
 * Сумісний і з Node http, і з Vite middleware, і з Vercel Functions.
 */
export function createLlmHandler(overrides = {}) {
  const config = mergeConfig(overrides);

  // chat_template_kwargs розуміє llama.cpp, але не кожен зовнішній API.
  // Не ламаємо запит мовчки: попереджаємо, якщо upstream не локальний.
  try {
    const host = new URL(config.upstreamUrl).hostname;
    const localHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);
    if (config.disableThinking && !localHosts.has(host)) {
      console.warn(
        '[llm] LLM_DISABLE_THINKING=1, а upstream не локальний (' + host + '): ' +
          'якщо провайдер не приймає chat_template_kwargs, задайте LLM_DISABLE_THINKING=0.'
      );
    }
  } catch {
    // Некоректний URL відловить fetch; тут нічого не робимо.
  }

  const memoryLimiter = createMemoryLimiter(config);
  const wantsSharedLimiter = config.rateLimitStore === 'upstash';
  const sharedLimiterConfigured = wantsSharedLimiter && config.upstashUrl && config.upstashToken;
  if (wantsSharedLimiter && !sharedLimiterConfigured) {
    // Голосна помилка на старті: інакше на serverless ліміту фактично немає.
    console.error(
      '[llm] RATE_LIMIT_STORE=upstash, але UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN не задані — ' +
        'ліміт діє лише в памʼяті інстанса!'
    );
  }
  const sharedLimiter = sharedLimiterConfigured ? createUpstashLimiter(config) : null;
  let lastSharedWarningAt = 0;
  let active = 0;

  async function checkRateLimit(ip) {
    if (sharedLimiter) {
      try {
        return await sharedLimiter(ip);
      } catch (error) {
        // Fail-open з памʼяттю, але не мовчки: warning не частіше ніж раз на 30 с.
        const now = Date.now();
        if (now - lastSharedWarningAt > 30_000) {
          lastSharedWarningAt = now;
          console.error('[llm] спільний rate limit недоступний, тимчасово памʼять:', error?.message || error);
        }
      }
    }
    return memoryLimiter(ip);
  }

  return async function handleLlm(req, res) {
    const started = Date.now();
    const path = (req.url || API_PREFIX).split('?')[0];
    const originUrl = parseOrigin(req.headers.origin);
    const corsOrigin = resolveCorsOrigin(config, originUrl);
    const crossOriginAllowed = Boolean(corsOrigin);
    const sameOrigin = isSameOrigin(req, originUrl, config);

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

    // Браузер завжди надсилає Origin на POST. Без нього — це скрипт/curl.
    // Це не криптографічний захист, але відсікає найпростіший обхід.
    if (!originUrl) {
      if (config.requireOrigin) {
        sendJson(res, 403, { error: 'Потрібен заголовок Origin.' });
        return;
      }
    } else if (!sameOrigin && !crossOriginAllowed) {
      // Браузерний запит з чужого сайту без явного дозволу — відмова.
      sendJson(res, 403, { error: 'Джерело не дозволене.' });
      return;
    }
    if (crossOriginAllowed) res.setHeader('Access-Control-Allow-Origin', corsOrigin);

    const rate = await checkRateLimit(getClientIp(config, req));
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

      // Зовнішня модерація: перевіряємо останню репліку дитини до відправки моделі.
      if (isModerationEnabled(config)) {
        const lastUser = Array.isArray(parsed?.messages)
          ? [...parsed.messages].reverse().find((item) => item && item.role === 'user' && typeof item.content === 'string')
          : null;
        const text = String(lastUser?.content ?? '').trim();
        if (text) {
          try {
            const verdict = await moderateText(text, config, controller.signal);
            if (verdict.flagged) {
              // Текст репліки не логуємо — лише категорію.
              console.warn('[llm] модерація заблокувала репліку: ' + (verdict.reason || 'flagged'));
              sendJson(res, 400, { error: moderationReply(verdict.reason) });
              return;
            }
          } catch (error) {
            if (config.moderationFailMode === 'closed') {
              console.error('[llm] модерація недоступна (fail-closed):', error?.message || error);
              sendJson(res, 503, { error: 'Герой зараз відпочиває. Спробуйте за хвилину.' }, { 'Retry-After': '5' });
              return;
            }
            console.warn('[llm] модерація недоступна (fail-open):', error?.message || error);
          }
        }
      }

      const payload = buildPayload(parsed, config);
      const headers = {
        ...config.upstreamHeaders,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'User-Agent': 'fairy-call-llm-proxy/1.0',
      };
      if (config.apiKey) headers.Authorization = 'Bearer ' + config.apiKey;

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
        console.error('[llm] upstream HTTP ' + upstream.status);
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

      const decoder = new StringDecoder('utf8');
      const limiter = createReplyLimiter({ maxSentences: config.maxSentences, maxWords: config.maxWords });
      const inspecting = config.outputGuard || config.maxSentences > 0 || config.maxWords > 0;
      let sseBuffer = '';
      let spoken = '';
      let guardHit = null;
      let lengthReached = false;

      try {
        for await (const chunk of upstream.body) {
          if (res.writableEnded || res.destroyed) break;

          let toWrite = chunk;

          // Перевіряємо content ДО відправки клієнту: подія пишеться лише після перевірки.
          if (inspecting) {
            sseBuffer += decoder.write(chunk).replace(/\r\n/g, '\n');
            if (sseBuffer.length > 64 * 1024) sseBuffer = sseBuffer.slice(-4096);
            const out = [];
            let boundary;
            while ((boundary = sseBuffer.indexOf('\n\n')) >= 0) {
              const block = sseBuffer.slice(0, boundary);
              sseBuffer = sseBuffer.slice(boundary + 2);
              let outBlock = block;
              const line = block.split('\n').find((item) => item.startsWith('data: '));
              const data = line ? line.slice(6) : '';
              if (data === '[DONE]') {
                // Перш ніж пустити [DONE], віддаємо хвіст речення без
                // кінцевого розділового знака — інакше він загубиться.
                const tail = limiter.flush();
                if (tail) {
                  out.push('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: tail } }] }) + '\n\n');
                }
                out.push(block + '\n\n');
                continue;
              }
              if (data) {
                try {
                  const event = JSON.parse(data);
                  const choice = event && event.choices && event.choices[0];
                  const content = choice && choice.delta && choice.delta.content;
                  if (typeof content === 'string' && content) {
                    const limited = limiter.push(content);
                    if (limited.done) lengthReached = true;
                    if (limited.text !== content) {
                      choice.delta.content = limited.text;
                      outBlock = 'data: ' + JSON.stringify(event);
                    }
                    spoken = (spoken + limited.text).slice(-4000);
                    if (config.outputGuard) guardHit = findUnsafePhrase(spoken);
                    if (guardHit) break;
                  }
                } catch {
                  // Неповний або невалідний event — не привід рвати стрім.
                }
              }
              out.push(outBlock + '\n\n');
              if (lengthReached) break;
            }
            toWrite = out.join('');
          }

          const finishEarly = Boolean(guardHit) || lengthReached;
          if (guardHit) {
            // Значення не логуємо: у тексті можуть бути дані дитини.
            console.warn('[llm] output guard спрацював: ' + guardHit);
            const safe = JSON.stringify({
              choices: [{
                index: 0,
                delta: { content: ' … ' + OUTPUT_FALLBACKS[guardHit] },
                finish_reason: 'stop',
              }],
            });
            toWrite += 'data: ' + safe + '\n\ndata: [DONE]\n\n';
          } else if (lengthReached) {
            const stop = JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
            toWrite += 'data: ' + stop + '\n\ndata: [DONE]\n\n';
          }

          if (finishEarly) {
            // Далі модель не слухаємо: звільняємо GPU і з'єднання.
            if (upstream.body && typeof upstream.body.cancel === 'function') {
              await upstream.body.cancel().catch(() => {});
            }
            controller.abort();
          }

          if (toWrite.length > 0 && !res.write(toWrite)) {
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
          if (finishEarly) break;
        }
      } catch (error) {
        if (!clientGone && !controller.signal.aborted) {
          console.error('[llm] stream failed:', error?.message || error);
        }
      } finally {
        // Стрім закінчився без [DONE] або без розділового знака: не губимо хвіст.
        if (inspecting && !guardHit && !lengthReached && !res.writableEnded && !res.destroyed) {
          const tail = limiter.flush();
          if (tail) {
            res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: tail } }] }) + '\n\n');
          }
        }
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
      console.log('[llm] ' + req.method + ' ' + path + ' -> ' + status + ' ' + (Date.now() - started) + 'ms');
    }
  };
}
