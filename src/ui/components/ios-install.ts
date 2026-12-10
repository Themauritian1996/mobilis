// Guide d'installation rapide sur iPhone / iPad (Safari hors mode installé et hors APK Capacitor).
import { getLang } from '../../core/i18n/engine.ts';
import type { LangCode } from '../../core/types/common.ts';
import { isNativeWindow } from '../../platform/native.ts';
import { esc } from './html.ts';
import { icon } from './icons.ts';

export const IOS_INSTALL_DISMISSED_KEY = 'mobilis.iosInstallDismissed';

export interface IosInstallEnv {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  readonly standalone: boolean;
  readonly isNative: boolean;
  readonly dismissed: boolean;
}

interface IosInstallCopy {
  readonly regionLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly step1: string;
  readonly step2: string;
  readonly dismiss: string;
}

const COPY: Readonly<Record<LangCode, IosInstallCopy>> = {
  fr: {
    regionLabel: "Ajouter Mobilis à l'écran d'accueil",
    title: "Ajouter Mobilis à l'écran d'accueil",
    subtitle: 'Ouvre ton programme en un geste sur iPhone ou iPad, en plein écran.',
    step1: 'Appuie sur le bouton Partager en bas de Safari.',
    step2: 'Choisis « Sur l’écran d’accueil », puis appuie sur « Ajouter ».',
    dismiss: "J'ai compris",
  },
  en: {
    regionLabel: 'Add Mobilis to your Home Screen',
    title: 'Add Mobilis to Home Screen',
    subtitle: 'Open your program in one tap on iPhone or iPad, full screen.',
    step1: 'Tap the Share button at the bottom of Safari.',
    step2: 'Choose “Add to Home Screen”, then tap “Add”.',
    dismiss: 'Got it',
  },
  es: {
    regionLabel: 'Añadir Mobilis a la pantalla de inicio',
    title: 'Añadir Mobilis a tu pantalla de inicio',
    subtitle: 'Abre tu programa con un toque en iPhone o iPad, a pantalla completa.',
    step1: 'Toca el botón Compartir en la parte inferior de Safari.',
    step2: 'Elige «Añadir a pantalla de inicio» y luego toca «Añadir».',
    dismiss: 'Entendido',
  },
  pt: {
    regionLabel: 'Adicionar Mobilis à tela inicial',
    title: 'Adicionar Mobilis à tela inicial',
    subtitle: 'Abra seu programa com um toque no iPhone ou iPad, em tela cheia.',
    step1: 'Toque no botão Compartilhar na parte inferior do Safari.',
    step2: 'Escolha “Adicionar à Tela de Início” e toque em “Adicionar”.',
    dismiss: 'Entendi',
  },
  ar: {
    regionLabel: 'إضافة Mobilis إلى الشاشة الرئيسية',
    title: 'أضف Mobilis إلى الشاشة الرئيسية',
    subtitle: 'افتح برنامجك بلمسة واحدة على iPhone أو iPad بملء الشاشة.',
    step1: 'اضغط على زر المشاركة أسفل متصفح Safari.',
    step2: 'اختر «إضافة إلى الشاشة الرئيسية»، ثم اضغط على «إضافة».',
    dismiss: 'فهمت',
  },
  zh: {
    regionLabel: '将 Mobilis 添加到主屏幕',
    title: '将 Mobilis 添加到主屏幕',
    subtitle: '在 iPhone 或 iPad 上一键全屏打开你的康复计划。',
    step1: '轻点 Safari 底部的“共享”按钮。',
    step2: '选择“添加到主屏幕”，然后轻点“添加”。',
    dismiss: '知道了',
  },
};

const OTHER_IOS_BROWSERS = /\b(CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|FBAN|FBAV|Instagram|Line|GSA)\b/i;

/**
 * Détermine si le guide d'installation Safari iOS / iPadOS doit s'afficher.
 * Fonction pure testable sous Node.
 */
