import { useState } from 'react';
import { db } from '../db';
import { requestSync } from '../lib/sync/engine';
import { AuthForm } from '../ui/AuthForm';
import { writeThemePref, readThemePref, THEME_OPTIONS, type ThemePref } from '../theme';
import { formatGNF } from '../format';

// Premier lancement : le compte d'abord (adresse, puis code reçu par email), puis les réglages.
// Un compte qui existe déjà sur le serveur reprend ses réglages : l'accueil s'affiche sans refaire l'onboarding.
const TYPICAL_AMOUNTS = [
  { id: 'cat-loyer', label: 'Loyer', hint: 'par mois' },
  { id: 'cat-essence', label: 'Carburant', hint: 'par semaine' },
  { id: 'cat-nourriture', label: 'Repas', hint: 'par jour' },
  { id: 'cat-transport', label: 'Transport', hint: 'par jour' },
  { id: 'cat-factures', label: 'Électricité ou eau', hint: 'par mois' },
  { id: 'cat-plaisir', label: 'Loisirs', hint: 'par mois' },
];

const PAYMENT_CHOICES = ['Espèces', 'Orange Money', 'MTN MoMo', 'Autre'];
const STEP_COUNT = 6;

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

// La fin de l'onboarding passe le profil à onboardingDone : l'accueil s'affiche via la lecture réactive.
export function Onboarding() {
  const [step, setStep] = useState(0);
  const [theme, setTheme] = useState<ThemePref>(readThemePref);
  const [firstName, setFirstName] = useState('');
  const [payments, setPayments] = useState<string[]>(PAYMENT_CHOICES.slice(0, 3));
  const [location, setLocation] = useState<boolean>(false);
  const [alertPercent, setAlertPercent] = useState('80');
  const [budget, setBudget] = useState('');
  const [typical, setTypical] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const percentValue = Number(alertPercent);
  const percentValid = alertPercent === '' || (percentValue >= 1 && percentValue <= 200);

  function chooseTheme(pref: ThemePref) {
    setTheme(pref);
    writeThemePref(pref);
  }

  function togglePayment(mode: string) {
    setPayments((current) => (current.includes(mode) ? current.filter((item) => item !== mode) : [...current, mode]));
  }

  async function finish(skipAll: boolean) {
    setSaving(true);
    const current = await db.profile.get('me');
    if (current) {
      const amounts: Record<string, number> = {};
      if (!skipAll) {
        for (const item of TYPICAL_AMOUNTS) {
          const value = Number(typical[item.id] ?? '');
          if (value > 0) amounts[item.id] = value;
        }
      }
      await db.profile.put({
        ...current,
        firstName: !skipAll && firstName.trim() ? firstName.trim() : current.firstName,
        // Adresse des reçus et des alertes : celle du compte, par défaut.
        email: current.email ?? current.accountEmail,
        paymentModes: !skipAll && payments.length > 0 ? payments : current.paymentModes,
        locationConsent: !skipAll ? location : current.locationConsent ?? false,
        alertPercent: !skipAll && percentValid && percentValue > 0 ? Math.round(percentValue) : undefined,
        monthlyBudget: !skipAll && Number(budget) > 0 ? Number(budget) : current.monthlyBudget,
        typicalAmounts: amounts,
        onboardingDone: true,
      });
    }
    setSaving(false);
    void requestSync();
  }

  return (
    <div className="onboarding">
      <div className="onboarding-progress" aria-label={`Étape ${step + 1} sur ${STEP_COUNT}`}>
        {Array.from({ length: STEP_COUNT }, (_, i) => (
          <span key={i} className={i <= step ? 'dot dot-on' : 'dot'} />
        ))}
      </div>

      {step === 0 && (
        <section className="onboarding-step">
          <h1 className="title">Votre compte</h1>
          <p className="muted">
            Entrez votre adresse email : un code de connexion vous est envoyé. Une fois connectée, vous restez connectée
            sur cet appareil.
          </p>
          <AuthForm onDone={() => setStep(1)} submitLabel="Continuer" />
        </section>
      )}

      {step === 1 && (
        <section className="onboarding-step">
          <h1 className="title">Bienvenue</h1>
          <p className="muted">Enregistrez vos dépenses et vos entrées, même sans connexion.</p>
          <label className="field">
            <span>Prénom (facultatif)</span>
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={40} autoComplete="given-name" />
          </label>
          <div className="field">
            <span>Thème</span>
            <div className="segmented" role="group" aria-label="Thème">
              {THEME_OPTIONS.map((opt) => (
                <button key={opt.value} type="button" aria-pressed={theme === opt.value} onClick={() => chooseTheme(opt.value)}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="onboarding-step">
          <h1 className="title">Paiement et localisation</h1>
          <div className="field">
            <span>Modes de paiement que vous utilisez</span>
            <div className="chips" role="group" aria-label="Modes de paiement">
              {PAYMENT_CHOICES.map((mode) => (
                <button key={mode} type="button" className="chip" aria-pressed={payments.includes(mode)} onClick={() => togglePayment(mode)}>
                  {mode}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>Enregistrer la position de chaque opération ?</span>
            <div className="segmented segmented-two" role="group" aria-label="Localisation des opérations">
              <button type="button" aria-pressed={location} onClick={() => setLocation(true)}>
                Oui, avec mon accord
              </button>
              <button type="button" aria-pressed={!location} onClick={() => setLocation(false)}>
                Plus tard
              </button>
            </div>
            <p className="muted small">
              La position améliore les prévisions. Elle reste dans vos données et peut être localisée ou retirée à tout moment
              dans les réglages.
            </p>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="onboarding-step">
          <h1 className="title">Alerte de dépenses</h1>
          <p className="muted">
            Vous recevez une alerte (mail, notification) quand les dépenses du mois atteignent ce pourcentage de vos entrées.
            Facultatif : sans pourcentage, pas d’alerte.
          </p>
          <label className="field">
            <span>Pourcentage des entrées (%)</span>
            <input
              inputMode="numeric"
              value={alertPercent}
              onChange={(e) => setAlertPercent(e.target.value.replace(/\D/g, '').slice(0, 3))}
              placeholder="80"
            />
          </label>
          {!percentValid && <p className="error">Entrez un pourcentage entre 1 et 200.</p>}
        </section>
      )}

      {step === 4 && (
        <section className="onboarding-step">
          <h1 className="title">Budget mensuel</h1>
          <p className="muted">Montant affiché sur l’accueil. Facultatif.</p>
          <label className="field">
            <span>Budget par mois (GNF)</span>
            <input
              inputMode="numeric"
              value={budget ? Number(budget).toLocaleString('fr-FR').replace(/ /g, ' ') : ''}
              onChange={(e) => setBudget(digitsOnly(e.target.value))}
              placeholder="0"
            />
          </label>
          {Number(budget) > 0 && <p className="muted">{formatGNF(Number(budget))} par mois</p>}
        </section>
      )}

      {step === 5 && (
        <section className="onboarding-step">
          <h1 className="title">Montants habituels</h1>
          <p className="muted">Ils aident à reconnaître la catégorie de vos dépenses. Facultatif.</p>
          {TYPICAL_AMOUNTS.map((item) => (
            <label className="field" key={item.id}>
              <span>
                {item.label} <span className="muted">({item.hint})</span>
              </span>
              <input
                inputMode="numeric"
                value={typical[item.id] ? Number(typical[item.id]).toLocaleString('fr-FR').replace(/ /g, ' ') : ''}
                onChange={(e) => setTypical({ ...typical, [item.id]: digitsOnly(e.target.value) })}
                placeholder="0"
              />
            </label>
          ))}
        </section>
      )}

      {step > 0 && (
        <div className="onboarding-actions">
          <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)}>
            Retour
          </button>
          {step < STEP_COUNT - 1 && (
            <button type="button" className="btn-primary" disabled={(step === 3 && !percentValid)} onClick={() => setStep(step + 1)}>
              Continuer
            </button>
          )}
          {step === STEP_COUNT - 1 && (
            <button type="button" className="btn-primary" disabled={saving} onClick={() => void finish(false)}>
              Commencer
            </button>
          )}
          <button type="button" className="link-button" disabled={saving} onClick={() => void finish(true)}>
            Passer et commencer
          </button>
        </div>
      )}
    </div>
  );
}
