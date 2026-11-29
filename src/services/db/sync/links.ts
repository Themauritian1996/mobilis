/**
 * Demande de transmission du dossier clinique (docs/adr/0009-dossier-patient.md, audit v2 #10).
 * Document Firestore `rx/{code}/links/{uidPatient}` :
 *  - créé par le PATIENT (programme importé + consentement `shareProgress`), statut `pending`, lié au clinicien auteur
 *    du programme au moment de la demande (`by`) ;
 *  - accepté (`approved`) ou refusé (`refused`) par CE clinicien seulement (firestore.rules).
 * Le partage (`sharedWith`) n'est valide qu'avec une demande acceptée : connaître le code ne suffit plus.
 */
import { isNetworkError } from '../errors.ts';
import type { ShareTarget } from './sharing.ts';

export type LinkStatus = 'pending' | 'approved' | 'refused';

export interface RxLink {
  readonly by: string;
  readonly status: LinkStatus;
  readonly requestedAt: string;
  readonly decidedAt?: string;
  readonly displayName?: string;
}

/** Demande vue par le clinicien (liste à accepter / refuser). */
export interface LinkRequest extends RxLink {
  readonly code: string;
  readonly patientUid: string;
}

/** Accès en ligne aux demandes (adaptateur : services/db/firebase/records-remote.ts). */
export interface RxLinksPort {
  get(code: string, patientUid: string): Promise<RxLink | null>;
  request(code: string, patientUid: string, link: RxLink): Promise<void>;
  remove(code: string, patientUid: string): Promise<void>;
  /** Demandes adressées au clinicien `by` pour son programme `code`. */
  listFor(code: string, by: string): Promise<LinkRequest[]>;
  decide(code: string, patientUid: string, status: 'approved' | 'refused', at: string): Promise<void>;
}

export const LINK_STATUSES: readonly LinkStatus[] = ['pending', 'approved', 'refused'];

/** Lecture tolérante d'un document Firestore de demande ; null si la forme est invalide. */
export function parseLink(d: unknown): RxLink | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as Record<string, unknown>;
  if (typeof o['by'] !== 'string' || !o['by']) return null;
  if (!LINK_STATUSES.includes(o['status'] as LinkStatus)) return null;
  return {
    by: o['by'],
    status: o['status'] as LinkStatus,
    requestedAt: typeof o['requestedAt'] === 'string' ? o['requestedAt'] : '',
    ...(typeof o['decidedAt'] === 'string' ? { decidedAt: o['decidedAt'] } : {}),
    ...(typeof o['displayName'] === 'string' ? { displayName: o['displayName'] } : {}),
  };
}

export interface ResolveInput {
  readonly uid: string;
  /** Code du programme importé (nettoyé), ou null. */
  readonly code: string | null;
  /** Consentement « Partager avec mon clinicien » (profile.shareProgress). */
  readonly consent: boolean;
  /** Auteur actuel du programme (`rx/{code}.by`), ou null si inconnu / introuvable. */
  readonly rxBy: string | null;
  /** Code d'une demande faite plus tôt (autre programme) : retirée. */
  readonly previousCode?: string | null;
  readonly displayName?: string;
  readonly now: string;
  readonly links: RxLinksPort;
}

export interface ResolveResult {
  /** Destinataire du partage ; null = aucun partage ; undefined = inconnu (hors ligne) → partage inchangé. */
  readonly target: ShareTarget | null | undefined;
  /** État de la demande pour l'affichage (« en attente d'acceptation… »). */
  readonly status: LinkStatus | 'none';
  /** Code de la demande en cours (à mémoriser pour la retirer si le programme change). */
  readonly code: string | null;
}

/**
 * Destinataire du partage d'un patient :
 *  - pas de consentement ou pas de programme : aucun partage, la demande éventuelle est retirée (Loi 25) ;
 *  - pas encore de demande : elle est créée (en attente) → aucun partage tant que le clinicien n'a pas accepté ;
 *  - demande liée à un autre clinicien que l'auteur actuel (code réattribué) : aucun partage, rien n'est envoyé ;
 *  - demande acceptée par l'auteur actuel : partage avec lui.
 * Erreur réseau → `undefined` (partage inchangé) ; autre erreur → aucun partage.
 */
export async function resolveShareTarget(i: ResolveInput): Promise<ResolveResult> {
  try {
    if (i.previousCode && i.previousCode !== i.code) {
      await i.links.remove(i.previousCode, i.uid);
    }
    if (!i.code) return { target: null, status: 'none', code: null };
    if (!i.consent) {
      if (await i.links.get(i.code, i.uid)) await i.links.remove(i.code, i.uid);
      return { target: null, status: 'none', code: null };
    }
    if (!i.rxBy || i.rxBy === i.uid) return { target: null, status: 'none', code: i.previousCode ?? null };
    const link = await i.links.get(i.code, i.uid);
    if (!link) {
      const name = (i.displayName ?? '').trim().slice(0, 120);
      await i.links.request(i.code, i.uid, {
        by: i.rxBy,
        status: 'pending',
        requestedAt: i.now,
        ...(name ? { displayName: name } : {}),
      });
      return { target: null, status: 'pending', code: i.code };
    }
    if (link.by !== i.rxBy) return { target: null, status: 'none', code: i.code };
    if (link.status !== 'approved') return { target: null, status: link.status, code: i.code };
    return { target: { uid: i.rxBy, via: i.code }, status: 'approved', code: i.code };
  } catch (e) {
    if (isNetworkError(e)) return { target: undefined, status: 'none', code: i.previousCode ?? null };
    return { target: null, status: 'none', code: i.previousCode ?? null };
  }
}

/** uids des patients dont le clinicien `by` a accepté la demande (création automatique des dossiers). */
export function approvedPatients(reqs: readonly LinkRequest[], by: string): Set<string> {
  return new Set(reqs.filter((r) => r.by === by && r.status === 'approved').map((r) => r.patientUid));
}
