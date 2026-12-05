// SPDX-License-Identifier: MPL-2.0
import {
  EXTENSION_LINK_VERSION,
  ExtensionClientMessageSchema,
  type BrowserExtensionCloseReason,
  type ExtensionServerMessage,
} from '@otheater/protocol';
import type { WSContext } from 'hono/ws';
import type { WebSocket } from 'ws';
import type { ApiSocketEvents } from '../../api/handlers.js';
import { jsonDepthExceeds } from '../../api/json-depth.js';
import type { DeviceSession } from '../../api/remote/devices.js';
import type { ApiServer } from '../../api/server.js';
import type { Logger } from '../../logger.js';
import type { ExtensionHub, ExtensionLink } from './hub.js';

/**
 * One open socket of the browser extension (Phase 12, P17 part a). [proposta] It is the window the
 * hub talks to the extension through: it sends `ready`, hands every frame of the extension to the
 * hub once it fits the contract, and tells the hub when it ends. The frames the extension sends are
 * data from a browser the page may control: a frame that does not fit ends the socket (the protocol
 * has no error frame, so there is nothing to answer with), counted as a rejected message.
 */

export interface ExtensionSocketOptions {
  readonly api: ApiServer;
  readonly hub: ExtensionHub;
  readonly logger: Logger;
  readonly daemonId: string;
  readonly heartbeatMs: number;
  /** `browser.extension.max_frame`: told to the extension in `ready`. */
  readonly maxFrameChars: number;
  /** The most frames that may wait to be handled. */
  readonly maxQueuedMessages: number;
}

const CLOSE: Readonly<
  Record<BrowserExtensionCloseReason, { readonly code: number; readonly reason: string }>
> = {
  daemon_stop: { code: 1001, reason: 'The daemon is stopping' },
  revoked: { code: 1008, reason: 'The extension was revoked' },
  replaced: { code: 1008, reason: 'The extension connected again' },
  protocol_error: { code: 1008, reason: 'The frame does not fit the extension contract' },
  slow_client: { code: 1013, reason: 'The extension is too slow' },
  no_pong: { code: 1001, reason: 'The extension stopped answering' },
  client_closed: { code: 1000, reason: 'Closed' },
};

/** Close codes that say the client broke the protocol (RFC 6455): protocol, data, policy, size. */
const PROTOCOL_CLOSE_CODES = new Set([1002, 1003, 1007, 1008, 1009]);

export class ExtensionSocket implements ExtensionLink {
  readonly deviceId: string;
  readonly label: string;
  readonly #options: ExtensionSocketOptions;
  readonly #session: DeviceSession;
  #ws: WSContext<WebSocket> | undefined;
  #raw: WebSocket | undefined;
  #timer: NodeJS.Timeout | undefined;
  #onStop: (() => void) | undefined;
  #onRevoked: (() => void) | undefined;
  #inbox: Promise<void> = Promise.resolve();
  #queued = 0;
  #closed = false;
  #attached = false;
  #reason: BrowserExtensionCloseReason | undefined;
  #ponged = true;

  constructor(options: ExtensionSocketOptions, session: DeviceSession, label: string) {
    this.#options = options;
    this.#session = session;
    this.deviceId = session.id;
    this.label = label;
  }

