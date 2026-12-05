// SPDX-License-Identifier: MPL-2.0
import { parseDaemonAddress } from './address.js';
import {
  LINK_VERSION,
  clip,
  type ClientFrame,
  type ServerFrame,
  type StopSource,
} from './frames.js';
import { Link, type LinkDeps, type LinkState } from './link.js';
import { Settings } from './settings.js';
import { CommandFailure, TabManager, failureOf } from './tabs.js';

/**
 * The extension's service worker, as a class so a test can drive it with a fake `chrome` (Phase 12,
 * P17 part a). [proposta] It joins the three things the extension is: the link to the daemon, the
 * tabs it drives, and what the Producer does in the popup ("Parar", pairing). `background.ts` makes
 * one with the real `chrome` and the real `WebSocket`.
 *
 * The Producer is always the first: "Parar" (the button of the popup or the shortcut) takes the
 * debugger off every tab at once, the commands that are running fail with `stopped`, and the state
 * is saved, so a restart of the browser or of the worker does not give the tabs back.
 */

export const KEEPALIVE_ALARM = 'otheater.keepalive';
export const STOP_COMMAND = 'stop-agent';

/** The most characters of a result in one `result` frame: three bytes each stay under the 1 MiB of the socket. */
const SINGLE_FRAME_CHARS = 330_000;
/** The size of a `part` frame, in characters. */
const PART_CHARS = 300_000;

export interface AgentDeps {
  readonly chrome: ChromeApi;
  readonly link: LinkDeps;
  /** The name of the browser, as `hello` tells it. */
  readonly browser: string;
}

export interface AgentStatus {
  readonly paired: boolean;
  readonly address: string | undefined;
  readonly state: LinkState;
  readonly stopped: boolean;
  readonly tabs: number;
  readonly lastError: string | undefined;
  /** The active tab of the Producer: whether it is shared with the agent (`browser.tabs: any`). */
  readonly activeShared: boolean | undefined;
  /** The indicate overlay is on in the active tab; `undefined` when the agent has no such tab. */
  readonly indicating: boolean | undefined;
}

export type PopupRequest =
  | { readonly type: 'status' }
  | { readonly type: 'pair'; readonly address: string; readonly code: string }
  | { readonly type: 'unpair' }
  | { readonly type: 'stop' }
  | { readonly type: 'resume' }
  | { readonly type: 'share' }
  | { readonly type: 'indicate' };

export type PopupReply =
  | { readonly ok: true; readonly status: AgentStatus }
  | { readonly ok: false; readonly error: string };

