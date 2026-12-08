// SPDX-License-Identifier: MPL-2.0
// Packages the app into a folder (D3: no installer here, the installers are P7): the main process
// is bundled by esbuild into one file, the texts and the icon go beside it, and `@electron/packager`
// puts them over the Electron binary. The result is `out/OTheater-<platform>-<arch>/`. It reuses
// the zip that `fetch-electron` left in the cache, checked against the checksums of the `electron`
// package. The code signature of each system is not done here (N247).
//
// Phase 13, P7: what the release (`tools/release`, `desktop.shell`) and the installers need from it:
// - `OT_DESKTOP_VERSION` (the release sets it) is the version of the app: `app.getVersion()` is what the
//   app tells the daemon in its presence file, and it has to be the one of the release it ships in;
// - `OT_DESKTOP_PLATFORM` and `OT_DESKTOP_ARCH` name the target (the release builds each on its own platform);
// - `protocols` registers the scheme `otheater://` (N455) in the Info.plist of the macOS app. On Linux
//   and Windows the scheme is registered by the installers (`.desktop` file, registry), not by the folder.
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
const appVersion = process.env.OT_DESKTOP_VERSION || own.version;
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

// The preloads of the quick chat window (P6c) and of the windows of the About screen (P12): a
// sandboxed preload cannot be an ES module, so each is its own bundle, in CommonJS. `electron` stays
// outside (the preload gets it from the runtime).
for (const preload of ['quick-preload', 'about-preload']) {
  await build({
    entryPoints: [join(packageRoot, 'src', 'electron', `${preload}.ts`)],
    outfile: join(stage, `${preload}.cjs`),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    logLevel: 'info',
  });
}

await writeFile(
  join(stage, 'package.json'),
  `${JSON.stringify({ name: 'otheater', productName: 'OTheater', version: appVersion, description: own.description, author: 'OTheater', main: 'main.mjs', type: 'module', license: own.license }, null, 2)}\n`,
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
  appVersion,
  protocols: [{ name: 'OTheater', schemes: ['otheater'] }],
  platform: process.env.OT_DESKTOP_PLATFORM ?? process.platform,
  arch: process.env.OT_DESKTOP_ARCH ?? process.arch,
  overwrite: true,
  asar: true,
  prune: false,
  download: { cacheRoot: process.env.electron_config_cache, checksums },
});
for (const folder of folders) console.info(`[package] ${folder}`);
