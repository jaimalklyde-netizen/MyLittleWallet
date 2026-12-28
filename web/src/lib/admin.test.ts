import { beforeEach, describe, expect, it } from 'vitest';
import { adminErrorMessage, captureAdminKey, clearAdminSession, findAdminAccess, forgetAdminKey, percent, quotaLevel, readAdminSession, yesNo } from './admin';
import { AuthFailure } from './auth';
import { ApiError } from './sync/api';
import { withoutKey } from './monitoring';

describe('quota d’emails', () => {
  it('passe en alerte au seuil de 250 et au plein à 300 (CLAUDE.md)', () => {
    expect(quotaLevel(249, 300, 250)).toBe('ok');
    expect(quotaLevel(250, 300, 250)).toBe('alerte');
    expect(quotaLevel(299, 300, 250)).toBe('alerte');
    expect(quotaLevel(300, 300, 250)).toBe('plein');
    expect(quotaLevel(312, 300, 250)).toBe('plein');
  });

  it('borne les pourcentages entre 0 et 100, et ne divise jamais par zéro', () => {
    expect(percent(150, 300)).toBe(50);
    expect(percent(400, 300)).toBe(100);
    expect(percent(-3, 300)).toBe(0);
    expect(percent(5, 0)).toBe(0);
  });
});

describe('messages d’erreur', () => {
  it('ne révèle rien sur l’existence d’un compte administrateur', () => {
    expect(adminErrorMessage(new ApiError(403))).toBe('Code incorrect ou expiré.');
    expect(adminErrorMessage(new ApiError(401))).toBe('Code incorrect ou expiré.');
  });

  it('traduit les échecs de demande de code et le hors ligne', () => {
    expect(adminErrorMessage(new AuthFailure('too_many'))).toContain('quart d’heure');
    expect(adminErrorMessage(new AuthFailure('not_configured'))).toBe('Serveur non configuré.');
    expect(adminErrorMessage(new TypeError('Failed to fetch'))).toBe('Serveur injoignable. Vérifiez la connexion.');
    expect(adminErrorMessage(new ApiError(0))).toBe('Serveur non configuré.');
  });

  it('affiche Oui ou Non', () => {
    expect(yesNo(true)).toBe('Oui');
    expect(yesNo(false)).toBe('Non');
  });
});

describe('session administrateur', () => {
  beforeEach(() => clearAdminSession());

  it('reste dans l’onglet (sessionStorage) et disparaît à l’effacement', () => {
    expect(readAdminSession()).toBeNull();
    sessionStorage.setItem('mlw-admin-session', JSON.stringify({ email: 'admin@example.test', token: 'jeton-test' }));
    expect(readAdminSession()).toEqual({ email: 'admin@example.test', token: 'jeton-test' });
    clearAdminSession();
    expect(readAdminSession()).toBeNull();
  });

  it('ignore une valeur illisible au lieu de planter', () => {
    sessionStorage.setItem('mlw-admin-session', '{pas du json');
    expect(readAdminSession()).toBeNull();
  });
});

describe('lien personnel', () => {
  const key = 'k'.repeat(43);
  beforeEach(() => {
    forgetAdminKey();
    window.location.hash = '';
  });

  it('garde la clé sur l’appareil et la retire de l’adresse', async () => {
    window.location.hash = `#/dev/admin?cle=${key}`;
    captureAdminKey();
    expect(window.location.href).not.toContain(key);
    expect(window.location.hash).toBe('#/dev/admin');
    expect(await findAdminAccess()).toEqual({ kind: 'link', key });
  });

  it('ignore une clé mal formée ou une autre page', () => {
    window.location.hash = '#/dev/admin?cle=court';
    captureAdminKey();
    window.location.hash = `#/reglages?cle=${key}`;
    captureAdminKey();
    expect(localStorage.getItem('mlw-admin-cle')).toBeNull();
  });

  it('ne laisse pas la clé dans les rapports d’erreur', () => {
    expect(withoutKey(`https://x.test/#/dev/admin?cle=${key}`)).toBe('https://x.test/#/dev/admin?cle=[masqué]');
  });
});
