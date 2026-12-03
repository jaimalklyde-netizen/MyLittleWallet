import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { db } from '../../db';
import { localDate } from '../../format';
import { EXAMPLES, NOT_UNDERSTOOD, respond, type Action, type EngineContext, type Pending } from '../../lib/assistant/engine';
import { isSpeechInputSupported, listenOnce, speak } from '../../lib/assistant/speech';
import { assistOnline } from '../../lib/ai';
import { apiUrlConfigured } from '../../lib/sync/api';
import { createTransaction, learnFromChoice, restoreTransaction, softDeleteTransaction } from '../../lib/transactions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  options: string[];
}

const GREETING = 'Dites ou écrivez une dépense ou une entrée, ou demandez le solde du mois.';
const NO_VOICE = 'Reconnaissance vocale indisponible sur cet appareil. Utilisez la saisie texte.';

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

// Conversation avec l'assistant : voix ou texte. Les réponses et les actions viennent du moteur local.
export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], []);
  const lexicon = useLiveQuery(() => db.lexicon.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);

  const speechAvailable = isSpeechInputSupported();
  const [messages, setMessages] = useState<Message[]>(() => {
    const first: Message = { id: 0, role: 'assistant', text: GREETING, options: [] };
    return isSpeechInputSupported() ? [first] : [first, { id: 1, role: 'assistant', text: NO_VOICE, options: [] }];
  });
  const nextId = useRef(messages.length);
  const [pending, setPending] = useState<Pending>({ kind: 'idle' });
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);

  useEffect(() => () => stopListening.current?.(), []);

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

  function placeReply(id: number, text: string, options: string[]) {
    setMessages((list) => list.map((message) => (message.id === id ? { ...message, text, options } : message)));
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
    const base = nextId.current;
    nextId.current += 2;
    setInput('');

    // Le moteur local ne comprend pas et un serveur est configuré : repli vers l'assistant en ligne (cahier, section 10).
    if (outcome.reply !== NOT_UNDERSTOOD || !apiUrlConfigured()) {
      setMessages((list) => [
        ...list,
        { id: base, role: 'user', text, options: [] },
        { id: base + 1, role: 'assistant', text: outcome.reply, options: outcome.options },
      ]);
      setPending(outcome.pending);
      if (profile?.assistantSpeak === true) speak(outcome.reply);
      void apply(outcome.action);
      return;
    }

    setMessages((list) => [
      ...list,
      { id: base, role: 'user', text, options: [] },
      { id: base + 1, role: 'assistant', text: 'Recherche en cours…', options: [] },
    ]);
    setBusy(true);
    const ai = await assistOnline(text, context.today);
    setBusy(false);

    let reply: string = NOT_UNDERSTOOD;
    let options: string[] = EXAMPLES;
    let next: Pending = outcome.pending;
    let action: Action | undefined;
    if (ai.status === 'ok') {
      const result = ai.value;
      if ((result.kind === 'expense' || result.kind === 'income') && result.amount !== undefined && result.amount > 0) {
        // La réponse de l'IA repasse par le moteur local : confirmation des petits montants, doublons, validation.
        const local = respond(`${result.amount} ${result.motif ?? ''}`.trim(), next, context);
        reply = local.reply;
        options = local.options;
        next = local.pending;
        action = local.action;
      } else if (result.kind === 'answer' && result.answer) {
        reply = result.answer;
        options = [];
      }
    } else if (ai.status === 'indisponible') {
      reply = "Assistant IA indisponible pour l'instant. La saisie reste possible.";
      options = [];
    } else if (ai.status === 'hors_ligne') {
      reply = "Pas de connexion : l'assistant en ligne n'est pas joignable. La saisie reste possible.";
      options = [];
    }
    placeReply(base + 1, reply, options);
    setPending(next);
    if (profile?.assistantSpeak === true) speak(reply);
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
        const base = nextId.current;
        nextId.current += 1;
        setMessages((list) => [...list, { id: base, role: 'assistant', text: message, options: [] }]);
      },
      onEnd: () => setListening(false),
    });
  }

  function stopVoice() {
    stopListening.current?.();
    stopListening.current = null;
    setListening(false);
  }

  const lastId = messages[messages.length - 1]?.id;

  return (
    <div className="assistant">
      <div className="assistant-log" aria-live="polite">
        {messages.map((message) => (
          <div
            key={message.id}
            className={message.role === 'user' ? 'bubble bubble-user' : 'bubble bubble-assistant'}
          >
            <p>{message.text}</p>
            {message.id === lastId && message.options.length > 0 && (
              <div className="chips assistant-options">
                {message.options.map((option) => (
                  <button key={option} type="button" className="chip" onClick={() => void submit(option)}>
                    {option}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        className="assistant-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submit(input);
        }}
      >
        <input
          aria-label="Message à l'assistant"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ex. 25 000 pour le riz"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={200}
        />
        {speechAvailable && (
          <button
            type="button"
            className="icon-button"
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
