// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the `browser.extension.*` events: the browser extension of the Producer, the
 * `extension` profile of the browser tools (architecture 5.19; plan of Phase 12, P17 part a). They
 * are registered in `DAEMON_EVENT_TYPES` (events.ts) at `schemaVersion` 1. Every payload is a
 * strict object. [proposta] The names and the fields.
 *
 * No event carries a token, a pairing code, a full URL or content of a page: only the device (its
 * id and label), the scenario, counts and the reason. The page is untrusted data.
 */

const id = z.string().min(1).max(256);

/**
 * `browser.extension.paired`: an extension traded a pairing code for a device token. The token is
 * never in the event. `devices` is how many extension devices are paired now.
 */
export const BrowserExtensionPairedPayloadSchema = z.strictObject({
  deviceId: id,
  label: z.string().max(200),
  devices: z.int().min(1),
});

/** `browser.extension.connected`: an extension opened its WebSocket. `connected` is the count now. */
export const BrowserExtensionConnectedPayloadSchema = z.strictObject({
  deviceId: id,
  label: z.string().max(200),
  connected: z.int().min(1),
});

/**
 * Why an extension socket ended. `client_closed`: the extension closed it; `revoked`: the device
 * was revoked (`ot extension revoke`); `no_pong`: it stopped answering the heartbeat;
 * `replaced`: the same device connected again and took its place; `protocol_error`: a frame did
 * not fit the contract; `slow_client`: it fell far behind; `daemon_stop`: the daemon is stopping.
 */
export const BROWSER_EXTENSION_CLOSE_REASONS = [
  'client_closed',
  'revoked',
  'no_pong',
  'replaced',
  'protocol_error',
  'slow_client',
  'daemon_stop',
] as const;
export type BrowserExtensionCloseReason = (typeof BROWSER_EXTENSION_CLOSE_REASONS)[number];

/** `browser.extension.disconnected`: an extension socket ended. `connected` is the count left. */
export const BrowserExtensionDisconnectedPayloadSchema = z.strictObject({
  deviceId: id,
  reason: z.enum(BROWSER_EXTENSION_CLOSE_REASONS),
  connected: z.int().min(0),
});

/** What took the control away: the "Parar" button of the popup, or the shortcut of `commands`. */
export const BROWSER_EXTENSION_STOP_SOURCES = ['button', 'shortcut'] as const;
export type BrowserExtensionStopSource = (typeof BROWSER_EXTENSION_STOP_SOURCES)[number];

/**
 * `browser.extension.stopped`: the Producer pressed "Parar" (or the shortcut). The agent lost the
 * control of the tabs of the extension at once; `aborted` is how many writes in progress failed
 * with it.
 */
export const BrowserExtensionStoppedPayloadSchema = z.strictObject({
  deviceId: id,
  source: z.enum(BROWSER_EXTENSION_STOP_SOURCES),
  aborted: z.int().min(0),
});

/**
 * `browser.extension.wait_timeout`: a browser tool waited for an extension to connect
 * (`browser.fallback: wait`) up to `browser.extension.wait_timeout` and gave up.
 */
export const BrowserExtensionWaitTimeoutPayloadSchema = z.strictObject({
  scenarioId: id,
  waitedMs: z.int().min(0),
});

/**
 * What the `extension` profile did when no extension was connected (`browser.fallback`).
 * `shared`: the tool went to the Playwright `shared` profile; `refused`: it was refused at once
 * (`fail`); `waited`: it waited for a connection and got one.
 */
export const BROWSER_EXTENSION_FALLBACK_OUTCOMES = ['shared', 'refused', 'waited'] as const;

/** `browser.extension.fallback`: the `extension` profile did not have an extension at hand. */
export const BrowserExtensionFallbackPayloadSchema = z.strictObject({
  scenarioId: id,
  mode: z.enum(['fail', 'wait', 'shared']),
  outcome: z.enum(BROWSER_EXTENSION_FALLBACK_OUTCOMES),
  waitedMs: z.int().min(0),
});

/**
 * Why the daemon refused an extension. `bad_token`: the token is unknown or revoked;
 * `too_many`: `browser.extension.max_sockets` is reached; `bad_origin`: the connection did not
 * come from an extension; `bad_code`: the pairing code is wrong or expired; `locked`: too many
 * wrong codes, pairing is locked for a while. P21b (N439): `no_challenge`: the extension asked for
 * a ticket without having answered the challenge (`browser.extension.verify_daemon: challenge`);
 * `bad_challenge`: a challenge was asked for a device that is not paired or has no key; `bad_id`:
 * the `Origin` is an extension whose id `browser.extension.allowed_ids` (or the id pinned at the
 * pairing) does not allow.
 */
export const BROWSER_EXTENSION_REFUSAL_REASONS = [
  'bad_token',
  'too_many',
  'bad_origin',
  'bad_code',
  'locked',
  'no_challenge',
  'bad_challenge',
  'bad_id',
] as const;
export type BrowserExtensionRefusalReason = (typeof BROWSER_EXTENSION_REFUSAL_REASONS)[number];

/**
 * `browser.extension.refused`: the daemon refused to pair or to connect an extension. `challenge`
 * (P21b) is the step of the proof that the daemon is the daemon, before the ticket.
 */
export const BrowserExtensionRefusedPayloadSchema = z.strictObject({
  reason: z.enum(BROWSER_EXTENSION_REFUSAL_REASONS),
  /** `pair` (the code), `challenge` (the proof of the daemon) or `connect` (the ticket and the WebSocket). */
  step: z.enum(['pair', 'challenge', 'connect']),
});

/**
 * What the link lost. `invalid_response`: the extension answered a command with something that
 * did not fit the contract (the page is untrusted, so is the answer); `command_timeout`: a
 * command had no answer in `browser.extension.command_timeout`; `debugger_detached`: the tab was
 * taken from the debugger (the Producer closed the infobar or opened DevTools); `tab_lost`: the
 * tab went away under a command; `frame_too_big` (P17b): a frame of the mirror of the tab was bigger
 * than the extension sends in one message, so the extension dropped it (and acknowledged it, so the
 * browser kept sending).
 */
export const BROWSER_EXTENSION_DEGRADED_REASONS = [
  'invalid_response',
  'command_timeout',
  'debugger_detached',
  'tab_lost',
  'frame_too_big',
] as const;
export type BrowserExtensionDegradedReason = (typeof BROWSER_EXTENSION_DEGRADED_REASONS)[number];

/** `browser.extension.degraded`: the link works with less than was asked for. */
export const BrowserExtensionDegradedPayloadSchema = z.strictObject({
  deviceId: id,
  reason: z.enum(BROWSER_EXTENSION_DEGRADED_REASONS),
  scenarioId: id.optional(),
  /** The name of the command that failed (`navigate`, `click`...). */
  command: z.string().min(1).max(32).optional(),
});
