import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db, type Transaction } from '../../db';
import { localDate } from '../../format';
import { learnFromChoice, createTransaction, restoreTransaction, softDeleteTransaction, updateTransaction } from '../../lib/transactions';
import { suggestCategories } from '../../lib/suggest';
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
export function ExpenseForm({ transaction, onDone }: { transaction?: Transaction; onDone: () => void }) {
  const editing = Boolean(transaction);
  const toast = useToast();

  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const history = useLiveQuery(() => db.transactions.toArray(), [], []);
  const lexicon = useLiveQuery(() => db.lexicon.toArray(), [], []);

  const [type, setType] = useState<'depense' | 'entree'>(transaction?.type === 'entree' ? 'entree' : 'depense');
  const [digits, setDigits] = useState(transaction ? String(transaction.amount) : '');
  const [motif, setMotif] = useState(transaction?.motif ?? '');
  const [chosenCategory, setChosenCategory] = useState<string | undefined>(transaction?.categoryId);
  const [chosenPayment, setChosenPayment] = useState<string | undefined>(transaction?.paymentMode);
  const [date, setDate] = useState(transaction?.date ?? localDate());
  const [confirmedSmall, setConfirmedSmall] = useState(false);
  const [busy, setBusy] = useState(false);

  const amount = Number(digits || '0');
  const needsConfirm = amount > 0 && amount < CONFIRM_BELOW && !confirmedSmall;
  const payment = chosenPayment ?? profile?.lastPaymentMode ?? '';

  const suggestion = useMemo(
    () =>
      suggestCategories(motif, amount, type, {
        categories,
        transactions: history,
        personalLexicon: lexicon,
        typicalAmounts: profile?.typicalAmounts ?? {},
        today: localDate(),
      }),
    [motif, amount, type, categories, history, lexicon, profile],
  );

  const kindCategories = categories.filter((c) => c.active && c.kind === type);
  const categoryName = (id?: string) => categories.find((c) => c.id === id)?.name ?? 'Autre';
  // Choix explicite de l'utilisateur, sinon catégorie pré-sélectionnée, sinon première suggestion.
  const effectiveCategory = chosenCategory ?? suggestion.preselect ?? suggestion.items[0];
  const canSave = amount > 0 && !needsConfirm && Boolean(effectiveCategory) && !busy;

  function changeDigits(next: string) {
    setDigits(next.replace(/^0+/, '').slice(0, MAX_DIGITS));
    setConfirmedSmall(false);
  }

  function resetForNext() {
    setDigits('');
    setMotif('');
    setChosenCategory(undefined);
    setConfirmedSmall(false);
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
        });
        toast.show({ message: 'Modifications enregistrées' });
        onDone();
        return;
      }
      await createTransaction({
        type,
        amount,
        motif: label,
        categoryId: effectiveCategory,
        date,
        paymentMode: payment || undefined,
      });
      if (motif.trim()) await learnFromChoice(motif, effectiveCategory, suggestion.items[0]);
      toast.show({ message: type === 'entree' ? 'Entrée enregistrée' : 'Dépense enregistrée' });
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
    <div className="form">
      <div className="segmented segmented-two" role="group" aria-label="Type de mouvement">
        <button type="button" aria-pressed={type === 'depense'} onClick={() => { setType('depense'); setChosenCategory(undefined); }}>
          Dépense
        </button>
        <button type="button" aria-pressed={type === 'entree'} onClick={() => { setType('entree'); setChosenCategory(undefined); }}>
          Entrée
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
          placeholder="Ex. riz, taxi, crédit"
          autoComplete="off"
        />
      </label>

      <div className="chips" role="group" aria-label="Catégories suggérées">
        {suggestion.items.map((id) => (
          <button
            key={id}
            type="button"
            className="chip"
            aria-pressed={effectiveCategory === id}
            onClick={() => setChosenCategory(id)}
          >
            {categoryName(id)}
          </button>
        ))}
      </div>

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

      <div className="field-row">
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
      </div>

      {transaction && <ReceiptPanel transactionId={transaction.id} />}

      <div className="actions">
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
