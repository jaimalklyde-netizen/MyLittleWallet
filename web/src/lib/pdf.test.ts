import { describe, expect, it } from 'vitest';
import { buildPdf, bytesToBase64, toWinAnsi } from './pdf';

// Octets du fichier, lus comme des caractères de code 0 à 255.
const asText = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

describe('buildPdf', () => {
  it('produit un PDF valide : la table de références pointe sur chaque objet', () => {
    const pdf = asText(buildPdf({ title: 'Test', sections: [{ heading: 'Titre', lines: ['Une ligne'] }] }));

    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    const startxref = Number(pdf.match(/startxref\n(\d+)\n%%EOF/)?.[1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
    expect(offsets.length).toBeGreaterThan(5);
    offsets.forEach((offset, index) => {
      expect(pdf.slice(offset, offset + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`);
    });
  });

  it('échappe les parenthèses et les antislashs du texte', () => {
    const pdf = asText(buildPdf({ title: 'Reçu (test) \\ fin', sections: [] }));

    expect(pdf).toContain('\\(test\\)');
    expect(pdf).toContain('Reçu');
  });

  it('découpe les longs tableaux en pages et numérote chaque pied de page', () => {
    const rows = Array.from({ length: 150 }, (_, index) => [`Ligne ${index}`, 'x']);
    const pdf = asText(buildPdf({ title: 'Long', sections: [{ table: { head: ['Nom', 'Valeur'], rows } }] }));

    const count = Number(pdf.match(/\/Count (\d+)/)?.[1]);
    expect(count).toBeGreaterThan(1);
    expect(pdf).toContain(`page 1 sur ${count}`);
    expect(pdf).toContain(`page ${count} sur ${count}`);
  });

  it('tronque un texte trop long pour sa colonne plutôt que de déborder', () => {
    const long = 'x'.repeat(200);
    const pdf = asText(buildPdf({ title: 'T', sections: [{ table: { head: ['A', 'B'], rows: [[long, '1']] } }] }));

    // « … » est l'octet WinAnsi 0x85 dans le fichier.
    expect(pdf).toContain('\u0085');
    expect(pdf).not.toContain(long);
  });
});

describe('toWinAnsi', () => {
  it('garde les accents français et convertit les guillemets et tirets typographiques', () => {
    expect(toWinAnsi('Électricité ’ “x” – fin')).toBe('Électricité \u0092 \u0093x\u0094 \u0096 fin');
  });

  it('remplace par « ? » ce qui n’existe pas dans WinAnsi, et l’espace fine par une espace', () => {
    expect(toWinAnsi('ok 🙂')).toBe('ok ?');
    expect(toWinAnsi('12 000')).toBe('12 000');
  });
});

describe('bytesToBase64', () => {
  it('encode les octets en base64 standard', () => {
    expect(bytesToBase64(new TextEncoder().encode('%PDF-1.4'))).toBe(btoa('%PDF-1.4'));
  });
});
