/**
 * Серверний TTS: GET /api/tts?text=... → audio/mpeg.
 *
 * Використовує безкоштовний Google Translate TTS endpoint (без ключа).
 * Український голос там є завжди — на відміну від системного speechSynthesis,
 * де українського голосу часто немає взагалі (той штучно звучить).
 *
 * Обмеження endpoint'а: ~200 символів на запит і ~100 000 запитів/добу
 * з одного IP. Довші тексти клієнт розбиває на речення сам.
 */

const MAX_CHARS = 200;

function buildUrl(text, voice) {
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
  if (voice) params.set('ue', voice);
  return 'https://translate.google.com/translate_tts?' + params.toString();
}

async function synthesize(text) {
  const upstream = await fetch(buildUrl(text));
  if (!upstream.ok) throw new Error('TTS upstream ' + upstream.status);
  const buffer = Buffer.from(await upstream.arrayBuffer());
  return buffer;
}

export async function handleTts(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const text = String(url.searchParams.get('text') || '').trim().slice(0, MAX_CHARS);
  if (!text) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'empty_text' }));
    return;
  }

  const voice = url.searchParams.get('voice') || undefined;

  try {
    const buffer = await synthesize(text, voice);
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
