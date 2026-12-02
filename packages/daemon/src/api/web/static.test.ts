// SPDX-License-Identifier: MPL-2.0
import { mkdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDataDir } from '../../test-helpers.js';
import { contentSecurityPolicy, webSecurityHeaders } from './headers.js';
import {
  contentTypeOf,
  resolveStaticFile,
  serveStaticFile,
  staticSegments,
  webNotBuiltResponse,
} from './static.js';

const WINDOWS = process.platform === 'win32';

describe('staticSegments', () => {
  it('splits and cleans an ordinary path', () => {
    expect(staticSegments('/')).toEqual([]);
    expect(staticSegments('/assets/app.js')).toEqual(['assets', 'app.js']);
    expect(staticSegments('//assets/./app.js')).toEqual(['assets', 'app.js']);
    expect(staticSegments('/caf%C3%A9/a.js')).toEqual(['café', 'a.js']);
  });

  it('refuses `..` in every spelling, encoded or not, with `/` or `\\`', () => {
    for (const path of [
      '/../secret',
      '/a/../../secret',
      '/%2e%2e/secret',
      '/%2E%2E/secret',
      '/a/%2e%2e%2fsecret',
      '/..%2fsecret',
      '/..%5csecret',
      '/a\\..\\secret',
      '/.%2e/secret',
    ]) {
      expect(staticSegments(path), path).toBeUndefined();
    }
  });

  it('refuses hidden names, drive and stream names, NUL and a bad escape', () => {
    for (const path of [
      '/.env',
      '/a/.git/config',
      '/C:/windows',
      '/a.txt:stream',
      '/a%00b',
      '/%zz',
    ]) {
      expect(staticSegments(path), path).toBeUndefined();
    }
  });
});

describe('the files of the build', () => {
  let root: string;
  let outside: string;
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    dispose = tmp.dispose;
    await mkdir(join(tmp.dir, 'dist', 'assets'), { recursive: true });
    await mkdir(join(tmp.dir, 'outside'), { recursive: true });
    // The server is given the `realpath` of the build folder (`resolveWebDist` does it).
    root = await realpath(join(tmp.dir, 'dist'));
    outside = await realpath(join(tmp.dir, 'outside'));
    await writeFile(join(root, 'index.html'), '<!doctype html><title>OTheater</title>');
    await writeFile(join(root, 'assets', 'app.js'), 'console.log(1);');
    await writeFile(join(root, 'assets', 'app.css'), 'body{}');
    await writeFile(join(outside, 'secret.txt'), 'do not serve');
    await writeFile(join(tmp.dir, 'secret.txt'), 'do not serve');
  });

  afterEach(async () => {
    await dispose();
  });

  it('answers `index.html` for `/` and for a route of the app (no extension)', async () => {
    const index = join(root, 'index.html');
    expect(await resolveStaticFile(root, '/')).toBe(index);
    expect(await resolveStaticFile(root, '/plays/3')).toBe(index);
    expect(await resolveStaticFile(root, '/plays/3/')).toBe(index);
  });

  it('answers a file that exists and a 404 for one that does not (no fallback with an extension)', async () => {
    expect(await resolveStaticFile(root, '/assets/app.js')).toBe(join(root, 'assets', 'app.js'));
    expect(await resolveStaticFile(root, '/assets/missing.js')).toBeUndefined();
    // A folder is no file: `/assets` has no extension, so it is a route of the app.
    expect(await resolveStaticFile(root, '/assets')).toBe(join(root, 'index.html'));
  });

  it('does not leave the build: `..`, `%2e%2e`, `%2f` and a slash of the other kind', async () => {
    for (const path of [
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/assets/../../secret.txt',
      '/assets/%2e%2e%2f%2e%2e%2fsecret.txt',
      '/..%2fsecret.txt',
      '/..%5csecret.txt',
      '/outside/secret.txt',
    ]) {
      const answer = await serveStaticFile(root, path, 'GET', {});
      expect(answer.status, path).toBe(404);
      expect(await answer.text(), path).not.toContain('do not serve');
    }
  });

  it.skipIf(WINDOWS)('does not follow a symlink that points out of the build', async () => {
    await symlink(join(outside, 'secret.txt'), join(root, 'assets', 'link.txt'));
    await symlink(outside, join(root, 'linked'));
    expect(await resolveStaticFile(root, '/assets/link.txt')).toBeUndefined();
    expect(await resolveStaticFile(root, '/linked/secret.txt')).toBeUndefined();
    const answer = await serveStaticFile(root, '/assets/link.txt', 'GET', {});
    expect(answer.status).toBe(404);
    expect(await answer.text()).not.toContain('do not serve');
  });

  it.skipIf(WINDOWS)('follows a symlink that stays inside the build', async () => {
    await symlink(join(root, 'assets', 'app.js'), join(root, 'assets', 'same.js'));
    expect(await resolveStaticFile(root, '/assets/same.js')).toBe(join(root, 'assets', 'app.js'));
  });

  it('serves the bytes with the type, the length, `no-cache` and the headers it was given', async () => {
    const headers = webSecurityHeaders(4321);
    const answer = await serveStaticFile(root, '/assets/app.js', 'GET', headers);
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe('console.log(1);');
    expect(answer.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(answer.headers.get('content-length')).toBe('15');
    expect(answer.headers.get('cache-control')).toBe('no-cache');
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
    const missing = await serveStaticFile(root, '/nothing.js', 'GET', headers);
    expect(missing.status).toBe(404);
    // The 404 carries the headers too: nothing the daemon serves is without them.
    expect(missing.headers.get('content-security-policy')).toBe(contentSecurityPolicy(4321));
  });

  it('answers `HEAD` with the headers and no body', async () => {
    const answer = await serveStaticFile(root, '/', 'HEAD', {});
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await answer.text()).toBe('');
  });
});

