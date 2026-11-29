// SPDX-License-Identifier: MPL-2.0
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiClient } from '@otheater/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  removeTempFolders,
  tempFolder,
  workflowYaml,
  writeBundleFolder,
} from '../bundles/bundles.test-support.js';
import { closeRigs, makeRig, type Rig } from '../api/routes/workflows.test-support.js';
import { main } from '../cli.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from '../commands.js';
import { createTranslator } from '../i18n.js';
import {
  BUNDLE_ACTIONS,
  isBundleAction,
  runBundleCommand,
  type BundleAction,
  type BundleOptions,
} from './bundle.js';

/**
 * `ot bundle` (Phase 11c, P5) against the real routes and the real composition of the engine
 * (`workflows.test-support.ts`), through the client of `@otheater/client`: what each action sends,
 * what it prints, and the exit code. No network beyond the loopback, no executor, no real client.
 */

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'otbundle-'));
});
afterEach(async () => {
  await closeRigs();
  await removeTempFolders();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const NO_OPTIONS: BundleOptions = { json: false };

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
}

async function bundle(
  rig: Rig,
  action: BundleAction,
  args: readonly string[],
  options: Partial<BundleOptions> = {},
  locale: 'en' | 'pt-BR' = 'en',
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runBundleCommand(
    {
      dataDir: folder,
      t: await createTranslator(locale),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    { client: new ApiClient({ url: rig.server.url, token: rig.token }) },
    action,
    args,
    { ...NO_OPTIONS, ...options },
  );
  return { code, out, err };
}

async function makeBundle(version = '1.0.0'): Promise<string> {
  const root = await tempFolder('otbundle-cli-');
  await writeBundleFolder(root, {
    id: 'review-kit',
    version,
    description: 'Review workflows',
    files: [{ path: `workflows/review-${version}.yaml`, text: workflowYaml('review', version) }],
  });
  return root;
}

/** Previews and installs a bundle, as the Producer would with two commands. */
async function install(rig: Rig, origin: string): Promise<string> {
  const preview = await bundle(rig, 'install', [origin]);
  const hint = preview.out.find((line) => line.includes('--approve')) ?? '';
  const hash = /--approve (sha256:[0-9a-f]+)/u.exec(hint)?.[1] ?? '';
  const installed = await bundle(rig, 'install', [origin], { approve: hash });
  expect(installed.code, installed.err.join('\n')).toBe(EXIT_OK);
  return hash;
}

describe('the actions', () => {
  it('knows the seven actions of the plan and the two of the author (P15)', () => {
    expect([...BUNDLE_ACTIONS].sort()).toEqual(
      'disable enable install list new remove show update validate'.split(' '),
    );
    expect(isBundleAction('install')).toBe(true);
    expect(isBundleAction('delete')).toBe(false);
  });
});

describe('ot bundle install', () => {
  it('previews without --approve (nothing installed), then installs with the hash it showed', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const preview = await bundle(rig, 'install', [origin]);
    expect(preview.code, preview.err.join('\n')).toBe(EXIT_OK);
    expect(preview.out[0]).toMatch(/^Bundle review-kit 1\.0\.0: 1 item\(s\), hash sha256:/u);
    expect(preview.out[1]).toBe('  workflows: review@1.0.0');
    expect(preview.out.join('\n')).toMatch(/Permissions: /u);
    expect(preview.out.join('\n')).toMatch(/Signature: /u);
    expect(preview.out.some((line) => line.includes('--approve'))).toBe(true);
    expect(await rig.composed.library.list()).toHaveLength(0);

    await install(rig, origin);
    expect((await rig.composed.library.active('review'))?.version).toBe('1.0.0');
  });

  it('prints the install in pt-BR, and the JSON of the answer with --json', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const preview = await bundle(rig, 'install', [origin], {}, 'pt-BR');
    expect(preview.out[0]).toMatch(/^Bundle review-kit 1\.0\.0: 1 item\(ns\), hash sha256:/u);
    expect(preview.out.join('\n')).toMatch(/Assinatura: /u);
    const json = await bundle(rig, 'install', [origin], { json: true });
    expect(JSON.parse(json.out.join('\n'))).toMatchObject({
      status: 'preview',
      preview: { bundleId: 'review-kit' },
    });
  });

  it('exits 1 on a hash that is not the one of the bundle as it is now', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const run = await bundle(rig, 'install', [origin], { approve: `sha256:${'0'.repeat(64)}` });
    expect(run.code).toBe(EXIT_FAILED);
    expect(run.err[0]).toMatch(/^The daemon refused \(conflict\)/u);
    expect(await rig.composed.library.list()).toHaveLength(0);
  });

  it('exits 1 on a folder that is not a bundle, saying why', async () => {
    const rig = await makeRig();
    const empty = await tempFolder('otbundle-empty-');
    const run = await bundle(rig, 'install', [empty]);
    expect(run.code).toBe(EXIT_FAILED);
    expect(run.err[0]).toMatch(/^The daemon refused \(invalid_input\)/u);
    expect(run.err.join('\n')).toMatch(/bundle\.yaml/u);
  });
});

