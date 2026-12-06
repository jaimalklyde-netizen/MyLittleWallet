import Dexie, { type EntityTable } from 'dexie';

// Données locales de l'appareil (IndexedDB). Source de travail de l'application.
// Montants : entiers en GNF. Dates : AAAA-MM-JJ (heure locale). Identifiants : UUID générés sur l'appareil.

/** Espaces de saisie du compte personnel (accueil, glissement horizontal). */
export type OperationSpace = 'personnel' | 'investissement' | 'epargne' | 'dette';
/** Espace d'une opération : un des espaces personnels, ou Mashia (données propres, voir mashia*). */
export type Space = OperationSpace | 'mashia';
export type TxType = 'depense' | 'entree' | 'transfert';
/** Espace et sens retenus pour un motif après une correction de l'assistant. */
export interface LearnedSpace {
  space: OperationSpace;
  sense: 'depense' | 'entree';
}
/** Unité d'une quantité : pièces (entier) ou grammes (entier). Sert à comparer les prix au même achat. */
export type QuantityUnit = 'unite' | 'g';
export type SyncStatus = 'local' | 'pending' | 'synced' | 'error';

export interface Profile {
  id: 'me';
  firstName?: string;
  email?: string;
  monthlyBudget?: number;
  /** Alerte sur les dépenses rapportées aux entrées du mois : pourcentage choisi (absent = désactivée). */
  alertPercent?: number;
  /** Notifications push activées sur cet appareil (abonnement enregistré sur le serveur). */
  pushEnabled?: boolean;
  paymentModes: string[];
  lastPaymentMode?: string;
  onboardingDone: boolean;
  /** Montants habituels saisis à l'onboarding, par catégorie (médianes de départ). */
  typicalAmounts: Record<string, number>;
  /** Assistant : lire les réponses à voix haute (défaut : non). */
  assistantSpeak?: boolean;
  /** Assistant : surnom donné par l'utilisateur (« appelle-moi … »). Absent : formules tournantes. */
  assistantNickname?: string;
  /** Assistant : mots appris des corrections de l'utilisateur, par motif normalisé : sens, et espace avec son sens. */
  assistantLearned?: { senses: Record<string, 'depense' | 'entree'>; spaces?: Record<string, LearnedSpace> };
  /** Finances : récurrences, objectifs d'épargne, plan de dette, soldes réels des portefeuilles (synchronisé). */
  finance?: import('./lib/finance').FinanceSettings;
  /** Envoi complet fait pour cet appareil (voir lib/sync/fullUpload.ts). */
  fullUploadDone?: boolean;
  /** Jour (AAAA-MM-JJ, heure locale) de la dernière envoi complet automatique. Local seulement. */
  lastFullSyncDay?: string;
  /** Prénom proposé par l'IA à partir de la partie de l'adresse avant « @ », et l'adresse concernée. Local seulement. */
  suggestedName?: string;
  suggestedFor?: string;
  /** Assistant : enregistrer sans validation (défaut : non, une validation est demandée). */
  assistantAutoSave?: boolean;
  /** Compte : adresse de connexion et session (jeton de 256 bits, gardé ici, jamais affiché). */
  accountEmail?: string;
  sessionToken?: string;
  /** Localisation des opérations : consentement donné à la création du compte ou plus tard. */
  locationConsent?: boolean;
  /** Visite guidée : terminée, ou ne plus afficher. */
  tourDone?: boolean;
  tourHidden?: boolean;
  /** Reprise des mouvements d'avant la file d'envoi : faite une fois (lib/sync/legacy.ts). */
  legacyOutboxDone?: boolean;
  /** Réglages synchronisés : empreinte de la dernière version connue du serveur, et sa date. */
  settingsHash?: string;
  settingsUpdatedAt?: string;
  /** Dernière lecture complète du serveur (ISO). */
  lastPullAt?: string;
  /** Dernière synchronisation réussie (ISO). */
  lastSyncAt?: string;
  /** Ancien jeton d'appareil (v1) : plus utilisé par cette version. */
  deviceToken?: string;
  deviceRegistered?: boolean;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  kind: 'depense' | 'entree';
  active: boolean;
  /** Espace de la catégorie (absent = personnel). */
  space?: OperationSpace;
  /** Motifs prédéfinis proposés à la saisie (ex. « Versement », « Retrait »). */
  motifs?: string[];
}

