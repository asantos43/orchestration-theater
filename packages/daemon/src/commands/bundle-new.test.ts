// SPDX-License-Identifier: MPL-2.0
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ApiClient } from '@otheater/client';
import { afterEach, describe, expect, it } from 'vitest';
import { tempFolder } from '../bundles/bundles.test-support.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from '../commands.js';
import { createTranslator } from '../i18n.js';
import {
  closeAuthorRigs,
  makeAuthorRig,
  namesIn,
} from '../workflows/definitions/bundle-author.test-support.js';
import { runBundleCommand, type BundleAction, type BundleOptions } from './bundle.js';
import { idFromFolder, NEW_BUNDLE_VERSION } from './bundle-new.js';

/**
 * `ot bundle new` and `ot bundle validate` (Phase 11c, P15 of docs/28). `new` is local: it needs no
 * daemon. `validate` goes through the client; here the client answers with the real validator of the
 * installer (the same code the route calls), so nothing but the HTTP hop is replaced.
 */

afterEach(closeAuthorRigs);

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
}

async function run(
  action: BundleAction,
  args: readonly string[],
  options: Partial<BundleOptions> = {},
  client?: ApiClient,
  locale: 'en' | 'pt-BR' = 'en',
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runBundleCommand(
    {
      dataDir: await tempFolder('otbundle-data-'),
      t: await createTranslator(locale),
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    },
    // `new` never connects: a client that was not given fails loudly if it were used.
    { client: client ?? ({} as ApiClient) },
    action,
    args,
    { json: false, plugin: false, ...options },
  );
  return { code, out, err };
}

/** A client whose only call is the validation, done by the real validator of the installer. */
async function validatingClient(): Promise<ApiClient> {
  const rig = await makeAuthorRig();
  return {
    validateBundle: async ({ path }: { path: string }) => {
      const result = await rig.composed.bundles?.validate(path);
      if (result === undefined) throw new Error('no installer');
      return result;
    },
  } as unknown as ApiClient;
}

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

describe('idFromFolder', () => {
  it.each([
    ['my-kit', 'my-kit'],
    ['My Kit', 'my-kit'],
    ['2fast', 'fast'],
    ['kit_', 'kit_'],
    ['kit--', 'kit'],
    ['***', ''],
  ])('%s becomes %s', (name, id) => {
    expect(idFromFolder(name)).toBe(id);
  });
});

