// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EventEnvelope, RolePolicy } from '@otheater/core';
import { FakeClientAdapter, FakeClock, InMemorySecretVault } from '@otheater/core/testing';
import { disposeTestGitIsolation } from '@otheater/sdk';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { defaultLauncher, productionClients } from '../compose.js';
import { parseConfig } from '../config.js';
import { startDaemon, type DaemonHandle } from '../daemon.js';
import { describeWithLauncher } from '../launcher-fixture.js';
import { createSilentLogger } from '../logger.js';
import { makeTempDataDir, NO_CLIENTS, TEST_PROFILE } from '../test-helpers.js';
import { makeRepo } from './attempt-fixture.js';
import type { AttemptSpec } from './attempt-runner.js';

/**
 * The behaviour of the roles that are not official (Phase 11c, P3), end to end: a derived role
 * (`extends`) and a new role (no `extends`), both from `roles.custom`, run an attempt of the `agent`
 * step with the fake agent over the REAL ACP stdio transport. The client is the compiled
 * `dist/cli.js`, so `pnpm build` comes first.
 */

const FAKE_AGENT_CLI = fileURLToPath(new URL('../../../fake-agent/dist/cli.js', import.meta.url));

const CONTRACTS = [
  'roles:',
  '  custom:',
  '    legal:',
  '      name: Legal',
  '      summary: Reads contracts.',
  '      extends: reviewer',
  '    fresh:',
  '      name: Fresh',
  '      summary: Takes notes and runs the tests.',
  '      tools: [run_tests]',
].join('\n');

function configOf(escalation: 'ask_producer' | 'deny') {
  return parseConfig(
    [
      'backup:',
      '  when: manual',
      'security:',
      '  unenforced: warn',
      'limits:',
      '  submit_retries: 1',
      CONTRACTS,
      '  bundle:',
      `    escalation: ${escalation}`,
    ].join('\n'),
  );
}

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
  escalation: 'ask_producer' | 'deny',
  body: (daemon: DaemonHandle, repo: string) => Promise<void>,
): Promise<void> {
  const tmp = await makeTempDataDir();
  const real = defaultLauncher();
  if (real === undefined) throw new Error('this platform has no process launcher');
  const config = configOf(escalation);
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
    await body(daemon, repo);
  } finally {
    await dispose();
    await daemon.stop();
    await tmp.dispose();
  }
}

function specOf(repo: string, demandId: string, prompt: string, role: string): AttemptSpec {
  return {
    playId: 'play-roles',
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

describeWithLauncher('the roles of the user in an attempt of the agent step', () => {
  it('registers the roles of roles.custom with their origin', async () => {
    await withDaemon('deny', (daemon) => {
      expect(daemon.roleRegistry.get('user/legal')).toMatchObject({
        origin: 'user',
        extends: 'reviewer',
      });
      expect(daemon.roleRegistry.get('user/fresh')).toMatchObject({ origin: 'user' });
      return Promise.resolve();
    });
  }, 60_000);

  it('a derived role delivers its output, and sees the tools of its parent', async () => {
    await withDaemon('deny', async (daemon, repo) => {
      const runner = daemon.execution?.runner;
      if (runner === undefined) throw new Error('the daemon has no execution');

      const submitted = await runner.run(specOf(repo, 'derived-ok', SUBMIT, 'user/legal'));
      expect(submitted).toMatchObject({ state: 'completed', stopReason: 'end_turn' });
      const events = ofAttempt(await daemon.store.events.readFrom(0, 100_000), submitted.attemptId);
      const done = events.filter((event) => event.type === 'attempt.submitted');
      expect(done).toHaveLength(1);
      expect(done[0]?.payload).toMatchObject({ tool: 'submit', role: 'user/legal' });

      const listed = await runner.run(
        specOf(repo, 'derived-list', '#script:mcp-call {"tool":"submit"}\nx', 'user/legal'),
      );
      const text = chunksOf(
        ofAttempt(await daemon.store.events.readFrom(0, 100_000), listed.attemptId),
      );
      const listing = /tools: ([a-z_, ]+)/.exec(text)?.[1]?.split(', ') ?? [];
      expect(listing).toContain('submit_plan_review');
      expect(listing).not.toContain('submit_plan');
    });
  }, 90_000);

  it('a new role delivers its output, with the common tools and the ones it declares', async () => {
    await withDaemon('deny', async (daemon, repo) => {
      const runner = daemon.execution?.runner;
      if (runner === undefined) throw new Error('the daemon has no execution');

      const submitted = await runner.run(specOf(repo, 'fresh-ok', SUBMIT, 'user/fresh'));
      expect(submitted).toMatchObject({ state: 'completed', stopReason: 'end_turn' });
      const events = ofAttempt(await daemon.store.events.readFrom(0, 100_000), submitted.attemptId);
      expect(events.filter((event) => event.type === 'attempt.submitted')).toHaveLength(1);

      const listed = await runner.run(
        specOf(repo, 'fresh-list', '#script:mcp-call {"tool":"submit"}\nx', 'user/fresh'),
      );
      const text = chunksOf(
        ofAttempt(await daemon.store.events.readFrom(0, 100_000), listed.attemptId),
      );
      const listing = /tools: ([a-z_, ]+)/.exec(text)?.[1]?.split(', ') ?? [];
      expect(listing).toContain('read_contract');
      expect(listing).toContain('run_tests');
      expect(listing).not.toContain('submit_plan');
      expect(listing).not.toContain('git_commit');
    });
  }, 90_000);

  it('a tool above the ceiling of the new role is refused with role.effect_denied (escalation deny)', async () => {
    await withDaemon('deny', async (daemon, repo) => {
      const runner = daemon.execution?.runner;
      if (runner === undefined) throw new Error('the daemon has no execution');

      // The ceiling of a new role is `read` (roles.bundle.default_max_effect); `run_tests` writes.
      const result = await runner.run(
        specOf(repo, 'fresh-denied', '#script:mcp-call {"tool":"run_tests"}\nx', 'user/fresh'),
      );
      expect(result).toMatchObject({ state: 'completed' });
      const all = await daemon.store.events.readFrom(0, 100_000);
      const events = ofAttempt(all, result.attemptId);
      expect(chunksOf(events)).toContain('effect_denied');
      const denied = all.filter((event) => event.type === 'role.effect_denied');
      expect(denied).toHaveLength(1);
      expect(denied[0]?.payload).toMatchObject({
        role: 'user/fresh',
        tool: 'run_tests',
        effect: 'local_write',
        ceiling: 'read',
        reason: 'above_ceiling',
      });
      expect(all.map((event) => event.type)).not.toContain('role.escalation_requested');
    });
  }, 90_000);
});