describe('ot bundle install, the manifest hash of a plugin (P16c)', () => {
  const HASH = 'ab12cd34ef56'.repeat(5) + 'abcd';
  const preview = {
    bundleId: 'tools',
    version: '1.0.0',
    description: null,
    requires: null,
    origin: { kind: 'file' as const, path: '/bundles/tools' },
    hash: `sha256:${'0'.repeat(64)}`,
    sections: [
      {
        name: 'plugins',
        items: [
          { ref: 'notes@1.0.0', path: 'plugins/notes', description: null, manifestHash: HASH },
          { ref: 'other@2.0.0', path: 'git:x#y', description: null },
        ],
      },
    ],
    permissions: { tools: [], plugins: ['notes'], effects: [], publicWrites: [] },
    newPermissions: [],
    previousVersion: null,
    signature: { state: 'absent' as const, signer: null, detail: 'no signature file' },
    outcome: { kind: 'ready' as const, confirm: [] },
  };

  async function previewWith(
    locale: 'en' | 'pt-BR',
    json = false,
    shown: typeof preview = preview,
  ): Promise<Run> {
    const out: string[] = [];
    const client = {
      installBundle: () => Promise.resolve({ status: 'preview', preview: shown, saved: [] }),
    } as unknown as ApiClient;
    const code = await runBundleCommand(
      {
        dataDir: folder,
        t: await createTranslator(locale),
        out: (line) => out.push(line),
        err: () => undefined,
      },
      { client },
      'install',
      ['/bundles/tools'],
      { ...NO_OPTIONS, json },
    );
    return { code, out, err: [] };
  }

  it('shows the first 12 characters of the hash beside each plugin that has one, in both languages', async () => {
    const en = await previewWith('en');
    expect(en.code).toBe(EXIT_OK);
    expect(en.out).toContain(`  plugins: notes@1.0.0 (manifest ${HASH.slice(0, 12)}), other@2.0.0`);
    const pt = await previewWith('pt-BR');
    expect(pt.out).toContain(
      `  plugins: notes@1.0.0 (manifesto ${HASH.slice(0, 12)}), other@2.0.0`,
    );
  });

  it('shows the whole hash with ui.bundle_plugin_hash: full, and a number of characters when it is one (P16d)', async () => {
    await writeFile(join(folder, 'config.yaml'), 'ui:\n  bundle_plugin_hash: full\n');
    const full = await previewWith('en');
    expect(full.out).toContain(`  plugins: notes@1.0.0 (manifest ${HASH}), other@2.0.0`);
    await writeFile(join(folder, 'config.yaml'), 'ui:\n  bundle_plugin_hash: 20\n');
    const twenty = await previewWith('pt-BR');
    expect(twenty.out).toContain(
      `  plugins: notes@1.0.0 (manifesto ${HASH.slice(0, 20)}), other@2.0.0`,
    );
  });

  it('leaves the hash out with ui.bundle_plugin_hash: off, with no empty parentheses (P16d)', async () => {
    await writeFile(join(folder, 'config.yaml'), 'ui:\n  bundle_plugin_hash: "off"\n');
    const off = await previewWith('en');
    expect(off.code).toBe(EXIT_OK);
    expect(off.out).toContain('  plugins: notes@1.0.0, other@2.0.0');
    expect(off.out.join('\n')).not.toContain('manifest');
  });

  it('falls back to short when the config cannot be read (P16d)', async () => {
    await writeFile(join(folder, 'config.yaml'), 'ui:\n  bundle_plugin_hash: 3\n');
    const broken = await previewWith('en');
    expect(broken.out).toContain(
      `  plugins: notes@1.0.0 (manifest ${HASH.slice(0, 12)}), other@2.0.0`,
    );
  });

  it('shows the ceiling and the extends of each role of the preview, in both languages (P17c)', async () => {
    const withRoles = {
      ...preview,
      sections: [
        {
          name: 'roles',
          items: [
            {
              ref: 'tools/doer',
              path: 'roles/doer.yaml',
              description: null,
              maxEffect: 'read',
              extends: 'actor',
            },
            {
              ref: 'tools/plain',
              path: 'roles/plain.yaml',
              description: null,
              maxEffect: 'read',
              extends: null,
            },
          ],
        },
      ],
    } as unknown as typeof preview;
    const en = await previewWith('en', false, withRoles);
    expect(en.out).toContain(
      '  roles: tools/doer (ceiling read, extends actor), tools/plain (ceiling read, new role)',
    );
    const pt = await previewWith('pt-BR', false, withRoles);
    expect(pt.out).toContain(
      '  roles: tools/doer (teto read, estende actor), tools/plain (teto read, papel novo)',
    );
  });

  it('keeps the whole hash in the JSON of the answer, whatever the mode (P16d)', async () => {
    await writeFile(join(folder, 'config.yaml'), 'ui:\n  bundle_plugin_hash: "off"\n');
    const off = await previewWith('en', true);
    const answer = JSON.parse(off.out.join('\n')) as { preview: typeof preview };
    expect(answer.preview.sections[0]?.items[0]).toHaveProperty('manifestHash', HASH);
  });

  it('keeps the whole hash in the JSON of the answer', async () => {
    const json = await previewWith('en', true);
    const answer = JSON.parse(json.out.join('\n')) as { preview: typeof preview };
    expect(answer.preview.sections[0]?.items[0]).toHaveProperty('manifestHash', HASH);
  });
});

