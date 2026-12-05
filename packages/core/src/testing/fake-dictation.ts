// SPDX-License-Identifier: MPL-2.0
import { AdapterUnavailable, Cancelled, InvalidInput } from '../errors.js';
import type { AdapterImplements } from '../ports/adapter.js';
import {
  DICTATION_PORT_VERSION,
  type DictationAvailability,
  type DictationCapabilities,
  type DictationEngineId,
  type DictationPort,
  type DictationRequest,
  type DictationResult,
} from '../ports/dictation.js';

/** One `transcribe` call the fake received, for the assertions of a test. */
export interface DictationCall {
  readonly bytes: number;
  readonly language: string;
  readonly final: boolean;
}

export interface FakeDictationOptions {
  /** Which engine the fake plays. Default `local`. */
  readonly engine?: DictationEngineId;
  /** What `transcribe` answers, by the number of calls so far. Default: `fake text`. */
  readonly script?: readonly string[];
  readonly capabilities?: Partial<DictationCapabilities>;
  readonly availability?: DictationAvailability;
}

/**
 * A recogniser in memory: no whisper, no microphone, no network. It answers with the texts of
 * `script` in order (the last one repeats), and records every call in {@link calls}. A test makes
 * it fail with {@link failNext} and slow with {@link holdNext}.
 */
export class FakeDictation implements DictationPort {
  readonly id = 'fake';
  readonly implements: AdapterImplements = {
    port: 'Dictation',
    range: `^${DICTATION_PORT_VERSION}`,
  };
  readonly engine: DictationEngineId;
  readonly calls: DictationCall[] = [];

  readonly #script: readonly string[];
  readonly #capabilities: DictationCapabilities;
  #availability: DictationAvailability;
  #failure: Error | undefined;
  #hold: Promise<void> | undefined;

  constructor(options: FakeDictationOptions = {}) {
    this.engine = options.engine ?? 'local';
    this.#script = options.script ?? ['fake text'];
    this.#capabilities = {
      input: 'audio',
      partial: true,
      audioLeavesMachine: this.engine === 'browser',
      ...options.capabilities,
    };
    this.#availability = options.availability ?? { available: true };
  }

  capabilities(): DictationCapabilities {
    return this.#capabilities;
  }

  check(): Promise<DictationAvailability> {
    return Promise.resolve(this.#availability);
  }

  /** Changes what `check` says. */
  setAvailability(availability: DictationAvailability): void {
    this.#availability = availability;
  }

  /** The next `transcribe` rejects with `error` (default: an `AdapterUnavailable`). */
  failNext(error: Error = new AdapterUnavailable('fake dictation failed')): void {
    this.#failure = error;
  }

  /** The next `transcribe` waits until the returned function is called. */
  holdNext(): () => void {
    let release!: () => void;
    this.#hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  async transcribe(request: DictationRequest): Promise<DictationResult> {
    if (this.#capabilities.input !== 'audio') {
      throw new AdapterUnavailable('this dictation engine hears the audio in the client');
    }
    if (request.audio.byteLength % 2 !== 0) {
      throw new InvalidInput('the audio is not whole 16 bit samples');
    }
    if (request.signal?.aborted === true) throw new Cancelled('dictation aborted');
    this.calls.push({
      bytes: request.audio.byteLength,
      language: request.language,
      final: request.final,
    });
    const hold = this.#hold;
    if (hold !== undefined) {
      this.#hold = undefined;
      await hold;
    }
    const failure = this.#failure;
    if (failure !== undefined) {
      this.#failure = undefined;
      throw failure;
    }
    const index = Math.min(this.calls.length - 1, this.#script.length - 1);
    return { text: this.#script[index] ?? '', elapsedMs: 1 };
  }
}
