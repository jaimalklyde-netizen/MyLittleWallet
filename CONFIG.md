# Configuration (cahier, section 20)

À faire en fin de projet, par le propriétaire. Aucune valeur réelle ne doit entrer dans le dépôt, dans un fichier versionné ou dans les journaux. Les valeurs vont dans `.env` (local, ignoré par git) et dans les secrets ou variables de GitHub et de Hugging Face.

Règle : une variable préfixée `VITE_` finit dans le navigateur. Elle ne doit jamais être un secret.

Les libellés des consoles (Google, Brevo, Hugging Face, fournisseurs d'IA) changent souvent. Les étapes ci-dessous décrivent le but de chaque action : vérifier les menus à l'écran.

## 1. GitHub (dépôt et site)

| Variable | Où la trouver | Type |
|---|---|---|
| `GITHUB_REPO` | Adresse du dépôt, au format `proprietaire/depot`. | Public |
| `GITHUB_PAGES_URL` | `https://<proprietaire>.github.io/<depot>/` une fois le site publié. | Public |

Puis, dans le dépôt GitHub, onglet Settings, Pages : la source doit être « GitHub Actions ».

## 2. Hugging Face (serveur)

| Variable | Comment l'obtenir | Type |
|---|---|---|
| `HF_TOKEN` | Compte Hugging Face, Settings, Access Tokens. Créer un jeton avec droit d'écriture (il sert à pousser le serveur dans le Space). | Secret |
| `HF_SPACE_ID` | Format `proprietaire/nom-du-space`. Le Space est créé en type Docker. | Public |

Une fois le Space en ligne, son adresse publique (`https://<proprietaire>-<nom>.hf.space`) devient la variable `VITE_API_URL` (voir section 8).

## 3. Base de données externe

| Variable | Comment l'obtenir | Type |
|---|---|---|
| `DATABASE_URL` | Chaîne de connexion PostgreSQL d'un hébergeur (Neon ou Supabase, par exemple). Elle commence par `postgresql://` : le serveur la convertit tout seul. | Secret |

Sans cette variable, le serveur utilise SQLite. C'est acceptable pour un essai, pas pour la production : le Space redémarre et son disque n'est pas durable.

## 4. Sécurité du serveur

| Variable | Comment l'obtenir | Type |
|---|---|---|
| `DEVICE_TOKEN_PEPPER` | Générer une valeur avec `api/scripts/generate_pepper.py`. Ne jamais la changer ensuite : tous les appareils seraient déconnectés. | Secret |
| `ALLOWED_ORIGIN` | Origine du site, sans chemin ni barre finale : `https://<proprietaire>.github.io`. Le serveur n'accepte que cette origine. | Public |

## 5. Email transactionnel (Brevo)

| Variable | Comment l'obtenir | Type |
|---|---|---|
| `BREVO_API_KEY` | Compte Brevo, menu SMTP et API, création d'une clé API v3. | Secret |
| `EMAIL_FROM` | Adresse expéditrice. Brevo exige qu'elle soit validée (expéditeur ou domaine vérifié) avant tout envoi. | Public |

Sans `BREVO_API_KEY`, aucun email n'est envoyé. L'application affiche alors « non configuré » et n'appelle pas Brevo.

## 6. Google Sheets (serveur, phase 6)

| Variable | Comment l'obtenir | Type |
|---|---|---|
| `GOOGLE_SHEET_ID` | Dans l'adresse de la feuille, la partie entre `/d/` et `/edit`. | Public |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Google Cloud : créer un projet, activer l'API Google Sheets, créer un compte de service, générer une clé JSON. Partager la feuille avec l'adresse du compte de service (droit d'éditeur). | Secret |

Le fichier JSON de la clé ne doit jamais être commité. Le coller dans le secret, puis le supprimer du disque.

## 7. Fournisseurs d'IA (serveur)

Chaque clé est optionnelle. Vide : le fournisseur est désactivé.

| Variable | Fournisseur | Remarque |
|---|---|---|
| `HF_INFERENCE_API_KEY` | Hugging Face Inference | Jeton d'inférence. |
| `GEMINI_API_KEY` | Google AI | Clé de l'API Gemini. |
| `GROQ_API_KEY` | Groq | Offre gratuite. |
| `MISTRAL_API_KEY` | Mistral | Offre gratuite. |
| `OPENROUTER_API_KEY` | OpenRouter | Modèles marqués gratuits. |
| `OPENAI_API_KEY` | OpenAI | Payant : modèle désactivé dans le catalogue. |
| `ANTHROPIC_API_KEY` | Anthropic | Payant : modèle désactivé dans le catalogue. |

**Avant d'activer un modèle** : vérifier dans `api/config/ai_models.json` que l'identifiant du modèle existe encore chez le fournisseur, et que le quota gratuit est bien celui annoncé. Ces offres changent sans préavis. Ne passer `enabled` à `true` qu'après cette vérification. Les modèles payants ne doivent être activés qu'après décision explicite du propriétaire.

Facultatif : `AI_CONFIG_PATH` indique un autre catalogue de modèles.

## 8. Application web (build)

| Variable | Valeur | Où la mettre |
|---|---|---|
| `VITE_API_URL` | Adresse publique du serveur, par exemple `https://<proprietaire>-<nom>.hf.space`. Vide : mode local, sans serveur. | Variable du dépôt GitHub (Settings, Secrets and variables, Actions, Variables). Pas un secret. |

Le workflow `.github/workflows/pages.yml` la lit au moment du build.

## 9. Vérifier la configuration

Depuis le dossier `api` :

```
.venv\Scripts\python.exe scripts\check_config.py
```

Le script affiche seulement si chaque variable est présente ou absente. Il n'affiche jamais une valeur. Le lancer après chaque changement.

## 10. Ordre conseillé

1. Générer `DEVICE_TOKEN_PEPPER`, puis le garder hors dépôt.
2. Créer le Space Hugging Face et y mettre les secrets (`DATABASE_URL`, `DEVICE_TOKEN_PEPPER`, `ALLOWED_ORIGIN`, `BREVO_API_KEY`, `EMAIL_FROM`, clés d'IA voulues).
3. Vérifier `https://<space>/v1/health` : `ok` doit valoir `true`.
4. Renseigner `VITE_API_URL` dans GitHub, puis relancer le workflow Pages.
5. Tester sur le site publié : la pastille doit passer à « Synchronisé ».
6. Tester un email de reçu sur sa propre adresse, puis contrôler la file des emails côté serveur.

## Ce qui n'est pas encore branché

- Déploiement automatique sur Hugging Face : pas de workflow à ce stade.
- Google Sheets : copie de secours écrite par le serveur. Variables `GSHEET_MIRROR_URL` (adresse `/exec` du script) et `GSHEET_MIRROR_TOKEN` (jeton). Script : `api/scripts/copie-google-sheets.gs`.
- Aucun appel réel à Brevo ni aux fournisseurs d'IA n'a été fait pendant le développement, faute de clés.
