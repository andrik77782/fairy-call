# TASK_SPEC: Ревʼю-фікси №2 (TTS-черга, finish_reason, fallback, згода)

## Баг A. TTS: черга речень замість ефекту на tts.speaking
Зараз ефект на [llm.reply, tts.speaking] може запустити те саме речення двічі (onstart
приходить не одразу) і ніколи не озвучує хвіст без розділового знака.
**Фікс:**
- Створити чергу: `queueRef = useRef<string[]>([])` + `speakingRef = useRef(false)`.
- Функція `enqueueSentences(text, spokenRef)`: розбити text на речення (regex на [.!?]),
  додати в queueRef нові (не ті, що вже в spokeRef).
- `pumpQueue()`: якщо speakingRef=true → return; інакше взяти перше з черги, speak(它),
  speakRef += речення, speakingRef=true.
- Хук useSpeechSynthesis: додати в контракт `onEnd?: () => void` — викликатись у
  onend/onerror уттерансу ПІСЛЯ скидання speaking. У page.tsx: onEnd → pumpQueue().
- Ефект на llm.reply: лише `enqueueSentences(llm.reply)` (без мовлення напряму).
- Ефект на `llm.loading === false`: якщо loading став false — добити хвіст: розділити
 остаточний текст (без розділового знака) як окреме речення і додати в чергу.
- Скидання spokeRef/queue при новому ask (reply починається з нуля).

## Баг B. finish_reason === 'length' → обрізати до останнього повного речення
У useLlmDialogue: у стримі SSE дельта містить `finish_reason`. Якщо він === 'length':
- Зупинити читання потоку (break).
- Обрізати reply до останнього `[.!?]` + пробіл/кінець (якщо є хоч одне завершенийе речення).
- Якщо завершеного речення немає — лишити як є (не мовчати повністю).

## Баг C. Fallback має озвучуватися
Коли LLM недоступна (llm.error і !llm.reply), дитина не чує героя.
**Фікс:** у page.tsx ефект: якщо `llm.error && !llm.reply && !tts.speaking` —
озвучити шаблонну відповідь героя (питання з dialogueLog[останнє] або з characters.ts).
Простіше: озвучити останню репліку героя з dialogueLog один раз (флаг ref).

## Баг D. Привітання і питання скасують одне одне
Друга репліка (7 с) викликає speak() яка робить cancel() — перша обривається.
**Фікс:** використати ту саму чергу (Баг A): ефект на dialogueLog додає речення в
enqueueSentences() замість прямого speak(). Тоді привітання договорить, питання
поставить у чергу.

## Баг E. Згода батьків у формі
У блоці config (перед кнопкою «Почати дзвінок») додати чекбокс:
`Згоден(-на), що мову дитини розпізнає Chrome на серверах Google, а звіт зберігається лише на екрані.`
Стан `consent: boolean` (default false). У handleStartCall: якщо !consent →
alert('Підтвердіть згоду батьків, щоб почати дзвінок.') і return.

## Баг F. Ключ API (архітектурна примітка — лише код)
У useLlmDialogue додати опційний заголовок: якщо `import.meta.env.VITE_LLM_API_KEY`
задано — додати `Authorization: Bearer <key>` у headers. Типізувати у vite-env.d.ts.
Не в .env.example значення ключа лишити закомментованим приклад.

## Перевірки
1. npx tsc --noEmit — 0 помилок.
2. npx vite build — успіх.
3. Ручна логіка: два speak() поспіль не обривають одне одне; хвіст без точки озвучується;
   без чекбокса згода дзвінок не стартує.

## Definition of Done
- Усі 6 пунктів, tsc + build зелені. Не комітити.