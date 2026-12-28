# Application Android

L'APK est une coquille Capacitor (`com.mylittlewallet.app`). Elle charge l'interface depuis https://mylittlewallet.pages.dev. Pas de Google Play : l'APK est publié dans GitHub Releases.

## Deux versions séparées

| | Version web | Version native |
|---|---|---|
| Contient | React, écrans, calculs | Coquille Android, permissions, modules natifs |
| Numéro | date et commit (`2026-12-28-abc1234`) | `X.Y.Z`, versionCode = X × 10000 + Y × 100 + Z |
| Mise en ligne | déploiement Cloudflare | workflow `Application Android` |
| Sur le téléphone | rechargement automatique | « Mise à jour disponible », puis confirmation Android |

Un nouvel APK n'est nécessaire que pour : une permission, un module Capacitor, l'icône, `web/capacitor.config.ts` ou du code dans `web/android/`.

## Publier

- **Web** : `cd web && npm run build`, puis `npx wrangler pages deploy dist --project-name mylittlewallet --branch main`.
- **Native, automatique** : toute fusion dans `main` qui touche `web/android/`, `web/native-shell/` ou `web/capacitor.config.ts` publie la version corrective suivante.
- **Native, manuelle** (nouveau module Capacitor, version mineure, nouveautés rédigées) :
  `gh workflow run android.yml -f bump=minor -f notes="Première nouveauté ; Deuxième nouveauté"`

Le workflow teste la mise à jour sur émulateur, signe, installe l'APK par-dessus la version publiée, puis publie. `version.json` est servi par GitHub Pages : https://jaimalklyde-netizen.github.io/MyLittleWallet/version.json

## Passer de la PWA (Chrome) à l'application

Les données de la PWA et celles de l'application sont séparées : elles se rejoignent par la synchronisation du compte.

1. Dans la PWA : attendre « Aucun élément en attente d'envoi au serveur » (Réglages), puis télécharger une sauvegarde.
2. Dans l'application : se connecter avec le même compte, puis vérifier les données. Les photos de reçus reviennent seulement par « Restaurer une sauvegarde ».
3. Seulement ensuite : bloquer les notifications de `mylittlewallet.pages.dev` dans Chrome et désinstaller la PWA, sinon chaque rappel arrive deux fois.

## Compiler en local (facultatif)

Il faut Node 24, un JDK 21 et le SDK Android. Git Bash :

```bash
cd web && npm ci && npx cap sync android && cd android
export ANDROID_KEYSTORE_PATH="$HOME/.mylittlewallet-signing/release.p12"
export ANDROID_KEYSTORE_PASSWORD="$(cat "$HOME/.mylittlewallet-signing/password.txt")"
export ANDROID_KEY_ALIAS=mylittlewallet
bash gradlew assembleRelease -PversionName=1.0.1
```

## Clé de signature

- Originale : `C:\Users\klyde\.mylittlewallet-signing\`, hors du dépôt. Copie pour la compilation : secrets de l'environnement GitHub `android-release`, lisibles depuis `main` seulement.
- Clé perdue : plus aucune mise à jour possible par-dessus l'application installée. Garder une copie hors de l'ordinateur.
- `web/android/signing-cert.sha256` est l'empreinte publique. Le workflow refuse un APK signé avec une autre clé, et Gradle refuse une release sans clé.

## Règles à ne pas casser

1. Ne jamais changer `applicationId`, la clé, ni l'adresse `https://mylittlewallet.pages.dev` : les données locales sont liées aux trois.
2. Le versionCode augmente toujours.
3. Une nouvelle permission se déclare dans le manifeste et se demande au moment de l'usage, après une explication. Android garde les permissions déjà accordées lors d'une mise à jour. Il peut en retirer (application inutilisée, réglage manuel) : l'application le constate et propose de réactiver.
4. L'interface web peut être plus récente que l'APK : toujours vérifier `hasNative('Module')` (`web/src/lib/native.ts`) avant d'appeler un module.

## Compatibilité

Niveaux dans `web/src/lib/versions.ts` et `api/app/main.py`, à augmenter seulement en cas de rupture :

- `MIN_NATIVE_BUILD` : plus ancien APK accepté par l'interface. En dessous, la mise à jour est présentée comme nécessaire.
- `MIN_API_LEVEL` et `API_LEVEL` : serveur trop ancien, un bandeau s'affiche et la saisie continue.
- `MIN_WEB_LEVEL` et `WEB_LEVEL` : interface trop ancienne, un bandeau propose de recharger.

Ordre de déploiement en cas de rupture : serveur, puis APK, puis web.

## Différences avec la version navigateur

- Notifications : programmées sur le téléphone (inactivité, échéances, profil, budgets). La WebView n'a pas le push web.
- Dictée : fenêtre vocale du système, sans permission micro. Fichiers (PDF, sauvegarde) : menu de partage.
- Premier lancement : internet obligatoire. Ensuite, l'application s'ouvre hors ligne.
