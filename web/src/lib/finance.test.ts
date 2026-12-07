import { describe, expect, it } from 'vitest';
import { tx } from '../test/fixtures';
import { amortization, debtPayoff, dueOccurrences, goalProgress, occurrenceId, upcoming, walletLines, type Recurrence } from './finance';

const loyer: Recurrence = { id: 'r1', type: 'depense', amount: 500_000, motif: 'loyer', space: 'personnel', day: 5, from: '2026-10', active: true };

describe('récurrences', () => {
  it('crée les mois échus manquants, une seule fois', () => {
    const due = dueOccurrences([loyer], '2026-12-04', new Set([occurrenceId('r1', '2026-10')]));
    expect(due.map((d) => d.date)).toEqual(['2026-11-05']);
  });

  it('ignore une récurrence inactive', () => {
    expect(dueOccurrences([{ ...loyer, active: false }], '2026-12-30', new Set())).toEqual([]);
  });

  it('annonce les échéances de la semaine', () => {
    expect(upcoming([loyer], '2026-12-01').map((u) => u.date)).toEqual(['2026-12-05']);
  });
});

describe('objectifs et dettes', () => {
  it('calcule le reste et l’effort mensuel', () => {
    const p = goalProgress({ id: 'g', name: 'Voyage', target: 1_200_000, by: '2027-05-01' }, 200_000, '2026-12-06');
    expect(p).toEqual({ percent: 17, missing: 1_000_000, perMonth: 166_667, monthsLeft: 6 });
  });

  it('donne la fin du remboursement', () => {
    expect(debtPayoff(1_000_000, 300_000, '2026-12-06')).toEqual({ months: 4, endMonth: '2027-04' });
    expect(debtPayoff(0, 300_000, '2026-12-06')).toBeNull();
  });
});

describe('portefeuilles', () => {
  it('compare le solde calculé au solde réel', () => {
    const lines = walletLines(
      [
        tx({ type: 'entree', amount: 100_000, motif: 'salaire', date: '2026-12-01', paymentMode: 'Orange Money' }),
        tx({ type: 'depense', amount: 30_000, motif: 'riz', date: '2026-12-02', paymentMode: 'Orange Money' }),
      ],
      ['Orange Money', 'Espèces'],
      { 'Orange Money': { real: 65_000, at: '2026-12-06' } },
    );
    expect(lines[0]).toMatchObject({ computed: 70_000, real: 65_000, gap: -5_000 });
    expect(lines[1]).toEqual({ mode: 'Espèces', computed: 0 });
  });
});

describe('échéancier de dette', () => {
  it('sans intérêts, rembourse le capital jusqu’à zéro', () => {
    const plan = amortization(1_000_000, 300_000, 0, '2026-12-06')!;
    expect(plan.rows.map((r) => r.remaining)).toEqual([700_000, 400_000, 100_000, 0]);
    expect(plan.rows[3]).toMatchObject({ month: '2027-04', payment: 100_000 });
    expect(plan.totalInterest).toBe(0);
  });

  it('avec intérêts, compte les intérêts et finit plus tard', () => {
    const plan = amortization(1_000_000, 300_000, 12, '2026-12-06')!;
    expect(plan.rows[0]).toMatchObject({ interest: 10_000, principal: 290_000, remaining: 710_000 });
    expect(plan.totalInterest).toBeGreaterThan(0);
    expect(plan.rows.at(-1)!.remaining).toBe(0);
  });

  it('refuse une mensualité qui ne couvre pas les intérêts', () => {
    expect(amortization(10_000_000, 50_000, 12, '2026-12-06')).toBeNull();
  });
});
