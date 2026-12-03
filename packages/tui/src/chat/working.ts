// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from 'react';
import type { ChatWorkingMode } from '@otheater/client';
import type { Translate } from './lines.js';

/**
 * The line of the chat while the Director works (issue #564): a frame that turns, what the
 * Director is doing and the seconds since it began, above the text box. `ui.chat.working` picks
 * `spinner`, `text` or `off`.
 */
export const WORKING_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;

/** [proposta] How often the frame turns in `spinner` (ms); `text` only counts the seconds. */
export const WORKING_SPIN_MS = 500;
const WORKING_TEXT_MS = 1000;

/** What the Director is doing: in a turn, or waiting to open (the session pool, an Executor). */
export type WorkingPhase = 'turn' | 'waiting';

export interface WorkingTextOptions {
  readonly mode: ChatWorkingMode;
  readonly phase: WorkingPhase;
  readonly elapsedMs: number;
  /** The key that stops the turn, when `ui.chat.esc` is `stop`; empty or absent says nothing. */
  readonly stopKey?: string | undefined;
}

/** The text of the line, or `undefined` in `off`. */
export function workingText(t: Translate, options: WorkingTextOptions): string | undefined {
  if (options.mode === 'off') return undefined;
  const seconds = Math.floor(Math.max(0, options.elapsedMs) / 1000);
  const stop = options.phase === 'turn' && options.stopKey !== undefined && options.stopKey !== '';
  const key =
    options.phase === 'waiting'
      ? 'layout.chat.working.waiting'
      : stop
        ? 'layout.chat.working.turnStop'
        : 'layout.chat.working.turn';
  const text = t(key, { seconds, key: options.stopKey ?? '' });
  if (options.mode === 'text') return text;
  const frame =
    WORKING_FRAMES[Math.floor(options.elapsedMs / WORKING_SPIN_MS) % WORKING_FRAMES.length] ??
    WORKING_FRAMES[0];
  return `${frame} ${text}`;
}

/** Milliseconds since `active` became true; 0 while it is false. Ticks only while active. */
export function useWorkingClock(active: boolean, mode: ChatWorkingMode): number {
  const [since, setSince] = useState<number | undefined>(undefined);
  const [now, setNow] = useState(0);
  const tick = mode === 'spinner' ? WORKING_SPIN_MS : WORKING_TEXT_MS;
  useEffect(() => {
    if (!active) {
      setSince(undefined);
      return undefined;
    }
    const start = Date.now();
    setSince(start);
    setNow(start);
    const timer = setInterval(() => {
      setNow(Date.now());
    }, tick);
    return () => {
      clearInterval(timer);
    };
  }, [active, tick]);
  return since === undefined ? 0 : Math.max(0, now - since);
}
