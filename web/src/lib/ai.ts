// Appels à l'IA via le serveur (cahier, sections 10 et 15). Le navigateur ne parle jamais à un fournisseur.
// Trois issues distinctes, affichées discrètement : non configuré, indisponible, hors connexion.

import { ApiError, apiRequest, apiUrlConfigured } from './sync/api';
import { ensureDeviceToken } from './sync/device';

export interface AssistResult {
  kind: 'expense' | 'income' | 'answer' | 'unknown';
  amount?: number;
  motif?: string;
  answer?: string;
}

export interface Recommendation {
  fact: string;
  saving: number;
  action: string;
}

export interface AnalysisPayload {
  month: string;
  incomes: number;
  expenses: number;
  categories: { name: string; amount: number; previousAmount: number }[];
  budgets: { name: string; amount: number }[];
}

export type AiOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'non_configure' }
  | { status: 'indisponible' }
  | { status: 'hors_ligne' };

async function call<T>(path: string, body: unknown, pick: (data: { available: boolean } & Record<string, unknown>) => T | undefined): Promise<AiOutcome<T>> {
  if (!apiUrlConfigured()) return { status: 'non_configure' };
  try {
    const token = await ensureDeviceToken();
    const data = await apiRequest<{ available: boolean } & Record<string, unknown>>(path, {
      method: 'POST',
      token,
      body,
      timeoutMs: 25_000,
    });
    const value = data.available ? pick(data) : undefined;
    return value === undefined ? { status: 'indisponible' } : { status: 'ok', value };
  } catch (error) {
    if (error instanceof ApiError) return { status: 'indisponible' };
    return { status: 'hors_ligne' };
  }
}

export function assistOnline(text: string, today: string): Promise<AiOutcome<AssistResult>> {
  return call<AssistResult>('/v1/ai/assist', { text, today }, (data) => data.result as AssistResult | undefined);
}

export function analyseOnline(payload: AnalysisPayload): Promise<AiOutcome<Recommendation[]>> {
  return call<Recommendation[]>('/v1/ai/recommendations', payload, (data) => data.recommendations as Recommendation[] | undefined);
}
