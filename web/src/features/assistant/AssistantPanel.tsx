import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { db, type AssistantMessage } from '../../db';
import { localDate } from '../../format';
import { EXAMPLES, NOT_UNDERSTOOD, respond, type Action, type EngineContext, type Pending } from '../../lib/assistant/engine';
import { isSpeechInputSupported, isSpeechOutputSupported, listenOnce, speak } from '../../lib/assistant/speech';
import { assistOnline } from '../../lib/ai';
import { logout } from '../../lib/auth';
import { setPendingDraft } from '../../lib/draftStore';
import { apiUrlConfigured } from '../../lib/sync/api';
import { enqueueRecord } from '../../lib/sync/records';
import { requestSync } from '../../lib/sync/engine';
import { createTransaction, learnFromChoice, restoreTransaction, softDeleteTransaction } from '../../lib/transactions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';

// Assistant Bébé Klyde : conversation écrite et vocale, avec plusieurs conversations.
// Ton : tutoiement, « ma chérie », quelques emojis. Les réponses et les actions viennent du moteur local ;
// l'IA en ligne n'intervient qu'en repli. Rien n'est enregistré sans « oui ».

const CONVERSATION_KEY = 'mlw-assistant-conversation';
const GREETING = 'Bonjour, ma chérie 💛 Dis-moi ou écris une dépense, une entrée, un versement ou un prêt, ou demande-moi ton solde du mois.';
const NO_VOICE = 'Reconnaissance vocale indisponible sur cet appareil, ma chérie. Écris-moi plutôt 💛';
const IA_UNAVAILABLE =
  "Je n'ai pas l'IA en ligne pour le moment, ma chérie 💛 Mais je peux tout enregistrer avec tes mots. Essaie « 25 000 riz » ou « investis 100 000 dans des actions ».";
const OFFLINE =
  "Pas de connexion, ma chérie 📵 L'assistant en ligne n'est pas joignable. Tu peux quand même écrire une saisie simple.";
const TITLE_LENGTH = 48;

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// Identifiant de la conversation en cours : gardé sur l'appareil.
function readConversation(): string {
  try {
    const stored = localStorage.getItem(CONVERSATION_KEY);
    if (stored) return stored;
  } catch {
    // Stockage indisponible : la conversation dure le temps de la feuille.
  }
  return newConversationId();
}

function rememberConversation(id: string): void {
  try {
    localStorage.setItem(CONVERSATION_KEY, id);
  } catch {
    // Pas de stockage : l'identifiant reste valable pour cette feuille.
  }
}

function newConversationId(): string {
  const id = crypto.randomUUID();
  rememberConversation(id);
  return id;
}

interface ConversationSummary {
  id: string;
  title: string;
  last: string;
  count: number;
}

// Une ligne par conversation : titre = premier message de l'utilisateur, date = dernier message.
function summarizeConversations(messages: AssistantMessage[]): ConversationSummary[] {
  const byId = new Map<string, ConversationSummary>();
  const ordered = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const message of ordered) {
    const current = byId.get(message.conversation);
    if (!current) {
      byId.set(message.conversation, {
        id: message.conversation,
        title: message.role === 'user' ? truncate(message.text) : '',
        last: message.createdAt,
        count: 1,
      });
      continue;
    }
    current.count += 1;
    current.last = message.createdAt;
    if (!current.title && message.role === 'user') current.title = truncate(message.text);
  }
  return [...byId.values()]
    .map((item) => ({ ...item, title: item.title || 'Nouvelle conversation' }))
    .sort((a, b) => b.last.localeCompare(a.last));
}

function truncate(text: string): string {
  return text.length > TITLE_LENGTH ? `${text.slice(0, TITLE_LENGTH - 1)}…` : text;
}

