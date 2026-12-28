#!/usr/bin/env bash
# Vérifie l'APK de production sur un émulateur, avant publication : installation par-dessus la dernière version publiée
# (même clé, versionCode supérieur), puis démarrage réel.
# Usage : bash scripts/android-release-check.sh nouveau.apk [precedent.apk]
set -euo pipefail
new="$1"; previous="${2:-}"; pkg=com.mylittlewallet.app
mkdir -p android-test-results

# Émulateur lent : la fenêtre « Pixel Launcher isn't responding » peut couvrir l'application. On la ferme, et elle seule :
# la même fenêtre pour MyLittleWallet doit faire échouer le contrôle.
close_launcher_dialog() {
  local ui="$1" box
  grep -q 'text="Pixel Launcher ' "$ui" || return 0
  box=$(grep -oE '<node [^>]*text="Close app"[^>]*>' "$ui" | grep -oE 'bounds="[^"]*"' | grep -oE '[0-9]+' | head -4 | tr '\n' ' ') || return 0
  read -r x1 y1 x2 y2 <<< "$box" || return 0
  [ -n "${y2:-}" ] || return 0
  echo "Fenêtre du lanceur de l'émulateur fermée"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) < /dev/null || true
}

# Sortie lue en entier avant la recherche : « adb | grep -m1 » peut couper adb et faire échouer un contrôle réussi.
first_install() {
  local dump
  dump=$(adb shell dumpsys package "$pkg")
  grep -m1 firstInstallTime <<< "$dump"
}

start_app() {
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$pkg/.MainActivity"
  sleep 25
  adb shell pidof "$pkg" > /dev/null || { echo "ECHEC : l'application s'est arrêtée"; adb logcat -d -t 2000 > android-test-results/logcat.txt; exit 1; }
}

if [ -n "$previous" ]; then
  adb install "$previous"
  adb shell pm grant "$pkg" android.permission.POST_NOTIFICATIONS
  start_app
  first=$(first_install)
  adb install -r "$new"
  [ "$first" = "$(first_install)" ] || { echo "ECHEC : l'application a été réinstallée au lieu d'être mise à jour"; exit 1; }
  dump=$(adb shell dumpsys package "$pkg")
  grep -q 'POST_NOTIFICATIONS: granted=true' <<< "$dump" || { echo "ECHEC : permission perdue"; exit 1; }
  echo "OK : mise à jour par-dessus la version publiée, permission conservée"
else
  adb install "$new"
  echo "OK : première installation (aucune version publiée avant celle-ci)"
fi
start_app
# Premier écran de production : lu à l'écran, 90 secondes au plus (réseau de l'émulateur lent au démarrage).
shown=""
for _ in $(seq 1 18); do
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 || true
  adb shell cat /sdcard/ui.xml > android-test-results/production.xml || true
  if grep -qE 'Votre compte|Bienvenue|Connexion|Bonjour' android-test-results/production.xml; then shown=oui; break; fi
  close_launcher_dialog android-test-results/production.xml
  sleep 5
done
adb exec-out screencap -p > android-test-results/production.png
if [ -z "$shown" ]; then
  echo "ECHEC : l'interface de production ne s'affiche pas"
  adb logcat -d -t 3000 > android-test-results/logcat.txt
  exit 1
fi
echo "OK : l'interface de production s'affiche"
