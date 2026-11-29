// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { FakeClock, InMemorySecretVault, InMemoryStore } from '@otheater/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { main } from '../cli.js';
import { parseConfig } from '../config.js';
import { startDaemon } from '../daemon.js';
import type { McpGrant } from '../mcp/index.js';
import { captureLogger, makeTempDataDir, NO_CLIENTS } from '../test-helpers.js';
import { isolatedEnv } from './plugin-fixture.js';
import type { PluginNotice } from './runtime-config.js';
import { FIXTURE_SERVER_PATH } from './test-plugin-fixture.js';

const STAGING = 'tok-staging-0123456789-abcdef';
const PROD = 'tok-prod-9876543210-fedcba';

interface Logged {
  readonly type: string;
  readonly payload: Record<string, unknown>;
}

const sha = (value: string): string => createHash('sha256').update(value).digest('hex');

describe('the targets of a plugin in a running daemon (Phase 11c, P7; D11)', () => {
  it('two scenarios reach two servers of the same plugin, each with the secret of its target; a target with no secret is refused with the event', async () => {
    const data = await makeTempDataDir();
    const work = await makeTempDataDir();
    try {
      const clock = new FakeClock(Date.UTC(2026, 10, 29, 15));
      const store = new InMemoryStore({ clock });
      const vault = new InMemorySecretVault();
      const { logger, lines } = captureLogger();
      const notices: PluginNotice[] = [];
      const daemon = await startDaemon({
        dataDir: data.dir,
        clientSearch: NO_CLIENTS,
        config: parseConfig('backup:\n  when: manual\n'),
        overrides: { clock, store, vault },
        logger,
        pluginNotices: (notice) => notices.push(notice),
      });
      const ot = async (input?: string, ...argv: string[]): Promise<number> =>
        await main([...argv, '--data-dir', data.dir], {
          env: isolatedEnv(work.dir),
          platform: 'linux',
          homedir: work.dir,
          cwd: work.dir,
          out: () => undefined,
          err: () => undefined,
          systemLocale: 'en',
          version: '1.2.3',
          ...(input === undefined ? {} : { input: Readable.from([input]) }),
          overrides: { clock, vault },
        });
      try {
        const scenarios: Record<string, string> = {
          sc1: 'staging',
          sc2: 'prod',
          sc3: 'qa',
        };
        for (const [id, target] of Object.entries(scenarios)) {
          await daemon.store.scenarios.create({
            id,
            kind: 'project',
            flowId: 'software',
            name: id,
            folder: work.dir,
            profile: 'software',
            conventions: {},
            configOverride: { 'plugins.targeted.target': target },
          });
          await daemon.store.plays.create({
            id: `play-${id}`,
            scenarioId: id,
            need: 'something',
            flowId: 'software',
            flowVersion: 1,
            state: 'PLANNING',
          });
        }
        const folder = join(work.dir, 'targeted');
        await mkdir(folder, { recursive: true });
        await writeFile(
          join(folder, 'plugin.yaml'),
          [
            'manifest_version: 1',
            'id: targeted',
            'version: 1.0.0',
            'server:',
            '  type: stdio',
            `  command: ${JSON.stringify([process.execPath, FIXTURE_SERVER_PATH])}`,
            'tools:',
            '  - name: env_report',
            '    roles: [author]',
            '    effects: read',
            '  - name: pid',
            '    roles: [author]',
            '    effects: read',
            'secrets: [API_TOKEN]',
            'targets:',
            '  - name: staging',
            '    description: The staging account.',
            '  - name: prod',
            '  - name: qa',
            '',
          ].join('\n'),
        );
        expect(await ot(undefined, 'plugin', 'install', folder)).toBe(0);
        for (const id of Object.keys(scenarios)) {
          expect(
            await ot(undefined, 'plugin', 'enable', 'targeted', '--project', id, '--yes'),
          ).toBe(0);
        }
        await vi.waitFor(() => {
          expect(daemon.plugins.activeFor('sc3')).toHaveLength(1);
        });

        const rpc = async (scenario: string, tool: string, args: Record<string, unknown> = {}) => {
          const grant: McpGrant = daemon.mcp.grant({
            attemptId: `play-${scenario}/d1/author`,
            role: 'author',
            correlation: {
              playId: `play-${scenario}`,
              demandId: 'd1',
              attemptId: `play-${scenario}/d1/author`,
            },
            record: () => Promise.resolve(),
          });
          const response = await fetch(daemon.mcpUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              ...grant.server.headers,
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: `targeted__${tool}`, arguments: args },
            }),
          });
          const text = await response.text();
          const body = text.startsWith('{')
            ? text
            : (text
                .split('\n')
                .find((line) => line.startsWith('data:'))
                ?.slice(5)
                .trim() ?? '{}');
          const parsed = JSON.parse(body) as { result?: { content?: { text: string }[] } };
          return { raw: body, text: parsed.result?.content?.[0]?.text };
        };
        const logged = async (type: string): Promise<Logged[]> =>
          ((await daemon.store.events.readFrom(0, 10_000)) as readonly Logged[]).filter(
            (event) => event.type === type,
          );

        // Nothing is stored yet: both targets are refused, with the event and the command to fix.
        const before = await rpc('sc1', 'pid');
        expect(before.text).toBeUndefined();
        expect(notices).toContainEqual({
          kind: 'target_missing',
          plugin: 'targeted',
          project: 'sc1',
          target: 'staging',
          reason: 'no_secret',
          outcome: 'refused',
          secrets: ['API_TOKEN'],
        });
        expect(notices.some((notice) => notice.kind === 'process_started')).toBe(false);

        // A target the manifest does not declare cannot take a secret.
        expect(
          await ot(
            `${STAGING}\n`,
            'plugin',
            'secret',
            'set',
            'targeted',
            'API_TOKEN',
            '--target',
            'nowhere',
          ),
        ).not.toBe(0);
        // The target and the project do not go together.
        expect(
          await ot(
            `${STAGING}\n`,
            'plugin',
            'secret',
            'set',
            'targeted',
            'API_TOKEN',
            '--target',
            'staging',
            '--project',
            'sc1',
          ),
        ).not.toBe(0);
        for (const [target, value] of [
          ['staging', STAGING],
          ['prod', PROD],
        ] as const) {
          expect(
            await ot(
              `${value}\n`,
              'plugin',
              'secret',
              'set',
              'targeted',
              'API_TOKEN',
              '--target',
              target,
            ),
          ).toBe(0);
          expect((await vault.get(`plugin/targeted/${target}/API_TOKEN`))?.reveal()).toBe(value);
        }

        // Two scenarios, two processes, each with the secret of its own target.
        const pid1 = (await rpc('sc1', 'pid')).text;
        const pid2 = (await rpc('sc2', 'pid')).text;
        expect(pid1).toMatch(/^\d+$/);
        expect(pid2).toMatch(/^\d+$/);
        expect(pid1).not.toBe(pid2);
        const report = async (scenario: string) =>
          JSON.parse((await rpc(scenario, 'env_report', { name: 'API_TOKEN' })).text ?? '{}') as {
            sha256: string | null;
          };
        expect((await report('sc1')).sha256).toBe(sha(STAGING));
        expect((await report('sc2')).sha256).toBe(sha(PROD));
        // The process of a scenario stays the same between calls.
        expect((await rpc('sc1', 'pid')).text).toBe(pid1);

        // The target with no secret is refused, and the event is in the log, once.
        expect((await rpc('sc3', 'pid')).text).toBeUndefined();
        expect((await rpc('sc3', 'pid')).text).toBeUndefined();
        const events = await logged('plugin.target_missing');
        const qa = events.filter((event) => event.payload.project === 'sc3');
        expect(qa).toHaveLength(1);
        expect(qa[0]?.payload).toMatchObject({
          plugin: 'targeted',
          target: 'qa',
          reason: 'no_secret',
          outcome: 'refused',
          secrets: ['API_TOKEN'],
        });

        // The values are in no notice, line or event.
        const everything = JSON.stringify({
          notices,
          lines,
          events: await daemon.store.events.readFrom(0, 10_000),
        });
        expect(everything).not.toContain(STAGING);
        expect(everything).not.toContain(PROD);
      } finally {
        await daemon.stop();
      }
    } finally {
      await data.dispose();
      await work.dispose();
    }
  }, 90_000);
});
