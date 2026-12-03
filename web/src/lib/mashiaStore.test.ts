import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { localDate } from '../format';
import { deleteMashiaRow, recordSale, recordWithdrawal, saveProduct } from './mashiaStore';

beforeEach(async () => {
  await db.mashiaProducts.clear();
  await db.mashiaSales.clear();
  await db.mashiaWithdrawals.clear();
  await db.transactions.clear();
  await db.outbox.clear();
  await db.profile.clear();
  await db.profile.put({
    id: 'me',
    paymentModes: [],
    onboardingDone: true,
    typicalAmounts: {},
    createdAt: new Date().toISOString(),
  });
});

async function savonKarite(): Promise<string> {
  return saveProduct({ name: 'Savon karité', usualPrice: 5000, unitCost: 2000 });
}

describe('écritures Mashia', () => {
  it('fige le coût de revient au moment de la vente', async () => {
    const productId = await savonKarite();
    const saleId = await recordSale({ productId, quantity: 10, unitPrice: 5000, amountPaid: 50000 });
    await saveProduct({ id: productId, name: 'Savon karité', usualPrice: 5000, unitCost: 3500 });
    const sale = await db.mashiaSales.get(saleId);
    expect(sale?.unitCost).toBe(2000);
    expect(sale?.productName).toBe('Savon karité');
  });

  it('refuse un montant payé supérieur au total', async () => {
    const productId = await savonKarite();
    await expect(recordSale({ productId, quantity: 2, unitPrice: 5000, amountPaid: 11000 })).rejects.toThrow(
      'Le montant payé dépasse le total de la vente.',
    );
    expect(await db.mashiaSales.count()).toBe(0);
  });

  it('accepte une vente à crédit (montant payé inférieur au total)', async () => {
    const productId = await savonKarite();
    const saleId = await recordSale({ productId, quantity: 2, unitPrice: 5000, amountPaid: 4000 });
    expect((await db.mashiaSales.get(saleId))?.amountPaid).toBe(4000);
  });

  it('écrit chaque vente dans la file d’envoi, avec la ligne complète', async () => {
    const productId = await savonKarite();
    const saleId = await recordSale({ productId, quantity: 1, unitPrice: 5000, amountPaid: 5000 });
    const events = await db.outbox.filter((e) => e.entity === 'mashia').toArray();
    const sale = events.find((e) => (e.payload.row as { id: string }).id === saleId);
    expect(sale?.payload).toMatchObject({ kind: 'sale' });
  });

  it('un prélèvement crée une entrée personnelle et un transfert Mashia, avec leurs événements', async () => {
    const withdrawalId = await recordWithdrawal({ amount: 150000, note: 'loyer' });
    const row = await db.mashiaWithdrawals.get(withdrawalId);
    const personal = await db.transactions.get(row?.personalTransactionId ?? '');
    expect(personal).toMatchObject({ type: 'entree', amount: 150000, space: 'personnel', date: localDate() });
    const events = await db.outbox.toArray();
    expect(events.map((e) => e.entity).sort()).toEqual(['mashia', 'transaction']);
  });

  it('supprimer un prélèvement retire aussi l’entrée personnelle', async () => {
    const withdrawalId = await recordWithdrawal({ amount: 150000 });
    const row = await db.mashiaWithdrawals.get(withdrawalId);
    await deleteMashiaRow('withdrawal', withdrawalId);
    expect((await db.mashiaWithdrawals.get(withdrawalId))?.deletedAt).toBeDefined();
    expect((await db.transactions.get(row?.personalTransactionId ?? ''))?.deletedAt).toBeDefined();
  });
});
