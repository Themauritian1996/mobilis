/**
 * Traduction À L'AFFICHAGE des textes cliniques produits en français par le domaine (noms des défauts, table de
 * correspondance, objectifs, aides techniques). Les données enregistrées restent en français et gardent leurs
 * identifiants : la clé de recherche est le texte français lui-même. Ligne : [fr, en, es, pt, ar, zh].
 * Un texte inconnu (saisi par le clinicien) est rendu tel quel.
 */
import { getLang } from '../../../../www/js/i18n.js';
import { CONTENT_DEVICES } from './content-devices.ts';
import { CONTENT_PLAN } from './content-plan.ts';

export type Row = readonly [fr: string, en: string, es: string, pt: string, ar: string, zh: string];
const LANGS = ['fr', 'en', 'es', 'pt', 'ar', 'zh'] as const;
export const CONTENT: readonly Row[] = [...CONTENT_DEVICES, ...CONTENT_PLAN];

const norm = (s: string): string => s.replace(/’/g, "'");
const BY_FR = new Map(CONTENT.map((r) => [norm(r[0]), r]));

const langIndex = (): number => {
  const i = (LANGS as readonly string[]).indexOf(getLang());
  return i < 0 ? 1 : i;
};
const pick = (r: Row): string => r[langIndex()]!;
/** Ligne locale (gabarits de phrases composées) : {0}, {1}… sont remplacés. */
const f = (r: Row, ...v: readonly string[]): string =>
  pick(r).replace(/\{(\d)\}/g, (_, i: string) => v[Number(i)] ?? '');

const LEFT: Row = ['côté gauche', 'left side', 'lado izquierdo', 'lado esquerdo', 'الجانب الأيسر', '左侧'];
const RIGHT: Row = ['côté droit', 'right side', 'lado derecho', 'lado direito', 'الجانب الأيمن', '右侧'];
const side = (s: string): string => pick(s === 'gauche' ? LEFT : RIGHT);

