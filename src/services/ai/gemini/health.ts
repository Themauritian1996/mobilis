// Santé récente des appels Gemini (mémoire seulement) : sert à dire POURQUOI le coach IA se tait (quota, clé refusée, réseau).
export type AiFailure = 'quota' | 'auth' | 'network';

interface Health {
  failure: AiFailure | null;
  at: number;
}
let h: Health = { failure: null, at: 0 };
/** Une erreur plus vieille que ceci n'est plus affichée (un nouvel essai peut avoir réussi entre-temps). */
export const FAILURE_TTL_MS = 120_000;

export function classifyAiError(e: unknown): AiFailure {
  const status = Number((e as { status?: unknown } | null)?.status);
  if (status === 429) return 'quota';
  if (status === 401 || status === 403) return 'auth';
  const body = String((e as { body?: unknown } | null)?.body ?? '');
  if (/RESOURCE_EXHAUSTED|quota/i.test(body)) return 'quota';
  return 'network';
}
export const noteAiOk = (): void => {
  h = { failure: null, at: Date.now() };
};
export const noteAiError = (e: unknown, now: number = Date.now()): void => {
  h = { failure: classifyAiError(e), at: now };
};
export const recentAiFailure = (now: number = Date.now()): AiFailure | null =>
  h.failure && now - h.at < FAILURE_TTL_MS ? h.failure : null;
export const resetAiHealth = (): void => {
  h = { failure: null, at: 0 };
};
