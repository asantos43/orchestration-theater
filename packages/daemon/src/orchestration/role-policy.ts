// SPDX-License-Identifier: MPL-2.0
import {
  effectFits,
  InvalidInput,
  roleBehaviorOf,
  toolVisibleToRole,
  type JsonObject,
  type PermissionRule,
  type RolePolicy,
  type ScenarioRecord,
  type ScenarioRegistry,
  type ToolDefinition,
} from '@otheater/core';
import { describeZodError, type DaemonConfig } from '../config.js';
import { FRAMEWORK_MCP_NAME } from '../mcp/access.js';
import {
  RolesConfigSchema,
  type POLICY_BROWSER_MODES,
  type POLICY_NATIVE_TOOLS,
  type PolicyRule,
  type RolesConfig,
  type RolePolicySettings,
} from '../role-policy-config.js';

/**
 * The tool policy of a role, from the configuration (architecture 5.2 and 5.8; Phase 4, P1; N99).
 * `policyOf` of the earlier steps was fixed in code; this is the same policy as the default and
 * the keys `roles.<role>.policy` change it.
 *
 * Layers, from the weakest to the strongest [proposta]:
 * 1. the default of the role;
 * 2. `roles.<role>.policy` of the daemon configuration;
 * 3. the `configOverride` of the scenario the role works for, after the one of the scenario it was
 *    promoted from (`originScenarioId`, a project for a task that came out of it), oldest first.
 * A layer replaces the keys it names (a list replaces the list) and leaves the rest alone.
 */

/** What a policy settles on after the layers: every key has a value. */
export interface PolicySettings {
  readonly nativeTools: readonly (typeof POLICY_NATIVE_TOOLS)[number][];
  readonly nativeShell: 'none' | 'shells';
  readonly network: { readonly allow: readonly string[] };
  readonly browser: (typeof POLICY_BROWSER_MODES)[number];
  readonly onAsk: 'reject' | 'rules';
  /** The rules of layer 2, ids still optional; they count only when `onAsk` is `rules`. */
  readonly rules: readonly PolicyRule[];
  /**
   * N182 (owner, 2026-11-20) [proposta]: `allow` lets a role that has `edit` or `write` in
   * `nativeTools` edit files inside its worktree with no request, for every client (layer 2 allows it
   * before the rules; Claude Code opens in `acceptEdits`, OpenCode puts `edit: allow`). `ask` sends
   * the edit to layer 2 like any other request. A key of its own and not a rule of `rules`, because
   * `rules` is replaced as a list: a user who writes rules would lose a default that lived there.
   */
  readonly editInWorktree: 'allow' | 'ask';
}

/**
 * Roles that write in their worktree; every other role only reads (5.4, "Fronteira de cada papel").
 * [proposta] The consultant writes too (P10, N86): its worktree is cut from the chat folder, and
 * what it writes there reaches the folder only through `scenarios.consultant_writes`, confined.
 */
const WRITING_ROLES: ReadonlySet<string> = new Set(['actor', 'consultant']);

/**
 * Tools of the framework server that open the network. [proposta] They are listed for a role only
 * while `network.allow` has a domain, so a role with an empty list has no tool that reaches out.
 */
export const NETWORK_TOOLS: ReadonlySet<string> = new Set(['http_get']);

/**
 * The tools of the browser (architecture 5.19). [proposta] A role gets them by `browser` of its
 * policy, never by the registry alone: `none` (the default) drops all of them, `read` drops the ones
 * whose effect is `external_write` (the registry says which acts on a page: click, fill, press_key)
 * and keeps the ones that only look, `full` keeps them all. This is how the effect of a tool enters
 * `mcpTools`: the policy reads `ToolDefinition.effect`, it does not keep a second list of writers.
 */
export const BROWSER_TOOLS: ReadonlySet<string> = new Set([
  'browser_open',
  'browser_read',
  'browser_screenshot',
  'browser_click',
  'browser_fill',
  'browser_press_key',
]);

/**
 * Roles that get the daemon's shells (`native_shell: shells`) by default. Owner decision of
 * 2026-11-17: the Actor works with the shells of the daemon (P3), every other role starts with none.
 * A project or a scenario can turn them off or on, for any role, with `native_shell`.
 */
const SHELL_ROLES: ReadonlySet<string> = new Set(['actor']);

/**
 * Whether a role writes in its worktree and gets the shells by default (Phase 11c, P3). The 7
 * official roles keep the two sets above: their ceiling (`maxEffectOf`) is what their tools can
 * already do, not what the policy gives (the Critic runs tests and still only reads). A role that
 * a bundle or the user brought gets them from its ceiling `max_effect`: a derived role has what
 * its parent has when the ceiling allows `local_write`, a new role has them when the ceiling does.
 */
