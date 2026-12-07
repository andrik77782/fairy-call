/**
 * Обробник форми зворотного зв'язку (POST /api/feedback).
 *
 * Секрети лише тут: RESEND_API_KEY і адреси одержувача читаються з
 * process.env на сервері. Без ключа ендпоінт просто приймає форму
 * і логує факт — щоб dev і прод не ламалися без налаштованого Resend.
 */

const MAX_BODY = 8 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        req.destroy();
        reject(new Error('body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseForm(raw) {
  const params = new URLSearchParams(String(raw || ''));
  const get = (key, max) => String(params.get(key) || '').trim().slice(0, max);
  return {
    kind: get('kind', 20) === 'idea' ? 'idea' : 'feedback',
    name: get('name', 60),
    contact: get('contact', 120),
    message: get('message', 2000),
  };
}

const KIND_TITLES = { feedback: 'Зворотний звʼязок', idea: 'Пропозиція / ідея' };

export async function handleFeedback(req, res) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
    return;
  }

  let form;
  try {
    form = parseForm(await readBody(req));
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'bad_request' }));
    return;
  }

  if (!form.message) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'empty_message' }));
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.FEEDBACK_EMAIL_TO || 'andrik77782@gmail.com';
  const from = process.env.FEEDBACK_EMAIL_FROM || 'Казковий Дзвінок <onboarding@resend.dev>';

  if (!apiKey) {
    // Без ключа не падаємо: форма приймається, лист можна надіслати пізніше.
    console.warn('[feedback] RESEND_API_KEY не задано — лист не надіслано');
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, delivered: false }));
    return;
  }

  const subject = KIND_TITLES[form.kind] + (form.name ? ' — ' + form.name : '');
  try {
    const upstream = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: form.contact || undefined,
        subject: '[fairy-call] ' + subject,
        text:
          (form.kind === 'idea' ? 'Тип: пропозиція/ідея\n' : 'Тип: зворотний звʼязок\n') +
          (form.name ? 'Імʼя: ' + form.name + '\n' : '') +
          (form.contact ? 'Контакт: ' + form.contact + '\n' : '') +
          '\n' + form.message,
      }),
    });
    if (!upstream.ok) {
      console.error('[feedback] Resend відповів ' + upstream.status);
    }
    res.statusCode = upstream.ok ? 200 : 502;
  } catch (error) {
    console.error('[feedback] Resend: ' + (error?.message || 'pomylka'));
    res.statusCode = 502;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ ok: res.statusCode === 200 }));
}
