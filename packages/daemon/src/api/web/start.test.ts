// SPDX-License-Identifier: MPL-2.0
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../../config.js';
import { createSilentLogger } from '../../logger.js';
import { makeTempDataDir, RecordingSituations } from '../../test-helpers.js';
import { startWebGateway } from './start.js';

describe('startWebGateway', () => {
  let root: string;
  let dispose: () => Promise<void>;
  let situations: RecordingSituations;

  beforeEach(async () => {
    const tmp = await makeTempDataDir();
    root = await realpath(tmp.dir);
    dispose = tmp.dispose;
    situations = new RecordingSituations();
  });

  afterEach(async () => {
    await dispose();
  });

  // Where nothing is found beside the module or the binary: only `web.dist_dir` can answer.
  const lonely = (): { moduleUrl: string; execPath: string; home: string } => ({
    moduleUrl: pathToFileURL(join(root, 'nowhere', 'a', 'b', 'c', 'start.js')).href,
    execPath: join(root, 'bin', 'ot'),
    home: root,
  });

  it('is `undefined` with `web.serve: off`: the API is what it was and nothing is said', async () => {
    const config = parseConfig('web:\n  serve: off\n');
    const gateway = await startWebGateway(
      config,
      createSilentLogger(),
      situations,
      () => 0,
      lonely(),
    );
    expect(gateway).toBeUndefined();
    expect(situations.recorded).toEqual([]);
  });

  it('finds the build of `web.dist_dir` and takes the times of `web.session`', async () => {
    await mkdir(join(root, 'site'));
    await writeFile(join(root, 'site', 'index.html'), '<!doctype html>');
    const config = parseConfig(
      `web:\n  dist_dir: ${join(root, 'site').replaceAll('\\', '/')}\n  session:\n    ttl: 2h\n    code_ttl: 10s\n`,
    );
    const gateway = await startWebGateway(
      config,
      createSilentLogger(),
      situations,
      () => 0,
      lonely(),
    );
    expect(gateway?.distDir).toBe(await realpath(join(root, 'site')));
    expect(gateway?.sessions.ttlMs).toBe(2 * 3_600_000);
    expect(gateway?.sessions.codeTtlMs).toBe(10_000);
    expect(situations.recorded).toEqual([]);
  });

  it('serves anyway when there is no build, and says `web_dist_missing` once', async () => {
    const config = parseConfig('');
    const gateway = await startWebGateway(
      config,
      createSilentLogger(),
      situations,
      () => 0,
      lonely(),
    );
    expect(gateway).toBeDefined();
    expect(gateway?.distDir).toBeUndefined();
    expect(situations.of('daemon.notice')).toEqual([
      expect.objectContaining({ kind: 'web_dist_missing', subject: 'web.dist_dir' }),
    ]);
  });

  it('says `web_dist_missing` too when `web.dist_dir` points at a folder with no page', async () => {
    await mkdir(join(root, 'empty'));
    const config = parseConfig(`web:\n  dist_dir: ${join(root, 'empty').replaceAll('\\', '/')}\n`);
    const gateway = await startWebGateway(
      config,
      createSilentLogger(),
      situations,
      () => 0,
      lonely(),
    );
    expect(gateway?.distDir).toBeUndefined();
    expect(JSON.stringify(situations.of('daemon.notice'))).toContain('web_dist_missing');
  });
});
