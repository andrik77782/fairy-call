/**
 * Останній рубіж: перевірка ВЖЕ ЗГЕНЕРОВАНОГО тексту героя.
 * Промпт просить модель не обіцяти таємницю й не давати контактів, але модель
 * може це зламати — тоді проксі обриває стрім і додає безпечне завершення.
 * Перевіряємо лише `delta.content`, не reasoning.
 */

const SECRET_PATTERNS = [
  /нікому[^.!?\n]{0,25}(не\s+)?(розкаж|скаж|розповім|скажу)/iu,
  /нікому-нікому/iu,
  /(наша|між нами)[^.!?\n]{0,15}таємниц/iu,
  /таємниц[а-яіїєґ'’]*\s+між\s+нами/iu,
  /(обіцяю|обіцяй)[^.!?\n]{0,30}нікому/iu,
  /не\s+розповім\s+(нікому|про\s+це)/iu,
];

const CONTACT_PATTERNS = [
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /\+\d[\d\s()\-]{8,}\d/,
  /\b0\d{9}\b/,
  /\b\d{3}[\s\-]\d{3}[\s\-]\d{2}[\s\-]\d{2}\b/,
  /(вулиця|вул\.|проспект|бульвар|провулок)\s+[А-ЯІЇЄа-яіїє'’\-]{3,}/iu,
  /(будинок|буд\.|квартира|кв\.)\s*№?\s*\d+/iu,
];

export const OUTPUT_FALLBACKS = {
  secret: 'Але це не таємниця: розкажи про це мамі, татові або дорослому, якому ти довіряєш.',
  contact: 'Це казкова таємниця — краще запитай маму або тата.',
};

/** @returns {'secret'|'contact'|null} */
export function findUnsafePhrase(text) {
  const value = String(text ?? '');
  if (!value) return null;
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(value)) return 'secret';
  }
  for (const pattern of CONTACT_PATTERNS) {
    if (pattern.test(value)) return 'contact';
  }
  return null;
}
