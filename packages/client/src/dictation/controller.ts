// SPDX-License-Identifier: MPL-2.0
import {
  API_ROUTES,
  type DictationFailReason,
  type DictationUnavailableCode,
  type StartDictationRequest,
  type StartDictationResponse,
  type TranscribeDictationResponse,
  type FinishDictationRequest,
  type WebDictationOnStopMode,
} from '@otheater/protocol';
import type { ApiClient } from '../client.js';

/*
 * The dictation of the composer (P14 of docs/32), without a browser: the state of the "Gravando" bar
 * and the talk with the daemon. What touches the microphone or the Web Speech API is given to it
 * (`SpeechRecognizer`, `PcmRecorder`), so the same logic runs in the page and in a test. Neither the
 * audio nor the text goes to a log or an event: the daemon is only told how many characters it was.
 */

/** What the controller asks of the daemon: the four routes of the dictation. */
export interface DictationApi {
  start(body: StartDictationRequest): Promise<StartDictationResponse>;
  sendAudio(id: string, pcmBase64: string, seq: number): Promise<{ readonly audioMs: number }>;
  transcribe(id: string, final: boolean): Promise<TranscribeDictationResponse>;
  finish(id: string, body: FinishDictationRequest): Promise<void>;
}

function idempotency(): { readonly 'idempotency-key': string } {
  return { 'idempotency-key': globalThis.crypto.randomUUID() };
}

/** The four routes over a real client. */
export function dictationApiOf(client: ApiClient): DictationApi {
  return {
    start: (body) => client.call(API_ROUTES.startDictation, { body, headers: idempotency() }),
    sendAudio: (id, pcm, seq) =>
      client.call(API_ROUTES.sendDictationAudio, {
        params: { id },
        body: { pcm, seq },
        headers: idempotency(),
      }),
    transcribe: (id, final) =>
      client.call(API_ROUTES.transcribeDictation, {
        params: { id },
        body: { final },
        headers: idempotency(),
        // A transcription of two minutes of audio takes longer than the usual deadline of a call.
        timeoutMs: 0,
      }),
    finish: async (id, body) => {
      await client.call(API_ROUTES.finishDictation, {
        params: { id },
        body,
        headers: idempotency(),
      });
    },
  };
}

// ---- The drivers (the page gives them) -----------------------------------------------------------

/** A driver failed in a way the bar can say: no microphone, permission denied, not supported... */
export class DictationCaptureError extends Error {
  override name = 'DictationCaptureError';
  readonly reason: DictationFailReason;
  constructor(reason: DictationFailReason, message?: string) {
    super(message ?? reason);
    this.reason = reason;
  }
}

/** The browser's recogniser (`browser` engine): the audio does not come to the daemon. */
export interface SpeechRecognizer {
  available(): boolean;
  start(options: {
    readonly language: string;
    readonly onPartial: (text: string) => void;
    /** The recogniser ended by itself or broke (a network error, the microphone was taken). */
    readonly onFail: (reason: DictationFailReason) => void;
  }): Promise<SpeechSession>;
}

export interface SpeechSession {
  /** Stops listening and answers with the whole text recognised. */
  stop(): Promise<string>;
  abort(): void;
}

/** The microphone as PCM s16le mono 16 kHz (`local` engine). */
export interface PcmRecorder {
  available(): boolean;
  start(onPcm: (pcm: Uint8Array) => void): Promise<PcmSession>;
}

export interface PcmSession {
  /** Stops the capture; every block was already given to `onPcm`. */
  stop(): Promise<void>;
  abort(): void;
}

// ---- The state ------------------------------------------------------------------------------------

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'finishing' | 'failed';

export interface DictationView {
  readonly phase: DictationPhase;
  readonly engine: 'local' | 'browser' | undefined;
  readonly elapsedMs: number;
  /** What the engine heard so far; empty until it hears something (the bar says "ouvindo…"). */
  readonly partial: string;
  /** `auto` went to the browser because the local engine could not run: the audio leaves the machine. */
  readonly warning: { readonly reason: DictationUnavailableCode } | undefined;
  readonly failure: DictationFailReason | undefined;
}

