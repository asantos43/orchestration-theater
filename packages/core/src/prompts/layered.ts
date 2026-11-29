// SPDX-License-Identifier: MPL-2.0
import { InvalidInput, NotFound, OTheaterError } from '../errors.js';
import {
  isResolvingPromptSource,
  type PromptDerivedMode,
  type PromptLayerKind,
  type PromptOnMissingMode,
  type PromptPart,
  type PromptSource,
  type ResolvedPrompt,
  type ResolvingPromptSource,
} from '../ports/prompt-source.js';
import { isOfficialRoleId, ROLE_NAME_PATTERN } from '../registries/roles.js';
import { baseRoleOf } from '../roles/behavior.js';
import { registryRolePromptOf } from './role-prompt.js';

/** What the layered source needs to know about a role: its name and the role it extends. */
export interface PromptRoleInfo {
  readonly id: string;
  readonly extends?: string | null | undefined;
}

/** One source inside a layer: the official folder, one bundle, the user's folder. */
export interface PromptLayerSource {
  /** `builtin`, the id of the bundle, or `user`: the `source` of the parts it gives. */
  readonly label: string;
  readonly source: PromptSource;
}

/**
 * The sources of a layer, in the order of precedence (the last one wins). The `bundle` layer has
 * one per active bundle; the others have one. Asked on each call, so a bundle that is installed,
 * enabled or removed counts at once.
 */
export type PromptLayerProvider = () => Promise<readonly PromptLayerSource[]>;

export interface LayeredPromptSourceOptions {
  /**
   * `prompts.layers`: the layers that count, from the one that yields to the others to the one that
   * wins (the last). A layer that is not listed is not read. Default `[builtin, bundle, user]`.
   */
  readonly layers: readonly PromptLayerKind[];
  readonly providers: Readonly<Partial<Record<PromptLayerKind, PromptLayerProvider>>>;
  /** The roles of the registry (the dynamic one), asked on each call. */
  readonly roles: () => readonly PromptRoleInfo[];
  /** `prompts.derived.mode`. */
  readonly derivedMode: PromptDerivedMode;
  /** `prompts.on_missing`. */
  readonly onMissing: PromptOnMissingMode;
  /** Called with each prompt `resolve` produces (the daemon turns it into `prompt.layer_applied`). */
  readonly onResolved?: ((resolved: ResolvedPrompt) => void) | undefined;
}

/** The most `extends` links followed; the registry allows one, this only guards against a loop. */
const MAX_EXTENDS_DEPTH = 8;

/**
 * The prompt source of the daemon (Phase 11c, P4): the official prompts, the ones of the active
 * bundles and the user's, composed by `prompts.layers`. A layer wins PER ROLE: a file of the user
 * for `actor` replaces only the prompt of `actor`. A role that extends another one (`extends`)
 * follows `prompts.derived.mode` (`extend` appends its text to its parent's, `replace` swaps) and,
 * with no prompt of its own, `prompts.on_missing` (`fallback_to_parent` takes the parent's; `fail`
 * says it has none). Pure over the sources it is given: it reads nothing by itself.
 */
export class LayeredPromptSource implements ResolvingPromptSource {
  readonly #options: LayeredPromptSourceOptions;

  constructor(options: LayeredPromptSourceOptions) {
    this.#options = options;
  }

  async roles(): Promise<readonly string[]> {
    const names = new Set<string>();
    for (const { source } of await this.#sources()) {
      for (const role of await source.roles()) names.add(role);
    }
    // A derived role with no prompt of its own is listed when it can take its parent's.
    if (this.#options.onMissing === 'fallback_to_parent') {
      for (const info of this.#options.roles()) {
        const parent = info.extends ?? null;
        if (parent !== null && !names.has(info.id) && names.has(parent)) names.add(info.id);
      }
    }
    return [...names].sort();
  }

  async get(role: string): Promise<string> {
    return (await this.resolve(role)).text;
  }

  async resolve(role: string): Promise<ResolvedPrompt> {
    const resolved = await this.#resolve(role, 0);
    this.#options.onResolved?.(resolved);
    return resolved;
  }

