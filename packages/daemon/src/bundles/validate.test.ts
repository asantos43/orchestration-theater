// SPDX-License-Identifier: MPL-2.0
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { manifestText } from '../plugins/plugin-fixture.js';
import {
  closeAuthorRigs,
  makeAuthorRig,
} from '../workflows/definitions/bundle-author.test-support.js';
import { tempFolder, workflowYaml, writeBundleFolder } from './bundles.test-support.js';

/**
 * Phase 11c, P15: `validateBundle`, the part of the installer that checks a folder and says what it
 * would bring and ask, without installing. The installer and `ot bundle validate` share it.
 */

afterEach(closeAuthorRigs);

async function folderOf(files: readonly { path: string; text: string }[]): Promise<string> {
  const root = await tempFolder('otvalidate-');
  await writeBundleFolder(root, { id: 'review-kit', version: '1.0.0', files });
  return root;
}

describe('validateBundle', () => {
  it('a valid bundle: header, hash, the items of each section and the permissions; nothing installed', async () => {
    const rig = await makeAuthorRig();
    const root = await folderOf([
      { path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') },
    ]);
    const result = await rig.composed.bundles?.validate(root);
    expect(result).toMatchObject({
      valid: true,
      bundleId: 'review-kit',
      version: '1.0.0',
      sections: [{ name: 'workflows', items: [{ ref: 'review@1.0.0' }] }],
    });
    expect(result?.valid === true ? result.hash : '').toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(await rig.composed.bundles?.list()).toEqual([]);
    expect(await rig.composed.library.active('review')).toBeUndefined();
  });

  it('is the same hash the installer previews', async () => {
    const rig = await makeAuthorRig();
    const root = await folderOf([
      { path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') },
    ]);
    const validated = await rig.composed.bundles?.validate(root);
    const preview = await rig.composed.bundles?.preview(root);
    expect(validated?.valid).toBe(true);
    expect(preview?.hash).toBe(validated?.valid === true ? validated.hash : 'x');
    expect(await rig.composed.bundles?.list()).toEqual([]);
  });

  it('a plugin bundle is valid and nothing of the plugin is installed', async () => {
    const rig = await makeAuthorRig();
    const root = await tempFolder('otvalidate-');
    await writeBundleFolder(root, {
      id: 'notes-kit',
      version: '1.0.0',
      files: [],
      extraSections: [
        {
          name: 'plugins',
          files: [
            { path: 'plugins/notes/plugin.yaml', text: manifestText({ id: 'notes' }) },
            { path: 'plugins/notes/server.js', text: '//\n' },
          ],
        },
      ],
    });
    const result = await rig.composed.bundles?.validate(root);
    expect(result?.valid, JSON.stringify(result)).toBe(true);
    if (result?.valid !== true) return;
    expect(result.sections.map((section) => section.name)).toEqual(['plugins']);
    expect(rig.plugins.get('notes')).toBeUndefined();
  });

  it('a folder without bundle.yaml: invalid, with the reason, not a throw', async () => {
    const rig = await makeAuthorRig();
    const root = await tempFolder('otvalidate-');
    const result = await rig.composed.bundles?.validate(root);
    expect(result).toMatchObject({ valid: false, reason: 'manifest', bundleId: null });
  });

  it('a file changed after the manifest: invalid, with the bundle id and the file', async () => {
    const rig = await makeAuthorRig();
    const root = await folderOf([
      { path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') },
    ]);
    await writeFile(join(root, 'workflows', 'review.yaml'), workflowYaml('review', '9.9.9'));
    const result = await rig.composed.bundles?.validate(root);
    expect(result).toMatchObject({ valid: false, bundleId: 'review-kit' });
    expect(result?.valid === false ? result.message : '').toContain('review.yaml');
  });

  it('a bundle that asks for a newer OTheater: invalid with reason requires', async () => {
    const rig = await makeAuthorRig();
    const root = await tempFolder('otvalidate-');
    await writeBundleFolder(root, {
      id: 'future-kit',
      version: '1.0.0',
      requires: '999.0.0',
      files: [{ path: 'workflows/review.yaml', text: workflowYaml('review', '1.0.0') }],
    });
    const result = await rig.composed.bundles?.validate(root);
    expect(result).toMatchObject({ valid: false, reason: 'requires' });
  });
});
