// Installation sur l'écran d'accueil : détection de l'application installée et invite d'installation Android.
// Sur iPhone, aucune invite n'existe : il faut passer par le bouton Partager de Safari (guide affiché à l'entrée).

import { isNativeApp } from './native';

export type MobilePlatform = 'ios' | 'android' | 'other';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  // Chrome Android envoie cet évènement une seule fois, tôt : il est gardé pour le bouton « Installer ».
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as InstallPromptEvent;
    listeners.forEach((listener) => listener());
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    listeners.forEach((listener) => listener());
  });
}

export function onInstallPromptChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function canPromptInstall(): boolean {
  return deferredPrompt !== null;
}

// Ouvre la fenêtre d'installation d'Android. Renvoie vrai si l'utilisateur a accepté.
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  const event = deferredPrompt;
  deferredPrompt = null;
  await event.prompt();
  return (await event.userChoice).outcome === 'accepted';
}

export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  if (isNativeApp()) return true;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

export function mobilePlatform(): MobilePlatform {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent;
  // iPadOS se présente comme un Mac : l'écran tactile le distingue.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

// Guide affiché à chaque ouverture dans le navigateur d'un téléphone, une fois par session au plus.
const GUIDE_SEEN_KEY = 'mlw-install-guide-seen';

export function installGuideNeeded(): boolean {
  if (isInstalled() || mobilePlatform() === 'other') return false;
  try {
    return sessionStorage.getItem(GUIDE_SEEN_KEY) === null;
  } catch {
    return true;
  }
}

export function markInstallGuideSeen(): void {
  try {
    sessionStorage.setItem(GUIDE_SEEN_KEY, '1');
  } catch {
    // Stockage indisponible : le guide reviendra au prochain affichage.
  }
}
