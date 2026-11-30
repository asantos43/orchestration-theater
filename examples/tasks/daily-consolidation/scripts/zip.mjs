// SPDX-License-Identifier: MPL-2.0
// A small zip reader and writer over node:zlib, so the task needs no package. It reads what a
// scripted export gives (stored or deflated entries, no encryption, no zip64) and refuses the rest.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

/** The limits of what is read: an archive from outside is not trusted to be small. */
export const ZIP_LIMITS = { entries: 200, entryBytes: 10_000_000, totalBytes: 20_000_000 };

/** A name that is safe to write under a folder: relative, no `..`, no backslash, no NUL. */
export function safeEntryName(name) {
  if (name === '' || name.startsWith('/') || name.includes('\\') || name.includes('\0')) {
    return false;
  }
  return name.split('/').every((part) => part !== '..' && part !== '.' && part !== '');
}

function endOfDirectory(buffer) {
  const first = Math.max(0, buffer.length - 22 - 0xffff);
  for (let at = buffer.length - 22; at >= first; at -= 1) {
    if (buffer.readUInt32LE(at) === END) return at;
  }
  throw new Error('not a zip file');
}

/** The entries of an archive: `[{name, data}]` for the files (a folder entry is skipped). */
export function readZip(buffer) {
  const end = endOfDirectory(buffer);
  const count = buffer.readUInt16LE(end + 10);
  if (count > ZIP_LIMITS.entries) throw new Error('the archive has too many entries');
  let at = buffer.readUInt32LE(end + 16);
  const entries = [];
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(at) !== CENTRAL) throw new Error('the archive is damaged');
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const packedSize = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (!safeEntryName(name))
      throw new Error(`the entry ${JSON.stringify(name)} has an unsafe name`);
    if ((flags & 1) !== 0) throw new Error(`the entry ${name} is encrypted`);
    if (size > ZIP_LIMITS.entryBytes) throw new Error(`the entry ${name} is too big`);
    if (buffer.readUInt32LE(local) !== LOCAL) throw new Error('the archive is damaged');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (start + packedSize > buffer.length) throw new Error('the archive is damaged');
    const packed = buffer.subarray(start, start + packedSize);
    let data;
    if (method === 0) data = packed;
    else if (method === 8)
      data = inflateRawSync(packed, { maxOutputLength: ZIP_LIMITS.entryBytes });
    else throw new Error(`the entry ${name} uses a method this reader does not have`);
    if (data.length !== size || crc32(data) !== crc)
      throw new Error(`the entry ${name} is damaged`);
    total += data.length;
    if (total > ZIP_LIMITS.totalBytes) throw new Error('the archive is too big when unpacked');
    entries.push({ name, data });
  }
  return entries;
}

/** An archive with the entries `[{name, data}]`, deflated, with a fixed date so it is repeatable. */
export function writeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    if (!safeEntryName(name)) throw new Error(`${JSON.stringify(name)} is not a safe name`);
    const body = Buffer.from(data);
    const packed = deflateRawSync(body);
    const label = Buffer.from(name, 'utf8');
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // version needed
    common.writeUInt16LE(0x0800, 2); // names are UTF-8
    common.writeUInt16LE(8, 4); // deflate
    common.writeUInt16LE(0, 6); // time 00:00
    common.writeUInt16LE(0x21, 8); // date 1980-01-01
    common.writeUInt32LE(crc32(body), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(body.length, 18);
    common.writeUInt16LE(label.length, 22);
    common.writeUInt16LE(0, 24);
    const head = Buffer.alloc(4);
    head.writeUInt32LE(LOCAL, 0);
    parts.push(head, common, label, packed);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(CENTRAL, 0);
    entry.writeUInt16LE(20, 4); // version made by
    common.copy(entry, 6, 0, 26); // version needed .. extra length
    entry.writeUInt32LE(offset, 42);
    central.push(entry, label);
    offset += 4 + 26 + label.length + packed.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBytes, end]);
}
