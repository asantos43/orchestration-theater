// SPDX-License-Identifier: MPL-2.0
import { AdapterUnavailable, NotFound, PermissionDenied, Transient } from '@otheater/core';
import type {
  BrowserExtensionCloseReason,
  BrowserExtensionDegradedReason,
  BrowserExtensionStopSource,
  ExtensionClientMessage,
  ExtensionServerMessage,
} from '@otheater/protocol';
import type { z } from 'zod';
import type { BrowserConfig } from '../../config.js';
import type { Logger } from '../../logger.js';
import type { SituationSink } from '../../situations.js';
import type { BrowserControl } from '../control.js';
import { ExtensionCommandError, ExtensionStopped, cleanText } from './errors.js';

/**
 * The link to the browser extension of the Producer (architecture 5.19; plan of Phase 12, P17 part a).
 * [proposta] The hub knows which extensions are connected and relays the commands of the session to
 * one of them. It does not know the WebSocket: a socket (`ExtensionSocket`) is a {@link ExtensionLink}
 * that it is handed, so the tests drive it with a fake link and no network.
 *
 * - Fail closed: when a link ends, every command waiting on it fails with `AdapterUnavailable`, and
 *   the extension (which detaches its debugger when its socket ends) leaves the tabs alone.
 * - "Parar": a `stop` frame fails the commands in progress with {@link ExtensionStopped}, and the
 *   extension takes no command until `resume`. The extension remembers it (`hello.stopped`), so a
 *   reconnection does not give the tabs back.
 * - The Producer touching a tab (`touch`) takes the page's control (the `BrowserControl` of P16), so
 *   the agent's writes wait or are refused like with the Producer's control, and gives it back
 *   `browser.extension.touch_hold` ms after the last touch.
 * - The answer to a command is data from the extension, which is data from the page's browser: it is
 *   checked against the schema of the command, and a mismatch is `invalid_response`.
 */

/** One connected extension, as the hub sees it. */
export interface ExtensionLink {
  readonly deviceId: string;
  readonly label: string;
  send(message: ExtensionServerMessage): void;
  /** Ends the link (the hub is told by `detach` when it is over). */
  close(reason: BrowserExtensionCloseReason): void;
}

export type ExtensionSettings = BrowserConfig['extension'];

export interface ExtensionHubOptions {
  readonly settings: () => ExtensionSettings;
  readonly situations: SituationSink;
  readonly logger: Logger;
}

interface Entry {
  readonly link: ExtensionLink;
  /** `hello` arrived: the link takes commands. */
  ready: boolean;
  stopped: boolean;
  browser: string;
}

interface Pending {
  readonly entry: Entry;
  readonly scenarioId: string;
  readonly command: string;
  readonly schema: z.ZodType;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly timer: NodeJS.Timeout;
  /** The pieces of an answer that came in `part` frames. */
  parts?: { readonly chunks: string[]; readonly count: number; chars: number };
}

/** A CDP event the extension forwards (`Fetch.requestPaused`). */
export type ExtensionEventHandler = (
  scenarioId: string,
  method: string,
  params: Record<string, unknown>,
  deviceId: string,
) => void;

/** A device as the list shows it. */
export interface ExtensionDeviceState {
  readonly connected: boolean;
  readonly stopped: boolean;
}

const MAX_ID = 2_147_483_647;

export class ExtensionHub {
  readonly #options: ExtensionHubOptions;
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Map<number, Pending>();
  /** Which device holds the tab of a scenario: a scenario keeps the extension it started with. */
  readonly #owner = new Map<string, string>();
  readonly #waiters = new Set<() => void>();
  readonly #tabLost = new Set<(scenarioId: string) => void>();
  readonly #stopListeners = new Set<(scenarioIds: readonly string[]) => void>();
  /** The scenarios whose page the Producer holds because of a touch, with the timer that gives it back. */
  readonly #holds = new Map<string, NodeJS.Timeout>();
  /** What a device said about itself at the last `hello`, kept across its reconnections. */
  readonly #stoppedDevices = new Set<string>();
  #control: Pick<BrowserControl, 'take' | 'release' | 'touch'> | undefined;
  #onEvent: ExtensionEventHandler | undefined;
  #nextId = 1;

