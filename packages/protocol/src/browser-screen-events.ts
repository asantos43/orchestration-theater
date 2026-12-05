// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the `browser.screen.*` and `browser.control.*` events: the browser on the screen of
 * the Producer (architecture 5.19; plan of Phase 12, P16). They are registered in
 * `DAEMON_EVENT_TYPES` (events.ts) at `schemaVersion` 1. Every payload is a strict object.
 * [proposta] The names and the fields.
 *
 * No event carries a frame, a URL the Producer typed or a key: only the scenario, sizes, counts
 * and the reason. What the agent did in the browser stays in `browser.action`; a write the agent
 * was refused because the Producer was in control is a `browser.refused` with the code
 * `producer_in_control`.
 */

const id = z.string().min(1).max(256);

/** Who holds the mouse and the keyboard of the page: the agent (default) or the Producer. */
export const BROWSER_CONTROL_HOLDERS = ['agent', 'producer'] as const;
export type BrowserControlHolder = (typeof BROWSER_CONTROL_HOLDERS)[number];

/**
 * `browser.screen` (config): `off` shows nothing; `view` shows the page and the Producer cannot
 * touch it; `control` (default) also lets the Producer take control.
 */
export const BROWSER_SCREEN_MODES = ['off', 'view', 'control'] as const;
export type BrowserScreenMode = (typeof BROWSER_SCREEN_MODES)[number];

/** `browser.screen.started`: the first viewer of a scenario began to watch; the screencast runs. */
export const BrowserScreenStartedPayloadSchema = z.strictObject({
  scenarioId: id,
  quality: z.int().min(1).max(100),
  everyNthFrame: z.int().min(1),
  maxWidth: z.int().min(1),
  maxHeight: z.int().min(1),
});

/**
 * Why a screencast ended. `viewers_left`: the last viewer went; `scenario_ended`: the page of the
 * scenario was closed (idle sweep, end of the scenario); `no_page`: the browser lost the page;
 * `daemon_stop`: the daemon is stopping; `failed`: the browser could not keep it.
 */
export const BROWSER_SCREEN_STOP_REASONS = [
  'viewers_left',
  'scenario_ended',
  'no_page',
  'daemon_stop',
  'failed',
] as const;

/**
 * `browser.screen.stopped`: the screencast of a scenario ended. `frames` and `bytes` are what was
 * sent to the viewers, `droppedFrames` what was painted and not sent because every viewer was
 * still busy with the last one.
 */
export const BrowserScreenStoppedPayloadSchema = z.strictObject({
  scenarioId: id,
  reason: z.enum(BROWSER_SCREEN_STOP_REASONS),
  frames: z.int().min(0),
  bytes: z.int().min(0),
  droppedFrames: z.int().min(0),
  durationMs: z.int().min(0),
});

/**
 * Why the control changed hands. `taken` and `released`: the Producer asked; `idle`: the Producer
 * sent nothing for `browser.control.idle_release_ms`; `socket_closed`: the last socket of the
 * Producer went away; `scenario_ended`: the page was closed; `daemon_stop`.
 */
export const BROWSER_CONTROL_REASONS = [
  'taken',
  'released',
  'idle',
  'socket_closed',
  'scenario_ended',
  'daemon_stop',
] as const;

/** `browser.control.changed`: who holds the page changed. */
export const BrowserControlChangedPayloadSchema = z.strictObject({
  scenarioId: id,
  holder: z.enum(BROWSER_CONTROL_HOLDERS),
  previous: z.enum(BROWSER_CONTROL_HOLDERS),
  reason: z.enum(BROWSER_CONTROL_REASONS),
});

