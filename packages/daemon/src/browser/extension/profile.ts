// SPDX-License-Identifier: MPL-2.0
import type { BrowserProfileMode, Clock } from '@otheater/core';
import type { BrowserConfig } from '../../config.js';
import type { SituationSink } from '../../situations.js';
import { ToolRefusal } from '../../tools/context.js';
import { effectiveProfile } from '../settings.js';
import { ExtensionStopped } from './errors.js';
import type { ExtensionHub } from './hub.js';

/**
 * Which profile a browser call runs in once the extension exists (Phase 12, P17 part a). [proposta]
 * It is `effectiveProfile` (P16) for every profile but `extension`; for `extension`:
 *
 * - an extension that is connected and not stopped: the call runs in the Producer's browser;
 * - every connected extension is stopped ("Parar"): the call is refused (`extension_stopped`), and
 *   never falls to another profile, because the Producer took the browser back and the agent must not
 *   open a second one behind their back;
 * - none connected: `browser.fallback` decides.
 *   `shared`: the call runs in the Playwright adapter's shared profile (and says so with
 *   `browser.extension.fallback`);
 *   `fail`: refused at once (`profile_unavailable`);
 *   `wait`: waits up to `browser.extension.wait_timeout` ms for an extension, then refuses with
 *   `profile_unavailable` and `browser.extension.wait_timeout`. A timeout of 0, or
 *   `browser.extension.mode: off`, is no wait at all.
 */
export interface ProfileResolverOptions {
  readonly hub: ExtensionHub;
  readonly situations: SituationSink;
  readonly clock: Pick<Clock, 'now'>;
}

export function makeProfileResolver(
  options: ProfileResolverOptions,
): (
  config: BrowserConfig,
  scenarioId: string,
  signal?: AbortSignal,
) => Promise<BrowserProfileMode> {
  const { hub, situations, clock } = options;
  // The fallback that is in force for a scenario, so the event is one per change and not one per call.
  const told = new Map<string, string>();
  const tell = (
    scenarioId: string,
    mode: 'fail' | 'shared',
    outcome: 'refused' | 'shared',
  ): void => {
    if (told.get(scenarioId) === outcome) return;
    told.set(scenarioId, outcome);
    situations.record(
      'browser.extension.fallback',
      { scenarioId, mode, outcome, waitedMs: 0 },
      { scenarioId },
    );
  };
  return async (config, scenarioId, signal) => {
    if (config.profile !== 'extension') return effectiveProfile(config);
    if (hub.usableCount > 0) {
      told.delete(scenarioId);
      return 'extension';
    }
    if (hub.hasReady) throw new ExtensionStopped();
    const fallback = config.fallback;
    const refuse = (why: string): ToolRefusal =>
      new ToolRefusal(
        'profile_unavailable',
        `browser.profile "extension" needs the browser extension, ${why}. Open it in the browser and pair it (ot extension pair-code), or set browser.profile to "shared" or "per_scenario", or browser.fallback to "shared".`,
      );
    if (fallback === 'shared') {
      tell(scenarioId, 'shared', 'shared');
      return 'shared';
    }
    if (fallback === 'fail') {
      tell(scenarioId, 'fail', 'refused');
      throw refuse('which is not connected, and browser.fallback is "fail"');
    }
    // fallback === 'wait'
    const waitMs = config.extension.mode === 'off' ? 0 : config.extension.wait_timeout;
    const started = clock.now();
    const arrived = await hub.waitForReady(waitMs, signal);
    const waitedMs = Math.max(0, clock.now() - started);
    if (arrived) {
      told.delete(scenarioId);
      situations.record(
        'browser.extension.fallback',
        { scenarioId, mode: 'wait', outcome: 'waited', waitedMs },
        { scenarioId },
      );
      if (hub.usableCount > 0) return 'extension';
      throw new ExtensionStopped();
    }
    situations.record('browser.extension.wait_timeout', { scenarioId, waitedMs }, { scenarioId });
    throw refuse(
      waitMs === 0
        ? 'which is not connected, and browser.extension.wait_timeout is 0'
        : `which did not connect within ${String(waitMs)} ms (browser.extension.wait_timeout)`,
    );
  };
}
