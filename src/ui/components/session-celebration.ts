// Bilan motivant de fin de séance : résume les exercices faits, la régularité et l'évolution hebdomadaire.
import { formatDecimal } from '../../domains/outcomes/follow-up.ts';
import { getLang } from '../../core/i18n/engine.ts';
import type { LangCode } from '../../core/types/common.ts';
import { esc } from './html.ts';
import { icon } from './icons.ts';

export interface WeeklyStatRow {
  readonly week?: number | undefined;
  readonly sessions?: number | undefined;
  readonly planned?: number | undefined;
  readonly pain?: number | null | undefined;
  readonly quality?: number | null | undefined;
}

export interface SessionCelebrationInput {
  readonly exercisesDone: number;
  readonly streak: number;
  readonly weeklyStats: readonly WeeklyStatRow[];
}

export type CelebrationTrend = 'first-week' | 'both-up' | 'pain-down' | 'quality-up' | 'steady' | 'take-care';

export interface SessionCelebrationModel {
  readonly title: string;
  readonly message: string;
  readonly trend: CelebrationTrend;
  readonly exercisesDone: number;
  readonly streak: number;
  readonly sessionsThisWeek: number;
  readonly plannedPerWeek: number | null;
  readonly painDelta: number | null;
  readonly qualityDelta: number | null;
  readonly highlights: readonly string[];
}

interface CelebrationCopy {
  readonly regionLabel: string;
  readonly title: string;
  readonly msgFirstWeek: string;
  readonly msgBothUp: string;
  readonly msgPainDown: string;
  readonly msgQualityUp: string;
  readonly msgSteady: string;
  readonly msgTakeCare: string;
  readonly exercises: (n: number) => string;
  readonly streak: (n: number) => string;
  readonly weekSessions: (done: number, planned: number | null) => string;
  readonly painDownChip: (delta: string) => string;
  readonly painStableChip: string;
  readonly qualityUpChip: (pct: number) => string;
}

