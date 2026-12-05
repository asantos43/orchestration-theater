// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import {
  BROWSER_CONTROL_HOLDERS,
  BROWSER_CONTROL_REASONS,
  BROWSER_SCREEN_MODES,
  BROWSER_SELECTOR_KINDS,
} from '../browser-screen-events.js';
import { ApiErrorBodySchema } from './errors.js';
import { CHAT_TICKET_PARAM, ChatTicketRequestSchema, ChatTicketSchema } from './chat.js';
import { ScenarioIdSchema } from './ids.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * The browser of the scenario on the screen of the Producer, over a WebSocket (architecture 5.19;
 * plan of Phase 12, P16). The page the agent works in (`browser_*` tools) is shown as a stream of
 * JPEG frames (the CDP screencast), and the Producer may take the control of it and drive it with
 * the mouse and the keyboard. [proposta] Every shape of this file is a proposal of the plan.
 *
 * - Authentication is the chat's: a one-use ticket (`POST /v1/browser-tickets`, same lifetime and
 *   cap) traded for the socket, never the token in a URL.
 * - The socket sends `state` first and no frame until the client sends `watch`: a tab that is not
 *   visible does not pay for a screencast. `unwatch` stops it. The screencast of a scenario is one,
 *   shared by every socket that watches it, and it ends with the last viewer.
 * - Backpressure: a frame is not sent to a socket that still holds the last one (it is dropped and
 *   counted), and a socket that falls far behind is closed.
 * - Control: the agent holds the page until the Producer sends `take`; then the agent's writes
 *   (`open`, `click`, `fill`, `press_key`) are refused (or wait, `browser.control.agent_while_producer`)
 *   and the Producer's `mouse`, `key`, `text` and `navigate` are applied. `release`, a silence of
 *   `browser.control.idle_release_ms` or the last socket going away gives it back. The agent's
 *   reads and screenshots go on while the Producer holds the page.
 * - The coordinates of `mouse` are in the CSS pixels of the page, the `width` and `height` of the
 *   last `frame`.
 * - Indicating (P16 part 2): `inspect` asks which element is at a point WITHOUT sending a click to
 *   the page, and `element` answers. With `pick: false` it is the hover of the "Indicar" mode (the
 *   web draws the box); with `pick: true` the Producer chose it, and the daemon says so in a
 *   `browser.annotation.added` event. It does not need the control of the page, only the screen
 *   being on and the page open. The value of a password field never comes in `element`.
 */

/** How long a browser ticket lives, in milliseconds (the same as the chat's). */
export const BROWSER_TICKET_TTL_MS = 30_000;

/** The longest `text` of one frame, in characters; the longest URL of `navigate`. [proposta] */
export const BROWSER_TEXT_MAX = 8 * 1024;
export const BROWSER_NAVIGATE_URL_MAX = 4096;

const Coordinate = z.number().min(0).max(100_000);
const Delta = z.number().min(-100_000).max(100_000);
const Key = z.string().min(1).max(32);

/** The longest text and HTML of an indicated element, the ceilings of `browser.indicate.*`. [proposta] */
export const BROWSER_ELEMENT_TEXT_MAX = 2000;
export const BROWSER_ELEMENT_HTML_MAX = 8000;

/** The page, as the Producer is shown it. `url` is the one of the page, with a `file:` URL as typed. */
export const BrowserScreenPageSchema = z.strictObject({
  url: z.string().max(4096),
  title: z.string().max(500),
});
export type BrowserScreenPage = z.infer<typeof BrowserScreenPageSchema>;

/**
 * The element at a point of the page (Phase 12, P16 part 2), as the daemon cut and checked it.
 * `selector` is the stable one (role plus accessible name, then `data-testid`, then CSS); `box` is in
 * the CSS pixels of the frame. `sensitive` elements (a password field) have `text` and `html` empty.
 */
