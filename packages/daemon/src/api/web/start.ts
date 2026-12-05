// SPDX-License-Identifier: MPL-2.0
import { homedir } from 'node:os';
import type { DaemonConfig } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { SituationSink } from '../../situations.js';
import type { PairThrottle } from '../pair-throttle.js';
import { makePairThrottle } from '../pair-throttle.js';
import { resolveWebDist } from './dist.js';
import { WebGateway } from './index.js';

export interface StartWebOptions {
  readonly home?: string;
  readonly execPath?: string;
  readonly moduleUrl?: string;
  readonly random?: (size: number) => Buffer;
  /**
   * The limit by window of the redeems (P21c, A5), the one the three pairings share. Left out, the
   * gateway makes its own from `api.pair.throttle*` (a test of the web alone).
   */
  readonly pairThrottle?: PairThrottle;
}

/**
 * The web side of the API from the configuration (Phase 12, P4): `undefined` for `web.serve: off`, so
 * the API is exactly what it was; else the gateway, with the folder of the build looked up. When no
 * folder has an `index.html` the gateway still serves (the "not built" page on `/`) and the daemon
 * says so once: a log line and the `daemon.notice` `web_dist_missing`. [proposta]
 */
export async function startWebGateway(
  config: Pick<DaemonConfig, 'web' | 'api'>,
  logger: Logger,
  situations: SituationSink | undefined,
  now: () => number,
  options: StartWebOptions = {},
): Promise<WebGateway | undefined> {
  const { web } = config;
  if (web.serve === 'off') return undefined;
  const distDir = await resolveWebDist({
    configured: web.dist_dir,
    home: options.home ?? homedir(),
    ...(options.execPath === undefined ? {} : { execPath: options.execPath }),
    ...(options.moduleUrl === undefined ? {} : { moduleUrl: options.moduleUrl }),
  });
  if (distDir === undefined) {
    const detail =
      web.dist_dir === undefined
        ? 'no build of the web interface (index.html) in the checkout or beside the binary'
        : 'no index.html in the folder of web.dist_dir';
    logger.warn({ key: 'web.dist_dir' }, `web interface not built: ${detail}`);
    situations?.record('daemon.notice', {
      kind: 'web_dist_missing',
      subject: 'web.dist_dir',
      detail,
    });
  }
  return new WebGateway({
    sessionTtlMs: web.session.ttl,
    codeTtlMs: web.session.code_ttl,
    maxSessions: web.session.max,
    distDir,
    rejectionWindowMs: config.api.rejection_events.every,
    now,
    logger,
    pairThrottle: options.pairThrottle ?? makePairThrottle(config, { now, logger, situations }),
    ...(situations === undefined ? {} : { situations }),
    ...(options.random === undefined ? {} : { random: options.random }),
  });
}
