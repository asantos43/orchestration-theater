// SPDX-License-Identifier: MPL-2.0
import { DictationCaptureError } from '@otheater/client';
import { describe, expect, it } from 'vitest';
import { createPcmRecorder } from './pcm-recorder.js';

type Win = Parameters<typeof createPcmRecorder>[0];

function noop(): void {
  // The test does not look at this callback.
}

function named(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

/** A page with a microphone and an audio context made of fakes: nothing real is opened. */
function fakePage(options: { readonly getUserMedia?: () => Promise<unknown> } = {}) {
  const state = {
    trackStopped: 0,
    contextClosed: false,
    processor: undefined as { onaudioprocess: ((event: unknown) => void) | null } | undefined,
  };
  const stream = {
    getTracks: () => [
      {
        stop: () => {
          state.trackStopped += 1;
        },
      },
    ],
  };
  class FakeContext {
    sampleRate = 48_000;
    destination = {};
    createMediaStreamSource() {
      return { connect: noop, disconnect: noop };
    }
    createScriptProcessor() {
      const processor = { onaudioprocess: null, connect: noop, disconnect: noop };
      state.processor = processor;
      return processor;
    }
    createGain() {
      return { gain: { value: 1 }, connect: noop, disconnect: noop };
    }
    close() {
      state.contextClosed = true;
      return Promise.resolve();
    }
  }
  const win = {
    AudioContext: FakeContext,
    navigator: {
      mediaDevices: { getUserMedia: options.getUserMedia ?? (() => Promise.resolve(stream)) },
    },
  } as unknown as Win;
  return { win, state };
}

describe('the microphone driver of the dictation (P14, local engine)', () => {
  it('is unavailable with no microphone API or audio context', () => {
    expect(createPcmRecorder({ navigator: {} }).available()).toBe(false);
    expect(createPcmRecorder(fakePage().win).available()).toBe(true);
  });

  it('refuses to start where there is nothing to capture with', async () => {
    await expect(createPcmRecorder({ navigator: {} }).start(noop)).rejects.toMatchObject({
      reason: 'not_supported',
    });
  });

  it('says why the microphone was not given', async () => {
    const denied = fakePage({ getUserMedia: () => Promise.reject(named('NotAllowedError')) });
    await expect(createPcmRecorder(denied.win).start(noop)).rejects.toBeInstanceOf(
      DictationCaptureError,
    );
    await expect(createPcmRecorder(denied.win).start(noop)).rejects.toMatchObject({
      reason: 'permission_denied',
    });
    const missing = fakePage({ getUserMedia: () => Promise.reject(named('NotFoundError')) });
    await expect(createPcmRecorder(missing.win).start(noop)).rejects.toMatchObject({
      reason: 'no_microphone',
    });
    const other = fakePage({ getUserMedia: () => Promise.reject(named('AbortError')) });
    await expect(createPcmRecorder(other.win).start(noop)).rejects.toMatchObject({
      reason: 'unknown',
    });
  });

  it('hands over 16 kHz PCM blocks and lets the microphone go on stop', async () => {
    const page = fakePage();
    const blocks: Uint8Array[] = [];
    const session = await createPcmRecorder(page.win).start((pcm) => blocks.push(pcm));
    const feed = (value: number): void => {
      page.state.processor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(4096).fill(value) },
      });
    };
    feed(0.5);
    // 4096 samples at 48 kHz are about 1365 at 16 kHz, two bytes each.
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.length).toBeGreaterThan(2600);
    expect(blocks[0]?.length).toBeLessThanOrEqual(2740);
    await session.stop();
    expect(page.state.trackStopped).toBe(1);
    expect(page.state.contextClosed).toBe(true);
    expect(page.state.processor?.onaudioprocess).toBeNull();
  });
});
