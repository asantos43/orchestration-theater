// SPDX-License-Identifier: MPL-2.0
import { z } from 'zod';

/**
 * Payloads of the events of the documents of a bundle (Phase 11c, P10, N327 and D10). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The
 * fields. They carry names, sizes and counts, never the text of a document.
 */

const bundleId = z.string().min(1).max(160);
const docPath = z.string().min(1).max(512);
const roleName = z.string().min(1).max(160);
const toolName = z.enum(['bundle_docs_list', 'bundle_docs_read', 'bundle_docs_search']);

/** `bundle.docs.read`: a role read a document (`truncated` says it was cut at `max_read_chars`). */
export const BundleDocsReadPayloadSchema = z.strictObject({
  bundleId,
  path: docPath,
  role: roleName,
  /** The characters returned (after the cut), not counting the marking. */
  chars: z.int().min(0),
  /** The characters of the whole document. */
  totalChars: z.int().min(0),
  truncated: z.boolean(),
});
export type BundleDocsReadPayload = z.infer<typeof BundleDocsReadPayloadSchema>;

/**
 * `bundle.docs.denied`: a role or a scenario that may not read a document tried to. `reason`:
 * - `role`: the role is not one the document declares (`bundles.docs.access: declared_roles`);
 * - `scenario`: the kind of the scenario (`project`, `task` or `chat`) is not one the document declares;
 * - `access_off`: `bundles.docs.access` is `off`.
 * `path` is `null` when the call does not name one document.
 */
export const BundleDocsDeniedPayloadSchema = z.strictObject({
  tool: toolName,
  bundleId: bundleId.nullable(),
  path: docPath.nullable(),
  role: roleName,
  reason: z.enum(['role', 'scenario', 'access_off']),
  /** The kind of the caller's scenario, when it has one. */
  scenarioKind: z.enum(['project', 'task', 'chat']).nullable(),
});
export type BundleDocsDeniedPayload = z.infer<typeof BundleDocsDeniedPayloadSchema>;

/**
 * `bundle.docs.limit_reached`: a call went past a limit of `bundles.docs` and was cut.
 * - `max_read_chars`: a document was longer than the characters one read returns; `actual` is the
 *   characters of the document;
 * - `max_results`: a list or a search found more documents than it returns; `actual` is how many
 *   there were.
 * `max` is the value of the key.
 */
export const BundleDocsLimitReachedPayloadSchema = z.strictObject({
  tool: toolName,
  limit: z.enum(['max_read_chars', 'max_results']),
  max: z.int().min(1),
  actual: z.int().min(0),
  role: roleName,
  /** The document that was cut (`bundle_docs_read`); `null` for a list or a search. */
  bundleId: bundleId.nullable(),
  path: docPath.nullable(),
});
export type BundleDocsLimitReachedPayload = z.infer<typeof BundleDocsLimitReachedPayloadSchema>;
