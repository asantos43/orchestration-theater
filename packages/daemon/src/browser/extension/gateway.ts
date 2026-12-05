// SPDX-License-Identifier: MPL-2.0
import { randomBytes } from 'node:crypto';
import {
  EXTENSION_TICKET_TTL_MS,
  ExtensionPairedSchema,
  type ApiPairRejectReason,
  type BrowserExtensionRefusalReason,
} from '@otheater/protocol';
import { ApiFailure, type ApiHandlers } from '../../api/handlers.js';
import type { DeviceSession, DeviceStore } from '../../api/remote/devices.js';
import { requirePairName } from '../../api/pair-name.js';
import type { PairThrottle } from '../../api/pair-throttle.js';
import type { PairCodes } from '../../api/remote/pair-code.js';
import type { ApiServer, ExtensionHooks } from '../../api/server.js';
import type { Logger } from '../../logger.js';
import type { SituationSink } from '../../situations.js';
import type { ExtensionHub, ExtensionSettings } from './hub.js';
import { ChallengePasses, challengeProof } from './challenge.js';
import { ExtensionSocket } from './socket.js';

/**
 * The API side of the browser extension (Phase 12, P17 part a). [proposta] Three routes are the ones
 * the extension calls before it has anything: the pairing (a code of six digits for a token), the
 * ticket (the token for a one-use ticket) and the socket (the ticket for a WebSocket). They are let
 * through the guard of the API by `Host` and an extension `Origin` (`ExtensionHooks`), on the
 * loopback only, and each handler checks its own credential. The other three (a code, the list, the
 * revocation) are the owner's, and the guard asks the owner token for them like for any route.
 *
 * - The devices are kept in their own file (`api-extension-devices.json`), apart from the remote
 *   devices of P18a: a token of an extension opens the extension socket and nothing else, and a
 *   remote device's token never opens it.
 * - The token of the extension is sent in `Authorization` to ask for a ticket, and never in a URL.
 *   The ticket (32 random bytes, 30 s, one use) is the only thing that goes in the URL of the socket.
 * - The `Origin` (P21b, N439): a page of the web cannot forge the `chrome-extension://<id>` scheme,
 *   and the id is checked too. `browser.extension.allowed_ids` lists the ids that may call the routes;
 *   empty accepts any id at the pairing and pins it to the device (`originId`), whose token then works
 *   only from that id until it is paired again. [N] The id of the published extension is not fixed:
 *   an unpacked one has an id of the Producer's own, so there is no id to ship as the default.
 * - The challenge (P21b, N439): the daemon proves it holds the key of the pairing before the extension
 *   sends the token (`challengeExtension`, see `challenge.ts`); with `verify_daemon: challenge` it
 *   refuses the ticket of an extension that skipped it.
 */

const ORIGIN_PATTERN = /^chrome-extension:\/\/([a-z0-9]{1,64})$/;
const PAIR_PATH = '/v1/extension/pair';
const CHALLENGE_PATH = '/v1/extension/challenge';
const TICKET_PATH = '/v1/extension/tickets';
const SOCKET_PATH = '/v1/extension/socket';

interface TicketEntry {
  readonly session: DeviceSession;
  readonly originId: string | undefined;
  readonly expiresAt: number;
}

/** The id of an extension in an `Origin` (`chrome-extension://<id>`), or `undefined`. */
export function extensionIdOf(request: Request): string | undefined {
  const origin = request.headers.get('origin');
  return origin === null ? undefined : ORIGIN_PATTERN.exec(origin)?.[1];
}

/**
 * The one-use tickets of the extension socket. As the chat's, but tied to a device and not to a
 * scenario: the ticket keeps the session of the device that asked for it, and the socket closes when
 * that device is revoked.
 */
export class ExtensionTickets {
  readonly #entries = new Map<string, TicketEntry>();
  readonly #now: () => number;
  readonly #max: number;

