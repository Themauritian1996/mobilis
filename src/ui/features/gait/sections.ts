/**
 * Volet « marche » — sections HTML des résultats (qualité, spatio-temporel, déterminants, articulations × phases,
 * courbes, défauts, estimations). Chaque fonction reçoit des données déjà mises en forme par present.ts et renvoie
 * du HTML échappé ; la langue vient de ui.ts.
 */
import { PHASES, type GaitAnalysis } from '../../../domains/gait/index.ts';
import { esc } from '../../components/html.ts';
import { curveChartSvg, legendHtml, type ChartSeries, type ChartSpec } from './charts.ts';
import {
  SERIES_CLASS,
  captureConfidence,
  curveExtremes,
  fmtNum,
  fmtSigned,
  localizeSideTags,
  statusClass,
  viewQuality,
  type CriterionView,
  type DeltaRow,
  type DeterminantView,
  type DifferentialView,
  type EstimateView,
  type FindingView,
  type JointChartData,
  type JointPhaseTable,
  type KeyMeasures,
  type MetricCell,
  type OverlayChart,
  type SpatioRow,
  type StatusChange,
} from './present.ts';
import {
  confidenceChip,
  estimateTag,
  langId,
  loc,
  metricLabel,
  refsHtml,
  sideLabel,
  statusChip,
  statusLabel,
  suggestionNote,
  t,
  viewLabel,
} from './ui.ts';

const sec = (id: string, title: string, body: string, extra = ''): string =>
  `<section class="gc-sec" aria-labelledby="gc-h-${id}"${extra}><h2 id="gc-h-${id}">${esc(title)}</h2>${body}</section>`;

/** Section dépliable (<details>) : le titre reste un h2, le contenu est replié par défaut. */
export const fold = (id: string, title: string, body: string, meta = '', open = false): string =>
  `<details class="gc-sec gc-fold" id="gc-s-${id}"${open ? ' open' : ''}><summary><h2 id="gc-h-${id}">${esc(title)}</h2>${meta ? `<span class="gc-fold-meta small muted">${esc(meta)}</span>` : ''}</summary><div class="gc-fold-body">${body}</div></details>`;

// ---------------------------------------------------------------------------------------------------- Résumé d'abord
const tile = (label: string, value: string, sub = '', cls = ''): string =>
  `<div class="gc-tile ${cls}"><dt>${esc(label)}</dt><dd><b>${esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</dd></div>`;

/**
 * Résumé : les cinq mesures clés (vitesse en % de la norme, cadence, longueur de pas G/D, symétrie, qualité), les six
 * déterminants (affecté / préservé / incertain) et les défauts retenus. Le reste est déplié à la demande.
 */
export function summarySection(
  km: KeyMeasures,
  determinants: readonly DeterminantView[],
  findings: readonly FindingView[],
): string {
  const speedSub = km.speed
    ? km.speed.pctOfNorm !== null
      ? `${km.speed.pctOfNorm} % ${t('norm_ofNorm')}`
      : t('norm_none')
    : '';
  const step =
    km.stepLength.L || km.stepLength.R ? `${km.stepLength.L?.text ?? '–'} / ${km.stepLength.R?.text ?? '–'}` : '–';
  const tiles = [
    tile(metricLabel('gait_speed'), km.speed ? `${km.speed.text} m/s` : '–', speedSub),
    tile(metricLabel('cadence'), km.cadence ? `${km.cadence.text} ${t('unit_cadence')}` : '–'),
    tile(`${metricLabel('step_length')} ${t('side_L')} / ${t('side_R')}`, `${step} m`),
    tile(metricLabel('symmetry_index_step_length'), km.symmetry ? `${km.symmetry.text} %` : '–'),
    tile(t('sum_quality'), t(`conf_${km.quality}`), '', `gc-q-${km.quality}`),
  ].join('');
  const dets = determinants
    .map(
      (d) =>
        `<li class="${statusClass(d.status)}"><span class="gc-det-n" aria-hidden="true">${d.n}</span><span class="gc-dsum-name">${esc(d.name)}</span>${statusChip(d.status)}</li>`,
    )
    .join('');
  const found = findings.length
    ? `<ul class="gc-fsum">${findings
        .map(
          (f) =>
            `<li><span class="gc-fsum-name">${esc(f.name)}</span> <span class="chip ${f.status === 'probable' ? 'neg' : 'warn'}">${esc(t(`fst_${f.status}`))}</span> <span class="chip">${esc(sideLabel(f.side))}</span>${f.estimate ? ` ${estimateTag()}` : ''}</li>`,
        )
        .join('')}</ul>`
    : `<p class="small">${esc(t('find_none'))}</p>`;
  return `<section class="gc-sec gc-summary" aria-labelledby="gc-h-sum"><h2 id="gc-h-sum">${esc(t('sum_title'))}</h2>
    <dl class="gc-tiles">${tiles}</dl>
    <h3 class="gc-sum-h">${esc(t('sec_determinants'))}</h3><ul class="gc-dsum">${dets}</ul>
    <h3 class="gc-sum-h">${esc(t('sum_findings'))}</h3>${found}
    <p class="small muted">${esc(t('sum_more'))}</p></section>`;
}

