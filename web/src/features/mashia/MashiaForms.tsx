import { useLiveQuery } from 'dexie-react-hooks';
import { useState, useSyncExternalStore } from 'react';
import { db, type MashiaProduct } from '../../db';
import { formatGNF, localDate } from '../../format';
import { isValidEmail } from '../../lib/email';
import {
  queueSaleReceipt,
  recordCharge,
  recordPurchase,
  recordSale,
  recordWithdrawal,
  saveProduct,
} from '../../lib/mashiaStore';
import { getSyncSnapshot, subscribeSync } from '../../lib/sync/engine';
import { useToast } from '../../ui/Toast';

// Formulaires Mashia (feuilles du bas). Montants en GNF entiers ; erreurs affichées à côté du formulaire.

function digits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 12);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Enregistrement impossible.';
}

function FormError({ message }: { message: string }) {
  return message ? (
    <p className="receipt-error" role="alert">
      {message}
    </p>
  ) : null;
}

export function ProductForm({ product, onDone }: { product?: MashiaProduct; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(product?.name ?? '');
  const [variant, setVariant] = useState(product?.variant ?? '');
  const [usualPrice, setUsualPrice] = useState(product ? String(product.usualPrice) : '');
  const [unitCost, setUnitCost] = useState(product ? String(product.unitCost) : '');
  const [message, setMessage] = useState('');

  async function save() {
    setMessage('');
    try {
      await saveProduct({
        id: product?.id,
        name,
        variant,
        usualPrice: Number(usualPrice || 0),
        unitCost: Number(unitCost || 0),
      });
      toast.show({ message: 'Produit enregistré' });
      onDone();
    } catch (error) {
      setMessage(errorText(error));
    }
  }

  return (
    <div className="form">
      <label className="field">
        <span>Nom</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Ex. Savon karité" />
      </label>
      <label className="field">
        <span>Variante (parfum, format)</span>
        <input value={variant} onChange={(e) => setVariant(e.target.value)} maxLength={40} placeholder="Ex. Citron, 100 g" />
      </label>
      <label className="field">
        <span>Prix de vente habituel (GNF)</span>
        <input inputMode="numeric" value={usualPrice} onChange={(e) => setUsualPrice(digits(e.target.value))} />
      </label>
      <label className="field">
        <span>Coût de revient unitaire (GNF)</span>
        <input inputMode="numeric" value={unitCost} onChange={(e) => setUnitCost(digits(e.target.value))} />
      </label>
      <FormError message={message} />
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void save()}>
          Enregistrer le produit
        </button>
      </div>
    </div>
  );
}

export function SaleForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const products = useLiveQuery(() => db.mashiaProducts.filter((p) => p.active).toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [amountPaid, setAmountPaid] = useState<string | null>(null);
  const [client, setClient] = useState('');
  const [payment, setPayment] = useState('');
  const [date, setDate] = useState(localDate());
  const [message, setMessage] = useState('');

  const product = products.find((p) => p.id === productId);
  const total = Number(quantity || 0) * Number(unitPrice || 0);
  const paid = amountPaid ?? String(total);
  const remaining = total - Number(paid || 0);

  function pick(id: string) {
    setProductId(id);
    const chosen = products.find((p) => p.id === id);
    setUnitPrice(chosen ? String(chosen.usualPrice) : '');
    setAmountPaid(null);
  }

  async function save() {
    setMessage('');
    try {
      await recordSale({
        date,
        productId,
        quantity: Number(quantity),
        unitPrice: Number(unitPrice),
        client,
        paymentMode: payment || undefined,
        amountPaid: Number(paid || 0),
      });
      toast.show({ message: remaining > 0 ? 'Vente à crédit enregistrée' : 'Vente enregistrée' });
      onDone();
    } catch (error) {
      setMessage(errorText(error));
    }
  }

  if (products.length === 0) {
    return <p className="muted">Ajoutez d’abord un produit dans la liste des produits.</p>;
  }

  return (
    <div className="form">
      <label className="field">
        <span>Produit</span>
        <select value={productId} onChange={(e) => pick(e.target.value)}>
          <option value="">Choisir</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.variant ? ` ${p.variant}` : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="field-row">
        <label className="field">
          <span>Quantité</span>
          <input inputMode="numeric" value={quantity} onChange={(e) => setQuantity(digits(e.target.value))} />
        </label>
        <label className="field">
          <span>Prix unitaire (GNF)</span>
          <input inputMode="numeric" value={unitPrice} onChange={(e) => { setUnitPrice(digits(e.target.value)); setAmountPaid(null); }} />
        </label>
      </div>
      <p className="num" aria-live="polite">
        Total : {formatGNF(total)}
      </p>
      <label className="field">
        <span>Montant payé (GNF)</span>
        <input inputMode="numeric" value={paid} onChange={(e) => setAmountPaid(digits(e.target.value))} />
      </label>
      {remaining > 0 && product && <p className="muted small">Vente à crédit : reste {formatGNF(remaining)} à encaisser.</p>}
      <label className="field">
        <span>Client (facultatif)</span>
        <input value={client} onChange={(e) => setClient(e.target.value)} maxLength={80} />
      </label>
      <label className="field">
        <span>Paiement</span>
        <select value={payment} onChange={(e) => setPayment(e.target.value)}>
          <option value="">Non précisé</option>
          {(profile?.paymentModes ?? []).map((mode) => (
            <option key={mode} value={mode}>
              {mode}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <FormError message={message} />
      <div className="actions">
        <button type="button" className="btn-primary" disabled={!productId || total <= 0} onClick={() => void save()}>
          Enregistrer la vente
        </button>
      </div>
    </div>
  );
}

export function PurchaseForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(localDate());
  const [nature, setNature] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('kg');
  const [totalPrice, setTotalPrice] = useState('');
  const [supplier, setSupplier] = useState('');
  const [message, setMessage] = useState('');

  async function save() {
    setMessage('');
    try {
      await recordPurchase({
        date,
        nature,
        quantity: Number(quantity.replace(',', '.')),
        unit,
        totalPrice: Number(totalPrice || 0),
        supplier,
      });
      toast.show({ message: 'Achat enregistré' });
      onDone();
    } catch (error) {
      setMessage(errorText(error));
    }
  }

  return (
    <div className="form">
      <label className="field">
        <span>Nature de la matière</span>
        <input value={nature} onChange={(e) => setNature(e.target.value)} maxLength={60} placeholder="Ex. huile, soude, parfum" />
      </label>
      <div className="field-row">
        <label className="field">
          <span>Quantité</span>
          <input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/[^\d.,]/g, ''))} />
        </label>
        <label className="field">
          <span>Unité</span>
          <input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={20} />
        </label>
      </div>
      <label className="field">
        <span>Prix total (GNF)</span>
        <input inputMode="numeric" value={totalPrice} onChange={(e) => setTotalPrice(digits(e.target.value))} />
      </label>
      <label className="field">
        <span>Fournisseur (facultatif)</span>
        <input value={supplier} onChange={(e) => setSupplier(e.target.value)} maxLength={80} />
      </label>
      <label className="field">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <FormError message={message} />
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void save()}>
          Enregistrer l’achat
        </button>
      </div>
    </div>
  );
}

