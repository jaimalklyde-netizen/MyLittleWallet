# MyLittleWallet : cahier des charges

Version 1.2, 28 décembre 2026

Ce document est la référence unique du projet. Il se donne en entier à l'agent de développement. Tout point non tranché ici est traité dans la section 23.

## 1. Vision et principes

MyLittleWallet est une application personnelle de suivi financier pour un utilisateur en Guinée. Elle sert à enregistrer les dépenses et les entrées en quelques secondes, au clavier ou à la voix. Elle analyse automatiquement où part l'argent. Elle gère aussi le projet Mashia (fabrication et vente de savon) : chiffre d'affaires, achats, charges, marge brute et bénéfice.

Principes non négociables :

1. Vitesse : enregistrer une dépense prend moins de 5 secondes, avec ou sans réseau.
2. Un seul compte, celui du propriétaire : connexion par code reçu par email, sans mot de passe. La session dure 365 jours, donc on ouvre l'application et on s'en sert.
3. Hors ligne d'abord : le réseau sert à synchroniser, envoyer des emails et appeler l'IA. Il ne bloque jamais la saisie.
4. Personnel : l'application apprend les habitudes, les montants habituels et le vocabulaire de l'utilisateur.
5. Sobre : design de type Apple, aucun emoji, aucune animation superflue, aucun bug visible.

## 2. Utilisateur et contexte

- Un seul utilisateur : le propriétaire du projet, avec son compte personnel. L'application est installée sur son téléphone et sur aucun autre. Pas de partage entre personnes.
- La connexion internet est souvent absente ou très lente. La saisie, la revue, les graphiques et les budgets doivent marcher à 100 % sans réseau.
- Monnaie : franc guinéen (GNF) uniquement en v1. Pas de décimales. Montants de quelques milliers à plusieurs millions de GNF.
- Modes de paiement : espèces, Orange Money, MTN MoMo, autre. La liste est modifiable.
- Langue : français uniquement. Le vocabulaire courant en Guinée doit être reconnu (crédit, recharge, forfait, gasoil, taxi-moto, courant, tontine, etc.).

## 3. Règles de travail pour l'agent de développement

- Lire ce cahier en entier avant d'écrire du code.
- Appliquer les choix de la section 23 sans demander de confirmation. Les consigner dans un fichier `DECISIONS.md` à la racine du projet.
- Ne pas ajouter de fonctionnalité hors périmètre. Une idée utile va dans `DECISIONS.md`, sous « Idées v2 ».
- Ne pas demander de clé API ni de connexion pendant le développement. Le code lit ses réglages dans des variables d'environnement, un fichier `.env.example` les documente (section 20), et l'application fonctionne sans clés en mode dégradé (section 20).
- Ne jamais écrire une vraie clé dans le code, le dépôt ou les journaux.
- Interface et messages en français. Noms de variables, de fichiers et de fonctions en anglais.
- Interdiction d'utiliser `alert()`, `confirm()` et `prompt()` : ce sont des fenêtres natives bloquantes. Utiliser des feuilles et des bandeaux personnalisés.
- Interdiction des emojis dans l'interface, les emails, les reçus, les réponses de l'IA et les messages d'erreur.
- Vérifier chaque écran dans un navigateur, à la largeur d'un téléphone (360 à 412 px), dans les thèmes blanc, rose et nuit, avant de le déclarer terminé. Tests principaux sur Chrome Android, vérification complémentaire sur Safari iOS.
- Avant la livraison de chaque phase, relire le code et les textes produits : cohérence avec ce cahier, montants, libellés, accents.

## 4. Modèle de données

Montants : entiers en GNF. Dates : format ISO 8601 (AAAA-MM-JJ), heure locale. Identifiants : UUID générés sur l'appareil, ce qui permet de créer hors ligne sans conflit d'identifiant.

Entités :

- Profil : prénom (facultatif), adresse email de réception (facultative), budget mensuel global, thème, modes de paiement, réglages vocaux, date de création.
- Catégorie : nom, icône, couleur, sens (dépense ou entrée), budget mensuel (facultatif), active ou archivée.
- Transaction : type (dépense, entrée, transfert), montant, motif (texte libre), catégorie, date, heure, mode de paiement, note, espace (personnel ou mashia), date de création, date de modification, suppression logique (horodatage), statut de synchronisation, reçu envoyé (oui ou non).
- Lexique personnel : motif normalisé, catégorie, nombre d'usages, poids des corrections.
- Produit Mashia : nom, variante, prix de vente habituel, coût de revient unitaire.
- Vente Mashia : date, produit, quantité, prix unitaire réel, coût de revient unitaire figé au moment de la vente, client (facultatif), mode de paiement, montant payé.
- Achat de matière Mashia : date, nature, quantité, unité, prix total, fournisseur (facultatif).
- Charge Mashia : date, nature, montant, récurrente (oui ou non).
- Événement de synchronisation : identifiant, entité, opération, contenu, horodatage, nombre de tentatives, statut.
- Alerte budget : budget, mois (AAAA-MM), seuil (80 ou 100), date d'envoi. Une seule alerte par combinaison.
- Envoi d'email : type (reçu, alerte, récapitulatif), statut, tentatives, date.

