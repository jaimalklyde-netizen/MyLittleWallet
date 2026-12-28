// Application Android (Capacitor) : détection, voix du système, fichiers et bouton retour.
// Dans un navigateur, isNativeApp() est faux et rien d'autre de ce fichier n'est utilisé.
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { bytesToBase64 } from './pdf';

interface VoicePlugin {
  /** Une phrase dictée dans la fenêtre du système. Vide : rien entendu, ou fenêtre fermée. */
  listen(): Promise<{ text: string }>;
  /** Lit un texte. Se termine à la fin de la lecture ou à l'arrêt, avec la position atteinte. */
  speak(options: { text: string }): Promise<{ finished: boolean; offset: number }>;
  stop(): Promise<void>;
}

export const Voice = registerPlugin<VoicePlugin>('Voice');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

// L'interface vient du web et peut être plus récente que l'APK : vérifier qu'une fonction native existe avant de l'utiliser.
export function hasNative(plugin: string): boolean {
  return isNativeApp() && Capacitor.isPluginAvailable(plugin);
}

// Version installée : nom lisible (1.2.0) et numéro (versionCode).
export async function nativeVersion(): Promise<{ name: string; build: number } | null> {
  if (!hasNative('App')) return null;
  const info = await App.getInfo();
  return { name: info.version, build: Number(info.build) };
}

// Couleur des icônes des barres du système, selon le thème de l'application.
export function applySystemBars(dark: boolean): void {
  if (!hasNative('SystemBars')) return;
  void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
}

// Bouton retour d'Android : ferme la fenêtre du dessus, sinon page précédente, sinon met l'application en arrière-plan.
export function handleBackButton(): void {
  if (!hasNative('App')) return;
  void App.addListener('backButton', ({ canGoBack }) => {
    const top = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    if (top) {
      // Même évènement que la touche Échap : une fenêtre verrouillée peut refuser de se fermer.
      if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
      return;
    }
    const home = window.location.hash === '' || window.location.hash === '#/' || window.location.hash.startsWith('#/?');
    if (canGoBack && !home) window.history.back();
    else void App.minimizeApp();
  });
}

// La WebView n'enregistre pas les fichiers générés : ils passent par le menu de partage (Drive, Fichiers, mail…).
export async function shareFile(bytes: Uint8Array, filename: string): Promise<void> {
  const { uri } = await Filesystem.writeFile({ path: filename, data: bytesToBase64(bytes), directory: Directory.Cache });
  try {
    await Share.share({ title: filename, files: [uri] });
  } catch {
    // Menu fermé sans choix : rien à faire.
  }
}
