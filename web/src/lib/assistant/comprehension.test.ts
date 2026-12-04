import { describe, expect, it } from 'vitest';
import { comprehensionReport, type ChatTurn } from './comprehension';

function pair(question: string, reply: string, minute: number): ChatTurn[] {
  const at = (offset: number) => `2026-12-02T10:${String(minute).padStart(2, '0')}:${String(offset).padStart(2, '0')}.000Z`;
  return [
    { role: 'user', text: question, createdAt: at(0) },
    { role: 'assistant', text: reply, createdAt: at(1) },
  ];
}

describe('comprehensionReport', () => {
  it('ne donne pas de score sans échange', () => {
    expect(comprehensionReport([])).toMatchObject({ turns: 0, percent: null, advice: [] });
  });

  it('calcule le pourcentage des phrases comprises', () => {
    const report = comprehensionReport([
      ...pair('25 000 riz', "C'est bien ça ? 🤔 25 000 GNF", 1),
      ...pair('bla bla', "Je n'ai pas compris 🤔 Essaie par exemple :", 2),
      ...pair('combien ce mois', '📊 Ce mois : dépenses 0 GNF', 3),
      ...pair('25 000 taxi', "C'est bien ça ? 🤔 25 000 GNF", 4),
    ]);
    expect(report.turns).toBe(4);
    expect(report.understood).toBe(3);
    expect(report.percent).toBe(75);
    expect(report.misses).toEqual([{ kind: 'not-understood', text: 'bla bla' }]);
    expect(report.advice[0]).toContain('verbe simple');
  });

  it('signale le montant absent et l’annulation', () => {
    const report = comprehensionReport([
      ...pair('ajoute pour le riz', "Quel est le montant, ma chérie ? 💰", 1),
      ...pair('non', "D'accord, ma chérie, rien n'est enregistré 💛", 2),
    ]);
    const kinds = report.misses.map((miss) => miss.kind);
    expect(kinds).toEqual(['cancelled']);
    expect(report.percent).toBe(50);
    expect(report.advice.length).toBe(1);
  });

  it('encourage à continuer quand tout est compris mais que la cible n’est pas atteinte', () => {
    const report = comprehensionReport(pair('25 000 riz', "C'est bien ça ? 🤔", 1));
    expect(report.percent).toBe(100);
    expect(report.advice).toEqual([]);
  });
});
