// SPDX-License-Identifier: MPL-2.0
import {
  clearActiveRoleRegistry,
  InvalidInput,
  OFFICIAL_TOOLS,
  RoleRegistry,
  ROLE_IDS,
  setActiveRoleRegistry,
  type JsonObject,
  type RolePolicy,
  type ScenarioRecord,
} from '@otheater/core';
import { afterEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.js';
import {
  defaultPolicySettings,
  frameworkToolsOf,
  resolveRolePolicy,
  rolesOverrideOf,
} from './role-policy.js';

const tools = () => OFFICIAL_TOOLS;

function scenario(id: string, patch: Partial<ScenarioRecord> = {}): ScenarioRecord {
  return {
    id,
    kind: 'project',
    flowId: 'play',
    name: id,
    folder: '/work',
    profile: null,
    conventions: null,
    baseBranch: null,
    configOverride: {},
    originScenarioId: null,
    directorState: 'active',
    state: 'active',
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function resolver(yaml = '', records: readonly ScenarioRecord[] = []) {
  const byId = new Map(records.map((record) => [record.id, record]));
  return {
    config: parseConfig(yaml),
    scenarios: { get: (id: string) => Promise.resolve(byId.get(id)) },
    tools,
  };
}

const toolsOf = (policy: RolePolicy): readonly string[] => {
  const set = policy.mcpTools.otheater;
  if (set === undefined || set === 'all') throw new Error('expected a list of tools');
  return set;
};

describe('the default policy of each role', () => {
  it('is the policy of before the configuration: read and search, the Actor and the consultant also write (the consultant in the chat folder, P10) and only the Actor has the daemon shells (owner decision, 2026-11-17), no network', async () => {
    for (const role of ROLE_IDS) {
      const policy = await resolveRolePolicy(resolver(), role);
      expect(policy.nativeTools).toEqual(
        role === 'actor' || role === 'consultant'
          ? ['read', 'search', 'edit', 'write']
          : ['read', 'search'],
      );
      expect(policy).toMatchObject({
        nativeShell: role === 'actor' ? 'shells' : 'none',
        mcpServers: ['otheater'],
        onAsk: 'reject',
        // N182: the roles that write edit in the worktree with no request; the others have nothing to edit.
        editInWorktree: role === 'actor' || role === 'consultant' ? 'allow' : 'ask',
        bypass: 'forbidden',
        writeScope: 'worktree',
        network: { allow: [] },
      });
    }
    expect((await resolveRolePolicy(resolver(), 'director')).nativeTools).toEqual([
      'read',
      'search',
    ]);
  });

  it('lists the tools the registry gives the role: the Actor has the shells, no role has a network tool', async () => {
    const actor = toolsOf(await resolveRolePolicy(resolver(), 'actor'));
    expect(actor).toEqual(expect.arrayContaining(['read_blackboard', 'submit']));
    expect(actor).toEqual(
      expect.arrayContaining(['restricted_shell', 'run_tests', 'install_deps', 'git_commit']),
    );
    expect(actor).not.toContain('http_get');
    // The other roles start with no shell: the tools with effect `worktree` are left out.
    const critic = toolsOf(await resolveRolePolicy(resolver(), 'critic'));
    for (const shell of ['run_tests', 'install_deps', 'git_commit', 'restricted_shell']) {
      expect(critic).not.toContain(shell);
    }
    expect(toolsOf(await resolveRolePolicy(resolver(), 'director'))).toContain('next_action');
    expect(toolsOf(await resolveRolePolicy(resolver(), 'author'))).toEqual(
      expect.arrayContaining(['submit_plan', 'submit_script_review']),
    );
    expect(toolsOf(await resolveRolePolicy(resolver(), 'reviewer'))).toContain(
      'submit_plan_review',
    );
    expect(toolsOf(await resolveRolePolicy(resolver(), 'scriptwriter'))).toContain('submit_script');
    expect(toolsOf(await resolveRolePolicy(resolver(), 'critic'))).toContain('submit_critique');
  });

  it('gives a role only the tools of its own role', async () => {
    const reviewer = toolsOf(await resolveRolePolicy(resolver(), 'reviewer'));
    expect(reviewer).not.toContain('submit_plan');
    expect(reviewer).not.toContain('next_action');
  });

  it('has the defaults of defaultPolicySettings', () => {
    expect(defaultPolicySettings('actor').nativeTools).toContain('edit');
    expect(defaultPolicySettings('critic').nativeTools).toEqual(['read', 'search']);
    expect(defaultPolicySettings('actor').editInWorktree).toBe('allow');
    expect(defaultPolicySettings('consultant').editInWorktree).toBe('allow');
    expect(defaultPolicySettings('critic').editInWorktree).toBe('ask');
  });
});

describe('roles.<role>.policy in the configuration', () => {
  it('the shells key opens the daemon shells for that role only, and none takes them from the Actor', async () => {
    const yaml = 'roles:\n  critic:\n    policy:\n      native_shell: shells\n';
    const critic = await resolveRolePolicy(resolver(yaml), 'critic');
    expect(critic.nativeShell).toBe('shells');
    expect(toolsOf(critic)).toContain('run_tests');
    const reviewer = await resolveRolePolicy(resolver(yaml), 'reviewer');
    expect(reviewer.nativeShell).toBe('none');
    const closed = 'roles:\n  actor:\n    policy:\n      native_shell: none\n';
    const actor = await resolveRolePolicy(resolver(closed), 'actor');
    expect(actor.nativeShell).toBe('none');
    for (const shell of [
      'run_tests',
      'install_deps',
      'git_commit',
      'restricted_shell',
      'view_diff',
    ]) {
      expect(toolsOf(actor)).not.toContain(shell);
    }
    // `run_tests` belongs to the Critic too, once the Critic gets the shells; `git_commit` does not.
    const both = 'roles:\n  critic:\n    policy:\n      native_shell: shells\n';
    const shelled = toolsOf(await resolveRolePolicy(resolver(both), 'critic'));
    expect(shelled).toContain('run_tests');
    expect(shelled).not.toContain('git_commit');
  });

  it('the network key lists domains and brings in the tool that reaches out', async () => {
    const yaml =
      'roles:\n  consultant:\n    policy:\n      network:\n        allow: [Docs.Example.com, "*.example.org"]\n';
    const policy = await resolveRolePolicy(resolver(yaml), 'consultant');
    expect(policy.network.allow).toEqual(['docs.example.com', '*.example.org']);
    expect(toolsOf(policy)).toContain('http_get');
    expect(toolsOf(await resolveRolePolicy(resolver(), 'consultant'))).not.toContain('http_get');
  });

  it('the browser key gives the browser tools by their effect: none, read (only looks), full', async () => {
    const BROWSER_READ = ['browser_open', 'browser_read', 'browser_screenshot'];
    const BROWSER_WRITE = ['browser_click', 'browser_fill', 'browser_press_key'];
    const none = toolsOf(await resolveRolePolicy(resolver(), 'actor'));
    for (const name of [...BROWSER_READ, ...BROWSER_WRITE]) expect(none).not.toContain(name);

    const read = toolsOf(
      await resolveRolePolicy(
        resolver('roles:\n  actor:\n    policy:\n      browser: read\n'),
        'actor',
      ),
    );
    expect(read).toEqual(expect.arrayContaining(BROWSER_READ));
    for (const name of BROWSER_WRITE) expect(read).not.toContain(name);

    const full = toolsOf(
      await resolveRolePolicy(
        resolver('roles:\n  consultant:\n    policy:\n      browser: full\n'),
        'consultant',
      ),
    );
    expect(full).toEqual(expect.arrayContaining([...BROWSER_READ, ...BROWSER_WRITE]));
    // A role the registry does not give the browser to never gets it.
    const critic = toolsOf(
      await resolveRolePolicy(
        resolver('roles:\n  critic:\n    policy:\n      browser: full\n'),
        'critic',
      ),
    );
    expect(critic).not.toContain('browser_open');
    expect(() => parseConfig('roles:\n  actor:\n    policy:\n      browser: sometimes\n')).toThrow(
      InvalidInput,
    );
  });

  it('the consultant has no browser tool by default: it asks for one with the browser key (P10)', async () => {
    const tools = toolsOf(await resolveRolePolicy(resolver(), 'consultant'));
    for (const name of ['browser_open', 'browser_read', 'browser_click']) {
      expect(tools).not.toContain(name);
    }
    const read = toolsOf(
      await resolveRolePolicy(
        resolver('roles:\n  consultant:\n    policy:\n      browser: read\n'),
        'consultant',
      ),
    );
    expect(read).toContain('browser_read');
    expect(read).not.toContain('browser_click');
  });

  it('the native tools key gives a role the write tools, or takes them away', async () => {
    const yaml =
      'roles:\n  critic:\n    policy:\n      native_tools: [read, search, edit, write]\n';
    expect((await resolveRolePolicy(resolver(yaml), 'critic')).nativeTools).toEqual([
      'read',
      'search',
      'edit',
      'write',
    ]);
    const narrow = 'roles:\n  actor:\n    policy:\n      native_tools: [read]\n';
    expect((await resolveRolePolicy(resolver(narrow), 'actor')).nativeTools).toEqual(['read']);
  });

  it('a key the file leaves out keeps the default', async () => {
    const yaml = 'roles:\n  actor:\n    policy:\n      native_shell: none\n';
    const policy = await resolveRolePolicy(resolver(yaml), 'actor');
    expect(policy.nativeTools).toEqual(['read', 'search', 'edit', 'write']);
    expect(policy.network.allow).toEqual([]);
    expect(policy.onAsk).toBe('reject');
  });

  it('edit_in_worktree turns the release of the edit off for a role that writes, and on for one that does not (N182)', async () => {
    const off = 'roles:\n  actor:\n    policy:\n      edit_in_worktree: ask\n';
    expect((await resolveRolePolicy(resolver(off), 'actor')).editInWorktree).toBe('ask');
    expect((await resolveRolePolicy(resolver(off), 'consultant')).editInWorktree).toBe('allow');
    const on = 'roles:\n  critic:\n    policy:\n      edit_in_worktree: allow\n';
    expect((await resolveRolePolicy(resolver(on), 'critic')).editInWorktree).toBe('allow');
    expect((await resolveRolePolicy(resolver(on), 'director')).editInWorktree).toBe('ask');
  });

  it('the rules of the user do not take edit_in_worktree away: it is a key of its own (N182)', async () => {
    const yaml =
      'roles:\n  actor:\n    policy:\n      on_ask: rules\n      rules:\n        - { action: allow, kind: read }\n';
    const policy = await resolveRolePolicy(resolver(yaml), 'actor');
    expect(policy.editInWorktree).toBe('allow');
    expect(policy.rules).toEqual([{ id: 'rules[0]', action: 'allow', kind: 'read' }]);
  });

  it('refuses a value of edit_in_worktree that is not allow or ask', () => {
    expect(() =>
      parseConfig('roles:\n  actor:\n    policy:\n      edit_in_worktree: always\n'),
    ).toThrow(/edit_in_worktree/);
    expect(() =>
      parseConfig('roles:\n  actor:\n    policy:\n      edit_in_worktree: true\n'),
    ).toThrow(/edit_in_worktree/);
  });

  it('takes the literals that are the only values (bypass, write_scope) and on_ask: reject', () => {
    const config = parseConfig(
      'roles:\n  actor:\n    policy:\n      bypass: forbidden\n      write_scope: worktree\n      on_ask: reject\n',
    );
    expect(config.roles.actor?.policy).toMatchObject({ bypass: 'forbidden', on_ask: 'reject' });
  });

  it('is empty by default', () => {
    expect(parseConfig('').roles).toEqual({});
  });
});

interface Refusal {
  readonly key: string;
  readonly yaml: string;
  readonly json: unknown;
  readonly message: RegExp;
}

const REFUSALS: readonly Refusal[] = [
  {
    key: 'bypass',
    yaml: 'allowed',
    json: 'allowed',
    message: /bypass: "allowed" is refused.*N99/u,
  },
  {
    key: 'bypass',
    yaml: 'bypassPermissions',
    json: 'bypassPermissions',
    message: /bypass: "bypassPermissions" is refused/u,
  },
  {
    key: 'write_scope',
    yaml: 'repo',
    json: 'repo',
    message: /write_scope: "repo" is refused.*N99/u,
  },
  {
    key: 'write_scope',
    yaml: 'anywhere',
    json: 'anywhere',
    message: /write_scope: "anywhere" is refused/u,
  },
  {
    key: 'native_shell',
    yaml: 'client',
    json: 'client',
    message: /native_shell: "client" is refused.*always forbidden/u,
  },
  { key: 'native_shell', yaml: 'bash', json: 'bash', message: /native_shell: "bash" is refused/u },
  { key: 'native_shell', yaml: 'all', json: 'all', message: /native_shell: "all" is refused/u },
  { key: 'on_ask', yaml: 'allow', json: 'allow', message: /actor\.policy\.on_ask/u },
  {
    key: 'network',
    yaml: '{ allow: ["*"] }',
    json: { allow: ['*'] },
    message: /network\.allow takes host names/u,
  },
  {
    key: 'network',
    yaml: '{ allow: ["*.com"] }',
    json: { allow: ['*.com'] },
    message: /network\.allow takes host names/u,
  },
  {
    key: 'network',
    yaml: '{ allow: ["https://example.com"] }',
    json: { allow: ['https://example.com'] },
    message: /network\.allow takes host names/u,
  },
  {
    key: 'network',
    yaml: '{ allow: ["example.com:8080"] }',
    json: { allow: ['example.com:8080'] },
    message: /network\.allow takes host names/u,
  },
  {
    key: 'network',
    yaml: '{ allow: ["example.com/path"] }',
    json: { allow: ['example.com/path'] },
    message: /network\.allow takes host names/u,
  },
  {
    key: 'network',
    yaml: '{ allow: ["intranet"] }',
    json: { allow: ['intranet'] },
    message: /network\.allow takes host names/u,
  },
  {
    key: 'native_tools',
    yaml: '[bash]',
    json: ['bash'],
    message: /actor\.policy\.native_tools/u,
  },
  { key: 'sandbox', yaml: 'off', json: 'off', message: /actor\.policy/u },
];

describe('what N99 forbids is refused, at the configuration and at the override', () => {
  it.each(REFUSALS)('the daemon refuses $key: $yaml in the configuration', (refusal) => {
    const yaml = `roles:\n  actor:\n    policy:\n      ${refusal.key}: ${refusal.yaml}\n`;
    expect(() => parseConfig(yaml)).toThrow(InvalidInput);
    expect(() => parseConfig(yaml)).toThrow(refusal.message);
  });

  it.each(REFUSALS)('the override of a scenario refuses $key: $yaml', async (refusal) => {
    const record = scenario('s1', {
      configOverride: { [`roles.actor.policy.${refusal.key}`]: refusal.json } as JsonObject,
    });
    await expect(resolveRolePolicy(resolver('', [record]), 'actor', 's1')).rejects.toThrow(
      InvalidInput,
    );
    await expect(resolveRolePolicy(resolver('', [record]), 'actor', 's1')).rejects.toThrow(
      refusal.message,
    );
  });

  it('refuses a role that does not exist (a typo does not pass in silence)', () => {
    expect(() => parseConfig('roles:\n  actors:\n    policy: {}\n')).toThrow(InvalidInput);
  });

  it('the refusal of an override names the scenario, whatever role is asked for', async () => {
    const record = scenario('s9', {
      configOverride: { roles: { actor: { policy: { bypass: 'x' } } } },
    });
    await expect(resolveRolePolicy(resolver('', [record]), 'critic', 's9')).rejects.toThrow(
      /scenario "s9" configOverride/u,
    );
  });
});

describe('the override in a scenario', () => {
  it('a scenario enables the shells of a role with a dotted key, and closes those of the Actor', async () => {
    const record = scenario('s1', {
      configOverride: { 'roles.critic.policy.native_shell': 'shells' },
    });
    const policy = await resolveRolePolicy(resolver('', [record]), 'critic', 's1');
    expect(policy.nativeShell).toBe('shells');
    expect(toolsOf(policy)).toContain('run_tests');
    const closing = scenario('s2', {
      configOverride: { 'roles.actor.policy.native_shell': 'none' },
    });
    const closed = await resolveRolePolicy(resolver('', [closing]), 'actor', 's2');
    expect(closed.nativeShell).toBe('none');
    expect(toolsOf(closed)).not.toContain('git_commit');
  });

  it('a scenario turns edit_in_worktree off with a dotted key, and the file under it keeps its say (N182)', async () => {
    const record = scenario('s1', {
      configOverride: { 'roles.actor.policy.edit_in_worktree': 'ask' },
    });
    expect((await resolveRolePolicy(resolver('', [record]), 'actor', 's1')).editInWorktree).toBe(
      'ask',
    );
    expect((await resolveRolePolicy(resolver('', [record]), 'actor')).editInWorktree).toBe('allow');
    const yaml = 'roles:\n  actor:\n    policy:\n      edit_in_worktree: ask\n';
    const reopen = scenario('s2', {
      configOverride: { 'roles.actor.policy.edit_in_worktree': 'allow' },
    });
    expect((await resolveRolePolicy(resolver(yaml, [reopen]), 'actor', 's2')).editInWorktree).toBe(
      'allow',
    );
  });

  it('accepts the nested form and a dotted path to the whole policy', async () => {
    const nested = scenario('n', {
      configOverride: { roles: { actor: { policy: { network: { allow: ['example.com'] } } } } },
    });
    expect((await resolveRolePolicy(resolver('', [nested]), 'actor', 'n')).network.allow).toEqual([
      'example.com',
    ]);
    const dotted = scenario('d', {
      configOverride: { 'roles.critic.policy': { native_shell: 'shells' } },
    });
    expect((await resolveRolePolicy(resolver('', [dotted]), 'critic', 'd')).nativeShell).toBe(
      'shells',
    );
  });

  it('the override of the scenario wins over the file, and the file wins over the default', async () => {
    const yaml =
      'roles:\n  actor:\n    policy:\n      native_shell: shells\n      native_tools: [read]\n';
    const record = scenario('s1', {
      configOverride: { 'roles.actor.policy.native_shell': 'none' },
    });
    const policy = await resolveRolePolicy(resolver(yaml, [record]), 'actor', 's1');
    expect(policy.nativeShell).toBe('none');
    expect(policy.nativeTools).toEqual(['read']);
    expect((await resolveRolePolicy(resolver(yaml, [record]), 'actor')).nativeShell).toBe('shells');
    // The file closes the shells of the Actor; a scenario opens them again.
    const closed = 'roles:\n  actor:\n    policy:\n      native_shell: none\n';
    const reopen = scenario('s2', {
      configOverride: { 'roles.actor.policy.native_shell': 'shells' },
    });
    expect((await resolveRolePolicy(resolver(closed, [reopen]), 'actor', 's2')).nativeShell).toBe(
      'shells',
    );
  });

  it('the scenario it came from comes first, its own override last', async () => {
    const project = scenario('p', {
      configOverride: { 'roles.actor.policy.network': { allow: ['a.example.com'] } },
    });
    const task = scenario('t', {
      kind: 'task',
      originScenarioId: 'p',
      configOverride: { 'roles.actor.policy.native_shell': 'none' },
    });
    const policy = await resolveRolePolicy(resolver('', [project, task]), 'actor', 't');
    expect(policy.network.allow).toEqual(['a.example.com']);
    expect(policy.nativeShell).toBe('none');
    const own = scenario('t2', {
      originScenarioId: 'p',
      configOverride: { 'roles.actor.policy.network': { allow: ['b.example.com'] } },
    });
    const wins = await resolveRolePolicy(resolver('', [project, own]), 'actor', 't2');
    expect(wins.network.allow).toEqual(['b.example.com']);
  });

  it('survives a loop in originScenarioId and an unknown scenario', async () => {
    const a = scenario('a', { originScenarioId: 'b' });
    const b = scenario('b', { originScenarioId: 'a' });
    expect((await resolveRolePolicy(resolver('', [a, b]), 'critic', 'a')).nativeShell).toBe('none');
    expect((await resolveRolePolicy(resolver(), 'critic', 'missing')).nativeShell).toBe('none');
  });

  it('leaves the keys that are not roles to their own readers', () => {
    expect(rolesOverrideOf({ 'limits.max_attempts': 3, other: { a: 1 } }, 'x')).toEqual({});
  });
});

describe('frameworkToolsOf', () => {
  it('lists nothing for a role the registry does not know', () => {
    const settings = defaultPolicySettings('actor');
    expect(frameworkToolsOf('actor', settings, OFFICIAL_TOOLS)).not.toContain('next_action');
    expect(frameworkToolsOf('nobody', settings, OFFICIAL_TOOLS)).toEqual([]);
  });
});

describe('the policy of the roles that are not official (Phase 11c, P3)', () => {
  const BUNDLE = { origin: 'bundle', owner: 'acme' } as const;

  afterEach(() => {
    clearActiveRoleRegistry();
  });

  function install(): void {
    const registry = new RoleRegistry();
    registry.register(
      { id: 'dev', name: 'Dev', summary: 'Like the Actor.', extends: 'actor' },
      BUNDLE,
    );
    registry.register(
      {
        id: 'reader',
        name: 'Reader',
        summary: 'An Actor that reads.',
        extends: 'actor',
        max_effect: 'read',
      },
      BUNDLE,
    );
    registry.register(
      { id: 'fresh', name: 'Fresh', summary: 'New.', tools: ['run_tests'] },
      BUNDLE,
    );
    registry.register(
      {
        id: 'writer',
        name: 'Writer',
        summary: 'New and writing.',
        tools: ['run_tests'],
        max_effect: 'local_write',
      },
      BUNDLE,
    );
    setActiveRoleRegistry(registry);
  }

  it('a derived role has the policy of its parent, and a lower ceiling takes the writing away', async () => {
    install();
    const actor = await resolveRolePolicy(resolver(), 'actor');
    const dev = await resolveRolePolicy(resolver(), 'acme/dev');
    expect(dev.nativeTools).toEqual(actor.nativeTools);
    expect(dev.nativeShell).toBe('shells');
    const reader = await resolveRolePolicy(resolver(), 'acme/reader');
    expect(reader.nativeTools).toEqual(['read', 'search']);
    expect(reader.nativeShell).toBe('none');
  });

  it('a new role reads by default, and writes only when its ceiling allows', async () => {
    install();
    const fresh = await resolveRolePolicy(resolver(), 'acme/fresh');
    expect(fresh.nativeTools).toEqual(['read', 'search']);
    expect(fresh.nativeShell).toBe('none');
    expect(toolsOf(fresh)).toContain('submit');
    expect(toolsOf(fresh)).toContain('read_contract');
    // `run_tests` needs the shells of the daemon, and the ceiling `read` does not give them.
    expect(toolsOf(fresh)).not.toContain('run_tests');
    const writer = await resolveRolePolicy(resolver(), 'acme/writer');
    expect(writer.nativeTools).toEqual(['read', 'search', 'edit', 'write']);
    expect(writer.nativeShell).toBe('shells');
    expect(toolsOf(writer)).toContain('run_tests');
  });

  it('a derived role takes the keys of its parent, and its own keys win', async () => {
    install();
    const closed = 'roles:\n  actor:\n    policy:\n      native_shell: none\n';
    expect((await resolveRolePolicy(resolver(closed), 'acme/dev')).nativeShell).toBe('none');
    const own = `${closed}  acme/dev:\n    policy:\n      native_shell: shells\n`;
    expect((await resolveRolePolicy(resolver(own), 'acme/dev')).nativeShell).toBe('shells');
    // The other roles are not touched by the keys of the derived one.
    expect((await resolveRolePolicy(resolver(own), 'actor')).nativeShell).toBe('none');
  });
});
