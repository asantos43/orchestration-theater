// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the desktop app (Phase 13, P2; docs/33). The app is a shell that opens
 * the web interface of the daemon; it tells the daemon what happened to it by
 * `POST /v1/client-events` (`api/client-events.ts`), and the daemon writes the event with these
 * payloads. Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict
 * objects. [proposta] The names and the fields. The fields are small and closed on purpose: no
 * payload carries free text of the person (the text of the quick chat never leaves the app, only
 * where it went), a path or a link beyond its kind.
 */

/** The names the app may write: the daemon refuses any other with a 400. */
export const DESKTOP_EVENT_TYPES = [
  'desktop.started',
  'desktop.quit',
  'desktop.closed_to_tray',
  'desktop.no_service',
  'desktop.shortcut_unavailable',
  'desktop.quick_chat.sent',
  'desktop.quick_chat.rejected',
  'desktop.deep_link.opened',
  'desktop.deep_link.rejected',
  'desktop.gpu_fallback',
  'desktop.tray_unavailable',
  'desktop.navigation_blocked',
  'desktop.config_unreadable',
  'desktop.event_stream_failed',
  'desktop.presence_unavailable',
  'desktop.about.rejected',
  'desktop.about.load_failed',
  'desktop.about.state_failed',
] as const;
export type DesktopEventType = (typeof DESKTOP_EVENT_TYPES)[number];

/** The systems the app runs on, by the name the daemon uses elsewhere (`process.platform` of Node). */
export const DESKTOP_PLATFORMS = ['linux', 'darwin', 'win32'] as const;

/** The framework of the shell. The choice between the two is the owner's (D1/N7, docs/33). */
export const DESKTOP_FRAMEWORKS = ['electron', 'tauri'] as const;

/** A version text of the app: short, no spaces. */
const VersionSchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[0-9A-Za-z.+_-]+$/);

/** An identifier of a thing of the app (an action, a kind of link): lower case, short, no spaces. */
const SlugSchema = z
  .string()
  .min(1)
  .max(48)
  .regex(/^[a-z][a-z0-9_.-]*$/);

/** `desktop.started`: the app opened. */
export const DesktopStartedPayloadSchema = z.strictObject({
  version: VersionSchema,
  platform: z.enum(DESKTOP_PLATFORMS),
  framework: z.enum(DESKTOP_FRAMEWORKS),
});

/** Why the app left: the person quit (`user`), the system ended it (`system`) or an update restarts it (`update`). */
export const DESKTOP_QUIT_REASONS = ['user', 'system', 'update'] as const;

/** `desktop.quit`: the app is leaving. `uptimeMs` is how long it was open. */
export const DesktopQuitPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_QUIT_REASONS),
  uptimeMs: z.int().min(0),
});

/** `desktop.closed_to_tray`: the window closed and the app stayed in the tray. No fields. */
export const DesktopClosedToTrayPayloadSchema = z.strictObject({});

/** What the app did when it found no daemon: the modes of `app.desktop.no_service`. */
export const DESKTOP_NO_SERVICE_ACTIONS = ['assistant', 'message'] as const;

/** Why the app found no daemon to open: none running, the web interface off, or one that did not answer. */
export const DESKTOP_NO_SERVICE_REASONS = ['no_daemon', 'serve_off', 'unreachable'] as const;

/** `desktop.no_service`: the app did not find the daemon and opened the assistant or the message. */
export const DesktopNoServicePayloadSchema = z.strictObject({
  action: z.enum(DESKTOP_NO_SERVICE_ACTIONS),
  reason: z.enum(DESKTOP_NO_SERVICE_REASONS),
});

/** A global shortcut (works with the window hidden) or an accelerator of the menu of the window. */
export const DESKTOP_SHORTCUT_KINDS = ['global', 'accelerator'] as const;

/**
 * `desktop.shortcut_unavailable`: the system refused a shortcut (another program holds the
 * combination). `action` is the id of the action of the key registry and `combo` the combination.
 */
