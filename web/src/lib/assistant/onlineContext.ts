// Ce que l'assistant en ligne reçoit en plus de la phrase : les derniers échanges et un résumé du mois.
// Rien d'autre : pas de dates précises, pas de motifs, pas d'identifiants. Le serveur borne les deux champs.

import type { AssistantMessage, Category, Transaction } from '../../db';
import type { AssistTurn } from '../ai';

const HISTORY_TURNS = 6;
const TURN_CHARS = 400;
const CONTEXT_CHARS = 1200;

// Derniers échanges de la conversation en cours, du plus ancien au plus récent (texte tronqué).
export function onlineHistory(messages: AssistantMessage[]): AssistTurn[] {
  return messages
    .filter((message) => (message.role === 'user' || message.role === 'assistant') && message.text.trim() !== '')
    .slice(-HISTORY_TURNS)
    .map((message) => ({ role: message.role as AssistTurn['role'], text: message.text.trim().slice(0, TURN_CHARS) }));
}

// Totaux du mois civil (hors suppressions) et noms des catégories de dépenses actives.
export function onlineContext(transactions: Transaction[], categories: Category[], today: string): string {
  const month = today.slice(0, 7);
  let income = 0;
  let expense = 0;
  const bySpace = new Map<string, { in: number; out: number; count: number }>();
  for (const tx of transactions) {
    if (tx.deletedAt || !tx.date.startsWith(month)) continue;
    const space = bySpace.get(tx.space) ?? { in: 0, out: 0, count: 0 };
    space.count += 1;
    if (tx.type === 'entree') space.in += tx.amount;
    else if (tx.type === 'depense') space.out += tx.amount;
    bySpace.set(tx.space, space);
    if (tx.type === 'entree') income += tx.amount;
    else if (tx.type === 'depense') expense += tx.amount;
  }
  const spaces = ['personnel', 'investissement', 'epargne', 'dette']
    .map((name) => {
      const s = bySpace.get(name);
      return s ? `${name} : ${s.count} opération(s), entrées ${s.in} GNF, sorties ${s.out} GNF` : `${name} : aucune opération`;
    })
    .join(' ; ');
  const names = categories
    .filter((category) => category.active && category.kind === 'depense')
    .map((category) => category.name)
    .join(', ');
  const text = `Ce mois (${month}) : entrées ${income} GNF, dépenses ${expense} GNF. Par espace : ${spaces}. Catégories de dépenses : ${names || 'aucune'}.`;
  return text.slice(0, CONTEXT_CHARS);
}
