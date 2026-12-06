// Appels à l'IA via le serveur (cahier, sections 10 et 15). Le navigateur ne parle jamais à un fournisseur.
// Trois issues distinctes, affichées discrètement : non configuré, indisponible, hors connexion.

import { ApiError, apiRequest, apiUrlConfigured } from './sync/api';
import { sessionToken } from './auth';
import type { AnalysisReport } from './analysisReport';
import type { AnalysisRequest } from './analysisRequest';

export interface AssistResult {
  kind: 'expense' | 'income' | 'answer' | 'unknown';
  amount?: number;
  motif?: string;
  answer?: string;
}

export type AiOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'non_configure' }
  | { status: 'indisponible' }
  | { status: 'hors_ligne' };

const DEFAULT_TIMEOUT_MS = 25_000;
// L'analyse peut attendre un modèle gratuit lent : le serveur essaie plusieurs modèles avant de répondre.
const ANALYSIS_TIMEOUT_MS = 45_000;

async function call<T>(
  path: string,
  body: unknown,
  pick: (data: { available: boolean } & Record<string, unknown>) => T | undefined,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AiOutcome<T>> {
  if (!apiUrlConfigured()) return { status: 'non_configure' };
  try {
    const token = await sessionToken();
    if (!token) return { status: 'indisponible' };
    const data = await apiRequest<{ available: boolean } & Record<string, unknown>>(path, {
      method: 'POST',
      token,
      body,
      timeoutMs,
    });
    const value = data.available ? pick(data) : undefined;
    return value === undefined ? { status: 'indisponible' } : { status: 'ok', value };
  } catch (error) {
    if (error instanceof ApiError) return { status: 'indisponible' };
    return { status: 'hors_ligne' };
  }
}

// Derniers échanges (texte seul) et résumé des chiffres de la personne, pour répondre dans le fil sans rien inventer.
export interface AssistTurn {
  role: 'user' | 'assistant';
  text: string;
}

export function assistOnline(
  text: string,
  today: string,
  history: AssistTurn[] = [],
  context = '',
): Promise<AiOutcome<AssistResult>> {
  return call<AssistResult>(
    '/v1/ai/assist',
    { text, today, history: history.slice(-8), context: context.slice(0, 4000) },
    (data) => data.result as AssistResult | undefined,
  );
}

// Prénom proposé à partir de la partie de l'adresse avant « @ » (rien d'autre n'est envoyé). Chaîne vide : aucun prénom trouvé.
export function nameOnline(localPart: string): Promise<AiOutcome<string>> {
  return call<string>('/v1/ai/name', { localPart }, (data) => (typeof data.name === 'string' ? data.name : undefined));
}

// Analyse du mois calculée par le serveur (descriptif, prédictif, prescriptif). Seuls des totaux agrégés partent.
export function analysisOnline(request: AnalysisRequest): Promise<AiOutcome<AnalysisReport>> {
  return call<AnalysisReport>('/v1/analysis', request, (data) => data.analysis as AnalysisReport | undefined, ANALYSIS_TIMEOUT_MS);
}
