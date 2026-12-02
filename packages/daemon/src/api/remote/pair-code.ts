// SPDX-License-Identifier: MPL-2.0
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { ApiPairRejectReason } from '@otheater/protocol';

/**
 * The code of the pairing (Phase 12, P18a, N398): six digits, one open at a time, single use, a short
 * life and a limit of wrong tries. [proposta] The lengths (`api.pair.ttl`, `api.pair.max_attempts`
 * are keys). It lives in memory only, as the SHA-256 of the digits: the code never reaches a file, a log
 * line or an event. The comparison hashes what came in and compares the two digests with
 * `timingSafeEqual`, so the time it takes tells nothing about how many digits were right.
 *
 * The state of the last code is kept after it is over (`used`, `expired`, `burned`) only to say why
 * a try failed; a try with other digits than that code's gets the plain `wrong_code`.
 */

export interface PairCodeOptions {
  readonly ttlMs: number;
  readonly maxAttempts: number;
  readonly now: () => number;
  /** A number from 0 to 999999. A test passes a fixed one. */
  readonly random?: () => number;
}

type Phase = 'open' | 'used' | 'burned';

interface Current {
  readonly hash: Buffer;
  readonly expiresAt: number;
  attempts: number;
  phase: Phase;
}

export type RedeemOutcome =
  { readonly ok: true } | { readonly ok: false; readonly reason: ApiPairRejectReason };

function digest(code: string): Buffer {
  return createHash('sha256').update(code).digest();
}

/** What a try is compared with when no code was ever issued, so that case takes the same time. */
const NO_CODE = digest('no code was issued');

export class PairCodes {
  readonly #options: PairCodeOptions;
  #current: Current | undefined;

  constructor(options: PairCodeOptions) {
    this.#options = options;
  }

  get ttlMs(): number {
    return this.#options.ttlMs;
  }

  /** A new code; the one open before it is gone. */
  issue(): string {
    const code = String((this.#options.random ?? (() => randomInt(0, 1_000_000)))()).padStart(
      6,
      '0',
    );
    this.#current = {
      hash: digest(code),
      expiresAt: this.#options.now() + this.#options.ttlMs,
      attempts: 0,
      phase: 'open',
    };
    return code;
  }

  /**
   * Tries `given` against the code. `canComplete` runs once the digits are right and the code is open,
   * before it is spent: a reason it returns (the list of devices is full) refuses the pairing and
   * leaves the code open.
   */
  redeem(given: string, canComplete?: () => ApiPairRejectReason | undefined): RedeemOutcome {
    const current = this.#current;
    const matches =
      timingSafeEqual(digest(given), current?.hash ?? NO_CODE) && current !== undefined;
    if (current === undefined) return { ok: false, reason: 'wrong_code' };
    if (current.phase === 'used') {
      return { ok: false, reason: matches ? 'used' : 'wrong_code' };
    }
    if (current.phase === 'burned') return { ok: false, reason: 'wrong_code' };
    if (this.#options.now() >= current.expiresAt) {
      return { ok: false, reason: matches ? 'expired' : 'wrong_code' };
    }
    if (!matches) {
      current.attempts += 1;
      if (current.attempts >= this.#options.maxAttempts) {
        current.phase = 'burned';
        return { ok: false, reason: 'too_many_attempts' };
      }
      return { ok: false, reason: 'wrong_code' };
    }
    const refusal = canComplete?.();
    if (refusal !== undefined) return { ok: false, reason: refusal };
    current.phase = 'used';
    return { ok: true };
  }
}
