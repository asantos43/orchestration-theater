// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import {
  DICTATION_ENGINES,
  DICTATION_ENGINE_MODES,
  DICTATION_FAIL_REASONS,
  DICTATION_OUTCOMES,
  DICTATION_UNAVAILABLE_REASONS,
} from '../dictation-events.js';
import { IdempotencyHeadersSchema } from './page.js';
import { ScenarioIdSchema } from './ids.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The dictation of the composer (architecture 5.13; plan of Phase 12, P14). [proposta] Every shape
 * of this file is a proposal of the plan.
 *
 * A dictation is a short-lived session in the daemon: the web asks for one (`startDictation`), the
 * daemon says which engine hears (`app.dictation.engine`), and then:
 * - `local`: the web captures the microphone, turns it into PCM s16le mono 16 kHz and sends it in
 *   chunks (`sendDictationAudio`; a request body is capped by `api.max_body_bytes`, so one chunk
 *   is far below that); `transcribeDictation` runs whisper.cpp over what came so far (`final:
 *   false`, a partial the web asks for every `partialIntervalMs`) or over all of it (`final: true`).
 *   The audio stays in the memory of the daemon, never on disk beyond the temporary file of one
 *   transcription, and never in a log or an event.
 * - `browser`: the Web Speech API recognises in the browser; the audio does not come to the daemon.
 *   The session exists so the daemon records the events (`dictation.started` and the fallback).
 * - `none`: no engine can hear; `reason` says why and the web shows the error state.
 * `finishDictation` closes the session and records how it ended (`dictation.stopped` or
 * `dictation.failed`); a session nobody finishes is dropped by the daemon after `maxDurationMs`.
 */

/** The audio the `local` engine takes: PCM signed 16 bit, little endian, mono, 16 kHz. */
export const DICTATION_AUDIO_FORMAT = 'pcm_s16le_16000_mono' as const;

/** The longest chunk of PCM one `sendDictationAudio` takes, in bytes (about 8 s). [proposta] */
export const DICTATION_CHUNK_MAX_BYTES = 256 * 1024;

/** Base64 of {@link DICTATION_CHUNK_MAX_BYTES}, as the body carries it. */
const DICTATION_CHUNK_MAX_CHARS = Math.ceil((DICTATION_CHUNK_MAX_BYTES * 4) / 3) + 4;

const DictationIdSchema = z.string().min(1).max(64);

export const StartDictationRequestSchema = z.strictObject({
  /** The language of the interface (BCP 47); `app.dictation.language` overrides it when it is not `auto`. */
  language: z.string().min(1).max(32).optional(),
  /** The scenario the person dictates into, when there is one (goes to the event). */
  scenarioId: ScenarioIdSchema.optional(),
});
export type StartDictationRequest = z.infer<typeof StartDictationRequestSchema>;

export const StartDictationResponseSchema = z.strictObject({
  /** `null` when `engine` is `none`. */
  id: DictationIdSchema.nullable(),
  engine: z.enum(DICTATION_ENGINES),
  /** `app.dictation.engine` at the time. */
  requested: z.enum(DICTATION_ENGINE_MODES),
  /** The language the engine takes (`auto` for a local engine that detects it). */
  language: z.string().min(1).max(32),
  /** The audio goes to a service outside this machine (in Chrome, to a Google service [S]). */
  audioLeavesMachine: z.boolean(),
  /** Set when `auto` went from the local engine to the browser: the web shows the warning. */
  fallback: z.strictObject({ reason: z.enum(DICTATION_UNAVAILABLE_REASONS) }).nullable(),
  /** Set when `engine` is `none`. */
  failure: z.enum(DICTATION_FAIL_REASONS).nullable(),
  /** `local` only: how often to ask for a partial text, or `null` for none. */
  partialIntervalMs: z.int().min(1).nullable(),
  /** The longest dictation; the web stops it there. */
  maxDurationMs: z.int().min(1),
  /** `local` only: the format and the largest chunk of the audio. */
  audio: z
    .strictObject({
      format: z.literal(DICTATION_AUDIO_FORMAT),
      sampleRate: z.literal(16_000),
      chunkMaxBytes: z.int().min(1),
    })
    .nullable(),
});
export type StartDictationResponse = z.infer<typeof StartDictationResponseSchema>;