const GAP: Row = [
  '(aucun exercice équivalent dans la bibliothèque)',
  '(no equivalent exercise in the library)',
  '(no hay un ejercicio equivalente en la biblioteca)',
  '(não há exercício equivalente na biblioteca)',
  '(لا يوجد تمرين مكافئ في المكتبة)',
  '（练习库中没有对应练习）',
];
const DET: Row = [
  'Déterminant altéré : {0} — {1}',
  'Altered gait determinant: {0} — {1}',
  'Determinante de la marcha alterado: {0} — {1}',
  'Determinante da marcha alterado: {0} — {1}',
  'محدِّد مشي مختل: {0} — {1}',
  '步态决定因素异常：{0} — {1}',
];
const CONTRA: Row = [
  '{0} — {1} (controlatéral)',
  '{0} — {1} (contralateral)',
  '{0} — {1} (contralateral)',
  '{0} — {1} (contralateral)',
  '{0} — {1} (الجهة المقابلة)',
  '{0} — {1}（对侧）',
];
const BOTH_SIDES: Row = [
  '{0} — des deux côtés',
  '{0} — both sides',
  '{0} — en ambos lados',
  '{0} — em ambos os lados',
  '{0} — على الجانبين',
  '{0} — 双侧',
];
const PER_BALANCE: Row = [
  '{0} — selon l’équilibre',
  '{0} — depending on balance',
  '{0} — según el equilibrio',
  '{0} — conforme o equilíbrio',
  '{0} — حسب التوازن',
  '{0} — 视平衡情况而定',
];
const DISCUSS: Row = [
  '{0} (à discuter avec le prothésiste)',
  '{0} (to discuss with the prosthetist)',
  '{0} (a comentar con el técnico ortoprotésico)',
  '{0} (a discutir com o protesista)',
  '{0} (تُناقَش مع أخصائي الأطراف الاصطناعية)',
  '{0}（与假肢师讨论）',
];
const KINDS: Row = [
  'Aides possibles : {0} — régler avec le calculateur (#/aides/…)',
  'Possible devices: {0} — adjust with the calculator (#/aides/…)',
  'Ayudas posibles: {0} — ajustar con la calculadora (#/aides/…)',
  'Auxiliares possíveis: {0} — ajustar com a calculadora (#/aides/…)',
  'وسائل مساعدة ممكنة: {0} — اضبطها بالحاسبة (#/aides/…)',
  '可选辅具：{0} — 用计算器调节（#/aides/…）',
];
const KIND_NAMES: Readonly<Record<string, string>> = {
  cane: 'Canne simple',
  axillary_crutches: 'Béquilles axillaires',
  forearm_crutches: 'Béquilles d’avant-bras (canadiennes)',
  walker: 'Déambulateur',
  rollator: 'Rollator (4 roues)',
};
const MEASURED: Row = [
  '{0} Coude mesuré à {1}° (cible {2}°). {3} Mesure enregistrée : {4}.',
  '{0} Elbow measured at {1}° (target {2}°). {3} Saved measurement: {4}.',
  '{0} Codo medido a {1}° (objetivo {2}°). {3} Medición guardada: {4}.',
  '{0} Cotovelo medido a {1}° (alvo {2}°). {3} Medição salva: {4}.',
  '{0} زاوية المرفق المقاسة {1}° (الهدف {2}°). {3} القياس المحفوظ: {4}.',
  '{0}肘部测得{1}°（目标{2}°）。{3}已保存的测量：{4}。',
];
const IN_TARGET: Row = [
  'Angle du coude dans la cible ({0}°) : aucun réglage.',
  'Elbow angle on target ({0}°): no adjustment.',
  'Ángulo del codo dentro del objetivo ({0}°): sin ajuste.',
  'Ângulo do cotovelo no alvo ({0}°): sem ajuste.',
  'زاوية المرفق ضمن الهدف ({0}°): لا حاجة إلى ضبط.',
  '肘部角度在目标范围内（{0}°）：无需调节。',
];
const NEAR: Row = [
  'Angle proche de la cible ({0}°) et dans la marge d’erreur de la caméra (± {1}°) : refaire la mesure avant de régler.',
  'Angle close to target ({0}°) and within the camera error margin (± {1}°): measure again before adjusting.',
  'Ángulo cercano al objetivo ({0}°) y dentro del margen de error de la cámara (± {1}°): vuelva a medir antes de ajustar.',
  'Ângulo próximo do alvo ({0}°) e dentro da margem de erro da câmera (± {1}°): meça novamente antes de ajustar.',
  'الزاوية قريبة من الهدف ({0}°) وضمن هامش خطأ الكاميرا (± {1}°): أعد القياس قبل الضبط.',
  '角度接近目标（{0}°）且在摄像头误差范围内（± {1}°）：调节前请重新测量。',
];
const FLEXED: Row = [
  'Coude trop fléchi : poignée trop haute',
  'Elbow too flexed: handle too high',
  'Codo demasiado flexionado: empuñadura demasiado alta',
  'Cotovelo muito flexionado: empunhadura muito alta',
  'المرفق مثني أكثر من اللازم: المقبض مرتفع جدًا',
  '肘部屈曲过大：手柄过高',
];
const EXTENDED: Row = [
  'Coude trop tendu : poignée trop basse',
  'Elbow too straight: handle too low',
  'Codo demasiado extendido: empuñadura demasiado baja',
  'Cotovelo muito estendido: empunhadura muito baixa',
  'المرفق ممدود أكثر من اللازم: المقبض منخفض جدًا',
  '肘部过直：手柄过低',
];
const RAISE: Row = [
  '{0}. Monter la poignée de {1} cran(s) (≈ {2} cm ; crans de {3} cm), puis refaire la mesure.',
  '{0}. Raise the handle by {1} notch(es) (≈ {2} cm; {3} cm notches), then measure again.',
  '{0}. Suba la empuñadura {1} muesca(s) (≈ {2} cm; muescas de {3} cm) y vuelva a medir.',
  '{0}. Suba a empunhadura {1} furo(s) (≈ {2} cm; furos de {3} cm) e meça novamente.',
  '{0}. ارفع المقبض {1} درجة (≈ {2} سم؛ الدرجة {3} سم) ثم أعد القياس.',
  '{0}。将手柄调高{1}档（约{2}厘米；每档{3}厘米），然后重新测量。',
];
const LOWER: Row = [
  '{0}. Descendre la poignée de {1} cran(s) (≈ {2} cm ; crans de {3} cm), puis refaire la mesure.',
  '{0}. Lower the handle by {1} notch(es) (≈ {2} cm; {3} cm notches), then measure again.',
  '{0}. Baje la empuñadura {1} muesca(s) (≈ {2} cm; muescas de {3} cm) y vuelva a medir.',
  '{0}. Baixe a empunhadura {1} furo(s) (≈ {2} cm; furos de {3} cm) e meça novamente.',
  '{0}. اخفض المقبض {1} درجة (≈ {2} سم؛ الدرجة {3} سم) ثم أعد القياس.',
  '{0}。将手柄调低{1}档（约{2}厘米；每档{3}厘米），然后重新测量。',
];
const ASSUMED: Row = [
  'Taille non renseignée : conversion estimée avec {0} cm.',
  'Height not recorded: conversion estimated using {0} cm.',
  'Estatura no registrada: conversión estimada con {0} cm.',
  'Altura não informada: conversão estimada com {0} cm.',
  'الطول غير مسجل: التحويل مقدَّر على أساس {0} سم.',
  '未记录身高：按{0}厘米估算。',
];
const RX_NOTES: Row = [
  'Programme issu du plan de marche (révision {0}).',
  'Programme from the gait plan (revision {0}).',
  'Programa derivado del plan de marcha (revisión {0}).',
  'Programa originado do plano de marcha (revisão {0}).',
  'برنامج مستمد من خطة المشي (المراجعة {0}).',
  '由步态计划生成的方案（第{0}版）。',
];
const RX_LABEL: Row = [
  'Plan de marche — révision {0}',
  'Gait plan — revision {0}',
  'Plan de marcha — revisión {0}',
  'Plano de marcha — revisão {0}',
  'خطة المشي — المراجعة {0}',
  '步态计划 — 第{0}版',
];

