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
  'desktop.deep_link.opened',
  'desktop.deep_link.rejected',
  'desktop.gpu_fallback',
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

/** Where the quick chat sent a message: the modes of `app.quick_chat.target`. */
export const DESKTOP_QUICK_CHAT_TARGETS = ['new_chat', 'last_scenario', 'ask'] as const;

/** `desktop.quick_chat.sent`: the quick chat sent a message. The destination only, never the text. */
export const DesktopQuickChatSentPayloadSchema = z.strictObject({
  target: z.enum(DESKTOP_QUICK_CHAT_TARGETS),
  /** The scenario that received it, when the destination was one; an id, never a name. */
  scenarioId: z.string().min(1).max(64).optional(),
});

/** `desktop.deep_link.opened`: a `otheater://` link was opened. `route` is the kind of the link (`scenario`, `play`...). */
export const DesktopDeepLinkOpenedPayloadSchema = z.strictObject({
  route: SlugSchema,
});

/** Why a link was refused: not our scheme, a route the app does not know, a malformed id or a link too long. */
export const DESKTOP_DEEP_LINK_REJECT_REASONS = ['scheme', 'route', 'id', 'length'] as const;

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
