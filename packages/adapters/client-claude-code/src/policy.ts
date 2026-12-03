// SPDX-License-Identifier: MPL-2.0
import { mcpToolsOf, type RolePolicy } from '@otheater/core';

/**
 * Translation of the neutral `RolePolicy` into the keys of Claude Code (architecture 5.2, table
 * "Tradução da RolePolicy"; 5.8, layer 1). Everything here is pure data in, data out. The facts
 * behind each key, with the source of each:
 *
 * - `tools` removes a tool from the session; `disallowedTools` and a `permissions.deny` rule for a
 *   whole tool do the same, each on its own. [V: Phase 0, `s10-permissions-isolated.ts`, `claude`
 *   2.1.325, adapter 0.107.0]
 * - `allowDangerouslySkipPermissions: false` takes `bypassPermissions` out of the mode catalog.
 *   [V: same run]
 * - `settingSources: []` drops the plugins, skills and MCP servers of the user's profile. [V]
 * - `permissions.defaultMode` in `_meta` is ignored: the mode belongs to ACP and starts at `auto`,
 *   so the session setup sets the mode of the role explicitly ({@link sessionModeOf}). [V]
 * - The mode of the session (N180, owner, 2026-11-20): `default` asks for permission before every
 *   edit, and the daemon answers `reject_once` to every request (`onAsk: 'reject'`), so in the
 *   real `phase6` acceptance with the haiku model every `Write` and `Edit` of the Actor was refused
 *   and the diff stayed empty. [V: that run] A role whose `nativeTools` has `edit` or `write` AND
 *   whose `editInWorktree` is `allow` (N182, owner, 2026-11-20: the key
 *   `roles.<role>.policy.edit_in_worktree`, `allow` by default for the roles that write) starts
 *   in `acceptEdits`, which spares the request only for the editing of files [S:
 *   https://code.claude.com/docs/en/permissions, read 2026-11-20; what it does for a path outside
 *   the cwd was not measured [N]]; the other roles, and a role with `edit_in_worktree: ask`, stay in
 *   `default`, so the edit reaches layer 2, which answers it as it answers the other clients. No native tool goes into
 *   `allowedTools`, and the shell stays removed and denied. The fence of the writing is layer 3 (the
 *   sandbox) and the worktree, not the mode. The key `mode` of the executor still wins when set. A
 *   tool of an MCP server asks for permission unless a rule allows it, and the mode
 *   `acceptEdits` only allows file edits. The daemon answers `reject_once` to every
 *   `session/request_permission` (`onAsk: 'reject'`), so without a rule the framework tools
 *   (`open_play`, `submit`...) are refused and never run. The rule `mcp__<server>` matches every
 *   tool of that server. [S: https://code.claude.com/docs/en/permissions, read 2026-11-17] The
 *   `options` of `_meta.claudeCode.options` are spread into the options of the Agent SDK
 *   (`...userProvidedOptions`), so `allowedTools` and `settings` reach it, and the permission
 *   check treats `mcp__*` tools like the others. [V: reading of `dist/v1/acp-agent.js` and
 *   `permissions/effects.js` of the adapter 0.107.0, 2026-11-17] That a real session then runs an
 *   MCP tool with no request was not measured: the real play round of 2026-11-17 is what
 *   motivated this, and its log was not kept. [N] The policy allows only the MCP tools of the
 *   role (`policy.mcpTools`, Phase 4 P1): one `mcp__<server>__<tool>` rule per tool, never the
 *   whole server unless the policy says `all`; never the shell, never a native tool. The rule for
 *   one tool has the same form as the rule for a server, with the tool name after a second `__`
 *   [S: same page]; a tool of the server that the role does not list asks for permission, and
 *   layer 2 answers it. `nativeShell: 'shells'` changes nothing here: the shells of the daemon are
 *   MCP tools (in `mcpTools`), and the native shell stays removed in both values.
 */