describe('ot bundle list, show, enable, disable, remove and update', () => {
  it('lists what is installed and shows one bundle', async () => {
    const rig = await makeRig();
    expect((await bundle(rig, 'list', [])).out).toEqual(['No bundle installed.']);
    await install(rig, await makeBundle());

    const listed = await bundle(rig, 'list', []);
    expect(listed.out).toEqual([
      'review-kit 1.0.0 [enabled] workflows: review@1.0.0 (signature: absent)',
    ]);
    const json = await bundle(rig, 'list', [], { json: true });
    expect(JSON.parse(json.out.join('\n'))).toHaveLength(1);

    const shown = await bundle(rig, 'show', ['review-kit']);
    expect(shown.code).toBe(EXIT_OK);
    expect(shown.out[0]).toBe('review-kit 1.0.0 [enabled]');
    expect(shown.out.join('\n')).toMatch(/Origin: /u);
    expect(shown.out.join('\n')).toMatch(/workflows: review@1\.0\.0/u);

    const missing = await bundle(rig, 'show', ['nothing']);
    expect(missing.code).toBe(EXIT_FAILED);
    expect(missing.err[0]).toMatch(/^The daemon refused \(not_found\)/u);
  });

  it('disables, enables and removes (which needs it disabled first)', async () => {
    const rig = await makeRig();
    await install(rig, await makeBundle());

    const blocked = await bundle(rig, 'remove', ['review-kit']);
    expect(blocked.code).toBe(EXIT_FAILED);
    expect(blocked.err[0]).toMatch(/^The daemon refused \(conflict\)/u);

    const off = await bundle(rig, 'disable', ['review-kit']);
    expect(off.out).toEqual(['Bundle review-kit is disabled: what it brought is not in use.']);
    expect(await rig.composed.library.active('review')).toBeUndefined();
    const on = await bundle(rig, 'enable', ['review-kit']);
    expect(on.out).toEqual(['Bundle review-kit is enabled: what it brought is in use again.']);
    expect((await rig.composed.library.active('review'))?.version).toBe('1.0.0');

    await bundle(rig, 'disable', ['review-kit']);
    const removed = await bundle(rig, 'remove', ['review-kit']);
    expect(removed.out).toEqual(['Removed bundle review-kit.']);
    expect(await rig.composed.library.list()).toHaveLength(0);
  });

  it('updates from the origin the bundle came from, or from another one', async () => {
    const rig = await makeRig();
    const origin = await makeBundle('1.0.0');
    await install(rig, origin);
    // The same folder, written again with a new version: an update from the recorded origin.
    await writeBundleFolder(origin, {
      id: 'review-kit',
      version: '1.1.0',
      description: 'Review workflows',
      files: [{ path: 'workflows/review-1.1.0.yaml', text: workflowYaml('review', '1.1.0') }],
    });
    const preview = await bundle(rig, 'update', ['review-kit']);
    expect(preview.out[0]).toMatch(/^Bundle review-kit 1\.1\.0: /u);
    const hash = /--approve (sha256:[0-9a-f]+)/u.exec(preview.out.join('\n'))?.[1] ?? '';
    const updated = await bundle(rig, 'update', ['review-kit'], { approve: hash });
    expect(updated.code, updated.err.join('\n')).toBe(EXIT_OK);
    expect(updated.out[0]).toBe('Bundle review-kit 1.1.0: updated.');

    const other = await makeBundle('1.2.0');
    const again = await bundle(rig, 'update', ['review-kit', other]);
    expect(again.out[0]).toMatch(/^Bundle review-kit 1\.2\.0: /u);
    const unknown = await bundle(rig, 'update', ['nothing']);
    expect(unknown.code).toBe(EXIT_FAILED);
    expect(unknown.err[0]).toMatch(/^The daemon refused \(not_found\)/u);
  });
});

