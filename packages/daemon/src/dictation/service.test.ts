// SPDX-License-Identifier: MPL-2.0
import { AdapterUnavailable, Cancelled } from '@otheater/core';
import { FakeClock, FakeDictation } from '@otheater/core/testing';
import { describe, expect, it } from 'vitest';
import { ApiFailure } from '../api/handlers.js';
import { RecordingSituations } from '../test-helpers.js';
import { BrowserDictation } from './browser.js';
import { DictationService, MAX_OPEN_DICTATIONS, type DictationSettings } from './service.js';
import { DictationTimeout } from './whisper-cpp.js';

/**
 * The dictation of the composer in the daemon (Phase 12, P14): the choice of the engine, the audio
 * in memory and the events, with the fake engine. No whisper.cpp, no network, no microphone.
 */

const BASE: DictationSettings = {
  engine: 'auto',
  fallback: 'warn',
  language: 'auto',
  maxDurationMs: 120_000,
  partialIntervalMs: 2_000,
};

function makeRig(settings: Partial<DictationSettings> = {}) {
  const local = new FakeDictation({ engine: 'local', script: ['one', 'one two', 'one two three'] });
  const clock = new FakeClock();
  const situations = new RecordingSituations();
  const warnings: unknown[] = [];
  let current: DictationSettings = { ...BASE, ...settings };
  let counter = 0;
  const service = new DictationService({
    local,
    browser: new BrowserDictation(),
    settings: () => current,
    clock,
    situations,
    logger: {
      warn: (...args: unknown[]) => {
        warnings.push(args);
      },
    },
    newId: () => `d${String((counter += 1))}`,
  });
  return {
    local,
    clock,
    situations,
    service,
    warnings,
    set(next: Partial<DictationSettings>) {
      current = { ...current, ...next };
    },
  };
}

const chunk = (seconds: number): string =>
  Buffer.from(new Uint8Array(seconds * 32_000)).toString('base64');

async function failureOf(run: () => unknown): Promise<ApiFailure> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiFailure) return error;
    throw error;
  }
  throw new Error('it did not fail');
}

describe('the choice of the engine (P14)', () => {
  it('auto is local first: a local engine that is there hears, and nothing leaves the machine', async () => {
    const rig = makeRig();
    const started = await rig.service.start({ language: 'pt-BR', scenarioId: 's1' });
    expect(started).toMatchObject({
      id: 'd1',
      engine: 'local',
      requested: 'auto',
      language: 'pt-BR',
      audioLeavesMachine: false,
      fallback: null,
      failure: null,
      partialIntervalMs: 2_000,
      maxDurationMs: 120_000,
      audio: { format: 'pcm_s16le_16000_mono', sampleRate: 16_000 },
    });
    expect(rig.situations.of('dictation.started')).toEqual([
      {
        dictationId: 'd1',
        engine: 'local',
        requested: 'auto',
        language: 'pt-BR',
        scenarioId: 's1',
      },
    ]);
    expect(rig.situations.of('dictation.fallback')).toEqual([]);
    expect(rig.situations.recorded[0]?.correlation).toEqual({ scenarioId: 's1' });
  });

  it('auto falls back to the browser with a warning and an event when the local engine is not there', async () => {
    const rig = makeRig();
    rig.local.setAvailability({ available: false, reason: 'model_missing' });
    const started = await rig.service.start({ language: 'en' });
    expect(started).toMatchObject({
      engine: 'browser',
      audioLeavesMachine: true,
      fallback: { reason: 'model_missing' },
      partialIntervalMs: null,
      audio: null,
    });
    expect(rig.situations.of('dictation.fallback')).toEqual([
      {
        dictationId: 'd1',
        from: 'local',
        to: 'browser',
        reason: 'model_missing',
        audioLeavesMachine: true,
      },
    ]);
    expect(rig.situations.of('dictation.started')).toHaveLength(1);
    expect(rig.warnings).toHaveLength(1);
  });

  it('auto with fallback deny never leaves the machine: no engine and the failed event', async () => {
    const rig = makeRig({ fallback: 'deny' });
    rig.local.setAvailability({ available: false, reason: 'binary_not_configured' });
    const started = await rig.service.start({});
    expect(started).toMatchObject({ id: null, engine: 'none', failure: 'no_engine' });
    expect(rig.situations.of('dictation.failed')).toEqual([
      { requested: 'auto', reason: 'no_engine' },
    ]);
    expect(rig.situations.of('dictation.started')).toEqual([]);
    expect(rig.service.open).toBe(0);
  });

  it('local never falls back', async () => {
    const rig = makeRig({ engine: 'local' });
    rig.local.setAvailability({ available: false, reason: 'binary_missing' });
    const started = await rig.service.start({});
    expect(started).toMatchObject({
      engine: 'none',
      failure: 'local_unavailable',
      requested: 'local',
    });
    expect(rig.situations.of('dictation.fallback')).toEqual([]);
  });

  it('browser uses only the browser, without a fallback event', async () => {
    const rig = makeRig({ engine: 'browser' });
    const started = await rig.service.start({ language: 'en' });
    expect(started).toMatchObject({ engine: 'browser', fallback: null, audioLeavesMachine: true });
    expect(rig.situations.of('dictation.fallback')).toEqual([]);
  });

  it('off has no dictation', async () => {
    const rig = makeRig({ engine: 'off' });
    const started = await rig.service.start({});
    expect(started).toMatchObject({ id: null, engine: 'none', failure: 'off', requested: 'off' });
    expect(rig.situations.of('dictation.failed')).toEqual([{ requested: 'off', reason: 'off' }]);
  });

  it('app.dictation.language overrides the language of the interface, and keys are read live', async () => {
    const rig = makeRig({ language: 'pt-BR' });
    expect((await rig.service.start({ language: 'en' })).language).toBe('pt-BR');
    rig.set({ language: 'auto', engine: 'off' });
    expect((await rig.service.start({ language: 'en' })).engine).toBe('none');
  });

  it('limits the dictations open at once', async () => {
    const rig = makeRig();
    for (let i = 0; i < MAX_OPEN_DICTATIONS; i += 1) await rig.service.start({});
    expect((await failureOf(() => rig.service.start({}))).code).toBe('conflict');
  });
});

