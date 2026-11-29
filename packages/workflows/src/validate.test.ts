// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { compareVersions, type WorkflowDefinition } from './definition.js';
import { BUILTIN_STEP_TYPES, effectsOfStep } from './step-types.js';
import {
  engineInRange,
  formatPath,
  validateWorkflow,
  VALIDATION_CODES,
  type ValidateOptions,
} from './validate.js';

/** A small sound definition: read the issue, ask, comment, end. */
function base(): WorkflowDefinition {
  return {
    id: 'triage',
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: { strict: { type: 'boolean', default: false } },
    nodes: {
      read: { step: 'fetch_issue' },
      ask: { step: 'approval', params: { prompt: 'Comment?' } },
      answer: { step: 'comment', params: { target: 'issue', body: 'Thanks' } },
    },
    edges: [
      'read -> ask when output.state == "open"',
      'read -> done',
      'ask -> answer when output.approved',
      'ask -> cancelled',
      'answer -> done',
    ],
  };
}

function codes(input: unknown, options?: ValidateOptions): string[] {
  const result = validateWorkflow(input, options);
  return result.errors.map((e) => e.code);
}

function errorsOf(input: unknown, options?: ValidateOptions) {
  return validateWorkflow(input, options).errors;
}

describe('validateWorkflow: what passes', () => {
  it('accepts a sound definition and resolves it', () => {
    const result = validateWorkflow(base());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { workflow } = result;
    expect(workflow.start).toBe('read');
    expect(workflow.nodes.read?.edges.map((e) => e.to)).toEqual(['ask', 'done']);
    expect(workflow.nodes.ask?.role).toBeNull();
    expect(workflow.nodes.answer?.params).toEqual({ target: 'issue', body: 'Thanks' });
    expect(workflow.edges[0]?.condition).toBeDefined();
  });

  it('gives the default role of a step type', () => {
    const def: WorkflowDefinition = {
      ...base(),
      nodes: { think: { step: 'plan' } },
      edges: ['think -> done'],
    };
    const result = validateWorkflow(def);
    expect(result.ok && result.workflow.nodes.think?.role).toBe('director');
  });

  it('accepts a bounded cycle and keeps the counters apart from the reserved limits', () => {
    const def: WorkflowDefinition = {
      ...base(),
      nodes: { read: { step: 'fetch_issue' }, check: { step: 'critique' } },
      edges: [
        'read -> check',
        'check -> done when output.approved',
        { from: 'check', to: 'read', limit: 'redo' },
      ],
      limits: { redo: 2, budget_usd: 5, max_duration: '4h', max_steps: 50 },
    };
    const result = validateWorkflow(def);
    expect(result.errors).toEqual([]);
    expect(result.ok && result.workflow.counters).toEqual({ redo: 2 });
  });

  it('warns about a limit no edge uses', () => {
    const result = validateWorkflow({ ...base(), limits: { spare: 3 } });
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([
      {
        path: 'limits.spare',
        segments: ['limits', 'spare'],
        code: 'unused_limit',
        message: 'no edge has limit spare',
      },
    ]);
  });

  it('reads the YAML form of an edge with a condition', () => {
    const def = {
      ...base(),
      edges: [{ 'read -> ask when': 'output.state == "open"' }, ...base().edges.slice(1)],
    };
    expect(codes(def)).toEqual([]);
  });
});

