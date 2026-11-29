// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FakeClock, InMemoryStore } from '@otheater/core/testing';
import { parseWorkflowYaml, validateWorkflow, validateWorkflowYaml } from '@otheater/workflows';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WORKFLOWS_SETTINGS } from '../config.js';
import { WorkflowLibrary } from '../library.js';
import { installReadyWorkflows, READY_WORKFLOWS } from './ready-workflows.js';
import { CI_FIX_YAML, GITHUB_ISSUES_YAML, PR_REVIEW_YAML } from './ready-yaml.js';

/** Phase 11b, P12 (N293): the three ready workflows are valid, embedded as written, and installed. */

const FILES = [
  { id: 'github-issues', file: 'github-issues.yaml', text: GITHUB_ISSUES_YAML },
  { id: 'pr-review', file: 'pr-review.yaml', text: PR_REVIEW_YAML },
  { id: 'ci-fix', file: 'ci-fix.yaml', text: CI_FIX_YAML },
] as const;

function textOf(file: string): string {
  return readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), 'utf8');
}

describe.each(FILES)('the ready workflow $id', ({ id, file, text }) => {
  it('is the text the daemon embeds (ready-yaml.ts)', () => {
    expect(text).toBe(textOf(file));
  });

  it('validates with the validator of the engine, with no error and no warning', () => {
    const result = validateWorkflowYaml(text);
    expect(result.stage).toBe('definition');
    if (result.stage !== 'definition') return;
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('is named by its file, at 1.0.0', () => {
    const parsed = parseWorkflowYaml(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const result = validateWorkflow(parsed.value);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.workflow.id : '').toBe(id);
    expect(result.ok ? result.workflow.version : '').toBe('1.0.0');
  });

  it('writes every comment as a reference to a node that is there, and the validator refuses body_from (P10e)', () => {
    expect(text).not.toMatch(/^\s*[^#\n]*body_from:/m);
    const nodes = nodesOf(text);
    const comments = Object.values(nodes).filter((node) => node.step === 'comment');
    expect(comments.length).toBeGreaterThan(0);
    for (const comment of comments) {
      const body = String((comment.params as { body?: unknown } | undefined)?.body);
      const reference = /^\$\{nodes\.(\w+)\.(\w+)\}$/.exec(body);
      expect(reference, body).not.toBeNull();
      expect(Object.keys(nodes)).toContain(reference?.[1]);
    }
    // The validator reads the reference: a node that is not there would be an interpolation_ref.
    const result = validateWorkflowYaml(text);
    expect(result.stage === 'definition' && result.errors).toEqual([]);
  });

  it('is refused when the comment goes back to body_from (it is not a parameter any more)', () => {
    const parsed = parseWorkflowYaml(
      text.replace(/body: '\$\{nodes\.\w+\.\w+\}'/, 'body_from: work'),
    );
    if (!parsed.ok) throw new Error('does not parse');
    const result = validateWorkflow(parsed.value);
    expect(result.ok).toBe(false);
  });

  it('is refused when the reference of the comment names a node that is not there', () => {
    const parsed = parseWorkflowYaml(
      text.replace(/body: '\$\{nodes\.\w+\.\w+\}'/, "body: '${nodes.nope.summary}'"),
    );
    if (!parsed.ok) throw new Error('does not parse');
    const result = validateWorkflow(parsed.value);
    expect(result.ok).toBe(false);
  });

  it('is refused when its approvals are taken out (the public write needs one)', () => {
    const parsed = parseWorkflowYaml(text);
    if (!parsed.ok) throw new Error('does not parse');
    const definition = parsed.value as { nodes: Record<string, { step: string }>; edges: string[] };
    const approvals = Object.entries(definition.nodes)
      .filter(([, node]) => node.step === 'approval')
      .map(([nodeId]) => nodeId);
    expect(approvals.length).toBeGreaterThan(0);
    // Each approval becomes a 'branch' that lets everything through: the same paths, no human.
    const nodes = Object.fromEntries(
      Object.entries(definition.nodes).map(([nodeId, node]) => [
        nodeId,
        approvals.includes(nodeId) ? { step: 'branch' } : node,
      ]),
    );
    const edges = definition.edges
      .filter((edge) => !approvals.some((nodeId) => edge.startsWith(`${nodeId} -> cancelled`)))
      .map((edge) => edge.replace(/ when output\.approved$/, ''));
    const result = validateWorkflow({ ...definition, nodes, edges });
    expect(result.ok).toBe(false);
    expect(result.errors.map((issue) => issue.code)).toContain('approval_missing');
  });
});

describe('the agent nodes of the ready workflows (P10f-a)', () => {
  it('pr-review: the Critic reviews, no run_play, and the approval shows the review', () => {
    const nodes = nodesOf(PR_REVIEW_YAML);
    expect(Object.values(nodes).some((node) => node.step === 'run_play')).toBe(false);
    expect(nodes.review).toMatchObject({
      step: 'agent',
      role: 'critic',
      params: { context: 'pr' },
    });
    expect(nodes.ask?.params).toMatchObject({
      prompt: expect.stringContaining('${nodes.review.summary}') as unknown,
    });
  });

  it('pr-review: the review comes before the approval, and the comment only after it', () => {
    const parsed = parseWorkflowYaml(PR_REVIEW_YAML);
    if (!parsed.ok) throw new Error('does not parse');
    const edges = (parsed.value as { edges: string[] }).edges;
    expect(edges).toContain('review -> ask');
    expect(edges).toContain('ask -> post when output.approved');
    expect(edges.some((edge) => edge.startsWith('ask -> review'))).toBe(false);
  });

  it('github-issues: the Director triages, fix or ask_info, and the work comes before the approval', () => {
    const nodes = nodesOf(GITHUB_ISSUES_YAML);
    expect(nodes.triage).toMatchObject({
      step: 'agent',
      role: 'director',
      params: {
        context: 'issue',
        output: { decision: { enum: ['fix', 'ask_info'] }, question: 'string' },
      },
    });
    expect(nodes.post_question?.params).toMatchObject({
      target: 'issue',
      body: '${nodes.triage.question}',
    });
    const parsed = parseWorkflowYaml(GITHUB_ISSUES_YAML);
    if (!parsed.ok) throw new Error('does not parse');
    const edges = (parsed.value as { edges: string[] }).edges;
    expect(edges).toContain('triage -> work when output.decision == "fix"');
    expect(edges).toContain('triage -> ask_question');
    expect(edges).toContain('post_question -> done');
  });
});

describe('the approval after the work (P10f-b)', () => {
  it('github-issues: the play holds the push, the question shows it, and push_play opens the pull request', () => {
    const nodes = nodesOf(GITHUB_ISSUES_YAML);
    expect(nodes.work).toMatchObject({ step: 'run_play', params: { delivery: 'hold' } });
    expect(nodes.ask?.params).toMatchObject({
      prompt: expect.stringContaining('${nodes.work.summary}') as unknown,
    });
    expect(nodes.push).toMatchObject({
      step: 'push_play',
      params: { play: 'work', target: 'pr' },
    });
    const parsed = parseWorkflowYaml(GITHUB_ISSUES_YAML);
    if (!parsed.ok) throw new Error('does not parse');
    const edges = (parsed.value as { edges: string[] }).edges;
    expect(edges).toContain('work -> ask when output.held');
    expect(edges).toContain('ask -> push when output.approved');
    expect(edges).toContain('ask -> cancelled');
    // the only way to the push is through the approval
    expect(edges.filter((edge) => edge.endsWith('-> push') || edge.includes('-> push '))).toEqual([
      'ask -> push when output.approved',
    ]);
  });

  it('ci-fix: the play works on top of the pull request, and the fix goes to the branch of it', () => {
    const nodes = nodesOf(CI_FIX_YAML);
    expect(nodes.fix).toMatchObject({
      step: 'run_play',
      params: { from: 'ci_log', delivery: 'hold', base: 'pr' },
    });
    expect(nodes.push).toMatchObject({
      step: 'push_play',
      params: { play: 'fix', target: 'pr_branch' },
    });
    const parsed = parseWorkflowYaml(CI_FIX_YAML);
    if (!parsed.ok) throw new Error('does not parse');
    const edges = (parsed.value as { edges: string[] }).edges;
    expect(edges).toContain('fix -> ask when output.held');
    expect(edges).toContain('ask -> push when output.approved');
    expect(edges).toContain('push -> reply');
  });

  it('is refused when the approval is taken out between the work and the push', () => {
    for (const text of [GITHUB_ISSUES_YAML, CI_FIX_YAML]) {
      const parsed = parseWorkflowYaml(text);
      if (!parsed.ok) throw new Error('does not parse');
      const definition = parsed.value as {
        nodes: Record<string, { step: string }>;
        edges: string[];
      };
      const edges = definition.edges.map((edge) =>
        edge.replace(/^(work|fix) -> ask when output\.held$/, '$1 -> push when output.held'),
      );
      const result = validateWorkflow({ ...definition, edges });
      expect(result.ok).toBe(false);
      expect(result.errors.map((issue) => issue.code)).toContain('approval_missing');
    }
  });
});

interface NodeOf {
  readonly step: string;
  readonly role?: string;
  readonly params?: Record<string, unknown>;
}

function nodesOf(text: string): Record<string, NodeOf> {
  const parsed = parseWorkflowYaml(text);
  if (!parsed.ok) throw new Error('does not parse');
  return (parsed.value as { nodes: Record<string, NodeOf> }).nodes;
}

describe('the triggers the ready workflows start from', () => {
  it('github-issues: an issue that gets the label; pr-review: a pull request; ci-fix: a CI that failed', () => {
    const triggersOf = (text: string): unknown => {
      const parsed = parseWorkflowYaml(text);
      return parsed.ok ? (parsed.value as { triggers?: unknown }).triggers : undefined;
    };
    expect(triggersOf(GITHUB_ISSUES_YAML)).toEqual([
      { type: 'code_host.issue_labeled', filter: { label: 'otheater' } },
    ]);
    expect(triggersOf(PR_REVIEW_YAML)).toEqual([{ type: 'code_host.pr_opened' }]);
    expect(triggersOf(CI_FIX_YAML)).toEqual([{ type: 'code_host.ci_failed' }]);
  });
});

describe('installReadyWorkflows', () => {
  function libraryOf(): WorkflowLibrary {
    return new WorkflowLibrary({
      store: new InMemoryStore({ clock: new FakeClock() }),
      settings: () => DEFAULT_WORKFLOWS_SETTINGS,
    });
  }

  it('puts the ready workflows in the library as builtin, active, and says which', async () => {
    const library = libraryOf();
    expect(await installReadyWorkflows(library)).toEqual([
      'github-issues',
      'pr-review',
      'ci-fix',
      'bundle-author',
    ]);
    for (const { id } of READY_WORKFLOWS) {
      const record = await library.active(id);
      expect(record).toMatchObject({ workflowId: id, version: '1.0.0', source: 'builtin' });
      expect(record?.state).toBe('active');
    }
  });

  it('replaces a builtin of the same version whose content changed, keeping the state', async () => {
    const library = libraryOf();
    const old = parseWorkflowYaml(
      GITHUB_ISSUES_YAML.replace(/body: '\$\{nodes\.push\.summary\}'/, "body: 'old text'"),
    );
    if (!old.ok) throw new Error('does not parse');
    await library.install(old.value, { source: 'builtin' });
    await installReadyWorkflows(library);
    const versions = await library.list({ workflowId: 'github-issues' });
    expect(versions.map((record) => [record.version, record.state])).toEqual([['1.0.0', 'active']]);
    const fresh = libraryOf();
    await installReadyWorkflows(fresh);
    expect((await library.active('github-issues'))?.hash).toBe(
      (await fresh.active('github-issues'))?.hash,
    );
  });

  it('is idempotent: every start-up repeats it with no error and no second version', async () => {
    const library = libraryOf();
    await installReadyWorkflows(library);
    await installReadyWorkflows(library);
    for (const { id } of READY_WORKFLOWS) {
      expect(await library.list({ workflowId: id })).toHaveLength(1);
    }
  });

  it('only installs: it binds nothing, so nothing runs until the Producer binds one', async () => {
    const store = new InMemoryStore({ clock: new FakeClock() });
    const library = new WorkflowLibrary({ store, settings: () => DEFAULT_WORKFLOWS_SETTINGS });
    await installReadyWorkflows(library);
    expect(await store.plays.list()).toEqual([]);
  });
});
