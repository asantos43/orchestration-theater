// SPDX-License-Identifier: MPL-2.0
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';

/**
 * Serves the files of the build of the web interface (Phase 12, P4). Only `GET` and `HEAD`, only
 * what is under the build folder, and nothing is guessed: a path with an extension is a file that
 * exists or a 404; a path without one is a route of the single-page app and answers `index.html`.
 */

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
};

export function contentTypeOf(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The segments of the path of a request, decoded and cleaned: `undefined` when the path is not one
 * the daemon will look up (a bad escape, a NUL, a `..` segment, a hidden file or folder). `\` splits
 * like `/` (a Windows daemon would read it as one). The URL parser has already folded the `..` and
 * `%2e%2e` it could see; what it leaves (`%2f`, `%5c`) is decoded here, and then checked again.
 */
export function staticSegments(pathname: string): readonly string[] | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0')) return undefined;
  const segments = decoded.split(/[\\/]/).filter((segment) => segment !== '' && segment !== '.');
  for (const segment of segments) {
    // `..`, and any hidden name (`.env`, `.git`): none of them belongs to a build.
    if (segment.startsWith('.')) return undefined;
    // A drive or a stream name on Windows (`C:`, `file:stream`) is never a part of the build.
    if (segment.includes(':')) return undefined;
  }
  return segments;
}

/** Whether `file` (already `realpath`) is `root` or something under it. */
export function isInside(root: string, file: string): boolean {
  return file === root || file.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** The file a request path stands for, inside `root`, or `undefined` (a 404). */
export async function resolveStaticFile(
  root: string,
  pathname: string,
): Promise<string | undefined> {
  const segments = staticSegments(pathname);
  if (segments === undefined) return undefined;
  const last = segments.at(-1);
  // A path with no extension (`/`, `/plays/3`) is a route of the app: the page itself.
  const wanted = last === undefined || extname(last) === '' ? ['index.html'] : segments;
  const candidate = join(root, ...wanted);
  try {
    // `realpath` follows a symlink: one that points out of the build is refused, not served.
    const real = await realpath(candidate);
    if (!isInside(root, real)) return undefined;
    return (await stat(real)).isFile() ? real : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The answer for `GET` or `HEAD` of `pathname`: the file (`200`) or `404`. `headers` are added to
 * both (the security headers). Never cached without asking (`no-cache`): the build is replaced in
 * place and a stale page with a new API is worse than one more request on loopback.
 */
export async function serveStaticFile(
  root: string,
  pathname: string,
  method: string,
  headers: Readonly<Record<string, string>>,
): Promise<Response> {
  const file = await resolveStaticFile(root, pathname);
  if (file === undefined) {
    return new Response('Not found', {
      status: 404,
      headers: {
        ...headers,
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }
  const body = await readFile(file);
  return new Response(method === 'HEAD' ? null : new Uint8Array(body), {
    status: 200,
    headers: {
      ...headers,
      'content-type': contentTypeOf(file),
      'content-length': String(body.byteLength),
      'cache-control': 'no-cache',
    },
  });
}

/** The page of a daemon that serves the web but has no build to serve (`web_dist_missing`). */
export function webNotBuiltResponse(
  method: string,
  headers: Readonly<Record<string, string>>,
): Response {
  const page = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><title>OTheater</title></head>',
    '<body><h1>The web interface is not built</h1>',
    '<p>The daemon is running and the API answers, but it found no build of the web interface to serve.</p>',
    '<p>Build it (<code>pnpm --filter @otheater/web build</code>) or set <code>web.dist_dir</code>.</p>',
    '</body></html>',
  ].join('\n');
  return new Response(method === 'HEAD' ? null : page, {
    status: 503,
    headers: {
      ...headers,
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '30',
    },
  });
}
