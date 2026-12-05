// SPDX-License-Identifier: MPL-2.0
import type { BrowserControlHolder, BROWSER_CONTROL_REASONS } from '@otheater/protocol';

/** Why the control changed hands (`browser.control.changed`). */
export type BrowserControlReason = (typeof BROWSER_CONTROL_REASONS)[number];

/** A change of who holds the page of a scenario. */
export interface BrowserControlChange {
  readonly scenarioId: string;
  readonly holder: BrowserControlHolder;
  readonly previous: BrowserControlHolder;
  readonly reason: BrowserControlReason;
}

interface Entry {
  holder: BrowserControlHolder;
  /** When the Producer last sent an input (or took the control). */
  lastInput: number;
  /** How many writes of the agent are running or queued on the page. */
  agentBusy: number;
  waiters: Set<() => void>;
}

/**
 * Who holds the mouse and the keyboard of the page of each scenario (plan of Phase 12, P16).
 * [proposta] The agent holds it until the Producer takes it; the agent's writes are then held
 * back by the browser tools (`browser.control.agent_while_producer`) and the Producer's input is
 * applied. It is in memory only: after a restart the agent holds every page again, which is also
 * true of the pages themselves (a restart closes the browser).
 */
export class BrowserControl {
  readonly #clock: { now(): number };
  readonly #entries = new Map<string, Entry>();
  readonly #onChange = new Set<(change: BrowserControlChange) => void>();
  readonly #onEnded = new Set<(scenarioId: string) => void>();

  constructor(clock: { now(): number }) {
    this.#clock = clock;
  }

  holder(scenarioId: string): BrowserControlHolder {
    return this.#entries.get(scenarioId)?.holder ?? 'agent';
  }

  /**
   * The Producer takes the page. `agent_busy` when a write of the agent is running: taking it
   * under the agent's hands would cut a step in two, so the Producer asks again a moment later.
   */
  take(scenarioId: string): 'taken' | 'already' | 'agent_busy' {
    const entry = this.#entry(scenarioId);
    if (entry.holder === 'producer') {
      entry.lastInput = this.#clock.now();
      return 'already';
    }
    if (entry.agentBusy > 0) return 'agent_busy';
    entry.holder = 'producer';
    entry.lastInput = this.#clock.now();
    this.#changed({ scenarioId, holder: 'producer', previous: 'agent', reason: 'taken' });
    return 'taken';
  }

  /** Gives the page back to the agent. `false` when the agent already held it. */
  release(scenarioId: string, reason: BrowserControlReason = 'released'): boolean {
    const entry = this.#entries.get(scenarioId);
    if (entry === undefined || entry.holder === 'agent') return false;
    entry.holder = 'agent';
    for (const wake of [...entry.waiters]) wake();
    this.#changed({ scenarioId, holder: 'agent', previous: 'producer', reason });
    return true;
  }

  /** The Producer did something: the idle clock starts again. */
  touch(scenarioId: string): void {
    const entry = this.#entries.get(scenarioId);
    if (entry?.holder === 'producer') entry.lastInput = this.#clock.now();
  }

  /** Gives back every page the Producer has not touched for `idleMs`; `0` never. Returns the scenarios. */
  sweepIdle(idleMs: number): string[] {
    if (idleMs <= 0) return [];
    const now = this.#clock.now();
    const released: string[] = [];
    for (const [scenarioId, entry] of [...this.#entries]) {
      if (entry.holder === 'producer' && now - entry.lastInput >= idleMs) {
        this.release(scenarioId, 'idle');
        released.push(scenarioId);
      }
    }
    return released;
  }

  /** A write of the agent starts (it is let in) and ends. */
  beginAgent(scenarioId: string): void {
    this.#entry(scenarioId).agentBusy += 1;
  }

  endAgent(scenarioId: string): void {
    const entry = this.#entries.get(scenarioId);
    if (entry !== undefined && entry.agentBusy > 0) entry.agentBusy -= 1;
  }

  /**
   * Waits for the Producer to give the page back, up to `ms`. Resolves `true` when the agent holds
   * it again (at once if it already did), `false` when the time ran out.
   */
  waitReleased(scenarioId: string, ms: number): Promise<boolean> {
    const entry = this.#entries.get(scenarioId);
    if (entry === undefined || entry.holder === 'agent') return Promise.resolve(true);
    if (ms <= 0) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const done = (value: boolean): void => {
        clearTimeout(timer);
        entry.waiters.delete(wake);
        resolve(value);
      };
      const wake = (): void => {
        done(true);
      };
      const timer = setTimeout(() => {
        done(false);
      }, ms);
      timer.unref();
      entry.waiters.add(wake);
    });
  }

  /**
   * The page of the scenario is gone (its end, or the daemon's): a Producer who held it gives it
   * back, and who listens for ends is told.
   */
  forget(scenarioId: string, reason: 'scenario_ended' | 'daemon_stop' = 'scenario_ended'): void {
    this.release(scenarioId, reason);
    this.#entries.delete(scenarioId);
    for (const listener of [...this.#onEnded]) {
      try {
        listener(scenarioId);
      } catch {
        // A broken listener does not hold back the end of a scenario.
      }
    }
  }

  /** Hears every change of hands. Returns the function that stops hearing. */
  onChange(listener: (change: BrowserControlChange) => void): () => void {
    this.#onChange.add(listener);
    return () => {
      this.#onChange.delete(listener);
    };
  }

  /** Hears the end of a scenario's page. Returns the function that stops hearing. */
  onEnded(listener: (scenarioId: string) => void): () => void {
    this.#onEnded.add(listener);
    return () => {
      this.#onEnded.delete(listener);
    };
  }

  #entry(scenarioId: string): Entry {
    let entry = this.#entries.get(scenarioId);
    if (entry === undefined) {
      entry = { holder: 'agent', lastInput: this.#clock.now(), agentBusy: 0, waiters: new Set() };
      this.#entries.set(scenarioId, entry);
    }
    return entry;
  }

  #changed(change: BrowserControlChange): void {
    for (const listener of [...this.#onChange]) {
      try {
        listener(change);
      } catch {
        // A broken listener does not undo the change.
      }
    }
  }
}
