// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';
import {
  DesktopAboutLoadFailedPayloadSchema,
  DesktopAboutRejectedPayloadSchema,
  DesktopAboutStateFailedPayloadSchema,
  DesktopClosedToTrayPayloadSchema,
  DesktopConfigUnreadablePayloadSchema,
  DesktopDeepLinkOpenedPayloadSchema,
  DesktopDeepLinkRejectedPayloadSchema,
  DesktopEventStreamFailedPayloadSchema,
  DesktopGpuFallbackPayloadSchema,
  DesktopNavigationBlockedPayloadSchema,
  DesktopNoServicePayloadSchema,
  DesktopPresenceUnavailablePayloadSchema,
  DesktopQuickChatRejectedPayloadSchema,
  DesktopQuickChatSentPayloadSchema,
  DesktopQuitPayloadSchema,
  DesktopShortcutUnavailablePayloadSchema,
  DesktopStartedPayloadSchema,
  DesktopTrayUnavailablePayloadSchema,
} from '../desktop-events.js';
import { defineRoute, defineRoutes } from './route.js';

/**
 * What a client program tells the daemon about itself (Phase 13, P2; docs/33). The desktop app is a
 * shell around the web interface: when something happens to the shell (it opened, it found no
 * daemon, the system refused a shortcut), it is an event like any other situation of the system,
 * so hooks and plugins can read it. The shell writes it here, with the token or the cookie.
 * [proposta] The route, the body and the rules:
 * - the body is `{ type, data }`, and `type` is one name of {@link DESKTOP_EVENT_TYPES}, each with
 *   the schema of its own `data`. Any other name, even a real event of the daemon, is a 400: a
 *   client never writes an event that is not about itself, and never one with another schema;
 * - the daemon writes the event with `data` as its payload and answers `{ recorded: true }`; the
 *   event then goes to the stream like the others.
 */

/** The body of `POST /v1/client-events`: the name of the event and its data, one pair per name. */
export const ClientEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('desktop.started'), data: DesktopStartedPayloadSchema }),
  z.strictObject({ type: z.literal('desktop.quit'), data: DesktopQuitPayloadSchema }),
  z.strictObject({
    type: z.literal('desktop.closed_to_tray'),
    data: DesktopClosedToTrayPayloadSchema,
  }),
  z.strictObject({ type: z.literal('desktop.no_service'), data: DesktopNoServicePayloadSchema }),
  z.strictObject({
    type: z.literal('desktop.shortcut_unavailable'),
    data: DesktopShortcutUnavailablePayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.quick_chat.sent'),
    data: DesktopQuickChatSentPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.quick_chat.rejected'),
    data: DesktopQuickChatRejectedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.deep_link.opened'),
    data: DesktopDeepLinkOpenedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.deep_link.rejected'),
    data: DesktopDeepLinkRejectedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.gpu_fallback'),
    data: DesktopGpuFallbackPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.tray_unavailable'),
    data: DesktopTrayUnavailablePayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.navigation_blocked'),
    data: DesktopNavigationBlockedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.config_unreadable'),
    data: DesktopConfigUnreadablePayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.event_stream_failed'),
    data: DesktopEventStreamFailedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.presence_unavailable'),
    data: DesktopPresenceUnavailablePayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.about.rejected'),
    data: DesktopAboutRejectedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.about.load_failed'),
    data: DesktopAboutLoadFailedPayloadSchema,
  }),
  z.strictObject({
    type: z.literal('desktop.about.state_failed'),
    data: DesktopAboutStateFailedPayloadSchema,
  }),
]);
export type ClientEvent = z.infer<typeof ClientEventSchema>;

/** What `POST /v1/client-events` answers. */
export const ClientEventRecordedSchema = z.strictObject({ recorded: z.literal(true) });
export type ClientEventRecorded = z.infer<typeof ClientEventRecordedSchema>;

export const postClientEvent = defineRoute({
  id: 'postClientEvent',
  scope: 'operate',
  method: 'POST',
  path: '/v1/client-events',
  summary:
    'The desktop app writes an event about itself (only the desktop.* names, each with its own data)',
  body: ClientEventSchema,
  response: ClientEventRecordedSchema,
});

export const CLIENT_EVENT_ROUTES = defineRoutes(postClientEvent);
