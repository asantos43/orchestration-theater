// SPDX-License-Identifier: MPL-2.0

/**
 * The keys of the asynchronous approval of permissions (Phase 12, P15, D6, N390; architecture 5.8,
 * layer 2). The names and modes are [proposta]; the owner confirms them in `docs/13`.
 *
 * - `permissions.async` (default `off`): `on` makes a session that asks for something no rule
 *   releases (and that N99 does not forbid) stop and wait for the Producer, who answers in the card
 *   of the TUI or of the web, or by the API; `off` keeps today's synchronous policy (a request
 *   outside the rules is rejected at once). The default is `off` so an unattended run never stalls
 *   on a question nobody will see; the owner may turn it on.
 * - `permissions.deadline` (default `10m`, `off` for none): how long a question waits. When it
 *   passes, the request is refused (`permission.expired`) and the session goes on.
 */
export const ASYNC_PERMISSION_MODES = ['on', 'off'] as const;
export type AsyncPermissionMode = (typeof ASYNC_PERMISSION_MODES)[number];

export const PERMISSION_DEADLINE_DEFAULT = '10m';

/** The `permissions` section once parsed; `deadline` is milliseconds, `null` for `off`. */
export interface PermissionsConfig {
  readonly async: AsyncPermissionMode;
  readonly deadline: number | null;
}
