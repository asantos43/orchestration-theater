// SPDX-License-Identifier: MPL-2.0
// Spike descartavel (Fase 13, P1): build e tamanhos das duas cascas. So roda na CI (baixa binarios e crates).
//
//   node build.mjs shell --shell electron|tauri --repo <raiz> --out <json> [--exe-out <txt>]
//   node build.mjs apt   --name <rotulo> --out <json> -- <pacote>...      (so Linux; usa sudo apt-get)
//
// `shell` instala as dependencias do spike (npm, versoes exatas), constroi so a pasta (sem instalador:
// `electron-packager` / `tauri build --no-bundle`), mede tempo, tamanho da pasta e comprimido (gzip -6 da
// concatenacao dos arquivos em ordem; igual em qualquer sistema), e o pacote de avisos de licenca.
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platform, arch } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const OS = platform() === 'win32' ? 'windows' : platform() === 'darwin' ? 'macos' : 'linux';

const argv = process.argv.slice(2);
const mode = argv.shift();
const args = { rest: [] };
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--') {
    args.rest = argv.slice(i + 1);
    break;
  }
  if (argv[i].startsWith('--')) {
    args[argv[i].slice(2)] = argv[i + 1];
    i += 1;
  }
}
const log = (text) => console.log(`[build ${new Date().toISOString().slice(11, 19)}] ${text}`);
const scrub = (text) =>
  String(text)
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/g, 'C:\\Users\\<user>')
    .replace(/\/(home|Users)\/[^/\s"']+/g, '/$1/<user>');

/** Runs a command; returns {code, ms, stdout, stderr}. Windows needs the shell for `.cmd` shims (npm, npx). */
function sh(cmd, cmdArgs, options = {}) {
  const began = Date.now();
  const shell = OS === 'windows' && /^(npm|npx|pnpm)$/.test(cmd);
  const reply = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, shell, stdio: ['ignore', 'pipe', 'pipe'], ...options });
  const out = { code: reply.status ?? -1, ms: Date.now() - began, stdout: reply.stdout ?? '', stderr: reply.stderr ?? '' };
  if (reply.error) out.stderr += `\n${String(reply.error.message)}`;
  return out;
}
const echo = (reply, label) => {
  log(`${label}: exit ${String(reply.code)} in ${String(reply.ms)} ms`);
  if (reply.code !== 0) console.log(scrub((reply.stdout.slice(-3000) + '\n' + reply.stderr.slice(-3000)).trim()));
};

function walk(dir) {
  const files = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(current, entry.name);
      if (entry.isSymbolicLink()) files.push({ path: full, size: 0, link: true });
      else if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) files.push({ path: full, size: lstatSync(full).size });
    }
  };
  visit(dir);
  return files;
}

async function gzipSize(files) {
  const gzip = createGzip({ level: 6 });
  let bytes = 0;
  gzip.on('data', (chunk) => {
    bytes += chunk.length;
  });
  const done = new Promise((ok, fail) => {
    gzip.on('end', ok);
    gzip.on('error', fail);
  });
  for (const file of files) {
    if (file.link || file.size === 0) continue;
    await new Promise((ok, fail) => {
      const stream = createReadStream(file.path);
      stream.on('error', fail);
      stream.on('end', ok);
      stream.pipe(gzip, { end: false });
    });
  }
  gzip.end();
  await done;
  return bytes;
}

async function sizes(dir) {
  const files = walk(dir);
  const total = files.reduce((sum, f) => sum + f.size, 0);
  return { files: files.length, symlinksNotCounted: files.filter((f) => f.link).length, bytes: total, gzipBytes: await gzipSize(files), _files: files };
}
const strip = ({ _files, ...rest }) => rest;