export const DesktopShortcutUnavailablePayloadSchema = z.strictObject({
  kind: z.enum(DESKTOP_SHORTCUT_KINDS),
  action: SlugSchema,
  combo: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[0-9A-Za-z+\-_,.`/;'[\]\\=]+$/),
});

/** What `app.quick_chat.target` says: where the quick chat sends the message when the person picks nothing else. */
export const DESKTOP_QUICK_CHAT_MODES = ['new_chat', 'last_scenario', 'ask'] as const;
export type DesktopQuickChatMode = (typeof DESKTOP_QUICK_CHAT_MODES)[number];

/** Where the message really went: a new generic chat, or a scenario that already existed. */
export const DESKTOP_QUICK_CHAT_TARGETS = ['new_chat', 'scenario'] as const;
export type DesktopQuickChatTarget = (typeof DESKTOP_QUICK_CHAT_TARGETS)[number];

/**
 * `desktop.quick_chat.sent` (N459, item 4): the quick chat sent a message. `mode` is the key
 * `app.quick_chat.target` in force, `target` where the message really went (the picker of the window
 * changes it for one message only) and `scenarioId` the scenario that received it (the new chat is
 * one too), an id and never a name. Never the text, never its size, never the name of the scenario.
 */
export const DesktopQuickChatSentPayloadSchema = z.strictObject({
  mode: z.enum(DESKTOP_QUICK_CHAT_MODES),
  target: z.enum(DESKTOP_QUICK_CHAT_TARGETS),
  scenarioId: z.string().min(1).max(64).optional(),
});

/** Why the app dropped a message of the page of the quick chat: it came from another sender, or its payload is not what the bridge sends. */
export const DESKTOP_QUICK_CHAT_REJECTION_REASONS = ['sender', 'payload'] as const;
export type DesktopQuickChatRejectionReason = (typeof DESKTOP_QUICK_CHAT_REJECTION_REASONS)[number];

/** The four messages the page may send through the bridge, by the name of the method of {@link DesktopQuickChatBridge}. */
export const DESKTOP_QUICK_CHAT_BRIDGE_CHANNELS = ['sent', 'close', 'draft', 'setHeight'] as const;
export type DesktopQuickChatBridgeChannel = (typeof DESKTOP_QUICK_CHAT_BRIDGE_CHANNELS)[number];

/**
 * `desktop.quick_chat.rejected` (N460, 2026-12-07): the app dropped a message of the page of the
 * quick chat, because the sender was not the quick window (`sender`) or because the payload was
 * not what the bridge sends (`payload`). `channel` says which of the four messages it was. Never
 * the content that was dropped (it can hold text of the person), not even its size. The app writes
 * at most one per reason and channel in a minute.
 */
export const DesktopQuickChatRejectedPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_QUICK_CHAT_REJECTION_REASONS),
  channel: z.enum(DESKTOP_QUICK_CHAT_BRIDGE_CHANNELS),
});

/**
 * The window of the quick chat (Phase 13, P6c; N459, item 9). [proposta] The size in pixels: it is
 * 640 wide and starts at 200 high; the page asks the app for more height (the picker of the
 * destination) and the app keeps it between the two limits.
 */
export const DESKTOP_QUICK_CHAT_WIDTH = 640;
export const DESKTOP_QUICK_CHAT_MIN_HEIGHT = 200;
export const DESKTOP_QUICK_CHAT_MAX_HEIGHT = 360;

/**
 * The bridge the app puts in the page of the quick chat as `window.otheaterDesktop.quickChat`
 * (Phase 13, P6c; N459). [proposta] The web declares an identical copy of this type, so the web
 * never imports the protocol for it. The page sends nothing else to the app.
 * - `sent`: the message went to the daemon. `label` is the name shown in the notice ("Sent to
 *   X") and is not part of the event; the app writes `desktop.quick_chat.sent` from the other
 *   fields, then hides the window;
 * - `close`: hides the window, keeping the draft in the memory of the page (Esc);
 * - `draft`: says whether the box has text, so an update does not restart the app over it;
 * - `setHeight`: asks for a window of `px` high; the app keeps it within the limits above.
 */
export interface DesktopQuickChatBridge {
  sent(info: {
    mode: 'new_chat' | 'last_scenario' | 'ask';
    target: 'new_chat' | 'scenario';
    scenarioId?: string;
    label: string;
  }): void;
  close(): void;
  draft(hasText: boolean): void;
  setHeight(px: number): void;
}

/** What the page sends the app through the bridge when a message went: the event plus the name for the notice. */
export const DesktopQuickChatBridgeSentSchema = z.strictObject({
  ...DesktopQuickChatSentPayloadSchema.shape,
  label: z.string().min(1).max(120),
});

/** What the page sends when the box of the quick chat gains or loses its text. */
export const DesktopQuickChatBridgeDraftSchema = z.strictObject({ hasText: z.boolean() });

/** What the page sends when it wants another height; the app clamps it to the limits. */
export const DesktopQuickChatBridgeHeightSchema = z.strictObject({
  px: z.number().min(0).max(100_000),
});

// ---- The window "Sobre o OTheater" (Phase 13, P12; [proposta]) -----------------------------------------

/**
 * `app.desktop.about.splash` [proposta] (P12): whether the app opens the screen "Sobre o OTheater" by
 * itself while it opens. `first_run` (default) does it on the first opening of the app on this machine
 * (the app keeps that it did in its own state file); `off` never does; `always` does it at every opening.
 * The window from the menu or from the tray works in all three.
 */
export const DESKTOP_ABOUT_SPLASH_MODES = ['first_run', 'off', 'always'] as const;
export type DesktopAboutSplashMode = (typeof DESKTOP_ABOUT_SPLASH_MODES)[number];

/** The two windows of the About screen: the one the menu opens, and the splash of the first opening. */
export const DESKTOP_ABOUT_WINDOW_KINDS = ['window', 'splash'] as const;
export type DesktopAboutWindowKind = (typeof DESKTOP_ABOUT_WINDOW_KINDS)[number];

/**
 * The route of the web that is the screen, and the one of the splash (hash routes, like `#/quick`).
 * [proposta] The app loads them in its small window; the web (`packages/web/src/about`) answers them.
 */
export const DESKTOP_ABOUT_HASH = '#/about';
export const DESKTOP_ABOUT_SPLASH_HASH = '#/about/splash';

/** [proposta] The size in pixels of the small windows of the About screen. */
export const DESKTOP_ABOUT_WIDTH = 560;
export const DESKTOP_ABOUT_HEIGHT = 640;
export const DESKTOP_ABOUT_SPLASH_WIDTH = 560;
export const DESKTOP_ABOUT_SPLASH_HEIGHT = 360;

/** Why the app dropped a message of the page of the About screen: another sender, or a payload where there should be none. */
export const DESKTOP_ABOUT_REJECTION_REASONS = ['sender', 'payload'] as const;
export type DesktopAboutRejectionReason = (typeof DESKTOP_ABOUT_REJECTION_REASONS)[number];

/** The one message the page of the About screen may send through its bridge, by the name of the method of {@link DesktopAboutBridge}. */
export const DESKTOP_ABOUT_BRIDGE_CHANNELS = ['close'] as const;
export type DesktopAboutBridgeChannel = (typeof DESKTOP_ABOUT_BRIDGE_CHANNELS)[number];

/**
 * `desktop.about.rejected` [proposta]: the app dropped a message of the page of the About screen,
 * because the sender was not that window (`sender`) or because it carried data the bridge does not
 * send (`payload`). `channel` says which message it was. Never the content. The app writes at most one
 * per reason and channel in a minute.
 */
export const DesktopAboutRejectedPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_ABOUT_REJECTION_REASONS),
  channel: z.enum(DESKTOP_ABOUT_BRIDGE_CHANNELS),
});

