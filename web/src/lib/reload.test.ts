import { afterEach, describe, expect, it, vi } from 'vitest';
import { reloadWhenIdle } from './reload';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('nouvelle version web', () => {
  it('attend la fin de la saisie avant de recharger', () => {
    vi.useFakeTimers();
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    document.body.innerHTML = '<dialog open></dialog>';
    reloadWhenIdle();
    vi.advanceTimersByTime(10_000);
    expect(reload).not.toHaveBeenCalled();
    document.querySelector('dialog')!.removeAttribute('open');
    vi.advanceTimersByTime(2_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('recharge tout de suite si rien n’est en cours', () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    reloadWhenIdle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // En dernier : la date de saisie reste en mémoire dans le module.
  it('attend aussi après une saisie dans la page, même sans focus', () => {
    vi.useFakeTimers();
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    document.dispatchEvent(new Event('input'));
    reloadWhenIdle();
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3 * 60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
