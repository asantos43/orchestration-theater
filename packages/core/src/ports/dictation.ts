// SPDX-License-Identifier: MPL-2.0
import type { Adapter } from './adapter.js';

/** Semver of the `Dictation` port contract (architecture 5.13 and 5.18, "Versão dos contratos"). */
export const DICTATION_PORT_VERSION = '0.1.0';

/** The audio the `audio` engines take: PCM signed 16 bit, little endian, mono, 16 kHz. [proposta] */
export const DICTATION_SAMPLE_RATE = 16_000;
export const DICTATION_BYTES_PER_SECOND = DICTATION_SAMPLE_RATE * 2;

/**
 * Where the speech is recognised. `local`: a model the daemon runs on this machine (whisper.cpp);
 * the audio never leaves it. `browser`: the Web Speech API of the browser that shows the app; in
 * Chrome the audio goes to a Google service [S]. [proposta]
 */
export type DictationEngineId = 'local' | 'browser';

/** What the engine takes in: `audio` (the daemon gets PCM) or `client` (only the browser hears). */
export type DictationInput = 'audio' | 'client';

export interface DictationCapabilities {
  readonly input: DictationInput;
  /** The engine can say what it heard before the speech ends (interim results). */
  readonly partial: boolean;
  /** The audio (or what the engine derives from it) goes to a service outside this machine. */
  readonly audioLeavesMachine: boolean;
}

/** Why an engine cannot be used right now. Closed set: events and the API carry it. */
export type DictationUnavailableReason =
  'binary_not_configured' | 'binary_missing' | 'model_not_configured' | 'model_missing' | 'off';

export type DictationAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: DictationUnavailableReason };

export interface DictationRequest {
  /** PCM s16le mono 16 kHz. */
  readonly audio: Uint8Array;
  /** A BCP 47 tag (`pt-BR`, `en`), or `auto` to let the engine detect it. */
  readonly language: string;
  /** The speech is over: the text is the one to keep. `false`: a partial of what came so far. */
  readonly final: boolean;
  readonly signal?: AbortSignal;
}

export interface DictationResult {
  readonly text: string;
  /** How long the engine took, in milliseconds. */
  readonly elapsedMs: number;
}

/**
 * Speech to text for the composer (architecture 5.13; plan of Phase 12, P14). The text is the only
 * thing that comes out: the adapter never keeps the audio, never logs it nor the text.
 *
 * Contract:
 * - `check` never rejects: it says whether the engine can run now, and why not.
 * - `transcribe` rejects with `AdapterUnavailable` when the engine cannot run (the binary or the
 *   model is gone, the process failed or hit its time limit), with `Cancelled` when `signal`
 *   aborts, and with `InvalidInput` for audio that is not whole samples. An `input: 'client'`
 *   engine has no audio to take: `transcribe` rejects with `AdapterUnavailable`.
 * - An empty `text` is a valid result (silence).
 */
export interface DictationPort extends Adapter {
  readonly engine: DictationEngineId;
  capabilities(): DictationCapabilities;
  check(): Promise<DictationAvailability>;
  transcribe(request: DictationRequest): Promise<DictationResult>;
}
