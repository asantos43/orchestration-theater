// SPDX-License-Identifier: MPL-2.0
import type { BrowserElementInfo, BrowserSession } from '@otheater/core';
import { makePairThrottle, type PairThrottle } from '../../api/pair-throttle.js';
import { DeviceStore } from '../../api/remote/devices.js';
import { PairCodes } from '../../api/remote/pair-code.js';
import type { DaemonConfig } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { DataPaths } from '../../paths.js';
import type { SituationSink } from '../../situations.js';
import { ExtensionGateway } from './gateway.js';
import type { ExtensionHub } from './hub.js';
import { ProfileRouter } from './router.js';
import { ExtensionBrowserSession } from './session.js';

export { ExtensionCommandError, ExtensionStopped, STOPPED_MESSAGE } from './errors.js';
export { ExtensionGateway, ExtensionTickets } from './gateway.js';
export { ExtensionHub, type ExtensionLink, type ExtensionSettings } from './hub.js';
export { makeProfileResolver, type ProfileResolverOptions } from './profile.js';
export { ProfileRouter, type ExtensionSide } from './router.js';
export { ExtensionBrowserSession, parseKey, renderTree } from './session.js';
export { ExtensionSocket } from './socket.js';

/**
 * The browser the tools get once the extension exists: the extension's own adapter and, for every
 * other profile, `other` (the Playwright adapter, or `undefined` where the daemon has none).
 */
export function makeExtensionBrowser(options: {
  readonly hub: ExtensionHub;
  readonly config: () => DaemonConfig['browser'];
  readonly logger: Logger;
  readonly other: BrowserSession | undefined;
  /** What an element is described with in the page (`describeElementInPage`, handed in by `compose.ts`). */
  readonly describeElement?: ((...args: never[]) => unknown) | undefined;
  /** The Producer picked an element inside the browser (indicate mode of the extension). */
  readonly onPick?: ((scenarioId: string, element: BrowserElementInfo) => void) | undefined;
}): { readonly session: ProfileRouter; readonly extension: ExtensionBrowserSession } {
  const extension = new ExtensionBrowserSession({
    hub: options.hub,
    browser: options.config,
    logger: options.logger,
    describeElement: options.describeElement,
    onPick: options.onPick,
  });
  return { session: new ProfileRouter(extension, options.other), extension };
}

export interface StartExtensionOptions {
  /** The random source of the pairing code; a test passes a fixed one. */
  readonly random?: () => number;
  /** How often the date of last use of an extension is written, in ms. */
  readonly saveEveryMs?: number;
  /** The limit by window of the redeems shared by the three pairings (P21c, A5); else it makes its own. */
  readonly pairThrottle?: PairThrottle;
}

/**
 * The API side of the extension from the configuration (Phase 12, P17 part a): `undefined` for
 * `browser.extension.mode: off`, so the API is exactly what it was and no route of the extension
 * answers. [proposta] The extensions are paired with their own codes and their own list of devices
 * (`api-extension-devices.json`), apart from the remote devices of P18a.
 */
export async function startExtensionGateway(
  config: Pick<DaemonConfig, 'api' | 'browser'>,
  context: {
    readonly hub: ExtensionHub;
    readonly paths: Pick<DataPaths, 'apiExtensionDevices'>;
    readonly daemonId: string;
    readonly logger: Logger;
    readonly situations: SituationSink;
    readonly now: () => number;
  },
  options: StartExtensionOptions = {},
): Promise<ExtensionGateway | undefined> {
  if (config.browser.extension.mode === 'off') return undefined;
  const { hub, paths, daemonId, logger, situations, now } = context;
  const devices = await DeviceStore.open({
    file: paths.apiExtensionDevices,
    now,
    logger,
    ...(options.saveEveryMs === undefined ? {} : { saveEveryMs: options.saveEveryMs }),
  });
  const pairCodes = new PairCodes({
    ttlMs: config.api.pair.ttl,
    maxAttempts: config.api.pair.max_attempts,
    now,
    ...(options.random === undefined ? {} : { random: options.random }),
  });
  return new ExtensionGateway({
    hub,
    devices,
    pairCodes,
    pairThrottle: options.pairThrottle ?? makePairThrottle(config, { now, logger, situations }),
    daemonId,
    settings: () => config.browser.extension,
    maxQueuedMessages: config.api.chat.max_queued_messages,
    situations,
    logger,
    now,
  });
}