export const rxNotes = (revision: number): string => f(RX_NOTES, String(revision));
export const rxLabel = (revision: number): string => f(RX_LABEL, String(revision));

type Rule = readonly [RegExp, (m: readonly string[]) => string];
const RULES: readonly Rule[] = [
  [
    /^(.*?) Coude mesuré à (\d+)° \(cible ([\d–]+)°\)\. (.*) Mesure enregistrée : (\S+)\.$/,
    (m) => f(MEASURED, tx(m[1]!), m[2]!, m[3]!, tx(m[4]!), m[5]!),
  ],
  [/^Angle du coude dans la cible \(([\d–]+)°\) : aucun réglage\.$/, (m) => f(IN_TARGET, m[1]!)],
  [/^Angle proche de la cible \(([\d–]+)°\).*\(± ([\d.]+)°\) : .*$/, (m) => f(NEAR, m[1]!, m[2]!)],
  [
    /^(Coude trop (?:fléchi|tendu)[^.]*)\. (Monter|Descendre) la poignée de (\d+) crans? \(≈ ([\d.]+) cm ; crans de ([\d.]+) cm\), puis refaire la mesure\.(?: Taille non renseignée : conversion estimée avec (\d+) cm\.)?$/,
    (m) => {
      const words = pick(m[1]!.includes('fléchi') ? FLEXED : EXTENDED);
      const main = f(m[2] === 'Monter' ? RAISE : LOWER, words, m[3]!, m[4]!, m[5]!);
      return m[6] ? `${main} ${f(ASSUMED, m[6])}` : main;
    },
  ],
  [/^(.*) \(aucun exercice équivalent dans la bibliothèque\)$/, (m) => `${tx(m[1]!)} ${pick(GAP)}`],
  [/^Déterminant altéré : (.*?) — (.*)$/, (m) => f(DET, tx(m[1]!), tx(m[2]!))],
  [
    /^(.*?) \(côté (gauche|droit)\)(?: → (.*?))? — (.*)$/,
    (m) => `${tx(m[1]!)} (${side(m[2]!)})${m[3] ? ` → ${tx(m[3])}` : ''} — ${tx(m[4]!)}`,
  ],
  [/^(.*) — côté (gauche|droit) \(controlatéral\)$/, (m) => f(CONTRA, tx(m[1]!), side(m[2]!))],
  [/^(.*) — des deux côtés$/, (m) => f(BOTH_SIDES, tx(m[1]!))],
  [/^(.*) — selon l[’']équilibre$/, (m) => f(PER_BALANCE, tx(m[1]!))],
  [/^(.*) \(à discuter avec le prothésiste\)$/, (m) => f(DISCUSS, tx(m[1]!))],
  [/^(.*) \(côté (gauche|droit)\)$/, (m) => `${tx(m[1]!)} (${side(m[2]!)})`],
  [
    /^Aides possibles : (.*) — régler avec le calculateur \(#\/aides\/…\)$/,
    (m) =>
      f(
        KINDS,
        m[1]!
          .split(', ')
          .map((k) => tx(KIND_NAMES[k] ?? k))
          .join(', '),
      ),
  ],
  [/^Programme issu du plan de marche \(révision (\d+)\)\.$/, (m) => rxNotes(Number(m[1]))],
  [/^Plan de marche — révision (\d+)$/, (m) => rxLabel(Number(m[1]))],
];

/** Texte français du domaine → langue courante. */
export function tx(s: string): string {
  if (getLang() === 'fr') return s;
  const row = BY_FR.get(norm(s));
  if (row) return pick(row);
  if (s.includes(' · ')) return s.split(' · ').map(tx).join(' · ');
  for (const [re, fn] of RULES) {
    const m = re.exec(s);
    if (m) return fn(m);
  }
  return s;
}

const ERROR_NOTES: readonly Row[] = [
  [
    'moyenne par participant',
    'per-participant mean',
    'media por participante',
    'média por participante',
    'متوسط لكل مشارك',
    '每位受试者均值',
  ],
  [
    '0,02 s ≈ 2 % du cycle',
    '0.02 s ≈ 2% of the cycle',
    '0,02 s ≈ 2 % del ciclo',
    '0,02 s ≈ 2% do ciclo',
    '0.02 ث ≈ 2% من الدورة',
    '0.02秒 ≈ 周期的2%',
  ],
  [
    '0,01 s par foulée ≈ 1–2 pas/min',
    '0.01 s per stride ≈ 1–2 steps/min',
    '0,01 s por zancada ≈ 1–2 pasos/min',
    '0,01 s por passada ≈ 1–2 passos/min',
    '0.01 ث لكل خطوة كاملة ≈ 1–2 خطوة/دقيقة',
    '每跨步0.01秒 ≈ 1–2步/分',
  ],
  [
    'proposition (mesure frontale non validée)',
    'proposed (frontal measure not validated)',
    'propuesta (medida frontal no validada)',
    'proposta (medida frontal não validada)',
    'قيمة مقترحة (القياس الأمامي غير مُتحقَّق منه)',
    '建议值（额状面测量未经验证）',
  ],
  ['(hanche)', '(hip)', '(cadera)', '(quadril)', '(الورك)', '（髋）'],
  ['(genou)', '(knee)', '(rodilla)', '(joelho)', '(الركبة)', '（膝）'],
  ['(cheville)', '(ankle)', '(tobillo)', '(tornozelo)', '(الكاحل)', '（踝）'],
];

/** Source de la marge d'erreur du moteur de marche : seuls les courts fragments français sont traduits. */
export function txError(s: string): string {
  if (getLang() === 'fr') return s;
  return ERROR_NOTES.reduce((out, r) => out.replace(r[0], pick(r)), s);
}
