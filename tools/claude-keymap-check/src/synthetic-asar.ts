// SPDX-License-Identifier: MPL-2.0

/**
 * Builds an asar archive in memory from a map of path to text. Only the tests use it: they never
 * read the real app, so nothing of it is in the repository.
 */
export function buildAsar(files: Readonly<Record<string, string>>): Buffer {
  const root: { files: Record<string, unknown> } = { files: {} };
  const chunks: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const parts = path.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      const next = (dir.files[part] ?? { files: {} }) as { files: Record<string, unknown> };
      dir.files[part] = next;
      dir = next;
    }
    dir.files[parts[parts.length - 1] ?? path] = { size: data.length, offset: String(offset) };
    chunks.push(data);
    offset += data.length;
  }
  const json = Buffer.from(JSON.stringify(root), 'utf8');
  const padded = (json.length + 3) & ~3;
  const header = Buffer.alloc(16 + padded);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(8 + padded, 4);
  header.writeUInt32LE(4 + padded, 8);
  header.writeUInt32LE(json.length, 12);
  json.copy(header, 16);
  return Buffer.concat([header, ...chunks]);
}
