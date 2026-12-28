// Recharge l'application : cherche d'abord une nouvelle version du service worker. Rien n'est effacé :
// les données locales sont dans IndexedDB, et la file d'envoi reste en attente jusqu'à la prochaine synchronisation.
export async function reloadApp(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    await registration?.update();
  } catch {
    // Pas de service worker disponible (développement) : le rechargement seul suffit.
  }
  window.location.reload();
}
