// SPDX-License-Identifier: MPL-2.0
import {
  DEFAULT_ROLE_ESCALATION_MODE,
  DEFAULT_ROLE_MAX_EFFECT,
  isKnownRole,
  NO_RULE,
  OFFICIAL_ROLE_IDS,
  PERMISSION_RULE_ACTIONS,
  ROLE_COLLISION_MODES,
  ROLE_DEFAULT_MAX_EFFECTS,
  ROLE_ESCALATION_MODES,
  ROLE_PLUGIN_CEILING_MODES,
  ROLE_NAME_PATTERN,
  ROLE_UNKNOWN_IN_CONFIG_MODES,
  RoleContractSchema,
} from '@otheater/core';
import { z } from 'zod';
import { roleExecutorKeys, rolesBlockKeys } from './role-executors-config.js';

/**
 * `roles.<role>.policy`: the tool policy of a role, as the configuration, a project and a scenario
 * write it (architecture 5.2 and 5.8, Phase 4 P1; N99). Every key is optional: what a key leaves
 * out is the default of the role (`defaultPolicySettings`), which is the policy the daemon used
 * before the policy had a configuration. [proposta] The key names; the architecture fixes only
 * `roles.<role>.policy`.
 *
 * The override opens only what is safe (N99): the daemon's shells (`native_shell: shells`), the
 * network domains and the native write tools. The bypass of a permission, the shell of the client
 * and a write outside the worktree stay forbidden: their keys exist so a file that tries to open
 * them is refused with a message that says so, and not ignored in silence.
 */

/**
 * Native tools of a role (the neutral names of `RolePolicy.nativeTools`). `web` (issue #563, N418)
 * is the web search and fetch of the client itself, granted with no request: layer 2 would reject a
 * fetch outside `network.allow`, and a search has no host. No default role has it; the consultant of
 * the chat gets it through `scenarios.consultant_web` [proposta].
 */
export const POLICY_NATIVE_TOOLS = ['read', 'search', 'edit', 'write', 'web'] as const;

/** `none`: no shell. `shells`: the shells of the daemon (P3). The shell of the client is never a value. */
export const POLICY_NATIVE_SHELL_MODES = ['none', 'shells'] as const;

/**
 * The browser tools of the framework server (`browser_*`, architecture 5.19) a role gets
 * [proposta]. `none`: no browser tool. `read`: the tools that only look (`browser_open`,
 * `browser_read`, `browser_screenshot`: the tools whose effect is not `external_write`). `full`:
 * also the ones that act on a page (`browser_click`, `browser_fill`, `browser_press_key`: effect
 * `external_write`). The rest of the rules (domains, local and file URLs, approval) is the `browser`
 * block of the configuration.
 */
export const POLICY_BROWSER_MODES = ['none', 'read', 'full'] as const;

/**
 * `reject`: every request that reaches layer 2 is rejected. `rules`: the rules of
 * `roles.<role>.policy.rules` answer it, and what no rule matches is rejected (P2).
 */
export const POLICY_ON_ASK_MODES = ['reject', 'rules'] as const;

/** Modes of `on_ask` the daemon accepts today: P2 opened `rules`. */
export const POLICY_ON_ASK_AVAILABLE: readonly (typeof POLICY_ON_ASK_MODES)[number][] = [
  'reject',
  'rules',
];

/**
 * `allow`: a role with `edit` or `write` in `native_tools` edits files inside its worktree with no
 * request, for every client (N182, owner, 2026-11-20). `ask`: the edit reaches layer 2 like any other
 * request and `on_ask` and `rules` answer it. The default is `allow` for the roles that write and
 * `ask` for the others. The writes outside the worktree are rejected in both (N99).
 */
export const POLICY_EDIT_IN_WORKTREE_MODES = ['allow', 'ask'] as const;

/** How many rules one `policy.rules` list may have. [proposta] */
export const POLICY_RULES_MAX = 100;