const COPY: Readonly<Record<LangCode, CelebrationCopy>> = {
  fr: {
    regionLabel: 'Bilan de fin de séance',
    title: 'Bravo, séance du jour terminée !',
    msgFirstWeek: 'Super départ ! Chaque séance complète installe une belle routine pour ton corps.',
    msgBothUp:
      'Belle progression par rapport à la semaine dernière : moins de gêne en moyenne et des mouvements plus fluides.',
    msgPainDown: 'La gêne moyenne est en baisse par rapport à la semaine dernière. Ta régularité porte ses fruits !',
    msgQualityUp:
      'La qualité de tes mouvements progresse par rapport à la semaine dernière. Continue sur cette lancée !',
    msgSteady:
      'Ton rythme reste régulier par rapport à la semaine dernière. C’est la constance qui fait la différence.',
    msgTakeCare:
      'Tu as bouclé ta séance, bravo ! La gêne était un peu plus présente cette semaine : écoute ton corps et allège si besoin.',
    exercises: (n) => (n > 1 ? `${n} exercices faits` : `${n} exercice fait`),
    streak: (n) => (n > 1 ? `Série de ${n} jours` : `Série de ${n} jour`),
    weekSessions: (done, planned) =>
      planned && planned > 0 ? `${done}/${planned} séances cette semaine` : `${done} séances cette semaine`,
    painDownChip: (delta) => `Gêne −${delta} vs sem. préc.`,
    painStableChip: 'Gêne stable vs sem. préc.',
    qualityUpChip: (pct) => `Qualité +${pct}% vs sem. préc.`,
  },
  en: {
    regionLabel: 'End of session summary',
    title: 'Well done, today’s session is complete!',
    msgFirstWeek: 'Great start! Every completed session builds a strong, steady routine.',
    msgBothUp: 'Nice progress compared to last week: lower average discomfort and smoother movement quality.',
    msgPainDown: 'Your average discomfort is lower than last week. Your consistency is paying off!',
    msgQualityUp: 'Your movement quality improved compared to last week. Keep up the great work!',
    msgSteady: 'Your pace is steady compared to last week. Consistency is what makes the difference.',
    msgTakeCare:
      'You finished today’s session, nice job! Discomfort was a bit higher this week—listen to your body and pace yourself.',
    exercises: (n) => (n === 1 ? '1 exercise done' : `${n} exercises done`),
    streak: (n) => (n === 1 ? '1-day streak' : `${n}-day streak`),
    weekSessions: (done, planned) =>
      planned && planned > 0 ? `${done}/${planned} sessions this week` : `${done} sessions this week`,
    painDownChip: (delta) => `Discomfort −${delta} vs last wk`,
    painStableChip: 'Discomfort steady vs last wk',
    qualityUpChip: (pct) => `Quality +${pct}% vs last wk`,
  },
  es: {
    regionLabel: 'Resumen de fin de sesión',
    title: '¡Bien hecho, sesión de hoy completada!',
    msgFirstWeek: '¡Gran comienzo! Cada sesión completada construye una rutina sólida.',
    msgBothUp: 'Buen avance respecto a la semana pasada: menos molestia media y movimientos más fluidos.',
    msgPainDown: 'Tu molestia media es menor que la semana pasada. ¡Tu constancia da resultados!',
    msgQualityUp: 'La calidad de tus movimientos mejoró respecto a la semana pasada. ¡Sigue así!',
    msgSteady: 'Tu ritmo se mantiene constante respecto a la semana pasada. La regularidad marca la diferencia.',
    msgTakeCare:
      '¡Completaste tu sesión, muy bien! Esta semana hubo algo más de molestia: escucha a tu cuerpo y ajusta si hace falta.',
    exercises: (n) => (n === 1 ? '1 ejercicio hecho' : `${n} ejercicios hechos`),
    streak: (n) => (n === 1 ? 'Racha de 1 día' : `Racha de ${n} días`),
    weekSessions: (done, planned) =>
      planned && planned > 0 ? `${done}/${planned} sesiones esta semana` : `${done} sesiones esta semana`,
    painDownChip: (delta) => `Molestia −${delta} vs sem. ant.`,
    painStableChip: 'Molestia estable vs sem. ant.',
    qualityUpChip: (pct) => `Calidad +${pct}% vs sem. ant.`,
  },
  pt: {
    regionLabel: 'Resumo do fim da sessão',
    title: 'Parabéns, sessão de hoje concluída!',
    msgFirstWeek: 'Ótimo começo! Cada sessão concluída fortalece sua rotina.',
    msgBothUp: 'Ótimo avanço em relação à semana passada: menos desconforto médio e movimentos mais suaves.',
    msgPainDown: 'Seu desconforto médio caiu em relação à semana passada. Sua constância está valendo a pena!',
    msgQualityUp: 'A qualidade dos seus movimentos melhorou em relação à semana passada. Continue assim!',
    msgSteady: 'Seu ritmo segue firme em relação à semana passada. A regularidade faz toda a diferença.',
    msgTakeCare:
      'Você concluiu sua sessão, parabéns! O desconforto ficou um pouco maior esta semana: ouça seu corpo e adapte se precisar.',
    exercises: (n) => (n === 1 ? '1 exercício feito' : `${n} exercícios feitos`),
    streak: (n) => (n === 1 ? 'Sequência de 1 dia' : `Sequência de ${n} dias`),
    weekSessions: (done, planned) =>
      planned && planned > 0 ? `${done}/${planned} sessões esta semana` : `${done} sessões esta semana`,
    painDownChip: (delta) => `Desconforto −${delta} vs sem. ant.`,
    painStableChip: 'Desconforto estável vs sem. ant.',
    qualityUpChip: (pct) => `Qualidade +${pct}% vs sem. ant.`,
  },
  ar: {
    regionLabel: 'ملخص نهاية الجلسة',
    title: 'أحسنت، اكتملت جلسة اليوم!',
    msgFirstWeek: 'بداية رائعة! كل جلسة مكتملة تبني روتينًا منتظمًا ومفيدًا لجسمك.',
    msgBothUp: 'تقدم جميل مقارنة بالأسبوع الماضي: انزعاج أقل في المتوسط وحركات أكثر سلاسة.',
    msgPainDown: 'متوسط الانزعاج أقل مقارنة بالأسبوع الماضي. انتظامك يؤتي ثماره!',
    msgQualityUp: 'تحسنت جودة حركاتك مقارنة بالأسبوع الماضي. واصل هذا التقدم!',
    msgSteady: 'وتيرتك مستقرة مقارنة بالأسبوع الماضي. الاستمرارية هي ما يصنع الفارق.',
    msgTakeCare: 'أنهيت جلستك اليوم، أحسنت! كان الانزعاج أعلى قليلًا هذا الأسبوع: استمع لجسمك وخفّف الوتيرة عند الحاجة.',
    exercises: (n) => `${n} تمارين منجزة`,
    streak: (n) => `سلسلة ${n} أيام`,
    weekSessions: (done, planned) =>
      planned && planned > 0 ? `${done}/${planned} جلسات هذا الأسبوع` : `${done} جلسات هذا الأسبوع`,
    painDownChip: (delta) => `الانزعاج −${delta} مقارنة بالأسبوع السابق`,
    painStableChip: 'الانزعاج مستقر مقارنة بالأسبوع السابق',
    qualityUpChip: (pct) => `الجودة +${pct}% مقارنة بالأسبوع السابق`,
  },
  zh: {
    regionLabel: '今日训练完成总结',
    title: '太棒了，今天的训练已完成！',
    msgFirstWeek: '很棒的开始！每一次完成训练都在为身体建立稳定的好习惯。',
    msgBothUp: '相比上周进步明显：平均不适感更低，动作也更流畅。',
    msgPainDown: '相比上周，平均不适感有所下降，你的坚持正在见效！',
    msgQualityUp: '相比上周，你的动作质量有所提升，继续保持！',
    msgSteady: '相比上周，你的训练节奏保持得很稳定，贵在坚持。',
    msgTakeCare: '你完成了今天的训练，做得很好！本周不适感略高，请倾听身体感受，需要时放慢节奏。',
    exercises: (n) => `已完成 ${n} 个动作`,
    streak: (n) => `连续 ${n} 天`,
    weekSessions: (done, planned) =>
      planned && planned > 0 ? `本周 ${done}/${planned} 次训练` : `本周 ${done} 次训练`,
    painDownChip: (delta) => `不适感较上周 −${delta}`,
    painStableChip: '不适感与上周持平',
    qualityUpChip: (pct) => `动作质量较上周 +${pct}%`,
  },
};