/** Names of the native tools of Claude Code this adapter knows how to grant. [V: init tool list, Phase 0 item 8] */
export const CLAUDE_TOOL_NAMES = {
  read: ['Read'],
  search: ['Glob', 'Grep'],
  edit: ['Edit'],
  write: ['Write'],
  // Issue #563, N418: the tool names of the permission rules [S: the table of
  // https://code.claude.com/docs/en/tools-reference, read on 2026-12-03]; where each one runs
  // (provider or client) was not measured here [N].
  web: ['WebSearch', 'WebFetch'],
} as const satisfies Record<RolePolicy['nativeTools'][number], readonly string[]>;

/** The native shell of Claude Code. It is removed whatever `nativeShell` says (`shells` is the daemon's own). */
export const CLAUDE_SHELL_TOOL = 'Bash';

/** Every tool name the policy decides about, in a fixed order. */
const MANAGED_TOOLS: readonly string[] = [
  ...Object.values(CLAUDE_TOOL_NAMES).flat(),
  CLAUDE_SHELL_TOOL,
];

/**
 * Where Claude Code reads its settings from: the value of `clients.claude-code.setting_sources`.
 * [proposta] `none` is the default (architecture 5.8, v0.45).
 */
export const SETTING_SOURCES_MODES = ['none', 'project', 'user'] as const;
export type SettingSourcesMode = (typeof SETTING_SOURCES_MODES)[number];

/** `settingSources` of the Agent SDK for each mode of `clients.claude-code.setting_sources`. */
export const SETTING_SOURCES: Readonly<Record<SettingSourcesMode, readonly string[]>> = {
  none: [],
  project: ['project'],
  user: ['user', 'project', 'local'],
};

/** The mode of a role that does not write: `default`, so each request reaches layer 2 (`dontAsk` does not reach ACP). [V] */
export const SESSION_MODE = 'default';

/** The mode of a role that writes and has `editInWorktree: allow` (N180, N182): the edit of a file runs with no request; the rest still reaches layer 2. */
export const WRITING_SESSION_MODE = 'acceptEdits';

/**
 * The mode a session of this policy starts in: {@link WRITING_SESSION_MODE} when `nativeTools` has
 * `edit` or `write` and `editInWorktree` is `allow` (absent counts as `ask`), {@link SESSION_MODE}
 * otherwise. `bypassPermissions` is never a result.
 */
export function sessionModeOf(
  policy: RolePolicy,
): typeof SESSION_MODE | typeof WRITING_SESSION_MODE {
  const writes = policy.nativeTools.includes('edit') || policy.nativeTools.includes('write');
  return writes && policy.editInWorktree === 'allow' ? WRITING_SESSION_MODE : SESSION_MODE;
}

/** Modes the catalog of the adapter has that the policy never selects. */
export const FORBIDDEN_MODES: readonly string[] = ['bypassPermissions'];

/** The tools of the policy, in a stable order, without repeats. Never contains the shell. */
export function allowedTools(policy: RolePolicy): string[] {
  const names = new Set<string>();
  for (const category of policy.nativeTools) {
    for (const name of CLAUDE_TOOL_NAMES[category]) names.add(name);
  }
  return MANAGED_TOOLS.filter((name) => names.has(name));
}

/** The managed tools the policy does not grant, shell first: the second layer next to `tools`. */
export function deniedTools(policy: RolePolicy): string[] {
  const allowed = new Set(allowedTools(policy));
  return [
    CLAUDE_SHELL_TOOL,
    ...MANAGED_TOOLS.filter((name) => name !== CLAUDE_SHELL_TOOL && !allowed.has(name)),
  ];
}

/** The name of an MCP server or tool the way Claude Code writes it in a tool name. [N: from the public docs of MCP naming, not run here] */
function claudeMcpName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/gu, '_');
}

/**
 * The native tools that run with no request when the policy grants them: the web tools (issue
 * #563, N418). Claude Code asks before a web search or fetch, and layer 2 would reject it: a
 * `fetch` outside `network.allow` is always rejected (N99) and a search has no host. The role that
 * has `web` gets the client's own web, not the daemon's network: `network.allow` still fences
 * `http_get` and the sandbox. [proposta]
 */
