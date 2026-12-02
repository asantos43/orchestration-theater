// SPDX-License-Identifier: MPL-2.0
// Copied-From: folder-browser core/filekind.ts 6e239f43492ea5c8ab3e2a161f3e8407e056fb18
// Modified: only the kinds this package shows (text and code, image, PDF) are classified; everything else is
// `unsupported` with the reason. The office, media, font, ZIP, hex, SCSS/Sass/Less and plugin-language parts were
// left out, and the size limits became a `Limits` value the host picks (see config.ts).
import { baseName } from './source.js';

/** The languages the viewer colours; anything else is plain text. */
export type Language =
  | 'json'
  | 'html'
  | 'css'
  | 'javascript'
  | 'typescript'
  | 'jsx'
  | 'tsx'
  | 'xml'
  | 'markdown'
  | 'yaml'
  | 'plain'
  | 'python'
  | 'c'
  | 'cpp'
  | 'java'
  | 'kotlin'
  | 'scala'
  | 'csharp'
  | 'dart'
  | 'rust'
  | 'go'
  | 'swift'
  | 'php'
  | 'ruby'
  | 'perl'
  | 'lua'
  | 'r'
  | 'groovy'
  | 'haskell'
  | 'julia'
  | 'clojure'
  | 'erlang'
  | 'shell'
  | 'powershell'
  | 'sql'
  | 'toml'
  | 'properties'
  | 'dockerfile'
  | 'cmake'
  | 'diff'
  | 'protobuf'
  | 'pascal';

/** The size limits, in bytes, above which a file is not opened (it is offered with Save As instead). */
export interface Limits {
  /** A text file. */
  text: number;
  /** A `.log` file (logs are text, and big). */
  log: number;
  /** An image or a PDF. */
  binary: number;
}

const MIB = 2 ** 20;

/** The limits of the Folder Browser: 5 MiB of text, 32 MiB of log, 64 MiB of image or PDF. */
export const DEFAULT_LIMITS: Limits = { text: 5 * MIB, log: 32 * MIB, binary: 64 * MIB };

/**
 * The presets of the `app.files.limits` key [proposta]: `standard` is the Folder Browser's own, `strict` is for a
 * small device, `generous` for a big machine (a text up to 20 MiB makes the editor slow, so it is the ceiling).
 */
export const LIMIT_PRESETS = {
  standard: DEFAULT_LIMITS,
  strict: { text: MIB, log: 8 * MIB, binary: 16 * MIB },
  generous: { text: 20 * MIB, log: 128 * MIB, binary: 256 * MIB },
} as const satisfies Record<string, Limits>;

/**
 * The media type of source files beyond the web's own, and the extensions (or whole lowercase names, when a file has
 * no extension) that mean them.
 */
