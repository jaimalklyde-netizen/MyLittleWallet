import { describe, expect, it } from 'vitest';
import { fingerprint, planSettings, stableStringify, snapshotHash, type SettingsSnapshot } from './settingsSync';
import { syncLabel } from './syncLabel';

const SNAPSHOT: SettingsSnapshot = { paymentModes: ['Espèces'], typicalAmounts: {}, categories: [] };

describe('empreinte des réglages', () => {
  it('ne dépend pas de l’ordre des clés ni des champs absents', () => {
    expect(stableStringify({ b: 1, a: undefined, c: { y: 2, x: 1 } })).toBe('{"b":1,"c":{"x":1,"y":2}}');
    expect(snapshotHash({ ...SNAPSHOT, firstName: undefined })).toBe(snapshotHash(SNAPSHOT));
  });

  it('change dès qu’une valeur change', () => {
    expect(fingerprint('a')).not.toBe(fingerprint('b'));
    expect(snapshotHash({ ...SNAPSHOT, alertPercent: 80 })).not.toBe(snapshotHash(SNAPSHOT));
  });
});

describe('décision de synchronisation des réglages', () => {
  const base = { localHash: 'h1', onboardingDone: true };

  it('applique la version du serveur à un appareil qui n’a pas encore de référence', () => {
    const remote = { updatedAt: '2026-12-02T08:00:00.000Z', payload: SNAPSHOT };
    expect(planSettings({ ...base, remote })).toBe('apply');
  });

  it('pousse les réglages locaux quand il n’existe rien sur le serveur', () => {
    expect(planSettings({ ...base, remote: null })).toBe('push');
  });

  it('ne fait rien pour un nouvel appareil qui n’a pas fini l’accueil et ne trouve rien en ligne', () => {
    expect(planSettings({ localHash: 'h1', onboardingDone: false, remote: null })).toBe('none');
  });

  it('prend la version du serveur si elle est plus récente et qu’aucun changement local n’existe', () => {
    const remote = { updatedAt: '2026-12-02T09:00:00.000Z', payload: SNAPSHOT };
    expect(planSettings({ ...base, remote, baseline: 'h1', baselineAt: '2026-12-01T00:00:00.000Z' })).toBe('apply');
  });

  it('pousse un changement local fait depuis la dernière synchronisation', () => {
    const remote = { updatedAt: '2026-12-02T09:00:00.000Z', payload: SNAPSHOT };
    expect(planSettings({ ...base, remote, baseline: 'ancienne', baselineAt: '2026-12-01T00:00:00.000Z' })).toBe('push');
  });

  it('ne fait rien quand tout est identique', () => {
    const remote = { updatedAt: '2026-12-01T00:00:00.000Z', payload: SNAPSHOT };
    expect(planSettings({ ...base, remote, baseline: 'h1', baselineAt: '2026-12-01T00:00:00.000Z' })).toBe('none');
  });
});

describe('libellé de la pastille de synchronisation', () => {
  it('ne parle d’attente de connexion que lorsque des éléments attendent réellement', () => {
    expect(syncLabel('offline', 4, undefined).text).toBe('4 éléments en attente de connexion');
    expect(syncLabel('offline', 0, undefined).text).toBe('Hors connexion : enregistré sur cet appareil');
  });

  it('signale une session expirée et propose la reconnexion', () => {
    expect(syncLabel('expired', 2, undefined).text).toBe('Reconnexion nécessaire pour synchroniser');
  });

  it('affiche la dernière synchronisation quand tout est envoyé', () => {
    expect(syncLabel('idle', 0, '2026-12-02T10:05:00.000Z').text).toMatch(/^Synchronisé à \d{2} h \d{2}$/);
    expect(syncLabel('idle', 1, '2026-12-02T10:05:00.000Z').text).toBe('Envoi en cours…');
  });
});
