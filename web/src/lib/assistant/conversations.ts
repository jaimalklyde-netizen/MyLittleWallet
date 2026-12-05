// Suppression d'une conversation de l'assistant. Chaque message part vers le serveur avec une marque de suppression
// (deletedAt) : les autres appareils du compte retirent les mêmes messages à la synchro. Rien n'est effacé côté serveur.

import { db } from '../../db';
import { enqueueRecord } from '../sync/records';

// Renvoie le nombre de messages retirés de cet appareil.
export async function deleteConversation(conversationId: string, now = new Date()): Promise<number> {
  const stamp = now.toISOString();
  let removed = 0;
  await db.transaction('rw', [db.assistantMessages, db.outbox], async () => {
    const messages = await db.assistantMessages.where('conversation').equals(conversationId).toArray();
    for (const message of messages) {
      // Un message sans identifiant stable (ancienne version) n'a pas de clé côté serveur : il est seulement retiré ici.
      if (message.uid) {
        await enqueueRecord(
          'assistantMessage',
          message.uid,
          stamp,
          { uid: message.uid, conversation: message.conversation, role: message.role, text: message.text, createdAt: message.createdAt },
          stamp,
        );
      }
    }
    removed = await db.assistantMessages.where('conversation').equals(conversationId).delete();
  });
  return removed;
}
