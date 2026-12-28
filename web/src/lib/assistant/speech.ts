// Voix du navigateur (Web Speech API). Aucun audio n'est envoyé ni conservé par l'application.
// Quand le moteur manque (certains navigateurs, iPhone selon la version d'iOS, hors ligne), l'interface affiche la saisie texte.

import { hasNative, isNativeApp, Voice } from '../native';

interface RecognitionResultLike {
  readonly results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface RecognitionErrorLike {
  readonly error: string;
}

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: RecognitionResultLike) => void) | null;
  onerror: ((event: RecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

type RecognitionConstructor = new () => RecognitionLike;

function recognitionConstructor(): RecognitionConstructor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function isSpeechInputSupported(): boolean {
  if (isNativeApp()) return hasNative('Voice');
  return typeof window !== 'undefined' && recognitionConstructor() !== undefined;
}

function errorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Micro refusé. Autorisez le micro ou utilisez la saisie texte.';
    case 'no-speech':
      return "Je n'ai rien entendu. Réessayez ou écrivez.";
    case 'network':
      return "Reconnaissance vocale indisponible pour l'instant. Utilisez la saisie texte.";
    default:
      return 'Reconnaissance vocale interrompue. Utilisez la saisie texte.';
  }
}

// Écoute une seule phrase en français. Renvoie une fonction d'arrêt.
export function listenOnce(handlers: {
  onResult: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): () => void {
  if (isNativeApp()) return listenNative(handlers);
  const Constructor = recognitionConstructor();
  if (!Constructor) {
    handlers.onError('Reconnaissance vocale indisponible sur cet appareil. Utilisez la saisie texte.');
    handlers.onEnd();
    return () => undefined;
  }
  const recognition = new Constructor();
  recognition.lang = 'fr-FR';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;
  recognition.onresult = (event) => {
    handlers.onResult((event.results[0]?.[0]?.transcript ?? '').trim());
  };
  recognition.onerror = (event) => handlers.onError(errorMessage(event.error));
  recognition.onend = () => handlers.onEnd();
  recognition.start();
  return () => recognition.abort();
}

// Application Android : fenêtre de dictée du système. Fermée sans parler : rien n'est signalé.
function listenNative(handlers: { onResult: (text: string) => void; onError: (message: string) => void; onEnd: () => void }): () => void {
  let active = true;
  void Voice.listen()
    .then(({ text }) => {
      if (active && text.trim()) handlers.onResult(text.trim());
    })
    .catch(() => {
      if (active) handlers.onError('Dictée indisponible sur ce téléphone. Utilise la saisie texte.');
    })
    .finally(() => {
      if (active) handlers.onEnd();
    });
  return () => {
    active = false;
  };
}

// Lecture par le moteur vocal d'Android. Il n'a pas de pause : on arrête, puis on reprend à la position atteinte.
interface NativeReading {
  text: string;
  offset: number;
  paused: boolean;
  onEnd?: () => void;
  running: Promise<void>;
}
let reading: NativeReading | null = null;

async function readNative(target: NativeReading): Promise<void> {
  const result = await Voice.speak({ text: target.text.slice(target.offset) }).catch(() => ({ finished: true, offset: 0 }));
  if (reading !== target) return;
  if (target.paused) {
    target.offset += result.offset;
    return;
  }
  reading = null;
  target.onEnd?.();
}

function stopNative(): void {
  const previous = reading;
  reading = null;
  if (!previous) return;
  void Voice.stop().catch(() => undefined);
  previous.onEnd?.();
}

export function isSpeechOutputSupported(): boolean {
  if (isNativeApp()) return hasNative('Voice');
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

// Lecture à voix haute d'une réponse, en français. onEnd est appelée à la fin, en cas d'erreur ou d'arrêt.
export function speak(text: string, onEnd?: () => void): void {
  if (!isSpeechOutputSupported()) return;
  if (isNativeApp()) {
    stopNative();
    const next: NativeReading = { text, offset: 0, paused: false, onEnd, running: Promise.resolve() };
    reading = next;
    next.running = readNative(next);
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'fr-FR';
  if (onEnd) {
    utterance.onend = onEnd;
    utterance.onerror = onEnd;
  }
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if (!isSpeechOutputSupported()) return;
  if (isNativeApp()) stopNative();
  else window.speechSynthesis.cancel();
}

// Pause et reprise de la lecture en cours (bouton pause d'un message). Sans effet si rien ne se lit.
export function pauseSpeaking(): void {
  if (!isSpeechOutputSupported()) return;
  if (!isNativeApp()) window.speechSynthesis.pause();
  else if (reading && !reading.paused) {
    reading.paused = true;
    void Voice.stop().catch(() => undefined);
  }
}

export function resumeSpeaking(): void {
  if (!isSpeechOutputSupported()) return;
  if (!isNativeApp()) window.speechSynthesis.resume();
  else if (reading?.paused) {
    const target = reading;
    // La position arrive avec la fin de l'appel précédent : on l'attend avant de reprendre.
    target.running = target.running.then(() => {
      if (reading !== target) return undefined;
      target.paused = false;
      return readNative(target);
    });
  }
}
