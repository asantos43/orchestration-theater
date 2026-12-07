// SPDX-License-Identifier: MPL-2.0
import type { ClientEvent } from '@otheater/protocol';
import type { DaemonApi } from './daemon-api.js';

/**
 * The events of the app (Phase 13, P5): `desktop.*` of `@otheater/protocol`, written by
 * `POST /v1/client-events`. An event the app has before it has a session (the app starts, there is
 * no daemon yet) waits in a short queue and goes when the session exists. An event that cannot be
 * sent is logged and dropped: the events tell the hooks and the plugins what happened, and the app
 * works without them. [proposta] The queue holds 50 events; the oldest goes first when it is full.
 */

export const EVENT_QUEUE_LIMIT = 50;

export type LogFn = (level: 'info' | 'warn' | 'error', message: string) => void;

/** The text of an event for the log: the name and the keys of its data, never the values. */
function describe(event: ClientEvent): string {
  return event.type;
}

export class DesktopEvents {
  readonly #log: LogFn;
  readonly #queue: ClientEvent[] = [];
  #api: DaemonApi | undefined;
  #flushing: Promise<void> | undefined;
  #draining = false;

  constructor(log: LogFn) {
    this.#log = log;
  }

  /** From now on the events go to `api`; what waited is sent at the next {@link flush}. */
  attach(api: DaemonApi | undefined): void {
    this.#api = api;
  }

  /** How many events wait. */
  get pending(): number {
    return this.#queue.length;
  }

  /** Writes `event`: now when there is a session, at the next flush otherwise. Never throws. */
  emit(event: ClientEvent): void {
    this.#queue.push(event);
    if (this.#queue.length > EVENT_QUEUE_LIMIT) {
      const dropped = this.#queue.shift();
      if (dropped !== undefined)
        this.#log('warn', `event queue full, dropped ${describe(dropped)}`);
    }
    if (this.#api !== undefined) void this.flush();
  }

  /** Sends what waits, in order, and resolves when the queue is empty or the daemon did not answer. */
  flush(): Promise<void> {
    if (this.#flushing !== undefined) return this.#flushing;
    const run = this.#drain();
    // A drain with nothing to wait for is over before it returns: there is nothing to share.
    if (!this.#draining) return run;
    this.#flushing = run;
    return run;
  }

  async #drain(): Promise<void> {
    const api = this.#api;
    if (api === undefined) return;
    this.#draining = true;
    try {
      while (this.#queue.length > 0) {
        const event = this.#queue[0];
        if (event === undefined) break;
        try {
          await api.sendEvent(event);
        } catch (error) {
          // The daemon is gone or refused: keep the event for the next flush, but only the first
          // failure is told, so a daemon that is down does not fill the log.
          this.#log('warn', `cannot send ${describe(event)}: ${(error as Error).message}`);
          return;
        }
        this.#queue.shift();
      }
    } finally {
      // Leaving the loop and being free to start another happen in the same step: an event
      // emitted right after the last one went would otherwise wait for a flush that never comes.
      this.#draining = false;
      this.#flushing = undefined;
    }
  }
}

// ---- Fields of the payloads ---------------------------------------------------------------------

/**
 * The slug the protocol asks for an action (`^[a-z][a-z0-9_.-]*$`, at most 48): the ids of the
 * registry are camel case (`layout.toggleSidebar`), so the capitals become `_` and a lower case
 * letter. [proposta] Until the protocol takes the ids as they are.
 */
export function actionSlug(id: string): string {
  const snake = id
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '_');
  const start = /^[a-z]/.test(snake) ? snake : `a${snake}`;
  return start.slice(0, 48);
}

/** The combination as the protocol takes it (`^[0-9A-Za-z+\-_,.`/;'[\]\\=]+$`, at most 32). */
export function comboField(combo: string): string {
  const cleaned = combo.replace(/[^0-9A-Za-z+\-_,.`/;'[\]\\=]/g, '').slice(0, 32);
  return cleaned === '' ? 'unknown' : cleaned;
}
