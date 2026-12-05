// SPDX-License-Identifier: MPL-2.0
import type {
  BrowserExtensionCloseReason,
  DaemonEventPayloads,
  DaemonEventType,
  ExtensionClientMessage,
  ExtensionServerMessage,
} from '@otheater/protocol';
import { BrowserConfigSchema, type BrowserConfig } from '../../config.js';
import { createSilentLogger } from '../../logger.js';
import type { SituationCorrelation, SituationSink } from '../../situations.js';
import { ExtensionHub, type ExtensionLink, type ExtensionSettings } from './hub.js';

/**
 * Fakes for the tests of the extension link (Phase 12, P17 part a): a link with no network, a sink
 * that remembers the situations, and a hub built with the settings of a test. What a real extension
 * does is in the [N] of docs/32.
 */

export interface RecordedSituation {
  readonly type: DaemonEventType;
  readonly payload: unknown;
  readonly correlation: SituationCorrelation | undefined;
}

export class RecordingSituations implements SituationSink {
  readonly recorded: RecordedSituation[] = [];

  record<T extends DaemonEventType>(
    type: T,
    payload: DaemonEventPayloads[T],
    correlation?: SituationCorrelation,
  ): void {
    this.recorded.push({ type, payload, correlation });
  }

  /** The payloads recorded for one type, in order. */
  of(type: DaemonEventType): unknown[] {
    return this.recorded.filter((item) => item.type === type).map((item) => item.payload);
  }

  /** The types recorded, in order. */
  types(): DaemonEventType[] {
    return this.recorded.map((item) => item.type);
  }
}

export class FakeLink implements ExtensionLink {
  readonly sent: ExtensionServerMessage[] = [];
  readonly closed: BrowserExtensionCloseReason[] = [];
  /** When set, `send` throws it (the socket died under the write). */
  sendError: Error | undefined;

  constructor(
    readonly deviceId = 'dev-1',
    readonly label = 'Opera',
  ) {}

  send(message: ExtensionServerMessage): void {
    if (this.sendError !== undefined) throw this.sendError;
    this.sent.push(message);
  }

  close(reason: BrowserExtensionCloseReason): void {
    this.closed.push(reason);
  }

  /** The id of the last command sent (the answer must carry it). */
  get lastId(): number {
    const last = this.sent.at(-1);
    if (last === undefined || !('id' in last)) throw new Error('No command was sent');
    return last.id;
  }
}

/** The settings of a test: the defaults of the config with the overrides on top. */
export function extensionSettings(overrides: Partial<ExtensionSettings> = {}): ExtensionSettings {
  return { ...BrowserConfigSchema.parse({}).extension, ...overrides };
}

/** The whole `browser` config with the extension overrides, for what takes the config. */
export function browserConfig(
  overrides: { extension?: Partial<ExtensionSettings> } & Partial<
    Omit<BrowserConfig, 'extension'>
  > = {},
): BrowserConfig {
  const { extension, ...rest } = overrides;
  const base = BrowserConfigSchema.parse({});
  return { ...base, ...rest, extension: { ...base.extension, ...extension } };
}

export function makeHub(overrides: Partial<ExtensionSettings> = {}) {
  const settings = extensionSettings(overrides);
  const situations = new RecordingSituations();
  const hub = new ExtensionHub({
    settings: () => settings,
    situations,
    logger: createSilentLogger(),
  });
  return { hub, situations, settings };
}

/** Connects a link and has it say `hello`: it takes commands. */
export function connect(
  hub: ExtensionHub,
  link: FakeLink = new FakeLink(),
  stopped = false,
): FakeLink {
  hub.attach(link);
  hub.receive(link, hello(stopped));
  return link;
}

export function hello(stopped = false): ExtensionClientMessage {
  return {
    type: 'hello',
    version: 1,
    browser: 'Opera',
    extensionVersion: '0.1.0',
    stopped,
  };
}

/** True when the text holds a control character: a reason sent to the extension must not. */
export function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) < 0x20) return true;
  }
  return false;
}
