import { useState } from 'react';
import { db } from '../db';
import { writeThemePref, readThemePref, THEME_OPTIONS, type ThemePref } from '../theme';
import { formatGNF } from '../format';

// Premier lancement, sans compte. Cinq étapes, toutes sautables sauf le thème.
const TYPICAL_AMOUNTS = [
  { id: 'cat-loyer', label: 'Loyer', hint: 'par mois' },
  { id: 'cat-essence', label: 'Carburant', hint: 'par semaine' },
  { id: 'cat-nourriture', label: 'Repas', hint: 'par jour' },
  { id: 'cat-transport', label: 'Transport', hint: 'par jour' },
  { id: 'cat-factures', label: 'Électricité ou eau', hint: 'par mois' },
  { id: 'cat-plaisir', label: 'Loisirs', hint: 'par mois' },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '').slice(0, 10);
}

// La fin de l'onboarding passe le profil à onboardingDone : l'accueil s'affiche via la lecture réactive.
export function Onboarding({ onFinish }: { onFinish?: () => void }) {
  const [step, setStep] = useState(0);
  const [theme, setTheme] = useState<ThemePref>(readThemePref);
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [alertPercent, setAlertPercent] = useState('80');
  const [budget, setBudget] = useState('');
  const [typical, setTypical] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const emailValid = email.trim() === '' || EMAIL_PATTERN.test(email.trim());
  const last = step === 4;
  const percentValue = Number(alertPercent);
  const percentValid = alertPercent === '' || (percentValue >= 1 && percentValue <= 200);

  function chooseTheme(pref: ThemePref) {
    setTheme(pref);
    writeThemePref(pref);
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
        email: !skipAll && emailValid && email.trim() ? email.trim() : current.email,
        alertPercent: !skipAll && percentValid && percentValue > 0 ? Math.round(percentValue) : undefined,
        monthlyBudget: !skipAll && Number(budget) > 0 ? Number(budget) : current.monthlyBudget,
        typicalAmounts: amounts,
        onboardingDone: true,
      });
    }
    setSaving(false);
    onFinish?.();
  }

  return (
    <div className="onboarding">
      <div className="onboarding-progress" aria-label={`Étape ${step + 1} sur 5`}>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className={i <= step ? 'dot dot-on' : 'dot'} />
        ))}
      </div>

      {step === 0 && (
        <section className="onboarding-step">
          <h1 className="title">Bienvenue</h1>
          <p className="muted">Enregistrez vos dépenses et vos entrées, sans compte et sans connexion.</p>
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

      {step === 1 && (
        <section className="onboarding-step">
          <h1 className="title">Reçus et alertes</h1>
          <p className="muted">Adresse pour recevoir vos reçus et les alertes de budget. Facultatif.</p>
          <label className="field">
            <span>Adresse email</span>
            <input
              type="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="vous@exemple.com"
            />
          </label>
          {!emailValid && <p className="error">Adresse email incorrecte.</p>}
        </section>
      )}

      {step === 2 && (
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

      {step === 3 && (
        <section className="onboarding-step">
          <h1 className="title">Budget mensuel</h1>
          <p className="muted">Montant affiché sur l’accueil. Facultatif.</p>
          <label className="field">
            <span>Budget par mois (GNF)</span>
            <input
              inputMode="numeric"
              value={budget ? Number(budget).toLocaleString('fr-FR').replace(/ /g, ' ') : ''}
              onChange={(e) => setBudget(digitsOnly(e.target.value))}
              placeholder="0"
            />
          </label>
          {Number(budget) > 0 && <p className="muted">{formatGNF(Number(budget))} par mois</p>}
        </section>
      )}

      {step === 4 && (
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
                value={typical[item.id] ? Number(typical[item.id]).toLocaleString('fr-FR').replace(/ /g, ' ') : ''}
                onChange={(e) => setTypical({ ...typical, [item.id]: digitsOnly(e.target.value) })}
                placeholder="0"
              />
            </label>
          ))}
        </section>
      )}

      <div className="onboarding-actions">
        {step > 0 && (
          <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)}>
            Retour
          </button>
        )}
        {!last && (
          <button type="button" className="btn-primary" disabled={(!emailValid && step === 1) || (!percentValid && step === 2)} onClick={() => setStep(step + 1)}>
            Continuer
          </button>
        )}
        {last && (
          <button type="button" className="btn-primary" disabled={saving} onClick={() => void finish(false)}>
            Commencer
          </button>
        )}
        {step > 0 && (
          <button type="button" className="link-button" disabled={saving} onClick={() => void finish(true)}>
            Passer et commencer
          </button>
        )}
      </div>
    </div>
  );
}