describe('validateWorkflow: one failure per code', () => {
  const cases: [string, (d: WorkflowDefinition) => unknown, ValidateOptions?][] = [
    ['schema', (d) => ({ ...d, version: 'one' })],
    ['engine', (d) => ({ ...d, engine: '>=2' })],
    ['start', (d) => ({ ...d, start: 'nowhere' })],
    ['input_default', (d) => ({ ...d, inputs: { strict: { type: 'boolean', default: 'yes' } } })],
    ['unknown_step', (d) => ({ ...d, nodes: { ...d.nodes, read: { step: 'teleport' } } })],
    [
      'unknown_role',
      (d) => ({ ...d, nodes: { ...d.nodes, read: { step: 'plan', role: 'wizard' } } }),
    ],
    [
      'role_required',
      (d) => ({ ...d, nodes: { ...d.nodes, read: { step: 'agent', params: { prompt: 'x' } } } }),
    ],
    [
      'role_not_allowed',
      (d) => ({ ...d, nodes: { ...d.nodes, read: { step: 'plan', role: 'critic' } } }),
    ],
    [
      'params',
      (d) => ({
        ...d,
        nodes: { ...d.nodes, answer: { step: 'comment', params: { target: 'wall' } } },
      }),
    ],
    ['unknown_source', (d) => ({ ...d, edges: [...d.edges, 'ghost -> done'] })],
    ['unknown_target', (d) => ({ ...d, edges: ['read -> nowhere', ...d.edges] })],
    ['shadowed_edge', (d) => ({ ...d, edges: ['read -> done', ...d.edges] })],
    [
      'no_out_edge',
      (d) => ({
        ...d,
        edges: d.edges.filter((e) => typeof e !== 'string' || !e.startsWith('answer')),
      }),
    ],
    [
      'condition_syntax',
      (d) => ({ ...d, edges: ['read -> ask when output.state ==', ...d.edges.slice(1)] }),
    ],
    [
      'condition_type',
      (d) => ({ ...d, edges: ['read -> ask when output.state == "lost"', ...d.edges.slice(1)] }),
    ],
    [
      'unknown_limit',
      (d) => ({ ...d, edges: [{ from: 'read', to: 'ask', limit: 'nope' }, ...d.edges.slice(1)] }),
    ],
    [
      'unreachable',
      (d) => ({
        ...d,
        nodes: { ...d.nodes, lost: { step: 'notify', params: { message: 'hi' } } },
        edges: [...d.edges, 'lost -> done'],
      }),
    ],
    [
      'no_terminal',
      (d) => ({
        ...d,
        nodes: { ...d.nodes, spin: { step: 'branch' } },
        edges: [
          ...d.edges.slice(0, 3),
          'ask -> spin',
          { from: 'spin', to: 'spin', limit: 'turns' },
          'answer -> done',
        ],
        limits: { turns: 3 },
      }),
    ],
    [
      'unbounded_cycle',
      (d) => ({
        ...d,
        edges: [
          'read -> ask when output.state == "open"',
          'read -> done',
          'ask -> answer when output.approved',
          'ask -> read',
          'answer -> done',
        ],
      }),
    ],
    [
      'unknown_trigger',
      (d) => ({ ...d, triggers: [{ type: 'carrier_pigeon' }] }),
      { triggerTypes: ['issue.labeled'] },
    ],
    [
      'missing_plugin',
      (d) => ({ ...d, requires: { plugins: ['github'] } }),
      { installed: { plugins: [] } },
    ],
    [
      'missing_tool',
      (d) => ({ ...d, requires: { tools: ['lint'] } }),
      { installed: { tools: [] } },
    ],
    [
      'approval_missing',
      (d) => ({
        ...d,
        edges: [
          'read -> answer when output.state == "open"',
          'read -> done',
          'ask -> answer',
          'answer -> done',
        ],
      }),
    ],
    ['migration_version', (d) => ({ ...d, migrate_from: { '1.0.0': { read: 'read' } } })],
    ['migration_target', (d) => ({ ...d, migrate_from: { '0.9.0': { read: 'nowhere' } } })],
    [
      'interpolation_syntax',
      (d) => ({
        ...d,
        nodes: {
          ...d.nodes,
          answer: { step: 'comment', params: { target: 'issue', body: '${x' } },
        },
      }),
    ],
    [
      'interpolation_ref',
      (d) => ({
        ...d,
        nodes: {
          ...d.nodes,
          answer: { step: 'comment', params: { target: 'issue', body: '${nodes.read.nope}' } },
        },
      }),
    ],
  ];

  it('covers every code', () => {
    expect(cases.map(([code]) => code).sort()).toEqual([...VALIDATION_CODES].sort());
  });

  it.each(cases)('%s', (code, change, options) => {
    expect(codes(change(base()), options)).toContain(code);
  });
});