export const SendDictationAudioRequestSchema = z.strictObject({
  /** Base64 of up to {@link DICTATION_CHUNK_MAX_BYTES} of PCM; a whole number of 16 bit samples. */
  pcm: z.string().min(1).max(DICTATION_CHUNK_MAX_CHARS),
  /** The order of the chunk, from 0; the daemon refuses a gap or a repeat (`conflict`). */
  seq: z.int().min(0).max(100_000),
});
export type SendDictationAudioRequest = z.infer<typeof SendDictationAudioRequestSchema>;

export const SendDictationAudioResponseSchema = z.strictObject({
  /** How much audio the daemon holds, in milliseconds. */
  audioMs: z.int().min(0),
});

export const TranscribeDictationRequestSchema = z.strictObject({
  /** `true` once the person stopped: the text is the one to keep. */
  final: z.boolean(),
});

export const TranscribeDictationResponseSchema = z.strictObject({
  text: z.string().max(100_000),
  audioMs: z.int().min(0),
  /** How long whisper.cpp took. */
  elapsedMs: z.int().min(0),
  final: z.boolean(),
});
export type TranscribeDictationResponse = z.infer<typeof TranscribeDictationResponseSchema>;

export const FinishDictationRequestSchema = z.strictObject({
  outcome: z.enum(DICTATION_OUTCOMES),
  /** How many characters the text had (never the text). */
  chars: z.int().min(0).max(1_000_000).optional(),
  /** How long the dictation lasted, as the web measured it. Default: the daemon's own clock. */
  durationMs: z
    .int()
    .min(0)
    .max(24 * 60 * 60 * 1000)
    .optional(),
  /** For `failed`: why. */
  reason: z.enum(DICTATION_FAIL_REASONS).optional(),
});
export type FinishDictationRequest = z.infer<typeof FinishDictationRequestSchema>;

export const FinishDictationResponseSchema = z.strictObject({ ok: z.literal(true) });

export const startDictation = defineRoute({
  id: 'startDictation',
  scope: 'use', // [proposta] dictation only feeds the chat
  method: 'POST',
  path: '/v1/dictation-sessions',
  summary: 'Starts a dictation and says which engine hears it (local, browser or none)',
  body: StartDictationRequestSchema,
  headers: IdempotencyHeadersSchema,
  response: StartDictationResponseSchema,
  errors: ['conflict', 'recovering'],
});

export const sendDictationAudio = defineRoute({
  id: 'sendDictationAudio',
  scope: 'use', // [proposta] like startDictation
  method: 'POST',
  path: '/v1/dictation-sessions/:id/audio',
  summary: 'Adds a chunk of PCM s16le 16 kHz mono to a local dictation (base64)',
  params: z.strictObject({ id: DictationIdSchema }),
  body: SendDictationAudioRequestSchema,
  headers: IdempotencyHeadersSchema,
  response: SendDictationAudioResponseSchema,
  errors: ['not_found', 'conflict', 'payload_too_large'],
});

export const transcribeDictation = defineRoute({
  id: 'transcribeDictation',
  scope: 'use', // [proposta] runs whisper.cpp on the machine
  method: 'POST',
  path: '/v1/dictation-sessions/:id/transcribe',
  summary: 'Runs whisper.cpp over the audio of a local dictation: a partial or the final text',
  params: z.strictObject({ id: DictationIdSchema }),
  body: TranscribeDictationRequestSchema,
  headers: IdempotencyHeadersSchema,
  response: TranscribeDictationResponseSchema,
  errors: ['not_found', 'conflict', 'unavailable'],
});

export const finishDictation = defineRoute({
  id: 'finishDictation',
  scope: 'use', // [proposta] like startDictation
  method: 'POST',
  path: '/v1/dictation-sessions/:id/finish',
  summary: 'Closes a dictation and records how it ended (the text is never sent)',
  params: z.strictObject({ id: DictationIdSchema }),
  body: FinishDictationRequestSchema,
  headers: IdempotencyHeadersSchema,
  response: FinishDictationResponseSchema,
  errors: ['not_found'],
});

export const DICTATION_ROUTES = defineRoutes(
  startDictation,
  sendDictationAudio,
  transcribeDictation,
  finishDictation,
);
