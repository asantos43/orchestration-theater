// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DICTATION_ENGINE_MODES,
  DictationFailedPayloadSchema,
  DictationFallbackPayloadSchema,
  DictationStartedPayloadSchema,
  DictationStoppedPayloadSchema,
} from './dictation-events.js';
import { DAEMON_EVENT_TYPES } from './events.js';

describe('the dictation events (P14)', () => {
  it('are registered at schema version 1', () => {
    for (const name of [
      'dictation.started',
      'dictation.stopped',
      'dictation.failed',
      'dictation.fallback',
    ]) {
      expect(DAEMON_EVENT_TYPES).toHaveProperty(name);
      expect((DAEMON_EVENT_TYPES as Record<string, { schemaVersion: number }>)[name]).toMatchObject(
        {
          schemaVersion: 1,
        },
      );
    }
  });

  it('has the four modes of app.dictation.engine, auto first', () => {
    expect([...DICTATION_ENGINE_MODES]).toEqual(['auto', 'local', 'browser', 'off']);
  });

  it('started and stopped carry ids and numbers, never the text', () => {
    expect(
      DictationStartedPayloadSchema.safeParse({
        dictationId: 'd1',
        engine: 'local',
        requested: 'auto',
        language: 'pt-BR',
      }).success,
    ).toBe(true);
    expect(
      DictationStoppedPayloadSchema.safeParse({
        dictationId: 'd1',
        engine: 'browser',
        outcome: 'sent',
        durationMs: 1200,
        chars: 20,
      }).success,
    ).toBe(true);
    expect(
      DictationStoppedPayloadSchema.safeParse({
        dictationId: 'd1',
        engine: 'browser',
        outcome: 'sent',
        durationMs: 1200,
        chars: 20,
        text: 'hello',
      }).success,
    ).toBe(false);
  });

  it('failed may come before an engine was chosen', () => {
    expect(
      DictationFailedPayloadSchema.safeParse({ requested: 'off', reason: 'off' }).success,
    ).toBe(true);
    expect(
      DictationFailedPayloadSchema.safeParse({ requested: 'auto', reason: 'sound_of_silence' })
        .success,
    ).toBe(false);
  });

  it('fallback always says the audio leaves the machine', () => {
    const fallback = {
      dictationId: 'd1',
      from: 'local',
      to: 'browser',
      reason: 'binary_not_configured',
      audioLeavesMachine: true,
    };
    expect(DictationFallbackPayloadSchema.safeParse(fallback).success).toBe(true);
    expect(
      DictationFallbackPayloadSchema.safeParse({ ...fallback, audioLeavesMachine: false }).success,
    ).toBe(false);
  });
});
