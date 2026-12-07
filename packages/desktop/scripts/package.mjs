// SPDX-License-Identifier: MPL-2.0
// Packages the app into a folder (D3: no installer here, the installers are P7): the main process
// is bundled by esbuild into one file, the texts and the icon go beside it, and `@electron/packager`
// puts them over the Electron binary. The result is `out/OTheater-<platform>-<arch>/`. It reuses
// the zip that `fetch-electron` left in the cache, checked against the checksums of the `electron`
// package. The code signature and the icon of each system are for P7.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { build } from 'esbuild';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = join(packageRoot, '..', '..');
const require = createRequire(import.meta.url);
const stage = join(packageRoot, 'out', 'stage');
const output = join(packageRoot, 'out');

const own = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
const electronVersion = JSON.parse(
  await readFile(require.resolve('electron/package.json'), 'utf8'),
).version;
const checksums = JSON.parse(
  await readFile(join(dirname(require.resolve('electron/package.json')), 'checksums.json'), 'utf8'),
);

await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });

// The main process in one ES module; `electron` stays outside (the runtime provides it).
await build({
  entryPoints: [join(packageRoot, 'src', 'electron', 'main.ts')],
  outfile: join(stage, 'main.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['electron'],
  banner: {
    js: "import { createRequire as __otCreateRequire } from 'node:module'; const require = __otCreateRequire(import.meta.url);",
  },
  logLevel: 'info',
});

await writeFile(
  join(stage, 'package.json'),
  `${JSON.stringify({ name: 'otheater', productName: 'OTheater', version: own.version, main: 'main.mjs', type: 'module', license: own.license }, null, 2)}\n`,
);
await cp(join(packageRoot, 'assets'), join(stage, 'assets'), { recursive: true });
for (const language of ['en', 'pt-BR']) {
  for (const namespace of ['desktop', 'tui']) {
    const to = join(stage, 'locales', language, `${namespace}.json`);
    await mkdir(dirname(to), { recursive: true });
    await cp(join(repositoryRoot, 'locales', language, `${namespace}.json`), to);
  }
}

const folders = await packager({
  dir: stage,
  out: output,
  name: 'OTheater',
  executableName: 'otheater',
  electronVersion,
  platform: process.env.OT_DESKTOP_PLATFORM ?? process.platform,
  arch: process.env.OT_DESKTOP_ARCH ?? process.arch,
  overwrite: true,
  asar: true,
  prune: false,
  download: { cacheRoot: process.env.electron_config_cache, checksums },
});
for (const folder of folders) console.info(`[package] ${folder}`);
