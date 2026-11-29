// SPDX-License-Identifier: MPL-2.0
import type { PluginManifest } from '@otheater/core';
import {
  BUILTIN_STEP_TYPES,
  effectsOfStep,
  type PublicWrite,
  type StepTypeSpec,
  type ValidWorkflow,
} from '@otheater/workflows';
import { PLUGIN_TOOL_SEPARATOR } from '../plugins/aggregate.js';

/**
 * What a bundle asks for, shown before it is installed (docs/24 section 9, N298; plan of Phase
 * 11b, P9, and of Phase 11c, P5). Each section says what it asks for (the `workflows` section reads
 * the validated definitions, never what the author says: the tools a `call_tool` node names and a
 * `requires.tools` entry, the plugins in `requires.plugins`, and the effects and public writes of
 * the step types its nodes use: `StepTypeSpec.effects` (or `effectsFor`, by the params of the node) and `publicWrites`), and the bundle asks for
 * the sum ({@link mergePermissions}). [proposta] The kinds of the keys below (`tool`, `plugin`,
 * `effect`, `public_write`) and the rule that `none` is not an effect worth showing.
 */
export interface BundlePermissions {
  /** The tools it may call (`call_tool` and `requires.tools`), sorted. */
  readonly tools: readonly string[];
  /** The plugins it requires (`requires.plugins`), sorted. */
  readonly plugins: readonly string[];
  /** What its steps can cause besides nothing: `agent`, `write_code_host`, `tool`..., sorted. */
  readonly effects: readonly string[];
  /** The writes others see (`push`, `comment`, `label`) that a node of it may do, sorted. */
  readonly publicWrites: readonly PublicWrite[];
}

function sorted<T extends string>(values: Iterable<T>): T[] {
  return [...new Set(values)].sort();
}

/** No permission: what a section that asks for nothing contributes. */
export const NO_PERMISSIONS: BundlePermissions = {
  tools: [],
  plugins: [],
  effects: [],
  publicWrites: [],
};

/** The sum of the permissions of the sections of a bundle, each kind sorted and without repeats. */
export function mergePermissions(all: readonly BundlePermissions[]): BundlePermissions {
  return {
    tools: sorted(all.flatMap((permissions) => permissions.tools)),
    plugins: sorted(all.flatMap((permissions) => permissions.plugins)),
    effects: sorted(all.flatMap((permissions) => permissions.effects)),
    publicWrites: sorted(all.flatMap((permissions) => permissions.publicWrites)),
  };
}

/** The permissions of a set of validated definitions (the workflows of one bundle). */
export function describeWorkflowPermissions(
  workflows: readonly ValidWorkflow[],
  stepTypes: readonly StepTypeSpec[] = BUILTIN_STEP_TYPES,
): BundlePermissions {
  const specs = new Map(stepTypes.map((spec) => [spec.id, spec]));
  const tools = new Set<string>();
  const plugins = new Set<string>();
  const effects = new Set<string>();
  const publicWrites = new Set<PublicWrite>();
  for (const workflow of workflows) {
    for (const tool of workflow.definition.requires?.tools ?? []) tools.add(tool);
    for (const plugin of workflow.definition.requires?.plugins ?? []) plugins.add(plugin);
    for (const node of Object.values(workflow.nodes)) {
      const spec = specs.get(node.step);
      if (spec === undefined) continue;
      for (const effect of effectsOfStep(spec, node.params))
        if (effect !== 'none') effects.add(effect);
      for (const write of spec.publicWrites(node.params)) publicWrites.add(write);
      const tool = node.step === 'call_tool' ? node.params.tool : undefined;
      if (typeof tool === 'string') tools.add(tool);
    }
  }
  return {
    tools: sorted(tools),
    plugins: sorted(plugins),
    effects: sorted(effects),
    publicWrites: sorted(publicWrites),
  };
}

/** The permissions as flat keys (`tool:x`, `plugin:x`, `effect:x`, `public_write:x`), to compare and to record. */
export function permissionKeys(permissions: BundlePermissions): string[] {
  return [
    ...permissions.tools.map((name) => `tool:${name}`),
    ...permissions.plugins.map((name) => `plugin:${name}`),
    ...permissions.effects.map((name) => `effect:${name}`),
    ...permissions.publicWrites.map((name) => `public_write:${name}`),
  ];
}

/**
 * The keys of `next` that the Producer had not approved: all of them in a first install, and only
 * what an update adds when the bundle was installed before (docs/24 section 9: an update that
 * brings a new permission asks again).
 */
export function addedPermissions(approved: readonly string[], next: BundlePermissions): string[] {
  const known = new Set(approved);
  return permissionKeys(next).filter((key) => !known.has(key));
}

/**
 * The permissions of the plugins of one bundle (Phase 11c, P6), read from their validated
 * manifests, never from what the author says: the plugin and its tools (`<id>__<tool>`, the names
 * the workflows and the roles use), and as effects what each one can cause: `plugin_<effect>` for a
 * tool that is not `read` (`plugin_local_write`, `plugin_network`, `plugin_external_write`),
 * `plugin_server_stdio` or `plugin_server_http` for how its server runs, and `plugin_secrets` when it
 * asks for names from the vault. [proposta] The names of the effects.
 */
export function describePluginPermissions(manifests: readonly PluginManifest[]): BundlePermissions {
  const tools = new Set<string>();
  const plugins = new Set<string>();
  const effects = new Set<string>();
  for (const manifest of manifests) {
    plugins.add(manifest.id);
    effects.add(`plugin_server_${manifest.server.type}`);
    if (manifest.secrets.length > 0) effects.add('plugin_secrets');
    for (const tool of manifest.tools) {
      tools.add(`${manifest.id}${PLUGIN_TOOL_SEPARATOR}${tool.name}`);
      if (tool.effects !== 'read') effects.add(`plugin_${tool.effects}`);
    }
  }
  return {
    tools: sorted(tools),
    plugins: sorted(plugins),
    effects: sorted(effects),
    publicWrites: [],
  };
}
