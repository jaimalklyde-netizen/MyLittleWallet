// Génération de PDF dans le navigateur, sans bibliothèque : pages A4, texte, tableaux à en-tête répété, pied de page numéroté.
// Polices standard Helvetica (WinAnsi, donc accents français). Les caractères hors WinAnsi deviennent « ? ».
// Les montants arrivent déjà formatés par l'appelant. Le fichier est écrit en octets (un caractère = un octet).

export interface PdfTable {
  head: string[];
  rows: string[][];
  /** Alignement de chaque colonne (défaut : gauche). */
  align?: ('left' | 'right')[];
  /** Largeurs relatives des colonnes (défaut : égales). */
  widths?: number[];
}

export interface PdfSection {
  heading?: string;
  lines?: string[];
  table?: PdfTable;
}

export interface PdfDocument {
  title: string;
  subtitle?: string;
  sections: PdfSection[];
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 42;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const BOTTOM = 56;
const BODY_SIZE = 10;
const TABLE_SIZE = 9;
const LINE_H = 14;
const ROW_H = 18;

// Caractères typographiques présents dans WinAnsi (codes 0x80 à 0x9F).
const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80,
  '…': 0x85,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '–': 0x96,
  '—': 0x97,
};

// Texte réduit à l'alphabet WinAnsi : une chaîne de caractères de code 0 à 255.
export function toWinAnsi(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (char === ' ' || char === ' ') out += ' ';
    else if (code >= 0x20 && code <= 0x7e) out += char;
    else if (code >= 0xa0 && code <= 0xff) out += char;
    else if (WIN_ANSI_EXTRA[char] !== undefined) out += String.fromCharCode(WIN_ANSI_EXTRA[char]);
    else out += '?';
  }
  return out;
}

function pdfText(text: string): string {
  const escaped = toWinAnsi(text).replace(/[\\()]/g, (char) => `\\${char}`).replace(/[\r\n]+/g, ' ');
  return `(${escaped})`;
}

// Largeur approchée d'un caractère Helvetica, en fraction de la taille de police.
function charWidth(char: string, bold: boolean): number {
  if (char === ' ' || char === ' ') return 0.278;
  if (/[0-9]/.test(char)) return 0.556;
  if (/[A-Z]/.test(char)) return bold ? 0.72 : 0.67;
  if (/[ijlI.,:;'!|]/.test(char)) return 0.26;
  if (/[ftrJ()\-]/.test(char)) return 0.34;
  if (/[mwMW@%]/.test(char)) return bold ? 0.89 : 0.83;
  return bold ? 0.61 : 0.5;
}

export function textWidth(text: string, size: number, bold = false): number {
  let total = 0;
  for (const char of text) total += charWidth(char, bold);
  return total * size;
}

// Tronque avec « … » pour tenir dans la largeur donnée.
function fit(text: string, maxWidth: number, size: number, bold: boolean): string {
  if (textWidth(text, size, bold) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 0 && textWidth(`${cut}…`, size, bold) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

// Coupe un paragraphe en lignes qui tiennent dans la largeur.
function wrap(text: string, maxWidth: number, size: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || textWidth(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines.map((line) => fit(line, maxWidth, size, false)) : [''];
}

export function buildPdf(doc: PdfDocument): Uint8Array<ArrayBuffer> {
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = PAGE_H - MARGIN;

  const newPage = () => {
    pages.push(ops);
    ops = [];
    y = PAGE_H - MARGIN;
  };
  const room = (height: number): boolean => {
    if (y - height >= BOTTOM) return false;
    newPage();
    return true;
  };
  const text = (x: number, baseline: number, value: string, size: number, bold: boolean, align: 'left' | 'right' = 'left') => {
    const px = align === 'right' ? x - textWidth(value, size, bold) : x;
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${px.toFixed(2)} ${baseline.toFixed(2)} Td ${pdfText(value)} Tj ET`);
  };
  const rule = (yPos: number, width: number) => {
    ops.push(`${width} w ${MARGIN.toFixed(2)} ${yPos.toFixed(2)} m ${(MARGIN + CONTENT_W).toFixed(2)} ${yPos.toFixed(2)} l S`);
  };

  const renderTable = (table: PdfTable) => {
    const columns = table.head.length;
    const weights = table.widths ?? Array.from({ length: columns }, () => 1);
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const widths = weights.map((weight) => (weight / total) * CONTENT_W);
    const starts: number[] = [];
    let x = MARGIN;
    for (const width of widths) {
      starts.push(x);
      x += width;
    }
    const drawRow = (cells: string[], bold: boolean) => {
      if (bold) ops.push(`q 0.92 g ${MARGIN.toFixed(2)} ${(y - ROW_H).toFixed(2)} ${CONTENT_W.toFixed(2)} ${ROW_H} re f Q`);
      cells.forEach((cell, index) => {
        const align = table.align?.[index] ?? 'left';
        const value = fit(cell, widths[index] - 8, TABLE_SIZE, bold);
        const tx = align === 'right' ? starts[index] + widths[index] - 4 : starts[index] + 4;
        text(tx, y - 12.5, value, TABLE_SIZE, bold, align);
      });
      y -= ROW_H;
      rule(y, 0.4);
    };
    room(ROW_H * 2);
    drawRow(table.head, true);
    for (const row of table.rows) {
      if (room(ROW_H)) drawRow(table.head, true);
      drawRow(row, false);
    }
  };

  text(MARGIN, y - 16, doc.title, 16, true);
  y -= 26;
  if (doc.subtitle) {
    text(MARGIN, y - 10, doc.subtitle, 9, false);
    y -= 16;
  }
  y -= 6;

  for (const section of doc.sections) {
    if (section.heading) {
      room(40);
      text(MARGIN, y - 12, section.heading, 12, true);
      y -= 22;
    }
    for (const paragraph of section.lines ?? []) {
      for (const line of wrap(paragraph, CONTENT_W, BODY_SIZE)) {
        room(LINE_H);
        text(MARGIN, y - 10, line, BODY_SIZE, false);
        y -= LINE_H;
      }
    }
    if (section.table) renderTable(section.table);
    y -= 12;
  }
  pages.push(ops);

  const footer = 'MyLittleWallet';
  const total = pages.length;
  const pageOps = pages.map((content, index) => [
    ...content,
    `BT /F1 8 Tf ${MARGIN.toFixed(2)} 28.00 Td ${pdfText(`${footer} · page ${index + 1} sur ${total}`)} Tj ET`,
  ]);

  return assemble(doc.title, pageOps);
}

// Assemble le fichier : objets, table de références croisées (xref) et pied de fichier.
function assemble(title: string, pageOps: string[][]): Uint8Array<ArrayBuffer> {
  const pageCount = pageOps.length;
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets: number[] = [];
  const object = (num: number, body: string) => {
    offsets[num] = out.length;
    out += `${num} 0 obj\n${body}\nendobj\n`;
  };

  const kids = pageOps.map((_, index) => `${6 + index * 2} 0 R`).join(' ');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  object(5, `<< /Title ${pdfText(title)} /Producer (MyLittleWallet) >>`);
  pageOps.forEach((content, index) => {
    const pageNum = 6 + index * 2;
    const contentNum = pageNum + 1;
    object(
      pageNum,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>`,
    );
    const stream = content.join('\n');
    object(contentNum, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });

  const count = offsets.length;
  const xrefOffset = out.length;
  out += `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let num = 1; num < count; num += 1) {
    out += `${String(offsets[num]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const bytes = new Uint8Array(new ArrayBuffer(out.length));
  for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

// Base64 d'octets, par morceaux pour ne pas dépasser la pile du navigateur.
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
