import { beforeEach, describe, expect, it } from 'vitest';
import { compatibility, isPostponed, parseRelease, postponeUpdate, updateAvailable, type VersionState } from './versions';

const APK = 'https://github.com/jaimalklyde-netizen/MyLittleWallet/releases/download/android-v1.2.0/MyLittleWallet-1.2.0.apk';
const RELEASE = { versionCode: 10200, versionName: '1.2.0', notes: ['Nouveauté'], apkUrl: APK };

describe('version.json', () => {
  it('lit une version valide', () => {
    expect(parseRelease({ native: RELEASE })).toEqual(RELEASE);
  });
  it('refuse un APK qui ne vient pas des releases du projet', () => {
    expect(parseRelease({ native: { ...RELEASE, apkUrl: 'https://exemple.test/faux.apk' } })).toBeNull();
  });
  it('refuse des données absentes ou malformées', () => {
    for (const raw of [null, {}, { native: null }, { native: { ...RELEASE, versionCode: '10200' } }, { native: { ...RELEASE, versionCode: 0 } }]) {
      expect(parseRelease(raw)).toBeNull();
    }
  });
});

describe('mise à jour proposée', () => {
  const state = (build: number | null): VersionState => ({
    native: build === null ? null : { name: 'x', build },
    release: RELEASE,
    compatibility: 'ok',
    check: 'ok',
  });
  it('seulement si la version publiée est plus récente que celle installée', () => {
    expect(updateAvailable(state(10100))).toEqual(RELEASE);
    expect(updateAvailable(state(10200))).toBeNull();
    expect(updateAvailable(state(10300))).toBeNull();
  });
  it('jamais dans un navigateur', () => {
    expect(updateAvailable(state(null))).toBeNull();
  });
});

describe('« Plus tard »', () => {
  beforeEach(() => localStorage.clear());
  it('vaut 24 heures, pour cette version seulement', () => {
    postponeUpdate(10200, 0);
    expect(isPostponed(10200, 3_600_000)).toBe(true);
    expect(isPostponed(10300, 3_600_000)).toBe(false);
    expect(isPostponed(10200, 25 * 3_600_000)).toBe(false);
  });
});

describe('compatibilité interface, application Android, serveur', () => {
  const web = { level: 3, minNative: 10100, minApi: 2 };
  it('tout est à jour', () => {
    expect(compatibility({ nativeBuild: 10100, apiLevel: 2, minWebLevel: 3 }, web)).toBe('ok');
  });
  it('versions inconnues (hors ligne, ancien serveur) : rien n’est bloqué', () => {
    expect(compatibility({}, web)).toBe('ok');
  });
  it('signale l’élément trop ancien', () => {
    expect(compatibility({ minWebLevel: 4 }, web)).toBe('web-too-old');
    expect(compatibility({ nativeBuild: 10000 }, web)).toBe('native-too-old');
    expect(compatibility({ apiLevel: 1 }, web)).toBe('api-too-old');
  });
});