export const BrowserElementSchema = z.strictObject({
  selector: z.string().min(1).max(1024),
  selectorKind: z.enum(BROWSER_SELECTOR_KINDS),
  tag: z.string().min(1).max(32),
  role: z.string().max(64).optional(),
  name: z.string().max(500).optional(),
  text: z.string().max(BROWSER_ELEMENT_TEXT_MAX),
  html: z.string().max(BROWSER_ELEMENT_HTML_MAX),
  box: z.strictObject({
    x: z.number().min(-100_000).max(100_000),
    y: z.number().min(-100_000).max(100_000),
    width: z.number().min(0).max(100_000),
    height: z.number().min(0).max(100_000),
  }),
  sensitive: z.boolean(),
});
export type BrowserElement = z.infer<typeof BrowserElementSchema>;

/** What the client sends. */
export const BrowserClientMessageSchema = z.discriminatedUnion('type', [
  /** Starts the frames (`started` answers, then `frame`s). Idempotent. */
  z.strictObject({ type: z.literal('watch') }),
  /** Stops the frames of this socket. The control, if held, stays. */
  z.strictObject({ type: z.literal('unwatch') }),
  /** Takes the control of the page; `control` answers. */
  z.strictObject({ type: z.literal('take') }),
  /** Gives the control back to the agent. */
  z.strictObject({ type: z.literal('release') }),
  z.strictObject({
    type: z.literal('mouse'),
    action: z.enum(['move', 'down', 'up', 'wheel']),
    x: Coordinate,
    y: Coordinate,
    button: z.enum(['left', 'middle', 'right']).optional(),
    clickCount: z.int().min(1).max(3).optional(),
    deltaX: Delta.optional(),
    deltaY: Delta.optional(),
  }),
  /** A key as `KeyboardEvent.key` names it. */
  z.strictObject({ type: z.literal('key'), action: z.enum(['down', 'up']), key: Key }),
  /** Text inserted as a paste does. */
  z.strictObject({ type: z.literal('text'), text: z.string().min(1).max(BROWSER_TEXT_MAX) }),
  /** The Producer typed an address; `page` answers when it loaded. Only `http` and `https`. */
  z.strictObject({
    type: z.literal('navigate'),
    url: z.string().min(1).max(BROWSER_NAVIGATE_URL_MAX),
  }),
  /**
   * Which element is at (`x`, `y`), in the CSS pixels of the last `frame`; `element` answers with the
   * same `ref`. `pick: true` is the Producer's choice (it makes a `browser.annotation.added` event).
   */
  z.strictObject({
    type: z.literal('inspect'),
    ref: z.int().min(0).max(2_147_483_647),
    x: Coordinate,
    y: Coordinate,
    pick: z.boolean(),
  }),
]);
export type BrowserClientMessage = z.infer<typeof BrowserClientMessageSchema>;

