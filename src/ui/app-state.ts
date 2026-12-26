// État partagé de l'application (reprise de www/js/state.js). Le cycle state → rom est cassé : le résumé des amplitudes
// vient de la logique pure `domains/outcomes/rom.ts`, plus de rom.js (qui touche le DOM).
import * as P from '../../www/js/program.js';
import * as store from '../../www/js/store.js';
import { summaryPart as romSummaryPart } from '../domains/outcomes/rom.ts';
import type {
  JournalEntry as RehabJournalEntry,
  Profile as RehabProfile,
  Session as RehabSession,
  SessionItem as RehabSessionItem,
} from '../domains/rehab/types.ts';

/** Profil patient / clinicien tel que stocké (v1.15) : les champs lus par l'interface ; le stockage en porte d'autres. */
export type Profile = RehabProfile;
/** Séance enregistrée (v1.15) et ses exercices. */
export type SessionRecord = RehabSession;
export type SessionItem = RehabSessionItem;
/** Entrée du journal de douleur : un jour, une valeur. */
export type JournalEntry = RehabJournalEntry;
/** Données renvoyées par le magasin (`store.loadData`) : profil, séances, journal. */
export type AppData = Awaited<ReturnType<typeof store.loadData>>;
/** Utilisateur courant : compte en ligne ou compte local. */
export type AppUser = NonNullable<ReturnType<typeof store.currentUser>>;

/** État de l'écran « Historique » (onglet courant, nombre de lignes supplémentaires). */
export interface HistState {
  tab: string;
  more: number;
}

/** Candidat de diagnostic / de pathologie (triage). */
export interface PathCandidate {
  id: string;
  score?: number;
}

/** État de l'assistant d'accueil (onboarding), conservé dans `state.ob`. */
export interface OnboardState {
  step: string;
  hist: string[];
  name: string;
  role: string;
  text: string;
  matches: PathCandidate[] | null;
  region: string | null | undefined;
  answers: Record<number, number>;
  pathology: string | null | undefined;
  start: Record<string, string>;
  painBase: number;
  irritability: string;
  days: number[];
  flags: Set<number>;
  noFlag: boolean;
  candidates?: PathCandidate[];
  showAll?: boolean;
  share?: boolean;
  code?: string;
}

export interface AppState {
  user: AppUser | null;
  data: AppData | null;
  ob: OnboardState | null;
  obTest?: boolean;
  obChange?: boolean;
  /** Import d'un programme du clinicien en cours (`#/rx/<code>`). */
  rxo?: OnboardState | null;
  lib: { region: string; q: string };
  cal: { month: Date | null; sel: string | null };
  clinic: unknown;
  /** Plage de dates choisie (écran Progrès / Historique) ; absente tant que l'utilisateur n'a rien choisi. */
  range?: string | undefined;
  hist?: HistState;
  /** Aperçu de séance : exercice dont l'éditeur est ouvert, panneau matériel ouvert. */
  sessOpen?: string | null;
  equipOpen?: boolean;
  /** Séance refaite le même jour (exercice ou file d'exercices). */
  redo?: boolean;
  redoQueue?: string[] | null;
  /** Écran « Ajuster mon programme » : exercice dont l'éditeur de dose est ouvert. */
  adjOpen?: string | null;
}

export const state: AppState = {
  user: null,
  data: null,
  ob: null,
  lib: { region: 'all', q: '' },
  cal: { month: null, sel: null },
  clinic: null,
};
let renderFn: () => unknown = () => undefined;
export const setRender = (fn: () => unknown): void => {
  renderFn = fn;
};
export const render = (): unknown => renderFn();
export const go = (h: string): void => {
  if (location.hash === h) renderFn();
  else location.hash = h;
};
export const profile = (): Profile | undefined => state.data?.profile as Profile | undefined;
/** Journal de douleur (une valeur par jour). */
export const journal = (): JournalEntry[] => (state.data?.journal || []) as JournalEntry[];
export const sessions = (): SessionRecord[] => (state.data?.sessions || []) as SessionRecord[];

