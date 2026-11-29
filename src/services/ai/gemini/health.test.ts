import { beforeEach, describe, expect, it } from 'vitest';
import { FAILURE_TTL_MS, classifyAiError, noteAiError, noteAiOk, recentAiFailure, resetAiHealth } from './health.ts';

beforeEach(resetAiHealth);

describe('santé des appels Gemini', () => {
  it('classe quota, clé refusée et réseau', () => {
    expect(classifyAiError({ status: 429 })).toBe('quota');
    expect(classifyAiError({ status: 403 })).toBe('auth');
    expect(classifyAiError({ status: 400, body: 'RESOURCE_EXHAUSTED' })).toBe('quota');
    expect(classifyAiError(new Error('Failed to fetch'))).toBe('network');
  });
  it('l’erreur expire et un succès l’efface', () => {
    noteAiError({ status: 429 }, 1000);
    expect(recentAiFailure(1000 + 10)).toBe('quota');
    expect(recentAiFailure(1000 + FAILURE_TTL_MS + 1)).toBe(null);
    noteAiError({ status: 429 });
    noteAiOk();
    expect(recentAiFailure()).toBe(null);
  });
});