Règle : une transaction supprimée n'est jamais effacée physiquement avant que la suppression ait été synchronisée.

## 5. Saisie rapide

- Un bouton « + » reste visible en bas de l'écran, dans la zone du pouce.
- L'écran de saisie contient, dans cet ordre :
  1. une bascule dépense / entrée ;
  2. le montant, saisi au clavier numérique (touches d'au moins 56 px), affiché au fur et à mesure avec séparateurs de milliers ;
  3. le motif, en champ texte libre, avec le focus automatique. Il est recommandé sans être obligatoire ; à défaut, le nom de la catégorie sert de motif ;
  4. les trois catégories suggérées, en puces. La première est pré-sélectionnée seulement si la confiance est élevée (section 6) ;
  5. le mode de paiement, avec le dernier utilisé pré-sélectionné ;
  6. la date, aujourd'hui par défaut, avec un raccourci « Hier » ;
  7. le bouton « Enregistrer ». Un second bouton, « Enregistrer et ajouter une autre », permet la saisie en série.
- Après enregistrement : retour immédiat à l'écran précédent et bandeau bref (2 secondes). Aucune fenêtre bloquante.
- Montant nul ou inférieur à 1 000 GNF : demande de confirmation dans l'écran, sans bloquer le reste.
- Le champ montant n'accepte que des chiffres. Les espaces de milliers sont ajoutés automatiquement.

## 6. Catégorisation automatique

Objectif : à partir du motif et du montant, proposer la catégorie la plus probable. Le calcul est local, sans IA et sans réseau, en moins de 50 ms.

Trois signaux :

a. Lexique (poids 0,6). Le motif est normalisé : minuscules, accents retirés, ponctuation retirée, espaces réduits. Les mots de plus de 4 lettres acceptent une faute (distance d'édition de 1). Le lexique de départ, livré dans le code, associe des mots à des catégories :

- Essence : essence, carburant, gasoil, gazoil, plein, super.
- Loyer : loyer, maison, appartement, bailleur.
- Nourriture : repas, riz, pain, poisson, légumes, marché, courses, déjeuner, dîner, petit-déjeuner, restaurant.
- Plaisir : sortie, cinéma, jeux, boisson, soirée, fête. Le mot « restaurant » figure aussi dans Nourriture : c'est le montant, comparé aux médianes, qui tranche.
- Transport : taxi, taxi-moto, moto, bus, transport, course.
- Communication : crédit, recharge, forfait, internet, data.
- Factures : électricité, courant, eau, facture, abonnement.
- Santé : pharmacie, médicament, docteur, hôpital, consultation.
- Famille : famille, enfants, cadeau, mariage, baptême.
- Éducation : école, cours, scolarité, livres, frais.
- Épargne : épargne, tontine, économie.

b. Médiane des montants (poids 0,3). Pour chaque catégorie, l'application calcule la médiane des dépenses de l'utilisateur sur 90 jours, à partir de 3 transactions. Avant ce seuil, elle utilise la médiane saisie à l'onboarding. Un montant proche de la médiane « Essence » favorise Essence ; un montant proche de la médiane « Loyer » favorise Loyer. Le score de proximité se calcule ainsi : exp(−|ln(montant) − ln(médiane)|).

c. Fréquence récente (poids 0,1). Catégorie la plus utilisée au cours des 30 derniers jours pour ce motif ou ce mot-clé.

Score final = 0,6 × a + 0,3 × b + 0,1 × c, sur une échelle de 0 à 1.

Règles d'affichage :

- Trois catégories au maximum, triées par score.
- Une catégorie est pré-sélectionnée si son score est d'au moins 0,7 et dépasse le second d'au moins 0,15.
- Si aucun score n'atteint 0,3, les trois puces s'affichent sans pré-sélection.
- L'utilisateur peut toujours choisir une autre catégorie. Son choix prime.

Apprentissage :

- Chaque enregistrement associe le motif normalisé à la catégorie choisie, dans le lexique personnel.
- Une correction (catégorie choisie différente de la première suggestion) compte trois fois plus.
- Le lexique personnel reste sur l'appareil.

Onboarding (facultatif, sautable) : l'application demande des montants habituels : loyer mensuel, carburant par semaine, repas par jour, transport par jour, électricité ou eau par mois, loisirs par mois. Ces valeurs servent de médianes de départ.

## 7. Revue et modification

- Onglet « Historique » : transactions groupées par jour, avec un en-tête de jour collant et le total du jour. Dépenses et entrées se distinguent par la couleur et par le signe (− ou +).
- Filtres : période (aujourd'hui, 7 jours, mois, personnalisée), catégorie, type, mode de paiement, espace. Recherche par texte dans le motif.
- Toucher une ligne ouvre une feuille du bas avec tous les champs modifiables. L'enregistrement est immédiat. Les totaux et les graphiques se recalculent sans rechargement.
- Suppression : bouton dans la feuille, ou balayage de la ligne. Un bandeau « Supprimée · Annuler » reste affiché 5 secondes. Pas de fenêtre de confirmation pour cette action, car elle est réversible.
- Sélection multiple : changer la catégorie ou supprimer plusieurs lignes à la fois.
- Chaque transaction garde ses dates de création et de modification.

## 8. Budgets et alertes

- Budget mensuel global et budget mensuel par catégorie, modifiables à tout moment dans Réglages.
- Période : mois calendaire, réinitialisation le 1er. Seules les dépenses de l'espace personnel comptent. Les entrées ne comptent pas.
- Calcul local et immédiat, y compris pour les dépenses saisies hors ligne.
- Deux seuils : 80 % (attention) et 100 % (dépassé). Pour chaque budget et chaque mois, chaque seuil déclenche une seule alerte, même si la dépense est modifiée ensuite.
- Alerte immédiate dans l'application : bandeau discret sur l'accueil, et notification système si l'utilisateur a autorisé les notifications. Sur iPhone, les notifications ne fonctionnent que pour l'application installée sur l'écran d'accueil, avec iOS 16.4 ou plus.
- Email d'alerte : objet du type « Budget mensuel atteint à 80 % : il reste 300 000 GNF ». Contenu : montant dépensé, budget, reste, jours restants dans le mois, trois plus gros postes. Sans emoji.
- Hors ligne : l'alerte locale s'affiche tout de suite. L'email est mis en file et part à la reconnexion, avec la date réelle de déclenchement.
- Une alerte n'empêche jamais la saisie.

## 9. Tableau de bord, graphiques et optimisation

Accueil :

- Solde du mois de l'espace personnel (entrées moins dépenses), budget restant avec jauge, dépenses de la semaine, trois plus gros postes.
- Bandeau de synchronisation (section 14).

Graphiques, un par question, sur la période choisie :

1. Répartition par catégorie : anneau, avec montants et pourcentages dans la légende.
2. Dépenses par jour ou par semaine : barres, avec une ligne de moyenne.
3. Solde cumulé du mois : courbe, comparée au mois précédent.
4. Plus grosses dépenses : classement horizontal des dix plus grosses.
5. Dépenses par jour de la semaine.
6. Taux d'épargne : part des entrées non dépensées.

Règles de graphiques : pas de 3D, pas d'effet de rebond, valeurs exactes en GNF au toucher, tableau de remplacement pour les lecteurs d'écran, couleurs sobres et contrastées dans les trois thèmes.

Plus grosses dépenses : classement des postes et des motifs regroupés (motifs normalisés proches), sur 30 jours, 90 jours ou 12 mois, avec la part du total.

Optimisation :

- Règles locales, sans IA, toujours disponibles :
  - une catégorie qui dépasse son budget ou qui progresse d'au moins 20 % par rapport au mois précédent ;
  - une dépense anormale, supérieure à trois fois la médiane de sa catégorie ;
  - un achat répété : même motif plus de dix fois dans le mois.
- Chaque recommandation contient le fait, le chiffre, l'économie mensuelle estimée et une action. Exemple, avec 1 000 000 GNF d'entrées par mois : « Plaisir représente 32 % de vos entrées, contre une cible de 20 %. Ramener Plaisir à 20 % économise 120 000 GNF par mois. »
- Recommandations IA (en ligne seulement) : texte en français, ton neutre, fondé sur les agrégats et non sur le détail des transactions. Les réponses sont mises en cache.
- Aucune recommandation sans chiffre et sans action.

## 10. Assistant vocal et textuel

Accès : bouton micro dans l'en-tête, qui ouvre un panneau de conversation. Chaque réponse s'affiche en texte et peut être lue à voix haute (voix française, activable ou désactivable).

Entrée : voix ou texte.

- Reconnaissance vocale : moteur du navigateur en français (Web Speech API), quand il est disponible. Sinon, saisie texte. Une transcription serveur pourra être ajoutée en v2 si le moteur du navigateur ne suffit pas. Aucun audio n'est conservé.
- Hors connexion, la reconnaissance du navigateur peut ne pas fonctionner : la saisie texte doit alors être visible comme repli.
- Sur iPhone, la reconnaissance vocale de Safari dépend de la version d'iOS et peut être moins fiable dans l'application installée. Le repli texte est donc obligatoire, et il se teste sur iPhone.

Compréhension en deux étages :

1. Analyseur local (hors ligne, moins d'une seconde). Il reconnaît :
   - les montants en chiffres (25000, 25 000, 25k, 25 mille) et en lettres françaises (vingt-cinq mille, un million deux cent mille, cinq cents) ;
   - les dates (aujourd'hui, hier, avant-hier, ce matin) ;
   - le sens : « j'ai dépensé », « j'ai payé » donnent une dépense ; « j'ai reçu », « on m'a donné » donnent une entrée ;
   - le motif et la catégorie, selon la section 6.
2. IA (en ligne, via le routeur de la section 15) : appelée seulement si l'analyseur ne comprend pas, ou pour une question d'analyse libre, par exemple « pourquoi mes dépenses ont augmenté ce mois-ci ? ». Sa réponse doit suivre un schéma JSON validé. Si elle est invalide, l'application passe à l'analyseur local ou demande une reformulation.

Intentions à couvrir :

- ajouter une dépense ou une entrée ;
- modifier la dernière dépense, ou une dépense récente (montant, catégorie, motif) ;
- supprimer une dépense (confirmation obligatoire) ;
- consulter le solde, les dépenses du jour, de la semaine ou du mois, le total d'une catégorie, les plus grosses dépenses, le budget restant ;
- Mashia : enregistrer une vente ou une charge, consulter le chiffre d'affaires ou la marge du mois ;
- envoyer un reçu par email ;
- ouvrir un écran.

Règles de sécurité de la saisie vocale :

- Par défaut, l'assistant lit le résumé et attend un « oui » ou un toucher sur « Valider » avant d'enregistrer. Un réglage « Enregistrer directement » est disponible.
- Montant absent, ambigu ou inférieur à 1 000 GNF : question de confirmation (« Vous voulez dire 10 000 GNF ? »). Jamais de devinette silencieuse.
- Phrase non comprise : l'assistant propose deux ou trois formulations possibles et n'enregistre rien.
- Doublon : si une transaction identique existe (même montant, même motif, même minute), l'assistant demande confirmation.
- Réponses courtes, en français, sans emoji.

## 11. Reçus par email

- Une seule adresse de réception, dans le profil. Elle est facultative. Si elle manque, l'application la demande au moment de l'envoi.
- Actions : « Envoyer le reçu » sur une transaction, sur une vente Mashia, ou sur un récapitulatif de période (jour, semaine, mois, période personnalisée).
- Contenu du reçu : en-tête MyLittleWallet, numéro de reçu séquentiel (par exemple REC-20261202-0001), date et heure, motif, catégorie, mode de paiement, montant au format « 25 000 GNF ». Un récapitulatif affiche un tableau par catégorie et un total.
- Format : HTML lisible sur téléphone. Pièce jointe PDF en option, activable dans Réglages. Pas d'image lourde.
- Hors ligne : l'envoi est mis en file, avec le badge « En attente d'envoi ». Il part à la reconnexion. Le statut « Envoyé le … » reste visible.
- Échec : trois nouvelles tentatives espacées, puis signalement dans l'application, sans blocage.
- Récapitulatif mensuel automatique : désactivé par défaut, activable dans Réglages.
- Envoi via Brevo (section 20).

## 12. Projet Mashia

Espace : une bascule « Personnel | Mashia » en haut de l'accueil. Les totaux des deux espaces sont séparés.

Prélèvement de l'exploitant : argent retiré de la caisse Mashia pour un usage personnel. Il est enregistré comme transfert. Il ne compte ni en dépense, ni en charge, ni dans le bénéfice Mashia. Dans l'espace personnel, il compte comme entrée.

Saisies :

- Produit : nom, variante (parfum, format), prix de vente habituel, coût de revient unitaire. Le coût est calculé à partir des achats de matières quand c'est possible, sinon saisi.
- Vente : date, produit, quantité, prix unitaire réel (pré-rempli avec le prix habituel), client facultatif, mode de paiement, montant payé. Une vente dont le montant payé est inférieur au total est une vente à crédit.
- Achat de matière : date, nature (huile, soude, parfum, emballage, etc.), quantité, unité, prix total, fournisseur facultatif.
- Charge : date, nature (électricité, transport, emballage, location d'atelier, etc.), montant, récurrente ou non.

Calculs (formules exactes) :

- Chiffre d'affaires (CA) = somme de (quantité × prix unitaire réel) des ventes de la période.
- Coût des ventes = somme de (quantité × coût de revient unitaire figé à la date de vente).
- Marge brute = CA − coût des ventes.
- Taux de marge brute = marge brute ÷ CA × 100.
- Charges = somme des charges de la période.
- Bénéfice net de la période = marge brute − charges.
- Seuil de rentabilité = charges ÷ (marge brute ÷ CA), soit le CA minimal pour ne pas perdre d'argent. Non calculé si la marge brute est nulle.
- Créances clients = somme de (total de la vente − montant payé) pour les ventes à crédit.

Contrôle : 10 savons vendus 5 000 GNF l'unité, coût de revient de 2 000 GNF l'unité. Résultat attendu : CA 50 000 GNF, coût des ventes 20 000 GNF, marge brute 30 000 GNF, taux de marge 60 %.

Tri et classement :

- Par période : jour, semaine, mois, année, personnalisée.
- Produits classés par CA, par marge brute et par volume.
- Clients classés par CA et par créances.
- Charges classées par nature.
- Le chiffre d'affaires est toujours affiché en premier. Le bénéfice est présenté comme un résultat calculé, et non comme une somme encaissée.

Tableau de bord Mashia : quatre indicateurs (CA, marge brute, taux de marge, bénéfice net), CA par semaine (barres), marge par produit (barres horizontales), répartition des charges (anneau), liste des créances.

Stock : hors v1, inscrit en idée v2.

## 13. Google Sheets

Fichier : une feuille Google Sheets nommée « MyLittleWallet », avec les onglets Dépenses, Entrées, Mashia Ventes, Mashia Achats, Mashia Charges, Budgets et Synthèse.

- Chaque ligne porte un identifiant stable (colonne ID). Une réimportation ne crée jamais de doublon.
- Chaque ligne contient une colonne « Dernière synchro », écrite par l'application.
- L'onglet Synthèse calcule les totaux par catégorie et par mois avec des formules (SUMIFS), et non avec des valeurs figées. Les montants sont des nombres entiers, au format `#,##0 "GNF"`.
- Export manuel par bouton, et synchronisation automatique à chaque connexion quand Google Sheets est configuré.

Synchronisation (choix par défaut) :

- Accès par compte de service Google (API Google Sheets v4). L'utilisateur partage la feuille, en éditeur, avec l'adresse du compte de service. Aucune connexion Google n'est demandée à l'utilisateur.
- Sens application vers feuille : à chaque synchronisation. Les lignes nouvelles ou modifiées sont écrites.
- Sens feuille vers application : l'API ne donne pas de date de modification par ligne. L'application compare donc le contenu de chaque ligne à son empreinte (hash) de la dernière synchronisation. Une ligne différente est importée. Une ligne supprimée dans la feuille est proposée à la suppression dans l'application, après confirmation.
- Conflit : si une même ligne a été modifiée des deux côtés depuis la dernière synchronisation, rien n'est écrasé. L'application affiche les deux versions, et l'utilisateur choisit.
- Quotas : l'API Sheets limite le nombre de requêtes. Les écritures sont regroupées en lots, une requête par lot.
- Repli si Google Sheets n'est pas configuré : export d'un fichier .xlsx ou .csv, téléchargé ou envoyé par email, et import au même format. L'import vérifie les colonnes, affiche un aperçu (lignes nouvelles, modifiées, en conflit), puis demande validation.

## 14. Hors ligne et synchronisation

Principe : l'appareil est l'espace de travail, le serveur est la copie de sécurité, et Google Sheets est une vue synchronisée.

- Stockage local : toutes les données sont stockées sur l'appareil (IndexedDB). Hors ligne, tout fonctionne sauf l'envoi d'emails, l'assistant IA en ligne, la synchronisation Google Sheets, la transcription serveur et la reconnaissance vocale du navigateur, selon l'appareil.
- Coquille de l'application (HTML, CSS, JavaScript, icônes, polices système) mise en cache par un service worker. Les mises à jour sont versionnées.
- Persistance : l'application demande le stockage persistant (`navigator.storage.persist()`) dès le premier lancement, quand le navigateur le permet. Safari sur iPhone peut purger les données d'un site peu utilisé : la sauvegarde JSON et le rappel mensuel sont donc obligatoires, sur Android comme sur iPhone.
- File d'attente (outbox) : chaque écriture crée un événement persistant (création, modification, suppression, envoi d'email). Les événements partent dans l'ordre de création.
- Détection réelle : la file se vide quand un appel de contrôle vers le serveur réussit. L'indicateur « en ligne » du navigateur ne suffit pas.
- Idempotence : chaque événement porte un UUID. Le serveur ignore un événement déjà reçu.
- Relances : après 5 s, 15 s, 1 min, 5 min, 15 min, puis toutes les 15 min.
- Synchronisation en arrière-plan quand le navigateur la supporte (Background Sync). Sinon, à l'ouverture de l'application et au retour au premier plan.
- Indicateur discret en haut de l'accueil : « Enregistré sur cet appareil », « 3 éléments en attente de connexion », « Synchronisé à 14 h 32 ». Aucun message d'erreur bloquant.
- Conflit entre appareils (cas rare, prévu en v2) : le plus récent gagne, champ par champ, et le conflit est journalisé.
- Sauvegarde : export complet en fichier JSON dans Réglages, et import de ce fichier. Un rappel mensuel invite à sauvegarder.
- Volume : prévoir plusieurs années de données sans ralentissement. Index sur la date, la catégorie et l'espace.

## 15. Routeur de fournisseurs d'IA

- Un composant unique côté serveur. Le navigateur n'appelle jamais directement un fournisseur d'IA : les clés restent sur le serveur.
- Configuration déclarative (fichier JSON ou YAML). Pour chaque modèle : fournisseur, identifiant du modèle, nom de la variable de clé, capacités (texte, sortie JSON, français, transcription), limites (requêtes par minute, requêtes par jour, tokens par jour), coût (gratuit ou payant), priorité, activation.
- Adaptateurs prévus : Hugging Face Inference, Google Gemini, Groq, Mistral, OpenRouter, OpenAI, Anthropic. Ajouter un fournisseur revient à écrire un adaptateur et une entrée de configuration, sans modifier le reste du code.
- Choix automatique d'un modèle disponible :
  1. filtrer par capacité requise (par exemple sortie JSON) ;
  2. filtrer par gratuité si le réglage « gratuit uniquement » est actif (valeur par défaut) ;
  3. écarter les modèles en panne (disjoncteur ouvert) ou au quota épuisé ;
  4. trier par priorité, puis par latence moyenne observée.
- Quota dépassé (erreur 429 ou message de quota) : bascule immédiate vers le modèle suivant. Le modèle reste écarté jusqu'à la réinitialisation de son quota, ou une heure par défaut.
- Disjoncteur : trois échecs consécutifs écartent un modèle pendant 10 minutes. Un test de contrôle le remet ensuite en service.
- Contrôle de santé : toutes les 10 minutes, un appel léger aux seuls modèles mis à l'écart après des échecs (le quota gratuit reste pour l'usage réel).
- Cache : une requête identique (après normalisation) renvoie la réponse mise en cache pendant 24 heures.
- Sortie structurée : toute réponse doit respecter un schéma JSON. Sinon, nouvel essai avec un autre modèle, puis repli sur l'analyseur local.
- Repli final : si aucun modèle n'est disponible, l'application le dit simplement (« Assistant IA indisponible pour l'instant. La saisie reste possible. ») et continue de fonctionner.
- Journal technique : fournisseur, modèle, durée, statut, nombre de tokens. Aucun montant, motif ni nom dans le journal.
- Minimisation : les modèles ne reçoivent que ce qui est utile (montants, motifs, catégories, agrégats). Jamais le nom ni l'adresse email.
- Consignes système en français, avec interdiction explicite des emojis.
- Réglage utilisateur : « Automatique » (par défaut) ou un modèle précis.

## 16. Design, thèmes et langue

Thèmes :

- Blanc : fond blanc, cartes gris très clair, texte presque noir, accent bleu système.
- Rose : fond rose très pâle, cartes blanches légèrement teintées, accent rose framboise. Contraste du texte conforme à WCAG AA.
- Nuit : fond noir (ou très sombre), cartes gris foncé, texte blanc cassé, accent bleu système clair.
- Automatique : suit le réglage du téléphone.
- Le thème est appliqué avant le premier rendu, sans clignotement. Le changement de thème dure 250 ms.

Style Apple :

- Typographie système : `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`. Aucune police externe à charger, ce qui évite les décalages. Chiffres en `font-variant-numeric: tabular-nums` pour aligner les montants.
- Titres de grande taille en haut des écrans, qui se réduisent au défilement.
- Cartes arrondies (16 à 20 px), ombres très légères, séparateurs fins.
- Surfaces translucides (flou d'arrière-plan) pour la barre du bas et les feuilles.
- Feuilles du bas avec poignée, fermeture par glissement.
- Animations de 200 à 350 ms, avec une courbe de ressort douce, uniquement sur `transform` et `opacity`. Respect de `prefers-reduced-motion`.
- Retour haptique léger (`navigator.vibrate`) pour les actions principales, désactivable. Sur iPhone, cette API n'existe pas : la fonction est alors ignorée sans erreur.
- Barre du bas : Accueil, Historique, Mashia, Réglages. Le bouton « + » flottant ouvre la saisie. Le micro est dans l'en-tête.
- Icônes : un jeu SVG monochrome cohérent, de style SF Symbols (par exemple Lucide ou Phosphor, intégré au code). Aucune illustration de style dessin animé.
- Aucun emoji nulle part : interface, emails, reçus, réponses de l'IA, messages d'erreur.
- Dépenses et entrées se distinguent par la couleur et par le signe (− ou +), pour rester lisibles en niveaux de gris.

Langue et formats :

- Français uniquement, sans traduction prévue, y compris pour l'assistant et les emails.
- Montants : « 25 000 GNF », séparateur de milliers insécable, aucune décimale.
- Dates : « 2 déc. 2026 ». Heures sur 24 h.
- Accords et pluriels vérifiés. Pas d'anglicismes dans les libellés.

Accessibilité : cibles tactiles d'au moins 44 × 44 px, contraste WCAG AA, texte d'au moins 16 px dans les champs, navigation au clavier et compatibilité avec les lecteurs d'écran.

Onboarding (premier lancement, sans connexion) : quatre écrans au maximum.

1. Prénom (facultatif) et thème.
2. Adresse email pour les reçus et les alertes (facultatif).
3. Budget mensuel global.
4. Montants habituels (section 6), sautables.

Puis accueil directement.

## 17. Installation sur Android et iPhone

- Pas de Google Play. Installation depuis Chrome : ouvrir l'adresse, ouvrir le menu (trois points), puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».
- Manifeste web : nom « MyLittleWallet », nom court « Wallet », icônes 192, 512 et 512 maskable, `display: standalone`, orientation portrait, `lang: fr`, `start_url`. Couleurs de thème et de fond selon le thème blanc par défaut.
- Bouton « Installer l'application » dans Réglages quand le navigateur permet l'installation. Sinon, une page d'aide pas à pas.
- Installation sur iPhone : ouvrir l'adresse dans Safari (et non dans une autre application), toucher le bouton Partager, puis « Sur l'écran d'accueil ». Safari n'émet aucun événement d'installation : la page d'aide pas à pas est donc la seule voie sur iOS.
- Une fois installée, l'application s'ouvre sans barre d'adresse et fonctionne après une première ouverture avec réseau.
- Mise à jour : bandeau discret « Nouvelle version disponible » avec l'action « Actualiser ». Aucune perte de données.
- Microphone : nécessite HTTPS (GitHub Pages le fournit). L'autorisation est demandée au premier usage, avec une explication en français.
- Notifications : demandées seulement quand l'utilisateur active les alertes.
- Compatibilité : Android 8 et plus, Chrome récent ; iPhone avec iOS 16.4 et plus, Safari. Test obligatoire sur un téléphone Android d'entrée de gamme (3 Go de RAM ou moins), sur un téléphone Android récent, et sur un iPhone récent.

## 18. Hébergement

- Un seul dépôt GitHub public, avec les dossiers `web/` (application), `api/` (serveur), `docs/` et `.github/workflows/`. Un dépôt public ne doit contenir aucun secret.
- Application : GitHub Pages, déployée automatiquement par GitHub Actions à chaque mise à jour de la branche principale. Adresse en HTTPS.
- Serveur : Hugging Face Space en mode Docker, avec FastAPI. Les secrets sont saisis dans les paramètres du Space, jamais dans le dépôt.
- Le disque d'un Space gratuit est temporaire. Donc :
  - les données ne sont jamais stockées sur le disque du Space ;
  - la copie serveur des données va dans une base PostgreSQL gratuite externe (Neon ou Supabase, au choix du propriétaire) ;
  - la file d'envoi des emails et l'état de synchronisation sont stockés dans cette même base.
- Mise en veille : un Space gratuit se met en veille. Le premier appel peut prendre plusieurs secondes. L'application affiche « Service en réveil » de façon discrète et reste utilisable hors ligne.
- Fichier `.env.example` documenté, et `.gitignore` qui exclut `.env` et tous les fichiers de clés.
- CORS : seul le domaine GitHub Pages est autorisé.

## 19. Sécurité, confidentialité, performance

Sécurité :

- La protection repose sur le compte du propriétaire : un code à usage unique envoyé par email ouvre une session de 365 jours. L'application conserve le jeton de session sur l'appareil et l'envoie à chaque appel. Le serveur ne garde que son empreinte (hash). Un seul appareil principal en v1.
- Limites de débit sur l'IA, l'envoi d'emails et la synchronisation, pour éviter l'usage abusif et l'épuisement des quotas.
- Aucune clé dans le navigateur ni dans le dépôt.
- Aucun outil d'analyse tiers, aucun traceur, aucune publicité.
- Les journaux serveur ne contiennent ni montants, ni motifs, ni adresses email.
- Effacement : bouton « Effacer toutes les données » dans Réglages, avec proposition d'export préalable et double confirmation dans une feuille personnalisée.
- Chiffrement local par code PIN : hors v1, inscrit en idée v2.

Performance (mesurée sur un téléphone Android milieu de gamme avec Lighthouse mobile, et sur un iPhone récent, en 4G) :

- LCP inférieur à 2,5 s ; INP inférieur à 200 ms ; CLS égal à 0.
- Démarrage hors ligne inférieur à 1 s après la première installation.
- JavaScript initial inférieur à 250 Ko compressés.
- Aucun décalage de mise en page : dimensions réservées, squelettes de chargement, polices système.
- Navigation sans rechargement, avec état conservé (position de défilement, filtres).
- Listes de plus de 200 lignes virtualisées.
- Animations sur `transform` et `opacity` seulement, cible de 60 images par seconde.
- Pas de rebond élastique de la page entière (`overscroll-behavior: none` sur le corps, sauf zones prévues) ni de rafraîchissement par glissement involontaire.
- Hauteur d'écran avec `100dvh`. Zones de sécurité avec `env(safe-area-inset-*)`.
- Clavier virtuel : le champ actif reste visible (API `visualViewport`), sans saut de page. Champs à 16 px minimum, pour éviter le zoom automatique de Safari sur iPhone.
- Calculs lourds (agrégations sur plusieurs années) dans un Web Worker, dès qu'ils dépassent 50 ms.

## 20. Configuration à remplir à la fin

Le propriétaire du projet ajoute ces valeurs à la fin. Pendant le développement, l'agent crée :

- `.env.example` avec les noms ci-dessous ;
- `CONFIG.md` avec les étapes pour obtenir chaque valeur (y compris la création d'un compte de service Google Cloud gratuit pour Google Sheets, et d'une clé API Brevo) ;
- un script qui indique quelles variables manquent, sans jamais afficher leur valeur.

Variables :

- GitHub : nom du dépôt, adresse GitHub Pages. Un jeton seulement si le déploiement l'exige.
- Hugging Face : jeton d'accès, identifiant du Space.
- Fournisseurs d'IA, un emplacement par fournisseur (vide = désactivé) : HF_INFERENCE_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY.
- Base de données : DATABASE_URL (PostgreSQL externe).
- Google Sheets : GOOGLE_SHEET_ID (identifiant de la feuille), GOOGLE_SERVICE_ACCOUNT_JSON (contenu du fichier de clé du compte de service).
- Email, via Brevo : BREVO_API_KEY, EMAIL_FROM (adresse expéditrice validée dans Brevo).
- Sécurité : DEVICE_TOKEN_PEPPER (généré automatiquement par l'agent), ALLOWED_ORIGIN (adresse GitHub Pages).

Mode sans clés : l'application démarre et fonctionne avec l'analyseur local, la saisie, les budgets et les graphiques. Les fonctions IA, emails, Google Sheets et serveur affichent un état discret « non configuré ».

## 21. Phases de livraison

Chaque phase donne une version utilisable et testée.

- Phase 0, socle : monorepo, application installable, thèmes, navigation, stockage local, service worker, déploiement GitHub Pages.
- Phase 1, dépenses : saisie, catégories, suggestion (lexique et médiane), onboarding, revue et modification, suppression avec annulation, graphiques de base. Fonctionnement hors ligne complet.
- Phase 2, assistant local : analyseur de montants et de phrases, reconnaissance vocale du navigateur, confirmations, repli texte.
- Phase 3, budgets et analyse : budgets, alertes à 80 % et 100 % dans l'application, plus grosses dépenses, règles d'optimisation.
- Phase 4, serveur : API sur Hugging Face, file de synchronisation, jeton d'appareil, base externe, emails Brevo (alertes et reçus), routeur d'IA, assistant IA, recommandations IA.
- Phase 5, Mashia : produits, ventes, achats, charges, calculs, tableau de bord, reçus de vente.
- Phase 6, Google Sheets : export, synchronisation par compte de service, import, gestion des conflits.
- Phase 7, finitions : performance, accessibilité, tests sur téléphone Android puis sur iPhone, documentation, branchement des clés par le propriétaire.

## 22. Critères d'acceptation

Chaque critère se vérifie avant la livraison de la phase concernée.

1. Saisie hors ligne : couper le réseau, enregistrer « essence 20 000 ». La ligne apparaît tout de suite, avec le badge « En attente de connexion ». Rétablir le réseau : la ligne part une seule fois vers le serveur, sans doublon.
2. Suggestion : pour le motif « plein », avec un montant proche de la médiane Essence, la catégorie Essence est pré-sélectionnée sans action de l'utilisateur.
3. Correction : si l'utilisateur change trois fois la catégorie suggérée pour un même motif, la suggestion suivante pour ce motif a changé.
4. Vocal : « ajoute une dépense de vingt-cinq mille pour le riz » produit le résumé « 25 000 GNF, riz, Nourriture », à valider avant enregistrement.
5. Vocal ambigu : « dix » seul déclenche une question de confirmation, et non un enregistrement.
6. Budget : une dépense qui fait passer le budget de 79 % à 81 % affiche l'alerte à 80 % une seule fois et envoie un seul email. Une dépense supplémentaire le même mois n'envoie pas une nouvelle alerte à 80 %.
7. Reçu : l'email contient le montant au format « 25 000 GNF », le numéro de reçu, et aucun emoji.
8. Google Sheets : après export, les totaux de l'onglet Synthèse sont des formules qui donnent le bon résultat. Une modification de montant faite dans la feuille est importée à la synchronisation suivante, avec confirmation si la ligne a aussi été modifiée dans l'application.
9. Mashia : 10 ventes de 5 000 GNF avec un coût de revient de 2 000 GNF donnent un CA de 50 000 GNF, un coût des ventes de 20 000 GNF, une marge brute de 30 000 GNF et un taux de marge de 60 %.
10. Thèmes : passage entre blanc, rose, nuit et automatique sans rechargement de la page. Le choix est conservé après fermeture de l'application.
11. Installation : sur Android Chrome et sur iPhone Safari, l'application ajoutée à l'écran d'accueil s'ouvre en plein écran, sans barre d'adresse, avec le thème choisi.
12. Fluidité : aucun décalage visible en parcourant l'historique, en ouvrant le clavier, en changeant d'écran ou de thème. Les mesures de la section 19 sont respectées.
13. Sécurité : une requête sans jeton d'appareil valide est refusée. Aucune clé n'apparaît dans le code livré ni dans les réponses vues par le navigateur.
14. Mode sans clés : l'application fonctionne entièrement, sauf les fonctions qui dépendent d'un service externe, qui affichent un état discret.
15. Vitesse : test chronométré sur téléphone, hors ligne. Du toucher sur « + » à l'enregistrement, une dépense simple (montant, motif, catégorie suggérée) prend moins de 5 secondes.

## 23. Choix par défaut et points à confirmer

Choix par défaut appliqués :

1. Application sur GitHub Pages, dépôt public ; serveur sur Hugging Face Space (Docker, FastAPI).
2. Copie serveur des données dans une base PostgreSQL gratuite externe (Neon ou Supabase).
3. Google Sheets : synchronisation par compte de service, feuille partagée avec ce compte. Repli : import et export de fichiers .xlsx ou .csv.
4. Email : Brevo, API transactionnelle.
5. Un seul appareil principal en v1.
6. Français uniquement et GNF uniquement en v1.
7. Stock Mashia hors v1.
8. Modèles d'IA gratuits par défaut ; un modèle payant seulement si l'utilisateur l'active.
9. Sauvegarde JSON manuelle, avec rappel mensuel.
10. Aucune donnée personnelle dans les journaux.
11. Tests principaux sur Android (Chrome) ; vérification complémentaire sur iPhone (Safari).

Confirmé par le propriétaire :

- Nom du projet : « Mashia ».
- Français uniquement.
- Google Sheets, et non Excel ni OneDrive.
- Brevo pour les emails.
- Dépôt GitHub public.
- Tests sur Android, avec essai complémentaire sur iPhone (Apple).

Reste à fournir :

- Modèle et version d'Android des téléphones de test ; modèle et version d'iOS de l'iPhone, si disponible.
- Toutes les clés et connexions de la section 20, à la fin du projet.
