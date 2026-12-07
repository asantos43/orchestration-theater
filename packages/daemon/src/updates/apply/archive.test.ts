// SPDX-License-Identifier: MPL-2.0
import { lstat, mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDesktopArchive,
  buildTarGz,
  DESKTOP_EXE_NAME,
  type TarEntry,
} from '../desktop-fixture.js';
import { ArchiveError, extractTarGz, isInside } from './archive.js';

/**
 * The reader of the archive of the desktop app (Phase 13, P8): real files in a temporary folder, with
 * the tar built in memory. Symbolic links and the execute bit are POSIX things, so those cases are skipped
 * on Windows (the archive of the Windows app has neither).
 */
const posix = process.platform !== 'win32';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function work(
  entries: Buffer | readonly TarEntry[],
): Promise<{ archive: string; into: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'ot-archive-'));
  dirs.push(dir);
  const archive = join(dir, 'app.tar.gz');
  await writeFile(archive, Buffer.isBuffer(entries) ? entries : buildTarGz(entries));
  return { archive, into: join(dir, 'out') };
}

async function refused(entries: readonly TarEntry[], limits = {}): Promise<string> {
  const { archive, into } = await work(entries);
  try {
    await extractTarGz(archive, into, limits);
  } catch (error) {
    expect(error).toBeInstanceOf(ArchiveError);
    return (error as Error).message;
  }
  throw new Error('the archive was accepted');
}

describe('taking the app folder out of its archive', () => {
  it('writes the files and folders of the archive, and counts them', async () => {
    const { archive, into } = await work(buildDesktopArchive('v1'));
    const done = await extractTarGz(archive, into);
    expect(done.entries).toBe(5);
    expect(await readFile(join(into, 'resources', 'app.asar'), 'utf8')).toBe('app v1\n');
    expect(await readFile(join(into, DESKTOP_EXE_NAME), 'utf8')).toContain('v1');
    expect(done.bytes).toBeGreaterThan(0);
  });

  it.skipIf(!posix)('keeps the execute bit and a link that stays inside the folder', async () => {
    const { archive, into } = await work(buildDesktopArchive('v1'));
    await extractTarGz(archive, into);
    expect((await stat(join(into, DESKTOP_EXE_NAME))).mode & 0o111).not.toBe(0);
    expect((await lstat(join(into, 'resources', 'current'))).isSymbolicLink()).toBe(true);
    expect(await readlink(join(into, 'resources', 'current'))).toBe('app.asar');
  });

  it('reads a long name (the GNU header) and the file that follows it', async () => {
    const long = `${'d'.repeat(60)}/${'e'.repeat(60)}/file.txt`;
    const { archive, into } = await work([
      { name: '././@LongLink', type: 'longname', content: `${long}\0` },
      { name: 'short', content: 'long body' },
    ]);
    await extractTarGz(archive, into);
    expect(await readFile(join(into, ...long.split('/')), 'utf8')).toBe('long body');
  });

  it('a file larger than one block, and one that fills it exactly, come out whole', async () => {
    const big = Buffer.alloc(1500, 'x');
    const exact = Buffer.alloc(512, 'y');
    const { archive, into } = await work([
      { name: 'big.bin', content: big },
      { name: 'exact.bin', content: exact },
      { name: 'empty', content: '' },
    ]);
    await extractTarGz(archive, into);
    expect(await readFile(join(into, 'big.bin'))).toEqual(big);
    expect(await readFile(join(into, 'exact.bin'))).toEqual(exact);
    expect((await stat(join(into, 'empty'))).size).toBe(0);
  });

  it('refuses a name that goes out of the folder, is absolute or is not a path of it', async () => {
    expect(await refused([{ name: '../evil', content: 'x' }])).toMatch(/out of the folder/);
    expect(await refused([{ name: 'a/../../evil', content: 'x' }])).toMatch(/out of the folder/);
    expect(await refused([{ name: '/etc/evil', content: 'x' }])).toMatch(/absolute/);
    expect(await refused([{ name: 'C:evil', content: 'x' }])).toMatch(/absolute/);
    expect(await refused([{ name: 'a\\b', content: 'x' }])).toMatch(/not a path/);
  });

  it('refuses a link that points out of the folder, is absolute or is empty', async () => {
    for (const link of ['../outside', '/etc/passwd', 'a/../../b', '', 'C:\\x']) {
      expect(await refused([{ name: 'l', type: 'symlink', link }])).toMatch(/points out/);
    }
  });

  it('refuses a hard link, a device and every kind it does not know', async () => {
    expect(await refused([{ name: 'h', type: 'hardlink', link: 'x' }])).toMatch(/not accepted/);
    expect(await refused([{ name: 'd', type: 'device' }])).toMatch(/not accepted/);
  });

  it('never writes over a file that is already there', async () => {
    const { archive, into } = await work([
      { name: 'same', content: 'first' },
      { name: 'same', content: 'second' },
    ]);
    await expect(extractTarGz(archive, into)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(join(into, 'same'), 'utf8')).toBe('first');
  });

  it('stops at the limit of entries and at the limit of bytes', async () => {
    const files: TarEntry[] = [
      { name: 'a', content: 'x' },
      { name: 'b', content: 'x' },
      { name: 'c', content: 'x' },
    ];
    expect(await refused(files, { maxEntries: 2 })).toMatch(/too many entries/);
    expect(await refused([{ name: 'big', content: Buffer.alloc(100) }], { maxBytes: 50 })).toMatch(
      /larger than/,
    );
  });

  it('refuses a header that is damaged, and an archive that ends in the middle of a file', async () => {
    const good = buildTarGz([{ name: 'a', content: 'hello' }]);
    // Flip a byte of the name inside the gzip stream: re-make the tar and break its checksum.
    const tar = gunzipSync(good);
    const broken = Buffer.from(tar);
    broken[0] = (broken[0] ?? 0) ^ 0xff;
    const damaged = await work(gzipSync(broken));
    await expect(extractTarGz(damaged.archive, damaged.into)).rejects.toThrow(/damaged/);

    const cut = await work(gzipSync(tar.subarray(0, 512 + 2)));
    await expect(extractTarGz(cut.archive, cut.into)).rejects.toThrow(/middle of an entry/);
  });
});

describe('isInside', () => {
  it('says whether a path is the folder or under it, and not a folder that only starts with its name', () => {
    expect(isInside('/a/desktop', '/a/desktop')).toBe(true);
    expect(isInside('/a/desktop', '/a/desktop/x/y')).toBe(true);
    expect(isInside('/a/desktop', '/a/desktop-old/x')).toBe(false);
    expect(isInside('/a/desktop', '/a/other')).toBe(false);
    expect(isInside('/a/desktop', '/a/desktop/../other/ot')).toBe(false);
    expect(isInside('/a/desktop', '/a/desktop/x/../y')).toBe(true);
  });
});
