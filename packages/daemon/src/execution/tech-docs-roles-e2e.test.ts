// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EventEnvelope, RolePolicy } from '@otheater/core';
import { FakeClientAdapter, FakeClock, InMemorySecretVault } from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { removeTempFolders } from '../bundles/bundles.test-support.js';
import { copyTechDocs, installThroughApi } from '../bundles/tech-docs.test-support.js';
import { defaultLauncher, productionClients } from '../compose.js';
import { parseConfig } from '../config.js';
import { startDaemon, type DaemonHandle } from '../daemon.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import { createSilentLogger } from '../logger.js';
import { makeTempDataDir, NO_CLIENTS, TEST_PROFILE } from '../test-helpers.js';
import { makeRepo } from './attempt-fixture.js';
import type { AttemptSpec } from './attempt-runner.js';

/**
 * Phase 11c, P17a, acceptance 2a: the two roles of the example bundle `tech-docs` run in an
 * attempt of the `agent` step after the bundle is installed through the API, in the same daemon
 * (no restart): `tech-docs/writer`, which extends `actor`, and `tech-docs/diagrammer`, a new role
 * with the ceiling `read`. Same way as `role-behavior-e2e.test.ts` (the fake agent over the real
 * ACP stdio transport; the client is the compiled `dist/cli.js`, so `pnpm build` comes first).
 *
 * What is covered here is the role citing its own name at the attempt: a role that came in with a
 * bundle is cited by its qualified name (`<bundle>/<role>`) once the bundle is installed. A bundle
 * cannot cite its own role in the same install in a field that is checked while the install is
 * still being prepared (the registry of roles gets the role at the commit); this test starts the
 * attempts after the install, which is what a play does.
 */

const FAKE_AGENT_CLI = fileURLToPath(new URL('../../../fake-agent/dist/cli.js', import.meta.url));

const POLICY: RolePolicy = {
  nativeTools: ['read', 'search'],
  nativeShell: 'none',
  mcpServers: ['otheater'],
  mcpTools: { otheater: 'all' },
  onAsk: 'reject',
  bypass: 'forbidden',
  writeScope: 'worktree',
  network: { allow: [] },
};

beforeAll(() => {
  if (!existsSync(FAKE_AGENT_CLI)) {
    throw new Error(`${FAKE_AGENT_CLI} does not exist: run "pnpm build" before the tests`);
  }
});
afterAll(disposeTestGitIsolation);
afterEach(removeTempFolders);

function ofAttempt(events: readonly EventEnvelope[], attemptId: string): readonly EventEnvelope[] {
  return events.filter((event) => event.attemptId === attemptId);
}

function chunksOf(events: readonly EventEnvelope[]): string {
  return events
    .filter((event) => event.type === 'session.update')
    .map((event) => JSON.stringify(event.payload))
    .join('\n');
}

async function withDaemon(
  body: (daemon: DaemonHandle, repo: string, dataDir: string) => Promise<void>,
  extraConfig: readonly string[] = [],
): Promise<void> {
  const tmp = await makeTempDataDir();
  const real = defaultLauncher();
  if (real === undefined) throw new Error('this platform has no process launcher');
  const config = parseConfig(
    [
      'backup:',
      '  when: manual',
      'security:',
      '  unenforced: warn',
      'limits:',
      '  submit_retries: 1',
      ...extraConfig,
    ].join('\n'),
  );
  const daemon = await startDaemon({
    dataDir: tmp.dir,
    config,
    overrides: { clock: new FakeClock(), vault: new InMemorySecretVault(), launcher: real },
    clients: (parts) => [
      ...productionClients(config, NO_CLIENTS)(parts),
      new FakeClientAdapter({
        launcher: parts.launcher,
        baseEnv: {},
        adapterVersion: '1.0.0',
        command: { cmd: process.execPath, args: [FAKE_AGENT_CLI] },
      }),
    ],
    logger: createSilentLogger(),
    version: '0.0.0-test',
  });
  const { repo, dispose } = await makeRepo();
  try {
    await body(daemon, repo, tmp.dir);
  } finally {
    await dispose();
    await daemon.stop();
    await tmp.dispose();
  }
}

function specOf(repo: string, demandId: string, prompt: string, role: string): AttemptSpec {
  return {
    playId: 'play-tech-docs',
    demandId,
    attempt: 1,
    repo,
    base: 'main',
    profile: TEST_PROFILE,
    executor: { model: 'fake-model' },
    policy: POLICY,
    prompt,
    role,
  };
}

const SUBMIT = '#script:submit {"tool":"submit","output":{"result":{"ok":true}}}\nx';
const LIST_TOOLS = '#script:mcp-call {"tool":"submit"}\nx';

/** The tools the fake agent says the role sees, from the `tools: a, b` line of its answer. */
async function listingOf(daemon: DaemonHandle, repo: string, id: string, role: string) {
  const runner = daemon.execution?.runner;
  if (runner === undefined) throw new Error('the daemon has no execution');
  const listed = await runner.run(specOf(repo, id, LIST_TOOLS, role));
  const text = chunksOf(
    ofAttempt(await daemon.store.events.readFrom(0, 100_000), listed.attemptId),
  );
  return /tools: ([a-z_, ]+)/.exec(text)?.[1]?.split(', ') ?? [];
}

