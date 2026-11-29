/**
 * Diagnostics différentiels des défauts qui peuvent être la COMPENSATION d'un autre défaut (décision clinique du
 * 29 nov. 2026). Chaque règle attache à un défaut une liste ORDONNÉE de diagnostics, chacun avec ses signes POUR et
 * CONTRE calculés sur les métriques (mêmes critères que `why`). Le statut du défaut n'est jamais modifié : on garde le
 * résultat et on l'affiche avec ses explications concurrentes. Hypothèses fondées sur la littérature, à valider.
 *
 * Règle 1 — pied tombant du côté SAIN chez l'amputé, avec vaulting observé :
 *   (a) vaulting compensatoire : le côté sain monte sur la pointe EN APPUI pour laisser passer la prothèse en
 *       oscillation. Causes citées par Physiopedia (Gait Deviations in Individuals with Lower Limb Amputations,
 *       qui cite Esquenazi 2014 ; secondaire) : prothèse trop longue, résistance à la flexion du genou trop
 *       élevée, suspension lâche (la prothèse descend en oscillation) ; faiblesse des fléchisseurs de hanche, habitude
 *       (burris_prosthetic_gait, secondaire). La définition « s'élève sur l'orteil du membre sain pendant l'oscillation
 *       du membre prothétique » est dans Physiopedia ; la traduction en mesures (décollement précoce du talon,
 *       flexion plantaire en mi-appui du côté sain) est notre opérationnalisation : seuils `proposed_heuristic`.
 *   (b) vrai pied tombant du côté sain : signes en OSCILLATION et au contact initial (dorsiflexion absente en
 *       oscillation moyenne, contact à plat ou par l'avant-pied, steppage, circumduction ; Perry 2010, De Gheldere).
 * Le discriminant temporel est le moment du cycle : vaulting = APPUI du côté sain ; pied tombant = OSCILLATION du
 * côté sain.
 */
import type { CriterionSpec, DifferentialRule } from '../rules.ts';
import { normZ, pick, threshold } from '../rules.ts';

const kneeBand = (c: { doubtBandDeg: { knee: number } }): number => c.doubtBandDeg.knee;

// ------------------------------------------------------------------------------------------------ Signes d'APPUI (vaulting)

/** Décollement précoce du talon sain (avant 31 % du cycle) : le côté sain s'élève sur la pointe en appui. */
const soundHeelRiseEarly: CriterionSpec = {
  id: 'ddx_sound_heel_rise_early',
  role: 'supporting',
  text: 'En appui du côté sain : élévation précoce du talon (décollement avant 31 % du cycle)',
  metric: 'heel_rise_pct',
  thresholdType: 'norm_relative',
  refs: ['aapmr_normal_gait', 'physiopedia_amputee_gait'],
  evaluate: threshold(pick.self('heel_rise_pct'), 'below', 31, 25),
};

/** Plantiflexion de la cheville saine en mi-appui. */
const soundAnklePfMidstance: CriterionSpec = {
  id: 'ddx_sound_ankle_pf_midstance',
  role: 'supporting',
  text: 'En appui du côté sain : cheville en flexion plantaire (< 0°) en mi-appui',
  metric: 'ankle_mst',
  thresholdType: 'proposed_heuristic',
  refs: ['physiopedia_amputee_gait'],
  evaluate: threshold(pick.self('ankle_mst'), 'below', 0, -5),
};

/** Flexion insuffisante du genou du côté prothétique en oscillation. */
const prostheticKneeSwingLow: CriterionSpec = {
  id: 'ddx_prosthetic_knee_swing_low',
  role: 'supporting',
  text: 'Côté prothétique : flexion du genou en oscillation insuffisante (< moyenne − 2 ET, Oberg 1994)',
  metric: 'peak_knee_flexion_swing',
  thresholdType: 'norm_relative',
  refs: ['oberg1994', 'physiopedia_amputee_gait'],
  evaluate: normZ(pick.other('peak_knee_flexion_swing'), 'below', kneeBand),
};

/** Hémibassin prothétique plus haut en oscillation (prothèse fonctionnellement trop longue). */
const prostheticPelvisHigh: CriterionSpec = {
  id: 'ddx_prosthetic_pelvis_high',
  role: 'supporting',
  text: 'Côté prothétique : hémibassin plus haut en oscillation (> 1,5°) : signe de prothèse trop longue',
  metric: 'pelvic_obliquity_swing',
  thresholdType: 'proposed_heuristic',
  refs: ['burris_prosthetic_gait', 'kerrigan2000'],
  evaluate: threshold(pick.other('pelvic_obliquity_swing'), 'below', -1.5, -3),
};

// ------------------------------------------------------------------------------------------------ Signes d'OSCILLATION (pied tombant)

/** Absence de dorsiflexion en oscillation moyenne du côté sain (critère principal du pied tombant). */
const soundNoSwingDorsiflexion: CriterionSpec = {
  id: 'ddx_sound_no_swing_dorsiflexion',
  role: 'supporting',
  text: 'En oscillation du côté sain : pas de dorsiflexion en oscillation moyenne (cheville < 0°)',
  metric: 'ankle_msw',
  thresholdType: 'proposed_heuristic',
  refs: ['perry2010', 'stenum2021'],
  evaluate: (src, side) =>
    threshold(
      pick.self('ankle_msw'),
      'below',
      src.config.footDrop.anomalyBelowDeg,
      src.config.footDrop.confidentBelowDeg,
    )(src, side),
};

