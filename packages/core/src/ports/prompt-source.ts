// SPDX-License-Identifier: MPL-2.0

/** Semver of the `PromptSource` port contract (architecture 5.18, "Versão dos contratos"). */
export const PROMPT_SOURCE_PORT_VERSION = '0.2.0';

/**
 * Where the initial prompt of each role comes from (architecture 5.10 and 5.18). The default
 * adapter reads the versioned `prompts/` folder; prompts per project are a [hipótese] for later.
 *
 * [proposta] The minimal contract: one plain-text prompt per role, in English (architecture 5.22).
 * It carries no templating and no version of its own; the daemon assembles the prefix around it
 * (`assemblePrefix`) and checks it against the registries on start-up (`assertValidPrompts`).
 *
 * Contract (checked by `describePromptSourceConformance` in `@otheater/sdk`). Version 0.2.0
 * (Phase 11c, P4) widens the id from the 7 official ones to any name of the role registry, so a
 * role of a bundle (`acme/legal`) or of the user (`user/notes`) has a prompt too:
 * - `roles()` lists the names of the roles that have a prompt, sorted, each one matching
 *   `ROLE_NAME_PATTERN`. It does not check them against the role registry: that is the daemon's job.
 * - `get(role)` resolves with the prompt text: line breaks are `\n`, no trailing blank space, and
 *   never empty. The same call returns the same text while the source does not change.
 * - `get` of a role that has no prompt rejects with `NotFound`; a role name that does not match
 *   `ROLE_NAME_PATTERN` (a path, an upper-case name) rejects with `InvalidInput`, without touching
 *   the storage.
 * - A source that cannot be read (folder missing, no permission) rejects with `AdapterUnavailable`.
 */
export interface PromptSource {
  roles(): Promise<readonly string[]>;
  get(role: string): Promise<string>;
}

/** The layers a prompt may come from (`prompts.layers`, Phase 11c, P4): the official, a bundle's, the user's. */
export const PROMPT_LAYER_KINDS = ['builtin', 'bundle', 'user'] as const;
export type PromptLayerKind = (typeof PROMPT_LAYER_KINDS)[number];

/** `prompts.derived.mode`: what the prompt of a derived role (`extends`) does with its parent's. */
export const PROMPT_DERIVED_MODES = ['extend', 'replace'] as const;
export type PromptDerivedMode = (typeof PROMPT_DERIVED_MODES)[number];

/** `prompts.on_missing`: what a role that has no prompt of its own does. */
export const PROMPT_ON_MISSING_MODES = ['fallback_to_parent', 'fail'] as const;
export type PromptOnMissingMode = (typeof PROMPT_ON_MISSING_MODES)[number];

/** A piece of a role prompt, with where it came from. */
export interface PromptPart {
  /** The role the text is the prompt of (the role itself, or its parent). */
  readonly role: string;
  readonly layer: PromptLayerKind;
  /** `builtin`, the id of the bundle, or `user`. */
  readonly source: string;
  readonly text: string;
}

/**
 * How the prompt of a role was resolved: `own` (a layer has a prompt for the role and it has no
 * parent), `extend` and `replace` (a derived role with a prompt of its own, `prompts.derived.mode`)
 * and `fallback` (a derived role with no prompt of its own took its parent's).
 */
export type PromptResolutionMode = 'own' | 'extend' | 'replace' | 'fallback';

export interface ResolvedPrompt {
  readonly role: string;
  /** The text a session gets: the parts joined by a blank line. */
  readonly text: string;
  /** In the order they are read (the parent's first, in `extend`). */
  readonly parts: readonly PromptPart[];
  readonly mode: PromptResolutionMode;
  /** The layer and source of the prompt that decided (the role's own; the parent's in `fallback`). */
  readonly layer: PromptLayerKind;
  readonly source: string;
  /** The role it extends, when it is derived; `null` otherwise. */
  readonly parent: string | null;
}

/**
 * A `PromptSource` that knows where each text came from (Phase 11c, P4): the daemon's source, built
 * from the layers. `get(role)` is `resolve(role).text`.
 */
export interface ResolvingPromptSource extends PromptSource {
  resolve(role: string): Promise<ResolvedPrompt>;
}

export function isResolvingPromptSource(source: PromptSource): source is ResolvingPromptSource {
  return typeof (source as Partial<ResolvingPromptSource>).resolve === 'function';
}