/**
 * Names the client's own shell goes by, in the `tool` of a rule (lower case). A rule that releases
 * one of them is refused (N99): the shell of the client is never opened. [proposta] The list is of
 * the tools of Phase 0 (Claude Code `Bash`, Codex and OpenCode `shell`/`bash`); a client that names
 * its shell differently is still rejected at run time through the ACP kind `execute`.
 */
export const CLIENT_SHELL_TOOL_NAMES: readonly string[] = [
  'bash',
  'shell',
  'sh',
  'zsh',
  'execute',
  'exec',
  'terminal',
  'powershell',
  'cmd',
];

/** ACP kinds that no rule releases: the shell of the client and the change of mode (N99). */
export const FORBIDDEN_RULE_KINDS: readonly string[] = ['execute', 'switch_mode'];

const RULE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A path pattern that leaves the worktree: absolute (`/`, `\`, `C:`), `~`, or with a `..` segment. */
function leavesWorktree(pattern: string): boolean {
  const flat = pattern.replaceAll('\\', '/');
  return (
    flat.startsWith('/') ||
    flat.startsWith('~') ||
    /^[A-Za-z]:/.test(flat) ||
    flat.split('/').includes('..')
  );
}

/**
 * One rule of `roles.<role>.policy.rules` (Phase 4, P2). [proposta] The format: `action` and at
 * least one of `kind`, `tool`, `path`; `id` is optional (the daemon names the rule `rules[<index>]`
 * then). Unknown keys are refused. A rule that releases (`allow`) what N99 forbids is refused here:
 * the client's shell (kind `execute`, a shell tool name), a change of mode (kind `switch_mode`) and
 * a write outside the worktree (a `path` that is absolute, starts with `~` or has `..`). The network
 * outside `network.allow` depends on the merged layers, so `resolveRolePolicy` checks it.
 */
export const PolicyRuleSchema = z
  .strictObject({
    id: z
      .string()
      .min(1)
      .max(64)
      .regex(RULE_ID_PATTERN, {
        message: 'rules[].id: letters, digits, ".", "_" and "-", starting with a letter or digit',
      })
      .refine((id) => id !== NO_RULE, {
        message: `rules[].id: "${NO_RULE}" is reserved for "no rule decided"`,
      })
      .optional(),
    action: z.enum(PERMISSION_RULE_ACTIONS, {
      error: (issue) =>
        `rules[].action: ${JSON.stringify(issue.input)} is not accepted; use "allow" or "reject"`,
    }),
    kind: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_*-]+$/, {
        message: 'rules[].kind: an ACP tool kind (read, edit, fetch...), "*" stands for any run',
      })
      .optional(),
    tool: z.string().min(1).max(128).optional(),
    path: z.string().min(1).max(512).optional(),
  })
  .superRefine((rule, ctx) => {
    if (rule.kind === undefined && rule.tool === undefined && rule.path === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a rule names at least one of "kind", "tool" and "path"',
      });
    }
    if (rule.action !== 'allow') return;
    if (rule.kind !== undefined && FORBIDDEN_RULE_KINDS.includes(rule.kind.toLowerCase())) {
      ctx.addIssue({
        code: 'custom',
        path: ['kind'],
        message: `rules[].kind: ${JSON.stringify(rule.kind)} cannot be allowed: ${
          rule.kind.toLowerCase() === 'execute'
            ? "the client's own shell is always rejected"
            : 'a change of mode is the way into a bypass and is always rejected'
        } (N99)`,
      });
    }
    if (rule.tool !== undefined && CLIENT_SHELL_TOOL_NAMES.includes(rule.tool.toLowerCase())) {
      ctx.addIssue({
        code: 'custom',
        path: ['tool'],
        message: `rules[].tool: ${JSON.stringify(rule.tool)} is the client's own shell and cannot be allowed (N99)`,
      });
    }
    if (rule.path !== undefined && leavesWorktree(rule.path)) {
      ctx.addIssue({
        code: 'custom',
        path: ['path'],
        message: `rules[].path: ${JSON.stringify(rule.path)} leaves the worktree; a path pattern is relative to it, with no "..", and a write outside it is always rejected (N99)`,
      });
    }
  });