/** Contact initial à plat ou par l'avant-pied du côté sain. */
const soundFlatOrForefootContact: CriterionSpec = {
  id: 'ddx_sound_flat_forefoot_contact',
  role: 'supporting',
  text: 'Côté sain : contact initial à plat ou par l’avant-pied (cheville < −5° au contact)',
  metric: 'ankle_ic',
  thresholdType: 'proposed_heuristic',
  refs: ['degheldere_normal_gait'],
  evaluate: threshold(pick.self('ankle_ic'), 'below', -5, -10),
};

/** Steppage du côté sain : flexion du genou en oscillation excessive. */
const soundSteppageKnee: CriterionSpec = {
  id: 'ddx_sound_steppage_knee',
  role: 'supporting',
  text: 'Côté sain : steppage, flexion du genou en oscillation > moyenne + 2 ET (Oberg 1994)',
  metric: 'peak_knee_flexion_swing',
  thresholdType: 'norm_relative',
  refs: ['oberg1994'],
  evaluate: normZ(pick.self('peak_knee_flexion_swing'), 'above', kneeBand),
};

/** Circumduction du côté sain (vue frontale/postérieure). */
const soundCircumduction: CriterionSpec = {
  id: 'ddx_sound_circumduction',
  role: 'supporting',
  text: 'Côté sain : arc latéral du pied en oscillation > 3 cm (circumduction, vue frontale/postérieure)',
  metric: 'foot_lateral_excursion_swing',
  thresholdType: 'proposed_heuristic',
  refs: ['kerrigan2000'],
  evaluate: threshold(pick.self('foot_lateral_excursion_swing'), 'above', 0.03, 0.05),
};

const VAULTING_SIGNS: readonly CriterionSpec[] = [
  soundHeelRiseEarly,
  soundAnklePfMidstance,
  prostheticKneeSwingLow,
  prostheticPelvisHigh,
];
const FOOT_DROP_SIGNS: readonly CriterionSpec[] = [
  soundNoSwingDorsiflexion,
  soundFlatOrForefootContact,
  soundSteppageKnee,
  soundCircumduction,
];

/** Vaulting observé : élévation précoce du talon sain, ou compensation « vaulting » déjà retenue par le défaut. */
function vaultingObserved(ctx: Parameters<DifferentialRule['applies']>[0], side: 'L' | 'R'): boolean {
  const own = soundHeelRiseEarly.evaluate(ctx.src, side);
  if (own) {
    const pc = own.perCycle?.filter((v) => Number.isFinite(v));
    const ok = pc?.length
      ? pc.filter((v) => v < own.anomaly).length >= Math.ceil(ctx.src.config.minCycleAgreement * pc.length - 1e-9)
      : own.value < own.anomaly;
    if (ok) return true;
  }
  return ctx.finding.criteria.some(
    (c) => c.id === 'comp_vaulting' && (c.status === 'confident' || c.status === 'doubt'),
  );
}

export const DIFFERENTIAL_RULES: readonly DifferentialRule[] = [
  {
    findingId: 'foot_drop_steppage',
    applies: (ctx) =>
      ctx.prosthesis !== undefined &&
      ctx.finding.side !== ctx.prosthesis.side &&
      (ctx.finding.status === 'probable' || ctx.finding.status === 'possible') &&
      vaultingObserved(ctx, ctx.finding.side),
    options: [
      {
        id: 'compensatory_vaulting',
        kind: 'compensation',
        name_fr: 'Vaulting compensatoire (le côté sain monte sur la pointe en appui)',
        name_en: 'Compensatory vaulting (the sound side rises onto the toe in stance)',
        causes: [
          { id: 'prosthesis_too_long', text: 'Prothèse trop longue (anatomique ou fonctionnelle)' },
          {
            id: 'knee_flexion_insufficient',
            text: 'Flexion insuffisante du genou prothétique (résistance trop élevée)',
          },
          { id: 'suspension', text: 'Suspension lâche : la prothèse descend en oscillation (allongement fonctionnel)' },
        ],
        supports: VAULTING_SIGNS,
        against: FOOT_DROP_SIGNS,
        refs: ['physiopedia_amputee_gait', 'burris_prosthetic_gait', 'esquenazi2014'],
      },
      {
        id: 'true_foot_drop_sound',
        kind: 'primary',
        name_fr: 'Vrai pied tombant du côté sain',
        name_en: 'True foot drop on the sound side',
        causes: [
          { id: 'peroneal_l5', text: 'Atteinte du nerf fibulaire commun ou radiculopathie L5 (côté sain)' },
          { id: 'central_neuro', text: 'Atteinte neurologique centrale ou périphérique (AVC, polyneuropathie)' },
          { id: 'dorsiflexor_weakness', text: 'Faiblesse des releveurs du pied du côté sain' },
        ],
        supports: FOOT_DROP_SIGNS,
        against: VAULTING_SIGNS,
        refs: ['perry2010', 'degheldere_normal_gait', 'stewart2008'],
      },
    ],
  },
];
