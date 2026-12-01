// SPDX-License-Identifier: MPL-2.0

/**
 * The type of a file from its name, and a look at its first bytes (Phase 12, P12b). [proposta] The
 * map is short on purpose: what the panel shows differently (an image, a PDF, a text), not the full
 * registry of the IANA. A name this map does not know is decided by the content: a NUL byte in the
 * first {@link SNIFF_BYTES} says binary, else it is text.
 */

export const SNIFF_BYTES = 8192;

const TEXT: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  json: 'application/json',
  jsonc: 'application/json',
  yml: 'application/yaml',
  yaml: 'application/yaml',
  toml: 'application/toml',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  csv: 'text/csv',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  mts: 'text/typescript',
  cts: 'text/typescript',
  js: 'text/javascript',
  jsx: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  py: 'text/x-python',
  rs: 'text/x-rust',
  go: 'text/x-go',
  java: 'text/x-java',
  c: 'text/x-c',
  h: 'text/x-c',
  cpp: 'text/x-c++',
  sh: 'text/x-shellscript',
  sql: 'application/sql',
  ini: 'text/plain',
  env: 'text/plain',
};

const BINARY: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  wasm: 'application/wasm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  exe: 'application/vnd.microsoft.portable-executable',
  sqlite: 'application/vnd.sqlite3',
};

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** What the name alone says: the type and whether it is binary; `null` when the name says nothing. */
export function mimeFromName(name: string): { mime: string; binary: boolean } | null {
  const extension = extensionOf(name);
  const text = TEXT[extension];
  if (text !== undefined) return { mime: text, binary: false };
  const binary = BINARY[extension];
  if (binary !== undefined) return { mime: binary, binary: true };
  return null;
}

/** True when the first bytes hold a NUL: the usual sign of a binary file. */
export function looksBinary(head: Uint8Array): boolean {
  const limit = Math.min(head.length, SNIFF_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (head[i] === 0) return true;
  }
  return false;
}

/** The type of a file once its first bytes are known. */
export function mimeOf(name: string, head: Uint8Array): { mime: string; binary: boolean } {
  const named = mimeFromName(name);
  if (named !== null) return named;
  return looksBinary(head)
    ? { mime: 'application/octet-stream', binary: true }
    : { mime: 'text/plain', binary: false };
}
