// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import { BROWSER_EXTENSION_STOP_SOURCES } from '../browser-extension-events.js';
import { CHAT_TICKET_PARAM, ChatTicketSchema } from './chat.js';
import { PairCodeDigitsSchema, DeviceNameSchema, RawDeviceNameSchema } from './pairing.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The browser extension of the Producer (architecture 5.19; plan of Phase 12, P17 part a): a
 * Manifest V3 extension for Chromium (Opera first) that lets the agent work in the Producer's own
 * browser. It pairs with the daemon like a device (P18a: a code of six digits for a token), opens a
 * WebSocket on the local API and answers the daemon's commands with `chrome.debugger`. [proposta]
 * Every shape of this file is a proposal of the plan.
 *
 * - The extension talks to the loopback only (`127.0.0.1` or `localhost` on the API port), with the
 *   `Origin` of an extension (`chrome-extension://<id>`), which a page of the web cannot forge.
 *   The routes that pair, make a ticket and open the socket are the only ones that take it; the
 *   owner's routes (a code, the list, the revocation) answer to the owner token, like the pairing's.
 * - Authentication is the device token of the extension (`Authorization: Bearer`) to ask for a
 *   one-use ticket, and the ticket (not the token, never in a URL) to open the socket.
 * - P21b (N439): before the token leaves the extension, the daemon proves it is the one that paired
 *   it. The extension sends a nonce and its device id (`challenge`, no token); the daemon answers
 *   its id and `HMAC-SHA256(key, nonce || daemonId)`, with the key it made at the pairing; the
 *   extension compares in constant time and only then asks for the ticket. A process that took the
 *   port of the daemon does not know the key, so it never gets the token.
 * - The page is untrusted data, so is the extension: every frame the extension sends is checked
 *   against these schemas, and the answer to a command is checked again by the command's own schema.
 */

/** How long an extension ticket lives, in milliseconds (the same as the chat's). */
export const EXTENSION_TICKET_TTL_MS = 30_000;

/** The version of the frames of the link; `hello` carries the extension's, `ready` the daemon's. */
export const EXTENSION_LINK_VERSION = 1;

/**
 * Which tabs the agent may drive (`browser.tabs`): `group` only the tab group named after the
 * scenario (the extension creates it); `any` also the tabs the Producer shares with the agent.
 */
export const EXTENSION_TAB_MODES = ['group', 'any'] as const;
export type ExtensionTabMode = (typeof EXTENSION_TAB_MODES)[number];

/** The most characters of one `part` frame: well under the 1 MiB a socket of the API takes. */
export const EXTENSION_PART_MAX_CHARS = 400_000;

const Id = z.int().min(1).max(2_147_483_647);
const ScenarioKey = z.string().min(1).max(256);
const Text = (max: number) => z.string().max(max);

/** The tab as the extension tells it: where it is, nothing of its content. */
export const ExtensionTabInfoSchema = z.strictObject({
  url: Text(4096),
  title: Text(500),
});
export type ExtensionTabInfo = z.infer<typeof ExtensionTabInfoSchema>;

/** What the daemon sends. */
export const ExtensionServerMessageSchema = z.discriminatedUnion('type', [
  /** The first frame: the link's version, the daemon, and whether the Producer has stopped the agent. */
  z.strictObject({
    type: z.literal('ready'),
    version: z.literal(EXTENSION_LINK_VERSION),
    daemonId: z.string().min(1).max(64),
    stopped: z.boolean(),
    /**
     * `browser.extension.max_frame` (N438): the most characters of base64 a mirror frame may have.
     * Without it the extension keeps its own default (700000).
     */
    maxFrameChars: z.int().min(1024).max(1_000_000).optional(),
  }),
  /** Finds or makes the tab of the scenario (in its group) and attaches the debugger to it. */
  z.strictObject({
    type: z.literal('ensure_tab'),
    id: Id,
    scenarioId: ScenarioKey,
    tabs: z.enum(EXTENSION_TAB_MODES),
    /** Whether the guard must see every request of the tab (`Fetch.enable`). */
    guard: z.boolean(),
  }),
  /** One CDP command on the tab of the scenario. */
  z.strictObject({
    type: z.literal('cdp'),
    id: Id,
    scenarioId: ScenarioKey,
    method: z.string().regex(/^[A-Z][A-Za-z]+\.[a-z][A-Za-z]+$/),
    params: z.record(z.string(), z.unknown()),
  }),
  /** Where the tab is, without making one. */
  z.strictObject({ type: z.literal('tab_info'), id: Id, scenarioId: ScenarioKey }),
  /** Ends the agent's hold of the tab: detaches the debugger and, for a tab the extension made, closes it. */
  z.strictObject({ type: z.literal('close_tab'), id: Id, scenarioId: ScenarioKey }),
]);
export type ExtensionServerMessage = z.infer<typeof ExtensionServerMessageSchema>;

