/**
 * База LLM-проксі. У проді це той самий домен (/api/llm), тому ключ
 * ніколи не потрапляє в браузер. VITE_LLM_BASE_URL — лише для окремого
 * проксі (наприклад, GitHub Pages + власний сервер).
 */
export const LLM_BASE_URL: string = (import.meta.env.VITE_LLM_BASE_URL ?? '/api/llm').replace(/\/+$/, '');