function shortDate(iso: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], []);
  const lexicon = useLiveQuery(() => db.lexicon.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);

  const [conversation, setConversation] = useState<string>(readConversation);
  const [view, setView] = useState<'chat' | 'conversations'>('chat');
  const stored = useLiveQuery(
    () => db.assistantMessages.where('conversation').equals(conversation).sortBy('seq'),
    [conversation],
    [] as AssistantMessage[],
  );
  const everything = useLiveQuery(() => db.assistantMessages.toArray(), [], [] as AssistantMessage[]);
  const conversations = useMemo(() => summarizeConversations(everything), [everything]);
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
  async function append(role: AssistantMessage['role'], text: string, conversationId = conversation) {
    const createdAt = new Date().toISOString();
    const uid = crypto.randomUUID();
    await db.transaction('rw', [db.assistantMessages, db.outbox], async () => {
      await db.assistantMessages.add({ uid, conversation: conversationId, role, text, createdAt });
      await enqueueRecord('assistantMessage', uid, createdAt, { uid, conversation: conversationId, role, text, createdAt });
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
        space: entry.space,
      });
      if (entry.space === 'personnel' && entry.motif && entry.categoryId) {
        await learnFromChoice(entry.motif, entry.categoryId, entry.categoryId);
      }
      toast.show({ message: entry.type === 'entree' ? 'Entrée enregistrée ✅' : 'Dépense enregistrée ✅' });
      return;
    }
    if (action.type === 'prefill') {
      // Correction demandée : le formulaire s'ouvre avec ce que l'assistant a compris.
      setPendingDraft(action.entry);
      navigate(action.route);
      onClose();
      return;
    }
    if (action.type === 'delete') {
      const id = action.transactionId;
      await softDeleteTransaction(id);
      toast.show({
        message: 'Dépense supprimée 🗑️',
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

    // Le moteur local ne comprend pas et un serveur est configuré : repli vers l'assistant en ligne.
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
      answer = IA_UNAVAILABLE;
      next = EXAMPLES;
    } else if (ai.status === 'hors_ligne') {
      answer = OFFLINE;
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
      toast.show({ message: 'Message copié 📋' });
    } catch {
      toast.show({ message: 'Copie impossible sur cet appareil' });
    }
  }

  function newConversation() {
    stopVoice();
    const id = newConversationId();
    setConversation(id);
    setView('chat');
    setPending({ kind: 'idle' });
    setOptions([]);
    setInput('');
  }

  function openConversation(id: string) {
    stopVoice();
    rememberConversation(id);
    setConversation(id);
    setView('chat');
    setPending({ kind: 'idle' });
    setOptions([]);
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

  if (view === 'conversations') {
    return (
      <div className="assistant">
        <div className="assistant-actions" role="group" aria-label="Actions des conversations">
          <button type="button" className="chip" onClick={() => setView('chat')}>
            ← Retour à la discussion
          </button>
          <button type="button" className="chip" onClick={newConversation}>
            ➕ Nouvelle conversation
          </button>
        </div>
        <ul className="conversation-list" aria-label="Conversations précédentes">
          {conversations.length === 0 && <li className="muted small">Pas encore de conversation, ma chérie 💛</li>}
          {conversations.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`conversation-item${item.id === conversation ? ' is-current' : ''}`}
                aria-current={item.id === conversation ? 'true' : undefined}
                onClick={() => openConversation(item.id)}
              >
                <span className="conversation-title">{item.title}</span>
                <span className="muted small">
                  {shortDate(item.last)} · {item.count} message{item.count > 1 ? 's' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="assistant">
      <div className="assistant-actions" role="group" aria-label="Actions rapides">
        <button type="button" className="chip" onClick={() => void submit('solde du mois')}>
          📊 Solde du mois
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
        <button type="button" className="chip" onClick={() => setView('conversations')}>
          💬 Conversations
        </button>
        <button type="button" className="chip" onClick={newConversation}>
          ➕ Nouvelle
        </button>
        <button type="button" className="chip" onClick={() => setConfirmLogout(true)}>
          Me déconnecter
        </button>
      </div>

      {!speechAvailable && <p className="muted small">{NO_VOICE}</p>}

      {confirmLogout && (
        <div role="alertdialog" aria-labelledby="assistant-logout-question" className="assistant-confirm">
          <p id="assistant-logout-question">Veux-tu vraiment te déconnecter, ma chérie ? Tes données restent sur cet appareil 💛</p>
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
              <button type="button" className="icon-button icon-button-small" aria-label="Copier ce message" title="Copier" onClick={() => void copyMessage(line.text)}>
                <Icon name="copy" size={16} />
              </button>
              {isSpeechOutputSupported() && (
                <button type="button" className="icon-button icon-button-small" aria-label="Écouter ce message" title="Écouter" onClick={() => speak(line.text)}>
                  <Icon name="speaker" size={16} />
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
        {busy && <p className="muted small">Je réfléchis, ma chérie… ⏳</p>}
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
          <span>Je t’écoute… 🎙️</span>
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