export function shouldShowIosInstallPrompt(env: IosInstallEnv): boolean {
  if (env.standalone || env.isNative || env.dismissed) return false;
  const ua = env.userAgent || '';
  if (!ua || /Android/i.test(ua)) return false;
  const isIosDevice = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && env.maxTouchPoints > 1);
  if (!isIosDevice) return false;
  if (!/Safari/i.test(ua)) return false;
  if (OTHER_IOS_BROWSERS.test(ua)) return false;
  return true;
}

/** Lit l'environnement navigateur courant sans jamais lever d'exception. */
export function readIosInstallEnv(): IosInstallEnv {
  let userAgent = '';
  let maxTouchPoints = 0;
  let standalone = false;
  let isNative = false;
  let dismissed = false;

  try {
    if (typeof navigator !== 'undefined') {
      userAgent = navigator.userAgent || '';
      maxTouchPoints = navigator.maxTouchPoints || 0;
      const navStandalone = (navigator as Navigator & { readonly standalone?: boolean }).standalone;
      if (navStandalone === true) standalone = true;
    }
  } catch {
    /* navigateur indisponible */
  }

  try {
    if (typeof window !== 'undefined') {
      if (window.matchMedia?.('(display-mode: standalone)').matches) standalone = true;
      isNative = isNativeWindow();
    }
  } catch {
    /* window indisponible */
  }

  try {
    if (typeof localStorage !== 'undefined') {
      dismissed = localStorage.getItem(IOS_INSTALL_DISMISSED_KEY) === '1';
    }
  } catch {
    /* stockage local indisponible */
  }

  return { userAgent, maxTouchPoints, standalone, isNative, dismissed };
}

/** Mémorise la fermeture du guide dans localStorage (protégé par try/catch). */
export function dismissIosInstall(storage?: Pick<Storage, 'setItem'>): void {
  try {
    const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    target?.setItem(IOS_INSTALL_DISMISSED_KEY, '1');
  } catch {
    /* stockage local indisponible ou quota atteint */
  }
}

/** Carte d'aide en 2 étapes (racine marquée `data-v2-new` pour la parité v1.15). */
export function iosInstallCardHtml(lang: LangCode = getLang(), env: IosInstallEnv = readIosInstallEnv()): string {
  if (!shouldShowIosInstallPrompt(env)) return '';
  const c = COPY[lang] ?? COPY.fr;
  return `<div class="card" data-v2-new data-ios-install role="region" aria-label="${esc(c.regionLabel)}" style="margin-top:12px">
    <div class="row" style="align-items:flex-start;gap:10px">
      <span class="icon" aria-hidden="true">${icon('share', 20)}</span>
      <div class="grow">
        <b>${esc(c.title)}</b>
        <p class="small muted" style="margin:4px 0 10px">${esc(c.subtitle)}</p>
        <ol class="list-plain small" style="margin:0;display:grid;gap:6px">
          <li class="row" style="gap:8px;align-items:center"><span>1.</span><span class="icon" aria-hidden="true">${icon('share', 16)}</span><span>${esc(c.step1)}</span></li>
          <li class="row" style="gap:8px;align-items:center"><span>2.</span><span class="icon" aria-hidden="true">${icon('plus', 16)}</span><span>${esc(c.step2)}</span></li>
        </ol>
        <div class="row" style="margin-top:10px;justify-content:flex-end">
          <button type="button" class="btn sm ghost" data-ios-install-dismiss style="min-height:44px">${icon('close', 16)} ${esc(c.dismiss)}</button>
        </div>
      </div>
    </div>
  </div>`;
}

/** Branche le bouton de fermeture de la carte d'aide iOS dans `root`. */
export function bindIosInstall(root: ParentNode, storage?: Pick<Storage, 'setItem'>): void {
  const card = root.querySelector<HTMLElement>('[data-ios-install]');
  const btn = root.querySelector<HTMLElement>('[data-ios-install-dismiss]');
  if (!card || !btn) return;
  btn.onclick = () => {
    dismissIosInstall(storage);
    card.remove();
  };
}