const SOURCE_LANGUAGES: readonly (readonly [Language, string, readonly string[]])[] = [
  ['python', 'text/x-python', ['py', 'pyi', 'pyw']],
  ['c', 'text/x-csrc', ['c', 'h']],
  ['cpp', 'text/x-c++src', ['cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'ino']],
  ['java', 'text/x-java', ['java']],
  ['kotlin', 'text/x-kotlin', ['kt', 'kts']],
  ['scala', 'text/x-scala', ['scala', 'sc']],
  ['csharp', 'text/x-csharp', ['cs']],
  ['dart', 'text/x-dart', ['dart']],
  ['rust', 'text/x-rust', ['rs']],
  ['go', 'text/x-go', ['go']],
  ['swift', 'text/x-swift', ['swift']],
  ['php', 'application/x-httpd-php', ['php', 'phtml']],
  ['ruby', 'text/x-ruby', ['rb', 'rake', 'gemspec', 'gemfile', 'rakefile', 'vagrantfile']],
  ['perl', 'text/x-perl', ['pl', 'pm']],
  ['lua', 'text/x-lua', ['lua']],
  ['r', 'text/x-rsrc', ['r']],
  ['groovy', 'text/x-groovy', ['groovy', 'gradle']],
  ['haskell', 'text/x-haskell', ['hs']],
  ['julia', 'text/x-julia', ['jl']],
  ['clojure', 'text/x-clojure', ['clj', 'cljs', 'cljc', 'edn']],
  ['erlang', 'text/x-erlang', ['erl', 'hrl']],
  [
    'shell',
    'text/x-sh',
    ['sh', 'bash', 'zsh', 'ksh', 'fish', 'bashrc', 'zshrc', 'profile', 'bash_profile', 'zprofile'],
  ],
  ['powershell', 'text/x-powershell', ['ps1', 'psm1', 'psd1']],
  ['sql', 'text/x-sql', ['sql']],
  ['toml', 'application/toml', ['toml']],
  [
    'properties',
    'text/x-properties',
    ['properties', 'ini', 'cfg', 'conf', 'config', 'env', 'editorconfig', 'gitconfig', 'npmrc'],
  ],
  ['dockerfile', 'text/x-dockerfile', ['dockerfile']],
  ['cmake', 'text/x-cmake', ['cmake']],
  ['diff', 'text/x-diff', ['diff', 'patch']],
  ['protobuf', 'text/x-protobuf', ['proto']],
  ['pascal', 'text/x-pascal', ['pas', 'pp', 'dpr', 'lpr', 'inc']],
];

/** Other media types the same languages go by. */
const LANGUAGE_ALIASES: Readonly<Record<string, Language>> = {
  'application/x-sh': 'shell',
  'application/x-shellscript': 'shell',
  'text/x-shellscript': 'shell',
  'application/x-bash': 'shell',
  'text/x-script.sh': 'shell',
  'application/sql': 'sql',
  'text/x-python-script': 'python',
  'application/x-python': 'python',
  'text/x-script.python': 'python',
  'text/x-php': 'php',
  'application/x-php': 'php',
  'application/php': 'php',
  'application/x-perl': 'perl',
  'application/x-ruby': 'ruby',
  'text/x-c': 'c',
  'text/x-chdr': 'c',
  'text/x-c++': 'cpp',
  'text/x-c++hdr': 'cpp',
  'application/x-toml': 'toml',
  'text/toml': 'toml',
};

const LANGUAGE_OF_TYPE = new Map<string, Language>([
  ...SOURCE_LANGUAGES.map(([language, type]) => [type, language] as const),
  ...Object.entries(LANGUAGE_ALIASES),
]);

const BY_EXTENSION: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  jsx: 'text/jsx',
  ts: 'text/typescript',
  tsx: 'text/tsx',
  json: 'application/json',
  map: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  yml: 'text/yaml',
  yaml: 'text/yaml',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  xml: 'application/xml',
  rss: 'application/xml',
  atom: 'application/xml',
  svg: 'image/svg+xml',
  vtt: 'text/vtt',
  srt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
};

/** Why a file is not shown: the kinds that are not in this package (they are offered with Save As). */
export type UnsupportedReason =
  'too-large' | 'document' | 'media' | 'font' | 'archive' | 'binary' | 'unknown';

/** Not shown here: Office (docx, xlsx, pptx, odf...), media, fonts, archives and binaries wait for their own step. */
const NOT_HERE: readonly (readonly [UnsupportedReason, RegExp])[] = [
  [
    'document',
    /^application\/(vnd\.openxmlformats-officedocument\.[a-z0-9.]+|vnd\.ms-(word|excel|powerpoint)[a-z0-9.]*|vnd\.oasis\.opendocument\.[a-z-]+|msword)$/,
  ],
  ['media', /^(video|audio)\/[a-z0-9.+-]+$/],
  ['font', /^(font\/.+|application\/(font-woff2?|x-font-.+|vnd\.ms-fontobject))$/],
  ['archive', /^application\/(zip|x-zip|x-zip-compressed)$/],
  [
    'binary',
    /^application\/(vnd\.microsoft\.portable-executable|x-msi|x-sharedlib|x-mach-binary|x-executable|x-object|x-archive|java-vm|x-python-code|wasm|x-binary|x-iso9660-image|x-apple-diskimage|vnd\.debian\.binary-package|x-rpm|vnd\.sqlite3|x-msdownload|x-dosexec|x-elf)$/,
  ],
];

/** The extensions of the types above (the ones a viewer of this package does not draw), so a bare name decides. */
const NOT_HERE_EXTENSIONS: Readonly<Record<string, string>> = {
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  exe: 'application/vnd.microsoft.portable-executable',
  dll: 'application/vnd.microsoft.portable-executable',
  so: 'application/x-sharedlib',
  dylib: 'application/x-mach-binary',
  class: 'application/java-vm',
  wasm: 'application/wasm',
  bin: 'application/x-binary',
  sqlite: 'application/vnd.sqlite3',
  db: 'application/vnd.sqlite3',
};

/** Source and configuration files with no colours of their own: plain text, read as such. */
const PLAIN_EXTENSIONS = [
  'bat',
  'cmd',
  'm',
  'graphql',
  'tex',
  'bib',
  'rst',
  'adoc',
  'org',
  'lock',
  'gitattributes',
  'dockerignore',
  'gitignore',
  'prettierrc',
  'eslintrc',
  'nvmrc',
  'vue',
  'svelte',
  'tf',
  'hcl',
  'ipynb',
  'ics',
  'vcf',
  'gpx',
  'scss',
  'sass',
  'less',
];

/** Files known by their whole name (no extension). */
const PLAIN_NAMES = [
  'readme',
  'license',
  'licence',
  'copying',
  'notice',
  'authors',
  'contributors',
  'changelog',
  'changes',
  'contributing',
  'makefile',
  'procfile',
  'todo',
  'version',
  'codeowners',
  'install',
  'news',
  'history',
];

for (const [, type, keys] of SOURCE_LANGUAGES) for (const key of keys) BY_EXTENSION[key] ??= type;
for (const ext of PLAIN_EXTENSIONS) BY_EXTENSION[ext] ??= 'text/plain';
for (const name of PLAIN_NAMES) BY_EXTENSION[name] ??= 'text/plain';

/** The key of a file name in the tables above: its extension, or the whole name when it has none (`LICENSE`, `Makefile`). */
export function extensionKey(name: string): string {
  const base = baseName(name).toLowerCase();
  const ext = /\.([a-z0-9]+)$/.exec(base)?.[1];
  return ext ?? base;
}

function lookup(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * The declared media type when it says something, else the one the extension suggests. A source that calls
 * everything `text/plain` or `application/octet-stream` says nothing: the extension then decides (a `.md` declared as
 * plain text is still Markdown).
 */
export function effectiveType(mediaType: string | undefined, name: string): string {
  const declared = (mediaType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const key = extensionKey(name);
  const hasExtension = /\.[a-z0-9]+$/i.test(baseName(name));
  // A file called `bin` or `a` is not a binary because of its name: those extensions mean something only after a dot.
  const notHere = hasExtension ? lookup(NOT_HERE_EXTENSIONS, key) : undefined;
  const byName = notHere ?? lookup(BY_EXTENSION, key);
  const weak =
    declared === '' || declared === 'application/octet-stream' || declared === 'text/plain';
  if (weak && byName !== undefined) return byName;
  return declared === '' ? 'application/octet-stream' : declared;
}

const IMAGE = /^image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml)$/;
const TEXT =
  /^(text\/.+|application\/(json|javascript|ecmascript|xml|xhtml\+xml|x-javascript|ld\+json|manifest\+json|sql|toml|x-toml|x-sh|x-shellscript|x-bash|x-httpd-php|x-php|php|x-perl|x-ruby|x-python|yaml|x-yaml)|.+\+(json|xml))$/;

/** The language of a text file. `markdown` is shown by the Markdown viewer (formatted, or as source). */
export function languageOf(mediaType: string | undefined, name: string): Language {
  const type = effectiveType(mediaType, name);
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'html';
  if (type === 'text/css') return 'css';
  if (type === 'text/typescript' || type === 'application/typescript') return 'typescript';
  if (type === 'text/jsx') return 'jsx';
  if (type === 'text/tsx') return 'tsx';
  if (/javascript|ecmascript/.test(type)) return 'javascript';
  if (type === 'text/markdown' || type === 'text/x-markdown') return 'markdown';
  if (type.includes('yaml')) return 'yaml';
  if (type.includes('json')) return 'json';
  if (type.includes('xml')) return 'xml';
  return LANGUAGE_OF_TYPE.get(type) ?? 'plain';
}

/** How a file is shown. `unsupported` carries the reason; the host offers Save As for it. */
export type Classification =
  | { kind: 'text'; mediaType: string; language: Language }
  | { kind: 'image'; mediaType: string; svg: boolean }
  | { kind: 'pdf'; mediaType: string }
  | { kind: 'unsupported'; mediaType: string; reason: UnsupportedReason };

/** What viewer a file gets, by its declared type (or, failing that, its name) and size. */
export function classify(
  mediaType: string | undefined,
  name: string,
  size: number,
  limits: Limits = DEFAULT_LIMITS,
): Classification {
  const type = effectiveType(mediaType, name);
  if (TEXT.test(type) || type === 'image/svg+xml') {
    // An SVG is a picture first, and text (its source) too: the image viewer offers the switch.
    if (type === 'image/svg+xml') {
      return size <= limits.text
        ? { kind: 'image', mediaType: type, svg: true }
        : { kind: 'unsupported', mediaType: type, reason: 'too-large' };
    }
    const cap = /\.log$/i.test(name) ? limits.log : limits.text;
    return size <= cap
      ? { kind: 'text', mediaType: type, language: languageOf(type, name) }
      : { kind: 'unsupported', mediaType: type, reason: 'too-large' };
  }
  if (IMAGE.test(type)) {
    return size <= limits.binary
      ? { kind: 'image', mediaType: type, svg: false }
      : { kind: 'unsupported', mediaType: type, reason: 'too-large' };
  }
  if (type === 'application/pdf') {
    return size <= limits.binary
      ? { kind: 'pdf', mediaType: type }
      : { kind: 'unsupported', mediaType: type, reason: 'too-large' };
  }
  for (const [reason, pattern] of NOT_HERE) {
    if (pattern.test(type)) return { kind: 'unsupported', mediaType: type, reason };
  }
  return { kind: 'unsupported', mediaType: type, reason: 'unknown' };
}

/**
 * A file of no known kind (`application/octet-stream`) that is small enough may still be text: the host reads it
 * and looks (`looksLikeText`) before offering only Save As.
 */
export function canProbe(
  mediaType: string | undefined,
  name: string,
  size: number,
  limits: Limits = DEFAULT_LIMITS,
): boolean {
  const c = classify(mediaType, name, size, limits);
  return (
    c.kind === 'unsupported' &&
    c.reason === 'unknown' &&
    c.mediaType === 'application/octet-stream' &&
    size <= limits.text
  );
}

/** Whether bytes are text: no NUL byte and valid UTF-8 in the first 8 KiB (a character cut by the end of the sample does not count against it). */
export function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample, {
      stream: bytes.length > sample.length,
    });
    return true;
  } catch {
    return false;
  }
}