describe('the audio and the transcription of a local dictation (P14)', () => {
  it('holds the chunks in order, gives a partial and then the final text', async () => {
    const rig = makeRig();
    const { id } = await rig.service.start({ language: 'pt-BR' });
    expect(id).toBe('d1');
    expect(rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 })).toEqual({ audioMs: 1000 });
    expect(rig.service.sendAudio('d1', { pcm: chunk(1), seq: 1 })).toEqual({ audioMs: 2000 });
    const partial = await rig.service.transcribe('d1', false);
    expect(partial).toEqual({ text: 'one', audioMs: 2000, elapsedMs: 1, final: false });
    const final = await rig.service.transcribe('d1', true);
    expect(final).toMatchObject({ text: 'one two', final: true });
    expect(rig.local.calls).toEqual([
      { bytes: 64_000, language: 'pt-BR', final: false },
      { bytes: 64_000, language: 'pt-BR', final: true },
    ]);
  });

  it('refuses a gap, a repeat, bad base64 and half a sample', async () => {
    const rig = makeRig();
    await rig.service.start({});
    expect(
      (await failureOf(() => rig.service.sendAudio('d1', { pcm: chunk(1), seq: 1 }))).code,
    ).toBe('conflict');
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    expect(
      (await failureOf(() => rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 }))).code,
    ).toBe('conflict');
    expect((await failureOf(() => rig.service.sendAudio('d1', { pcm: '@@@@', seq: 1 }))).code).toBe(
      'invalid_input',
    );
    const odd = Buffer.from([1, 2, 3]).toString('base64');
    expect((await failureOf(() => rig.service.sendAudio('d1', { pcm: odd, seq: 1 }))).code).toBe(
      'invalid_input',
    );
  });

  it('refuses more audio than max_duration allows', async () => {
    const rig = makeRig({ maxDurationMs: 2_000 });
    await rig.service.start({});
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 1 });
    const failure = await failureOf(() => rig.service.sendAudio('d1', { pcm: chunk(1), seq: 2 }));
    expect(failure.code).toBe('payload_too_large');
  });

  it('refuses a chunk over the limit of a chunk', async () => {
    const rig = makeRig();
    await rig.service.start({});
    const failure = await failureOf(() => rig.service.sendAudio('d1', { pcm: chunk(10), seq: 0 }));
    expect(failure.code).toBe('payload_too_large');
  });

  it('answers an empty text for no audio, without running the engine', async () => {
    const rig = makeRig();
    await rig.service.start({});
    expect(await rig.service.transcribe('d1', true)).toEqual({
      text: '',
      audioMs: 0,
      elapsedMs: 0,
      final: true,
    });
    expect(rig.local.calls).toEqual([]);
  });

  it('the final text takes over a partial that is still running; two partials conflict', async () => {
    const rig = makeRig();
    await rig.service.start({});
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    const release = rig.local.holdNext();
    const partial = rig.service.transcribe('d1', false);
    const partialOutcome = partial.then(
      () => 'done',
      (error: unknown) => error,
    );
    await Promise.resolve();
    expect((await failureOf(() => rig.service.transcribe('d1', false))).code).toBe('conflict');
    const final = rig.service.transcribe('d1', true);
    release();
    expect(await partialOutcome).toBeDefined();
    expect((await final).final).toBe(true);
  });

  it('a browser dictation has no audio to take', async () => {
    const rig = makeRig({ engine: 'browser' });
    await rig.service.start({});
    expect(
      (await failureOf(() => rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 }))).code,
    ).toBe('conflict');
    expect((await failureOf(() => rig.service.transcribe('d1', true))).code).toBe('conflict');
  });

  it('a dictation that does not exist is not found', async () => {
    const rig = makeRig();
    expect(
      (await failureOf(() => rig.service.sendAudio('nope', { pcm: chunk(1), seq: 0 }))).code,
    ).toBe('not_found');
    expect(
      (
        await failureOf(() => {
          rig.service.finish('nope', { outcome: 'sent' });
        })
      ).code,
    ).toBe('not_found');
  });
});

