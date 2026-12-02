// SPDX-License-Identifier: MPL-2.0
import type { ExecutorPayload } from '@otheater/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Say } from './lines.js';
import {
  actorRowsFrom,
  executorLabel,
  formatElapsed,
  stateRowsLines,
  stateSymbol,
  type ActorSource,
} from './state-rows.js';
import { NOW, ptSay, texts } from './variants.test-support.js';

let say: Say;
beforeAll(async () => {
  say = await ptSay();
});

const sonnet: ExecutorPayload = {
  client: 'cc',
  profile: 'empresa',
  model: 'sonnet',
  effort: 'medium',
};
const haiku: ExecutorPayload = {
  client: 'cc',
  profile: 'empresa',
  model: 'haiku',
  effort: 'low',
};
const sol = { client: 'cx', profile: 'conta-1', model: 'sol' } as ExecutorPayload;

const actors: ActorSource[] = [
  {
    key: 'a',
    playId: 'p',
    demandId: 'D3',
    executor: sonnet,
    startedAt: NOW - 460_000,
    paused: undefined,
  },
  {
    key: 'b',
    playId: 'p',
    demandId: undefined,
    executor: haiku,
    startedAt: NOW - 42_000,
    paused: undefined,
  },
  {
    key: 'c',
    playId: 'p',
    demandId: 'D5',
    executor: sol,
    startedAt: NOW - 138_000,
    paused: 'actor',
  },
];

const names: Record<string, string> = { D3: 'D3 Middleware', D5: 'D5 Documentação' };

function rows() {
  return actorRowsFrom(actors, {
    now: NOW,
    say,
    waiting: new Set(['a']),
    nameOf: (actor) => (actor.demandId === undefined ? undefined : names[actor.demandId]),
  });
}

describe('the rows of state of the Actors of the turn (drawFila of the mockup, N403)', () => {
  it('draws the header, then two lines per Actor: state and time, and the Executor under it', () => {
    const lines = texts(stateRowsLines(rows(), false, { width: 68, say, spinner: '⠹' })).map(
      (line) => line.trimEnd(),
    );
    expect(lines).toEqual([
      '▾ Atores do turno                                           3 atores',
      '  ⠹ Orquestrador            pensando                            42 s',
      '     haiku-low@cc/empresa',
      '  ! D3 Middleware           esperando você                    7m 40s',
      '     sonnet-medium@cc/empresa',
      '  ‖ D5 Documentação         pausado                           2m 18s',
      '     sol@cx/conta-1',
    ]);
  });

  it('folded, it is only the header with the closed marker and the count', () => {
    const lines = texts(stateRowsLines(rows(), true, { width: 68, say, spinner: '⠹' }));
    expect(lines.map((line) => line.trimEnd())).toEqual([
      '▸ Atores do turno                                           3 atores',
    ]);
  });

  it('puts the Orchestrator first, then the demands by name, and marks who waits for the person', () => {
    expect(rows().map((row) => [row.state, row.name])).toEqual([
      ['thinking', 'Orquestrador'],
      ['waiting', 'D3 Middleware'],
      ['paused', 'D5 Documentação'],
    ]);
  });

  it('falls back to the id of the demand when the store has no name for it', () => {
    const [only] = actorRowsFrom(actors.slice(0, 1), {
      now: NOW,
      say,
      waiting: new Set(),
      nameOf: () => undefined,
    });
    expect(only).toMatchObject({ state: 'working', name: 'D3' });
  });

  it('never has a negative time when the clock is behind the start', () => {
    const [only] = actorRowsFrom(actors.slice(0, 1), {
      now: NOW - 10_000_000,
      say,
      waiting: new Set(),
      nameOf: () => undefined,
    });
    expect(only?.elapsedMs).toBe(0);
  });
});

describe('the pieces of a row', () => {
  it('has a symbol for each state, the spinner frame for the ones that work', () => {
    expect(stateSymbol('working', '⠹')).toBe('⠹');
    expect(stateSymbol('thinking', '⠼')).toBe('⠼');
    expect(stateSymbol('waiting', '⠹')).toBe('!');
    expect(stateSymbol('paused', '⠹')).toBe('‖');
    expect(stateSymbol('done', '⠹')).toBe('✓');
    expect(stateSymbol('failed', '⠹')).toBe('✗');
  });

  it('writes the time as the mockup does: seconds, minutes and seconds, hours and minutes', () => {
    expect(formatElapsed(42_000)).toBe('42 s');
    expect(formatElapsed(460_000)).toBe('7m 40s');
    expect(formatElapsed(3_900_000)).toBe('1h 05m');
    expect(formatElapsed(59_999)).toBe('59 s');
    expect(formatElapsed(-5)).toBe('0 s');
  });

  it('writes the Executor as model-effort@client/profile, the effort only when there is one', () => {
    expect(executorLabel(sonnet)).toBe('sonnet-medium@cc/empresa');
    expect(executorLabel(sol)).toBe('sol@cx/conta-1');
  });
});