/**
 * `desktop.about.load_failed` [proposta]: the page of the About screen did not load in its window
 * (`kind` says which window), so the window was freed and the screen did not open.
 */
export const DesktopAboutLoadFailedPayloadSchema = z.strictObject({
  kind: z.enum(DESKTOP_ABOUT_WINDOW_KINDS),
});

/** What failed in the state file of the app that keeps "the splash was already shown". */
export const DESKTOP_ABOUT_STATE_FAIL_REASONS = ['read', 'write'] as const;

/**
 * `desktop.about.state_failed` [proposta]: the app could not read (`read`) or write (`write`) its
 * state file. With `first_run` the splash then opens again at the next opening.
 */
export const DesktopAboutStateFailedPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_ABOUT_STATE_FAIL_REASONS),
});

/**
 * The bridge the app puts in the page of the About screen as `window.otheaterDesktop.about`
 * ([proposta]; a preload of its own, apart from the quick chat's). The web declares an identical copy
 * of this type. `close` asks the app to close the window (Esc, the click on the splash, the button).
 */
export interface DesktopAboutBridge {
  close(): void;
}

/** `desktop.deep_link.opened`: a `otheater://` link was opened. `route` is the kind of the link (`scenario`, `play`...). */
export const DesktopDeepLinkOpenedPayloadSchema = z.strictObject({
  route: SlugSchema,
});

/**
 * The link `otheater://scenario/<id>` (Phase 13, P6b; docs/33). [proposta] The shape lives here so
 * the app that opens it and the web that copies it agree: the scheme, the longest link the app
 * takes (256 characters, so a link made of garbage is refused before it is read) and the ids it
 * takes (letters, digits, `.`, `_` and `-`, the first a letter or a digit, up to 64). The ids of
 * the daemon are opaque; one that does not fit is not given a link (the web copies its address).
 */
export const DESKTOP_DEEP_LINK_SCHEME = 'otheater';
export const DESKTOP_DEEP_LINK_MAX_LENGTH = 256;
export const DESKTOP_DEEP_LINK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The link that opens scenario `id` in the app, or `undefined` when the id is not one the app takes. */
export function desktopScenarioLink(id: string): string | undefined {
  return DESKTOP_DEEP_LINK_ID_PATTERN.test(id)
    ? `${DESKTOP_DEEP_LINK_SCHEME}://scenario/${id}`
    : undefined;
}

/**
 * Why a link was refused: not our scheme, a route the app does not know, a malformed id, a link too
 * long, or `app.deep_link: off` (P6b, [proposta]: `disabled`).
 */
