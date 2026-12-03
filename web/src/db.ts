import Dexie, { type EntityTable } from 'dexie';

// Données locales de l'appareil (IndexedDB). Source de travail de l'application.
// Montants : entiers en GNF. Dates : AAAA-MM-JJ (heure locale). Identifiants : UUID générés sur l'appareil.

export type Space = 'personnel' | 'mashia';
export type TxType = 'depense' | 'entree' | 'transfert';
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
  /** Assistant : enregistrer sans validation (défaut : non, une validation est demandée). */
  assistantAutoSave?: boolean;
  /** Jeton d'appareil (256 bits, base64url) : généré sur l'appareil, envoyé à chaque appel serveur. */
  deviceToken?: string;
  /** Vrai une fois l'appareil enregistré auprès du serveur. */
  deviceRegistered?: boolean;
  /** Dernière synchronisation réussie (ISO). */
  lastSyncAt?: string;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  kind: 'depense' | 'entree';
  active: boolean;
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
  entity: 'transaction' | 'budget' | 'email' | 'mashia';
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
}

export interface Budget {
  id: string;
  categoryId?: string;
  amount: number;
}

/** Alerte de budget : une par budget, par mois et par seuil (id déterministe, voir lib/budgets.ts). */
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

class MyLittleWalletDB extends Dexie {
  profile!: EntityTable<Profile, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  transactions!: EntityTable<Transaction, 'id'>;
  outbox!: EntityTable<OutboxEvent, 'seq'>;
  lexicon!: EntityTable<LexiconEntry, 'key'>;
  budgets!: EntityTable<Budget, 'id'>;
  budgetAlerts!: EntityTable<BudgetAlert, 'id'>;
  mashiaProducts!: EntityTable<MashiaProduct, 'id'>;
  mashiaSales!: EntityTable<MashiaSale, 'id'>;
  mashiaPurchases!: EntityTable<MashiaPurchase, 'id'>;
  mashiaCharges!: EntityTable<MashiaCharge, 'id'>;
  mashiaWithdrawals!: EntityTable<MashiaWithdrawal, 'id'>;

  constructor() {
    super('mylittlewallet');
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
  }
}

export const db = new MyLittleWalletDB();
