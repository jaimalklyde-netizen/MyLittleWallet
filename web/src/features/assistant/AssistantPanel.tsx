import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { db, type AssistantMessage } from '../../db';
import { localDate } from '../../format';
import { EXAMPLES, NOT_UNDERSTOOD, respond, type Action, type EngineContext, type Pending } from '../../lib/assistant/engine';
import { isSpeechInputSupported, listenOnce, speak } from '../../lib/assistant/speech';
import { assistOnline } from '../../lib/ai';
import { logout } from '../../lib/auth';
import { apiUrlConfigured } from '../../lib/sync/api';
import { enqueueRecord } from '../../lib/sync/records';
import { requestSync } from '../../lib/sync/engine';
import { createTransaction, learnFromChoice, restoreTransaction, softDeleteTransaction } from '../../lib/transactions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';

// Bébé Klyde : conversation écrite et vocale. L'historique est enregistré sur l'appareil (copiable, écoutable).
// Les réponses et les actions viennent du moteur local ; l'IA en ligne n'intervient qu'en repli.

const CONVERSATION_KEY = 'mlw-assistant-conversation';
const GREETING = 'Bonjour, ma chérie. Dites ou écrivez une dépense ou une entrée, ou demandez le solde du mois.';
const NO_VOICE = 'Reconnaissance vocale indisponible sur cet appareil. Utilisez la saisie texte.';

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// Identifiant de la conversation en cours : gardé sur l'appareil, nouveau à chaque « Nouvelle conversation ».
function readConversation(): string {
  try {
    const stored = localStorage.getItem(CONVERSATION_KEY);
    if (stored) return stored;
  } catch {
    // Stockage indisponible : la conversation dure le temps de la feuille.
  }
  return newConversationId();
}

function newConversationId(): string {
  const id = crypto.randomUUID();
  try {
    localStorage.setItem(CONVERSATION_KEY, id);
  } catch {
    // Pas de stockage : l'identifiant reste valable pour cette feuille.
  }
  return id;
}