  async #resolve(role: string, depth: number): Promise<ResolvedPrompt> {
    if (!ROLE_NAME_PATTERN.test(role)) throw new InvalidInput(`"${role}" is not a role name`);
    const parent = this.#options.roles().find((info) => info.id === role)?.extends ?? null;
    const own = await this.#own(role);

    if (parent === null || depth >= MAX_EXTENDS_DEPTH) {
      if (own === null) throw new NotFound(`No prompt for the role "${role}"`);
      return resolvedOf(role, 'own', [own], null);
    }
    if (own === null) {
      if (this.#options.onMissing === 'fail') {
        throw new NotFound(
          `No prompt for the role "${role}" (prompts.on_missing is "fail"; it extends "${parent}")`,
        );
      }
      const inherited = await this.#resolve(parent, depth + 1);
      return { ...inherited, role, mode: 'fallback', parent };
    }
    if (this.#options.derivedMode === 'replace') {
      return resolvedOf(role, 'replace', [own], parent);
    }
    let inherited: ResolvedPrompt | null = null;
    try {
      inherited = await this.#resolve(parent, depth + 1);
    } catch (error) {
      if (!(error instanceof NotFound)) throw error;
    }
    return resolvedOf(role, 'extend', [...(inherited?.parts ?? []), own], parent);
  }

  /** The sources of the listed layers, from the lowest to the highest precedence. */
  async #sources(): Promise<readonly PromptLayerSource[]> {
    const sources: PromptLayerSource[] = [];
    for (const kind of this.#options.layers) {
      const provider = this.#options.providers[kind];
      if (provider !== undefined) sources.push(...(await provider()));
    }
    return sources;
  }

  /** The prompt a layer has for the role itself: the highest layer that has one. */
  async #own(role: string): Promise<PromptPart | null> {
    let winner: PromptPart | null = null;
    for (const kind of this.#options.layers) {
      const provider = this.#options.providers[kind];
      if (provider === undefined) continue;
      for (const { label, source } of await provider()) {
        const text = await readOrNull(source, role);
        if (text !== null) winner = { role, layer: kind, source: label, text };
      }
    }
    return winner;
  }
}

async function readOrNull(source: PromptSource, role: string): Promise<string | null> {
  try {
    return await source.get(role);
  } catch (error) {
    if (error instanceof OTheaterError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

function resolvedOf(
  role: string,
  mode: ResolvedPrompt['mode'],
  parts: readonly PromptPart[],
  parent: string | null,
): ResolvedPrompt {
  const decisive = parts.at(-1);
  if (decisive === undefined) throw new InvalidInput(`The prompt of "${role}" has no parts`);
  return {
    role,
    text: parts.map((part) => part.text.trim()).join('\n\n'),
    parts,
    mode,
    layer: decisive.layer,
    source: decisive.source,
    parent,
  };
}

/** The text of a role prompt and, when the source knows them, where its parts came from. */
export interface RolePromptText {
  readonly rolePrompt: string;
  readonly rolePromptParts?: readonly PromptPart[] | undefined;
}

/**
 * The prompt of a role for `assemblePrefix`: `{ rolePrompt, rolePromptParts }`, to be spread into
 * the prefix input. A source that does not resolve (a plain `PromptSource`) gives the text only,
 * by `registryRolePromptOf` (P3). A new role (no `extends`) that no layer has a prompt for gets the
 * text of its contract from `registryRolePromptOf` too [proposta], so its session always has a role
 * section; a derived role follows `prompts.on_missing`.
 */
export async function rolePromptOf(source: PromptSource, role: string): Promise<RolePromptText> {
  if (!isResolvingPromptSource(source)) {
    return { rolePrompt: await registryRolePromptOf(source, role) };
  }
  try {
    const resolved = await source.resolve(role);
    return { rolePrompt: resolved.text, rolePromptParts: resolved.parts };
  } catch (error) {
    if (!(error instanceof NotFound) || isOfficialRoleId(role) || baseRoleOf(role) !== undefined) {
      throw error;
    }
    return { rolePrompt: await registryRolePromptOf(source, role) };
  }
}
