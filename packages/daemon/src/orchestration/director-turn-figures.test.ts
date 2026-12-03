// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { TurnFigures } from './director-turn-figures.js';

const API = { durationMs: undefined, costBefore: undefined, costKind: 'real' } as const;

describe('the figures of a turn of the Director (#570)', () => {
  it('has none for a turn with no usage and no clock', () => {
    const figures = new TurnFigures();
    figures.note({ kind: 'agent_message_chunk', content: { type: 'text', text: 'hi' } });
    expect(figures.figures(API)).toBeUndefined();
  });

  it('sums the tokens of the stream and keeps the duration, rounded', () => {
    const figures = new TurnFigures();
    figures.note({ kind: 'usage', inputTokens: 100, outputTokens: 10 });
    figures.note({ kind: 'usage', inputTokens: 50 });
    figures.note({ kind: 'usage', contextUsed: 900, contextSize: 200_000 });
    expect(figures.figures({ ...API, durationMs: 1234.6 })).toEqual({
      durationMs: 1235,
      inputTokens: 150,
      outputTokens: 10,
    });
  });

  it('takes the total the answer of the prompt gives over the sum of the stream', () => {
    const figures = new TurnFigures();
    figures.note({ kind: 'usage', inputTokens: 100, outputTokens: 10 });
    figures.note({
      kind: 'usage',
      inputTokens: 400,
      outputTokens: 40,
      origin: 'prompt_response',
    });
    expect(figures.figures(API)).toEqual({ inputTokens: 400, outputTokens: 40 });
  });

  it('costs what the cost of the session grew since the turn before, with its kind', () => {
    const figures = new TurnFigures();
    figures.note({ kind: 'usage', costUsd: 0.5 });
    figures.note({ kind: 'usage', costUsd: 0.75 });
    expect(figures.costSeen).toBe(0.75);
    expect(
      figures.figures({ durationMs: undefined, costBefore: 0.25, costKind: 'api_equivalent' }),
    ).toEqual({ costUsd: 0.5, costKind: 'api_equivalent' });
    // The first turn of a session counts from zero.
    expect(figures.figures(API)).toEqual({ costUsd: 0.75, costKind: 'real' });
  });

  it('never has a negative cost or duration', () => {
    const figures = new TurnFigures();
    figures.note({ kind: 'usage', costUsd: 0.1 });
    expect(figures.figures({ durationMs: -5, costBefore: 0.3, costKind: 'real' })).toEqual({
      durationMs: 0,
      costUsd: 0,
      costKind: 'real',
    });
  });
});