const isNum = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * Calcule le modèle du bilan motivant de fin de séance (fonction pure testable sous Node).
 */
export function computeSessionCelebration(
  input: SessionCelebrationInput,
  lang: LangCode = getLang(),
): SessionCelebrationModel {
  const c = COPY[lang] ?? COPY.fr;
  const exercisesDone = Math.max(0, Math.round(input.exercisesDone));
  const streak = Math.max(0, Math.round(input.streak));
  const stats = input.weeklyStats;
  const cur = stats.length >= 1 ? stats[stats.length - 1] : undefined;
  const prev = stats.length >= 2 ? stats[stats.length - 2] : undefined;

  const sessionsThisWeek = Math.max(0, Math.round(cur?.sessions ?? 0));
  const plannedPerWeek = isNum(cur?.planned) && cur.planned > 0 ? Math.round(cur.planned) : null;

  const hasPrevActivity = prev !== undefined && ((prev.sessions ?? 0) > 0 || isNum(prev.pain) || isNum(prev.quality));

  const painDelta = hasPrevActivity && isNum(cur?.pain) && isNum(prev?.pain) ? round1(cur.pain - prev.pain) : null;
  const qualityDelta =
    hasPrevActivity && isNum(cur?.quality) && isNum(prev?.quality)
      ? Math.round((cur.quality - prev.quality) * 100)
      : null;

  const painImproved = painDelta !== null && painDelta <= -0.5;
  const qualityImproved = qualityDelta !== null && qualityDelta >= 5;
  const painIncreased = painDelta !== null && painDelta >= 1;

  let trend: CelebrationTrend;
  if (!hasPrevActivity) {
    trend = 'first-week';
  } else if (painImproved && qualityImproved) {
    trend = 'both-up';
  } else if (painImproved) {
    trend = 'pain-down';
  } else if (qualityImproved) {
    trend = 'quality-up';
  } else if (painIncreased) {
    trend = 'take-care';
  } else {
    trend = 'steady';
  }

  const messageByTrend: Readonly<Record<CelebrationTrend, string>> = {
    'first-week': c.msgFirstWeek,
    'both-up': c.msgBothUp,
    'pain-down': c.msgPainDown,
    'quality-up': c.msgQualityUp,
    steady: c.msgSteady,
    'take-care': c.msgTakeCare,
  };

  const highlights: string[] = [c.exercises(exercisesDone)];
  if (streak > 0) highlights.push(c.streak(streak));
  if (sessionsThisWeek > 0) highlights.push(c.weekSessions(sessionsThisWeek, plannedPerWeek));
  if (painImproved && painDelta !== null) {
    highlights.push(c.painDownChip(formatDecimal(Math.abs(painDelta), lang, 1, 1)));
  } else if (hasPrevActivity && painDelta !== null && Math.abs(painDelta) < 0.5) {
    highlights.push(c.painStableChip);
  }
  if (qualityImproved && qualityDelta !== null) {
    highlights.push(c.qualityUpChip(qualityDelta));
  }

  return {
    title: c.title,
    message: messageByTrend[trend],
    trend,
    exercisesDone,
    streak,
    sessionsThisWeek,
    plannedPerWeek,
    painDelta,
    qualityDelta,
    highlights,
  };
}

/** Carte de célébration HTML (racine marquée `data-v2-new` pour la parité v1.15). */
export function sessionCelebrationHtml(input: SessionCelebrationInput, lang: LangCode = getLang()): string {
  const c = COPY[lang] ?? COPY.fr;
  const model = computeSessionCelebration(input, lang);
  const chips = model.highlights
    .map((label, idx) => {
      const cls = idx === 0 ? 'chip pos' : idx === 1 && model.streak > 0 ? 'chip streak' : 'chip';
      const ic = idx === 0 ? icon('check', 14) : idx === 1 && model.streak > 0 ? icon('flame', 14) : icon('trend', 14);
      return `<span class="${cls}">${ic} ${esc(label)}</span>`;
    })
    .join('');

  return `<div class="card" data-v2-new data-session-celebration role="status" aria-live="polite" aria-label="${esc(c.regionLabel)}" style="margin-top:10px">
    <div class="row" style="align-items:flex-start;gap:10px">
      <span class="icon" aria-hidden="true">${icon('medal', 22)}</span>
      <div class="grow">
        <b>${esc(model.title)}</b>
        <p class="small muted" style="margin:4px 0 10px">${esc(model.message)}</p>
        <div class="row wrap" style="gap:6px">${chips}</div>
      </div>
    </div>
  </div>`;
}
