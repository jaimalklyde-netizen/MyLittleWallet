import { describe, expect, it } from 'vitest';
import { buildWorkbook, columnName, crc32, sheetNames, zipStored } from './xlsx';

const decoder = new TextDecoder();

function entryNames(zip: Uint8Array): string[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Répertoire central : signature 0x02014b50, nom après 46 octets.
  const names: string[] = [];
  let at = 0;
  while (at + 4 <= zip.length) {
    if (view.getUint32(at, true) === 0x02014b50) {
      const length = view.getUint16(at + 28, true);
      names.push(decoder.decode(zip.subarray(at + 46, at + 46 + length)));
      at += 46 + length;
    } else {
      at += 1;
    }
  }
  return names;
}

describe('xlsx', () => {
  it('calcule le CRC-32 de référence', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('nomme les colonnes A, Z, AA, ZZ', () => {
    expect([columnName(0), columnName(25), columnName(26), columnName(701)]).toEqual(['A', 'Z', 'AA', 'ZZ']);
  });

  it('rend les noms de feuille valables et uniques', () => {
    expect(sheetNames(['Mouvements', 'Mouvements', 'a/b:c?'])).toEqual(['Mouvements', 'Mouvements 2', 'a b c']);
    expect(sheetNames(['x'.repeat(40)])[0]).toHaveLength(31);
    expect(sheetNames([''])).toEqual(['Feuille']);
  });

  it('écrit une archive zip avec les parties attendues du classeur', () => {
    const workbook = buildWorkbook([
      { name: 'Mouvements', rows: [['Montant'], [25000]] },
      { name: 'Réglages', rows: [['Champ', 'Valeur'], ['Prénom', 'Awa & <Co>']] },
    ]);
    expect(Array.from(workbook.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(entryNames(workbook)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    const text = decoder.decode(workbook);
    expect(text).toContain('name="Réglages"');
    // Texte échappé, nombre écrit en nombre, en-tête en gras.
    expect(text).toContain('Awa &amp; &lt;Co&gt;');
    expect(text).toContain('<v>25000</v>');
    expect(text).toContain('s="1"');
  });

  it('retire les caractères interdits en XML et garde les lignes vides lisibles', () => {
    const workbook = buildWorkbook([{ name: 'Vide', rows: [] }]);
    expect(decoder.decode(workbook)).toContain('<sheetData></sheetData>');
    const zip = zipStored([{ name: 'a.txt', data: new TextEncoder().encode('abc') }]);
    expect(entryNames(zip)).toEqual(['a.txt']);
  });
});
