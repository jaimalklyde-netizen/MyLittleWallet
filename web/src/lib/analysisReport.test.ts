import { describe, expect, it } from 'vitest';
import { formatGNF } from '../format';
import { ANALYSIS_REPORT } from '../test/fixtures';
import { spokenText } from './analysisReport';

describe('lecture à voix haute du rapport', () => {
  it('lit le résumé, puis les conseils avec leurs montants', () => {
    const text = spokenText(ANALYSIS_REPORT);
    expect(text.startsWith(ANALYSIS_REPORT.summary)).toBe(true);
    expect(text).toContain(`Conseils : Réduire « Budget mensuel » de ${formatGNF(50_000)} d’ici la fin du mois.`);
  });

  it('dit qu’il n’y a aucun conseil quand la liste est vide', () => {
    const text = spokenText({ ...ANALYSIS_REPORT, prescriptive: [] });
    expect(text).toContain('Aucun conseil ce mois-ci');
    expect(text).not.toContain('Conseils :');
  });
});
