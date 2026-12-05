// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { pcmToWav, WAV_HEADER_BYTES } from './wav.js';

describe('pcmToWav (P14)', () => {
  it('puts a 44 byte PCM header in front of the samples', () => {
    const pcm = Uint8Array.from([1, 0, 2, 0, 3, 0]);
    const wav = pcmToWav(pcm);
    expect(wav.byteLength).toBe(WAV_HEADER_BYTES + pcm.byteLength);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.byteLength);
    expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ');
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt32LE(28)).toBe(32_000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(pcm.byteLength);
    expect([...wav.subarray(WAV_HEADER_BYTES)]).toEqual([...pcm]);
  });
});
