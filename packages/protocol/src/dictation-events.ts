// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the `dictation.*` events of the dictation of the composer (architecture 5.13; plan of
 * Phase 12, P14). They are registered in `DAEMON_EVENT_TYPES` (events.ts) at `schemaVersion` 1.
 * Every payload is a strict object. `dictation.started`, `dictation.stopped` and
 * `dictation.failed` are the three of N395; `dictation.fallback` is the fourth [proposta]: the
 * warning that the audio now leaves the machine (the choice of the owner, 2026-12-04).
 *
 * No event carries the audio or the text that was dictated: only ids, the engine, the language,
 * the duration and the number of characters.
 */

const id = z.string().min(1).max(256);

/**
 * `app.dictation.engine` (owner, 2026-12-04): which engine hears. `auto` (default) is local first:
 * whisper.cpp when it is configured and present, else the browser, with a warning that the audio
 * leaves the machine. `local` never falls back; `browser` uses only the Web Speech API; `off` has
 * no dictation. [proposta] The modes beyond the three of the plan's table.
 */
export const DICTATION_ENGINE_MODES = ['auto', 'local', 'browser', 'off'] as const;
export type DictationEngineMode = (typeof DICTATION_ENGINE_MODES)[number];

/** The engine that ended up hearing (`none`: nobody could, and the button shows the error). */
export const DICTATION_ENGINES = ['local', 'browser', 'none'] as const;
export type DictationEngineName = (typeof DICTATION_ENGINES)[number];

/**
 * `app.dictation.fallback` [proposta]: what `auto` does when the local engine cannot run. `warn`
 * (default) uses the browser and says that the audio leaves the machine; `deny` never leaves the
 * machine: with no local engine the button shows the error.
 */
export const DICTATION_FALLBACK_MODES = ['warn', 'deny'] as const;
export type DictationFallbackMode = (typeof DICTATION_FALLBACK_MODES)[number];

/** Why the local engine did not hear (`dictation.fallback.reason`, and the `reason` of a start). */
export const DICTATION_UNAVAILABLE_REASONS = [
  'binary_not_configured',
  'binary_missing',
  'model_not_configured',
  'model_missing',
  'failed',
] as const;
export type DictationUnavailableCode = (typeof DICTATION_UNAVAILABLE_REASONS)[number];

/** How a dictation ended, as the web tells the daemon (`finish`). */
export const DICTATION_OUTCOMES = ['inserted', 'sent', 'discarded', 'cancelled', 'failed'] as const;
export type DictationOutcome = (typeof DICTATION_OUTCOMES)[number];

/** Why a dictation failed (`dictation.failed.reason`). */
export const DICTATION_FAIL_REASONS = [
  'off',
  'no_engine',
  'local_unavailable',
  'permission_denied',
  'not_supported',
  'no_microphone',
  'transcribe_failed',
  'timeout',
  'bad_audio',
  'busy',
  'network',
  'unknown',
] as const;
export type DictationFailReason = (typeof DICTATION_FAIL_REASONS)[number];

/** `dictation.started`: a dictation began. `scenarioId` is set when it dictates into a scenario. */
export const DictationStartedPayloadSchema = z.strictObject({
  dictationId: id,
  engine: z.enum(['local', 'browser']),
  /** `app.dictation.engine` at the time. */
  requested: z.enum(DICTATION_ENGINE_MODES),
  language: z.string().min(1).max(32),
  scenarioId: id.optional(),
});

/** `dictation.stopped`: it ended, with what the person did with the text. */
export const DictationStoppedPayloadSchema = z.strictObject({
  dictationId: id,
  engine: z.enum(['local', 'browser']),
  outcome: z.enum(DICTATION_OUTCOMES),
  durationMs: z
    .int()
    .min(0)
    .max(24 * 60 * 60 * 1000),
  /** How many characters the text had. 0 when there was none. */
  chars: z.int().min(0).max(1_000_000),
});

/**
 * `dictation.failed`: there was no dictation, or it broke. `dictationId` and `engine` are missing
 * when it failed before an engine was chosen (`off`, `no_engine`).
 */
export const DictationFailedPayloadSchema = z.strictObject({
  dictationId: id.optional(),
  engine: z.enum(['local', 'browser']).optional(),
  requested: z.enum(DICTATION_ENGINE_MODES),
  reason: z.enum(DICTATION_FAIL_REASONS),
});

/**
 * `dictation.fallback` [proposta]: `auto` could not use the local engine and went to the browser.
 * The audio now leaves the machine (in Chrome, to a Google service [S]): the web shows the
 * warning and this event is the record of it, for hooks and plugins.
 */
export const DictationFallbackPayloadSchema = z.strictObject({
  dictationId: id,
  from: z.literal('local'),
  to: z.literal('browser'),
  reason: z.enum(DICTATION_UNAVAILABLE_REASONS),
  audioLeavesMachine: z.literal(true),
});
