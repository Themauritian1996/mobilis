import { describe, expect, it } from 'vitest';
import { difficultyEntry, formatDecimal, mcidState, painEntry, rxSavedKey, workedSide } from './follow-up.ts';

describe('côté travaillé', () => {
  it('gauche, droite, les deux, ou rien', () => {
    expect(workedSide([{ sets: [{ side: 'L' }, { side: 'L' }] }])).toBe('L');
    expect(workedSide([{ sets: [{ side: 'R' }] }])).toBe('R');
    expect(workedSide([{ sets: [{ side: 'L' }] }, { sets: [{ side: 'R' }] }])).toBe('both');
    expect(workedSide([{ sets: [{ side: null }] }, {}])).toBeNull();
  });
});

describe('saisie dans l’historique', () => {
  it('douleur hors échelle : bornée et signalée', () => {
    expect(painEntry('15', 4)).toEqual({ value: 10, clamped: true, cleared: false });
    expect(painEntry('-3', 4)).toEqual({ value: 0, clamped: true, cleared: false });
    expect(painEntry('7', 4)).toEqual({ value: 7, clamped: false, cleared: false });
  });
  it('champ vidé : l’ancienne valeur est gardée tant que ce n’est pas confirmé', () => {
    expect(painEntry('', 4)).toEqual({ value: 4, clamped: false, cleared: true });
    expect(painEntry('', null)).toEqual({ value: null, clamped: false, cleared: false });
  });
  it('difficulté de 1 à 5', () => {
    expect(difficultyEntry('9', 3)).toBe(5);
    expect(difficultyEntry('0', 3)).toBe(1);
    expect(difficultyEntry('', 3)).toBe(3);
  });
});

describe('affichage', () => {
  it('décimales selon la langue', () => {
    expect(formatDecimal(5.3, 'fr-CA')).toBe('5,3');
    expect(formatDecimal(5.3, 'en-CA')).toBe('5.3');
    expect(formatDecimal(7, 'fr-CA', 1, 1)).toBe('7,0');
    expect(formatDecimal(5.3, 'ar')).toMatch(/^5.3$/);
  });
  it('DMCI : « – » avec une seule mesure, « Non » à partir de deux', () => {
    expect(mcidState({ n: 1, mcid: 2 })).toBe('unknown');
    expect(mcidState({ n: 2, mcid: 2 })).toBe('no');
    expect(mcidState({ n: 2, mcid: 2, mcidReached: true })).toBe('yes');
    expect(mcidState({ n: 2 })).toBe('unknown');
  });
  it('programme modifié ou créé', () => {
    expect(rxSavedKey('ABC234')).toBe('rxSaved');
    expect(rxSavedKey(undefined)).toBe('rxCreated');
  });
});
