import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLlmHandler } from './llmProxy.js';
import { SAFETY_RULES } from './safetyRules.js';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function startMockUpstream() {
  const seen = { authorization: null, body: null, headers: null };
  const server = http.createServer(async (req, res) => {
    seen.authorization = req.headers.authorization ?? null;
    seen.headers = req.headers;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    seen.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));

    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"Привіт"}}]}\n\n');
    res.write('data: {"choices":[{"delta":{"content":", друже!"},"finish_reason":"stop"}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
  const port = await listen(server);
  return { server, port, seen };
}

async function startProxy(port, overrides = {}) {
  const handler = createLlmHandler({
    upstreamUrl: `http://127.0.0.1:${port}/v1/chat/completions`,
    apiKey: 'test-secret-key',
    ...overrides,
  });
  const server = http.createServer((req, res) => {
    handler(req, res);
  });
  const proxyPort = await listen(server);
  return { server, port: proxyPort };
}

function validBody(extra = {}) {
  return {
    messages: [
      { role: 'system', content: 'Ти — Санта-Клаус.' },
      { role: 'assistant', content: 'Привіт, Софійко!' },
      { role: 'user', content: 'Хочу LEGO.' },
    ],
    temperature: 0.8,
    max_tokens: 999,
    ...extra,
  };
}

function post(port, body, headers = {}) {
  return fetch(`http://127.0.0.1:${port}/api/llm/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('проксі додає ключ, SAFETY_RULES, clamp і стрімить SSE', async (t) => {
  const upstream = await startMockUpstream();
  const proxy = await startProxy(upstream.port, { maxTokens: 50 });
  t.after(async () => {
    await close(proxy.server);
    await close(upstream.server);
  });

  const res = await post(proxy.port, validBody(), { Authorization: 'Bearer attacker-supplied' });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /Привіт/);
  assert.match(text, /друже/);

  assert.equal(upstream.seen.authorization, 'Bearer test-secret-key');
  assert.equal(upstream.seen.body.stream, true);
  assert.equal(upstream.seen.body.max_tokens, 50);
  assert.equal(upstream.seen.body.messages[0].role, 'system');
  assert.match(upstream.seen.body.messages[0].content, /Ти — Санта-Клаус\./);
  assert.ok(upstream.seen.body.messages[0].content.includes(SAFETY_RULES));
  assert.equal(upstream.seen.body.messages.filter((message) => message.role === 'system').length, 1);
  assert.equal(upstream.seen.body.messages.at(-1).content, 'Хочу LEGO.');
});

test('без system-повідомлення проксі створює його сам', async (t) => {
  const upstream = await startMockUpstream();
  const proxy = await startProxy(upstream.port);
  t.after(async () => {
    await close(proxy.server);
    await close(upstream.server);
  });

  const res = await post(proxy.port, { messages: [{ role: 'user', content: 'Хочу ковзани.' }] });
  assert.equal(res.status, 200);
  assert.equal(upstream.seen.body.messages[0].role, 'system');
  assert.equal(upstream.seen.body.messages[0].content, SAFETY_RULES);
});

test('rate limit повертає 429 з Retry-After', async (t) => {
  const upstream = await startMockUpstream();
  const proxy = await startProxy(upstream.port, { rateLimitMax: 2, rateLimitWindowMs: 60_000 });
  t.after(async () => {
    await close(proxy.server);
    await close(upstream.server);
  });

  assert.equal((await post(proxy.port, validBody())).status, 200);
  assert.equal((await post(proxy.port, validBody())).status, 200);
  const limited = await post(proxy.port, validBody());
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('некоректні запити відхиляються', async (t) => {
  const upstream = await startMockUpstream();
  const proxy = await startProxy(upstream.port, { maxBodyBytes: 256 });
  t.after(async () => {
    await close(proxy.server);
    await close(upstream.server);
  });

  const getResponse = await fetch(`http://127.0.0.1:${proxy.port}/api/llm/v1/chat/completions`);
  assert.equal(getResponse.status, 405);

  const empty = await post(proxy.port, { messages: [] });
  assert.equal(empty.status, 400);

  const huge = await post(proxy.port, validBody({ messages: [{ role: 'user', content: 'x'.repeat(1000) }] }));
  assert.equal(huge.status, 413);
});

test('чужий Origin без ALLOWED_ORIGINS відхиляється', async (t) => {
  const upstream = await startMockUpstream();
  const proxy = await startProxy(upstream.port);
  t.after(async () => {
    await close(proxy.server);
    await close(upstream.server);
  });

  const res = await post(proxy.port, validBody(), { Origin: 'https://evil.example' });
  assert.equal(res.status, 403);

  const allowed = await startProxy(upstream.port, { allowedOrigins: ['https://ok.example'] });
  t.after(() => close(allowed.server));
  const ok = await post(allowed.port, validBody(), { Origin: 'https://ok.example' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://ok.example');
});