// ---- apt (Linux) ----
function aptGroup() {
  const name = args.name ?? 'group';
  const packages = args.rest;
  const result = { name, packages, os: OS };
  if (OS !== 'linux') {
    result.unavailable = 'apt exists only on the Linux runner';
    return result;
  }
  const dpkg = () => sh('dpkg-query', ['-W', '-f=${Package} ${Installed-Size}\n']).stdout.split('\n').filter(Boolean);
  const before = new Map(dpkg().map((line) => line.split(' ')).map(([n, s]) => [n, Number(s)]));
  const simulated = sh('sudo', ['apt-get', 'install', '-s', '--no-install-recommends', ...packages]);
  result.simulation = parseApt(simulated.stdout);
  const real = sh('sudo', ['apt-get', 'install', '-y', '--no-install-recommends', ...packages], { env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } });
  echo(real, `apt-get install ${name}`);
  result.exitCode = real.code;
  result.installMs = real.ms;
  result.apt = parseApt(real.stdout);
  const after = new Map(dpkg().map((line) => line.split(' ')).map(([n, s]) => [n, Number(s)]));
  const added = [...after.keys()].filter((n) => !before.has(n));
  result.newPackages = added.length;
  result.newPackagesInstalledKiB = added.reduce((sum, n) => sum + (after.get(n) ?? 0), 0);
  result.newPackageNames = added.sort().slice(0, 400);
  result.note = 'newPackages = packages that were NOT in the runner image before this command (dpkg-query, before and after)';
  return result;
}

function parseApt(text) {
  const out = {};
  const newly = /(\d+) upgraded, (\d+) newly installed/.exec(text);
  if (newly) {
    out.upgraded = Number(newly[1]);
    out.newlyInstalled = Number(newly[2]);
  }
  const fetch = /Need to get ([\d.,]+) ([kMG]?B)/.exec(text);
  if (fetch) out.downloadSize = `${fetch[1]} ${fetch[2]}`;
  const used = /After this operation, ([\d.,]+) ([kMG]?B) of additional disk space will be used/.exec(text);
  if (used) out.diskUsed = `${used[1]} ${used[2]}`;
  return out;
}