function writingOf(role: string): { readonly writes: boolean; readonly shells: boolean } {
  const behavior = roleBehaviorOf(role);
  if (behavior === undefined || behavior.origin === 'builtin') {
    return { writes: WRITING_ROLES.has(role), shells: SHELL_ROLES.has(role) };
  }
  const fits = effectFits('local_write', behavior.ceiling);
  if (behavior.base === null) return { writes: fits, shells: fits };
  return {
    writes: fits && WRITING_ROLES.has(behavior.base),
    shells: fits && SHELL_ROLES.has(behavior.base),
  };
}

/** The policy of a role with no configuration: the default of the role, before any key changes it. */
export function defaultPolicySettings(role: string): PolicySettings {
  const { writes, shells } = writingOf(role);
  return {
    nativeTools: writes ? ['read', 'search', 'edit', 'write'] : ['read', 'search'],
    nativeShell: shells ? 'shells' : 'none',
    network: { allow: [] },
    browser: 'none',
    onAsk: 'reject',
    rules: [],
    // [V: real acceptance of 2026-11-20] Codex has no mode that edits with no request: the edit of
    // the Actor reached layer 2 and `on_ask: reject` cancelled the piece. [proposta] N182: the roles
    // that write get the edit inside the worktree by default; the others have nothing to edit.
    editInWorktree: writes ? 'allow' : 'ask',
  };
}

