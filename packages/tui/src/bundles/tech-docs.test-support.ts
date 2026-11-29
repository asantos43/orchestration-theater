// SPDX-License-Identifier: MPL-2.0
import { execFile, execFileSync } from 'node:child_process';
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'vitest';

/**
 * The example bundle `examples/bundles/tech-docs` as a test of the TUI installs it (Phase 11c,
 * P17a): a COPY made at run time (the test never writes in the repository), with the `sha256` of
 * every listed file computed again on the spot, signed with a key made in the test and committed in
 * a local git repository, so the origin is `git:file://<folder>#<commit>`. The daemon does not
 * export its own helpers (the TUI reaches it through the API), so the format is written here, a copy
 * of the one in `packages/daemon/src/bundles/tech-docs.test-support.ts`. Nothing real: temporary
 * folders, a key that exists only in the test, `git` and `ssh-keygen` of the machine, no network.
 */

/** The folder of the example, from the root of the repository. */
const TECH_DOCS_SOURCE = resolve(import.meta.dirname, '../../../../examples/bundles/tech-docs');

const MANIFEST = 'bundle.yaml';
const SIGNATURE = 'bundle.yaml.sshsig';
/** The namespace the daemon checks the signature of a bundle for. */
const NAMESPACE = 'otheater-bundle';

/** `path: '...'` followed by `sha256: '...'`, as the manifest writes each listed file. */
const LISTED_FILE = /(path:\s*(["'])([^"'\n]+)\2\s*\n\s*sha256:\s*)(["'])[0-9a-f]{64}\4/gu;

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const folders: string[] = [];

/** A new temporary folder; {@link removeTechDocsFolders} deletes every one made so far. */
async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'otheater-tui-tech-docs-'));
  folders.push(folder);
  return folder;
}

export async function removeTechDocsFolders(): Promise<void> {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
}

// ---------------------------------------------------------------------------------------------
// the copy of the example

/** Writes again the `sha256` of every file the manifest lists, from the bytes in `root`. */
async function rehashManifest(root: string): Promise<void> {
  const file = join(root, MANIFEST);
  const text = await readFile(file, 'utf8');
  const hashes = new Map<string, string>();
  for (const match of text.matchAll(LISTED_FILE)) {
    const path = match[3] ?? '';
    hashes.set(path, sha256Hex(await readFile(join(root, ...path.split('/')))));
  }
  await writeFile(
    file,
    text.replace(
      LISTED_FILE,
      (_whole, head: string, _quote: string, path: string, quote: string) =>
        `${head}${quote}${hashes.get(path) ?? ''}${quote}`,
    ),
  );
}

/**
 * A copy of the example in a temporary folder, with the hashes of the manifest computed again. Only
 * the files the manifest lists are copied (the plugin folder of the example may hold a build, and a
 * clone in CI does not).
 */
export async function copyTechDocs(): Promise<string> {
  const root = await tempFolder();
  const manifest = await readFile(join(TECH_DOCS_SOURCE, MANIFEST), 'utf8');
  const listed = [...manifest.matchAll(LISTED_FILE)].map((match) => match[3] ?? '');
  for (const path of [MANIFEST, ...listed]) {
    const target = join(root, ...path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(TECH_DOCS_SOURCE, ...path.split('/')), target);
  }
  await rehashManifest(root);
  return root;
}

// ---------------------------------------------------------------------------------------------
// keys and SSHSIG

/** `OT_REQUIRE_SSH_KEYGEN=1` turns a skip for a missing `ssh-keygen` into a failure (the CI sets it). */
const REQUIRE_SSH_KEYGEN = process.env.OT_REQUIRE_SSH_KEYGEN === '1';