export interface DictationResult {
  readonly text: string;
  /** What the person asked the stop to do (`web.dictation.on_stop`). */
  readonly mode: WebDictationOnStopMode;
}

export interface DictationSettings {
  readonly partial: 'show' | 'hide';
  readonly onStop: WebDictationOnStopMode;
}

export interface DictationTimers {
  now(): number;
  /** Calls `fn` every `ms` until the returned function is called. */
  every(fn: () => void, ms: number): () => void;
}

export const systemTimers: DictationTimers = {
  now: () => Date.now(),
  every(fn, ms) {
    const handle = setInterval(fn, ms);
    return () => {
      clearInterval(handle);
    };
  },
};

export interface DictationControllerOptions {
  readonly api: DictationApi;
  /** `undefined` when the browser has none: the `browser` engine then fails with `not_supported`. */
  readonly speech?: SpeechRecognizer | undefined;
  readonly recorder?: PcmRecorder | undefined;
  /** The language of the interface (BCP 47). */
  readonly language: () => string;
  readonly scenarioId?: () => string | undefined;
  readonly settings: () => DictationSettings;
  /** Called with the text when a stop ends well, before the bar closes. */
  readonly deliver: (outcome: DictationResult) => void;
  readonly timers?: DictationTimers;
  /** How often the elapsed time is drawn, in ms. Default 250. */
  readonly tickMs?: number;
}

const IDLE: DictationView = {
  phase: 'idle',
  engine: undefined,
  elapsedMs: 0,
  partial: '',
  warning: undefined,
  failure: undefined,
};

/** Base64 of bytes, in slices so a long chunk does not overflow the arguments of `fromCharCode`. */
export function pcmToBase64(bytes: Uint8Array): string {
  let binary = '';
  const slice = 0x8000;
  for (let at = 0; at < bytes.length; at += slice) {
    binary += String.fromCharCode(...bytes.subarray(at, at + slice));
  }
  return globalThis.btoa(binary);
}

function failureOf(error: unknown, fallback: DictationFailReason): DictationFailReason {
  return error instanceof DictationCaptureError ? error.reason : fallback;
}

/** One dictation at a time: start, record (with a partial text), stop or cancel. */
export class DictationController {
  readonly #options: DictationControllerOptions;
  readonly #timers: DictationTimers;
  readonly #listeners = new Set<(view: DictationView) => void>();
  #view: DictationView = IDLE;
  #session: StartDictationResponse | undefined;
  #startedAt = 0;
  #stopTick: (() => void) | undefined;
  #stopPartial: (() => void) | undefined;
  #speech: SpeechSession | undefined;
  #pcm: PcmSession | undefined;
  #browserText = '';
  #browserFailed: DictationFailReason | undefined;
  #pending: Uint8Array[] = [];
  #pump: Promise<void> = Promise.resolve();
  #sendFailed = false;
  #seq = 0;
  #sentBytes = 0;
  #partialAt = 0;
  #partialBusy = false;

  constructor(options: DictationControllerOptions) {
    this.#options = options;
    this.#timers = options.timers ?? systemTimers;
  }

  get view(): DictationView {
    return this.#view;
  }

  subscribe(listener: (view: DictationView) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** A method (not a read in place): the phase changes while an `await` waits, which TypeScript cannot see. */
  #isRecording(): boolean {
    return this.#view.phase === 'recording';
  }