export function allowedNativeRules(policy: RolePolicy): string[] {
  return policy.nativeTools.includes('web') ? [...CLAUDE_TOOL_NAMES.web] : [];
}

/** The rules of the tools that run with no request: {@link allowedNativeRules}, then {@link allowedMcpRules}. */
export function allowedRules(policy: RolePolicy): string[] {
  return [...allowedNativeRules(policy), ...allowedMcpRules(policy)];
}

/**
 * The permission rules that let the MCP tools of the role run without a request: one
 * `mcp__<server>__<tool>` rule per tool of the policy (`mcp__<server>` for a server whose tools
 * are `all`), in the order of the policy, without repeats. Never a native tool, never the shell.
 */
export function allowedMcpRules(policy: RolePolicy): string[] {
  const rules = new Set<string>();
  for (const server of policy.mcpServers) {
    const prefix = `mcp__${claudeMcpName(server)}`;
    const tools = mcpToolsOf(policy, server);
    if (tools === 'all') rules.add(prefix);
    else for (const tool of tools) rules.add(`${prefix}__${claudeMcpName(tool)}`);
  }
  return [...rules];
}

/** True for the names of {@link MANAGED_TOOLS}: `prepareProfile` owns these entries of `deny`. */
export function isManagedToolName(entry: unknown): boolean {
  return typeof entry === 'string' && MANAGED_TOOLS.includes(entry);
}

/** The permission keys that go to a `settings.json` (the profile file) and to `_meta` alike. */
export function permissionSettings(policy: RolePolicy): {
  disableBypassPermissionsMode: 'disable';
  allow: string[];
  deny: string[];
} {
  return {
    disableBypassPermissionsMode: 'disable',
    allow: allowedRules(policy),
    deny: deniedTools(policy),
  };
}

/** `_meta.claudeCode.options` of `session/new` (the `via: 'acp'` setup). */
export interface ClaudeAcpOptions {
  readonly tools: readonly string[];
  readonly disallowedTools: readonly string[];
  /** Tools that run with no permission request: the web tools of a role with `web`, then the MCP tools of the role (`mcp__<server>__<tool>`). */
  readonly allowedTools: readonly string[];
  readonly strictMcpConfig: true;
  readonly allowDangerouslySkipPermissions: false;
  readonly settingSources: readonly string[];
  readonly settings: { readonly permissions: ReturnType<typeof permissionSettings> };
}

export function acpOptions(policy: RolePolicy, sources: SettingSourcesMode): ClaudeAcpOptions {
  return {
    tools: allowedTools(policy),
    disallowedTools: deniedTools(policy),
    allowedTools: allowedRules(policy),
    strictMcpConfig: true,
    allowDangerouslySkipPermissions: false,
    settingSources: [...SETTING_SOURCES[sources]],
    settings: { permissions: permissionSettings(policy) },
  };
}

/**
 * The flags of `claude -p --output-format stream-json` (the emergency exit). The flag names come
 * from `docs/08` part 2, checked against `--help` of 2.1.319 on 2026-11-08 [V], except
 * `--setting-sources` and `--verbose` (stream-json needs it with `-p`), which are not in that
 * table [N]: they come from the public CLI reference. `--allowedTools` is there only when the
 * policy lists an MCP tool or has `web`, with the same rules as the ACP setup. Nothing here
 * ran against the real client.
 */
export function headlessArgs(policy: RolePolicy, sources: SettingSourcesMode): string[] {
  const allowed = allowedRules(policy);
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--verbose',
    '--strict-mcp-config',
    '--tools',
    allowedTools(policy).join(','),
    '--disallowedTools',
    deniedTools(policy).join(','),
    ...(allowed.length === 0 ? [] : ['--allowedTools', allowed.join(',')]),
    '--permission-mode',
    sessionModeOf(policy),
    // `host`: with `--print`, the host (the daemon, layer 2) answers the requests, not a terminal.
    '--permission-prompts',
    'host',
    '--setting-sources',
    SETTING_SOURCES[sources].join(','),
  ];
}
