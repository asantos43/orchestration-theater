// SPDX-License-Identifier: MPL-2.0
import { VaultLocked, type ScenarioRegistry, type SecretVault } from '@otheater/core';
import type { AskApproval } from '../browser/approval.js';
import type { Logger } from '../logger.js';
import { scenarioChain } from '../orchestration/role-policy.js';
import type { ActivePlugin } from './aggregate.js';
import { askProducerToApprove, type ApprovalOutcome } from './approval.js';
import { PluginCallError } from './process-pool.js';
import {
  PLUGIN_DEFAULT_TARGET,
  PLUGIN_TARGET_NAME_PATTERN,
  type PluginNotice,
  type PluginNoticeSink,
  type PluginRuntimeConfig,
} from './runtime-config.js';
import { PluginSecrets } from './secrets.js';

/**
 * The targets of a plugin (Phase 11c, P7; D11, N349): the same server run against more than one
 * place (a staging and a production, two accounts), each with its own secrets. The manifest
 * declares them in `targets`; `default` always exists, declared or not.
 *
 * - The scenario, or the task, picks one in `plugins.<id>.target` of its `configOverride` (flat
 *   dotted key or nested; the layers of the chain of origin go from the oldest and the last wins).
 *   With no choice, `plugins.targets.default` applies.
 * - The secrets of a target are in the vault under `plugin/<id>/<target>/<NAME>`; the default
 *   target also reads `plugin/<id>/<NAME>`.
 * - A target without a secret follows `plugins.targets.on_missing`: `fail` refuses the call;
 *   `ask` asks the Producer whether the default target may be used instead. Either way a
 *   `plugin.target_missing` event goes out, once for each situation. [proposta]
 * - A target the manifest does not declare, or a name that is not valid, refuses the call with the
 *   same event.
 * - A plugin whose manifest declares no `targets` is not touched: it keeps the keys and the
 *   process it has today, and `plugins.<id>.target` only matters if it names something other than
 *   `default`, which is refused (`unknown_target`). [proposta]
 */

/** What a layer of `configOverride` says of the target of one plugin. */
type LayerTarget = { readonly target: string | undefined } | { readonly invalid: string };

/** The key (flat, dotted) of a scenario that picks the target of the plugin `id`. */
export function pluginTargetOverrideKey(id: string): string {
  return `plugins.${id}.target`;
}

function layerTarget(override: Readonly<Record<string, unknown>>, id: string): LayerTarget {
  const plugins = override.plugins;
  const entry =
    typeof plugins === 'object' && plugins !== null && !Array.isArray(plugins)
      ? (plugins as Record<string, unknown>)[id]
      : undefined;
  const nested =
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? (entry as Record<string, unknown>).target
      : undefined;
  const value = override[pluginTargetOverrideKey(id)] ?? nested;
  if (value === undefined) return { target: undefined };
  if (typeof value !== 'string' || !PLUGIN_TARGET_NAME_PATTERN.test(value)) {
    return { invalid: typeof value === 'string' ? value : JSON.stringify(value) };
  }
  return { target: value };
}

/**
 * The target the scenario (or its chain of origin) names for the plugin `id`, in
 * `plugins.<id>.target`; `undefined` when it names none (then `plugins.targets.default` applies) and
 * also when the name is not valid (the call of the plugin refuses it with its own event). The
 * delivery `applied_change` of a workflow reads it, so the receipt carries the target the server
 * of the plugin really ran against. [proposta]
 */
export async function scenarioPluginTarget(
  scenarios: Pick<ScenarioRegistry, 'get'>,
  id: string,
  project: string,
): Promise<string | undefined> {
  let target: string | undefined;
  for (const record of await scenarioChain(scenarios, project)) {
    const layer = layerTarget(record.configOverride, id);
    if ('invalid' in layer) return undefined;
    if (layer.target !== undefined) target = layer.target;
  }
  return target;
}

/** What names a target in an event: never empty and never longer than the event allows. */
function shown(name: string): string {
  return name === '' ? '(empty)' : name.slice(0, 128);
}

export interface PluginTargetsOptions {
  readonly vault: SecretVault;
  readonly scenarios: Pick<ScenarioRegistry, 'get'>;
  /** Read at each use, so `plugins.targets.*` applies without restarting the daemon. */
  readonly runtime: () => PluginRuntimeConfig;
  readonly logger: Logger;
  /** Where the `target_missing` notice goes besides the log (it becomes the event). */
  readonly onNotice?: PluginNoticeSink | undefined;
  /** The question to the Producer for `plugins.targets.on_missing: ask`; none: nobody to ask. */
  readonly ask?: AskApproval | undefined;
}

interface Base {
  readonly plugin: string;
  readonly project: string;
}
type Told = Omit<Extract<PluginNotice, { kind: 'target_missing' }>, 'kind' | 'plugin' | 'project'>;

/**
 * Chooses the target a plugin runs for in a project, before its process is used. Rejects with
 * `PluginCallError` `unavailable` when the call cannot go on; the aggregator turns that into the
 * `plugin_unavailable` result, as for any other plugin that cannot start.
 */
export class PluginTargets {
  readonly #options: PluginTargetsOptions;
  readonly #secrets: PluginSecrets;
  /** The last situation told for a plugin in a project, so a repeated call does not repeat it. */
  readonly #told = new Map<string, string>();
  /** What the Producer answered for a target that had no secret, until it has one. */
  readonly #decided = new Map<string, 'fallback' | 'refused'>();
  readonly #asking = new Map<string, Promise<ApprovalOutcome>>();

  constructor(options: PluginTargetsOptions) {
    this.#options = options;
    this.#secrets = new PluginSecrets(options.vault);
  }

