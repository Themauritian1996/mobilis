import { describe, expect, it } from 'vitest';
import type { LangCode } from '../../core/types/common.ts';
import { computeSessionCelebration, sessionCelebrationHtml } from './session-celebration.ts';

describe('session-celebration', () => {
  it('gère la première semaine sans comparaison forcée', () => {
    const model = computeSessionCelebration(
      {
        exercisesDone: 4,
        streak: 1,
        weeklyStats: [{ week: 1, sessions: 1, planned: 3, pain: 3.0, quality: 0.78 }],
      },
      'fr',
    );
    expect(model.trend).toBe('first-week');
    expect(model.painDelta).toBeNull();
    expect(model.qualityDelta).toBeNull();
    expect(model.highlights).toContain('4 exercices faits');
    expect(model.highlights).toContain('Série de 1 jour');
    expect(model.highlights).toContain('1/3 séances cette semaine');
  });

  it('détecte une amélioration conjointe de la gêne et de la qualité', () => {
    const model = computeSessionCelebration(
      {
        exercisesDone: 5,
        streak: 6,
        weeklyStats: [
          { week: 1, sessions: 3, planned: 3, pain: 4.5, quality: 0.7 },
          { week: 2, sessions: 3, planned: 3, pain: 3.0, quality: 0.84 },
        ],
      },
      'fr',
    );
    expect(model.trend).toBe('both-up');
    expect(model.painDelta).toBe(-1.5);
    expect(model.qualityDelta).toBe(14);
    expect(model.highlights.some((h) => h.includes('1,5'))).toBe(true);
    expect(model.highlights.some((h) => h.includes('+14%'))).toBe(true);
  });

  it('détecte une baisse de douleur seule ou une hausse de qualité seule', () => {
    const painDown = computeSessionCelebration(
      {
        exercisesDone: 3,
        streak: 3,
        weeklyStats: [
          { week: 1, sessions: 2, planned: 3, pain: 4.0, quality: 0.8 },
          { week: 2, sessions: 2, planned: 3, pain: 3.2, quality: 0.81 },
        ],
      },
      'fr',
    );
    expect(painDown.trend).toBe('pain-down');

    const qualityUp = computeSessionCelebration(
      {
        exercisesDone: 3,
        streak: 4,
        weeklyStats: [
          { week: 1, sessions: 2, planned: 3, pain: 3.0, quality: 0.72 },
          { week: 2, sessions: 2, planned: 3, pain: 3.1, quality: 0.82 },
        ],
      },
      'fr',
    );
    expect(qualityUp.trend).toBe('quality-up');
  });

  it('détecte une douleur stable et une hausse de douleur avec ton bienveillant', () => {
    const steady = computeSessionCelebration(
      {
        exercisesDone: 4,
        streak: 5,
        weeklyStats: [
          { week: 1, sessions: 3, planned: 3, pain: 2.5, quality: 0.85 },
          { week: 2, sessions: 3, planned: 3, pain: 2.6, quality: 0.86 },
        ],
      },
      'fr',
    );
    expect(steady.trend).toBe('steady');
    expect(steady.highlights).toContain('Gêne stable vs sem. préc.');

    const takeCare = computeSessionCelebration(
      {
        exercisesDone: 3,
        streak: 2,
        weeklyStats: [
          { week: 1, sessions: 2, planned: 3, pain: 2.0, quality: 0.8 },
          { week: 2, sessions: 2, planned: 3, pain: 3.5, quality: 0.78 },
        ],
      },
      'fr',
    );
    expect(takeCare.trend).toBe('take-care');
    expect(takeCare.painDelta).toBe(1.5);
  });

  it('traduit le bilan et rend un bloc data-v2-new dans les 6 langues', () => {
    const langs: readonly LangCode[] = ['fr', 'en', 'es', 'pt', 'ar', 'zh'];
    const titles = new Set<string>();
    const messages = new Set<string>();
    for (const lang of langs) {
      const input = {
        exercisesDone: 4,
        streak: 3,
        weeklyStats: [
          { week: 1, sessions: 3, planned: 3, pain: 4.0, quality: 0.75 },
          { week: 2, sessions: 3, planned: 3, pain: 3.0, quality: 0.85 },
        ],
      };
      const model = computeSessionCelebration(input, lang);
      titles.add(model.title);
      messages.add(model.message);
      const html = sessionCelebrationHtml(input, lang);
      expect(html).toContain('data-v2-new');
      expect(html).toContain('data-session-celebration');
      expect(html).toContain('role="status"');
      expect(html).toContain(model.title);
    }
    expect(titles.size).toBe(6);
    expect(messages.size).toBe(6);
  });
});
