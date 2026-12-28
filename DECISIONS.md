# Décisions du projet MyLittleWallet

Référence fonctionnelle : [CAHIER_DE_CHARGES.md](CAHIER_DE_CHARGES.md). Ce fichier consigne les choix techniques pris pendant le développement, et les idées reportées en v2.

## Choix confirmés par le propriétaire

- Usage strictement personnel (confirmé le 28 décembre 2026) : le propriétaire est le seul utilisateur, avec son compte personnel, et l'application n'est installée que sur son téléphone. Les comptes par code email servent à protéger et à synchroniser ses données, pas à accueillir d'autres personnes.
- Nom du projet « Mashia » (et non « Machia »).
- Français uniquement, GNF uniquement en v1.
- Google Sheets pour la synchronisation, par compte de service (pas Excel, pas OneDrive).
- Brevo pour les emails transactionnels.
- Dépôt GitHub public.
- Tests principaux sur Android (Chrome), vérification complémentaire sur iPhone (Safari).

## Choix techniques de la phase 0

- Application dans `web/` : React 19, TypeScript, Vite, Dexie (IndexedDB), react-router en `HashRouter`.
- `HashRouter` : les adresses (`#/historique`, etc.) fonctionnent sur GitHub Pages sans configuration serveur.
- `base: './'` : le build fonctionne à la racine d'un domaine comme sous `/<depot>/`.
- Thème : mémorisé dans `localStorage` (clé `mlw-theme`) pour être appliqué avant le premier rendu. Le script de `web/index.html` et `web/src/theme.ts` doivent rester identiques.
- Données : IndexedDB via Dexie, base `mylittlewallet`, schéma version 1 (voir `web/src/db.ts`). Montants en entiers GNF.
- Stockage persistant demandé au premier lancement (`navigator.storage.persist()`), important sur Safari iOS.
- Service worker via `vite-plugin-pwa`, mise à jour automatique (`registerType: 'autoUpdate'`).
- Icônes PNG régénérées avec `npm run icons` à partir de `web/public/icon.svg`.
- `reference/argent/` : copie d'un dépôt public tiers, utilisée en lecture seule pour comparaison. Le dépôt n'a aucune licence : aucun code n'en est repris dans l'application sans autorisation écrite de son auteur.
- Pas d'emoji dans l'interface : icônes SVG monochromes uniquement.

## Choix techniques de la phase 1 (dépenses)

