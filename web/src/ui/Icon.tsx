// Icônes monochromes en SVG (aucun emoji). Tracés dessinés pour ce projet.

export type IconName =
  | 'home'
  | 'list'
  | 'briefcase'
  | 'settings'
  | 'plus'
  | 'mic'
  | 'check'
  | 'backspace'
  | 'trash'
  | 'chevron'
  | 'refresh'
  | 'ai'
  | 'copy'
  | 'speaker'
  | 'play'
  | 'pause'
  | 'history'
  | 'chat'
  | 'back';

const PATHS: Record<IconName, string[]> = {
  ai: ['M10 4l1.5 4.5L16 10l-4.5 1.5L10 16l-1.5-4.5L4 10l4.5-1.5z', 'M17.5 14l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z'],
  copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
  speaker: ['M4 9.5h3.5L12 6v12l-4.5-3.5H4z', 'M15.5 9a4 4 0 0 1 0 6', 'M18.5 6.5a7.5 7.5 0 0 1 0 11'],
  play: ['M7 5.5v13l11-6.5z'],
  pause: ['M8.5 5.5v13', 'M15.5 5.5v13'],
  history: ['M3 12a9 9 0 1 0 2.6-6.4', 'M3 4v4.5h4.5', 'M12 7.5V12l3 2'],
  chat: ['M4 5h16v11H9l-5 4z'],
  refresh: ['M19.5 12a7.5 7.5 0 1 1-2.2-5.3', 'M19.5 4.5v4h-4'],
  backspace: ['M20 6H9l-5 6 5 6h11a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1z', 'M13 10l4 4', 'M17 10l-4 4'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
  chevron: ['M9 5l7 7-7 7'],
  back: ['M15 5l-7 7 7 7'],
  home: ['M3 10.5 12 3.5l9 7V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z'],
  list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  briefcase: ['M3 8h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z', 'M9 8V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2'],
  settings: ['M4 7h10', 'M18 7h2', 'M4 17h2', 'M10 17h10', 'M14 4.5v5', 'M8 14.5v5'],
  plus: ['M12 5v14', 'M5 12h14'],
  mic: ['M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3z', 'M5.5 11.5a6.5 6.5 0 0 0 13 0', 'M12 18v2.5'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
};

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
