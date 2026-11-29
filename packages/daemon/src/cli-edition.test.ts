// SPDX-License-Identifier: MPL-2.0
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main, type CliDeps } from './cli.js';
import { makeTempDataDir } from './test-helpers.js';

/** The name of the edition in the CLI and what the CLI hands the TUI (Phase 11c, P12). */

const EDITION = [
  'id: acme',
  'name:',
  '  en: Acme Orchestrator',
  '  pt-BR: Orquestrador Acme',
  'short_name: acme',
  'colors:',
  '  primary: "#ff8800"',
  '',
].join('\n');

async function ot(
  argv: readonly string[],
  home: string,
  extra: Partial<CliDeps> = {},
): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    env: {},
    platform: 'linux',
    homedir: home,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    systemLocale: 'en',
    version: '1.2.3',
    ...extra,
  });
  return { code, out, err };
}

describe('ot with an edition', () => {
  it('prints the name of the edition with the version', async () => {
    const tmp = await makeTempDataDir();
    try {
      await writeFile(join(tmp.dir, 'edition.yaml'), EDITION);
      const result = await ot(['--version', '--data-dir', tmp.dir], tmp.dir);
      expect(result).toMatchObject({ code: 0, out: ['Acme Orchestrator (OTheater 1.2.3)'] });
    } finally {
      await tmp.dispose();
    }
  });

  it('says the name in the language of the CLI', async () => {
    const tmp = await makeTempDataDir();
    try {
      await writeFile(join(tmp.dir, 'edition.yaml'), EDITION);
      const result = await ot(['--version', '--data-dir', tmp.dir], tmp.dir, {
        systemLocale: 'pt_BR.UTF-8',
      });
      expect(result.out).toEqual(['Orquestrador Acme (OTheater 1.2.3)']);
    } finally {
      await tmp.dispose();
    }
  });

  it('opens the help with the edition, and keeps what OTheater is', async () => {
    const tmp = await makeTempDataDir();
    try {
      await writeFile(join(tmp.dir, 'edition.yaml'), EDITION);
      const result = await ot(['--help', '--data-dir', tmp.dir], tmp.dir);
      const text = result.out.join('\n');
      expect(result.code).toBe(0);
      expect(text).toMatch(/^Acme Orchestrator: an edition of OTheater\./);
      expect(text).toMatch(/^OTheater: [\s\S]*^Usage:/m);

      const pt = await ot(['--help', '--data-dir', tmp.dir], tmp.dir, {
        systemLocale: 'pt_BR.UTF-8',
      });
      expect(pt.out.join('\n')).toMatch(/^Orquestrador Acme: uma edição do OTheater\./);
    } finally {
      await tmp.dispose();
    }
  });

  it('leaves the stock output when there is no edition, when it is off or when it is invalid', async () => {
    const tmp = await makeTempDataDir();
    try {
      const flags = ['--version', '--data-dir', tmp.dir];
      expect((await ot(flags, tmp.dir)).out).toEqual(['1.2.3']);

      await writeFile(join(tmp.dir, 'edition.yaml'), EDITION.replace('short_name: acme\n', ''));
      expect((await ot(flags, tmp.dir)).out).toEqual(['1.2.3']);
      const help = await ot(['--help', '--data-dir', tmp.dir], tmp.dir);
      expect(help.out.join('\n')).toMatch(/^OTheater: /);

      await writeFile(join(tmp.dir, 'edition.yaml'), EDITION);
      await writeFile(join(tmp.dir, 'config.yaml'), 'edition:\n  file: off\n');
      expect((await ot(flags, tmp.dir)).out).toEqual(['1.2.3']);
    } finally {
      await tmp.dispose();
    }
  });

  it('hands the brand to the launcher of the TUI, and nothing without an edition', async () => {
    const tmp = await makeTempDataDir();
    try {
      const runs: Parameters<NonNullable<CliDeps['launchTui']>>[0][] = [];
      const launchTui: NonNullable<CliDeps['launchTui']> = (run) => {
        runs.push(run);
        return Promise.resolve(0);
      };
      const args = ['tui', '--data-dir', tmp.dir];
      await ot(args, tmp.dir, { interactive: true, launchTui });
      expect(runs[0]?.edition).toBeUndefined();

      await writeFile(join(tmp.dir, 'edition.yaml'), EDITION);
      await ot(args, tmp.dir, { interactive: true, launchTui });
      expect(runs[1]?.edition).toEqual({
        id: 'acme',
        name: { en: 'Acme Orchestrator', 'pt-BR': 'Orquestrador Acme' },
        shortName: 'acme',
        colors: { primary: '#ff8800', accent: undefined },
      });
    } finally {
      await tmp.dispose();
    }
  });
});