export function ChargeForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(localDate());
  const [nature, setNature] = useState('');
  const [amount, setAmount] = useState('');
  const [recurring, setRecurring] = useState(false);
  const [message, setMessage] = useState('');

  async function save() {
    setMessage('');
    try {
      await recordCharge({ date, nature, amount: Number(amount || 0), recurring });
      toast.show({ message: 'Charge enregistrée' });
      onDone();
    } catch (error) {
      setMessage(errorText(error));
    }
  }

  return (
    <div className="form">
      <label className="field">
        <span>Nature</span>
        <input value={nature} onChange={(e) => setNature(e.target.value)} maxLength={60} placeholder="Ex. électricité, transport" />
      </label>
      <label className="field">
        <span>Montant (GNF)</span>
        <input inputMode="numeric" value={amount} onChange={(e) => setAmount(digits(e.target.value))} />
      </label>
      <label className="field">
        <span>Récurrente</span>
        <div className="segmented segmented-two" role="group" aria-label="Charge récurrente">
          <button type="button" aria-pressed={!recurring} onClick={() => setRecurring(false)}>
            Non
          </button>
          <button type="button" aria-pressed={recurring} onClick={() => setRecurring(true)}>
            Oui
          </button>
        </div>
      </label>
      <label className="field">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <FormError message={message} />
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void save()}>
          Enregistrer la charge
        </button>
      </div>
    </div>
  );
}

export function WithdrawalForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(localDate());
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');

  async function save() {
    setMessage('');
    try {
      await recordWithdrawal({ date, amount: Number(amount || 0), note });
      toast.show({ message: 'Prélèvement enregistré' });
      onDone();
    } catch (error) {
      setMessage(errorText(error));
    }
  }

  return (
    <div className="form">
      <p className="muted small">
        Argent retiré de la caisse Mashia pour un usage personnel. Ce n’est ni une dépense ni une charge : il compte comme
        entrée dans l’espace personnel.
      </p>
      <label className="field">
        <span>Montant (GNF)</span>
        <input inputMode="numeric" value={amount} onChange={(e) => setAmount(digits(e.target.value))} />
      </label>
      <label className="field">
        <span>Note (facultative)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} />
      </label>
      <label className="field">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <FormError message={message} />
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void save()}>
          Enregistrer le prélèvement
        </button>
      </div>
    </div>
  );
}

// Reçu d'une vente par email. Même règle que les reçus de dépense : un reçu par vente, état discret si non configuré.
export function SaleReceiptForm({ saleId, email, onDone }: { saleId: string; email?: string; onDone: () => void }) {
  const toast = useToast();
  const sync = useSyncExternalStore(subscribeSync, getSyncSnapshot);
  const [address, setAddress] = useState(email ?? '');
  const [message, setMessage] = useState('');

  if (sync.features && !sync.features.email) {
    return <p className="muted">Reçu par email : non configuré sur le serveur.</p>;
  }

  async function send() {
    setMessage('');
    if (!isValidEmail(address)) {
      setMessage('Adresse email invalide.');
      return;
    }
    const outcome = await queueSaleReceipt(saleId, address);
    if (outcome === 'queued') {
      toast.show({ message: 'Reçu mis en file d’envoi' });
      onDone();
    } else if (outcome === 'already') {
      setMessage('Un reçu a déjà été demandé pour cette vente.');
    } else {
      setMessage('Vente introuvable.');
    }
  }

  return (
    <div className="form">
      <label className="field">
        <span>Adresse de réception</span>
        <input type="email" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={254} autoComplete="email" />
      </label>
      <FormError message={message} />
      <div className="actions">
        <button type="button" className="btn-primary" onClick={() => void send()}>
          Envoyer le reçu
        </button>
      </div>
    </div>
  );
}