/** The settings after one more layer: the keys the layer names win. */
export function applyPolicyLayer(base: PolicySettings, layer: RolePolicySettings): PolicySettings {
  return {
    nativeTools: layer.native_tools === undefined ? base.nativeTools : unique(layer.native_tools),
    nativeShell: layer.native_shell ?? base.nativeShell,
    network: layer.network === undefined ? base.network : { allow: unique(layer.network.allow) },
    browser: layer.browser ?? base.browser,
    onAsk: layer.on_ask ?? base.onAsk,
    rules: layer.rules ?? base.rules,
    editInWorktree: layer.edit_in_worktree ?? base.editInWorktree,
  };
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/**
 * The tools of the framework server a role may call (architecture 5.3, "filtrado pelo registro"):
 * the ones the registry gives the role, minus the daemon's shells (effect `local_write`) unless
 * `native_shell` is `shells`, minus the tools that open the network unless `network.allow` has a
 * domain, and minus the `browser_*` tools the `browser` key does not give (see {@link BROWSER_TOOLS}).
 * [proposta] That the shells are the tools with effect `local_write` is the reading of the
 * registry of this step; P3 owns the registry and can change it.
 */
export function frameworkToolsOf(
  role: string,
  settings: PolicySettings,
  tools: readonly ToolDefinition[],
): string[] {
  return tools
    .filter((tool) => toolVisibleToRole(tool, role))
    .filter((tool) => settings.nativeShell === 'shells' || tool.effect !== 'local_write')
    .filter((tool) => settings.network.allow.length > 0 || !NETWORK_TOOLS.has(tool.name))
    .filter((tool) => browserToolAllowed(tool, settings.browser))
    .map((tool) => tool.name);
}

function browserToolAllowed(tool: ToolDefinition, mode: PolicySettings['browser']): boolean {
  if (!BROWSER_TOOLS.has(tool.name)) return true;
  if (mode === 'none') return false;
  return mode === 'full' || tool.effect !== 'external_write';
}

/** The id a rule gets when the configuration names none: its place in the final list. */
export function defaultRuleId(index: number): string {
  return `rules[${String(index)}]`;
}

/** The rules of the settings as the port carries them, every one with its id. */
export function permissionRulesOf(settings: PolicySettings): PermissionRule[] {
  return settings.rules.map((rule, index) => ({
    id: rule.id ?? defaultRuleId(index),
    action: rule.action,
    ...(rule.kind === undefined ? {} : { kind: rule.kind }),
    ...(rule.tool === undefined ? {} : { tool: rule.tool }),
    ...(rule.path === undefined ? {} : { path: rule.path }),
  }));
}

/**
 * Refuses what only the merged layers show (N99): a rule that releases the network (kind `fetch`)
 * when `network.allow` is empty, so the rule could never hold and the file says something it
 * cannot do. The other openings N99 forbids are refused by the schema, per rule.
 */
export function assertRulesOpenNothingForbidden(role: string, settings: PolicySettings): void {
  if (settings.onAsk !== 'rules' || settings.network.allow.length > 0) return;
  const rule = settings.rules.find(
    (candidate) => candidate.action === 'allow' && candidate.kind?.toLowerCase() === 'fetch',
  );
  if (rule !== undefined) {
    throw new InvalidInput(
      `roles.${role}.policy.rules: a rule that allows kind "fetch" needs domains in network.allow; the network outside network.allow is always rejected (N99)`,
    );
  }
}

/** The neutral policy of a role for the settings the layers settled on. */
export function buildRolePolicy(
  role: string,
  settings: PolicySettings,
  tools: readonly ToolDefinition[],
): RolePolicy {
  return {
    nativeTools: settings.nativeTools,
    nativeShell: settings.nativeShell,
    mcpServers: [FRAMEWORK_MCP_NAME],
    mcpTools: { [FRAMEWORK_MCP_NAME]: frameworkToolsOf(role, settings, tools) },
    onAsk: settings.onAsk,
    ...(settings.onAsk === 'rules' ? { rules: permissionRulesOf(settings) } : {}),
    editInWorktree: settings.editInWorktree,
    bypass: 'forbidden',
    writeScope: 'worktree',
    network: { allow: settings.network.allow },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Puts `value` at `path`; an object lands key by key, so it merges with what is there. */
function setDeep(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let node = target;
  for (const key of path.slice(0, -1)) {
    const next = node[key];
    if (isObject(next)) {
      node = next;
    } else {
      const fresh: Record<string, unknown> = {};
      node[key] = fresh;
      node = fresh;
    }
  }
  const last = path.at(-1);
  if (last === undefined) return;
  if (isObject(value)) {
    for (const [key, inner] of Object.entries(value)) setDeep(node, [last, key], inner);
    if (Object.keys(value).length === 0 && !isObject(node[last])) node[last] = {};
  } else {
    node[last] = value;
  }
}

/**
 * The `roles` part of a `configOverride`, checked like the `roles` of the configuration: a key
 * written as a dotted path (`roles.actor.policy.native_shell`) or as nested objects both count, and
 * the opening N99 forbids is refused, here as in the daemon configuration. Keys that do not start
 * with `roles` are the business of other readers and are left alone.
 */
export function parseRolesOverride(configOverride: JsonObject, source: string): RolesConfig {
  const tree: Record<string, unknown> = {};
  // The shorter paths first, so `roles.actor.policy.native_shell` refines a `roles` object next to it.
  const entries = Object.entries(configOverride).sort(
    ([a], [b]) => a.split('.').length - b.split('.').length,
  );
  for (const [key, value] of entries) {
    if (key === 'roles' || key.startsWith('roles.')) setDeep(tree, key.split('.'), value);
  }
  const raw = tree.roles ?? {};
  const parsed = RolesConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidInput(`${source}: roles: ${describeZodError(parsed.error)}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/** The policy layers of {@link parseRolesOverride}. */
export function rolesOverrideOf(configOverride: JsonObject, source: string): RolePolicyLayers {
  return parseRolesOverride(configOverride, source) as RolePolicyLayers;
}

/** `roles` as the configuration and an override carry it. */
export type RolePolicyLayers = Readonly<
  Record<string, { readonly policy?: RolePolicySettings } | undefined>
>;

/** What `resolveRolePolicy` reads. */
export interface RolePolicyResolver {
  readonly config: Pick<DaemonConfig, 'roles'>;
  readonly scenarios: Pick<ScenarioRegistry, 'get'>;
  /** The registry of tools (`registries.tools.list()`). */
  readonly tools: () => readonly ToolDefinition[];
}

/** How far up the `originScenarioId` chain the layers go; a longer one is a loop or a mistake. */
const MAX_ORIGIN_DEPTH = 8;

/** The scenario and the ones it came from, oldest first. */
export async function scenarioChain(
  scenarios: Pick<ScenarioRegistry, 'get'>,
  scenarioId: string,
): Promise<ScenarioRecord[]> {
  const chain: ScenarioRecord[] = [];
  const seen = new Set<string>();
  let next: string | null = scenarioId;
  while (next !== null && !seen.has(next) && chain.length < MAX_ORIGIN_DEPTH) {
    seen.add(next);
    const record = await scenarios.get(next);
    if (record === undefined) break;
    chain.unshift(record);
    next = record.originScenarioId;
  }
  return chain;
}

/**
 * The policy of `role` for the work of `scenarioId` (none: the daemon configuration alone). Rejects
 * with `InvalidInput` when a `configOverride` tries to open what N99 forbids.
 */
export async function resolveRolePolicy(
  resolver: RolePolicyResolver,
  role: string,
  scenarioId?: string,
): Promise<RolePolicy> {
  let settings = defaultPolicySettings(role);
  // A derived role inherits the policy of its parent (Phase 11c, P3): the keys of the parent's
  // layers come first and the ones of the role itself win.
  const parent = roleBehaviorOf(role)?.base ?? undefined;
  const names = parent !== undefined && parent !== role ? [parent, role] : [role];
  const chain = scenarioId === undefined ? [] : await scenarioChain(resolver.scenarios, scenarioId);
  for (const name of names) {
    const global = (resolver.config.roles as RolePolicyLayers)[name]?.policy;
    if (global !== undefined) settings = applyPolicyLayer(settings, global);
  }
  for (const record of chain) {
    const layers = rolesOverrideOf(record.configOverride, `scenario "${record.id}" configOverride`);
    for (const name of names) {
      const layer = layers[name]?.policy;
      if (layer !== undefined) settings = applyPolicyLayer(settings, layer);
    }
  }
  assertRulesOpenNothingForbidden(role, settings);
  return buildRolePolicy(role, settings, resolver.tools());
}
