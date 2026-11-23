import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { canCapture, defaultsFromPatient, patientCaptureForm, patientCaptureView, validateForm } from './model.ts';

describe('capture simplifiée du patient (spec §10.11)', () => {
  it('canCapture : le patient seulement dans son dossier (id = uid), le clinicien partout', () => {
    expect(canCapture('patient', 'u1', 'u1')).toBe(true);
    expect(canCapture('patient', 'u2', 'u1')).toBe(false);
    expect(canCapture('patient', '', '')).toBe(false);
    expect(canCapture('clinician', 'p9', 'u1')).toBe(true);
  });

  it('une seule vue latérale selon le côté face au téléphone', () => {
    expect(patientCaptureView('L')).toBe('sagittal-left');
    expect(patientCaptureView('R')).toBe('sagittal-right');
  });

  it('formulaire patient : aucune option clinique, réglages par défaut, taille obligatoire', () => {
    const base = {
      ...defaultsFromPatient(null),
      instruction: 'x',
      modificationNote: 'y',
      speed: 'fast' as const,
    };
    const f = patientCaptureForm(base, '170');
    expect(f.instruction).toBe('');
    expect(f.modificationNote).toBe('');
    expect(f.speed).toBe('comfortable');
    expect(validateForm(f).ok).toBe(true);
    expect(validateForm(patientCaptureForm(base, '')).ok).toBe(false);
  });

  it('profil prothétique incomplet : mode prothèse désactivé (le patient ne peut pas le corriger)', () => {
    const base = { ...defaultsFromPatient(null), prostheticMode: true, footwear: 'prosthesis' as const };
    const f = patientCaptureForm(base, '170');
    expect(f.prostheticMode).toBe(false);
    expect(f.footwear).toBe('shoes');
    expect(validateForm(f).ok).toBe(true);
  });

  it('la route « marche » est enregistrée pour les rôles clinicien et patient', () => {
    const src = readFileSync(new URL('./routes.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/name: 'marche',\s+flag: 'gait',\s+roles: \['clinician', 'patient'\]/);
  });
});