export type PolicyRule = z.output<typeof PolicyRuleSchema>;

/** The list of rules: bounded, and an explicit id appears once. */
export const PolicyRulesSchema = z
  .array(PolicyRuleSchema)
  .max(POLICY_RULES_MAX, { message: `rules: at most ${String(POLICY_RULES_MAX)} rules` })
  .superRefine((rules, ctx) => {
    const seen = new Set<string>();
    rules.forEach((rule, index) => {
      if (rule.id === undefined) return;
      if (seen.has(rule.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'id'],
          message: `rules[].id: ${JSON.stringify(rule.id)} appears twice`,
        });
      }
      seen.add(rule.id);
    });
  });

const forbidden = (key: string, why: string) => ({
  error: (issue: { input?: unknown }) =>
    `${key}: ${JSON.stringify(issue.input)} is refused: ${why} (N99)`,
});

const HOST_LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
/** `host.tld` or `*.host.tld`: at least two labels, so `*.com` and a lone `*` do not match. */
const DOMAIN_PATTERN = new RegExp(`^(\\*\\.)?${HOST_LABEL}(\\.${HOST_LABEL})+$`);

/**
 * A domain of `network.allow`: a host name, or `*.` and a host name for its subdomains. A bare `*`,
 * a scheme, a port, a path, a single label and a wildcard over a top-level domain (`*.com`) are
 * refused: the list must say which sites the role may reach, and layer 3 (P4) compares host names.
 * `localhost` is accepted as is. A wildcard over a public suffix such as `*.co.uk` passes: the
 * daemon has no suffix list [N].
 */
export const PolicyDomainSchema = z
  .string()
  .transform((text) => text.trim().toLowerCase())
  .refine((text) => text === 'localhost' || DOMAIN_PATTERN.test(text), {
    message:
      'network.allow takes host names (example.com) or subdomain patterns (*.example.com), without scheme, port or path; a lone "*" or a wildcard over a top-level domain is refused (N99)',
  });

/** One `roles.<role>.policy`, every key optional (see the module comment). */
export const RolePolicySettingsSchema = z.strictObject({
  native_tools: z.array(z.enum(POLICY_NATIVE_TOOLS)).optional(),
  native_shell: z
    .enum(POLICY_NATIVE_SHELL_MODES, {
      error: (issue) =>
        `native_shell: ${JSON.stringify(issue.input)} is refused: accepted values are "none" and "shells" (the daemon's shells); the shell of the client itself is always forbidden (N99)`,
    })
    .optional(),
  network: z.strictObject({ allow: z.array(PolicyDomainSchema) }).optional(),
  browser: z.enum(POLICY_BROWSER_MODES).optional(),
  on_ask: z
    .enum(POLICY_ON_ASK_MODES)
    .refine((mode) => POLICY_ON_ASK_AVAILABLE.includes(mode), {
      message: `on_ask: accepted values are ${POLICY_ON_ASK_AVAILABLE.map((mode) => `"${mode}"`).join(' and ')}`,
    })
    .optional(),
  rules: PolicyRulesSchema.optional(),
  edit_in_worktree: z.enum(POLICY_EDIT_IN_WORKTREE_MODES).optional(),
  bypass: z
    .literal(
      'forbidden',
      forbidden('bypass', 'a permission is never bypassed; the only value is "forbidden"'),
    )
    .optional(),
  write_scope: z
    .literal(
      'worktree',
      forbidden(
        'write_scope',
        'a role writes only inside its worktree; the only value is "worktree"',
      ),
    )
    .optional(),
});
export type RolePolicySettings = z.output<typeof RolePolicySettingsSchema>;

/**
 * `roles.<role>`: the tool policy (Phase 4) and, from Phase 5 (P13, `role-executors-config.ts`),
 * the Executors of the role: `executors`, `when_exhausted` and `requires`.
 */
export const RoleConfigSchema = z.strictObject({
  policy: RolePolicySettingsSchema.optional(),
  ...roleExecutorKeys,
});