describe('ot bundle through main()', () => {
  async function ot(argv: readonly string[]): Promise<Run> {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main([...argv, '--data-dir', join(folder, 'data')], {
      env: { PATH: '/nowhere' },
      platform: 'linux',
      homedir: join(folder, 'home'),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      systemLocale: 'en',
      version: '0.0.0-test',
    });
    return { code, out, err };
  }

  it('is a wrong usage without an action, or with an unknown one', async () => {
    const missing = await ot(['bundle']);
    expect(missing.code).toBe(EXIT_USAGE);
    expect(missing.err[0]).toMatch(/^Missing action for "ot bundle"/u);
    const unknown = await ot(['bundle', 'delete']);
    expect(unknown.code).toBe(EXIT_USAGE);
    expect(unknown.err[0]).toMatch(/^Unknown action "delete" for "ot bundle"/u);
  });

  it('is a wrong usage on wrong arguments, before it looks for the daemon', async () => {
    const none = await ot(['bundle', 'install']);
    expect(none.code).toBe(EXIT_USAGE);
    expect(none.err[0]).toBe(
      'Wrong arguments for "ot bundle install". Use: ot bundle install <origin>',
    );
    const extra = await ot(['bundle', 'list', 'x']);
    expect(extra.code).toBe(EXIT_USAGE);
    const many = await ot(['bundle', 'show', 'a', 'b']);
    expect(many.code).toBe(EXIT_USAGE);
  });

  it('says there is no daemon when the arguments are right but none is running', async () => {
    const run = await ot(['bundle', 'list']);
    expect(run.code).toBe(EXIT_FAILED);
    expect(run.err[0]).toMatch(/^No daemon is running/u);
  });

  it('shows the help of the command', async () => {
    const run = await ot(['bundle', '--help']);
    expect(run.code).toBe(EXIT_OK);
    expect(run.out.join('\n')).toContain('ot bundle <action>');
    expect(run.out.join('\n')).toContain('--approve');
  });
});
