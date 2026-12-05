import { useId, useState } from 'react';
import { formatGNF } from '../format';

// Graphiques SVG sans bibliothèque. Couleurs sobres, lisibles dans les trois thèmes.
// Valeurs exactes au survol (title) et tableau accessible en alternative (ValueTable).
const PALETTE = ['#007AFF', '#34C759', '#FF9500', '#AF52DE', '#FF2D55', '#5AC8FA', '#FFCC00', '#8E8E93'];

export interface DonutItem {
  label: string;
  value: number;
}

export function DonutChart({ items }: { items: DonutItem[] }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="donut">
      <svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label="Répartition des dépenses par catégorie">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--fill)" strokeWidth="18" />
        {total > 0 &&
          items.map((item, index) => {
            const length = (item.value / total) * circumference;
            const segment = (
              <circle
                key={`${index}-${item.label}`}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={PALETTE[index % PALETTE.length]}
                strokeWidth="18"
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 70 70)"
              />
            );
            offset += length;
            return segment;
          })}
      </svg>
      <ul className="legend">
        {items.map((item, index) => (
          <li key={`${index}-${item.label}`}>
            <span className="swatch" style={{ background: PALETTE[index % PALETTE.length] }} aria-hidden="true" />
            <span className="legend-label">{item.label}</span>
            <span className="num legend-value">
              {formatGNF(item.value)}
              {total > 0 ? ` · ${Math.round((item.value / total) * 100)} %` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BarChart({
  values,
  labels,
  average,
  label = 'Dépenses par jour du mois',
  labelEvery = 5,
}: {
  values: number[];
  labels: string[];
  average: number;
  label?: string;
  /** Une étiquette sur N (1 = toutes). */
  labelEvery?: number;
}) {
  const width = 320;
  const height = 140;
  const top = 8;
  const bottom = 22;
  const max = Math.max(1, ...values);
  const barWidth = width / values.length;
  const averageY = height - bottom - (average / max) * (height - top - bottom);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={label}>
      {values.map((value, index) => {
        const barHeight = (value / max) * (height - top - bottom);
        return (
          <rect
            key={labels[index]}
            x={index * barWidth + barWidth * 0.2}
            y={height - bottom - barHeight}
            width={barWidth * 0.6}
            height={Math.max(barHeight, value > 0 ? 2 : 0)}
            rx="2"
            fill="var(--accent)"
            opacity={value > 0 ? 1 : 0.18}
          >
            <title>{`${labels[index]} : ${formatGNF(value)}`}</title>
          </rect>
        );
      })}
      {average > 0 && (
        <line x1="0" x2={width} y1={averageY} y2={averageY} stroke="var(--text-2)" strokeDasharray="4 4" strokeWidth="1" />
      )}
      {labels
        .map((text, index) => ({ text, index }))
        .filter(({ index }) => index === 0 || (index + 1) % labelEvery === 0)
        .map(({ text, index }) => (
          <text key={text} x={index * barWidth + barWidth / 2} y={height - 6} fontSize="10" textAnchor="middle" fill="var(--text-2)">
            {text}
          </text>
        ))}
    </svg>
  );
}

export interface LineSeries {
  label: string;
  /** Une valeur par étiquette ; null = pas de point (jour à venir). */
  values: (number | null)[];
  color: string;
  dashed?: boolean;
}

export function LineChart({ labels, series, label }: { labels: string[]; series: LineSeries[]; label: string }) {
  const width = 320;
  const height = 160;
  const top = 10;
  const bottom = 22;
  const side = 6;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  const span = max - min || 1;
  const x = (i: number) => side + (i / Math.max(1, labels.length - 1)) * (width - side * 2);
  const y = (v: number) => top + (1 - (v - min) / span) * (height - top - bottom);
  const zeroY = y(0);

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={label}>
      <line x1={side} x2={width - side} y1={zeroY} y2={zeroY} stroke="var(--text-2)" strokeWidth="1" opacity="0.4" />
      {series.map((s) => {
        const points = s.values.flatMap((v, i) => (v === null ? [] : [`${x(i)},${y(v)}`]));
        return (
          <polyline
            key={s.label}
            points={points.join(' ')}
            fill="none"
            stroke={s.color}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeDasharray={s.dashed ? '4 4' : undefined}
          />
        );
      })}
      {series.map((s) =>
        s.values.map((v, i) =>
          v === null ? null : (
            <circle key={`${s.label}-${i}`} cx={x(i)} cy={y(v)} r="7" fill="transparent">
              <title>{`${s.label}, ${labels[i]} : ${formatGNF(v)}`}</title>
            </circle>
          ),
        ),
      )}
      {labels
        .map((text, index) => ({ text, index }))
        .filter(({ index }) => index === 0 || (index + 1) % 5 === 0)
        .map(({ text, index }) => (
          <text key={text} x={x(index)} y={height - 6} fontSize="10" textAnchor="middle" fill="var(--text-2)">
            {text}
          </text>
        ))}
    </svg>
  );
}

// Équivalent textuel d'un graphique. Replié par défaut ; le bouton annonce son état (aria-expanded) et se referme.
// L'état est local : quitter l'écran le replie.
export function ValueTable({
  caption,
  head,
  rows,
  openLabel = 'Voir les valeurs',
  closeLabel = 'Masquer les valeurs',
  defaultOpen = false,
}: {
  caption: string;
  head: string[];
  rows: string[][];
  openLabel?: string;
  closeLabel?: string;
  /** Tableau déplié dès l'affichage (valeurs visibles par défaut). */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="chart-table">
      <button
        type="button"
        className="chart-toggle"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${open ? closeLabel : openLabel} : ${caption}`}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? closeLabel : openLabel}
      </button>
      <div id={id} hidden={!open}>
        <table>
          <caption className="muted">{caption}</caption>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={`${rowIndex}-${row[0]}`}>
                {row.map((cell, i) => (
                  <td key={i} className={i > 0 ? 'num' : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