/**
 * The `roles` block: one optional entry per role of the registry, and the keys that belong to the
 * block (`preset`, `capability_check`, `allowed_profiles`...). [proposta] An object with the known
 * roles, not a free map, so a typo in a role name is refused. Every key is optional and has no
 * default here: a layer that says nothing leaves the layers below it alone (`resolveRoleExecutors`
 * applies the defaults).
 */
/** The short name of a role of `roles.custom`: lowercase snake case, with no owner prefix. */
const CUSTOM_ROLE_KEY = /^[a-z][a-z0-9_]*$/;

/** A role of `roles.custom`: the contract of a bundle role, whose name is the key of the map. */
const CustomRoleSchema = RoleContractSchema.omit({ id: true });

const rolesShape = {
  ...(Object.fromEntries(
    OFFICIAL_ROLE_IDS.map((role) => [role, RoleConfigSchema.optional()]),
  ) as Record<(typeof OFFICIAL_ROLE_IDS)[number], z.ZodOptional<typeof RoleConfigSchema>>),
  ...rolesBlockKeys,
  /**
   * `roles.bundle` (Phase 11c): `on_collision` (P2) is what a role name that is already taken does;
   * `default_max_effect` (P3) is the ceiling of a role with no `extends` and no `max_effect`;
   * `escalation` (P3) is what a call above the ceiling does.
   */
  bundle: z
    .strictObject({
      on_collision: z.enum(ROLE_COLLISION_MODES).default('reject'),
      default_max_effect: z.enum(ROLE_DEFAULT_MAX_EFFECTS).default(DEFAULT_ROLE_MAX_EFFECT),
      escalation: z.enum(ROLE_ESCALATION_MODES).default(DEFAULT_ROLE_ESCALATION_MODE),
    })
    .optional(),
  /**
   * `roles.plugin_ceiling` (P17c) [proposta]: whose ceiling holds back the tools of a plugin:
   * `bundle` (default) the roles of bundles and of the user, `all` the official roles too, `off`
   * nobody.
   * No default here, like the other keys of the block: a layer that says nothing leaves the layers
   * below it alone, and the daemon reads `DEFAULT_ROLE_PLUGIN_CEILING_MODE` when no layer says.
   */
  plugin_ceiling: z.enum(ROLE_PLUGIN_CEILING_MODES).optional(),
  /**
   * `roles.unknown_in_config` (P3) [proposta]: what a `roles.<bundle>/<role>` does when no such
   * role is in the registry (the bundle left): `warn` ignores it and records `role.config_unknown`,
   * `reject` stops the start-up after the event. A key that is not a qualified name is a typo and
   * is always refused.
   */
  unknown_in_config: z.enum(ROLE_UNKNOWN_IN_CONFIG_MODES).optional(),
  /**
   * `roles.custom` (P3, N337) [proposta]: the roles of the user, by their short name (`notes`
   * becomes `user/notes`), each with the contract of a role of a bundle (without the `id`).
   */
  custom: z.record(z.string().regex(CUSTOM_ROLE_KEY), CustomRoleSchema).optional(),
};

export const RolesConfigSchema = z
  .object(rolesShape)
  // The roles that bundles and the user bring (`acme/legal`, `user/notes`) are keys too, and the
  // loaded role registry says which ones exist: a name it does not have is refused like a typo.
  .catchall(RoleConfigSchema)
  .superRefine((roles, ctx) => {
    for (const key of Object.keys(roles)) {
      if (key in rolesShape) continue;
      // A qualified name (`acme/legal`, `user/notes`) may be of a role that registers after the
      // configuration is read (a bundle) or that left: `roles.unknown_in_config` and the daemon
      // decide, once the registry is complete. Anything else must be a role of the registry.
      if (key.includes('/') && ROLE_NAME_PATTERN.test(key)) continue;
      if (!isKnownRole(key)) {
        ctx.addIssue({
          code: 'unrecognized_keys',
          keys: [key],
          message: `Unrecognized key: "${key}" (not a role of the role registry)`,
        });
      }
    }
  });
export type RolesConfig = z.output<typeof RolesConfigSchema>;
