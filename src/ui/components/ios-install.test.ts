import { describe, expect, it, vi } from 'vitest';
import type { LangCode } from '../../core/types/common.ts';
import {
  IOS_INSTALL_DISMISSED_KEY,
  bindIosInstall,
  dismissIosInstall,
  iosInstallCardHtml,
  shouldShowIosInstallPrompt,
  type IosInstallEnv,
} from './ios-install.ts';

const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';

const baseIosEnv: IosInstallEnv = {
  userAgent: IPHONE_SAFARI_UA,
  maxTouchPoints: 5,
  standalone: false,
  isNative: false,
  dismissed: false,
};

describe('ios-install', () => {
  it('affiche le guide sur Safari iPhone, iPad et iPadOS mode bureau', () => {
    expect(shouldShowIosInstallPrompt(baseIosEnv)).toBe(true);
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent:
          'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
      }),
    ).toBe(true);
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent: IPAD_DESKTOP_SAFARI_UA,
        maxTouchPoints: 5,
      }),
    ).toBe(true);
  });

  it('masque le guide hors Safari iOS, en mode installé, natif ou déjà fermé', () => {
    expect(shouldShowIosInstallPrompt({ ...baseIosEnv, standalone: true })).toBe(false);
    expect(shouldShowIosInstallPrompt({ ...baseIosEnv, isNative: true })).toBe(false);
    expect(shouldShowIosInstallPrompt({ ...baseIosEnv, dismissed: true })).toBe(false);
    // Mac de bureau (sans écran tactile multipoint)
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent: IPAD_DESKTOP_SAFARI_UA,
        maxTouchPoints: 0,
      }),
    ).toBe(false);
    // Chrome / Firefox / Edge sur iOS
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1',
      }),
    ).toBe(false);
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15',
      }),
    ).toBe(false);
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/123.0 Mobile/15E148 Safari/605.1.15',
      }),
    ).toBe(false);
    // Android Chrome
    expect(
      shouldShowIosInstallPrompt({
        ...baseIosEnv,
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36',
      }),
    ).toBe(false);
  });

  it('rend une carte data-v2-new dans les 6 langues avec bouton >= 44px, ou vide si non éligible', () => {
    expect(iosInstallCardHtml('fr', { ...baseIosEnv, standalone: true })).toBe('');
    const langs: readonly LangCode[] = ['fr', 'en', 'es', 'pt', 'ar', 'zh'];
    const titles = new Set<string>();
    for (const lang of langs) {
      const html = iosInstallCardHtml(lang, baseIosEnv);
      expect(html).toContain('data-v2-new');
      expect(html).toContain('data-ios-install');
      expect(html).toContain('data-ios-install-dismiss');
      expect(html).toContain('min-height:44px');
      const m = /<b>([^<]+)<\/b>/.exec(html);
      expect(m?.[1]).toBeTruthy();
      titles.add(m?.[1] ?? '');
    }
    expect(titles.size).toBe(6);
  });

  it('mémorise la fermeture et retire la carte au clic, même si localStorage échoue', () => {
    const setItem = vi.fn();
    const remove = vi.fn();
    const btn = { onclick: null as null | (() => void) };
    const card = { remove };
    const root = {
      querySelector: (sel: string) => {
        if (sel === '[data-ios-install]') return card;
        if (sel === '[data-ios-install-dismiss]') return btn;
        return null;
      },
    } as unknown as ParentNode;

    bindIosInstall(root, { setItem });
    expect(typeof btn.onclick).toBe('function');
    btn.onclick?.();

    expect(setItem).toHaveBeenCalledWith(IOS_INSTALL_DISMISSED_KEY, '1');
    expect(remove).toHaveBeenCalledTimes(1);

    expect(() =>
      dismissIosInstall({
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      }),
    ).not.toThrow();
  });
});
