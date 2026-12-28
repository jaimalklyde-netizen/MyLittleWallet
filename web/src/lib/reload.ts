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

// Saisie en cours : une feuille est ouverte, ou un champ a le focus.
function isEditing(): boolean {
  return document.querySelector('dialog[open]') !== null || document.activeElement?.matches('input, textarea, select') === true;
}

// Nouvelle version web prête : rechargement dès que rien n'est en cours de saisie, pour ne jamais effacer un formulaire.
export function reloadWhenIdle(): void {
  if (!isEditing()) {
    window.location.reload();
    return;
  }
  const timer = window.setInterval(() => {
    if (isEditing()) return;
    window.clearInterval(timer);
    window.location.reload();
  }, 2_000);
}
