// SPDX-License-Identifier: MPL-2.0
import { randomUUID } from 'node:crypto';
import {
  AdapterUnavailable,
  Cancelled,
  DICTATION_BYTES_PER_SECOND,
  DICTATION_SAMPLE_RATE,
  type Clock,
  type DictationAvailability,
  type DictationEngineId,
  type DictationPort,
} from '@otheater/core';
import {
  DICTATION_AUDIO_FORMAT,
  DICTATION_CHUNK_MAX_BYTES,
  type DictationEngineMode,
  type DictationFailReason,
  type DictationFallbackMode,
  type DictationUnavailableCode,
  type FinishDictationRequest,
  type SendDictationAudioRequest,
  type StartDictationRequest,
  type StartDictationResponse,
  type TranscribeDictationResponse,
} from '@otheater/protocol';
import { ApiFailure } from '../api/handlers.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import { DictationTimeout } from './whisper-cpp.js';

/**
 * The dictation of the composer in the daemon (architecture 5.13; plan of Phase 12, P14). It picks
 * the engine (`app.dictation.engine`), keeps the audio of a `local` dictation in memory until the
 * web finishes it, runs whisper.cpp over it, and records the `dictation.*` events. [proposta] All
 * of it, except the choice of the owner (2026-12-04): `auto` is local first, and falls back to the
 * browser with a warning that the audio leaves the machine.
 *
 * Neither the audio nor the text is logged or written to an event; the events carry ids, the
 * engine, the language, the duration and the number of characters.
 */

/** `app.dictation`, read at each call: a change applies to the next dictation. */
export interface DictationSettings {
  readonly engine: DictationEngineMode;
  readonly fallback: DictationFallbackMode;
  /** `auto`, or a BCP 47 tag that overrides the one the web sends. */
  readonly language: string;
  readonly maxDurationMs: number;
  /** `local.partial_interval`; `null` is `off`. */
  readonly partialIntervalMs: number | null;
}

export interface DictationServiceOptions {
  readonly local: DictationPort;
  readonly browser: DictationPort;
  readonly settings: () => DictationSettings;
  readonly clock: Clock;
  readonly situations?: SituationSink | undefined;
  readonly logger?: Pick<Logger, 'warn'> | undefined;
  readonly newId?: (() => string) | undefined;
}

/** How many dictations may be open at once. [proposta] One person, a few tabs. */
export const MAX_OPEN_DICTATIONS = 4;

/** How long after `max_duration` a dictation nobody finished is dropped. */
const ABANDON_GRACE_MS = 30_000;

interface Session {
  readonly id: string;
  readonly engine: DictationEngineId;
  readonly requested: DictationEngineMode;
  readonly language: string;
  readonly scenarioId: string | undefined;
  readonly startedAt: number;
  readonly deadline: number;
  readonly maxBytes: number;
  readonly chunks: Uint8Array[];
  bytes: number;
  nextSeq: number;
  /** The transcription in flight: a partial is aborted by the final. */
  inflight:
    | { readonly abort: AbortController; readonly done: Promise<unknown>; final: boolean }
    | undefined;
  /** A `dictation.failed` was already written for this one. */
  failureRecorded: boolean;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function unavailableCode(availability: DictationAvailability): DictationUnavailableCode {
  if (availability.available) return 'failed';
  return availability.reason === 'off' ? 'failed' : availability.reason;
}

export class DictationService {
  readonly #local: DictationPort;
  readonly #browser: DictationPort;
  readonly #settings: () => DictationSettings;
  readonly #clock: Clock;
  readonly #situations: SituationSink | undefined;
  readonly #logger: Pick<Logger, 'warn'> | undefined;
  readonly #newId: () => string;
  readonly #sessions = new Map<string, Session>();

  constructor(options: DictationServiceOptions) {
    this.#local = options.local;
    this.#browser = options.browser;
    this.#settings = options.settings;
    this.#clock = options.clock;
    this.#situations = options.situations;
    this.#logger = options.logger;
    this.#newId = options.newId ?? (() => randomUUID().slice(0, 12));
  }

  /** How many dictations are open. */
  get open(): number {
    return this.#sessions.size;
  }

