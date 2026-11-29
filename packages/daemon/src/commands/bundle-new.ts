// SPDX-License-Identifier: MPL-2.0
import { mkdir, readdir, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { PLUGIN_ID_PATTERN, WORKFLOW_ID_PATTERN } from '@otheater/core';
import { DRAFT_SECTION_ORDER, sealDraft, writeDraft, type DraftFile } from '../bundles/draft.js';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, type CommandContext } from '../commands.js';

/**
 * `ot bundle new <pasta>` (Phase 11c, P15 of docs/28): the skeleton of a bundle, written on disk with
 * no daemon (it is a local act of the author). What it writes is [proposta]:
 * - `bundle.yaml` (version `0.1.0`), the folder of each section and a `docs/README.md` that the
 *   manifest lists, so the skeleton already passes `ot bundle validate`;
 * - with `--plugin`, a plugin of one tool in `plugins/<id>/`: `plugin.yaml`, `package.json`,
 *   `tsconfig.json` and `src/server.ts`, a minimal MCP server written with `@otheater/sdk`.
 * The folder must not exist or must be empty; nothing is overwritten. The skeleton is never signed
 * (the signature is the author's act, with their key) and never installed.
 */

/** The version a new bundle starts at. */
export const NEW_BUNDLE_VERSION = '0.1.0';

export interface BundleNewOptions {
  /** The id of the bundle (and of its plugin); by default, the name of the folder. */
  readonly id?: string | undefined;
  /** Add the skeleton of a plugin (a minimal MCP server written with the SDK). */
  readonly plugin: boolean;
  readonly json: boolean;
}

/** An id made of a folder name: lowercase, with `_` and `-`; empty when nothing is left. */
export function idFromFolder(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+$/, '')
    .slice(0, 64);
}

function readmeText(id: string): string {
  return [
    `# ${id}`,
    '',
    'Describe here what this bundle brings and when to use it.',
    '',
    'Check it with `ot bundle validate <folder>` and install it with `ot bundle install <folder>`.',
    '',
  ].join('\n');
}

function pluginFiles(id: string): DraftFile[] {
  const base = `plugins/${id}`;
  const manifest = [
    'manifest_version: 1',
    `id: ${id}`,
    'version: 0.1.0',
    `description: The plugin of the bundle ${id}.`,
    'server:',
    '  type: stdio',
    "  command: ['node', 'dist/server.js']",
    'tools:',
    '  - name: hello',
    '    roles: []',
    '    effects: read',
    '    description: Answers with a greeting.',
    '',
  ].join('\n');
  const packageJson = `${JSON.stringify(
    {
      name: `${id}-plugin`,
      version: '0.1.0',
      private: true,
      type: 'module',
      scripts: { build: 'tsc -p tsconfig.json' },
      dependencies: { '@otheater/sdk': '*', zod: '4.6.7' },
      devDependencies: { typescript: '*' },
    },
    null,
    2,
  )}\n`;
  const tsconfig = `${JSON.stringify(
    {
      compilerOptions: {
        strict: true,
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        target: 'ES2024',
        rootDir: 'src',
        outDir: 'dist',
        skipLibCheck: true,
      },
      include: ['src'],
    },
    null,
    2,
  )}\n`;
  const server = [
    "import { definePlugin, pluginTool, readPluginManifest, servePlugin } from '@otheater/sdk/plugin';",
    "import { z } from 'zod';",
    '',
    '// The manifest says what the tools are (roles, effects); this says what they do.',
    'servePlugin(',
    '  definePlugin({',
    "    manifest: readPluginManifest(new URL('../plugin.yaml', import.meta.url)),",
    '    tools: {',
    '      hello: pluginTool({',
    '        input: z.object({ name: z.string().min(1).describe("Who to greet.") }),',
    '        handler: ({ name }) => `Hello, ${name}!`,',
    '      }),',
    '    },',
    '  }),',
    ');',
    '',
  ].join('\n');
  return [
    { path: `${base}/plugin.yaml`, content: manifest },
    { path: `${base}/package.json`, content: packageJson },
    { path: `${base}/tsconfig.json`, content: tsconfig },
    { path: `${base}/src/server.ts`, content: server },
  ];
}

async function isEmptyFolder(path: string): Promise<boolean | 'missing' | 'file'> {
  try {
    const info = await stat(path);
    if (!info.isDirectory()) return 'file';
  } catch {
    return 'missing';
  }
  return (await readdir(path)).length === 0;
}

export async function runBundleNew(
  context: CommandContext,
  args: readonly string[],
  options: BundleNewOptions,
): Promise<number> {
  const { t, out, err } = context;
  const [target] = args;
  if (target === undefined || args.length > 1) {
    err(t('usage.bundleArguments', { action: 'new', shape: '<folder>' }));
    err(t('usage.hint'));
    return EXIT_USAGE;
  }
  const dir = resolve(target);
  const id = options.id ?? idFromFolder(basename(dir));
  if (!WORKFLOW_ID_PATTERN.test(id) || (options.plugin && !PLUGIN_ID_PATTERN.test(id))) {
    err(t('bundle.new.badId', { id: id === '' ? '-' : id }));
    return EXIT_USAGE;
  }
  const state = await isEmptyFolder(dir);
  if (state === 'file' || state === false) {
    err(t('bundle.new.notEmpty', { path: dir }));
    return EXIT_FAILED;
  }
  const files: DraftFile[] = [
    { path: 'docs/README.md', content: readmeText(id) },
    ...(options.plugin ? pluginFiles(id) : []),
  ];
  const sealed = sealDraft(
    { id, version: NEW_BUNDLE_VERSION, description: `The bundle ${id}.`, files },
    { allowPlugin: true },
  );
  if (!sealed.ok) {
    err(t('bundle.new.failed', { message: sealed.message }));
    return EXIT_FAILED;
  }
  await writeDraft(dir, sealed);
  for (const section of DRAFT_SECTION_ORDER)
    await mkdir(resolve(dir, section), { recursive: true });
  const written = ['bundle.yaml', ...sealed.files.map((file) => file.path)];
  if (options.json) {
    out(JSON.stringify({ path: dir, id, version: NEW_BUNDLE_VERSION, files: written }, null, 2));
  } else {
    out(t('bundle.new.done', { id, path: dir }));
    for (const path of written) out(t('bundle.new.file', { path }));
    out(t('bundle.new.next', { path: target }));
  }
  return EXIT_OK;
}
