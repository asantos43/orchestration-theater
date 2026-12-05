// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import {
  DICTATION_AUDIO_FORMAT,
  DICTATION_CHUNK_MAX_BYTES,
  DICTATION_ROUTES,
  FinishDictationRequestSchema,
  SendDictationAudioRequestSchema,
  StartDictationRequestSchema,
  StartDictationResponseSchema,
  TranscribeDictationRequestSchema,
} from './dictation.js';
import { API_ROUTES } from './registry.js';

describe('the dictation routes (P14)', () => {
  it('has four POST routes, all in the registry', () => {
    expect(Object.keys(DICTATION_ROUTES)).toEqual([
      'startDictation',
      'sendDictationAudio',
      'transcribeDictation',
      'finishDictation',
    ]);
    for (const id of Object.keys(DICTATION_ROUTES)) {
      expect(API_ROUTES).toHaveProperty(id);
      expect((API_ROUTES as Record<string, { method: string }>)[id]?.method).toBe('POST');
    }
  });

  it('keeps a chunk of audio far below the body limit of the API (1 MiB)', () => {
    expect(DICTATION_CHUNK_MAX_BYTES).toBe(256 * 1024);
    expect(Math.ceil((DICTATION_CHUNK_MAX_BYTES * 4) / 3)).toBeLessThan(1024 * 1024);
    expect(DICTATION_AUDIO_FORMAT).toBe('pcm_s16le_16000_mono');
  });

  it('takes a start with no field, and refuses an unknown one', () => {
    expect(StartDictationRequestSchema.parse({})).toEqual({});
    expect(StartDictationRequestSchema.parse({ language: 'pt-BR', scenarioId: 'S1' })).toEqual({
      language: 'pt-BR',
      scenarioId: 'S1',
    });
    expect(StartDictationRequestSchema.safeParse({ engine: 'local' }).success).toBe(false);
  });

  it('shapes the answer of a start for each engine', () => {
    const base = {
      requested: 'auto',
      language: 'auto',
      audioLeavesMachine: false,
      fallback: null,
      failure: null,
      partialIntervalMs: 2000,
      maxDurationMs: 120_000,
    };
    expect(
      StartDictationResponseSchema.safeParse({
        ...base,
        id: 'd1',
        engine: 'local',
        audio: { format: DICTATION_AUDIO_FORMAT, sampleRate: 16_000, chunkMaxBytes: 1024 },
      }).success,
    ).toBe(true);
    expect(
      StartDictationResponseSchema.safeParse({
        ...base,
        id: 'd1',
        engine: 'browser',
        audioLeavesMachine: true,
        fallback: { reason: 'model_missing' },
        partialIntervalMs: null,
        audio: null,
      }).success,
    ).toBe(true);
    expect(
      StartDictationResponseSchema.safeParse({
        ...base,
        id: null,
        engine: 'none',
        failure: 'off',
        partialIntervalMs: null,
        audio: null,
      }).success,
    ).toBe(true);
    expect(
      StartDictationResponseSchema.safeParse({ ...base, id: 'd1', engine: 'cloud', audio: null })
        .success,
    ).toBe(false);
  });

  it('takes a chunk, a transcription and a finish', () => {
    expect(SendDictationAudioRequestSchema.safeParse({ pcm: 'AAAA', seq: 0 }).success).toBe(true);
    expect(SendDictationAudioRequestSchema.safeParse({ pcm: '', seq: 0 }).success).toBe(false);
    expect(SendDictationAudioRequestSchema.safeParse({ pcm: 'AAAA', seq: -1 }).success).toBe(false);
    expect(
      SendDictationAudioRequestSchema.safeParse({
        pcm: 'A'.repeat(Math.ceil((DICTATION_CHUNK_MAX_BYTES * 4) / 3) + 5),
        seq: 0,
      }).success,
    ).toBe(false);
    expect(TranscribeDictationRequestSchema.safeParse({ final: true }).success).toBe(true);
    expect(TranscribeDictationRequestSchema.safeParse({}).success).toBe(false);
    expect(FinishDictationRequestSchema.safeParse({ outcome: 'inserted', chars: 5 }).success).toBe(
      true,
    );
    expect(
      FinishDictationRequestSchema.safeParse({ outcome: 'failed', reason: 'permission_denied' })
        .success,
    ).toBe(true);
    expect(FinishDictationRequestSchema.safeParse({ outcome: 'lost' }).success).toBe(false);
    // The text of a dictation never travels to the daemon.
    expect(FinishDictationRequestSchema.safeParse({ outcome: 'sent', text: 'x' }).success).toBe(
      false,
    );
  });
});