// ---- Electron ----
async function electron() {
  const dir = join(HERE, '..', 'electron');
  const out = { shell: 'electron', os: OS, arch: arch() };
  const installed = sh('npm', ['install', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: dir });
  echo(installed, 'npm install (electron)');
  out.npmInstallMs = installed.ms;
  out.npmInstallExit = installed.code;
  if (installed.code !== 0) return out;
  const versions = JSON.parse(readFileSync(join(dir, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  out.electronVersion = versions;
  const downloaded = existsSync(join(dir, 'node_modules', 'electron', 'dist')) ? await sizes(join(dir, 'node_modules', 'electron', 'dist')) : undefined;
  if (downloaded) out.downloadedRuntime = strip(downloaded);

  const target = OS === 'windows' ? 'win32' : OS === 'macos' ? 'darwin' : 'linux';
  const packaged = sh('npx', ['electron-packager', '.', 'spike', `--platform=${target}`, `--arch=${arch()}`, '--out=out', '--overwrite', '--asar', '--prune=true', '--ignore=^/out', '--ignore=^/package-lock.json'], { cwd: dir });
  echo(packaged, 'electron-packager');
  out.packageMs = packaged.ms;
  out.packageExit = packaged.code;
  if (packaged.code !== 0) return out;
  const folder = join(dir, 'out', `spike-${target}-${arch()}`);
  const folderSizes = await sizes(folder);
  out.folder = strip(folderSizes);
  const license = folderSizes._files.find((f) => basename(f.path) === 'LICENSES.chromium.html');
  out.licenseNotices = license
    ? { file: 'LICENSES.chromium.html', bytes: license.size, gzipBytes: await gzipSize([license]), lgplMentions: (readFileSync(license.path, 'utf8').match(/LGPL/g) ?? []).length }
    : { unavailable: 'LICENSES.chromium.html not found in the packaged folder' };
  out.exe = OS === 'windows' ? join(folder, 'spike.exe') : OS === 'macos' ? join(folder, 'spike.app', 'Contents', 'MacOS', 'spike') : join(folder, 'spike');
  out.exeBytes = existsSync(out.exe) ? lstatSync(out.exe).size : undefined;
  const asar = folderSizes._files.find((f) => basename(f.path) === 'app.asar');
  out.appAsarBytes = asar?.size;
  return out;
}

// ---- Tauri ----
function licenseExpressionStatus(expression, allowed, forbiddenRe) {
  if (!expression) return 'none';
  const tokens = expression.replace(/\//g, ' OR ').replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter(Boolean);
  let i = 0;
  const parseExpr = () => {
    let value = parseTerm();
    while (tokens[i] === 'OR' || tokens[i] === '/') {
      i += 1;
      const rhs = parseTerm();
      value = value || rhs;
    }
    return value;
  };
  const parseTerm = () => {
    let value = parseFactor();
    while (tokens[i] === 'AND') {
      i += 1;
      const rhs = parseFactor();
      value = value && rhs;
    }
    return value;
  };
  const parseFactor = () => {
    if (tokens[i] === '(') {
      i += 1;
      const value = parseExpr();
      i += 1;
      return value;
    }
    const id = (tokens[i] ?? '').replace(/\+$/, '');
    i += 1;
    if (tokens[i] === 'WITH') i += 2;
    return allowed.has(id) && !forbiddenRe.test(id);
  };
  const ok = parseExpr();
  return ok ? 'allowed' : forbiddenRe.test(expression) ? 'has-forbidden-term' : 'not-in-policy';
}

async function tauri() {
  const dir = join(HERE, '..', 'tauri');
  const repo = resolve(args.repo ?? join(HERE, '..', '..', '..'));
  const out = { shell: 'tauri', os: OS, arch: arch() };
  const installed = sh('npm', ['install', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: dir });
  echo(installed, 'npm install (tauri cli)');
  out.npmInstallMs = installed.ms;
  out.npmInstallExit = installed.code;
  if (installed.code !== 0) return out;
  out.tools = {
    rustc: sh('rustc', ['--version']).stdout.trim(),
    cargo: sh('cargo', ['--version']).stdout.trim(),
    tauriCli: sh('npx', ['tauri', '--version'], { cwd: dir }).stdout.trim(),
  };
  const icons = sh('npx', ['tauri', 'icon', 'icon.png'], { cwd: dir });
  echo(icons, 'tauri icon');
  if (icons.code !== 0) return out;
  const built = sh('npx', ['tauri', 'build', '--no-bundle'], { cwd: dir });
  echo(built, 'tauri build --no-bundle');
  out.buildMs = built.ms;
  out.buildExit = built.code;
  if (built.code !== 0) {
    out.buildLogTail = scrub((built.stdout.slice(-2500) + '\n' + built.stderr.slice(-2500)).trim());
    return out;
  }
  const releaseDir = join(dir, 'src-tauri', 'target', 'release');
  const exe = join(releaseDir, OS === 'windows' ? 'otheater-spike-tauri.exe' : 'otheater-spike-tauri');
  out.exe = exe;
  out.exeBytes = existsSync(exe) ? lstatSync(exe).size : undefined;
  if (existsSync(exe)) {
    const one = [{ path: exe, size: out.exeBytes }];
    out.exeGzipBytes = await gzipSize(one);
  }
  out.folder = {
    note: 'Tauri ships ONE binary (the web view is the one of the system): the folder to ship is the binary itself',
    bytes: out.exeBytes,
    gzipBytes: out.exeGzipBytes,
  };

  // The crates of the build, for the licence notices (host platform only).
  const triple = /host: (\S+)/.exec(sh('rustc', ['-vV']).stdout)?.[1];
  const meta = sh('cargo', ['metadata', '--format-version', '1', '--manifest-path', join(dir, 'src-tauri', 'Cargo.toml'), ...(triple ? ['--filter-platform', triple] : [])]);
  if (meta.code === 0) {
    const data = JSON.parse(meta.stdout);
    const policy = JSON.parse(readFileSync(join(repo, 'tools', 'verify', 'policy.json'), 'utf8'));
    const allowed = new Set([...policy.allowed, ...(policy.acceptedInDependencies ?? []).map((e) => e.license)]);
    const forbiddenRe = /GPL/;
    const resolved = new Set((data.resolve?.nodes ?? []).map((n) => n.id));
    const crates = data.packages.filter((p) => p.source !== null && resolved.has(p.id));
    const status = { allowed: 0, 'not-in-policy': 0, 'has-forbidden-term': 0, none: 0 };
    const odd = {};
    let noticeBytes = 0;
    let noticeFiles = 0;
    for (const crate of crates) {
      const st = licenseExpressionStatus(crate.license, allowed, forbiddenRe);
      status[st] += 1;
      if (st !== 'allowed') odd[`${st}: ${crate.license ?? '(no expression)'}`] = (odd[`${st}: ${crate.license ?? '(no expression)'}`] ?? 0) + 1;
      const crateDir = dirname(crate.manifest_path);
      for (const entry of existsSync(crateDir) ? readdirSync(crateDir, { withFileTypes: true }) : []) {
        if (entry.isFile() && /^(LICEN[CS]E|COPYING|NOTICE|UNLICENSE)/i.test(entry.name)) {
          noticeBytes += lstatSync(join(crateDir, entry.name)).size;
          noticeFiles += 1;
        }
      }
    }
    out.crates = { count: crates.length, hostTriple: triple, byPolicyStatus: status, notAllowedExpressions: odd, licenseFiles: noticeFiles, licenseFilesBytes: noticeBytes, note: 'policy = tools/verify/policy.json (allowed + acceptedInDependencies); LGPL/GPL terms are flagged' };
  } else {
    out.crates = { unavailable: scrub(meta.stderr.slice(-400)) };
  }

  if (OS === 'linux' && existsSync(exe)) {
    const ldd = sh('ldd', [exe]).stdout.split('\n').map((line) => /=>\s+(\/\S+)/.exec(line)?.[1]).filter(Boolean);
    const owners = new Set();
    for (const lib of ldd) {
      const owner = sh('dpkg', ['-S', lib]).stdout.split(':')[0]?.trim();
      if (owner) owners.add(owner);
    }
    const sizesOfOwners = [...owners].map((name) => [name, Number(sh('dpkg-query', ['-W', '-f=${Installed-Size}', name]).stdout) || 0]).sort((a, b) => b[1] - a[1]);
    out.linuxRuntimeLibraries = {
      sharedObjects: ldd.length,
      packages: sizesOfOwners.length,
      installedKiB: sizesOfOwners.reduce((sum, [, kib]) => sum + kib, 0),
      largest: sizesOfOwners.slice(0, 15).map(([name, kib]) => `${name} ${String(kib)} KiB`),
      note: 'ldd of the binary mapped to Debian packages (dpkg -S): what the user machine must have for the web view to run; installed size, not download',
    };
  }
  return out;
}

const result = { mode, startedAt: new Date().toISOString() };
try {
  if (mode === 'apt') Object.assign(result, aptGroup());
  else if (mode === 'shell' && args.shell === 'electron') Object.assign(result, await electron());
  else if (mode === 'shell' && args.shell === 'tauri') Object.assign(result, await tauri());
  else throw new Error('usage: build.mjs shell --shell electron|tauri --repo <raiz> --out <json> | apt --name <n> --out <json> -- pkgs');
} catch (error) {
  result.error = scrub(error && error.stack ? error.stack : error).slice(0, 2000);
  process.exitCode = 1;
}
result.finishedAt = new Date().toISOString();
if (args.out) {
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);
}
if (args['exe-out'] && result.exe) writeFileSync(args['exe-out'], result.exe);
if (result.error) console.error(result.error);
const failed = result.npmInstallExit > 0 || result.packageExit > 0 || result.buildExit > 0 || result.exitCode > 0;
process.exit(failed || result.error ? 1 : 0);