  constructor(options: ExtensionHubOptions) {
    this.#options = options;
  }

  /** The control of the pages (P16), which the Producer's touches take. Set once the tools exist. */
  bindControl(control: Pick<BrowserControl, 'take' | 'release' | 'touch'>): void {
    this.#control = control;
  }

  /** Who receives the CDP events the extension forwards. One handler: the session's. */
  onEvent(handler: ExtensionEventHandler): void {
    this.#onEvent = handler;
  }

  /** Hears that the tab of a scenario was lost (closed, the debugger left, the link ended). */
  onTabLost(listener: (scenarioId: string) => void): () => void {
    this.#tabLost.add(listener);
    return () => {
      this.#tabLost.delete(listener);
    };
  }

  /**
   * Hears that the Producer stopped an extension ("Parar"), with the scenarios it held: the mirror of
   * their tabs ends at once instead of waiting for the next look at the page (P17b).
   */
  onStop(listener: (scenarioIds: readonly string[]) => void): () => void {
    this.#stopListeners.add(listener);
    return () => {
      this.#stopListeners.delete(listener);
    };
  }

  /**
   * Says that the link of the extension that holds a scenario lost something (`browser.extension.
   * degraded`): the session reports what only it can see, such as a mirror frame the extension had to
   * drop. Nothing is said for a scenario no extension holds.
   */
  reportDegraded(
    scenarioId: string,
    reason: BrowserExtensionDegradedReason,
    command?: string,
  ): void {
    const ownerId = this.#owner.get(scenarioId);
    const entry = ownerId === undefined ? undefined : this.#entries.get(ownerId);
    if (entry !== undefined) this.#degraded(entry, reason, scenarioId, command);
  }

  // ---- what the daemon asks ----

  /** How many extension sockets are open (the ones that said `hello` or not). */
  get connectedCount(): number {
    return this.#entries.size;
  }

  /** `browser.extension.max_frame` of now: the most characters a mirror frame may have (N438). */
  get maxFrameChars(): number {
    return this.#options.settings().max_frame;
  }

