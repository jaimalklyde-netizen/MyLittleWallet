// Réglages du compte, synchronisés entre appareils : prénom, alertes, budget, modes de paiement,
// montants habituels, préférences de l'assistant, localisation, visite guidée et catégories.
// Une seule version par compte, la plus récente gagne. L'empreinte de la dernière version connue
// (settingsHash) sert de référence : elle dit si l'appareil a changé quelque chose depuis.

import { db, type Category, type Profile } from '../db';

export interface SettingsSnapshot {
  firstName?: string;
  email?: string;
  monthlyBudget?: number;
  alertPercent?: number;
  paymentModes: string[];
  lastPaymentMode?: string;
  typicalAmounts: Record<string, number>;
  assistantSpeak?: boolean;
  assistantAutoSave?: boolean;
  locationConsent?: boolean;
  tourDone?: boolean;
  tourHidden?: boolean;
  /** Assistant : surnom et apprentissage des corrections (sens, espaces), pour retrouver l'assistant sur un autre appareil. */
  assistantNickname?: string;
  assistantLearned?: Profile['assistantLearned'];
  finance?: Profile['finance'];
  categories: Category[];
}

export interface RemoteProfile {
  updatedAt: string;
  payload: SettingsSnapshot;
}

export type SettingsAction = 'apply' | 'push' | 'none';

// Sérialisation stable : clés triées, valeurs undefined ignorées.
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item === undefined ? null : item)).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}

// Empreinte non cryptographique (deux FNV-1a et djb2 concaténés) : suffit pour détecter un changement.
export function fingerprint(text: string): string {
  let fnv = 0x811c9dc5;
  let djb = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    fnv ^= code;
    fnv = Math.imul(fnv, 0x01000193) >>> 0;
    djb = ((djb << 5) + djb + code) >>> 0;
  }
  return `${fnv.toString(16).padStart(8, '0')}${djb.toString(16).padStart(8, '0')}`;
}

export function snapshotHash(snapshot: SettingsSnapshot): string {
  return fingerprint(stableStringify(snapshot));
}

export async function currentSnapshot(): Promise<SettingsSnapshot> {
  const profile = await db.profile.get('me');
  const categories = (await db.categories.toArray()).sort((a, b) => a.id.localeCompare(b.id));
  return {
    firstName: profile?.firstName,
    email: profile?.email,
    monthlyBudget: profile?.monthlyBudget,
    alertPercent: profile?.alertPercent,
    paymentModes: profile?.paymentModes ?? [],
    lastPaymentMode: profile?.lastPaymentMode,
    typicalAmounts: profile?.typicalAmounts ?? {},
    assistantSpeak: profile?.assistantSpeak,
    assistantAutoSave: profile?.assistantAutoSave,
    locationConsent: profile?.locationConsent,
    tourDone: profile?.tourDone,
    assistantNickname: profile?.assistantNickname,
    assistantLearned: profile?.assistantLearned,
    tourHidden: profile?.tourHidden,
    finance: profile?.finance,
    categories,
  };
}

// Décision pure : que faire entre la version du serveur, la référence locale et l'état actuel.
export function planSettings(input: {
  remote: RemoteProfile | null;
  baseline?: string;
  baselineAt?: string;
  localHash: string;
  onboardingDone: boolean;
}): SettingsAction {
  const { remote, baseline, localHash, onboardingDone } = input;
  if (remote) {
    // Premier contact avec ce compte sur cet appareil : la version du serveur fait foi.
    if (baseline === undefined) return 'apply';
    // Rien n'a changé ici : on prend la version du serveur si elle est plus récente.
    if (localHash === baseline) return remote.updatedAt > (input.baselineAt ?? '') ? 'apply' : 'none';
    // Changement local depuis la dernière synchronisation : il part vers le serveur.
    return 'push';
  }
  if (baseline === undefined) return onboardingDone ? 'push' : 'none';
  return localHash === baseline ? 'none' : 'push';
}

// Remplace les réglages locaux par ceux du serveur (une seule transaction Dexie).
export async function applyRemote(remote: RemoteProfile): Promise<void> {
  const s = remote.payload;
  await db.transaction('rw', db.profile, db.categories, async () => {
    const current = await db.profile.get('me');
    const next: Profile = {
      ...(current as Profile),
      firstName: s.firstName,
      email: s.email,
      monthlyBudget: s.monthlyBudget,
      alertPercent: s.alertPercent,
      paymentModes: s.paymentModes ?? [],
      lastPaymentMode: s.lastPaymentMode,
      typicalAmounts: s.typicalAmounts ?? {},
      assistantSpeak: s.assistantSpeak,
      assistantAutoSave: s.assistantAutoSave,
      locationConsent: s.locationConsent,
      tourDone: s.tourDone,
      assistantNickname: s.assistantNickname,
      assistantLearned: s.assistantLearned,
      tourHidden: s.tourHidden,
      finance: s.finance,
      onboardingDone: true,
    };
    await db.profile.put(next);
    // Fusion : les catégories du serveur remplacent celles de même identifiant ; les autres restent en place.
    if (Array.isArray(s.categories) && s.categories.length > 0) {
      await db.categories.bulkPut(s.categories);
    }
  });
  // La référence est recalculée à partir de la base : elle correspond exactement à ce qui est stocké.
  const baseline = snapshotHash(await currentSnapshot());
  await db.profile.update('me', { settingsHash: baseline, settingsUpdatedAt: remote.updatedAt });
}

export async function markPushed(snapshot: SettingsSnapshot, updatedAt: string): Promise<void> {
  await db.profile.update('me', { settingsHash: snapshotHash(snapshot), settingsUpdatedAt: updatedAt });
}
