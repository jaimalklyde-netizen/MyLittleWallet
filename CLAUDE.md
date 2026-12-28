# MyLittleWallet : suivi des limites et de l'infrastructure

Fichier lu par Claude Code à chaque session. Il ne contient aucune clé : les clés sont dans `.env` (ignoré par git).

## Usage : strictement personnel

- Un seul utilisateur : le propriétaire du projet, avec son compte personnel. L'application est installée sur son téléphone et sur aucun autre.
- Les comptes (code reçu par email) servent à protéger et à synchroniser ses données. Ne pas concevoir de fonction pour plusieurs utilisateurs, ni raisonner en nombre d'utilisateurs pour les quotas.

## Architecture actuelle (plan gratuit)

| Service | Rôle | Adresse | Identifiant |
|---|---|---|---|
| Cloudflare Pages | Site PWA (installable Android) | https://mylittlewallet.pages.dev | projet `mylittlewallet`, compte Jaimalklyde@gmail.com |
| GitHub Releases | APK Android signé (`com.mylittlewallet.app`), voir [ANDROID.md](ANDROID.md) | https://github.com/jaimalklyde-netizen/MyLittleWallet/releases | étiquettes `android-vX.Y.Z` |
| Render | API FastAPI (Docker) | https://mylittlewallet-api.onrender.com | service `srv-dc8p1aflot8c73becl60`, région Frankfurt |
| Neon | Base Postgres | projet `still-voice-47417713`, eu-central-1 | org `org-blue-cloud-15701620` |
| GitHub Pages | Ancien site (sans accès API depuis le changement d'origine) | https://jaimalklyde-netizen.github.io/MyLittleWallet/ | dépôt `jaimalklyde-netizen/MyLittleWallet` |
| GitHub Actions | Ping `/v1/health` toutes les 5 min (`keepalive.yml`) | dépôt ci-dessus | gratuit (dépôt public) |
| Brevo | Envoi des reçus par mail | API v3 | expéditeur `jaimalklyde@gmail.com` |
| UptimeRobot | Surveillance (2 moniteurs sur 50) | moniteurs `mylittlewallet-api...` et `MyLittleWallet site Cloudflare` | compte `u3998806` |

Hugging Face : plus utilisé. Aucun Space gratuit Docker sur ce compte (erreur 402). Les deux Spaces `jaimalklyde/*` ont été supprimés le 3 décembre 2026, sur demande, et ne sont pas récupérables.

## Limites des plans gratuits (à vérifier périodiquement)

| Service | Limite | Seuil d'alerte | Où voir la consommation |
|---|---|---|---|
| Cloudflare Pages | 500 builds/mois, 20 000 fichiers par site, trafic statique illimité | 400 builds/mois | Dashboard Cloudflare > Pages > mylittlewallet |
| Render | 750 h/mois ; veille après 15 min ; disque éphémère ; bande passante 5 Go ou 100 Go (sources contradictoires) | 700 h/mois ; toute facture ou avis de bande passante | Dashboard Render > service > Metrics / Billing |
| Neon | 100 CU-heures/mois par projet ; 1 Go par projet ; 5 Go de transfert/mois ; veille après 5 min | 80 CU-heures ; 800 Mo | Dashboard Neon > projet > Monitoring. L'API de consommation n'est pas disponible sur le plan gratuit |
| Brevo | 300 mails/jour, partagés avec les campagnes | 250 mails/jour | `GET /v3/smtp/statistics/aggregatedReport` (voir ci-dessous) |
| UptimeRobot | 50 moniteurs ; intervalle 5 min ; usage personnel | 40 moniteurs | `getAccountDetails` (voir ci-dessous) |
| GitHub Pages | 100 Go/mois (soft) ; 1 Go par site | 80 Go/mois | Dashboard GitHub |
| GitHub Actions | Minutes illimitées sur dépôt public (non vérifié) ; planification retardée ou sautée parfois ; désactivation possible après 60 jours sans activité (non confirmé) | Un workflow `keepalive` en échec | Onglet Actions du dépôt |
| Hugging Face | Pas de Space Docker gratuit sur ce compte | Ne pas recréer | — |

## Vérifications rapides (commandes)

Charger les clés depuis `.env` sans les afficher :

```bash
cd "C:/Users/klyde/Desktop/VS CODE PROJECT/MyLittleWallet"
```

- Santé de l'API : `curl -s -o /dev/null -w '%{http_code}\n' https://mylittlewallet-api.onrender.com/v1/health` (attendu : 200).
- Moniteurs UptimeRobot : `POST https://api.uptimerobot.com/v2/getMonitors` avec `api_key` (statut 2 = up, 9 = down).
- Brevo : `GET https://api.brevo.com/v3/account` (plan `free`, 300 crédits) et `GET https://api.brevo.com/v3/smtp/statistics/aggregatedReport?startDate=AAAA-MM-JJ&endDate=AAAA-MM-JJ`.
- Render : `GET https://api.render.com/v1/services/srv-dc8p1aflot8c73becl60` (champ `suspended`, `serviceDetails.plan`).
- Cloudflare : `wrangler pages deployment list --project-name mylittlewallet` (lancer avec `CI=true`, `< /dev/null`).

## Points à surveiller

- Quota Neon : la base ne doit jamais être interrogée en boucle. Chaque réveil compte au moins 5 minutes. La file d'emails suit une horloge en mémoire (`QueueClock`), les rappels passent toutes les 3 heures. Quota épuisé le 22 décembre 2026 (110 CU-heures) ; remise à zéro le 1er de chaque mois à 00:00 UTC.
- Tableau de bord `/dev/admin` : lecture de toutes les données par lien personnel. La clé est `ADMIN_VIEW_KEY` (Render et `.env`). Pour révoquer le lien : changer la clé sur Render, puis redéployer. Ne jamais écrire le lien dans un fichier versionné (dépôt public).
- Le compte Brevo est partagé avec une autre application : le tableau de bord n'affiche que les mails étiquetés `mylittlewallet` ou aux objets reconnus (`api/app/admin.py`).
- Ne jamais ajouter un second service Render : le ping 5 min consomme déjà 744 h sur 750.
- `ALLOWED_ORIGIN` sur Render ne peut contenir qu'une origine : `https://mylittlewallet.pages.dev`. Changer de domaine impose de le modifier, puis de redéployer.
- Une modification de variable d'environnement sur Render ne redéploie pas seule : lancer un déploiement manuel.
- Les clés Brevo, Render, Neon, UptimeRobot et VAPID ont été écrites dans le chat : les régénérer.
- Android : ne jamais changer l'applicationId, la clé de signature ni l'adresse du site (données locales liées aux trois).
- Un projet Pages créé avec `--force` reste en Pages classique ; Cloudflare recommande Workers pour les nouveaux projets.

## Historique

- 28 déc. 2026 : tableau de bord mobile en lecture complète, base laissée en veille, serveur qui démarre sans base, tests sur chaque PR (`tests.yml`).
- 28 déc. 2026 : application Android Capacitor, signée et publiée par `android.yml`. Clé de signature dans `C:\Users\klyde\.mylittlewallet-signing\` (à copier hors de l'ordinateur) et dans l'environnement GitHub `android-release`.
- 28 déc. 2026 : usage strictement personnel confirmé par le propriétaire et inscrit dans la documentation.
- 3 déc. 2026 : déploiement initial (Render, Neon, Cloudflare Pages, UptimeRobot, GitHub Actions). Moniteur API corrigé de HEAD vers GET (405), passé en `up`.
