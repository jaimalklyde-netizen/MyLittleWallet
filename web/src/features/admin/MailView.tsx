// Emails de MyLittleWallet : journal des envois (Brevo) et file du serveur.
import { useMemo, useState } from 'react';
import type { AdminEmails } from '../../lib/admin';
import { formatMoment, type DataItem } from '../../lib/adminData';
import { ItemList } from './ItemList';

export const EMAIL_STATUS_LABEL: Record<string, string> = {
  sent: 'Envoyé', failed: 'Échec', queued: 'En file d’attente', held: 'En attente', disabled: 'Désactivé',
};
const EVENT_LABEL: Record<string, string> = {
  requests: 'Envoyé', deferred: 'Retardé', softBounces: 'Rejet temporaire', delivered: 'Remis', loadedByProxy: 'Ouvert (proxy)', opened: 'Ouvert', clicks: 'Cliqué',
  hardBounces: 'Rejet définitif', bounces: 'Rejeté', blocked: 'Bloqué', invalid: 'Adresse invalide', error: 'Erreur', unsubscribed: 'Désabonné', spam: 'Signalé indésirable',
};
const KIND_LABEL: Record<string, string> = { receipt: 'Reçu', budget_alert: 'Alerte de budget', reminder: 'Rappel' };
// Ordre de lecture : l'état le plus avancé en dernier (un retard suivi d'une remise s'affiche « Remis »).
const EVENT_ORDER = Object.keys(EVENT_LABEL);

export function MailView({ emails }: { emails: AdminEmails }) {
  const [source, setSource] = useState<'journal' | 'file'>('journal');
  const journal = useMemo(
    () =>
      emails.brevo.emails.map((mail): DataItem => {
        const states = [...mail.etats].sort((a, b) => EVENT_ORDER.indexOf(a) - EVENT_ORDER.indexOf(b)).map((state) => EVENT_LABEL[state] ?? state);
        return {
          id: mail.id, title: mail.objet, sub: `${formatMoment(mail.date)} · ${mail.destinataire}`, value: states.at(-1), deleted: false,
          fields: [['Objet', mail.objet], ['Destinataire', mail.destinataire], ['Date', formatMoment(mail.date)], ['Suivi', states.join(', ')]],
        };
      }),
    [emails],
  );
  const queue = useMemo(
    () =>
      (emails.file ?? []).map((mail): DataItem => {
        const status = EMAIL_STATUS_LABEL[mail.statut] ?? mail.statut;
        const rows: DataItem['fields'] = [
          ['Objet', mail.objet], ['Destinataire', mail.destinataire], ['Type', KIND_LABEL[mail.type] ?? mail.type], ['État', status],
          ['Créé le', formatMoment(mail.creeLe)], ['Envoyé le', formatMoment(mail.envoyeLe)], ['Essais', String(mail.essais)],
        ];
        if (mail.recu) rows.push(['Numéro de reçu', mail.recu]);
        if (mail.erreur) rows.push(['Erreur', mail.erreur]);
        return { id: mail.id, title: mail.objet, sub: `${formatMoment(mail.creeLe)} · ${mail.destinataire}`, value: status, tone: mail.statut === 'failed' ? 'out' : undefined, deleted: false, fields: rows };
      }),
    [emails],
  );
  return (
    <>
      <div className="segmented segmented-two" role="group" aria-label="Source des mails">
        <button type="button" aria-pressed={source === 'journal'} onClick={() => setSource('journal')}>
          Envoyés
        </button>
        <button type="button" aria-pressed={source === 'file'} onClick={() => setSource('file')}>
          File du serveur
        </button>
      </div>
      {source === 'journal' ? (
        <>
          <p className="muted small">
            Mails de MyLittleWallet partis depuis {emails.brevo.jours} jours, codes de connexion compris.
            {emails.brevo.incomplet ? ' Journal trop long : les plus anciens manquent.' : ''}
          </p>
          {emails.brevo.disponible ? (
            <ItemList key="journal" items={journal} label="Mails envoyés" empty="Aucun mail envoyé." />
          ) : (
            <p className="notice" role="alert">
              Le journal Brevo ne répond pas.
            </p>
          )}
        </>
      ) : emails.file ? (
        <>
          <p className="muted small">Reçus, alertes et rappels préparés par le serveur, depuis le début.</p>
          <ItemList key="file" items={queue} label="File du serveur" empty="Aucun mail préparé." />
        </>
      ) : (
        <p className="notice" role="alert">
          La file est dans la base de données, qui ne répond pas.
        </p>
      )}
    </>
  );
}