  async start(request: StartDictationRequest): Promise<StartDictationResponse> {
    this.#prune();
    const settings = this.#settings();
    const requested = settings.engine;
    const language =
      settings.language === 'auto' ? (request.language ?? 'auto') : settings.language;

    if (requested === 'off') return this.#none(requested, 'off');

    let engine: DictationEngineId | undefined;
    let fallback: DictationUnavailableCode | undefined;
    let failure: DictationFailReason = 'no_engine';
    if (requested === 'browser') {
      engine = 'browser';
    } else {
      const availability = await this.#local.check();
      if (availability.available) {
        engine = 'local';
      } else if (requested === 'auto' && settings.fallback === 'warn') {
        engine = 'browser';
        fallback = unavailableCode(availability);
      } else if (requested === 'local') {
        failure = 'local_unavailable';
      }
    }
    if (engine === undefined) return this.#none(requested, failure);

    if (this.#sessions.size >= MAX_OPEN_DICTATIONS) {
      throw new ApiFailure('conflict', 'Too many dictations are open at once');
    }
    const port = engine === 'local' ? this.#local : this.#browser;
    const capabilities = port.capabilities();
    const id = this.#newId();
    const now = this.#clock.now();
    const session: Session = {
      id,
      engine,
      requested,
      language,
      scenarioId: request.scenarioId,
      startedAt: now,
      deadline: now + settings.maxDurationMs + ABANDON_GRACE_MS,
      maxBytes: Math.ceil((settings.maxDurationMs / 1000) * DICTATION_BYTES_PER_SECOND),
      chunks: [],
      bytes: 0,
      nextSeq: 0,
      inflight: undefined,
      failureRecorded: false,
    };
    this.#sessions.set(id, session);
    const correlation = request.scenarioId === undefined ? {} : { scenarioId: request.scenarioId };
    this.#situations?.record(
      'dictation.started',
      {
        dictationId: id,
        engine,
        requested,
        language,
        ...(request.scenarioId === undefined ? {} : { scenarioId: request.scenarioId }),
      },
      correlation,
    );
    if (fallback !== undefined) {
      this.#logger?.warn(
        { engine: 'browser', reason: fallback },
        'the local dictation engine is not usable: the audio will leave the machine',
      );
      this.#situations?.record(
        'dictation.fallback',
        {
          dictationId: id,
          from: 'local',
          to: 'browser',
          reason: fallback,
          audioLeavesMachine: true,
        },
        correlation,
      );
    }
    return {
      id,
      engine,
      requested,
      language,
      audioLeavesMachine: capabilities.audioLeavesMachine,
      fallback: fallback === undefined ? null : { reason: fallback },
      failure: null,
      partialIntervalMs:
        engine === 'local' && capabilities.partial ? settings.partialIntervalMs : null,
      maxDurationMs: settings.maxDurationMs,
      audio:
        capabilities.input === 'audio'
          ? {
              format: DICTATION_AUDIO_FORMAT,
              sampleRate: DICTATION_SAMPLE_RATE,
              chunkMaxBytes: DICTATION_CHUNK_MAX_BYTES,
            }
          : null,
    };
  }

  sendAudio(id: string, body: SendDictationAudioRequest): { audioMs: number } {
    this.#prune();
    const session = this.#audioSession(id);
    if (body.seq !== session.nextSeq) {
      throw new ApiFailure(
        'conflict',
        `Expected the chunk ${String(session.nextSeq)}, got ${String(body.seq)}`,
        {
          details: { expected: session.nextSeq },
        },
      );
    }
    if (!BASE64.test(body.pcm) || body.pcm.length % 4 !== 0) {
      throw new ApiFailure('invalid_input', 'The audio is not base64');
    }
    const pcm = Buffer.from(body.pcm, 'base64');
    if (pcm.byteLength % 2 !== 0) {
      throw new ApiFailure('invalid_input', 'The audio is not whole 16 bit samples');
    }
    if (pcm.byteLength > DICTATION_CHUNK_MAX_BYTES) {
      throw new ApiFailure('payload_too_large', 'The chunk of audio is too large', {
        details: { maxBytes: DICTATION_CHUNK_MAX_BYTES },
      });
    }
    if (session.bytes + pcm.byteLength > session.maxBytes) {
      throw new ApiFailure('payload_too_large', 'The dictation is longer than the limit', {
        details: { maxBytes: session.maxBytes },
      });
    }
    session.chunks.push(pcm);
    session.bytes += pcm.byteLength;
    session.nextSeq += 1;
    return { audioMs: audioMsOf(session.bytes) };
  }

  async transcribe(id: string, final: boolean): Promise<TranscribeDictationResponse> {
    this.#prune();
    const session = this.#audioSession(id);
    const running = session.inflight;
    if (running !== undefined) {
      if (!final) throw new ApiFailure('conflict', 'A transcription of this dictation is running');
      // The final text wins over a partial that is still running.
      running.abort.abort();
      await running.done.catch(() => undefined);
    }
    const audioMs = audioMsOf(session.bytes);
    if (session.bytes === 0) return { text: '', audioMs, elapsedMs: 0, final };

    const abort = new AbortController();
    const audio = Buffer.concat(session.chunks, session.bytes);
    const run = this.#local.transcribe({
      audio,
      language: session.language,
      final,
      signal: abort.signal,
    });
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    const mine = { abort, done: settled, final };
    session.inflight = mine;
    try {
      const result = await run;
      return { text: result.text, audioMs, elapsedMs: result.elapsedMs, final };
    } catch (error) {
      throw this.#transcribeFailed(session, error);
    } finally {
      if (session.inflight === mine) session.inflight = undefined;
    }
  }

  finish(id: string, body: FinishDictationRequest): void {
    this.#prune();
    const session = this.#sessions.get(id);
    if (session === undefined) throw new ApiFailure('not_found', 'No such dictation');
    this.#drop(session);
    if (body.outcome === 'failed') {
      this.#recordFailure(session, body.reason ?? 'unknown');
      return;
    }
    const elapsed = this.#clock.now() - session.startedAt;
    this.#situations?.record(
      'dictation.stopped',
      {
        dictationId: session.id,
        engine: session.engine,
        outcome: body.outcome,
        durationMs: Math.min(body.durationMs ?? Math.max(0, elapsed), 24 * 60 * 60 * 1000),
        chars: body.chars ?? 0,
      },
      session.scenarioId === undefined ? {} : { scenarioId: session.scenarioId },
    );
  }

  /** Drops every open dictation (the daemon is stopping). Nothing is recorded. */
  closeAll(): void {
    for (const session of [...this.#sessions.values()]) this.#drop(session);
  }

  #none(requested: DictationEngineMode, failure: DictationFailReason): StartDictationResponse {
    this.#situations?.record('dictation.failed', { requested, reason: failure });
    const settings = this.#settings();
    return {
      id: null,
      engine: 'none',
      requested,
      language: settings.language,
      audioLeavesMachine: false,
      fallback: null,
      failure,
      partialIntervalMs: null,
      maxDurationMs: settings.maxDurationMs,
      audio: null,
    };
  }

  #audioSession(id: string): Session {
    const session = this.#sessions.get(id);
    if (session === undefined) throw new ApiFailure('not_found', 'No such dictation');
    if (session.engine !== 'local') {
      throw new ApiFailure('conflict', 'This dictation recognises the speech in the browser');
    }
    return session;
  }

  #drop(session: Session): void {
    session.inflight?.abort.abort();
    session.chunks.length = 0;
    session.bytes = 0;
    this.#sessions.delete(session.id);
  }

  #recordFailure(session: Session, reason: DictationFailReason): void {
    if (session.failureRecorded) return;
    session.failureRecorded = true;
    this.#situations?.record(
      'dictation.failed',
      {
        dictationId: session.id,
        engine: session.engine,
        requested: session.requested,
        reason,
      },
      session.scenarioId === undefined ? {} : { scenarioId: session.scenarioId },
    );
  }

  /** The API error of a transcription that failed; records the event once per dictation. */
  #transcribeFailed(session: Session, error: unknown): unknown {
    if (error instanceof Cancelled) return error;
    const reason: DictationFailReason =
      error instanceof DictationTimeout
        ? 'timeout'
        : error instanceof AdapterUnavailable
          ? 'transcribe_failed'
          : 'bad_audio';
    this.#logger?.warn(
      { dictationId: session.id, engine: session.engine, reason },
      'a dictation failed',
    );
    this.#recordFailure(session, reason);
    return error;
  }

  /** Drops the dictations nobody finished within `max_duration` plus a grace. */
  #prune(): void {
    const now = this.#clock.now();
    for (const session of [...this.#sessions.values()]) {
      if (now <= session.deadline) continue;
      this.#recordFailure(session, 'timeout');
      this.#drop(session);
    }
  }
}

function audioMsOf(bytes: number): number {
  return Math.floor((bytes / DICTATION_BYTES_PER_SECOND) * 1000);
}
