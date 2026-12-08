// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

/**
 * A gzipped tar made in memory, for the tests of the desktop app in an update (Phase 13, P8): what the
 * release carries as `otheater-desktop-<version>-<platform>.tar.gz`, without the network and without a
 * `tar` program. Tests only.
 */

export interface TarEntry {
  readonly name: string;
  /** `file` (default), `dir`, `symlink`, `hardlink`, `device` or `longname` (a GNU `L` header: the body is the name of the next entry). */
  readonly type?: 'file' | 'dir' | 'symlink' | 'hardlink' | 'device' | 'longname';
  readonly content?: string | Buffer;
  /** The target of a link. */
  readonly link?: string;
  readonly mode?: number;
}

const TYPEFLAG = {
  file: '0',
  dir: '5',
  symlink: '2',
  hardlink: '1',
  device: '3',
  longname: 'L',
} as const;

function field(value: string, length: number): Buffer {
  const out = Buffer.alloc(length);
  out.write(value, 0, Math.min(length, Buffer.byteLength(value)), 'utf8');
  return out;
}

function octal(value: number, length: number): Buffer {
  return field(`${value.toString(8).padStart(length - 1, '0')}\0`, length);
}

function header(entry: TarEntry, size: number): Buffer {
  const block = Buffer.alloc(512);
  const kind = entry.type ?? 'file';
  field(entry.name, 100).copy(block, 0);
  octal(entry.mode ?? (kind === 'dir' ? 0o755 : 0o644), 8).copy(block, 100);
  octal(0, 8).copy(block, 108);
  octal(0, 8).copy(block, 116);
  octal(size, 12).copy(block, 124);
  octal(0, 12).copy(block, 136);
  block.fill(0x20, 148, 156);
  block.write(TYPEFLAG[kind], 156, 'latin1');
  field(entry.link ?? '', 100).copy(block, 157);
  block.write('ustar\0', 257, 'latin1');
  block.write('00', 263, 'latin1');
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return block;
}

/** The tar (no compression) of `entries`. */
export function buildTar(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const content =
      entry.content === undefined
        ? Buffer.alloc(0)
        : Buffer.isBuffer(entry.content)
          ? entry.content
          : Buffer.from(entry.content);
    const kind = entry.type ?? 'file';
    const size = kind === 'file' || kind === 'longname' ? content.length : 0;
    parts.push(header(entry, size));
    if (size > 0) {
      parts.push(content, Buffer.alloc((512 - (size % 512)) % 512));
    }
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

/** The `.tar.gz` of `entries`. */
export function buildTarGz(entries: readonly TarEntry[]): Buffer {
  return gzipSync(buildTar(entries));
}

/** The file of the app that opens it (what `desktop-presence.json` names as `exe`). */
export const DESKTOP_EXE_NAME = 'otheater-desktop';

/**
 * The folder of an app as a release archive: a launcher and a resource, with the `tag` in both so a test can
 * tell the old app from the new one.
 */
export function buildDesktopArchive(tag: string): Buffer {
  return buildTarGz([
    { name: './', type: 'dir' },
    { name: `./${DESKTOP_EXE_NAME}`, content: `#!/bin/sh\necho ${tag}\n`, mode: 0o755 },
    { name: './resources/', type: 'dir' },
    { name: './resources/app.asar', content: `app ${tag}\n` },
    { name: './resources/current', type: 'symlink', link: 'app.asar' },
  ]);
}

/**
 * The build of the web interface as a release archive (Phase 13, P7b; `otheater-web-<version>-<platform>.tar.gz`):
 * an `index.html` and one asset, with the `tag` in both so a test can tell the old web from the new one.
 */
export function buildWebArchive(tag: string): Buffer {
  return buildTarGz([
    { name: './', type: 'dir' },
    { name: './index.html', content: `<!doctype html><title>${tag}</title>\n` },
    { name: './assets/', type: 'dir' },
    { name: './assets/app.js', content: `console.log('${tag}');\n` },
  ]);
}

export function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