describe('ot bundle new', () => {
  it('writes the skeleton in a folder that does not exist, and it passes ot bundle validate', async () => {
    const root = await tempFolder('otnew-');
    const dir = join(root, 'notes-kit');
    const created = await run('new', [dir]);
    expect(created.code, created.err.join('\n')).toBe(EXIT_OK);
    expect(created.out[0]).toBe(`Bundle notes-kit created in ${dir}.`);
    expect(created.out).toContain('  bundle.yaml');
    expect(created.out).toContain('  docs/README.md');
    expect(created.out.at(-1)).toMatch(/^Fill in the sections, then run: ot bundle validate /u);

    // The folder of each section exists, and the manifest is the one of the version 0.1.0.
    expect((await namesIn(dir)).sort()).toEqual([
      'bundle.yaml',
      'docs',
      'plugins',
      'presets',
      'prompts',
      'roles',
      'scenarios',
      'workflows',
    ]);
    const manifest = await readFile(join(dir, 'bundle.yaml'), 'utf8');
    expect(manifest).toContain('id: "notes-kit"');
    expect(manifest).toContain(`version: "${NEW_BUNDLE_VERSION}"`);
    // Never signed.
    expect(await exists(join(dir, 'bundle.yaml.sig'))).toBe(false);

    const client = await validatingClient();
    const checked = await run('validate', [dir], {}, client);
    expect(checked.code, checked.err.join('\n')).toBe(EXIT_OK);
    expect(checked.out[0]).toMatch(/^Valid\. Bundle notes-kit 0\.1\.0: 1 item\(s\), hash sha256:/u);
  });

  it('--plugin adds a plugin with a minimal MCP server written with the SDK, and still validates', async () => {
    const dir = join(await tempFolder('otnew-'), 'notes-kit');
    const created = await run('new', [dir], { plugin: true });
    expect(created.code, created.err.join('\n')).toBe(EXIT_OK);
    for (const file of ['plugin.yaml', 'package.json', 'tsconfig.json', 'src/server.ts']) {
      expect(created.out).toContain(`  plugins/notes-kit/${file}`);
    }
    const server = await readFile(join(dir, 'plugins', 'notes-kit', 'src', 'server.ts'), 'utf8');
    expect(server).toContain('@otheater/sdk/plugin');
    expect(server).toContain('servePlugin');
    const pkg = JSON.parse(
      await readFile(join(dir, 'plugins', 'notes-kit', 'package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies)).toContain('@otheater/sdk');

    const checked = await run('validate', [dir], {}, await validatingClient());
    expect(checked.code, checked.err.join('\n')).toBe(EXIT_OK);
    expect(checked.out.join('\n')).toContain('plugins: ');
  });

  it('--id names the bundle instead of the folder', async () => {
    const dir = join(await tempFolder('otnew-'), 'Some Folder');
    const created = await run('new', [dir], { id: 'chosen-id' });
    expect(created.code, created.err.join('\n')).toBe(EXIT_OK);
    expect(await readFile(join(dir, 'bundle.yaml'), 'utf8')).toContain('id: "chosen-id"');
  });

  it('prints JSON with --json', async () => {
    const dir = join(await tempFolder('otnew-'), 'json-kit');
    const created = await run('new', [dir], { json: true });
    expect(JSON.parse(created.out.join('\n'))).toMatchObject({
      path: dir,
      id: 'json-kit',
      version: NEW_BUNDLE_VERSION,
      files: ['bundle.yaml', 'docs/README.md'],
    });
  });

  it('writes into an empty folder that exists, and prints in pt-BR', async () => {
    const dir = await tempFolder('otnew-');
    const created = await run('new', [dir], { id: 'kit-vazio' }, undefined, 'pt-BR');
    expect(created.code, created.err.join('\n')).toBe(EXIT_OK);
    expect(created.out[0]).toBe(`Bundle kit-vazio criado em ${dir}.`);
  });

  it('refuses a folder that is not empty, and writes nothing', async () => {
    const dir = await tempFolder('otnew-');
    await writeFile(join(dir, 'mine.txt'), 'mine');
    const refused = await run('new', [dir], { id: 'kit' });
    expect(refused.code).toBe(EXIT_FAILED);
    expect(refused.err[0]).toBe(`${dir} exists and is not an empty folder: nothing was written.`);
    expect(await namesIn(dir)).toEqual(['mine.txt']);
  });

  it('refuses a path that is a file', async () => {
    const dir = await tempFolder('otnew-');
    const file = join(dir, 'a-file');
    await writeFile(file, 'x');
    expect((await run('new', [file], { id: 'kit' })).code).toBe(EXIT_FAILED);
  });

  it('is a wrong usage on an id that cannot be one, or on the wrong arguments', async () => {
    const dir = join(await tempFolder('otnew-'), 'kit');
    const bad = await run('new', [dir], { id: 'Bad Id' });
    expect(bad.code).toBe(EXIT_USAGE);
    expect(bad.err[0]).toContain('"Bad Id" cannot be the id of a bundle');
    expect(await exists(dir)).toBe(false);
    const nothing = await run('new', [join(await tempFolder('otnew-'), '***')]);
    expect(nothing.code).toBe(EXIT_USAGE);
    const none = await run('new', []);
    expect(none.code).toBe(EXIT_USAGE);
    expect(none.err[0]).toBe('Wrong arguments for "ot bundle new". Use: ot bundle new <folder>');
    expect((await run('new', ['a', 'b'])).code).toBe(EXIT_USAGE);
  });

  it('does not install or sign anything: no daemon is needed', async () => {
    const dir = join(await tempFolder('otnew-'), 'offline-kit');
    // The client is `{}`: any call on it would throw.
    expect((await run('new', [dir])).code).toBe(EXIT_OK);
  });
});

describe('ot bundle validate', () => {
  it('shows the sections and the permissions preview, and says nothing was installed', async () => {
    const dir = join(await tempFolder('otnew-'), 'preview-kit');
    await run('new', [dir]);
    const checked = await run('validate', [dir], {}, await validatingClient());
    expect(checked.code).toBe(EXIT_OK);
    expect(checked.out.join('\n')).toMatch(/docs: /u);
    expect(checked.out.join('\n')).toMatch(/Permissions: /u);
    expect(checked.out.at(-1)).toMatch(/^Nothing was installed or signed\./u);
  });

  it('exits 1 on an invalid bundle, saying the reason and where', async () => {
    const dir = join(await tempFolder('otnew-'), 'broken-kit');
    await run('new', [dir]);
    await writeFile(join(dir, 'docs', 'README.md'), '# changed after the manifest\n');
    const checked = await run('validate', [dir], {}, await validatingClient());
    expect(checked.code).toBe(EXIT_FAILED);
    expect(checked.err[0]).toMatch(/^Not valid \(/u);
    expect(checked.out).toEqual([]);
  });

  it('exits 1 on a folder that is not a bundle', async () => {
    const dir = await tempFolder('otnew-');
    await mkdir(join(dir, 'empty'));
    const checked = await run('validate', [join(dir, 'empty')], {}, await validatingClient());
    expect(checked.code).toBe(EXIT_FAILED);
    expect(checked.err[0]).toMatch(/^Not valid \(manifest\)/u);
  });

  it('prints the answer as JSON with --json, valid or not', async () => {
    const dir = join(await tempFolder('otnew-'), 'json-kit');
    await run('new', [dir]);
    const client = await validatingClient();
    const valid = await run('validate', [dir], { json: true }, client);
    expect(valid.code).toBe(EXIT_OK);
    expect(JSON.parse(valid.out.join('\n'))).toMatchObject({ valid: true, bundleId: 'json-kit' });
    const missing = await run('validate', [join(dir, 'nope')], { json: true }, client);
    expect(missing.code).toBe(EXIT_FAILED);
    expect(JSON.parse(missing.out.join('\n'))).toMatchObject({ valid: false });
  });

  it('is a wrong usage without a folder', async () => {
    const none = await run('validate', [], {}, await validatingClient());
    expect(none.code).toBe(EXIT_USAGE);
  });

  it('prints in pt-BR', async () => {
    const dir = join(await tempFolder('otnew-'), 'kit-pt');
    await run('new', [dir]);
    const checked = await run('validate', [dir], {}, await validatingClient(), 'pt-BR');
    expect(checked.out[0]).toMatch(/^Válido\. Bundle kit-pt 0\.1\.0: 1 item\(ns\)/u);
    expect(checked.out.at(-1)).toMatch(/^Nada foi instalado nem assinado\./u);
  });
});
