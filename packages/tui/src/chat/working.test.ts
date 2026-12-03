// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { WORKING_FRAMES, WORKING_SPIN_MS, workingText } from './working.js';

const t = (key: string, options?: Record<string, unknown>): string =>
  `${key}|${String(options?.seconds)}|${String(options?.key)}`;

describe('the live line of the chat (#564)', () => {
  it('turns a frame and counts the seconds in spinner', () => {
    const at = 3 * WORKING_SPIN_MS + 1500;
    const text = workingText(t, { mode: 'spinner', phase: 'turn', elapsedMs: at });
    const frame = WORKING_FRAMES[Math.floor(at / WORKING_SPIN_MS) % WORKING_FRAMES.length];
    expect(text).toBe(
      `${String(frame)} layout.chat.working.turn|${String(Math.floor(at / 1000))}|`,
    );
  });

  it('says the key that stops the turn, and not while the Director waits to open', () => {
    expect(workingText(t, { mode: 'text', phase: 'turn', elapsedMs: 12_400, stopKey: 'Esc' })).toBe(
      'layout.chat.working.turnStop|12|Esc',
    );
    expect(
      workingText(t, { mode: 'text', phase: 'waiting', elapsedMs: 2_000, stopKey: 'Esc' }),
    ).toBe('layout.chat.working.waiting|2|Esc');
  });

  it('draws nothing in off', () => {
    expect(workingText(t, { mode: 'off', phase: 'turn', elapsedMs: 5_000 })).toBeUndefined();
  });
});