export const DESKTOP_DEEP_LINK_REJECT_REASONS = [
  'scheme',
  'route',
  'id',
  'length',
  'disabled',
] as const;

/** `desktop.deep_link.rejected`: a `otheater://` link was refused; the link itself is not kept. */
export const DesktopDeepLinkRejectedPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_DEEP_LINK_REJECT_REASONS),
});

/** Why the app turned the acceleration off: the engine failed to start (`init_failed`) or died (`crash`). */
export const DESKTOP_GPU_FALLBACK_REASONS = ['init_failed', 'crash'] as const;

/** `desktop.gpu_fallback`: the app turned the graphics acceleration off after a failure of the engine. */
export const DesktopGpuFallbackPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_GPU_FALLBACK_REASONS),
});

/** `desktop.tray_unavailable`: the system has no tray (or refused the icon); the app runs without it. No fields. */
export const DesktopTrayUnavailablePayloadSchema = z.strictObject({});

/**
 * What a blocked navigation was heading to, by kind, never the address: a `file:` / `data:` /
 * `javascript:` link, the scheme of the app (`otheater:`, which has its own door) or any other scheme
 * (`other`; also an address that could not be read).
 */
export const DESKTOP_NAVIGATION_BLOCKED_KINDS = [
  'file',
  'data',
  'javascript',
  'otheater',
  'other',
] as const;

/** `desktop.navigation_blocked`: the window tried to go to a page that is not web and the app refused. */
export const DesktopNavigationBlockedPayloadSchema = z.strictObject({
  kind: z.enum(DESKTOP_NAVIGATION_BLOCKED_KINDS),
});

/** `desktop.config_unreadable`: the app could not read the settings of the daemon and used its defaults. No fields. */
export const DesktopConfigUnreadablePayloadSchema = z.strictObject({});

/**
 * Why the event stream of the app (where the daemon asks it to quit for an update) failed: the daemon did
 * not answer (`unreachable`), refused the session (`rejected`) or sent something the app cannot read
 * (`invalid`).
 */
export const DESKTOP_EVENT_STREAM_FAIL_REASONS = ['unreachable', 'rejected', 'invalid'] as const;

/**
 * `desktop.event_stream_failed` ([proposta]): the app lost or could not open its event stream. It is
 * written once per outage (at the first failure), not at every retry; the app keeps retrying with the
 * backoff of the client. While it is down the app does not hear the request to quit for an update.
 */
export const DesktopEventStreamFailedPayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_EVENT_STREAM_FAIL_REASONS),
});

/** Why the app could not leave its presence file: the daemon did not say where its data folder is, or the write failed. */
export const DESKTOP_PRESENCE_UNAVAILABLE_REASONS = ['no_data_dir', 'write_failed'] as const;

/**
 * `desktop.presence_unavailable` ([proposta]): the app could not write `desktop-presence.json`, so an
 * update does not know the app is open and swaps its folder without asking it to quit.
 */
export const DesktopPresenceUnavailablePayloadSchema = z.strictObject({
  reason: z.enum(DESKTOP_PRESENCE_UNAVAILABLE_REASONS),
});

/**
 * How an update treats the app when it is open (the modes of `app.desktop.update_restart`, Phase 13, P8;
 * [proposta]): `idle` asks it to quit and reopens it once the swap is done, the app picking the moment
 * (when its text box is empty); `ask` asks it to quit and lets the person answer; `next_start` does not
 * ask: the swap waits until the app is closed.
 */
export const DESKTOP_UPDATE_RESTART_MODES = ['idle', 'ask', 'next_start'] as const;
export type DesktopUpdateRestartMode = (typeof DESKTOP_UPDATE_RESTART_MODES)[number];

/** The modes in which the daemon asks the app to quit (`next_start` never does). */
export const DESKTOP_QUIT_REQUEST_MODES = ['idle', 'ask'] as const;

/**
 * `desktop.update.quit_requested` (Phase 13, P8; [proposta]): written by the DAEMON, not by the app (the
 * app cannot write it through `POST /v1/client-events`), when an update needs the app to leave before
 * the folder of the app is swapped (on Windows an open app locks its own files). The app hears it on
 * the event stream and answers by quitting for real: it writes `desktop.quit` with `reason: 'update'`
 * and ends, which also removes its presence file. The daemon waits `timeoutMs` for that and reopens the
 * app after the swap.
 * - `idle`: the app quits when it can (nothing typed in the quick chat or in the message box); it
 *   does not ask the person;
 * - `ask`: the app asks the person ("restart now?"); no answer by `timeoutMs` is "no".
 * `version` is the version being applied.
 */
export const DesktopUpdateQuitRequestedPayloadSchema = z.strictObject({
  version: z.string().min(1).max(64),
  mode: z.enum(DESKTOP_QUIT_REQUEST_MODES),
  timeoutMs: z.int().min(1),
});
