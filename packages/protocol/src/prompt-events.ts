// SPDX-License-Identifier: MPL-2.0
import { PROMPT_LAYER_KINDS } from '@otheater/core';
import { z } from 'zod';

/**
 * Payloads of the events of the layered prompts (Phase 11c, P4). Registered in
 * `DAEMON_EVENT_DEFINITIONS` (events.ts) at `schemaVersion` 1; strict objects. [proposta] The
 * fields. They carry names, never the text of a prompt.
 *
 * `prompt.layer_applied` says which layer decided the prompt of a role the first time the daemon
 * reads it (and again when the layer that decides changes); an official role with its own official
 * prompt writes nothing, as the 7 official roles do not write `role.registered`.
 */

const roleName = z.string().min(1).max(160);

/** `prompt.layer_applied`: the prompt of `role` comes from `layer` (`source`: the bundle id, `user` or `builtin`). */
export const PromptLayerAppliedPayloadSchema = z.strictObject({
  role: roleName,
  layer: z.enum(PROMPT_LAYER_KINDS),
  source: z.string().min(1).max(160),
  /** `own`; `extend` or `replace` (a derived role with a prompt, `prompts.derived.mode`); `fallback`. */
  mode: z.enum(['own', 'extend', 'replace', 'fallback']),
  /** The role it extends, or `null`. */
  parent: roleName.nullable(),
});
export type PromptLayerAppliedPayload = z.infer<typeof PromptLayerAppliedPayloadSchema>;

/**
 * `prompt.fallback`: `role` has no prompt of its own and took its `parent`'s
 * (`prompts.on_missing: fallback_to_parent`). `layer` and `source` are the parent prompt's.
 */
export const PromptFallbackPayloadSchema = z.strictObject({
  role: roleName,
  parent: roleName,
  layer: z.enum(PROMPT_LAYER_KINDS),
  source: z.string().min(1).max(160),
});
export type PromptFallbackPayload = z.infer<typeof PromptFallbackPayloadSchema>;
