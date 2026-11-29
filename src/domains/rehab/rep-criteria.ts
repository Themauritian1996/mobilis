// Critères de validité d'une répétition, exercice par exercice (lecture humaine + tests : rep-validity.test.ts).
// Les critères sont appliqués par le compteur (src/vision/rep-tracker.ts, Tracker.frameIssues / verdict) à partir de la
// configuration de suivi de l'exercice (data/exercises.ts : track.planes.*.checks / reject / valid). Une répétition hors
// critères n'est PAS comptée : consigne de correction (clé CUES) à la place d'une félicitation.
import { validFor, type HandKind, type TrackSpec } from '../../vision/rep-tracker.ts';
import { EXERCISES } from './data/exercises.ts';

interface TrackLike {
  readonly mode: 'reps' | 'hold';
  readonly kind?: string;
  readonly planes: Readonly<Record<string, TrackSpec>>;
}
const EX = EXERCISES as unknown as Record<string, { track: TrackLike | null; fig: { view?: string } }>;

/** Exercices de la main → famille de cinématique (critères partagés). */
export const HAND_FAMILY: Readonly<Record<string, HandKind>> = Object.fromEntries(
  Object.entries(EX)
    .filter(([, e]) => e.track?.kind === 'hand')
    .map(([id, e]) => [id, validFor((e.track as TrackLike).planes.hand as TrackSpec).hand as HandKind]),
);

/** Exercices suivis par caméra (les autres sont guidés : minuterie + voix). */
export const trackedExercises = (): string[] => Object.keys(EX).filter((id) => !!EX[id]?.track);

const HAND_TEXT: Readonly<Record<HandKind, string>> = {
  wristFE:
    'mouvement = flexion-extension du poignet (rotation de l’axe poignet → 3e métacarpien autour de l’axe radio-ulnaire, 3D)',
  wristDev: 'mouvement = déviation radiale / ulnaire (rotation autour de la normale à la paume, 3D)',
  pronSup: 'mouvement = pronation-supination (rotation de la ligne des jointures autour de l’axe de l’avant-bras)',
  thumbOpp: 'mouvement = contact pulpe du pouce – pulpe d’un doigt (distance 3D normalisée par la paume)',
  thumbAbd: 'mouvement = ouverture du pouce (angle pouce / 2e métacarpien, 3D)',
  grip: 'mouvement = fermeture de la main (distance bout des doigts → poignet, 3D)',
};

export interface RepCriteria {
  id: string;
  /** Famille de suivi : famille de la main, ou « corps ». */
  family: HandKind | 'body';
  mode: 'reps' | 'hold';
  planes: string[];
  /** Critères lisibles (un par ligne), avec la consigne donnée quand ils ne sont pas respectés. */
  criteria: string[];
}

