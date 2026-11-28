// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payload of the event of the workflow library (docs/24 section 7; plan of Phase 11b, P10e; owner's
 * decision of 2026-11-28). Registered in `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion`
 * 1; strict object. [proposta] The names of the fields and of the changes. The sources mirror
 * `WORKFLOW_SOURCES` of `@otheater/core` (the protocol does not import it).
 */

/** What happened to a version of the library. */
export const WORKFLOW_LIBRARY_CHANGES = [
  'installed',
  'activated',
  'deactivated',
  'removed',
  'replaced',
] as const;
export type WorkflowLibraryChange = (typeof WORKFLOW_LIBRARY_CHANGES)[number];

/**
 * `workflow.library.changed`: one version of the library changed, whoever did it (the API, the
 * CLI, the TUI, a package, the start-up that puts the ready workflows in):
 * - `installed`: a version was saved for the first time (the same version with the same content
 *   again changes nothing and says nothing);
 * - `activated`: the version became the one new runs are born in (it was not before);
 * - `deactivated`: the active version was turned off, so the workflow has none;
 * - `removed`: a saved version was deleted;
 * - `replaced` (owner's decision of 2026-11-28): the daemon, at start-up, put the new content of a
 *   ready workflow (`source: builtin`) in the version it already had (the same `id@version`, another
 *   hash). The state, active or inactive, is the one it had. A `user` or `package` version is never
 *   replaced.
 * A client that shows the library reads it again on this event. `source` is where the version came
 * from and `packageId` the package, when `source` is `package`.
 */
export const WorkflowLibraryChangedPayloadSchema = z.strictObject({
  workflowId: z.string().min(1),
  version: z.string().min(1),
  change: z.enum(WORKFLOW_LIBRARY_CHANGES),
  source: z.enum(['builtin', 'user', 'package']),
  packageId: z.string().min(1).nullable(),
});
