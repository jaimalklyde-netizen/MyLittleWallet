import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { db, type OperationSpace, type QuantityUnit, type Transaction } from '../../db';
import { localDate } from '../../format';
import {
  learnFromChoice,
  createTransaction,
  restoreTransaction,
  setTransactionLocation,
  softDeleteTransaction,
  updateTransaction,
  type TransactionLocation,
} from '../../lib/transactions';
import { getPosition, GEO_MESSAGES, GeoError, locateIfConsented } from '../../lib/geo';
import { categoriesOfSpace, defaultKindOf, motifsFor, operationSpaceOf, spaceInfo } from '../../lib/spaces';
import { suggestCategories } from '../../lib/suggest';
import { priceAdvice } from '../../lib/unitPrice';
import { formatGNF } from '../../format';
import { Icon } from '../../ui/Icon';
import { Numpad } from '../../ui/Numpad';
import { useToast } from '../../ui/Toast';
import { ReceiptPanel } from './ReceiptPanel';

const NBSP = ' ';
const MAX_DIGITS = 10;
const CONFIRM_BELOW = 1000;

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP) || '0';
}

function yesterday(): string {
  return localDate(new Date(Date.now() - 86_400_000));
}

// Formulaire de saisie et de modification (feuille du bas). Le pavé numérique est à l'écran : pas de clavier natif.
// Une saisie d'espace (investissement, épargne, dette) utilise les libellés et catégories de cet espace.
export function ExpenseForm({
  transaction,
  space: requestedSpace,
  onDone,
}: {
  transaction?: Transaction;
  /** Espace d'une nouvelle opération (personnel par défaut). Une modification garde l'espace enregistré. */
  space?: OperationSpace;
  onDone: () => void;
}) {
  const editing = Boolean(transaction);
  const space: OperationSpace = transaction ? operationSpaceOf(transaction.space) : (requestedSpace ?? 'personnel');
  const info = spaceInfo(space);
  const toast = useToast();

  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const history = useLiveQuery(() => db.transactions.toArray(), [], []);
  const lexicon = useLiveQuery(() => db.lexicon.toArray(), [], []);

  const [type, setType] = useState<'depense' | 'entree'>(
    transaction ? (transaction.type === 'entree' ? 'entree' : 'depense') : defaultKindOf(space),
  );
  const [digits, setDigits] = useState(transaction ? String(transaction.amount) : '');
  const [motif, setMotif] = useState(transaction?.motif ?? '');
  const [chosenCategory, setChosenCategory] = useState<string | undefined>(transaction?.categoryId);
  const [chosenPayment, setChosenPayment] = useState<string | undefined>(transaction?.paymentMode);
  const [date, setDate] = useState(transaction?.date ?? localDate());
  // Quantité entière (pièces ou grammes) : sert à comparer le prix à celui des mêmes achats.
  const [quantityDigits, setQuantityDigits] = useState(transaction?.quantity ? String(transaction.quantity) : '');
  const [unit, setUnit] = useState<QuantityUnit>(transaction?.unit ?? 'unite');
  const [confirmedSmall, setConfirmedSmall] = useState(false);
  const [busy, setBusy] = useState(false);
  // Changer d'espace dans la feuille ne change que le type et la catégorie : montant et motif sont gardés.
  const firstSpace = useRef(space);
  useEffect(() => {
    if (firstSpace.current === space) return;
    firstSpace.current = space;
    setType(defaultKindOf(space));
    setChosenCategory(undefined);
  }, [space]);
  // Deux étapes tenant dans l'écran : l'essentiel, puis les options secondaires (bouton Retour pour revenir).
  const [step, setStep] = useState<'main' | 'options'>('main');
  // Position : celle déjà enregistrée (modification), ou celle captée avant l'enregistrement (création).
  const [location, setLocation] = useState<TransactionLocation | undefined>(undefined);
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState('');
  // Photo de reçu choisie (enregistrée sur l'appareil avec l'opération).
  const [receipt, setReceipt] = useState<File | null>(null);
  const savedReceipt = useLiveQuery(() => (transaction ? db.receipts.get(transaction.id) : undefined), [transaction?.id]);
  const stored = useLiveQuery(() => (transaction ? db.transactions.get(transaction.id) : undefined), [transaction?.id], undefined);
  const storedLocation: TransactionLocation | undefined =
    stored?.lat !== undefined && stored?.lon !== undefined
      ? { lat: stored.lat, lon: stored.lon, accuracy: stored.geoAccuracy ?? 0 }
      : undefined;
  const shownLocation = location ?? storedLocation;

  const amount = Number(digits || '0');
  const quantity = Number(quantityDigits || '0');
  const needsConfirm = amount > 0 && amount < CONFIRM_BELOW && !confirmedSmall;
  const payment = chosenPayment ?? profile?.lastPaymentMode ?? '';

  // Catégories de l'espace. Apprentissage des motifs et montants habituels : seulement pour le personnel.
  const spaceCategories = categoriesOfSpace(categories, space);
  const suggestion = useMemo(
    () =>
      suggestCategories(motif, amount, type, {
        categories: spaceCategories,
        transactions: history,
        personalLexicon: space === 'personnel' ? lexicon : [],
        typicalAmounts: space === 'personnel' ? (profile?.typicalAmounts ?? {}) : {},
        today: localDate(),
      }),
    [motif, amount, type, categories, space, history, lexicon, profile],
  );

  // Conseil de prix : calculé à partir de la saisie en cours (montant, quantité, unité, motif).
  const advice = useMemo(
    () =>
      type === 'depense' && history.length > 0
        ? priceAdvice(
            {
              id: transaction?.id ?? 'nouvelle',
              type,
              amount,
              motif: motif.trim() || (categories.find((c) => c.id === chosenCategory)?.name ?? ''),
              quantity: quantity > 0 ? quantity : undefined,
              unit: quantity > 0 ? unit : undefined,
            },
            history,
          )
        : undefined,
    [type, amount, motif, quantity, unit, history, transaction?.id, categories, chosenCategory],
  );

  const kindCategories = spaceCategories.filter((c) => c.active && c.kind === type);
  const categoryName = (id?: string) => categories.find((c) => c.id === id)?.name ?? 'Autre';
  // Choix explicite de l'utilisateur, sinon catégorie pré-sélectionnée, sinon première suggestion.
  const effectiveCategory = chosenCategory ?? suggestion.preselect ?? suggestion.items[0];
  const canSave = amount > 0 && !needsConfirm && Boolean(effectiveCategory) && !busy;
  const motifChoices = motifsFor(effectiveCategory, categories);

  function changeQuantity(next: string) {
    setQuantityDigits(next.replace(/\D/g, '').replace(/^0+/, '').slice(0, 9));
  }

  function changeDigits(next: string) {
    setDigits(next.replace(/^0+/, '').slice(0, MAX_DIGITS));
    setConfirmedSmall(false);
  }

  function resetForNext() {
    setDigits('');
    setMotif('');
    setQuantityDigits('');
    setChosenCategory(undefined);
    setConfirmedSmall(false);
    setLocation(undefined);
    setGeoMessage('');
  }

  // Localisation à la demande. Sur une opération existante, la position est enregistrée tout de suite.
  async function locateNow() {
    setLocating(true);
    setGeoMessage('');
    try {
      const found = await getPosition();
      if (transaction) await setTransactionLocation(transaction.id, found);
      else setLocation(found);
      // Succès : la ligne « Position enregistrée » s'affiche déjà sous le bouton ; pas de second message.
      setGeoMessage('');
    } catch (error) {
      setGeoMessage(GEO_MESSAGES[error instanceof GeoError ? error.reason : 'unavailable']);
    } finally {
      setLocating(false);
    }
  }

  async function save(keepOpen: boolean) {
    if (!canSave || !effectiveCategory) return;
    setBusy(true);
    try {
      const label = motif.trim() || categoryName(effectiveCategory);
      if (transaction) {
        await updateTransaction(transaction.id, {
          type,
          amount,
          motif: label,
          categoryId: effectiveCategory,
          date,
          paymentMode: payment || undefined,
          quantity: quantity > 0 ? quantity : undefined,
          unit: quantity > 0 ? unit : undefined,
        });
        if (receipt) await db.receipts.put({ id: transaction.id, blob: receipt, createdAt: new Date().toISOString() });
        toast.show({ message: 'Modifications enregistrées' });
        onDone();
        return;
      }
      const id = await createTransaction({
        type,
        amount,
        motif: label,
        categoryId: effectiveCategory,
        date,
        paymentMode: payment || undefined,
        location,
        space,
        quantity: quantity > 0 ? quantity : undefined,
        unit: quantity > 0 ? unit : undefined,
      });
      if (receipt) {
        await db.receipts.put({ id, blob: receipt, createdAt: new Date().toISOString() });
        setReceipt(null);
      }
      // Sans position captée ici : localisation automatique si l'utilisateur l'a acceptée, en arrière-plan.
      if (!location) void locateIfConsented(id);
      if (space === 'personnel' && motif.trim()) await learnFromChoice(motif, effectiveCategory, suggestion.items[0]);
      toast.show({
        message:
          space !== 'personnel' ? 'Opération enregistrée' : type === 'entree' ? 'Entrée enregistrée' : 'Dépense enregistrée',
      });
      if (keepOpen) resetForNext();
      else onDone();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!transaction) return;
    const id = transaction.id;
    await softDeleteTransaction(id);
    toast.show({
      message: 'Mouvement supprimé',
      actionLabel: 'Annuler',
      duration: 5000,
      onAction: () => void restoreTransaction(id),
    });
    onDone();
  }

  return (
    <div className={space === 'personnel' ? 'form' : 'form form-compact'}>
      <div className="form-body">
      {step === 'main' && (
      <>
      <div className="segmented segmented-two" role="group" aria-label="Type de mouvement">
        <button type="button" aria-pressed={type === 'depense'} onClick={() => { setType('depense'); setChosenCategory(undefined); }}>
          {info.outLabel}
        </button>
        <button type="button" aria-pressed={type === 'entree'} onClick={() => { setType('entree'); setChosenCategory(undefined); }}>
          {info.inLabel}
        </button>
      </div>

      <div className="amount" aria-live="polite">
        <span className="num amount-value">{groupDigits(digits)}</span>
        <span className="amount-unit">GNF</span>
      </div>

      {needsConfirm && (
        <div className="notice" role="alert">
          <span>Montant inférieur à 1 000 GNF.</span>
          <button type="button" className="link-button" onClick={() => setConfirmedSmall(true)}>
            Confirmer ce montant
          </button>
        </div>
      )}

      <Numpad
        onDigit={(key) => changeDigits(digits + key)}
        onBackspace={() => changeDigits(digits.slice(0, -1))}
      />

      <label className="field">
        <span>Motif</span>
        <input
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          maxLength={80}
          placeholder={space === 'personnel' ? 'Ex. riz, taxi, crédit' : 'Motif de l’opération'}
          autoComplete="off"
        />
      </label>

      {motifChoices.length > 0 && (
        <div className="chips" role="group" aria-label="Motifs proposés">
          {/* Hors personnel, deux suggestions au plus, sur une seule ligne : la saisie principale tient sans défilement sur 360 × 740. */}
          {(space === 'personnel' ? motifChoices : motifChoices.slice(0, 2)).map((choice) => (
            <button key={choice} type="button" className="chip" aria-pressed={motif === choice} onClick={() => setMotif(choice)}>
              {choice}
            </button>
          ))}
        </div>
      )}

      </>
      )}

      {step === 'main' && (
        <button
          type="button"
          className="more-options-link"
          onClick={(event) => {
            setStep('options');
            // L'étape s'ouvre en haut de la zone de saisie (titre et Retour visibles).
            event.currentTarget.closest('.form-body')?.scrollTo({ top: 0 });
          }}
        >
          <span>Plus d’options</span>
          <span aria-hidden="true">›</span>
        </button>
      )}

      {step === 'options' && (
      <div className="options-step">
        <div className="step-head">
          <button type="button" className="link-button" onClick={() => setStep('main')}>
            ‹ Retour
          </button>
          <h3 className="step-title">Plus d’options</h3>
        </div>
      <div className="quantity-row">
        <label className="field">
          <span>Quantité</span>
          <input
            inputMode="numeric"
            value={quantityDigits}
            onChange={(e) => changeQuantity(e.target.value)}
            placeholder="Ex. 2 ou 500"
            maxLength={9}
            autoComplete="off"
          />
        </label>
        <div className="field">
          <span>Unité</span>
          <div className="segmented segmented-two" role="group" aria-label="Unité de la quantité">
            <button type="button" aria-pressed={unit === 'unite'} onClick={() => setUnit('unite')}>
              Pièces
            </button>
            <button type="button" aria-pressed={unit === 'g'} onClick={() => setUnit('g')}>
              Grammes
            </button>
          </div>
        </div>
      </div>
      {advice && (
        <p className="tip-line" role="status">
          {advice.kind === 'cheaper' && <span className="tip-saving">Économie possible : {formatGNF(advice.saving)}. </span>}
          {advice.text}
        </p>
      )}

      <label className="field">
        <span>Autre catégorie</span>
        <select value={effectiveCategory ?? ''} onChange={(e) => setChosenCategory(e.target.value)}>
          {kindCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>

      {/* Paiement et date en pleine largeur, l'un sous l'autre : le champ date natif est trop large pour une demi-colonne. */}
      <label className="field">
        <span>Paiement</span>
        <select value={payment} onChange={(e) => setChosenPayment(e.target.value)}>
          <option value="">Non précisé</option>
          {(profile?.paymentModes ?? []).map((mode) => (
            <option key={mode} value={mode}>
              {mode}
            </option>
          ))}
        </select>
      </label>
      <div className="field">
        <span>Date</span>
        <div className="chips">
          <button type="button" className="chip" aria-pressed={date === localDate()} onClick={() => setDate(localDate())}>
            Aujourd'hui
          </button>
          <button type="button" className="chip" aria-pressed={date === yesterday()} onClick={() => setDate(yesterday())}>
            Hier
          </button>
        </div>
        <input
          type="date"
          className="date-input"
          aria-label="Choisir une autre date"
          value={date}
          onChange={(e) => {
            if (e.target.value) setDate(e.target.value);
          }}
        />
      </div>

      <div className="field">
        <span>Photo du reçu</span>
        <label className="chip file-chip">
          {receipt ? `Reçu : ${receipt.name}` : savedReceipt ? 'Remplacer la photo du reçu' : 'Ajouter une photo du reçu'}
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => setReceipt(e.target.files?.[0] ?? null)} />
        </label>
        {savedReceipt && !receipt && <ReceiptPreview blob={savedReceipt.blob} />}
        <p className="muted small">La photo reste sur ce téléphone seulement (pas dans la copie en ligne).</p>
      </div>

      <div className="field">
        <span>Position de l’opération</span>
        <div className="chips">
          <button type="button" className="chip" disabled={locating} onClick={() => void locateNow()}>
            {locating ? 'Localisation…' : shownLocation ? 'Mettre à jour la position' : 'Localiser cette opération'}
          </button>
        </div>
        {shownLocation && <p className="muted small">Position enregistrée, précision environ {shownLocation.accuracy} m.</p>}
        {!shownLocation && !profile?.locationConsent && (
          <p className="muted small">Localisation automatique désactivée : vous pouvez l’activer dans les réglages.</p>
        )}
        {geoMessage && (
          <p className="muted small" role="status">
            {geoMessage}
          </p>
        )}
      </div>

      {transaction && <ReceiptPanel transactionId={transaction.id} />}
      </div>
      )}
      </div>

      <div className="form-footer">
        <button type="button" className="btn-primary" disabled={!canSave} onClick={() => void save(false)}>
          {editing ? 'Enregistrer les modifications' : 'Enregistrer'}
        </button>
        {!editing && (
          <button type="button" className="btn-secondary" disabled={!canSave} onClick={() => void save(true)}>
            Enregistrer et ajouter une autre
          </button>
        )}
        {editing && (
          <button type="button" className="btn-danger" onClick={() => void remove()}>
            <Icon name="trash" size={18} />
            <span>Supprimer</span>
          </button>
        )}
      </div>
    </div>
  );
}

// Aperçu d'un reçu enregistré : adresse temporaire libérée à la fermeture.
function ReceiptPreview({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? <img className="receipt-preview" src={url} alt="Reçu de l’opération" /> : null;
}