function hasSshKeygen(): boolean {
  try {
    execFileSync('ssh-keygen', ['-?'], { stdio: 'ignore' });
    return true;
  } catch (error) {
    // `ssh-keygen -?` exits with a code when it prints its usage: only a missing program is a no.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/**
 * `describe` for the tests of a signed bundle: the daemon runs the real `ssh-keygen -Y verify`, so
 * they are skipped when it is missing, unless `OT_REQUIRE_SSH_KEYGEN=1` (the CI sets it), which
 * makes the absence a failure with a clear message.
 */
export function describeWithSshKeygen(name: string, body: () => void): void {
  if (hasSshKeygen()) {
    describe(name, body);
  } else if (REQUIRE_SSH_KEYGEN) {
    describe(name, () => {
      it('can run here', () => {
        throw new Error(
          'OT_REQUIRE_SSH_KEYGEN=1 but ssh-keygen is not available in PATH: install the OpenSSH client.',
        );
      });
    });
  } else {
    describe.skip(`${name} (skipped: ssh-keygen is not available)`, body);
  }
}

export interface TestKey {
  readonly privateKey: KeyObject;
  /** `ssh-ed25519 <base64>`, the line of `trusted_keys`. */
  readonly publicLine: string;
}

function sshString(value: Uint8Array | string): Buffer {
  const bytes = typeof value === 'string' ? Buffer.from(value, 'latin1') : Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function publicBlob(privateKey: KeyObject): Buffer {
  const der = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  return Buffer.concat([sshString('ssh-ed25519'), sshString(der.subarray(der.length - 32))]);
}

/** A new Ed25519 key pair, made in the test (nothing real, nothing read from the machine). */
export function generateTestKey(): TestKey {
  const { privateKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicLine: `ssh-ed25519 ${publicBlob(privateKey).toString('base64')}` };
}

/** The armored SSHSIG of `message` (PROTOCOL.sshsig), made with `key` for the namespace of the bundles. */
function signSshsig(message: Uint8Array, key: TestKey): string {
  const digest = createHash('sha512').update(message).digest();
  const signedData = Buffer.concat([
    Buffer.from('SSHSIG', 'latin1'),
    sshString(NAMESPACE),
    sshString(''),
    sshString('sha512'),
    sshString(digest),
  ]);
  const signature = sign(null, signedData, key.privateKey);
  const version = Buffer.alloc(4);
  version.writeUInt32BE(1);
  const blob = Buffer.concat([
    Buffer.from('SSHSIG', 'latin1'),
    version,
    sshString(publicBlob(key.privateKey)),
    sshString(NAMESPACE),
    sshString(''),
    sshString('sha512'),
    sshString(Buffer.concat([sshString('ssh-ed25519'), sshString(signature)])),
  ]);
  const lines = blob.toString('base64').match(/.{1,70}/gu) ?? [];
  return `-----BEGIN SSH SIGNATURE-----\n${lines.join('\n')}\n-----END SSH SIGNATURE-----\n`;
}

// ---------------------------------------------------------------------------------------------
// git

function git(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'init.defaultBranch=main',
        ...args,
      ],
      {
        cwd,
        env: {
          PATH: process.env.PATH ?? '',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
        },
      },
      (error, stdout) => {
        if (error === null) resolvePromise(stdout.trim());
        else reject(new Error(error.message));
      },
    );
  });
}

export interface SignedTechDocs {
  /** `git:file://<repo>#<commit>`: what the person types as the origin. */
  readonly origin: string;
  /** The key the daemon has to trust to see the bundle as signed. */
  readonly key: TestKey;
}

/**
 * The example copied, rehashed, signed with a new key and committed in a new local git repository;
 * the origin is pinned to that commit.
 */
export async function signedTechDocsInGit(): Promise<SignedTechDocs> {
  const key = generateTestKey();
  const repo = await copyTechDocs();
  await writeFile(join(repo, SIGNATURE), signSshsig(await readFile(join(repo, MANIFEST)), key));
  await git(repo, ['init', '--quiet']);
  await git(repo, ['add', '--all']);
  await git(repo, ['commit', '--quiet', '-m', 'tech-docs']);
  const commit = await git(repo, ['rev-parse', 'HEAD']);
  return { origin: `git:file://${repo}#${commit}`, key };
}

/** The top-level YAML that makes the daemon trust `key` and refuse what is not signed by it. */
export function trustedKeyYaml(key: TestKey): string {
  return [
    'bundles:',
    '  packages:',
    '    trusted_keys:',
    `      - ${JSON.stringify(key.publicLine)}`,
    '    unsigned: reject',
    '',
  ].join('\n');
}
