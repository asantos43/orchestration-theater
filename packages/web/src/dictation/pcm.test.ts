// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { PcmResampler, TARGET_RATE } from './pcm.js';

describe('the resampler of the dictation (P14)', () => {
  it('averages 48 kHz down to 16 kHz as signed 16 bit little endian', () => {
    const resampler = new PcmResampler(48_000);
    const bytes = resampler.push(new Float32Array([0.5, 0.5, 0.5, -0.5, -0.5, -0.5]));
    expect([...bytes]).toEqual([0x00, 0x40, 0x00, 0xc0]);
  });

  it('clamps what is out of range', () => {
    const resampler = new PcmResampler(48_000);
    const bytes = resampler.push(new Float32Array([2, 2, 2, -2, -2, -2]));
    expect([...bytes]).toEqual([0xff, 0x7f, 0x00, 0x80]);
  });

  it('carries what is left of a block to the next, so no sample is lost or doubled', () => {
    const whole = new PcmResampler(48_000).push(new Float32Array(12).fill(0.25));
    const split = new PcmResampler(48_000);
    const first = split.push(new Float32Array(5).fill(0.25));
    const second = split.push(new Float32Array(7).fill(0.25));
    expect([...first, ...second]).toEqual([...whole]);
    expect(whole.length).toBe(8);
  });

  it('gives about 16 000 samples for a second of 44.1 kHz', () => {
    const resampler = new PcmResampler(44_100);
    const samples = resampler.push(new Float32Array(44_100)).length / 2;
    expect(TARGET_RATE).toBe(16_000);
    // The last sample waits for the next block when the ratio is not a whole number.
    expect(samples).toBeGreaterThanOrEqual(15_999);
    expect(samples).toBeLessThanOrEqual(16_000);
  });

  it('passes a rate at or below 16 kHz through, one sample for one', () => {
    const bytes = new PcmResampler(16_000).push(new Float32Array([0, 0.5, -0.5]));
    expect(bytes.length).toBe(6);
  });
});