/** What the daemon sends. */
export const BrowserServerMessageSchema = z.discriminatedUnion('type', [
  /** The first frame of a socket, and again whenever the screen's settings or the page's existence change. */
  z.strictObject({
    type: z.literal('state'),
    scenarioId: ScenarioIdSchema,
    /** `browser.screen`: `off` never gets this far (the socket is refused), so `view` or `control`. */
    mode: z.enum(BROWSER_SCREEN_MODES),
    control: z.enum(BROWSER_CONTROL_HOLDERS),
    /** `null` while the scenario has no page (the agent has not opened one). */
    page: BrowserScreenPageSchema.nullable(),
    /** Whether the adapter can show the screen. */
    available: z.boolean(),
  }),
  /** The answer to `watch`: the frames follow. */
  z.strictObject({
    type: z.literal('started'),
    quality: z.int().min(1).max(100),
    everyNthFrame: z.int().min(1),
    maxWidth: z.int().min(1),
    maxHeight: z.int().min(1),
  }),
  /** The answer to `unwatch`, or the end of the screencast (the page went away). */
  z.strictObject({ type: z.literal('stopped'), reason: z.string().min(1).max(64) }),
  /** One frame: `seq` counts the frames of this socket; `data` is the JPEG in base64. */
  z.strictObject({
    type: z.literal('frame'),
    seq: z.int().min(0),
    width: z.int().min(1),
    height: z.int().min(1),
    mimeType: z.literal('image/jpeg'),
    data: z.string(),
  }),
  /** The page changed (an address, a title): sent on a change, checked about once a second. */
  z.strictObject({ type: z.literal('page'), page: BrowserScreenPageSchema.nullable() }),
  /** Who holds the page: the answer to `take` and `release`, and the news of a change made by another cause. */
  z.strictObject({
    type: z.literal('control'),
    holder: z.enum(BROWSER_CONTROL_HOLDERS),
    reason: z.enum(BROWSER_CONTROL_REASONS),
  }),
  /**
   * The answer to `inspect`. `element` is `null` when nothing is at the point. `url` and `title`
   * are the page's, for the indication the client makes of a `pick`.
   */
  z.strictObject({
    type: z.literal('element'),
    ref: z.int().min(0).max(2_147_483_647),
    pick: z.boolean(),
    element: BrowserElementSchema.nullable(),
    page: BrowserScreenPageSchema,
  }),
  /** A frame of the client the screen refused, or a failure of the socket. */
  z.strictObject({
    type: z.literal('error'),
    error: ApiErrorBodySchema,
    /** The `type` of the message that failed. */
    request: z.string().min(1).max(32).optional(),
  }),
]);
export type BrowserServerMessage = z.infer<typeof BrowserServerMessageSchema>;

/** The `type`s a frame may have, per direction. */
export const BROWSER_CLIENT_MESSAGE_TYPES = BrowserClientMessageSchema.options.map(
  (option) => option.shape.type.value,
);
export const BROWSER_SERVER_MESSAGE_TYPES = BrowserServerMessageSchema.options.map(
  (option) => option.shape.type.value,
);

/** A ticket for the browser socket: the shape and the rules of the chat's. */
export const BrowserTicketRequestSchema = ChatTicketRequestSchema;
export const BrowserTicketSchema = ChatTicketSchema;
export type BrowserTicket = z.infer<typeof BrowserTicketSchema>;

export const createBrowserTicket = defineRoute({
  id: 'createBrowserTicket',
  scope: 'operate',
  method: 'POST',
  path: '/v1/browser-tickets',
  summary: 'One-use ticket to open the browser screen socket of a scenario (valid for 30 s)',
  body: BrowserTicketRequestSchema,
  response: BrowserTicketSchema,
  errors: ['not_found', 'forbidden', 'recovering'],
});

/**
 * The two unions go into the route as plain `ZodType`s of their messages. The route table of the
 * API (`API_ROUTES`) is compared with `AnyApiRoute` as a whole, and handing it the discriminated
 * unions as they are made the typed lint of `registry.ts` take 6 GB of memory instead of 1.5 GB
 * (measured with `eslint packages/protocol/src/api/registry.ts`, Linux, 2026-12-04 [V]), which
 * broke the `static` job of the CI by running out of the 8 GB heap.
 */
const BrowserServerMessageForRoute: z.ZodType<BrowserServerMessage> = BrowserServerMessageSchema;
const BrowserClientMessageForRoute: z.ZodType<BrowserClientMessage> = BrowserClientMessageSchema;

export const openBrowserSocket = defineRoute({
  id: 'openBrowserSocket',
  scope: 'operate',
  method: 'GET',
  path: '/v1/scenarios/:id/browser',
  kind: 'websocket',
  summary:
    'WebSocket of the browser screen of a scenario (frames and control); authenticated by a ticket',
  params: z.strictObject({ id: ScenarioIdSchema }),
  query: z.strictObject({ [CHAT_TICKET_PARAM]: ChatTicketSchema.shape.ticket }),
  response: BrowserServerMessageForRoute,
  clientMessage: BrowserClientMessageForRoute,
  errors: ['not_found', 'forbidden', 'unavailable'],
});

export const BROWSER_ROUTES = defineRoutes(createBrowserTicket, openBrowserSocket);
