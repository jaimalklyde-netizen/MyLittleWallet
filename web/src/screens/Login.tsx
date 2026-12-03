import { AuthForm } from '../ui/AuthForm';

// Déconnectée : seule la connexion est proposée. Les données restent sur l'appareil et reviennent à la connexion.
export function Login() {
  return (
    <div className="onboarding">
      <section className="onboarding-step">
        <h1 className="title">Connexion</h1>
        <p className="muted">
          Entrez votre adresse email. Vous recevez un code : une fois connectée, vous restez connectée sur cet appareil.
          Vos données et vos réglages sont conservés.
        </p>
        <AuthForm onDone={() => undefined} submitLabel="Se connecter" />
      </section>
    </div>
  );
}