describe('validateWorkflow: the migration map (N295)', () => {
  it('accepts a map from older versions to nodes of this definition', () => {
    const def = {
      ...base(),
      version: '1.1.0',
      migrate_from: { '1.0.0': { read: 'read', ask: 'ask' } },
    };
    expect(errorsOf(def)).toEqual([]);
  });

  it('compares versions the way semver does', () => {
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBeLessThan(0);
  });
});

describe('validateWorkflow: the outputs of a node in the next ones', () => {
  const reading = (body: string): WorkflowDefinition => ({
    ...base(),
    nodes: {
      ...base().nodes,
      answer: { step: 'comment', params: { target: 'issue', body } },
    },
  });
  const messages = (body: string): string[] => errorsOf(reading(body)).map((e) => e.message);

  it('accepts a field of an earlier node and an input', () => {
    expect(errorsOf(reading('Issue ${nodes.read.title} (strict: ${inputs.strict})'))).toEqual([]);
  });

  it('refuses a node that does not come before, one that does not exist and an undeclared input', () => {
    expect(messages('${nodes.answer.url}')).toEqual([
      'nodes.answer.url: answer never runs before answer',
    ]);
    expect(messages('${nodes.ghost.x}')).toEqual(['nodes.ghost.x: no node ghost']);
    expect(messages('${inputs.nope}')).toEqual(['inputs.nope: no input nope']);
    expect(messages('${nodes.read.nope}')).toEqual([
      'nodes.read.nope: read has no output field nope',
    ]);
  });

  it('says where the reference is, and refuses a bad syntax', () => {
    const [error] = errorsOf(reading('a ${nodes.read} b'));
    expect(error?.code).toBe('interpolation_syntax');
    expect(error?.path).toBe('nodes.answer.params.body');
  });

  it('leaves a doubled dollar as a literal', () => {
    expect(errorsOf(reading('cost: $' + '${nodes.read.nope}'))).toEqual([]);
  });
});

