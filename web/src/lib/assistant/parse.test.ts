import { describe, expect, it } from 'vitest';
import { parseUtterance } from './parse';

describe('intentions d’ajout', () => {
  it('reconnaît une dépense avec montant en lettres et motif', () => {
    expect(parseUtterance('ajoute une dépense de vingt-cinq mille pour le riz')).toEqual({
      kind: 'add',
      type: 'depense',
      amount: 25000,
      motif: 'riz',
      dayOffset: 0,
      space: 'personnel',
      explicit: true,
    });
  });

  it('reconnaît une entrée, avec le sens « j’ai reçu »', () => {
    expect(parseUtterance("j'ai reçu cinq cent mille de salaire")).toEqual({
      kind: 'add',
      type: 'entree',
      amount: 500000,
      motif: 'salaire',
      dayOffset: 0,
      space: 'personnel',
      explicit: true,
    });
  });

  it('reconnaît « j’ai payé » sans montant, pour demander le montant ensuite', () => {
    expect(parseUtterance("j'ai payé pour le riz")).toEqual({
      kind: 'add',
      type: 'depense',
      amount: undefined,
      motif: 'riz',
      dayOffset: 0,
      space: 'personnel',
      explicit: true,
    });
  });

  it('lit la date relative : hier et avant-hier', () => {
    expect(parseUtterance('25 000 hier pour le taxi')).toMatchObject({ dayOffset: -1 });
    expect(parseUtterance('25 000 avant-hier pour le taxi')).toMatchObject({ dayOffset: -2 });
  });

  it('ne met pas la date dans le motif', () => {
    expect(parseUtterance("j'ai payé 5 000 aujourd'hui pour le pain")).toMatchObject({ motif: 'pain' });
  });
});

describe('questions', () => {
  it('l’emporte sur la saisie : « combien ai-je dépensé aujourd’hui » ne crée rien', () => {
    expect(parseUtterance("combien ai-je dépensé aujourd'hui ?")).toEqual({ kind: 'query', period: 'day' });
  });

  it('choisit la période : semaine, mois, par défaut le mois', () => {
    expect(parseUtterance('solde de la semaine')).toEqual({ kind: 'query', period: 'week' });
    expect(parseUtterance('combien ai-je dépensé ce mois-ci ?')).toEqual({ kind: 'query', period: 'month' });
    expect(parseUtterance('quel est mon solde ?')).toEqual({ kind: 'query', period: 'month' });
  });
});

describe('autres intentions', () => {
  it('ouvre un écran', () => {
    expect(parseUtterance("ouvre l'historique")).toEqual({ kind: 'open', route: '/historique', label: 'Historique' });
    expect(parseUtterance('va aux réglages')).toEqual({ kind: 'open', route: '/reglages', label: 'Réglages' });
  });

  it('demande la suppression de la dernière dépense', () => {
    expect(parseUtterance('supprime la dernière dépense')).toEqual({ kind: 'delete-last' });
  });

  it('ne comprend pas une phrase sans sens', () => {
    expect(parseUtterance('bonjour tout le monde')).toEqual({ kind: 'unknown' });
  });
});
