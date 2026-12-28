// Thèmes : automatique (suit le téléphone), blanc, rose, nuit.
// Le script de index.html applique le même thème avant le premier rendu : garder les deux identiques.

import { applySystemBars } from './lib/native';

export type ThemePref = 'system' | 'light' | 'pink' | 'dark';
export type ResolvedTheme = 'light' | 'pink' | 'dark';

const STORAGE_KEY = 'mlw-theme';

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#F2F2F7',
  pink: '#FFF5F8',
  dark: '#000000',
};

export const THEME_OPTIONS: { value: ThemePref; label: string }[] = [
  { value: 'system', label: 'Automatique' },
  { value: 'light', label: 'Blanc' },
  { value: 'pink', label: 'Rose' },
  { value: 'dark', label: 'Nuit' },
];

export function readThemePref(): ThemePref {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw === 'light' || raw === 'pink' || raw === 'dark' ? raw : 'system';
}

function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return pref;
}

export function applyTheme(pref: ThemePref, animate = false): void {
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-switching');
    window.setTimeout(() => root.classList.remove('theme-switching'), 260);
  }
  const resolved = resolveTheme(pref);
  root.dataset.theme = resolved;
  applySystemBars(resolved === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[resolved]);
}

export function writeThemePref(pref: ThemePref): void {
  localStorage.setItem(STORAGE_KEY, pref);
  applyTheme(pref, true);
}

// Quand le téléphone passe du jour à la nuit, le thème « Automatique » suit.
export function watchSystemTheme(): void {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (readThemePref() === 'system') applyTheme('system');
  });
}