describe('validateWorkflow: the details', () => {
  it('points at the place in the document', () => {
    const def = {
      ...base(),
      edges: ['read -> ask when output.state == "lost"', ...base().edges.slice(1)],
    };
    expect(errorsOf(def)).toEqual([
      {
        path: 'edges[0].when',
        segments: ['edges', 0, 'when'],
        code: 'condition_type',
        message: 'output.state: "lost" is not one of open, closed',
      },
    ]);
    const params = errorsOf({
      ...base(),
      nodes: { ...base().nodes, answer: { step: 'comment', params: { target: 'wall' } } },
    });
    expect(params[0]?.path).toBe('nodes.answer.params.target');
  });

  it('says that no edge leaves an end', () => {
    expect(errorsOf({ ...base(), edges: [...base().edges, 'done -> read'] })[0]?.message).toBe(
      'done is an end: no edge leaves it',
    );
  });

  it('reserves the ends as node ids', () => {
    const errors = errorsOf({ ...base(), nodes: { ...base().nodes, done: { step: 'branch' } } });
    expect(errors.map((e) => [e.code, e.path])).toEqual([['schema', 'nodes.done']]);
  });

  it('refuses a step that takes no role and names one', () => {
    const errors = errorsOf({
      ...base(),
      nodes: { ...base().nodes, read: { step: 'fetch_issue', role: 'critic' } },
    });
    expect(errors.map((e) => e.message)).toEqual(['fetch_issue takes no role']);
  });

  it('refuses a reserved limit or on_limit without a limit on an edge', () => {
    const reserved = errorsOf({
      ...base(),
      edges: [{ from: 'read', to: 'ask', limit: 'budget_usd' }, ...base().edges.slice(1)],
      limits: { budget_usd: 3 },
    });
    expect(reserved.map((e) => e.message)).toContain('budget_usd is not a loop counter');
    const lonely = errorsOf({
      ...base(),
      edges: [{ from: 'read', to: 'ask', on_limit: 'done' }, ...base().edges.slice(1)],
    });
    expect(lonely.map((e) => e.message)).toContain('on_limit without a limit');
  });

  it('refuses bad limit values', () => {
    const errors = errorsOf({
      ...base(),
      limits: { redo: 0, budget_usd: -1, max_duration: '4 hours' },
    });
    expect(errors.map((e) => e.path).sort()).toEqual([
      'limits.budget_usd',
      'limits.max_duration',
      'limits.redo',
    ]);
  });

  it('counts the way to on_limit as unbounded in a cycle', () => {
    const def: WorkflowDefinition = {
      ...base(),
      nodes: { a: { step: 'critique' }, b: { step: 'branch' }, c: { step: 'branch' } },
      edges: [
        'a -> done when output.approved',
        { from: 'a', to: 'b', limit: 'x', on_limit: 'c' },
        'b -> a',
        'c -> a',
      ],
      limits: { x: 2 },
    };
    const errors = errorsOf(def);
    expect(errors.map((e) => e.code)).toEqual(['unbounded_cycle']);
    expect(errors[0]?.message).toBe('the cycle a -> c -> a has no edge with a limit');
  });

  it('reports a self loop with no limit', () => {
    const def: WorkflowDefinition = {
      ...base(),
      nodes: { a: { step: 'critique' } },
      edges: ['a -> done when output.approved', 'a -> a'],
    };
    expect(errorsOf(def).map((e) => e.message)).toEqual([
      'the cycle a -> a has no edge with a limit',
    ]);
  });

  it('checks the tool of call_tool against what is installed', () => {
    const def: WorkflowDefinition = {
      ...base(),
      nodes: { run: { step: 'call_tool', params: { tool: 'lint' } } },
      edges: ['run -> done when output.ok', 'run -> failed'],
    };
    expect(codes(def)).toEqual([]);
    expect(codes(def, { installed: { tools: ['lint'] } })).toEqual([]);
    expect(errorsOf(def, { installed: { tools: [] } }).map((e) => e.path)).toEqual([
      'nodes.run.params.tool',
    ]);
  });

  it('follows workflows.security.require_approval', () => {
    const noApproval: WorkflowDefinition = {
      ...base(),
      nodes: {
        read: { step: 'fetch_issue' },
        tag: { step: 'label', params: { target: 'issue', add: ['triaged'] } },
      },
      edges: ['read -> tag', 'tag -> done'],
    };
    expect(errorsOf(noApproval).map((e) => e.message)).toEqual([
      'tag can label with no approval before it (workflows.security.require_approval)',
    ]);
    expect(codes(noApproval, { requireApproval: ['push', 'comment'] })).toEqual([]);
    expect(codes(noApproval, { requireApproval: [] })).toEqual([]);
  });

  it('finds the public write on a way around the approval', () => {
    // read -> ask -> answer is fine, but read -> answer goes around it.
    const def = {
      ...base(),
      edges: [
        'read -> ask when output.state == "open"',
        'read -> answer',
        'ask -> answer',
        'answer -> done',
      ],
    };
    expect(errorsOf(def).map((e) => e.path)).toEqual(['nodes.answer']);
  });

  it('lets a delivery by the rules stand for its approval, but not a fixed mode', () => {
    const deliver = (params: Record<string, unknown>): WorkflowDefinition => ({
      ...base(),
      nodes: { ship: { step: 'deliver', params } },
      edges: ['ship -> done'],
    });
    expect(codes(deliver({}))).toEqual([]);
    expect(codes(deliver({ mode: 'ask' }))).toEqual([]);
    expect(codes(deliver({ mode: 'pr' }))).toEqual(['approval_missing']);
    expect(codes(deliver({ mode: 'direct_merge' }))).toEqual(['approval_missing']);
  });

  it('takes the delivery applied_change with its plugin and tool, as its own approval (P16b)', () => {
    const deliver = (params: Record<string, unknown>): WorkflowDefinition => ({
      ...base(),
      nodes: { ship: { step: 'deliver', params } },
      edges: ['ship -> done when output.outcome == "delivered"', 'ship -> failed'],
    });
    const applied = {
      mode: 'applied_change',
      plugin: 'docs_publish',
      tool: 'publish_doc',
      undo_tool: 'unpublish_doc',
      target: 'staging',
      args: { slug: 'a' },
    };
    expect(codes(deliver(applied))).toEqual([]);
    expect(codes(deliver({ mode: 'applied_change', plugin: 'p', tool: 't' }))).toEqual([]);
    // Without the plugin and the tool the node delivers nothing; with another mode they mean nothing.
    expect(codes(deliver({ mode: 'applied_change' }))).toEqual(['params']);
    expect(codes(deliver({ mode: 'applied_change', plugin: 'p' }))).toEqual(['params']);
    expect(codes(deliver({ mode: 'pr', plugin: 'p', tool: 't' }))).toEqual(['params']);
    expect(codes(deliver({ plugin: 'p', tool: 't' }))).toEqual(['params']);
  });

  it('describes the output of the delivery applied_change by its own shape (P16b)', () => {
    const type = BUILTIN_STEP_TYPES.find((spec) => spec.id === 'deliver');
    const outcome = (params: Record<string, unknown>): unknown =>
      type?.outputFor?.(params) ?? type?.output;
    expect(outcome({ mode: 'applied_change', plugin: 'p', tool: 't' })).toMatchObject({
      object: { outcome: { enum: ['delivered', 'failed'] }, receipt: 'string' },
    });
    expect(outcome({ mode: 'pr' })).toEqual({
      object: { outcome: { enum: ['delivered', 'ask_producer', 'base_moved'] } },
    });
  });

  it('declares the effects of the delivery by its mode (P16b)', () => {
    const type = BUILTIN_STEP_TYPES.find((spec) => spec.id === 'deliver');
    expect(type).toBeDefined();
    if (type === undefined) return;
    // A call of a tool of a plugin: no workspace and no code host.
    expect(effectsOfStep(type, { mode: 'applied_change', plugin: 'p', tool: 't' })).toEqual([
      'tool',
    ]);
    expect(effectsOfStep(type, { mode: 'pr' })).toEqual(['workspace', 'write_code_host']);
    expect(effectsOfStep(type, {})).toEqual(['workspace', 'write_code_host']);
    expect(effectsOfStep(type, undefined)).toEqual(['workspace', 'write_code_host']);
    // A step type with no `effectsFor` keeps its fixed effects.
    const agent = BUILTIN_STEP_TYPES.find((spec) => spec.id === 'agent');
    expect(agent && effectsOfStep(agent, { role: 'actor' })).toEqual(['agent']);
  });

  it('takes the step types and the engine version by option', () => {
    expect(codes(base(), { engineVersion: 2 })).toEqual(['engine']);
    expect(codes({ ...base(), engine: 'latest' })).toEqual(['engine']);
    expect(codes(base(), { stepTypes: [] })).toEqual([
      'unknown_step',
      'unknown_step',
      'unknown_step',
    ]);
  });

  it('takes the condition limits by option', () => {
    expect(codes(base(), { conditionLimits: { maxLength: 5, maxDepth: 32 } })).toEqual([
      'condition_syntax',
      'condition_syntax',
    ]);
  });
});