describeWithLauncher('the roles of tech-docs in an attempt of the agent step (P17a)', () => {
  it('registers both roles, with the origin and the ceiling the bundle declares', async () => {
    await withDaemon(async (daemon, _repo, dataDir) => {
      expect(daemon.roleRegistry.has('tech-docs/writer')).toBe(false);
      const done = await installThroughApi({ daemon, dataDir }, await copyTechDocs());
      expect(done.status).toBe(200);

      expect(daemon.roleRegistry.get('tech-docs/writer')).toMatchObject({
        origin: 'bundle',
        owner: 'tech-docs',
        extends: 'actor',
      });
      // The writer keeps the ceiling of the Actor; the diagrammer, which starts from no role, reads.
      expect(daemon.roleRegistry.get('tech-docs/writer')?.max_effect).toBe(
        daemon.roleRegistry.get('actor')?.max_effect,
      );
      expect(daemon.roleRegistry.get('tech-docs/diagrammer')).toMatchObject({
        origin: 'bundle',
        owner: 'tech-docs',
        extends: null,
        max_effect: 'read',
      });
    });
  }, 90_000);

  it('the writer (extends actor) delivers its output and sees the tools of the Actor', async () => {
    await withDaemon(async (daemon, repo, dataDir) => {
      await installThroughApi({ daemon, dataDir }, await copyTechDocs());
      const runner = daemon.execution?.runner;
      if (runner === undefined) throw new Error('the daemon has no execution');

      const submitted = await runner.run(specOf(repo, 'writer-ok', SUBMIT, 'tech-docs/writer'));
      expect(submitted).toMatchObject({ state: 'completed', stopReason: 'end_turn' });
      const events = ofAttempt(await daemon.store.events.readFrom(0, 100_000), submitted.attemptId);
      const done = events.filter((event) => event.type === 'attempt.submitted');
      expect(done).toHaveLength(1);
      expect(done[0]?.payload).toMatchObject({ tool: 'submit', role: 'tech-docs/writer' });

      const listing = await listingOf(daemon, repo, 'writer-list', 'tech-docs/writer');
      expect(listing).toContain('submit');
      expect(listing).toContain('read_contract');
      // What the Actor has and the Reviewer has not, and the other way round.
      expect(listing).toContain('git_commit');
      expect(listing).toContain('run_tests');
      expect(listing).not.toContain('submit_plan_review');
      expect(listing).not.toContain('submit_plan');
    });
  }, 120_000);

  it('the diagrammer (new role, ceiling read) delivers its output with the common tools only', async () => {
    await withDaemon(async (daemon, repo, dataDir) => {
      await installThroughApi({ daemon, dataDir }, await copyTechDocs());
      const runner = daemon.execution?.runner;
      if (runner === undefined) throw new Error('the daemon has no execution');

      const submitted = await runner.run(
        specOf(repo, 'diagrammer-ok', SUBMIT, 'tech-docs/diagrammer'),
      );
      expect(submitted).toMatchObject({ state: 'completed', stopReason: 'end_turn' });
      const events = ofAttempt(await daemon.store.events.readFrom(0, 100_000), submitted.attemptId);
      const done = events.filter((event) => event.type === 'attempt.submitted');
      expect(done).toHaveLength(1);
      expect(done[0]?.payload).toMatchObject({ tool: 'submit', role: 'tech-docs/diagrammer' });

      const listing = await listingOf(daemon, repo, 'diagrammer-list', 'tech-docs/diagrammer');
      expect(listing).toContain('submit');
      expect(listing).toContain('read_contract');
      // Nothing that writes: not the commit of the Actor, not the tests, not the plan.
      expect(listing).not.toContain('git_commit');
      expect(listing).not.toContain('run_tests');
      expect(listing).not.toContain('submit_plan');
      expect(listing).not.toContain('submit_plan_review');
    });
  }, 120_000);

  it('the diagrammer, with a tool above its ceiling declared, is refused with role.effect_denied (2b)', async () => {
    await withDaemon(
      async (daemon, repo, dataDir) => {
        // A copy of the example in which the diagrammer (ceiling `read`) also declares `run_tests`,
        // an official tool that writes; the role is the one of the bundle, the only change is the line.
        const folder = await copyTechDocs({
          'roles/diagrammer.yaml': (text) => `${text.trimEnd()}\ntools: [run_tests]\n`,
        });
        const done = await installThroughApi({ daemon, dataDir }, folder);
        expect(done.status).toBe(200);
        expect(daemon.roleRegistry.get('tech-docs/diagrammer')).toMatchObject({
          max_effect: 'read',
          tools: ['run_tests'],
        });

        // The tool is listed (the Producer could allow it) ...
        const listing = await listingOf(daemon, repo, 'diagrammer-tools', 'tech-docs/diagrammer');
        expect(listing).toContain('run_tests');

        // ... and the call is refused at the gate, before the tool.
        const runner = daemon.execution?.runner;
        if (runner === undefined) throw new Error('the daemon has no execution');
        const result = await runner.run(
          specOf(
            repo,
            'diagrammer-denied',
            '#script:mcp-call {"tool":"run_tests"}\nx',
            'tech-docs/diagrammer',
          ),
        );
        expect(result).toMatchObject({ state: 'completed' });
        const all = await daemon.store.events.readFrom(0, 100_000);
        expect(chunksOf(ofAttempt(all, result.attemptId))).toContain('effect_denied');
        const denied = all.filter(
          (event) => event.type === 'role.effect_denied' && event.attemptId === result.attemptId,
        );
        expect(denied).toHaveLength(1);
        expect(denied[0]?.payload).toMatchObject({
          role: 'tech-docs/diagrammer',
          tool: 'run_tests',
          effect: 'local_write',
          ceiling: 'read',
          reason: 'above_ceiling',
        });
        // Nobody was asked (escalation: deny), and the tool never ran: it records `tool.called`
        // and `tool.finished` when it does, and neither is there.
        const types = all.map((event) => event.type);
        expect(types).not.toContain('role.escalation_requested');
        expect(types).not.toContain('tool.called');
        expect(types).not.toContain('tool.finished');
      },
      ['roles:', '  bundle:', '    escalation: deny'],
    );
  }, 120_000);
});
