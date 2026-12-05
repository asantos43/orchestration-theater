// SPDX-License-Identifier: MPL-2.0
import { createHmac } from 'node:crypto';
import { EXTENSION_TICKET_TTL_MS } from '@otheater/protocol';

/**
 * The challenge that proves the daemon to the extension (Phase 12, P21b; N396, N439). [proposta]
 * Before the extension sends its token to whatever listens on the port it remembers, it sends a
 * nonce; the daemon answers its id and `HMAC-SHA256(key, nonce || daemonId)`, where the key is the
 * 32 random bytes the daemon made at the pairing and kept for that extension's device only. A
 * process that took the port after the daemon stopped does not know the key, so the extension sees a
 * wrong proof and never sends the token. The nonce has a fixed size (43 characters), so the join of
 * the nonce and the id is not ambiguous.
 */

/** `HMAC-SHA256(key, nonce || daemonId)` in hex. `keyHex` is the 64 hex characters of the key. */
export function challengeProof(keyHex: string, nonce: string, daemonId: string): string {
  return createHmac('sha256', Buffer.from(keyHex, 'hex'))
    .update(nonce)
    .update(daemonId)
    .digest('hex');
}

/**
 * The devices that answered a challenge a moment ago (`browser.extension.verify_daemon: challenge`):
 * the ticket route lets a device through only once per proof, within the life of a ticket. In memory:
 * a daemon that restarts makes the extension do the challenge again, which it does at every
 * connection.
 */
export class ChallengePasses {
  readonly #until = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number) {
    this.#now = now;
  }

  get size(): number {
    return this.#until.size;
  }

  /** The device answered a challenge now. */
  mark(deviceId: string): void {
    const now = this.#now();
    for (const [id, until] of this.#until) {
      if (until <= now) this.#until.delete(id);
    }
    this.#until.set(deviceId, now + EXTENSION_TICKET_TTL_MS);
  }

  /** Whether the device has a proof that is still good; it is used up either way. */
  take(deviceId: string): boolean {
    const until = this.#until.get(deviceId);
    this.#until.delete(deviceId);
    return until !== undefined && this.#now() < until;
  }

  clear(): void {
    this.#until.clear();
  }
}