  constructor(now: () => number, max: number) {
    this.#now = now;
    this.#max = max;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** `originId`: the extension that asked; the socket must come from the same one (P21b). */
  issue(session: DeviceSession, originId?: string): { ticket: string; expiresInMs: number } {
    this.#purge();
    if (this.#entries.size >= this.#max) {
      throw new ApiFailure('unavailable', 'Too many extension tickets are waiting', {
        details: { maxTickets: this.#max },
        headers: { 'retry-after': '1' },
      });
    }
    const ticket = randomBytes(32).toString('base64url');
    this.#entries.set(ticket, {
      session,
      originId,
      expiresAt: this.#now() + EXTENSION_TICKET_TTL_MS,
    });
    return { ticket, expiresInMs: EXTENSION_TICKET_TTL_MS };
  }

  /** The session of a ticket that is good (once: it is gone either way), or `undefined`. */
  take(ticket: string, originId?: string): DeviceSession | undefined {
    const entry = this.#entries.get(ticket);
    if (entry === undefined) return undefined;
    this.#entries.delete(ticket);
    if (this.#now() >= entry.expiresAt || entry.session.signal.aborted) return undefined;
    if (entry.originId !== undefined && entry.originId !== originId) return undefined;
    return entry.session;
  }

  clear(): void {
    this.#entries.clear();
  }

  #purge(): void {
    const now = this.#now();
    for (const [ticket, entry] of this.#entries) {
      if (entry.expiresAt > now) break;
      this.#entries.delete(ticket);
    }
  }
}

export interface ExtensionGatewayOptions {
  readonly hub: ExtensionHub;
  readonly devices: DeviceStore;
  readonly pairCodes: PairCodes;
  /** The limit by window of the redeems, shared with the device and the web (P21c, A5). */
  readonly pairThrottle?: PairThrottle;
  readonly daemonId: string;
  readonly settings: () => ExtensionSettings;
  /** `api.chat.max_queued_messages`. */
  readonly maxQueuedMessages: number;
  readonly situations: SituationSink;
  readonly logger: Logger;
  readonly now: () => number;
}

function bearerOf(request: Request): string | undefined {
  const header = request.headers.get('authorization');
  if (header === null) return undefined;
  const match = /^Bearer ([A-Za-z0-9_-]{16,256})$/.exec(header);
  return match?.[1];
}

export class ExtensionGateway implements ExtensionHooks {
  readonly hub: ExtensionHub;
  readonly devices: DeviceStore;
  readonly pairCodes: PairCodes;
  readonly tickets: ExtensionTickets;
  readonly passes: ChallengePasses;
  readonly #options: ExtensionGatewayOptions;
  #api: ApiServer | undefined;

  constructor(options: ExtensionGatewayOptions) {
    this.#options = options;
    this.passes = new ChallengePasses(options.now);
    this.hub = options.hub;
    this.devices = options.devices;
    this.pairCodes = options.pairCodes;
    this.tickets = new ExtensionTickets(
      options.now,
      Math.max(8, options.settings().max_sockets * 4),
    );
  }

  // ---- what the server asks (ExtensionHooks) ----

  isRequest(request: Request): boolean {
    const { pathname } = new URL(request.url);
    if (pathname === PAIR_PATH || pathname === CHALLENGE_PATH || pathname === TICKET_PATH) {
      return request.method === 'POST';
    }
    return pathname === SOCKET_PATH && request.method === 'GET';
  }

  /** An extension `Origin`, and its id in `browser.extension.allowed_ids` when that list is not empty. */
  allows(request: Request): boolean {
    const id = extensionIdOf(request);
    if (id === undefined) return false;
    const allowed = this.#options.settings().allowed_ids;
    return allowed.length === 0 || allowed.includes(id);
  }

