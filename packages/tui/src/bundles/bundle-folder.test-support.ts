// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * A bundle folder made in the test (P14 of Phase 11c): `bundle.yaml` with the SHA-256 of each
 * file, and the workflow files it lists. It follows the format the daemon reads (P5), with no
 * signature, so the daemon asks the one who installs it to approve an unsigned bundle. The daemon
 * does not export its own helper, and these tests only reach it through the API, so the format is
 * written here. Nothing real: a temporary folder, nothing signed, nothing read from the machine.
 */

/** A sound workflow document as YAML text (JSON is YAML): read the issue, ask, comment, end. */
export function workflowText(id: string, version: string): string {
  return `${JSON.stringify(
    {
      id,
      version,
      engine: '>=1 <2',
      description: `The workflow ${id} of a test bundle`,
      inputs: { strict: { type: 'boolean', default: false } },
      nodes: {
        read: { step: 'fetch_issue' },
        ask: { step: 'approval', params: { prompt: 'Comment?' } },
        answer: { step: 'comment', params: { target: 'issue', body: 'Thanks' } },
      },
      edges: [
        'read -> ask when output.state == "open"',
        'read -> done',
        'ask -> answer when output.approved',
        'ask -> cancelled',
        'answer -> done',
      ],
    },
    null,
    2,
  )}\n`;
}

/** The made-up id a test bundle uses and the workflow it brings. */
export interface TestBundle {
  readonly id: string;
  readonly version: string;
  /** The workflow it brings: its id and version (the ref is `workflowId@workflowVersion`). */
  readonly workflowId: string;
  readonly workflowVersion: string;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A new temporary folder to hold bundle folders. */
export function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'otheater-tui-bundle-'));
}

export function removeRoot(root: string): Promise<void> {
  return rm(root, { recursive: true, force: true });
}

/** Writes (or overwrites) the bundle folder `root`, unsigned, with one workflow. */
export async function writeTestBundle(root: string, bundle: TestBundle): Promise<void> {
  const path = `workflows/${bundle.workflowId}.yaml`;
  const text = workflowText(bundle.workflowId, bundle.workflowVersion);
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
  const manifest = [
    'manifest_version: 1',
    `id: ${JSON.stringify(bundle.id)}`,
    `version: ${JSON.stringify(bundle.version)}`,
    `description: ${JSON.stringify('A bundle made by a test of the TUI')}`,
    'workflows:',
    `  - path: ${JSON.stringify(path)}`,
    `    sha256: ${JSON.stringify(sha256Hex(text))}`,
    '',
  ].join('\n');
  await writeFile(join(root, 'bundle.yaml'), manifest);
}