export interface Transaction {
  id: string;
  type: TxType;
  amount: number;
  motif: string;
  categoryId?: string;
  date: string;
  time: string;
  paymentMode?: string;
  note?: string;
  space: Space;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  syncStatus: SyncStatus;
  receiptSent: boolean;
  /** Reçu par email : identifiant du job serveur, et état connu (file, envoyé, échec, non configuré). */
  receiptJobId?: string;
  receiptStatus?: 'queued' | 'sent' | 'failed' | 'disabled';
  receiptSentAt?: string;
  /** Position au moment de la saisie (avec le consentement de l'utilisateur). */
  lat?: number;
  lon?: number;
  geoAccuracy?: number;
  /** Quantité achetée (entier, pièces ou grammes) et son unité. Absentes : pas de comparaison de prix. */
  quantity?: number;
  unit?: QuantityUnit;
}

/** Produit Mashia : prix habituel et coût de revient unitaire (saisi, en GNF entiers). */
export interface MashiaProduct {
  id: string;
  name: string;
  /** Variante : parfum ou format. */
  variant?: string;
  usualPrice: number;
  unitCost: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Vente Mashia. Le coût de revient est figé au moment de la vente (cahier, section 12) :
 * une modification ultérieure du produit ne change pas le passé.
 */
export interface MashiaSale {
  id: string;
  date: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  client?: string;
  paymentMode?: string;
  /** Montant payé. Inférieur au total : vente à crédit. */
  amountPaid: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  receiptJobId?: string;
  receiptStatus?: 'queued' | 'sent' | 'failed' | 'disabled';
  receiptSentAt?: string;
}

export interface MashiaPurchase {
  id: string;
  date: string;
  nature: string;
  quantity: number;
  unit: string;
  totalPrice: number;
  supplier?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface MashiaCharge {
  id: string;
  date: string;
  nature: string;
  amount: number;
  recurring: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

/** Prélèvement de l'exploitant : transfert côté Mashia, entrée côté personnel (cahier, section 12). */
export interface MashiaWithdrawal {
  id: string;
  date: string;
  amount: number;
  note?: string;
  /** Identifiant de l'entrée créée dans l'espace personnel. */
  personalTransactionId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

/** Événement de la file d'envoi. Même forme que le serveur : entity et operation sont lus tels quels. */
export interface OutboxEvent {
  seq?: number;
  id: string;
  entity: 'transaction' | 'budget' | 'email' | 'mashia' | 'record';
  operation: 'create' | 'update' | 'delete' | 'upsert' | 'send';
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  status: 'pending' | 'sent' | 'failed';
}

export interface LexiconEntry {
  key: string;
  categoryId: string;
  uses: number;
  corrections: number;
  /** Dernière modification (ISO) : la version la plus récente gagne à la synchronisation. */
  updatedAt?: string;
}

export interface Budget {
  id: string;
  categoryId?: string;
  amount: number;
  /** Dernière modification (ISO) : une suppression distante plus récente que cette version la retire. */
  updatedAt?: string;
}

/** Alerte de budget : une par budget, par mois, par seuil et par franchissement (id déterministe, voir lib/budgets.ts). */
export interface BudgetAlert {
  id: string;
  budgetId: string;
  month: string;
  /** Seuil atteint, en pourcentage (80 et 100 pour un budget par catégorie ; pourcentage choisi pour les entrées). */
  threshold: number;
  triggeredAt: string;
  /** Base de calcul : « income » = dépenses rapportées aux entrées du mois ; absent = montant du budget. */
  basis?: 'income' | 'budget';
  /** Dépense du budget au moment de l'alerte, en GNF. */
  spent: number;
  /** Montant du budget au moment de l'alerte, en GNF. */
  budget: number;
  /** Libellé affiché : « Budget mensuel » ou « Budget Nourriture ». */
  label: string;
}

/** Dernier état connu d'un seuil : au-dessus ou non. Un nouveau dépassement (après une baisse) redéclenche l'alerte. */
export interface AlertState {
  /** Clé : budget, mois et seuil. */
  key: string;
  above: boolean;
  updatedAt?: string;
}

/** Message de la conversation avec l'assistant (historique copiable et écoutable). */
/** Photo de reçu rattachée à une opération (id = identifiant de l'opération). Locale. */
export interface ReceiptPhoto {
  id: string;
  blob: Blob;
  createdAt: string;
}

export interface AssistantMessage {
  seq?: number;
  /** Identifiant stable, commun à tous les appareils du compte (absent sur les messages antérieurs à la version 4). */
  uid?: string;
  conversation: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

// Schéma local. Règle : une nouvelle version n'efface jamais de données ; elle ajoute des champs ou des index,
// et ses fonctions de mise à niveau ne suppriment que ce qu'elles remplacent à l'identique.
export class MyLittleWalletDB extends Dexie {
  profile!: EntityTable<Profile, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  transactions!: EntityTable<Transaction, 'id'>;
  outbox!: EntityTable<OutboxEvent, 'seq'>;
  lexicon!: EntityTable<LexiconEntry, 'key'>;
  budgets!: EntityTable<Budget, 'id'>;
  budgetAlerts!: EntityTable<BudgetAlert, 'id'>;
  alertStates!: EntityTable<AlertState, 'key'>;
  mashiaProducts!: EntityTable<MashiaProduct, 'id'>;
  mashiaSales!: EntityTable<MashiaSale, 'id'>;
  mashiaPurchases!: EntityTable<MashiaPurchase, 'id'>;
  mashiaCharges!: EntityTable<MashiaCharge, 'id'>;
  mashiaWithdrawals!: EntityTable<MashiaWithdrawal, 'id'>;
  assistantMessages!: EntityTable<AssistantMessage, 'seq'>;
  receipts!: EntityTable<ReceiptPhoto, 'id'>;

  constructor(name = 'mylittlewallet') {
    super(name);
    this.version(1).stores({
      profile: 'id',
      categories: 'id, kind, active',
      transactions: 'id, date, space, categoryId, type, deletedAt, syncStatus',
      outbox: '++seq, id, status, createdAt',
      lexicon: 'key, categoryId',
      budgets: 'id, categoryId',
      budgetAlerts: 'id, budgetId, month',
    });
    // Phase 5 : projet Mashia (tables propres, la table transactions reste celle de l'espace personnel).
    this.version(2).stores({
      mashiaProducts: 'id, active',
      mashiaSales: 'id, date, productId, deletedAt',
      mashiaPurchases: 'id, date, deletedAt',
      mashiaCharges: 'id, date, deletedAt',
      mashiaWithdrawals: 'id, date, deletedAt',
    });
    // Comptes et espaces : catégories par espace, historique de l'assistant, état des seuils d'alerte.
    this.version(3)
      .stores({
        categories: 'id, kind, active, space',
        alertStates: 'key',
        assistantMessages: '++seq, conversation, createdAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table('categories')
          .toCollection()
          .modify((category: Category) => {
            if (!category.space) category.space = 'personnel';
          });
      });
    // Copies par compte : identifiant stable des messages de l'assistant (index « uid »). Rien n'est supprimé.
    this.version(4)
      .stores({
        assistantMessages: '++seq, conversation, createdAt, uid',
      })
      .upgrade(async (tx) => {
        await tx
          .table('assistantMessages')
          .toCollection()
          .modify((message: AssistantMessage) => {
            if (!message.uid) message.uid = crypto.randomUUID();
          });
      });
    // Photos de reçus : gardées sur l'appareil seulement (trop lourdes pour la synchro).
    this.version(5).stores({ receipts: 'id' });
  }
}

export const db = new MyLittleWalletDB();
