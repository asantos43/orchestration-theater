// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  BROWSER_SESSION_PORT_VERSION,
  type AdapterImplements,
  type BrowserCapabilities,
  type BrowserPageState,
  type BrowserRead,
  type BrowserReadOptions,
  type BrowserScope,
  type BrowserSession,
  type BrowserShot,
} from '@otheater/core';

/**
 * The browser the tools talk to once the extension exists (Phase 12, P17 part a). [proposta] It is a
 * `BrowserSession` that sends each call to the adapter of the profile in the scope: `extension` to the
 * extension's, anything else to the other one (Playwright, the daemon's own Chromium). The tools do
 * not know there are two.
 *
 * - A scenario that started in one adapter stays in it: a call routes by the profile of its scope,
 *   and the profile resolver (`profile.ts`) gives a scenario the same profile as long as the
 *   extension stays connected. When the extension goes away in the middle, the next call asks for
 *   another profile and the page starts over in the new adapter, which is what the agent reads
 *   (`browser_open` again), never a click on a page that is not there.
 * - `state` asks the extension first and then the other adapter; `closeScenario` and `close` go to
 *   both, so nothing is left open.
 * - It has no screen: the mirror of the Producer's screen (`BrowserScreen`) stays on the Playwright
 *   adapter, and the extension's mirror is P17b.
 */
export class ProfileRouter implements BrowserSession {
  readonly id = 'profile-router';
  readonly implements: AdapterImplements = {
    port: 'BrowserSession',
    range: `^${BROWSER_SESSION_PORT_VERSION}`,
  };

  readonly #extension: BrowserSession;
  readonly #other: BrowserSession | undefined;

  constructor(extension: BrowserSession, other: BrowserSession | undefined) {
    this.#extension = extension;
    this.#other = other;
  }

  capabilities(): BrowserCapabilities {
    const other = this.#other?.capabilities();
    return {
      profiles: [...new Set([...(other?.profiles ?? []), 'extension' as const])],
      extension: true,
    };
  }

  open(scope: BrowserScope, url: string): Promise<BrowserPageState> {
    return this.#for(scope).open(scope, url);
  }

  read(scope: BrowserScope, options: BrowserReadOptions): Promise<BrowserRead> {
    return this.#for(scope).read(scope, options);
  }

  screenshot(scope: BrowserScope, ref?: string): Promise<BrowserShot> {
    return this.#for(scope).screenshot(scope, ref);
  }

  click(scope: BrowserScope, ref: string): Promise<BrowserPageState> {
    return this.#for(scope).click(scope, ref);
  }

  fill(scope: BrowserScope, ref: string, value: string): Promise<BrowserPageState> {
    return this.#for(scope).fill(scope, ref, value);
  }

  pressKey(scope: BrowserScope, key: string): Promise<BrowserPageState> {
    return this.#for(scope).pressKey(scope, key);
  }

  async state(scenarioId: string): Promise<BrowserPageState | undefined> {
    const fromExtension = await this.#extension.state(scenarioId);
    if (fromExtension !== undefined) return fromExtension;
    return this.#other?.state(scenarioId);
  }

  async closeScenario(scenarioId: string): Promise<void> {
    await Promise.all([
      this.#extension.closeScenario(scenarioId).catch(() => undefined),
      this.#other?.closeScenario(scenarioId),
    ]);
  }

  async close(): Promise<void> {
    await Promise.all([
      this.#extension.close().catch(() => undefined),
      this.#other?.close().catch(() => undefined),
    ]);
  }

  #for(scope: BrowserScope): BrowserSession {
    if (scope.profile === 'extension') return this.#extension;
    if (this.#other === undefined) {
      throw new AdapterUnavailable(
        'There is no browser of the daemon on this machine; only the browser extension can be used (browser.profile "extension").',
      );
    }
    return this.#other;
  }
}
