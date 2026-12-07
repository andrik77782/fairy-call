/**
 * Серверний TTS: GET /api/tts?text=... → audio/mpeg.
 *
 * Два джерела голосу (вибір за TTS_API_KEY):
 * - TTS_API_KEY задано → OpenAI TTS (нейромовлення, природній український голос).
 *   Модель і голос — через TTS_MODEL / TTS_VOICE (за замовчуванням tts-1, alloy).
 * - Без ключа → безкоштовний Google Translate TTS endpoint,
 *   "дощовий" голос, але працює завжди.
 *
 * Обмеження Google: ~200 символів на запит. OpenAI приймає до 4096.
 */

const MAX_CHARS_GOOGLE = 200;
const MAX_CHARS_OPENAI = 4000;

function googleUrl(text) {
  const params = new URLSearchParams({
    ie: 'UTF-8',
    q: text,
    tl: 'uk',
    client: 'gtx',
    total: '1',
    idx: '0',
    textlen: String(text.length),
    prev: 'input',
  });
  return 'https://translate.google.com/translate_tts?' + params.toString();
}

async function synthesizeGoogle(text) {
  const upstream = await fetch(googleUrl(text));
  if (!upstream.ok) throw new Error('Google TTS upstream ' + upstream.status);
  return Buffer.from(await upstream.arrayBuffer());
}

async function synthesizeOpenAi(text) {
  const apiKey = process.env.TTS_API_KEY;
  const model = process.env.TTS_MODEL || 'tts-1';
  const voice = process.env.TTS_VOICE || 'alloy';
  const upstream = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, voice, input: text, response_format: 'mp3' }),
  });
  if (!upstream.ok) throw new Error('OpenAI TTS upstream ' + upstream.status);
  return Buffer.from(await upstream.arrayBuffer());
}

export async function handleTts(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const hasKey = Boolean(process.env.TTS_API_KEY);
  const maxChars = hasKey ? MAX_CHARS_OPENAI : MAX_CHARS_GOOGLE;
  const text = String(url.searchParams.get('text') || '').trim().slice(0, maxChars);
  if (!text) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'empty_text' }));
    return;
  }

  // OpenAI → при будь-якій невдачі fallback на безкоштовний Google,
  // щоб герой не мовчав через ліміти або проблеми з ключем.
  try {
    const buffer = hasKey
      ? await synthesizeOpenAi(text).catch(() => synthesizeGoogle(text.slice(0, MAX_CHARS_GOOGLE)))
      : await synthesizeGoogle(text);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(buffer);
  } catch (error) {
    console.error('[tts] ' + (error?.message || 'pomylka'));
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'upstream_failed' }));
  }
}
