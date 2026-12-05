// SPDX-License-Identifier: MPL-2.0
import {
  AdapterUnavailable,
  BROWSER_SESSION_PORT_VERSION,
  NotFound,
  isBrowserInspect,
  isBrowserScreen,
  type AdapterImplements,
  type BrowserCapabilities,
  type BrowserElementInfo,
  type BrowserInspect,
  type BrowserInspectOptions,
  type BrowserPageState,
  type BrowserRead,
  type BrowserReadOptions,
  type BrowserScope,
  type BrowserScreen,
  type BrowserScreenFrame,
  type BrowserScreenInput,
  type BrowserScreenOptions,
  type BrowserScreenScope,
  type BrowserScreencast,
  type BrowserSession,
  type BrowserShot,
} from '@otheater/core';

/**
 * The extension's side of the router: a `BrowserSession` that may also have the mirror and the
 * indicate mode (P17b), and that says whether it holds the tab of a scenario.
 */
export type ExtensionSide = BrowserSession &
  Partial<BrowserScreen & BrowserInspect> & { holds?(scenarioId: string): boolean };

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
 * - The mirror and the indicate mode (P17b) go to the adapter that holds the scenario's page: a call
 *   of the mirror carries only the scenario (no profile), so the extension is asked first
 *   (`holds`), and the other adapter has it otherwise. A scenario that neither holds is `NotFound`.
 */
export class ProfileRouter implements BrowserSession, BrowserScreen, BrowserInspect {
  readonly id = 'profile-router';
  readonly implements: AdapterImplements = {
    port: 'BrowserSession',
    range: `^${BROWSER_SESSION_PORT_VERSION}`,
  };

  readonly #extension: ExtensionSide;
  readonly #other: BrowserSession | undefined;

  constructor(extension: ExtensionSide, other: BrowserSession | undefined) {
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

  startScreencast(
    scope: BrowserScreenScope,
    options: BrowserScreenOptions,
    onFrame: (frame: BrowserScreenFrame) => void | Promise<void>,
  ): Promise<BrowserScreencast> {
    return this.#screenOf(scope.scenarioId).startScreencast(scope, options, onFrame);
  }

  dispatchInput(scope: BrowserScreenScope, input: BrowserScreenInput): Promise<void> {
    return this.#screenOf(scope.scenarioId).dispatchInput(scope, input);
  }

  elementAt(
    scope: BrowserScreenScope,
    point: { readonly x: number; readonly y: number },
    options: BrowserInspectOptions,
  ): Promise<BrowserElementInfo | undefined> {
    return this.#inspectOf(scope.scenarioId).elementAt(scope, point, options);
  }

  #screenOf(scenarioId: string): BrowserScreen {
    const extension = this.#extension;
    if (extension.holds?.(scenarioId) === true && isBrowserScreen(extension)) return extension;
    if (this.#other !== undefined && isBrowserScreen(this.#other)) return this.#other;
    throw new NotFound('No page is open for this scenario: call browser_open first.');
  }

  #inspectOf(scenarioId: string): BrowserInspect {
    const extension = this.#extension;
    if (extension.holds?.(scenarioId) === true && isBrowserInspect(extension)) return extension;
    if (this.#other !== undefined && isBrowserInspect(this.#other)) return this.#other;
    throw new NotFound('No page is open for this scenario: call browser_open first.');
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
