import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readCss = (name: string) => readFileSync(new URL(`../../../../www/css/${name}`, import.meta.url), 'utf8');
const ruleBody = (css: string, selector: RegExp) =>
  new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

// Audit v2 : à 390 px, les libellés .sr-only (position absolue) des cellules du tableau articulations × phases
// échappaient à la zone défilante .gc-scroll (sans ancêtre positionné) et élargissaient la page à ~740 px.
describe('gait.css', () => {
  const css = readCss('gait.css');
  it('.gc-scroll est un bloc conteneur positionné (pas de débordement horizontal de la page)', () => {
    const rule = ruleBody(css, /\.gc-scroll/);
    expect(rule).toMatch(/position:\s*relative/);
    expect(rule).toMatch(/overflow-x:\s*auto/);
  });

  it('garantit des cibles tactiles >= 44px sur les résumés et liens autonomes', () => {
    expect(ruleBody(css, /\.gc-det summary,\s*\.gc-sec summary/)).toMatch(/min-height:\s*44px/);
    expect(ruleBody(css, /\.gc-fold > summary/)).toMatch(/min-height:\s*4[48]px/);
    const abLink = ruleBody(css, /\.gc-ab a/);
    expect(abLink).toMatch(/min-height:\s*44px/);
    expect(abLink).toMatch(/display:\s*inline-flex/);
  });
});

// Audit v2 #21 : cibles tactiles >= 44px sur les contrôles interactifs
describe('cibles tactiles >= 44px (audit v2 #21)', () => {
  const appCss = readCss('app.css');
  const researchCss = readCss('research.css');
  const patientsCss = readCss('patients.css');
  const treatmentCss = readCss('treatment.css');
  const prostheticsCss = readCss('prosthetics.css');

  it('app.css : .days button, .switch, .stepper button, .mv button et details > summary >= 44px', () => {
    const daysBtn = ruleBody(appCss, /\.days button/);
    expect(daysBtn).toMatch(/min-height:\s*44px/);
    expect(daysBtn).not.toMatch(/aspect-ratio:\s*1/);

    expect(ruleBody(appCss, /\.switch/)).toMatch(/min-height:\s*44px/);
    const stepperBtn = ruleBody(appCss, /\.stepper button/);
    expect(stepperBtn).toMatch(/min-width:\s*44px/);
    expect(stepperBtn).toMatch(/min-height:\s*44px/);

    const mvBtn = ruleBody(appCss, /\.mv button/);
    expect(mvBtn).toMatch(/min-width:\s*44px/);
    expect(mvBtn).toMatch(/min-height:\s*44px/);

    const summary = ruleBody(appCss, /details > summary/);
    expect(summary).toMatch(/min-height:\s*44px/);
    expect(summary).toMatch(/display:\s*flex/);
  });

  it('research.css : boutons .rs-x, points du squelette .rs-sk-pt .hit et summary >= 44px', () => {
    const rsX = ruleBody(researchCss, /\.rs \.rs-x/);
    expect(rsX).toMatch(/min-width:\s*44px/);
    expect(rsX).toMatch(/min-height:\s*44px/);

    expect(ruleBody(researchCss, /\.rs \.rs-sk-pt \.hit/)).toMatch(/r:\s*(?:7\.5|8|[89]|1\d)px/);
    expect(ruleBody(researchCss, /\.rs summary/)).toMatch(/min-height:\s*44px/);
  });

  it('patients.css, treatment.css et prosthetics.css : liens, boutons et summary >= 44px', () => {
    expect(ruleBody(patientsCss, /\.pt-note-meta \.link/)).toMatch(/min-height:\s*44px/);
    expect(ruleBody(treatmentCss, /\.tx-act \.link/)).toMatch(/min-height:\s*44px/);
    expect(ruleBody(treatmentCss, /\.tx-add summary,\s*\.tx-more summary/)).toMatch(/min-height:\s*44px/);
    expect(ruleBody(prostheticsCss, /\.pros-entry > summary/)).toMatch(/min-height:\s*44px/);
  });
});