  /**
   * The target of the plugin in the project; `undefined` when the plugin declares no `targets`
   * (nothing changes for it).
   */
  async resolve(plugin: ActivePlugin, project: string): Promise<string | undefined> {
    const declared = plugin.manifest.targets;
    const chosen = await this.#chosen(plugin.id, project);
    const base: Base = { plugin: plugin.id, project };
    if ('invalid' in chosen) return this.#refuse(base, shown(chosen.invalid), 'invalid_target');
    if (declared === undefined) {
      if (chosen.target === undefined || chosen.target === PLUGIN_DEFAULT_TARGET) return undefined;
      return this.#refuse(base, chosen.target, 'unknown_target');
    }
    const runtime = this.#options.runtime();
    const known = new Set([PLUGIN_DEFAULT_TARGET, ...declared.map((target) => target.name)]);
    const name = chosen.target ?? runtime.defaultTarget;
    if (!known.has(name)) return this.#refuse(base, name, 'unknown_target');
    const names = plugin.manifest.secrets;
    if (names.length === 0) return name;

    const missing = await this.#missing(plugin.id, names, name, runtime.defaultTarget);
    // A vault that cannot be read now: the start says so (`pluginExtraEnv`), as for any plugin.
    if (missing === 'locked') return name;
    const key = `${project}\u0000${plugin.id}\u0000${name}`;
    if (missing.length === 0) {
      this.#decided.delete(key);
      this.#told.delete(`${project}\u0000${plugin.id}`);
      return name;
    }
    const fallback = runtime.defaultTarget;
    if (runtime.targetOnMissing === 'ask' && name !== fallback && known.has(fallback)) {
      const there = await this.#missing(plugin.id, names, fallback, fallback);
      if (Array.isArray(there) && there.length === 0) {
        const answer = await this.#decide(key, project, plugin.id, name, missing, fallback);
        if (answer === 'fallback') {
          this.#tell(base, {
            target: name,
            reason: 'no_secret',
            outcome: 'fallback',
            fallback,
            secrets: missing,
          });
          return fallback;
        }
      }
    }
    return this.#refuse(base, name, 'no_secret', missing);
  }

  // ---- internals ----

  async #chosen(id: string, project: string): Promise<LayerTarget> {
    let target: string | undefined;
    for (const record of await scenarioChain(this.#options.scenarios, project)) {
      const layer = layerTarget(record.configOverride, id);
      if ('invalid' in layer) return layer;
      if (layer.target !== undefined) target = layer.target;
    }
    return { target };
  }

  /** The names that have no value in the target; `locked` when the vault cannot be read now. */
  async #missing(
    id: string,
    names: readonly string[],
    target: string,
    defaultTarget: string,
  ): Promise<readonly string[] | 'locked'> {
    try {
      const found = await this.#secrets.resolveTarget(id, names, target, target === defaultTarget);
      return found.missing;
    } catch (error) {
      if (error instanceof VaultLocked) return 'locked';
      throw error;
    }
  }

  async #decide(
    key: string,
    project: string,
    id: string,
    target: string,
    missing: readonly string[],
    fallback: string,
  ): Promise<'fallback' | 'refused'> {
    const before = this.#decided.get(key);
    if (before !== undefined) return before;
    let pending = this.#asking.get(key);
    if (pending === undefined) {
      pending = askProducerToApprove(
        this.#options.ask,
        project,
        `The target "${target}" of the plugin "${id}" has no value for ${missing.join(', ')}. Use the target "${fallback}" instead?`,
        {
          approve: `Run the plugin with the target "${fallback}" while "${target}" has no secret.`,
          deny: 'Refuse the call; the plugin does not start in this project.',
        },
      ).finally(() => {
        this.#asking.delete(key);
      });
      this.#asking.set(key, pending);
    }
    const outcome = await pending;
    // Nobody to ask, or no answer: nothing is remembered, and the next call asks again.
    if (outcome === 'approval_unavailable' || outcome === 'approval_cancelled') return 'refused';
    const decision = outcome === 'approved' ? 'fallback' : 'refused';
    this.#decided.set(key, decision);
    return decision;
  }

  #refuse(
    base: Base,
    target: string,
    reason: 'no_secret' | 'unknown_target' | 'invalid_target',
    secrets?: readonly string[],
  ): never {
    this.#tell(base, {
      target,
      reason,
      outcome: 'refused',
      ...(secrets === undefined ? {} : { secrets }),
    });
    const detail =
      reason === 'no_secret'
        ? `the target "${target}" has no value for ${(secrets ?? []).join(', ')}. Set them with "ot plugin secret set ${base.plugin} <NAME> --target ${target}".`
        : reason === 'unknown_target'
          ? `the target "${target}" is not one the plugin declares.`
          : `"${target}" is not a valid target name.`;
    throw new PluginCallError('unavailable', `The server of the plugin does not start: ${detail}`);
  }

  /** Says it in the log and in the notice, once for each situation of a plugin in a project. */
  #tell(base: Base, what: Told): void {
    const signature = JSON.stringify(what);
    const key = `${base.project}\u0000${base.plugin}`;
    if (this.#told.get(key) === signature) return;
    this.#told.set(key, signature);
    this.#options.logger.warn(
      { ...base, ...what },
      what.outcome === 'fallback'
        ? 'the target of the plugin has no secret; the default target is used with the ok of the Producer'
        : 'the target of the plugin cannot be used; the server does not start in this project',
    );
    try {
      this.#options.onNotice?.({ kind: 'target_missing', ...base, ...what });
    } catch (error) {
      this.#options.logger.warn(
        { err: error, kind: 'target_missing' },
        'plugin notice sink failed',
      );
    }
  }
}