/** Why a command failed on the extension's side. */
export const EXTENSION_FAILURE_CODES = [
  'no_tab',
  'stopped',
  'detached',
  'cdp_error',
  'tab_lost',
  'denied',
] as const;
export type ExtensionFailureCode = (typeof EXTENSION_FAILURE_CODES)[number];

/** What the extension sends. */
export const ExtensionClientMessageSchema = z.discriminatedUnion('type', [
  /** The first frame of the extension. */
  z.strictObject({
    type: z.literal('hello'),
    version: z.literal(EXTENSION_LINK_VERSION),
    browser: Text(64),
    extensionVersion: Text(32),
    /** Whether the Producer had stopped the agent before this connection (the extension remembers it). */
    stopped: z.boolean(),
  }),
  /** The answer to a command that worked. What `result` holds is checked by the command's schema. */
  z.strictObject({ type: z.literal('result'), id: Id, result: z.unknown() }),
  /**
   * One piece of the answer to a command whose `result` is too big for one frame (a screenshot, the
   * tree of a large page): the pieces, in order, are the JSON text of the `result` of the command.
   * The daemon puts them together and checks the whole against the command's schema.
   */
  z.strictObject({
    type: z.literal('part'),
    id: Id,
    index: z.int().min(0).max(4095),
    count: z.int().min(2).max(4096),
    data: Text(EXTENSION_PART_MAX_CHARS),
  }),
  /** The answer to a command that did not. `message` is data from a page's browser: shown, never trusted. */
  z.strictObject({
    type: z.literal('failure'),
    id: Id,
    code: z.enum(EXTENSION_FAILURE_CODES),
    message: Text(500),
  }),
  /**
   * A CDP event the daemon asked for: `Fetch.requestPaused` (the guard) and, since P17b,
   * `Page.screencastFrame` (the mirror of the tab) and the extension's own `OTheater.picked` (the
   * Producer clicked an element in the tab in indicate mode) and `OTheater.frameDropped`.
   */
  z.strictObject({
    type: z.literal('event'),
    scenarioId: ScenarioKey,
    method: z.string().regex(/^[A-Z][A-Za-z]+\.[a-z][A-Za-z]+$/),
    params: z.record(z.string(), z.unknown()),
  }),
  /** The Producer pressed "Parar" or the shortcut: the agent loses the tabs at once. */
  z.strictObject({ type: z.literal('stop'), source: z.enum(BROWSER_EXTENSION_STOP_SOURCES) }),
  /** The Producer gave the tabs back to the agent. */
  z.strictObject({ type: z.literal('resume') }),
  /** The Producer touched the tab of a scenario (it was brought to the front, or navigated by hand). */
  z.strictObject({ type: z.literal('touch'), scenarioId: ScenarioKey }),
  /** The debugger left the tab (the Producer closed the infobar or opened DevTools). */
  z.strictObject({ type: z.literal('detached'), scenarioId: ScenarioKey, reason: Text(64) }),
  /** The tab of the scenario was closed by the Producer. */
  z.strictObject({ type: z.literal('tab_closed'), scenarioId: ScenarioKey }),
]);
export type ExtensionClientMessage = z.infer<typeof ExtensionClientMessageSchema>;