/** Critères de validité d'un exercice suivi, ou null pour un exercice guidé. */
export function repCriteria(id: string): RepCriteria | null {
  const e = EX[id];
  if (!e?.track) return null;
  const tr = e.track;
  const out: string[] = [];
  if (tr.kind === 'hand') {
    const spec = tr.planes.hand as TrackSpec;
    const v = validFor(spec);
    const kind = v.hand as HandKind;
    out.push(HAND_TEXT[kind]);
    if (tr.mode === 'reps')
      out.push(
        kind === 'thumbOpp'
          ? `contact obligatoire : pouce–pulpe ≤ ${v.contactMax} paume (sinon « touchTip »)`
          : `amplitude ≥ ${Math.round((spec.partialMin ?? 0.35) * 100)} % de la cible (${spec.delta}), complète ≥ 85 %`,
      );
    if (v.successive) out.push('doigts successifs, jamais deux contacts de suite avec le même doigt (« nextFinger »)');
    if (v.offAxisMax !== undefined)
      out.push(
        `rotation hors du plan du mouvement ≤ ${v.offAxisMax}° (ou < ${Math.round((v.offAxisShare ?? 0.7) * 100)} % du mouvement voulu) (« ${kind === 'wristDev' ? 'wristDevOnly' : 'wristFlexOnly'} »)`,
      );
    if (v.twistMax !== undefined) out.push(`avant-bras immobile : rotation ≤ ${v.twistMax}° (« forearmStill »)`);
    if (v.swingMax !== undefined)
      out.push(`poignet droit : axe de la main qui pivote ≤ ${v.swingMax}° (« rotateOnly »)`);
    if (v.wristMoveMax !== undefined)
      out.push(
        `poignet immobile dans l’image pendant la répétition (depuis le repos qui la précède) : déplacement ≤ ${v.wristMoveMax} × taille de la main (« forearmStill »)`,
      );
    if (v.closeMax !== undefined)
      out.push(
        `doigts immobiles : |Δ fermeture| ≤ ${v.closeMax} paume (× 1,5 en 2D) (« ${kind === 'wristFE' || kind === 'wristDev' ? 'fingersRelax' : 'fingersStill'} »)`,
      );
    if (v.evenMin !== undefined)
      out.push(
        `tous les doigts se ferment : chacun ≥ ${Math.round(v.evenMin * 100)} % de la fermeture moyenne (« allFingers »)`,
      );
    if (v.turnMax !== undefined) out.push(`paume qui pivote ≤ ${v.turnMax}° (« palmToCam »)`);
    if (v.facingMin !== undefined)
      out.push(
        'main retournée (dos ↔ paume, décidé en 2D, ≥ 0,3 s) : non comptée (« palmToCam ») ; images à chiralité inversée ignorées',
      );
    if (v.axisCamMin !== undefined)
      out.push(
        `orientation : axe du mouvement à ≤ ${Math.round((Math.acos(v.axisCamMin) * 180) / Math.PI)}° de l’axe de la caméra (« ${kind === 'pronSup' ? 'fistToCam' : kind === 'wristDev' ? 'handFlatToCam' : 'handSideOn'} »)`,
      );
    if (v.facingMin !== undefined)
      out.push(
        `orientation : paume à ≤ ${Math.round((Math.acos(v.facingMin) * 180) / Math.PI)}° de la caméra (« palmToCam »)`,
      );
    if (v.rollMax2D !== undefined || v.rollMin2D !== undefined)
      out.push('sans points 3D : rotation de la main estimée par la largeur apparente des jointures');
    if (spec.guard) out.push(`condition : ${spec.guard.m} ≥ ${spec.guard.min} (main ouverte, « ${spec.guard.cue} »)`);
    out.push(
      tr.mode === 'reps'
        ? `durée : ≥ ${(0.35 * (spec.minRepSec || 0)).toFixed(1)} s et 0,6 s, ≤ ${15 + 2.5 * (spec.holdTop || 0) + 2 * (spec.minRepSec || 1)} s`
        : 'maintien : le temps ne compte pas quand un critère n’est pas respecté (≥ 0,35 s)',
    );
    return { id, family: kind, mode: tr.mode, planes: ['hand'], criteria: out };
  }
  const planes = Object.keys(tr.planes);
  const shapeView = e.fig.view || 'side';
  for (const pk of planes) {
    const s = tr.planes[pk] as TrackSpec;
    out.push(
      `${pk === 'side' ? 'de profil' : 'de face'} : ${s.metric}${s.rel ? ' (relatif au départ)' : ''} ${tr.mode === 'reps' ? `de ${s.from ?? 0} à ${s.to ?? s.delta}` : `entre ${s.min} et ${s.max}`}`,
    );
    out.push(
      `${pk} : orientation exigée (« ${pk === 'side' ? 'turnSide' : 'turnFront'} ») ; mesure hors plan non fiable (ADR 0010) → non comptée`,
    );
    for (const ck of s.checks || []) {
      const rj = ck.reject ?? (ck.rel && ck.max !== undefined ? 2 * ck.max : undefined);
      out.push(
        `${pk} : ${ck.m} ${ck.max !== undefined ? `≤ ${ck.max}` : `≥ ${ck.min}`} (faute « ${ck.cue} »)${rj !== undefined ? ` ; au-delà de ${rj} : non comptée` : ''}`,
      );
    }
    if (pk === shapeView)
      out.push(`${pk} : forme du mouvement comparée à la démonstration (« wrongMove » ≥ 30 % du mouvement)`);
  }
  out.push('durée maximale ≈ 15 s + 2,5 × tenue (« tooLong ») ; amplitude ≥ 35 % (partielle) / 85 % (complète)');
  return { id, family: 'body', mode: tr.mode, planes, criteria: out };
}