  #set(patch: Partial<DictationView>): void {
    this.#view = { ...this.#view, ...patch };
    for (const listener of [...this.#listeners]) listener(this.#view);
  }

  /** Asks the daemon for a dictation and starts listening. Does nothing while one is in course. */
  async start(): Promise<void> {
    if (this.#view.phase === 'starting' || this.#view.phase === 'recording') return;
    if (this.#view.phase === 'finishing') return;
    this.#reset();
    this.#view = IDLE;
    this.#set({ phase: 'starting' });
    let session: StartDictationResponse;
    const scenarioId = this.#options.scenarioId?.();
    try {
      session = await this.#options.api.start({
        language: this.#options.language(),
        ...(scenarioId === undefined ? {} : { scenarioId }),
      });
    } catch (error) {
      this.#fail(failureOf(error, 'unknown'));
      return;
    }
    this.#session = session;
    if (session.engine === 'none' || session.id === null) {
      this.#session = undefined;
      this.#fail(session.failure ?? 'no_engine');
      return;
    }
    const warning = session.fallback === null ? undefined : { reason: session.fallback.reason };
    this.#set({ engine: session.engine, warning });
    try {
      if (session.engine === 'browser') await this.#startBrowser(session);
      else await this.#startLocal(session);
    } catch (error) {
      await this.#abortFor(failureOf(error, 'unknown'));
      return;
    }
    this.#startedAt = this.#timers.now();
    this.#set({ phase: 'recording', elapsedMs: 0, partial: '' });
    this.#stopTick = this.#timers.every(() => {
      const elapsed = this.#timers.now() - this.#startedAt;
      this.#set({ elapsedMs: elapsed });
      if (elapsed >= session.maxDurationMs && this.#view.phase === 'recording') void this.stop();
    }, this.#options.tickMs ?? 250);
    if (session.engine === 'local' && session.partialIntervalMs !== null) {
      this.#stopPartial = this.#timers.every(() => {
        void this.#askPartial();
      }, session.partialIntervalMs);
    }
  }

  async #startBrowser(session: StartDictationResponse): Promise<void> {
    const speech = this.#options.speech;
    if (!speech?.available()) {
      throw new DictationCaptureError('not_supported');
    }
    this.#speech = await speech.start({
      language: session.language === 'auto' ? this.#options.language() : session.language,
      onPartial: (text) => {
        this.#browserText = text;
        if (this.#view.phase === 'recording') this.#set({ partial: text });
      },
      onFail: (reason) => {
        this.#browserFailed = reason;
        if (this.#view.phase === 'recording') void this.#abortFor(reason);
      },
    });
  }

  async #startLocal(session: StartDictationResponse): Promise<void> {
    const recorder = this.#options.recorder;
    if (recorder === undefined || !recorder.available() || session.audio === null) {
      throw new DictationCaptureError('not_supported');
    }
    const chunkMax = session.audio.chunkMaxBytes;
    this.#pcm = await recorder.start((pcm) => {
      this.#pending.push(pcm);
      this.#pump = this.#pump.then(() => this.#flush(chunkMax));
    });
  }

  /** Sends what piled up while the last request was in flight, in chunks the daemon takes. */
  async #flush(chunkMax: number): Promise<void> {
    const id = this.#session?.id;
    if (id === undefined || id === null || this.#sendFailed) return;
    while (this.#pending.length > 0) {
      const parts: Uint8Array[] = [];
      let size = 0;
      while (this.#pending.length > 0) {
        const next = this.#pending[0];
        if (next === undefined || (size > 0 && size + next.length > chunkMax)) break;
        this.#pending.shift();
        parts.push(next);
        size += next.length;
      }
      const chunk = new Uint8Array(size);
      let at = 0;
      for (const part of parts) {
        chunk.set(part, at);
        at += part.length;
      }
      // A block larger than a chunk is cut here (a driver gives small blocks; this keeps the rule).
      for (let from = 0; from < chunk.length; from += chunkMax) {
        const piece = chunk.subarray(from, Math.min(chunk.length, from + chunkMax));
        try {
          await this.#options.api.sendAudio(id, pcmToBase64(piece), this.#seq);
        } catch {
          this.#sendFailed = true;
          this.#pending = [];
          return;
        }
        this.#seq += 1;
        this.#sentBytes += piece.length;
      }
    }
  }

  async #askPartial(): Promise<void> {
    const id = this.#session?.id;
    if (id === undefined || id === null) return;
    if (this.#partialBusy || this.#view.phase !== 'recording') return;
    if (this.#options.settings().partial === 'hide') return;
    if (this.#sentBytes === this.#partialAt) return;
    this.#partialBusy = true;
    const mark = this.#sentBytes;
    try {
      const answer = await this.#options.api.transcribe(id, false);
      // A partial that comes after the stop (or after a cancel) is not drawn.
      if (this.#isRecording()) {
        this.#partialAt = mark;
        this.#set({ partial: answer.text });
      }
    } catch {
      // The partial is a courtesy: the final text is what counts, and it reports its own failure.
    } finally {
      this.#partialBusy = false;
    }
  }

  /** Stops, takes the final text and gives it to `deliver` according to `web.dictation.on_stop`. */
  async stop(): Promise<DictationResult | undefined> {
    const session = this.#session;
    if (this.#view.phase !== 'recording' || session === undefined || session.id === null) {
      return undefined;
    }
    const id = session.id;
    const mode = this.#options.settings().onStop;
    const durationMs = this.#timers.now() - this.#startedAt;
    this.#set({ phase: 'finishing' });
    this.#clearTimers();
    let text: string;
    try {
      if (session.engine === 'browser') {
        text = (await this.#speech?.stop()) ?? this.#browserText;
        if (this.#browserFailed !== undefined && text === '')
          throw new DictationCaptureError(this.#browserFailed);
      } else {
        await this.#pcm?.stop();
        await this.#pump;
        if (this.#sendFailed) throw new DictationCaptureError('transcribe_failed');
        text = this.#sentBytes === 0 ? '' : (await this.#options.api.transcribe(id, true)).text;
      }
    } catch (error) {
      await this.#abortFor(failureOf(error, 'transcribe_failed'), true);
      return undefined;
    }
    text = text.trim();
    const outcome: DictationResult = { text, mode };
    try {
      if (mode !== 'discard' && text !== '') this.#options.deliver(outcome);
    } finally {
      await this.#finish(id, {
        outcome: mode === 'insert' ? 'inserted' : mode === 'send' ? 'sent' : 'discarded',
        chars: text.length,
        durationMs: Math.max(0, Math.round(durationMs)),
      });
      this.#reset();
      this.#view = IDLE;
      this.#set({});
    }
    return outcome;
  }

  /** Gives up: nothing is inserted. */
  async cancel(): Promise<void> {
    const id = this.#session?.id;
    const phase = this.#view.phase;
    if (phase === 'failed') {
      this.dismiss();
      return;
    }
    if (phase !== 'recording' && phase !== 'starting') return;
    this.#speech?.abort();
    this.#pcm?.abort();
    this.#clearTimers();
    const durationMs = Math.max(0, Math.round(this.#timers.now() - this.#startedAt));
    this.#reset();
    this.#view = IDLE;
    this.#set({});
    if (id !== undefined && id !== null) {
      await this.#finish(id, { outcome: 'cancelled', durationMs });
    }
  }

  /** Closes the error state. */
  dismiss(): void {
    if (this.#view.phase !== 'failed') return;
    this.#view = IDLE;
    this.#set({});
  }

  /** Releases the microphone and the timers (the page closes, the scenario changes). */
  async dispose(): Promise<void> {
    await this.cancel();
    this.#listeners.clear();
  }

  // ---- internals --------------------------------------------------------------------------------

  async #abortFor(reason: DictationFailReason, skipDrivers = false): Promise<void> {
    const id = this.#session?.id;
    if (!skipDrivers) {
      this.#speech?.abort();
      this.#pcm?.abort();
    }
    this.#clearTimers();
    if (id !== undefined && id !== null) await this.#finish(id, { outcome: 'failed', reason });
    this.#reset();
    this.#fail(reason);
  }

  async #finish(id: string, body: FinishDictationRequest): Promise<void> {
    try {
      await this.#options.api.finish(id, body);
    } catch {
      // The daemon drops a session nobody finishes after `maxDurationMs`; nothing more to do here.
    }
  }

  #fail(reason: DictationFailReason): void {
    this.#reset();
    this.#view = { ...IDLE, phase: 'failed', failure: reason };
    this.#set({});
  }

  #clearTimers(): void {
    this.#stopTick?.();
    this.#stopPartial?.();
    this.#stopTick = undefined;
    this.#stopPartial = undefined;
  }

  #reset(): void {
    this.#clearTimers();
    this.#session = undefined;
    this.#speech = undefined;
    this.#pcm = undefined;
    this.#browserText = '';
    this.#browserFailed = undefined;
    this.#pending = [];
    this.#pump = Promise.resolve();
    this.#sendFailed = false;
    this.#seq = 0;
    this.#sentBytes = 0;
    this.#partialAt = 0;
    this.#partialBusy = false;
  }
}
