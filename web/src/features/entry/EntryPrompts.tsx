// Fenêtres affichées à l'entrée dans l'application :
// 1. Guide d'installation sur l'écran d'accueil, quand l'application est ouverte dans le navigateur d'un téléphone.
// 2. Activation des notifications push : un seul bouton « OK », affiché à chaque entrée tant que ce n'est pas autorisé.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { enablePush, markPushGateSeen, pushGateNeeded } from '../../lib/push';
import { notificationPermission } from '../../lib/notify';
import { canPromptInstall, installGuideNeeded, markInstallGuideSeen, mobilePlatform, onInstallPromptChange, promptInstall } from '../../lib/install';

type Step = 'install' | 'push' | null;

function firstStep(signedIn: boolean): Step {
  if (installGuideNeeded()) return 'install';
  if (signedIn && pushGateNeeded()) return 'push';
  return null;
}

function Prompt({ labelledBy, locked, onClose, children }: { labelledBy: string; locked: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet sheet-center entry-prompt"
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        // Échap ou retour Android : la fenêtre des notifications ne se ferme que par « OK ».
        event.preventDefault();
        if (!locked) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

function ShareIcon() {
  return (
    <svg className="inline-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Démonstration : les étapes s'allument l'une après l'autre (immobile si l'utilisateur réduit les animations).
function DemoSteps({ steps }: { steps: ReactNode[] }) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setActive((i) => (i + 1) % steps.length), 1800);
    return () => window.clearInterval(timer);
  }, [steps.length]);
  return (
    <ol className="install-steps">
      {steps.map((step, index) => (
        <li key={index} className={index === active ? 'is-active' : undefined}>
          <span className="install-step-number" aria-hidden="true">
            {index + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

function InstallGuide({ onDone }: { onDone: () => void }) {
  const platform = mobilePlatform();
  const [canInstall, setCanInstall] = useState(canPromptInstall);
  useEffect(() => onInstallPromptChange(() => setCanInstall(canPromptInstall())), []);

  async function install() {
    await promptInstall();
    onDone();
  }

  const steps: ReactNode[] =
    platform === 'ios'
      ? [
          <>
            Touche <ShareIcon /> <strong>Partager</strong> en bas de Safari.
          </>,
          <>
            Choisis <strong>Sur l’écran d’accueil</strong>.
          </>,
          <>
            Touche <strong>Ajouter</strong>, puis ouvre MyLittleWallet depuis son icône.
          </>,
        ]
      : [
          <>
            Touche le menu <strong>⋮</strong> en haut à droite du navigateur.
          </>,
          <>
            Choisis <strong>Installer l’application</strong> ou <strong>Ajouter à l’écran d’accueil</strong>.
          </>,
          <>
            Confirme, puis ouvre MyLittleWallet depuis son icône.
          </>,
        ];

  return (
    <Prompt labelledBy="install-title" locked={false} onClose={onDone}>
      <h2 id="install-title" className="sheet-title">
        📲 Ajoute l’application à ton écran d’accueil
      </h2>
      <p>Elle s’ouvre comme une vraie application, fonctionne hors ligne et reçoit les rappels sur ton téléphone.</p>
      {platform === 'android' && canInstall ? null : <DemoSteps steps={steps} />}
      <div className="actions">
        {platform === 'android' && canInstall && (
          <button type="button" className="btn-primary" onClick={() => void install()}>
            Installer
          </button>
        )}
        <button type="button" className={platform === 'android' && canInstall ? 'btn-secondary' : 'btn-primary'} onClick={onDone}>
          J’ai compris
        </button>
      </div>
    </Prompt>
  );
}

function PushGate({ onDone }: { onDone: () => void }) {
  const [blocked, setBlocked] = useState(() => notificationPermission() === 'denied');
  const [busy, setBusy] = useState(false);

  async function accept() {
    if (blocked) {
      onDone(); // l'autorisation se donne dans les réglages du navigateur ; la fenêtre revient à la prochaine entrée
      return;
    }
    setBusy(true);
    markPushGateSeen();
    const result = await enablePush();
    setBusy(false);
    if (result === 'denied') setBlocked(true);
    else onDone();
  }

  return (
    <Prompt labelledBy="push-title" locked onClose={onDone}>
      <h2 id="push-title" className="sheet-title">
        🔔 Notifications
      </h2>
      {blocked ? (
        <p>
          Les notifications sont bloquées. Touche le cadenas à gauche de l’adresse (ou Réglages du téléphone, puis l’application), choisis{' '}
          <strong>Notifications : Autoriser</strong>, puis rouvre l’application.
        </p>
      ) : (
        <p>Rappels d’échéance, alertes de budget et rappels de saisie arrivent sur ce téléphone, même application fermée. Touche OK, puis Autoriser.</p>
      )}
      <div className="actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void accept()}>
          OK
        </button>
      </div>
    </Prompt>
  );
}

export function EntryPrompts({ signedIn, onOpenChange }: { signedIn: boolean; onOpenChange: (open: boolean) => void }) {
  const [step, setStep] = useState<Step>(() => firstStep(signedIn));
  useEffect(() => onOpenChange(step !== null), [step, onOpenChange]);

  // Connexion ou inscription terminée : la fenêtre des notifications s'affiche aussitôt.
  useEffect(() => {
    setStep((current) => current ?? firstStep(signedIn));
    // Retour dans l'application (déjà ouverte en arrière-plan) : même vérification qu'à l'ouverture.
    const onVisible = () => {
      if (document.visibilityState === 'visible') setStep((current) => current ?? firstStep(signedIn));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [signedIn]);

  if (step === 'install') {
    return (
      <InstallGuide
        onDone={() => {
          markInstallGuideSeen();
          setStep(signedIn && pushGateNeeded() ? 'push' : null);
        }}
      />
    );
  }
  if (step === 'push') return <PushGate onDone={() => setStep(null)} />;
  return null;
}