  /** How many extensions can take a command now: connected, said `hello` and not stopped. */
  get usableCount(): number {
    let count = 0;
    for (const entry of this.#entries.values()) if (entry.ready && !entry.stopped) count += 1;
    return count;
  }

  /** Some extension said `hello` (stopped or not). */
  get hasReady(): boolean {
    for (const entry of this.#entries.values()) if (entry.ready) return true;
    return false;
  }

  stateOf(deviceId: string): ExtensionDeviceState {
    const entry = this.#entries.get(deviceId);
    return {
      connected: entry !== undefined,
      stopped: entry?.stopped ?? this.#stoppedDevices.has(deviceId),
    };
  }

  /** Whether the device is connected now. */
  has(deviceId: string): boolean {
    return this.#entries.has(deviceId);
  }

  /**
   * Resolves `true` as soon as an extension is ready (stopped or not: the caller tells), `false` when
   * `ms` run out or the signal aborts. At once `true` when one already is.
   */
  waitForReady(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (this.hasReady) return Promise.resolve(true);
    if (ms <= 0 || signal?.aborted === true) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const done = (value: boolean): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#waiters.delete(wake);
        resolve(value);
      };
      const wake = (): void => {
        if (this.hasReady) done(true);
      };
      const onAbort = (): void => {
        done(false);
      };
      const timer = setTimeout(() => {
        done(false);
      }, ms);
      timer.unref();
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#waiters.add(wake);
    });
  }

  // ---- links ----

  /**
   * A socket opened. The same device connecting again takes the place of its old socket (the old one
   * is closed as `replaced`). `connected` is the count with this one.
   */
  attach(link: ExtensionLink): void {
    const old = this.#entries.get(link.deviceId);
    if (old !== undefined) {
      this.detach(old.link, 'replaced');
      old.link.close('replaced');
    }
    this.#entries.set(link.deviceId, {
      link,
      ready: false,
      stopped: this.#stoppedDevices.has(link.deviceId),
      browser: '',
    });
    this.#options.situations.record('browser.extension.connected', {
      deviceId: link.deviceId,
      label: link.label,
      connected: this.#entries.size,
    });
    this.#options.logger.info(
      { deviceId: link.deviceId, connected: this.#entries.size },
      'a browser extension connected',
    );
  }

  /** A socket ended (or was replaced): what waited on it fails, and the scenarios it held lose their tab. */
  detach(link: ExtensionLink, reason: BrowserExtensionCloseReason): void {
    const entry = this.#entries.get(link.deviceId);
    if (entry?.link !== link) return;
    this.#entries.delete(link.deviceId);
    this.#abortPending(
      entry,
      () => new AdapterUnavailable('The browser extension disconnected during the command.'),
    );
    for (const [scenarioId, deviceId] of [...this.#owner]) {
      if (deviceId !== link.deviceId) continue;
      this.#owner.delete(scenarioId);
      this.#lost(scenarioId);
    }
    this.#options.situations.record('browser.extension.disconnected', {
      deviceId: link.deviceId,
      reason,
      connected: this.#entries.size,
    });
    this.#options.logger.info(
      { deviceId: link.deviceId, reason, connected: this.#entries.size },
      'a browser extension disconnected',
    );
  }

  /** Closes the socket of a device (it was revoked). `false` when it was not connected. */
  disconnect(deviceId: string, reason: BrowserExtensionCloseReason): boolean {
    const entry = this.#entries.get(deviceId);
    if (entry === undefined) return false;
    entry.link.close(reason);
    return true;
  }

  /** Closes every socket (the daemon is stopping) and every hold of the Producer. */
  closeAll(): void {
    for (const entry of [...this.#entries.values()]) entry.link.close('daemon_stop');
    for (const [scenarioId, timer] of [...this.#holds]) {
      clearTimeout(timer);
      this.#holds.delete(scenarioId);
    }
  }

  /** A frame of the extension, already checked against the contract. */
  receive(link: ExtensionLink, message: ExtensionClientMessage): void {
    const entry = this.#entries.get(link.deviceId);
    if (entry?.link !== link) return;
    switch (message.type) {
      case 'hello':
        entry.ready = true;
        entry.browser = message.browser.slice(0, 64);
        entry.stopped = message.stopped;
        if (message.stopped) this.#stoppedDevices.add(link.deviceId);
        else this.#stoppedDevices.delete(link.deviceId);
        for (const wake of [...this.#waiters]) wake();
        return;
      case 'result':
        this.#answer(entry, message.id, { ok: true, result: message.result });
        return;
      case 'part':
        this.#part(entry, message);
        return;
      case 'failure':
        this.#answer(entry, message.id, { ok: false, code: message.code, text: message.message });
        return;
      case 'event':
        if (!entry.ready || entry.stopped) return;
        try {
          this.#onEvent?.(message.scenarioId, message.method, message.params, link.deviceId);
        } catch (error) {
          this.#options.logger.warn({ err: error }, 'a browser extension event was not handled');
        }
        return;
      case 'stop':
        this.#stop(entry, message.source);
        return;
      case 'resume':
        entry.stopped = false;
        this.#stoppedDevices.delete(link.deviceId);
        this.#options.logger.info({ deviceId: link.deviceId }, 'the Producer resumed the agent');
        for (const wake of [...this.#waiters]) wake();
        return;
      case 'touch':
        this.#touch(message.scenarioId);
        return;
      case 'detached':
        this.#degraded(entry, 'debugger_detached', message.scenarioId);
        this.#lost(message.scenarioId);
        return;
      case 'tab_closed':
        this.#degraded(entry, 'tab_lost', message.scenarioId);
        this.#lost(message.scenarioId);
        return;
    }
  }

  /** A revoked device is forgotten, including that the Producer had stopped it. */
  forgetDevice(deviceId: string): void {
    this.#stoppedDevices.delete(deviceId);
  }

  /** The page of a scenario ended: the hold of the Producer, the extension it used and the tab. */
  forgetScenario(scenarioId: string): void {
    const timer = this.#holds.get(scenarioId);
    if (timer !== undefined) clearTimeout(timer);
    this.#holds.delete(scenarioId);
    this.#owner.delete(scenarioId);
  }

  // ---- commands ----

  /**
   * Sends a command to the extension that holds the scenario's tab (or to one that is ready, for a
   * scenario with none yet) and resolves with the answer checked against `schema`.
   *
   * - `ExtensionStopped`: the Producer stopped that extension (or every one that is ready);
   * - `AdapterUnavailable`: no extension is connected, the link ended, or the answer did not fit;
   * - `Transient`: no answer in `browser.extension.command_timeout`;
   * - `NotFound`: the extension has no tab for the scenario;
   * - `ExtensionCommandError`: the browser refused the command (a CDP error);
   * - `PermissionDenied`: the extension refused it (a tab it may not touch).
   */
  request<T>(
    scenarioId: string,
    command: string,
    build: (id: number) => ExtensionServerMessage,
    schema: z.ZodType<T>,
  ): Promise<T> {
    const entry = this.#entryFor(scenarioId);
    const id = this.#nextId;
    this.#nextId = id >= MAX_ID ? 1 : id + 1;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        this.#degraded(entry, 'command_timeout', scenarioId, command);
        reject(
          new Transient(
            `The browser extension did not answer ${command} within ${String(this.#options.settings().command_timeout)} ms.`,
          ),
        );
      }, this.#options.settings().command_timeout);
      timer.unref();
      this.#pending.set(id, {
        entry,
        scenarioId,
        command,
        schema,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      this.#owner.set(scenarioId, entry.link.deviceId);
      try {
        entry.link.send(build(id));
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(
          new AdapterUnavailable('The browser extension could not be reached.', { cause: error }),
        );
      }
    });
  }

  #entryFor(scenarioId: string): Entry {
    const ownerId = this.#owner.get(scenarioId);
    const owner = ownerId === undefined ? undefined : this.#entries.get(ownerId);
    if (owner?.ready === true) {
      if (owner.stopped) throw new ExtensionStopped();
      return owner;
    }
    let stopped = false;
    for (const entry of this.#entries.values()) {
      if (!entry.ready) continue;
      if (entry.stopped) stopped = true;
      else return entry;
    }
    if (stopped) throw new ExtensionStopped();
    throw new AdapterUnavailable(
      'No browser extension is connected. Open the extension in the browser and pair it (ot extension pair-code).',
    );
  }

  #answer(
    entry: Entry,
    id: number,
    answer:
      | { readonly ok: true; readonly result: unknown }
      | { readonly ok: false; readonly code: string; readonly text: string },
  ): void {
    const pending = this.#pending.get(id);
    // An answer to a command that is not waiting (timed out, or never sent), or from another link.
    if (pending?.entry !== entry) return;
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    if (answer.ok) {
      const parsed = pending.schema.safeParse(answer.result);
      if (parsed.success) {
        pending.resolve(parsed.data);
        return;
      }
      this.#degraded(entry, 'invalid_response', pending.scenarioId, pending.command);
      pending.reject(
        new AdapterUnavailable(
          `The browser extension answered ${pending.command} with something that does not fit the contract.`,
        ),
      );
      return;
    }
    const text = cleanText(answer.text);
    switch (answer.code) {
      case 'no_tab':
        pending.reject(new NotFound('No page is open for this scenario: call browser_open first.'));
        return;
      case 'stopped':
        pending.reject(new ExtensionStopped());
        return;
      case 'denied':
        pending.reject(new PermissionDenied(`The browser extension refused it: ${text}`));
        return;
      case 'detached':
      case 'tab_lost':
        this.#degraded(
          entry,
          answer.code === 'detached' ? 'debugger_detached' : 'tab_lost',
          pending.scenarioId,
          pending.command,
        );
        this.#lost(pending.scenarioId);
        pending.reject(
          new AdapterUnavailable(
            'The tab of this scenario is gone from the browser (the Producer closed it or opened its developer tools). Open the page again.',
          ),
        );
        return;
      default:
        pending.reject(new ExtensionCommandError(text));
    }
  }

  /** One piece of a big answer. The pieces come in order; a gap or a size past `max_result` fails the command. */
  #part(entry: Entry, message: { id: number; index: number; count: number; data: string }): void {
    const pending = this.#pending.get(message.id);
    if (pending?.entry !== entry) return;
    pending.parts ??= { chunks: [], count: message.count, chars: 0 };
    const parts = pending.parts;
    parts.chars += message.data.length;
    if (
      message.index !== parts.chunks.length ||
      message.count !== parts.count ||
      parts.chars > this.#options.settings().max_result
    ) {
      this.#pending.delete(message.id);
      clearTimeout(pending.timer);
      this.#degraded(entry, 'invalid_response', pending.scenarioId, pending.command);
      pending.reject(
        new AdapterUnavailable(
          `The browser extension answered ${pending.command} with pieces that do not fit the contract.`,
        ),
      );
      return;
    }
    parts.chunks.push(message.data);
    if (parts.chunks.length < parts.count) return;
    let result: unknown;
    try {
      result = JSON.parse(parts.chunks.join(''));
    } catch {
      result = undefined;
    }
    this.#answer(entry, message.id, { ok: true, result });
  }

  #stop(entry: Entry, source: BrowserExtensionStopSource): void {
    entry.stopped = true;
    this.#stoppedDevices.add(entry.link.deviceId);
    const aborted = this.#abortPending(entry, () => new ExtensionStopped());
    const held = [...this.#owner]
      .filter(([, deviceId]) => deviceId === entry.link.deviceId)
      .map(([scenarioId]) => scenarioId);
    for (const listener of [...this.#stopListeners]) {
      try {
        listener(held);
      } catch (error) {
        this.#options.logger.warn({ err: error }, 'a stop listener failed');
      }
    }
    this.#options.situations.record('browser.extension.stopped', {
      deviceId: entry.link.deviceId,
      source,
      aborted,
    });
    this.#options.logger.warn(
      { deviceId: entry.link.deviceId, source, aborted },
      'the Producer stopped the agent in the browser extension',
    );
  }

  #abortPending(entry: Entry, make: () => Error): number {
    let count = 0;
    for (const [id, pending] of [...this.#pending]) {
      if (pending.entry !== entry) continue;
      this.#pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(make());
      count += 1;
    }
    return count;
  }

  #degraded(
    entry: Entry,
    reason: BrowserExtensionDegradedReason,
    scenarioId?: string,
    command?: string,
  ): void {
    const payload = {
      deviceId: entry.link.deviceId,
      reason,
      ...(scenarioId === undefined ? {} : { scenarioId: scenarioId.slice(0, 256) }),
      ...(command === undefined ? {} : { command: command.slice(0, 32) }),
    };
    // The scenario of a frame is the extension's word: it is a correlation only when it is one this
    // device holds, so a made-up id never reaches the columns of the event log.
    const known = scenarioId !== undefined && this.#owner.get(scenarioId) === entry.link.deviceId;
    this.#options.situations.record(
      'browser.extension.degraded',
      payload,
      known ? { scenarioId } : {},
    );
    this.#options.logger.warn(payload, 'the browser extension link degraded');
  }

  #lost(scenarioId: string): void {
    for (const listener of [...this.#tabLost]) {
      try {
        listener(scenarioId);
      } catch (error) {
        this.#options.logger.warn({ err: error }, 'a tab-lost listener failed');
      }
    }
  }

  /**
   * The Producer touched the tab. The control of the page goes to the Producer (the agent's writes
   * are refused or wait, `browser.control.agent_while_producer`) and comes back `touch_hold` ms after
   * the last touch. Only a hold this hub took is given back by it: a Producer who took the control on
   * the screen keeps it. A write of the agent that is running is not cut: the touch is let go.
   */
  #touch(scenarioId: string): void {
    const hold = this.#options.settings().touch_hold;
    const control = this.#control;
    if (hold <= 0 || control === undefined) return;
    const armed = this.#holds.get(scenarioId);
    const taken = control.take(scenarioId);
    if (taken === 'agent_busy') return;
    if (taken === 'already' && armed === undefined) return;
    if (armed !== undefined) {
      clearTimeout(armed);
      control.touch(scenarioId);
    }
    const timer = setTimeout(() => {
      this.#holds.delete(scenarioId);
      control.release(scenarioId, 'idle');
    }, hold);
    timer.unref();
    this.#holds.set(scenarioId, timer);
  }
}
