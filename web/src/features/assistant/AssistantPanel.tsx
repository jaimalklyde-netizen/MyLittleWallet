import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { db, type AssistantMessage } from '../../db';
import { localDate } from '../../format';
import { EXAMPLES, NOT_UNDERSTOOD, respond, type Action, type EngineContext, type Learning, type Pending } from '../../lib/assistant/engine';
import {
  isSpeechInputSupported,
  isSpeechOutputSupported,
  listenOnce,
  pauseSpeaking,
  resumeSpeaking,
  speak,
  stopSpeaking,
} from '../../lib/assistant/speech';
import { comprehensionReport } from '../../lib/assistant/comprehension';
import { termAt } from '../../lib/assistant/terms';
import { assistOnline } from '../../lib/ai';
import { assistantFacts, onlineHistory } from '../../lib/assistant/onlineContext';
import { deleteConversation } from '../../lib/assistant/conversations';
import { logout } from '../../lib/auth';
import { LogoutWarning } from '../../ui/LogoutWarning';
import { apiUrlConfigured } from '../../lib/sync/api';
import { enqueueRecord } from '../../lib/sync/records';
import { requestSync } from '../../lib/sync/engine';
import { createTransaction, learnFromChoice, restoreTransaction, softDeleteTransaction } from '../../lib/transactions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';

// Assistant Bébé Klyde : conversation écrite et vocale, avec plusieurs conversations.
// Ton : tutoiement, formule d'adresse tournante (« ma chérie », « Titi », « love », « mon chaton »), quelques emojis.
// Les réponses et les actions viennent du moteur local ; l'IA en ligne n'intervient qu'en repli.
// Rien n'est enregistré sans confirmation : la carte « Confirmer / Annuler » sous le message.

const CONVERSATION_KEY = 'mlw-assistant-conversation';
const NO_VOICE = 'Reconnaissance vocale indisponible sur cet appareil. Écris-moi plutôt 💛';
const TITLE_LENGTH = 48;
const QUICK_ACTIONS = ['📊 Solde du mois', 'Analyse', 'Me déconnecter'] as const;
type QuickAction = (typeof QUICK_ACTIONS)[number];

function greeting(term: string): string {
  return `Bonjour, ${term} 💛 Dis-moi ou écris une dépense, une entrée, un versement ou un prêt, ou demande-moi ton solde du mois.`;
}

function iaUnavailable(term: string): string {
  return `Je n'ai pas l'IA en ligne pour le moment, ${term} 💛 Mais je peux tout enregistrer avec tes mots. Essaie « 25 000 riz » ou « investis 100 000 dans des actions ».`;
}

function offline(term: string): string {
  return `Pas de connexion, ${term} 📵 L'assistant en ligne n'est pas joignable. Tu peux quand même écrire une saisie simple.`;
}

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

// Un état qui attend un « Confirmer » ou un « Annuler » : la carte s'affiche sous le dernier message.
function awaitsConfirmation(pending: Pending): boolean {
  return pending.kind === 'validate' || pending.kind === 'duplicate' || pending.kind === 'delete';
}

// Score de compréhension : pourcentage vers 100 %, conseils et phrases à revoir. Calculé sur l'appareil.
function ComprehensionCard({ report, learned }: { report: ReturnType<typeof comprehensionReport>; learned: number }) {
  return (
    <section className="card" aria-labelledby="comprehension-title">
      <h2 id="comprehension-title" className="section-title">
        Compréhension de l’assistant
      </h2>
      <p className="muted small">Mots appris de tes corrections : {learned}</p>
      {report.percent === null ? (
        <p className="muted">Pas encore assez d’échanges pour un score. Écris quelques phrases 💛</p>
      ) : (
        <>
          <p className="stat num">{report.percent} %</p>
          <div className="meter" role="progressbar" aria-label="Compréhension de l’assistant" aria-valuemin={0} aria-valuemax={100} aria-valuenow={report.percent}>
            <span style={{ width: `${report.percent}%` }} />
          </div>
          <p className="muted small">
            {report.understood} phrase{report.understood > 1 ? 's' : ''} sur {report.turns} comprise{report.understood > 1 ? 's' : ''}. Objectif : 100 %.
          </p>
          {report.advice.map((line) => (
            <p key={line} className="tip-line">
              {line}
            </p>
          ))}
          {report.misses.length > 0 && (
            <p className="muted small">Phrases à revoir : {report.misses.map((miss) => `« ${miss.text} »`).join(', ')}</p>
          )}
        </>
      )}
    </section>
  );
}