describe('the helpers', () => {
  it.each([
    ['>=1 <2', 1, true],
    ['>=1 <2', 2, false],
    ['1', 1, true],
    ['=1', 2, false],
    ['<3', 2, true],
    ['>1', 1, false],
    ['<=1', 1, true],
    ['>=1.0', 1, null],
    ['', 1, null],
    ['^1', 1, null],
  ])('engineInRange(%j, %d) is %s', (range, version, expected) => {
    expect(engineInRange(range, version)).toBe(expected);
  });

  it('formats a path', () => {
    expect(formatPath(['edges', 3, 'when'])).toBe('edges[3].when');
    expect(formatPath(['nodes', 'a', 'params'])).toBe('nodes.a.params');
    expect(formatPath([])).toBe('');
  });
});

describe('validateWorkflow: the agent step (P10f-a, N337)', () => {
  function withAgent(node: Record<string, unknown>, edge = 'think -> done'): WorkflowDefinition {
    return {
      id: 'agent-flow',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: { think: node as WorkflowDefinition['nodes'][string] },
      edges: [edge],
    };
  }
  const schema = {
    decision: { enum: ['fix', 'ask_info'] },
    question: 'string',
    tags: { list: 'string' },
  };

  it('accepts a role of the registry, a prompt and a schema, and resolves the role', () => {
    const result = validateWorkflow(
      withAgent({ step: 'agent', role: 'critic', params: { prompt: 'Review it', output: schema } }),
    );
    expect(result.errors).toEqual([]);
    expect(result.ok && result.workflow.nodes.think?.role).toBe('critic');
  });

  it('takes the Director and the Executor roles, and refuses one that is not in the registry', () => {
    for (const role of ['director', 'consultant', 'author', 'reviewer', 'actor']) {
      expect(codes(withAgent({ step: 'agent', role, params: { prompt: 'x' } }))).toEqual([]);
    }
    expect(codes(withAgent({ step: 'agent', role: 'wizard', params: { prompt: 'x' } }))).toEqual([
      'unknown_role',
    ]);
  });

  it('needs the role, the prompt and a well-formed schema', () => {
    expect(codes(withAgent({ step: 'agent', params: { prompt: 'x' } }))).toEqual(['role_required']);
    expect(codes(withAgent({ step: 'agent', role: 'critic', params: {} }))).toEqual(['params']);
    for (const output of [{ Bad: 'string' }, { a: 'text' }, { summary: 'string' }]) {
      expect(
        codes(withAgent({ step: 'agent', role: 'critic', params: { prompt: 'x', output } })),
      ).toEqual(['params']);
    }
  });

  it('types the conditions that leave it by its schema (summary is always there)', () => {
    const node = { step: 'agent', role: 'director', params: { prompt: 'x', output: schema } };
    const ok = withAgent(node, 'think -> done when output.decision == "fix"');
    expect(codes(ok)).toEqual([]);
    expect(codes(withAgent(node, 'think -> done when output.decision == "later"'))).toContain(
      'condition_type',
    );
    expect(codes(withAgent(node, 'think -> done when output.nope == "fix"'))).toContain(
      'condition_type',
    );
    expect(codes(withAgent(node, 'think -> done when output.summary == "ok"'))).toEqual([]);
  });

  it('lets a later node read its fields with ${nodes.<node>.<field>}, and refuses one it lacks', () => {
    const def = (field: string): WorkflowDefinition => ({
      id: 'agent-flow',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: {
        think: { step: 'agent', role: 'director', params: { prompt: 'x', output: schema } },
        tell: { step: 'notify', params: { message: `\${nodes.think.${field}}` } },
      },
      edges: ['think -> tell', 'tell -> done'],
    });
    expect(errorsOf(def('question'))).toEqual([]);
    expect(errorsOf(def('summary'))).toEqual([]);
    expect(codes(def('nope'))).toEqual(['interpolation_ref']);
  });

  it('reads the earlier nodes in its own prompt', () => {
    const def: WorkflowDefinition = {
      id: 'agent-flow',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: {
        read: { step: 'fetch_pr' },
        review: {
          step: 'agent',
          role: 'critic',
          params: { prompt: 'Review ${nodes.read.title} by ${nodes.read.author}' },
        },
      },
      edges: ['read -> review', 'review -> done'],
    };
    expect(errorsOf(def)).toEqual([]);
    const bad = structuredClone(def);
    bad.nodes.review = { step: 'agent', role: 'critic', params: { prompt: '${nodes.read.nope}' } };
    expect(codes(bad)).toEqual(['interpolation_ref']);
  });

  it('is not a public write: a comment after it still needs an approval', () => {
    const def: WorkflowDefinition = {
      id: 'agent-flow',
      version: '1.0.0',
      engine: '>=1 <2',
      nodes: {
        review: { step: 'agent', role: 'critic', params: { prompt: 'x' } },
        post: { step: 'comment', params: { target: 'pr', body: '${nodes.review.summary}' } },
      },
      edges: ['review -> post', 'post -> done'],
    };
    expect(codes(def)).toEqual(['approval_missing']);
  });

  it('is not a safe point, and says it spends quota', () => {
    const type = BUILTIN_STEP_TYPES.find((t) => t.id === 'agent');
    expect(type?.safePoint).toBe(false);
    expect(type?.effects).toEqual(['agent']);
    expect(type?.publicWrites({})).toEqual([]);
  });
});

