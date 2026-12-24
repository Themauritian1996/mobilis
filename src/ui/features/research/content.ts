/**
 * Traduction À L'AFFICHAGE des textes des gabarits d'étude (noms, descriptions, mesures, échéances, conditions).
 * Les études et suivis enregistrés gardent le texte français et leurs identifiants : la clé est le texte français.
 * Ligne : [fr, en, es, pt, ar, zh]. Un texte saisi par l'utilisateur est rendu tel quel.
 */
import { getLang, tr } from '../../../../www/js/i18n.js';

export type Row = readonly [fr: string, en: string, es: string, pt: string, ar: string, zh: string];
const LANGS = ['fr', 'en', 'es', 'pt', 'ar', 'zh'] as const;

export const CONTENT: readonly Row[] = [
  // Gabarits
  [
    'Infiltration de toxine botulique',
    'Botulinum toxin injection',
    'Infiltración de toxina botulínica',
    'Injeção de toxina botulínica',
    'حقن ذيفان البوتولينوم',
    '肉毒毒素注射',
  ],
  [
    'Marche (cheville au contact initial et en oscillation moyenne, genou en oscillation), amplitude de la cheville, à T0, +2, +6 et +12 semaines.',
    'Gait (ankle at initial contact and mid swing, knee in swing), ankle ROM, at T0, +2, +6 and +12 weeks.',
    'Marcha (tobillo en el contacto inicial y en oscilación media, rodilla en oscilación), amplitud del tobillo, en T0, +2, +6 y +12 semanas.',
    'Marcha (tornozelo no contato inicial e no balanço médio, joelho no balanço), amplitude do tornozelo, em T0, +2, +6 e +12 semanas.',
    'المشي (الكاحل عند التلامس الأولي ومنتصف التأرجح، الركبة في التأرجح) ومدى حركة الكاحل، في T0 و+2 و+6 و+12 أسبوعًا.',
    '步态（触地及摆动中期踝、摆动期膝）和踝关节活动度，于T0、+2、+6、+12周测量。',
  ],
  [
    'Ajustement de prothèse (avant/après)',
    'Prosthetic adjustment (before/after)',
    'Ajuste de prótesis (antes/después)',
    'Ajuste de prótese (antes/depois)',
    'ضبط الطرف الاصطناعي (قبل/بعد)',
    '假肢调整（前/后）',
  ],
  [
    'Vitesse, symétrie des pas, temps d’appui et courbe du genou avant et après l’ajustement.',
    'Speed, step symmetry, stance time and knee curve before and after the adjustment.',
    'Velocidad, simetría de los pasos, tiempo de apoyo y curva de la rodilla antes y después del ajuste.',
    'Velocidade, simetria dos passos, tempo de apoio e curva do joelho antes e depois do ajuste.',
    'السرعة وتناظر الخطوات وزمن الارتكاز ومنحنى الركبة قبل الضبط وبعده.',
    '调整前后的步速、步对称性、支撑时间和膝关节曲线。',
  ],
  [
    'Infiltration pour douleur MSK',
    'MSK pain injection',
    'Infiltración por dolor musculoesquelético',
    'Infiltração para dor musculoesquelética',
    'حقن لعلاج ألم عضلي هيكلي',
    '肌骨疼痛注射',
  ],
  [
    'Douleur, questionnaire de douleur (ENS) et amplitude à T0, +2 et +6 semaines.',
    'Pain, pain questionnaire (NPRS) and ROM at T0, +2 and +6 weeks.',
    'Dolor, cuestionario de dolor (END) y amplitud en T0, +2 y +6 semanas.',
    'Dor, questionário de dor (END) e amplitude em T0, +2 e +6 semanas.',
    'الألم واستبيان الألم (NPRS) ومدى الحركة في T0 و+2 و+6 أسابيع.',
    '疼痛、疼痛问卷（NPRS）和活动度，于T0、+2、+6周测量。',
  ],
  [
    'Suivi post-AVC',
    'Post-stroke follow-up',
    'Seguimiento tras un ictus',
    'Acompanhamento pós-AVC',
    'متابعة ما بعد السكتة الدماغية',
    '脑卒中后随访',
  ],
  [
    'Vitesse, cheville en oscillation, genou et hanche, à T0, +1, +3 et +6 mois.',
    'Speed, ankle in swing, knee and hip, at T0, +1, +3 and +6 months.',
    'Velocidad, tobillo en oscilación, rodilla y cadera, en T0, +1, +3 y +6 meses.',
    'Velocidade, tornozelo no balanço, joelho e quadril, em T0, +1, +3 e +6 meses.',
    'السرعة والكاحل في التأرجح والركبة والورك، في T0 و+1 و+3 و+6 أشهر.',
    '步速、摆动期踝、膝和髋，于T0、+1、+3、+6个月测量。',
  ],
  ['Après chirurgie', 'After surgery', 'Después de cirugía', 'Após cirurgia', 'بعد الجراحة', '术后'],
  [
    'Douleur, questionnaire et amplitude du genou à T0, +2, +6, +12 semaines et +6 mois.',
    'Pain, questionnaire and knee ROM at T0, +2, +6, +12 weeks and +6 months.',
    'Dolor, cuestionario y amplitud de la rodilla en T0, +2, +6, +12 semanas y +6 meses.',
    'Dor, questionário e amplitude do joelho em T0, +2, +6, +12 semanas e +6 meses.',
    'الألم والاستبيان ومدى حركة الركبة في T0 و+2 و+6 و+12 أسبوعًا و+6 أشهر.',
    '疼痛、问卷和膝关节活动度，于T0、+2、+6、+12周及+6个月测量。',
  ],

  // Mesures
  [
    'Douleur (EVA/ENS 0–10)',
    'Pain (VAS/NPRS 0–10)',
    'Dolor (EVA/END 0–10)',
    'Dor (EVA/END 0–10)',
    'الألم (VAS/NPRS من 0 إلى 10)',
    '疼痛（VAS/NPRS 0–10）',
  ],
  ['Vitesse de marche', 'Gait speed', 'Velocidad de la marcha', 'Velocidade da marcha', 'سرعة المشي', '步速'],
  [
    'Cheville au contact initial (G)',
    'Ankle at initial contact (L)',
    'Tobillo en el contacto inicial (I)',
    'Tornozelo no contato inicial (E)',
    'الكاحل عند التلامس الأولي (أيسر)',
    '触地时踝关节（左）',
  ],
  [
    'Cheville en oscillation moyenne (G)',
    'Ankle in mid swing (L)',
    'Tobillo en oscilación media (I)',
    'Tornozelo no balanço médio (E)',
    'الكاحل في منتصف التأرجح (أيسر)',
    '摆动中期踝关节（左）',
  ],
  [
    'Flexion max. du genou en oscillation (G)',
    'Peak knee flexion in swing (L)',
    'Flexión máx. de rodilla en oscilación (I)',
    'Flexão máx. do joelho no balanço (E)',
    'أقصى ثني للركبة في التأرجح (أيسر)',
    '摆动期膝最大屈曲（左）',
  ],
  [
    'Courbe de la cheville (G)',
    'Ankle curve (L)',
    'Curva del tobillo (I)',
    'Curva do tornozelo (E)',
    'منحنى الكاحل (أيسر)',
    '踝关节曲线（左）',
  ],
  [
    'Dorsiflexion de la cheville (G)',
    'Ankle dorsiflexion (L)',
    'Dorsiflexión del tobillo (I)',
    'Dorsiflexão do tornozelo (E)',
    'الثني الظهري للكاحل (أيسر)',
    '踝背屈（左）',
  ],
  [
    'Symétrie de longueur de pas',
    'Step length symmetry',
    'Simetría de la longitud del paso',
    'Simetria do comprimento do passo',
    'تناظر طول الخطوة',
    '步长对称性',
  ],
  [
    'Symétrie du temps d’appui',
    'Stance time symmetry',
    'Simetría del tiempo de apoyo',
    'Simetria do tempo de apoio',
    'تناظر زمن الارتكاز',
    '支撑时间对称性',
  ],
  [
    'Inclinaison latérale du tronc (estimation)',
    'Lateral trunk lean (estimate)',
    'Inclinación lateral del tronco (estimación)',
    'Inclinação lateral do tronco (estimativa)',
    'ميل الجذع الجانبي (تقدير)',
    '躯干侧倾（估计值）',
  ],
  [
    'Courbe du genou (G)',
    'Knee curve (L)',
    'Curva de la rodilla (I)',
    'Curva do joelho (E)',
    'منحنى الركبة (أيسر)',
    '膝关节曲线（左）',
  ],
  [
    'Questionnaire de douleur (ENS)',
    'Pain questionnaire (NPRS)',
    'Cuestionario de dolor (END)',
    'Questionário de dor (END)',
    'استبيان الألم (NPRS)',
    '疼痛问卷（NPRS）',
  ],
  [
    'Abduction de l’épaule (D)',
    'Shoulder abduction (R)',
    'Abducción del hombro (D)',
    'Abdução do ombro (D)',
    'تبعيد الكتف (أيمن)',
    '肩外展（右）',
  ],
  [
    'Extension max. de hanche en appui terminal (G)',
    'Peak hip extension in terminal stance (L)',
    'Extensión máx. de cadera en apoyo terminal (I)',
    'Extensão máx. do quadril no apoio terminal (E)',
    'أقصى بسط للورك في الارتكاز الانتهائي (أيسر)',
    '站立末期髋最大伸展（左）',
  ],
  [
    'Flexion du genou (D)',
    'Knee flexion (R)',
    'Flexión de rodilla (D)',
    'Flexão do joelho (D)',
    'ثني الركبة (أيمن)',
    '膝屈曲（右）',
  ],

  // Échéances et conditions
  ['Avant', 'Before', 'Antes', 'Antes', 'قبل', '之前'],
  ['Après', 'After', 'Después', 'Depois', 'بعد', '之后'],
  ['Sans orthèse', 'Without orthosis', 'Sin ortesis', 'Sem órtese', 'بدون جبيرة', '不使用矫形器'],
  [
    'Avec orthèse (AFO)',
    'With orthosis (AFO)',
    'Con ortesis (AFO)',
    'Com órtese (AFO)',
    'مع الجبيرة (AFO)',
    '使用矫形器（AFO）',
  ],
  ['Réglage initial', 'Initial setting', 'Ajuste inicial', 'Ajuste inicial', 'الضبط الأولي', '初始设置'],
  ['Après ajustement', 'After adjustment', 'Después del ajuste', 'Depois do ajuste', 'بعد الضبط', '调整后'],
  [
    'Sans aide technique',
    'Without walking aid',
    'Sin ayuda técnica',
    'Sem auxiliar de marcha',
    'بدون وسيلة مساعدة',
    '不使用辅具',
  ],
  [
    'Avec aide technique',
    'With walking aid',
    'Con ayuda técnica',
    'Com auxiliar de marcha',
    'مع وسيلة مساعدة',
    '使用辅具',
  ],

  // Unités
  ['pas/min', 'steps/min', 'pasos/min', 'passos/min', 'خطوة/دقيقة', '步/分'],
];