describe('the failures and the events (P14)', () => {
  it('a failed transcription records one dictation.failed, with timeout told apart', async () => {
    const rig = makeRig();
    await rig.service.start({});
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    rig.local.failNext(new DictationTimeout('slow'));
    await expect(rig.service.transcribe('d1', true)).rejects.toBeInstanceOf(DictationTimeout);
    rig.local.failNext(new AdapterUnavailable('broken'));
    await expect(rig.service.transcribe('d1', true)).rejects.toBeInstanceOf(AdapterUnavailable);
    rig.service.finish('d1', { outcome: 'failed', reason: 'transcribe_failed' });
    expect(rig.situations.of('dictation.failed')).toEqual([
      { dictationId: 'd1', engine: 'local', requested: 'auto', reason: 'timeout' },
    ]);
    expect(rig.situations.of('dictation.stopped')).toEqual([]);
    expect(rig.service.open).toBe(0);
  });

  it('a cancelled transcription is not a failure', async () => {
    const rig = makeRig();
    await rig.service.start({});
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    rig.local.failNext(new Cancelled('aborted'));
    await expect(rig.service.transcribe('d1', false)).rejects.toBeInstanceOf(Cancelled);
    expect(rig.situations.of('dictation.failed')).toEqual([]);
  });

  it('finish records dictation.stopped with the outcome, the duration and the characters only', async () => {
    const rig = makeRig({ engine: 'browser' });
    await rig.service.start({});
    await rig.clock.advance(4_000);
    rig.service.finish('d1', { outcome: 'inserted', chars: 42 });
    expect(rig.situations.of('dictation.stopped')).toEqual([
      { dictationId: 'd1', engine: 'browser', outcome: 'inserted', durationMs: 4_000, chars: 42 },
    ]);
    expect(
      (
        await failureOf(() => {
          rig.service.finish('d1', { outcome: 'sent' });
        })
      ).code,
    ).toBe('not_found');
  });

  it('a web failure on the browser engine becomes dictation.failed with its reason', async () => {
    const rig = makeRig({ engine: 'browser' });
    await rig.service.start({});
    rig.service.finish('d1', { outcome: 'failed', reason: 'permission_denied' });
    expect(rig.situations.of('dictation.failed')).toEqual([
      { dictationId: 'd1', engine: 'browser', requested: 'browser', reason: 'permission_denied' },
    ]);
  });

  it('drops a dictation nobody finished and says so once', async () => {
    const rig = makeRig({ maxDurationMs: 10_000 });
    await rig.service.start({});
    await rig.clock.advance(10_000 + 30_000 + 1);
    expect(rig.service.open).toBe(1);
    await rig.service.start({});
    expect(rig.situations.of('dictation.failed')).toEqual([
      { dictationId: 'd1', engine: 'local', requested: 'auto', reason: 'timeout' },
    ]);
    expect(
      (
        await failureOf(() => {
          rig.service.finish('d1', { outcome: 'sent' });
        })
      ).code,
    ).toBe('not_found');
  });

  it('closeAll forgets the audio and records nothing', async () => {
    const rig = makeRig();
    await rig.service.start({});
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    const before = rig.situations.recorded.length;
    rig.service.closeAll();
    expect(rig.service.open).toBe(0);
    expect(rig.situations.recorded).toHaveLength(before);
  });

  it('no event carries the text or the audio', async () => {
    const rig = makeRig();
    await rig.service.start({});
    rig.service.sendAudio('d1', { pcm: chunk(1), seq: 0 });
    await rig.service.transcribe('d1', true);
    rig.service.finish('d1', { outcome: 'sent', chars: 3 });
    const text = JSON.stringify(rig.situations.recorded);
    expect(text).not.toContain('one two');
    expect(text).not.toContain(chunk(1).slice(0, 20));
  });
});