  events(): ApiSocketEvents {
    return {
      onOpen: (_event, ws) => {
        this.#open(ws);
      },
      onMessage: (event) => {
        const data: unknown = event.data;
        if (this.#queued >= this.#options.maxQueuedMessages) {
          if (!this.#closed && this.#reason === undefined) {
            this.#options.api.recordMessageRejected();
            this.close('protocol_error');
          }
          return;
        }
        this.#queued += 1;
        const done = (): void => {
          this.#queued -= 1;
        };
        this.#inbox = this.#inbox.then(() => this.#receive(data)).then(done, done);
      },
      onClose: (event) => {
        this.#closedBy(event.code);
      },
      onError: (event) => {
        this.#options.logger.warn(
          { err: (event as { error?: unknown }).error, deviceId: this.deviceId },
          'a browser extension socket failed',
        );
      },
    };
  }

  // ---- what the hub asks of the socket ----

  send(message: ExtensionServerMessage): void {
    const ws = this.#ws;
    if (this.#closed || ws?.readyState !== 1) {
      throw new Error('The extension socket is not open');
    }
    ws.send(JSON.stringify(message));
  }

  close(reason: BrowserExtensionCloseReason): void {
    if (this.#closed) return;
    this.#reason ??= reason;
    const close = CLOSE[reason];
    try {
      this.#ws?.close(close.code, close.reason);
    } catch (error) {
      this.#options.logger.warn({ err: error }, 'a browser extension socket could not be closed');
    }
  }

  // ---- life of the socket ----

  #open(ws: WSContext<WebSocket>): void {
    const { api, hub, heartbeatMs } = this.#options;
    this.#ws = ws;
    this.#raw = ws.raw;
    this.#raw?.on('pong', () => {
      this.#ponged = true;
    });
    const beat = setInterval(() => {
      if (!this.#ponged) {
        this.#reason ??= 'no_pong';
        this.#raw?.terminate();
        return;
      }
      this.#ponged = false;
      try {
        this.#raw?.ping();
      } catch (error) {
        this.#options.logger.warn({ err: error }, 'a browser extension ping failed');
      }
    }, heartbeatMs);
    beat.unref();
    this.#timer = beat;
    const revoked = (): void => {
      this.close('revoked');
    };
    if (this.#session.signal.aborted) revoked();
    else {
      this.#session.signal.addEventListener('abort', revoked, { once: true });
      this.#onRevoked = () => {
        this.#session.signal.removeEventListener('abort', revoked);
      };
    }
    const stop = (): void => {
      this.close('daemon_stop');
    };
    if (api.stopSignal.aborted) stop();
    else {
      api.stopSignal.addEventListener('abort', stop, { once: true });
      this.#onStop = () => {
        api.stopSignal.removeEventListener('abort', stop);
      };
    }
    if (this.#closed || this.#reason !== undefined) return;
    hub.attach(this);
    this.#attached = true;
    this.send({
      type: 'ready',
      version: EXTENSION_LINK_VERSION,
      daemonId: this.#options.daemonId,
      stopped: hub.stateOf(this.deviceId).stopped,
      maxFrameChars: this.#options.maxFrameChars,
    });
  }

  #closedBy(code: number): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    this.#onStop?.();
    this.#onRevoked?.();
    const reason: BrowserExtensionCloseReason =
      this.#reason ?? (PROTOCOL_CLOSE_CODES.has(code) ? 'protocol_error' : 'client_closed');
    if (code === 1009) this.#options.api.recordMessageRejected();
    if (this.#attached) this.#options.hub.detach(this, reason);
  }

  // ---- what the extension says ----

  async #receive(data: unknown): Promise<void> {
    await Promise.resolve();
    if (this.#closed || this.#reason !== undefined) return;
    if (typeof data !== 'string') {
      this.#refuse('The extension sends text frames only');
      return;
    }
    if (jsonDepthExceeds(data, this.#options.api.maxJsonDepth)) {
      this.#refuse('A frame is nested too deep');
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      this.#refuse('A frame is not JSON');
      return;
    }
    const parsed = ExtensionClientMessageSchema.safeParse(json);
    if (!parsed.success) {
      this.#refuse('A frame does not fit the extension contract');
      return;
    }
    try {
      this.#options.hub.receive(this, parsed.data);
    } catch (error) {
      this.#options.logger.error(
        { err: error, deviceId: this.deviceId },
        'a browser extension frame failed',
      );
    }
  }

  /** The protocol has no error frame: the frame is counted as rejected and the socket ends. */
  #refuse(why: string): void {
    this.#options.logger.warn({ deviceId: this.deviceId }, `${why}; the socket is closed`);
    this.#options.api.recordMessageRejected();
    this.close('protocol_error');
  }
}
