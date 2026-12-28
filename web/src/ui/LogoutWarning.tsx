import { useEffect, useState } from 'react';
import { canSignBackIn } from '../lib/auth';

// Affiché avec la question de déconnexion, seulement si une reconnexion est impossible en ce moment.
export function LogoutWarning() {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    let active = true;
    void canSignBackIn().then((ok) => {
      if (active) setBlocked(!ok);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <p role="alert" className="small">
      {blocked && (
        <strong>
          Attention : le serveur ne répond pas. Tant qu’il est coupé, la reconnexion est impossible et les données de cet appareil,
          conservées, ne sont plus accessibles.
        </strong>
      )}
    </p>
  );
}
