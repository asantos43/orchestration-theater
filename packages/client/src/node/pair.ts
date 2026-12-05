// SPDX-License-Identifier: MPL-2.0
import {
  API_ROUTES,
  DaemonIdSchema,
  PairRedeemedSchema,
  type PairRedeemed,
  type PairRedeemRequest,
} from '@otheater/protocol';
import type { DaemonDirectory, DaemonEntry } from '../directory.js';
import type { FetchLike } from '../http.js';
import { normalizePin, pinnedFetch } from './pinned-fetch.js';

/**
 * The device side of the pairing (Phase 12, P18a, N398): trades the code of six digits for the token of
 * this device (`POST /v1/pair/redeem`, no `Authorization`: the code is the credential) and saves the
 * daemon in the list. For a daemon on a VPN the fingerprint (`ot pair` prints it on the daemon's machine)
 * is the trust: the exchange is made over a connection pinned to it, so the code and the token never
 * reach another server. Behind a proxy there is no fingerprint and the certificate of the proxy is
 * checked as usual.
 */

export interface RedeemPairCodeOptions {
  /** The address `ot pair` showed: `https://<vpn address>:<port>` or the public URL of the proxy. */
  readonly url: string;
  readonly code: string;
  /** The name this device gets in the list of the daemon. */
  readonly deviceName: string;
  /** SHA-256 of the certificate of a daemon on a VPN. Without it the system's own check is used. */
  readonly fingerprint?: string | undefined;
  /** Tests and other runtimes pass their own; it is not pinned (a pin builds its own). */
  readonly fetch?: FetchLike | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** Why a pairing did not go through: what the daemon said (`status`, `reason`), or that it was not reached. */
export class PairingError extends Error {
  readonly status: number | undefined;
  /**
   * `wrong_code`, `expired`, `used`, `too_many_attempts` or `devices_full` when the daemon said it; with
   * status 429 it is `throttled` (too many failed pairings in the window, P21c, A5): try again later.
   */
  readonly reason: string | undefined;

  constructor(
    message: string,
    details: { status?: number | undefined; reason?: string | undefined; cause?: unknown } = {},
  ) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'PairingError';
    this.status = details.status;
    this.reason = details.reason;
  }
}

/** The token of this device is in the answer: it is returned, never logged, and shown once. */
export async function redeemPairCode(options: RedeemPairCodeOptions): Promise<PairRedeemed> {
  const route = API_ROUTES.redeemPairCode;
  const doFetch: FetchLike =
    options.fingerprint === undefined
      ? (options.fetch ?? ((url, init) => globalThis.fetch(url, init)))
      : pinnedFetch(options.fingerprint);
  const body: PairRedeemRequest = { code: options.code, name: options.deviceName };
  let response: Response;
  let text: string;
  try {
    response = await doFetch(`${options.url.replace(/\/+$/, '')}${route.path}`, {
      method: route.method,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    text = await response.text();
  } catch (cause) {
    throw new PairingError('The daemon could not be reached', { cause });
  }
  const parsed = parseJson(text);
  if (!response.ok) {
    const details = (parsed as { error?: { details?: { reason?: unknown } } } | undefined)?.error
      ?.details;
    throw new PairingError(`The daemon refused the pairing (${String(response.status)})`, {
      status: response.status,
      reason: typeof details?.reason === 'string' ? details.reason : undefined,
    });
  }
  const checked = PairRedeemedSchema.safeParse(parsed);
  if (!checked.success) {
    throw new PairingError('The answer of the daemon is not what a pairing answers', {
      status: response.status,
    });
  }
  return checked.data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export interface PairDaemonOptions extends RedeemPairCodeOptions {
  /** What the person calls this daemon in the list. */
  readonly name: string;
}

/** Pairs and saves the daemon in the list in one step: the pin (if any) is saved with the entry. */
export async function pairDaemon(
  directory: DaemonDirectory,
  options: PairDaemonOptions,
): Promise<DaemonEntry> {
  const redeemed = await redeemPairCode(options);
  return directory.add({
    name: options.name,
    url: options.url,
    token: redeemed.token,
    daemonId: DaemonIdSchema.parse(redeemed.daemonId),
    ...(options.fingerprint === undefined
      ? {}
      : { fingerprint: normalizePin(options.fingerprint) ?? options.fingerprint }),
  });
}