/**
 * The `type`s of a frame, per direction. Written out (not derived from `.options`: that derivation
 * made the typed lint of this package pass 12 GB of heap); a test compares them with the schemas.
 */
export const EXTENSION_SERVER_MESSAGE_TYPES = [
  'ready',
  'ensure_tab',
  'cdp',
  'tab_info',
  'close_tab',
] as const satisfies readonly ExtensionServerMessage['type'][];
export const EXTENSION_CLIENT_MESSAGE_TYPES = [
  'hello',
  'result',
  'part',
  'failure',
  'event',
  'stop',
  'resume',
  'touch',
  'detached',
  'tab_closed',
] as const satisfies readonly ExtensionClientMessage['type'][];

// ---- the answers the daemon accepts to its commands (the page and the extension are untrusted) ----

/** `ensure_tab` and `tab_info`. `info` is `null` for `tab_info` when the scenario has no tab. */
export const ExtensionEnsuredTabSchema = ExtensionTabInfoSchema;
export const ExtensionTabInfoResultSchema = ExtensionTabInfoSchema.nullable();

/** `close_tab`. */
export const ExtensionClosedTabSchema = z.strictObject({ closed: z.boolean() });

// ---- routes ----

/** The body of `POST /v1/extension/pair`: the code the person typed in the popup, and a name. */
export const ExtensionPairRequestSchema = z.strictObject({
  code: PairCodeDigitsSchema,
  /** Cleaned by `cleanPairName` before it is used (P21c, A9). */
  name: RawDeviceNameSchema,
});
export type ExtensionPairRequest = z.infer<typeof ExtensionPairRequestSchema>;

/**
 * The secret key of the challenge (P21b, N439): 32 random bytes in 64 hex characters, made by the
 * daemon at the pairing and kept (in clear, because an HMAC needs it) only for that one extension's
 * device. It never travels again.
 */
export const ExtensionChallengeKeySchema = z.string().regex(/^[0-9a-f]{64}$/);

/** A nonce of the challenge: 32 random bytes in 43 characters of base64url, so its size is fixed. */
export const ExtensionChallengeNonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** The answer of the daemon to a challenge: HMAC-SHA256, in 64 hex characters. */
export const ExtensionChallengeProofSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const ExtensionPairedSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  token: z.string().min(16).max(256),
  daemonId: z.string().min(1).max(64),
  /** P21b: the key the extension keeps to check, later, that it talks to this daemon. */
  key: ExtensionChallengeKeySchema,
});
export type ExtensionPaired = z.infer<typeof ExtensionPairedSchema>;

export const pairExtension = defineRoute({
  id: 'pairExtension',
  scope: 'owner', // [proposta] loopback only; no device exists there
  method: 'POST',
  path: '/v1/extension/pair',
  summary: 'Trade the code of six digits for the token of an extension; needs no token',
  body: ExtensionPairRequestSchema,
  response: ExtensionPairedSchema,
  errors: ['unauthorized', 'conflict', 'forbidden', 'rate_limited'],
});

/** The body of `POST /v1/extension/challenge`: who is asking, and a nonce the extension just made. */
export const ExtensionChallengeRequestSchema = z.strictObject({
  deviceId: z.string().min(1).max(64),
  nonce: ExtensionChallengeNonceSchema,
});
export type ExtensionChallengeRequest = z.infer<typeof ExtensionChallengeRequestSchema>;

export const ExtensionChallengeAnswerSchema = z.strictObject({
  daemonId: z.string().min(1).max(64),
  /** `HMAC-SHA256(key, nonce || daemonId)` in hex; the nonce has a fixed size, so the join is not ambiguous. */
  hmac: ExtensionChallengeProofSchema,
});
export type ExtensionChallengeAnswer = z.infer<typeof ExtensionChallengeAnswerSchema>;

export const challengeExtension = defineRoute({
  id: 'challengeExtension',
  scope: 'owner', // [proposta] loopback only; no device exists there
  method: 'POST',
  path: '/v1/extension/challenge',
  summary:
    'The daemon proves it holds the key of the extension (HMAC over a nonce) before the extension sends its token; takes no token',
  body: ExtensionChallengeRequestSchema,
  response: ExtensionChallengeAnswerSchema,
  errors: ['unauthorized', 'forbidden'],
});

