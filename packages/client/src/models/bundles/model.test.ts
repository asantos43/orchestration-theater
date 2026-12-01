// SPDX-License-Identifier: MPL-2.0
import type { ApiBundlePreview, ApiInstalledBundle, ApiPlugin } from '@otheater/protocol';
import { describe, expect, it } from 'vitest';
import {
  ITEMS_SHOWN,
  approvalOf,
  changeRows,
  bundlesDetailRows as detailRows,
  diffSections,
  installedKey,
  originText,
  permissionRows,
  pluginsOf,
  pluginsToTurnOff,
  pluginsToTurnOn,
  previewRows,
  projectStateOf,
  signatureText,
  type Translate,
} from './model.js';

/** A `t` that shows the key and the options, so a test reads what was asked for. */
const t: Translate = (key, options) => {
  const params = Object.entries(options ?? {})
    .filter(([name]) => name !== 'defaultValue')
    .map(([name, value]) => `${name}=${String(value)}`)
    .join(' ');
  return params === '' ? key : `${key} ${params}`;
};

const HASH = `sha256:${'a'.repeat(64)}`;
const OTHER_HASH = `sha256:${'b'.repeat(64)}`;

function bundle(overrides: Partial<ApiInstalledBundle> = {}): ApiInstalledBundle {
  return {
    id: 'acme',
    version: '1.0.0',
    hash: HASH,
    origin: { kind: 'file', path: '/bundles/acme' },
    sections: { workflows: ['review@1.0.0'] },
    enabled: true,
    signature: 'absent',
    signer: null,
    confirmedUnsigned: true,
    permissions: [],
    installedAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function preview(overrides: Partial<ApiBundlePreview> = {}): ApiBundlePreview {
  return {
    bundleId: 'acme',
    version: '1.1.0',
    description: 'The tools of Acme',
    requires: null,
    origin: { kind: 'file', path: '/bundles/acme' },
    hash: OTHER_HASH,
    sections: [
      {
        name: 'workflows',
        items: [{ ref: 'review@1.1.0', path: 'workflows/review.yaml', description: 'Review' }],
      },
    ],
    permissions: { tools: [], plugins: [], effects: [], publicWrites: [] },
    newPermissions: [],
    previousVersion: null,
    signature: { state: 'verified', signer: 'acme-key', detail: '' },
    outcome: { kind: 'ready', confirm: [] },
    ...overrides,
  };
}

function plugin(id: string, projects: ApiPlugin['projects'] = [], problem: string | null = null) {
  return {
    id,
    version: '1.0.0',
    origin: `bundle:acme`,
    description: null,
    manifestHash: 'c'.repeat(64),
    problem,
    projects,
  } as ApiPlugin;
}

describe('originText', () => {
  it('writes the origin the way the Producer typed it, so an update reads it back', () => {
    expect(originText({ kind: 'file', path: '/bundles/acme' })).toBe('/bundles/acme');
    expect(
      originText({
        kind: 'git',
        url: 'https://example.test/acme.git',
        ref: 'v1',
        commit: 'f'.repeat(40),
      }),
    ).toBe('git:https://example.test/acme.git#v1');
  });
});

describe('pluginsOf', () => {
  it('reads the refs of the plugins section as id and version, and skips what is not a ref', () => {
    const found = pluginsOf(
      bundle({ sections: { plugins: ['notes@1.0.0', 'weather@2.1.0-beta@x', 'broken', '@1'] } }),
    );
    expect(found).toEqual([
      { id: 'notes', version: '1.0.0' },
      { id: 'weather@2.1.0-beta', version: 'x' },
    ]);
    expect(pluginsOf(bundle())).toEqual([]);
  });
});

describe('projectStateOf', () => {
  const withPlugins = bundle({ sections: { plugins: ['notes@1.0.0', 'weather@1.0.0'] } });

  it('is none when the bundle brought no plugin', () => {
    expect(projectStateOf(bundle(), [], 'P1')).toBe('none');
  });

  it('is on when all of its plugins are on, partial when some are, off when none is', () => {
    const on = [{ project: 'P1', state: 'active' as const }];
    expect(projectStateOf(withPlugins, [plugin('notes', on), plugin('weather', on)], 'P1')).toBe(
      'on',
    );
    expect(projectStateOf(withPlugins, [plugin('notes', on), plugin('weather')], 'P1')).toBe(
      'partial',
    );
    expect(projectStateOf(withPlugins, [plugin('notes'), plugin('weather')], 'P1')).toBe('off');
    expect(
      projectStateOf(withPlugins, [plugin('notes', on), plugin('weather', on)], undefined),
    ).toBe('off');
  });

  it('is needs_approval when a manifest changed, and broken when a plugin is gone or unusable', () => {
    const stale = [{ project: 'P1', state: 'needs_approval' as const }];
    expect(projectStateOf(withPlugins, [plugin('notes', stale), plugin('weather')], 'P1')).toBe(
      'needs_approval',
    );
    expect(projectStateOf(withPlugins, [plugin('notes')], 'P1')).toBe('broken');
    expect(
      projectStateOf(withPlugins, [plugin('notes'), plugin('weather', [], 'no yaml')], 'P1'),
    ).toBe('broken');
  });
});

describe('what turning the plugins on and off touches', () => {
  const withPlugins = bundle({ sections: { plugins: ['notes@1.0.0', 'weather@1.0.0'] } });
  const on = [{ project: 'P1', state: 'active' as const }];
  const list = [plugin('notes', on), plugin('weather'), plugin('other')];

  it('turns on only the plugins of the bundle that are not on in the project', () => {
    expect(pluginsToTurnOn(withPlugins, list, 'P1').map((p) => p.id)).toEqual(['weather']);
    expect(pluginsToTurnOn(withPlugins, list, 'P2').map((p) => p.id)).toEqual(['notes', 'weather']);
  });

  it('turns off only the plugins of the bundle that have a state in the project', () => {
    expect(pluginsToTurnOff(withPlugins, list, 'P1').map((p) => p.id)).toEqual(['notes']);
    expect(pluginsToTurnOff(withPlugins, list, 'P2')).toEqual([]);
  });
});

describe('approvalOf', () => {
  it('is Enter for a clean preview, a typed y when the daemon asks to confirm, and nothing when refused', () => {
    expect(approvalOf(preview())).toBe('enter');
    expect(approvalOf(preview({ outcome: { kind: 'ready', confirm: ['unsigned'] } }))).toBe('yes');
    expect(approvalOf(preview({ outcome: { kind: 'ready', confirm: ['new_permissions'] } }))).toBe(
      'yes',
    );
    expect(
      approvalOf(preview({ outcome: { kind: 'refused', reason: 'not_signed', detail: 'x' } })),
    ).toBe('refused');
  });
});

describe('permissionRows', () => {
  it('adds up one row per kind that is not empty, and says when it asks for nothing', () => {
    expect(permissionRows(preview(), t).map((row) => row.text)).toEqual([
      'bundles.permission.none',
    ]);
    const rows = permissionRows(
      preview({
        permissions: {
          tools: ['shell'],
          plugins: [],
          effects: ['network'],
          publicWrites: ['git push'],
        },
      }),
      t,
    );
    expect(rows.map((row) => row.text)).toEqual([
      'bundles.permission.tools list=shell',
      'bundles.permission.effects list=network',
      'bundles.permission.publicWrites list=git push',
    ]);
    expect(rows.at(-1)?.tone).toBe('warn');
  });
});

describe('previewRows', () => {
  it('shows what it is, where it comes from and how its signature checked, permissions before the items', () => {
    const texts = previewRows(preview(), t).map((row) => row.text);
    expect(texts[0]).toBe('bundles.preview.title id=acme version=1.1.0');
    expect(texts).toContain('The tools of Acme');
    expect(texts).toContain('bundles.preview.origin origin=/bundles/acme');
    expect(texts).toContain(
      'bundles.preview.signatureBy state=bundles.signature.verified signer=acme-key',
    );
    const permissions = texts.indexOf('bundles.preview.permissions');
    const section = texts.findIndex((text) => text.startsWith('bundles.preview.section'));
    expect(permissions).toBeGreaterThan(0);
    expect(section).toBeGreaterThan(permissions);
    expect(texts[section + 1]).toBe('  review@1.1.0  Review');
  });

  it('shows the short hash of the manifest of a plugin beside its ref, and nothing for an item without one (P16c)', () => {
    const hash = 'ab12cd34ef56'.repeat(5) + 'abcd';
    const texts = previewRows(
      preview({
        sections: [
          {
            name: 'plugins',
            items: [
              {
                ref: 'notes@1.0.0',
                path: 'plugins/notes',
                description: 'Notes',
                manifestHash: hash,
              },
              { ref: 'plain@1.0.0', path: 'plugins/plain', description: null },
            ],
          },
        ],
      }),
      t,
    ).map((row) => row.text);
    expect(texts).toContain('  notes@1.0.0  bundles.preview.manifestHash hash=ab12cd34ef56  Notes');
    expect(texts).toContain('  plain@1.0.0');
  });

  it('shows the ceiling and the extends of a role, a new one at read too (P17c)', () => {
    const texts = previewRows(
      preview({
        sections: [
          {
            name: 'roles',
            items: [
              {
                ref: 'acme/doer',
                path: 'roles/doer.yaml',
                description: 'Doer',
                maxEffect: 'read',
                extends: 'actor',
              },
              {
                ref: 'acme/plain',
                path: 'roles/plain.yaml',
                description: null,
                maxEffect: 'read',
                extends: null,
              },
              { ref: 'acme/old', path: 'roles/old.yaml', description: null },
            ],
          },
        ],
      }),
      t,
    ).map((row) => row.text);
    expect(texts).toContain('  acme/doer  Doer  bundles.preview.role effect=read parent=actor');
    expect(texts).toContain('  acme/plain  bundles.preview.roleNew effect=read');
    expect(texts).toContain('  acme/old');
  });

  it('shows the whole hash with full, a number of characters with a number, and no hash with off (P16d)', () => {
    const hash = 'ab12cd34ef56'.repeat(5) + 'abcd';
    const withHash = preview({
      sections: [
        {
          name: 'plugins',
          items: [
            { ref: 'notes@1.0.0', path: 'plugins/notes', description: 'Notes', manifestHash: hash },
            { ref: 'plain@1.0.0', path: 'plugins/plain', description: null },
          ],
        },
      ],
    });
    const rows = (mode: Parameters<typeof previewRows>[2]): string[] =>
      previewRows(withHash, t, mode).map((row) => row.text);
    expect(rows('full')).toContain(
      `  notes@1.0.0  bundles.preview.manifestHash hash=${hash}  Notes`,
    );
    expect(rows(10)).toContain(
      '  notes@1.0.0  bundles.preview.manifestHash hash=ab12cd34ef  Notes',
    );
    // `off`: the row is the ref and the description, with no gap where the hash was.
    expect(rows('off')).toContain('  notes@1.0.0  Notes');
    expect(rows('off').join('\n')).not.toContain('manifestHash');
    expect(rows('off')).toContain('  plain@1.0.0');
  });

  it('says what replaces what, what is new and why the approval is not a formality', () => {
    const texts = previewRows(
      preview({
        previousVersion: '1.0.0',
        requires: '0.9.0',
        newPermissions: ['tool:shell'],
        signature: { state: 'absent', signer: null, detail: 'no signature file' },
        outcome: { kind: 'ready', confirm: ['unsigned', 'new_permissions'] },
      }),
      t,
    ).map((row) => row.text);
    expect(texts).toContain('bundles.preview.replaces version=1.0.0');
    expect(texts).toContain('bundles.preview.requires version=0.9.0');
    expect(texts).toContain('bundles.preview.newPermissions list=tool:shell');
    expect(texts).toContain('  no signature file');
    expect(texts).toContain('bundles.confirm.unsigned');
    expect(texts).toContain('bundles.confirm.new_permissions');
  });

  it('ends a refused bundle with the reason and keeps the detail', () => {
    const rows = previewRows(
      preview({ outcome: { kind: 'refused', reason: 'invalid', detail: 'sections.mcp: unknown' } }),
      t,
    );
    const refused = rows.find((row) => row.text.startsWith('bundles.preview.refused'));
    expect(refused?.tone).toBe('error');
    expect(refused?.text).toContain('reason=bundles.refused.invalid');
    expect(refused?.text).toContain('detail=sections.mcp: unknown');
  });

  it('cuts a long section after ITEMS_SHOWN items and counts the rest', () => {
    const items = Array.from({ length: ITEMS_SHOWN + 3 }, (_, index) => ({
      ref: `wf${String(index)}@1.0.0`,
      path: `workflows/wf${String(index)}.yaml`,
      description: null,
    }));
    const texts = previewRows(preview({ sections: [{ name: 'workflows', items }] }), t).map(
      (row) => row.text,
    );
    expect(texts.filter((text) => text.startsWith('  wf'))).toHaveLength(ITEMS_SHOWN);
    expect(texts.at(-1)).toBe('bundles.preview.more n=3');
  });

  it('cleans what the bundle says: no escape sequence, control character or line break reaches the screen', () => {
    const rows = previewRows(
      preview({
        bundleId: 'ev\u001b[31mil',
        description: 'line one\nline two\u0007',
        sections: [
          {
            name: 'work\u001b]0;x\u0007flows',
            items: [{ ref: 'a\u001b[2Jb@1', path: 'p', description: 'd\rx' }],
          },
        ],
      }),
      t,
    );
    for (const row of rows) {
      const codes = Array.from(row.text, (char) => char.charCodeAt(0));
      expect(codes.filter((code) => code < 32 || (code >= 127 && code < 160))).toEqual([]);
    }
    expect(rows[0]?.text).toContain('id=evil');
  });
});

describe('signatureText', () => {
  it('names the signer only when the signature has one', () => {
    expect(signatureText('absent', null, t)).toBe(
      'bundles.preview.signature state=bundles.signature.absent',
    );
    expect(signatureText('verified', 'k', t)).toBe(
      'bundles.preview.signatureBy state=bundles.signature.verified signer=k',
    );
  });
});

describe('the diff of an update', () => {
  const installed = bundle({
    sections: { workflows: ['review@1.0.0', 'ship@1.0.0'], plugins: ['notes@1.0.0'] },
  });
  const next = preview({
    sections: [
      {
        name: 'workflows',
        items: [
          { ref: 'review@1.1.0', path: 'a', description: null },
          { ref: 'ship@1.0.0', path: 'b', description: null },
        ],
      },
      { name: 'plugins', items: [{ ref: 'notes@1.0.0', path: 'c', description: null }] },
    ],
  });

  it('lists what comes, what goes and how many stay, by section', () => {
    expect(diffSections(installed, next)).toEqual([
      { section: 'plugins', added: [], removed: [], kept: 1 },
      { section: 'workflows', added: ['review@1.1.0'], removed: ['review@1.0.0'], kept: 1 },
    ]);
  });

  it('draws the versions, + and - rows, the sections that did not change and the permissions', () => {
    const texts = changeRows(installed, next, t).map((row) => row.text);
    expect(texts[0]).toBe('bundles.update.title id=acme from=1.0.0 to=1.1.0');
    expect(texts).toContain('bundles.update.unchanged name=plugins n=1');
    expect(texts).toContain('bundles.update.section name=workflows');
    expect(texts).toContain('  + review@1.1.0');
    expect(texts).toContain('  - review@1.0.0');
    expect(texts).toContain('bundles.update.kept n=1');
    expect(texts.at(-1)).toBe('bundles.update.noNewPermissions');
  });

  it('says nothing changes when the hash is the one installed', () => {
    const same = preview({ hash: HASH });
    expect(changeRows(installed, same, t).map((row) => row.text)).toEqual([
      'bundles.update.title id=acme from=1.0.0 to=1.1.0',
      'bundles.update.same',
    ]);
  });
});

describe('installedKey', () => {
  it('names the text of each status the daemon answers', () => {
    const result = (status: 'preview' | 'installed' | 'updated' | 'unchanged') => ({
      status,
      preview: preview(),
      saved: [],
    });
    expect(installedKey(result('installed'))).toBe('bundles.result.installed');
    expect(installedKey(result('updated'))).toBe('bundles.result.updated');
    expect(installedKey(result('unchanged'))).toBe('bundles.result.unchanged');
    expect(installedKey(result('preview'))).toBe('bundles.result.previewOnly');
  });
});

describe('detailRows', () => {
  it('says where the bundle came from, its signature, hash, permissions, sections and state', () => {
    const rows = detailRows(
      bundle({ permissions: ['tool:shell'], sections: { workflows: ['a@1', 'b@1'] } }),
      'none',
      undefined,
      undefined,
      t,
    );
    const texts = rows.map((row) => row.text);
    expect(texts).toContain('bundles.detail.origin origin=/bundles/acme');
    expect(texts).toContain('bundles.detail.confirmedUnsigned');
    expect(texts).toContain(`bundles.detail.hash hash=${HASH}`);
    expect(texts).toContain('bundles.detail.permissions list=tool:shell');
    expect(texts).toContain('bundles.detail.section name=workflows list=a@1, b@1');
    expect(texts.at(-1)).toBe('bundles.projectState.none project=');
  });

  it('asks for a project when there are plugins to turn on and none is selected', () => {
    const rows = detailRows(bundle(), 'off', undefined, undefined, t);
    expect(rows.at(-1)?.text).toBe('bundles.detail.noProject');
    const inProject = detailRows(bundle(), 'on', 'P1', 'Alpha', t);
    expect(inProject.at(-1)).toMatchObject({
      tone: 'ok',
      text: 'bundles.projectState.on project=Alpha',
    });
  });
});