  refused(request: Request): void {
    const { pathname } = new URL(request.url);
    const step =
      pathname === PAIR_PATH ? 'pair' : pathname === CHALLENGE_PATH ? 'challenge' : 'connect';
    // A scheme that is not an extension's is `bad_origin`; an extension the list leaves out, `bad_id`.
    this.#refused(extensionIdOf(request) === undefined ? 'bad_origin' : 'bad_id', step);
  }

  attach(api: ApiServer): void {
    this.#api = api;
    api.onTokenRotated(() => {
      // A ticket is made with a device token and not the owner's, but one tied to a past token has
      // no reason to outlive a rotation (the owner rotates to lock everything).
      this.tickets.clear();
      this.passes.clear();
    });
  }

  register(handlers: ApiHandlers): void {
    const { devices, pairCodes, hub, situations, logger, daemonId } = this.#options;
    handlers.register(
      'pairExtension',
      async ({ body, request }) => {
        const maxDevices = this.#options.settings().max_devices;
        // Cleaned, and the window checked, before the code is spent (P21c, A5 and A9).
        const name = requirePairName(body.name);
        this.#options.pairThrottle?.guard('extension');
        const outcome = pairCodes.redeem(body.code, () =>
          devices.size >= maxDevices ? 'devices_full' : undefined,
        );
        if (!outcome.ok) {
          if (outcome.reason !== 'devices_full') this.#options.pairThrottle?.failed();
          this.#refused(this.#pairReason(outcome.reason), 'pair');
          if (outcome.reason === 'devices_full') {
            throw new ApiFailure('conflict', 'The list of extensions is full', {
              details: { reason: outcome.reason, maxDevices },
            });
          }
          throw new ApiFailure('unauthorized', 'The code is not valid', {
            details: { reason: outcome.reason },
          });
        }
        // The key of the challenge (P21b): made here, shown once, kept for this device only.
        const key = randomBytes(32).toString('hex');
        const originId = extensionIdOf(request);
        const added = await devices.add(name, {
          key,
          ...(originId === undefined ? {} : { originId }),
        });
        situations.record('browser.extension.paired', {
          deviceId: added.id,
          label: name,
          devices: added.devices,
        });
        logger.info(
          { deviceId: added.id, devices: added.devices },
          'a browser extension was paired',
        );
        return new Response(
          JSON.stringify(
            ExtensionPairedSchema.parse({
              deviceId: added.id,
              token: added.token,
              daemonId,
              key,
            }),
          ),
          {
            status: 200,
            headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
          },
        );
      },
      { command: false },
    );
    handlers.register(
      'challengeExtension',
      ({ body, request }) => {
        const extras = devices.extrasOf(body.deviceId);
        if (extras?.key === undefined) {
          // No such device, or one paired before the challenge existed: nothing to prove with.
          this.#refused('bad_challenge', 'challenge');
          throw new ApiFailure('unauthorized', 'No challenge can be answered for this device', {
            details: { reason: 'bad_challenge' },
          });
        }
        this.#checkPinnedId(extras.originId, request, 'challenge');
        this.passes.mark(body.deviceId);
        return { daemonId, hmac: challengeProof(extras.key, body.nonce, daemonId) };
      },
      { command: false },
    );
    handlers.register(
      'createExtensionTicket',
      ({ request }) => {
        const token = bearerOf(request);
        const session = token === undefined ? undefined : devices.authenticate(token);
        if (session === undefined) {
          this.#refused('bad_token', 'connect');
          throw new ApiFailure('unauthorized', 'The extension token is not valid', {
            headers: { 'www-authenticate': 'Bearer realm="otheater-extension"' },
          });
        }
        this.#checkPinnedId(devices.extrasOf(session.id)?.originId, request, 'connect');
        // The proof comes first, then the token: a daemon that asks for it refuses an extension that
        // skipped it (one paired before P21b, or one that never did the challenge).
        if (
          this.#options.settings().verify_daemon === 'challenge' &&
          !this.passes.take(session.id)
        ) {
          this.#refused('no_challenge', 'connect');
          throw new ApiFailure('forbidden', 'The extension must check this daemon first', {
            details: { reason: 'no_challenge' },
          });
        }
        return this.tickets.issue(session, extensionIdOf(request));
      },
      { command: false },
    );
    handlers.register(
      'openExtensionSocket',
      ({ query, request, upgrade }) => {
        const api = this.#need();
        if (
          upgrade === undefined ||
          request.headers.get('upgrade')?.toLowerCase() !== 'websocket'
        ) {
          throw new ApiFailure('invalid_input', 'This route opens a WebSocket');
        }
        const session = this.tickets.take(query.ticket, extensionIdOf(request));
        if (session === undefined) {
          this.#refused('bad_token', 'connect');
          return api.rejectTicket(request);
        }
        const settings = this.#options.settings();
        if (hub.connectedCount >= settings.max_sockets && !hub.has(session.id)) {
          this.#refused('too_many', 'connect');
          throw new ApiFailure('unavailable', 'Too many extensions are connected', {
            details: { maxSockets: settings.max_sockets },
            headers: { 'retry-after': '1' },
          });
        }
        const label = devices.list().find((device) => device.id === session.id)?.name ?? '';
        const socket = new ExtensionSocket(
          {
            api,
            hub,
            logger,
            daemonId,
            heartbeatMs: settings.heartbeat,
            maxFrameChars: settings.max_frame,
            maxQueuedMessages: this.#options.maxQueuedMessages,
          },
          session,
          label,
        );
        return upgrade(socket.events());
      },
      { command: false },
    );
    handlers.register(
      'createExtensionPairCode',
      () => ({
        code: pairCodes.issue(),
        expiresInMs: pairCodes.ttlMs,
        url: this.#need().url,
      }),
      { command: false },
    );
    handlers.register(
      'listExtensionDevices',
      () => ({
        devices: devices.list().map((device) => ({ ...device, ...hub.stateOf(device.id) })),
        connected: hub.connectedCount,
      }),
      { command: false },
    );
    handlers.register(
      'revokeExtensionDevice',
      async ({ params }) => {
        if (!(await devices.revoke(params.id))) {
          throw new ApiFailure('not_found', 'No such extension');
        }
        hub.disconnect(params.id, 'revoked');
        hub.forgetDevice(params.id);
        logger.info(
          { deviceId: params.id, devices: devices.size },
          'a browser extension was revoked',
        );
        return { revoked: true as const };
      },
      { command: false },
    );
  }

