// SPDX-License-Identifier: MPL-2.0
import { rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  generateTestKey,
  removeTempFolders,
  signSshsig,
  tempFolder,
  workflowYaml,
  writeBundleFolder,
  type BundleFile,
} from './bundles.test-support.js';
import { DEFAULT_BUNDLES_SETTINGS, type BundlesSettings } from './config.js';
import { BundleRejection } from './errors.js';
import { sha256Of } from './manifest.js';
import { BundleSectionRegistry } from './sections.js';
import { createWorkflowsSection } from './sections/workflows.js';
import { readBundle } from './source.js';

afterEach(removeTempFolders);

const REVIEW = workflowYaml('review', '1.0.0');

const sections = new BundleSectionRegistry().register(
  createWorkflowsSection({
    library: undefined as never,
    logger: { error: () => undefined },
  }),
);

function settings(
  packages: Partial<BundlesSettings['packages']> = {},
  maxWorkflows = 50,
): BundlesSettings {
  return {
    packages: { ...DEFAULT_BUNDLES_SETTINGS.packages, ...packages },
    sections: {
      workflows: { max_workflows: maxWorkflows },
      roles: DEFAULT_BUNDLES_SETTINGS.sections.roles,
      scenarios: DEFAULT_BUNDLES_SETTINGS.sections.scenarios,
    },
    plugins: DEFAULT_BUNDLES_SETTINGS.plugins,
  };
}

async function folderWith(
  files: readonly BundleFile[] = [{ path: 'workflows/review.yaml', text: REVIEW }],
): Promise<string> {
  const root = await tempFolder();
  await writeBundleFolder(root, { id: 'review-kit', version: '1.0.0', files });
  return root;
}

async function rejection(promise: Promise<unknown>): Promise<BundleRejection> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BundleRejection);
    return error as BundleRejection;
  }
  throw new Error('it was not refused');
}

describe('readBundle', () => {
  it('reads the manifest, the files of each section and the signature', async () => {
    const root = await tempFolder();
    await writeBundleFolder(root, {
      id: 'review-kit',
      version: '1.0.0',
      description: 'Review workflows',
      requires: '0.1.0',
      files: [{ path: 'workflows/review.yaml', text: REVIEW }],
      signWith: generateTestKey(),
    });
    const loaded = await readBundle(root, sections, settings());
    expect(loaded.header).toMatchObject({
      id: 'review-kit',
      version: '1.0.0',
      description: 'Review workflows',
      requires: { otheater: '0.1.0' },
    });
    expect(loaded.sections).toHaveLength(1);
    expect(loaded.sections[0]?.name).toBe('workflows');
    expect(loaded.sections[0]?.files.map((file) => [file.path, file.bytes.toString()])).toEqual([
      ['workflows/review.yaml', REVIEW],
    ]);
    expect(loaded.signatureText).toContain('BEGIN SSH SIGNATURE');
    expect(loaded.hash).toBe(sha256Of(loaded.signedBytes));
  });

  it('has no signature when the file is not there, and accepts bundle.yaml as the path', async () => {
    const root = await folderWith();
    const loaded = await readBundle(join(root, 'bundle.yaml'), sections, settings());
    expect(loaded.signatureText).toBeNull();
    expect(loaded.sections[0]?.files).toHaveLength(1);
  });

  it('refuses a file that changed after the manifest was written', async () => {
    const root = await folderWith();
    await writeFile(join(root, 'workflows/review.yaml'), `${REVIEW}# changed\n`);
    const error = await rejection(readBundle(root, sections, settings()));
    expect(error.message).toMatch(/does not match the sha256/);
    expect(error.path).toBe('workflows/review.yaml');
  });

  it('refuses a folder without manifest, a path that is nothing and a missing file', async () => {
    const empty = await tempFolder();
    expect((await rejection(readBundle(empty, sections, settings()))).message).toMatch(
      /bundle.yaml does not exist/,
    );
    await rejection(readBundle(join(empty, 'nothing'), sections, settings()));
    const root = await folderWith();
    await rm(join(root, 'workflows/review.yaml'));
    expect((await rejection(readBundle(root, sections, settings()))).message).toMatch(
      /does not exist/,
    );
  });

  it('refuses a section the daemon does not know, saying the path of the key', async () => {
    const root = await tempFolder();
    await writeBundleFolder(root, {
      id: 'review-kit',
      version: '1.0.0',
      files: [{ path: 'workflows/review.yaml', text: REVIEW }],
      extraSections: [{ name: 'roles', files: [{ path: 'roles/reviewer.yaml', text: 'id: x\n' }] }],
    });
    const error = await rejection(readBundle(root, sections, settings()));
    expect(error.reason).toBe('unknown_section');
    expect(error.path).toBe('bundle.yaml: roles');
    expect(error.message).toMatch(/knows workflows/);
  });

  it('refuses a file that is a link to a file outside the bundle folder', async () => {
    const outside = await tempFolder();
    await writeFile(join(outside, 'secret.yaml'), REVIEW);
    const root = await folderWith([{ path: 'linked/review.yaml', text: REVIEW }]);
    await rm(join(root, 'linked', 'review.yaml'));
    await symlink(join(outside, 'secret.yaml'), join(root, 'linked', 'review.yaml'));
    expect((await rejection(readBundle(root, sections, settings()))).message).toMatch(
      /outside the bundle folder/,
    );
  });

  it('refuses a signature that is a link', async () => {
    const outside = await tempFolder();
    const target = join(outside, 'sig');
    await writeFile(target, signSshsig(Buffer.from('x'), generateTestKey()));
    const root = await folderWith();
    await symlink(target, join(root, 'bundle.yaml.sshsig'));
    expect((await rejection(readBundle(root, sections, settings()))).message).toMatch(
      /not a regular file/,
    );
  });

  it('refuses a path listed twice', async () => {
    const root = await tempFolder();
    await writeBundleFolder(root, {
      id: 'review-kit',
      version: '1.0.0',
      files: [
        { path: 'a.yaml', text: REVIEW },
        { path: 'a.yaml', text: REVIEW },
      ],
    });
    expect((await rejection(readBundle(root, sections, settings()))).message).toMatch(/twice/);
  });

  it('keeps to the limits: workflows, files and bytes', async () => {
    const root = await folderWith([
      { path: 'a.yaml', text: workflowYaml('a', '1.0.0') },
      { path: 'b.yaml', text: workflowYaml('b', '1.0.0') },
    ]);
    const tooMany = await rejection(readBundle(root, sections, settings({}, 1)));
    expect(tooMany.reason).toBe('limits');
    expect(tooMany.message).toMatch(/max_workflows/);
    expect((await readBundle(root, sections, settings({}, 2))).sections[0]?.files).toHaveLength(2);

    const files = await rejection(readBundle(root, sections, settings({ max_files: 1 })));
    expect(files.reason).toBe('limits');
    expect(files.message).toMatch(/max_files/);

    const bytes = await rejection(readBundle(root, sections, settings({ max_bytes: 400 })));
    expect(bytes.reason).toBe('limits');
    expect(bytes.message).toMatch(/max_bytes/);
  });
});
