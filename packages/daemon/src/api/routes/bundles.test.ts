// SPDX-License-Identifier: MPL-2.0
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- the answers of the API are read as loose JSON */
import { afterEach, describe, expect, it } from 'vitest';
import {
  removeTempFolders,
  tempFolder,
  workflowYaml,
  writeBundleFolder,
} from '../../bundles/bundles.test-support.js';
import { closeRigs, makeRig } from './workflows.test-support.js';

afterEach(async () => {
  await closeRigs();
  await removeTempFolders();
});

/**
 * The routes of the bundles (Phase 11c, P5) over the real HTTP server and the real composition of
 * the engine: preview, install with the hash, list, get, enable, disable and remove.
 */

async function makeBundle(extra: Parameters<typeof writeBundleFolder>[1]['extraSections'] = []) {
  const root = await tempFolder('otroutes-bundle-');
  await writeBundleFolder(root, {
    id: 'review-kit',
    version: '1.0.0',
    description: 'Review workflows',
    files: [{ path: 'workflows/review-1.0.0.yaml', text: workflowYaml('review', '1.0.0') }],
    extraSections: extra,
  });
  return root;
}

describe('the bundles', () => {
  it('previews first, then installs with the hash of the preview', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const preview = await rig.call('POST', '/v1/bundles/install', { origin });
    expect(preview.status).toBe(200);
    expect(preview.json).toMatchObject({ status: 'preview', saved: [] });
    expect(preview.json.preview).toMatchObject({
      bundleId: 'review-kit',
      version: '1.0.0',
      sections: [{ name: 'workflows', items: [{ ref: 'review@1.0.0' }] }],
    });
    expect(await rig.composed.library.list()).toHaveLength(0);

    const installed = await rig.call('POST', '/v1/bundles/install', {
      origin,
      approvedHash: preview.json.preview.hash,
    });
    expect(installed.status).toBe(200);
    expect(installed.json.status).toBe('installed');
    expect(installed.json.saved).toEqual([
      { section: 'workflows', ref: 'review@1.0.0', active: true },
    ]);
    expect((await rig.composed.library.active('review'))?.source).toBe('package');

    const listed = await rig.call('GET', '/v1/bundles');
    expect(listed.json.items.map((item: any) => item.id)).toEqual(['review-kit']);
    const one = await rig.call('GET', '/v1/bundles/review-kit');
    expect(one.json.bundle).toMatchObject({
      id: 'review-kit',
      enabled: true,
      sections: { workflows: ['review@1.0.0'] },
    });
    expect((await rig.call('GET', '/v1/bundles/nothing')).status).toBe(404);
  });

  it('conflicts when the hash is not the one of the bundle as it is now', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const answer = await rig.call('POST', '/v1/bundles/install', {
      origin,
      approvedHash: `sha256:${'0'.repeat(64)}`,
    });
    expect(answer.status).toBe(409);
    expect(answer.json.error.code).toBe('conflict');
    expect(await rig.composed.library.list()).toHaveLength(0);
  });

  it('refuses a section the daemon does not know, with the path in the message', async () => {
    const rig = await makeRig();
    const origin = await makeBundle([
      { name: 'roles', files: [{ path: 'roles/reviewer.yaml', text: 'id: reviewer\n' }] },
    ]);
    const answer = await rig.call('POST', '/v1/bundles/install', { origin });
    expect(answer.status).toBe(400);
    expect(answer.json.error.code).toBe('invalid_input');
    expect(answer.json.error.message).toMatch(/bundle\.yaml: roles/);
    expect(await rig.composed.library.list()).toHaveLength(0);
  });

  it('disables and enables a bundle, which moves the active version', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const preview = await rig.call('POST', '/v1/bundles/install', { origin });
    await rig.call('POST', '/v1/bundles/install', {
      origin,
      approvedHash: preview.json.preview.hash,
    });
    const off = await rig.call('POST', '/v1/bundles/review-kit/disable');
    expect(off.status).toBe(200);
    expect(off.json.bundle.enabled).toBe(false);
    expect(await rig.composed.library.active('review')).toBeUndefined();
    const on = await rig.call('POST', '/v1/bundles/review-kit/enable');
    expect(on.json.bundle.enabled).toBe(true);
    expect((await rig.composed.library.active('review'))?.version).toBe('1.0.0');
    expect((await rig.call('POST', '/v1/bundles/nothing/enable')).status).toBe(404);
    expect((await rig.call('POST', '/v1/bundles/nothing/disable')).status).toBe(404);
  });

  it('removes a bundle, and conflicts while its version is the active one', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const preview = await rig.call('POST', '/v1/bundles/install', { origin });
    await rig.call('POST', '/v1/bundles/install', {
      origin,
      approvedHash: preview.json.preview.hash,
    });
    const blocked = await rig.call('DELETE', '/v1/bundles/review-kit');
    expect(blocked.status).toBe(409);
    await rig.call('POST', '/v1/bundles/review-kit/disable');
    const removed = await rig.call('DELETE', '/v1/bundles/review-kit');
    expect(removed.status).toBe(200);
    expect(removed.json).toEqual({ removed: 'review-kit' });
    expect(await rig.composed.library.list()).toHaveLength(0);
    expect((await rig.call('DELETE', '/v1/bundles/review-kit')).status).toBe(404);
  });

  it('validates a folder (P15): the preview of what it would bring and ask, nothing installed', async () => {
    const rig = await makeRig();
    const origin = await makeBundle();
    const checked = await rig.call('POST', '/v1/bundles/validate', { path: origin });
    expect(checked.status).toBe(200);
    expect(checked.json).toMatchObject({
      valid: true,
      bundleId: 'review-kit',
      version: '1.0.0',
      sections: [{ name: 'workflows', items: [{ ref: 'review@1.0.0' }] }],
    });
    expect(checked.json.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(checked.json.permissions).toBeDefined();
    expect(await rig.composed.library.list()).toHaveLength(0);
    expect((await rig.call('GET', '/v1/bundles')).json.items).toEqual([]);
  });

  it('validates a bundle that is not valid as an answer (200, valid: false) with the reason and the path', async () => {
    const rig = await makeRig();
    const origin = await makeBundle([
      { name: 'roles', files: [{ path: 'roles/reviewer.yaml', text: 'id: reviewer\n' }] },
    ]);
    const checked = await rig.call('POST', '/v1/bundles/validate', { path: origin });
    expect(checked.status).toBe(200);
    expect(checked.json).toMatchObject({
      valid: false,
      bundleId: 'review-kit',
      reason: 'unknown_section',
    });
    expect(checked.json.message).toMatch(/roles/);
    const empty = await rig.call('POST', '/v1/bundles/validate', {
      path: await tempFolder('otroutes-empty-'),
    });
    expect(empty.json).toMatchObject({ valid: false, reason: 'manifest' });
    expect((await rig.call('POST', '/v1/bundles/validate', {})).status).toBe(400);
  });
});