export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], []);
  const lexicon = useLiveQuery(() => db.lexicon.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);

  const [conversation, setConversation] = useState<string>(readConversation);
  const stored = useLiveQuery(
    () => db.assistantMessages.where('conversation').equals(conversation).sortBy('seq'),
    [conversation],
    [] as AssistantMessage[],
  );
  const lines: AssistantMessage[] =
    stored.length > 0 ? stored : [{ conversation, role: 'assistant', text: GREETING, createdAt: '' }];

  const speechAvailable = isSpeechInputSupported();
  const [pending, setPending] = useState<Pending>({ kind: 'idle' });
  const [options, setOptions] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);

  useEffect(() => () => stopListening.current?.(), []);

  // Le dernier message reste visible.
  useEffect(() => {
    logEnd.current?.scrollIntoView?.({ block: 'end' });
  }, [lines.length, busy]);

  // Message immuable, identifié par un uid commun à tous les appareils du compte : envoyé avec la date de création.
  async function append(role: AssistantMessage['role'], text: string) {
    const createdAt = new Date().toISOString();
    const uid = crypto.randomUUID();
    await db.transaction('rw', [db.assistantMessages, db.outbox], async () => {
      await db.assistantMessages.add({ uid, conversation, role, text, createdAt });
      await enqueueRecord('assistantMessage', uid, createdAt, { uid, conversation, role, text, createdAt });
    });
    void requestSync();
  }

  async function reply(text: string, next: string[]) {
    await append('assistant', text);
    setOptions(next);
  }

  async function apply(action: Action | undefined) {
    if (!action) return;
    if (action.type === 'save') {
      const { entry } = action;
      await createTransaction({
        type: entry.type,
        amount: entry.amount,
        motif: entry.label,
        categoryId: entry.categoryId,
        date: entry.date,
      });
      if (entry.motif && entry.categoryId) await learnFromChoice(entry.motif, entry.categoryId, entry.categoryId);
      toast.show({ message: entry.type === 'entree' ? 'Entrée enregistrée' : 'Dépense enregistrée' });
      return;
    }
    if (action.type === 'delete') {
      const id = action.transactionId;
      await softDeleteTransaction(id);
      toast.show({
        message: 'Dépense supprimée',
        actionLabel: 'Annuler',
        duration: 5000,
        onAction: () => void restoreTransaction(id),
      });
      return;
    }
    navigate(action.route);
    onClose();
  }

  async function submit(raw: string) {
    const text = raw.trim();
    if (!text || busy) return;
    const now = new Date();
    const context: EngineContext = {
      today: localDate(now),
      time: clock(now),
      categories,
      transactions,
      lexicon,
      typicalAmounts: profile?.typicalAmounts ?? {},
      autoSave: profile?.assistantAutoSave === true,
    };
    const outcome = respond(text, pending, context);
    setInput('');
    setOptions([]);
    await append('user', text);

    // Le moteur local ne comprend pas et un serveur est configuré : repli vers l'assistant en ligne (cahier, section 10).
    if (outcome.reply !== NOT_UNDERSTOOD || !apiUrlConfigured()) {
      await reply(outcome.reply, outcome.options);
      setPending(outcome.pending);
      if (profile?.assistantSpeak === true) speak(outcome.reply);
      void apply(outcome.action);
      return;
    }

    setBusy(true);
    const ai = await assistOnline(text, context.today);
    setBusy(false);

    let answer: string = NOT_UNDERSTOOD;
    let next: string[] = EXAMPLES;
    let following: Pending = outcome.pending;
    let action: Action | undefined;
    if (ai.status === 'ok') {
      const result = ai.value;
      if ((result.kind === 'expense' || result.kind === 'income') && result.amount !== undefined && result.amount > 0) {
        // La réponse de l'IA repasse par le moteur local : confirmation des petits montants, doublons, validation.
        const local = respond(`${result.amount} ${result.motif ?? ''}`.trim(), following, context);
        answer = local.reply;
        next = local.options;
        following = local.pending;
        action = local.action;
      } else if (result.kind === 'answer' && result.answer) {
        answer = result.answer;
        next = [];
      }
    } else if (ai.status === 'indisponible') {
      answer = "Assistant IA indisponible pour l'instant. La saisie reste possible.";
      next = [];
    } else if (ai.status === 'hors_ligne') {
      answer = "Pas de connexion : l'assistant en ligne n'est pas joignable. La saisie reste possible.";
      next = [];
    }
    await reply(answer, next);
    setPending(following);
    if (profile?.assistantSpeak === true) speak(answer);
    void apply(action);
  }

  function startListening() {
    setListening(true);
    stopListening.current = listenOnce({
      onResult: (transcript) => {
        setListening(false);
        void submit(transcript);
      },
      onError: (message) => {
        setListening(false);
        toast.show({ message });
      },
      onEnd: () => setListening(false),
    });
  }

  function stopVoice() {
    stopListening.current?.();
    stopListening.current = null;
    setListening(false);
  }

  async function copyMessage(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ message: 'Message copié' });
    } catch {
      toast.show({ message: 'Copie impossible sur cet appareil' });
    }
  }

  function newConversation() {
    stopVoice();
    setConversation(newConversationId());
    setPending({ kind: 'idle' });
    setOptions([]);
    setInput('');
  }

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
      onClose();
    }
  }

  return (
    <div className="assistant">
      <div className="assistant-actions" role="group" aria-label="Actions rapides">
        <button type="button" className="chip" onClick={() => void submit('solde du mois')}>
          Solde du mois
        </button>
        <button
          type="button"
          className="chip"
          onClick={() => {
            navigate('/analyse');
            onClose();
          }}
        >
          Analyse
        </button>
        <button
          type="button"
          className="chip"
          onClick={() => {
            navigate('/historique');
            onClose();
          }}
        >
          Historique
        </button>
        <button type="button" className="chip" onClick={newConversation}>
          Nouvelle conversation
        </button>
        <button type="button" className="chip" onClick={() => setConfirmLogout(true)}>
          Me déconnecter
        </button>
      </div>

      {!speechAvailable && <p className="muted small">{NO_VOICE}</p>}

      {confirmLogout && (
        <div role="alertdialog" aria-labelledby="assistant-logout-question" className="assistant-confirm">
          <p id="assistant-logout-question">Voulez-vous vraiment vous déconnecter ? Vos données restent sur cet appareil.</p>
          <div className="actions">
            <button type="button" className="btn-danger" disabled={loggingOut} onClick={() => void signOut()}>
              {loggingOut ? 'Déconnexion…' : 'Oui, me déconnecter'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setConfirmLogout(false)}>
              Annuler
            </button>
          </div>
        </div>
      )}

      <div className="assistant-log" aria-live="polite">
        {lines.map((line, index) => (
          <div key={line.seq ?? `greeting-${index}`} className={line.role === 'user' ? 'bubble bubble-user' : 'bubble bubble-assistant'}>
            <p>{line.text}</p>
            <div className="bubble-tools">
              <button type="button" className="link-button small" aria-label="Copier ce message" onClick={() => void copyMessage(line.text)}>
                Copier
              </button>
              {isSpeechOutput() && (
                <button type="button" className="link-button small" aria-label="Écouter ce message" onClick={() => speak(line.text)}>
                  Écouter
                </button>
              )}
            </div>
            {index === lines.length - 1 && line.role === 'assistant' && options.length > 0 && (
              <div className="chips assistant-options">
                {options.map((option) => (
                  <button key={option} type="button" className="chip" onClick={() => void submit(option)}>
                    {option}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {busy && <p className="muted small">Recherche en cours…</p>}
        <div ref={logEnd} />
      </div>

      {listening && (
        <div className="voice-live" role="status">
          <span className="voice-bars" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <span>Je vous écoute…</span>
          <button type="button" className="link-button" onClick={stopVoice}>
            Arrêter
          </button>
        </div>
      )}

      <form
        className="assistant-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submit(input);
        }}
      >
        <input
          aria-label="Message à Bébé Klyde"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ex. 25 000 riz"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={200}
        />
        {speechAvailable && (
          <button
            type="button"
            className={`icon-button${listening ? ' is-recording' : ''}`}
            aria-label={listening ? 'Arrêter l’écoute' : 'Parler'}
            aria-pressed={listening}
            onClick={() => (listening ? stopVoice() : startListening())}
          >
            <Icon name="mic" size={20} />
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={!input.trim() || busy}>
          Envoyer
        </button>
      </form>
    </div>
  );
}

// La lecture à voix haute n'existe que si le navigateur sait parler.
function isSpeechOutput(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}