/**
 * Why the screen refused something. `screen_off`: `browser.screen` is `off`; `view_only`: it is
 * `view` and the Producer asked for control or sent input; `no_page`: the scenario has no page
 * yet; `unsupported`: the adapter has no screen; `agent_busy`: an action of the agent is running,
 * try again; `not_in_control`: input from a Producer who does not hold the control; `too_many`:
 * the scenario has `browser.screen.max_viewers` viewers; `bad_input`: the frame did not fit the
 * contract or the browser did not know the key; `blocked`: a rule of `browser.*` refused the
 * address the Producer typed; `indicate_off`: `browser.indicate.mode` is `off`.
 */
export const BROWSER_SCREEN_DENIAL_REASONS = [
  'screen_off',
  'view_only',
  'no_page',
  'unsupported',
  'agent_busy',
  'not_in_control',
  'too_many',
  'bad_input',
  'blocked',
  'indicate_off',
] as const;
export type BrowserScreenDenialReason = (typeof BROWSER_SCREEN_DENIAL_REASONS)[number];

/** `browser.screen.denied`: the screen refused a request of the Producer. */
export const BrowserScreenDeniedPayloadSchema = z.strictObject({
  scenarioId: id,
  reason: z.enum(BROWSER_SCREEN_DENIAL_REASONS),
  /** The message the Producer sent (`watch`, `take`, `mouse`, `key`, `text`, `navigate`, `inspect`). */
  request: z.string().min(1).max(32),
});

/**
 * What the screen lost. `frames_dropped`: frames were not sent because the viewers were behind
 * (said once per screencast); `slow_client`: a viewer fell behind and its socket was closed;
 * `page_lost`: the page of the scenario went away under the screencast.
 */
export const BROWSER_SCREEN_DEGRADED_REASONS = [
  'frames_dropped',
  'slow_client',
  'page_lost',
] as const;

/** `browser.screen.degraded`: the screen works with less than was asked for. */
export const BrowserScreenDegradedPayloadSchema = z.strictObject({
  scenarioId: id,
  reason: z.enum(BROWSER_SCREEN_DEGRADED_REASONS),
});

/** Why a browser WebSocket ended (the words of `terminal.socket_closed`). */
export const BROWSER_SOCKET_CLOSE_REASONS = [
  'daemon_stop',
  'token_rotated',
  'session_ended',
  'no_pong',
  'client_closed',
  'protocol_error',
  'slow_client',
] as const;

/** `browser.screen.socket_closed`: a browser WebSocket ended. `code` is the close code, or `null`. */
export const BrowserScreenSocketClosedPayloadSchema = z.strictObject({
  scenarioId: id,
  reason: z.enum(BROWSER_SOCKET_CLOSE_REASONS),
  code: z.int().min(1000).max(4999).nullable(),
});

/** What the Producer indicated on the screen. Only `web_element` exists today. [proposta] */
export const BROWSER_ANNOTATION_KINDS = ['web_element'] as const;

/** How the selector of the element was made (the same words of `BrowserSelectorKind`). */
export const BROWSER_SELECTOR_KINDS = ['role', 'testid', 'css'] as const;

/**
 * `browser.annotation.added`: the Producer picked an element on the screen of the scenario with
 * the "Indicar" mode, and the daemon resolved it (Phase 12, P16 part 2). [proposta]
 *
 * It carries NO selector, name, text or HTML of the element, only the host of the page, how the
 * selector was made, the tag, the role, how many characters of text were read and whether the
 * element was `sensitive` (a password field: its value never leaves the browser). The element
 * itself goes to the Producer's socket and, if the Producer sends it, to the chat as an indication.
 * `ref` is the number the client gave the request.
 */
export const BrowserAnnotationAddedPayloadSchema = z.strictObject({
  scenarioId: id,
  kind: z.enum(BROWSER_ANNOTATION_KINDS),
  host: z.string().max(512),
  selectorKind: z.enum(BROWSER_SELECTOR_KINDS),
  tag: z.string().min(1).max(32),
  role: z.string().max(64).optional(),
  textChars: z.int().min(0),
  sensitive: z.boolean(),
  ref: z.int().min(0),
});
