// SPDX-License-Identifier: MPL-2.0
import { cellWidth, fit } from '@otheater/client';
import type { ExecutorPayload } from '@otheater/protocol';
import { seg, spread, type Line, type Say, type Seg } from './lines.js';
import type { TokenName } from '../layout/palette.js';

/**
 * The rows of state of the Actors of the turn (variant `drawFila` of the mockup, N403): a symbol
 * for the state, the name, what it does, the time it has been at it and, below, the Executor.
 * [proposta] The mockup also lists the tools each Actor used (`Read×4 Grep×3`); no event of the
 * protocol carries that count, so the second row has the Executor and nothing else.
 */

export type ActorState = 'working' | 'thinking' | 'waiting' | 'paused' | 'done' | 'failed';

export interface ActorRow {
  readonly state: ActorState;
  /** `D3 Middleware`, `Orquestrador`. */
  readonly name: string;
  /** The Executor, as `model-effort@client/profile`. */
  readonly executor: string;
  readonly elapsedMs: number;
}

/** The symbol of each state; `spinner` is the frame of the spinner that is turning now. */
export function stateSymbol(state: ActorState, spinner: string): string {
  switch (state) {
    case 'working':
    case 'thinking':
      return spinner;
    case 'waiting':
      return '!';
    case 'paused':
      return '‖';
    case 'done':
      return '✓';
    case 'failed':
      return '✗';
  }
}

const TONES: Readonly<Record<ActorState, TokenName | undefined>> = {
  working: 'accent',
  thinking: 'accent',
  waiting: 'warn',
  paused: 'dim',
  done: 'ok',
  failed: 'error',
};

/** `42 s`, `7m 40s`, `1h 05m`: what the mockup shows beside each row. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${String(total)} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${String(minutes)}m ${String(total % 60).padStart(2, '0')}s`;
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** `model-effort@client/profile` (the effort only when the Executor has one). */
export function executorLabel(executor: ExecutorPayload): string {
  const effort = executor.effort === undefined ? '' : `-${executor.effort}`;
  return `${executor.model}${effort}@${executor.client}/${executor.profile}`;
}

export interface StateRowsOptions {
  readonly width: number;
  readonly spinner: string;
  readonly say: Say;
}

const NAME_CELLS = 28;
const WHAT_CELLS = 16;

/** The two lines of an Actor: the state, and the Executor under it. */
export function actorRowLines(row: ActorRow, options: StateRowsOptions): Line[] {
  const { width, say } = options;
  const symbol = stateSymbol(row.state, options.spinner);
  const what = say(`variants.state.${row.state}`);
  const head: Seg[] = [
    seg('  '),
    seg(symbol, TONES[row.state]),
    seg(' '),
    seg(fit(row.name, NAME_CELLS - 4)),
    seg(fit(what, WHAT_CELLS), row.state === 'waiting' ? 'warn' : undefined),
  ];
  const first = spread(head, [seg(formatElapsed(row.elapsedMs), undefined, { dim: true })], width);
  const second: Line = [seg(`     ${row.executor}`, undefined, { dim: true })];
  return [first, second];
}

/** The header of the group: `▾ Atores do turno` and, at the right, how many there are. */
export function stateHeaderLine(
  count: number,
  folded: boolean,
  options: Pick<StateRowsOptions, 'width' | 'say'>,
): Line {
  const { say } = options;
  return spread(
    [
      seg(folded ? '▸ ' : '▾ ', 'info'),
      seg(say('variants.state.title'), undefined, { bold: true }),
    ],
    [seg(say('variants.state.count', { count }), undefined, { dim: true })],
    options.width,
  );
}

/** The whole group: the header and, when it is not folded, two lines per Actor. */
export function stateRowsLines(
  rows: readonly ActorRow[],
  folded: boolean,
  options: StateRowsOptions,
): Line[] {
  const lines: Line[] = [stateHeaderLine(rows.length, folded, options)];
  if (folded) return lines;
  for (const row of rows) lines.push(...actorRowLines(row, options));
  return lines;
}

/** What `activity.actors` says about one Actor, as the rows need it. */
export interface ActorSource {
  readonly key: string;
  readonly playId: string | undefined;
  readonly demandId: string | undefined;
  readonly executor: ExecutorPayload;
  readonly startedAt: number;
  readonly paused: 'actor' | 'play' | undefined;
}

export interface ActorRowsContext {
  readonly now: number;
  /** The name of the demand (`D3 Middleware`); `undefined` when the store has no such demand. */
  readonly nameOf: (actor: ActorSource) => string | undefined;
  /** The keys (`ActorSource.key`) of the Actors that wait for the person. */
  readonly waiting: ReadonlySet<string>;
  readonly say: Say;
}

/** The rows of the Actors in the store: the Orchestrator (no demand) first, then the demands by name. */
export function actorRowsFrom(
  actors: readonly ActorSource[],
  context: ActorRowsContext,
): ActorRow[] {
  const rows = actors.map((actor) => {
    const state: ActorState = context.waiting.has(actor.key)
      ? 'waiting'
      : actor.paused !== undefined
        ? 'paused'
        : actor.demandId === undefined
          ? 'thinking'
          : 'working';
    const name =
      actor.demandId === undefined
        ? context.say('variants.state.director')
        : (context.nameOf(actor) ?? actor.demandId);
    return {
      director: actor.demandId === undefined,
      row: {
        state,
        name,
        executor: executorLabel(actor.executor),
        elapsedMs: Math.max(0, context.now - actor.startedAt),
      } satisfies ActorRow,
    };
  });
  rows.sort(
    (a, b) => Number(b.director) - Number(a.director) || a.row.name.localeCompare(b.row.name),
  );
  return rows.map((entry) => entry.row);
}

/** The width the rows need at least to read (the name, the state and the time). */
export const STATE_ROWS_MIN_WIDTH = NAME_CELLS + WHAT_CELLS + cellWidth('0m 00s') + 2;