const WEEKS: Row = ['T+{0} sem', 'T+{0} wk', 'T+{0} sem.', 'T+{0} sem.', 'T+{0} أسبوع', 'T+{0}周'];
const MONTHS: Row = ['T+{0} mois', 'T+{0} mo', 'T+{0} meses', 'T+{0} meses', 'T+{0} شهر', 'T+{0}个月'];

const BY_FR = new Map(CONTENT.map((r) => [r[0], r]));
const langIndex = (): number => {
  const i = (LANGS as readonly string[]).indexOf(getLang());
  return i < 0 ? 1 : i;
};

/** Texte français d'un gabarit → langue courante (texte inconnu : inchangé). */
export function tx(s: string): string {
  if (getLang() === 'fr') return s;
  const row = BY_FR.get(s);
  if (row) return row[langIndex()]!;
  const m = /^T\+([\d.]+) (sem|mois)$/.exec(s);
  return m ? (m[2] === 'sem' ? WEEKS : MONTHS)[langIndex()]!.replace('{0}', m[1]!) : s;
}

/** Texte bilingue du domaine → langue courante (gabarits ici, amplitudes et questionnaires par le paquet de langue). */
export function bi(x: object | string | undefined | null): string {
  if (!x) return '';
  if (typeof x === 'string') return tx(x);
  const o = x as Readonly<Record<string, string>>;
  const lang = getLang();
  if (lang === 'fr') return o['fr']!;
  return o[lang] ?? BY_FR.get(o['fr']!)?.[langIndex()] ?? tr(x as { fr: string; en: string });
}
