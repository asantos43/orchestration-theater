// SPDX-License-Identifier: MPL-2.0
import { execFile } from 'node:child_process';
import { access, constants, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AdapterUnavailable,
  Cancelled,
  DICTATION_BYTES_PER_SECOND,
  DICTATION_PORT_VERSION,
  InvalidInput,
  type AdapterImplements,
  type DictationAvailability,
  type DictationCapabilities,
  type DictationPort,
  type DictationRequest,
  type DictationResult,
} from '@otheater/core';
import { pcmToWav } from './wav.js';

/** What the adapter reads from `app.dictation.local`, at every call (a config edit applies at once). */
export interface WhisperCppSettings {
  readonly binary: string | undefined;
  readonly model: string | undefined;
  readonly threads: number;
  readonly timeoutMs: number;
}

export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
}

/** What the adapter runs: `execFile` with a time limit. Injected by the tests. */
export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { readonly timeoutMs: number; readonly signal?: AbortSignal | undefined },
) => Promise<ExecResult>;

export interface WhisperCppOptions {
  readonly settings: () => WhisperCppSettings;
  /** Where the temporary WAV of one transcription goes. Default: the temp folder of the system. */
  readonly tmpDir?: string;
  readonly exec?: ExecFileFn;
  /** Whether a file is there (a binary: executable). Default: `fs.access`. */
  readonly exists?: (path: string, executable: boolean) => Promise<boolean>;
}

/** whisper.cpp ran past `app.dictation.local.timeout`: the process was killed. */
export class DictationTimeout extends AdapterUnavailable {}

/** whisper.cpp pads short audio itself, but a clip under one second returns nothing: pad it. */
const MIN_AUDIO_BYTES = DICTATION_BYTES_PER_SECOND + DICTATION_BYTES_PER_SECOND / 4;

/** What whisper.cpp writes for a stretch with no speech; not text. */
const NON_SPEECH = /\[(?:BLANK_AUDIO|SILENCE|MUSIC)\]|\((?:silence|music)\)/gi;

const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

/** `pt-BR` to `pt`: whisper.cpp takes the two-letter code of the language, or `auto`. */
export function whisperLanguage(tag: string): string {
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return primary === '' ? 'auto' : primary;
}

/** The text whisper.cpp printed, with the timestamps off (`-nt`), as one line. */
export function cleanWhisperOutput(stdout: string): string {
  return stdout.replace(NON_SPEECH, ' ').replace(/\s+/g, ' ').trim();
}

const defaultExec: ExecFileFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        timeout: options.timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        encoding: 'utf8',
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ stdout, stderr });
          return;
        }
        // A plain Error with the fields of the failure (`code`, `killed`, `signal`) and what it printed.
        reject(Object.assign(new Error(error.message), error, { stdout, stderr }));
      },
    );
  });

const defaultExists = async (path: string, executable: boolean): Promise<boolean> => {
  try {
    await access(path, executable ? constants.X_OK : constants.R_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * The `local` engine: whisper.cpp (MIT [V]: the LICENSE of the tag v1.9.5) run by the daemon as a
 * child process, one `whisper-cli` per transcription. OTheater ships neither the binary nor the
 * model: `app.dictation.local.binary` and `.model` point at the ones the person installed. The
 * audio goes to a temporary WAV in a private folder, which is removed when the process ends, and
 * the text is read from stdout; neither is logged. [proposta]
 */
export class WhisperCppDictation implements DictationPort {
  readonly id = 'whisper-cpp';
  readonly engine = 'local' as const;
  readonly implements: AdapterImplements = {
    port: 'Dictation',
    range: `^${DICTATION_PORT_VERSION}`,
  };

  readonly #settings: () => WhisperCppSettings;
  readonly #tmpDir: string;
  readonly #exec: ExecFileFn;
  readonly #exists: (path: string, executable: boolean) => Promise<boolean>;

  constructor(options: WhisperCppOptions) {
    this.#settings = options.settings;
    this.#tmpDir = options.tmpDir ?? tmpdir();
    this.#exec = options.exec ?? defaultExec;
    this.#exists = options.exists ?? defaultExists;
  }

  capabilities(): DictationCapabilities {
    return { input: 'audio', partial: true, audioLeavesMachine: false };
  }

  async check(): Promise<DictationAvailability> {
    const { binary, model } = this.#settings();
    if (binary === undefined) return { available: false, reason: 'binary_not_configured' };
    if (model === undefined) return { available: false, reason: 'model_not_configured' };
    if (!(await this.#exists(binary, true))) return { available: false, reason: 'binary_missing' };
    if (!(await this.#exists(model, false))) return { available: false, reason: 'model_missing' };
    return { available: true };
  }

  async transcribe(request: DictationRequest): Promise<DictationResult> {
    if (request.audio.byteLength % 2 !== 0) {
      throw new InvalidInput('the audio is not whole 16 bit samples');
    }
    if (request.signal?.aborted === true) throw new Cancelled('dictation aborted');
    const availability = await this.check();
    if (!availability.available) {
      throw new AdapterUnavailable(
        `the local dictation engine is not usable: ${availability.reason}`,
      );
    }
    const { binary, model, threads, timeoutMs } = this.#settings();
    if (binary === undefined || model === undefined) {
      throw new AdapterUnavailable('the local dictation engine is not configured');
    }
    const pcm = padToMinimum(request.audio);
    const dir = await mkdtemp(join(this.#tmpDir, 'otheater-dictation-'));
    const startedAt = performance.now();
    try {
      const wav = join(dir, 'audio.wav');
      await writeFile(wav, pcmToWav(pcm), { mode: 0o600 });
      let stdout: string;
      try {
        ({ stdout } = await this.#exec(
          binary,
          [
            '-m',
            model,
            '-f',
            wav,
            '-l',
            whisperLanguage(request.language),
            '-nt',
            '-np',
            '-t',
            String(threads),
          ],
          { timeoutMs, signal: request.signal },
        ));
      } catch (error) {
        throw failureOf(error, request.signal);
      }
      return {
        text: cleanWhisperOutput(stdout),
        elapsedMs: Math.round(performance.now() - startedAt),
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

function padToMinimum(audio: Uint8Array): Uint8Array {
  if (audio.byteLength >= MIN_AUDIO_BYTES) return audio;
  const padded = new Uint8Array(MIN_AUDIO_BYTES);
  padded.set(audio);
  return padded;
}

/** The error of the child process as the port says it. Never carries what whisper.cpp printed. */
function failureOf(error: unknown, signal: AbortSignal | undefined): Error {
  if (signal?.aborted === true) return new Cancelled('dictation aborted', { cause: error });
  const e = error as { code?: unknown; killed?: unknown; signal?: unknown } | null;
  if (e !== null && typeof e === 'object') {
    if (e.code === 'ENOENT' || e.code === 'EACCES') {
      return new AdapterUnavailable('the whisper.cpp binary cannot be run', { cause: error });
    }
    if (e.killed === true || e.signal === 'SIGKILL' || e.signal === 'SIGTERM') {
      return new DictationTimeout('whisper.cpp took longer than the time limit', { cause: error });
    }
  }
  return new AdapterUnavailable('whisper.cpp failed', { cause: error });
}