export const createExtensionTicket = defineRoute({
  id: 'createExtensionTicket',
  scope: 'owner', // [proposta] loopback only; no device exists there
  method: 'POST',
  path: '/v1/extension/tickets',
  summary:
    'One-use ticket to open the extension socket (valid for 30 s); takes the token of the extension',
  response: ChatTicketSchema,
  errors: ['unauthorized', 'forbidden', 'unavailable'],
});

/**
 * The two unions go into the route as plain `ZodType`s of their messages, as the browser screen's
 * do (see `browser.ts`): the typed lint of `registry.ts` runs out of memory with them as they are.
 */
const ExtensionServerMessageForRoute: z.ZodType<ExtensionServerMessage> =
  ExtensionServerMessageSchema;
const ExtensionClientMessageForRoute: z.ZodType<ExtensionClientMessage> =
  ExtensionClientMessageSchema;

export const openExtensionSocket = defineRoute({
  id: 'openExtensionSocket',
  scope: 'owner', // [proposta] loopback only; no device exists there
  method: 'GET',
  path: '/v1/extension/socket',
  kind: 'websocket',
  summary: 'WebSocket of the browser extension (commands and answers); authenticated by a ticket',
  query: z.strictObject({ [CHAT_TICKET_PARAM]: ChatTicketSchema.shape.ticket }),
  response: ExtensionServerMessageForRoute,
  clientMessage: ExtensionClientMessageForRoute,
  errors: ['forbidden', 'unavailable'],
});

/** What `POST /v1/extension/pair-codes` answers: the owner's code for the popup. */
export const ExtensionPairCodeSchema = z.strictObject({
  code: PairCodeDigitsSchema,
  /** Milliseconds the code is good for, from the answer. */
  expiresInMs: z.int().min(1),
  /** The address the popup must be given (the loopback address of the API). */
  url: z.string().min(1).max(512),
});
export type ExtensionPairCode = z.infer<typeof ExtensionPairCodeSchema>;

export const createExtensionPairCode = defineRoute({
  id: 'createExtensionPairCode',
  scope: 'owner',
  method: 'POST',
  path: '/v1/extension/pair-codes',
  summary: 'Code of six digits to pair the browser extension (owner token only)',
  response: ExtensionPairCodeSchema,
  errors: ['not_found'],
});

export const ExtensionDeviceSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: DeviceNameSchema,
  createdAt: z.int().min(0),
  lastSeenAt: z.int().min(0).nullable(),
  /** Whether its socket is open now. */
  connected: z.boolean(),
  /** Whether the Producer has stopped the agent through this extension. */
  stopped: z.boolean(),
});
export type ExtensionDevice = z.infer<typeof ExtensionDeviceSchema>;

export const ExtensionDeviceListSchema = z.strictObject({
  devices: z.array(ExtensionDeviceSchema),
  /** How many extensions are connected now. */
  connected: z.int().min(0),
});
export type ExtensionDeviceList = z.infer<typeof ExtensionDeviceListSchema>;

export const listExtensionDevices = defineRoute({
  id: 'listExtensionDevices',
  scope: 'owner',
  method: 'GET',
  path: '/v1/extension/devices',
  summary: 'The paired browser extensions and which are connected (owner token only)',
  response: ExtensionDeviceListSchema,
  errors: ['not_found'],
});

export const revokeExtensionDevice = defineRoute({
  id: 'revokeExtensionDevice',
  scope: 'owner',
  method: 'DELETE',
  path: '/v1/extension/devices/:id',
  summary: 'Revoke an extension: its token stops working and its socket closes',
  params: z.strictObject({ id: z.string().min(1).max(64) }),
  response: z.strictObject({ revoked: z.literal(true) }),
  errors: ['not_found'],
});

export const EXTENSION_ROUTES = defineRoutes(
  pairExtension,
  challengeExtension,
  createExtensionTicket,
  openExtensionSocket,
  createExtensionPairCode,
  listExtensionDevices,
  revokeExtensionDevice,
);
