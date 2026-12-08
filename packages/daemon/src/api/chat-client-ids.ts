// SPDX-License-Identifier: MPL-2.0

/**
 * The memory of the `clientId`s of the chat (N461, item 2, [proposta]). The quick chat opens a new
 * socket for each try and repeats the same `clientId` after a timeout, so the same message may reach
 * the daemon twice, on two sockets. The first one goes in; a repeat is not queued a second time, it
 * only gets `message_accepted` again. The memory is by scenario and `clientId`, one per daemon (never
 * per socket), and it is the daemon's own: a restart forgets it.
 *
 * What a repeat does depends on where the first one is:
 * - the first is still being taken: the repeat waits for it. If it was accepted, the repeat is
 *   dropped; if it failed, nothing went in the queue, so the repeat is a new try (it becomes the
 *   first, or waits for another try that already is);
 * - the first was accepted, inside the window: the repeat is dropped;
 * - the first failed: it is not remembered, so a repeat tries for real.
 *
 * A bounded memory: an id is forgotten after `windowMs` (counted from its acceptance) and the oldest
 * go first when there are more than `max`.
 */

export interface ChatClientIdsOptions {
  /** `api.chat.client_id_dedupe`: `off` takes every message, and nothing is remembered. */
  readonly mode: 'on' | 'off';
  /** `api.chat.client_id_window`, in milliseconds. */
  readonly windowMs: number;
  /** `api.chat.client_id_max`: the ids remembered at once, over all the scenarios. */
  readonly max: number;
  readonly now: () => number;
}

/** The message is new: the caller handles it and then says how it ended with {@link FirstClaim.settle}. */
export interface FirstClaim {
  readonly kind: 'first';
  /** `true` if the daemon took the message, `false` if it failed (then it is not remembered). Only the first call counts. */
  settle(accepted: boolean): void;
}

/** The message was taken before (or is being taken): the caller must not take it again. */
export interface RepeatClaim {
  readonly kind: 'repeat';
  /** `true` for the first repeat of the id only: the caller writes `chat.message_deduplicated` once per id. */
  readonly report: boolean;
}

export type ChatClientClaim = FirstClaim | RepeatClaim;

interface Entry {
  state: 'pending' | 'accepted';
  /** The time of the acceptance (of the claim, while pending). */
  at: number;
  reported: boolean;
  /** Settles to whether the first try was accepted; the repeats that came while it ran wait on it. */
  readonly outcome: Promise<boolean>;
  readonly resolve: (accepted: boolean) => void;
}

export class ChatClientIds {
  readonly #options: ChatClientIdsOptions;
  /** In the order of the claim (a pending id) or of the acceptance (an accepted one): the oldest first. */
  readonly #entries = new Map<string, Entry>();

  constructor(options: ChatClientIdsOptions) {
    this.#options = options;
  }

  /** How many ids are remembered now (the tests look at it). */
  get size(): number {
    return this.#entries.size;
  }

  async claim(scenarioId: string, clientId: string): Promise<ChatClientClaim> {
    const { mode } = this.#options;
    if (mode === 'off') return { kind: 'first', settle: () => undefined };
    const key = JSON.stringify([scenarioId, clientId]);
    for (;;) {
      this.#forget();
      const known = this.#entries.get(key);
      if (known === undefined) return this.#first(key);
      if (known.state === 'accepted' || (await known.outcome)) {
        const report = !known.reported;
        known.reported = true;
        return { kind: 'repeat', report };
      }
      // The first try failed and left no trace: this one tries for real (or waits for the next one).
    }
  }

  #first(key: string): FirstClaim {
    let resolve: (accepted: boolean) => void = () => undefined;
    const outcome = new Promise<boolean>((done) => {
      resolve = done;
    });
    const entry: Entry = {
      state: 'pending',
      at: this.#options.now(),
      reported: false,
      outcome,
      resolve,
    };
    // Room for the new one: the oldest go.
    while (this.#entries.size >= this.#options.max) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      this.#entries.delete(oldest.value);
    }
    this.#entries.set(key, entry);
    let settled = false;
    return {
      kind: 'first',
      settle: (accepted) => {
        if (settled) return;
        settled = true;
        const mine = this.#entries.get(key) === entry;
        if (!accepted) {
          if (mine) this.#entries.delete(key);
          entry.resolve(false);
          return;
        }
        entry.state = 'accepted';
        entry.at = this.#options.now();
        if (mine) {
          // The order is the order of the acceptance, so the oldest acceptance is forgotten first.
          this.#entries.delete(key);
          this.#entries.set(key, entry);
        }
        entry.resolve(true);
      },
    };
  }

  /** Drops the accepted ids older than the window. A pending id is never dropped by the window. */
  #forget(): void {
    const limit = this.#options.now() - this.#options.windowMs;
    for (const [key, entry] of this.#entries) {
      if (entry.state === 'pending') continue;
      if (entry.at > limit) break;
      this.#entries.delete(key);
    }
  }
}
