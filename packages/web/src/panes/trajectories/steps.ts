// SPDX-License-Identifier: MPL-2.0
import type { TrajectoryEntry } from '@otheater/protocol';

/*
 * One entry of a trajectory as a step of the mockup (`details.step`): the badge (`span.k`), the
 * title line and the text that opens under it. Pure: the words that depend on the language come in
 * through `say`, the numbers and the text of the entry are the entry's own.
 */

/** The badge classes of the mockup (`.k.msg`, `.k.tool`, `.k.edit`, `.k.fw`, `.k.fail`). */
export type StepKind = 'msg' | 'tool' | 'edit' | 'fw' | 'fail';

export interface Step {
  readonly kind: StepKind;
  /** The key of `trajectories.kinds.*` the badge says. */
  readonly label: string;
  readonly title: string;
  /** The title is a path or a command: drawn in the mono font. */
  readonly mono: boolean;
  /** What opens under the title; `undefined` when the title says it all. */
  readonly body: string | undefined;
  readonly at: number;
}

/** The words an entry needs that are not its own text (`trajectories.entry.*` of the catalog). */
export type StepSay = (key: 'running' | 'waiting' | 'cut' | 'cutKnown', bytes?: number) => string;

/** The longest title a step shows before the text opens (characters). */
export const STEP_TITLE_MAX = 90;

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > STEP_TITLE_MAX ? `${line.slice(0, STEP_TITLE_MAX - 1)}…` : line;
}

/** A text step: the first line is the title and the whole text opens, when there is more than the title. */
function textStep(kind: StepKind, label: string, text: string, at: number): Step {
  const title = firstLine(text);
  const whole = text.trim();
  return { kind, label, title, mono: false, body: whole === title ? undefined : whole, at };
}

export function stepOf(entry: TrajectoryEntry, say: StepSay): Step {
  switch (entry.kind) {
    case 'message':
      return textStep('msg', 'message', entry.text, entry.at);
    case 'prompt':
      return textStep('msg', entry.command ? 'command' : 'prompt', entry.text, entry.at);
    case 'thought':
      return textStep('msg', 'thought', entry.text, entry.at);
    case 'plan':
      return {
        kind: 'msg',
        label: 'plan',
        title: firstLine(entry.entries.map((item) => item.content).join(' | ')),
        mono: false,
        body: entry.entries.map((item) => `[${item.status}] ${item.content}`).join('\n'),
        at: entry.at,
      };
    case 'tool_call': {
      const kind: StepKind =
        entry.status === 'failed' ? 'fail' : entry.toolKind === 'edit' ? 'edit' : 'tool';
      const body = [`${entry.toolKind} · ${entry.status}`, ...entry.paths].join('\n');
      return { kind, label: 'toolCall', title: entry.title, mono: true, body, at: entry.at };
    }
    case 'tool': {
      const result =
        entry.outcome === undefined
          ? say('running')
          : [
              entry.outcome,
              entry.exitCode === undefined || entry.exitCode === null
                ? undefined
                : `exit ${String(entry.exitCode)}`,
              entry.durationMs === undefined ? undefined : `${String(entry.durationMs)} ms`,
            ]
              .filter((part) => part !== undefined)
              .join(', ');
      const failed = entry.outcome !== undefined && entry.outcome !== 'ok';
      return {
        kind: failed ? 'fail' : 'tool',
        label: 'tool',
        title: `${entry.tool} ${entry.summary}`.trim(),
        mono: true,
        body: result,
        at: entry.at,
      };
    }
    case 'permission': {
      const answer = entry.answer ?? say('waiting');
      const detail = [entry.rule, entry.reason].filter((part) => part !== undefined).join(', ');
      return {
        kind: 'fw',
        label: 'permission',
        title: [entry.tool, ...entry.paths].join(' '),
        mono: true,
        body: `${answer}${detail === '' ? '' : ` (${detail})`}`,
        at: entry.at,
      };
    }
    case 'terminal': {
      const cut =
        entry.truncated !== true
          ? undefined
          : entry.omittedBytes === undefined
            ? say('cut')
            : say('cutKnown', entry.omittedBytes);
      const text = entry.text.trim();
      return {
        kind: 'tool',
        label: 'terminal',
        title: firstLine(text),
        mono: true,
        body: [text === '' ? undefined : text, cut].filter((part) => part !== undefined).join('\n'),
        at: entry.at,
      };
    }
  }
}

/** The counts the summary card of an attempt shows. */
export function attemptFigures(attempt: {
  readonly turns: readonly { readonly entries: readonly unknown[] }[];
}): { readonly turns: number; readonly entries: number } {
  return {
    turns: attempt.turns.length,
    entries: attempt.turns.reduce((sum, turn) => sum + turn.entries.length, 0),
  };
}
