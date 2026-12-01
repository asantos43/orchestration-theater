// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiClient } from '@otheater/client';
import { API_ROUTES } from '@otheater/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresetStore, presetStorePath } from '../bundles/preset-store.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from '../commands.js';
import { createTranslator } from '../i18n.js';
import { dataPaths } from '../paths.js';
import {
  CONFIG_ACTIONS,
  isConfigAction,
  runConfigCommand,
  type ConfigAction,
  type ConfigCommandOptions,
} from './config.js';

/**
 * `ot config` (Phase 11c, P11): what each action prints and writes, with the daemon stopped (the
 * command reads the files) and with a client that stands for a running one. No network.
 */

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'otconfig-'));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const NO_OPTIONS: ConfigCommandOptions = { json: false };

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
}

async function config(
  action: ConfigAction,
  args: readonly string[],
  options: Partial<ConfigCommandOptions> = {},
  client: ApiClient | null = null,
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runConfigCommand(
    {
      dataDir: folder,
      t: await createTranslator('en'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    { client },
    action,
    args,
    { ...NO_OPTIONS, ...options },
  );
  return { code, out, err };
}

async function install(enabled = true): Promise<void> {
  await new PresetStore(presetStorePath(dataPaths(folder).dataDir)).put('acme', {
    version: '1.0.0',
    enabled,
    presets: {
      strict: {
        sha256: 'a'.repeat(64),
        config: { limits: { preset: 'persistent' }, pool: { max_sessions: 9 } },
      },
    },
  });
}

const configFile = () => dataPaths(folder).config;

describe('ot config (P11)', () => {
  it('knows its actions', () => {
    expect(CONFIG_ACTIONS).toEqual(['get', 'presets', 'apply', 'revoke']);
    expect(isConfigAction('get')).toBe(true);
    expect(isConfigAction('set')).toBe(false);
  });

  it('refuses the wrong number of arguments', async () => {
    expect((await config('get', ['a', 'b'])).code).toBe(EXIT_USAGE);
    expect((await config('presets', ['x'])).code).toBe(EXIT_USAGE);
    expect((await config('apply', [])).code).toBe(EXIT_USAGE);
    expect((await config('revoke', ['a', 'b'])).code).toBe(EXIT_USAGE);
  });

  describe('get', () => {
    it('prints what the layers set, with the layer of each value, and not the defaults', async () => {
      await install();
      await writeFile(
        configFile(),
        'bundles:\n  presets:\n    apply: on_enable\nlimits:\n  preset: economical\n',
      );
      const run = await config('get', []);
      expect(run.code).toBe(EXIT_OK);
      expect(run.out).toContain('limits.preset = "economical"  [user]');
      expect(run.out).toContain('pool.max_sessions = 9  [bundle acme/strict@1.0.0]');
      expect(run.out.some((line) => line.includes('[defaults]'))).toBe(false);
    });

    it('prints every value under a path, the defaults too, and says when there is none', async () => {
      const run = await config('get', ['pool']);
      expect(run.code).toBe(EXIT_OK);
      expect(
        run.out.some((line) => line.startsWith('pool.max_sessions = "unlimited"  [defaults]')),
      ).toBe(true);
      const none = await config('get', ['no.such.key']);
      expect(none.code).toBe(EXIT_FAILED);
      expect(none.err).toHaveLength(1);
    });

    it('prints JSON with the layer and the source', async () => {
      await install();
      await writeFile(configFile(), 'bundles:\n  presets:\n    apply: on_enable\n');
      const run = await config('get', ['pool.max_sessions'], { json: true });
      expect(JSON.parse(run.out.join('\n'))).toEqual([
        { path: 'pool.max_sessions', value: 9, layer: 'bundle', source: 'acme/strict@1.0.0' },
      ]);
    });

    it('says when config.yaml cannot be read', async () => {
      await writeFile(configFile(), 'pool:\n  max_sessions: many\n');
      const run = await config('get', []);
      expect(run.code).toBe(EXIT_FAILED);
      expect(run.err.join('\n')).toMatch(/max_sessions/);
    });
  });

  describe('presets', () => {
    it('says when no bundle brings presets', async () => {
      const run = await config('presets', []);
      expect(run.code).toBe(EXIT_OK);
      expect(run.out).toEqual([
        'bundles.presets.apply: ask',
        'No installed bundle brings presets.',
      ]);
    });

    it('lists each preset with what became of it, and how to approve a pending one', async () => {
      await install();
      const run = await config('presets', []);
      expect(run.out[0]).toBe('bundles.presets.apply: ask');
      expect(run.out[1]).toContain('acme/strict@1.0.0 [waits for approval]');
      expect(run.out[1]).toContain('limits.preset, pool.max_sessions');
      expect(run.out.at(-1)).toContain('ot config apply');
    });

    it('prints JSON', async () => {
      await install(false);
      const run = await config('presets', [], { json: true });
      const parsed = JSON.parse(run.out.join('\n')) as {
        apply: string;
        presets: { status: string }[];
      };
      expect(parsed.apply).toBe('ask');
      expect(parsed.presets.map((preset) => preset.status)).toEqual(['disabled']);
    });
  });

  describe('apply and revoke', () => {
    it('with no daemon, writes the approval into config.yaml and keeps the comments', async () => {
      await install();
      await writeFile(configFile(), '# my settings\nlimits:\n  preset: economical\n');
      const run = await config('apply', ['acme']);
      expect(run.code).toBe(EXIT_OK);
      expect(run.out[0]).toBe('Approved: acme/strict@1.0.0.');
      expect(run.out.at(-1)).toContain('the daemon is not running');
      const text = await readFile(configFile(), 'utf8');
      expect(text).toContain('# my settings');
      expect(text).toContain('acme/strict@1.0.0');

      const presets = await config('presets', []);
      expect(presets.out[1]).toContain('[in use]');
      expect((await config('get', ['pool.max_sessions'])).out[0]).toBe(
        'pool.max_sessions = 9  [bundle acme/strict@1.0.0]',
      );
    });

    it('takes <bundle>/<preset>, does nothing twice, and revoke takes the approval back', async () => {
      await install();
      expect((await config('apply', ['acme/strict'])).code).toBe(EXIT_OK);
      const again = await config('apply', ['acme/strict']);
      expect(again.out).toEqual(['Already approved: acme/strict@1.0.0.']);
      const revoked = await config('revoke', ['acme']);
      expect(revoked.out[0]).toBe('Approval taken back: acme/strict@1.0.0.');
      expect((await config('presets', [])).out[1]).toContain('[waits for approval]');
      const nothing = await config('revoke', ['acme']);
      expect(nothing.out).toEqual(['Not approved, nothing to take back: acme/strict@1.0.0.']);
    });

    it('says when nothing matches', async () => {
      await install();
      const run = await config('apply', ['acme/nope']);
      expect(run.code).toBe(EXIT_FAILED);
      expect(run.err[0]).toContain('acme/nope');
      expect((await config('apply', ['other'])).code).toBe(EXIT_FAILED);
    });

    it('goes through PUT /v1/config when a daemon answers, and does not touch the file', async () => {
      await install();
      await writeFile(configFile(), '');
      const call = vi.fn().mockResolvedValue({ appliesOn: 'hot' });
      const client = { call } as unknown as ApiClient;
      const run = await config('apply', ['acme'], {}, client);
      expect(run.code).toBe(EXIT_OK);
      expect(run.out.at(-1)).toBe('Written to config.yaml through the daemon; it applies hot.');
      expect(call).toHaveBeenCalledTimes(1);
      const [route, init] = call.mock.calls[0] as [unknown, { body: unknown }];
      expect(route).toBe(API_ROUTES.putConfig);
      expect(init.body).toEqual({
        set: [{ path: ['bundles', 'presets', 'approved'], value: ['acme/strict@1.0.0'] }],
      });
      expect(await readFile(configFile(), 'utf8')).toBe('');
    });

    it('revoking the last approval removes the key', async () => {
      await install();
      await writeFile(configFile(), 'bundles:\n  presets:\n    approved: ["acme/strict@1.0.0"]\n');
      const call = vi.fn().mockResolvedValue({ appliesOn: 'hot' });
      const run = await config('revoke', ['acme'], {}, { call } as unknown as ApiClient);
      expect(run.code).toBe(EXIT_OK);
      const [, init] = call.mock.calls[0] as [unknown, { body: unknown }];
      expect(init.body).toEqual({ remove: [['bundles', 'presets', 'approved']] });
    });

    it('reminds that the approval only matters with apply: ask', async () => {
      await install();
      await writeFile(configFile(), 'bundles:\n  presets:\n    apply: on_enable\n');
      const run = await config('apply', ['acme']);
      expect(run.out.some((line) => line.includes('only matters with apply: ask'))).toBe(true);
    });

    it('says when the daemon refuses', async () => {
      await install();
      const { ApiRequestError } = await import('@otheater/client');
      const call = vi
        .fn()
        .mockRejectedValue(
          new ApiRequestError({ status: 400, body: { code: 'invalid_input', message: 'no' } }),
        );
      const run = await config('apply', ['acme'], {}, { call } as unknown as ApiClient);
      expect(run.code).toBe(EXIT_FAILED);
      expect(run.err[0]).toContain('invalid_input');
    });
  });
});
