// SPDX-License-Identifier: MPL-2.0
import { DictationCaptureError } from '@otheater/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { createWebSpeechRecognizer } from './speech-recognizer.js';

/** The Web Speech API, as much of it as the driver uses. Nothing here touches a microphone. */
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  continuous = false;
  interimResults = false;
  lang = '';
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { readonly error: string }) => void) | null = null;
  onresult:
    ((event: { readonly results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null =
    null;
  starts = 0;
  aborted = false;
  /** The error `start` throws, for a test of a refused start. */
  throwOnStart: Error | undefined;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start(): void {
    if (this.throwOnStart !== undefined) throw this.throwOnStart;
    this.starts += 1;
    queueMicrotask(() => {
      this.onstart?.();
    });
  }
  stop(): void {
    queueMicrotask(() => {
      this.onend?.();
    });
  }
  abort(): void {
    this.aborted = true;
  }
  hear(text: string): void {
    this.onresult?.({ results: [[{ transcript: text }]] });
  }
}

function recognizer() {
  return createWebSpeechRecognizer({ SpeechRecognition: FakeRecognition as never });
}

function noop(): void {
  // The test does not look at this callback.
}

beforeEach(() => {
  FakeRecognition.instances = [];
});

describe('the Web Speech driver of the dictation (P14, browser engine)', () => {
  it('is unavailable where the browser has no recogniser, and refuses to start', async () => {
    const none = createWebSpeechRecognizer({});
    expect(none.available()).toBe(false);
    await expect(
      none.start({ language: 'en', onPartial: noop, onFail: noop }),
    ).rejects.toMatchObject({ reason: 'not_supported' });
    expect(recognizer().available()).toBe(true);
  });

  it('listens in the language asked, shows the partial text and gives the whole one on stop', async () => {
    const partials: string[] = [];
    const session = await recognizer().start({
      language: 'pt-BR',
      onPartial: (text) => partials.push(text),
      onFail: noop,
    });
    const [fake] = FakeRecognition.instances;
    expect(fake).toMatchObject({ lang: 'pt-BR', continuous: true, interimResults: true });
    fake?.hear('olá');
    fake?.hear('olá mundo');
    expect(partials).toEqual(['olá', 'olá mundo']);
    await expect(session.stop()).resolves.toBe('olá mundo');
  });

  it('starts again when the browser ends a silence by itself, and keeps the text of before', async () => {
    const partials: string[] = [];
    const session = await recognizer().start({
      language: 'en',
      onPartial: (text) => partials.push(text),
      onFail: noop,
    });
    const [fake] = FakeRecognition.instances;
    fake?.hear('hello there');
    fake?.onend?.();
    expect(fake?.starts).toBe(2);
    fake?.hear('again');
    expect(partials.at(-1)).toBe('hello there again');
    await expect(session.stop()).resolves.toBe('hello there again');
  });

  it('turns a refusal before the start into a reason the bar can say', async () => {
    const pending = recognizer().start({ language: 'en', onPartial: noop, onFail: noop });
    const [fake] = FakeRecognition.instances;
    // The error comes before `onstart` (the microphone was blocked).
    fake?.onerror?.({ error: 'not-allowed' });
    await expect(pending).rejects.toBeInstanceOf(DictationCaptureError);
    await expect(pending).rejects.toMatchObject({ reason: 'permission_denied' });
  });

  it('reports a failure after the start, but not silence or its own abort', async () => {
    const failures: string[] = [];
    const session = await recognizer().start({
      language: 'en',
      onPartial: noop,
      onFail: (reason) => failures.push(reason),
    });
    const [fake] = FakeRecognition.instances;
    fake?.onerror?.({ error: 'no-speech' });
    fake?.onerror?.({ error: 'aborted' });
    expect(failures).toEqual([]);
    fake?.onerror?.({ error: 'network' });
    fake?.onerror?.({ error: 'audio-capture' });
    expect(failures).toEqual(['network', 'no_microphone']);
    session.abort();
    expect(fake?.aborted).toBe(true);
  });

  it('turns a start the browser throws into a reason', async () => {
    class Refusing extends FakeRecognition {
      constructor() {
        super();
        const denied = new Error('denied');
        denied.name = 'NotAllowedError';
        this.throwOnStart = denied;
      }
    }
    await expect(
      createWebSpeechRecognizer({ SpeechRecognition: Refusing as never }).start({
        language: 'en',
        onPartial: noop,
        onFail: noop,
      }),
    ).rejects.toMatchObject({ reason: 'permission_denied' });
  });
});
