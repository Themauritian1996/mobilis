import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  alertPriority,
  evaluatePatientAlerts,
  filterPatientsByAlert,
  matchesAlertFilter,
  sortPatientsByAlerts,
  summarizeAlerts,
  type AlertPatientInput,
} from './alerts.ts';

const NOW = 1_765_000_000_000;

describe('clinic/alerts (alertes prioritaires clinicien)', () => {
  describe('flare (poussée / journée difficile)', () => {
    it('détecte une poussée via le drapeau flare', () => {
      const alerts = evaluatePatientAlerts({ flare: true }, { now: NOW });
      expect(alerts).toEqual([{ kind: 'flare', severity: 'critical' }]);
    });

    it('détecte une poussée via flareUntil dans le futur et ignore un flareUntil expiré', () => {
      expect(evaluatePatientAlerts({ flareUntil: NOW + 60_000 }, { now: NOW })).toEqual([
        { kind: 'flare', severity: 'critical' },
      ]);
      expect(evaluatePatientAlerts({ flareUntil: NOW }, { now: NOW })).toEqual([]);
      expect(evaluatePatientAlerts({ flareUntil: NOW - 1000 }, { now: NOW })).toEqual([]);
    });
  });

  describe('pain (douleur élevée ou en hausse)', () => {
    it('utilise painMax de la pathologie quand il est fourni (> painMax)', () => {
      expect(evaluatePatientAlerts({ pain7: 4 }, { painMax: 4, now: NOW })).toEqual([]);
      expect(evaluatePatientAlerts({ pain7: 4.5 }, { painMax: 4, now: NOW })).toEqual([
        { kind: 'pain', severity: 'critical', reason: 'high', pain: 4.5 },
      ]);
    });

    it('utilise >= 6/10 par défaut quand painMax est absent', () => {
      expect(evaluatePatientAlerts({ pain7: 5.9 }, { now: NOW })).toEqual([]);
      expect(evaluatePatientAlerts({ pain7: 6 }, { now: NOW })).toEqual([
        { kind: 'pain', severity: 'critical', reason: 'high', pain: 6 },
      ]);
    });

    it('détecte une hausse nette (>= +2) par rapport à la semaine précédente', () => {
      expect(evaluatePatientAlerts({ pain7: 4, painPrev: 2 }, { painMax: 5, now: NOW })).toEqual([
        { kind: 'pain', severity: 'critical', reason: 'rising', pain: 4, painDelta: 2 },
      ]);
      expect(evaluatePatientAlerts({ pain7: 3.5, painPrev7: 2 }, { painMax: 5, now: NOW })).toEqual([]);
    });

    it('calcule la douleur de la semaine précédente depuis last si painPrev est absent', () => {
      const p: AlertPatientInput = {
        pain7: 4.5,
        last: [
          { date: NOW - 2 * DAY_MS, pain: 5 },
          { date: NOW - 9 * DAY_MS, pain: 2 },
          { date: NOW - 11 * DAY_MS, pain: 2 },
        ],
      };
      expect(evaluatePatientAlerts(p, { painMax: 5, now: NOW })).toEqual([
        { kind: 'pain', severity: 'critical', reason: 'rising', pain: 4.5, painDelta: 2.5 },
      ]);
    });

    it('n’émet qu’une seule alerte pain lorsque la douleur est à la fois élevée et en hausse', () => {
      const alerts = evaluatePatientAlerts({ pain7: 7, painPrev: 4 }, { painMax: 4, now: NOW });
      expect(alerts).toEqual([{ kind: 'pain', severity: 'critical', reason: 'high', pain: 7, painDelta: 3 }]);
    });
  });

  describe('inactive (inactivité >= 7 jours)', () => {
    it('signale un patient sans séance depuis >= 7 jours quand le suivi a au moins 7 jours', () => {
      const alerts = evaluatePatientAlerts(
        { startDate: NOW - 20 * DAY_MS, lastSession: NOW - 9 * DAY_MS, sessions7: 0 },
        { now: NOW },
      );
      expect(alerts).toEqual([{ kind: 'inactive', severity: 'warning', daysInactive: 9 }]);
    });

    it('respecte la frontière exacte de 7 jours', () => {
      expect(
        evaluatePatientAlerts(
          { startDate: NOW - 14 * DAY_MS, lastSession: NOW - 7 * DAY_MS + 1000, sessions7: 1 },
          { now: NOW },
        ),
      ).toEqual([]);
      expect(
        evaluatePatientAlerts(
          { startDate: NOW - 14 * DAY_MS, lastSession: NOW - 7 * DAY_MS, sessions7: 0 },
          { now: NOW },
        ),
      ).toEqual([{ kind: 'inactive', severity: 'warning', daysInactive: 7 }]);
    });

    it('ne signale pas un nouveau patient suivi depuis moins de 7 jours', () => {
      expect(
        evaluatePatientAlerts(
          { startDate: NOW - 2 * DAY_MS, updatedAt: NOW - 2 * DAY_MS, sessions7: 0, week: 1 },
          { now: NOW },
        ),
      ).toEqual([]);
      expect(evaluatePatientAlerts({ week: 1, updated: NOW - DAY_MS, sessions7: 0 }, { now: NOW })).toEqual([]);
    });

    it('utilise updatedAt / updated ou sessions7 === 0 en semaine >= 2', () => {
      expect(evaluatePatientAlerts({ updatedAt: NOW - 10 * DAY_MS, sessions7: 2, week: 1 }, { now: NOW })).toEqual([
        { kind: 'inactive', severity: 'warning', daysInactive: 10 },
      ]);
      expect(evaluatePatientAlerts({ updated: NOW - DAY_MS, sessions7: 0, week: 3 }, { now: NOW })).toEqual([
        { kind: 'inactive', severity: 'warning', daysInactive: 7 },
      ]);
      expect(
        evaluatePatientAlerts({ last: [{ date: NOW - 8 * DAY_MS }], sessions7: 0, week: 2 }, { now: NOW }),
      ).toEqual([{ kind: 'inactive', severity: 'warning', daysInactive: 8 }]);
    });
  });

  describe('tri, filtrage et synthèse', () => {
    const ok = { id: 'ok', pain7: 2, sessions7: 3, lastSession: NOW - DAY_MS, week: 3 };
    const inactive = { id: 'inact', pain7: 2, sessions7: 0, lastSession: NOW - 10 * DAY_MS, week: 3 };
    const pain = { id: 'pain', pain7: 7, sessions7: 3, lastSession: NOW - DAY_MS, week: 3 };
    const flare = { id: 'flare', flare: true, pain7: 3, sessions7: 2, lastSession: NOW - DAY_MS, week: 3 };
    const flarePain = { id: 'both', flare: true, pain7: 8, sessions7: 0, lastSession: NOW - 8 * DAY_MS, week: 3 };

    it('trie les patients critiques en tête (flare / pain), puis inactive, puis les autres sans muter le tableau', () => {
      const input = [ok, inactive, pain, flare, flarePain];
      const sorted = sortPatientsByAlerts(input, { now: NOW });
      expect(sorted.map((p) => p.id)).toEqual(['both', 'flare', 'pain', 'inact', 'ok']);
      expect(input.map((p) => p.id)).toEqual(['ok', 'inact', 'pain', 'flare', 'both']);
      expect(alertPriority(evaluatePatientAlerts(flare, { now: NOW }))).toBeGreaterThan(
        alertPriority(evaluatePatientAlerts(inactive, { now: NOW })),
      );
      expect(alertPriority(evaluatePatientAlerts(pain, { now: NOW }))).toBeGreaterThan(
        alertPriority(evaluatePatientAlerts(inactive, { now: NOW })),
      );
    });

    it('filtre correctement selon all, alerts, pain et inactive', () => {
      const input = [ok, inactive, pain, flare, flarePain];
      expect(filterPatientsByAlert(input, 'all', { now: NOW }).map((p) => p.id)).toEqual([
        'ok',
        'inact',
        'pain',
        'flare',
        'both',
      ]);
      expect(filterPatientsByAlert(input, 'alerts', { now: NOW }).map((p) => p.id)).toEqual([
        'inact',
        'pain',
        'flare',
        'both',
      ]);
      expect(filterPatientsByAlert(input, 'pain', { now: NOW }).map((p) => p.id)).toEqual(['pain', 'both']);
      expect(filterPatientsByAlert(input, 'inactive', { now: NOW }).map((p) => p.id)).toEqual(['inact', 'both']);
      expect(matchesAlertFilter([], 'alerts')).toBe(false);
    });

    it('calcule les compteurs agrégés dans summarizeAlerts', () => {
      const sum = summarizeAlerts(
        [
          { patient: ok, painMax: 4 },
          { patient: inactive, painMax: 4 },
          { patient: pain, painMax: 4 },
          { patient: flare, painMax: 4 },
          { patient: flarePain, painMax: 4 },
        ],
        NOW,
      );
      expect(sum).toEqual({ total: 5, alerts: 4, flare: 2, pain: 2, inactive: 2 });
    });
  });
});
