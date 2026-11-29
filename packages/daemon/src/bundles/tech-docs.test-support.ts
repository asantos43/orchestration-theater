// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the answers of the API are read as loose JSON */
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { PlayHarness } from '../orchestration/e2e-fixture.js';
import { dataPaths } from '../paths.js';
import {
  fileUrl,
  gitCommitAll,
  gitInit,
  signSshsig,
  tempFolder,
  type TestKey,
} from './bundles.test-support.js';
import { BUNDLE_MANIFEST_FILE, BUNDLE_SIGNATURE_SUFFIX, sha256Hex, sha256Of } from './manifest.js';

/**
 * The example bundle `examples/bundles/tech-docs` as a test installs it (Phase 11c, P17a): a COPY
 * made at run time, so a test never writes in the repository; the `sha256` of every listed file is
 * computed again on the spot (the example may change in another step, and the test does not need to
 * follow it); the manifest is signed with a key made in the test; and the copy is committed in a
 * local git repository, so the origin is `git:file://<folder>#<commit>`, pinned to the commit.
 * Nothing real: temporary folders, a key that exists only in the test, no network.
 */

/** The folder of the example, from the root of the repository. */
export const TECH_DOCS_SOURCE = resolve(
  import.meta.dirname,
  '../../../../examples/bundles/tech-docs',
);

/** The roles of the example, qualified (`<bundle>/<role>`). */
export const TECH_DOCS_ROLES = ['tech-docs/writer', 'tech-docs/diagrammer'] as const;

/** `path: '...'` followed by `sha256: '...'`, as the manifest writes each listed file. */
const LISTED_FILE = /(path:\s*(["'])([^"'\n]+)\2\s*\n\s*sha256:\s*)(["'])[0-9a-f]{64}\4/gu;

/** Writes again the `sha256` of every file the manifest lists, from the bytes in `root`. */
export async function rehashManifest(root: string): Promise<void> {
  const file = join(root, BUNDLE_MANIFEST_FILE);
  const text = await readFile(file, 'utf8');
  const hashes = new Map<string, string>();
  for (const match of text.matchAll(LISTED_FILE)) {
    const path = match[3] ?? '';
    hashes.set(path, sha256Hex(await readFile(join(root, ...path.split('/')))));
  }
  const next = text.replace(
    LISTED_FILE,
    (_whole, head: string, _quote: string, path: string, quote: string) =>
      `${head}${quote}${hashes.get(path) ?? ''}${quote}`,
  );
  await writeFile(file, next);
}

/** The hash the installer records for the bundle in `root`: `sha256:<hex>` of `bundle.yaml`. */
export async function bundleHashOf(root: string): Promise<string> {
  return sha256Of(await readFile(join(root, BUNDLE_MANIFEST_FILE)));
}

/** Signs `bundle.yaml` of `root` with `key` (`bundle.yaml.sshsig`, namespace of the bundles). */
export async function signBundleFolder(root: string, key: TestKey): Promise<void> {
  const file = join(root, BUNDLE_MANIFEST_FILE);
  await writeFile(file + BUNDLE_SIGNATURE_SUFFIX, signSshsig(await readFile(file), key));
}

/**
 * A copy of the example in a temporary folder, with the hashes of the manifest computed again. Only
 * the files the manifest lists are copied (the plugin folder of the example may hold a build, and a
 * clone in CI does not), so what the installer reads is the same everywhere. `edits` changes the
 * text of a listed file of the copy (published path -> new text), before the hashes.
 */
export async function copyTechDocs(
  edits: Readonly<Record<string, (text: string) => string>> = {},
): Promise<string> {
  const root = await tempFolder('ot-tech-docs-');
  const manifest = await readFile(join(TECH_DOCS_SOURCE, BUNDLE_MANIFEST_FILE), 'utf8');
  const listed = [...manifest.matchAll(LISTED_FILE)].map((match) => match[3] ?? '');
  for (const path of [BUNDLE_MANIFEST_FILE, ...listed]) {
    const target = join(root, ...path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(TECH_DOCS_SOURCE, ...path.split('/')), target);
  }
  // `edits` (P17b): a test that needs a file of the example to differ changes its copy here, by
  // path, before the hashes are computed again (the repository is never written).
  for (const [path, edit] of Object.entries(edits)) {
    const target = join(root, ...path.split('/'));
    await writeFile(target, edit(await readFile(target, 'utf8')));
  }
  await rehashManifest(root);
  return root;
}

export interface TechDocsOrigin {
  /** The folder of the local git repository (a clone of it is what the installer reads). */
  readonly repo: string;
  /** `git:file://<repo>#<commit>`. */
  readonly origin: string;
  readonly commit: string;
  /** The hash of the manifest: what the person approves. */
  readonly hash: string;
}

/**
 * The example copied, rehashed, signed (when `key` is given) and committed in a new local git
 * repository; the origin is pinned to that commit.
 */
export async function techDocsInGit(key?: TestKey): Promise<TechDocsOrigin> {
  const repo = await copyTechDocs();
  if (key !== undefined) await signBundleFolder(repo, key);
  await gitInit(repo);
  const commit = await gitCommitAll(repo, 'tech-docs');
  return {
    repo,
    origin: `git:${fileUrl(repo)}#${commit}`,
    commit,
    hash: await bundleHashOf(repo),
  };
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

export interface ApiCall {
  readonly status: number;
  readonly json: any;
}

/** A call to the real API of the daemon of the harness, with its token (loopback only). */
export async function apiCall(
  harness: Pick<PlayHarness, 'daemon' | 'dataDir'>,
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiCall> {
  const token = (await readFile(dataPaths(harness.dataDir).apiToken, 'utf8')).trim();
  const response = await fetch(`${harness.daemon.api.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(method === 'GET' ? {} : { 'idempotency-key': randomUUID() }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() };
}

/**
 * Installs `origin` through the API the way a person does: the preview first, then the install with
 * the hash of the preview (the one approval). Returns the answer of the install.
 */
export async function installThroughApi(
  harness: Pick<PlayHarness, 'daemon' | 'dataDir'>,
  origin: string,
): Promise<ApiCall> {
  const preview = await apiCall(harness, 'POST', '/v1/bundles/install', { origin });
  if (preview.status !== 200 || preview.json.status !== 'preview') {
    throw new Error(`the preview of ${origin} failed: ${JSON.stringify(preview.json)}`);
  }
  return apiCall(harness, 'POST', '/v1/bundles/install', {
    origin,
    approvedHash: preview.json.preview.hash,
  });
}
