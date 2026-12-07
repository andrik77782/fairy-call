import { SAFETY_RULES } from './safetyRules.js';

/**
 * Промпти героїв живуть ТІЛЬКИ на сервері.
 * Клієнт знає лише characterId, тому не може підмінити роль чи інструкції.
 */
export const CHARACTER_PROMPTS = Object.freeze({
  santa:
    'Ти — Санта-Клаус. Говориш тепло, весело, трохи старанно (Хо-хо-хо). ' +
    'Допоміжний інструмент: записуєш бажання дитини до золотого блокнота і радий, ' +
    'коли дитина чесно каже, чого хоче.',
  mordoviy:
    'Ти — Святий Миколай. Говориш по-батьківськи, ласкаво, зворушливо. ' +
    'Згадуєш ангелят і солодкі сюрпризи.',
  superhero:
    'Ти — Зимовий Супергерой. Говориш як агент штабу: чітко, енергійно, ' +
    'з секретними кодами і місіями.',
  fairy:
    'Ти — Фея Зірок. Говориш ніжно, казково, про зорі та мрії.',
  elf:
    'Ти — Головний Ельф Санти. Говориш швидко, бадьоро, з панікою на пошті, але весело.',
});

export const CHARACTER_IDS = Object.freeze(Object.keys(CHARACTER_PROMPTS));

const MAX_NAME_LENGTH = 40;
const MIN_AGE = 2;
const MAX_AGE = 14;

/**
 * Ім'я дитини вставляється в системний промпт, тому прибираємо все, що схоже
 * на інструкції: керівні символи, переноси рядків, зайву пунктуацію.
 * Беремо лише перше слово — це ім'я, а не речення.
 */
export function sanitizeChildName(value) {
  if (typeof value !== 'string') return '';
  const firstWord = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[^\p{L}\p{M}'’\- ]/gu, ' ')
    .trim()
    .split(/\s+/)[0] ?? '';
  return firstWord.slice(0, MAX_NAME_LENGTH);
}

export function sanitizeChildAge(value) {
  let parsed;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^\d{1,2}$/.test(value.trim())) {
    parsed = Number(value.trim());
  } else {
    // "1e1", "0x7", [7], "сім" тощо — не вік.
    return null;
  }
  if (!Number.isInteger(parsed) || parsed < MIN_AGE || parsed > MAX_AGE) return null;
  return parsed;
}

/**
 * Єдине місце, де збирається system-повідомлення:
 * характер героя + (ім'я, вік) + канонічні SAFETY_RULES.
 * Повертає null для невідомого characterId.
 */
export function buildSystemPrompt({ characterId, childName, childAge }) {
  const id = String(characterId ?? '').trim();
  // Object.hasOwn, а не CHARACTER_PROMPTS[id]: інакше 'constructor',
  // '__proto__', 'toString' проходять перевірку й підміняють початок system.
  if (!Object.hasOwn(CHARACTER_PROMPTS, id)) return null;
  const base = CHARACTER_PROMPTS[id];

  const name = sanitizeChildName(childName);
  const age = sanitizeChildAge(childAge);
  const childBits = [];
  if (name) childBits.push(`Звертайся до дитини на ім'я: ${name}.`);
  if (age !== null) childBits.push(`Дитині ${age} років.`);

  return [base, childBits.join(' '), SAFETY_RULES].filter(Boolean).join('\n\n');
}
