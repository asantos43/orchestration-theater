// SPDX-License-Identifier: MPL-2.0
import type { ApiPairThrottleSurface } from '@otheater/protocol';
import type { ApiPairThrottleMode, DaemonConfig } from '../config.js';
import type { Logger } from '../logger.js';
import type { SituationSink } from '../situations.js';
import { ApiFailure } from './handlers.js';

/**
 * The limit by window of the redeem of a pairing code (Phase 12, P21c, A5; N439) [proposta]. A code
 * already takes `api.pair.max_attempts` wrong tries before it burns, but nothing capped how many
 * codes' worth of tries one party could spend in a minute, nor let another party burn the tries of
 * the owner's code. This is one count for the three pairings (the device's `POST /v1/pair/redeem`, the
 * web's `POST /v1/web/session` and the extension's `POST /v1/extension/pair`): `api.pair.throttle_max`
 * failed redeems in the last `api.pair.throttle_window` and the next redeem is refused with 429
 * `rate_limited` and a `Retry-After`, before the code is looked at, so a refusal spends no try of the
 * code. A refused redeem is not a failure and is not counted, so the block ends one window after the
 * last real failure and cannot be kept up by knocking. A full list of devices is not a failure (the
 * code was right).
 *
 * The price is that someone who can reach the address can hold pairing off by failing on purpose;
 * pairing is rare and started by the owner, so the owner waits a window or turns the key to `off`.
 * [proposta] The refusal is told as `api.pair.throttled`, at most once per `api.rejection_events.every`.
 */

export interface PairThrottleOptions {
  /** `api.pair.throttle`: `window`, or `off` (nothing is counted or refused). */
  readonly mode: ApiPairThrottleMode;
  /** `api.pair.throttle_max`. */
  readonly max: number;
  /** `api.pair.throttle_window`, in ms. */
  readonly windowMs: number;
  /** `api.rejection_events.every`: the window of the rate limit of the event, in ms. */
  readonly eventWindowMs: number;
  readonly now: () => number;
  readonly logger: Logger;
  readonly situations?: SituationSink | undefined;
}

export class PairThrottle {
  readonly #options: PairThrottleOptions;
  /** The times of the last `max` failures, oldest first: only they decide the wait. */
  readonly #failures: number[] = [];
  #lastEventAt: number | undefined;
  #suppressed = 0;

  constructor(options: PairThrottleOptions) {
    this.#options = options;
  }

  /** How long, in ms, a redeem must wait, or `undefined` when it may go on. */
  waitMs(): number | undefined {
    const { mode, max, windowMs, now } = this.#options;
    if (mode === 'off') return undefined;
    const at = now();
    let oldest = this.#failures[0];
    while (oldest !== undefined && at - oldest >= windowMs) {
      this.#failures.shift();
      oldest = this.#failures[0];
    }
    if (oldest === undefined || this.#failures.length < max) return undefined;
    // The oldest of the `max` failures leaves the window first, and the count drops below `max`.
    return Math.max(1, oldest + windowMs - at);
  }

  /**
   * Called before a redeem looks at the code: throws 429 `rate_limited` (with `Retry-After`, and the
   * event) when the window is full. A redeem that goes on must call {@link failed} if it fails.
   */
  guard(surface: ApiPairThrottleSurface): void {
    const wait = this.waitMs();
    if (wait === undefined) return;
    this.#record(surface, wait);
    throw new ApiFailure('rate_limited', 'Too many failed pairings; try again later', {
      details: { reason: 'throttled', retryAfterMs: wait },
      headers: { 'retry-after': String(Math.max(1, Math.ceil(wait / 1000))) },
    });
  }

  /** A redeem failed (a wrong, expired, used or burned code, or none open). */
  failed(): void {
    const { mode, max, now } = this.#options;
    if (mode === 'off') return;
    this.#failures.push(now());
    if (this.#failures.length > max) this.#failures.splice(0, this.#failures.length - max);
  }

  /** `api.pair.throttled`, at most once per window of the events, with the count of the ones held back. */
  #record(surface: ApiPairThrottleSurface, retryAfterMs: number): void {
    const { eventWindowMs, now, logger, situations } = this.#options;
    const at = now();
    if (this.#lastEventAt === undefined || at - this.#lastEventAt >= eventWindowMs) {
      const suppressed = this.#suppressed;
      this.#lastEventAt = at;
      this.#suppressed = 0;
      logger.warn({ surface, retryAfterMs }, 'a pairing was refused: too many failed tries');
      situations?.record('api.pair.throttled', { surface, retryAfterMs, suppressed });
    } else {
      this.#suppressed += 1;
      logger.debug({ surface, retryAfterMs }, 'a pairing was refused: too many failed tries');
    }
  }
}

/** The throttle of the configuration (`api.pair.throttle*`); the three gateways share one. */
export function makePairThrottle(
  config: Pick<DaemonConfig, 'api'>,
  context: {
    readonly now: () => number;
    readonly logger: Logger;
    readonly situations?: SituationSink | undefined;
  },
): PairThrottle {
  const { pair, rejection_events } = config.api;
  return new PairThrottle({
    mode: pair.throttle,
    max: pair.throttle_max,
    windowMs: pair.throttle_window,
    eventWindowMs: rejection_events.every,
    now: context.now,
    logger: context.logger,
    situations: context.situations,
  });
}
