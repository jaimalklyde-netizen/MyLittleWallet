import { describe, expect, it } from 'vitest';
import { planReminders } from './reminders';
import type { Recurrence } from './finance';

const NOW = new Date('2026-12-28T12:00:00'); // un lundi
const RENT: Recurrence = { id: 'r1', type: 'depense', amount: 1_500_000, motif: 'Loyer', space: 'personnel', day: 5, from: '2026-01', active: true };
const COMPLETE = { monthlyBudget: 1_000, alertPercent: 80 };

describe('rappels programmés sur le téléphone', () => {
  it('inactivité : 24 h après la dernière saisie, puis chaque jour, toujours dans le futur', () => {
    const plan = planReminders(COMPLETE, new Date('2026-12-28T08:00:00').toISOString(), true, NOW);
    expect(plan).toHaveLength(7);
    expect(plan[0].at).toEqual(new Date('2026-12-29T08:00:00'));
    const old = planReminders(COMPLETE, '2026-01-01T08:00:00.000Z', true, NOW);
    expect(old).toHaveLength(7);
    expect(old.every((r) => r.at > NOW)).toBe(true);
  });
  it('échéance : la veille à 9 h, regroupée par jour', () => {
    const plan = planReminders({ ...COMPLETE, finance: { recurring: [RENT, { ...RENT, id: 'r2', motif: 'Internet' }] } as never }, undefined, true, NOW);
    const due = plan.filter((r) => r.title === 'Échéance demain');
    expect(due).toHaveLength(1);
    expect(due[0].at).toEqual(new Date('2027-01-04T09:00:00'));
    expect(due[0].body).toContain('Loyer');
    expect(due[0].body).toContain('Internet');
  });
  it('profil incomplet : le lundi suivant, jamais le jour même', () => {
    const plan = planReminders({}, undefined, false, NOW);
    const profile = plan.find((r) => r.title === 'Complète ton profil');
    expect(profile?.at).toEqual(new Date('2027-01-04T10:00:00'));
    expect(planReminders(COMPLETE, undefined, true, NOW).some((r) => r.title === 'Complète ton profil')).toBe(false);
  });
  it('identifiants tous différents', () => {
    const plan = planReminders({ finance: { recurring: [RENT] } as never }, undefined, false, NOW);
    expect(new Set(plan.map((r) => r.id)).size).toBe(plan.length);
  });
});
