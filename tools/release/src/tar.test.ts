// SPDX-License-Identifier: MPL-2.0
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractTarGz } from '@otheater/daemon/updates/apply/archive';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkEntryName,
  checkLinkTarget,
  collectEntries,
  compareNames,
  TarError,
  writeTarGz,
} from './tar.js';

const posix = process.platform !== 'win32';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'ot-release-tar-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function put(root: string, name: string, text: string, mode?: number): Promise<void> {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  if (mode !== undefined) await chmod(file, mode);
}

describe('tar.gz of the desktop app', () => {
  it('writes the entries of a folder and the extractor of the daemon takes them out as they were', async () => {
    const source = path.join(dir, 'source');
    await put(source, 'otheater', 'binary', 0o755);
    await put(source, 'resources/app.asar', 'asar bytes');
    await put(source, 'locales/pt-BR.pak', 'pak');
    await mkdir(path.join(source, 'empty'), { recursive: true });
    const long = `${'long-folder-'.repeat(12)}/${'file-name-'.repeat(8)}.txt`;
    await put(source, long, 'a long name goes in a pax header');
    await put(source, 'não-ascii/açaí.txt', 'utf8 names go in a pax header too');
    if (posix) await symlink('resources/app.asar', path.join(source, 'app-link'));

    const out = path.join(dir, 'app.tar.gz');
    const written = await writeTarGz(await collectEntries(source), out);
    expect(written.bytes).toBe((await stat(out)).size);
    expect(written.sha256).toMatch(/^[0-9a-f]{64}$/);

    const target = path.join(dir, 'target');
    const result = await extractTarGz(out, target);
    expect(result.entries).toBe(written.entries);
    expect(await readFile(path.join(target, 'resources/app.asar'), 'utf8')).toBe('asar bytes');
    expect(await readFile(path.join(target, long), 'utf8')).toBe(
      'a long name goes in a pax header',
    );
    expect(await readFile(path.join(target, 'não-ascii/açaí.txt'), 'utf8')).toBe(
      'utf8 names go in a pax header too',
    );
    expect((await stat(path.join(target, 'empty'))).isDirectory()).toBe(true);
    if (posix) {
      expect((await stat(path.join(target, 'otheater'))).mode & 0o111).not.toBe(0);
      expect((await stat(path.join(target, 'resources/app.asar'))).mode & 0o111).toBe(0);
      expect(await readlink(path.join(target, 'app-link'))).toBe('resources/app.asar');
    }
  });

  it('writes the same bytes for the same folder', async () => {
    const source = path.join(dir, 'source');
    await put(source, 'b.txt', 'two');
    await put(source, 'a.txt', 'one');
    await put(source, 'sub/c.txt', 'three');
    const first = await writeTarGz(await collectEntries(source), path.join(dir, 'one.tar.gz'));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await writeFile(path.join(source, 'a.txt'), 'one');
    const second = await writeTarGz(await collectEntries(source), path.join(dir, 'two.tar.gz'));
    expect(second.sha256).toBe(first.sha256);
  });

  it('sorts the entries by their bytes, whatever the locale', async () => {
    const source = path.join(dir, 'source');
    await put(source, 'b', '');
    // Not `B`: Windows and macOS keep `b` and `B` as one file.
    await put(source, 'Z', '');
    await put(source, 'a/z', '');
    await put(source, 'a.txt', '');
    const names = (await collectEntries(source)).map((entry) => entry.name);
    expect(names).toEqual(['Z', 'a', 'a.txt', 'a/z', 'b']);
    expect(compareNames('Z', 'a')).toBeLessThan(0);
  });

  it('takes the bytes of an entry that is not a file on disk', async () => {
    const out = path.join(dir, 'memory.tar.gz');
    const bytes = Buffer.from('notices of the app');
    await writeTarGz(
      [{ kind: 'file', name: 'NOTICES.md', executable: false, source: bytes, size: bytes.length }],
      out,
    );
    await extractTarGz(out, path.join(dir, 'target'));
    expect(await readFile(path.join(dir, 'target', 'NOTICES.md'), 'utf8')).toBe(
      'notices of the app',
    );
  });

  it.skipIf(!posix)(
    'refuses a link that goes up or is absolute, as the extractor would',
    async () => {
      const source = path.join(dir, 'source');
      await mkdir(source);
      await symlink('../outside', path.join(source, 'up'));
      await expect(collectEntries(source)).rejects.toBeInstanceOf(TarError);
      await rm(path.join(source, 'up'));
      await symlink('/etc/passwd', path.join(source, 'absolute'));
      await expect(collectEntries(source)).rejects.toBeInstanceOf(TarError);
    },
  );

  it.skipIf(!posix)('refuses a name with a backslash', async () => {
    const source = path.join(dir, 'source');
    await put(source, 'a\\b', 'x');
    await expect(collectEntries(source)).rejects.toBeInstanceOf(TarError);
  });

  it('checks the names and the link targets the way the extractor does', () => {
    for (const name of ['', '/abs', 'C:/x', 'a/../b', '../b', 'a\\b', 'a\0b']) {
      expect(() => {
        checkEntryName(name);
      }, name).toThrow(TarError);
    }
    expect(() => {
      checkEntryName('a/b/c.txt');
    }).not.toThrow();
    for (const target of ['', '/abs', 'C:/x', '../x', 'a/../b', 'a\\b']) {
      expect(() => {
        checkLinkTarget('link', target);
      }, target).toThrow(TarError);
    }
    expect(() => {
      checkLinkTarget('link', 'Versions/A/Electron');
    }).not.toThrow();
  });

  it('refuses a name twice, a file that changes size and a file that is too large', async () => {
    const file = path.join(dir, 'f');
    await writeFile(file, 'four');
    const out = path.join(dir, 'x.tar.gz');
    const entry = { kind: 'file', name: 'f', executable: false, source: file, size: 4 } as const;
    await expect(writeTarGz([entry, entry], out)).rejects.toBeInstanceOf(TarError);
    await expect(writeTarGz([{ ...entry, size: 9 }], out)).rejects.toBeInstanceOf(TarError);
    await expect(writeTarGz([{ ...entry, size: 2 }], out)).rejects.toBeInstanceOf(TarError);
    await expect(writeTarGz([{ ...entry, size: 2 ** 34 }], out)).rejects.toBeInstanceOf(TarError);
  });
});
