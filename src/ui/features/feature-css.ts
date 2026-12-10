/**
 * Chargement paresseux et idempotent des feuilles de style des volets v2 (`css/<feature>.css`),
 * partagé par `gait`, `patients`, `prosthetics`, `research` et `treatment` (audit v2 #25).
 */
export interface FeatureLinkLike {
  id: string;
  rel: string;
  href: string;
  dataset: Record<string, string | undefined>;
}

export interface FeatureCssDoc {
  head: { appendChild(node: FeatureLinkLike): unknown };
  getElementById(id: string): unknown;
  querySelector(selector: string): unknown;
  createElement(tag: 'link'): FeatureLinkLike;
}

export function ensureFeatureCss(feature: string, doc?: FeatureCssDoc): void {
  const d = doc ?? (typeof document !== 'undefined' ? (document as unknown as FeatureCssDoc) : undefined);
  if (!d) return;
  const id = `css-${feature}`;
  const selector = `link[data-feature="${feature}"], link[data-${feature}-css]`;
  if (d.getElementById(id) || d.querySelector(selector)) return;
  const link = d.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `css/${feature}.css`;
  link.dataset['feature'] = feature;
  link.dataset[`${feature}Css`] = '1';
  d.head.appendChild(link);
}
