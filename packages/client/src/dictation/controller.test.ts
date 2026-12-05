// SPDX-License-Identifier: MPL-2.0
import type {
  FinishDictationRequest,
  StartDictationResponse,
  TranscribeDictationResponse,
} from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  DictationCaptureError,
  DictationController,
  pcmToBase64,
  type DictationApi,
  type DictationResult,
  type DictationSettings,
  type DictationTimers,
  type PcmRecorder,
  type SpeechRecognizer,
} from './controller.js';

/**
 * The controller of the dictation (P14), with every driver faked: no microphone, no browser, no
 * daemon. The clock is driven by hand.
 */

class ManualTimers implements DictationTimers {
  time = 0;
  readonly #every = new Set<{ fn: () => void; ms: number; last: number }>();
  now(): number {
    return this.time;
  }
  every(fn: () => void, ms: number): () => void {
    const entry = { fn, ms, last: this.time };
    this.#every.add(entry);
    return () => {
      this.#every.delete(entry);
    };
  }
  get running(): number {
    return this.#every.size;
  }
  advance(ms: number): void {
    const target = this.time + ms;
    while (this.time < target) {
      this.time = Math.min(target, this.time + 50);
      for (const entry of [...this.#every]) {
        if (this.time - entry.last >= entry.ms) {
          entry.last = this.time;
          entry.fn();
        }
      }
    }
  }
}

const LOCAL: StartDictationResponse = {
  id: 'd1',
  engine: 'local',
  requested: 'auto',
  language: 'en',
  audioLeavesMachine: false,
  fallback: null,
  failure: null,
  partialIntervalMs: 2000,
  maxDurationMs: 120_000,
  audio: { format: 'pcm_s16le_16000_mono', sampleRate: 16_000, chunkMaxBytes: 1024 },
};
const BROWSER: StartDictationResponse = {
  ...LOCAL,
  engine: 'browser',
  audioLeavesMachine: true,
  fallback: { reason: 'binary_not_configured' },
  partialIntervalMs: null,
  audio: null,
};
const NONE: StartDictationResponse = {
  ...LOCAL,
  id: null,
  engine: 'none',
  failure: 'off',
  partialIntervalMs: null,
  audio: null,
};

class FakeApi implements DictationApi {
  start$: StartDictationResponse = LOCAL;
  readonly audio: { id: string; bytes: number; seq: number }[] = [];
  readonly transcribes: boolean[] = [];
  readonly finishes: FinishDictationRequest[] = [];
  text = 'hello there';
  failTranscribe = false;
  failAudio = false;
  start(): Promise<StartDictationResponse> {
    return Promise.resolve(this.start$);
  }
  sendAudio(id: string, pcm: string, seq: number): Promise<{ audioMs: number }> {
    if (this.failAudio) return Promise.reject(new Error('conflict'));
    this.audio.push({ id, bytes: globalThis.atob(pcm).length, seq });
    return Promise.resolve({ audioMs: 0 });
  }
  transcribe(_id: string, final: boolean): Promise<TranscribeDictationResponse> {
    this.transcribes.push(final);
    if (this.failTranscribe) return Promise.reject(new Error('unavailable'));
    return Promise.resolve({ text: this.text, audioMs: 0, elapsedMs: 1, final });
  }
  finish(_id: string, body: FinishDictationRequest): Promise<void> {
    this.finishes.push(body);
    return Promise.resolve();
  }
}

class FakeRecorder implements PcmRecorder {
  ok = true;
  denied = false;
  onPcm: ((pcm: Uint8Array) => void) | undefined;
  stopped = 0;
  aborted = 0;
  available(): boolean {
    return this.ok;
  }
  start(onPcm: (pcm: Uint8Array) => void) {
    if (this.denied) return Promise.reject(new DictationCaptureError('permission_denied'));
    this.onPcm = onPcm;
    return Promise.resolve({
      stop: () => {
        this.stopped += 1;
        return Promise.resolve();
      },
      abort: () => {
        this.aborted += 1;
      },
    });
  }
}

class FakeSpeech implements SpeechRecognizer {
  ok = true;
  text = 'spoken words';
  onPartial: ((text: string) => void) | undefined;
  onFail: ((reason: 'network') => void) | undefined;
  aborted = 0;
  available(): boolean {
    return this.ok;
  }
  start(options: {
    onPartial: (text: string) => void;
    onFail: (reason: 'network') => void;
    language: string;
  }) {
    this.onPartial = options.onPartial;
    this.onFail = options.onFail;
    return Promise.resolve({
      stop: () => Promise.resolve(this.text),
      abort: () => {
        this.aborted += 1;
      },
    });
  }
}

function rig(settings: Partial<DictationSettings> = {}) {
  const api = new FakeApi();
  const recorder = new FakeRecorder();
  const speech = new FakeSpeech();
  const timers = new ManualTimers();
  const delivered: DictationResult[] = [];
  const controller = new DictationController({
    api,
    recorder,
    speech,
    timers,
    language: () => 'en',
    settings: () => ({ partial: 'show', onStop: 'insert', ...settings }),
    deliver: (result) => delivered.push(result),
  });
  return { api, recorder, speech, timers, delivered, controller };
}

const flush = async (): Promise<void> => {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
};

describe('pcmToBase64 (P14)', () => {
  it('encodes bytes, also a long block', () => {
    expect(pcmToBase64(new Uint8Array([104, 105]))).toBe('aGk=');
    expect(globalThis.atob(pcmToBase64(new Uint8Array(100_000))).length).toBe(100_000);
  });
});

describe('DictationController, local engine (P14)', () => {
  it('records, sends the audio in chunks, and inserts the final text', async () => {
    const { api, recorder, controller, delivered, timers } = rig();
    await controller.start();
    expect(controller.view).toMatchObject({ phase: 'recording', engine: 'local' });
    recorder.onPcm?.(new Uint8Array(600));
    recorder.onPcm?.(new Uint8Array(600));
    await flush();
    // 600 + 600 does not fit one chunk of 1024 bytes: two chunks, in order.
    expect(api.audio.map((chunk) => chunk.seq)).toEqual([0, 1]);
    expect(api.audio.every((chunk) => chunk.bytes <= 1024)).toBe(true);
    timers.advance(1500);
    expect(controller.view.elapsedMs).toBeGreaterThanOrEqual(1500);
    const result = await controller.stop();
    expect(result).toEqual({ text: 'hello there', mode: 'insert' });
    expect(delivered).toEqual([{ text: 'hello there', mode: 'insert' }]);
    expect(api.transcribes).toEqual([true]);
    expect(api.finishes).toEqual([{ outcome: 'inserted', chars: 11, durationMs: 1500 }]);
    expect(controller.view.phase).toBe('idle');
    expect(recorder.stopped).toBe(1);
    expect(timers.running).toBe(0);
  });

  it('asks for a partial text every interval, and shows it', async () => {
    const { api, recorder, controller, timers } = rig();
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    timers.advance(2000);
    await flush();
    expect(api.transcribes).toEqual([false]);
    expect(controller.view.partial).toBe('hello there');
    // No new audio since: no new partial.
    timers.advance(2000);
    await flush();
    expect(api.transcribes).toEqual([false]);
  });

  it('does not ask for a partial when `web.dictation.partial` is hide', async () => {
    const { api, recorder, controller, timers } = rig({ partial: 'hide' });
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    timers.advance(4000);
    await flush();
    expect(api.transcribes).toEqual([]);
  });

  it('with on_stop send, hands the text over with that mode', async () => {
    const { api, recorder, controller, delivered } = rig({ onStop: 'send' });
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    await controller.stop();
    expect(delivered).toEqual([{ text: 'hello there', mode: 'send' }]);
    expect(api.finishes[0]).toMatchObject({ outcome: 'sent' });
  });

  it('with on_stop discard, delivers nothing', async () => {
    const { api, recorder, controller, delivered } = rig({ onStop: 'discard' });
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    await controller.stop();
    expect(delivered).toEqual([]);
    expect(api.finishes[0]).toMatchObject({ outcome: 'discarded' });
  });

  it('a stop with no audio inserts nothing and does not call whisper', async () => {
    const { api, controller, delivered } = rig();
    await controller.start();
    await controller.stop();
    expect(api.transcribes).toEqual([]);
    expect(delivered).toEqual([]);
    expect(api.finishes[0]).toMatchObject({ outcome: 'inserted', chars: 0 });
  });

  it('cancel gives up, closes the session and inserts nothing', async () => {
    const { api, recorder, controller, delivered, timers } = rig();
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await controller.cancel();
    expect(delivered).toEqual([]);
    expect(recorder.aborted).toBe(1);
    expect(api.finishes[0]).toMatchObject({ outcome: 'cancelled' });
    expect(controller.view.phase).toBe('idle');
    expect(timers.running).toBe(0);
  });

  it('stops by itself at the longest duration', async () => {
    const { api, recorder, controller, timers } = rig();
    api.start$ = { ...LOCAL, maxDurationMs: 1000, partialIntervalMs: null };
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    timers.advance(1100);
    await flush();
    expect(controller.view.phase).toBe('idle');
    expect(api.finishes[0]).toMatchObject({ outcome: 'inserted' });
  });

  it('shows the error state when the microphone is denied, and closes it', async () => {
    const { api, recorder, controller } = rig();
    recorder.denied = true;
    await controller.start();
    expect(controller.view).toMatchObject({ phase: 'failed', failure: 'permission_denied' });
    expect(api.finishes).toEqual([{ outcome: 'failed', reason: 'permission_denied' }]);
    controller.dismiss();
    expect(controller.view.phase).toBe('idle');
  });

  it('fails when the daemon cannot transcribe the final text', async () => {
    const { api, recorder, controller, delivered } = rig();
    await controller.start();
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    api.failTranscribe = true;
    await controller.stop();
    expect(controller.view).toMatchObject({ phase: 'failed', failure: 'transcribe_failed' });
    expect(delivered).toEqual([]);
  });

  it('fails when a chunk of audio is refused', async () => {
    const { api, recorder, controller } = rig();
    await controller.start();
    api.failAudio = true;
    recorder.onPcm?.(new Uint8Array(200));
    await flush();
    await controller.stop();
    expect(controller.view).toMatchObject({ phase: 'failed', failure: 'transcribe_failed' });
  });

  it('can start again after a failure', async () => {
    const { recorder, controller } = rig();
    recorder.denied = true;
    await controller.start();
    recorder.denied = false;
    await controller.start();
    expect(controller.view.phase).toBe('recording');
  });
});

describe('DictationController, browser engine (P14)', () => {
  it('warns that the audio leaves the machine, and inserts what the recogniser heard', async () => {
    const { api, speech, controller, delivered } = rig();
    api.start$ = BROWSER;
    await controller.start();
    expect(controller.view).toMatchObject({
      phase: 'recording',
      engine: 'browser',
      warning: { reason: 'binary_not_configured' },
    });
    speech.onPartial?.('spoken');
    expect(controller.view.partial).toBe('spoken');
    await controller.stop();
    expect(delivered).toEqual([{ text: 'spoken words', mode: 'insert' }]);
    expect(api.audio).toEqual([]);
    expect(api.transcribes).toEqual([]);
  });

  it('says not_supported when the browser has no recogniser', async () => {
    const { api, speech, controller } = rig();
    api.start$ = BROWSER;
    speech.ok = false;
    await controller.start();
    expect(controller.view).toMatchObject({ phase: 'failed', failure: 'not_supported' });
  });

  it('fails when the recogniser breaks while recording', async () => {
    const { api, speech, controller } = rig();
    api.start$ = BROWSER;
    await controller.start();
    speech.onFail?.('network');
    await flush();
    expect(controller.view).toMatchObject({ phase: 'failed', failure: 'network' });
    expect(speech.aborted).toBe(1);
  });
});

describe('DictationController, no engine (P14)', () => {
  it('shows the error state with the reason the daemon gave, with no session to close', async () => {
    const { api, controller } = rig();
    api.start$ = NONE;
    await controller.start();
    expect(controller.view).toMatchObject({ phase: 'failed', failure: 'off' });
    expect(api.finishes).toEqual([]);
  });
});
