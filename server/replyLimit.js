/**
 * Жорсткий ліміт довжини репліки героя.
 *
 * Промпт просить «1–3 речення», але модель не слухається й говорить до
 * ліміту токенів (~35 слів для української). Цей модуль тримає довжину
 * на сервері: стрім обривається НАПРИКІНЦІ речення, щойно набралося
 * задана кількість речень або слів.
 *
 * Евристики (свідомо):
 * - «...» рахується як ОДНЕ завершення речення, а не три точки;
 * - десятковий дроби («5.5») завершенням не вважаються;
 * - «Хо-хо-хо!» — одне речення з одним окличним знаком.
 */

const END_CHARS = new Set(['.', '!', '?', '…']);

/** Позиції кінців речень у тексті (індекс одразу за символом завершення). */
export function findSentenceEnds(text) {
  const ends = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!END_CHARS.has(ch)) continue;
    if (ch === '.' && text[i + 1] === '.') continue; // частина «...»
    if (ch === '.' && /\d/.test(text[i - 1] || '') && /\d/.test(text[i + 1] || '')) continue; // 5.5
    ends.push(i + 1);
  }
  return ends;
}

/** Кількість слів і цифрових токенів у тексті (апострофи/дефіси не розривають). */
export function countWords(text) {
  const matches = text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

/**
 * Створити ліміт для одного стріму відповіді.
 *
 * @param {{ maxSentences?: number, maxWords?: number }} limits
 *   0 або від'ємне — ліміт вимкнено.
 * @returns {{ push: (chunk: string) => { text: string, done: boolean } }}
 *   push() повертає текст, який МОЖНА віддати клієнту зараз, і done=true,
 *   коли reached ліміт (стрім треба обірвати з finish_reason: stop).
 */
export function createReplyLimiter({ maxSentences = 0, maxWords = 0 } = {}) {
  const sentenceLimit = Number.isFinite(maxSentences) && maxSentences > 0 ? maxSentences : 0;
  const wordLimit = Number.isFinite(maxWords) && maxWords > 0 ? maxWords : 0;
  const disabled = sentenceLimit === 0 && wordLimit === 0;

  let spoken = '';
  let emitted = 0;
  let finished = false;

  const api = {
    push(chunk) {
      if (finished) return { text: '', done: true };
      if (!chunk) return { text: '', done: false };
      spoken += chunk;

      if (disabled) {
        const out = spoken.slice(emitted);
        emitted = spoken.length;
        return { text: out, done: false };
      }

      const ends = findSentenceEnds(spoken);
      let cut = emitted; // до чого вже можно віддати
      let done = false;

      for (const end of ends) {
        const upto = spoken.slice(0, end);
        const tooManySentences = sentenceLimit > 0 && findSentenceEnds(upto).length > sentenceLimit;
        const tooManyWords = wordLimit > 0 && countWords(upto) > wordLimit;
        if (tooManySentences || tooManyWords) {
          // Ліміт перевищено на цьому завершенні: тримаємо попереднє речення.
          done = true;
          break;
        }
        // Розрив прибираємо разом із хвостовими пробілами, щоб наступне
        // речення не приклеїлось до попереднього без пробілу.
        let cutEnd = end;
        while (cutEnd < spoken.length && /\s/.test(spoken[cutEnd])) cutEnd += 1;
        cut = cutEnd;
      }

      const out = spoken.slice(emitted, cut);
      emitted = cut;
      if (done) finished = true;
      return { text: out, done };
    },

    /**
     * Віддати залишок, що буферизувався (речення без кінцевого розділового
     * знака). Викликати, коли upstream завершився (отримано [DONE] або кінець
     * стріму), щоб дитина не втратила хвіст фрази.
     */
    flush() {
      const rest = spoken.slice(emitted);
      emitted = spoken.length;
      finished = true;
      return rest;
    },
  };
  return api;
}