describe('the headers and the other answers', () => {
  it('has a policy of the same origin: no inline script, no framing, no outside host', () => {
    const policy = contentSecurityPolicy(4321);
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain('ws://127.0.0.1:4321');
    const script = policy.split('; ').find((directive) => directive.startsWith('script-src'));
    expect(script).not.toContain('unsafe-inline');
    expect(script).not.toContain('unsafe-eval');
    expect(policy).not.toMatch(/https?:\/\//);
  });

  it('lets the file viewers run (P12c): blob pictures and the worker of pdf.js from the same origin, nothing wider', () => {
    const directives = new Map(
      contentSecurityPolicy(4321)
        .split('; ')
        .map((directive) => [directive.split(' ')[0] ?? '', directive] as const),
    );
    expect(directives.get('img-src')).toBe("img-src 'self' data: blob:");
    expect(directives.get('worker-src')).toBe("worker-src 'self'");
    // The isolated frame is a `srcdoc`: it inherits this policy, so nothing here may allow a frame from outside.
    expect(directives.get('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directives.has('frame-src')).toBe(false);
    expect(directives.get('script-src')).toBe("script-src 'self'");
  });

  it('knows the type of the usual files and falls back to bytes', () => {
    expect(contentTypeOf('a.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeOf('a.CSS')).toBe('text/css; charset=utf-8');
    expect(contentTypeOf('a.woff2')).toBe('font/woff2');
    expect(contentTypeOf('a.svg')).toBe('image/svg+xml');
    expect(contentTypeOf('a.unknown')).toBe('application/octet-stream');
  });

  it('says the web is not built, with the headers and a retry hint', async () => {
    const answer = webNotBuiltResponse('GET', webSecurityHeaders(1));
    expect(answer.status).toBe(503);
    expect(answer.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(answer.headers.get('retry-after')).toBe('30');
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await answer.text()).toContain('not built');
    expect(await webNotBuiltResponse('HEAD', {}).text()).toBe('');
  });
});