// ---------------------------------------------------------------------------------------------------- Qualité
export function qualitySection(analyses: readonly GaitAnalysis[]): string {
  const views = analyses.map(viewQuality);
  const conf = captureConfidence(views);
  const reasons = conf.reasons
    .map((r) => {
      const [k, v] = r.split(':') as [string, string | undefined];
      return `<li>${esc(t(`cr_${k}`))}${v ? ` — ${esc(t(`view_${v}`))}` : ''}</li>`;
    })
    .join('');
  const cards = views
    .map(
      (v) => `<article class="gc-qcard${v.ok ? '' : ' bad'}"><h3>${esc(viewLabel(v.view))}</h3>
      <dl class="gc-kv">
      <div><dt>${esc(t('q_fps'))}</dt><dd class="gc-fps-${v.fpsLevel}">${fmtNum(v.fps, 0, loc())} ${esc(t('unit_fps'))}</dd></div>
      <div><dt>${esc(t('q_frames'))}</dt><dd>${v.frames}</dd></div>
      <div><dt>${esc(t('q_usable'))}</dt><dd>${v.usablePct} %</dd></div>
      <div><dt>${esc(t('q_feet'))}</dt><dd>${esc(t('side_L'))} ${v.footVisibilityPct.L} % · ${esc(t('side_R'))} ${v.footVisibilityPct.R} %</dd></div>
      <div><dt>${esc(t('q_interp'))}</dt><dd>${v.interpolatedPct} %</dd></div>
      <div><dt>${esc(t('q_cycles'))}</dt><dd>${esc(t('side_L'))} ${v.cycles.L} · ${esc(t('side_R'))} ${v.cycles.R}</dd></div>
      <div><dt>${esc(t('q_scale'))}</dt><dd>${esc(t(`scale_${v.scaleMethod}`))} · ± ${fmtNum(v.scaleUncertaintyPct, 1, loc())} %</dd></div></dl>
      ${v.warnings.length ? `<details><summary>${esc(t('q_warnings', { n: v.warnings.length }))}</summary><ul>${v.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}</article>`,
    )
    .join('');
  return fold(
    'quality',
    t('sec_quality'),
    `<p class="row wrap" style="gap:8px"><span>${esc(t('q_confidence'))}</span> ${confidenceChip(conf.level)}</p>
    ${reasons ? `<ul class="small gc-reasons">${reasons}</ul>` : ''}
    <div class="gc-qgrid">${cards}</div>
    <details class="small"><summary>${esc(t('q_ruleTitle'))}</summary><p>${esc(t('q_rule'))}</p></details>`,
  );
}

// ---------------------------------------------------------------------------------------------------- Spatio-temporel
function cellHtml(c: MetricCell | undefined, showNorm: boolean): string {
  if (!c) return '<td class="num">–</td>';
  const sd = c.sd !== null ? ` <small class="muted">± ${fmtNum(c.sd, 2, loc())}</small>` : '';
  const est = c.estimate ? ` ${estimateTag()}` : '';
  const norm =
    showNorm && c.normText
      ? `<div class="gc-norm small muted">${esc(t('norm_label'))} ${esc(c.normText)}${c.pctOfNorm !== null ? ` · ${c.pctOfNorm} % ${esc(t('norm_ofNorm'))}` : ''}${c.z !== null ? ` · z = ${fmtSigned(c.z, 1, loc()).replace('+', '')}` : ''}</div>`
      : '';
  return `<td class="num"><b>${esc(c.text)}</b>${sd}${est}<div class="small muted">${esc(t('conf_short'))} ${c.confidencePct} % · n = ${c.n}</div>${norm}</td>`;
}

export function spatioSection(rows: readonly SpatioRow[], speed: MetricCell | null): string {
  const hero = speed
    ? `<div class="gc-hero" role="group" aria-label="${esc(t('m_gait_speed'))}"><div class="gc-hero-v">${esc(speed.text)} <small>m/s</small></div>
        <div>${
          speed.pctOfNorm !== null
            ? `<b>${speed.pctOfNorm} %</b> ${esc(t('norm_ofNorm'))}${speed.z !== null ? ` · z = ${fmtSigned(speed.z, 1, loc()).replace('+', '')}` : ''}`
            : esc(t('norm_none'))
        }</div>${speed.normText ? `<div class="small muted">${esc(t('norm_label'))} ${esc(speed.normText)}</div>` : ''}
        ${speed.warning ? `<div class="small muted">${esc(speed.warning)}</div>` : ''}</div>`
    : '';
  const body = rows
    .map((r) => {
      const label = `<th scope="row">${esc(metricLabel(r.id))} <small class="muted">(${esc(r.unit)})</small></th>`;
      if (r.both)
        return `<tr>${label}<td colspan="2" class="num gc-both">${cellHtml(r.both, true).replace(/^<td class="num">|<\/td>$/g, '')}</td></tr>`;
      return `<tr>${label}${cellHtml(r.L, false)}${cellHtml(r.R, false)}</tr>`;
    })
    .join('');
  return fold(
    'spatio',
    t('sec_spatio'),
    `${hero}<div class="gc-scroll"><table class="gc-table"><caption class="sr-only">${esc(t('sec_spatio'))}</caption>
    <thead><tr><th scope="col">${esc(t('col_param'))}</th><th scope="col">${esc(t('side_left'))}</th><th scope="col">${esc(t('side_right'))}</th></tr></thead>
    <tbody>${body}</tbody></table></div><p class="small muted">${esc(t('spatio_note'))}</p>`,
  );
}

// ---------------------------------------------------------------------------------------------------- Déterminants
export function determinantsSection(list: readonly DeterminantView[]): string {
  const cards = list
    .map((d) => {
      const inds = d.indicators
        .map(
          (
            i,
          ) => `<tr><th scope="row">${esc(i.label)}${i.side ? ` <small class="muted">(${esc(sideLabel(i.side))})</small>` : ''}${i.estimate ? ` ${estimateTag()}` : ''}</th>
          <td class="num">${esc(i.valueText)}</td><td>${esc(i.target)}${i.targetToVerify ? ` <span class="gc-tv">${esc(t('ref_toVerify'))}</span>` : ''}</td><td>${statusChip(i.status)}</td><td class="small">${esc(i.explanation)}</td></tr>`,
        )
        .join('');
      const linked = d.linkedFindings.length
        ? `<p class="small"><b>${esc(t('det_linked'))}</b> ${d.linkedFindings.map((f) => esc(`${f.name} (${sideLabel(f.side)}, ${t('fst_' + f.status)})`)).join(' · ')}</p>`
        : '';
      return `<article class="gc-det ${statusClass(d.status)}" aria-labelledby="gc-d-${esc(d.id)}">
        <header><span class="gc-det-n" aria-hidden="true">${d.n}</span><h3 id="gc-d-${esc(d.id)}">${esc(d.name)}</h3>${statusChip(d.status)}</header>
        <p>${esc(d.explanation)}</p>
        <details><summary>${esc(t('det_details'))}</summary>
          <div class="gc-scroll"><table class="gc-table small"><thead><tr><th scope="col">${esc(t('col_indicator'))}</th><th scope="col">${esc(t('col_value'))}</th><th scope="col">${esc(t('col_target'))}</th><th scope="col">${esc(t('col_status'))}</th><th scope="col">${esc(t('col_why'))}</th></tr></thead><tbody>${inds}</tbody></table></div>
          ${linked}<p class="small"><b>${esc(t('det_goal'))}</b> ${esc(d.restorationGoal)}</p>${refsHtml(d.references)}
        </details></article>`;
    })
    .join('');
  return fold(
    'det',
    t('sec_determinants'),
    `<p class="small muted">${esc(t('det_intro'))}</p><div class="gc-detgrid">${cards}</div><details class="small"><summary>${esc(t('det_critique'))}</summary><p>${esc(t('det_critiqueBody'))}</p></details>`,
  );
}

// ---------------------------------------------------------------------------------------------------- Articulations × phases
export function jointPhaseSection(tbl: JointPhaseTable): string {
  const head = tbl.phases
    .map((p) => {
      const info = PHASES.find((x) => x.id === p);
      return `<th scope="col"><abbr title="${esc(info ? (loc().startsWith('fr') ? info.name_fr : info.name_en) : p)}">${esc(p)}</abbr></th>`;
    })
    .join('');
  const rows = tbl.rows
    .map((r) => {
      const cells = r.cells
        .map((c) =>
          c
            ? `<td class="gc-jp ${statusClass(c.status)}" title="${esc(c.label + ' — ' + c.explanation)}"><span aria-hidden="true">${c.status === 'affected' ? '✗' : c.status === 'preserved' ? '✓' : '?'}</span> <span class="sr-only">${esc(statusLabel(c.status))}</span><b>${esc(c.valueText)}</b>${c.estimate ? ` <small>${esc(t('est_tag'))}</small>` : ''}</td>`
            : '<td class="gc-jp none" aria-label="–">·</td>',
        )
        .join('');
      return `<tr><th scope="row">${esc(t(`joint_${r.joint}`))} <small class="muted">${esc(sideLabel(r.side))}</small></th>${cells}</tr>`;
    })
    .join('');
  const notes = tbl.rows.flatMap((r) =>
    r.cells.flatMap((c, i) =>
      c && c.status !== 'preserved'
        ? [
            `<li><b>${esc(t(`joint_${r.joint}`))} ${esc(sideLabel(r.side))} · ${esc(tbl.phases[i] ?? '')}</b> — ${statusChip(c.status)} ${esc(c.label)} : ${esc(c.valueText)} (${esc(c.target)}). ${esc(c.explanation)}</li>`,
          ]
        : [],
    ),
  );
  return fold(
    'joints',
    t('sec_jointPhases'),
    `<div class="gc-scroll"><table class="gc-table gc-jtable"><caption class="sr-only">${esc(t('sec_jointPhases'))}</caption><thead><tr><th scope="col">${esc(t('col_joint'))}</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small muted">${esc(t('jp_legend'))}</p>
    ${notes.length ? `<details><summary>${esc(t('jp_notes', { n: notes.length }))}</summary><ul class="gc-notes">${notes.join('')}</ul></details>` : ''}`,
  );
}

// ---------------------------------------------------------------------------------------------------- Courbes
const JOINT_NAME = (j: string): string => t(`joint_${j}`);

function describeSeries(label: string, mean: readonly number[], unit: string): string {
  const x = curveExtremes(mean);
  if (!x) return '';
  return t('curve_desc_series', {
    label,
    min: fmtNum(x.min, 0, loc()),
    minAt: x.minAt,
    max: fmtNum(x.max, 0, loc()),
    maxAt: x.maxAt,
    unit,
  });
}

export function curvesSection(charts: readonly JointChartData[]): string {
  if (!charts.length) return fold('curves', t('sec_curves'), `<p class="muted">${esc(t('curves_none'))}</p>`);
  const html = charts
    .map((c) => {
      const series: ChartSeries[] = c.series.map((s) => ({
        id: s.side,
        label: `${sideLabel(s.side)} (n = ${s.n})`,
        mean: s.mean,
        sd: s.sd,
        cls: SERIES_CLASS[s.side],
        dashed: s.side === 'R',
      }));
      const spec: ChartSpec = {
        id: `j-${c.joint}`,
        title: `${JOINT_NAME(c.joint)} — ${t('curve_title_suffix')}`,
        unit: c.unit,
        series,
        band: c.band ? { lo: c.band.lo, hi: c.band.hi, label: t('curve_band') } : null,
        desc: `${JOINT_NAME(c.joint)}. ${series.map((s) => describeSeries(s.label, s.mean, c.unit)).join(' ')}`,
        xLabel: t('curve_x'),
      };
      return `<figure class="gc-fig">${curveChartSvg(spec)}<figcaption><b>${esc(JOINT_NAME(c.joint))}</b> ${legendHtml(spec)}${c.band ? `<span class="small muted">${esc(t('curve_bandNote'))}</span>` : ''}</figcaption></figure>`;
    })
    .join('');
  return fold(
    'curves',
    t('sec_curves'),
    `<p class="small muted">${esc(t('curves_intro'))}</p><div class="gc-figgrid">${html}</div>`,
  );
}

/** Courbes A (pointillé) et B (plein) superposées pour la comparaison. */
export function overlaySection(charts: readonly OverlayChart[], labelA: string, labelB: string): string {
  if (!charts.length) return fold('curves', t('sec_curves'), `<p class="muted">${esc(t('curves_none'))}</p>`);
  const html = charts
    .map((c) => {
      const series: ChartSeries[] = [
        { id: 'a', label: `A — ${labelA}`, mean: c.a.mean, sd: c.a.sd, cls: 's2', dashed: true },
        { id: 'b', label: `B — ${labelB}`, mean: c.b.mean, sd: c.b.sd, cls: 's0' },
      ];
      const name = `${JOINT_NAME(c.joint)} — ${sideLabel(c.side)}`;
      const spec: ChartSpec = {
        id: `o-${c.joint}-${c.side}`,
        title: name,
        unit: '°',
        series,
        band: c.band ? { lo: c.band.lo, hi: c.band.hi, label: t('curve_band') } : null,
        desc: `${name}. ${series.map((s) => describeSeries(s.label, s.mean, '°')).join(' ')}`,
        xLabel: t('curve_x'),
      };
      return `<figure class="gc-fig">${curveChartSvg(spec)}<figcaption><b>${esc(name)}</b> ${legendHtml(spec)}</figcaption></figure>`;
    })
    .join('');
  return fold('curves', t('sec_curves'), `<div class="gc-figgrid">${html}</div>`);
}

// ---------------------------------------------------------------------------------------------------- Défauts
/** Texte traduit d'un critère (`crit_<id>`), sinon le texte français du moteur (côtés localisés). */
export function critText(c: Pick<CriterionView, 'id' | 'text'>): string {
  const k = `crit_${c.id}`;
  const v = t(k);
  return localizeSideTags(v === k ? c.text : v, langId());
}

const DDX_STATUS_CLS: Readonly<Record<string, string>> = {
  confident: 'pos',
  doubt: 'warn',
  absent: '',
  unavailable: '',
};

function signsHtml(title: string, signs: readonly CriterionView[]): string {
  const rows = signs
    .map(
      (c) =>
        `<li class="gc-ddx-sign st-${esc(c.status)}"><span class="chip sm ${DDX_STATUS_CLS[c.status] ?? ''}">${esc(t(`ddx_st_${c.status}`))}</span> ${esc(critText(c))}${c.status === 'unavailable' ? '' : ` — <b>${esc(c.valueText)}</b>`}${c.estimate ? ` ${estimateTag()}` : ''}</li>`,
    )
    .join('');
  return `<div class="gc-ddx-col"><h6>${esc(title)}</h6><ul class="gc-ddx-signs">${rows}</ul></div>`;
}

const tOr = (key: string, fallback: string): string => {
  const v = t(key);
  return v === key ? fallback : v;
};

/**
 * Diagnostics différentiels d'un défaut pouvant être la compensation d'un autre : liste ORDONNÉE, chacun avec ses
 * signes pour / contre (mesurés), ses causes à vérifier et la mention « à valider par le clinicien ».
 */
export function differentialsHtml(list: readonly DifferentialView[]): string {
  if (!list.length) return '';
  const items = list
    .map((d) => {
      const how = tOr(`ddx_how_${d.id}`, '');
      const causes = d.causes.map((c) => `<li>${esc(tOr(`ddx_cause_${c.id}`, c.text))}</li>`).join('');
      return `<li class="gc-ddx-item lean-${esc(d.lean)}"><h5><span class="gc-ddx-rank">${esc(t('ddx_rank', { n: d.rank }))}</span> ${esc(tOr(`ddx_name_${d.id}`, d.name))} <span class="chip sm ${d.lean === 'favoured' ? 'neg' : 'warn'}">${esc(t(`ddx_lean_${d.lean}`))}</span></h5>
        ${how ? `<p class="small">${esc(how)}</p>` : ''}
        <div class="gc-ddx-cols">${signsHtml(t('ddx_for'), d.supports)}${signsHtml(t('ddx_against'), d.against)}</div>
        ${causes ? `<p class="small"><b>${esc(t('ddx_causes'))}</b></p><ul class="small">${causes}</ul>` : ''}
        ${d.unvalidated ? `<p class="small muted gc-tv">${esc(t('ddx_unvalidated'))}</p>` : ''}${refsHtml(d.references)}</li>`;
    })
    .join('');
  return `<section class="gc-ddx" aria-label="${esc(t('ddx_title'))}"><h4>${esc(t('ddx_title'))}</h4><p class="small muted">${esc(t('ddx_intro'))}</p><ol class="gc-ddx-list">${items}</ol><p class="small muted">${esc(t('ddx_validate'))}</p></section>`;
}

export function findingsSection(list: readonly FindingView[], insufficient: number, titleKey = 'sec_findings'): string {
  const cards = list
    .map((f) => {
      const why = f.why
        .map(
          (c) =>
            `<li><span class="gc-role">${esc(t(`role_${c.role}`))}</span> ${esc(critText(c))} — <b>${esc(c.valueText)}</b>${c.anomalyText ? ` <small class="muted">(${esc(t('why_anomaly'))} ${esc(c.anomalyText)}${c.confidentText ? `, ${esc(t('why_confident'))} ${esc(c.confidentText)}` : ''})</small>` : ''}${c.agreementPct !== null ? ` <small class="muted">${esc(t('why_cycles', { p: c.agreementPct }))}</small>` : ''}${c.estimate ? ` ${estimateTag()}` : ''}${c.thresholdStatus === 'proposed_heuristic' || c.thresholdStatus === 'to_verify' ? ` <span class="gc-tv">${esc(t('why_unvalidated'))}</span>` : ''}</li>`,
        )
        .join('');
      const list_ = (title: string, items: readonly string[]): string =>
        items.length ? `<h4>${esc(title)}</h4><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
      return `<article class="gc-find ${f.status}" aria-labelledby="gc-f-${esc(f.key)}">
        <header><h3 id="gc-f-${esc(f.key)}">${esc(f.name)}</h3><span class="chip ${f.status === 'probable' ? 'neg' : 'warn'}">${esc(t(`fst_${f.status}`))}</span><span class="chip">${esc(sideLabel(f.side))}</span><span class="chip">${esc(t('find_conf', { p: f.confidencePct }))}</span>${f.estimate ? estimateTag() : ''}</header>
        <h4>${esc(t('find_why'))}</h4><ul class="gc-why">${why}</ul>
        ${f.status === 'doubt' ? `<p class="small gc-doubt-note" role="note">${esc(t('find_doubt_note'))}</p>` : ''}
        ${list_(t('find_causes'), f.causes)}${list_(t('find_diff'), f.differentialNotes)}${differentialsHtml(f.differentials)}
        ${f.suggestions.length ? `<h4>${esc(t('find_suggestions'))}</h4>${suggestionNote()}<ul>${f.suggestions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${f.camera2dLimits ? `<p class="small muted"><b>${esc(t('find_limits'))}</b> ${esc(f.camera2dLimits)}</p>` : ''}
        ${f.unvalidated.length ? `<p class="small muted">${esc(t('find_unvalidated'))} ${esc(f.unvalidated.join(' ; '))}</p>` : ''}
        ${refsHtml(f.references)}</article>`;
    })
    .join('');
  return fold(
    titleKey === 'sec_findings' ? 'findings' : 'prosth',
    t(titleKey),
    `<p class="small muted">${esc(t('find_intro'))}</p>${cards || `<p class="card flat">${esc(t('find_none'))}</p>`}${insufficient ? `<p class="small muted">${esc(t('find_insufficient', { n: insufficient }))}</p>` : ''}`,
    list.length ? String(list.length) : '',
  );
}

// ---------------------------------------------------------------------------------------------------- Estimations
export function estimatesSection(e: { featured: readonly EstimateView[]; others: readonly EstimateView[] }): string {
  if (!e.featured.length && !e.others.length) return '';
  const rows = (l: readonly EstimateView[]): string =>
    l
      .map(
        (x) =>
          `<tr><th scope="row">${esc(metricLabel(x.id))}${x.side ? ` <small class="muted">(${esc(sideLabel(x.side))})</small>` : ''} ${estimateTag()}</th><td class="num"><b>${esc(x.valueText)}</b> ${esc(x.unit)}</td><td class="small muted">${esc(t('conf_short'))} ${x.confidencePct} % · ${esc(viewLabel(x.view))}</td></tr>`,
      )
      .join('');
  const table = (l: readonly EstimateView[]): string =>
    `<div class="gc-scroll"><table class="gc-table"><tbody>${rows(l)}</tbody></table></div>`;
  return fold(
    'est',
    t('sec_estimates'),
    `<p class="small muted">${esc(t('est_intro'))}</p>
    ${e.featured.length ? `<div class="gc-limit"><h3>${esc(t('est_featured'))}</h3>${table(e.featured)}</div>` : `<p class="small">${esc(t('est_noneLimiting'))}</p>`}
    ${e.others.length ? `<details><summary>${esc(t('est_others', { n: e.others.length }))}</summary>${table(e.others)}</details>` : ''}`,
  );
}

// ---------------------------------------------------------------------------------------------------- Comparaison
/**
 * Tableau des changements : par défaut seuls les changements significatifs sont visibles ; le bouton « Afficher toutes
 * les mesures » (`data-a="delta-all"`) révèle les autres lignes (`.gc-delta[data-all="1"]`). Quatre colonnes (mesure
 * + verdict, A, B, Δ ± marge) : tient sans défilement horizontal à 390 px.
 */
export function deltaSection(rows: readonly DeltaRow[]): string {
  const body = rows
    .map((r) => {
      const verdict = r.significant
        ? r.towardNorm === true
          ? `<span class="chip pos">${esc(t('cmp_towardNorm'))}</span>`
          : r.towardNorm === false
            ? `<span class="chip neg">${esc(t('cmp_awayNorm'))}</span>`
            : `<span class="chip">${esc(t('cmp_significant'))}</span>`
        : `<span class="chip">${esc(t('cmp_notSignificant'))}</span>`;
      return `<tr class="${r.significant ? 'sig' : 'nsig'}"><th scope="row">${esc(metricLabel(r.id))}${r.side ? ` <small class="muted">(${esc(sideLabel(r.side))})</small>` : ''} <small class="muted">${esc(r.unit)}</small>${r.estimate ? ` ${estimateTag()}` : ''}<div>${verdict}</div></th>
        <td class="num">${esc(r.a)}</td><td class="num">${esc(r.b)}</td><td class="num" title="${esc(r.marginSource)}"><b>${esc(r.delta)}</b><div class="small muted">${esc(r.margin)}</div></td></tr>`;
    })
    .join('');
  const nSig = rows.filter((r) => r.significant).length;
  const hidden = rows.length - nSig;
  return sec(
    'delta',
    t('sec_deltas'),
    `<p class="small muted">${esc(t('cmp_intro'))}</p>
    ${nSig === 0 ? `<p class="card flat" role="status">${esc(t('cmp_noSignificant'))}</p>` : ''}
    <div class="gc-scroll"><table class="gc-table gc-delta" data-all="0"><caption class="sr-only">${esc(t('sec_deltas'))}</caption>
    <thead><tr><th scope="col">${esc(t('col_param'))}</th><th scope="col">A</th><th scope="col">B</th><th scope="col">${esc(t('cmp_delta'))} <small>± ${esc(t('cmp_margin'))}</small></th></tr></thead><tbody>${body}</tbody></table></div>
    ${hidden > 0 ? `<button type="button" class="btn ghost gc-showall" data-a="delta-all" aria-pressed="false" data-show="${esc(t('cmp_showAll', { n: hidden }))}" data-hide="${esc(t('cmp_showSignificant'))}">${esc(t('cmp_showAll', { n: hidden }))}</button>` : ''}`,
  );
}

export function changesSection(
  title: string,
  rows: readonly StatusChange[],
  name: (c: StatusChange) => string,
  statusText: (s: string) => string,
): string {
  const body = rows.length
    ? `<ul class="gc-changes">${rows
        .map(
          (c) =>
            `<li class="${c.direction}"><b>${esc(name(c))}</b>${c.side ? ` <small class="muted">(${esc(sideLabel(c.side))})</small>` : ''} : ${esc(statusText(c.a))} → ${esc(statusText(c.b))} <span class="chip ${c.direction === 'better' ? 'pos' : c.direction === 'worse' ? 'neg' : ''}">${esc(t(`cmp_${c.direction}`))}</span></li>`,
        )
        .join('')}</ul>`
    : `<p class="muted">${esc(t('cmp_noChange'))}</p>`;
  return sec(title === 'sec_detChanges' ? 'dch' : 'fch', t(title), body);
}
