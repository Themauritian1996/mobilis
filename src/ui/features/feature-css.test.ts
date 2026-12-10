import { describe, expect, it } from 'vitest';
import { ensureFeatureCss, type FeatureCssDoc, type FeatureLinkLike } from './feature-css.ts';

function fakeDoc(): { doc: FeatureCssDoc; links: FeatureLinkLike[] } {
  const links: FeatureLinkLike[] = [];
  const doc: FeatureCssDoc = {
    head: {
      appendChild(node) {
        links.push(node);
        return node;
      },
    },
    getElementById(id) {
      return links.find((l) => l.id === id) ?? null;
    },
    querySelector(sel) {
      for (const l of links) {
        if (l.dataset['feature'] && sel.includes(`data-feature="${l.dataset['feature']}"`)) return l;
        for (const [k, v] of Object.entries(l.dataset)) {
          if (k === 'feature') continue;
          const kebab = k.replace(/([A-Z])/g, '-$1').toLowerCase();
          if (v && sel.includes(`data-${kebab}`)) return l;
        }
      }
      return null;
    },
    createElement() {
      return { id: '', rel: '', href: '', dataset: {} };
    },
  };
  return { doc, links };
}

describe('ensureFeatureCss', () => {
  it('injecte la feuille de style une seule fois par volet et reste sans effet hors navigateur', () => {
    expect(() => ensureFeatureCss('gait')).not.toThrow();
    const { doc, links } = fakeDoc();
    ensureFeatureCss('gait', doc);
    ensureFeatureCss('gait', doc);
    ensureFeatureCss('research', doc);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      id: 'css-gait',
      rel: 'stylesheet',
      href: 'css/gait.css',
      dataset: { feature: 'gait', gaitCss: '1' },
    });
    expect(links[1]).toMatchObject({
      id: 'css-research',
      rel: 'stylesheet',
      href: 'css/research.css',
      dataset: { feature: 'research', researchCss: '1' },
    });
  });
});