describe('run_play with delivery hold and push_play (P10f-b)', () => {
  const held = (
    params: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ): WorkflowDefinition => ({
    id: 'held-flow',
    version: '1.0.0',
    engine: '>=1 <2',
    inputs: { issue: { type: 'number' } },
    nodes: {
      work: { step: 'run_play', params: { from: 'issue', delivery: 'hold' } },
      ask: { step: 'approval', params: { prompt: 'Push it?' } },
      push: { step: 'push_play', params: { play: 'work', ...params } },
      ...extra,
    },
    edges: [
      'work -> ask when output.held',
      'work -> done',
      'ask -> push when output.approved',
      'ask -> cancelled',
      'push -> done',
    ],
  });

  it('a run_play with hold writes nothing in public; with push (default) it is a push', () => {
    const type = BUILTIN_STEP_TYPES.find((t) => t.id === 'run_play');
    expect(type?.publicWrites({ delivery: 'hold' })).toEqual([]);
    expect(type?.publicWrites({ delivery: 'push' })).toEqual(['push']);
    expect(type?.publicWrites({})).toEqual(['push']);
  });

  it('push_play is a push and needs the approval before it', () => {
    const type = BUILTIN_STEP_TYPES.find((t) => t.id === 'push_play');
    expect(type?.publicWrites({})).toEqual(['push']);
    expect(type?.safePoint).toBe(false);
    expect(codes(held({}))).toEqual([]);
    expect(codes(held({ target: 'pr_branch', number: 3 }))).toEqual([]);
    const bare = held({});
    bare.edges = ['work -> push when output.held', 'work -> done', 'push -> done'];
    delete (bare.nodes as Record<string, unknown>).ask;
    expect(codes(bare)).toEqual(['approval_missing']);
  });

  it('refuses an unknown target, a play that is not a node id and a stray parameter', () => {
    expect(codes(held({ target: 'main' }))).toEqual(['params']);
    expect(codes(held({ play: 'Not A Node' }))).toEqual(['params']);
    expect(codes(held({ extra: true }))).toEqual(['params']);
  });

  it('run_play refuses an unknown delivery or base', () => {
    const def = held({});
    def.nodes.work = { step: 'run_play', params: { from: 'issue', delivery: 'later' } };
    expect(codes(def)).toEqual(['params']);
    def.nodes.work = { step: 'run_play', params: { from: 'issue', base: 'other' } };
    expect(codes(def)).toEqual(['params']);
  });
});