export function todaySession(create = false): SessionRecord | undefined {
  const today = sessions().filter((x) => P.todayKey(x.date) === P.todayKey());
  const s = today.find((x) => !x.manual) ?? today[0];
  // Plusieurs séances aujourd'hui (deux appareils, saisie manuelle en plus) : tout ce qui est fait est « fait ».
  // Pour enregistrer (`create`), une seule d'entre elles : rien n'est recopié de l'une à l'autre.
  if (s && !create && today.length > 1) {
    const items = new Map<string, SessionItem>();
    for (const i of today.flatMap((x) => x.items)) {
      const o = items.get(i.id);
      if (!o || (o['partial'] && !i['partial'])) items.set(i.id, i);
    }
    return { ...s, items: [...items.values()] };
  }
  if (s || !create) return s;
  return { id: 's' + Date.now(), date: Date.now(), items: [], checkin: null };
}
export function nextExercise(): { id: string; [key: string]: unknown } | null {
  const prof = profile();
  if (!prof) return null;
  const prog: { id: string }[] = P.todaysProgram(prof);
  const done = new Set((todaySession()?.items || []).filter((i) => !i.partial).map((i) => i.id));
  return prog.find((x) => !done.has(x.id)) || null;
}
/** Enregistre un correctif du profil (champs libres : le stockage garde tout, un champ à null l'efface). */
export async function updateProfile(patch: Record<string, unknown>): Promise<Profile> {
  const p = { ...profile(), ...patch } as Profile;
  if (p['reportShared'] && (patch['shareProgress'] === false || !sharedReport(p))) p['reportShared'] = null;
  await store.saveProfile(p);
  state.data = await store.loadData();
  return p;
}
// Partage automatique du suivi avec le clinicien (si le patient l'a accepté)
export async function syncProgress(): Promise<void> {
  const p = profile();
  if (!p?.rxCode || !p.shareProgress || !store.isCloud()) {
    store.dropPendingProgress();
    return;
  }
  await store.pushProgress(p.rxCode, { ...(await fullSummary(p, sessions())), ...sharedReport(p) });
}
/** Résumé resté sur l'appareil faute de réseau : renvoyé au retour en ligne ou à la prochaine ouverture. */
export async function resendProgress(): Promise<void> {
  if (profile() && globalThis.navigator?.onLine !== false && store.progressPending()) await syncProgress();
}
try {
  globalThis.addEventListener?.('online', () => void resendProgress());
} catch {
  /* pas de fenêtre (tests) */
}

/** Dernier rapport que le patient a choisi d'envoyer, tel quel, et le programme (donc le clinicien) destinataire. */
export interface SharedReport {
  code: string;
  part: Record<string, unknown>;
}
/**
 * Le résumé partagé remplace le précédent : le rapport envoyé y est remis tel quel, seulement pour le même programme.
 * Un rapport rempli mais non envoyé n'y figure jamais. Oublié si le partage est retiré ou le programme changé.
 */
export function sharedReport(p: Profile): Record<string, unknown> | null {
  const r = p['reportShared'] as SharedReport | null | undefined;
  return r && p.rxCode && r.code === p.rxCode ? r.part : null;
}
// Résumé complet : progressSummary + amplitudes (logique pure de domains/outcomes/rom.ts)
export async function fullSummary(p: Profile, sess: SessionRecord[]): Promise<Record<string, unknown>> {
  const base = P.progressSummary(p, sess);
  try {
    Object.assign(base, romSummaryPart(p as unknown as Parameters<typeof romSummaryPart>[0]));
  } catch (e) {
    console.warn(e);
  }
  return base;
}
// Clinicien en « mode test patient » : il voit l'app exactement comme son patient
export const inTrial = (): boolean => profile()?.role === 'clinician' && !!profile()?.pathology;
export const navRole = (): string | undefined => (inTrial() ? 'patient' : profile()?.role);
