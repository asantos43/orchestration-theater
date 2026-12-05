// SPDX-License-Identifier: MPL-2.0
import type { Clock } from './ports/clock.js';
import {
  PermissionNotPending,
  type AsyncPermission,
  type PendingPermission,
  type PermissionAsk,
  type PermissionProducerAnswer,
  type PermissionSettledBy,
  type PermissionVerdict,
  type SettledPermission,
} from './ports/async-permission.js';

/** What the broker needs; the daemon gives the events and the live configuration. */
export interface AsyncPermissionBrokerOptions {
  readonly clock: Clock;
  /** The deadline in ms read at each question, or `null` for none (key `permissions.deadline`). */
  readonly deadlineMs: () => number | null;
  /** Ids of the questions; default `crypto.randomUUID`. */
  readonly newId?: () => string;
  /** Called when a question starts waiting (`permission.requested`). A failure of it is ignored. */
  readonly onRequested?: (pending: PendingPermission) => void;
  /** Called when a question ends, whatever the way. A failure of it is ignored. */
  readonly onSettled?: (settled: SettledPermission) => void;
}

interface Entry {
  readonly pending: PendingPermission;
  readonly close: (verdict: PermissionVerdict, by: PermissionSettledBy) => SettledPermission;
}

/**
 * In-memory implementation of the {@link AsyncPermission} port. The deadline is a `clock.sleep`
 * that the answer, or the end of the session, cancels; there is no timer of its own, so the tests
 * drive it with a `FakeClock`.
 */
export class AsyncPermissionBroker implements AsyncPermission {
  readonly #options: AsyncPermissionBrokerOptions;
  readonly #entries = new Map<string, Entry>();

  constructor(options: AsyncPermissionBrokerOptions) {
    this.#options = options;
  }

  ask(ask: PermissionAsk): Promise<PermissionVerdict> {
    if (ask.signal?.aborted === true) return Promise.resolve('cancelled');
    const { clock } = this.#options;
    const id = (this.#options.newId ?? ((): string => globalThis.crypto.randomUUID()))();
    const startedAt = clock.now();
    const deadline = this.#options.deadlineMs();
    const { signal, ...rest } = ask;
    const pending: PendingPermission = {
      ...rest,
      id,
      requestedAt: new Date(startedAt).toISOString(),
      deadlineAt: deadline === null ? null : new Date(startedAt + deadline).toISOString(),
    };
    return new Promise<PermissionVerdict>((resolve) => {
      const stop = new AbortController();
      const onAbort = (): void => {
        close('cancelled', 'session_ended');
      };
      const close = (verdict: PermissionVerdict, by: PermissionSettledBy): SettledPermission => {
        this.#entries.delete(id);
        stop.abort();
        signal?.removeEventListener('abort', onAbort);
        const settled: SettledPermission = {
          pending,
          verdict,
          by,
          waitedMs: Math.max(0, clock.now() - startedAt),
        };
        try {
          this.#options.onSettled?.(settled);
        } catch {
          // The observer reports; it does not decide.
        }
        resolve(verdict);
        return settled;
      };
      this.#entries.set(id, { pending, close });
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        this.#options.onRequested?.(pending);
      } catch {
        // Same as above.
      }
      if (deadline !== null) {
        void clock.sleep(deadline, stop.signal).then(
          () => {
            if (this.#entries.has(id)) close('expired', 'deadline');
          },
          () => {
            // Cancelled by an answer or by the end of the session: nothing left to do.
          },
        );
      }
    });
  }

  pending(scenarioId?: string): readonly PendingPermission[] {
    const all = [...this.#entries.values()].map((entry) => entry.pending);
    return scenarioId === undefined ? all : all.filter((item) => item.scenarioId === scenarioId);
  }

  answer(requestId: string, answer: PermissionProducerAnswer): SettledPermission {
    const entry = this.#entries.get(requestId);
    if (entry === undefined) throw new PermissionNotPending(requestId);
    return entry.close(answer === 'allow' ? 'granted' : 'denied', 'producer');
  }
}
