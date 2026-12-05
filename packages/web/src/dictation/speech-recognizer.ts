// SPDX-License-Identifier: MPL-2.0
import { DictationCaptureError, type SpeechRecognizer, type SpeechSession } from '@otheater/client';
import type { DictationFailReason } from '@otheater/protocol';

/*
 * The `browser` engine of the dictation (P14 of docs/32): the Web Speech API. In Chrome the audio
 * goes to a Google service [S, the owner's decision of 2026-12-04; not confirmed locally], which is
 * why the daemon warns about it and records `dictation.fallback`. [N] Not tested in a real browser
 * (the CI has no microphone): the owner tests it by hand, see the P14 block of docs/32.
 */

interface RecognitionAlternative {
  readonly transcript: string;
}
interface RecognitionResult {
  readonly length: number;
  readonly [index: number]: RecognitionAlternative | undefined;
}
interface RecognitionEvent {
  readonly results: {
    readonly length: number;
    readonly [index: number]: RecognitionResult | undefined;
  };
}
interface RecognitionErrorEvent {
  readonly error: string;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onresult: ((event: RecognitionEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

interface SpeechWindow {
  readonly SpeechRecognition?: RecognitionConstructor;
  readonly webkitSpeechRecognition?: RecognitionConstructor;
}

/** How long a stop waits for the last result before it gives the text it has. */
const STOP_WAIT_MS = 3000;

function reasonOf(error: string): DictationFailReason | undefined {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'permission_denied';
    case 'audio-capture':
      return 'no_microphone';
    case 'network':
      return 'network';
    case 'language-not-supported':
      return 'not_supported';
    // `no-speech` is silence and `aborted` is our own stop: neither ends the dictation.
    case 'no-speech':
    case 'aborted':
      return undefined;
    default:
      return 'unknown';
  }
}

function textOf(event: RecognitionEvent): string {
  const parts: string[] = [];
  for (const result of Array.from(event.results)) {
    const transcript = result?.[0]?.transcript;
    if (transcript !== undefined) parts.push(transcript.trim());
  }
  return parts.filter((part) => part !== '').join(' ');
}

export function createWebSpeechRecognizer(
  win: SpeechWindow = window as unknown as SpeechWindow,
): SpeechRecognizer {
  const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  return {
    available: () => Ctor !== undefined,
    start(options): Promise<SpeechSession> {
      if (Ctor === undefined) return Promise.reject(new DictationCaptureError('not_supported'));
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = options.language;
      // The browser ends a long silence by itself: the text of the runs before is kept and it restarts.
      let committed = '';
      let current = '';
      let stopping = false;
      let started = false;
      let finish: (() => void) | undefined;
      const joined = (): string => [committed, current].filter((part) => part !== '').join(' ');
      return new Promise<SpeechSession>((resolve, reject) => {
        recognition.onstart = () => {
          if (started) return;
          started = true;
          resolve({
            stop: () =>
              new Promise<string>((done) => {
                stopping = true;
                const timer = setTimeout(() => {
                  done(joined());
                }, STOP_WAIT_MS);
                finish = () => {
                  clearTimeout(timer);
                  done(joined());
                };
                recognition.stop();
              }),
            abort: () => {
              stopping = true;
              recognition.onend = null;
              recognition.onerror = null;
              recognition.abort();
            },
          });
        };
        recognition.onresult = (event) => {
          current = textOf(event);
          options.onPartial(joined());
        };
        recognition.onerror = (event) => {
          const reason = reasonOf(event.error);
          if (reason === undefined) return;
          if (!started) reject(new DictationCaptureError(reason));
          else if (!stopping) options.onFail(reason);
        };
        recognition.onend = () => {
          if (stopping) {
            finish?.();
            return;
          }
          if (!started) {
            reject(new DictationCaptureError('unknown'));
            return;
          }
          committed = joined();
          current = '';
          try {
            recognition.start();
          } catch {
            options.onFail('unknown');
          }
        };
        try {
          recognition.start();
        } catch (error) {
          reject(
            error instanceof Error && error.name === 'NotAllowedError'
              ? new DictationCaptureError('permission_denied')
              : new DictationCaptureError('unknown'),
          );
        }
      });
    },
  };
}
