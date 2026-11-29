// Arbitrage de la consigne affichée pendant une série (bandeau .cue de l'écran d'entraînement) : UNE consigne cohérente
// à la fois. Signalement du physiatre (APK 2.0.2) : consigne rouge « Garde l'avant-bras immobile » et messages verts /
// du coach IA (« Continue doucement ton mouvement ») qui alternaient presque à chaque image.
// Règles :
//  - priorité : faute / rejet / placement (« bad ») > coach IA (« ai ») > information (« », ex. calibration) > positif
//    (« good ») ;
//  - une consigne « bad » reste affichée au moins `minBadMs` ; pendant ce temps, rien d'une priorité inférieure ne la
//    remplace (une autre faute, oui) ; toute consigne reste au moins `minMs` avant d'être remplacée par une consigne de
//    priorité égale ou inférieure (pas de clignotement) ;
//  - aucun message positif pendant `quietMs` après la dernière faute (ni pendant une faute signalée par `fault()`) ;
//  - un effacement demandé trop tôt est reporté à la fin de la durée minimale (`wakeMs` indique quand rappeler tick()).
// Fonction pure du temps fourni (aucune horloge, aucun DOM) : testée dans cue-arbiter.test.ts.

export type CueKind = 'bad' | 'ai' | 'good' | '';
export interface CueShown {
  text: string;
  kind: CueKind;
}
export interface CueResult {
  /** Nouvel affichage à peindre (absent : rien ne change). */
  show?: CueShown;
  /** Rappeler tick() dans ce délai (ms) : effacement ou remplacement reporté. */
  wakeMs?: number;
}
export interface CueArbiterOpts {
  minBadMs?: number;
  minMs?: number;
  quietMs?: number;
}

const RANK: Readonly<Record<CueKind, number>> = { bad: 3, ai: 2, '': 1, good: 0 };
const kindOf = (k: string | undefined): CueKind => (k === 'bad' || k === 'ai' || k === 'good' ? k : '');

export class CueArbiter {
  readonly minBadMs: number;
  readonly minMs: number;
  readonly quietMs: number;
  cur: CueShown = { text: '', kind: '' };
  private since = -1e12;
  private lastBad = -1e12;
  private pendingClear = false;

  constructor({ minBadMs = 1800, minMs = 900, quietMs = 2500 }: CueArbiterOpts = {}) {
    this.minBadMs = minBadMs;
    this.minMs = minMs;
    this.quietMs = quietMs;
  }

  /** Durée minimale restante de la consigne affichée (ms). */
  private holdLeft(now: number): number {
    if (!this.cur.text) return 0;
    const min = this.cur.kind === 'bad' ? this.minBadMs : this.minMs;
    return Math.max(0, this.since + min - now);
  }

  /** Une faute est en cours (rejet, consigne de placement, critère non respecté) : pas de message positif. */
  fault(now: number): void {
    this.lastBad = now;
  }

  /** Demande d'affichage de `text` (vide = effacer) de nature `kind` à l'instant `now` (ms). */
  request(text: string | null | undefined, kind: string | undefined, now: number): CueResult {
    const tx = text || '';
    const k = kindOf(kind);
    if (!tx) return this.clear(now);
    if (k === 'bad') this.lastBad = now;
    if (k === 'good' && now - this.lastBad < this.quietMs) return {}; // pas de félicitation pendant / juste après une faute
    if (tx === this.cur.text && k === this.cur.kind) {
      this.pendingClear = false;
      if (k === 'bad') this.since = now; // faute toujours présente : elle reste affichée
      return {};
    }
    const left = this.holdLeft(now);
    if (left > 0 && RANK[k] <= RANK[this.cur.kind] && !(k === 'bad' && this.cur.kind === 'bad')) return {};
    if (left > 0 && this.cur.kind === 'bad' && k !== 'bad') return {};
    this.cur = { text: tx, kind: k };
    this.since = now;
    this.pendingClear = false;
    return { show: { ...this.cur } };
  }

  /** Effacement (respecte la durée minimale : sinon reporté). */
  clear(now: number): CueResult {
    if (!this.cur.text) return {};
    const left = this.holdLeft(now);
    if (left > 0) {
      this.pendingClear = true;
      return { wakeMs: left };
    }
    this.pendingClear = false;
    this.cur = { text: '', kind: '' };
    this.since = now;
    return { show: { ...this.cur } };
  }

  /** Effacer seulement si `text` est encore la consigne affichée (minuteries « effacer après N s »). */
  clearIf(text: string, now: number): CueResult {
    return this.cur.text === text ? this.clear(now) : {};
  }

  /** À appeler au réveil demandé : applique un effacement reporté. */
  tick(now: number): CueResult {
    return this.pendingClear ? this.clear(now) : {};
  }
}