- Saisie : le montant a le focus par conception (pavé numérique à l'écran, pas de clavier natif). Le motif n'a pas le focus automatique.
- Montant inférieur à 1 000 GNF : confirmation explicite avant enregistrement.
- Suggestion de catégorie (cahier, section 6) : score = 0,6 × lexique + 0,3 × proximité avec la médiane + 0,1 × fréquence du motif. La proximité ne compte que dans un facteur 2 de la médiane, sinon un écart infime présélectionnait une catégorie au hasard.
- Présélection si score ≥ 0,7 et écart ≥ 0,15 avec la deuxième proposition. Sinon, la première proposition est affichée sans être présélectionnée.
- Lexique personnel : le choix appris remplace le lexique de départ pour le même motif. Une correction (choix différent de la première suggestion) compte pour 3 usages.
- Aucune écriture dans la file d'envoi (`outbox`) avant la phase 4 : les saisies restent locales (`syncStatus: 'local'`).
- Suppression logique (`deletedAt`) avec bandeau « Annuler » pendant 5 s.
- Catégories archivées et non supprimées, pour garder l'historique lisible.
- Tests unitaires Vitest (`npm test`) : normalisation, lexique, suggestion, statistiques, écritures, formatage.

## Choix techniques de la phase 2 (assistant local)

- Tout est local : analyseur de montants et de phrases (`web/src/lib/assistant/`), sans réseau ni IA. Le routeur IA (phase 4) n'est pas branché.
- Montants : chiffres (25000, 25 000, 25.000, 25k, 25 mille) et lettres françaises (vingt-cinq mille, un million deux cent mille, cinq cents). « un » seul n'est pas un montant (« un taxi »).
- Sens : « dépensé », « payé », « acheté » donnent une dépense ; « reçu », « gagné », « donné », « salaire » donnent une entrée. Par défaut : dépense.
- Question avant saisie : « combien… », « solde », « consulte » sont des questions. Une question ne crée jamais de mouvement.
- Confirmations : montant absent (question), montant inférieur à 1 000 GNF (proposition ×1000 ou montant tel quel), doublon (même montant, motif, date et minute). Rien n'est enregistré sans « oui », sauf réglage « Enregistrer directement les saisies ».
- Phrase incomprise : trois formulations proposées, aucune écriture.
- Suppression vocale : uniquement la dernière dépense, après « oui ». Le bandeau « Annuler » (5 s) restaure.
- Reconnaissance : Web Speech API, `fr-FR`. Absente ou refusée : la saisie texte reste visible, avec un message dédié.
- Lecture à voix haute : désactivée par défaut (réglage « Lire les réponses à voix haute »).
- Réglages stockés dans le profil (`assistantSpeak`, `assistantAutoSave`) : pas de changement de schéma Dexie, champs non indexés.
- Corrigé pendant la phase 2 : au démarrage à froid, les catégories ne sont pas encore chargées et tous les postes du donut tombaient sur « Autre » avec des clés React dupliquées. Le donut attend désormais les catégories, et les clés incluent l'index.
- Non fait en phase 2 : modification vocale de la dernière dépense, Mashia et reçus (phases 4 et 5), repli IA.

## Choix techniques de la phase 3 (budgets et analyse)

- Budgets : table `budgets`, identifiant `global` ou `cat:<id>`. Un montant à 0 supprime la ligne. Le budget global reste reflété dans `profile.monthlyBudget` (saisi à l'onboarding). Le champ `Category.budget`, jamais lu, est retiré : la table `budgets` est la seule source.
- Calcul local et immédiat (`web/src/lib/budgets.ts`) : dépenses de l'espace personnel du mois civil, sans les entrées ni les suppressions logiques.
- Alertes à 80 % et 100 % : identifiant déterministe `<budgetId>|<mois>|<seuil>` (exemple : `global|2026-11|80`), donc une seule alerte par budget, par mois et par seuil, même si la dépense baisse puis remonte. Création dans une transaction Dexie (`web/src/lib/budgetStore.ts`).
- Les alertes sont recalculées à chaque changement de dépense ou de budget (`App.tsx`), hors ligne compris. Seul le mois courant est vérifié : aucune alerte rétroactive sur les mois passés.
- Une alerte ne bloque jamais la saisie. Bandeau sur l'accueil : la plus grave d'abord.
- Notification système : seulement si l'utilisateur l'autorise dans Réglages. Envoyée via le service worker (requis sur Android et iPhone). Sur iPhone, elle ne marche que pour l'application installée (iOS 16.4 ou plus). Une erreur de notification est avalée : l'alerte reste sur l'accueil.
- Accueil : solde du mois, budget restant avec jauge, dépenses de la semaine (depuis lundi), trois principaux postes, jauges par catégorie.
- Page Analyse (`/analyse`, lien depuis l'accueil) : plus grosses dépenses sur 30 jours, 90 jours ou 12 mois ; motifs normalisés regroupés (une faute d'une lettre tolérée pour les mots de plus de 4 lettres) ; part du total. Taux d'épargne (part des entrées non dépensées). Solde cumulé comparé au mois précédent. Dépenses par jour de la semaine.
- Chaque graphique a un tableau de valeurs replié (« Voir les valeurs »). Les valeurs exactes en GNF apparaissent au survol.
- Règles d'optimisation locales (`web/src/lib/optimize.ts`) :
  - budget dépassé (global ou catégorie) ;
  - catégorie en hausse d'au moins 20 % par rapport au mois précédent (comparaison en entiers) ;
  - dépense supérieure à trois fois la médiane de sa catégorie (au moins trois autres dépenses dans la catégorie pour calculer la médiane) ;
  - même motif plus de dix fois dans le mois.
- Hypothèse à arbitrer : pour l'achat répété, l'économie estimée est la moitié du total du motif. Le cahier ne fixe pas de taux.
- Chaque conseil affiche le fait, le chiffre, l'économie estimée et l'action. Aucun conseil sans chiffre.
- Vitest : pool `threads` dans `vitest.config.ts`. Le pool par défaut (`forks`) expirait au démarrage des workers sur la machine de développement.
- Non fait en phase 3 : graphique hebdomadaire en barres (cahier, section 9, item 2 : seul le graphique journalier est présent) ; modification vocale de la dernière dépense et questions budget ou plus grosses dépenses dans l'assistant ; e-mail d'alerte (phase 4).

## Choix techniques de la phase 4 (serveur, synchronisation, emails, IA)

- Serveur FastAPI (`api/`), Docker sur Hugging Face Space. PostgreSQL en production (psycopg 3, `postgresql://` normalisé) ; SQLite seulement pour le développement et les tests.
- Un seul appareil par version 1. Le jeton d'appareil (256 bits, base64url) est généré sur l'appareil ; le serveur ne garde que son empreinte HMAC-SHA256 avec `DEVICE_TOKEN_PEPPER`.
- File d'envoi (outbox) : chaque écriture locale ajoute un événement dans la même transaction Dexie. Envoi par lots de 100, dans l'ordre. Le serveur ignore un événement déjà reçu (identifiant UUID), donc une relance ne crée pas de doublon.
- Conflits : la version la plus récente (`updatedAt`) gagne, sans écraser une version plus récente.
- Relances côté client : 5 s, 15 s, 1 min, 5 min, 15 min, puis toutes les 15 min. Une réponse 403 arrête les relances (appareil refusé).
- La synchro se déclenche au démarrage, au retour du réseau (`online`) et à la reprise de l'onglet. Le réseau du navigateur seul ne suffit pas : la file ne se vide que si un appel de contrôle au serveur réussit.
- Background Sync : non utilisé. Le navigateur ne le garantit pas sur iPhone.
- « Accepté » n'est pas « livré » : le serveur confirme la réception de l'événement, pas la remise de l'email.
- Reçus : un par mouvement, identifiant de job `receipt-<uuid>` (une seule demande par mouvement). Rendu côté serveur, numéro `REC-AAAAMMJJ-NNNN` séquentiel par jour, montants « 25 000 GNF » avec espace insécable. Pas de pièce jointe PDF. Pas de récapitulatif mensuel.
- Alertes de budget par email : identifiant de job `alert:<id d'alerte>`, donc un seul email par alerte.
- Email : Brevo (API v3). Relances à 5, 15 et 60 minutes, puis échec définitif après 4 tentatives. Sans clé Brevo, l'envoi est désactivé et l'état est « non configuré » (aucun appel réseau).
- Limitation : le limiteur de débit (sync 120/min, IA 30/h, IA reco 10/h, par appareil) et le disjoncteur des fournisseurs IA sont en mémoire. Ils ne sont pas partagés entre plusieurs instances ; un seul processus est prévu.
- IA : routeur sur catalogue (`api/config/ai_models.json`), gratuit seulement par défaut, classement par priorité puis latence. Disjoncteur : 3 échecs, pause 600 s. Quota dépassé (429) : pause 3600 s. Cache 24 h. Réponse JSON validée ; repli sur le modèle suivant si la validation échoue. Les journaux ne contiennent jamais le texte saisi.
- Le moteur local répond d'abord. L'IA n'est appelée que si le moteur ne comprend pas (cahier, section 10). Une réponse IA de saisie repasse par le moteur local : confirmation des petits montants, doublons et validation restent actifs.
- Les modèles du catalogue sont désactivés tant que leurs identifiants et quotas ne sont pas vérifiés. Les modèles payants (OpenAI, Anthropic) restent désactivés.
- Analyse IA : seuls des totaux agrégés partent vers le serveur (totaux par catégorie du mois et du mois précédent, budgets, entrées, dépenses), jamais le détail des mouvements. Demandée uniquement sur action de l'utilisateur.
- Aucune clé réelle dans le code, le dépôt ou les journaux. Les clés sont fournies par le propriétaire en fin de projet (voir `CONFIG.md`).
- Non fait en phase 4 : déploiement sur Hugging Face Space (pas de workflow, pas de clés) ; appels réels à Brevo et aux fournisseurs d'IA (aucune clé) ; Google Sheets (phase 6) ; Mashia (phase 5) ; tests sur Android et iPhone.
- Traité : reprise unique des mouvements créés avant la phase 4 (`web/src/lib/sync/legacy.ts`, drapeau `profile.legacyOutboxDone`). Les événements rejetés par le serveur sont rejoués, cinq fois au plus (`requeueRejected`, `web/src/lib/sync/engine.ts`).
- Ouvert, choix délibéré : hors mode serveur (`VITE_API_URL` vide), la file garde les événements en attente jusqu'à l'ajout d'un serveur. Les borner supprimerait des données non envoyées ; ce n'est pas fait.

## Application Android (décembre 2026)

- Capacitor charge l'interface distante (`server.url`). La documentation de Capacitor réserve cette option au développement ; elle est retenue ici car l'APK est diffusé hors Google Play et l'interface doit évoluer sans nouvel APK. Le service worker assure le hors ligne.
- Notifications locales plutôt que Firebase : pas de compte ni de service de plus, et les rappels arrivent sans réseau.
- Pas de permission d'installer des applications : le navigateur télécharge l'APK, Android demande la confirmation.
- Sauvegarde Android désactivée (`allowBackup=false`) : la session du compte ne part pas chez Google.

## Idées v2 (hors phase 0)

- Transcription vocale côté serveur si le moteur du navigateur ne suffit pas.
- Synchronisation multi-appareils avec résolution de conflits champ par champ.
- Stock Mashia.
- Chiffrement local par code PIN.
- Autres langues que le français.

## Points ouverts

- Modèles de téléphones et versions d'Android et d'iOS pour les tests.
- Toutes les clés et connexions de la section 20 du cahier, à fournir en fin de projet.
- Phase 1 : glisser pour supprimer, sélection multiple et fermeture de la feuille par glissement ne sont pas faits. À reprendre avec la phase 3 ou plus tard, à arbitrer.
- Phase 1 : sans motif ni historique, les puces de catégorie suivent l'ordre de la base (« Autre » en premier). À améliorer si le propriétaire le souhaite.
