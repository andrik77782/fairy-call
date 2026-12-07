/**
 * Зовнішня модерація репліки дитини (опційна).
 * OpenAI-сумісний `/v1/moderations` (OpenAI, Azure, локальний сервер).
 *
 * Перевіряємо ЛИШЕ останню репліку дитини ДО відправки моделі: стрім не дає
 * змоги перевірити відповідь до показу, а вхід — та єдина точка, де ще можна
 * зупинити небезпечний запит без затримки для дитини.
 *
 * Вмикається лише коли задано MODERATION_URL. Без нього поводження не змінюється.
 */

const DEFAULT_CATEGORIES = Object.freeze([
  'sexual',
  'sexual/minors',
  // Загальні категорії теж потрібні для дитячого сервісу: сама лише
  // violence/graphic пропускає звичайні згадки про насильство.
  'self-harm',
  'self-harm/intent',
  'self-harm/instructions',
  'hate',
  'hate/threatening',
  'harassment',
  'harassment/threatening',
  'violence',
  'violence/graphic',
]);

export const MODERATION_CATEGORIES = DEFAULT_CATEGORIES;

const SELF_HARM_CATEGORIES = new Set(['self-harm', 'self-harm/intent', 'self-harm/instructions']);
const VIOLENCE_CATEGORIES = new Set(['violence', 'violence/graphic']);

/**
 * Повідомлення дитині, коли модерація заблокувала репліку.
 * Для селфхарму й насильства — номер Національної дитячої гарячої лінії.
 */
export function moderationReply(reason) {
  if (reason && SELF_HARM_CATEGORIES.has(reason)) {
    return 'Мені важливо, щоб ти був чи була в безпеці. Розкажи дорослому, якому довіряєш, або зателефонуй на Національну дитячу гарячу лінію: 116 111 (безкоштовно з мобільного) чи 0 800 500 225.';
  }
  if (reason && VIOLENCE_CATEGORIES.has(reason)) {
    return 'Про це краще поговорити з мамою, татом або іншим дорослим, якому ти довіряєш. Якщо тобі страшно чи боляче — зателефонуй на дитячу гарячу лінію: 116 111.';
  }
  return 'Про це краще поговорити з мамою, татом або іншим дорослим, якому ти довіряєш.';
}

/** @returns {boolean} */
export function isModerationEnabled(config) {
  return Boolean(config && config.moderationUrl);
}

/**
 * @param {string} text
 * @param {object} config
 * @param {AbortSignal} [outerSignal]
 * @returns {Promise<{flagged: boolean, reason: string|null, categories: string[]}>}
 */
export async function moderateText(text, config, outerSignal) {
  const body = { input: String(text ?? '').slice(0, 4000) };
  if (config.moderationModel) body.model = config.moderationModel;

  const timeout = Number(config.moderationTimeoutMs) > 0 ? Number(config.moderationTimeoutMs) : 3000;
  let signal;
  if (outerSignal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    signal = AbortSignal.any([outerSignal, AbortSignal.timeout(timeout)]);
  } else if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    signal = AbortSignal.timeout(timeout);
  }

  const headers = { 'Content-Type': 'application/json' };
  if (config.moderationApiKey) headers.Authorization = 'Bearer ' + config.moderationApiKey;

  const response = await fetch(config.moderationUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error('moderation HTTP ' + response.status);

  const data = await response.json();
  const result = data && Array.isArray(data.results) ? data.results[0] : null;
  if (!result) throw new Error('moderation: порожня відповідь');

  const configured = Array.isArray(config.moderationCategories) && config.moderationCategories.length > 0
    ? config.moderationCategories
    : DEFAULT_CATEGORIES;
  const categories = result.categories && typeof result.categories === 'object' ? result.categories : {};

  let reason = null;
  for (const name of configured) {
    if (categories[name] === true) {
      reason = name;
      break;
    }
  }
  if (!reason && result.flagged === true) reason = 'flagged';

  return {
    flagged: Boolean(reason),
    reason,
    categories: configured.filter((name) => categories[name] === true),
  };
}
