// SPDX-License-Identifier: MPL-2.0
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempFolders, tempFolder, workflowYaml } from './bundles.test-support.js';
import { DRAFT_SECTION_ORDER, sealDraft, writeDraft, type DraftFile } from './draft.js';
import { sha256Of } from './manifest.js';

/** Phase 11c, P15: the sealing of a draft written by an agent (the daemon writes `bundle.yaml`). */

afterEach(removeTempFolders);

const ALLOW = { allowPlugin: true } as const;

function draft(files: readonly DraftFile[]) {
  return { id: 'hello-kit', version: '1.0.0', description: 'Says hello.', files };
}

const WORKFLOW: DraftFile = {
  path: 'workflows/hello.yaml',
  content: workflowYaml('hello', '1.0.0'),
};

describe('sealDraft', () => {
  it('writes a bundle.yaml that lists the files with their SHA-256, and its hash', () => {
    const sealed = sealDraft(draft([WORKFLOW]), ALLOW);
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    expect(sealed.manifest).toContain('id: "hello-kit"');
    expect(sealed.manifest).toContain('workflows/hello.yaml');
    expect(sealed.manifest).toContain(
      sha256Of(new TextEncoder().encode(WORKFLOW.content)).replace('sha256:', ''),
    );
    expect(sealed.hash).toBe(sha256Of(new TextEncoder().encode(sealed.manifest)));
    expect(sealed.plugin).toBe(false);
    expect(sealed.files.map((file) => file.path)).toEqual(['workflows/hello.yaml']);
  });

  it('orders the sections as the installer registers them, and an unknown one last', () => {
    const sealed = sealDraft(
      draft([
        { path: 'zeta/x.md', content: 'x' },
        { path: 'plugins/p/plugin.yaml', content: 'p' },
        { path: 'docs/a.md', content: 'a' },
        WORKFLOW,
      ]),
      ALLOW,
    );
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    expect(sealed.files.map((file) => file.path)).toEqual([
      'workflows/hello.yaml',
      'docs/a.md',
      'plugins/p/plugin.yaml',
      'zeta/x.md',
    ]);
    expect(sealed.plugin).toBe(true);
    expect(DRAFT_SECTION_ORDER[0]).toBe('workflows');
  });

  it('is deterministic: the same draft has the same hash', () => {
    const a = sealDraft(draft([WORKFLOW]), ALLOW);
    const b = sealDraft(draft([WORKFLOW]), ALLOW);
    expect(a.ok && b.ok && a.hash === b.hash).toBe(true);
  });

  const refused: readonly [string, readonly DraftFile[], string][] = [
    ['an empty list', [], ''],
    ['bundle.yaml among the files', [{ path: 'bundle.yaml', content: 'x' }], 'bundle.yaml'],
    ['a signature', [{ path: 'bundle.yaml.sig', content: 'x' }], 'bundle.yaml.sig'],
    ['a path that leaves the folder', [{ path: '../x/a.md', content: 'x' }], '../x/a.md'],
    ['an absolute path', [{ path: '/etc/a.md', content: 'x' }], '/etc/a.md'],
    ['a backslash path', [{ path: 'docs\\a.md', content: 'x' }], 'docs\\a.md'],
    ['a file at the root', [{ path: 'README.md', content: 'x' }], 'README.md'],
    [
      'the same path twice',
      [
        { path: 'docs/a.md', content: 'x' },
        { path: 'docs/a.md', content: 'y' },
      ],
      'docs/a.md',
    ],
    ['a section that is a header key', [{ path: 'id/a.md', content: 'x' }], 'id/a.md'],
    ['a section name that is not a name', [{ path: 'Docs/a.md', content: 'x' }], 'Docs/a.md'],
  ];
  it.each(refused)('refuses %s, with the path', (_name, files, path) => {
    const sealed = sealDraft(draft(files), ALLOW);
    expect(sealed.ok).toBe(false);
    if (sealed.ok) return;
    expect(sealed.path).toBe(path);
    expect(sealed.message.length).toBeGreaterThan(0);
  });

  it('with allowPlugin false refuses any file of plugins/, and accepts the rest', () => {
    const plugin: DraftFile = { path: 'plugins/p/server.js', content: '//' };
    const off = sealDraft(draft([WORKFLOW, plugin]), { allowPlugin: false });
    expect(off).toMatchObject({ ok: false, path: 'plugins/p/server.js' });
    expect(sealDraft(draft([WORKFLOW]), { allowPlugin: false }).ok).toBe(true);
  });
});

describe('writeDraft', () => {
  it('writes bundle.yaml and every file with its folders', async () => {
    const sealed = sealDraft(
      draft([WORKFLOW, { path: 'docs/deep/a.md', content: '# a\n' }]),
      ALLOW,
    );
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    const dir = join(await tempFolder('otdraft-'), 'out');
    await writeDraft(dir, sealed);
    expect(await readFile(join(dir, 'bundle.yaml'), 'utf8')).toBe(sealed.manifest);
    expect(await readFile(join(dir, 'docs', 'deep', 'a.md'), 'utf8')).toBe('# a\n');
    expect(await readFile(join(dir, 'workflows', 'hello.yaml'), 'utf8')).toBe(WORKFLOW.content);
  });
});
