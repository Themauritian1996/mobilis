import { describe, expect, it } from 'vitest';
import { CueArbiter } from './cue-arbiter.ts';

describe('CueArbiter : une consigne cohérente à la fois', () => {
  it('une faute (rouge) n’est pas remplacée par le coach IA ni par un message positif avant sa durée minimale', () => {
    const a = new CueArbiter();
    expect(a.request('Garde l’avant-bras immobile', 'bad', 0).show?.kind).toBe('bad');
    expect(a.request('Continue doucement ton mouvement', 'ai', 300).show).toBeUndefined();
    expect(a.request('Beau mouvement', 'good', 600).show).toBeUndefined();
    expect(a.cur.text).toBe('Garde l’avant-bras immobile');
    // après la durée minimale, le coach IA peut parler
    expect(a.request('Continue doucement ton mouvement', 'ai', 2000).show?.kind).toBe('ai');
  });
  it('pas d’alternance rouge / vert image par image : la faute répétée reste affichée', () => {
    const a = new CueArbiter();
    const shown: string[] = [];
    for (let t = 0; t < 3000; t += 55) {
      const r1 = a.request('faute', 'bad', t);
      if (r1.show) shown.push(r1.show.kind);
      const r2 = a.request('bravo', 'good', t + 20);
      if (r2.show) shown.push(r2.show.kind);
      const r3 = a.request('IA', 'ai', t + 40);
      if (r3.show) shown.push(r3.show.kind);
    }
    expect(shown).toEqual(['bad']);
  });
  it('aucun message positif pendant 2,5 s après une faute, même une fois la faute effacée', () => {
    const a = new CueArbiter();
    a.request('faute', 'bad', 0);
    expect(a.clear(2000).show?.text).toBe('');
    expect(a.request('bravo', 'good', 2200).show).toBeUndefined();
    expect(a.request('bravo', 'good', 2600).show?.kind).toBe('good');
    a.fault(5000); // critère non respecté signalé par le compteur
    expect(a.request('bravo', 'good', 6000).show).toBeUndefined();
  });
  it('effacement trop tôt : reporté à la fin de la durée minimale (tick)', () => {
    const a = new CueArbiter();
    a.request('faute', 'bad', 0);
    const r = a.clear(500);
    expect(r.show).toBeUndefined();
    expect(r.wakeMs).toBe(1300);
    expect(a.tick(1800).show?.text).toBe('');
  });
  it('une autre faute remplace la faute affichée ; clearIf n’efface que la consigne visée', () => {
    const a = new CueArbiter();
    a.request('faute A', 'bad', 0);
    expect(a.request('faute B', 'bad', 200).show?.text).toBe('faute B');
    expect(a.clearIf('faute A', 3000).show).toBeUndefined();
    expect(a.clearIf('faute B', 3000).show?.text).toBe('');
  });
  it('consignes d’information : pas de clignotement (durée minimale), puis remplacement libre', () => {
    const a = new CueArbiter();
    a.request('Garde la main immobile…', '', 0);
    expect(a.request('Beau mouvement', 'good', 300).show).toBeUndefined();
    expect(a.request('IA', 'ai', 300).show?.kind).toBe('ai'); // priorité supérieure : tout de suite
    expect(a.request('Montre toute ta main', 'bad', 400).show?.kind).toBe('bad');
  });
});
