// Documents PDF : téléchargement sur l'appareil, ou envoi par email via le serveur (pièce jointe).
// L'envoi exige une session ; le serveur limite le nombre de documents par jour.

import { sessionToken } from './auth';
import { ApiError, apiRequest } from './sync/api';
import { bytesToBase64 } from './pdf';
import { isNativeApp, shareFile } from './native';

const SEND_TIMEOUT_MS = 60_000;

// Enregistre un fichier : téléchargement dans un navigateur, menu de partage dans l'application Android.
export async function saveFile(bytes: Uint8Array<ArrayBuffer>, filename: string, type: string): Promise<void> {
  if (isNativeApp()) return shareFile(bytes, filename);
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Révoquer tout de suite peut annuler le téléchargement sur un appareil lent.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function downloadPdf(bytes: Uint8Array<ArrayBuffer>, filename: string): void {
  void saveFile(bytes, filename, 'application/pdf');
}

export interface DocumentEmail {
  to: string;
  subject: string;
  filename: string;
  message: string;
  bytes: Uint8Array<ArrayBuffer>;
}

// Envoie le PDF par email. Lève une ApiError (statut HTTP) ou une erreur réseau.
export async function emailDocument(input: DocumentEmail): Promise<void> {
  const token = await sessionToken();
  if (!token) throw new ApiError(401);
  await apiRequest<{ sent: boolean }>('/v1/documents/email', {
    method: 'POST',
    token,
    timeoutMs: SEND_TIMEOUT_MS,
    body: {
      to: input.to.trim(),
      subject: input.subject,
      filename: input.filename,
      message: input.message,
      pdfBase64: bytesToBase64(input.bytes),
    },
  });
}

// Message affiché à l'utilisateur selon l'échec : jamais de détail technique.
export function documentErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'Envoi impossible : le serveur n’est pas configuré sur cet appareil.';
    if (error.status === 400) return 'Document ou adresse refusé. Vérifiez l’adresse email.';
    if (error.status === 401 || error.status === 403) return 'Connectez-vous à nouveau pour envoyer un document.';
    if (error.status === 429) return 'Limite de documents envoyés atteinte pour aujourd’hui.';
    if (error.status === 503) return 'L’envoi par email n’est pas disponible pour le moment.';
  }
  return 'Pas de connexion : réessayez quand le réseau revient.';
}

export const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
