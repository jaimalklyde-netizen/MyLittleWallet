// Rapport d'analyse du mois, tel que le serveur le renvoie (api/app/analysis.py). Montants en GNF entiers, pourcentages entiers.
// Le calcul est fait par le serveur ; l'écran ne fait que l'afficher, le lire ou l'exporter.

export type Trend = 'hausse' | 'baisse' | 'stable';
export type Reliability = 'faible' | 'moyenne' | 'bonne';

export interface AnalysisReport {
  month: string;
  monthLabel: string;
  summary: string;
  highlights: string[];
  /** « ia » : texte rédigé par l'IA, chiffres vérifiés par le serveur. « calcul » : texte généré sans IA. */
  source: 'ia' | 'calcul';
  descriptive: {
    incomes: number;
    expenses: number;
    balance: number;
    savingsRate: number | null;
    expenseChange: number | null;
    previousMonth: string | null;
    previousExpenses: number | null;
    topCategories: { name: string; amount: number; share: number | null }[];
    budgets: { name: string; budget: number; spent: number; percent: number | null; over: number }[];
  };
  predictive: {
    daysElapsed: number;
    daysInMonth: number;
    closed: boolean;
    projectedExpenses: number;
    projectedBalance: number;
    trend: { months: number; nextExpenses: number; direction: Trend } | null;
    reliability: Reliability;
  };
  prescriptive: { fact: string; saving: number; action: string }[];
}

export const TREND_LABEL: Record<Trend, string> = { hausse: 'en hausse', baisse: 'en baisse', stable: 'stable' };
export const RELIABILITY_LABEL: Record<Reliability, string> = { faible: 'faible', moyenne: 'moyenne', bonne: 'bonne' };

// Texte lu à voix haute : résumé, points, puis les actions. Les chiffres sont déjà dans les phrases.
export function spokenText(report: AnalysisReport): string {
  const actions = report.prescriptive.map((item) => item.action);
  const advice = actions.length > 0 ? `Conseils : ${actions.join(' ')}` : 'Aucun conseil ce mois-ci : les repères sont respectés.';
  return [report.summary, ...report.highlights, advice].join(' ');
}