  /** At stop: closes every socket and writes the dates of last use. */
  async stop(): Promise<void> {
    this.hub.closeAll();
    this.tickets.clear();
    this.passes.clear();
    await this.devices.flush();
  }

  #need(): ApiServer {
    if (this.#api === undefined) throw new ApiFailure('unavailable', 'The API is not ready');
    return this.#api;
  }

  /**
   * The id pinned at the pairing (`originId`) must be the `Origin` of this request: a token taken to
   * another extension, or a process that forges another id, is refused (403, `bad_id`). A device
   * paired before P21b has none pinned.
   */
  #checkPinnedId(
    pinned: string | undefined,
    request: Request,
    step: 'challenge' | 'connect',
  ): void {
    if (pinned === undefined || extensionIdOf(request) === pinned) return;
    this.#refused('bad_id', step);
    throw new ApiFailure('forbidden', 'The Origin is not the one this extension was paired from', {
      details: { reason: 'bad_id' },
    });
  }

  #pairReason(reason: ApiPairRejectReason): BrowserExtensionRefusalReason {
    switch (reason) {
      case 'too_many_attempts':
        return 'locked';
      case 'devices_full':
        return 'too_many';
      default:
        return 'bad_code';
    }
  }

  #refused(reason: BrowserExtensionRefusalReason, step: 'pair' | 'challenge' | 'connect'): void {
    this.#options.situations.record('browser.extension.refused', { reason, step });
    this.#options.logger.warn({ reason, step }, 'a browser extension request was refused');
  }
}