export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const categories = useLiveQuery(() => db.categories.toArray(), [], []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], []);
  const lexicon = useLiveQuery(() => db.lexicon.toArray(), [], []);
  const profile = useLiveQuery(() => db.profile.get('me'), [], undefined);
  const budgetRows = useLiveQuery(() => db.budgets.toArray(), [], []);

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
    stored.length > 0 ? stored : [{ conversation, role: 'assistant', text: greeting(termAt(0)), createdAt: '' }];
  // Formule d'adresse : le surnom donné par l'utilisateur, sinon elle tourne d'une réponse à l'autre.
  const term = profile?.assistantNickname || termAt(stored.length);
  // Score de compréhension (local) : tous les échanges, toutes conversations confondues.
  const comprehension = useMemo(() => comprehensionReport(everything), [everything]);
  // Mots appris : sens ou espace corrigés, et motifs dont la catégorie a été corrigée.
  const learnedCount = new Set([
    ...Object.keys(profile?.assistantLearned?.senses ?? {}),
    ...Object.keys(profile?.assistantLearned?.spaces ?? {}),
    ...lexicon.filter((entry) => entry.corrections > 0).map((entry) => entry.key),
  ]).size;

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
  // Message en cours de lecture (identifiant de ligne) et son état pause.
  const [playing, setPlaying] = useState<{ key: string; paused: boolean } | null>(null);

  useEffect(() => () => stopListening.current?.(), []);
  useEffect(() => () => stopSpeaking(), []);

  // Lecture d'un message, ou pause / reprise si c'est déjà celui-là.
  function togglePlayback(key: string, text: string) {
    if (playing?.key === key) {
      if (playing.paused) {
        resumeSpeaking();
        setPlaying({ key, paused: false });
      } else {
        pauseSpeaking();
        setPlaying({ key, paused: true });
      }
      return;
    }
    speak(text, () => setPlaying((current) => (current?.key === key ? null : current)));
    setPlaying({ key, paused: false });
  }

  // Lecture automatique des réponses (réglage) : même état que le bouton, sans clé de message.
  function autoRead(text: string) {
    if (profile?.assistantSpeak !== true) return;
    speak(text, () => setPlaying((current) => (current?.key === 'auto' ? null : current)));
    setPlaying({ key: 'auto', paused: false });
  }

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

  // Corrections retenues : sens et espace du motif (profil, local) s'appliquent aux prochaines phrases ;
  // la catégorie va dans le lexique personnel, qui sert déjà aux suggestions et se synchronise.
  async function learnFrom(learn: Learning) {
    const current = (await db.profile.get('me'))?.assistantLearned;
    if (learn.sense || learn.space) {
      const senses = learn.sense ? { ...(current?.senses ?? {}), [learn.key]: learn.sense } : current?.senses ?? {};
      const spaces = learn.space ? { ...(current?.spaces ?? {}), [learn.key]: learn.space } : current?.spaces;
      await db.profile.update('me', { assistantLearned: { senses, spaces } });
    }
    if (learn.categoryId) await learnFromChoice(learn.key, learn.categoryId, learn.suggestedFirst);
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
    if (action.type === 'set-nickname') {
      await db.profile.update('me', { assistantNickname: action.name });
      void requestSync();
      return;
    }
    if (action.type === 'stop') {
      stopSpeaking();
      stopVoice();
      setPlaying(null);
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
      term,
      random: Math.random,
      learnedSenses: profile?.assistantLearned?.senses ?? {},
      learnedSpaces: profile?.assistantLearned?.spaces ?? {},
    };
    const outcome = respond(text, pending, context);
    if (outcome.learn) void learnFrom(outcome.learn);
    setInput('');
    setOptions([]);
    await append('user', text);

    // Le moteur local ne comprend pas et un serveur est configuré : repli vers l'assistant en ligne.
    if (outcome.reply !== NOT_UNDERSTOOD || !apiUrlConfigured()) {
      await reply(outcome.reply, outcome.options);
      setPending(outcome.pending);
      autoRead(outcome.reply);
      void apply(outcome.action);
      return;
    }

    setBusy(true);
    const ai = await assistOnline(
      text,
      context.today,
      onlineHistory(stored),
      assistantFacts({
        transactions,
        categories,
        budgets: budgetRows,
        finance: profile?.finance ?? {},
        modes: profile?.paymentModes ?? [],
        today: context.today,
      }),
    );
    setBusy(false);

    let answer: string = NOT_UNDERSTOOD;
    let next: string[] = EXAMPLES;
    let following: Pending = outcome.pending;
    let action: Action | undefined;
    if (ai.status === 'ok') {
      const result = ai.value;
      if ((result.kind === 'expense' || result.kind === 'income') && result.amount !== undefined && result.amount > 0) {
        // La réponse de l'IA repasse par le moteur local : petits montants, doublons, puis confirmation.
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
      answer = iaUnavailable(term);
      next = EXAMPLES;
    } else if (ai.status === 'hors_ligne') {
      answer = offline(term);
      next = [];
    }
    await reply(answer, next);
    setPending(following);
    autoRead(answer);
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

  // Suppression après confirmation ; si c'est la conversation ouverte, on repart sur une conversation vide.
  async function removeConversation(id: string) {
    if (!window.confirm('Supprimer cette conversation ? Elle disparaît aussi des autres appareils.')) return;
    await deleteConversation(id);
    if (id === conversation) {
      setConversation(newConversationId());
      setPending({ kind: 'idle' });
      setOptions([]);
    }
    void requestSync();
    toast.show({ message: 'Conversation supprimée 🗑️' });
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

  function runQuick(label: QuickAction) {
    if (label === '📊 Solde du mois') {
      void submit('solde du mois');
    } else if (label === 'Analyse') {
      navigate('/analyse');
      onClose();
    } else {
      setConfirmLogout(true);
    }
  }

  if (view === 'conversations') {
    return (
      <div className="assistant">
        <div className="assistant-toolbar" role="group" aria-label="Conversations">
          <button type="button" className="icon-button" aria-label="Retour à la discussion" title="Retour à la discussion" onClick={() => setView('chat')}>
            <Icon name="back" size={20} />
          </button>
          <button type="button" className="icon-button" aria-label="Nouvelle conversation" title="Nouvelle conversation" onClick={newConversation}>
            <Icon name="plus" size={20} />
          </button>
        </div>
        <ComprehensionCard report={comprehension} learned={learnedCount} />
        <ul className="conversation-list" aria-label="Conversations précédentes">
          {conversations.length === 0 && <li className="muted small">Pas encore de conversation 💛</li>}
          {conversations.map((item) => (
            <li key={item.id} className="conversation-row">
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
              <button
                type="button"
                className="conversation-delete"
                aria-label={`Supprimer la conversation « ${item.title} »`}
                title="Supprimer la conversation"
                onClick={() => void removeConversation(item.id)}
              >
                <Icon name="trash" size={18} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const lastLine = lines[lines.length - 1];
  const confirming = awaitsConfirmation(pending);

  return (
    <div className="assistant">
      <div className="assistant-toolbar" role="group" aria-label="Conversation">
        <button type="button" className="icon-button" aria-label="Conversations" title="Conversations" onClick={() => setView('conversations')}>
          <Icon name="history" size={20} />
        </button>
        <button type="button" className="icon-button" aria-label="Nouvelle conversation" title="Nouvelle conversation" onClick={newConversation}>
          <Icon name="plus" size={20} />
        </button>
      </div>

      {!speechAvailable && <p className="muted small">{NO_VOICE}</p>}
      {comprehension.percent !== null && (
        <p className="muted small" role="status">
          Compréhension : {comprehension.percent} % · objectif 100 %
        </p>
      )}

      {confirmLogout && (
        <div role="alertdialog" aria-labelledby="assistant-logout-question" className="assistant-confirm">
          <p id="assistant-logout-question">Veux-tu vraiment te déconnecter, {term} ? Tes données restent sur cet appareil 💛</p>
          <LogoutWarning />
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
        {lines.map((line, index) => {
          const isLast = index === lines.length - 1;
          const key = line.seq !== undefined ? `seq-${line.seq}` : `greeting-${index}`;
          const current = playing?.key === key ? playing : null;
          return (
            <div key={key} className={line.role === 'user' ? 'bubble bubble-user' : 'bubble bubble-assistant'}>
              <p>{line.text}</p>
              <div className="bubble-tools">
                <button type="button" className="icon-button icon-button-small" aria-label="Copier ce message" title="Copier" onClick={() => void copyMessage(line.text)}>
                  <Icon name="copy" size={16} />
                </button>
                {isSpeechOutputSupported() && (
                  <button
                    type="button"
                    className={`icon-button icon-button-small${current ? ' is-playing' : ''}`}
                    aria-pressed={current !== null && !current.paused}
                    aria-label={current && !current.paused ? 'Mettre la lecture en pause' : current ? 'Reprendre la lecture' : 'Écouter ce message'}
                    title={current && !current.paused ? 'Pause' : current ? 'Reprendre' : 'Écouter'}
                    onClick={() => togglePlayback(key, line.text)}
                  >
                    <Icon name={current && !current.paused ? 'pause' : 'play'} size={16} />
                  </button>
                )}
              </div>
              {isLast && line.role === 'assistant' && confirming && (
                // Carte collée au message : confirmer ou annuler avant tout enregistrement.
                <div className="confirm-card" role="group" aria-label="Confirmer ou annuler">
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => void submit('Confirmer')}>
                    Confirmer
                  </button>
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void submit('Annuler')}>
                    Annuler
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {busy && <p className="muted small">Je réfléchis, {term}… ⏳</p>}
        {!busy && !confirming && lastLine?.role === 'assistant' && (
          // Suggestions à la fin de la réponse, compactes : elles ne prennent pas la place du fil.
          <div className="assistant-suggestions" role="group" aria-label="Suggestions">
            {options.map((option) => (
              <button key={option} type="button" className="chip chip-small" onClick={() => void submit(option)}>
                {option}
              </button>
            ))}
            {QUICK_ACTIONS.map((label) => (
              <button key={label} type="button" className="chip chip-small" onClick={() => runQuick(label)}>
                {label}
              </button>
            ))}
          </div>
        )}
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
