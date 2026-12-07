// SPDX-License-Identifier: MPL-2.0
import {
  DESKTOP_DEEP_LINK_ID_PATTERN,
  DESKTOP_DEEP_LINK_MAX_LENGTH,
  DESKTOP_DEEP_LINK_SCHEME,
  type DesktopDeepLinkRejectedPayload,
} from '@otheater/protocol';

/**
 * The links `otheater://...` the system gives the app (Phase 13, P6b; docs/33). [proposta] One
 * destination: `otheater://scenario/<id>`, which opens that scenario in the web interface of the
 * daemon. Everything else is refused, and the reason says why without keeping the link (an id can
 * be private). The parser reads the text by hand, not with `URL`: the browsers differ on what they
 * do to the host of a scheme they do not know, and the app must read the same on every system.
 */

/** Why a link is not opened: the reasons of the protocol, minus `disabled`, which the settings decide. */
export type DeepLinkParseFailure = Exclude<DesktopDeepLinkRejectedPayload['reason'], 'disabled'>;

export type DeepLinkParse =
  | {
      readonly ok: true;
      /** The kind of the link, the `route` of `desktop.deep_link.opened`. */
      readonly route: 'scenario';
      readonly id: string;
      /** The route of the web that opens it (`#/s/<id>`). */
      readonly hash: string;
    }
  | { readonly ok: false; readonly reason: DeepLinkParseFailure };

const PREFIX = `${DESKTOP_DEEP_LINK_SCHEME}://`;

/**
 * Reads `link`. The order of the checks is the order of the reasons: too long, not our scheme, an
 * unknown destination (or a shape with more than `scenario/<id>`: a second segment), a malformed
 * id (a query or a fragment makes the id malformed). One trailing `/` is allowed: some systems
 * add it to a link of a scheme they do not know.
 */
export function parseDeepLink(link: string): DeepLinkParse {
  if (link.length > DESKTOP_DEEP_LINK_MAX_LENGTH) return { ok: false, reason: 'length' };
  if (!link.toLowerCase().startsWith(PREFIX)) return { ok: false, reason: 'scheme' };
  const rest = link.slice(PREFIX.length);
  const withoutSlash = rest.endsWith('/') ? rest.slice(0, -1) : rest;
  const [route, id, ...more] = withoutSlash.split('/');
  if (route?.toLowerCase() !== 'scenario' || more.length > 0) return { ok: false, reason: 'route' };
  if (id === undefined || !DESKTOP_DEEP_LINK_ID_PATTERN.test(id)) {
    return { ok: false, reason: 'id' };
  }
  // The id has only characters an address keeps as they are, so the hash is the one the web writes.
  return { ok: true, route: 'scenario', id, hash: `#/s/${id}` };
}