/** `Opera`, `Edge` or `Chrome` from a user agent: what the daemon shows in its list, nothing more. */
export function browserName(userAgent: string): string {
  if (/\bOPR\//.test(userAgent)) return 'Opera';
  if (/\bEdg\//.test(userAgent)) return 'Edge';
  if (/\bChrome\//.test(userAgent)) return 'Chrome';
  return 'Chromium';
}

export class Agent {
  readonly #deps: AgentDeps;
  readonly #settings: Settings;
  readonly #link: Link;
  readonly #tabs: TabManager;
  #stopped = false;
  #loaded: Promise<void> | undefined;

  constructor(deps: AgentDeps) {
    this.#deps = deps;
    this.#settings = new Settings(deps.chrome.storage.local);
    this.#tabs = new TabManager(deps.chrome, this.#settings, (frame) => {
      this.#link.send(frame);
    });
    this.#link = new Link(deps.link, this.#settings, {
      hello: async () => {
        await this.#load();
        return {
          type: 'hello',
          version: LINK_VERSION,
          browser: clip(deps.browser, 64),
          extensionVersion: clip(deps.chrome.runtime.getManifest().version, 32),
          stopped: this.#stopped,
        };
      },
      ready: (frame) => {
        // The daemon is up: the tabs of an earlier link are taken again by the first command. It
        // also tells the biggest mirror frame it takes (`browser.extension.max_frame`, N438).
        this.#tabs.setMaxFrame(frame.maxFrameChars);
      },
      frame: (frame) => {
        void this.#handle(frame);
      },
      closed: () => {
        // Fail closed: without the daemon nobody drives the tabs, so the debugger leaves them.
        void this.#tabs.detachAll();
      },
      changed: () => {
        void this.#badge();
      },
    });
  }

  /** Registers the listeners of the worker and connects. Call once, at the top level of the worker. */
  start(): void {
    const { chrome } = this.#deps;
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      this.#popup(message).then(sendResponse, (error: unknown) => {
        sendResponse({ ok: false, error: clip(String(error), 200) } satisfies PopupReply);
      });
      return true;
    });
    chrome.commands.onCommand.addListener((command) => {
      if (command === STOP_COMMAND) void this.stop('shortcut');
    });
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === KEEPALIVE_ALARM) void this.#wake();
    });
    void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
    void this.#wake();
  }

  async status(): Promise<AgentStatus> {
    await this.#load();
    const credentials = await this.#settings.credentials();
    const link = this.#link.status;
    const active = await this.#tabs.activeShare().catch(() => undefined);
    const mirrored = await this.#tabs.activeScenario().catch(() => undefined);
    return {
      paired: credentials !== undefined,
      address: credentials?.address,
      state: credentials === undefined && link.state !== 'revoked' ? 'unpaired' : link.state,
      stopped: this.#stopped,
      tabs: this.#tabs.count,
      lastError: link.lastError,
      activeShared: active?.shared,
      indicating: mirrored?.indicating,
    };
  }

  /** Trades the code of the daemon's `ot extension pair-code` for the token of this extension. */
  async pair(addressText: string, code: string): Promise<void> {
    const address = parseDaemonAddress(addressText);
    if (address === undefined) {
      throw new Error('The address must be 127.0.0.1 or localhost with the port of the API.');
    }
    if (!/^\d{6}$/.test(code.trim())) throw new Error('The code has six digits.');
    const response = await this.#deps.link.fetch(`${address.http}/v1/extension/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: code.trim(), name: `${this.#deps.browser} extension` }),
    });
    if (!response.ok) {
      throw new Error(
        response.status === 401
          ? 'The code is wrong or expired. Ask the daemon for a new one.'
          : response.status === 429
            ? 'Too many failed pairings. Wait a minute and try again.'
            : `The daemon refused the pairing (${String(response.status)}).`,
      );
    }
    const body = await response.json();
    const paired = pairedOf(body);
    if (paired === undefined)
      throw new Error('The daemon answered something that is not a pairing.');
    await this.#link.unpair();
    await this.#settings.saveCredentials({
      address: address.http,
      deviceId: paired.deviceId,
      token: paired.token,
      ...(paired.daemonId === undefined || paired.key === undefined
        ? {}
        : { daemonId: paired.daemonId, key: paired.key }),
    });
    await this.#link.ensure();
  }

  async unpair(): Promise<void> {
    await this.#tabs.detachAll();
    await this.#link.unpair();
  }

  /** "Parar": the agent loses the tabs at once. */
  async stop(source: StopSource): Promise<void> {
    await this.#load();
    this.#stopped = true;
    // The daemon first, so the writes in progress fail now; then the debugger leaves the tabs.
    this.#link.send({ type: 'stop', source });
    void this.#badge();
    await this.#settings.saveStopped(true);
    await this.#tabs.detachAll();
  }

  /** The Producer gives the tabs back. */
  async resume(): Promise<void> {
    await this.#load();
    this.#stopped = false;
    await this.#settings.saveStopped(false);
    this.#link.send({ type: 'resume' });
    void this.#badge();
  }

  // ---- inside ----

  async #wake(): Promise<void> {
    await this.#load();
    await this.#tabs.restore();
    await this.#link.ensure();
  }

  #load(): Promise<void> {
    this.#loaded ??= this.#settings.stopped().then((stopped) => {
      this.#stopped = stopped;
      void this.#badge();
    });
    return this.#loaded;
  }

  async #badge(): Promise<void> {
    try {
      await this.#deps.chrome.action.setBadgeText({ text: this.#stopped ? 'OFF' : '' });
    } catch {
      // No badge: the popup still tells.
    }
  }

  async #popup(message: unknown): Promise<PopupReply> {
    try {
      const request = message as Partial<PopupRequest> | null;
      switch (request?.type) {
        case 'pair':
          await this.pair(String(request.address), String(request.code));
          break;
        case 'unpair':
          await this.unpair();
          break;
        case 'stop':
          await this.stop('button');
          break;
        case 'resume':
          await this.resume();
          break;
        case 'share':
          await this.#tabs.toggleShare();
          break;
        case 'indicate':
          // Indicate mode: the Producer clicks what the agent should look at, in this very tab.
          await this.#tabs.toggleIndicate();
          break;
        case 'status':
          break;
        default:
          return { ok: false, error: 'Unknown request' };
      }
      return { ok: true, status: await this.status() };
    } catch (error) {
      return {
        ok: false,
        error: clip(error instanceof Error ? error.message : String(error), 200),
      };
    }
  }

  async #handle(frame: ServerFrame): Promise<void> {
    if (frame.type === 'ready') return;
    const id = frame.id;
    try {
      await this.#load();
      if (this.#stopped && frame.type !== 'close_tab') {
        throw new CommandFailure('stopped', 'The Producer stopped the agent');
      }
      let result: unknown;
      switch (frame.type) {
        case 'ensure_tab':
          await this.#tabs.restore();
          result = await this.#tabs.ensure(frame.scenarioId, frame.tabs, frame.guard);
          break;
        case 'cdp':
          await this.#tabs.restore();
          result = await this.#tabs.cdp(frame.scenarioId, frame.method, frame.params);
          break;
        case 'tab_info':
          await this.#tabs.restore();
          result = await this.#tabs.info(frame.scenarioId);
          break;
        case 'close_tab':
          await this.#tabs.restore();
          result = await this.#tabs.close(frame.scenarioId);
          break;
      }
      // "Parar" pressed while the command ran: the answer would be the work of an agent that was stopped.
      if (this.#stopped && frame.type !== 'close_tab') {
        throw new CommandFailure('stopped', 'The Producer stopped the agent');
      }
      this.#sendResult(id, result === undefined ? {} : result);
    } catch (error) {
      const failure = failureOf(error);
      this.#link.send({
        type: 'failure',
        id,
        code: failure.code,
        message: clip(failure.message, 500),
      });
    }
  }

  /** The answer, in one frame or, when it is big (a screenshot, a long tree), in `part` frames. */
  #sendResult(id: number, result: unknown): void {
    const text = JSON.stringify(result);
    if (text.length <= SINGLE_FRAME_CHARS) {
      this.#link.send({ type: 'result', id, result });
      return;
    }
    const count = Math.ceil(text.length / PART_CHARS);
    for (let index = 0; index < count; index += 1) {
      const frame: ClientFrame = {
        type: 'part',
        id,
        index,
        count,
        data: text.slice(index * PART_CHARS, (index + 1) * PART_CHARS),
      };
      if (!this.#link.send(frame)) return;
    }
  }
}

function pairedOf(
  body: unknown,
): { deviceId: string; token: string; daemonId?: string; key?: string } | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { deviceId, token, daemonId, key } = body as Record<string, unknown>;
  if (typeof deviceId !== 'string' || typeof token !== 'string') return undefined;
  if (deviceId === '' || token.length < 16 || token.length > 256) return undefined;
  // P21b: the daemon's id and the key of its challenge. A daemon from before it sends neither.
  if (
    typeof daemonId === 'string' &&
    daemonId !== '' &&
    typeof key === 'string' &&
    /^[0-9a-f]{64}$/.test(key)
  ) {
    return { deviceId, token, daemonId, key };
  }
  return { deviceId, token };
}
