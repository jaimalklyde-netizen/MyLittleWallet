import { Icon } from './Icon';

// Pavé numérique à l'écran : pas de clavier natif, donc aucun décalage de page. Touches de 56 px minimum.
export function Numpad({ onDigit, onBackspace }: { onDigit: (digit: string) => void; onBackspace: () => void }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0'];
  return (
    <div className="numpad" role="group" aria-label="Pavé numérique">
      {keys.map((key) => (
        <button key={key} type="button" className="numpad-key" onClick={() => onDigit(key)}>
          {key}
        </button>
      ))}
      <button type="button" className="numpad-key numpad-key-icon" onClick={onBackspace} aria-label="Effacer le dernier chiffre">
        <Icon name="backspace" size={26} />
      </button>
    </div>
  );
}
